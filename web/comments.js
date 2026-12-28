// Comments: a pin on a layer, a frame or a place, with answers. They stand in the file, so agents can read and answer them too.
import { $, S, ask, button, edit, el, notice, on, round, tell, kept } from './base.js'
import { centre, into, outof, talk, toCanvas, toScreen, turnTo } from './view.js'
import { layerAt } from './pick.js'
import { setTool, drag } from './hands.js'
import { addTab, rebuild, showTab } from './layers.js'
import { under } from './commands.js'
import { P, colourOf, face, here } from './together.js'

export let all = []
let open = null, home = null, spots = new Map
const pins = el('div#pins')
$('stage').append(pins)
const me = () => P.me?.name ?? 'Me', ago = t => { const m = (Date.now() / 1000 - t) / 60; return m < 1 ? 'just now' : m < 60 ? `${m | 0} min ago` : m < 1440 ? `${m / 60 | 0} h ago` : new Date(t * 1000).toLocaleDateString() }
const now = () => Math.round(Date.now() / 1000)
on('opened', async () => { open = home = null; take(await ask('comments', { c: S.c })) })
on('touched', c => { if (c.comments) take(c.comments); else if (all.length) find() })
const take = list => { all = list; find(); rebuild('comments') }

/** Where each pin stands on the canvas. On a layer it goes along with the layer; when that is gone it stays where it was. */
async function find() {
  spots = new Map((await Promise.all(all.filter(c => c.page === S.page?.id).map(async c => {
    const f = S.frames.find(f => f.id === c.frame)
    if (c.frame && !f) return null
    const i = f && c.part && f.el.isConnected ? (await talk(f, 'info', [c.part]))?.[0] : null
    return [c.id, i ? outof(f, [i.rect[0] + c.fx * i.rect[2], i.rect[1] + c.fy * i.rect[3]]) : f ? outof(f, [c.x, c.y]) : [c.x, c.y]]
  }))).filter(Boolean))
  place()
}
on('loaded', () => all.length && find())
on('page', () => { close(); find() })
on('look', place)
on('options', place)
function place() {
  const seen = S.options.noComments ? [] : all.filter(c => spots.has(c.id) && (!c.done || c.id === open?.id))
  pins.replaceChildren(...seen.map(c => { const [x, y] = toScreen(spots.get(c.id)), p = face(c.by, c.by, { title: c.text, style: { background: colourOf(c.by), transform: `translate(${round(x, 1)}px,${round(y, 1)}px)` } }); p.classList.toggle('on', c.id === open?.id); p.onpointerdown = e => press(e, c, p); return p }))
  if (open?.box) { const at = spots.get(open.id) ?? open.at, [x, y] = toScreen(at), b = open.box; b.style.transform = `translate(${Math.min(innerWidth - b.offsetWidth - 10, x + 34)}px,${Math.max(10, Math.min(innerHeight - b.offsetHeight - 10, y - 30))}px)` }
}
function press(e, c, p) {
  e.preventDefault(); e.stopPropagation()
  // Pulling it moves it.
  drag(e, { move(m) { spots.set(c.id, toCanvas(m.clientX, m.clientY)); p.style.transform = `translate(${m.clientX}px,${m.clientY}px)` }, async end(up, did) { did ? edit(['set', c.id, await spot(up)]) : show(c) } })
}
async function spot(e) {
  const at = toCanvas(e.clientX, e.clientY), p = await layerAt(e.clientX, e.clientY, { deeper: true }), no = { page: S.page.id, frame: null, part: null, fx: null, fy: null }
  if (!p?.f) return { ...no, x: round(at[0]), y: round(at[1]) }
  const [x, y] = into(p.f, at), r = p.hit?.rect
  return { ...no, frame: p.f.id, x: round(x), y: round(y), ...r?.[2] && r[3] ? { part: p.id, fx: round((x - r[0]) / r[2], 1000), fy: round((y - r[1]) / r[3], 1000) } : {} }
}

/* ---- writing ---- */

