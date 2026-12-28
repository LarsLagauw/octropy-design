(only => {
  // Looks at a drawn frame for an agent: what is in it, and what is probably wrong.
  const at = only && document.querySelector(`[data-o="${only}"]`), box = r => [r.x, r.y, r.width, r.height].map(v => Math.round(v * 10) / 10)
  if (only) { const r = at?.getBoundingClientRect(); return { rect: r && r.width && r.height ? box(r) : null } }
  const d = document.documentElement, b = document.body, height = Math.max(b.scrollHeight === d.clientHeight ? b.offsetHeight : b.scrollHeight, ...[...b.children].map(e => e.getBoundingClientRect().bottom)), problems = [], count = {}, add = (k, v) => { count[k] ??= {}; count[k][v] = (count[k][v] ?? 0) + 1 }
  const say = (e, what) => problems.length < 40 && problems.push({ what, where: e.localName + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/)[0] : ''), text: (e.innerText ?? '').trim().slice(0, 60), box: box(e.getBoundingClientRect()) })
  const rgb = c => { const m = c.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0]; return /^rgba?/.test(c) ? [m[0], m[1], m[2], m[3] ?? 1] : null }, light = c => { const [r, g, b] = c.map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const behind = e => { for (; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.backgroundImage !== 'none') return null; const c = rgb(s.backgroundColor); if (!c) return null; if (c[3] > 0.95) return c; if (c[3] > 0) return null } return [255, 255, 255, 1] }
  const texts = []
  for (const e of b.querySelectorAll('*')) {
    const s = getComputedStyle(e), r = e.getBoundingClientRect()
    if (!r.width || !r.height || s.visibility === 'hidden' || +s.opacity === 0) continue
    if (r.right > innerWidth + 1 && !e.closest('svg') && getComputedStyle(e.parentElement).overflowX === 'visible') say(e, `sticks out of the frame on the right by ${Math.round(r.right - innerWidth)}`)
    if (e.localName === 'img' && e.complete && !e.naturalWidth) say(e, 'picture does not load')
    if (s.backgroundColor !== 'rgba(0, 0, 0, 0)') add('backgrounds', s.backgroundColor)
    if (![...e.childNodes].some(n => n.nodeType === 3 && n.data.trim())) continue
    add('text colours', s.color); add('fonts', s.fontFamily.split(',')[0].replace(/["']/g, '') + ' ' + s.fontWeight); add('sizes', s.fontSize)
    if (e.scrollWidth > e.clientWidth + 1 && s.overflowX !== 'visible' && s.display !== 'inline') say(e, 'text is cut off at the side')
    if (e.scrollHeight > e.clientHeight + 2 && /hidden|clip/.test(s.overflowY) && s.display !== 'inline') say(e, 'text is cut off below')
    const size = parseFloat(s.fontSize), front = rgb(s.color), back = behind(e)
    if (size < 11) say(e, `very small text (${size}px)`)
    if (front && back && front[3] > 0.9 && s.webkitTextFillColor === s.color) { const [x, y] = [light(front), light(back)].sort((a, b) => b - a), c = (x + 0.05) / (y + 0.05); if (c < (size >= 24 || size >= 18.5 && +s.fontWeight >= 700 ? 3 : 4.5)) say(e, `weak contrast (${c.toFixed(1)} to 1)`) }
    if (texts.length < 300 && s.position !== 'fixed') texts.push([e, r])
  }
  texts.forEach(([a, p], i) => texts.slice(i + 1).forEach(([b, q]) => { if (a.contains(b) || b.contains(a)) return; const w = Math.min(p.right, q.right) - Math.max(p.left, q.left), h = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top); if (w > 6 && h > 6 && w * h > 0.3 * Math.min(p.width * p.height, q.width * q.height)) say(a, `lies over other text: “${b.innerText.trim().slice(0, 40)}”`) }))
  if (height > innerHeight + 2) problems.unshift({ what: `the content is ${Math.ceil(height)} high and the frame ${innerHeight}: update_frame with fit` })
  const top = Object.fromEntries(Object.entries(count).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).sort((a, b) => b[1] - a[1]).slice(0, 12))]))
  return { width: innerWidth, height: Math.ceil(height), problems, ...top }
})
