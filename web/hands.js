// What the pointer does: select, move, resize, turn, draw, type. While something moves only the screen changes; letting go is one edit.
import { $, S, ask, edit, el, mac, notice, on, round, tell, typing, words } from './base.js'
import { cam, drawNow, frameAt, into, look, moving, outof, place, show, spin, talk, toCanvas, toScreen, zoomAt } from './view.js'
import { around, box, draw, gripAt, info, infos, layerAt, layers, marks, measure, pick, pickedBounds, quadOf, wholeFrames } from './pick.js'
import { startPath, penDown, penMove, penOver } from './path.js'
import { guideAt, guideDrag, guides } from './guides.js'
import { tree } from './edits.js'

const stage = $('stage')
export const BLANK = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0}body{min-height:100vh;background:#fff;font-family:Inter,system-ui,sans-serif}</style></head><body></body></html>'
export const LOOSE = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:transparent;font-family:Inter,system-ui,sans-serif}</style></head><body></body></html>'
const FILL = '#d9d9d9'

/* ---- standing in line with others ---- */

/** Where edges and middles of a box come near those of others: how far to move it, and the lines to show. Everything in one set of points. */
export function snap([l, t, r, b], others, lines, tolerance = 8 / cam.z, edges = [[l, (l + r) / 2, r], [t, (t + b) / 2, b]]) {
  const best = [null, null]
  const look = (axis, at, from, to) => { for (const e of edges[axis]) { const d = at - e; if (Math.abs(d) <= tolerance && (!best[axis] || Math.abs(d) < Math.abs(best[axis].d))) best[axis] = { d, at, from, to } } }
  for (const [a, c, e, g] of others) { for (const x of [a, (a + e) / 2, e]) look(0, x, c, g); for (const y of [c, (c + g) / 2, g]) look(1, y, a, e) }
  for (const g of lines) look(g.axis === 'v' ? 0 : 1, g.at, Infinity, -Infinity)
  const [x, y] = best, dx = x?.d ?? 0, dy = y?.d ?? 0, out = []
  if (x) out.push([x.at, Math.min(x.from, t + dy), x.at, Math.max(x.to, b + dy)])
  if (y) out.push([Math.min(y.from, l + dx), y.at, Math.max(y.to, r + dx), y.at])
  return { dx, dy, lines: out }
}
const others = not => S.frames.filter(f => !not.includes(f) && !f.hidden && !f.r).map(f => [f.x, f.y, f.x + f.w, f.y + f.h])
const free = e => e.ctrlKey // The key that switches standing in line off.

/* ---- one drag, from press to letting go ---- */

// A press can turn into another drag halfway (first it was a click, then it moves a layer): the new one takes the pointer over.
let active = null
const over_ = new WeakSet
export function drag(e, does, far = 3) {
  if (over_.has(e)) return
  if (active?.e === e) { active.does = does; active.on = true; return active.step(active.last) }
  const me = active = { e, does, on: false, last: e, step }
  stage.setPointerCapture(e.pointerId)
  function step(m) {
    me.last = m
    if (!me.on && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < far) return
    me.on = true
    me.does.move?.(m, m.clientX - e.clientX, m.clientY - e.clientY)
  }
  const again = k => { if (me.on && ['Shift', 'Alt', 'Control', 'Meta'].includes(k.key)) step({ clientX: me.last.clientX, clientY: me.last.clientY, shiftKey: k.shiftKey, altKey: k.altKey, ctrlKey: k.ctrlKey, metaKey: k.metaKey }) }
  const stop = up => {
    if (over_.has(e)) return
    over_.add(e)
    active = null
    stage.removeEventListener('pointermove', step)
    removeEventListener('keydown', key, true); removeEventListener('keyup', again, true)
    marks.lines = []; marks.box = null; marks.quiet = false; marks.extra = ''; stage.style.cursor = ''
    if (up.type === 'pointerup') me.does.end?.(up, me.on)
    else me.does.cancel?.()
    draw()
  }
  const key = k => { if (k.key === 'Escape') { k.stopPropagation(); stop(k) } else again(k) }
  stage.addEventListener('pointermove', step)
  stage.addEventListener('pointerup', stop, { once: true })
  stage.addEventListener('lostpointercapture', stop, { once: true })
  addEventListener('keydown', key, true); addEventListener('keyup', again, true)
}

/* ---- moving ---- */

