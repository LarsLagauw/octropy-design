// Finding words on all pages, in texts and in names, and replacing them.
import { $, S, ask, button, edit, el, kept, notice, on } from './base.js'
import { centre, turnTo } from './view.js'
import { pick, pickedBounds } from './pick.js'
import { choice } from './fields.js'

let box = null, hits = [], at = -1, soon
export const how = { words: '', to: '', ...kept.get('find', { kind: 'all', case: false, whole: false }) }
export const found = () => hits
export async function look(stay) {
  hits = how.words ? await ask('find', { c: S.c, words: how.words, kind: how.kind, case: how.case, whole: how.whole }) : []
  // This page first.
  const order = p => (p === S.page.id ? -1 : S.pages.findIndex(q => q.id === p))
  hits.sort((a, b) => order(a.page) - order(b.page))
  if (!stay) at = -1
  say()
}
const say = () => { const n = box?.querySelector('small'); if (n) n.textContent = !how.words ? '' : hits.length ? `${at < 0 ? '' : at + 1 + ' of '}${hits.length}` : 'Nothing' }
export async function step(by) {
  if (!hits.length) return
  at = at < 0 ? (by > 0 ? 0 : hits.length - 1) : (at + by + hits.length) % hits.length
  say()
  const h = hits[at], page = S.pages.find(p => p.id === h.page)
  if (page !== S.page) await turnTo(page)
  const f = S.frames.find(f => f.id === h.frame)
  if (!f) return
  await pick({ f, id: null }); await f.loaded
  if (h.kind !== 'frame' && !f.loose) await pick({ f, id: h.part })
  const b = pickedBounds(); if (b) centre(b)
}
const change = h => h.kind === 'text' ? ['words', h.id, h.at, h.len, how.to] : ['set', h.id, { [h.kind === 'frame' ? 'name' : '@data-o-name']: [...h.text].toSpliced(h.at, h.len, ...how.to).join('') }]
export async function replace() {
  if (at < 0) return step(1)
  const h = hits[at]
  if (h.locked) { notice('It is locked.'); return step(1) }
  await edit(change(h))
  const was = at; await look(true); at = was - 1
  if (hits.length) await step(1); else say()
}
export async function replaceAll() {
  // From the end to the beginning, so that places stay right; a name with two hits is changed as a whole.
  const free = hits.filter(h => !h.locked), names = new Map
  for (const h of free.filter(h => h.kind !== 'text')) names.set(h.id, [...names.get(h.id) ?? [], h])
  const things = [...free.filter(h => h.kind === 'text').sort((a, b) => b.at - a.at).map(change), ...[...names.values()].map(all => { let t = [...all[0].text]; for (const h of all.sort((a, b) => b.at - a.at)) t.splice(h.at, h.len, ...how.to); return ['set', all[0].id, { [all[0].kind === 'frame' ? 'name' : '@data-o-name']: t.join('') }] })]
  if (things.length) await edit(...things)
  notice(`Replaced ${free.length}${hits.length > free.length ? `; ${hits.length - free.length} are locked` : ''}.`)
  await look()
}
const shut = () => { box?.remove(); box = null }
on('find', more => {
  shut()
  const field = (k, hint, go) => el('input', { value: how[k], placeholder: hint, spellcheck: false, ariaLabel: hint, oninput: e => { how[k] = e.target.value; if (k === 'words') { clearTimeout(soon); soon = setTimeout(look, 120) } }, onkeydown: e => { e.stopPropagation(); if (e.key === 'Escape') shut(); if (e.key === 'Enter') { e.preventDefault(); go(e) } } })
  const flip = (k, face, label) => button(face, label, e => { how[k] = !how[k]; e.currentTarget.ariaPressed = String(how[k]); keep(); look() }, { ariaPressed: String(how[k]) }), keep = () => kept.set('find', { kind: how.kind, case: how.case, whole: how.whole })
  const words = field('words', 'Find', e => step(e.shiftKey ? -1 : 1))
  box = el('div#find.island', {}, el('div', {}, words, el('small'), flip('case', 'Aa', 'Match capitals'), flip('whole', 'ab|', 'Whole words'), choice(how.kind, [['all', 'Everywhere'], ['text', 'Texts'], ['layer', 'Layer names'], ['frame', 'Frame names']], v => { how.kind = v; keep(); look() }, 'Where'), button('prev', 'Previous', () => step(-1)), button('right', 'Next', () => step(1)), button('close', 'Close', shut)),
    more || how.more ? el('div', {}, field('to', 'Replace with', replace), button('Replace', 'Replace', replace, { cls: 'box' }), button('All', 'Replace all', replaceAll, { cls: 'box' })) : null)
  document.body.append(box)
  words.focus(); words.select()
  if (how.words) look()
})
on('opened', shut)
on('home', shut)
export { $ }
