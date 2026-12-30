// Looking around: the camera, the frames in view, the rulers. What it remembers by itself is only how you looked.
import { $, MAX, MIN, RULER, S, TOP, ask, button, clamp, el, kept, on, tell } from './base.js'

const [stage, world, names, pixels] = ['stage', 'world', 'names', 'pixels'].map($)
export let cam = { x: 0, y: 0, z: 1 } // a point of the canvas stands on the screen at: point * z + (x, y)
export const toCanvas = (x, y) => [(x - cam.x) / cam.z, (y - cam.y) / cam.z]
export const toScreen = ([x, y]) => [x * cam.z + cam.x, y * cam.z + cam.y]

/* ---- a point in a frame, and on the canvas: a frame can be turned around its middle ---- */

const spin = (x, y, cx, cy, degrees) => {
  if (!degrees) return [x, y]
  const a = degrees * Math.PI / 180, c = Math.cos(a), s = Math.sin(a)
  return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]
}
export { spin }
export const into = (f, [x, y]) => { const [a, b] = spin(x, y, f.x + f.w / 2, f.y + f.h / 2, -(f.r ?? 0)); return [a - f.x, b - f.y] }
export const outof = (f, [x, y]) => spin(f.x + x, f.y + y, f.x + f.w / 2, f.y + f.h / 2, f.r ?? 0)
/** The frame on top at a point of the canvas. */
export const frameAt = ([x, y], so = () => true) => S.frames.findLast(f => { const [a, b] = into(f, [x, y]); return !f.hidden && !f.locked && a >= 0 && b >= 0 && a <= f.w && b <= f.h && so(f) })

const BLEED = 100 // also in frame.js

/* ---- speaking with a frame ---- */

const waits = new Map
let count = 0
const post = (f, message) => f.el.contentWindow?.postMessage({ design: 1, ...message }, '*')
/** Asks a frame something and waits for the answer; null when it is not there. */
export async function talk(f, what, value) {
  if (!f.el?.isConnected) return null
  await f.loaded
  const n = ++count
  return new Promise(done => {
    const late = setTimeout(() => { waits.delete(n); done(null) }, 3000)
    waits.set(n, { f, done: answer => { clearTimeout(late); done(answer) } })
    post(f, { n, what, with: value })
  })
}
addEventListener('message', ({ source, data }) => {
  if (!data?.design) return
  const f = S.frames.find(f => f.el?.contentWindow === source)
  if (!f) return
  if (data.n) { const w = waits.get(data.n); if (w?.f === f) { waits.delete(data.n); w.done(data.answer) } }
  else tell('frame says', { f, ...data })
})

/* ---- drawing what is in view ---- */

// The world is one layer while it moves. Its frames are painted into it at the zoom `grid`; the rest of the zoom is a transform of
// the layer, which costs no painting. At rest the two are the same, so everything is sharp. A frame always keeps its own size inside.
let grid = 0, drawn = {}, waiting = 0, sharpen, wake, keep, held = false, still
const send = (what, value) => S.frames.forEach(f => f.el.isConnected && post(f, { what, with: value }))
// WebKit cuts a layer larger than 2048 in tiles; only then a frame with a blur needs a layer of its own (web/frame.js).
const tiled = () => {
  const [l, t, r, b] = bounds(S.frames)
  return grid <= 2 && Math.max(r - l, b - t) * grid > 2000
}
const how = () => ({ outlines: !!S.options.outlines, close: !tiled() })
export const bounds = frames => [Math.min(...frames.map(f => f.x)), Math.min(...frames.map(f => f.y)), Math.max(...frames.map(f => f.x + f.w)), Math.max(...frames.map(f => f.y + f.h))]

export function look(next, now) {
  cam = next
  if (now) draw()
  else waiting ||= requestAnimationFrame(draw)
}
export const redraw = () => look(cam)
export const drawNow = () => waiting && draw()

