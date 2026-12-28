// The panel on the right: how the selected thing looks, its HTML, and what it does in a prototype.
import { $, S, ask, button, edit, el, icon, notice, on, round, setOption, tell, words } from './base.js'
import { cam, into, outof, place, talk, tint } from './view.js'
import { around, draw, info, infos, layers, measure, pick, pickedBounds, wholeFrames } from './pick.js'
import { dialog, menu, run, statusMenu, statuses, under } from './commands.js'
import { choice, colour, css, fillStack, fromScreen, group, known, line, number, open, picker, readFills, rgba, toggle, writeFills } from './fields.js'
import { align, body, mirror, textIds, tree } from './edits.js'
import { papers, sizes } from './sizes.js'

const panel = $('right')
let tab = 'design', now = null, drawing = 0
export const sections = { layer: [], frame: [], page: [] }, sides = {}
/** Another part adds a piece to the panel: what → an element or nothing. */
export const addSection = (where, f) => sections[where].push(f)
export const showTab = name => { tab = name; stay = false; build() }
/** What stands here when nothing is selected, or when somebody asks for it: its picture, its name, what is in it and how many that are. */
export const addSide = (name, face, label, fill, count = () => 0) => { sides[name] = { face, label, fill, count } }
export const showSide = name => { stay = !!S.picked.length; setOption('side', name); build(name) }
export const rebuildSide = name => { panel.dataset.side === name ? build(name) : heads() }
let stay = false
const side = () => S.options.side ?? 'agents'
const badge = (name, b) => { const n = sides[name].count(); if (n) b.append(el('em', {}, n)); return b }
const sideTabs = () => Object.entries(sides).map(([name, s]) => { const on_ = panel.dataset.side === name; return badge(name, button(on_ ? el('span', {}, icon(s.face), s.label) : s.face, s.label, () => showSide(name), { cls: 'tab', ariaPressed: String(on_) })) })
/** The tabs again, with their numbers; and beside a closed panel the way to open it. */
function heads() {
  for (const old of panel.querySelectorAll('header > .sides')) old.replaceChildren(...sideTabs())
  $('rail').hidden = !panel.hidden || !S.page
  if (!$('rail').hidden) $('rail').replaceChildren(...sideTabs())
}
function sidePanel(name, again) {
  if (!name) { panel.hidden = true; panel.dataset.side = ''; panel.replaceChildren(); return heads() }
  if (panel.dataset.side === name && !again && !panel.hidden) return heads()
  const inside = el('div.inside'), top = panel.dataset.side === name ? panel.querySelector('.scrolls')?.scrollTop ?? 0 : 0
  panel.dataset.side = name; panel.hidden = false
  panel.replaceChildren(el('header', {}, el('div.sides'), el('i.gap'), button('close', 'Hide this panel', () => { stay = false; setOption('side', ''); build() })), inside)
  heads()
  Promise.resolve(sides[name].fill(inside)).then(() => { const s = inside.querySelector('.scrolls'); if (s) s.scrollTop = top })
}

const PROPS = ['position', 'left', 'top', 'width', 'height', 'min-width', 'max-width', 'min-height', 'rotate', 'scale', 'display', 'flex-direction', 'flex-wrap', 'justify-content', 'align-items', 'row-gap', 'column-gap', 'flex-grow', 'align-self', 'grid-template-columns', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'opacity', 'visibility', 'overflow', 'z-index',
  'border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius', 'background-color', 'background-image', 'background-size', 'background-position', 'background-repeat', 'border-top-width', 'border-top-color', 'border-top-style', 'fill', 'stroke', 'stroke-width', 'font-family', 'font-size', 'font-weight', 'font-style', 'color', 'text-align', 'line-height', 'letter-spacing', 'box-shadow', 'object-fit', 'filter', 'mix-blend-mode']

