// The canvases on this computer: the list to begin with, the ones that are open, and what can be done with them. Also the settings.
import { $, S, ask, button, el, icon, kept, mac, notice, on, setOption, settled, tell, words } from './base.js'
import { turnTo } from './view.js'
import { pick, pickedBounds } from './pick.js'
import { dialog, menu, menuBar, under } from './commands.js'
import { rename } from './layers.js'
import { choice, line, toggle } from './fields.js'

/* ---- which are open ---- */

let tabs = kept.get('tabs', [])
const keepTabs = () => kept.set('tabs', tabs = [...new Set(tabs)].slice(-12))
const nameOf = path => path.split(/[/\\]/).pop().replace(/\.design$/, '')
on('touched', () => S.pictured = false)
/** A small picture for the list: of the frame that was chosen for it, or the first. */
async function portrait(c, path, frames) {
  const f = frames.find(f => f.cover) ?? frames.find(f => !f.loose && !f.hidden)
  if (f) await ask('shoot', { c, frame: f.id, scale: 520 / f.w, clip: [0, 0, f.w, Math.min(f.h, f.w * 0.62)], keep: path })
  return f
}
/** Before leaving a canvas. */
async function leave() { await Promise.all(tell('leaving') ?? []); await settled(); if (!S.pictured) portrait(S.c, S.path, S.frames.concat(S.pages.flatMap(p => p.frames))).then(f => f && refresh()).catch(() => 0) }
export async function open(path) {
  if (S.page) await leave()
  try { await (await import('./app.js')).openCanvas(path) } catch (e) { notice(e.message, true); tabs = tabs.filter(t => t !== path); keepTabs(); return home() }
  $('home').hidden = true
  if (!tabs.includes(S.path)) tabs.push(S.path)
  keepTabs()
  tell('bars')
}
async function shut(path) {
  const i = tabs.indexOf(path)
  tabs = tabs.filter(t => t !== path); keepTabs()
  if (path !== S.path) return tell('bars')
  await leave()
  const c = S.c, next = tabs[Math.min(i, tabs.length - 1)]
  await (next ? open(next) : home())
  // The picture is made first; then it may go.
  setTimeout(() => S.c === c && S.page || ask('close', { c }), 4000)
}
/** The others that are open, beside the name of this one. */
export function tabPills() {
  return tabs.length < 2 ? [] : tabs.filter(t => t !== S.path).map(t => {
    const p = el('div.pill.tab', { draggable: true, title: t, ondragstart: e => e.dataTransfer.setData('application/x-tab', t), ondragover: e => e.preventDefault(), ondrop: e => { const from = e.dataTransfer.getData('application/x-tab'); if (!from) return; e.preventDefault(); tabs.splice(tabs.indexOf(from), 1); tabs.splice(tabs.indexOf(t), 0, from); keepTabs(); tell('bars') }, oncontextmenu: e => { e.preventDefault(); menu([['Open', () => open(t)], ['Close', () => shut(t)], ['Close the others', () => { tabs = tabs.filter(o => o === t || o === S.path); keepTabs(); tell('bars') }], ['Copy the place of the file', () => navigator.clipboard.writeText(t)]], e.clientX, e.clientY) } }, button(nameOf(t), 'Open ' + nameOf(t), () => open(t)), button('close', 'Close ' + nameOf(t), () => shut(t), { cls: 'only' }))
    return p
  })
}
// An agent gave it another name.
on('renamed', ([old, path]) => { renamed(old)(path); if (!$('home').hidden) home() })
on('tab', n => { const t = tabs.filter(t => t !== S.path)[n]; if (t) open(t) })
on('close canvas', () => $('home').hidden ? shut(S.path) : null)
on('home', () => S.page && $('home').hidden ? leave().then(home) : home())
on('new canvas', () => make())
async function make(name = words.untitled) { const path = await ask('new', { name }); await open(path); return path }
on('open file', async () => { for (const f of await ask('choose', { kinds: ['design'] })) await open(f.path) })
on('rename canvas', name => ask('rename', { path: S.path, name }).then(renamed(S.path)))
const renamed = old => path => { tabs = tabs.map(t => t === old ? path : t); keepTabs(); for (const k of Object.keys(localStorage)) if (k.includes(old)) { localStorage[k.replace(old, path)] = localStorage[k]; delete localStorage[k] } if (S.path === old) { S.path = path; S.name = nameOf(path); tell('bars') } }
on('duplicate canvas', async () => open(await ask('duplicate', { path: S.path })))

/* ---- the list ---- */

