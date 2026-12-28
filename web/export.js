// Out of the canvas: PNG, JPG, SVG, PDF and HTML of frames and layers, to a file or the clipboard.
import { S, ask, button, el, kept, notice, on, words } from './base.js'
import { layers, wholeFrames } from './pick.js'
import { inOrder, talk } from './view.js'
import { tree } from './edits.js'
import { dialog } from './commands.js'
import { sections, section } from './design.js'
import { choice, line } from './fields.js'

const key = document.querySelector('meta[name=key]').content
const raw = async (what, body, more) => { const r = await fetch('/do/' + what, { method: 'POST', headers: { 'x-key': key, ...more }, body }); if (!r.ok) throw Error(await r.text()); return r }
/** A picture of a frame, or of one layer in it, as PNG. */
export async function shoot(p, scale = 1) {
  const f = p.f, ask_ = { c: S.c, frame: f.id, scale }
  if (p.id) { const i = (await talk(f, 'read', { ids: [p.id], props: ['stroke-width'] }))?.[0], [l, t, r, b] = extent_(i); Object.assign(ask_, { only: p.id, clip: [l, t, r - l, b - t] }) }
  return (await raw('shoot', JSON.stringify(ask_))).blob().then(b => new Blob([b], { type: 'image/png' }))
}
// A layer with what sticks out of it: a turned one, a thick line.
const extent_ = i => { const xs = i.quad.map(q => q[0]), ys = i.quad.map(q => q[1]), more = i.svg || i.draw === 'path' ? Math.ceil(Math.max(4, parseFloat(i.look['stroke-width']) / 2 || 0)) : 0; return [Math.floor(Math.min(...xs) - more), Math.floor(Math.min(...ys) - more), Math.ceil(Math.max(...xs) + more), Math.ceil(Math.max(...ys) + more)] }
async function jpg(png) {
  const b = await createImageBitmap(png), c = el('canvas', { width: b.width, height: b.height }), x = c.getContext('2d')
  x.fillStyle = '#fff'; x.fillRect(0, 0, b.width, b.height); x.drawImage(b, 0, 0)
  return new Promise(done => c.toBlob(done, 'image/jpeg', 0.92))
}
const htmlOf = p => ask('html', { c: S.c, id: p.id ?? p.f.id, whole: true })
/** The HTML inside an SVG: browsers open it; other programs mostly do not. A drawn line is a real SVG. */
async function svg(p) {
  const html = await htmlOf(p), page = new DOMParser().parseFromString(html, 'text/html'), only = page.body.children.length === 1 && page.body.firstElementChild
  const i = p.id ? (await talk(p.f, 'info', [p.id]))?.[0] : null, w = i?.w ?? p.f.w, h = i?.h ?? p.f.h
  page.querySelectorAll('script').forEach(s => s.remove())
  if (only?.localName === 'svg') { only.removeAttribute('style'); only.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); if (!only.getAttribute('width')) { only.setAttribute('width', w); only.setAttribute('height', h) } return new XMLSerializer().serializeToString(only) }
  const out = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><foreignObject width="100%" height="100%">`
  return out + new XMLSerializer().serializeToString(page.documentElement) + '</foreignObject></svg>'
}
const text = (t, type) => new Blob([t], { type })
const KINDS = {
  png: ['PNG', async (p, s) => shoot(p, s)], jpg: ['JPG', async (p, s) => jpg(await shoot(p, s))], svg: ['SVG', async p => text(await svg(p), 'image/svg+xml')], html: ['HTML', async p => text(await htmlOf(p), 'text/html')],
  pdf: ['PDF', async p => (await raw('shoot', JSON.stringify({ c: S.c, pdf: [p.f.id] }))).blob()],
}
const nameOf = async p => { const o = p.id && (await tree(p.f)).of.get(p.id)?.one; return ((o ? o.name ?? o.class ?? o.text ?? o.tag : p.f.name) || words.frame).slice(0, 60).replace(/[/\\:]/g, '-') }
/** Asks where, and writes them there: one file, a folder with files, or one PDF. */
export async function save(list, kind, scale = 1, together) {
  if (!list.length) return notice('Choose something to export.')
  const one = list.length === 1 || kind === 'pdf' && together, [to] = await ask('choose', one ? { save: `${together && list.length > 1 ? S.name : await nameOf(list[0])}.${kind}`, kinds: [kind] } : { save: '', folder: true })
  if (!to) return false
  await write(list, kind, scale, together, to.to, one)
  notice(one ? `Saved ${to.name}` : `Saved ${list.length} files in ${to.name}`)
  return true
}
export async function write(list, kind, scale, together, to, one) {
  if (kind === 'pdf' && together) return raw('write/' + to, await (await raw('shoot', JSON.stringify({ c: S.c, pdf: list.map(p => p.f.id) }))).arrayBuffer())
  for (const p of list) await raw('write/' + to, await (await KINDS[kind][1](p, scale)).arrayBuffer(), one ? {} : { 'x-name': encodeURIComponent(`${await nameOf(p)}.${kind}`) })
}

on('export', kind => {
  const all = inOrder(S.frames.filter(f => !f.hidden)), whole = wholeFrames(), picked = new Set(whole.length ? whole : layers().length ? [] : all)
  if (!all.length) return notice('There is nothing to export on this page.')
  let how = { kind: 'png', scale: 2, ...kept.get('export'), ...kind ? { kind } : {} }
  const list = el('div.scrolls.pickframes'), go = button('Export', 'Export', async () => {
    kept.set('export', how); go.disabled = true; go.textContent = 'Exporting…'
    try { if (await save(all.filter(f => picked.has(f)).map(f => ({ f, id: null })), how.kind, how.scale, true)) d.close() } catch (e) { notice(e.message, true) }
    fill()
  }, { cls: 'main' }), box = el('div.settings'), d = el('dialog.sheet', {}, el('h3', {}, 'Export'), box, list, el('footer', {}, button('Cancel', 'Cancel', () => d.close()), go))
  const fill = () => {
    box.replaceChildren(line('As', choice(how.kind, Object.entries(KINDS).map(([k, [t]]) => [k, t]), v => { how.kind = v; fill() })), /png|jpg/.test(how.kind) ? line('Size', choice(String(how.scale), [0.5, 1, 1.5, 2, 3, 4].map(n => [String(n), n + '×']), v => { how.scale = +v; fill() })) : '',
      el('p.note', {}, { svg: 'The frame as it is, inside an SVG. Browsers show it; drawing programs mostly do not.', pdf: 'Real text and shapes, one page per frame; 40 at most.', html: 'One file with its pictures and fonts in it.' }[how.kind] ?? ''))
    list.replaceChildren(el('label', {}, el('input', { type: 'checkbox', checked: picked.size === all.length, onchange: e => { all.forEach(f => e.target.checked ? picked.add(f) : picked.delete(f)); fill() } }), el('span', {}, 'All frames')), ...all.map(f => el('label', {}, el('input', { type: 'checkbox', checked: picked.has(f), onchange: e => { e.target.checked ? picked.add(f) : picked.delete(f); fill() } }), el('span', {}, f.name || words.frame), el('small', {}, /png|jpg/.test(how.kind) ? `${Math.round(f.w * how.scale)} × ${Math.round(f.h * how.scale)}` : `${Math.round(f.w)} × ${Math.round(f.h)}`))))
    go.disabled = !picked.size; go.textContent = picked.size > 1 ? `Export ${picked.size}` : 'Export'
  }
  fill()
  dialog(d)
})
// In the panel: what is selected, right away.
sections.export.push(now => {
  const mine = now.list ? now.list : (now.frames ?? []).map(f => ({ f, id: null }))
  if (!mine.length) return []
  let how = { kind: 'png', scale: 2, ...kept.get('export') }
  if (now.list && how.kind === 'pdf') how.kind = 'png'
  return section('Export', null, line('', choice(String(how.scale), [0.5, 1, 1.5, 2, 3, 4].map(n => [String(n), n + '×']), v => kept.set('export', how = { ...how, scale: +v }), 'Size'), choice(how.kind, Object.entries(KINDS).filter(([k]) => k !== 'pdf' || !now.list).map(([k, [t]]) => [k, t]), v => kept.set('export', how = { ...how, kind: v }), 'As')), button('Export…', 'Export what is selected', () => save(mine, how.kind, how.scale).catch(e => notice(e.message, true)), { cls: 'box wide' }))
})

/* ---- to the clipboard ---- */

on('copy png', async () => {
  const p = S.picked[0]
  // The browser wants to know at once that something is coming.
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': shoot(p, 2) })]).then(() => notice('Copied as PNG'), e => notice('That could not be copied. ' + e.message, true))
})
on('copy html', async () => { await navigator.clipboard.writeText((await Promise.all(S.picked.map(p => ask('html', { c: S.c, id: p.id ?? p.f.id })))).join('\n')); notice('Copied as HTML') })
on('copy selector', async () => { const p = layers()[0]; await navigator.clipboard.writeText(await talk(p.f, 'selector', p.id)); notice('The CSS selector is copied') })