/** What the fields are about: the layers, or the one shape in each loose frame. */
async function targets() {
  if (layers().length) return layers()
  const loose = wholeFrames()
  return loose.length && loose.every(f => f.loose) ? (await textIds()) : []
}
async function build(asked) {
  const mine = ++drawing, about = S.picked.length || S.options.pagePanel || S.mode !== 'design'
  if (S.typing) return
  if (!about) stay = false
  if (!S.page || document.body.classList.contains('bare')) return sidePanel('')
  if (!about || stay || S.fixed) return sidePanel(side(), asked === side())
  const list = await targets(), frame = !list.length && wholeFrames()[0], loose = wholeFrames()[0]?.loose
  if (list.length) {
    const by = new Map
    for (const p of list) by.set(p.f, [...by.get(p.f) ?? [], p.id])
    const read = new Map
    await Promise.all([...by].map(async ([f, ids]) => { const all = await talk(f, 'read', { ids, props: PROPS }); ids.forEach((id, i) => read.set(f.id + id, all?.[i])) }))
    now = { list, all: list.map(p => read.get(p.f.id + p.id)), loose }
    if (now.all.some(a => !a)) return
  } else now = frame ? { frame, frames: wholeFrames(), look: (await talk(frame, 'read', { ids: ['body'], props: PROPS }))?.[0] } : null
  if (mine !== drawing) return
  let parts
  try { parts = tab === 'html' ? [await html()] : list.length ? await layer() : frame ? await framePanel() : await pagePanel() } catch (e) { if (mine === drawing) throw e; return } // Something else was selected meanwhile: what it was reading has gone.
  if (mine !== drawing) return
  const top = panel.querySelector('.inside')?.scrollTop ?? 0, focus = document.activeElement?.closest('#right') && document.activeElement.ariaLabel
  const head = el('header', {}, [['design', 'Design'], ['html', 'HTML']].map(([k, label]) => button(label, label, () => showTab(k), { cls: 'tab', ariaPressed: String(tab === k) })), el('i.gap'), el('div.sides'), button('close', 'Close', () => { S.options.pagePanel = false; pick([]) }))
  panel.hidden = false; panel.dataset.side = ''
  panel.replaceChildren(head, el('div.inside.scrolls', {}, parts))
  heads()
  panel.querySelector('.inside').scrollTop = top
  if (focus) [...panel.querySelectorAll('input')].find(i => i.ariaLabel === focus)?.focus()
}
const section = (title, tools, ...rows) => el('section', {}, title ? el('h4', {}, title, el('i.gap'), tools) : null, rows)

/* ---- reading and changing ---- */

const one = f => { const v = now.all.map(f); return v.every(x => x === v[0]) ? v[0] : null }
const look = prop => one(a => a.look[prop])
const num = prop => { const v = look(prop); return v === null ? null : round(parseFloat(v) || 0) }
/** Whether a value stands on the layer itself as a token. */
const tokenOf = prop => { const v = one(a => a.own[prop]); return /^var\(--([\w-]+)\)$/.exec(v ?? '')?.[1] }
/** Changes style: shown at once while dragging, one edit when done. */
let busy = false, waiting = null
export async function put(style, done, list = now.list) {
  // A value can differ per layer; what stands for the page of a frame is its body.
  const was = now, mine = p => Object.fromEntries(Object.entries(style).map(([k, v]) => [k, typeof v === 'function' ? v(was.all[was.list.indexOf(p)]) : v]))
  if (done) { waiting = null; return edit(...list.map(p => ['set', p.id === 'body' ? p.f.id + '#body' : p.id, Object.fromEntries(Object.entries(mine(p)).map(([k, v]) => ['$' + k, v]))])) }
  waiting = [mine, list]
  if (busy) return
  busy = true
  try { while (waiting) {
    const [s, l] = waiting, by = new Map
    waiting = null
    for (const p of l) by.set(p.f, { ...by.get(p.f), [p.id]: { ...s(p), transition: 'none' } })
    for (const [f, all] of by) (await talk(f, 'look', all))?.forEach(i => i && infos.set(i.id, i))
    draw()
  } } finally { busy = false }
}
const px = v => round(v) + 'px'
const field = (face, label, prop, { unit = 'px', of = v => v + unit, whole, ...more } = {}) => {
  const token = tokenOf(prop)
  return number(face, label, token ?? num(prop), (v, done) => put({ ...whole ? { [whole]: null } : {}, [prop]: v === null ? null : of(v) }, done), { unit: unit === 'px' ? 'px' : unit, token, ...more })
}
const setFrames = (key, by) => (v, done) => {
  const list = now.frames ?? wholeFrames()
  for (const f of list) { if (by) f[key] += v - by; else f[key] = v; if (!done) place(f) }
  draw()
  if (done) edit(...list.map(f => ['set', f.id, { [key]: f[key] || (key === 'r' ? null : f[key]) }]))
}

/* ---- a layer ---- */

