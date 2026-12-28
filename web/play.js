// Linking screens: what happens when somebody clicks a layer. The links stand on the layers themselves; here they show as lines.
import { S, ask, button, edit, el, notice, on, round } from './base.js'
import { frameAt, outof, talk, toCanvas, toScreen } from './view.js'
import { draw, info, layerAt, marks, pick } from './pick.js'
import { drag } from './hands.js'
import { addSection, section } from './design.js'
import { choice, line, number, toggle } from './fields.js'
import { body } from './edits.js'

let links = [], spots = new Map
export const all = () => links
async function load() {
  links = await ask('links', { c: S.c })
  const mine = links.filter(l => l.page === S.page?.id), by = Map.groupBy(mine, l => l.frame)
  spots = new Map((await Promise.all([...by].map(async ([frame, list]) => {
    const f = S.frames.find(f => f.id === frame)
    if (!f?.el.isConnected) return []
    const infos = await talk(f, 'info', list.filter(l => !l.body).map(l => l.id)) ?? []
    let n = 0
    return list.map(l => { const i = l.body ? { rect: [0, 0, f.w, f.h] } : infos[n++]; return [l.id, i && { f, rect: i.rect }] })
  }))).flat().filter(e => e[1]))
  draw()
}
let soon
const again = () => { if (S.mode !== 'proto') return; clearTimeout(soon); soon = setTimeout(load, 60) }
on('mode', m => { if (m === 'proto') load(); else { links = []; pull = null; draw() } })
on('touched', again); on('page', again); on('loaded', again)

/* ---- the lines ---- */

let pull = null
const curve = ([x, y], [X, Y], cls) => { const far = Math.max(40, Math.abs(X - x) / 2); return `<path class="${cls}" d="M${round(x, 10)} ${round(y, 10)}C${round(x + far, 10)} ${round(y, 10)} ${round(X - far, 10)} ${round(Y, 10)} ${round(X, 10)} ${round(Y, 10)}"/><path class="${cls} tip" d="M${round(X - 7, 10)} ${round(Y - 5, 10)}l7 5l-7 5"/>` }
marks.more.push(() => {
  if (S.mode !== 'proto') return ''
  const out = [], picked = new Set(S.picked.map(p => p.id ?? p.f.id))
  for (const l of links) {
    const s = spots.get(l.id)
    if (!s) continue
    const [x, y, w, h] = s.rect, from = toScreen(outof(s.f, [x + w, y + h / 2]))
    if (!l.body) out.push(`<rect class="spot" x="${toScreen(outof(s.f, [x, y]))[0]}" y="${toScreen(outof(s.f, [x, y]))[1]}" width="${w * camz()}" height="${h * camz()}" rx="3"/>`)
    for (const g of l.list) { const to = S.frames.find(f => f.id === g.to); if (to && to !== s.f) out.push(curve(from, toScreen(outof(to, [0, Math.min(to.h / 2, 200)])), 'flow' + (picked.has(l.id) || picked.has(l.frame) ? ' on' : ''))) }
  }
  const start = S.frames.find(f => f.id === S.page.start); if (start) { const [x, y] = toScreen([start.x, start.y]); out.push(`<g class="start" transform="translate(${x - 30},${y})"><circle r="11" cx="11" cy="11"/><path d="M8 6l8 5l-8 5z"/></g>`) }
  const one = S.picked.length === 1 && handle(); if (one && !pull) out.push(`<circle class="pull" cx="${one[0]}" cy="${one[1]}" r="7"/><path class="pull" d="M${one[0] - 3} ${one[1]}h6M${one[0]} ${one[1] - 3}v6"/>`)
  if (pull) out.push(curve(pull.from, pull.to, 'flow on'))
  return out.join('')
})
const camz = () => { const [a, b] = [toScreen([0, 0]), toScreen([1, 0])]; return b[0] - a[0] }
function handle() { const p = S.picked[0], i = info(p); if (p.id && !i) return null; const [x, y, w, h] = i?.rect ?? [0, 0, p.f.w, p.f.h]; return toScreen(outof(p.f, [x + w, y + h / 2])) }

// Where a page of paper is cut, and what is safe inside it.
marks.more.push(() => S.options.print ? S.frames.filter(f => f.paper && !f.hidden).map(f => [1, 2].map(n => `<polygon class="${n === 1 ? 'cut' : 'safe'}" points="${[[n, n, 0, 0], [-n, n, 1, 0], [-n, -n, 1, 1], [n, -n, 0, 1]].map(([x, y, w, h]) => toScreen(outof(f, [x * f.paper + w * f.w, y * f.paper + h * f.h])).join()).join(' ')}"/>`).join('')).join('') : '')

/* ---- making one ---- */

