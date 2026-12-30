// What can be done to what is selected. Each of these is one step to undo.
import { S, asOne, ask, back, edit, notice, on, round, words } from './base.js'
import { cam, inOrder, into, outof, room, spin, talk, toCanvas } from './view.js'
import { around, frames, infos, info, layers, measure, pick, pickedBounds, quadOf, wholeFrames } from './pick.js'
import { BLANK, LOOSE, newFrame, pointer, stopTyping } from './hands.js'
import { dropGuide } from './guides.js'
import { dropPoint } from './path.js'

const px = v => round(v) + 'px'
export const body = f => f.id + '#body'

/* ---- the tree of layers, as the program has it ---- */

const trees = new Map
/** The layers of a frame: { all: [top layers], of: id → { one, parent, row (its brothers), at } } */
export async function tree(f) {
  if (!trees.has(f.id)) trees.set(f.id, ask('layers', { c: S.c, frame: f.id }).then(all => {
    const of = new Map, walk = (row, parent) => row.forEach((one, at) => { of.set(one.id, { one, parent, row, at }); walk(one.kids, one) })
    walk(all, null)
    return { all, of }
  }))
  return trees.get(f.id)
}
on('touched', c => { for (const id of [...Object.keys(c.frames ?? {}), ...c.reload ?? []]) trees.delete(id); if (c.outline) for (const id of trees.keys()) if (!S.frames.some(f => f.id === id)) trees.delete(id) })
on('page', () => trees.clear())

/** The selected layers in the order they stand in, without those inside another. */
async function ordered() {
  const all = layers()
  if (!all.length) return []
  const { of } = await tree(all[0].f), rank = new Map([...of.keys()].map((id, i) => [id, i]))
  return all.filter(p => !all.some(q => q !== p && (infos.get(p.id)?.path ?? []).slice(1).includes(q.id))).sort((a, b) => rank.get(a.id) - rank.get(b.id))
}
const home = p => infos.get(p.id)?.parent?.id ?? body(p.f)
const again = async (f, ids) => { await pick([]); await pick(ids.filter(Boolean).map(id => ({ f, id }))) }

/* ---- throwing away, copying, pasting ---- */

export async function remove() {
  if (S.path_?.sel) return dropPoint()
  if (dropGuide()) return
  const picked = S.picked, f = picked[0]?.f
  if (!picked.length) return
  const open = picked.filter(p => !p.f.locked && !info(p)?.locked)
  if (!open.length) return notice(words.locked)
  S.picked = []
  await edit(...open.map(p => p.id?.includes('/') ? ['set', p.id, { '@data-o-hidden': '1' }] : ['bin', p.id ?? p.f.id]))
  pick(open[0].id ? { f, id: null } : [])
}
export async function duplicate() {
  if (wholeFrames().length) {
    const list = wholeFrames(), [l, , r] = around(list.flatMap(f => [[f.x, f.y], [f.x + f.w, f.y + f.h]])), by = r - l + 40
    const made = await edit(...list.flatMap((f, i) => [['copy', f.id, S.page.id, null], ['set', '=' + i * 2, { x: f.x + by, name: words.copy(f.name ?? '') }]]))
    return pick(made.filter(Boolean).map(id => ({ f: S.frames.find(f => f.id === id), id: null })))
  }
  const all = await ordered()
  if (!all.length) return
  const { of } = await tree(all[0].f), things = []
  for (const p of all) {
    const i = info(p), next = of.get(p.id)?.row[of.get(p.id).at + 1]
    things.push(['copy', p.id, home(p), null])
    const one = '=' + (things.length - 1)
    things.push(['before', one, home(p), next?.id ?? null])
    if (i.placed) things.push(['set', one, { $left: px(i.left + 10), $top: px(i.top + 10) }])
  }
  const made = await edit(...things)
  return again(all[0].f, made.filter((id, i) => things[i][0] === 'copy'))
}

