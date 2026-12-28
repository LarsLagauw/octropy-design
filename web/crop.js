// Cropping a picture: it shows whole, the part that stays is bright. Drag the picture under it, zoom, or pull the edges.
import { $, S, button, clamp, edit, el, on, round, tell } from './base.js'
import { talk, toScreen, outof, cam } from './view.js'
import { info, measure, pick } from './pick.js'
import { drag } from './hands.js'
import { readFills, writeFills } from './fields.js'

let now = null
const px = v => round(v) + 'px'
on('crop', async p => {
  p ??= S.picked[0]
  if (!p) return
  await end(false)
  await pick({ f: p.f, id: p.f.loose && !p.id ? null : p.id })
  const id = p.id ?? (await (await import('./edits.js')).tree(p.f)).all[0]?.id, i = (await talk(p.f, 'info', [id]))?.[0], [r] = await talk(p.f, 'read', { ids: [id], props: ['object-fit', 'object-position', 'background-image', 'background-color', 'background-size', 'background-position', 'background-repeat', 'background-blend-mode'] })
  if (!i || !r) return
  const fills = r.tag === 'img' ? null : readFills(r.look), n = fills?.findIndex(f => f.kind === 'image'), src = fills ? fills[n]?.src : r.attrs.src
  if (!src) return
  const img = new Image; img.src = src; await img.decode().catch(() => 0)
  if (!img.naturalWidth) return
  const [W, H] = [img.naturalWidth, img.naturalHeight], { w, h } = i, size = fills ? fills[n].size ?? 'auto' : r.look['object-fit'], place = (fills ? fills[n].position : r.look['object-position']) ?? '50% 50%'
  const s = /cover/.test(size) ? Math.max(w / W, h / H) : /contain|scale/.test(size) ? Math.min(w / W, h / H) : null, part = (v, all) => /%$/.test(v) ? parseFloat(v) / 100 * all : parseFloat(v) || 0
  let [pw, ph] = s ? [W * s, H * s] : /fill/.test(size) ? [w, h] : /auto|none/.test(size) ? [W, H] : (([a, b]) => [part(a, w), b && b !== 'auto' ? part(b, h) : part(a, w) * H / W])(size.split(' '))
  const at = (v, room) => ({ left: 0, top: 0, center: room / 2, right: room, bottom: room }[v] ?? part(v, room)), [a, b = 'center'] = place.split(' ')
  now = { f: p.f, id, i, src, fills, n, tag: r.tag, alt: r.attrs.alt ?? '', box: { x: 0, y: 0, w, h }, pic: { x: at(a, w - pw), y: at(b, h - ph), w: pw, h: ph }, turned: Math.abs((p.f.r ?? 0) + i.turn) > 0.01 }
  now.el = el('div#crop', {}, el('img.ghost', { src }), el('div.window', {}, el('img', { src })), ...[[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [1, 0], [0, 1], [-1, 0]].filter(() => !now.turned).map(([x, y]) => el('i', { 'data-x': x, 'data-y': y })))
  now.bar = el('div.island.cropbar', {}, button('minus', 'Smaller', () => zoom(1 / 1.1)), button('plus', 'Larger', () => zoom(1.1)), button('Cancel', 'Cancel', () => end(false)), button('Done', 'Done', () => end(true), { cls: 'main' }))
  $('stage').append(now.el); document.body.append(now.bar)
  now.el.onpointerdown = press
  now.el.onwheel = e => { e.preventDefault(); e.stopPropagation(); zoom(Math.exp(-clamp(e.deltaY, -40, 40) * 0.01)) }
  addEventListener('keydown', keys, true)
  $('stage').classList.add('cropping')
  place_()
})
/** Pulls one side or corner of a picture at once, and keeps it when let go. */
on('crop by', async ({ e, x, y }) => {
  let last = null, done = false
  const start = [e.clientX, e.clientY], pull_ = () => { if (!now || !last) return; const n = { ...from }, dx = (last.clientX - start[0]) / cam.z, dy = (last.clientY - start[1]) / cam.z; if (x) { n.w = Math.max(4, from.w + x * dx); if (x < 0) n.x = from.x + from.w - n.w } if (y) { n.h = Math.max(4, from.h + y * dy); if (y < 0) n.y = from.y + from.h - n.h } now.box = n; place_() }
  let from
  drag(e, { move(m) { last = m; pull_() }, end() { done = true; if (from) end(!!last) } }, 1)
  await Promise.all(tell('crop', S.picked[0]) ?? [])
  from = { ...now?.box }; pull_()
  if (done) end(!!last)
})
export const cropping = () => now
function place_() {
  if (!now) return
  const { el: e, box, pic, f, i } = now, [x, y] = toScreen(outof(f, i.quad[0])), z = cam.z, set = (o, r) => Object.assign(o.style, { left: px(r.x * z), top: px(r.y * z), width: px(r.w * z), height: px(r.h * z) })
  e.style.transform = `translate(${x}px,${y}px) rotate(${(f.r ?? 0) + i.turn}deg)`
  set(e.querySelector('.ghost'), pic); set(e.querySelector('.window'), box); set(e.querySelector('.window img'), { ...pic, x: pic.x - box.x, y: pic.y - box.y })
  for (const g of e.querySelectorAll('i')) Object.assign(g.style, { left: px((box.x + box.w * (1 + +g.dataset.x) / 2) * z), top: px((box.y + box.h * (1 + +g.dataset.y) / 2) * z) })
  const r = e.querySelector('.window').getBoundingClientRect()
  now.bar.style.transform = `translate(${clamp(r.x + r.width / 2 - now.bar.offsetWidth / 2, 8, innerWidth - now.bar.offsetWidth - 8)}px,${clamp(r.bottom + 14, 8, innerHeight - 50)}px)`
}
on('look', place_)
export function zoom(by) {
  const { pic, box } = now, k = clamp(pic.w * by, 8, 60000) / pic.w, cx = box.x + box.w / 2, cy = box.y + box.h / 2
  now.pic = { x: cx - (cx - pic.x) * k, y: cy - (cy - pic.y) * k, w: pic.w * k, h: pic.h * k }
  place_()
}
function press(e) {
  e.preventDefault(); e.stopPropagation()
  const { box, pic, f, i } = now, a = -((f.r ?? 0) + i.turn) * Math.PI / 180, gx = +e.target.dataset?.x, gy = +e.target.dataset?.y, grip = e.target.localName === 'i'
  drag(e, {
    move(m) {
      const X = (m.clientX - e.clientX) / cam.z, Y = (m.clientY - e.clientY) / cam.z, dx = X * Math.cos(a) - Y * Math.sin(a), dy = X * Math.sin(a) + Y * Math.cos(a)
      if (grip) {
        const n = { ...box }
        if (gx) { n.w = Math.max(4, box.w + gx * dx); if (gx < 0) n.x = box.x + box.w - n.w }
        if (gy) { n.h = Math.max(4, box.h + gy * dy); if (gy < 0) n.y = box.y + box.h - n.h }
        now.box = n
      } else {
        // It clicks onto the middle of what stays, unless ⌥ is held.
        const near = (v, mid) => !m.altKey && Math.abs(v - mid) < 6 / cam.z ? mid : v
        now.pic = { ...pic, x: near(pic.x + dx, box.x + (box.w - pic.w) / 2), y: near(pic.y + dy, box.y + (box.h - pic.h) / 2) }
      }
      place_()
    }, end() {},
  }, 1)
}
const keys = e => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); end(e.key === 'Enter') } }
export async function end(keep) {
  if (!now) return
  const { el: e, bar, f, id, i, src, fills, n, tag, alt, box, pic } = now
  now = null
  e.remove(); bar.remove(); removeEventListener('keydown', keys, true); $('stage').classList.remove('cropping')
  if (!keep) return
  // In parts of the box, so that it also holds when the box gets another size.
  const share = (v, room) => Math.abs(room) < 0.01 ? '50%' : round(v / room * 100, 1000) + '%', size = `${round(pic.w / box.w * 100, 1000)}% ${round(pic.h / box.h * 100, 1000)}%`, position = `${share(pic.x - box.x, box.w - pic.w)} ${share(pic.y - box.y, box.h - pic.h)}`
  const all = fills ? fills.with(n, { ...fills[n], size, position, repeat: 'no-repeat' }) : [{ kind: 'image', src, size, position, repeat: 'no-repeat', a: 1 }], look = Object.fromEntries(Object.entries(writeFills(all)).map(([k, v]) => ['$' + k, v])), moved = box.x || box.y || box.w !== i.w || box.h !== i.h
  const things = []
  let to = id
  if (tag === 'img') { things.push(['become', id, `<div role="img" aria-label="${alt.replace(/"/g, '&quot;')}" data-o-draw="rect"></div>`]); to = '=0' }
  things.push(['set', to, look])
  if (tag === 'img') { const own = (await talk(f, 'read', { ids: [id], props: [] }))[0].own; things.push(['set', to, { ...Object.fromEntries(Object.entries(own).filter(([k]) => !/^object/.test(k)).map(([k, v]) => ['$' + k, v])), $width: px(box.w), $height: px(box.h), ...moved && i.placed ? { $left: px(i.left + box.x), $top: px(i.top + box.y) } : {} }]) }
  else if (moved) things.push(['set', to, { $width: px(box.w), $height: px(box.h), ...i.placed && !f.loose ? { $left: px(i.left + box.x), $top: px(i.top + box.y) } : {} }])
  if (f.loose) things.push(['set', f.id, { x: round(f.x + box.x), y: round(f.y + box.y), w: round(box.w), h: round(box.h) }], ['set', to, { $left: '0', $top: '0', $width: '100%', $height: '100%' }])
  const made = await edit(...things)
  await pick({ f, id: f.loose ? null : made[0] ?? id }); await measure()
}
on('press', () => now && end(true))
on('page', () => end(false))
export { info, tell }