const names = () => [...new Set([...P.friends.map(f => f.name), ...[...here.values()].map(h => h.n), ...all.flatMap(c => [c.by, ...c.answers.map(a => a.by)]), 'Claude'])].filter(n => n && n !== me())
const marked = text => { const known = names().concat(me()).sort((a, b) => b.length - a.length).map(n => '@' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')); return known.length ? text.split(RegExp(`(${known.join('|')})`)).map((t, i) => i % 2 ? el('b.who', {}, t) : t) : [text] }
function field(hint, value, done) {
  const t = el('textarea', { placeholder: hint, value, rows: 1, ariaLabel: hint }), size = () => { t.style.height = 'auto'; t.style.height = Math.min(160, t.scrollHeight) + 'px' }
  const end = () => { const v = t.value.trim(); if (v) { t.value = ''; done(v) } }
  t.oninput = () => { size(); const m = /@([\p{L}\d ]{0,20})$/u.exec(t.value.slice(0, t.selectionStart)); const who = m && names().filter(n => n.toLowerCase().startsWith(m[1].toLowerCase())); list.replaceChildren(...(who?.length ? who.slice(0, 6) : []).map(n => button('@' + n, n, () => { t.setRangeText('@' + n + ' ', t.selectionStart - m[0].length, t.selectionStart, 'end'); list.replaceChildren(); t.focus() }))) }
  t.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); list.childElementCount && /@\S*$/.test(t.value) ? list.firstChild.click() : end() } if (e.key === 'Escape') close() }
  const list = el('div.whos')
  setTimeout(() => { size(); t.focus() })
  return el('div.write', {}, list, t, button('up', 'Send', end, { cls: 'main' }))
}
const top = async () => home ??= await ask('top', { c: S.c, kind: 'comments' })
on('comment here', async e => {
  setTool('select')
  const at = toCanvas(e.clientX, e.clientY), where = await spot(e), box = el('div.thread.new', {}, field('Write a comment…', '', async text => { close(); const [id] = await edit(['part', await top(), 'comment', { ...Object.fromEntries(Object.entries(where).filter(([, v]) => v !== null)), text, by: me(), when: now() }]); id ? show(all.find(c => c.id === id)) : notice('Your comment is on its way.') }))
  close(); open = { box, at }; $('stage').append(box); place()
})
export function close() { open?.box?.remove(); open = null; place() }
const words = (o, answer) => {
  const text = el('p', {}, marked(o.text)), mine = o.by === me()
  return el('div.said', {}, face(o.by, o.by), el('div', {}, el('header', {}, el('b', {}, o.by), el('small', {}, ago(o.when)), el('i.gap'), mine || !answer ? button('more', 'More', e => under(e.currentTarget, [mine && ['Change', () => text.replaceWith(field('', o.text, t => edit(['set', o.id, { text: t }])))], ['Copy link', () => linkTo(o.id).then(link => navigator.clipboard.writeText(link))], mine && ['Delete', () => { if (!answer) close(); edit(['bin', o.id]) }]])) : null), text))
}
export function show(c) {
  if (!c) return
  const again = open?.id === c.id && open.box, typing = again && again.querySelector('textarea')?.value
  if (open && !again) close()
  const box = el('div.thread', {}, el('div.scrolls', {}, words(c), ...c.answers.map(a => words(a, true))), field('Answer…', typing || '', text => edit(['part', c.id, 'answer', { text, by: me(), when: now() }])), el('footer', {}, button(c.done ? 'reopen' : 'done', c.done ? 'Open again' : 'Done', () => { edit(['set', c.id, { done: c.done ? null : true }]); close() }), el('i.gap'), button('close', 'Close', close)))
  box.onpointerdown = e => e.stopPropagation()
  again ? again.replaceWith(box) : $('stage').append(box)
  box.firstChild.scrollTop = 1e6
  open = { id: c.id, box, at: [0, 0] }
  place()
}
on('touched', c => { if (c.comments && open?.id) { const one = all.find(o => o.id === open.id); one ? show(one) : close() } })
on('press', close)
on('command', close)

/* ---- the list ---- */

let which = kept.get('comments', 'open')
export async function goTo(c) {
  const page = S.pages.find(p => p.id === c.page)
  if (page && page !== S.page) await turnTo(page)
  await find()
  const at = spots.get(c.id)
  if (at) centre([...at, ...at])
  show(c)
}
function panel(box) {
  const list = all.filter(c => which === 'all' || (which === 'done') === !!c.done && (which !== 'mine' || [c, ...c.answers].some(o => o.by === me() || o.text.includes('@' + me())))).sort((a, b) => b.when - a.when)
  box.replaceChildren(el('section', {}, el('h4', {}, 'Comments', el('i.gap'), button('plus', 'New comment', () => setTool('comment'))), el('div.seg', {}, [['open', 'Open'], ['mine', 'For me'], ['done', 'Done'], ['all', 'All']].map(([k, t]) => button(t, t, () => { kept.set('comments', which = k); rebuild('comments') }, { ariaPressed: String(which === k) })))),
    el('div.scrolls.list', {}, list.length ? list.map(c => el('div.said.go', { onclick: () => goTo(c) }, face(c.by, c.by), el('div', {}, el('header', {}, el('b', {}, c.by), el('small', {}, ago(c.when))), el('p', {}, marked(c.text)), c.answers.length ? el('small', {}, `${c.answers.length} answer${c.answers.length > 1 ? 's' : ''}`) : null))) : el('p.note', {}, 'Press ', el('kbd', {}, 'C'), ' and click somewhere to say something about it.')))
}
addTab('comments', 'comment', 'Comments', panel)
export { showTab }
