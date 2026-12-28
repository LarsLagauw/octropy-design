// Every command once: its words, its key, where it belongs. The keys, the menus, the search and the list of shortcuts all come from here.
import { $, S, ask, back, button, el, icon, kept, mac, notice, on, setOption, tell, words } from './base.js'
import { cam, centre, fit, inOrder, look, outof, show, turnTo, zoomTo } from './view.js'
import { draw, layers, pick, pickedBounds, wholeFrames, around } from './pick.js'
import { distances, setTool, startTyping, stopTyping } from './hands.js'
import { endPath, penBack, penBusy, penDone, penOver } from './path.js'
import * as do_ from './edits.js'

const some = () => S.picked.length > 0, layer = () => layers().length > 0, many = () => S.picked.length > 1, typed = () => layer() || S.typing || wholeFrames().some(f => f.loose)
export const pageStep = step => { const all = S.pages; if (all.length > 1) turnTo(all[(all.indexOf(S.page) + step + all.length) % all.length]) }
let at = null
/** The next frame in reading order; `fly`: also so near that it fills the window. */
export function step(by, fly) {
  const seen = S.frames.filter(f => !f.hidden), whole = seen.filter(f => !f.loose), all = inOrder(whole.length ? whole : seen), i = all.indexOf(S.picked[0]?.f ?? at)
  if (!all.length) return
  at = all[i < 0 ? (by > 0 ? 0 : all.length - 1) : (i + by + all.length) % all.length]
  if (S.picked.length) pick({ f: at, id: null })
  const box = around([[0, 0], [at.w, 0], [at.w, at.h], [0, at.h]].map(c => outof(at, c)))
  fly ? show(box) : centre(box)
}
const bare = () => { document.body.classList.toggle('bare'); tell('options'); look(cam) }
const text = what => () => do_.textStyle(what)

