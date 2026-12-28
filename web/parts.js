// Components: an element that is made once and used in many places. A copy follows it, except in what the copy changed itself.
import { $, S, ask, button, edit, el, icon, notice, on, round, tell } from './base.js'
import { cam, centre, frameAt, into, outof, room, talk, toCanvas, turnTo } from './view.js'
import { info, infos, layers, pick, pickedBounds, wholeFrames } from './pick.js'
import { dialog, layerExtra, menu, run, under } from './commands.js'
import { addTab, rebuild, rename, showTab } from './layers.js'
import { addSection, section } from './design.js'
import { choice, line, toggle } from './fields.js'
import { body, tree } from './edits.js'
import { LOOSE } from './hands.js'
import { prompt_ } from './tokens.js'

export let C = []
export const load = async () => { C = await ask('components', { c: S.c }); return C }
const px = v => round(v) + 'px'
const main = id => C.find(c => c.id === id)

/* ---- making, placing, finding ---- */

on('make component', async () => {
  const [p] = layers(), i = info(p)
  if (!p || p.id.includes('/')) return notice('Choose one layer to make a component of.')
  if (i.copy) return notice('This is a copy already. Detach it first.')
  if (C.length >= 500) return notice('500 components is the most.')
  const { of } = await tree(p.f), css = (await talk(p.f, 'carry', { id: p.id }))?.css, one = of.get(p.id)?.one, name = one?.name ?? (one?.text || one?.class?.split(' ')[0] || 'Component')
  await edit(['set', p.id, { '@data-o-component': name.slice(0, 60) }], ...css ? [['add', p.id, 0, `<style data-o-carried>${css}</style>`]] : [])
  notice(`“${name.slice(0, 60)}” is a component now.`)
})
/** Puts a copy on the canvas: in the frame under this point, or loose. */
export async function placeCopy(c, at) {
  const [x, y, w, h] = room(), spot = at ?? toCanvas(x + w / 2, y + h / 2), size = await sizeOf(c)
  const f = at ? frameAt(at, f => !f.loose) : layers()[0]?.f ?? wholeFrames().find(f => !f.loose), [a, b] = f ? into(f, at ?? [f.x + f.w / 2, f.y + f.h / 2]) : [0, 0]
  if (f) {
    const drop = at && await talk(f, 'drop', { x: a, y: b, skip: [] }), flow = drop && !drop.loose
    const things = [['part', flow && !drop.body ? drop.id : body(f), '#use', { of: c.id }]]
    if (flow) things.push(['before', '=0', drop.body ? body(f) : drop.id, drop.before ?? null], ['set', '=0', { $position: 'static' }])
    else things.push(['set', '=0', { $position: 'absolute', $left: px(a - size[0] / 2), $top: px(b - size[1] / 2) }])
    const [id] = await edit(...things)
    return pick({ f, id })
  }
  const made = await edit(['frame', S.page.id, { name: c.name, loose: true, x: Math.round(spot[0] - size[0] / 2), y: Math.round(spot[1] - size[1] / 2), w: size[0], h: size[1] }, LOOSE], ['part', '=0#body', '#use', { of: c.id }], ['set', '=1', { $position: 'absolute', $left: '0', $top: '0' }])
  return pick({ f: S.frames.find(f => f.id === made[0]), id: null })
}
async function sizeOf(c) {
  const f = S.frames.find(f => f.id === c.frame), i = f?.el.isConnected && (await talk(f, 'info', [c.id]))?.[0]
  return i ? [round(i.w), round(i.h)] : [200, 100]
}
export async function goTo(c) {
  if (!c?.frame) return notice('Its component was thrown away.')
  const page = S.pages.find(p => p.id === c.page)
  if (page && page !== S.page) await turnTo(page)
  const f = S.frames.find(f => f.id === c.frame)
  if (!f) return
  await pick({ f, id: null }); await f.loaded
  await pick({ f, id: c.id })
  const b = pickedBounds(); b && centre(b)
}