const KIND = 'application/x-octropy-design'
let clip = null
/** What goes on the clipboard: enough to put it down again here, in another canvas, or as text in another program. */
async function gather() {
  const whole = async id => ask('html', { c: S.c, id, source: true })
  if (wholeFrames().length) return needs({ path: S.path, frames: await Promise.all(wholeFrames().map(async ({ el, label, loaded, late, stuck, id, scripted, ...values }) => ({ id, values, html: await whole(id) }))) })
  const all = await ordered()
  if (!all.length) return null
  return needs({ path: S.path, layers: await Promise.all(all.map(async p => { const i = info(p) ?? (await talk(p.f, 'info', [p.id]))?.[0], c = i && await talk(p.f, 'carry', { id: p.id }); return i && { id: p.id, frame: p.f.id, css: c?.css, rect: c?.rect, w: i.w - i.extra[0], h: i.h - i.extra[1], placed: i.placed, tag: i.tag, html: await (p.id.includes('/') ? ask('html', { c: S.c, id: p.id }) : whole(p.id)) } })).then(all => all.filter(Boolean)) })
}
// The tokens and fonts it uses go along, for a canvas that does not have them.
const needs = async clip => {
  const { T } = await import('./tokens.js')
  const text = (clip.frames ?? clip.layers).map(o => o.html + (o.css ?? '')).join(), strip = ({ id, ...v }) => v
  return { ...clip, tokens: T.tokens.filter(t => text.includes(`--${t.name}`)).map(strip), fonts: T.fonts.filter(f => text.includes(f.name)).map(strip) }
}
const wants = async clip => {
  if (clip.path === S.path) return []
  const { T, home: homeOf } = await import('./tokens.js')
  return [...await Promise.all((clip.tokens ?? []).filter(t => !T.tokens.some(o => o.name === t.name)).map(async t => ['part', await homeOf('tokens'), 'token', t])), ...await Promise.all((clip.fonts ?? []).filter(f => !T.fonts.some(o => o.asset === f.asset)).map(async f => ['part', await homeOf('fonts'), 'font', f]))]
}
const asText = clip => (clip.frames ?? clip.layers).map(o => o.html.replace(/ data-o(-copy)?="[^"]*"/g, '')).join('\n')
// The browser wants its answer at once, so what is selected is read as soon as it is selected.
let ready = null
const prepare = () => { const mine = ready = S.picked.length && S.picked.length < 200 ? gather().then(v => { if (mine === ready) clip_ = v }) : null; if (!ready) clip_ = null }
let clip_ = null, soon
on('picked', () => { clearTimeout(soon); soon = setTimeout(prepare, 150) })
on('measured', () => { clearTimeout(soon); soon = setTimeout(prepare, 150) })
export async function copyNow() { clip = await gather(); return clip }
const outside = e => e.target.closest?.('input,textarea,[contenteditable]')
for (const kind of ['copy', 'cut']) document.addEventListener(kind, e => {
  if (outside(e) || !clip_) return
  e.preventDefault()
  clip = clip_
  e.clipboardData.setData('text/plain', asText(clip))
  e.clipboardData.setData(KIND, JSON.stringify(clip))
  if (kind === 'cut') remove()
})
document.addEventListener('paste', async e => {
  if (outside(e)) return
  e.preventDefault()
  const files = [...e.clipboardData.files], text = e.clipboardData.getData('text/plain'), ours = e.clipboardData.getData(KIND)
  if (ours) return paste(JSON.parse(ours))
  // Copied from a menu: only the text of it got out.
  if (clip && text && text === asText(clip)) return paste(clip)
  if (files.length) return tell_('files', { files })
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)?<svg[\s>]/i.test(text)) return tell_('svg', { text })
  if (/^\s*<[a-z!]/i.test(text)) return paste({ layers: [{ html: text, foreign: true }] })
  if (text.trim()) tell_('text', { text })
})
// WebKit keeps these shut without selected text, unless somebody says that there is something to copy.
for (const kind of ['beforecopy', 'beforecut']) document.addEventListener(kind, e => { if (!outside(e) && clip_) e.preventDefault() })
/** Copy and cut from a menu, where there is no key that the browser knows. */
export async function byMenu(kind) {
  if (ready) await ready
  if (document.execCommand(kind)) return
  await copyNow()
  if (!clip) return
  navigator.clipboard.writeText(asText(clip)).catch(() => 0)
  if (kind === 'cut') await remove()
}
const tell_ = (what, data) => import('./base.js').then(b => b.tell('take ' + what, data))
/** Puts the clipboard down. `how`: 'over' the selection (in it), 'instead' of it, or where the pointer is. */
export async function paste(from = clip, how, at) {
  if (!from) return
  const here = from.path === S.path, [x, y, w, h] = room(), middle = toCanvas(x + w / 2, y + h / 2)
  if (from.frames) {
    const [l, t, r, b] = around(from.frames.flatMap(({ values: v }) => [[v.x, v.y], [v.x + v.w, v.y + v.h]])), seen = from.frames.some(({ values: v }) => S.frames.some(f => f.x === v.x && f.y === v.y && f.w === v.w))
    const [dx, dy] = at ? [at[0] - l, at[1] - t] : seen || !here ? (() => { const right = S.frames.length ? Math.max(...S.frames.filter(f => f.y < b && f.y + f.h > t).map(f => f.x + f.w), l) : 0; return here ? [right + 40 - l, 0] : [middle[0] - (l + r) / 2, middle[1] - (t + b) / 2] })() : [0, 0]
    const more = await wants(from), made = await edit(...from.frames.map(({ values: v, html }) => ['frame', S.page.id, { ...v, x: Math.round(v.x + dx), y: Math.round(v.y + dy) }, html]), ...more)
    return pick(made.slice(0, from.frames.length).map(id => ({ f: S.frames.find(f => f.id === id), id: null })))
  }
  const target = layers()[0], f = target?.f ?? wholeFrames().find(f => !f.loose), things = [], news = []
  if (!f) {
    // On the empty canvas every layer gets a frame of its own.
    for (const o of from.layers) {
      const w = o.w ?? 300, h = o.h ?? 200, [cx, cy] = at ?? middle
      things.push(['frame', S.page.id, { name: o.tag ?? words.frame, loose: !o.foreign, x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w: round(w), h: round(h) }, o.foreign ? BLANK : LOOSE])
      const frame = things.length - 1
      things.push(['add', `=${frame}#body`, null, o.html])
      if (!o.foreign) things.push(['set', '=' + (frame + 1), { $position: 'absolute', $left: '0', $top: '0', $width: '100%', $height: '100%', $margin: '0' }], ...o.css ? [['add', '=' + (frame + 1), 0, `<style data-o-carried>${o.css}</style>`]] : [])
      news.push(frame)
    }
    const made = await edit(...things, ...await wants(from))
    return pick(news.map(n => ({ f: S.frames.find(f => f.id === made[n]), id: null })))
  }
  const i = target && info(target), { of } = await tree(f), holds = i && !i.text && !i.svg && !/^(img|input|br|hr)$/.test(i.tag)
  const same = target && from.layers.some(o => o.id === target.id), box = target && (how === 'over' || holds && !same) ? target.id : target ? home(target) : body(f)
  const spot = target && box !== target.id ? of.get(target.id) : null, next = how === 'instead' ? target.id : spot?.row[spot.at + 1]?.id ?? null
  from.layers.forEach((o, n) => {
    const mine = here && of.has(o.id)
    things.push(mine ? ['copy', o.id, box, null] : ['add', box, null, o.html])
    const one = '=' + (things.length - 1)
    news.push(things.length - 1)
    if (next) things.push(['before', one, box, next])
    if (!mine && o.css) things.push(['add', one, 0, `<style data-o-carried>${o.css}</style>`])
    if (how === 'instead' && i.placed) things.push(['set', one, { $position: 'absolute', $left: px(i.left), $top: px(i.top) }])
    else if (o.placed && o.rect) { const [a, b] = at && f ? into(f, at) : [o.rect[0] + (mine ? 10 : 0), o.rect[1] + (mine ? 10 : 0)]; things.push(['set', one, { $left: px(Math.min(a, f.w - 10)), $top: px(Math.min(b, f.h - 10)) }]) }
  })
  if (how === 'instead') things.push(['bin', target.id])
  const made = await edit(...things, ...await wants(from))
  return again(f, news.map(n => made[n]))
}