// name: [words, key, group, what it does, when it can]
export const commands = {
  search: ['Search', 'mod k', 'General', () => everything().then(palette)],
  dark: ['Dark or light', '', 'View', () => tell('dark or light')],
  shortcuts: ['Keyboard shortcuts', 'ctrl shift ?', 'General', () => tell('shortcuts')],
  settings: ['Settings…', 'mod ,', 'General', () => tell('settings')],

  new: ['New canvas', 'mod n', 'File', () => tell('new canvas')],
  files: ['All canvases', 'mod Digit1', 'File', () => tell('home')],
  open: ['Open…', 'mod o', 'File', () => tell('open file')],
  duplicateCanvas: ['Duplicate canvas', '', 'File', () => tell('duplicate canvas')],
  picture: ['Place a picture…', 'mod shift k', 'File', () => tell('choose files', 'image/*')],
  import: ['Import…', '', 'File', () => tell('choose files', 'image/*,.svg,.pdf,.html,.htm')],
  history: ['Version history', '', 'File', () => tell('history'), () => wholeFrames().length === 1 || layer()],
  export: ['Export…', 'mod shift e', 'File', () => tell('export')],
  exportPdf: ['Export as PDF…', '', 'File', () => tell('export', 'pdf')],
  close: ['Close', 'mod w', 'File', () => tell('close canvas')],
  quit: ['Quit', 'mod q', 'File', () => tell('leave')],

  undo: ['Undo', 'mod z', 'Edit', async () => { await do_.nudgeDone(); return S.typing ? tell('typing undo') : back(false) }, () => S.undo || S.typing],
  redo: ['Redo', 'mod shift z', 'Edit', () => S.typing ? tell('typing redo') : back(true), () => S.redo || S.typing],
  cut: ['Cut', 'mod x', 'Edit', () => do_.byMenu('cut'), some],
  copy: ['Copy', 'mod c', 'Edit', () => do_.byMenu('copy'), some],
  paste: ['Paste', 'mod v', 'Edit', () => do_.paste()],
  pasteOver: ['Paste over selection', 'mod shift v', 'Edit', () => do_.paste(undefined, 'over'), layer],
  pasteInstead: ['Paste to replace', 'mod shift r', 'Edit', () => do_.paste(undefined, 'instead'), layer],
  copyLink: ['Copy link', 'mod l', 'Edit', () => tell('copy link')],
  copyPng: ['Copy as PNG', 'mod shift c', 'Edit', () => tell('copy png'), some],
  copyHtml: ['Copy as HTML', '', 'Edit', () => tell('copy html'), some],
  copySelector: ['Copy as CSS selector', '', 'Edit', () => tell('copy selector'), layer],
  duplicate: ['Duplicate', 'mod d', 'Edit', () => do_.duplicate(), some],
  delete: ['Delete', 'Backspace', 'Edit', () => do_.remove(), () => some() || S.path_],
  find: ['Find', 'mod f', 'Edit', () => tell('find')],
  replace: ['Find and replace', 'mod alt f', 'Edit', () => tell('find', true)],
  copyLook: ['Copy style', 'mod alt c', 'Edit', () => do_.copyLook(), some],
  pasteLook: ['Paste style', 'mod alt v', 'Edit', () => do_.wearLook(), some],
  pickColor: ['Pick a colour from the screen', mac ? 'ctrl c' : '', 'Edit', () => tell('pick colour')],
  all: ['Select all', 'mod a', 'Edit', () => do_.selectAll()],
  none: ['Select nothing', 'Escape', 'Edit', () => escape()],
  rest: ['Select everything else', 'mod shift a', 'Edit', () => do_.selectRest(), some],
  same: ['Select layers that look the same', 'mod alt a', 'Edit', () => do_.selectSame(), layer],
  into: ['Into the layer', 'Enter', 'Edit', () => enter(), some],
  up: ['Up to the parent', 'shift Enter', 'Edit', () => do_.walk('up'), layer],
  nextLayer: ['Next layer', 'Tab', 'Edit', () => do_.walk('next')],
  lastLayer: ['Previous layer', 'shift Tab', 'Edit', () => do_.walk('last')],

  rulers: ['Rulers', 'shift r', 'View', () => setOption('rulers', !S.options.rulers), , () => S.options.rulers],
  pixels: ['Pixel grid', 'shift Quote', 'View', () => setOption('pixels', !S.options.pixels), , () => S.options.pixels],
  print: ['Print lines', '', 'View', () => setOption('print', !S.options.print), , () => S.options.print],
  outlines: ['Outlines', mac ? 'mod y' : '', 'View', () => setOption('outlines', !S.options.outlines), , () => S.options.outlines],
  pointers: ['Pointers of others', 'mod alt Backslash', 'View', () => setOption('noPointers', !S.options.noPointers), , () => !S.options.noPointers],
  bare: ['Hide the interface', 'mod .', 'View', bare, , () => document.body.classList.contains('bare')],
  layersPanel: ['Layers panel', '', 'View', () => setOption('panels', !S.options.panels), , () => S.options.panels],
  share: ['Work together…', '', 'File', () => tell('share')],
  comments: ['Comments', '', 'View', () => setOption('noComments', !S.options.noComments), , () => !S.options.noComments],
  agentsPanel: ['Agents panel', '', 'View', () => tell('agents panel')],
  zoomIn: ['Zoom in', 'mod =', 'View', () => zoomTo(cam.z * 1.25)],
  zoomOut: ['Zoom out', 'mod -', 'View', () => zoomTo(cam.z / 1.25)],
  zoom50: ['Zoom to 50%', '', 'View', () => zoomTo(0.5)],
  zoom100: ['Zoom to 100%', 'mod 0', 'View', () => zoomTo(1)],
  zoom200: ['Zoom to 200%', '', 'View', () => zoomTo(2)],
  fit: ['Zoom to fit', 'shift Digit1', 'View', () => fit()],
  fitPicked: ['Zoom to selection', 'shift Digit2', 'View', () => { const b = pickedBounds(); b && show(b) }, some],
  pageBack: ['Previous page', 'PageUp', 'View', () => pageStep(-1), () => S.pages.length > 1],
  pageNext: ['Next page', 'PageDown', 'View', () => pageStep(1), () => S.pages.length > 1],
  nextFrame: ['Next frame, same zoom', 'alt n', 'View', () => step(1, false)],
  lastFrame: ['Previous frame, same zoom', 'shift alt n', 'View', () => step(-1, false)],
  flyNext: ['Fly to the next frame', 'n', 'View', () => step(1, true)],
  flyLast: ['Fly to the previous frame', 'shift n', 'View', () => step(-1, true)],
  frameNext: ['Next frame, same zoom', 'End', 'View', () => step(1)],
  frameLast: ['Previous frame, same zoom', 'Home', 'View', () => step(-1)],
  linking: ['Link screens', 'shift e', 'View', () => tell('set mode', S.mode === 'proto' ? 'design' : 'proto'), , () => S.mode === 'proto'],
  play: ['Play the prototype', 'mod alt Enter', 'View', () => tell('play')],

  frameAround: ['Frame around the selection', 'mod alt g', 'Object', () => do_.group('frame'), some],
  component: ['Make a component', 'mod alt k', 'Object', () => tell('make component'), layer],
  group: ['Group', 'mod g', 'Object', () => do_.group(), some],
  ungroup: ['Ungroup', 'mod shift g', 'Object', () => do_.ungroup(), some],
  ungroup2: ['Ungroup', 'mod Backspace', '', () => do_.ungroup(), some],
  layout: ['Add auto layout', 'shift a', 'Object', () => do_.autoLayout(true), some],
  noLayout: ['Remove auto layout', 'alt shift KeyA', 'Object', () => do_.autoLayout(false), layer],
  front: ['Bring to front', ']', 'Object', () => do_.order('front'), some],
  forward: ['Bring forward', 'mod ]', 'Object', () => do_.order('forward'), some],
  backward: ['Send backward', 'mod [', 'Object', () => do_.order('backward'), some],
  behind: ['Send to back', '[', 'Object', () => do_.order('back'), some],
  mirrorH: ['Mirror sideways', 'shift h', 'Object', () => do_.mirror(true), some],
  mirrorV: ['Mirror upside down', 'shift v', 'Object', () => do_.mirror(false), some],
  turn180: ['Turn 180°', '', 'Object', () => do_.turn(180), some],
  turnLeft: ['Turn 90° left', '', 'Object', () => do_.turn(-90), some],
  turnRight: ['Turn 90° right', '', 'Object', () => do_.turn(90), some],
  hide: ['Hide or show', 'mod shift h', 'Object', () => do_.mark('hidden'), some],
  lock: ['Lock or unlock', 'mod shift l', 'Object', () => do_.mark('locked'), some],
  alone: ['Hide everything else', '', 'Object', () => do_.alone(), some],
  fold: ['Close all in the layer tree', 'alt KeyL', 'Object', () => tell('fold')],
  noFill: ['Remove the fill', 'alt Slash', 'Object', () => tell('no fill'), some],

  bold: ['Bold', 'mod b', 'Text', text('bold'), typed],
  italic: ['Italic', 'mod i', 'Text', text('italic'), typed],
  underline: ['Underline', 'mod u', 'Text', text('underline'), typed],
  strike: ['Strikethrough', 'mod shift x', 'Text', text('strikeThrough'), typed],
  link: ['Make a link…', 'mod shift u', 'Text', () => tell('ask link'), typed],
  bullets: ['Bulleted list', 'mod shift Digit8', 'Text', text('insertUnorderedList'), typed],
  numbers: ['Numbered list', 'mod shift Digit7', 'Text', text('insertOrderedList'), typed],
  textLeft: ['Align text left', 'mod alt l', 'Text', () => do_.setText('text-align', 'left'), typed],
  textCenter: ['Align text centre', 'mod alt t', 'Text', () => do_.setText('text-align', 'center'), typed],
  textRight: ['Align text right', 'mod alt r', 'Text', () => do_.setText('text-align', 'right'), typed],
  textBoth: ['Align text to both sides', 'mod alt j', 'Text', () => do_.setText('text-align', 'justify'), typed],
  bigger: ['Bigger text', 'mod shift >', 'Text', () => do_.textSize(1), typed],
  smaller: ['Smaller text', 'mod shift <', 'Text', () => do_.textSize(-1), typed],
  capitals: ['CAPITALS', '', 'Text', () => do_.setText('text-transform', 'uppercase'), typed],
  small: ['small letters', '', 'Text', () => do_.setText('text-transform', 'lowercase'), typed],
  firsts: ['First Letters', '', 'Text', () => do_.setText('text-transform', 'capitalize'), typed],
  asTyped: ['As typed', '', 'Text', () => do_.setText('text-transform', null), typed],

  alignLeft: ['Align left', 'alt KeyA', 'Arrange', () => do_.align('left'), some],
  alignCenter: ['Align centre', 'alt KeyH', 'Arrange', () => do_.align('center'), some],
  alignRight: ['Align right', 'alt KeyD', 'Arrange', () => do_.align('right'), some],
  alignTop: ['Align top', 'alt KeyW', 'Arrange', () => do_.align('top'), some],
  alignMiddle: ['Align middle', 'alt KeyV', 'Arrange', () => do_.align('middle'), some],
  alignBottom: ['Align bottom', 'alt KeyS', 'Arrange', () => do_.align('bottom'), some],
  tidy: ['Tidy up', mac ? 'ctrl alt KeyT' : '', 'Arrange', () => do_.tidy(), many],
  spreadH: ['Equal space sideways', mac ? 'ctrl alt KeyH' : '', 'Arrange', () => do_.spread('x'), many],
  spreadV: ['Equal space downwards', mac ? 'ctrl alt KeyV' : '', 'Arrange', () => do_.spread('y'), many],
  packH: ['Push together sideways', '', 'Arrange', () => do_.pack('x'), many],
  packV: ['Push together downwards', '', 'Arrange', () => do_.pack('y'), many],
  spreadLeft: ['Spread left edges', '', 'Arrange', () => do_.spread('x', 'start'), many],
  spreadCenter: ['Spread centres sideways', '', 'Arrange', () => do_.spread('x', 'middle'), many],
  spreadRight: ['Spread right edges', '', 'Arrange', () => do_.spread('x', 'end'), many],
  spreadTop: ['Spread top edges', '', 'Arrange', () => do_.spread('y', 'start'), many],
  spreadMiddle: ['Spread middles downwards', '', 'Arrange', () => do_.spread('y', 'middle'), many],
  spreadBottom: ['Spread bottom edges', '', 'Arrange', () => do_.spread('y', 'end'), many],
  round: ['Round to whole points', '', 'Arrange', () => do_.roundAll(), some],

  toolSelect: ['Select', 'v', 'Tools', () => setTool('select')],
  toolHand: ['Hand', 'h', 'Tools', () => setTool('hand')],
  toolFrame: ['Frame', 'f', 'Tools', () => setTool('frame')],
  toolRect: ['Rectangle', 'r', 'Tools', () => setTool('rect')],
  toolEllipse: ['Ellipse', 'o', 'Tools', () => setTool('ellipse')],
  toolPen: ['Pen', 'p', 'Tools', () => setTool('pen')],
  toolText: ['Text', 't', 'Tools', () => setTool('text')],
  toolComment: ['Comment', 'c', 'Tools', () => setTool('comment')],
}
for (let n = 2; n < 10; n++) commands['tab' + n] = ['', `mod Digit${n}`, '', () => tell('tab', n - 2)]
export const can = name => may(name) && (!document.body.classList.contains('home') || HOME.has(name)) && (commands[name][4]?.() ?? true)
// What there is to do on the list of canvases.
const HOME = new Set(['search', 'dark', 'new', 'open', 'files', 'settings', 'quit', 'share', 'shortcuts', 'import'])
// What somebody may do who may only look.
const LOOK = new Set(['copy', 'copyLink', 'copyPng', 'copyHtml', 'copySelector', 'copyLook', 'find', 'all', 'none', 'rest', 'same', 'into', 'up', 'nextLayer', 'lastLayer', 'toolSelect', 'toolHand'])
const may = name => { const role = document.body.dataset.role; return !['look', 'comment'].includes(role) || LOOK.has(name) || /^tab/.test(name) || role === 'comment' && name === 'toolComment' || ['General', 'File', 'View'].includes(commands[name][2]) && !['picture', 'import'].includes(name) }
export async function run(name) {
  // From the menu bar while typing in a field.
  if (/^(undo|redo)$/.test(name) && document.activeElement?.matches('input,textarea')) return document.execCommand(name)
  if (document.body.classList.contains('home') && !HOME.has(name) && !/^tab/.test(name)) return
  if (!may(name)) return notice(document.body.dataset.role === 'comment' ? 'You may only comment here.' : 'You may only look here.')
  if (!can(name) && !/^tab/.test(name)) return
  if (!/^(undo|redo|arrow)/.test(name)) await do_.nudgeDone()
  return commands[name][3]()
}
async function escape() {
  if (S.follow) return tell('follow', null)
  if (penBusy()) return penOver()
  if (S.path_) return endPath()
  if (S.tool !== 'select') return setTool('select')
  if (layers().length) return do_.walk('up')
  pick([])
}
async function enter() {
  if (penBusy()) return penDone()
  if (S.path_) return endPath()
  const [id] = await do_.textIds()
  const { infos } = await import('./pick.js'), { talk } = await import('./view.js'), i = id && (await talk(id.f, 'info', [id.id]))?.[0]
  if (i?.draw === 'text' || i?.text) return startTyping(id.f, id.id, { all: true })
  do_.walk('in')
}