/** Puts a frame where it stands, at the size it is painted at. */
export function place(f) {
  // A loose shape gets room around it: a thick line sticks out.
  const z = grid, b = f.loose ? BLEED : 0, w = f.w + 2 * b, h = f.h + 2 * b
  Object.assign(f.el.style, {
    width: w + 'px', height: h + 'px', left: (f.x - b) * z + 'px', top: (f.y - b) * z + 'px',
    transform: f.r ? `translate(${w / 2 * z}px,${h / 2 * z}px) rotate(${f.r}deg) scale(${z}) translate(${-w / 2}px,${-h / 2}px)` : `scale(${z})`,
  })
  f.el.style.setProperty('--hair', 1 / z + 'px') // A white frame on a white page still has an edge.
  title(f)
}
function title(f) {
  const z = cam.z
  Object.assign(f.label.style, { left: f.x * z + 'px', top: f.y * z - 24 + 'px', width: Math.max(f.w * z, 40) + 'px' })
}
function paint(z) {
  if (z === grid) return
  const was = how().close
  grid = z
  if (how().close !== was) send('how', how())
  S.frames.forEach(place)
}
// A layer costs memory (some 70 MB here), so it is there only while something moves.
export function moving(is) {
  clearTimeout(still)
  stage.classList.toggle('moving', is)
  if (is) still = setTimeout(moving, 1500, false)
}
const shift = () => world.style.transform = `translate(${cam.x}px,${cam.y}px) scale(${cam.z / grid})`

function draw() {
  cancelAnimationFrame(waiting)
  waiting = 0
  if (!S.page) return
  const { x, y, z } = cam, zoomed = z !== drawn.z
  const step = 2 ** Math.ceil(Math.log2(z) - 0.001)
  if (step > grid || step < grid / 2) paint(step)
  shift()
  names.style.transform = `translate(${x}px,${y}px)`
  for (const f of S.frames) { park(f); if (zoomed) title(f) }
  const dots = S.options.pixels ? clamp((z - 3) / 2, 0, 1) : 0
  pixels.hidden = !dots
  if (dots) {
    const from = v => ((v % z) + z) % z - z
    Object.assign(pixels.style, { opacity: dots, backgroundSize: `${z}px ${z}px`, transform: `translate(${from(x)}px,${from(y)}px)`, right: -z + 'px', bottom: -z + 'px' })
  }
  if (S.options.rulers && !document.body.classList.contains('bare')) rulers()
  if (zoomed && drawn.z) {
    if (!held) send('hold', held = true)
    clearTimeout(wake)
    wake = setTimeout(() => send('hold', held = false), 500)
  }
  if (drawn.z && (zoomed || x !== drawn.x || y !== drawn.y)) moving(true)
  drawn = { ...cam }
  clearTimeout(sharpen)
  sharpen = setTimeout(() => { paint(cam.z); shift() }, 100)
  clearTimeout(keep)
  keep = setTimeout(remember, 300)
  tell('look')
}
// A frame out of view is taken out, and loaded again when the view comes within half a window of it. One with scripts is
// only hidden: it may hold something somebody did in it. One that something is selected in stays.
function park(f) {
  const { x, y, z } = cam, w = stage.clientWidth, h = stage.clientHeight, more = f.r ? Math.hypot(f.w, f.h) / 2 : 0
  const l = x + (f.x - more) * z, t = y + (f.y - more) * z, r = x + (f.x + f.w + more) * z, b = y + (f.y + f.h + more) * z
  const near = f.scripted ? 0 : 0.5, off = f.hidden || r < -near * w || b < -near * h || l > w * (1 + near) || t > h * (1 + near)
  if (f.scripted && f.el.isConnected) f.el.style.visibility = off ? 'hidden' : ''
  else if (off === f.el.isConnected && !(off && !f.hidden && S.picked.some(p => p.f === f))) off ? f.el.remove() : enter(f)
  f.label.hidden = !!f.hidden || !!f.loose
}
export function enter(f) {
  if (f.el.isConnected) return
  clearTimeout(f.late)
  f.loaded = new Promise(done => f.el.addEventListener('load', () => { clearTimeout(f.late); f.stuck?.remove(); f.stuck = null; post(f, { what: 'how', with: how() }); done(); tell('loaded', f) }, { once: true }))
  world.append(f.el)
  // One that does not come says so, in its place.
  f.late = setTimeout(() => { if (!f.el.isConnected || f.stuck) return; f.stuck = el('div.stuck', {}, el('span', {}, 'This frame does not open.'), button('Try again', 'Try again', () => { f.stuck?.remove(); f.stuck = null; reload(f) }, { cls: 'box' })); world.append(f.stuck); Object.assign(f.stuck.style, { transform: f.el.style.transform, width: f.el.style.width, height: f.el.style.height }) }, 10000)
}
export const remember = () => S.page && kept.set(`view ${S.path} ${S.page.id}`, cam)

/* ---- moving the view ---- */