/* ---- grouping and layout ---- */

export async function group(kind = 'group') {
  if (wholeFrames().length) {
    const list = wholeFrames().filter(f => f.loose)
    // Frames do not go into a frame; what lies loose does.
    if (!list.length) return
    if (kind === 'frame') return asOne(async () => { const [l, t, r, b] = around(list.flatMap(f => [[f.x, f.y], [f.x + f.w, f.y + f.h]])); return joinInto(await newFrame({ x: l, y: t, w: r - l, h: b - t }), list) })
    const [l, t, r, b] = around(list.flatMap(f => [[f.x, f.y], [f.x + f.w, f.y + f.h]])), things = [['frame', S.page.id, { name: 'Group', loose: true, x: l, y: t, w: r - l, h: b - t }, LOOSE], ['add', '=0#body', null, '<div data-o-draw="group" data-o-group="1" data-o-name="Group" style="position:absolute;left:0;top:0;width:100%;height:100%"></div>']]
    for (const f of list) { const [first] = await talk(f, 'inside', [-1e5, -1e5, 2e5, 2e5]) ?? []; if (first) things.push(['move', first.id, '=1', null], ['set', first.id, { $left: px(f.x - l), $top: px(f.y - t), $width: px(f.w), $height: first.draw === 'text' ? null : px(f.h), ...f.r ? { $rotate: f.r + 'deg' } : {} }], ['bin', f.id]) }
    const made = await edit(...things)
    return pick({ f: S.frames.find(f => f.id === made[0]), id: null })
  }
  const all = await ordered()
  if (!all.length) return
  const f = all[0].f, parent = home(all[0]), is = all.map(info), mark = kind === 'frame' ? 'data-o-draw="frame" data-o-name="Frame"' : 'data-o-draw="group" data-o-group="1" data-o-name="Group"'
  if (is.every(i => i.placed)) {
    const [l, t, r, b] = around(is.flatMap(i => i.quad)), base = [is[0].left - is[0].rect[0], is[0].top - is[0].rect[1]]
    const things = [['add', parent, null, `<div ${mark} style="position:absolute;left:${px(l + base[0])};top:${px(t + base[1])};width:${px(r - l)};height:${px(b - t)}"></div>`], ['before', '=0', parent, all.at(-1).id]]
    all.forEach((p, n) => things.push(['move', p.id, '=0', null], ['set', p.id, { $left: px(is[n].left - l - base[0]), $top: px(is[n].top - t - base[1]) }]))
    return again(f, [(await edit(...things))[0]])
  }
  const things = [['add', parent, null, `<div ${mark}></div>`], ['before', '=0', parent, all[0].id], ...all.map(p => ['move', p.id, '=0', null])]
  if (is[0].parent.display.includes('flex')) things.push(['set', '=0', { $display: 'flex', '$flex-direction': is[0].parent.row ? 'row' : 'column', $gap: 'inherit' }])
  return again(f, [(await edit(...things))[0]])
}
async function joinInto(f, loose) {
  const things = []
  for (const one of loose) { const [first] = await talk(one, 'inside', [-1e5, -1e5, 2e5, 2e5]) ?? []; if (first) things.push(['move', first.id, body(f), null], ['set', first.id, { $left: px(one.x - f.x), $top: px(one.y - f.y), $width: px(one.w), $height: first.draw === 'text' ? null : px(one.h), ...one.r ? { $rotate: one.r + 'deg' } : {} }], ['bin', one.id]) }
  if (things.length) await edit(...things)
}
export async function ungroup() {
  const loose = wholeFrames().filter(f => f.loose)
  if (loose.length) {
    const things = [], n = []
    for (const f of loose) {
      const top = (await tree(f)).all[0]
      if (!top?.kids.length || !top.group) continue
      const is = await talk(f, 'info', top.kids.map(k => k.id))
      is.forEach((i, k) => { n.push(things.length); things.push(['frame', S.page.id, { name: top.kids[k].name ?? i.tag, loose: true, x: round(f.x + i.rect[0]), y: round(f.y + i.rect[1]), w: round(i.w), h: round(i.h) }, LOOSE], ['move', i.id, `=${things.length}#body`, null], ['set', i.id, { $left: '0', $top: '0', $width: '100%', $height: i.draw === 'text' ? null : '100%' }]) })
      things.push(['bin', f.id])
    }
    const made = await edit(...things)
    return pick(n.map(i => ({ f: S.frames.find(f => f.id === made[i]), id: null })))
  }
  const all = await ordered(), things = [], out = []
  if (!all.length) return
  const { of } = await tree(all[0].f)
  for (const p of all) {
    const g = of.get(p.id), i = info(p), kids = g?.one.kids ?? [], is = await talk(p.f, 'info', kids.map(k => k.id))
    if (!kids.length) continue
    kids.forEach((k, n) => { things.push(['before', k.id, home(p), p.id]); out.push(k.id); if (is[n].placed) things.push(['set', k.id, i.placed ? { $left: px(is[n].left + i.left), $top: px(is[n].top + i.top) } : { $left: px(is[n].left), $top: px(is[n].top) }]) })
    things.push(['bin', p.id])
  }
  await edit(...things)
  return again(all[0].f, out)
}
export async function autoLayout(on_) {
  let [p] = layers()
  const loose = p ? [] : wholeFrames().filter(f => f.loose)
  if (!p && !loose.length) return
  if (on_ && layers().length > 1) return asOne(async () => { await group(); return autoLayout(true) })
  if (loose.length > 1 || loose.length && !(await inner(loose[0]))?.group) return on_ ? asOne(async () => { await group(); return autoLayout(true) }) : undefined
  if (!p) return asOne(async () => {
    // A loose group: its frame is as large as what is in it.
    const f = loose[0], one = await inner(f)
    await laid(on_, { f, id: one.id })
    const i = (await talk(f, 'info', [one.id]))[0]
    if (on_) await edit(['set', f.id, { w: Math.ceil(i.w), h: Math.ceil(i.h) }])
  })
  return laid(on_, p)
}
async function laid(on_, p) {
  const kids = (await tree(p.f)).of.get(p.id)?.one.kids ?? [], is = (await talk(p.f, 'info', kids.map(k => k.id))).filter(Boolean), i = info(p) ?? (await talk(p.f, 'info', [p.id]))[0]
  if (on_) {
    const spread = k => { const all = is.map(i => i.rect[k] + i.rect[k + 2] / 2); return Math.max(...all) - Math.min(...all) }, across = is.length < 2 || spread(0) >= spread(1), k = across ? 0 : 1
    const sorted = [...is].sort((a, b) => a.rect[k] - b.rect[k]), gaps = sorted.slice(1).map((b, n) => b.rect[k] - sorted[n].rect[k] - sorted[n].rect[k + 2]), gap = gaps.length ? Math.max(0, Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length)) : 10
    const pad = is.length ? [Math.min(...is.map(i => i.rect[1])) - i.rect[1], i.rect[0] + i.rect[2] - Math.max(...is.map(i => i.rect[0] + i.rect[2])), i.rect[1] + i.rect[3] - Math.max(...is.map(i => i.rect[1] + i.rect[3])), Math.min(...is.map(i => i.rect[0])) - i.rect[0]].map(v => px(Math.max(0, v))) : ['0px']
    const other = k ? 0 : 1, line = is.map(i => i.rect[other] + i.rect[other + 2] / 2), centred = Math.max(...line, 0) - Math.min(...line, 0) < 2
    await edit(['set', p.id, { $display: 'flex', '$flex-direction': across ? 'row' : 'column', $gap: gap + 'px', '$align-items': centred ? 'center' : 'flex-start', $padding: pad.join(' '), '$box-sizing': 'border-box', $width: 'max-content', $height: 'max-content' }],
      ...sorted.flatMap(i => [['before', i.id, p.id, null], ['set', i.id, { $position: 'relative', $left: null, $top: null, '$flex-shrink': '0', ...i.draw && i.draw !== 'text' ? { $width: px(i.w - i.extra[0]), $height: px(i.h - i.extra[1]) } : {} }]]))
  } else await edit(['set', p.id, { $display: 'block', '$flex-direction': null, $gap: null, '$align-items': null, '$justify-content': null, '$flex-wrap': null, $padding: null, $width: px(i.w), $height: px(i.h), ...i.placed ? {} : { $position: 'relative' } }],
    ...is.map(k => ['set', k.id, { $position: 'absolute', $left: px(k.rect[0] - i.rect[0]), $top: px(k.rect[1] - i.rect[1]), $width: px(k.w - k.extra[0]), $height: k.draw === 'text' ? null : px(k.h - k.extra[1]), $margin: '0' }]))
  measure()
}