const FACES = [['left', 'Align left'], ['center', 'Align centre'], ['rightEdge', 'Align right'], ['top', 'Align top'], ['middle', 'Align middle'], ['bottom', 'Align bottom']]
const aligning = () => section('Alignment', null, el('div.six', {}, FACES.map(([k, label]) => button(k, label, () => align(k === 'rightEdge' ? 'right' : k)))))
async function layer() {
  const a = now.all[0], many = now.list.length > 1, f = now.list[0].f, t = !now.loose && !many ? (await tree(f)).of.get(now.list[0].id) : null, svg = one(a => a.tag) === 'svg' || a.svg
  const name = many ? `${now.list.length} layers` : now.loose ? f.name : t?.one.name ?? a.tag
  const text = now.all.some(a => a.text || a.draw === 'text' || a.words?.trim()), shape = svg ? await drawn(now.list[0]) : null
  const flow = now.all.every(a => !a.placed), pos = look('position'), added = (await Promise.all(sections.layer.map(s => s(now)))).flat()
  // While linking, what happens on a click comes first.
  const first = S.mode === 'proto' ? added.splice(0) : []
  return [
    el('div.who', {}, icon(svg ? 'pen' : text && !a.path?.[1] ? 'text' : 'rect'), el('b', {}, name), !many && !now.loose && a.in ? el('small', {}, 'in ' + a.in) : null, el('i.gap'), now.loose ? null : button('up', 'Up to the parent', () => run('up'))),
    ...first,
    aligning(),
    section('Position', null,
      now.loose && !many ? line('', number('X', 'X', f.x, setFrames('x'), { unit: 'px' }), number('Y', 'Y', f.y, setFrames('y'), { unit: 'px' }))
        : line('', number('X', 'X', one(a => round(a.left)), (v, done) => put({ left: px(v), ...flow && pos === 'static' ? { position: 'relative' } : {} }, done), { unit: 'px' }), number('Y', 'Y', one(a => round(a.top)), (v, done) => put({ top: px(v), ...flow && pos === 'static' ? { position: 'relative' } : {} }, done), { unit: 'px' })),
      line('', now.loose && !many ? number('turn', 'Angle', f.r ?? 0, setFrames('r'), { unit: '°' }) : number('turn', 'Angle', one(a => a.turn), (v, done) => put({ rotate: v ? round(v) + 'deg' : null }, done), { unit: '°' }), button('mirrorV', 'Mirror upside down', () => mirror(false), { cls: 'box' }), button('mirrorH', 'Mirror sideways', () => mirror(true), { cls: 'box' })),
      now.loose ? null : line('Type', choice(pos, ['static', 'relative', 'absolute', 'fixed', 'sticky'], v => put(v === 'absolute' && flow ? { position: v, left: px(a.rect[0] - (a.parent.body ? 0 : a.parent.rect[0])), top: px(a.rect[1] - (a.parent.body ? 0 : a.parent.rect[1])), width: px(a.w - a.extra[0]), height: px(a.h - a.extra[1]) } : v === 'static' ? { position: v, left: null, top: null, right: null, bottom: null } : { position: v }, true), { label: 'Type' })),
      now.loose || many ? null : line('Order', number('stroke', 'Order', a.place[0], (v, done) => { if (!done) return; const row = t?.row ?? [], i = Math.max(0, Math.min(row.length - 1, v - 1)), rest = row.filter(o => o.id !== now.list[0].id); edit(['before', now.list[0].id, a.parent?.id ?? body(f), rest[i]?.id ?? null]) }), el('span.after', {}, `of ${a.place[1]} · ${a.parent?.display ?? ''}`))),
    sized(a, f, many),
    a.tag === 'img' && !many ? pictured(a, now.list[0]) : svg ? null : laid(),
    section('Appearance', button(look('visibility') === 'hidden' ? 'hidden' : 'eye', 'Show or hide', () => put({ visibility: look('visibility') === 'hidden' ? null : 'hidden' }, true)),
      line('', number('opacity', 'Opacity', num('opacity') === null ? null : num('opacity') * 100, (v, done) => put({ opacity: v >= 100 ? null : round(v / 100, 1000) }, done), { unit: '%', min: 0, max: 100 }), svg ? null : corners()),
      svg ? null : line('Clip content', toggle(/hidden|clip/.test(look('overflow') ?? ''), v => put({ overflow: v ? 'hidden' : null }, true), 'Clip content'))),
    shape ?? fills(),
    svg ? null : stroke(),
    text ? typeset() : null,
    ...added, ...svg ? [] : [effects()],
    ...sections.export ? sections.export.map(s => s(now)) : [],
  ]
}
sections.export = []