/* ---- keys ---- */

const signs = { mod: mac ? '⌘' : 'Ctrl', ctrl: mac ? '⌃' : 'Ctrl', alt: mac ? '⌥' : 'Alt', shift: mac ? '⇧' : 'Shift', Backspace: '⌫', Enter: '↩', Escape: 'Esc', Tab: '⇥', PageUp: 'PgUp', PageDown: 'PgDn', Quote: "'", Backslash: '\\', Slash: '/' }
export const keyText = key => key && key.split(' ').map(k => signs[k] ?? k.replace(/^(Key|Digit)/, '').toUpperCase()).join(mac ? '' : '+')
const byKey = new Map(Object.entries(commands).filter(([, c]) => c[1]).map(([name, c]) => [c[1], name]))
Object.entries({ 'mod +': 'zoomIn', 'mod shift +': 'zoomIn', 'mod shift =': 'zoomIn', 'mod Backslash': 'bare', Delete: 'delete', 'ctrl y': 'redo', 'mod alt ]': 'front', 'mod alt [': 'behind', 'mod alt BracketRight': 'front', 'mod alt BracketLeft': 'behind', 'mod shift Period': 'bigger', 'mod shift Comma': 'smaller', 'mod alt KeyG': 'frameAround', 'mod alt KeyK': 'component', 'mod alt KeyF': 'replace', 'mod alt KeyC': 'copyLook', 'mod alt KeyV': 'pasteLook', 'mod alt KeyA': 'same', 'mod alt KeyL': 'textLeft', 'mod alt KeyT': 'textCenter', 'mod alt KeyR': 'textRight', 'mod alt KeyJ': 'textBoth' }).forEach(([k, name]) => byKey.has(k) || byKey.set(k, name))
// Letters by what they say, digits and signs by where they are, so that every keyboard has them.
function named(e) {
  const mod = mac ? e.metaKey : e.ctrlKey, held = (mod ? 'mod ' : '') + (mac && e.ctrlKey ? 'ctrl ' : '') + (e.altKey ? 'alt ' : '') + (e.shiftKey ? 'shift ' : '')
  return byKey.get(held + (e.key.length === 1 ? e.key.toLowerCase() : e.key)) ?? byKey.get(held + e.code)
}
const native = new Set(['copy', 'cut', 'paste']) // The browser says these itself, with the clipboard in hand.
export function press(e) {
  const inField = e.target?.closest?.('input,textarea,select,[contenteditable]')
  if (inField && !(e.key === 'k' && (e.metaKey || e.ctrlKey))) return
  if (document.querySelector('dialog[open]') || document.body.classList.contains('home')) { if (!/^(q|w|n|o|,|1)$/.test(e.key) || !(mac ? e.metaKey : e.ctrlKey)) return }
  if (S.typing) return
  if ((e.key === ' ' || e.key === 'z') && !e.metaKey && !e.ctrlKey && !e.altKey) {
    e.preventDefault()
    S.over = e.key === ' ' ? 'hand' : 'zoom'
    return setTool()
  }
  if (e.key === 'Alt') { $('stage').classList.add('out'); distances(true) }
  if (/^Arrow/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey && S.picked.length) {
    e.preventDefault()
    const n = e.shiftKey ? 10 : 1
    return do_.nudge(...{ ArrowLeft: [-n, 0], ArrowRight: [n, 0], ArrowUp: [0, -n], ArrowDown: [0, n] }[e.key])
  }
  if (penBusy() && e.key === 'Backspace') { e.preventDefault(); return penBack() }
  if (e.key === 'Enter' && (penBusy() || S.path_)) { e.preventDefault(); return enter() }
  const name = named(e)
  if (!name || native.has(name)) return
  // What goes on while the key is held; the others once.
  if (e.repeat && !/^(undo|redo|zoom|bigger|smaller|frame|fly)/.test(name)) return e.preventDefault()
  e.preventDefault()
  run(name)
}
const letGo = e => {
  if (e.key === 'Alt') { $('stage').classList.remove('out'); distances(false) }
  if (S.over && (e.type === 'blur' || e.key === ' ' || e.key === 'z')) { S.over = null; setTool() }
}
addEventListener('keydown', press)
addEventListener('keyup', letGo)
addEventListener('blur', letGo)
on('frame says', m => m.key && press({ ...m.key, target: null, preventDefault() {}, repeat: false }))
on('command', name => run(name))

