// What is selected, and the lines drawn around it. The boxes of layers come from the frames themselves; they are asked again after every change.
import { $, S, el, on, round, tell } from './base.js'
import { cam, enter, into, outof, talk, toCanvas, toScreen } from './view.js'

/** Of every selected layer: where it is in its frame, and how it stands there (see `info` in frame.js). */
export const infos = new Map
export const marks = { hover: null, lines: [], drop: null, extra: '', more: [], box: null, quiet: false }

const same = (a, b) => a.f === b.f && a.id === b.id
/** Selects these things. `more`: adds them, or takes away what was selected already. */
export async function pick(list, more) {
  list = [list].flat().filter(p => p?.f)
  if (more) {
    const fresh = list.filter(p => !S.picked.some(q => same(p, q)))
    list = [...S.picked.filter(q => fresh.length || !list.some(p => same(p, q))), ...fresh]
    // Frames and layers do not go together; the last chosen decides.
    const last = list.at(-1)
    if (last) list = list.filter(p => !p.id === !last.id)
  }
  if (list.length === S.picked.length && list.every((p, i) => same(p, S.picked[i]))) return
  S.picked = list
  marks.hover = null
  for (const p of list) if (!p.f.hidden) enter(p.f)
  await measure()
  tell('picked')
}
export const layers = () => S.picked.filter(p => p.id)
export const frames = () => [...new Set(S.picked.map(p => p.f))]
export const wholeFrames = () => S.picked.filter(p => !p.id).map(p => p.f)
export const info = p => p.id ? infos.get(p.id) : null

export async function measure() {
  const by = new Map
  for (const p of S.picked) if (p.id) by.set(p.f, [...by.get(p.f) ?? [], p.id])
  if (by.size) await Promise.all([...by].map(async ([f, ids]) => {
    const all = await talk(f, 'info', ids)
    all?.forEach((one, i) => one ? infos.set(ids[i], one) : infos.delete(ids[i]))
    // What is gone is no longer selected.
    if (all?.includes(null)) { S.picked = S.picked.filter(p => p.f !== f || !p.id || infos.has(p.id)); tell('picked') }
  }))
  draw()
}

/* ---- boxes, all in points of the canvas ---- */

