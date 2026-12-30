// Into the canvas: pictures, SVG, PDF and HTML, dropped, pasted or chosen.
import { $, S, ask, edit, notice, on, round, tell } from './base.js'
import { frameAt, into, room, talk, toCanvas } from './view.js'
import { layers, pick, wholeFrames } from './pick.js'
import { BLANK, LOOSE, addShape } from './hands.js'
import { body } from './edits.js'
import { keep } from './design.js'
import { read, write } from './path.js'

const px = v => round(v) + 'px', esc = t => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const middle = () => { const [x, y, w, h] = room(); return toCanvas(x + w / 2, y + h / 2) }
const is = (f, type, end) => f.type === type || RegExp(`\\.(${end})$`, 'i').test(f.name)

on('choose files', async kinds => {
  const input = document.createElement('input')
  Object.assign(input, { type: 'file', multiple: true, accept: kinds === 'all' ? 'image/*,.svg,.pdf,.html,.htm' : kinds })
  input.onchange = () => take([...input.files])
  input.click()
})
on('take files', ({ files }) => take([...files]))
on('take svg', ({ text }) => svg(text, 'Drawing', null))
on('take text', async ({ text }) => {
  const [x, y] = middle(), lines = esc(text.trim().slice(0, 20000)).replace(/\r?\n/g, '<br>'), f = layers()[0]?.f ?? wholeFrames().find(f => !f.loose)
  await addShape(f, { x: f ? f.x + 40 : Math.round(x - 150), y: f ? f.y + 40 : Math.round(y - 20), w: 300, h: 60, name: text.trim().slice(0, 40) }, place => `<div data-o-draw="text" style="position:absolute;${place}height:auto;font-size:16px;line-height:1.5">${lines}</div>`)
})
const stage = $('stage')
for (const where of [stage, $('home')]) {
  where.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' } })
  where.addEventListener('drop', e => { if (e.dataTransfer.files.length) { e.preventDefault(); take([...e.dataTransfer.files], where === stage ? toCanvas(e.clientX, e.clientY) : null) } })
}
/** Files, at a place: into the frame there, or loose on the canvas, one beside the other. */
export async function take(files, at) {
  if (!files.length) return
  // On the list of canvases they become a new one.
  if (!S.page) { const { open } = await import('./files.js'), path = await ask('new', { name: files[0].name.replace(/\.\w+$/, '') }); await open(path) }
  at ??= middle()
  for (const f of files) {
    try {
      const name = f.name.replace(/\.\w+$/, '')
      if (f.size > 100e6) throw Error('That is larger than 100 MB.')
      if (is(f, 'image/svg+xml', 'svg')) await svg(await f.text(), name, at)
      else if (is(f, 'application/pdf', 'pdf')) await pdf(f, name, at)
      else if (is(f, 'text/html', 'html?')) await page(await f.text(), name, at)
      else if (/\.(ttf|otf|woff2?)$/i.test(f.name)) tell('take font', f)
      else if (f.type.startsWith('image/')) at = await picture(f, name, at)
      else throw Error('It is no picture, SVG, PDF, HTML or font.')
    } catch (e) { notice(`${f.name}: ${e.message}`, true) }
    at = [at[0] + 40, at[1] + 40]
  }
}
async function picture(file, name, [x, y]) {
  const url = URL.createObjectURL(file), img = new Image
  img.src = url
  await img.decode().catch(() => { throw Error('This picture cannot be read.') })
  const f = frameAt([x, y], f => !f.loose), most = f ? Math.min(f.w, f.h) * 0.8 : 1600, s = Math.min(1, most / Math.max(img.naturalWidth, img.naturalHeight)), w = Math.max(1, Math.round(img.naturalWidth * s)), h = Math.max(1, Math.round(img.naturalHeight * s))
  URL.revokeObjectURL(url)
  const src = await keep(file)
  await addShape(f, { x: Math.round(x - w / 2), y: Math.round(y - h / 2), w, h, name, keep: true }, place => `<img src="${src}" alt="" data-o-draw="rect" style="position:absolute;${place}object-fit:cover">`)
  return [x + w / 2 + 40, y]
}
async function page(html, name, [x, y]) {
  const doc = new DOMParser().parseFromString(html, 'text/html'), w = 1280
  const [id] = await edit(['frame', S.page.id, { name: doc.title || name, x: Math.round(x - w / 2), y: Math.round(y - 100), w, h: 900 }, /<html|<body/i.test(html) ? html : BLANK.replace('</body>', html + '</body>')])
  const f = S.frames.find(f => f.id === id)
  await pick({ f, id: null }); await f.loaded
  const high = (await talk(f, 'fits'))?.[1]
  if (high > 100 && high < 20000 && high !== 900) await edit(['set', f.id, { h: Math.ceil(high) }])
}