function moveFrames(e, frames) {
  frames = frames.filter(f => !f.locked)
  if (!frames.length || S.fixed) return
  const from = frames.map(f => [f, f.x, f.y]), [l, t, r, b] = around(frames.flatMap(f => [[f.x, f.y], [f.x + f.w, f.y + f.h]])), near = others(frames)
  const put = (dx, dy) => { for (const [f, x, y] of from) { f.x = x + dx; f.y = y + dy; place(f) } }
  let d = [0, 0], over = null
  drag(e, {
    move(m, dx, dy) {
      dx /= cam.z; dy /= cam.z
      if (m.shiftKey) Math.abs(dx) > Math.abs(dy) ? dy = 0 : dx = 0
      const s = free(m) ? { dx: 0, dy: 0, lines: [] } : snap([l + dx, t + dy, r + dx, b + dy], near, guides())
      d = [Math.round(dx + s.dx), Math.round(dy + s.dy)]
      marks.lines = s.lines
      moving(true); put(...d)
      // A loose shape can go into a frame.
      over = frames.every(f => f.loose) ? frameAt(toCanvas(m.clientX, m.clientY), f => !f.loose && !frames.includes(f)) : null
      marks.extra = over ? outline(over) : ''
      draw()
    },
    async end(up, did) {
      if (!did) return
      if (over) return putInto(over, frames)
      if (!up.altKey) return edit(...frames.map(f => ['set', f.id, { x: f.x, y: f.y }]))
      put(0, 0)
      const made = await edit(...frames.flatMap((f, i) => [['copy', f.id, S.page.id, null], ['set', '=' + i * 2, { x: f.x + d[0], y: f.y + d[1], name: words.copy(f.name ?? '') }]]))
      pick(made.filter(Boolean).map(id => ({ f: S.frames.find(f => f.id === id), id: null })))
    },
    cancel() { put(0, 0) },
  })
}
const outline = f => `<polygon class="into" points="${[[0, 0], [f.w, 0], [f.w, f.h], [0, f.h]].map(c => toScreen(outof(f, c)).join()).join(' ')}"/>`
/** Loose shapes go into a frame: what is in them moves, their own frame goes. */
async function putInto(f, frames) {
  const things = [], ids = []
  for (const one of frames) {
    const [first] = await talk(one, 'inside', [-1e5, -1e5, 2e5, 2e5]) ?? []
    if (!first) continue
    ids.push(first.id)
    const at = into(f, [one.x + one.w / 2, one.y + one.h / 2])
    things.push(['move', first.id, f.id + '#body', null], ['set', first.id, { $position: 'absolute', $left: round(at[0] - one.w / 2) + 'px', $top: round(at[1] - one.h / 2) + 'px', $width: one.w + 'px', $height: first.draw === 'text' ? null : one.h + 'px', ...one.r ? { $rotate: round(one.r - (f.r ?? 0)) + 'deg' } : {} }], ['bin', one.id])
  }
  await edit(...things)
  pick(ids.map(id => ({ f, id })))
}