const MODES = [['fixed', 'Fixed'], ['fill', 'Fill'], ['hug', 'Hug'], ['auto', 'Auto']]
let ratio = false
function sized(a, f, many) {
  const mode = k => one(a => { const v = a.own[k]; return !v || v === 'auto' ? 'auto' : /fit-content|max-content/.test(v) ? 'hug' : v === '100%' || v === 'stretch' ? 'fill' : 'fixed' })
  const extra = k => a.extra[k === 'width' ? 0 : 1]
  const go = (k, other) => (v, done) => {
    if (now.loose && !many) { f[k[0]] = v; if (ratio) f[other[0]] = round(v * a[other[0]] / a[k[0]], 1); if (!done) { place(f); return draw() } return edit(['set', f.id, { w: f.w, h: f.h }]) }
    const s = { [k]: px(Math.max(0, v - extra(k))) }
    if (ratio) s[other] = px(v * a[other[0]] / a[k[0]] - extra(other))
    put(s, done)
  }
  const change = k => v => {
    const flex = a.parent?.display.includes('flex'), along = flex && a.parent.row === (k === 'width')
    put(v === 'fixed' ? { [k]: px(a[k[0]] - extra(k)), ...along ? { 'flex-grow': null } : {} } : v === 'fill' ? along ? { [k]: null, 'flex-grow': '1', [`min-${k}`]: '0' } : { [k]: '100%' } : v === 'hug' ? { [k]: 'fit-content', 'flex-grow': null } : { [k]: null, 'flex-grow': null }, true)
  }
  const row = now.loose && !many ? null : line('', choice(one(a => a.look['flex-grow']) > 0 && a.parent?.row ? 'fill' : mode('width'), MODES, change('width'), { label: 'Width' }), choice(one(a => a.look['flex-grow']) > 0 && !a.parent?.row && a.parent?.display.includes('flex') ? 'fill' : mode('height'), MODES, change('height'), { label: 'Height' }))
  return section('Layout', button(ratio ? 'link' : 'unlink', 'Keep the ratio', () => { ratio = !ratio; build() }, { ariaPressed: String(ratio) }),
    line('', number('W', 'Width', one(a => round(a.w)), go('width', 'height'), { unit: 'px', min: 0 }), number('H', 'Height', one(a => round(a.h)), go('height', 'width'), { unit: 'px', min: 0 })), row,
    now.loose ? null : line('Min width', field('W', 'Min width', 'min-width', { hint: 'auto', min: 0 })))
}
const nine = [['flex-start', 'center', 'flex-end'], ['flex-start', 'center', 'flex-end']]
function laid() {
  const d = look('display'), flex = /flex/.test(d ?? ''), dir = look('flex-direction') ?? 'row', across = dir.startsWith('row'), back = /reverse/.test(dir), wrap = look('flex-wrap') === 'wrap', jc = (look('justify-content') ?? '').replace('normal', 'flex-start'), ai = (look('align-items') ?? '').replace('normal', 'stretch'), pads = ['top', 'right', 'bottom', 'left'].map(k => num('padding-' + k)), each = panel.dataset.pads === '1'
  const dirs = (row, rev) => put({ 'flex-direction': (row ? 'row' : 'column') + (rev ? '-reverse' : '') }, true)
  const pad = (face, label, ...sides) => { const names = sides.map(s => tokenOf('padding-' + ['top', 'right', 'bottom', 'left'][s])), token = names.every(n => n === names[0]) ? names[0] : undefined; return number(face, label, token ?? (sides.every(s => pads[s] === pads[sides[0]]) ? pads[sides[0]] : null), (v, done) => put(Object.fromEntries([['padding', null], ...['top', 'right', 'bottom', 'left'].map((k, i) => [`padding-${k}`, sides.includes(i) ? px(v) : a => a.look['padding-' + k]])]), done), { unit: 'px', min: 0, token }) }
  return el('section.tight', {},
    line('Display', choice(d, [['block', 'Block'], ['flex', 'Row or column'], ['grid', 'Grid'], ['inline', 'Inline'], ['inline-block', 'Inline block'], ['inline-flex', 'Inline row'], ['none', 'Not shown']], v => put({ display: v }, true), { label: 'Display' })),
    flex ? [line('Direction', group([[true, 'rowDir', 'Row'], [false, 'colDir', 'Column']], across, v => dirs(v, back)), button('reverse', 'Reverse', () => dirs(across, !back), { ariaPressed: String(back), cls: 'box' }), button('wrap', 'Wrap', () => put({ 'flex-wrap': wrap ? null : 'wrap' }, true), { ariaPressed: String(wrap), cls: 'box' })),
      line('Align', el('div.nine', {}, nine[1].flatMap((v, y) => nine[0].map((h, x) => { const [main, side] = across ? [h, v] : [v, h]; return el('button', { ariaLabel: ['Top', 'Middle', 'Bottom'][y] + ' ' + ['left', 'centre', 'right'][x], ariaPressed: String(jc === main && ai === side), onclick: () => put({ 'justify-content': main, 'align-items': side }, true) }, el('i')) }))),
        el('div.stack', {}, choice(/space/.test(jc) ? jc : 'packed', [['packed', 'Packed'], ['space-between', 'Space between'], ['space-around', 'Space around'], ['space-evenly', 'Even space']], v => put({ 'justify-content': v === 'packed' ? null : v }, true), { label: 'Spacing' }), choice(['stretch', 'baseline'].includes(ai) ? ai : 'line up', [['line up', 'Line up'], ['stretch', 'Stretch'], ['baseline', 'On the text line']], v => put({ 'align-items': v === 'line up' ? 'flex-start' : v }, true), { label: 'Across' }))),
      line('Gap', field(across ? 'gapH' : 'gapV', 'Gap', across ? 'column-gap' : 'row-gap', { min: 0, whole: 'gap' }), wrap ? field(across ? 'gapV' : 'gapH', 'Gap between lines', across ? 'row-gap' : 'column-gap', { min: 0 }) : null)] : null,
    /grid/.test(d ?? '') ? [line('Columns', number('grid', 'Columns', (look('grid-template-columns') ?? '').split(' ').filter(Boolean).length || 1, (v, done) => done && put({ 'grid-template-columns': `repeat(${Math.round(v)}, minmax(0, 1fr))` }, true), { min: 1, max: 24, digits: 1 })), line('Gap', field('gapH', 'Gap', 'column-gap', { min: 0 }), field('gapV', 'Gap between rows', 'row-gap', { min: 0 }))] : null,
    el('h4.soft', {}, 'Padding', el('i.gap'), button('sides', 'Each side', () => { panel.dataset.pads = each ? '' : '1'; build() }, { ariaPressed: String(each) })),
    each ? [line('', pad('T', 'Padding top', 0), pad('R', 'Padding right', 1)), line('', pad('B', 'Padding bottom', 2), pad('L', 'Padding left', 3))] : line('', pad('padV', 'Padding top and bottom', 0, 2), pad('padH', 'Padding left and right', 1, 3)))
}
// A picture that is an element of its own: how it fills its box.
const pictured = (a, p) => section('Picture', null, line('Fit', choice(look('object-fit'), [['cover', 'Fill'], ['contain', 'Fit'], ['fill', 'Stretch'], ['none', 'Own size'], ['scale-down', 'Fit, never larger']], v => put({ 'object-fit': v }, true), { label: 'Fit' })),
  line('', button('Crop', 'Crop', () => tell('crop', p), { cls: 'box' }), button('Another…', 'Another picture', async () => { const src = await choosePicture(); if (src) edit(['set', p.id, { '@src': src }]) }, { cls: 'box' })))