/* ---- menus ---- */

/** Shows a menu at a place. Items: a command's name, '-' for a line, [words, what it does, hint], or { words: items } for a menu in it. */
export function menu(items, x, y, { up, wide } = {}) {
  $('menu')?.remove()
  const make = items => items.flatMap(item => {
    if (!item) return []
    if (item === '-') return el('hr')
    if (item instanceof Node) return item
    if (typeof item === 'string') { const [label, key, , , , is] = commands[item]; return row(label, () => run(item), keyText(key), !can(item), is?.()) }
    if (Array.isArray(item)) return row(item[0], item[1], item[2], !item[1], item[3])
    return Object.entries(item).map(([label, inside]) => { const sub = el('div.sub.scrolls', {}, make(inside)); return el('div.has', { tabIndex: 0 }, el('button', {}, el('i'), el('span', {}, label), icon('right')), sub) })
  })
  const row = (label, go, hint, off, is) => el('button', { disabled: !!off, onclick() { $('menu')?.hidePopover(); go() } }, is ? icon('check') : el('i'), el('span', {}, label), hint ? el('kbd', {}, hint) : null)
  const m = el('div#menu.scrolls', { popover: 'auto', role: 'menu' }, make(items))
  if (wide) m.style.width = wide + 'px'
  document.body.append(m)
  m.addEventListener('toggle', e => e.newState === 'closed' && m.remove())
  m.showPopover()
  const w = m.offsetWidth, h = m.offsetHeight
  m.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + 'px'
  m.style.top = Math.max(8, Math.min(up ? y - h : y, innerHeight - h - 8)) + 'px'
  return m
}
export const under = (b, items, more) => { const r = b.getBoundingClientRect(); return menu(items, r.left, more?.up ? r.top - 6 : r.bottom + 6, more) }
/** The same for the menu bar of the Mac. What the system does itself has only its name. */
export const menuBar = () => {
  const own = { copy: 'copy', cut: 'cut', paste: 'paste', all: 'all' }, signs_ = { mod: 'CmdOrCtrl', ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift' }
  const item = k => own[k] ?? { id: k, name: commands[k][0], key: commands[k][1] && !/^(\S|Backspace|Enter|Tab|Escape|PageUp|PageDown|Home|End|shift \S+)$/.test(commands[k][1]) ? commands[k][1].split(' ').map(p => signs_[p] ?? (p.length === 1 ? p.toUpperCase() : p)).join('+') : undefined }
  const all = g => group(g).filter(k => !['settings', 'quit'].includes(k)).map(item)
  return [{ name: words.app, items: ['about', '-', item('settings'), '-', 'services', '-', 'hide', 'hideOthers', 'showAll', '-', item('quit')] }, ...['File', 'Edit', 'View', 'Object', 'Text', 'Arrange'].map(g => ({ name: g, items: all(g) })), { name: 'Window', items: ['minimize', 'zoom', '-', 'fullscreen'] }, { name: 'Help', items: [item('search'), item('shortcuts')] }]
}
const group = name => Object.keys(commands).filter(k => commands[k][2] === name)
export const mainMenu = () => ['files', 'search', '-', ...['File', 'Edit', 'View', 'Object', 'Text', 'Arrange'].map(g => ({ [g]: group(g) })), '-', 'shortcuts', 'settings']

/* ---- the search for commands, and the list of keys ---- */

/** All there is to find: what can be done, the pages and frames of this canvas, and the other canvases. */
async function everything() {
  const files = await ask('files', { also: kept.get('also', []) })
  return [...Object.entries(commands).filter(([, c]) => c[2]).map(([name, [label, key, group]]) => ({ label, key: keyText(key), group, off: !can(name), go: () => run(name) })),
    ...S.page ? S.pages.flatMap(p => [{ label: p.name, group: 'Page', go: () => tell('go to place', p.id) }, ...p.frames.filter(f => !f.loose).map(f => ({ label: f.name ?? '', group: 'Frame', go: () => tell('go to place', f.id) }))]) : [],
    ...files.filter(f => f.path !== S.path).map(f => ({ label: f.name, group: 'Canvas', go: () => tell('go to', f.path) }))]
}
export function palette(all, hint = 'Search') {
  const input = el('input', { placeholder: hint, spellcheck: false }), list = el('div.scrolls.list'), d = el('dialog.palette', {}, input, list)
  let at = 0, now = []
  const fill = () => {
    const words_ = input.value.toLowerCase().split(/\s+/).filter(Boolean)
    now = all.filter(o => !o.off && words_.every(w => (o.label + ' ' + o.group).toLowerCase().includes(w)))
    at = Math.min(at, Math.max(0, now.length - 1))
    list.replaceChildren(...now.map((o, i) => el('button' + (i === at ? '.on' : ''), { onclick: () => take(o), onpointermove: () => { if (at !== i) { list.children[at]?.classList.remove('on'); at = i; list.children[i].classList.add('on') } } }, el('span', {}, o.label), el('small', {}, o.group), o.key ? el('kbd', {}, o.key) : null)))
    list.children[at]?.scrollIntoView({ block: 'nearest' })
  }
  const take = o => { d.close(); o?.go() }
  input.oninput = () => { at = 0; fill() }
  d.onkeydown = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : -1) + now.length) % (now.length || 1); fill() }
    else if (e.key === 'Enter') { e.preventDefault(); take(now[at]) }
  }
  dialog(d)
  fill()
  input.focus()
}
/** Shows a dialog; a click beside it closes it. */
export function dialog(d) {
  document.body.append(d)
  d.addEventListener('close', () => d.remove())
  d.addEventListener('pointerdown', e => e.target === d && d.close())
  d.showModal()
  return d
}
on('shortcuts', () => {
  const input = el('input', { placeholder: 'Search shortcuts…' }), list = el('div.scrolls.keys')
  const fill = () => list.replaceChildren(...['General', 'File', 'Edit', 'View', 'Object', 'Text', 'Arrange', 'Tools'].map(g => { const all = group(g).map(k => commands[k]).filter(c => c[1] && c[0].toLowerCase().includes(input.value.toLowerCase())); return all.length ? el('section', {}, el('h4', {}, g), all.map(c => el('div', {}, el('span', {}, c[0]), el('kbd', {}, keyText(c[1]))))) : null }).filter(Boolean))
  input.oninput = fill
  dialog(el('dialog.sheet.wide', {}, el('h3', {}, 'Keyboard shortcuts'), input, list))
  fill()
})