const px = v => round(v) + 'px'
/** What to do so that layers look the same in another frame: their rules go along, and what is still different is set on them. */
export async function takeLook(f, ids, target, box) {
  return Promise.all(ids.map(async id => {
    const c = await talk(f, 'carry', { id }), things = []
    if (!c) return { rect: [0, 0, 100, 100], things }
    if (c.css) things.push(['add', id, 0, `<style data-o-carried>${c.css}</style>`])
    if (target) { const own = await talk(target, 'settle', { html: await ask('html', { c: S.c, id }), css: c.css, looks: c.looks, into: box }); own?.forEach((o, i) => { if (c.ids[i] && Object.keys(o).length) things.push(['set', c.ids[i], o]) }) }
    return { ...c, things }
  }))
}
async function moveLayers(e, picked) {
  if (S.fixed) return
  const f = picked[0].f, ids = picked.map(p => p.id), all = ids.map(id => infos.get(id)).filter(Boolean)
  if (all.some(i => i.svg || i.locked)) return moveFrames(e, [f])
  const fixed = all.every(i => i.placed), turn = -(f.r ?? 0), [l, t, r, b] = around(all.flatMap(i => i.quad)), near = talk(f, 'beside', ids)
  let rects = [], d = [0, 0], where = null, target = f, last = null, doing = null
  near.then(r => rects = (r ?? []).map(([x, y, w, h]) => [x, y, x + w, y + h]).concat([[0, 0, f.w, f.h]]))
  const local = guides().map(g => ({ axis: g.axis, at: g.at - (g.axis === 'v' ? f.x : f.y) }))
  const tryOut = () => talk(target === f ? f : f, 'look', Object.fromEntries(all.map(i => [i.id, fixed
    ? { left: px(i.left + d[0]), top: px(i.top + d[1]), transition: 'none', ...target !== f ? { opacity: '.35' } : {} }
    : { translate: `${px(d[0])} ${px(d[1])}`, transition: 'none', opacity: '.5', 'pointer-events': 'none' }]))).then(now => now?.forEach(i => i && infos.set(i.id, i))).then(draw)
  // One question at a time, and always one more for the last place: an answer about an earlier one does not count.
  const catchUp = async () => {
    let at
    do {
      at = last
      const over = target
      if (!fixed && over || over && over !== f) {
        const [x, y] = into(over, at), found = await talk(over, 'drop', { x, y, skip: over === f ? ids : [] })
        if (over !== target) continue
        where = found
        if (where && !fixed) { const [lx, ly, w, h] = where.line; marks.lines = where.loose ? [] : [[...outof(over, [lx, ly]), ...outof(over, [lx + w, ly + h]), 'land']] }
      }
      await tryOut()
    } while (at !== last)
  }
  drag(e, {
    move(m, dx, dy) {
      [dx, dy] = spin(dx / cam.z, dy / cam.z, 0, 0, turn)
      if (m.shiftKey) Math.abs(dx) > Math.abs(dy) ? dy = 0 : dx = 0
      const at = toCanvas(m.clientX, m.clientY), under = frameAt(at, o => !o.loose || o === f)
      target = under ?? null
      const s = free(m) || !fixed || target !== f ? { dx: 0, dy: 0, lines: [] } : snap([l + dx, t + dy, r + dx, b + dy], rects, local)
      // Whole points, unless something else stands in between.
      d = [s.dx ? dx + s.dx : Math.round(dx), s.dy ? dy + s.dy : Math.round(dy)]
      marks.lines = f.r ? [] : s.lines.map(([a, b, c, e]) => [a + f.x, b + f.y, c + f.x, e + f.y])
      marks.quiet = !fixed
      marks.extra = target && target !== f ? outline(target) : ''
      last = at
      doing ??= catchUp().finally(() => doing = null)
    },
    async end(up, did) {
      await doing
      await talk(f, 'look', null)
      if (!did) return
      const copy = up.altKey, things = [], made = []
      const take = id => { if (!copy) return id; things.push(['copy', id, f.id + '#body', null]); return '=' + (things.length - 1) }
      if (target === f && fixed) {
        for (const i of all) {
          if (copy) { const [parent] = [i.parent?.id]; things.push(['copy', i.id, parent ?? f.id + '#body', null]) }
          const id = copy ? '=' + (things.length - 1) : i.id
          made.push(id)
          things.push(['set', id, { $left: px(i.left + d[0]), $top: px(i.top + d[1]) }])
        }
      } else if (target === f || target && where && !where.loose && !fixed) {
        if (!where) return
        const look = target === f ? null : await takeLook(f, ids, target, where.id)
        ids.forEach((id, n) => { const one = take(id); made.push(one); things.push(['before', one, where.body ? target.id + '#body' : where.id, where.before ?? null], ...(look?.[n].things ?? []).map(t => t[1] === id ? [t[0], one, ...t.slice(2)] : t).filter(t => !copy || t[1] === one)) })
      } else {
        // To another frame, or loose on the canvas: it takes its look along, and stands where it was let go.
        const css = await takeLook(f, ids, target)
        ids.forEach((id, n) => {
          const [x, y, w, h] = css[n].rect, mid = outof(f, [x + w / 2 + (fixed ? d[0] : d[0]), y + h / 2 + d[1]]), i = all[n], size = { $width: px(i.w - i.extra[0]), $height: i.draw === 'text' ? null : px(i.h - i.extra[1]) }
          let home
          if (target) home = target.id + '#body'
          else { things.push(['frame', S.page.id, { name: i.tag, loose: true, x: round(mid[0] - i.w / 2), y: round(mid[1] - i.h / 2), w: round(i.w), h: round(i.h) }, LOOSE]); home = `=${things.length - 1}#body` }
          const at = target ? into(target, mid) : [i.w / 2, i.h / 2], one = take(id)
          made.push(one)
          things.push(['move', one, home, null], ['set', one, { $position: 'absolute', $left: px(at[0] - i.w / 2), $top: px(at[1] - i.h / 2), $right: null, $bottom: null, $margin: '0', ...size }])
          things.push(...css[n].things.map(t => t[1] === id ? [t[0], one, ...t.slice(2)] : t).filter(t => !copy || t[1] === one))
        })
      }
      const done = await edit(...things), real = made.map(id => id[0] === '=' ? done[+id.slice(1)] : id)
      if (target) pick(real.map(id => ({ f: target, id })))
      else pick(things.flatMap((t, i) => t[0] === 'frame' ? [{ f: S.frames.find(f => f.id === done[i]), id: null }] : []))
    },
    async cancel() { await doing; await talk(f, 'look', null); measure() },
  })
}

/* ---- resizing and turning ---- */

