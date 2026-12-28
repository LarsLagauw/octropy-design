// The font menu: what is in this canvas, what this computer has, and ready ones that are fetched once.
import { S, ask, button, edit, el, icon, notice, on } from './base.js'
import { firstFont, fonts } from './design.js'
import { layers, wholeFrames } from './pick.js'
import { talk } from './view.js'
import { tree } from './edits.js'
import { T, home, load } from './tokens.js'

const upright = 'wght@100..900', both = 'ital,wght@0,100..900;1,100..900', from = (a, b, italic = true) => italic ? `ital,wght@0,${a}..${b};1,${a}..${b}` : `wght@${a}..${b}`, some = (...w) => 'ital,wght@' + [0, 1].flatMap(i => w.map(v => `${i},${v}`)).join(';')
const READY = { Inter: 'ital,opsz,wght@0,14..32,100..900;1,14..32,100..900', Geist: upright, Roboto: both, 'Open Sans': from(300, 800), Lato: some(400, 700, 900), Manrope: from(200, 800, false), 'DM Sans': 'ital,opsz,wght@0,9..40,100..1000;1,9..40,100..1000', 'Space Grotesk': from(300, 700, false), 'Plus Jakarta Sans': from(200, 800), 'Work Sans': both, Nunito: from(200, 1000), Poppins: some(400, 500, 600, 700), 'Playfair Display': from(400, 900), Lora: from(400, 700), Merriweather: from(300, 900), 'Source Serif 4': 'ital,opsz,wght@0,8..60,200..900;1,8..60,200..900', Fraunces: 'ital,opsz,wght@0,9..144,100..900;1,9..144,100..900', 'EB Garamond': from(400, 800), 'JetBrains Mono': from(100, 800), 'IBM Plex Mono': some(400, 500, 700), 'Geist Mono': upright, 'Fira Code': from(300, 700, false) }
let computer = null

const own = () => [...new Set(T.fonts.map(f => f.name))]
async function add(list) { const at = await home('fonts'); await edit(...list.map(f => ['part', at, 'font', f])); await load(); return list[0].name }
/** Fetches a ready font, once. From then on it is in the canvas. */
export async function ready(name) {
  if (own().includes(name)) return name
  notice(`Fetching ${name}…`)
  return add(await ask('google-font', { c: S.c, name, axes: READY[name] ?? 'wght@400;700' }))
}
export async function file(f) { const key = document.querySelector('meta[name=key]').content, r = await fetch('/do/font/' + S.c, { method: 'POST', headers: { 'x-key': key, 'x-name': encodeURIComponent(f.name) }, body: await f.arrayBuffer() }); if (!r.ok) throw Error(await r.text()); return add([await r.json()]) }
on('take font', f => file(f).then(n => notice(`${n} is in this canvas now.`), e => notice(e.message, true)))

fonts.choose = async (at, now, put) => {
  const search = el('input.text', { placeholder: 'Search fonts', spellcheck: false }), list = el('div.scrolls.fonts'), box = el('div.picker', { popover: 'auto' }, search, list, el('footer', {}, button('Add a font file…', 'Add a font file', () => { const i = el('input', { type: 'file', accept: '.ttf,.otf,.woff,.woff2', multiple: true }); i.onchange = async () => { try { for (const f of i.files) take(await file(f)) } catch (e) { notice(e.message, true) } }; i.click() }, { cls: 'box' })))
  const take = name => { put(name); box.hidePopover() }
  const f = layers()[0]?.f ?? wholeFrames()[0] ?? S.typing?.f, used = f ? await usedIn(f) : []
  const row = (name, go, more) => el('div.font' + (name === now ? '.on' : ''), {}, el('button', { style: { 'font-family': `"${name}"` }, onclick: go }, name), more)
  const part = (title, names, make) => { const w = search.value.toLowerCase(), all = names.filter(n => n.toLowerCase().includes(w)); return all.length ? [el('h5', {}, title), ...all.slice(0, 80).map(make)] : [] }
  // The names stand in their own letters; those out of the canvas are read only for that.
  for (const f of T.fonts) if (![...document.fonts].some(o => o.asset === f.asset)) document.fonts.add(Object.assign(new FontFace(f.name, `url(${f.asset.replace('asset:', '/asset/')})`), { asset: f.asset }))
  const fill = () => {
    const tokens = T.tokens.filter(t => t.kind === 'font')
    list.replaceChildren(...part('Tokens', tokens.map(t => t.name), n => row(n, () => take(`var(--${n})`))),
      ...part('In this canvas', own(), n => row(n, () => take(n), button('trash', 'Take out of the canvas', async () => { await edit(...T.fonts.filter(f => f.name === n).map(f => ['bin', f.id])); await load(); fill() }))),
      ...part('Used here', used.filter(n => !own().includes(n)), n => row(n, () => take(n))),
      ...part('Ready ones. Choosing one fetches it from Google, once', Object.keys(READY).filter(n => !own().includes(n)), n => row(n, () => ready(n).then(take, e => notice(e.message, true)), icon('globe'))),
      ...part('On this computer', computer ?? [], n => row(n, () => take(n), own().includes(n) ? null : button('pin', 'Keep it in the canvas, so that others see it too', () => ask('computer-font', { c: S.c, name: n }).then(add).then(fill).catch(e => notice(e.message, true))))))
  }
  search.oninput = fill
  search.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') list.querySelector('.font button')?.click() }
  document.body.append(box)
  box.addEventListener('toggle', e => e.newState === 'closed' && box.remove())
  box.showPopover()
  const r = at.getBoundingClientRect()
  Object.assign(box.style, { left: Math.max(8, Math.min(r.left, innerWidth - box.offsetWidth - 8)) + 'px', top: Math.max(8, Math.min(r.bottom + 6, innerHeight - 420)) + 'px' })
  fill(); search.focus()
  if (!computer) { computer = await ask('families', {}); if (box.isConnected) fill() }
}
async function usedIn(f) {
  const { of } = await tree(f), all = await talk(f, 'read', { ids: [...of.keys()].slice(0, 300), props: ['font-family'] }) ?? []
  return [...new Set(all.filter(a => a?.text).map(a => firstFont(a.look['font-family'])))]
}