export const quadOf = p => p.id ? infos.get(p.id)?.quad.map(c => outof(p.f, c)) : [[0, 0], [p.f.w, 0], [p.f.w, p.f.h], [0, p.f.h]].map(c => outof(p.f, c))
export const around = points => { const xs = points.map(p => p[0]), ys = points.map(p => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }
/** The box to pull at: one thing in its own direction, several in an upright box around them. */
export function box() {
  const quads = S.picked.map(quadOf).filter(Boolean)
  if (!quads.length) return null
  if (S.picked.length === 1) {
    const [p] = S.picked, i = info(p), turn = (p.f.r ?? 0) + (i?.turn ?? 0)
    return { quad: quads[0], w: i ? i.w : p.f.w, h: i ? i.h : p.f.h, turn }
  }
  const [l, t, r, b] = around(quads.flat())
  return { quad: [[l, t], [r, t], [r, b], [l, b]], w: r - l, h: b - t, turn: 0, many: true }
}
export const pickedBounds = () => { const quads = S.picked.map(quadOf).filter(Boolean); return quads.length ? around(quads.flat()) : null }

const svg = $('marks'), badge = $('badge')
const poly = (quad, cls = '') => `<polygon class="${cls}" points="${quad.map(c => toScreen(c).map(v => round(v, 10)).join()).join(' ')}"/>`
// The canvas is blue as well: a line that shows what is selected has light round it.
export function draw() {
  const out = marks.more.map(f => f()), hover = marks.hover
  if (hover && !S.picked.some(p => same(p, hover))) { const quad = hover.quad?.map(c => outof(hover.f, c)) ?? quadOf(hover); if (quad) out.push(poly(quad, 'hover')) }
  const b = marks.quiet ? null : box()
  if (b && S.typing) out.push(poly(b.quad, 'typing'))
  else if (b) {
    if (b.many || S.picked.length > 1) for (const p of S.picked) { const q = quadOf(p); if (q) out.push(poly(q)) }
    out.push(poly(b.quad, 'picked'))
    const q = b.quad.map(toScreen), far = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]) > 14 || Math.hypot(q[2][0] - q[1][0], q[2][1] - q[1][1]) > 14
    if (far && canSize()) for (const [x, y] of q) out.push(`<rect class="grip" x="${round(x - 3.5, 10)}" y="${round(y - 3.5, 10)}" width="7" height="7" ${b.turn ? `transform="rotate(${b.turn} ${x} ${y})"` : ''}/>`)
  }
  for (const [x1, y1, x2, y2, cls = 'snap', text] of marks.lines) {
    const [a, c] = [toScreen([x1, y1]), toScreen([x2, y2])]
    out.push(`<line class="${cls}" x1="${a[0]}" y1="${a[1]}" x2="${c[0]}" y2="${c[1]}"/>`)
    if (text) out.push(`<text class="${cls}" x="${(a[0] + c[0]) / 2 + (x1 === x2 ? 5 : 0)}" y="${(a[1] + c[1]) / 2 - (y1 === y2 ? 5 : -4)}" ${x1 === x2 ? '' : 'text-anchor="middle"'}>${text}</text>`)
  }
  if (marks.box) { const [l, t, r, bottom] = marks.box; out.push(poly([[l, t], [r, t], [r, bottom], [l, bottom]], 'sweep')) }
  svg.innerHTML = out.join('') + (typeof marks.extra === 'function' ? marks.extra() : marks.extra)
  badge.hidden = !b || !!S.typing || S.mode !== 'design'
  if (!badge.hidden) {
    const [l, , r, bottom] = around(b.quad.map(toScreen))
    badge.textContent = `${round(b.w)} × ${round(b.h)}`
    badge.style.transform = `translate(${round((l + r) / 2, 1)}px,${round(bottom + 10, 1)}px) translateX(-50%)`
  }
}
export const canSize = () => !S.fixed && S.tool === 'select' && S.mode === 'design' && !S.picked.some(p => p.f.locked || info(p)?.locked || info(p)?.inline || info(p)?.svg)
/** What of the box stands under the pointer: a corner or edge to pull, or just outside a corner to turn. */
export function gripAt(x, y) {
  const b = canSize() && !S.typing && box()
  if (!b) return null
  const q = b.quad.map(toScreen), near = q.map(c => Math.hypot(c[0] - x, c[1] - y)), i = near.indexOf(Math.min(...near))
  const wide = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]), high = Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]), sides = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
  const inside = q.every(([ax, ay], n) => { const [bx, by] = q[(n + 1) % 4]; return (bx - ax) * (y - ay) - (by - ay) * (x - ax) >= 0 })
  if (near[i] < (Math.min(wide, high) < 24 && inside ? 3 : 7)) return { x: sides[i][0], y: sides[i][1], b }
  if (near[i] < 20 && !inside && !b.many) return { turn: true, b }
  for (let n = 0; n < 4; n++) {
    const [ax, ay] = q[n], [bx, by] = q[(n + 1) % 4], long = Math.hypot(bx - ax, by - ay) || 1, along = ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / long
    const off = Math.abs((x - ax) * (by - ay) - (y - ay) * (bx - ax)) / long
    if (along > 0 && along < long && off < ((n % 2 ? wide : high) < 24 && inside ? 1 : 5)) return { x: [0, 1, 0, -1][n], y: [-1, 0, 1, 0][n], b }
  }
  return null
}

/** The layer under a point of the screen, in the frame on top there. */
export async function layerAt(x, y, more) {
  const at = toCanvas(x, y), f = more?.f ?? S.frames.findLast(f => { const [a, b] = into(f, at); return !f.hidden && a >= 0 && b >= 0 && a <= f.w && b <= f.h })
  if (!f?.el.isConnected) return f ? { f, id: null } : null
  const [a, b] = into(f, at), hit = await talk(f, 'hit', { x: a, y: b, picked: S.picked.filter(p => p.f === f && p.id).map(p => p.id), ...more, f: undefined })
  if (hit) infos.set(hit.id, hit)
  return { f, id: hit?.id ?? null, hit, quad: hit?.quad }
}
on('look', draw)
// An edit is over when the boxes of what is selected are known again.
let measuring
S.settled = () => measuring
on('touched', () => { measuring = measure().then(() => tell('measured')) })
on('loaded', f => S.picked.some(p => p.f === f && p.id) && measure())
on('tool', draw)