/* ---- order, mirror, turn, hide, lock ---- */

export async function order(how) {
  const fs = wholeFrames()
  if (fs.length) {
    const rest = S.frames.filter(f => !fs.includes(f)), mine = S.frames.filter(f => fs.includes(f))
    if (how === 'front') return edit(...mine.map(f => ['before', f.id, S.page.id, null]))
    if (how === 'back') return edit(...mine.map(f => ['before', f.id, S.page.id, rest[0]?.id ?? null]))
    const list = how === 'forward' ? [...mine].reverse() : mine
    return edit(...list.flatMap(f => { const i = S.frames.indexOf(f), other = S.frames[i + (how === 'forward' ? 2 : -1)]; return how === 'backward' && !other ? [] : [['before', f.id, S.page.id, other?.id ?? null]] }))
  }
  const all = await ordered()
  if (!all.length) return
  const { of } = await tree(all[0].f), things = []
  for (const p of how === 'forward' || how === 'back' ? [...all].reverse() : all) {
    const { row, at } = of.get(p.id) ?? {}
    if (!row) continue
    const other = { front: null, back: row[0], forward: row[at + 2], backward: row[at - 1] }[how]
    if (how === 'backward' && !other || how === 'back' && at === 0) continue
    things.push(['before', p.id, home(p), other?.id ?? null])
  }
  return edit(...things)
}
const styled = async (name, change) => {
  const all = layers()
  if (!all.length) return
  const now = await talk(all[0].f, 'read', { ids: all.map(p => p.id), props: [name] })
  return edit(...all.map((p, i) => ['set', p.id, { ['$' + name]: change(now[i].look[name], now[i]) }]))
}
// A loose shape is turned and mirrored in its frame; a frame itself only turned.
const inner = async f => (await tree(f)).all[0]
export const mirror = across => asOne(async () => {
  const flip = s => { const [x, y] = s === 'none' ? [1, 1] : s.split(' ').map(Number), n = [across ? -x : x, across ? (y ?? x) : -(y ?? x)]; return n.every(v => v === 1) ? null : n.join(' ') }
  for (const f of wholeFrames().filter(f => f.loose)) { const one = await inner(f), [now] = await talk(f, 'read', { ids: [one.id], props: ['scale'] }); await edit(['set', one.id, { $scale: flip(now.look.scale) }]) }
  if (layers().length) return styled('scale', flip)
})
const turned = (r, by) => { const n = ((r + by + 180) % 360 + 360) % 360 - 180; return n || null }
export async function turn(by) {
  if (wholeFrames().length) return edit(...wholeFrames().map(f => ['set', f.id, { r: turned(f.r ?? 0, by) }]))
  return styled('rotate', s => { const n = turned(parseFloat(s) || 0, by); return n ? n + 'deg' : null })
}
/** Hides or shows, locks or unlocks: all the same way as the first. */
export async function mark(what) {
  const marked = await Promise.all(S.picked.map(async p => p.id ? what === 'locked' ? info(p)?.locked : (await tree(p.f)).of.get(p.id)?.one.hidden : p.f[what])), on_ = !marked.every(Boolean)
  const things = S.picked.map(p => p.id ? ['set', p.id, { ['@data-o-' + what]: on_ ? '1' : null }] : ['set', p.f.id, { [what]: on_ || null }])
  if (what === 'hidden') S.picked = []
  return edit(...things)
}
export async function alone() {
  const all = await ordered()
  if (!all.length) { const mine = wholeFrames(), off = S.frames.some(f => !mine.includes(f) && !f.hidden); return edit(...S.frames.filter(f => !mine.includes(f)).map(f => ['set', f.id, { hidden: off || null }])) }
  const { of } = await tree(all[0].f), row = of.get(all[0].id)?.row.filter(o => !all.some(p => p.id === o.id)) ?? [], off = row.some(o => !o.hidden)
  return edit(...row.map(o => ['set', o.id, { '@data-o-hidden': off ? '1' : null }]))
}

