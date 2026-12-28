// Begins everything, and holds the bars: name, tools, zoom, and the small bar for text.
import { $, RULER, S, ask, button, edit, el, icon, kept, mac, notice, on, setOption, settled, tell, windows, words } from './base.js'
import { cam, fit, redraw, take, turnTo, talk, outof, toScreen } from './view.js'
import { layers } from './pick.js'
import { setTool, stopTyping } from './hands.js'
import { commands, keyText, mainMenu, menu, run, under } from './commands.js'
import { rename } from './layers.js'
import { fonts, firstFont } from './design.js'
import { picker, css, rgba } from './fields.js'
import { nudgeDone, setText, textSize } from './edits.js'
import './parts.js'
import './tokens.js'
import './play.js'
import { share } from './together.js'
import './comments.js'
import { begin, tabPills } from './files.js'
import './export.js'
import './import.js'
import './fonts.js'
import './find.js'
import './crop.js'
import './history.js'
import { presence } from './agents.js'

/* ---- the bar of the window ---- */

// As the canvas, with the search in the middle. It moves the window; Windows has its buttons and its edges here too, the Mac draws its three lights itself.
const ask_ = what => () => ask('window', { what })
$('top').append(el('i'), button(el('span', {}, icon('search'), 'Search', el('kbd', {}, keyText('mod k'))), 'Search', () => run('search'), { id: 'search' }),
  el('div', {}, button(el('span', {}, icon('sun'), icon('moon')), 'Dark or light', () => run('dark')), windows && [button('minus', 'Minimise', ask_('small')), button('rect', 'Maximise', ask_('zoom')), button('close', 'Close', () => run('quit'))]))