function corners() {
  const all = ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map(k => `border-${k}-radius`), v = all.map(num), token = tokenOf('border-top-left-radius')
  return number('radius', 'Corner', token ?? (v.every(x => x === v[0]) && v[0] !== null ? (/%/.test(look(all[0])) ? look(all[0]) : v[0]) : null), (n, done) => put({ 'border-radius': null, ...Object.fromEntries(all.map(k => [k, px(n)])) }, done), { unit: 'px', min: 0, token })
}
const choosePicture = () => new Promise(done => {
  const input = el('input', { type: 'file', accept: 'image/*' })
  input.onchange = async () => done(input.files[0] ? await keep(input.files[0]) : null)
  input.oncancel = () => done(null)
  input.click()
})
/** Puts a file in the canvas and gives the address it is shown from. */
export async function keep(file) { const kind = file.type || { svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg' }[file.name.split('.').pop()] || 'application/octet-stream'; return (await ask('asset/' + S.c, await file.arrayBuffer(), { 'x-name': kind })).replace('asset:', '/asset/') }
function stackSection(list, look, title = 'Fill') {
  const all = readFills(look), token = /^var\(--([\w-]+)\)$/.exec(look.own?.['background-color'] ?? '')?.[1]
  const say = (f, done) => put(writeFills(f), done, list)
  return section(title, button('plus', 'Add a fill', () => say([{ kind: 'solid', c: all.length ? 'rgba(0, 0, 0, 0.2)' : '#d9d9d9' }, ...all], true)), token && all.length === 1 ? colour(all[0].c, (c, done) => put({ 'background-color': c }, done, list), { token, off: () => say([], true) }) : fillStack(all, say, choosePicture))
}
const fills = () => now.all.every(a => a.look['background-image'] === now.all[0].look['background-image'] && a.look['background-color'] === now.all[0].look['background-color']) ? stackSection(now.list, { ...now.all[0].look, own: now.all[0].own }) : section('Fill', button('plus', 'Add a fill', () => put(writeFills([{ kind: 'solid', c: '#d9d9d9' }]), true)), el('p.note', {}, 'Mixed'))
function stroke() {
  const w = num('border-top-width'), has = w !== 0, c = look('border-top-color'), set = (s, done) => put({ 'border-style': 'solid', ...s }, done)
  return section('Stroke', has ? null : button('plus', 'Add a stroke', () => set({ 'border-width': '1px', 'border-color': '#111111' }, true)), has ? line('', colour(c, (v, done) => set({ 'border-color': v }, done), { token: tokenOf('border-top-color'), off: () => put({ border: 'none', 'border-width': null, 'border-color': null, 'border-style': null }, true) })) : null,
    has ? line('', number('stroke', 'Stroke width', w, (v, done) => set({ 'border-width': px(v) }, done), { unit: 'px', min: 0 }), choice(look('border-top-style'), ['solid', 'dashed', 'dotted', 'double'], v => put({ 'border-style': v }, true), { label: 'Stroke style' })) : null)
}
/** Of a drawing the lines themselves have the colours. */
async function drawn(p) {
  const kids = (await talk(p.f, 'paths', p.id))?.map(k => k.id) ?? [], ids = now.all[0].svg ? [p.id] : kids
  if (!ids.length) return el('i')
  const all = (await talk(p.f, 'read', { ids, props: ['fill', 'stroke', 'stroke-width'] })).filter(Boolean), list = ids.map(id => ({ f: p.f, id })), v = k => { const x = all.map(a => a.look[k]); return x.every(y => y === x[0]) ? x[0] : null }
  const set = (k, value, done) => put({ [k]: value }, done, list), fill = v('fill'), line_ = v('stroke')
  return [section('Fill', fill === 'none' ? button('plus', 'Add a fill', () => set('fill', '#d9d9d9', true)) : null, fill === 'none' ? null : line('', colour(fill, (c, done) => set('fill', c, done), { off: () => set('fill', 'none', true) }))),
    section('Stroke', line_ === 'none' ? button('plus', 'Add a stroke', () => put({ stroke: '#111111', 'stroke-width': '2px' }, true, list)) : null, line_ === 'none' ? null : [line('', colour(line_, (c, done) => set('stroke', c, done), { off: () => set('stroke', 'none', true) })), line('', number('stroke', 'Stroke width', parseFloat(v('stroke-width')) || 0, (n, done) => set('stroke-width', px(n), done), { unit: 'px', min: 0 }))])]
}
const WEIGHTS = [['100', 'Thin'], ['200', 'Extra light'], ['300', 'Light'], ['400', 'Regular'], ['500', 'Medium'], ['600', 'Semibold'], ['700', 'Bold'], ['800', 'Extra bold'], ['900', 'Black']]
export const firstFont = v => v && v.split(',')[0].trim().replace(/^["']|["']$/g, '')
/** Whoever knows the fonts puts the menu here. */
export const fonts = { choose: (at, now, put) => under(at, ['Inter', 'Georgia', 'Helvetica Neue', 'Arial', 'Times New Roman', 'Courier New', 'system-ui'].map(f => [f, () => put(f), '', now === f])) }
function typeset() {
  const family = look('font-family'), name = tokenOf('font-family') ?? firstFont(family), lh = one(a => a.look['line-height'] === 'normal' ? 'Auto' : round(parseFloat(a.look['line-height']) / parseFloat(a.look['font-size'])))
  return section('Text', null,
    line('Font', button(el('span', {}, name ?? 'Mixed'), 'Font', e => fonts.choose(e.currentTarget, firstFont(family), f => put({ 'font-family': /^var/.test(f) ? f : `"${f}"` + (/mono/i.test(f) ? ', monospace' : /serif|georgia|times/i.test(f) && !/sans/i.test(f) ? ', serif' : ', sans-serif') }, true)), { cls: 'choice' })),
    line('Size', field('font', 'Size', 'font-size', { min: 1 }), choice(tokenOf('font-weight') ?? look('font-weight'), WEIGHTS, v => put({ 'font-weight': v }, true), { label: 'Weight' })),
    line('Line', number('gapV', 'Line height', lh, (v, done) => put({ 'line-height': v === null ? null : String(round(v)) }, done), { step: 0.05, min: 0, hint: 'Auto' }), field('font', 'Letter spacing', 'letter-spacing', { step: 0.1 })),
    line('Colour', colour(look('color'), (c, done) => put({ color: c }, done), { token: tokenOf('color') })),
    line('Align', group([['left', 'tleft', 'Left'], ['center', 'tcenter', 'Centre'], ['right', 'tright', 'Right'], ['justify', 'tjust', 'Both sides']], (look('text-align') ?? '').replace('start', 'left').replace('end', 'right'), v => put({ 'text-align': v }, true))))
}
// Shadow and blur.
function effects() {
  const s = look('box-shadow'), m = /^(rgba?\([^)]*\)|#\w+|color\([^)]*\))\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+(-?[\d.]+)px(\s+inset)?$/.exec(s ?? ''), blur = parseFloat(/blur\(([\d.]+)px\)/.exec(look('filter') ?? '')?.[1] ?? 0)
  const say = (c, x, y, b, r, done) => put({ 'box-shadow': `${x}px ${y}px ${b}px ${r}px ${c}` }, done), v = m && [m[1], +m[2], +m[3], +m[4], +m[5]]
  return section('Effects', s === 'none' ? button('plus', 'Add a shadow', () => put({ 'box-shadow': '0 4px 16px 0 rgba(0, 0, 0, 0.2)' }, true)) : null,
    v ? [line('Shadow', colour(v[0], (c, done) => say(c, ...v.slice(1), done), { off: () => put({ 'box-shadow': 'none' }, true) })), line('', ...['X', 'Y'].map((k, i) => number(k, 'Shadow ' + k, v[i + 1], (n, done) => { const w = [...v]; w[i + 1] = n; say(...w, done) }, { unit: 'px' }))), line('', number('B', 'Shadow blur', v[3], (n, done) => say(v[0], v[1], v[2], n, v[4], done), { unit: 'px', min: 0 }), number('S', 'Shadow size', v[4], (n, done) => say(v[0], v[1], v[2], v[3], n, done), { unit: 'px' }))] : s !== 'none' ? el('p.note', {}, 'Several shadows: change them in the HTML.') : null,
    line('Blur', number('opacity', 'Blur', blur, (n, done) => put({ filter: n ? `blur(${round(n)}px)` : null }, done), { unit: 'px', min: 0 })))
}

/* ---- a frame ---- */

async function framePanel() {
  const f = now.frame, many = now.frames.length > 1, same = k => now.frames.every(g => (g[k] ?? 0) === (f[k] ?? 0)) ? f[k] ?? 0 : null, state = statuses()[f.status ?? 'draft'] ?? [f.status, '#999']
  const bodyList = now.frames.map(f => ({ f, id: 'body' })), added = (await Promise.all(sections.frame.map(s => s(now)))).flat()
  const first = S.mode === 'proto' ? added.splice(0) : []
  return [
    el('div.who', {}, icon('frame'), el('b', {}, many ? `${now.frames.length} frames` : f.name), el('i.gap'), button('more', 'More', e => tell('layer menu', { x: e.clientX, y: e.clientY }))),
    ...first,
    many ? aligning() : section('Development', null, line('Status', button(el('span', {}, el('i.dot', { style: { background: state[1] } }), state[0]), 'Status', e => under(e.currentTarget, statusMenu(f)), { cls: 'choice' }))),
    section('Position', null, line('', number('X', 'X', same('x'), setFrames('x'), { unit: 'px' }), number('Y', 'Y', same('y'), setFrames('y'), { unit: 'px' }))),
    section('Layout', button('grid', 'Ready sizes', e => under(e.currentTarget, sizeMenu(now.frames))), line('', number('W', 'Width', same('w'), setFrames('w'), { unit: 'px', min: 1 }), number('H', 'Height', same('h'), setFrames('h'), { unit: 'px', min: 1 })), line('', number('turn', 'Angle', same('r'), setFrames('r'), { unit: '°' }), button('Fit to content', 'Make the frame as high as what is in it', () => fitFrames(now.frames), { cls: 'box' }))),
    now.look ? stackSection(bodyList, { ...now.look.look, own: now.look.own }) : null,
    ...added, ...sections.export.map(s => s(now)),
    many ? null : section('Code', null, line('', button('Copy HTML', 'Copy HTML', () => run('copyHtml'), { cls: 'box' }), button('Edit HTML', 'Edit HTML', () => showTab('html'), { cls: 'box' }))),
    el('footer', {}, el('i.gap'), many ? null : button('History', 'Version history', () => run('history')), button('Delete', 'Delete', () => run('delete'), { cls: 'red' })),
  ]
}
export async function fitFrames(list) {
  const things = []
  for (const f of list) { const was = f.h; const [, h] = await talk(f, 'fits') ?? []; if (h) things.push(['set', f.id, { h: Math.ceil(h) }]) }
  edit(...things)
}
const sizeMenu = list => {
  const set = (w, h, more = {}) => edit(...list.map(f => ['set', f.id, { w, h, paper: null, ...more }])), [f] = list
  return [...Object.entries(sizes).map(([g, all]) => ({ [g]: all.map(([name, w, h]) => [name, () => set(w, h), `${w} × ${h}`, f.w === w && f.h === h]) })), { Paper: papers.flatMap(([name, w, h]) => [[name, () => set(w, h, { paper: 12 }), `${w} × ${h}`, f.w === w && f.h === h], [name + ', lying', () => set(h, w, { paper: 12 }), `${h} × ${w}`, f.w === h && f.h === w]]) }, '-', ['Turn upright or lying', () => edit(...list.map(f => ['set', f.id, { w: f.h, h: f.w }]))]]
}

/* ---- the page itself ---- */

async function pagePanel() {
  const paper = (color, done) => { $('stage').style.background = color; if (done) edit(['set', S.page.id, { color }]) }
  return [el('div.who', {}, icon('page'), el('b', {}, S.page.name)),
    section('Background', null, line('', colour(S.page.color ?? tint('--paper'), paper, S.page.color ? { off: () => edit(['set', S.page.id, { color: null }]) } : {}))),
    ...(await Promise.all(sections.page.map(s => s(now)))).flat()]
}

/* ---- HTML ---- */

async function html() {
  const p = now?.list?.[0] ?? { f: now?.frame, id: null }, id = p.id ?? p.f?.id
  if (!id) return el('i')
  const text = await ask('html', { c: S.c, id, source: true }), area = el('textarea.code.scrolls', { value: text, spellcheck: false }), state = el('small', {}, 'Saves while you type')
  let wait, was = text
  const save = async () => {
    clearTimeout(wait)
    if (area.value === was) return
    was = area.value
    if (id.includes('/')) return edit(['become', id, area.value]).then(() => state.textContent = 'Saved')
    try { const { made: [made], changed } = await ask('rewrite', { c: S.c, id, html: area.value }); tell('changed', changed); state.textContent = 'Saved'; if (p.id && made && made !== id) pick({ f: p.f, id: made }) } catch (e) { state.textContent = 'Not saved. ' + e.message; state.title = e.message }
  }
  area.oninput = () => { state.textContent = '…'; clearTimeout(wait); wait = setTimeout(save, 700) }
  area.onblur = save
  area.onkeydown = e => { e.stopPropagation(); if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '  ') } if (e.key === 'Escape') area.blur() }
  return el('div.html', {}, area, el('footer', {}, state, el('i.gap'), button('copy', 'Copy HTML', () => run('copyHtml')).cloneNode(true) && button('Copy', 'Copy HTML', () => run('copyHtml'))))
}

/* ---- when to look again ---- */

let soon
const again = () => { clearTimeout(soon); soon = setTimeout(() => { if (panel.contains(document.activeElement) && document.activeElement.matches('textarea')) return; build() }, 20) }
on('picked', () => { S.options.pagePanel = false; again() })
on('page panel', async () => { await pick([]); S.options.pagePanel = true; tab = 'design'; build() })
on('measured', again)
on('page', () => build()) // At once: how much room it leaves decides where the view begins.
on('touched', c => c.outline && !S.picked.length && again())
on('options', again)
on('typing', again)
on('mode', () => again())
on('status', async ({ f, k }) => {
  const me = await ask('who', {})
  if (k === 'approved' && S.approvers?.length && !S.approvers.includes(me)) return notice(`Approving is for ${S.approvers.join(' and ')}.`)
  edit(['set', f.id, { status: k === 'draft' ? null : k }])
})
// A colour from the screen: for what is selected, and to paste.
on('pick colour', async () => {
  const c = await fromScreen()
  if (!c) return
  navigator.clipboard.writeText(c).catch(() => 0)
  const list = await targets(), text = new Set((await textIds()).map(p => p.id))
  if (list.length) await edit(...list.flatMap(p => p.id ? [['set', p.id, text.has(p.id) ? { $color: c } : { ...Object.fromEntries(Object.entries(writeFills([{ kind: 'solid', c, a: 1 }])).map(([k, v]) => ['$' + k, v])) }]] : []))
  notice(`${c} is copied${list.length ? ' and used' : ''}.`)
})
on('own statuses', () => {
  const list = structuredClone(S.statuses ?? []), box = el('div.settings'), who = el('input.text', { value: (S.approvers ?? []).join(', '), placeholder: 'Everybody', spellcheck: false, onkeydown: e => e.stopPropagation() })
  const fill = () => box.replaceChildren(...list.map((s, i) => el('div.line', {}, el('input', { type: 'color', value: s.color, ariaLabel: 'Colour', oninput: e => s.color = e.target.value }), el('input.text', { value: s.name, placeholder: 'Name', onkeydown: e => e.stopPropagation(), oninput: e => s.name = e.target.value.trim() }), button('minus', 'Remove', () => { list.splice(i, 1); fill() }))), button('Add a status', 'Add a status', () => { list.push({ name: '', color: '#7c5cff' }); fill(); box.querySelectorAll('input.text')[list.length - 1].focus() }, { cls: 'box' }))
  const save = async () => { await ask('setting', { c: S.c, key: 'statuses', value: list.filter(s => s.name) }); const r = await ask('setting', { c: S.c, key: 'approvers', value: who.value.split(',').map(n => n.trim()).filter(Boolean) }); Object.assign(S, r.outline); d.close(); tell('options') }
  const d = el('dialog.sheet', {}, el('h3', {}, 'Statuses of this canvas'), el('p.note', {}, 'Besides Draft, Ready for review, Approved and Implemented.'), box, el('p.note', {}, 'Who may approve? Names with a comma between them; nobody here means everybody.'), who, el('footer', {}, button('Cancel', 'Cancel', () => d.close()), button('Save', 'Save', save, { cls: 'main' })))
  fill(); dialog(d)
})
on('no fill', async () => { const list = await targets(); if (list.length) put(writeFills([]), true, list) })
known.used = async () => {
  const f = S.picked[0]?.f
  if (!f) return []
  const { of } = await tree(f), ids = [...of.keys()].slice(0, 400), all = await talk(f, 'read', { ids, props: ['color', 'background-color', 'border-top-color', 'border-top-width', 'fill'] }) ?? [], count = new Map
  for (const a of all) if (a) for (const [k, c] of Object.entries(a.look)) if (/color|fill/.test(k) && rgba(c)[3] && c !== 'none' && !(k === 'border-top-color' && a.look['border-top-width'] === '0px')) count.set(css(rgba(c)), (count.get(css(rgba(c))) ?? 0) + 1)
  return [...count].sort((a, b) => b[1] - a[1]).map(([c]) => c)
}
export { build as rebuild, section, menu, picker, open }