/* ---- the look of one on others ---- */

const LOOK = ['background-color', 'background-image', 'background-size', 'background-position', 'background-repeat', 'color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-align', 'text-transform', 'text-decoration-line', 'border-top', 'border-right', 'border-bottom', 'border-left', 'border-radius', 'box-shadow', 'filter', 'backdrop-filter', 'opacity', 'padding', 'fill', 'stroke', 'stroke-width']
let worn = null
export async function copyLook() {
  const [p] = layers().length ? layers() : wholeFrames().filter(f => f.loose).map(f => ({ f })), id = p?.id ?? (p && (await inner(p.f)).id)
  if (id) worn = (await talk(p.f, 'read', { ids: [id], props: LOOK }))[0].look
}
export async function wearLook() {
  if (!worn) return
  const things = layers().map(p => p.id)
  for (const f of wholeFrames().filter(f => f.loose)) things.push((await inner(f)).id)
  return edit(...things.map(id => ['set', id, Object.fromEntries(Object.entries(worn).map(([k, v]) => ['$' + k, v]))]))
}

/* ---- lining up ---- */

/** What can be placed: every one with its upright box, and how to say a new place for it. */
function boxes() {
  return S.picked.filter(p => !p.f.locked && !info(p)?.locked).map(p => {
    const i = info(p), [l, t, r, b] = i ? around(i.quad) : around(quadOf(p))
    if (i && !i.placed) return null
    return { l, t, w: r - l, h: b - t, put: (x, y) => i ? ['set', p.id, { $left: px(i.left + x - l), $top: px(i.top + y - t) }] : ['set', p.f.id, { x: round(p.f.x + x - l), y: round(p.f.y + y - t) }] }
  }).filter(Boolean)
}
export function align(side) {
  const all = boxes()
  if (!all.length) return layers().length && alignFlow(side)
  let l = Math.min(...all.map(b => b.l)), t = Math.min(...all.map(b => b.t)), r = Math.max(...all.map(b => b.l + b.w)), b = Math.max(...all.map(b => b.t + b.h))
  if (all.length === 1) {
    if (!layers().length) return
    const [x, y, w, h] = info(layers()[0]).parent.body ? [0, 0, layers()[0].f.w, layers()[0].f.h] : info(layers()[0]).parent.rect;
    [l, t, r, b] = [x, y, x + w, y + h]
  }
  return edit(...all.map(o => o.put(...{ left: [l, o.t], center: [(l + r - o.w) / 2, o.t], right: [r - o.w, o.t], top: [o.l, t], middle: [o.l, (t + b - o.h) / 2], bottom: [o.l, b - o.h] }[side])))
}
// In a row or column a layer is lined up by its layout.
function alignFlow(side) {
  const cross = { left: 'flex-start', center: 'center', right: 'flex-end', top: 'flex-start', middle: 'center', bottom: 'flex-end' }[side], flat = ['left', 'center', 'right'].includes(side)
  return edit(...layers().map(p => {
    const { parent } = info(p), column = parent.display.includes('flex') && !parent.row
    if (parent.display.includes('grid')) return ['set', p.id, { [flat ? '$justify-self' : '$align-self']: cross.replace('flex-', '') }]
    if (parent.display.includes('flex')) return flat === column ? ['set', p.id, { '$align-self': cross }] : ['set', p.id, flat ? { '$margin-left': side === 'left' ? null : 'auto', '$margin-right': side === 'right' ? null : side === 'center' ? 'auto' : null } : { '$margin-top': side === 'top' ? null : 'auto', '$margin-bottom': side === 'middle' ? 'auto' : null }]
    return ['set', p.id, flat ? { $display: 'block', $width: info(p).inline ? null : 'fit-content', '$margin-left': side === 'left' ? null : 'auto', '$margin-right': side === 'center' ? 'auto' : null } : {}]
  }))
}
/** Equal space between them ('gap'), or equal steps from edge to edge or middle to middle. */
export function spread(axis, by = 'gap') {
  const all = boxes(), [k, s] = axis === 'x' ? ['l', 'w'] : ['t', 'h']
  if (all.length < 3) return
  const point = o => by === 'gap' || by === 'start' ? o[k] : by === 'middle' ? o[k] + o[s] / 2 : o[k] + o[s]
  all.sort((a, b) => point(a) - point(b))
  const first = all[0], last = all.at(-1), room_ = last[k] + last[s] - first[k] - all.reduce((n, o) => n + o[s], 0)
  let at = first[k]
  return edit(...all.map((o, i) => {
    let v = at
    if (by !== 'gap') { v = point(first) + (point(last) - point(first)) * i / (all.length - 1); v = by === 'start' ? v : by === 'middle' ? v - o[s] / 2 : v - o[s] }
    at += o[s] + room_ / (all.length - 1)
    return o.put(...axis === 'x' ? [round(v), o.t] : [o.l, round(v)])
  }))
}
export function pack(axis) {
  const all = boxes(), [k, s] = axis === 'x' ? ['l', 'w'] : ['t', 'h']
  all.sort((a, b) => a[k] - b[k])
  let at = all[0]?.[k]
  return edit(...all.map(o => { const v = at; at += o[s]; return o.put(...axis === 'x' ? [v, o.t] : [o.l, v]) }))
}
export function tidy() {
  const all = boxes().map(o => ({ ...o, x: o.l, y: o.t }))
  if (all.length < 2) return
  const list = inOrder(all), l = Math.min(...all.map(o => o.x)), t = Math.min(...all.map(o => o.y)), rows = []
  for (const o of list) { const row = rows.at(-1); row && o.y < row[0].y + row[0].h / 2 ? row.push(o) : rows.push([o]) }
  const gaps = rows.flatMap(r => r.slice(1).map((o, i) => o.x - r[i].x - r[i].w)).filter(g => g > 0).sort((a, b) => a - b), gap = Math.round(gaps[gaps.length >> 1] ?? 40)
  let y = t
  return edit(...rows.flatMap(row => { let x = l; const at = y; y += Math.max(...row.map(o => o.h)) + gap; return row.map(o => { const p = o.put(round(x), round(at)); x += o.w + gap; return p }) }))
}
// A size that follows from what is in it stays that way.
export const roundAll = async () => edit(...await Promise.all(S.picked.map(async p => { const i = info(p), own = i && (await talk(p.f, 'read', { ids: [p.id], props: [] }))[0].own, fixed = k => /^[\d.]+px$/.test(own?.[k] ?? ''); return i ? ['set', p.id, { ...i.placed ? { $left: Math.round(i.left) + 'px', $top: Math.round(i.top) + 'px' } : {}, ...fixed('width') ? { $width: Math.round(i.w - i.extra[0]) + 'px' } : {}, ...fixed('height') ? { $height: Math.round(i.h - i.extra[1]) + 'px' } : {} }] : ['set', p.f.id, { x: Math.round(p.f.x), y: Math.round(p.f.y), w: Math.round(p.f.w), h: Math.round(p.f.h) }] })))
let nudged = null
/** The arrow keys. Many presses after each other are one step to undo. */
export function nudge(dx, dy) {
  if (!S.picked.length || S.picked.some(p => p.f.locked || info(p)?.locked)) return
  const flow = layers().filter(p => !info(p)?.placed)
  if (flow.length) return order_(dx + dy > 0 ? 1 : -1)
  // What moves is what was selected at the first press, whatever is selected when it is written down.
  nudged ??= { x: 0, y: 0, list: S.picked.map(p => { const i = info(p); return { p, from: i && [i.left, i.top] } }) }
  S.nudging = true
  nudged.x += dx; nudged.y += dy
  if (layers().length) talk(layers()[0].f, 'look', Object.fromEntries(nudged.list.map(({ p, from }) => [p.id, { left: px(from[0] + nudged.x), top: px(from[1] + nudged.y), transition: 'none' }]))).then(all => all?.forEach(i => i && infos.set(i.id, i))).then(() => import('./pick.js').then(m => m.draw()))
  else import('./view.js').then(v => { for (const f of wholeFrames()) { f.x += dx; f.y += dy; v.place(f) } import('./pick.js').then(m => m.draw()) })
  clearTimeout(nudged.wait)
  nudged.wait = setTimeout(nudgeDone, 400)
}
export async function nudgeDone() {
  if (!nudged) return
  clearTimeout(nudged.wait)
  const { x, y, list } = nudged
  nudged = null; S.nudging = false
  await edit(...list.map(({ p, from }) => from ? ['set', p.id, { $left: px(from[0] + x), $top: px(from[1] + y) }] : ['set', p.f.id, { x: p.f.x, y: p.f.y }]))
}
on('delete', () => remove())
const order_ = step => order(step > 0 ? 'forward' : 'backward')