/** The part of the window that no panel or ruler covers. */
export function room() {
  const r = S.options.rulers ? RULER : 0
  if (document.body.classList.contains('bare')) return [0, TOP, stage.clientWidth, stage.clientHeight - TOP]
  const wide = id => { const p = $(id); return p && !p.hidden && p.childElementCount ? p.offsetWidth + 14 : 0 }
  const l = r + wide('left') + 52, t = r + TOP + 48, right = wide('right')
  return stage.clientWidth - l - right < 200 ? [r, t, stage.clientWidth - r, stage.clientHeight - t] : [l, t, stage.clientWidth - l - right, stage.clientHeight - t]
}
export function zoomAt(x, y, z) {
  z = clamp(z, MIN, MAX)
  const s = z / cam.z
  look({ x: x - (x - cam.x) * s, y: y - (y - cam.y) * s, z })
}
export const zoomTo = z => { const [x, y, w, h] = room(); zoomAt(x + w / 2, y + h / 2, z) }
/** Shows a part of the canvas as large as it goes, with some room around it. */
export function show([l, t, r, b], pad = 80, most = MAX) {
  let [x, y, wide, high] = room(), w = r - l, h = b - t
  if (wide <= pad * 2) [x, wide] = [0, stage.clientWidth]
  if (high <= pad * 2) [y, high] = [0, stage.clientHeight]
  const z = clamp(Math.min((wide - pad * 2) / Math.max(1, w), (high - pad * 2) / Math.max(1, h)), MIN, most)
  look({ x: x + (wide - w * z) / 2 - l * z, y: y + (high - h * z) / 2 - t * z, z })
}
export const fit = most => S.frames.length ? show(bounds(S.frames), 80, most) : look({ x: 0, y: 0, z: 1 })
/** Brings something into the middle without changing the zoom. */
export function centre([l, t, r, b]) {
  const [x, y, w, h] = room()
  look({ ...cam, x: x + w / 2 - (l + r) / 2 * cam.z, y: y + h / 2 - (t + b) / 2 * cam.z })
}
// Rows from top to bottom, each from left to right. A frame belongs to a row when it starts above the middle of the row's first.
export function inOrder(all = S.frames) {
  const rows = []
  for (const f of [...all].sort((a, b) => a.y - b.y)) {
    const row = rows.at(-1)
    if (row && f.y < row[0].y + row[0].h / 2) row.push(f)
    else rows.push([f])
  }
  return rows.flatMap(row => row.sort((a, b) => a.x - b.x))
}

/* ---- pages and frames as the program says they are ---- */

// White, or the colour somebody gave the page.
function wear(colour) {
  stage.style.background = colour ?? ''
  const [r, g, b] = getComputedStyle(stage).backgroundColor.match(/[\d.]+/g)
  names.className = !colour ? '' : r * .3 + g * .6 + b * .1 > 140 ? 'ink' : 'pale'
}

function dressFrame(f, i) {
  f.x ??= 0; f.y ??= 0; f.w ??= 100; f.h ??= 100
  if (!f.el) {
    f.el = el('iframe', { sandbox: 'allow-scripts', src: `/frame/${S.c}/${f.id}` })
    f.label = el('span', {}, el('b'), el('i'))
    f.label.frame = f
  }
  f.el.title = f.name ?? ''
  f.el.style.zIndex = i
  f.el.classList.toggle('loose', !!f.loose)
  f.label.firstChild.textContent = f.name ?? ''
  if (!f.label.isConnected) names.append(f.label)
}
/** Takes over what the program says the canvas is; what is there already stays there. */
export function show_(outline) {
  Object.assign(S, outline)
  const page = S.pages.find(p => p.id === S.page?.id)
  if (!page) return turnTo(S.pages.find(p => p.id === kept.get('page ' + S.path)) ?? S.pages[0])
  const old = new Map(S.frames.map(f => [f.id, f]))
  S.page = page
  S.frames = page.frames.map(f => {
    const was = old.get(f.id)
    if (!was) return f
    old.delete(f.id)
    for (const k in was) if (!(k in f) && !['el', 'label', 'loaded', 'late', 'stuck'].includes(k)) delete was[k]
    return Object.assign(was, f)
  })
  for (const f of old.values()) { f.el.remove(); f.label.remove() }
  S.frames.forEach(dressFrame)
  if (grid) S.frames.forEach(place)
  wear(page.color)
  if (S.picked.some(p => old.has(p.f.id))) { S.picked = S.picked.filter(p => !old.has(p.f.id)); tell('picked') }
  drawn.z = 0
  redraw()
}
export { show_ as take }
export const turnTo = page => S.page && (S.typing || S.nudging) ? Promise.all(tell('leaving')).then(() => turn(page)) : turn(page)
// What could not be written down does not stay on the screen either.
on('failed', async () => { if (!S.page) return; show_(await ask('outline', { c: S.c })); S.frames.filter(f => f.el.isConnected).forEach(f => talk(f, 'look', null)) })
function turn(page) {
  if (S.page) remember()
  S.page = page
  kept.set('page ' + S.path, page.id)
  world.replaceChildren()
  names.replaceChildren()
  grid = 0
  drawn = {}
  S.picked = []
  S.frames = page.frames
  S.frames.forEach(dressFrame)
  wear(page.color)
  tell('page') // The panels first: they say how much room there is.
  const was = kept.get(`view ${S.path} ${page.id}`)
  was ? look(was, true) : fit(1.25)
  if (waiting) draw()
  tell('picked')
  return Promise.all(S.frames.filter(f => f.el.isConnected).map(f => f.loaded))
}
on('changed', c => {
  S.undo = c.undo; S.redo = c.redo
  for (const [id, pieces] of Object.entries(c.frames ?? {})) { const f = S.frames.find(f => f.id === id); if (f?.el.isConnected) talk(f, 'patch', pieces) }
  if (c.dress !== undefined) send('dress', c.dress)
  if (c.outline) show_(c.outline)
  for (const id of c.reload ?? []) reload(S.frames.find(f => f.id === id))
  tell('touched', c)
})
export function reload(f) { if (!f?.el.isConnected) return; const old = f.el; f.el = old.cloneNode(); old.remove(); enter(f) }
on('reload', reload)
on('options', () => { send('how', how()); drawn.z = 0; redraw() })

