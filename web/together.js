// Other people: adding them by their code, sharing this canvas with them, and seeing where they are and what they have in hand.
import { $, S, ask, button, clamp, edit, el, icon, notice, on, round, tell } from './base.js'
import { cam, look, outof, room, talk, toCanvas, toScreen, turnTo } from './view.js'
import { marks, draw } from './pick.js'
import { pointer } from './hands.js'
import { dialog, under } from './commands.js'
import { choice } from './fields.js'

export let P = { octropy: 'missing', me: null, friends: [], asks: [], problem: null }, shares = { canvases: [], offers: [] }
const COLOURS = ['#e5484d', '#0177d3', '#1f9d55', '#b45309', '#8e4ec6', '#d6409f', '#0d9488', '#d97706']
export const colourOf = id => COLOURS[[...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % COLOURS.length]
const nameOf = id => P.friends.find(f => f.id === id)?.name
/** What is known about sharing this canvas, or nothing. */
export const mine = () => shares.canvases.find(c => c.path === S.path)
export const myRole = () => mine()?.role ?? 'edit'
export const face = (name, id, more = {}, inside) => el('i.face', { title: name, style: { background: colourOf(id) }, ...more }, inside ?? (name || '?').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase())
const ROLES = [['edit', 'May change it'], ['comment', 'May comment'], ['look', 'May look']]

let known = ''
on('people', p => { P = p; if (p.me && p.me.name !== known) ask('me', { name: known = p.me.name }); tell('people changed') })
on('shares', s => { shares = s; role(); tell('people changed') })
on('people changed', () => { tell('bars'); fill?.() })
on('opened', async () => { here.clear(); const s = await ask('shares', {}); if (s.people) P = s.people; shares = s; role(); tell('people changed'); say(true) })
// Somebody who may only look has no tools to change things with.
function role() { document.body.dataset.role = myRole(); S.fixed = ['look', 'comment'].includes(myRole()) }

/* ---- the window for it ---- */

let fill
on('share', () => {
  const box = el('div.people.scrolls'), d = el('dialog.sheet.share', {}, el('h3', {}, 'Work together'), box)
  fill = () => { if (!box.contains(document.activeElement) || document.activeElement.tagName !== 'INPUT') box.replaceChildren(...inside()) }
  d.addEventListener('close', () => fill = null)
  dialog(d)
  fill()
  ask('wake', {}).then(p => tell('people', p))
})
function inside() {
  const say_ = { missing: ['Octropy is not on this computer yet', 'Working together goes straight from computer to computer, through a small program called Octropy. Install it, and this goes on by itself. Nothing passes through a server.'], brought: ['Work together, straight from computer to computer', 'That goes through Octropy, a small program that came with Octropy Design. It is put on this computer once, shared with other apps that use it, and removes itself with the last of them. It runs in the background and also passes on a little for others, sealed, so nobody can read it. Everything else in Octropy Design works without it.'], off: ['Starting Octropy…', ''], starting: ['Starting Octropy…', ''], old: ['Octropy is too old', 'Update it, and this goes on by itself.'] }[P.octropy]
  if (say_) return [P.problem && el('p.note.bad', {}, P.problem), el('p', {}, el('b', {}, say_[0])), el('p.note', {}, say_[1]),
    P.octropy === 'brought' && button('Set up Octropy', 'Set up Octropy', () => ask('wake', { setUp: true }).then(p => tell('people', p)), { cls: 'main' })].filter(Boolean)
  if (!P.me) return [el('p.note', {}, 'Making your code…')]
  const now = mine(), code = el('input', { placeholder: 'Their code, DESIGN1-…', spellcheck: false, ariaLabel: 'Their code', onkeydown: e => { e.stopPropagation(); if (e.key === 'Enter') add() } })
  const add = async () => { const v = code.value.trim(); if (!v) return; code.value = ''; code.blur(); tell('people', await ask('add', { code: v })); setTimeout(() => P.problem && notice(P.problem, true), 400) }
  const me = el('input', { value: P.me.name, ariaLabel: 'Your name', spellcheck: false, onkeydown: e => { e.stopPropagation(); if (e.key === 'Enter') me.blur() }, onchange: () => ask('rename-me', { name: me.value.trim() || 'Somebody' }) })
  const out = [
    ...P.asks.map(a => el('div.person.new', {}, face(a.name, a.id), el('span', {}, el('b', {}, a.name), ' wants to work with you'), button('No', 'No', () => answer(a, false)), button('Yes', 'Yes', () => answer(a, true), { cls: 'main' }))),
    ...shares.offers.map(o => el('div.person.new', {}, face(nameOf(o.from) ?? '?', o.from), el('span', {}, el('b', {}, nameOf(o.from) ?? 'Somebody'), ' shares “', o.name, '” with you'), button('No', 'No', () => ask('decline', { id: o.id })), button('Get it', 'Get it', () => ask('accept', { id: o.id }).then(() => notice(`“${o.name}” is on its way.`)), { cls: 'main' }))),
    el('h4', {}, 'You'), el('div.person', {}, face(P.me.name, P.me.id), me),
    el('div.code', {}, el('code', { title: P.me.code }, P.me.code), button('Copy my code', 'Copy my code', () => navigator.clipboard.writeText(P.me.code).then(() => notice('Your code is copied. Send it to who you want to work with.')), { cls: 'main' })),
    el('h4', {}, 'Add somebody'), el('div.code', {}, code, button('Add', 'Add', add, { cls: 'main' })),
    P.friends.length ? el('h4', {}, `Who may see “${S.name}”`) : el('p.note', {}, 'Send your code to somebody, or paste theirs. They say yes once; from then on you can share canvases.'),
    ...P.friends.map(f => {
      const may = now?.with[f.id]
      return el('div.person' + (f.online ? '' : '.away'), {}, face(f.name, f.id), el('span', {}, f.name || 'Somebody', el('small', {}, f.asked ? 'has not said yes yet' : f.online ? 'here now' : 'away')),
        f.asked ? null : choice(may ?? '', [['', 'Not shared'], ...ROLES], v => ask('share', { c: S.c, friend: f.id, role: v || null }), 'What they may do'),
        button('more', 'More', e => under(e.currentTarget, [['Remove from my people', () => ask('remove', { friend: f.id }).then(p => tell('people', p))]])))
    }),
  ]
  if (P.problem) out.unshift(el('p.note.bad', {}, P.problem))
  if (now && now.role !== 'edit') out.push(el('p.note', {}, now.role === 'look' ? 'Whoever shared this canvas lets you look only.' : 'Whoever shared this canvas lets you comment.'))
  return out
}
const answer = (a, yes) => ask('answer', { id: a.id, yes }).then(p => tell('people', p))

/** For the bar at the top right: who is here, and the button. */
export function faces() {
  const wait = P.asks.length + shares.offers.length
  return [here.size ? el('div.pill.faces', {}, ...[...here].map(([id, h]) => face(h.n, id, { title: `${h.n}${h.p === S.page?.id ? '' : ', on ' + (S.pages.find(p => p.id === h.p)?.name ?? 'another page')} — click to follow`, className: 'face' + (S.follow === id ? ' followed' : ''), onclick: () => tell('follow', S.follow === id ? null : id) }))) : null,
    el('div.pill', {}, button(el('span', {}, icon('share'), 'Share', wait ? el('em', {}, wait) : null), 'Work together', () => tell('share')))]
}

/* ---- where everybody is ---- */

// By person: { n: name, p: page, at: pointer or null, v: middle of their view and zoom, s: what is selected as [frame, layer or null] }
export const here = new Map
const layer = el('div#others')
$('stage').append(layer)
let last = 0, soon = 0, was = ''
/** Tells the others where I am: at most 20 times a second while moving, and every 8 seconds to say I am still here. */
function say(now) {
  if (!Object.keys(mine()?.with ?? {}).length || !P.friends.some(f => f.online)) return
  clearTimeout(soon)
  const wait = 50 - (performance.now() - last)
  if (!now && wait > 0) { soon = setTimeout(say, wait); return }
  last = performance.now()
  const [x, y, w, h] = room(), said = { n: P.me?.name ?? '', p: S.page.id, at: pointer.in === false || S.options.noPointers ? null : toCanvas(pointer.x, pointer.y).map(v => round(v, 1)), v: [...toCanvas(x + w / 2, y + h / 2).map(v => round(v, 1)), round(cam.z, 1000), w], s: S.picked.slice(0, 6).map(p => [p.f.id, p.id]) }
  const text = JSON.stringify(said)
  if (text === was && !now) return
  was = text
  ask('here', { c: S.c, here: said })
}
$('stage').addEventListener('pointerleave', () => { pointer.in = false; say() })
$('stage').addEventListener('pointermove', () => { pointer.in = true; say() })
on('look', () => { say(); place() })
on('picked', () => say())
on('page', () => { say(); place(); tell('bars') })
setInterval(() => { say(true); for (const [id, h] of here) if (performance.now() - h.t > 20000) gone(id) }, 8000)
const gone = id => { if (!here.delete(id)) return; if (S.follow === id) tell('follow', null); place(); outlines(); tell('bars') }
on('left', gone)
on('here', h => {
  if (h.via === P.me?.id) return
  const old = here.get(h.via)
  here.set(h.via, { ...h, t: performance.now() })
  if (!old) { say(true); notice(`${h.n} is here.`) }
  if (!old || old.p !== h.p || old.n !== h.n) tell('bars')
  if (JSON.stringify(old?.s) !== JSON.stringify(h.s)) outlines()
  place()
  if (S.follow === h.via) go(h)
})
function place() {
  const seen = S.options.noPointers ? [] : [...here].filter(([, h]) => h.at && h.p === S.page?.id)
  while (layer.childElementCount > seen.length) layer.lastChild.remove()
  while (layer.childElementCount < seen.length) layer.append(el('div', {}, icon('select'), el('span')))
  seen.forEach(([id, h], i) => { const e = layer.children[i], [x, y] = toScreen(h.at); e.style.transform = `translate(${round(x, 10)}px,${round(y, 10)}px)`; e.style.setProperty('--who', colourOf(id)); if (e.lastChild.textContent !== h.n) e.lastChild.textContent = h.n })
}
// What they have in hand gets a line in their colour.
let theirs = []
async function outlines() {
  theirs = (await Promise.all([...here].filter(([, h]) => h.p === S.page?.id).flatMap(([id, h]) => (h.s ?? []).map(async ([frame, part]) => {
    const f = S.frames.find(f => f.id === frame)
    if (!f) return null
    const quad = part ? (f.el.isConnected && (await talk(f, 'info', [part]))?.[0]?.quad) : [[0, 0], [f.w, 0], [f.w, f.h], [0, f.h]]
    return quad && { f, quad, colour: colourOf(id), name: h.n }
  })))).filter(Boolean)
  draw()
}
on('touched', () => here.size && outlines())
marks.more.push(() => S.options.noPointers ? '' : theirs.map(t => { const q = t.quad.map(c => toScreen(outof(t.f, c)).map(v => round(v, 10))); return `<polygon points="${q.map(c => c.join()).join(' ')}" style="stroke:${t.colour};stroke-width:1.5"/><text x="${q[3][0]}" y="${q[3][1] + 14}" style="fill:${t.colour}">${t.name.replace(/[&<]/g, '')}</text>` }).join(''))

/* ---- following ---- */

on('follow', id => {
  S.follow = id
  document.body.classList.toggle('following', !!id)
  document.body.style.setProperty('--who', id ? colourOf(id) : '')
  const h = here.get(id)
  if (h) { notice(`You follow ${h.n}. Esc stops.`); go(h) }
  tell('bars')
})
function go(h) {
  const page = S.pages.find(p => p.id === h.p)
  if (page && page !== S.page) turnTo(page)
  const [x, y, w, wide] = h.v, [l, t, mine_, high] = room(), z = clamp(w * mine_ / wide, 0.08, 16)
  look({ x: l + mine_ / 2 - x * z, y: t + high / 2 - y * z, z })
}
$('stage').addEventListener('wheel', () => S.follow && tell('follow', null), { passive: true })
export { edit }