/* ---- selecting ---- */

export async function selectAll() {
  const p = layers()[0]
  if (p) { const { of, all } = await tree(p.f); return pick((of.get(p.id)?.row ?? all).filter(o => !o.locked && !o.hidden).map(o => ({ f: p.f, id: o.id }))) }
  if (wholeFrames().length === 1 && !wholeFrames()[0].loose) { const f = wholeFrames()[0], { all } = await tree(f); if (all.length) return pick(all.filter(o => !o.locked && !o.hidden).map(o => ({ f, id: o.id }))) }
  pick(S.frames.filter(f => !f.hidden && !f.locked).map(f => ({ f, id: null })))
}
export async function selectRest() {
  const p = layers()[0], is = id => S.picked.some(q => (q.id ?? q.f.id) === id)
  if (!p) return pick(S.frames.filter(f => !is(f.id) && !f.hidden && !f.locked).map(f => ({ f, id: null })))
  pick((await tree(p.f)).of.get(p.id).row.filter(o => !is(o.id) && !o.locked && !o.hidden).map(o => ({ f: p.f, id: o.id })))
}
export async function selectSame() {
  const p = layers()[0]
  if (!p) return
  const props = LOOK.filter(k => !['padding'].includes(k)), { of } = await tree(p.f), ids = [...of.keys()], all = await talk(p.f, 'read', { ids, props }), mine = all[ids.indexOf(p.id)]
  pick(ids.filter((id, i) => all[i] && all[i].tag === mine.tag && props.every(k => all[i].look[k] === mine.look[k])).map(id => ({ f: p.f, id })))
}
/** Walks through the tree: into, up, next, previous. */
export async function walk(how) {
  const p = S.picked[0]
  if (!p) return S.frames.length && pick({ f: inOrder()[0], id: null })
  const { all, of } = await tree(p.f), me = p.id && of.get(p.id)
  if (how === 'in') { const kid = (me ? me.one.kids : all)[0]; return kid && pick({ f: p.f, id: kid.id }) }
  if (how === 'up') return p.id && pick({ f: p.f, id: me?.parent?.id ?? null })
  const step = how === 'next' ? 1 : -1
  if (!p.id) { const list = inOrder(), i = list.indexOf(p.f); return pick({ f: list[(i + step + list.length) % list.length], id: null }) }
  if (me) pick({ f: p.f, id: me.row[(me.at + step + me.row.length) % me.row.length].id })
}

