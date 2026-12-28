// Plays a prototype: the frame that shows, what lies on top of it, and the way back. The frames themselves run by themselves (run.js).
import { $, ask, button, clamp, el, kept, notice } from './base.js'

const from = new URLSearchParams(location.search), c = +from.get('c'), screen_ = $('screen'), bar = $('playbar')
const { outline, name } = await (async () => { const o = await ask('outline', { c }); return { outline: o, name: o.name } })()
const frames = new Map(outline.pages.flatMap(p => p.frames.map(f => [f.id, { ...f, page: p }]))), first = from.get('from')
const page = frames.get(first)?.page ?? outline.pages[0], order = page.frames.filter(f => !f.loose && !f.hidden).sort((a, b) => a.y - b.y || a.x - b.x)
document.title = name
let now = null, past = [], over = [], how = kept.get('play', { size: 'auto', spots: false }), undo = null, commenting = false

const SIZES = [['auto', 'Automatic'], ['real', 'Real size'], ['width', 'Fit to width'], ['fit', 'Fit'], ['fill', 'Fill the window'], ['free', 'Responsive']]
/** Makes a frame that runs, at the size that was chosen. */
function open(f, top) {
  const box = el('div.shown'), e = el('iframe', { sandbox: 'allow-scripts allow-forms allow-modals', src: `/run/${c}/${f.id}`, title: f.name })
  box.append(e)
  const one = { f, box, e, scroll: [0, 0], loaded: new Promise(done => e.addEventListener('load', done, { once: true })) }
  one.size = () => {
    const W = innerWidth, H = innerHeight, how_ = top ? 'over' : how.size, small = f.w < 600
    // Automatic: a phone or a picture as it is, a page as wide as the window.
    const z = { real: 1, width: W / f.w, fit: Math.min(W / f.w, (H - 24) / f.h, 4), fill: Math.max(W / f.w, H / f.h), free: 1, over: now?.z ?? 1, auto: small ? Math.min(1, (H - 24) / f.h) : Math.min(1.25, W / f.w) }[how_]
    const w = how_ === 'free' ? W : f.w, h = how_ === 'free' || how_ === 'width' || how_ === 'auto' && !small ? H / z : how_ === 'real' ? Math.min(f.h, H / z) : f.h
    one.z = z
    Object.assign(e.style, { width: w + 'px', height: h + 'px', transform: `scale(${z})` })
    Object.assign(box.style, { width: w * z + 'px', height: h * z + 'px' })
    if (!top) Object.assign(box.style, { left: Math.max(0, (W - w * z) / 2) + 'px', top: Math.max(0, (H - h * z) / 2) + 'px' })
  }
  one.loaded.then(() => one.e.contentWindow?.postMessage({ play: 1, spots: how.spots, ...one.scroll[1] || one.scroll[0] ? { scroll: one.scroll } : {} }, '*'))
  return one
}
const MOVES = { fade: [{ opacity: 0 }, null], 'slide-left': [{ transform: 'translateX(100%)' }], 'slide-right': [{ transform: 'translateX(-100%)' }], 'slide-up': [{ transform: 'translateY(100%)' }], 'slide-down': [{ transform: 'translateY(-100%)' }], 'push-left': [{ transform: 'translateX(100%)' }, { transform: 'translateX(-100%)' }], 'push-right': [{ transform: 'translateX(-100%)' }, { transform: 'translateX(100%)' }] }
const still = matchMedia('(prefers-reduced-motion: reduce)').matches
/** Goes to a frame. `back`: how far it had been scrolled. */
async function show(id, { move, ms = 300, back } = {}) {
  const f = frames.get(id)
  if (!f) return notice('That frame is not there any more.', true)
  shut()
  const old = now, one = open(f)
  if (back) one.scroll = back
  screen_.append(one.box); one.size(); now = one
  document.body.style.background = how.size === 'free' ? '' : page.color ?? ''
  await Promise.race([one.loaded, new Promise(done => setTimeout(done, 1500))])
  const [in_, out] = MOVES[move] ?? [], time = still ? 0 : clamp(ms, 0, 5000)
  if (old && in_ && time) {
    const opt = { duration: time, easing: 'cubic-bezier(.3,.1,.2,1)', fill: 'both' }
    if (out) old.box.animate([{ transform: 'none' }, out], opt)
    await one.box.animate([in_, { transform: 'none', opacity: 1 }], opt).finished
  }
  old?.box.remove()
  tools()
}
/** Lays a frame over the screen. */
async function lay(g) {
  const f = frames.get(g.to)
  if (!f) return notice('That frame is not there any more.', true)
  const one = open(f, true), veil = el('div.veil' + (g.dark ? '.dark' : ''), { onclick: e => e.target === veil && g.outside !== false && shut(1) }, one.box)
  one.veil = veil
  screen_.append(veil); one.size(); over.push(one)
  const [y, x] = (g.place ?? 'center center').split(' '), r = now.box.getBoundingClientRect(), at = { left: 0, center: (r.width - one.box.offsetWidth) / 2, right: r.width - one.box.offsetWidth }[x] ?? 0, down = { top: 0, center: (Math.min(r.height, innerHeight) - one.box.offsetHeight) / 2, bottom: Math.min(r.height, innerHeight) - one.box.offsetHeight }[y] ?? 0
  Object.assign(one.box.style, { left: r.x + at + 'px', top: r.y + down + 'px' })
  await Promise.race([one.loaded, new Promise(done => setTimeout(done, 1000))])
  const [in_] = MOVES[g.move] ?? []
  if (in_ && !still) one.box.animate([in_, { transform: 'none', opacity: 1 }], { duration: clamp(g.ms ?? 300, 0, 5000), easing: 'cubic-bezier(.3,.1,.2,1)' })
}
const shut = (many = over.length) => { for (; many > 0 && over.length; many--) over.pop().veil.remove() }
async function act(g, one) {
  const here = { f: now.f.id, scroll: now.scroll }
  switch (g.do ?? 'go') {
    case 'go': if (g.to !== now.f.id) past.push(here); undo = () => back(); return show(g.to, g)
    case 'back': return over.length ? shut(1) : back(g)
    case 'scroll': return (over.find(o => o === one) ?? now).e.contentWindow.postMessage({ play: 1, to: g.to }, '*')
    case 'url': return ask('web', { url: g.to }).catch(e => notice(e.message, true))
    case 'open': undo = () => shut(1); return lay(g)
    case 'swap': shut(1); return lay(g)
    case 'close': return shut(1)
    case 'undo': { const u = undo; undo = null; return u?.() }
  }
}
async function back(g = {}) { const p = past.pop(); if (p) await show(p.f, { ...g, back: p.scroll }) }
let held = false
const up = () => { if (held) { held = false; act({ do: 'undo' }) } }
addEventListener('pointerup', up)
addEventListener('message', ({ data: m, source }) => {
  const one = [now, ...over].find(o => o?.e.contentWindow === source)
  if (!one || !m?.play) return
  if (m.scroll) one.scroll = m.scroll
  // While it is pressed: letting go, wherever that is, brings back what was there.
  if (m.go?.on === 'press') { held = true; undo = null }
  if (m.go) act(m.go, one)
  if (m.up) up()
  if (m.key) press({ key: m.key, preventDefault() {} })
})

