// The pen, and changing a line afterwards. A line is a list of rows of points; a point has its place and two handles, seen from the point.
import { $, S, edit, notice, on, round, tell } from './base.js'
import { cam, frameAt, into, outof, talk, toCanvas, toScreen } from './view.js'
import { draw, marks, pick, infos } from './pick.js'
import { addShape, drag, setTool, snap } from './hands.js'
import { guides } from './guides.js'

/* ---- a path as text, and as points ---- */

const N = '([-+]?(?:\\d*\\.\\d+|\\d+\\.?)(?:e[-+]?\\d+)?)[\\s,]*', BOW = new RegExp(N + N + N + '([01])[\\s,]*([01])[\\s,]*' + N + N, 'gi')
export function read(d) {
  // The two yes-or-no's of a bow may stand against what follows: "a1 1 0 01.5.5".
  d = d.replace(/a[^a-df-z]*/gi, a => a[0] + a.slice(1).replace(BOW, '$1 $2 $3 $4 $5 $6 $7 '))
  const rows = [], parts = d.match(/[a-z]|-?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/gi) ?? []
  let i = 0, cmd = '', x = 0, y = 0, row = null, last = '', cx = 0, cy = 0
  const n = () => +parts[i++]
  const to = (X, Y, o, inn) => { if (!row) rows.push(row = { points: [{ x, y }] }); if (o) row.points.at(-1).o = o; row.points.push({ x: X, y: Y, ...inn && { i: inn } }); x = X; y = Y }
  while (i < parts.length) {
    if (/[a-z]/i.test(parts[i])) cmd = parts[i++]
    const r = cmd === cmd.toLowerCase(), c = cmd.toUpperCase(), ox = r ? x : 0, oy = r ? y : 0
    if (c === 'M') { x = n() + ox; y = n() + oy; rows.push(row = { points: [{ x, y }] }); cmd = r ? 'l' : 'L' }
    else if (c === 'L') to(n() + ox, n() + oy)
    else if (c === 'H') to(n() + ox, y)
    else if (c === 'V') to(x, n() + oy)
    else if (c === 'C' || c === 'S') {
      const a = c === 'C' ? [n() + ox, n() + oy] : 'CS'.includes(last) ? [2 * x - cx, 2 * y - cy] : [x, y], b = [n() + ox, n() + oy], e = [n() + ox, n() + oy], [sx, sy] = [x, y]
      to(...e, [a[0] - sx, a[1] - sy], [b[0] - e[0], b[1] - e[1]]); [cx, cy] = b
    } else if (c === 'Q' || c === 'T') {
      const q = c === 'Q' ? [n() + ox, n() + oy] : 'QT'.includes(last) ? [2 * x - cx, 2 * y - cy] : [x, y], e = [n() + ox, n() + oy], [sx, sy] = [x, y]
      to(...e, [(q[0] - sx) * 2 / 3, (q[1] - sy) * 2 / 3], [(q[0] - e[0]) * 2 / 3, (q[1] - e[1]) * 2 / 3]); [cx, cy] = q
    } else if (c === 'A') arc(n(), n(), n(), n(), n(), n() + ox, n() + oy)
    else if (c === 'Z') {
      if (row) {
        row.closed = true
        const [a, b] = [row.points[0], row.points.at(-1)]
        if (row.points.length > 1 && Math.hypot(a.x - b.x, a.y - b.y) < 1e-6) { if (b.i) a.i = b.i; row.points.pop() }
        x = a.x; y = a.y; row = null
      }
    } else i++
    last = c
  }
  // A bow of an ellipse, as curves of at most a quarter each.
  function arc(rx, ry, turn, large, sweep, X, Y) {
    if (!rx || !ry) return to(X, Y)
    const p = turn * Math.PI / 180, cos = Math.cos(p), sin = Math.sin(p), dx = (x - X) / 2, dy = (y - Y) / 2, x1 = cos * dx + sin * dy, y1 = -sin * dx + cos * dy, big = Math.sqrt(Math.max(1, (x1 / rx) ** 2 + (y1 / ry) ** 2))
    rx = Math.abs(rx) * big; ry = Math.abs(ry) * big
    const s = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * ry) ** 2 / ((rx * y1) ** 2 + (ry * x1) ** 2) - 1)), a = s * rx * y1 / ry, b = -s * ry * x1 / rx, mx = cos * a - sin * b + (x + X) / 2, my = sin * a + cos * b + (y + Y) / 2
    const from = Math.atan2((y1 - b) / ry, (x1 - a) / rx); let by = Math.atan2((-y1 - b) / ry, (-x1 - a) / rx) - from
    if (sweep && by < 0) by += 2 * Math.PI; if (!sweep && by > 0) by -= 2 * Math.PI
    const count = Math.ceil(Math.abs(by) / (Math.PI / 2) - 1e-9), step = by / count, k = 4 / 3 * Math.tan(step / 4)
    for (let j = 0; j < count; j++) {
      const at = from + j * step, end = at + step, turn_ = (u, v) => [cos * u * rx - sin * v * ry, sin * u * rx + cos * v * ry], e = turn_(Math.cos(end), Math.sin(end))
      to(e[0] + mx, e[1] + my, turn_(-k * Math.sin(at), k * Math.cos(at)), turn_(k * Math.sin(end), -k * Math.cos(end)))
    }
  }
  return rows.filter(r => r.points.length > 1 || r.closed)
}
const at = v => round(v, 1000)
export function write(rows, dx = 0, dy = 0, sx = 1, sy = 1) {
  const p = (q, h = [0, 0]) => `${at((q.x + h[0] - dx) * sx)} ${at((q.y + h[1] - dy) * sy)}`
  return rows.map(({ points, closed }) => {
    const seg = (a, b) => a.o || b.i ? `C${p(a, a.o)} ${p(b, b.i)} ${p(b)}` : `L${p(b)}`
    return `M${p(points[0])}` + points.slice(1).map((q, i) => seg(points[i], q)).join('') + (closed ? (points.at(-1).o || points[0].i ? seg(points.at(-1), points[0]) : '') + 'Z' : '')
  }).join('')
}
/** The box a line really fills: also where a curve bows out past its points. */
export function extent(rows) {
  const xs = [], ys = []
  for (const { points, closed } of rows) points.forEach((a, i) => {
    xs.push(a.x); ys.push(a.y)
    const b = points[i + 1] ?? (closed ? points[0] : null)
    if (!b || !a.o && !b.i) return
    for (const [out, k, n] of [[xs, 'x', 0], [ys, 'y', 1]]) {
      const p0 = a[k], p1 = p0 + (a.o?.[n] ?? 0), p3 = b[k], p2 = p3 + (b.i?.[n] ?? 0), A = -p0 + 3 * p1 - 3 * p2 + p3, B = 2 * (p0 - 2 * p1 + p2), C = p1 - p0, D = B * B - 4 * A * C
      for (const t of Math.abs(A) < 1e-9 ? [-C / B] : D < 0 ? [] : [(-B + Math.sqrt(D)) / 2 / A, (-B - Math.sqrt(D)) / 2 / A]) if (t > 0 && t < 1) out.push((1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t * t * p2 + t ** 3 * p3)
    }
  })
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

/* ---- the pen ---- */

let row = null, tip = null, home = null
const onScreen = rows => write(rows.map(r => ({ ...r, points: r.points.map(p => { const [x, y] = toScreen([p.x, p.y]); return { x, y, ...p.i && { i: p.i.map(v => v * cam.z) }, ...p.o && { o: p.o.map(v => v * cam.z) } } }) })))
const dot = (p, cls = '') => { const [x, y] = toScreen([p.x, p.y]); return `<rect class="grip ${cls}" x="${x - 3.5}" y="${y - 3.5}" width="7" height="7"/>` }
const arm = (p, h) => { if (!h) return ''; const a = toScreen([p.x, p.y]), b = toScreen([p.x + h[0], p.y + h[1]]); return `<line class="arm" x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}"/><circle class="arm" cx="${b[0]}" cy="${b[1]}" r="3.5"/>` }
function sketch() {
  marks.extra = () => {
    if (!row) return ''
    const last = row.points.at(-1), next = tip && !row.closed ? { points: [...row.points, tip] } : row
    return `<path class="sketch" d="${onScreen([next])}"/>${row.points.map(p => dot(p)).join('')}${arm(last, last.o)}${arm(last, last.i)}`
  }
  draw()
}
const near = (p, e) => { const [x, y] = toScreen([p.x, p.y]); return Math.hypot(x - e.clientX, y - e.clientY) < 7 }
function spot(e) {
  let [x, y] = toCanvas(e.clientX, e.clientY)
  if (row && !e.altKey) { const hit = row.points.find(p => near(p, e)); if (hit) return { x: hit.x, y: hit.y } }
  const last = row?.points.at(-1)
  if (last && e.shiftKey) { const a = Math.round(Math.atan2(y - last.y, x - last.x) / (Math.PI / 4)) * Math.PI / 4, l = Math.hypot(x - last.x, y - last.y); return { x: last.x + Math.cos(a) * l, y: last.y + Math.sin(a) * l } }
  const s = e.altKey ? { dx: 0, dy: 0 } : snap([x, y, x, y], [], guides(), 8 / cam.z, [[x], [y]])
  return { x: x + s.dx, y: y + s.dy }
}
export function penDown(e) {
  const p = spot(e)
  if (!row) { row = { points: [] }; home = frameAt([p.x, p.y], f => !f.loose) }
  const first = row.points[0], closing = row.points.length > 1 && near(first, e) && !e.altKey
  const one = closing ? first : p
  if (closing) row.closed = true
  else row.points.push(one)
  tip = null
  sketch()
  drag(e, {
    move(m) {
      const [x, y] = toCanvas(m.clientX, m.clientY), h = [x - one.x, y - one.y]
      if (!m.altKey || closing) one.i = [-h[0], -h[1]]
      if (!closing) one.o = h
      sketch()
    },
    end() { closing ? penDone() : sketch() },
    cancel() { row = null; sketch() },
  })
}
export const penMove = e => { if (row) { tip = spot(e); sketch() } }
export const penBusy = () => !!row
/** Enter: the line is finished. */
export async function penDone() {
  const done = row, f = home
  row = tip = null
  marks.extra = ''
  setTool('select')
  if (!done || done.points.length < 2) return draw()
  const [l, t, r, b] = extent([done]), w = Math.max(1, r - l), h = Math.max(1, b - t)
  await addShape(f, { x: round(l), y: round(t), w: round(w), h: round(h), name: 'Line' }, place =>
    `<svg data-o-draw="path" viewBox="0 0 ${round(w)} ${round(h)}" preserveAspectRatio="none" style="position:absolute;${place}overflow:visible"><path d="${write([done], l, t)}" fill="${done.closed ? '#d9d9d9' : 'none'}" stroke="#111111" stroke-width="${done.closed ? 0 : 2}" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`)
}
export function penBack() { if (row) { row.points.pop(); if (!row.points.length) row = null; sketch() } }
export function penOver() { if (row) { row = tip = null; marks.extra = ''; draw() } }

/* ---- changing a line ---- */

// S.path_: { f, id (the svg), kids: [{ id, rows }], sel: [kid, row, point] }. Its points stand on the canvas; saving brings them back into the svg.
export async function startPath(f, id) {
  const i = (await talk(f, 'info', [id]))?.[0], paths = await talk(f, 'paths', id)
  if (!i || !paths?.length) return notice('This shape has no line to change.')
  const at = await place(f, id, i), [bx, by, bw, bh] = paths[0].view ?? [0, 0, at.w, at.h], sx = at.w / bw, sy = at.h / bh
  const kids = paths.map(p => ({ id: p.id, d: p.d, rows: read(p.d).map(r => ({ ...r, points: r.points.map(q => moved(q, (x, y) => at.out((x - bx) * sx, (y - by) * sy))) })) }))
  S.path_ = { f, id, kids, sel: null, at }
  show()
}
/** A point and its handles, by a rule for places. */
const moved = (q, rule) => { const [x, y] = rule(q.x, q.y), arm = h => { const [X, Y] = rule(q.x + h[0], q.y + h[1]); return [X - x, Y - y] }; return { x, y, ...q.i && { i: arm(q.i) }, ...q.o && { o: arm(q.o) } } }
/** Where the shape lies, turned and mirrored as it is: from a place in it to one on the canvas (`out`) and back (`into`). */
async function place(f, id, i) {
  const { look } = (await talk(f, 'read', { ids: [id], props: ['width', 'height'] }))[0], w = parseFloat(look.width) || i.w, h = parseFloat(look.height) || i.h
  const [a, b, , d] = i.quad.map(q => outof(f, q)), X = [(b[0] - a[0]) / w, (b[1] - a[1]) / w], Y = [(d[0] - a[0]) / h, (d[1] - a[1]) / h], D = X[0] * Y[1] - X[1] * Y[0] || 1
  return { w, h, left: i.left, top: i.top, out: (x, y) => [a[0] + X[0] * x + Y[0] * y, a[1] + X[1] * x + Y[1] * y], into: (x, y) => { x -= a[0]; y -= a[1]; return [(x * Y[1] - y * Y[0]) / D, (y * X[0] - x * X[1]) / D] } }
}
function show() {
  marks.quiet = true
  marks.extra = () => {
    const p = S.path_
    if (!p) return ''
    let out = ''
    for (const k of p.kids) { out += `<path class="sketch" d="${onScreen(k.rows)}"/>`; for (const r of k.rows) for (const q of r.points) out += p.sel === q ? arm(q, q.i) + arm(q, q.o) + dot(q, 'chosen') : dot(q) }
    return out
  }
  draw()
}
export function endPath() { if (!S.path_) return; S.path_ = null; marks.quiet = false; marks.extra = ''; draw() }
async function save() {
  // In the shape itself the line lies straight; the box around it turns about its middle.
  const { f, id, at } = S.path_, kids = S.path_.kids.map(k => ({ id: k.id, rows: k.rows.map(r => ({ ...r, points: r.points.map(q => moved(q, at.into)) })) }))
  const [l, t, r, b] = extent(kids.flatMap(k => k.rows)), w = Math.max(1, r - l), h = Math.max(1, b - t), middle = at.out(l + w / 2, t + h / 2)
  const size = f.loose ? [['set', f.id, { x: round(middle[0] - w / 2), y: round(middle[1] - h / 2), w: round(w), h: round(h) }]] : []
  const [x, y] = into(f, middle), [ox, oy] = into(f, at.out(at.w / 2, at.h / 2))
  await edit(...size, ['set', id, { '@viewBox': `0 0 ${round(w)} ${round(h)}`, ...f.loose ? {} : { $left: round(at.left + at.w / 2 + x - ox - w / 2) + 'px', $top: round(at.top + at.h / 2 + y - oy - h / 2) + 'px', $width: round(w) + 'px', $height: round(h) + 'px' } }], ...kids.map(k => ['set', k.id, { '@d': write(k.rows, l, t) }]))
  const now = (await talk(f, 'info', [id]))?.[0]
  if (S.path_ && now) S.path_.at = await place(f, id, now)
}
const all = () => S.path_.kids.flatMap(k => k.rows.flatMap(r => r.points.map(p => ({ k, r, p }))))
on('path press', e => {
  const P = S.path_, [x, y] = toCanvas(e.clientX, e.clientY), sel = P.sel
  const hand = sel && ['i', 'o'].find(h => sel[h] && near({ x: sel.x + sel[h][0], y: sel.y + sel[h][1] }, e))
  const hit = all().find(({ p }) => near(p, e))
  if (hand) return drag(e, {
    move(m) {
      let h = toCanvas(m.clientX, m.clientY).map((v, n) => v - [sel.x, sel.y][n])
      if (m.shiftKey) { const a = Math.round(Math.atan2(h[1], h[0]) / (Math.PI / 4)) * Math.PI / 4, l = Math.hypot(...h); h = [Math.cos(a) * l, Math.sin(a) * l] }
      sel[hand] = h
      const other = hand === 'i' ? 'o' : 'i'
      if (!m.altKey && sel[other]) { const l = Math.hypot(...sel[other]), n = Math.hypot(...h) || 1; sel[other] = [-h[0] / n * l, -h[1] / n * l] }
      show()
    },
    end: (up, did) => { show(); did && save() },
  }, 0)
  if (hit) {
    const { p } = hit, from = [p.x, p.y]
    P.sel = p
    show()
    return drag(e, { move(m, dx, dy) { if (m.shiftKey) Math.abs(dx) > Math.abs(dy) ? dy = 0 : dx = 0; p.x = from[0] + dx / cam.z; p.y = from[1] + dy / cam.z; show() }, end: (up, did) => { show(); did && save() } })
  }
  const on_ = onLine(x, y)
  if (on_) {
    // A press on the line itself makes a point there, without changing its shape.
    const { r, i, t } = on_, a = r.points[i], b = r.points[(i + 1) % r.points.length], mix = (p, q) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]
    const p0 = [a.x, a.y], p1 = [a.x + (a.o?.[0] ?? 0), a.y + (a.o?.[1] ?? 0)], p3 = [b.x, b.y], p2 = [b.x + (b.i?.[0] ?? 0), b.y + (b.i?.[1] ?? 0)], q0 = mix(p0, p1), q1 = mix(p1, p2), q2 = mix(p2, p3), r0 = mix(q0, q1), r1 = mix(q1, q2), m = mix(r0, r1), curve = a.o || b.i
    const one = { x: m[0], y: m[1], ...curve && { i: [r0[0] - m[0], r0[1] - m[1]], o: [r1[0] - m[0], r1[1] - m[1]] } }
    if (curve) { a.o = [q0[0] - a.x, q0[1] - a.y]; b.i = [q2[0] - b.x, q2[1] - b.y] }
    r.points.splice(i + 1, 0, one)
    P.sel = one
    show()
    const from = [one.x, one.y]
    return drag(e, { move(m, dx, dy) { one.x = from[0] + dx / cam.z; one.y = from[1] + dy / cam.z; show() }, end: () => { show(); save() } })
  }
  endPath()
  pick([])
})
function onLine(x, y) {
  let best = null
  for (const k of S.path_.kids) for (const r of k.rows) r.points.forEach((a, i) => {
    const b = r.points[i + 1] ?? (r.closed ? r.points[0] : null)
    if (!b) return
    for (let n = 1; n < 40; n++) {
      const t = n / 40, u = 1 - t, X = u ** 3 * a.x + 3 * u * u * t * (a.x + (a.o?.[0] ?? 0)) + 3 * u * t * t * (b.x + (b.i?.[0] ?? 0)) + t ** 3 * b.x, Y = u ** 3 * a.y + 3 * u * u * t * (a.y + (a.o?.[1] ?? 0)) + 3 * u * t * t * (b.y + (b.i?.[1] ?? 0)) + t ** 3 * b.y, d = Math.hypot(X - x, Y - y) * cam.z
      if (d < 6 && (!best || d < best.d)) best = { d, r, i, t }
    }
  })
  return best
}
// A double click on a point: from corner to curve and back.
on('path double', e => {
  const hit = all().find(({ p }) => near(p, e))
  if (!hit) return
  const { r, p } = hit, i = r.points.indexOf(p), a = r.points[i - 1] ?? r.points.at(-1), b = r.points[i + 1] ?? r.points[0]
  if (p.i || p.o) { delete p.i; delete p.o } else { const d = [(b.x - a.x) / 6, (b.y - a.y) / 6]; p.i = [-d[0], -d[1]]; p.o = d }
  show(); save()
})
export function dropPoint() {
  const P = S.path_
  if (!P?.sel) return
  for (const k of P.kids) { for (const r of k.rows) r.points = r.points.filter(p => p !== P.sel); k.rows = k.rows.filter(r => r.points.length > 1) }
  P.sel = null
  if (!P.kids.some(k => k.rows.length)) { endPath(); return tell('delete') }
  show(); save()
}
on('page', () => { penOver(); endPath() })
