// What every part of the page shares: the state, speaking with the program, and small helpers.
import { icons } from './icons.js'

export const MIN = 0.08, MAX = 16, RULER = 20, TOP = 40
export const mac = /Mac/.test(navigator.platform), windows = /Win/.test(navigator.platform)
export const $ = id => document.getElementById(id)
export const clamp = (v, low, high) => Math.min(high, Math.max(low, v))
export const round = (v, to = 100) => Math.round(v * to) / to
export const kept = { get: (k, or) => { try { return JSON.parse(localStorage[k]) } catch { return or } }, set: (k, v) => localStorage[k] = JSON.stringify(v) }

/* ---- the state ---- */

export const S = {
  c: 0, path: '', name: '', pages: [], page: null, frames: [], online: false, undo: false, redo: false,
  tool: 'select', over: null, mode: 'design',
  /** What is selected: { f: frame, id: layer or null for the frame itself }. All of it in one page. */
  picked: [],
  options: { rulers: false, pixels: true, panels: true, print: true, ...kept.get('options') },
}
export const setOption = (name, value) => { S.options[name] = value; kept.set('options', { ...S.options, outlines: undefined }); tell('options') }

/* ---- who wants to know what ---- */

const ears = {}
export const on = (what, f) => (ears[what] ??= []).push(f)
export const tell = (what, data) => ears[what]?.map(f => f(data))

/* ---- speaking with the program ---- */

const key = document.querySelector('meta[name=key]').content
export async function ask(what, data, raw) {
  const r = await fetch('/do/' + what, { method: 'POST', headers: { 'x-key': key, ...raw }, body: raw ? data : JSON.stringify(data ?? null) })
  if (!r.ok) throw Error(await r.text())
  return r.json()
}
/** Several edits after each other that are one step to undo. */
let inside = 0
export async function asOne(f) {
  if (!inside++) await ask('as-one', { c: S.c, on: true })
  try { return await f() } finally { if (!--inside) await ask('as-one', { c: S.c, on: false }) }
}
/** When everything that was asked is written down. */
export const settled = () => last.catch(() => 0)
/** Changes the canvas in one step to undo; gives the ids of what was made. See `Canvas::one` for the things. */
let last = Promise.resolve()
export const edit = (...things) => last = last.catch(() => 0).then(async () => {
  if (!things.length) return []
  try {
    const { made, changed } = await ask('edit', { c: S.c, things })
    tell('changed', changed)
    await S.settled?.()
    return made
  } catch (e) { notice(words.failed + ' ' + e.message, true); tell('failed'); throw e }
})
export const back = redo => last = last.catch(() => 0).then(async () => {
  const { changed } = await ask(redo ? 'redo' : 'undo', { c: S.c })
  tell('changed', changed)
  await S.settled?.()
})
// The program says something by itself: an agent or somebody elsewhere changed the canvas.
globalThis.heard = message => { if (message.c === undefined || message.c === S.c) for (const [k, v] of Object.entries(message)) if (k !== 'c') tell(k, v) }

/* ---- making things on the page ---- */

/** el('div.class#id', { props }, ...children) */
export function el(what, props = {}, ...kids) {
  const [, tag, rest] = what.match(/^([\w-]*)(.*)$/), e = document.createElement(tag || 'div')
  for (const [, sign, name] of rest.matchAll(/([.#])([\w-]+)/g)) sign === '.' ? e.classList.add(name) : e.id = name
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined) continue
    if (k === 'style' && typeof v === 'object') for (const [p, s] of Object.entries(v)) e.style.setProperty(p, s)
    else if (k in e && k !== 'list') e[k] = v
    else if (v !== false && v !== null) e.setAttribute(k, v === true ? '' : v)
  }
  e.append(...kids.flat(9).filter(k => k !== null && k !== undefined && k !== false))
  return e
}
export const icon = name => { const t = document.createElement('template'); t.innerHTML = `<svg class="icon" viewBox="0 0 24 24">${icons[name] ?? ''}</svg>`; return t.content.firstChild }
/** A button with a picture or a word. */
export const button = (face, label, run, more = {}) => {
  const { cls, ...rest } = more, b = el('button', { title: label, ariaLabel: label, ...rest }, icons[face] ? icon(face) : face)
  if (cls) b.classList.add(...cls.split(' ').filter(Boolean))
  b.addEventListener('click', e => { run(e); if (!b.closest('[popover]')) b.blur() })
  return b
}
export const typing = e => e.target.closest?.('input,textarea,[contenteditable],select')

export function notice(text, bad) {
  const n = el('div.notice' + (bad ? '.bad' : ''), {}, text)
  $('notices').append(n)
  setTimeout(() => n.remove(), bad ? 6000 : 2500)
}

on('notice', text => notice(text))

/* ---- the words that do not belong to one command or field ---- */

export const words = {
  app: 'Octropy Design', saved: '— Auto-saved', failed: 'That did not work.', page: n => `Page ${n}`, frame: 'Frame', untitled: 'Untitled', locked: 'It is locked.',
  copy: name => name.replace(/ copy( \d+)?$/, (_, n) => '') + ' copy',
}