/* ---- the bar ---- */

const step = by => { const i = order.findIndex(f => f.id === now.f.id); past = []; show(order[(i + by + order.length) % order.length].id) }
const start = () => { past = []; show(first && !from.get('start') ? first : page.start ?? order[0]?.id) }
const set = v => { kept.set('play', how = { ...how, ...v }); [now, ...over].forEach(o => { o.size(); o.e.contentWindow.postMessage({ play: 1, spots: how.spots }, '*') }); tools() }
function tools() {
  const size = el('select', { ariaLabel: 'Size', onchange: () => set({ size: size.value }) }, SIZES.map(([v, t]) => el('option', { value: v, selected: v === how.size }, t)))
  bar.replaceChildren(button('prev', 'Previous frame (←)', () => step(-1)), el('span', {}, now?.f.name ?? ''), button('right', 'Next frame (→)', () => step(1)), button('restart', 'From the beginning (R)', start), size,
    button('eye', 'Show where you can click', () => set({ spots: !how.spots }), { ariaPressed: String(how.spots) }), button('comment', 'Comment (C)', () => comment(!commenting), { ariaPressed: String(commenting) }), button('full', 'Full screen (F)', () => ask('player', { do: 'full' })), button('close', 'Close (Esc)', () => ask('player', { do: 'close' })))
}
function press(e) {
  if (e.target?.matches?.('input,textarea,select')) return
  const go = { ArrowRight: () => step(1), ArrowLeft: () => step(-1), r: start, f: () => ask('player', { do: 'full' }), c: () => comment(!commenting), Escape: () => commenting ? comment(false) : over.length ? shut(1) : ask('player', { do: 'close' }) }[e.key.length === 1 ? e.key.toLowerCase() : e.key]
  if (go && !e.metaKey && !e.ctrlKey) { e.preventDefault(); go() }
}
addEventListener('keydown', press)
addEventListener('mouseup', e => e.button === 3 && back())
addEventListener('resize', () => now && [now, ...over].forEach(o => o.size()))
let hide; const wake = () => { bar.classList.remove('away'); clearTimeout(hide); hide = setTimeout(() => bar.matches(':hover') || bar.classList.add('away'), 2500) }
addEventListener('pointermove', wake); wake()

/* ---- a comment on what plays ---- */

function comment(is) {
  commenting = is; document.querySelector('.glass')?.remove(); tools()
  if (!is) return
  const glass = el('div.glass', { onclick: async e => {
    if (e.target !== glass) return
    const r = now.e.getBoundingClientRect(), x = (e.clientX - r.x) / now.z + now.scroll[0], y = (e.clientY - r.y) / now.z + now.scroll[1], text = el('textarea', { placeholder: 'Write a comment…', rows: 2 })
    const send = async () => { if (!text.value.trim()) return; const top = await ask('top', { c, kind: 'comments' }), me = await ask('who', {}); await ask('edit', { c, tell: true, things: [['part', top, 'comment', { page: now.f.page.id, frame: now.f.id, x: Math.round(x), y: Math.round(y), text: text.value.trim(), by: me, when: Math.round(Date.now() / 1000) }]] }); comment(false); notice('Your comment stands on the canvas.') }
    text.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } if (e.key === 'Escape') comment(false) }
    glass.replaceChildren(el('div.thread', { style: { left: Math.min(e.clientX, innerWidth - 310) + 'px', top: Math.min(e.clientY, innerHeight - 110) + 'px' } }, el('div.write', {}, text, button('up', 'Send', send, { cls: 'main' })))); text.focus()
  } })
  document.body.append(glass)
}
tools(); start()
globalThis.playing = { get now() { return now?.f }, get over() { return over.length }, get past() { return past.length }, set, step, back }