/** The new size and middle of a box when one side or corner is pulled. In the box's own direction; the side across stays where it is. */
function pulled(b, grip, dx, dy, keep, middle) {
  const [x, y] = spin(dx, dy, 0, 0, -b.turn), twice = middle ? 2 : 1
  let w = b.w + grip.x * x * twice, h = b.h + grip.y * y * twice
  if (keep && b.w && b.h) {
    const s = grip.x && grip.y ? Math.max(w / b.w, h / b.h) : grip.x ? w / b.w : h / b.h
    w = b.w * s; h = b.h * s
  }
  // Whole points, unless several are pulled together.
  if (!b.many) { if (grip.x || keep) w = Math.round(w); if (grip.y || keep) h = Math.round(h) }
  w = Math.max(1, w); h = Math.max(1, h)
  const [mx, my] = middle ? [0, 0] : spin(grip.x * (w - b.w) / 2, grip.y * (h - b.h) / 2, 0, 0, b.turn)
  return { w, h, mx, my }
}
function resize(e, grip) {
  // ⌘ on a loose picture cuts it off instead of making it smaller.
  if (e.metaKey && wholeFrames().length === 1 && wholeFrames()[0].keep) return tell('crop by', { e, x: grip.x, y: grip.y })
  const { b } = grip, frames = wholeFrames(), picked = layers(), f = picked[0]?.f, all = picked.map(info), [l, t, r, bottom] = around(b.quad), c = [(l + r) / 2, (t + bottom) / 2]
  const from = frames.map(f => ({ f, x: f.x, y: f.y, w: f.w, h: f.h })), near = f ? [] : others(frames), onlyText = all.length && all.every(i => i.draw === 'text')
  let rects = near, now = null, busy = false
  if (f && !f.r) talk(f, 'beside', picked.map(p => p.id)).then(r => rects = [...(r ?? []).map(([x, y, w, h]) => [x + f.x, y + f.y, x + w + f.x, y + h + f.y]), [f.x, f.y, f.x + f.w, f.y + f.h]])
  drag(e, {
    async move(m, dx, dy) {
      dx /= cam.z; dy /= cam.z
      marks.lines = []
      const image = frames.length === 1 && frames[0].loose && frames[0].keep, keep = image ? !m.ctrlKey : m.shiftKey
      if (!b.turn && !free(m) && !keep) {
        const s = snap([l, t, r, bottom], rects, guides(), 8 / cam.z, [grip.x ? [(grip.x < 0 ? l : r) + dx] : [], grip.y ? [(grip.y < 0 ? t : bottom) + dy] : []])
        dx += s.dx; dy += s.dy
      }
      const p = pulled(b, grip, dx, dy, keep, m.altKey && !f), sx = p.w / b.w, sy = p.h / b.h
      now = {}
      if (frames.length) {
        moving(true)
        for (const o of from) {
          const x = c[0] + p.mx + (o.x + o.w / 2 - c[0]) * sx, y = c[1] + p.my + (o.y + o.h / 2 - c[1]) * sy, w = Math.max(1, Math.round(o.w * sx)), h = Math.max(1, Math.round(o.h * sy))
          Object.assign(o.f, { w, h, x: round(x - w / 2, o.f.r ? 100 : 1), y: round(y - h / 2, o.f.r ? 100 : 1) })
          place(o.f)
        }
        return draw()
      }
      const [mx, my] = spin(p.mx, p.my, 0, 0, -(f.r ?? 0))
      for (const i of all) {
        const w = Math.max(1, round(i.w * sx)), h = Math.max(1, round(i.h * sy)), style = now[i.id] = {}
        if (sx !== 1) style.width = px(Math.max(0, w - i.extra[0]))
        if (sy !== 1 && !onlyText) style.height = px(Math.max(0, h - i.extra[1]))
        if (i.placed) {
          const [il, it, ir, ib] = around(i.quad), ic = into(f, c), x = (il + ir) / 2, y = (it + ib) / 2
          style.left = px(i.left + (ic[0] + mx + (x - ic[0]) * sx) - x + (i.w - w) / 2); style.top = px(i.top + (ic[1] + my + (y - ic[1]) * sy) - y + (i.h - (onlyText ? i.h : h)) / 2)
        }
      }
      if (busy) return
      busy = true
      const seen = await talk(f, 'look', Object.fromEntries(Object.entries(now).map(([k, v]) => [k, { ...v, transition: 'none' }])))
      seen?.forEach(i => i && infos.set(i.id, i))
      busy = false
      draw()
    },
    async end(up, did) {
      if (!did || !now) return f && talk(f, 'look', null)
      if (frames.length) return edit(...frames.map(f => ['set', f.id, { x: f.x, y: f.y, w: f.w, h: f.h }]))
      await edit(...Object.entries(now).map(([id, s]) => ['set', id, Object.fromEntries(Object.entries(s).map(([k, v]) => ['$' + k, v]))]))
    },
    cancel() { for (const { f, ...was } of from) { Object.assign(f, was); place(f) } if (f) talk(f, 'look', null).then(measure) },
  })
}
function turning(e, { b }) {
  const [p] = S.picked, [l, t, r, bottom] = around(b.quad), [cx, cy] = toScreen([(l + r) / 2, (t + bottom) / 2]), from = Math.atan2(e.clientY - cy, e.clientX - cx)
  const was = p.id ? info(p).turn : p.f.r ?? 0
  let now = was
  drag(e, {
    async move(m) {
      now = was + (Math.atan2(m.clientY - cy, m.clientX - cx) - from) * 180 / Math.PI
      now = m.shiftKey ? Math.round(now / 15) * 15 : Math.round(now)
      now = ((now + 180) % 360 + 360) % 360 - 180
      if (!p.id) { p.f.r = now; place(p.f) } else (await talk(p.f, 'look', { [p.id]: { rotate: now + 'deg', transition: 'none' } }))?.forEach(i => i && infos.set(i.id, i))
      draw()
    },
    end(up, did) { if (did) return p.id ? edit(['set', p.id, { $rotate: now ? now + 'deg' : null }]) : edit(['set', p.f.id, { r: now || null }]) },
    cancel() { if (!p.id) { p.f.r = was; place(p.f) } else talk(p.f, 'look', null) },
  })
}

