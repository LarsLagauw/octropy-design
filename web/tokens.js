// Named values: "main colour", "small gap". Every frame can use them; changing one changes it everywhere.
import { S, ask, button, edit, el, notice, on, tell } from './base.js'
import { menu, under } from './commands.js'
import { addTab, rebuild, rename, showTab } from './layers.js'
import { addSection, section } from './design.js'
import { choice, colour, known, line, number, rgba } from './fields.js'

export const KINDS = { color: ['Colours', '#0177d3'], opacity: ['See-through', '0.5'], radius: ['Corners', '8px'], space: ['Spacing', '16px'], container: ['Containers', '1200px'], breakpoint: ['Breakpoints', '768px'], font: ['Fonts', 'Inter'], weight: ['Weights', '600'], size: ['Text sizes', '16px'], line: ['Line heights', '1.5'], letter: ['Letter spacing', '0px'] }
export let T = { tokens: [], themes: [], fonts: [] }
export async function load() { T = await ask('tokens', { c: S.c }); return T }
/** What a token comes to, also when it points to another one. */
export function worth(t, theme, deep = 0) {
  const v = (theme && t[`v:${theme}`]) ?? t.v, to = /^var\(--([\w-]+)\)$/.exec(v ?? '')?.[1], next = to && T.tokens.find(o => o.name === to)
  return next && deep < 8 ? worth(next, theme, deep + 1) : v
}
known.tokens = kind => T.tokens.filter(t => t.kind === (kind ?? 'color')).map(t => ({ name: t.name, value: worth(t), shown: worth(t) }))

/** The part at the top that holds them, made when it is not there. */
export const home = async kind => (T.homes ??= {})[kind] ?? (T.homes[kind] = (await ask('top', { c: S.c, kind })))
const clean = name => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'token'
export async function make(kind, value, name) {
  name = clean(name ?? { color: 'colour' }[kind] ?? kind)
  let free = name
  for (let n = 2; T.tokens.some(t => t.name === free); n++) free = `${name}-${n}`
  if (T.tokens.length >= 500) return notice('500 tokens is the most.')
  await edit(['part', await home('tokens'), 'token', { name: free, kind, v: value }])
  return free
}
let theme = null
const field = (t, key) => {
  const v = t[key] ?? '', put = (value, done = true) => done && edit(['set', t.id, { [key]: value }]), to = /^var\(--([\w-]+)\)$/.exec(v)?.[1]
  if (t.kind === 'color') return colour(v ? worth(t, theme) : null, put, { token: to })
  return el('label.field' + (to ? '.token' : ''), {}, el('input', { value: to ?? v, placeholder: key === 'v' ? '' : t.v, spellcheck: false, onkeydown: e => { e.stopPropagation(); if (e.key === 'Enter') e.target.blur() }, onchange: e => { const text = e.target.value.trim(); put(T.tokens.some(o => o.name === text && o !== t) ? `var(--${text})` : text || null) } }))
}
function row(t) {
  const label = el('span.name', { title: t.about ?? '' }, t.name), key = theme ? `v:${theme}` : 'v'
  const more = e => { e.preventDefault(); menu([['Rename', () => rename(label, t.name, name => ask('rename-token', { c: S.c, id: t.id, name: clean(name) }).then(r => tell('changed', r.changed)))], ['Describe…', () => rename(label, t.about ?? '', about => edit(['set', t.id, { about }]))], { 'Points to': [['Nothing', () => edit(['set', t.id, { [key]: worth(t, theme) }])], '-', ...T.tokens.filter(o => o !== t && o.kind === t.kind && worth(o) !== undefined && !/var/.test(o.v) ).map(o => [o.name, () => edit(['set', t.id, { [key]: `var(--${o.name})` }])])] }, theme && ['As without the theme', () => edit(['set', t.id, { [key]: null }])], '-', ['Delete', () => edit(['bin', t.id])]], e.clientX, e.clientY) }
  return el('div.row.token', { ondblclick: () => rename(label, t.name, name => ask('rename-token', { c: S.c, id: t.id, name: clean(name) }).then(r => tell('changed', r.changed))), oncontextmenu: more }, label, field(t, key))
}
async function panel(box) {
  await load()
  const body = el('div.scrolls.list'), add = e => under(e.currentTarget, Object.entries(KINDS).map(([k, [label, v]]) => [label, () => make(k, v)]))
  if (theme && !T.themes.some(t => t.name === theme)) theme = null
  const now = T.themes.find(t => t.name === theme)
  box.replaceChildren(el('section', {}, el('h4', {}, 'Tokens', el('i.gap'), button('plus', 'New token', add)),
    line('Theme', choice(theme ?? '', [['', 'Normal'], ...T.themes.map(t => [t.name, t.name])], v => { theme = v || null; rebuild('tokens') }), button('more', 'Themes', e => under(e.currentTarget, [
      ['New theme', T.themes.length < 8 && (async () => { let name = 'dark'; for (let n = 2; T.themes.some(t => t.name === name); n++) name = 'theme-' + n; await edit(['part', await home('themes'), 'theme', { name }]); theme = name; rebuild('tokens') })],
      now && ['Rename', () => { const n = prompt_('Name of the theme', now.name); n.then(name => name && themeName(now, clean(name))) }], now && ['Delete', () => { theme = null; edit(['bin', now.id]) }]]))) ), el('section.fills', {}, body))
  for (const [kind, [label]] of Object.entries(KINDS)) { const mine = T.tokens.filter(t => t.kind === kind); if (mine.length) body.append(el('h4', {}, label), ...mine.map(row)) }
  if (!T.tokens.length) body.append(el('p.note', {}, 'A token is a value with a name, such as your main colour. Use it in many places; change it in one.'))
}
const themeName = (t, name) => edit(['set', t.id, { name }], ...T.tokens.filter(o => o[`v:${t.name}`] !== undefined).map(o => ['set', o.id, { [`v:${name}`]: o[`v:${t.name}`], [`v:${t.name}`]: null }]), ...S.pages.flatMap(p => p.frames).filter(f => f.theme === t.name).map(f => ['set', f.id, { theme: name }])).then(() => { theme = name; rebuild('tokens') })
/** Asks for one line of words. */
export function prompt_(title, value = '') {
  return new Promise(async done => {
    const { dialog } = await import('./commands.js'), input = el('input', { value, spellcheck: false }), d = el('dialog.sheet', {}, el('h3', {}, title), input, el('footer', {}, button('Cancel', 'Cancel', () => d.close()), button('OK', 'OK', () => { done(input.value.trim()); d.close() }, { cls: 'main' })))
    input.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') { done(input.value.trim()); d.close() } }
    dialog(d); d.addEventListener('close', () => done(null)); input.focus(); input.select()
  })
}
addTab('tokens', 'tokens', 'Tokens', panel)
on('opened', () => { T = { tokens: [], themes: [], fonts: [] }; load() })
on('touched', c => c.dress !== undefined && load().then(() => rebuild('tokens')))
// A frame wears a theme.
addSection('frame', ({ frame, frames }) => T.themes.length ? section('Theme', null, line('', choice(frame.theme ?? '', [['', 'Normal'], ...T.themes.map(t => [t.name, t.name])], v => { edit(...frames.map(f => ['set', f.id, { theme: v || null }])).then(() => frames.forEach(f => tell('reload', f))) }))) : [])