/* ---- text ---- */

/** Bold and the like: on the selected words while typing, else on the whole layer. */
export async function textStyle(what) {
  if (S.typing) return talk(S.typing.f, 'format', { what })
  const [prop, a, b] = { bold: ['font-weight', '700', '400'], italic: ['font-style', 'italic', 'normal'], underline: ['text-decoration-line', 'underline', 'none'], strikeThrough: ['text-decoration-line', 'line-through', 'none'] }[what] ?? []
  const ids = await textIds()
  if (!prop) return edit(...await Promise.all(ids.map(async ({ f, id }) => ['fill', id, await listed(f, id, what)])))
  if (!ids.length) return
  const now = await talk(ids[0].f, 'read', { ids: ids.filter(p => p.f === ids[0].f).map(p => p.id), props: [prop] }), on_ = now.every(n => prop === 'font-weight' ? +n.look[prop] >= 600 : n.look[prop].includes(a))
  // Under and through can both be there.
  if (/line/.test(prop)) { const each = await Promise.all(ids.map(p => talk(p.f, 'read', { ids: [p.id], props: [prop] }).then(r => r[0].look[prop].split(' ').filter(v => v !== 'none' && v !== a)))); return edit(...ids.map((p, i) => ['set', p.id, { ['$' + prop]: [...each[i], ...on_ ? [] : [a]].join(' ') || b }])) }
  return edit(...ids.map(p => ['set', p.id, { ['$' + prop]: on_ ? b : a }]))
}
export const textIds = async () => [...layers(), ...await Promise.all(wholeFrames().filter(f => f.loose).map(async f => ({ f, id: (await inner(f))?.id })))].filter(p => p.id)
async function listed(f, id, what) {
  const html = await ask('html', { c: S.c, id, source: true }), t = document.createElement('template')
  t.innerHTML = html
  const el = t.content.firstElementChild, tag = what === 'insertOrderedList' ? 'ol' : 'ul', now = el.querySelector(':scope > ul,:scope > ol')
  if (now?.localName === tag) return [...now.children].map(li => li.innerHTML).join('<br>')
  if (now) return `<${tag}>${now.innerHTML}</${tag}>`
  return `<${tag}>${el.innerHTML.split(/<br\/?>/).map(l => `<li>${l}</li>`).join('')}</${tag}>`
}
export async function setText(prop, value) {
  if (S.typing && prop !== 'text-align') return talk(S.typing.f, 'format', { what: 'style', value: [prop, value] })
  if (S.typing) { const { f, id } = S.typing; await stopTyping(); await edit(['set', id, { ['$' + prop]: value }]); return }
  const ids = await textIds()
  return edit(...ids.map(p => ['set', p.id, { ['$' + prop]: value }]))
}
export async function textSize(step) {
  const ids = S.typing ? [S.typing] : await textIds()
  if (!ids.length) return
  if (S.typing) return setText('font-size', Math.max(1, Math.round((S.typing.now?.size ?? 16) + step)) + 'px')
  const now = await talk(ids[0].f, 'read', { ids: ids.map(p => p.id), props: ['font-size'] })
  return edit(...ids.map((p, i) => ['set', p.id, { '$font-size': Math.max(1, Math.round(parseFloat(now[i]?.look['font-size']) + step)) + 'px' }]))
}
export { back, spin, outof, pointer }