/* ---- drawing something new ---- */

function drawNew(e, kind) {
  const start = toCanvas(e.clientX, e.clientY), f = kind === 'frame' ? null : frameAt(start, f => !f.loose)
  let area = null
  drag(e, {
    move(m) {
      let [x, y] = toCanvas(m.clientX, m.clientY)
      if (!free(m)) { const s = snap([x, y, x, y], others([]), guides(), 8 / cam.z, [[x], [y]]); x += s.dx; y += s.dy; marks.lines = s.lines }
      let w = x - start[0], h = y - start[1]
      if (m.shiftKey && kind !== 'text') { const s = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * s; h = Math.sign(h || 1) * s }
      area = [start[0], start[1], start[0] + w, start[1] + h]
      if (m.altKey) { area[0] -= w; area[1] -= h }
      area = [Math.min(area[0], area[2]), Math.min(area[1], area[3]), Math.max(area[0], area[2]), Math.max(area[1], area[3])].map(Math.round)
      marks.box = area; draw()
    },
    async end(up, did) {
      const [l, t, r, b] = did && area ? area : kind === 'frame' ? [...start.map(Math.round), Math.round(start[0]) + 402, Math.round(start[1]) + 874] : [...start.map(Math.round), Math.round(start[0]) + 100, Math.round(start[1]) + 100]
      const w = Math.max(1, r - l), h = Math.max(1, b - t)
      setTool('select')
      if (kind === 'frame') return newFrame({ x: l, y: t, w, h })
      if (kind === 'text') return newText(f, l, t, did ? w : 0)
      const look = kind === 'ellipse' ? 'border-radius:50%;' : ''
      addShape(f, { x: l, y: t, w, h, name: kind === 'ellipse' ? 'Ellipse' : 'Rectangle' }, place => `<div data-o-draw="${kind}" style="position:absolute;${place}${look}background:${FILL}"></div>`)
    },
  })
}
/** Puts a drawn thing in a frame, or loose on the canvas in a frame of its own. `html` gets where it stands. */
export async function addShape(f, { x, y, w, h, name, ...more }, html) {
  if (f) {
    const [mx, my] = into(f, [x + w / 2, y + h / 2]), made = await edit(['add', f.id + '#body', null, html(`left:${px(mx - w / 2)};top:${px(my - h / 2)};width:${px(w)};height:${px(h)};${f.r ? `rotate:${-f.r}deg;` : ''}`)], ['set', '=0', { '@data-o-name': name }])
    await pick({ f, id: made[0] })
    return { f, id: made[0] }
  }
  const made = await edit(['frame', S.page.id, { name, loose: true, x, y, w, h, ...more }, LOOSE], ['add', '=0#body', null, html('left:0;top:0;width:100%;height:100%;')])
  const one = { f: S.frames.find(f => f.id === made[0]), id: null }
  await pick(one)
  return { ...one, inner: made[1] }
}
export async function newFrame({ x, y, w, h, name = words.frame }, html = BLANK) {
  const n = S.frames.filter(f => f.name?.startsWith(name)).length
  const made = await edit(['frame', S.page.id, { name: n ? `${name} ${n + 1}` : name, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) }, html])
  const f = S.frames.find(f => f.id === made[0])
  await pick({ f, id: null })
  return f
}
const TEXT = 'font-size:16px;line-height:1.4;color:#111;'
async function newText(f, x, y, w) {
  const wide = w ? `width:${px(w)};` : 'width:max-content;'
  if (f) {
    const [a, b] = into(f, [x, y - (w ? 0 : 11)]), made = await edit(['add', f.id + '#body', null, `<div data-o-draw="text" style="position:absolute;left:${px(a)};top:${px(b)};${wide}${TEXT}"></div>`])
    await pick({ f, id: made[0] })
    return startTyping(f, made[0], { fresh: true })
  }
  const made = await edit(['frame', S.page.id, { name: 'Text', loose: true, x, y: y - (w ? 0 : 11), w: w || 20, h: 23 }, LOOSE], ['add', '=0#body', null, `<div data-o-draw="text" style="position:absolute;left:0;top:0;${w ? 'width:100%;' : 'width:max-content;'}${TEXT}"></div>`])
  const one = S.frames.find(f => f.id === made[0])
  await pick({ f: one, id: null })
  return startTyping(one, made[1], { fresh: true })
}

