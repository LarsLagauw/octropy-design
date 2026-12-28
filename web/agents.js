// Agents on this computer: who is connected, what they do and where, what changed lately, and the rules they read first.
import { $, S, ask, button, edit, el, icon, notice, on, tell } from './base.js'
import { outof, toScreen } from './view.js'
import { rebuild as layersAgain } from './layers.js'
import { addSide, rebuildSide, showSide } from './design.js'
import { dialog, menu } from './commands.js'
import { colourOf, face, faces } from './together.js'
import { goTo } from './files.js'
import { openComments, panel as commentsPanel } from './comments.js'

let all = [], notes = { rules: [], decisions: [], changes: [] }, soon
const ago = t => { if (!t) return ''; const m = (Date.now() / 1000 - t) / 60; return m < 1 ? 'just now' : m < 60 ? `${m | 0} min ago` : m < 1440 ? `${m / 60 | 0} h ago` : new Date(t * 1000).toLocaleDateString() }
// Busy for as long as it lets hear from itself; afterwards nothing moves any more.
const busy = a => a.when && Date.now() / 1000 - a.when < 45, mine = () => all.filter(a => a.path === S.path)
on('agents', list => { all = list; tell('bars'); rebuildSide('agents'); ghosts(); clearTimeout(soon); if (list.some(busy)) soon = setTimeout(() => tell('agents', all), 46000) })
/** For the middle of the bar: the faces of everybody here, and which agent is designing. */
export function presence() {
  const l = mine(), now = l.find(busy), people = faces()
  return l.length || people.length ? el('div.pill.faces', {}, people, l.map(a => face('', a.name, { title: `${a.name}${a.doing ? ': ' + a.doing : ''}`, onclick: () => a.frame && goTo(a.frame) }, icon('bot'))), now ? el('span', {}, el('b', {}, now.name), ' is designing') : null) : null
}

/* ---- the moving edge ---- */

const layer = el('div#ghosts')
$('stage').append(layer)
let where = ''
function ghosts() {
  const list = mine().filter(busy).flatMap(a => { const f = S.frames.find(f => f.id === a.frame); return f ? [[a, f]] : [] })
  if (list.length !== layer.childElementCount) layer.replaceChildren(...list.map(() => el('i')))
  list.forEach(([a, f], n) => { const e = layer.children[n], [x, y] = toScreen(outof(f, [0, 0])), [X, Y] = toScreen(outof(f, [f.w, f.h])); Object.assign(e.style, { transform: `translate(${x - 6}px,${y - 6}px)`, width: X - x + 12 + 'px', height: Y - y + 12 + 'px' }); e.style.setProperty('--who', colourOf(a.name)) })
  // Beside the name of the frame, and in the list of layers.
  const now = list.map(([a, f]) => f.id + a.name).join()
  if (now === where && list.every(([, f]) => f.label.querySelector('em'))) return
  where = now
  S.busy = new Map(list.map(([a, f]) => [f.id, colourOf(a.name)]))
  for (const f of S.frames) f.label.querySelector('em')?.remove()
  for (const [a, f] of list) f.label.append(el('em', { style: { '--who': colourOf(a.name) } }, `${a.name} is designing…`))
  layersAgain('layers')
}
on('look', ghosts); on('page', ghosts); on('touched', () => { ghosts(); clearTimeout(later); later = setTimeout(() => rebuildSide('activity'), 400) })
let later

/* ---- the panel ---- */

