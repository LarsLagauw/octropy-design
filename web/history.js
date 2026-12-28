// How a frame or component was before: the last fifty versions, by whom and when. Looking changes nothing; bringing one back is a change like any other.
import { S, ask, button, el, notice, on, tell } from './base.js'
import { wholeFrames, layers } from './pick.js'
import { dialog } from './commands.js'

const when = t => new Date(t * 1000).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
async function show(id, name, [w, h]) {
  const all = await ask('versions', { c: S.c, id }), list = el('div.scrolls.versions'), shot = el('div.shot'), back = button('Bring this back', 'Bring this version back', async () => { const { changed } = await ask('restore', { c: S.c, id, v: all[at].v }); tell('changed', changed); d.close(); notice('It is back. What was there before is in the list too.') }, { cls: 'main' })
  if (!all.length) return notice('Nothing has changed here yet.')
  let at = 0
  const d = el('dialog.sheet.history', {}, el('h3', {}, `Versions of “${name}”`), el('div', {}, list, shot), el('footer', {}, button('Close', 'Close', () => d.close()), back))
  const fill = () => {
    list.replaceChildren(...all.map((v, i) => el('button', { ariaPressed: String(i === at), onclick: () => { at = i; fill() } }, el('b', {}, i ? when(v.when) : 'Now'), el('small', {}, v.who || 'Somebody'))))
    const s = Math.min(520 / w, 420 / h, 1)
    shot.replaceChildren(el('iframe', { sandbox: '', src: `/version/${S.c}/${id}/${all[at].v}`, style: { width: w + 'px', height: h + 'px', transform: `scale(${s})` } }))
    Object.assign(shot.style, { width: w * s + 'px', height: h * s + 'px' })
    back.disabled = !at
  }
  fill()
  dialog(d)
}
on('history', () => { const f = wholeFrames()[0] ?? layers()[0]?.f; f && show(f.id, f.name, [f.w, f.h]) })
on('history of', c => show(c.id, c.name, [500, 400]))