/* ---- typing in a text ---- */

export async function startTyping(f, id, { x, y, all, fresh } = {}) {
  if (S.typing) await stopTyping()
  if (S.fixed || f.locked || infos.get(id)?.locked) return
  S.typing = { f, id, fresh }
  marks.hover = null
  f.el.classList.add('typing')
  await f.loaded
  f.el.focus()
  if (!await talk(f, 'edit', { id, x, y, all })) { S.typing = null; f.el.classList.remove('typing'); return }
  tell('typing', S.typing)
  draw()
}
export async function stopTyping() {
  const t = S.typing
  if (!t) return
  const r = await talk(t.f, 'done')
  S.typing = null
  t.f.el.classList.remove('typing')
  f_blur()
  tell('typing', null)
  const loose = t.f.loose && !layers().length
  if (r?.empty && t.fresh) await edit(['bin', loose ? t.f.id : t.id])
  else if (r && !r.same) await edit(['fill', t.id, r.html], ...sizes(t, r))
  if (t.f.loose) S.tool === 'select' && draw()
  measure()
}
// A loose text without a width of its own has a frame that is as large as its words.
const sizes = (t, r) => t.f.loose ? [['set', t.f.id, { w: Math.max(1, Math.ceil(r.w)), h: Math.max(1, Math.ceil(r.h)) }]] : []
const f_blur = () => { document.activeElement?.blur?.(); focus() }
on('frame says', m => {
  if (!S.typing || m.f !== S.typing.f) return
  if (m.finished) stopTyping()
  else if (m.typing) {
    S.typing.now = m.typing
    if (m.f.loose) { const [, , w, h] = m.typing.box; m.f.w = Math.max(w, 1); m.f.h = Math.max(h, 1); place(m.f); draw() }
    tell('typing now', m.typing)
  } else if (m.link) tell('ask link')
})

/* ---- the tools ---- */

export function setTool(name) {
  if (name) S.tool = name
  stage.dataset.tool = S.over ?? S.tool
  if (S.tool !== 'pen') penOver()
  tell('tool')
}

