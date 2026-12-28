// The fields of the panels: numbers, choices, colours, gradients, pictures. A field says `(value, done)`: while you drag `done` is false.
import { $, S, ask, button, clamp, el, icon, mac, notice, round } from './base.js'
import { menu, under } from './commands.js'

/* ---- numbers ---- */

/** Works out "120 / 2 + 4"; NaN when it is no sum. */
export function sum(text) {
  const parts = text.replace(/,/g, '.').match(/\d*\.?\d+|[-+*/()]/g) ?? [], left = text.replace(/,/g, '.').replace(/\d*\.?\d+|[-+*/()\s]/g, '')
  let i = 0
  const one = () => { const p = parts[i++]; if (p === '(') { const v = low(); return parts[i++] === ')' ? v : NaN } return p === '-' ? -one() : p === '+' ? one() : parseFloat(p) }
  const high = () => { let v = one(); while (parts[i] === '*' || parts[i] === '/') v = parts[i++] === '*' ? v * one() : v / one(); return v }
  const low = () => { let v = high(); while (parts[i] === '+' || parts[i] === '-') v = parts[i++] === '+' ? v + high() : v - high(); return v }
  const v = low()
  return left.replace(/px|%|°/g, '') || i < parts.length || !isFinite(v) ? NaN : v
}

/** A number with a picture to drag on. `value` null: the selected things differ. */
export function number(face, label, value, put, { unit = '', min = -Infinity, max = Infinity, step = 1, hint = '', digits = 100, token } = {}) {
  const words = typeof value === 'string' && !/^-?[\d.]+$/.test(value), input = el('input', { value: value === null ? '' : words ? value : round(+value, digits), placeholder: value === null ? 'Mixed' : hint, ariaLabel: label, spellcheck: false })
  const mark = el('span.mark', { title: label }, face.length > 2 ? icon(face) : face)
  let start = input.value, last = null
  const say = (v, done) => { v = clamp(v, min, max); input.value = round(v, digits); if (last !== v || done) { last = v; put(v, done) } }
  const read = () => {
    const t = input.value.trim()
    if (t === String(start)) return
    const v = sum(t)
    if (!isNaN(v)) { start = String(round(clamp(v, min, max), digits)); return say(v, true) }
    if (hint && (!t || t === hint)) { start = ''; return put(null, true) }
    input.value = start
  }
  input.onfocus = () => { start = input.value; input.select() }
  input.onblur = read
  input.onkeydown = e => {
    e.stopPropagation()
    if (e.key === 'Enter') { read(); input.select() }
    if (e.key === 'Escape') { input.value = start; input.blur() }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const v = (parseFloat(input.value) || 0) + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1); say(v, true); start = input.value; input.select() }
  }
  mark.onpointerdown = e => {
    e.preventDefault()
    mark.setPointerCapture(e.pointerId)
    let v = parseFloat(input.value) || 0, x = e.clientX, moved = false
    mark.onpointermove = m => { const d = m.clientX - x; if (!d) return; x = m.clientX; moved = true; v += d * step * (m.shiftKey ? 10 : m.altKey ? 0.1 : 1); say(step < 1 || m.altKey ? v : Math.round(v), false) }
    mark.onpointerup = mark.onlostpointercapture = () => { mark.onpointermove = mark.onpointerup = mark.onlostpointercapture = null; moved ? say(parseFloat(input.value) || 0, true) : input.focus() }
  }
  return el('label.field' + (token ? '.token' : ''), {}, mark, input, unit ? el('span.unit', {}, unit) : null)
}

/** A choice. `all`: [[value, words], …] or [value, …]; '-' is a line. */
export function choice(value, all, put, { cls = '', label = '' } = {}) {
  const list = all.map(o => Array.isArray(o) ? o : [o, o]), now = list.find(o => o[0] === value)
  return button(el('span', {}, value === null ? 'Mixed' : now?.[1] ?? value ?? ''), label, e => under(e.currentTarget, list.map(([v, words]) => v === '-' ? '-' : [words, () => put(v), '', v === value]), { wide: Math.max(150, e.currentTarget.offsetWidth) }), { cls: 'choice ' + cls })
}
export const toggle = (value, put, label) => el('button.toggle', { ariaPressed: String(!!value), ariaLabel: label, title: label, onclick: () => put(!value) })
export const group = (all, value, put) => el('div.group', {}, all.map(([v, face, label]) => button(face, label, () => put(v), { ariaPressed: String(v === value) })))
export const line = (label, ...fields) => el('div.line', {}, label ? el('span.label', {}, label) : null, fields)