/* ---- rulers ---- */

export function rulers() {
  const css = getComputedStyle(document.body), raw = 56 / cam.z
  let step = 1
  if (raw > 1) { const ten = 10 ** Math.floor(Math.log10(raw)); step = [1, 2, 5, 10].map(n => n * ten).find(n => n >= raw) }
  const lead = Math.round(step / 10 ** Math.floor(Math.log10(step)))
  const small = [lead === 1 ? 10 : lead === 2 ? 4 : 5, 2].map(n => step / n).find(s => s >= 1 && s * cam.z >= 5)
  for (const [el, flat] of [[$('across'), true], [$('down'), false]]) {
    const dpr = devicePixelRatio, w = Math.round(el.clientWidth * dpr), h = Math.round(el.clientHeight * dpr)
    if (el.width !== w) el.width = w
    if (el.height !== h) el.height = h
    const c = el.getContext('2d'), long = flat ? w : h, thick = flat ? h : w, hair = Math.max(1, Math.round(dpr))
    const from = (flat ? RULER - cam.x : RULER + TOP - cam.y) / cam.z, to = from + long / dpr / cam.z
    const mark = (v, size) => { const p = Math.round((v - from) * cam.z * dpr), l = Math.round(size * dpr); flat ? c.fillRect(p, thick - l, hair, l) : c.fillRect(thick - l, p, l, hair) }
    c.fillStyle = tint('--surface'); c.fillRect(0, 0, w, h)
    c.fillStyle = tint('--ink-faint')
    if (small) for (let k = Math.ceil(from / small); k * small <= to; k++) mark(k * small, 3)
    for (let k = Math.ceil(from / step); k * step <= to; k++) mark(k * step, 7)
    c.fillStyle = tint('--ink-soft'); c.font = `${10 * dpr}px ${css.getPropertyValue('--mono')}`; c.textBaseline = 'top'
    for (let k = Math.ceil(from / step); k * step <= to; k++) {
      const p = Math.round((k * step - from) * cam.z * dpr), gap = Math.round(3 * dpr), edge = Math.round(2 * dpr), text = String(Math.round(k * step) || 0)
      if (flat) { c.fillText(text, p + gap, edge); continue }
      c.save(); c.translate(edge, p - gap); c.rotate(-Math.PI / 2); c.fillText(text, 0, 0); c.restore()
    }
    c.fillStyle = tint('--line')
    flat ? c.fillRect(0, thick - hair, w, hair) : c.fillRect(thick - hair, 0, hair, h)
  }
}
// A canvas does not know light-dark(): let an element work the colour out, once per theme.
const probe = document.createElement('i'), tints = {}
export const tint = name => tints[name] ??= (probe.style.color = `var(${name})`, document.body.append(probe), getComputedStyle(probe).color)
export const themed = () => { for (const n in tints) delete tints[n]; drawn.z = 0; redraw() }
addEventListener('resize', () => S.page && redraw())
addEventListener('pagehide', remember)