stage.addEventListener('pointerdown', async e => {
  if (S.typing) { await stopTyping(); if (S.tool === 'select' && !e.shiftKey) { pick([]); return } }
  document.activeElement?.blur?.()
  tell('press')
  const doing = e.button === 1 ? 'hand' : e.button === 0 ? S.over ?? S.tool : null
  if (!doing) return
  e.preventDefault()
  if (doing === 'hand') {
    stage.classList.add('pressed')
    let last = e
    return drag(e, { move(m) { look({ ...cam, x: cam.x + m.clientX - last.clientX, y: cam.y + m.clientY - last.clientY }); last = m }, end() { stage.classList.remove('pressed') } }, 0)
  }
  if (doing === 'zoom') {
    let area = null
    return drag(e, {
      move(m) { const a = toCanvas(e.clientX, e.clientY), b = toCanvas(m.clientX, m.clientY); area = marks.box = around([a, b]); draw() },
      end(up, did) { did && area ? show(area, 0) : zoomAt(up.clientX, up.clientY, cam.z * (up.altKey ? 0.5 : 2)) },
    }, 4)
  }
  if (doing === 'pen') return penDown(e)
  if (doing === 'comment') return tell('comment here', e)
  if (doing !== 'select') return drawNew(e, doing)
  if (S.mode === 'proto') return tell('proto press', e)
  if (S.path_) return tell('path press', e)
  const guide = guideAt(e.clientX, e.clientY)
  const grip = gripAt(e.clientX, e.clientY)
  if (grip) return grip.turn ? turning(e, grip) : resize(e, grip)
  if (guide) return guideDrag(e, guide)
  tell('guide', null)

  const at = toCanvas(e.clientX, e.clientY), more = e.shiftKey || (mac ? e.metaKey : e.ctrlKey), label = e.target.closest?.('#names span')?.frame
  const f = label ?? frameAt(at)
  if (!f) return sweep(e, more)
  const whole = wholeFrames(), inside = S.picked.some(p => p.f === f) && !label && !(whole.length > 1 && whole.includes(f)) && !f.loose || layers().some(p => p.f === f) || !label && !f.loose && !e.shiftKey && (mac ? e.metaKey : e.ctrlKey) // With ⌘ straight to the layer, in any frame.
  if (!inside) {
    const was = whole.includes(f)
    if (more) return drag(e, { move: m => begin(m, e, () => { if (!was) pick({ f, id: null }, true); moveFrames(e, was ? whole : [...whole, f]) }), end: () => pick({ f, id: null }, true) })
    if (!was) pick({ f, id: null })
    return drag(e, { move: (m, dx, dy) => begin(m, e, () => moveFrames(e, was ? whole : [f])), end: () => pick({ f, id: null }) })
  }
  // In a frame that is selected already: its layers.
  const ask = layerAt(e.clientX, e.clientY, { f })
  let hit = null
  ask.then(h => hit = h)
  drag(e, {
    move: async m => {
      await ask
      const mine = layers().filter(p => p.f === f)
      const on_ = hit?.id && mine.find(p => p.id === hit.id || hit.hit.path.includes(p.id))
      if (!hit?.id && !mine.length) return begin(m, e, () => moveFrames(e, [f]))
      if (!hit?.id) return begin(m, e, () => sweep(e, more))
      if (!on_) await pick({ f, id: hit.id }, more)
      begin(m, e, () => moveLayers(e, on_ ? mine : [{ f, id: hit.id }]))
    },
    end: async () => {
      await ask
      // ⌘ on a link follows it.
      if (hit?.id && !e.shiftKey && (e.metaKey || e.ctrlKey) && await follow(f, hit.id)) return
      if (hit?.id) return pick({ f, id: hit.id }, more)
      if (!more) pick({ f, id: null })
    },
  })
})
/** Goes where the link leads that a layer is, or stands in. */
async function follow(f, id) {
  const { of } = await tree(f)
  let n = of.get(id)
  while (n && n.one.tag !== 'a') n = n.parent && of.get(n.parent.id)
  if (!n) return false
  const read = ids => talk(f, 'read', { ids, props: [] }), href = (await read([n.one.id]))?.[0]?.attrs.href ?? ''
  if (href.startsWith('#frame=')) tell('go to place', href.slice(7))
  else if (/^#./.test(href)) { const all = [...of.keys()], to = (await read(all)).findIndex(a => a?.attrs?.id === href.slice(1)); if (to >= 0) await pick({ f, id: all[to] }) }
  else if (/^(https?:|mailto:)/.test(href)) ask('web', { url: href }).catch(e => notice(e.message, true))
  else return false
  return true
}
let begun
function begin(m, e, start) {
  if (begun === e) return
  begun = e
  start()
}
/** A box over the empty canvas selects the frames it touches; begun in a frame, its layers. */
function sweep(e, more) {
  const a = toCanvas(e.clientX, e.clientY), f = frameAt(a, f => !f.loose), was = more ? S.picked : []
  drag(e, {
    async move(m) {
      const area = marks.box = around([a, toCanvas(m.clientX, m.clientY)])
      draw()
      if (f) { const [x, y] = into(f, area); const all = await talk(f, 'inside', [x, y, area[2] - area[0], area[3] - area[1]]); if (marks.box) pick([...was, ...(all ?? []).map(i => (infos.set(i.id, i), { f, id: i.id }))]) }
      else pick([...was, ...S.frames.filter(f => !f.hidden && !f.locked && f.x < area[2] && f.x + f.w > area[0] && f.y < area[3] && f.y + f.h > area[1]).map(f => ({ f, id: null }))])
    },
    end(up, did) { if (!did && !more) pick([]) },
  })
}

stage.addEventListener('dblclick', async e => {
  if ((S.over ?? S.tool) !== 'select' || S.mode === 'proto') return
  if (S.path_) return tell('path double', e)
  const label = e.target.closest?.('#names span')?.frame
  if (label) return tell('rename', label)
  const p = await layerAt(e.clientX, e.clientY, { deeper: true })
  if (!p?.id) return p?.f && tell('entered', p.f)
  const { f, hit } = p, [x, y] = into(f, toCanvas(e.clientX, e.clientY))
  if (hit.draw === 'path') { await pick({ f, id: f.loose ? null : p.id }); return startPath(f, p.id) }
  if (!f.loose || !hit.text) await pick({ f, id: p.id })
  if (hit.draw === 'text' || hit.text) startTyping(f, p.id, { x, y })
  else if (hit.tag === 'img' || /url\(/.test(hit.fill ?? '')) tell('crop', p)
})

/* ---- what lies under the pointer while nothing is pressed ---- */

let asked = 0
export const pointer = { x: 0, y: 0 }
stage.addEventListener('pointermove', async e => {
  pointer.x = e.clientX; pointer.y = e.clientY
  tell('pointer', e)
  if (e.buttons || S.typing) return
  if ((S.over ?? S.tool) === 'pen') return penMove(e)
  if ((S.over ?? S.tool) !== 'select') { if (marks.hover) { marks.hover = null; draw() } return }
  if (S.path_) return
  const grip = gripAt(e.clientX, e.clientY)
  stage.style.cursor = grip ? cursor(grip) : guideAt(e.clientX, e.clientY) ? (guideAt(e.clientX, e.clientY).axis === 'v' ? 'ew-resize' : 'ns-resize') : ''
  if (asked) { asked = 2; return }
  asked = 1
  const label = e.target.closest?.('#names span')?.frame, f = label ?? frameAt(toCanvas(e.clientX, e.clientY))
  const deep = f && !label && !f.loose && (S.picked.some(p => p.f === f) || e.metaKey || e.ctrlKey) && S.picked.filter(p => !p.id).length <= 1
  const now = grip || !f ? null : deep ? await layerAt(e.clientX, e.clientY, { f }) : { f, id: null }
  asked = 0
  if (now?.f !== marks.hover?.f || now?.id !== marks.hover?.id) { marks.hover = now; draw(); tell('hover', now) }
  marks.over = now
  distances(e.altKey)
})
stage.addEventListener('pointerleave', () => { if (marks.hover) { marks.hover = null; draw() } })
const arrows = ['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize']
const cursor = g => g.turn ? 'grab' : arrows[Math.round(((Math.atan2(g.x, -g.y) * 180 / Math.PI + g.b.turn) % 180 + 180) % 180 / 45) % 4]

/** Hold ⌥: how far the selection is from what is under the pointer, or from the frame around it. */
export function distances(is) {
  if (S.typing || !stage.isConnected) return
  const had = marks.lines.length, a = is && pickedBounds(), o = marks.over
  marks.lines = []
  const p = S.picked[0], other = a && (o && !S.picked.some(q => q.f === o.f && q.id === o.id) ? o.quad ? o.quad.map(c => outof(o.f, c)) : quadOf(o) : p.id ? quadOf({ f: p.f, id: null }) : null)
  if (other) {
    const [l, t, r, b] = a, [L, T, R, B] = around(other), mx = (Math.max(l, L) + Math.min(r, R)) / 2, my = (Math.max(t, T) + Math.min(b, B)) / 2, x = l < R && L < r ? mx : (l + r) / 2, y = t < B && T < b ? my : (t + b) / 2
    const add = (...line) => { const n = Math.round(Math.hypot(line[2] - line[0], line[3] - line[1])); if (n) marks.lines.push([...line, 'far', n]) }
    if (L >= r) add(r, y, L, y); else if (R <= l) add(R, y, l, y); else { add(Math.min(l, L), y, Math.max(l, L), y); add(Math.min(r, R), y, Math.max(r, R), y) }
    if (T >= b) add(x, b, x, T); else if (B <= t) add(x, B, x, t); else { add(x, Math.min(t, T), x, Math.max(t, T)); add(x, Math.min(b, B), x, Math.max(b, B)) }
  }
  if (had || marks.lines.length) draw()
}

/* ---- the wheel and the trackpad ---- */

let turn = null
addEventListener('wheel', e => {
  if (e.target.closest?.('.scrolls,[popover],textarea') && !e.ctrlKey && !e.metaKey) return // A panel or menu scrolls itself.
  e.preventDefault()
  turn ??= (requestAnimationFrame(() => {
    const { x, y, z, at } = turn
    turn = null
    if (z) zoomAt(...at, cam.z * Math.exp(-z / 100))
    look({ ...cam, x: cam.x - x, y: cam.y - y }, true)
  }), { x: 0, y: 0, z: 0 })
  if (e.ctrlKey || e.metaKey) { turn.z += Math.max(-40, Math.min(40, e.deltaY)); turn.at = [e.clientX, e.clientY] }
  else if (e.shiftKey && !e.deltaX) turn.x += e.deltaY
  else { turn.x += e.deltaX; turn.y += e.deltaY }
}, { passive: false })
// WebKit says a pinch on the trackpad in events of its own; other webviews turn it into a wheel with ctrl.
let pinch
for (const kind of ['gesturestart', 'gesturechange', 'gestureend']) addEventListener(kind, e => {
  e.preventDefault()
  if (kind === 'gesturestart') pinch = cam.z
  else if (kind === 'gesturechange') zoomAt(e.clientX, e.clientY, pinch * e.scale)
}, { passive: false })
export { drawNow }