// Values of the selected layer that could be tokens, or are.
const USE = { 'background-color': ['Fill', 'color'], color: ['Text', 'color'], 'border-top-left-radius': ['Corner', 'radius', 'border-radius', ['border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius']], 'column-gap': ['Gap', 'space', 'gap', ['column-gap', 'row-gap']], 'padding-top': ['Padding', 'space', 'padding', ['padding-top', 'padding-right', 'padding-bottom', 'padding-left']], 'font-size': ['Size', 'size'], 'font-weight': ['Weight', 'weight'], 'font-family': ['Font', 'font'], 'line-height': ['Line', 'line'], 'letter-spacing': ['Letters', 'letter'], opacity: ['Opacity', 'opacity'] }
addSection('layer', ({ list, all }) => {
  const a = all[0], text = a.text || a.draw === 'text', here = Object.entries(USE).filter(([k]) => /^(color|font|line|letter)/.test(k) ? text : k === 'column-gap' ? /flex|grid/.test(a.look.display) : true)
  const used = here.map(([k, [label, kind, whole, sides = [k]]]) => ({ k, label, kind, whole, sides, name: /^var\(--([\w-]+)\)$/.exec(a.own[k] ?? '')?.[1] })), put = (u, v) => edit(...list.map(p => ['set', p.id, { ...u.whole ? { ['$' + u.whole]: null } : {}, ...Object.fromEntries(u.sides.map(k => ['$' + k, v])) }]))
  const pick = e => under(e.currentTarget, used.map(u => { const all = T.tokens.filter(t => t.kind === u.kind); return { [u.label]: [...all.map(t => [t.name, () => put(u, `var(--${t.name})`), '', u.name === t.name]), all.length ? '-' : null, [`New from ${u.kind === 'color' ? 'this colour' : 'this value'}`, async () => { const name = await make(u.kind, u.kind === 'font' ? a.look[u.k].split(',')[0].replace(/["']/g, '') : a.look[u.k], u.label); if (name) put(u, `var(--${name})`) }], u.name ? ['Let go', () => put(u, a.look[u.k])] : null] } }))
  const mine = used.filter(u => u.name)
  return section('Tokens', button('plus', 'Use a token', pick), ...mine.map(u => line(u.label, button(el('span', {}, u.name), 'Let go of ' + u.name, () => put(u, a.look[u.k]), { cls: 'choice' }))))
})
export { showTab, number, rgba }