/* ---- the list ---- */

let words = ''
async function panel(box) {
  await load()
  const list = el('div.scrolls.cards'), input = el('input.text', { placeholder: 'Search components', value: words, spellcheck: false, oninput: () => { words = input.value; fill() }, onkeydown: e => e.stopPropagation() })
  const fill = () => {
    const mine = C.filter(c => (c.name + ' ' + (c.about ?? '')).toLowerCase().includes(words.toLowerCase()))
    list.replaceChildren(...mine.map(card))
    if (!C.length) list.append(el('p.note', {}, 'Select a layer and press ', el('kbd', {}, '⌥⌘K'), ' to make a component of it. Change it once, and all its copies follow.'))
  }
  box.replaceChildren(el('section', {}, el('h4', {}, 'Components', el('i.gap'), button('import', 'From another canvas…', () => tell('fetch components')), button('plus', 'Make one of the selection', () => run('component'))), input), list)
  fill()
}
function card(c) {
  const label = el('span.name', {}, c.name), shot = el('iframe', { sandbox: '', src: `/part/${S.c}/${c.id}`, tabIndex: -1 })
  return el('div.card' + (c.gone ? '.faint' : ''), {
    draggable: true, title: c.about ?? c.name, onclick: () => { clearTimeout(once); once = setTimeout(() => placeCopy(c), 250) }, ondblclick: () => { clearTimeout(once); goTo(c) }, ondragstart: e => { dragged = c; e.dataTransfer.setData('text/plain', c.name) }, ondragend: () => dragged = null,
    oncontextmenu: e => { e.preventDefault(); menu([['Place', () => placeCopy(c)], ['Go to the component', c.frame && (() => goTo(c))], ['Rename', () => rename(label, c.name, name => edit(['set', c.id, { '@data-o-component': name }]))], ['Describe…', async () => { const about = await prompt_('What is it for?', c.about ?? ''); if (about !== null) edit(['set', c.id, { '@data-o-about': about || null }]) }], ['Where it lives in code…', async () => { const code = await prompt_('File or name in your code', c.code ?? ''); if (code !== null) edit(['set', c.id, { '@data-o-code': code || null }]) }], c.from && ['Fetch later changes', () => tell('sync component', c)], ['Earlier versions…', () => tell('history of', c)], '-', c.gone ? ['Bring back', () => bringBack(c)] : ['Delete', () => edit(['bin', c.id])]], e.clientX, e.clientY) },
  }, el('div.shot', {}, shot), el('div', {}, label, el('small', {}, c.gone ? 'thrown away' : c.used ? `${c.used}×` : '')))
}
let once // One click places it, two go to it.
const bringBack = async c => { const f = S.frames.find(f => !f.loose) ?? S.frames[0]; if (f) await edit(['home', c.id, body(f)]) }
let dragged = null
$('stage').addEventListener('dragover', e => { if (dragged) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' } })
$('stage').addEventListener('drop', e => { if (dragged) { e.preventDefault(); e.stopPropagation(); placeCopy(dragged, toCanvas(e.clientX, e.clientY)); dragged = null } })
addTab('components', 'component', 'Components', panel)
on('opened', () => { C = []; load() })
let soon
on('touched', c => { if (Object.keys(c.frames ?? {}).length || c.reload?.length || c.outline) { clearTimeout(soon); soon = setTimeout(async () => { const was = JSON.stringify(C); await load(); if (JSON.stringify(C) !== was) { rebuild('components'); tell('options') } }, 200) } })

/* ---- in the panel on the right ---- */

/** The copy that a selected part stands in, and which part of it that is. */
const inCopy = id => { const [copy, ...rest] = id.split('/'); return rest.length ? [copy, rest.join('/')] : null }
addSection('layer', async now => {
  if (now.list.length !== 1) return []
  const { f, id } = now.list[0], a = now.all[0], inside = inCopy(id), out = []
  if (inside) {
    // A part of a copy: what is its own, and the way back.
    const copy = await ask('copy', { c: S.c, id: inside[0] }), mine = Object.keys(copy).filter(k => k.startsWith(`o:${inside[1]}:`))
    out.push(section('In a copy', mine.length ? button('restart', 'As in the component', () => edit(['forget', inside[0], `o:${inside[1]}:`])) : null, mine.length ? mine.map(k => { const what = k.split(':').slice(2).join(':').replace(/^[$@]/, ''); return line(what === 'inner' ? 'Text' : what, button('As in the component', 'Take back this change', () => edit(['forget', inside[0], k]), { cls: 'box' })) }) : el('p.note', {}, 'As in the component. What you change here stays when the component changes.')))
    return out
  }
  if (a.copy) {
    const c = main(a.copy) ?? (await load(), main(a.copy)), copy = await ask('copy', { c: S.c, id }), own = Object.keys(copy).filter(k => k.startsWith('o:')), set = (name, v) => edit(['set', id, { ['p:' + name]: v }])
    const fields = (c?.props ?? []).map(p => { const v = copy['p:' + p.name] ?? p.default; return line(p.name, p.type === 'bool' ? toggle(String(v) === 'true', on_ => set(p.name, String(on_)), p.name) : p.type === 'choice' ? choice(String(v ?? ''), p.options ?? [], v => set(p.name, v)) : p.type === 'image' ? button('Choose…', p.name, async () => { const src = await pickPicture(); if (src) set(p.name, src) }, { cls: 'box' }) : el('label.field', {}, el('input', { value: v ?? '', ariaLabel: p.name, onkeydown: e => { e.stopPropagation(); if (e.key === 'Enter') e.target.blur() }, onchange: e => set(p.name, e.target.value) }))) })
    const slots = (c?.slots ?? []).map(s => { const now_ = copy.filled.filter(x => x.slot === s.name), wished = (s.suggest ?? '').split(',').map(n => n.trim()).filter(Boolean); return line(s.name, button(el('span', {}, now_.length ? now_.map(x => main(x.of)?.name ?? 'Own content').join(', ') : 'As in the component'), 'Fill ' + s.name, e => under(e.currentTarget, [now_.length ? ['As in the component', () => edit(...now_.map(x => ['bin', x.id]))] : null, ['Text', async () => edit(['add', id, null, `<span slot="${s.name}">Text</span>`])], '-', ...[...C].filter(o => o.id !== a.copy && !o.gone).sort((x, y) => wished.includes(y.name) - wished.includes(x.name)).map(o => [o.name + (wished.includes(o.name) ? ' ★' : ''), () => edit(['part', id, '#use', { of: o.id, '@slot': s.name }])])]), { cls: 'choice' })) })
    out.push(section('Copy of a component', button('more', 'More', e => under(e.currentTarget, copyMenu(f, id, a.copy, own.length)) ),
      line('Component', button(el('span', {}, c?.name ?? 'thrown away'), 'Swap for another', e => under(e.currentTarget, C.filter(o => !o.gone).map(o => [o.name, () => edit(['set', id, { of: o.id }]), '', o.id === a.copy])), { cls: 'choice' })), fields, slots.length ? el('h4.soft', {}, 'Slots') : null, slots,
      own.length ? el('p.note', {}, `${own.length} own change${own.length > 1 ? 's' : ''} `, button('Take back', 'Take back all own changes', () => edit(['forget', id, 'o:']), { cls: 'red' })) : null))
    return out
  }
  // The component itself, or something in it.
  const { of } = await tree(f), up = []
  for (let o = of.get(id); o; o = o.parent && of.get(o.parent.id)) up.push(o.one)
  const mine = up.find(o => o.component), c = mine && (main(mine.id) ?? (await load(), main(mine.id)))
  if (!c) return []
  const props = c.props, save = list => edit(['set', c.id, { '@data-o-props': list.length ? JSON.stringify(list) : null }])
  if (mine.id === id) {
    out.push(section('Component', button('plus', 'New setting', e => under(e.currentTarget, [['Text', () => add('text', 'Text')], ['Picture', () => add('image', '')], ['Link', () => add('link', 'https://')], ['Choice (variants)', () => add('choice', 'One', ['One', 'Two'])], ['Yes or no', () => add('bool', 'true')]])), el('p.note', {}, `${c.used} ${c.used === 1 ? 'copy' : 'copies'}. ${c.about ?? ''}`),
      props.map((p, i) => line(el('span', { title: 'Double-click to rename', ondblclick: e => rename(e.currentTarget, p.name, name => renameProp(c, p, name)) }, p.name), p.type === 'bool' ? toggle(String(p.default) === 'true', v => save(props.with(i, { ...p, default: String(v) })), p.name) : p.type === 'choice' ? button(el('span', {}, p.default), 'Choices', async () => { const all = await prompt_(`Choices of ${p.name}, with commas between them`, (p.options ?? []).join(', ')); if (all) { const options = all.split(',').map(s => s.trim()).filter(Boolean); save(props.with(i, { ...p, options, default: options.includes(p.default) ? p.default : options[0] })) } }, { cls: 'choice' }) : el('label.field', {}, el('input', { value: p.default ?? '', ariaLabel: p.name, onkeydown: e => { e.stopPropagation(); if (e.key === 'Enter') e.target.blur() }, onchange: e => save(props.with(i, { ...p, default: e.target.value })) })), button('minus', 'Remove', () => save(props.filter((_, n) => n !== i))))),
    ))
    async function add(type, value, options) { let name = { text: 'Text', image: 'Picture', link: 'Link', choice: 'Kind', bool: 'Shown' }[type]; for (let n = 2; props.some(p => p.name === name); n++) name = name.replace(/-\d+$/, '') + '-' + n; save([...props, { name, type, default: value, ...options ? { options } : {} }]) }
  } else {
    const binds = Object.fromEntries((a.attrs['data-o-bind'] ?? '').split(' ').filter(Boolean).map(b => b.split(':'))), bind = (what, name) => { const now = { ...binds }; if (name) now[what] = name; else delete now[what]; return ['set', id, { '@data-o-bind': Object.entries(now).map(x => x.join(':')).join(' ') || null }] }
    const pickProp = (what, type, value) => choice(binds[what] ?? '', [['', 'Fixed'], ...props.filter(p => p.type === type || type === 'link' && p.type === 'text').map(p => [p.name, p.name]), ['+', 'New setting…']], async v => { if (v !== '+') return edit(bind(what, v)); const name = await prompt_('Name of the setting', { text: 'Text', image: 'Picture', link: 'Link' }[type]); if (name) edit(['set', c.id, { '@data-o-props': JSON.stringify([...props, { name: plain(name), type, default: value }]) }], bind(what, plain(name))) })
    const only = a.attrs['data-o-if'] ?? ''
    out.push(section('In ' + c.name, null, a.text ? line('Text', pickProp('text', 'text', a.words ?? '')) : null, a.tag === 'img' ? line('Picture', pickProp('src', 'image', a.attrs.src)) : null, a.tag === 'a' ? line('Link', pickProp('href', 'link', a.attrs.href)) : null,
      line('Shown', choice(only, [['', 'Always'], ...props.flatMap(p => p.type === 'bool' ? [[p.name, `when ${p.name}`], ['!' + p.name, `when not ${p.name}`]] : p.type === 'choice' ? (p.options ?? []).map(o => [`${p.name}=${o}`, `when ${p.name} is ${o}`]) : [])], v => edit(['set', id, { '@data-o-if': v || null }]))),
      line('Slot', el('label.field', {}, el('input', { value: a.attrs['data-o-slot'] ?? '', placeholder: 'No slot', ariaLabel: 'Slot', onkeydown: e => { e.stopPropagation(); if (e.key === 'Enter') e.target.blur() }, onchange: e => edit(['set', id, { '@data-o-slot': e.target.value.trim() || null }]) }))),
      a.attrs['data-o-slot'] ? line('Suggest', el('label.field', {}, el('input', { value: a.attrs['data-o-suggest'] ?? '', placeholder: 'Names of components', ariaLabel: 'Suggest', onkeydown: e => { e.stopPropagation(); if (e.key === 'Enter') e.target.blur() }, onchange: e => edit(['set', id, { '@data-o-suggest': e.target.value.trim() || null }]) }))) : null))
  }
  return out
})
const plain = name => name.trim().replace(/[\s:=!]+/g, '-') // A name stands between spaces and colons.
const renameProp = (c, p, name) => edit(['prop', c.id, p.name, plain(name)])
const pickPicture = async () => { const input = el('input', { type: 'file', accept: 'image/*' }), { keep } = await import('./design.js'); return new Promise(done => { input.onchange = async () => done(input.files[0] ? await keep(input.files[0]) : null); input.oncancel = () => done(null); input.click() }) }
const copyMenu = (f, id, of, own) => [['Go to the component', () => goTo(main(of))], ['Detach', async () => { const [made] = await edit(['detach', id]); pick({ f, id: made }) }], own ? ['Take back all own changes', () => edit(['forget', id, 'o:'])] : null, main(of)?.gone ? ['Bring the component back', () => bringBack(main(of))] : null].filter(Boolean)
layerExtra(() => { const [p] = layers(), i = p && info(p); return !p ? [] : i?.copy && !p.id.includes('/') ? copyMenu(p.f, p.id, i.copy, true) : p.id.includes('/') ? [['Select the whole copy', () => pick({ f: p.f, id: p.id.split('/')[0] })]] : ['component'] })
export { showTab, icon, cam, outof, infos }

/* ---- from another canvas ---- */

const bring = async (path, names, style) => { const r = await ask('import', { c: S.c, path, names, style }); tell('changed', r.changed); await load(); rebuild('components'); return r.names }
on('fetch components', async () => {
  const files = (await ask('files', {})).filter(f => f.path !== S.path), list = el('div.scrolls.pickparts'), chosen = new Set, style = el('input', { type: 'checkbox' })
  let from = files[0]?.path
  if (!from) return notice('There is no other canvas yet.')
  const show = async () => { chosen.clear(); const { all } = await ask('peek', { path: from }); const live = all.filter(c => !c.gone); list.replaceChildren(...live.map(c => el('label', {}, el('input', { type: 'checkbox', onchange: e => chosen[e.target.checked ? 'add' : 'delete'](c.name) }), c.name, el('small', {}, c.about ?? ''))), live.length ? '' : el('p.note', {}, 'That canvas has no components.')) }
  const d = el('dialog.sheet', {}, el('h3', {}, 'Components from another canvas'), choice(from, files.map(f => [f.path, f.name]), v => { from = v; show() }, 'Canvas'), list, el('label.pickstyle', {}, style, 'Also all its colours, themes, fonts and rules'), el('footer', {}, button('Cancel', 'Cancel', () => d.close()), button('Copy', 'Copy them into this canvas', async () => { d.close(); const names = await bring(from, [...chosen], style.checked); notice(names.length ? `${names.length} copied, with the tokens and pictures they use.` : 'Copied.') }, { cls: 'main' })))
  dialog(d); await show()
})
on('sync component', async c => {
  const [canvas] = c.from.split('/'), path = await ask('where', { id: canvas })
  if (!path) return notice('The canvas it came from is not on this computer.', true)
  await bring(path, [c.name]); notice(`“${c.name}” is as it is there now. Undo brings the old one back.`)
})