/* ---- right-click ---- */

$('stage').addEventListener('contextmenu', async e => {
  e.preventDefault()
  if (S.typing) await stopTyping()
  const { layerAt } = await import('./pick.js'), { toCanvas, frameAt } = await import('./view.js'), at = toCanvas(e.clientX, e.clientY), label = e.target.closest?.('#names span')?.frame
  const inside = !label && S.picked.length && await layerAt(e.clientX, e.clientY, { locked: true }), f = label ?? inside?.f ?? S.frames.findLast(f => at[0] >= f.x && at[1] >= f.y && at[0] <= f.x + f.w && at[1] <= f.y + f.h)
  const paste = ['Paste here', () => do_.paste(undefined, undefined, at), '']
  if (!f) { if (S.picked.length) await pick([]); return menu([paste, ['New frame', () => tell('new frame', at)], ['Page background…', () => tell('page panel')], '-', 'all', 'fit'], e.clientX, e.clientY) }
  const deep = inside?.id && !f.loose && S.picked.some(p => p.f === f)
  if (deep) { if (!S.picked.some(p => p.id === inside.id || inside.hit.path.includes(p.id))) await pick({ f, id: inside.id }); return menu(await layerMenu(paste), e.clientX, e.clientY) }
  if (!S.picked.some(p => p.f === f && !p.id)) await pick({ f, id: null })
  menu(frameMenu(f, paste), e.clientX, e.clientY)
})
export const frameMenu = (f, paste) => ['cut', 'copy', paste ?? 'paste', 'duplicate', '-', ['Rename', () => tell('rename', f)], 'hide', 'lock', '-', 'copyLink', 'copyPng', 'copyHtml', 'export', 'history', '-',
  !f.loose && ['Picture of the canvas', () => edit(...S.pages.flatMap(p => p.frames).filter(o => o.cover && o.id !== f.id).map(o => ['set', o.id, { cover: null }]), ['set', f.id, { cover: f.cover ? null : true }]), '', f.cover], !f.loose && { Status: statusMenu(f) },
  S.pages.length > 1 && { 'Move to page': S.pages.filter(p => p !== S.page).map(p => [p.name, () => tell('to page', p)]) }, { Order: ['front', 'forward', 'backward', 'behind'] }, f.loose && 'group', f.loose && 'ungroup', '-', 'delete']
