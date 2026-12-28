// The panel on the left: pages, and the tree of frames and layers.
import { $, S, button, edit, el, icon, kept, on, setOption, tell, words } from './base.js'
import { centre, turnTo } from './view.js'
import { draw, marks, pick, pickedBounds } from './pick.js'
import { menu, frameMenu, run } from './commands.js'
import { body, tree } from './edits.js'
import { newFrame } from './hands.js'

const panel = $('left'), tabs = { layers: null, components: null, tokens: null } // In this order.
let tab = 'layers', open = new Set(kept.get('open', [])), last = null
/** Another part gives the panel a tab: its picture, its name, and what is in it. */
export const addTab = (name, face, label, fill) => { tabs[name] = { face, label, fill }; build() }
export const showTab = name => { tab = name; setOption('panels', true); build() }

function build() {
  panel.hidden = !S.options.panels || !S.page
  if (panel.hidden) return
  const head = el('header', {}, Object.entries(tabs).filter(([, t]) => t).map(([name, t]) => button(t.face, t.label, () => { tab = name; build() }, { ariaPressed: String(tab === name), cls: 'tab' })).map(b => { if (b.ariaPressed === 'true') b.append(el('span', {}, b.title)); return b }), el('i.gap'), button('side', 'Hide this panel', () => run('layersPanel')))
  const inside = el('div.inside')
  panel.replaceChildren(head, inside)
  tabs[tab]?.fill(inside)
}
export const rebuild = name => { if (!name || tab === name) build() }

/* ---- pages ---- */

/** Turns a label into a field for a moment. */
export function rename(label, value, done) {
  const input = el('input.rename', { value, spellcheck: false })
  let over = false
  const end = keep => { if (over) return; over = true; input.replaceWith(label); const v = input.value.trim(); if (keep && v && v !== value) done(v) }
  input.onblur = () => end(true)
  input.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') end(true); if (e.key === 'Escape') end(false) }
  input.onpointerdown = e => e.stopPropagation()
  input.ondblclick = input.onclick = e => e.stopPropagation()
  label.replaceWith(input)
  input.focus(); input.select()
}
export const newPage = async () => { if (S.pages.length >= 100) return; const [id] = await edit(['part', null, 'page', { name: words.page(S.pages.length + 1) }]); turnTo(S.pages.find(p => p.id === id)) }
const dropPage = p => { if (S.pages.length < 2) return; const next = S.pages[S.pages.indexOf(p) - 1] ?? S.pages[1]; if (p === S.page) turnTo(next); edit(['bin', p.id]) }
async function copyPage(p) {
  const [id] = await edit(['part', null, 'page', { name: words.copy(p.name), ...p.color ? { color: p.color } : {} }], ...p.frames.map(f => ['copy', f.id, '=0', null]), ['before', '=0', null, S.pages[S.pages.indexOf(p) + 1]?.id ?? null])
  turnTo(S.pages.find(q => q.id === id))
}
const pageMenu = (p, e, label) => { e.preventDefault(); menu([['Rename', () => rename(label, p.name, name => edit(['set', p.id, { name }]))], ['Duplicate', () => copyPage(p)], ['Copy link', () => tell('copy link', p)], ['Background…', p === S.page && (() => tell('page panel'))], S.picked.some(q => !q.id) && p !== S.page && ['Move the selection here', () => tell('to page', p)], '-', ['Delete', S.pages.length > 1 && (() => dropPage(p))]], e.clientX, e.clientY) }
on('to page', async p => { const things = S.picked.filter(q => !q.id).map(q => ['move', q.f.id, p.id, null]); await pick([]); edit(...things) })
on('rename', f => { const row = panel.querySelector(`[data-id="${f.id}"] .name`), label = f.label.firstChild; const at = f.label.hidden && row ? row : label; f.label.classList.add('renaming'); rename(at, f.name, name => edit(['set', f.id, { name }])); f.label.querySelector('input')?.addEventListener('blur', () => f.label.classList.remove('renaming')) })

function pages() {
  let from = null
  return el('section.pages', {}, el('h4', {}, 'Pages', el('i.gap'), button('search', 'Find', () => run('find')), button('plus', 'New page', newPage)), S.pages.map((p, i) => {
    const label = el('span.name', {}, p.name)
    return el('div.row' + (p === S.page ? '.on' : ''), {
      draggable: true, onclick: () => p !== S.page && turnTo(p), ondblclick: () => rename(label, p.name, name => edit(['set', p.id, { name }])), oncontextmenu: e => pageMenu(p, e, label),
      ondragstart: e => { from = p; e.dataTransfer.setData('text/plain', p.name) },
      ondragover: e => { e.preventDefault(); e.currentTarget.dataset.drop = e.offsetY < 14 ? 'before' : 'after' }, ondragleave: e => delete e.currentTarget.dataset.drop,
      ondrop: e => { e.preventDefault(); const next = e.offsetY < 14 ? p : S.pages[i + 1]; delete e.currentTarget.dataset.drop; if (from && from !== next) edit(['before', from.id, null, next?.id ?? null]) },
    }, icon('page'), label)
  }))
}

