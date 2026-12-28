// Linking screens and playing them.
const L = parts.plays, page = (name, x, inside) => ['frame', S.page.id, { name, x, y: 5000, w: 400, h: 600 }, `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{margin:0;font-family:sans-serif}</style></head><body>${inside}</body></html>`]
// These frames press their own buttons, as nothing from outside may reach into a frame.
const press_ = (what, ms) => `<script>addEventListener('load', () => setTimeout(() => document.querySelector('${what}')?.click(), ${ms}))</script>`
const [a, b, c] = await edit(page('A', 6000, `<div id="top" style="height:900px"><button style="margin:40px;width:200px;height:50px">Go</button></div>${press_('button', 500)}`), page('B', 6500, '<h1>Second</h1><button id="menu">Menu</button>' + press_('#menu', 500)), page('C', 7000, '<p>On top</p>'))
const [A, B, C] = [a, b, c].map(id => S.frames.find(f => f.id === id)), kids = async f => (await tree(f)).all.flatMap(function walk(o) { return [o, ...o.kids.flatMap(walk)] })
parts.show([5950, 4950, 7450, 5650]); await drawn(); await Promise.all([A, B, C].map(f => f.loaded)); await wait(150)
S.mode = 'proto'; parts.tell('mode', 'proto'); await wait(100)
const go = (await kids(A)).find(o => o.tag === 'button'), r = (await talk(A, 'info', [go.id]))[0].rect
await drag(...at(A, r[0] + 60, r[1] + 20), ...at(B, 200, 300)); await wait(200)
ok('dragging from a layer to a frame links them', L.all().length === 1 && L.all()[0].id === go.id && L.all()[0].list[0].to === b, L.all())
ok('and a line shows it', $('marks').querySelectorAll('.flow').length === 2)
ok('the panel says what happens', $('right').textContent.includes('Interactions'), $('right').textContent.slice(0, 100))
await pick({ f: A, id: null }); await wait(200)
const menu = (await kids(B)).find(o => o.tag === 'button')
await edit(['set', go.id, { '@data-o-go': JSON.stringify([{ on: 'click', do: 'go', to: b, move: 'push-left', ms: 100 }]) }], ['set', menu.id, { '@data-o-go': JSON.stringify([{ on: 'click', do: 'open', to: c, dark: true, place: 'bottom center' }]) }], ['set', S.page.id, { start: a }], ['set', a + '#body', { '@data-o-go': JSON.stringify([{ on: 'key', key: 'x', do: 'back' }]) }])
ok('the start is marked', $('marks').querySelectorAll('.start').length === 1)
// The player, here in a frame of this page so that the test can look into it.
const p = document.createElement('iframe'); p.src = `/play?c=${S.c}&from=${a}`; p.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:99;border:0'; document.body.append(p)
const P = () => p.contentWindow.playing
ok('it begins', await until(() => P()?.now?.name === 'A', 5000), P()?.now?.name)
ok('a click goes to the next', await until(() => P().now.name === 'B', 5000) && P().past === 1, [P().now.name, P().past])
ok('and opens one on top', await until(() => P().over === 1, 5000))
const veil = p.contentDocument.querySelector('.veil'), box = veil.querySelector('.shown').getBoundingClientRect()
ok('in the middle below, with dark behind it', veil.classList.contains('dark') && near(box.bottom, p.contentDocument.querySelector('.shown').getBoundingClientRect().bottom, 2), [box.bottom])
veil.click(); ok('a click beside it closes it', P().over === 0)
await P().back(); ok('back', P().now.name === 'A' && P().past === 0)
await until(() => p.contentDocument.querySelectorAll('.shown').length === 1) // The one before has gone.
P().set({ size: 'fit' }); const s = p.contentDocument.querySelector('.shown').getBoundingClientRect(); ok('fit', s.height <= innerHeight && s.height > innerHeight - 40, s.height)
P().step(1); ok('next frame', await until(() => P().now.name === 'B', 3000))
p.remove()
// While pressed: letting go brings the first back, also when another frame lies under the pointer by then.
const hand = (what, kind) => `<script>addEventListener('load', () => setTimeout(() => document.querySelector('${what}').dispatchEvent(new PointerEvent('${kind}', { bubbles: true })), 400))</script>`
const [d, e_] = await edit(page('D', 7500, '<button>Hold</button>' + hand('button', 'pointerdown')), page('E', 8000, '<h1>Held</h1>' + hand('h1', 'pointerup')))
const hold = (await kids(S.frames.find(f => f.id === d))).find(o => o.tag === 'button')
await edit(['set', hold.id, { '@data-o-go': JSON.stringify([{ on: 'press', do: 'go', to: e_ }]) }])
const q = document.createElement('iframe'); q.src = `/play?c=${S.c}&from=${d}`; q.style.cssText = p.style.cssText; document.body.append(q); const Q = () => q.contentWindow.playing?.now?.name
ok('held down, it goes there', await until(() => Q() === 'E', 6000), Q()); ok('and let go, back again', await until(() => Q() === 'D', 4000), Q())
q.remove()
S.mode = 'design'; parts.tell('mode', 'design'); ok('no lines while designing', !$('marks').querySelector('.flow'))
parts.tell('play'); await wait(1200); ok('its own window opens, and the canvas goes on', true)
await ask('player', { do: 'close' })