/** The four, and those of this canvas. */
export const statuses = () => ({ ...STATUSES, ...Object.fromEntries((S.statuses ?? []).map(s => [s.name, [s.name, s.color]])) })
const STATUSES = { draft: ['Draft', '#9c9b99'], review: ['Ready for review', '#e0a100'], approved: ['Approved', '#1f9d55'], implemented: ['Implemented', '#0177d3'] }
export const statusMenu = f => [...Object.entries(statuses()).map(([k, [label]]) => [label, () => tell('status', { f, k }), '', (f.status ?? 'draft') === k]), '-', ['Own statuses…', () => tell('own statuses')]]
const extra = []
/** Other parts add what they know to do with a layer. */
export const layerExtra = f => extra.push(f)
async function layerMenu(paste) {
  const more = (await Promise.all(extra.map(f => f()))).flat()
  return ['cut', 'copy', { 'Copy as': ['copyLink', 'copyHtml', 'copySelector', 'copyPng', 'copyLook'] }, 'paste', 'pasteOver', 'pasteInstead', 'pasteLook', 'duplicate', '-', 'group', 'ungroup', 'frameAround', 'layout', 'noLayout', '-', ...more, more.length ? '-' : null, { Order: ['front', 'forward', 'backward', 'behind'] }, { Mirror: ['mirrorH', 'mirrorV', 'turnLeft', 'turnRight', 'turn180'] }, 'hide', 'lock', 'alone', '-', 'export', 'delete']
}
on('layer menu', async ({ x, y }) => menu(layers().length ? await layerMenu() : frameMenu(wholeFrames()[0]), x, y))
export { notice, button }