/* ---- colours ---- */

const dot = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
dot.canvas.width = dot.canvas.height = 1
/** Any colour CSS knows as [r, g, b, a]: 0 to 255, and a from 0 to 1. */
export function rgba(text) {
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+)(%?))?\s*\)$/.exec(text ?? '')
  if (m) return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : m[5] ? m[4] / 100 : +m[4]]
  dot.clearRect(0, 0, 1, 1); dot.fillStyle = '#0000'; dot.fillStyle = text || '#0000'; dot.fillRect(0, 0, 1, 1)
  const [r, g, b, a] = dot.getImageData(0, 0, 1, 1).data
  return [r, g, b, round(a / 255, 100)]
}
const two = n => Math.round(n).toString(16).padStart(2, '0').toUpperCase()
export const hex = ([r, g, b]) => '#' + two(r) + two(g) + two(b)
export const css = ([r, g, b, a]) => a >= 1 ? hex([r, g, b]).toLowerCase() : `rgba(${[r, g, b].map(Math.round).join(', ')}, ${round(a, 100)})`
const toHsv = ([r, g, b]) => { r /= 255; g /= 255; b /= 255; const v = Math.max(r, g, b), c = v - Math.min(r, g, b), h = !c ? 0 : v === r ? ((g - b) / c + 6) % 6 : v === g ? (b - r) / c + 2 : (r - g) / c + 4; return [h * 60, v ? c / v : 0, v] }
const fromHsv = (h, s, v) => { const f = n => { const k = (n + h / 60) % 6; return (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255 }; return [f(5), f(3), f(1)] }
const toHsl = rgb => { const [h, s, v] = toHsv(rgb), l = v - v * s / 2, m = Math.min(l, 1 - l); return [h, m ? (v - l) / m : 0, l] }
const fromHsl = (h, s, l) => { const v = l + s * Math.min(l, 1 - l); return fromHsv(h, v ? 2 - 2 * l / v : 0, v) }

/** Whoever knows the colour tokens of the canvas puts them here: () => [{ name, value }]. */
export const known = { tokens: () => [], used: async () => [] }
let way = 'Hex'
/** The colour picker, in a small window of its own by the button. */
export function picker(at, value, put, { closed, more } = {}) {
  const box = el('div.picker', { popover: 'auto' })
  box.append(...[more, ...mixer(value, put, () => box.hidePopover())].filter(Boolean))
  open(box, at, closed)
  return box
}
function mixer(value, put, close) {
  let [r, g, b, a] = rgba(value), [h, s, v] = toHsv([r, g, b])
  const square = el('div.square', {}, el('i')), hue = el('div.hue', {}, el('i')), alpha = el('div.alpha', {}, el('i')), fields = el('div.line'), swatches = el('div.swatches')
  const slide = (box, f) => box.onpointerdown = e => {
    e.preventDefault()
    box.setPointerCapture(e.pointerId)
    const r = box.getBoundingClientRect(), go = m => { f(clamp((m.clientX - r.left) / r.width, 0, 1), clamp((m.clientY - r.top) / r.height, 0, 1)); say(false) }
    go(e)
    box.onpointermove = go
    box.onlostpointercapture = () => { box.onpointermove = null; say(true) }
  }
  const say = done => { [r, g, b] = fromHsv(h, s, v); show(); put(css([r, g, b, a]), done) }
  const take = rgb => { [r, g, b] = rgb; [h, s, v] = toHsv(rgb); if (rgb[3] !== undefined) a = rgb[3]; show(); put(css([r, g, b, a]), true) }
  slide(square, (x, y) => { s = x; v = 1 - y }); slide(hue, x => h = Math.min(359.9, x * 360)); slide(alpha, x => a = round(x, 100))
  function show() {
    square.style.background = `linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,hsl(${h} 100% 50%))`
    Object.assign(square.firstChild.style, { left: s * 100 + '%', top: (1 - v) * 100 + '%', background: hex([r, g, b]) })
    hue.firstChild.style.left = h / 3.6 + '%'
    alpha.style.setProperty('--now', hex([r, g, b])); alpha.firstChild.style.left = a * 100 + '%'
    if (fields.contains(document.activeElement)) return
    const small = (text, go) => el('input', { value: text, spellcheck: false, onkeydown: e => { e.stopPropagation(); if (e.key === 'Enter') e.target.blur() }, onfocus: e => e.target.select(), onchange: e => go(e.target.value) })
    const parts = way === 'Hex' ? [small(hex([r, g, b]), t => { const c = t.trim().replace(/^#?([\da-f]{3,8})$/i, '#$1'); if (CSS.supports('color', c)) take(rgba(c)) })]
      : way === 'RGB' ? [r, g, b].map((n, i) => small(Math.round(n), t => { const c = [r, g, b]; c[i] = clamp(+t || 0, 0, 255); take(c) }))
        : toHsl([r, g, b]).map((n, i) => small(Math.round(i ? n * 100 : n), t => { const c = toHsl([r, g, b]); c[i] = i ? clamp(+t / 100 || 0, 0, 1) : clamp(+t || 0, 0, 360); take(fromHsl(...c)) }))
    fields.replaceChildren(choice(way, ['Hex', 'RGB', 'HSL'], w => { way = w; show() }), ...parts, small(Math.round(a * 100) + '%', t => { a = clamp(parseFloat(t) / 100 || 0, 0, 1); say(true) }))
  }
  const drop = button('drop', 'Pick from the screen', () => fromScreen().then(c => c && take(rgba(c))))
  const tokens = known.tokens()
  if (tokens.length) swatches.append(el('h5', {}, 'Tokens'), ...tokens.map(t => button(el('i', { style: { background: t.shown ?? t.value } }), t.name, () => { put(`var(--${t.name})`, true); close?.() }, { cls: 'swatch' })))
  known.used().then(all => all.length && swatches.append(el('h5', {}, 'In this frame'), ...all.slice(0, 21).map(c => button(el('i', { style: { background: c } }), hex(rgba(c)), () => take(rgba(c)), { cls: 'swatch' }))))
  show()
  return [square, el('div.line', {}, drop, el('div.bars', {}, hue, alpha)), fields, swatches]
}
/** Puts a small window beside a button, inside the screen. */
export function open(box, at, closed) {
  document.body.append(box)
  box.addEventListener('toggle', e => { if (e.newState === 'closed') { closed?.(); box.remove() } })
  box.showPopover()
  const r = at.getBoundingClientRect(), side = at.closest('#right') ? $('right').getBoundingClientRect().left - box.offsetWidth - 8 : r.left
  box.style.left = clamp(side, 8, innerWidth - box.offsetWidth - 8) + 'px'
  box.style.top = clamp(r.top - 20, 8, Math.max(8, innerHeight - box.offsetHeight - 8)) + 'px'
}
export async function fromScreen() {
  if ('EyeDropper' in window) return (await new window.EyeDropper().open().catch(() => null))?.sRGBHex
  if (mac) return ask('eyedropper')
  // The system has nothing for it: then a colour out of a frame, from a picture of that one dot.
  const { frameAt, into, toCanvas } = await import('./view.js')
  notice('Click on a colour in a frame.')
  const e = await new Promise(done => addEventListener('pointerdown', e => { e.preventDefault(); e.stopImmediatePropagation(); done(e) }, { once: true, capture: true })), at = toCanvas(e.clientX, e.clientY), f = frameAt(at)
  if (!f) return null
  const [x, y] = into(f, at), r = await fetch('/do/shoot', { method: 'POST', headers: { 'x-key': document.querySelector('meta[name=key]').content }, body: JSON.stringify({ c: S.c, frame: f.id, clip: [Math.floor(x), Math.floor(y), 1, 1], scale: 1 }) })
  if (!r.ok) return null
  const g = new OffscreenCanvas(1, 1).getContext('2d'); g.drawImage(await createImageBitmap(await r.blob()), 0, 0)
  return '#' + [...g.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v.toString(16).padStart(2, '0')).join('')
}
/** A colour with its picture, its name, and how much one sees through it. */
export function colour(value, put, { token, off, label = 'Colour' } = {}) {
  const c = rgba(value), name = token ?? (value === null ? 'Mixed' : hex(c))
  const input = el('input', { value: name, spellcheck: false, readOnly: !!token, onfocus: e => e.target.select(), onkeydown: e => { e.stopPropagation(); if (e.key === 'Enter') e.target.blur() }, onchange: e => { const t = e.target.value.trim().replace(/^([\da-f]{3,8})$/i, '#$1'); if (CSS.supports('color', t)) { const n = rgba(t); put(css([n[0], n[1], n[2], t.length > 7 ? n[3] : c[3]]), true) } else e.target.value = name } })
  const b = el('button.swatch', { title: label, ariaLabel: label, onclick: () => picker(b, value ?? '#000', put) }, el('i', { style: { background: value ?? 'transparent' } }))
  return el('div.field.colour' + (token ? '.token' : ''), {}, b, input, token ? button('unlink', 'Let go of the token', () => put(css(c), true)) : number('%', 'Opacity', c[3] * 100, (v, done) => put(css([c[0], c[1], c[2], v / 100]), done), { min: 0, max: 100, digits: 1 }), off ? button('minus', 'Remove', off) : null)
}

/* ---- backgrounds: a stack of colours, gradients and pictures ---- */

/** Cuts a list at the commas that are not inside brackets. */
export const pieces = (text, sign = ',') => { const out = ['']; let deep = 0; for (const c of text ?? '') { if (c === '(') deep++; if (c === ')') deep--; if (c === sign && !deep) out.push(''); else out[out.length - 1] += c } return out.map(p => p.trim()).filter(Boolean) }
const EMPTY = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='
/** From what the browser says to a list, the front one first: { kind: 'solid' | 'linear' | 'radial' | 'conic' | 'image', … } */
export function readFills(look) {
  const lists = Object.fromEntries(['size', 'position', 'repeat'].map(k => [k, pieces(look['background-' + k])])), out = []
  const images = pieces(look['background-image']).filter(p => p !== 'none')
  // What stands there itself, with its tokens; the browser only says what became of it.
  const own = pieces(look.own?.['background-image']), said = own.length === images.length ? own : images
  images.forEach((p, i) => {
    const more = Object.fromEntries(Object.entries(lists).map(([k, all]) => [k, all[i % (all.length || 1)]])), g = /^(repeating-)?(linear|radial|conic)-gradient\((.*)\)$/s.exec(p), fade = /cross-fade\((.*)\)$/s.exec(p)
    if (g) {
      const parts = pieces(g[3]), first = /#|rgb|hsl|color|lab|lch|transparent|var\(/.test(parts[0]) && !/^(from|to |circle|ellipse|[-\d.]+(deg|turn|rad))/.test(parts[0]) ? null : parts.shift()
      const stops = parts.map(s => { const [c, at] = pieces(s, ' '); return { c: css(rgba(c)), at: at === undefined ? null : parseFloat(at) * (/deg/.test(at) ? 100 / 360 : 1) } })
      stops.forEach((s, n) => s.at ??= stops.length > 1 ? n / (stops.length - 1) * 100 : 0)
      const angle = /to /.test(first ?? '') ? ({ 'to top': 0, 'to right': 90, 'to bottom': 180, 'to left': 270, 'to top right': 45, 'to right top': 45, 'to bottom right': 135, 'to right bottom': 135, 'to bottom left': 225, 'to left bottom': 225, 'to top left': 315, 'to left top': 315 }[first] ?? 180) : parseFloat(/(-?[\d.]+)deg/.exec(first ?? '')?.[1] ?? (g[2] === 'linear' ? 180 : 0))
      if (g[2] === 'linear' && stops.length === 2 && stops[0].c === stops[1].c) out.push({ kind: 'solid', c: stops[0].c })
      else out.push({ kind: g[2], angle, stops, head: g[2] === 'linear' ? null : first, again: g[1], raw: said[i], ...more })
    } else {
      const inner = fade ? pieces(fade[1]) : null, src = /url\(["']?(.*?)["']?\)/.exec(inner ? inner[1] : p)?.[1]
      out.push({ kind: 'image', src: src?.replace(/^.*?\/asset\//, '/asset/'), a: inner ? parseFloat(inner[2]) / (/%/.test(inner[2]) ? 100 : 1) : 1, ...more })
    }
  })
  const base = rgba(look['background-color'])
  if (base[3]) out.push({ kind: 'solid', c: css(base) })
  return out
}
export const gradient = f => { const s = f.stops.map(s => `${s.c} ${round(s.at, 10)}%`).join(', '); return (f.again ?? '') + (f.kind === 'linear' ? `linear-gradient(${round(f.angle)}deg, ${s})` : f.kind === 'radial' ? `radial-gradient(${f.head ?? 'circle at 50% 50%'}, ${s})` : `conic-gradient(${/at /.test(f.head ?? '') ? `from ${f.angle}deg ${f.head.slice(f.head.indexOf('at '))}` : `from ${f.angle}deg`}, ${s})`) }
/** And back: the properties to write. */
export function writeFills(fills) {
  const last = fills.at(-1)?.kind === 'solid' ? fills.at(-1).c : null, rest = last ? fills.slice(0, -1) : fills
  const url = f => f.a < 1 ? `-webkit-cross-fade(url("${EMPTY}"), url("${f.src}"), ${round(f.a * 100, 1)}%)` : `url("${f.src}")`
  const image = f => f.kind === 'solid' ? `linear-gradient(${f.c}, ${f.c})` : f.kind === 'image' ? url(f) : f.raw ?? gradient(f)
  const all = (k, or) => rest.some(f => f[k] && f[k] !== or) ? rest.map(f => f[k] ?? or).join(', ') : null
  return { 'background': null, 'background-color': last ?? (rest.length ? 'transparent' : 'transparent'), 'background-image': rest.length ? rest.map(image).join(', ') : 'none', 'background-size': all('size', 'auto'), 'background-position': all('position', '0% 0%'), 'background-repeat': all('repeat', 'repeat') }
}
const FITS = { fill: ['Fill', 'cover', 'center', 'no-repeat'], fit: ['Fit', 'contain', 'center', 'no-repeat'], stretch: ['Stretch', '100% 100%', 'center', 'no-repeat'], own: ['Own size', 'auto', 'center', 'no-repeat'], tile: ['Tile', 'auto', '0% 0%', 'repeat'] }
export const fitOf = f => f.repeat && !/no-repeat/.test(f.repeat) ? 'tile' : f.size === 'cover' ? 'fill' : f.size === 'contain' ? 'fit' : f.size === '100% 100%' ? 'stretch' : f.size === 'auto' || !f.size ? 'own' : 'crop'
/** The rows of the stack. `choose()` gives the address of a new picture. */
export function fillStack(fills, put, choose) {
  let from = null
  const set = (i, f, done) => put(fills.map((o, n) => n === i ? f : o), done), rows = fills.map((f, i) => {
    const face = f.kind === 'solid' ? f.c : f.kind === 'image' ? `center/cover url("${f.src}")` : gradient({ ...f, kind: f.kind, angle: f.kind === 'linear' ? 90 : f.angle })
    const most = Math.max(0, ...(f.stops ?? []).map(s => rgba(s.c)[3])), name = f.kind === 'solid' ? null : f.kind === 'image' ? 'Picture' : { linear: 'Linear', radial: 'Radial', conic: 'Turning' }[f.kind], off = () => put(fills.filter((_, n) => n !== i), true)
    const swap = kind => { const c = f.kind === 'solid' ? f.c : f.stops?.[0].c ?? '#d9d9d9'; if (kind === 'image') return choose().then(src => src && set(i, { kind, src, a: 1, size: 'cover', position: 'center', repeat: 'no-repeat' }, true)); set(i, kind === 'solid' ? { kind, c } : { kind, angle: kind === 'linear' ? 180 : 0, stops: f.stops ?? [{ c, at: 0 }, { c: css([...rgba(c).slice(0, 3), 0]), at: 100 }] }, true) }
    const kinds = () => el('div.group.kinds', {}, [['solid', 'Solid'], ['linear', 'Linear'], ['radial', 'Radial'], ['conic', 'Turning'], ['image', 'Picture']].map(([k, label]) => button(label, label, () => { document.querySelector('.picker')?.hidePopover(); swap(k) }, { ariaPressed: String(k === f.kind) })))
    const row = f.kind === 'solid' ? colour(f.c, (c, done) => set(i, { ...f, c }, done), { off }) : el('div.field.colour', {}, el('button.swatch', { onclick: e => f.kind === 'image' ? imageBox(e.currentTarget, f, (v, done) => set(i, v, done), choose, kinds()) : gradientBox(e.currentTarget, f, (v, done) => set(i, v, done), kinds()) }, el('i', { style: { background: face } })), el('span.words', {}, name), f.kind === 'image' ? number('%', 'Opacity', (f.a ?? 1) * 100, (v, done) => set(i, { ...f, a: v / 100 }, done), { min: 0, max: 100, digits: 1 }) : f.stops ? number('%', 'Opacity', most * 100, (v, done) => set(i, { ...f, raw: undefined, stops: f.stops.map(s => { const c = rgba(s.c); return { ...s, c: css([c[0], c[1], c[2], most ? c[3] * v / 100 / most : v / 100]) } }) }, done), { min: 0, max: 100, digits: 1 }) : null, button('minus', 'Remove', off))
    if (f.kind === 'solid') row.querySelector('.swatch').onclick = e => picker(e.currentTarget, f.c, (c, done) => { f.c = c; set(i, { ...f, c }, done) }, { more: kinds() })
    const wrap = el('div.fill', { draggable: true, ondragstart: e => { if (e.target.closest?.('input')) return e.preventDefault(); from = i }, ondragover: e => e.preventDefault(), ondrop: e => { e.preventDefault(); if (from === null || from === i) return; const all = [...fills], [one] = all.splice(from, 1); all.splice(i, 0, one); put(all, true) } }, row)
    return wrap
  })
  return rows
}
function gradientBox(at, f, put, kinds) {
  f = { ...structuredClone(f), raw: undefined }
  let on = 0
  const bar = el('div.stops'), under_ = el('div'), box = el('div.picker', { popover: 'auto' }, kinds, el('div.line', {}, number('turn', 'Angle', f.angle ?? 0, (v, done) => { f.angle = v; say(done) }, { unit: '°' }), button('mirrorH', 'Flip', () => { f.stops = f.stops.map(s => ({ ...s, at: 100 - s.at })).reverse(); say(true); show() }), button('minus', 'Remove this colour', () => { if (f.stops.length > 2) { f.stops.splice(on, 1); on = 0; say(true); show() } })), bar, under_)
  const say = done => { f.stops.sort((a, b) => a.at - b.at); paint(); put({ ...f, stops: f.stops.map(s => ({ ...s })) }, done) }
  const paint = () => { bar.style.setProperty('--now', gradient({ kind: 'linear', angle: 90, stops: [...f.stops].sort((a, b) => a.at - b.at) })) }
  const show = () => {
    paint()
    bar.replaceChildren(...f.stops.map((s, i) => el('button' + (i === on ? '.on' : ''), {
      style: { left: s.at + '%', background: s.c }, ariaLabel: 'Colour stop',
      onkeydown: e => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.stopPropagation(); s.at = clamp(s.at + d * (e.shiftKey ? 10 : 1), 0, 100); say(true); show(); bar.children[f.stops.indexOf(s)]?.focus() } },
      onpointerdown(e) {
        e.stopPropagation(); e.preventDefault()
        on = i
        const b = e.currentTarget, r = bar.getBoundingClientRect()
        b.setPointerCapture(e.pointerId)
        b.onpointermove = m => { s.at = round(clamp((m.clientX - r.left) / r.width * 100, 0, 100), 10); b.style.left = s.at + '%'; const { ...now } = f; now.stops = [...f.stops].sort((a, b) => a.at - b.at); paint(); put(now, false) }
        b.onlostpointercapture = () => { b.onpointermove = null; say(true); on = f.stops.indexOf(s); show() }
      },
    })))
    // The picker of one colour, under the bar.
    const one = colour(f.stops[on].c, (c, done) => { f.stops[on].c = c; say(done); if (done) show() })
    one.querySelector('.swatch').onclick = null
    under_.replaceChildren(one, ...mixer(f.stops[on].c, (c, done) => { f.stops[on].c = c; bar.children[on].style.background = c; say(done) }).slice(0, 2))
  }
  bar.onpointerdown = e => { const r = bar.getBoundingClientRect(), at = clamp((e.clientX - r.left) / r.width * 100, 0, 100), next = f.stops.findIndex(s => s.at > at), b = f.stops[next] ?? f.stops.at(-1), a = f.stops[next - 1] ?? b, t = b.at === a.at ? 0 : (at - a.at) / (b.at - a.at), [x, y] = [rgba(a.c), rgba(b.c)]; const one = { at: round(at, 10), c: css(x.map((v, i) => v + (y[i] - v) * t)) }; f.stops.splice(next < 0 ? f.stops.length : next, 0, one); on = f.stops.indexOf(one); say(true); show() }
  show()
  open(box, at)
}
function imageBox(at, f, put, choose, kinds) {
  f = { ...f }
  const fit = fitOf(f), box = el('div.picker', { popover: 'auto' }, kinds, el('div.shown', { style: { background: `center/contain no-repeat url("${f.src}")` } }), line('Fit', choice(fit, [...Object.entries(FITS).map(([k, v]) => [k, v[0]]), ...fit === 'crop' ? [['crop', 'Cropped']] : []], k => { if (!FITS[k]) return; [, f.size, f.position, f.repeat] = FITS[k]; put(f, true); box.hidePopover() })), button('Choose another picture…', 'Choose', async () => { box.hidePopover(); const src = await choose(); if (src) put({ ...f, src }, true) }, { cls: 'wide' }))
  open(box, at)
}
