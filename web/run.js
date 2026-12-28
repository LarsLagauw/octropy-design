(() => {
  // In every frame of a prototype that plays. It says what somebody did; the player around it decides what happens.
  document.currentScript.remove()
  const say = m => parent.postMessage({ play: 1, ...m }, '*'), all = () => document.querySelectorAll('[data-o-go]')
  const list = e => { try { return JSON.parse(e.dataset.oGo) } catch { return [] } }
  const of = (target, on) => { for (let e = target.closest?.('[data-o-go]'); e; e = e.parentElement?.closest('[data-o-go]')) { const one = list(e).filter(g => (g.on ?? 'click') === on); if (one.length) return one } return [] }
  const go = (all, e) => all.forEach(g => say({ go: g, at: e && [e.clientX, e.clientY] }))
  let over = null
  addEventListener('click', e => {
    say({ click: 1 })
    const all = of(e.target, 'click'), a = e.target.closest?.('a[href]')
    if (all.length) { e.preventDefault(); return go(all, e) }
    if (!a) return
    const href = a.getAttribute('href')
    if (href.startsWith('#frame=')) { e.preventDefault(); say({ go: { do: 'go', to: href.slice(7) } }) }
    else if (/^(https?:|mailto:)/.test(href)) { e.preventDefault(); say({ go: { do: 'url', to: href } }) }
  }, true)
  addEventListener('pointerover', e => { const e_ = e.target.closest?.('[data-o-go]'); if (e_ === over) return; over = e_; if (e_) go(of(e_, 'hover'), e) }, true)
  addEventListener('pointerdown', e => { const all = of(e.target, 'press'); if (all.length) go(all, e) }, true)
  addEventListener('pointerup', () => say({ up: 1 }), true)
  addEventListener('keydown', e => {
    if (e.key === 'Escape') return say({ key: e.key })
    if (e.target.matches?.('input,textarea,select,[contenteditable]')) return
    let any = false
    for (const x of all()) for (const g of list(x)) if (g.on === 'key' && g.key?.toLowerCase() === e.key.toLowerCase()) { any = true; say({ go: g }) }
    any ? e.preventDefault() : say({ key: e.key })
  }, true)
  addEventListener('mouseup', e => e.button === 3 && say({ go: { do: 'back' } }))
  addEventListener('load', () => {
    for (const x of all()) for (const g of list(x)) if (g.on === 'after') setTimeout(() => say({ go: g }), g.wait ?? 1000)
    say({ ready: 1, high: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight) })
  })
  let soon; addEventListener('scroll', () => { clearTimeout(soon); soon = setTimeout(() => say({ scroll: [scrollX, scrollY] }), 60) })
  const spots = document.createElement('style'); spots.textContent = '[data-o-go]{outline:2px solid #2f80ff!important;outline-offset:1px;background-image:linear-gradient(rgb(47 128 255/.14),rgb(47 128 255/.14))!important}'
  addEventListener('message', ({ data, source }) => {
    if (source !== parent || !data?.play) return
    if (data.scroll) scrollTo(...data.scroll)
    if (data.to) document.querySelector(`[data-o="${data.to}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    if ('spots' in data) data.spots ? document.documentElement.append(spots) : spots.remove()
  })
})()