let how = kept.get('list', { sort: 'changed', rows: false }), all = []
const ago = t => { const m = (Date.now() / 1000 - t) / 60; return m < 1 ? 'just now' : m < 60 ? `${m | 0} min ago` : m < 1440 ? `${m / 60 | 0} h ago` : m < 10080 ? `${m / 1440 | 0} days ago` : new Date(t * 1000).toLocaleDateString() }
export async function home() {
  if (S.page) { await pick([]); S.frames.forEach(f => { f.el.remove(); f.label.remove() }); Object.assign(S, { page: null, frames: [], path: '' }); tell('options') }
  document.body.classList.add('home')
  $('home').hidden = false
  all = await ask('files', { home: true, also: tabs.concat(kept.get('also', [])) })
  kept.set('also', all.map(f => f.path).slice(0, 100))
  fill()
  // Those that came from elsewhere have no picture yet. A few at a time, and each only once.
  for (const f of all.filter(f => !f.picture && !tabs.includes(f.path) && !tried.has(f.path)).slice(0, 6)) {
    tried.add(f.path)
    try { const { c, frames } = await ask('peek', { path: f.path }); if (await portrait(c, f.path, frames)) { f.picture = (await ask('files', { also: [f.path] })).find(g => g.path === f.path)?.picture; if (!$('home').hidden) fill() } if (S.c !== c || !S.page) await ask('close', { c }) } catch {}
  }
}
const tried = new Set
export const refresh = () => $('home').hidden || home()
on('shares', () => $('home').hidden || home())
function fill() {
  const list = el('div.files' + (how.rows ? '.rows' : ''))
  const show = () => list.replaceChildren(...all.sort((a, b) => how.sort === 'name' ? a.name.localeCompare(b.name) : b[how.sort] - a[how.sort]).map(card))
  const set = v => { kept.set('list', how = { ...how, ...v }); fill() }
  $('home').replaceChildren(el('nav', {}, el('h1', {}, words.app), button(el('span', {}, icon('grid'), 'All canvases'), 'All canvases', () => home(), { ariaPressed: 'true' }), button(el('span', {}, icon('people'), 'Work together'), 'Work together', () => tell('share')), button(el('span', {}, icon('bot'), 'Connect an agent'), 'Connect an agent', () => tell('connect agent')), el('i.gap'), button(el('span', {}, icon('settings'), 'Settings'), 'Settings', () => tell('settings'))),
    el('main.scrolls', {}, el('header', {}, el('h2', {}, 'All canvases'), el('i.gap'), choice(how.sort, [['changed', 'Last change'], ['name', 'Name'], ['made', 'Newest']], sort => set({ sort }), 'Sort'), button('tiles', 'Tiles', () => set({ rows: false }), { ariaPressed: String(!how.rows) }), button('rows', 'Rows', () => set({ rows: true }), { ariaPressed: String(how.rows) }),
      button('Open…', 'Open', e => under(e.currentTarget, [['A canvas…', () => tell('open file')], ['A picture, SVG, PDF or web page…', () => tell('choose files', 'all')]]), { cls: 'box' }), button('New canvas', 'New canvas', () => make(), { cls: 'main' })), list))
  show()
}
function card(f) {
  const label = el('b', {}, f.name), doing = [['Open', () => open(f.path)], ['Rename', () => rename(label, f.name, name => ask('rename', { path: f.path, name }).then(renamed(f.path)).then(home))], ['Duplicate', () => ask('duplicate', { path: f.path }).then(home)], '-', ['Move to the bin', async () => { tabs = tabs.filter(t => t !== f.path); keepTabs(); await ask('trash', { path: f.path }).catch(e => notice(e.message, true)); notice(`“${f.name}” is in the bin of your computer.`); home() }]]
  return el('div.file', { tabIndex: 0, title: f.path, onclick: () => open(f.path), onkeydown: e => e.key === 'Enter' && e.target === e.currentTarget && open(f.path), oncontextmenu: e => { e.preventDefault(); menu(doing, e.clientX, e.clientY) } },
    el('div.shot', {}, f.picture ? el('img', { src: f.picture, alt: '' }) : 'empty canvas'), el('div', {}, label, el('small', {}, ago(f.changed)), button('more', 'More', e => { e.stopPropagation(); menu(doing, e.clientX, e.clientY) })))
}

/* ---- links to a place: octropy-design:<canvas>/<page, frame, layer or comment> ---- */