/* ---- the tree ---- */

const face = o => o.component ? 'component' : o.tag === 'copy' ? 'copy' : o.group ? 'group' : o.tag === 'img' || o.tag === 'picture' ? 'image' : o.tag === 'svg' ? 'pen' : !o.kids?.length && o.text ? 'text' : 'rect'
const title = o => o.name ?? (o.text && (!o.kids.length || /^(p|h[1-6]|span|a|button|label|li)$/.test(o.tag)) ? o.text : o.tag)
let rows = [], drawing = 0
async function layersPanel(box) {
  const list = el('div.tree.scrolls', { tabIndex: 0 })
  const find = el('input', { value: wanted, placeholder: 'Search layers', spellcheck: false, ariaLabel: 'Search layers', oninput: () => { wanted = find.value; fill() }, onkeydown: e => { e.stopPropagation(); if (e.key === 'Escape') { wanted = find.value = ''; fill(); find.blur() } } }), typing = document.activeElement?.ariaLabel === 'Search layers'
  box.append(pages(), el('section.layers', {}, el('h4', {}, 'Layers', el('i.gap'), button('fold', 'Close all', () => tell('fold')), button('plus', 'New frame', () => tell('new frame'))), list), el('label.search', {}, icon('search'), find))
  if (typing) find.focus()
  list.onkeydown = keys
  list.onpointerleave = () => { marks.hover = null; draw() }
  await fill(list)
}
const unfolded = (id, on_) => { on_ ? open.add(id) : open.delete(id); kept.set('open', [...open].slice(-500)) }
let wanted = ''
async function fill(list = panel.querySelector('.tree')) {
  if (!list) return
  const mine = ++drawing, all = [], fits = name => !wanted || (name ?? '').toLowerCase().includes(wanted.toLowerCase())
  const walk = (list, f, deep, parent) => [...list].reverse().forEach(o => { if (fits(title(o))) all.push({ f, o, deep: wanted ? 1 : deep, parent }); if (o.kids.length && (wanted || open.has(o.id))) walk(o.kids, f, deep + 1, o) })
  for (const f of [...S.frames].reverse()) { const at = all.length; if (wanted || open.has(f.id)) walk((await tree(f)).all, f, 1, null); if (fits(f.name) || all.length > at) all.splice(at, 0, { f, o: null, deep: 0 }) }
  if (mine !== drawing) return
  rows = all
  const top = list.scrollTop
  list.replaceChildren(...all.map(row))
  list.scrollTop = top
  mark()
}
function row({ f, o, deep, parent }, i) {
  const id = o?.id ?? f.id, folds = o ? o.kids.length > 0 : true, hidden = o ? o.hidden : f.hidden, locked = o ? o.locked : f.locked, label = el('span.name', {}, o ? title(o) : f.name)
  const flip = (key, now) => e => { e.stopPropagation(); edit(o ? ['set', id, { ['@data-o-' + key]: now ? null : '1' }] : ['set', id, { [key]: now ? null : true }]) }
  const r = el('div.row' + (hidden ? '.faint' : '') + (o ? '' : '.frame'), {
    'data-id': id, draggable: true, style: { '--deep': deep },
    onclick: e => choose(i, e), ondblclick: () => rename(label, label.textContent, name => edit(['set', id, { [o ? '@data-o-name' : 'name']: name }])),
    oncontextmenu: async e => { e.preventDefault(); if (!S.picked.some(p => (p.id ?? p.f.id) === id)) await pick({ f, id: o?.id ?? null }); tell('layer menu', { x: e.clientX, y: e.clientY }) },
    onpointerenter: async () => { marks.hover = { f, id: o?.id ?? null }; if (o) { const { talk } = await import('./view.js'), { infos } = await import('./pick.js'), [i] = await talk(f, 'info', [o.id]) ?? []; if (i) infos.set(o.id, i) } draw() },
    ondragstart: e => { dragging = i; e.dataTransfer.setData('text/plain', label.textContent); if (!S.picked.some(p => (p.id ?? p.f.id) === id)) pick({ f, id: o?.id ?? null }) },
    ondragover: e => { e.preventDefault(); r.dataset.drop = spot(e, o) }, ondragleave: () => delete r.dataset.drop, ondrop: e => { e.preventDefault(); const how = spot(e, o); delete r.dataset.drop; drop(rows[i], how) },
  }, button(open.has(id) ? 'down' : 'right', 'Open', e => { e.stopPropagation(); unfolded(id, !open.has(id)); fill() }, { cls: 'fold' + (folds ? '' : ' none') }), icon(o ? face(o) : f.loose ? 'rect' : 'frame'), label, o?.class && title(o) === o.tag ? el('small', {}, o.class.split(' ')[0]) : null, !o && S.busy?.has(f.id) ? el('em', { style: { '--who': S.busy.get(f.id) } }, 'designing…') : null,
  button(locked ? 'lock' : 'unlock', locked ? 'Unlock' : 'Lock', flip('locked', locked), { cls: 'mark' + (locked ? ' is' : '') }), button(hidden ? 'hidden' : 'eye', hidden ? 'Show' : 'Hide', flip('hidden', hidden), { cls: 'mark' + (hidden ? ' is' : '') }))
  return r
}
const spot = (e, o) => { const h = e.currentTarget.offsetHeight, y = e.offsetY; return y < h * 0.3 ? 'before' : y > h * 0.7 && o ? 'after' : 'in' }
let dragging = null
// The list shows the front one first, so "before" in the list is "after" in the page.
async function drop({ f, o, parent }, how) {
  const from = rows[dragging]
  if (from?.o && !o) how = 'in'
  if (!from || from.o && from.o === o) return
  if (!from.o) { if (o) return; const i = S.frames.indexOf(f); return edit(['before', from.f.id, S.page.id, S.frames[how === 'before' ? i + 1 : i]?.id ?? null]) }
  const mine = S.picked.filter(p => p.id && p.f === from.f), into_ = how === 'in' ? o?.id ?? body(f) : parent?.id ?? body(f)
  const next = how === 'in' ? null : how === 'after' ? o.id : (await tree(f)).of.get(o.id)?.row[(await tree(f)).of.get(o.id).at + 1]?.id ?? null
  const things = [], { talk } = await import('./view.js')
  for (const p of mine) {
    things.push(['before', p.id, into_, next === p.id ? null : next])
    if (p.f !== f) { const css = (await talk(p.f, 'carry', { id: p.id }))?.css; if (css) things.push(['add', p.id, 0, `<style data-o-carried>${css}</style>`]) }
  }
  if (o && how === 'in') unfolded(o.id, true)
  await edit(...things)
  pick(mine.map(p => ({ f, id: p.id })))
}
function choose(i, e) {
  const { f, o } = rows[i], one = { f, id: o?.id ?? null }
  if (e.shiftKey && last !== null && rows[last]) { const [a, b] = [Math.min(last, i), Math.max(last, i)]; return pick(rows.slice(a, b + 1).filter(r => !r.o === !o).map(r => ({ f: r.f, id: r.o?.id ?? null }))) }
  last = i
  pick(one, e.metaKey || e.ctrlKey)
}
function keys(e) {
  const i = rows.findIndex(r => S.picked.some(p => (p.id ?? p.f.id) === (r.o?.id ?? r.f.id))), r = rows[i], id = r && (r.o?.id ?? r.f.id)
  const go = i => rows[i] && (last = i, pick({ f: rows[i].f, id: rows[i].o?.id ?? null }))
  const done = { ArrowDown: () => e.altKey ? run('backward') : go(i + 1), ArrowUp: () => e.altKey ? run('forward') : go(i - 1), ArrowRight: () => { unfolded(id, true); fill() }, ArrowLeft: () => { if (open.has(id)) { unfolded(id, false); fill() } else go(rows.findIndex(q => q.f === r?.f && q.o === (r.parent ?? null))) }, Enter: () => { const b = pickedBounds(); b && centre(b) } }[e.key]
  if (!done || !r && e.key !== 'ArrowDown') return
  e.preventDefault(); e.stopPropagation()
  done()
}
function mark() {
  const ids = new Set(S.picked.map(p => p.id ?? p.f.id))
  for (const r of panel.querySelectorAll('.tree .row')) r.classList.toggle('on', ids.has(r.dataset.id))
}
on('picked', async () => {
  // What is selected on the canvas opens in the tree.
  let news = false
  for (const p of S.picked.slice(0, 20)) if (p.id && tab === 'layers') { const t = (await tree(p.f)).of.get(p.id); for (let o = t?.parent; o; o = null) if (!open.has(o.id)) { news = true; let up = o; while (up) { open.add(up.id); up = (await tree(p.f)).of.get(up.id)?.parent } } if (!open.has(p.f.id)) { open.add(p.f.id); news = true } }
  if (news) await fill()
  mark()
  panel.querySelector('.tree .row.on')?.scrollIntoView({ block: 'nearest' })
})
on('fold', () => { open.clear(); kept.set('open', []); fill() })
let soon
on('touched', c => { if (tab !== 'layers' || panel.hidden) return; clearTimeout(soon); soon = setTimeout(() => c.outline ? build() : fill(), 30) })
on('page', build)
on('options', build)
on('new frame', async at => {
  const { room, toCanvas } = await import('./view.js')
  if (!at) { const [x, y, w, h] = room(), c = toCanvas(x + w / 2, y + h / 2), right = S.frames.length ? Math.max(...S.frames.map(f => f.x + f.w)) + 80 : c[0] - 201; at = [right, S.frames.length ? Math.min(...S.frames.map(f => f.y)) : c[1] - 437] }
  const f = await newFrame({ x: at[0], y: at[1], w: 402, h: 874 }), { centre } = await import('./view.js')
  centre([f.x, f.y, f.x + f.w, f.y + f.h])
})
addTab('layers', 'layers', 'Layers', layersPanel)
export { frameMenu }