const target = p => p.id ?? body(p.f)
const listOf = async p => { const id = p.id, l = links.find(l => id ? l.id === id : l.frame === p.f.id && l.body); return l ? structuredClone(l.list) : [] }
const save = (p, list) => edit(['set', target(p), { '@data-o-go': list.length ? JSON.stringify(list) : null }]).then(load)
on('proto press', async e => {
  const grip = S.picked.length === 1 && handle(), by = grip && Math.hypot(grip[0] - e.clientX, grip[1] - e.clientY) < 12, hit = by ? null : await layerAt(e.clientX, e.clientY, { deeper: e.metaKey || e.ctrlKey })
  if (!by) await pick(hit?.f ? { f: hit.f, id: hit.id } : [])
  const p = S.picked[0], from = p && handle()
  if (!p) return
  drag(e, {
    move(m) { const f = frameAt(toCanvas(m.clientX, m.clientY), f => !f.loose && f !== p.f); marks.hover = f ? { f, id: null } : null; pull = { from, to: [m.clientX, m.clientY], f }; draw() },
    async end(up, did) { const f = pull?.f; pull = null; marks.hover = null; draw(); if (did && f) { await save(p, [...await listOf(p), { on: 'click', do: 'go', to: f.id }]); notice(`A click goes to “${f.name}”.`) } },
  })
})
const WHEN = [['click', 'On a click'], ['hover', 'On hover'], ['press', 'While pressed'], ['after', 'After a time'], ['key', 'With a key']], DO = [['go', 'Go to a frame'], ['back', 'Go back'], ['scroll', 'Scroll to a layer'], ['url', 'Open a web link'], ['open', 'Open on top'], ['swap', 'Swap what is on top'], ['close', 'Close what is on top']]
const MOVE = [['', 'At once'], ['fade', 'Fade'], ['slide-left', 'Slide from the right'], ['slide-right', 'Slide from the left'], ['slide-up', 'Slide from below'], ['slide-down', 'Slide from above'], ['push-left', 'Push to the left'], ['push-right', 'Push to the right']], PLACES = ['top left', 'top center', 'top right', 'center left', 'center center', 'center right', 'bottom left', 'bottom center', 'bottom right']
async function panel(now) {
  if (S.mode !== 'proto') return []
  const p = now.list?.length === 1 ? now.list[0] : now.frame && !now.list?.length ? { f: now.frame, id: null } : null
  if (!p) return []
  await load()
  const list = await listOf(p), set = (i, v) => save(p, list.with(i, Object.fromEntries(Object.entries({ ...list[i], ...v }).filter(([, x]) => x !== undefined && x !== '')))), frames = S.pages.flatMap(q => q.frames.filter(f => !f.loose).map(f => [f.id, q === S.page ? f.name : `${q.name}: ${f.name}`])), names = p.f.el.isConnected ? (await (await import('./edits.js')).tree(p.f)).of.values().map(({ one: o, parent }) => [o.id, (parent ? '· ' : '') + (o.name ?? o.class ?? o.text ?? o.tag)]) : []
  const words = (v, hint, put) => el('label.field', {}, el('input', { value: v ?? '', placeholder: hint, ariaLabel: hint, spellcheck: false, onkeydown: e => { e.stopPropagation(); if (e.key === 'Enter') e.target.blur() }, onchange: e => put(e.target.value.trim()) }))
  return section('Interactions', button('plus', 'New interaction', () => save(p, [...list, { on: 'click', do: 'go', to: frames.find(([id]) => id !== p.f.id)?.[0] }])), list.length ? null : el('p.note', {}, p.id ? 'Drag from the round handle to a frame, or press +.' : 'What happens in this frame after a time, or with a key.'),
    list.map((g, i) => el('div.go', {}, line('When', choice(g.on ?? 'click', WHEN, v => set(i, { on: v })), button('minus', 'Remove', () => save(p, list.filter((_, n) => n !== i)))),
      g.on === 'after' ? line('', number('restart', 'Wait', g.wait ?? 1000, (v, done) => done && set(i, { wait: v }), { unit: 'ms', min: 0, max: 60000, step: 100 })) : null, g.on === 'key' ? line('Key', el('label.field', {}, el('input', { value: g.key ?? '', placeholder: 'Press it', ariaLabel: 'Key', onkeydown: e => { e.preventDefault(); e.stopPropagation(); set(i, { key: e.key }) } }))) : null,
      line('Do', choice(g.do ?? 'go', DO, v => set(i, { do: v, to: ['go', 'open', 'swap'].includes(v) ? frames.find(([id]) => id === g.to)?.[0] ?? frames[0]?.[0] : undefined }))),
      ['go', 'open', 'swap'].includes(g.do ?? 'go') ? line('To', choice(g.to ?? '', frames, v => set(i, { to: v }))) : g.do === 'scroll' ? line('To', choice(g.to ?? '', [['', 'Choose…'], ...names], v => set(i, { to: v }))) : g.do === 'url' ? line('To', words(g.to, 'https://…', v => set(i, { to: v && !/^[a-z]+:/.test(v) ? 'https://' + v : v }))) : null,
      ['go', 'back', 'open', 'swap'].includes(g.do ?? 'go') ? [line('Move', choice(g.move ?? '', MOVE, v => set(i, { move: v }))), g.move ? line('', number('restart', 'Time', g.ms ?? 300, (v, done) => done && set(i, { ms: v }), { unit: 'ms', min: 0, max: 5000, step: 50 })) : null] : null,
      ['open', 'swap'].includes(g.do) ? [line('Place', el('div.nine', {}, PLACES.map(v => el('button', { ariaLabel: v, ariaPressed: String((g.place ?? 'center center') === v), onclick: () => set(i, { place: v }) }, el('i'))))), line('Outside', toggle(g.outside !== false, v => set(i, { outside: v ? undefined : false }), 'A click outside closes it')), line('Dark', toggle(!!g.dark, v => set(i, { dark: v || undefined }), 'Dark behind it'))] : null)),
    p.id ? null : line('Start', toggle(S.page.start === p.f.id, v => edit(['set', S.page.id, { start: v ? p.f.id : null }]).then(load), 'The page starts here')))
}
addSection('layer', panel)
addSection('frame', panel)
on('play', () => { const f = S.picked[0]?.f; if (!S.frames.some(f => !f.loose && !f.hidden)) return notice('There is no frame to play.'); ask('play', { with: `c=${S.c}&from=${f && !f.loose ? f.id : S.page.start ?? S.frames.find(f => !f.loose && !f.hidden).id}` }) })