export const linkTo = async id => `octropy-design:${await ask('name', { c: S.c })}${id ? '/' + id : ''}`
on('copy link', async p => { const one = p?.id && !p.f ? p.id : S.picked[0] ? S.picked[0].id ?? S.picked[0].f.id : S.page.id; await navigator.clipboard.writeText(await linkTo(one)); notice('The link is copied. It opens exactly this place, for whoever has this canvas.') })
on('go to', async what => {
  const m = /^octropy-design:(?:\/\/)?([\w]+)(?:\/([\d@/]+))?/.exec(what)
  if (!m) return /\.design$/.test(what) ? open(what) : notice('That link leads nowhere.', true)
  const path = await ask('where', { id: m[1] })
  if (!path) return notice('That canvas is not on this computer.', true)
  if (path !== S.path) await open(path)
  if (m[2]) goTo(m[2])
})
on('go to place', id => goTo(id))
/** Shows a page, frame, layer or comment of this canvas. */
export async function goTo(id) {
  const page = S.pages.find(p => p.id === id || p.frames.some(f => f.id === id)) , comments = await import('./comments.js'), c = comments.all.find(c => c.id === id)
  if (c) return comments.goTo(c)
  const at = page ? { page, frame: page.id === id ? null : id } : await ask('stands', { c: S.c, id }).then(w => w && { page: S.pages.find(p => p.id === w.page), frame: w.frame, layer: id }).catch(() => null)
  if (!at?.page) return notice('That is not there any more.')
  if (at.page !== S.page) await turnTo(at.page)
  const f = S.frames.find(f => f.id === at.frame)
  if (!f) return
  await pick({ f, id: null }); await f.loaded
  if (at.layer) await pick({ f, id: at.layer })
  const b = pickedBounds(); if (b) { const { show } = await import('./view.js'); show(b) }
}

/* ---- settings ---- */

// White, unless somebody chooses otherwise. The bar of the window is the system's, so that hears it too.
const night = matchMedia('(prefers-color-scheme: dark)')
const theme = () => { const look = S.options.theme ?? 'light', dark = look === 'dark' || look === 'system' && night.matches; document.documentElement.classList.toggle('dark', dark); ask('theme', { look, dark }); import('./view.js').then(v => v.themed()) }
night.addEventListener('change', theme)
on('dark or light', () => { setOption('theme', document.documentElement.classList.contains('dark') ? 'light' : 'dark'); theme() })
on('settings', () => {
  const box = el('div.settings')
  const fill = () => box.replaceChildren(
    line('Look', choice(S.options.theme ?? 'light', [['light', 'White'], ['dark', 'Dark'], ['system', 'As the system']], v => { setOption('theme', v); theme() })),
    line('Panels', choice(S.options.docked ? '1' : '', [['', 'Float'], ['1', 'At the side']], v => { setOption('docked', !!v); fill() })),
    ...S.page ? [el('h4', {}, 'This canvas'), line('Internet', toggle(S.online, async v => { S.online = v; await ask('online', { c: S.c, on: v }); S.frames.forEach(f => tell('reload', f)); fill() }, 'Internet')), el('p.note', {}, S.online ? 'Frames may load pictures, fonts and scripts from the internet. Whoever runs those servers can see that you do.' : 'Frames load nothing from the internet. Turn this on only for a design you trust.')] : [],
    el('h4', {}, 'Files'), el('p.note', {}, 'Every canvas is one file on this computer. Nothing goes anywhere by itself.'))
  fill()
  dialog(el('dialog.sheet', {}, el('h3', {}, 'Settings'), box))
})
theme()

/* ---- panels at the side, and how wide ---- */

function sides() {
  document.body.classList.toggle('docked', !!S.options.docked)
  document.body.style.setProperty('--left', (S.options.left ?? 256) + 'px'); document.body.style.setProperty('--right', (S.options.right ?? 272) + 'px')
}
for (const side of ['left', 'right']) {
  const bar = el('i.wider.' + side, { onpointerdown: e => {
    e.preventDefault(); bar.setPointerCapture(e.pointerId)
    const from = $(side).offsetWidth
    bar.onpointermove = m => { S.options[side] = Math.max(220, Math.min(480, from + (m.clientX - e.clientX) * (side === 'left' ? 1 : -1))); sides() }
    bar.onpointerup = () => { bar.onpointermove = null; setOption(side, S.options[side]) }
  }, ondblclick: () => { setOption(side, undefined); sides() } })
  document.body.append(bar)
}
on('options', sides)
sides()

/** The first thing to see: the canvas the program was asked for, or the list. */
export async function begin(open_) {
  // A file that cannot be opened is said so, and the list stands there instead of nothing.
  if (await open_().catch(e => notice(e.message, true))) { $('home').hidden = true; if (!tabs.includes(S.path)) tabs.push(S.path); keepTabs(); tell('bars') } else await home()
  if (mac) ask('menus', menuBar())
}