$('top').onmousedown = e => { if (!e.button && !e.target.closest('button')) ask_(e.detail > 1 ? 'zoom' : 'drag')() }
if (windows) document.body.append(...['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map(side => el('i.edge.' + side, { onpointerdown: ask_(side) })))

/* ---- the bars ---- */

const tip = name => `${commands[name][0]}${commands[name][1] ? ` (${keyText(commands[name][1])})` : ''}`
const words_ = (face, text) => el('span', {}, icon(face), text)
function dress() {
  const name = el('b', { title: 'Double-click to rename', ondblclick: () => rename(name, S.name, to => tell('rename canvas', to)) }, S.name)
  $('bar').replaceChildren(el('div.pill', {}, button('down', 'Menu', e => under(e.currentTarget, mainMenu()), { cls: 'only' }), name, el('small', {}, words.saved)), ...tabPills())
  $('middle').replaceChildren(...[presence()].filter(Boolean))
  $('topright').replaceChildren(el('div.pill.inout', {}, S.fixed ? null : button(words_('import', 'Import'), 'Import', () => run('import')), button(words_('export', 'Export'), 'Export', () => run('export'))),
    el('div.pill', {}, share(), button('play', tip('play'), () => run('play'), { cls: 'only' })), button(words_('plus', 'Connect AI'), 'Connect an agent', () => tell('connect agent'), { cls: 'main' }))
  const tool = (face, name) => button(face, tip(name), () => { S.mode !== 'design' && setMode('design'); run(name) }, { 'data-tool': name.slice(4).toLowerCase() }), mode = (face, name, m) => button(face, name, () => setMode(m), { 'data-mode': m })
  $('tools').replaceChildren(...['Select', 'Hand', 'Frame', 'Rect', 'Ellipse', 'Pen', 'Text'].map(n => tool(n.toLowerCase(), 'tool' + n)), el('hr'), mode('design', 'Design', 'design'), mode('proto', 'Prototype', 'proto'), tool('comment', 'toolComment'))
  $('zoom').replaceChildren(button('minus', tip('zoomOut'), () => run('zoomOut')), button('100%', 'Zoom level', e => zoomMenu(e.currentTarget), { id: 'percent' }), button('plus', tip('zoomIn'), () => run('zoomIn')))
  bars()
}
export const setMode = mode => { S.mode = mode; if (mode === 'proto') setTool('select'); tell('mode', mode); tell('tool') }
on('set mode', setMode)
function bars() {
  for (const b of $('tools').querySelectorAll('button')) b.ariaPressed = String(b.dataset.mode ? b.dataset.mode === S.mode : b.dataset.tool === S.tool)
  percent()
}
const percent = () => { const t = Math.round(cam.z * 100) + '%', p = $('percent'); if (p && p.textContent !== t) p.textContent = t }
function zoomMenu(at) {
  const level = el('input', { value: $('percent').textContent, ariaLabel: 'Zoom level' })
  level.onkeydown = async e => { e.stopPropagation(); const n = /^\s*(\d+(?:\.\d+)?|\.\d+)\s*%?\s*$/.exec(level.value); if (e.key === 'Enter' && n && +n[1] > 0) { $('menu').hidePopover(); (await import('./view.js')).zoomTo(n[1] / 100) } }
  under(at, [level, '-', 'zoomIn', 'zoomOut', '-', 'fit', 'fitPicked', 'zoom50', 'zoom100', 'zoom200', '-', 'rulers', 'pixels', 'print', 'outlines'], { up: true })
  level.select()
}
function layout() {
  const bare = document.body.classList.contains('bare')
  $('rulers').hidden = bare || !S.options.rulers
  document.body.style.setProperty('--ruler', S.options.rulers ? RULER + 'px' : '0px')
  document.body.classList.toggle('with-left', !$('left').hidden)
  document.body.classList.toggle('with-right', !$('right').hidden)
}
new MutationObserver(layout).observe($('left'), { attributes: true, attributeFilter: ['hidden'] })
new MutationObserver(layout).observe($('right'), { attributes: true, attributeFilter: ['hidden'] })
on('options', layout)
on('tool', bars)
on('look', percent)
on('bars', () => dress())
on('mode', () => dress())
on('touched', c => { if (c.outline && $('bar').querySelector('b')?.textContent !== S.name) dress() })

/* ---- the bar above a text that is being typed ---- */

on('typing', t => { $('format').hidden = !t; if (t) formatBar(t.now) })
on('typing now', now => formatBar(now))
on('look', () => S.typing?.now && place())
function place() {
  const { f, now } = S.typing, bar = $('format'), [x, y, w] = now.rect, [sx, sy] = toScreen(outof(f, [x + w / 2, y]))
  bar.style.transform = `translate(${Math.max(8, Math.min(innerWidth - bar.offsetWidth - 8, sx - bar.offsetWidth / 2))}px,${Math.max(8, sy - bar.offsetHeight - 12)}px)`
}
const WEIGHTS = [['100', 'Thin'], ['200', 'Extra light'], ['300', 'Light'], ['400', 'Normal'], ['500', 'Medium'], ['600', 'Semibold'], ['700', 'Bold'], ['800', 'Extra bold'], ['900', 'Black']]
function formatBar(now) {
  if (!now || !S.typing) return
  const bar = $('format'), is = k => String(now.on.includes(k)), go = (what, value) => talk(S.typing.f, 'format', { what, value }).then(() => S.typing?.f.el.focus())
  if (bar.contains(document.activeElement) && document.activeElement.matches('input')) return place()
  const size = el('input', { value: Math.round(now.size), ariaLabel: 'Size', onkeydown: e => { e.stopPropagation(); if (e.key === 'Enter') { setText('font-size', (parseFloat(size.value) || 16) + 'px'); size.blur(); S.typing.f.el.focus() } } })
  const keepFocus = e => e.target.matches('input') || e.preventDefault()
  bar.onpointerdown = keepFocus; bar.onmousedown = keepFocus
  bar.replaceChildren(button(el('span', {}, firstFont(now.family)), 'Font', e => fonts.choose(e.currentTarget, firstFont(now.family), f => setText('font-family', /^var/.test(f) ? f : `"${f}", sans-serif`)), { cls: 'choice' }), size,
    button(el('i', { style: { background: now.color } }), 'Colour', e => picker(e.currentTarget, now.color, (c, done) => done && setText('color', c)), { cls: 'swatch' }),
    ...[['bold', 'bold', 'Bold'], ['italic', 'italic', 'Italic'], ['underline', 'underline', 'Underline'], ['strike', 'strikeThrough', 'Strikethrough'], ['list', 'insertUnorderedList', 'Bulleted list'], ['numbers', 'insertOrderedList', 'Numbered list']].map(([face, what, label]) => button(face, label, () => go(what), { ariaPressed: is(what) })),
    button('chain', 'Link', () => askLink(now.link), { ariaPressed: String(!!now.link) }),
    button(String(now.weight), 'Weight', e => under(e.currentTarget, WEIGHTS.map(([w, name]) => [name, () => setText('font-weight', w).then(() => S.typing?.f.el.focus()), w, w === String(now.weight)]))),
    button({ left: 'tleft', start: 'tleft', center: 'tcenter', right: 'tright', end: 'tright', justify: 'tjust' }[now.align] ?? 'tleft', 'Align', e => under(e.currentTarget, ['textLeft', 'textCenter', 'textRight', 'textBoth'])))
  place()
}
on('ask link', () => S.typing ? askLink(S.typing.now?.link) : askLink(''))
async function askLink(was) {
  const { dialog } = await import('./commands.js'), t = S.typing
  const input = el('input', { value: was, placeholder: 'https://… or the name of a frame', spellcheck: false }), d = el('dialog.sheet', {}, el('h3', {}, 'Link'), input, el('footer', {}, was ? button('Remove', 'Remove the link', () => go('')) : null, button('Link', 'Link', () => go(input.value.trim()), { cls: 'main' })))
  const go = async url => {
    d.close()
    const frame = S.frames.find(f => f.name === url), to = !url ? '' : frame ? '#frame=' + frame.id : /^([a-z]+:|#|\/)/i.test(url) ? url : 'https://' + url
    if (t) { t.f.el.focus(); return talk(t.f, 'format', { what: 'createLink', value: to }) }
    const { textIds } = await import('./edits.js')
    for (const { f, id } of await textIds()) { const html = await ask('html', { c: S.c, id, source: true }), x = document.createElement('template'); x.innerHTML = html; const inner = x.content.firstElementChild.innerHTML.replace(/^<a [^>]*>([\s\S]*)<\/a>$/, '$1'); await edit(['fill', id, to ? `<a href="${to.replace(/"/g, '&quot;')}">${inner}</a>` : inner]) }
  }
  input.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') go(input.value.trim()) }
  dialog(d); input.focus(); input.select()
}
on('typing undo', () => talk(S.typing.f, 'format', { what: 'undo' }))
on('typing redo', () => talk(S.typing.f, 'format', { what: 'redo' }))
// Going away, from a page, a canvas or the app: what is being typed or moved is kept first.
export const leaving = () => Promise.all([stopTyping(), nudgeDone()])
on('leaving', leaving)
on('leave', async () => { await leaving(); await settled(); ask('quit') })

/* ---- opening ---- */

export async function openCanvas(path) {
  await leaving()
  const r = await ask('open', { path })
  if (!r) return false
  Object.assign(S, { c: r.c, path: r.path, online: r.online, pictured: r.picture, page: null, frames: [], picked: [] })
  document.body.classList.remove('home')
  Object.assign(S, r.outline)
  dress()
  const loaded = turnTo(S.pages.find(p => p.id === kept.get('page ' + S.path)) ?? S.pages[0])
  tell('opened')
  await loaded
  return true
}
addEventListener('contextmenu', e => { if (!e.target.closest('input,textarea')) e.preventDefault() })
addEventListener('dragstart', e => { if (e.target.closest?.('iframe,img')) e.preventDefault() })
addEventListener('error', e => ask('say', 'ERROR ' + e.message + ' ' + (e.filename ?? '').split('/').pop() + ':' + e.lineno))
addEventListener('unhandledrejection', e => ask('say', 'ERROR ' + e.reason + ' ' + (e.reason?.stack ?? '')))
on('frame says', m => m.error && ask('say', 'ERROR in ' + m.f.name + ': ' + m.error))
layout()
setTool('select')
await begin(openCanvas)
layout()
// For tests, which run in this page: every part by its name.
globalThis.parts = Object.assign({}, ...await Promise.all(['base', 'view', 'pick', 'hands', 'path', 'guides', 'edits', 'commands', 'layers', 'design', 'fields', 'tokens', 'parts'].map(n => import(`./${n}.js`))), { together: await import('./together.js'), comments: await import('./comments.js'), files: await import('./files.js'), exports: await import('./export.js'), imports: await import('./import.js'), crops: await import('./crop.js'), finds: await import('./find.js'), plays: await import('./play.js'), bots: await import('./agents.js'), openCanvas_: openCanvas })
Object.defineProperty(parts, 'cam', { get: () => cam })
requestAnimationFrame(() => requestAnimationFrame(() => ask('ready', { frames: S.frames.length, loaded: performance.now() | 0, agent: navigator.userAgent })))