/* ---- SVG: every shape a layer of its own ---- */

const SHAPES = 'path,rect,circle,ellipse,line,polyline,polygon,text,image'
/** Reads an SVG and gives its layers, placed from the corner of its box. */
export async function shapes(text) {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml')
  let from = doc.documentElement
  if (from.localName !== 'svg') from = new DOMParser().parseFromString(text, 'text/html').querySelector('svg')
  if (!from) throw Error('There is no SVG in it.')
  from.querySelectorAll('script,foreignObject,animate,animateTransform,animateMotion,set').forEach(e => e.remove())
  for (const e of from.querySelectorAll('*')) for (const a of [...e.attributes]) if (/^on/i.test(a.name) || /href$/.test(a.name) && !/^(#|data:image)/.test(a.value)) e.removeAttribute(a.name)
  const svg = document.importNode(from, true), view = (from.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number), size = k => parseFloat(from.getAttribute(k))
  const w = size('width') || view[2] || 300, h = size('height') || view[3] || 150
  svg.setAttribute('width', w); svg.setAttribute('height', h)
  // A style sheet in an SVG works on everything here, so it is drawn in a room of its own.
  const host = document.createElement('div'), room_ = host.attachShadow({ mode: 'open' })
  host.style.cssText = 'position:fixed;left:-99999px;top:0;color:#000;font:16px sans-serif'
  document.body.append(host); room_.append(svg)
  try {
    const box = svg.getBoundingClientRect(), out = []
    const all = [...svg.querySelectorAll(SHAPES)].filter(e => !e.closest('defs,clipPath,mask,pattern,marker,symbol'))
    // Clips, masks, filters and too many pieces: then it stays one drawing, exactly as it was.
    if (all.length > 400 || !all.length || svg.querySelector('use,mask,filter,pattern,marker,switch') || all.some(e => up(e, svg).some(o => getComputedStyle(o).clipPath !== 'none'))) return { w, h, whole: new XMLSerializer().serializeToString(from) }
    for (const e of all) {
      const s = getComputedStyle(e), m = new DOMMatrix([...'abcdef'].map(k => e.getScreenCTM()[k])), at = new DOMMatrix([1, 0, 0, 1, -box.x, -box.y]).multiply(m), scale = Math.sqrt(Math.abs(at.a * at.d - at.b * at.c)), clear = up(e, svg).reduce((n, o) => n * parseFloat(getComputedStyle(o).opacity), 1)
      if (s.display === 'none' || s.visibility === 'hidden' || !clear) continue
      const name = e.id || e.closest('g[id]')?.id || ''
      if (e.localName === 'text') { out.push(...words_(e, s, at, scale, clear, name)); continue }
      const b = e.getBBox()
      if (e.localName === 'image') { const p = at.transformPoint(new DOMPoint(b.x, b.y)); out.push(`<img data-o-draw="rect"${name && ` data-o-name="${esc(name)}"`} src="${esc(e.getAttribute('href') ?? e.getAttribute('xlink:href') ?? '')}" alt="" style="position:absolute;left:${px(p.x)};top:${px(p.y)};width:${px(b.width * scale)};height:${px(b.height * scale)};${clear < 1 ? `opacity:${round(clear)};` : ''}">`); continue }
      const line = path(e), rows = line && moved(read(line), at)
      if (!rows?.length) continue
      const d = write(rows), probe = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      probe.setAttribute('d', d); svg.append(probe)
      const q = probe.getBBox(); probe.remove()
      const stroke = s.stroke !== 'none' && parseFloat(s.strokeWidth) ? `stroke="${esc(paint(s.stroke))}" stroke-width="${round(parseFloat(s.strokeWidth) * scale)}"${s.strokeLinecap !== 'butt' ? ` stroke-linecap="${s.strokeLinecap}"` : ''}${s.strokeLinejoin !== 'miter' ? ` stroke-linejoin="${s.strokeLinejoin}"` : ''}${s.strokeDasharray !== 'none' ? ` stroke-dasharray="${s.strokeDasharray.split(/[ ,]+/).map(v => round(parseFloat(v) * scale)).join(' ')}"` : ''}${+s.strokeOpacity < 1 ? ` stroke-opacity="${s.strokeOpacity}"` : ''}` : ''
      const uses = [s.fill, s.stroke].map(v => /url\("?#([^")]+)/.exec(v)?.[1]).filter(Boolean), defs = uses.map(id => gradient(svg.querySelector('#' + CSS.escape(id)), svg, b, at)).join('')
      const [W, H] = [Math.max(1, q.width), Math.max(1, q.height)]
      out.push(`<svg data-o-draw="path"${name && ` data-o-name="${esc(name)}"`} viewBox="${[q.x, q.y, W, H].map(v => round(v)).join(' ')}" preserveAspectRatio="none" style="position:absolute;left:${px(q.x)};top:${px(q.y)};width:${px(W)};height:${px(H)};overflow:visible;${clear < 1 ? `opacity:${round(clear)}` : ''}">${defs && `<defs>${defs}</defs>`}<path d="${d}" fill="${esc(paint(s.fill))}"${s.fillRule === 'evenodd' ? ' fill-rule="evenodd"' : ''}${+s.fillOpacity < 1 ? ` fill-opacity="${s.fillOpacity}"` : ''} ${stroke} vector-effect="non-scaling-stroke"></path></svg>`)
    }
    return { w, h, layers: out }
  } finally { host.remove() }
}
const up = (e, top) => { const out = []; for (; e && e !== top.parentNode; e = e.parentElement) out.push(e); return out }
const moved = (rows, m) => { const turn = h => h && [h[0] * m.a + h[1] * m.c, h[0] * m.b + h[1] * m.d]; for (const r of rows) for (const p of r.points) { const q = m.transformPoint(new DOMPoint(p.x, p.y)); p.x = q.x; p.y = q.y; if (p.o) p.o = turn(p.o); if (p.i) p.i = turn(p.i) } return rows }
const paint = v => v.replace(/url\("?(#[^")]+)"?\).*/, 'url($1)')
function path(e) {
  const n = k => e[k].baseVal.value, all = e.points && [...e.points].map(p => `${p.x} ${p.y}`).join('L')
  switch (e.localName) {
    case 'path': return e.getAttribute('d')
    case 'line': return `M${n('x1')} ${n('y1')}L${n('x2')} ${n('y2')}`
    case 'polyline': return all && 'M' + all
    case 'polygon': return all && 'M' + all + 'Z'
    case 'rect': { const [x, y, w, h] = ['x', 'y', 'width', 'height'].map(n), s = getComputedStyle(e), r = v => parseFloat(v), a = Math.min(r(s.rx) || r(s.ry) || 0, w / 2), b = Math.min(r(s.ry) || r(s.rx) || 0, h / 2); return a && b ? `M${x + a} ${y}H${x + w - a}A${a} ${b} 0 0 1 ${x + w} ${y + b}V${y + h - b}A${a} ${b} 0 0 1 ${x + w - a} ${y + h}H${x + a}A${a} ${b} 0 0 1 ${x} ${y + h - b}V${y + b}A${a} ${b} 0 0 1 ${x + a} ${y}Z` : `M${x} ${y}H${x + w}V${y + h}H${x}Z` }
    default: { const x = n('cx'), y = n('cy'), a = e.localName === 'circle' ? n('r') : n('rx'), b = e.localName === 'circle' ? a : n('ry'); return `M${x - a} ${y}A${a} ${b} 0 1 1 ${x + a} ${y}A${a} ${b} 0 1 1 ${x - a} ${y}Z` }
  }
}
// A gradient, with everything it takes from others in it, and at the place the shape now has.
function gradient(g, svg, b, at) {
  if (!g || !/Gradient$/.test(g.localName)) return ''
  const out = g.cloneNode(true), ref = e => svg.querySelector('#' + CSS.escape((e.getAttribute('href') ?? e.getAttribute('xlink:href') ?? '').slice(1) || '-'))
  for (let e = ref(g), n = 0; e && n < 5; e = ref(e), n++) { for (const a of e.attributes) if (!out.hasAttribute(a.name)) out.setAttribute(a.name, a.value); if (!out.children.length) out.append(...[...e.children].map(c => c.cloneNode())) }
  out.removeAttribute('href'); out.removeAttribute('xlink:href')
  for (const s of out.children) { const real = getComputedStyle(svg.querySelector(`#${CSS.escape(g.id)}`)?.children[[...out.children].indexOf(s)] ?? s); if (real.stopColor) s.setAttribute('stop-color', real.stopColor); s.removeAttribute('style'); s.removeAttribute('class') }
  const own = new DOMMatrix(out.getAttribute('gradientTransform')?.replace(/(\d)\s+(?=[-\d.])/g, '$1,').replace(/rotate\(([^,)]+)\)/g, 'rotate($1deg)').replace(/translate\(([^)]*)\)/g, (_, v) => `translate(${v.split(',').map(n => n.trim() + 'px').join(',')})`) || undefined)
  const box = out.getAttribute('gradientUnits') === 'userSpaceOnUse' ? own : new DOMMatrix([b.width, 0, 0, b.height, b.x, b.y]).multiply(own), m = at.multiply(box)
  out.setAttribute('gradientUnits', 'userSpaceOnUse')
  out.setAttribute('gradientTransform', `matrix(${[...'abcdef'].map(k => round(m[k], 10000)).join(' ')})`)
  if (!out.hasAttribute('x2') && out.localName === 'linearGradient') out.setAttribute('x2', '1')
  if (out.localName === 'radialGradient') for (const [k, v] of [['cx', '.5'], ['cy', '.5'], ['r', '.5']]) if (!out.hasAttribute(k)) out.setAttribute(k, v)
  for (const k of ['x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'fx', 'fy']) { const v = out.getAttribute(k); if (v?.endsWith('%')) out.setAttribute(k, parseFloat(v) / 100) }
  return new XMLSerializer().serializeToString(out)
}
function words_(e, s, at, scale, clear, name) {
  const runs = e.querySelector('tspan') ? [...e.querySelectorAll('tspan')].filter(t => !t.querySelector('tspan')) : [e]
  return runs.filter(r => r.textContent.trim() && r.getNumberOfChars()).map(r => {
    const c = getComputedStyle(r), first = r.getStartPositionOfChar(0), size = parseFloat(c.fontSize) * scale, p = at.transformPoint(new DOMPoint(first.x, first.y)), turn = Math.atan2(at.b, at.a) * 180 / Math.PI
    return `<div data-o-draw="text"${name && ` data-o-name="${esc(name)}"`} style="position:absolute;left:${px(p.x)};top:${px(p.y - size)};width:max-content;white-space:pre;font-family:${esc(c.fontFamily).replace(/&quot;/g, "'")};font-size:${px(size)};font-weight:${c.fontWeight};${c.fontStyle !== 'normal' ? `font-style:${c.fontStyle};` : ''}line-height:1.25;color:${/^url/.test(c.fill) ? '#000' : c.fill};${c.letterSpacing !== 'normal' ? `letter-spacing:${px(parseFloat(c.letterSpacing) * scale)};` : ''}${clear < 1 ? `opacity:${round(clear)};` : ''}${Math.abs(turn) > 0.1 ? `rotate:${round(turn)}deg;transform-origin:0 80%;` : ''}">${esc(r.textContent)}</div>`
  })
}
async function svg(text, name, at) {
  const { w, h, layers: all, whole } = await shapes(text), [x, y] = at ?? middle(), f = at ? frameAt([x, y], f => !f.loose) : layers()[0]?.f ?? wholeFrames().find(f => !f.loose)
  const W = Math.min(w, 4000), H = Math.min(h, 4000), inner = whole ? (d => { d.style.cssText = 'width:100%;height:100%;display:block'; if (!d.hasAttribute('viewBox')) d.setAttribute('viewBox', `0 0 ${w} ${h}`); d.removeAttribute('width'); d.removeAttribute('height'); return d.outerHTML })(new DOMParser().parseFromString(whole, 'text/html').querySelector('svg')) : all.join('')
  const box = (l, t) => `<div data-o-draw="group" data-o-group="1" data-o-name="${esc(name)}" style="position:absolute;left:${px(l)};top:${px(t)};width:${px(W)};height:${px(H)}">${inner}</div>`
  if (f) {
    const [a, b] = at ? into(f, [x, y]) : [f.w / 2, f.h / 2], [id] = await edit(['add', body(f), null, box(a - W / 2, b - H / 2)])
    return pick({ f, id })
  }
  const [id] = await edit(['frame', S.page.id, { name, loose: true, x: Math.round(x - W / 2), y: Math.round(y - H / 2), w: W, h: H }, LOOSE.replace('</body>', box(0, 0) + '</body>')])
  return pick({ f: S.frames.find(f => f.id === id), id: null })
}

/* ---- PDF: every page a frame. The program reads it. ---- */

async function pdf(file, name, [x, y]) {
  notice('Reading the PDF…')
  const key = document.querySelector('meta[name=key]').content, r = await fetch(`/do/pdf`, { method: 'POST', headers: { 'x-key': key }, body: await file.arrayBuffer() })
  if (!r.ok) throw Error(await r.text())
  const { pages, more } = await r.json()
  // The drawing in its shapes where that can be; the text over it, in the fonts of the PDF.
  const html = await Promise.all(pages.map(async p => {
    const svg = new DOMParser().parseFromString(p.svg, 'image/svg+xml').documentElement
    if (!svg.hasAttribute('viewBox')) svg.setAttribute('viewBox', `0 0 ${p.w * 0.75} ${p.h * 0.75}`)
    svg.setAttribute('width', p.w); svg.setAttribute('height', p.h)
    const art = svg.childElementCount ? await shapes(new XMLSerializer().serializeToString(svg)) : { layers: [] }
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#fff}${p.css}</style></head><body>${art.whole ? `<div data-o-draw="group" data-o-name="Drawing" style="position:absolute;left:0;top:0;width:${p.w}px;height:${p.h}px">${art.whole}</div>` : art.layers.join('')}${p.html}</body></html>`
  }))
  let left = Math.round(x - pages[0].w / 2)
  const made = await edit(...pages.map((p, i) => { const thing = ['frame', S.page.id, { name: pages.length > 1 ? `${name} ${i + 1}` : name, x: left, y: Math.round(y - 100), w: p.w, h: p.h }, html[i]]; left += p.w + 60; return thing }))
  await pick(made.map(id => ({ f: S.frames.find(f => f.id === id), id: null })))
  if (more) notice(`The first ${pages.length} pages are here; ${more} more were left out.`)
}