const line = (who, text, more, go) => { if (who === notes.me) who = 'me'; return el('button.said', { onclick: go }, face(who === 'me' ? '' : who, who, {}, all.some(a => a.name === who) ? icon('bot') : null), el('span', {}, el('b', {}, who === 'me' ? 'You' : who || 'Somebody'), el('small', {}, text)), el('small', {}, more)) }
/** A panel: a title with a button, and what is in it. */
const side = (box, title, add, ...parts) => box.replaceChildren(el('div.scrolls', {}, el('section', {}, el('h4', {}, title, el('i.gap'), add), parts)))
const read = async () => notes = await ask('notes', { c: S.c })
addSide('agents', 'agents', 'Agents', box => {
  const here = mine(), rest = all.filter(a => a.path !== S.path)
  side(box, all.length ? 'Recent tasks' : 'No agents yet', button('plus', 'Connect an agent', connect), all.length ? [...here, ...rest].map(a => line(a.name, a.doing || 'Connected', busy(a) ? 'now' : ago(a.when), () => a.path === S.path && a.frame && goTo(a.frame)))
    : [el('p.note', {}, 'Claude Code and other agents can work in your canvases with you. You see what they do, and ', el('kbd', {}, 'undo'), ' takes it back.'), button('Connect AI', 'Connect an agent', connect, { cls: 'wide' })])
}, () => all.length)
addSide('comments', 'comment', 'Comments', commentsPanel, openComments)
addSide('activity', 'activity', 'Activity', async box => {
  await read()
  side(box, 'Lately', null, notes.changes.length ? notes.changes.slice(0, 40).map(c => line(c.who, c.frames.slice(0, 3).map(f => f.name).join(', ') + (c.frames.length > 3 ? ` and ${c.frames.length - 3} more` : ''), ago(c.when), () => goTo(c.frames[0].id))) : el('p.note', {}, 'Who changed what in this canvas.'))
})
addSide('rules', 'book', 'Rules', async box => {
  await read()
  side(box, 'Rules', button('plus', 'New rule', () => write()), notes.rules.length ? notes.rules.map(r => el('button.note.row', { onclick: () => write(r) }, icon('book'), r.name)) : el('p.note', {}, 'What agents have to keep to in this canvas: colours, tone, what never to do.'),
    notes.decisions.length ? [el('h4', {}, 'Decisions'), notes.decisions.map(d => el('div.note.row', { title: `${d.by ?? ''} ${d.when ? ago(d.when) : ''}`, oncontextmenu: e => { e.preventDefault(); menu([['Forget', () => edit(['bin', d.id]).then(() => rebuildSide('rules'))]], e.clientX, e.clientY) } }, icon('pin'), el('span', {}, d.text)))] : null)
})
on('agents panel', () => showSide('agents'))

async function write(rule) {
  const name = el('input.text', { value: rule?.name ?? '', placeholder: 'Name, such as “Tone of voice”', spellcheck: false }), text = el('textarea.text', { value: rule?.text ?? '', placeholder: 'What an agent has to know and keep to', rows: 14 }), stop = e => e.stopPropagation()
  name.onkeydown = text.onkeydown = stop
  const save = async () => { if (!name.value.trim()) return name.focus(); const v = { name: name.value.trim(), text: text.value }; await edit(rule ? ['set', rule.id, v] : ['part', await ask('top', { c: S.c, kind: 'rules' }), 'rule', v]); d.close(); rebuildSide('rules') }
  const old = rule ? await ask('versions', { c: S.c, id: rule.id }) : []
  const d = el('dialog.sheet.rule', {}, el('h3', {}, rule ? 'Rule' : 'New rule'), name, text, el('footer', {},
    old.length > 1 ? button(el('span', {}, icon('history'), 'Earlier'), 'Earlier versions', e => { const r = e.currentTarget.getBoundingClientRect(); menu(old.slice(1, 20).map(v => [`${ago(v.when)}, ${v.who === 'me' ? 'you' : v.who}`, async () => { const t = await ask('then', { c: S.c, id: rule.id, v: v.v }); text.value = t.text ?? '' }]), r.left, r.top - 200) }, { cls: 'box' }) : null,
    rule ? button('Remove', 'Remove this rule', async () => { await edit(['bin', rule.id]); d.close(); rebuildSide('rules') }, { cls: 'red' }) : null, button('Cancel', 'Cancel', () => d.close()), button('Save', 'Save', save, { cls: 'main' })))
  dialog(d); (rule ? text : name).focus()
}

/* ---- connecting ---- */

export async function connect() {
  const program = await ask('agent-line'), q = /[\s()]/.test(program) ? `"${program}"` : program
  const ways = [['Claude Code', 'Paste this in a terminal, once.', `claude mcp add --scope user octropy-design -- ${q} mcp`], ['Codex', 'Paste this in a terminal, once.', `codex mcp add octropy-design -- ${q} mcp`], ['Cursor, Claude and others', 'Put this in their file with MCP servers.', JSON.stringify({ mcpServers: { 'octropy-design': { command: program, args: ['mcp'] } } }, null, 2)]]
  const d = el('dialog.sheet.connect', {}, el('h3', {}, 'Connect an agent'), el('p.note', {}, 'It works on this computer only. An agent that is connected can read and change your canvases, but not throw one away.'),
    ways.map(([name, how, line]) => el('section', {}, el('h4', {}, name, el('small', {}, how)), el('div.code', {}, el('pre', {}, line), button('Copy', 'Copy', async () => { await navigator.clipboard.writeText(line); notice('Copied.') })))), el('p.note', {}, 'Then ask it, for example: “Design a settings screen in Octropy.”'), el('footer', {}, button('Close', 'Close', () => d.close(), { cls: 'main' })))
  dialog(d)
}
on('connect agent', connect)
export const agents = () => all
