(() => { addEventListener('error', e => parent.postMessage({ design: 1, error: e.message + ' ' + e.lineno }, '*'))
  // Runs first in every frame. The canvas asks with a message and gets one back; the frame itself has nothing to ask.
  document.currentScript.remove()
  const sheet = css => { const s = new CSSStyleSheet; s.replaceSync(css); return s }
  const base = sheet('html,body{overscroll-behavior-x:none}html:root,html:root>body{scrollbar-width:none!important}html:root::-webkit-scrollbar,html:root>body::-webkit-scrollbar{display:none!important}[data-o-hidden]{display:none!important}[contenteditable]{outline:0!important;cursor:text;-webkit-user-select:text!important;user-select:text!important}')
  const outlines = sheet('html,body{background:transparent!important}body *{outline:1px solid rgba(1,119,211,.6)!important;outline-offset:-1px!important;background:transparent!important;box-shadow:none!important;text-shadow:none!important}body img,body video,body canvas,body svg{opacity:.25!important}')
  // WebKit paints a large layer in tiles and cuts a blur or a drop shadow off at the edge of a tile. A frame with one in it gets a layer of
  // its own, which has no such edges. Such a layer is not painted again for a closer look, so close by sharp text comes first.
  const whole = sheet('html{will-change:opacity}')
  // A loose shape on the canvas has room around it, so that a thick line is not cut off. All places are said without it.
  const B = document.documentElement.hasAttribute('data-o-loose') ? 100 : 0
  if (B) base.insertRule(`html{position:absolute!important;left:${B}px!important;top:${B}px!important;width:calc(100% - ${2 * B}px)!important;height:calc(100% - ${2 * B}px)!important;overflow:visible!important}`)
  const now = { outlines: false, close: true }
  let blurred = false, held = []
  const dress = () => document.adoptedStyleSheets = [base, ...blurred && !now.close ? [whole] : [], ...now.outlines ? [outlines] : []]
  dress()
  if (navigator.vendor.startsWith('Apple')) addEventListener('DOMContentLoaded', () => {
    blurred = /[^-]filter:[^;}"]*(blur|shadow)\(/.test(document.documentElement.innerHTML)
    dress()
  })

  const at = id => id === 'body' ? document.body : document.querySelector(`[data-o="${id}"]`)
  const idOf = el => el?.closest('[data-o]')?.dataset.o
  const page = el => el === document.body || el === document.documentElement
  const styleOf = getComputedStyle
  const make = (html, inside) => {
    const svg = inside?.namespaceURI?.endsWith('svg') && inside.localName !== 'foreignObject', t = document.createElement('template')
    t.innerHTML = svg ? `<svg>${html}</svg>` : html
    return svg ? t.content.firstChild.firstChild : t.content.firstElementChild
  }

  /* ---- where things are ---- */

  // The corners of a box as drawn. The browser gives only the upright rectangle around it, but the middle of that is the
  // middle of the box, and the transforms of the element and everything around it say how its sides lie.
  function corners(el) {
    const r = el.getBoundingClientRect(), x = r.x + r.width / 2 - B, y = r.y + r.height / 2 - B
    let m, w, h
    if (el.ownerSVGElement) { const b = el.getBBox(); m = el.getScreenCTM(); w = b.width / 2; h = b.height / 2 }
    else { m = turned(el); [w, h] = size(el).map(v => v / 2) }
    return [[-w, -h], [w, -h], [w, h], [-w, h]].map(([a, b]) => [x + m.a * a + m.c * b, y + m.b * a + m.d * b])
  }
  // How large it is before it is turned. A drawing (svg) has no offsetWidth; there the style says it.
  function size(el) {
    if (el.offsetWidth !== undefined) return [el.offsetWidth, el.offsetHeight]
    const s = styleOf(el), r = el.getBoundingClientRect(), more = (...names) => s.boxSizing === 'border-box' ? 0 : names.reduce((n, k) => n + parseFloat(s[k]), 0)
    return el.ownerSVGElement || isNaN(parseFloat(s.width)) ? [r.width, r.height] : [parseFloat(s.width) + more('paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'), parseFloat(s.height) + more('paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth')]
  }
  function turned(el) {
    let m = new DOMMatrix
    for (let e = el; e; e = e.parentElement) {
      const s = styleOf(e), own = new DOMMatrix
      if (s.rotate !== 'none') own.multiplySelf(new DOMMatrix(`rotate(${s.rotate})`))
      if (s.scale !== 'none') own.multiplySelf(new DOMMatrix(`scale(${s.scale.replace(' ', ',')})`))
      if (s.transform !== 'none') own.multiplySelf(new DOMMatrix(s.transform))
      m = own.multiplySelf(m)
    }
    return m
  }
  const rect = el => { const r = el.getBoundingClientRect(); return [r.x - B, r.y - B, r.width, r.height] }
  // Placed by hand, or by what stands around it?
  const placed = s => s.position === 'absolute' || s.position === 'fixed'
  const row = s => /flex/.test(s.display) ? s.flexDirection.startsWith('row') : false
  function info(el) {
    const s = styleOf(el), p = el.parentElement, ps = p && styleOf(p), drawn = el.getAttribute('data-o-draw')
    return {
      id: el.dataset.o, tag: el.localName, quad: corners(el), rect: rect(el), w: size(el)[0], h: size(el)[1],
      turn: parseFloat(s.rotate) || 0, placed: placed(s), left: parseFloat(s.left) || 0, top: parseFloat(s.top) || 0,
      inline: s.display === 'inline' && !/^(img|svg|video|canvas)$/.test(el.localName), svg: !!el.ownerSVGElement, draw: drawn,
      extra: s.boxSizing === 'border-box' ? [0, 0] : [['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'], ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth']].map(all => all.reduce((n, k) => n + parseFloat(s[k]), 0)),
      group: el.hasAttribute('data-o-group'), locked: !!el.closest('[data-o-locked]'), text: textual(el), copy: el.dataset.oCopy,
      parent: p && { id: page(p) ? null : idOf(p), body: page(p), rect: rect(p), row: row(ps), display: ps.display }, path: path(el),
    }
  }
  const path = el => { const out = []; for (let e = el; e && !page(e); e = e.parentElement) if (e.dataset.o) out.push(e.dataset.o); return out }
  // Something to type in: it has words of its own, and nothing in it but what stands in a line of text.
  const textual = el => !el.ownerSVGElement && !/^(img|svg|video|canvas|input|select|textarea|iframe|hr|br)$/.test(el.localName)
    && ([...el.childNodes].some(n => n.nodeType === 3 && n.data.trim()) || /^(h[1-6]|p|span|a|li|label|button|strong|em|b|i)$/.test(el.localName) && !el.children.length)
    && [...el.querySelectorAll('*')].every(k => /^(inline|contents|none|list-item|block)$/.test(styleOf(k).display) && !/^(img|svg|video|canvas|input|div|section)$/.test(k.localName))

  // What a click picks: the element on top. What is locked is looked through; a group is picked as a whole, unless something in it is already.
  function hit({ x, y, picked = [], deeper, locked, skip = [] }) {
    for (const top of document.elementsFromPoint(x + B, y + B)) {
      if (page(top)) return null
      const el = top.closest('[data-o]')
      if (!el || page(el) || !locked && el.closest('[data-o-locked]') || skip.some(id => at(id)?.contains(el))) continue
      const own = el.closest('svg')?.closest('[data-o]') ?? el
      const chain = [own]
      for (let p = own.parentElement; p && !page(p); p = p.parentElement) if (p.dataset.o && (p.hasAttribute('data-o-group') || p.dataset.oCopy)) chain.unshift(p)
      const chosen = picked.map(at).filter(Boolean)
      const one = chain.find((g, i) => i === chain.length - 1 || !chosen.some(c => c !== g && g.contains(c)) && !(deeper && chosen.includes(g)))
      const link = top.closest('a[href]')
      return { ...info(one), link: link?.getAttribute('href') }
    }
    return null
  }

  /* ---- changes that come from the canvas ---- */

  const can = {
    hit, info: ids => ids.map(at).map(el => el && info(el)),
    how(how) { Object.assign(now, how); dress() },
    hold(on) {
      if (on && !held.length) { held = document.getAnimations().filter(a => a.playState === 'running'); held.forEach(a => a.pause()) }
      else if (!on) { held.forEach(a => a.play()); held = [] }
    },
    dress(css) { const s = document.querySelector('style[data-o-dress]'); if (s) s.textContent = css },
    patch(pieces) {
      can.look(null)
      for (const p of pieces) {
        const el = at(p.id)
        if (!el) continue
        if ('css' in p) el.textContent = p.css
        if (p.html) el.replaceWith(make(p.html, el.parentNode))
        if ('style' in p) p.style ? el.setAttribute('style', p.style) : el.removeAttribute('style')
        for (const [k, v] of Object.entries(p.attrs ?? {})) v === null ? el.removeAttribute(k) : el.setAttribute(k, v)
        if (!p.kids) continue
        const kids = p.kids.map(k => 'text' in k ? document.createTextNode(k.text ?? '') : at(k.id) ?? make(k.html ?? '', el)).filter(Boolean), stay = new Set(kids)
        // What a script of the frame made itself has no id: that stays.
        for (const n of [...el.childNodes]) if (!stay.has(n) && (n.nodeType !== 1 || n.dataset.o || el.typed)) n.remove()
        el.typed = false
        let last = null
        for (const k of kids) { const next = last ? last.nextSibling : el.firstChild; if (next !== k) el.insertBefore(k, next); last = k }
      }
    },
    // Style that is only tried: gone again with `null`, or when the real change comes.
    look(all) {
      for (const [el, was] of tried) was === null ? el.removeAttribute('style') : el.setAttribute('style', was)
      tried.clear()
      for (const [id, style] of Object.entries(all ?? {})) {
        const el = at(id)
        if (!el) continue
        tried.set(el, el.getAttribute('style'))
        for (const [k, v] of Object.entries(style)) v === null ? el.style.removeProperty(k) : el.style.setProperty(k, v, k === 'transition' ? 'important' : '')
      }
      return Object.keys(all ?? {}).map(at).map(el => el && info(el))
    },
    // For the panel: how each looks now, and what stands on the element itself.
    read: ({ ids, props }) => ids.map(at).map(el => {
      if (!el) return null
      const s = styleOf(el), own = {}, look = {}
      for (const k of el.style) own[k] = el.style.getPropertyValue(k)
      for (const k of props) look[k] = s.getPropertyValue(k)
      // A token that stands for all sides at once is that of each side.
      for (const [k, whole] of [['border-top-left-radius', 'border-radius'], ['column-gap', 'gap'], ['row-gap', 'gap'], ['padding-top', 'padding'], ['padding-left', 'padding']]) if (!own[k]) { const v = el.style.getPropertyValue(whole); if (/^var\([^()]*\)$/.test(v)) own[k] = v }
      const p = el.parentElement, kids = p ? [...p.children].filter(k => k.dataset.o) : []
      return { ...info(el), own, look, attrs: Object.fromEntries([...el.attributes].filter(a => a.name !== 'style').map(a => [a.name, a.value])), place: [kids.indexOf(el) + 1, kids.length], in: p?.localName, natural: el.naturalWidth && [el.naturalWidth, el.naturalHeight], words: el.children.length ? null : el.textContent }
    }),
    // The layers that a box touches: those on the outside, not what is in them.
    inside: ([x, y, w, h]) => [...document.body.children].filter(el => { const r = el.getBoundingClientRect(); return el.dataset.o && r.width && !el.closest('[data-o-locked],[data-o-hidden]') && r.x - B < x + w && r.right - B > x && r.y - B < y + h && r.bottom - B > y }).map(info),
    // What a moving layer can stand in line with: the box around it and what stands beside it.
    beside: ids => {
      const all = ids.map(at).filter(Boolean), p = all[0]?.parentElement
      if (!p) return []
      return [...page(p) ? [] : [rect(p)], ...[...p.children].filter(k => !all.includes(k) && k.dataset.o && !k.hasAttribute('data-o-hidden')).slice(0, 80).map(rect).filter(r => r[2] && r[3])]
    },
    // Where something would land in what is laid out by itself: in which box, before which of its children, and the line to show.
    drop({ x, y, skip }) {
      const moving = skip.map(at)
      let box = document.elementsFromPoint(x, y).find(el => el.dataset.o && !moving.some(m => m?.contains(el)) && !el.ownerSVGElement && holds(el)) ?? document.body
      // On the outer quarter of a box in a row or column one means beside it, not in it.
      for (let up = box.parentElement; up && !page(box) && holds(up); up = box.parentElement) {
        const r = box.getBoundingClientRect(), flat = row(styleOf(up)) || /grid/.test(styleOf(up).display), at = flat ? (x - r.x) / r.width : (y - r.y) / r.height
        if (at > 0.25 && at < 0.75 || !flat && r.height > 200 && at > 0.1 && at < 0.9) break
        box = up
      }
      const s = styleOf(box), across = row(s) || /grid/.test(s.display) && s.gridTemplateColumns.split(' ').length > 1
      const kids = [...box.children].filter(k => k.dataset.o && !moving.includes(k) && !placed(styleOf(k)) && !/^(style|script)$/.test(k.localName) && k.getBoundingClientRect().height)
      const rects = kids.map(k => k.getBoundingClientRect())
      let i = rects.findIndex(r => across ? y < r.top || y <= r.bottom && x < r.x + r.width / 2 : y < r.y + r.height / 2)
      if (i < 0) i = kids.length
      const [a, b, o] = [rects[i - 1], rects[i], box.getBoundingClientRect()], beside = across && a && b && a.bottom <= b.top ? (y > a.bottom ? [null, b] : [a, null]) : [a, b]
      const mid = (lo, hi, from, to) => lo !== undefined && hi !== undefined ? (lo + hi) / 2 : lo !== undefined ? lo + 3 : hi !== undefined ? hi - 3 : (from + to) / 2
      const near = beside[1] ?? beside[0] ?? o
      const line = across ? [mid(beside[0]?.right, beside[1]?.left, o.left, o.right), near.top, 0, near.height] : [near.left, mid(a?.bottom, b?.top, o.top, o.bottom), near.width, 0]
      // The place counts every node there, also text: before the child it is before.
      const before = kids[i]
      return { id: box.dataset.o, body: page(box), before: before?.dataset.o, line, rect: rect(box), loose: page(box) && [...box.children].every(k => placed(styleOf(k)) || /^(style|script)$/.test(k.localName)), at: [x - o.x - box.clientLeft + box.scrollLeft, y - o.y - box.clientTop + box.scrollTop] }
    },
    // The lines of a drawing, as text, with the points they are counted in.
    paths: id => [...at(id)?.querySelectorAll('path[d]') ?? []].map(p => ({ id: p.dataset.o, d: p.getAttribute('d'), view: at(id).viewBox?.baseVal?.width ? (v => [v.x, v.y, v.width, v.height])(at(id).viewBox.baseVal) : null })),
    carry, settle, edit, format, done, where, fits, selector,
  }
  const tried = new Map
  const holds = el => page(el) || !/^(p|h[1-6]|span|a|button|img|svg|input|label|video|canvas|b|i|em|strong|ul|ol|li|table|tr|td|th|tbody|thead|select|textarea)$/.test(el.localName) && !textual(el) && styleOf(el).display !== 'inline' && !el.closest('[data-o-copy]')

  /* ---- taking the look along: the rules that hold for an element, written so that they hold only there ---- */

  const inherited = ['color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-align', 'text-transform', 'white-space', 'list-style-type', 'direction', 'word-spacing']
  const seen = [...inherited, 'text-decoration-line', 'background-color', 'background-image', 'opacity', 'box-shadow', 'display', 'flex-direction', 'align-items', 'justify-content', 'row-gap', 'column-gap', 'box-sizing', 'max-width',
    ...['top', 'right', 'bottom', 'left'].flatMap(k => ['padding-' + k, 'margin-' + k, `border-${k}-width`, `border-${k}-style`, `border-${k}-color`]), ...['top-left', 'top-right', 'bottom-left', 'bottom-right'].map(k => `border-${k}-radius`)]
  const looks = el => [el, ...el.querySelectorAll('*')].filter(e => e.localName !== 'style' && !e.ownerSVGElement).map(e => { const s = styleOf(e); return seen.map(k => s.getPropertyValue(k)) })
  const cut = (text, signs) => { const out = ['']; let deep = 0; for (const c of text) { if ('(['.includes(c)) deep++; if (')]'.includes(c)) deep--; if (!deep && signs.includes(c)) out.push(c, ''); else out[out.length - 1] += c } return out }
  const bare = s => s.replace(/::?(before|after|hover|focus-visible|focus-within|focus|active|disabled|checked|placeholder|marker|selection|first-letter|first-line)\b/g, '')
  const all = (els, s) => { try { return els.filter(e => e.matches(bare(s).trim() || '*')) } catch { return [] } }
  function carry({ id }) {
    const el = at(id)
    if (!el) return null
    const els = [el, ...el.querySelectorAll('*')], out = [], names = new Set
    // ".hero h1" outside its hero is only "h1": what stood around it goes, but it still counts for which rule wins.
    // In a scope ".card" means one in it, not the outermost element itself: that is said apart.
    const both = s => { const parts = cut(s, ' >+~'); return s.includes(':scope') ? s : [s, [parts[0].replace(/(::[\w-]+)?$/, ':where(:scope)$1'), ...parts.slice(1)].join('')].join(',') }
    const short = selector => {
      const hits = all(els, selector)
      if (!hits.length) return null
      const parts = cut(selector.trim().replace(/\s*([>+~])\s*/g, '$1'), ' >+~')
      for (let i = parts.length - 1; i > 0; i -= 2) {
        const rest = parts.slice(i).join('')
        if (all(els, rest).length === hits.length) { const gone = parts.slice(0, i).join(''), n = r => (gone.match(r) ?? []).length; return rest.replace(/(::[\w-]+)?$/, ':not(#\\#)'.repeat(n(/#/g)) + ':not(.\\#)'.repeat(n(/\.|\[|(?<!:):(?!:)/g)) + '$1') }
      }
      return selector.replace(/(^|[\s>+~])(html|body|:root)(?=[\s,>+~.:[]|$)/g, '$1:scope')
    }
    const take = rules => [...rules].map(r => {
      if (r.selectorText) { const own = cut(r.selectorText, ',').filter(s => s !== ',').map(short).filter(Boolean).map(both).join(','); return own && own + r.cssText.slice(r.cssText.indexOf('{')) }
      if (r.cssRules && r.type !== 7) { const inner = take(r.cssRules); return inner && `${r.cssText.slice(0, r.cssText.indexOf('{'))}{${inner}}` }
      return ''
    }).join('')
    const own = [...document.styleSheets].filter(s => !s.ownerNode?.matches('[data-o-dress]') && !el.contains(s.ownerNode)), rules = own.flatMap(s => { try { return [...s.cssRules] } catch { return [] } })
    let css = take(rules)
    const s = styleOf(el), dress = document.querySelector('style[data-o-dress]')?.textContent ?? ''
    // Named values the rules use, unless they are tokens: those are everywhere. Values can use values.
    for (let text = css + el.outerHTML; text;) {
      const more = [...text.matchAll(/var\(\s*(--[\w-]+)|animation(?:-name)?:\s*([\w-]+)/g)].map(m => m[1] ?? m[2]).filter(n => !names.has(n))
      more.forEach(n => names.add(n))
      text = more.map(n => s.getPropertyValue(n)).join(' ')
      for (const n of more) if (!n.startsWith('--')) css += rules.filter(r => r.type === 7 && r.name === n).map(r => r.cssText).join('')
    }
    for (const n of names) if (n.startsWith('--') && !dress.includes(n + ':') && s.getPropertyValue(n)) out.push(`${n}:${s.getPropertyValue(n)}`)
    const plain = styleOf(document.documentElement)
    for (const k of inherited) { const v = styleOf(el.parentElement).getPropertyValue(k); if (v !== plain.getPropertyValue(k)) out.push(`${k}:${v}`) }
    return { css: css || out.length ? `@scope{:where(:scope){${out.join(';')}}${css}}` : '', rect: rect(el), w: el.offsetWidth, h: el.offsetHeight, looks: looks(el), ids: els.filter(e => e.localName !== 'style' && !e.ownerSVGElement).map(e => e.dataset.o) }
  }
  // The rules of the new home hold for it too. Tries it there, out of sight, and says for every element what has to be set to look as before.
  function settle({ html, css, looks: was, into }) {
    const el = make(html, document.body), home = at(into) ?? document.body
    if (css) el.prepend(Object.assign(document.createElement('style'), { textContent: css }))
    el.style.setProperty('visibility', 'hidden')
    home.append(el)
    const now = looks(el)
    el.remove()
    return was.map((a, i) => { const own = {}; seen.forEach((k, n) => { if (now[i] && a[n] !== now[i][n] && !/^margin|^(max-width|display)$/.test(k)) own['$' + k] = a[n] }); return own })
  }
  // The shortest way to say in CSS which element this is.
  function selector(id) {
    const out = []
    for (let e = at(id); e && e !== document.documentElement; e = e.parentElement) {
      if (e.id && document.querySelectorAll('#' + CSS.escape(e.id)).length === 1) { out.unshift('#' + CSS.escape(e.id)); break }
      const own = e.localName + [...e.classList].slice(0, 2).map(c => '.' + CSS.escape(c)).join(''), same = [...e.parentElement.children].filter(o => o.matches(own))
      out.unshift(same.length > 1 ? `${own}:nth-of-type(${[...e.parentElement.children].filter(o => o.localName === e.localName).indexOf(e) + 1})` : own)
      if (document.querySelectorAll(out.join(' > ')).length === 1) break
    }
    return out.join(' > ')
  }
  function fits() { const d = document.documentElement, b = document.body, r = document.createRange(); r.selectNodeContents(b); const box = r.getBoundingClientRect(); return [Math.max(b.scrollWidth, 0), Math.max(b.offsetHeight, b.scrollHeight === d.clientHeight ? 0 : b.scrollHeight), box.width, box.height] }

  /* ---- typing ---- */

  let typing, start
  const tell = m => parent.postMessage({ design: 1, ...m }, '*')
  function edit({ id, x, y, all }) {
    const el = at(id)
    if (!el) return false
    typing = el; start = el.innerHTML
    el.contentEditable = 'true'
    el.focus({ preventScroll: true })
    document.execCommand('styleWithCSS', false, true)
    document.execCommand('defaultParagraphSeparator', false, 'div')
    const spot = x !== undefined && !all && (document.caretRangeFromPoint?.(x + B, y + B) ?? null)
    const s = getSelection()
    if (spot && el.contains(spot.startContainer)) { s.removeAllRanges(); s.addRange(spot) } else s.selectAllChildren(el)
    say()
    return true
  }
  const kinds = ['bold', 'italic', 'underline', 'strikeThrough', 'insertUnorderedList', 'insertOrderedList']
  function where() {
    const s = getSelection(), n = s.anchorNode, el = n && (n.nodeType === 1 ? n : n.parentElement), c = el && styleOf(el)
    return typing && c && { on: kinds.filter(k => document.queryCommandState(k)), family: c.fontFamily, size: parseFloat(c.fontSize), weight: c.fontWeight, color: c.color, align: styleOf(typing).textAlign, link: el.closest('a')?.getAttribute('href') ?? '', rect: s.rangeCount && !s.isCollapsed ? rect(s.getRangeAt(0)) : rect(typing), all: s.isCollapsed, box: rect(typing) }
  }
  // What goes wrong here is told in full (the page itself may only hear "Script error"), and the asker still gets an answer.
  const safe = f => (...a) => { try { return f(...a) } catch (e) { tell({ error: `${e} ${e.stack}` }) } }
  const say = safe(() => typing && tell({ typing: where() }))
  // The browser knows bold, lists and links. What it does not know (a size, a font) goes round the selected words by hand.
  function format({ what, value }) {
    if (!typing) return
    if (what === 'style') {
      const [prop, v] = value, s = getSelection()
      if (s.isCollapsed) s.selectAllChildren(typing)
      document.execCommand('styleWithCSS', false, false)
      document.execCommand('fontName', false, 'o-mark')
      document.execCommand('styleWithCSS', false, true)
      for (const f of typing.querySelectorAll('font[face="o-mark"]')) {
        const span = document.createElement('span')
        span.style.setProperty(prop, v)
        span.append(...f.childNodes)
        span.querySelectorAll('*').forEach(k => { k.style.removeProperty(prop); if (!k.getAttribute('style')) k.removeAttribute('style') })
        f.replaceWith(span)
      }
    } else if (what === 'createLink' && !value) document.execCommand('unlink')
    else document.execCommand(what, false, value)
    say()
    return where()
  }
  function done() {
    if (!typing) return null
    const el = typing, seen = new Set
    typing = null
    el.removeAttribute('contenteditable')
    getSelection().removeAllRanges(); el.blur()
    const result = { id: el.dataset.o, same: el.innerHTML === start, empty: !el.textContent.trim() && !el.querySelector('img,svg'), h: el.offsetHeight, w: el.offsetWidth }
    for (const k of el.querySelectorAll('*')) { if (!k.getAttribute('style')) k.removeAttribute('style'); if (k.localName === 'span' && !k.attributes.length) k.replaceWith(...k.childNodes) }
    for (const k of el.querySelectorAll('[data-o]')) seen.has(k.dataset.o) ? k.removeAttribute('data-o') : seen.add(k.dataset.o)
    // What the browser made while typing has no id of its own. It gives way to what comes back from the canvas.
    if (!result.same) for (const k of [el, ...el.querySelectorAll('*')]) k.typed = true
    return { ...result, html: el.innerHTML }
  }
  document.addEventListener('selectionchange', say)
  document.addEventListener('input', say)
  document.addEventListener('paste', e => { if (typing) { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')) } })
  document.addEventListener('keydown', safe(e => {
    if (!typing) return tell({ key: { key: e.key, code: e.code, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey } })
    const mod = e.metaKey || e.ctrlKey
    if (e.key === 'Escape' || e.key === 'Enter' && mod) { e.preventDefault(); return tell({ finished: 1 }) }
    if (e.key === 'Enter' && !e.isComposing && !getSelection().anchorNode?.parentElement.closest('li')) { e.preventDefault(); document.execCommand('insertLineBreak') }
    const what = mod && { b: 'bold', i: 'italic', u: 'underline', 'shift x': 'strikeThrough', 'shift Digit7': 'insertOrderedList', 'shift Digit8': 'insertUnorderedList' }[(e.shiftKey ? 'shift ' : '') + (e.code.startsWith('Digit') ? e.code : e.key.toLowerCase())]
    if (what) { e.preventDefault(); format({ what }) }
    else if (mod && e.shiftKey && e.key.toLowerCase() === 'u') { e.preventDefault(); tell({ link: 1 }) }
  }), true)

  addEventListener('message', ({ source, data }) => {
    if (source !== parent || !data?.design) return
    const { n, what, with: value } = data, answer = safe(can[what] ?? (() => {}))(value)
    if (n) tell({ n, answer })
  })
})()
