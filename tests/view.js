// Moving around on the ten test frames: where everything ends up.
const view = () => ({ ...parts.cam }), w = innerWidth, h = innerHeight, count = () => document.querySelectorAll('#world iframe').length
const wheel = async (deltaX, deltaY, more = {}) => { $('stage').dispatchEvent(new WheelEvent('wheel', { deltaX, deltaY, clientX: 500, clientY: 300, bubbles: true, cancelable: true, ...more })); await drawn() }
const under = (v, x, y) => [(x - v.x) / v.z, (y - v.y) / v.z]
const down = k => { dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); return wait(20) }, up = k => { dispatchEvent(new KeyboardEvent('keyup', { key: k, bubbles: true })); return wait(20) }
await key('!', { code: 'Digit1', shiftKey: true }); await drawn()
const fit = view()
ok('ten frames, all in view', count() === 10 && fit.x >= 300 && fit.x + 4660 * fit.z <= w - 79, fit)
let a = view(), b; await wheel(100, 40); b = view()
ok('the wheel moves the canvas', near(b.x, a.x - 100) && near(b.y, a.y - 40) && b.z === a.z, [a, b])
a = view(); await wheel(0, 60, { shiftKey: true }); b = view()
ok('shift turns the wheel sideways', near(b.x, a.x - 60) && near(b.y, a.y), [a, b])
a = view(); await wheel(0, -30, { ctrlKey: true }); b = view()
const p = under(a, 500, 300), q = under(b, 500, 300)
ok('zooms around the pointer, as fast as doop', near(p[0], q[0]) && near(p[1], q[1]) && near(b.z / a.z, Math.exp(0.3), 0.01), [p, q, b.z / a.z])
a = view(); await wheel(0, -500, { ctrlKey: true }); b = view()
ok('one turn of a mouse wheel does not jump', near(b.z / a.z, Math.exp(0.4), 0.01), b.z / a.z)
await key('0', mod); ok('100%', near(view().z, 1, 0.001) && $('percent').textContent === '100%', [view(), $('percent').textContent])
await key('=', mod); ok('a step closer is a quarter', near(view().z, 1.25, 0.001), view())
for (let i = 0; i < 20; i++) await wheel(0, -40, { ctrlKey: true })
ok('1600% at most', near(view().z, 16, 0.001), view())
ok('dots of the canvas show', !$('pixels').hidden && getComputedStyle($('pixels')).opacity === '1')
await wait(200); ok('sharp at rest: painted at the size it is shown', $('world').style.transform.endsWith('scale(1)'), $('world').style.transform)
ok('frames out of view are taken out', count() < 10, count())
for (let i = 0; i < 20; i++) await wheel(0, 40, { ctrlKey: true })
ok('8% at least', near(view().z, 0.08, 0.001), view())
await key('!', { code: 'Digit1', shiftKey: true }); await drawn(); b = view()
ok('back to everything', near(b.z, fit.z, 0.001) && near(b.x, fit.x) && count() === 10, [fit, b])
await down(' '); a = view(); await drag(600, 300, 680, 250); b = view(); await up(' ')
ok('space and dragging moves', near(b.x, a.x + 80) && near(b.y, a.y - 50), [a, b])
a = view(); await drag(400, 850, 480, 880); b = view(); ok('without space it does not', near(b.x, a.x) && near(b.y, a.y), [a, b])
a = view(); await drag(600, 300, 640, 300, { button: 1 }); b = view(); ok('the middle button moves', near(b.x, a.x + 40), [a, b])
await down('z'); a = view(); await click(500, 300); await drawn(); b = view()
ok('z and a click: twice as close', near(b.z, a.z * 2, 0.001) && near(under(a, 500, 300)[0], under(b, 500, 300)[0]), [a, b])
a = view(); await drag(500, 200, 700, 300); await drawn(); b = view(); await up('z')
ok('z and a box: the box fills the window', b.z > a.z * 2, [a, b])
await pick([]); await key('n'); await drawn(); b = view(); const [rx, , rw] = parts.room()
ok('n goes to the first frame', near(b.x + 640 * b.z, rx + rw / 2, 1), b)
await key('n'); await drawn(); b = view(); ok('and to the next in the row', near(b.x + (1380 + 720) * b.z, rx + rw / 2, 1), b)
a = view(); await key('End'); await drawn(); b = view(); ok('end goes on without zooming', b.z === a.z && b.x !== a.x, [a, b])
await key('r', { shiftKey: true }); ok('rulers', !$('rulers').hidden && $('across').width > 1000 && getComputedStyle($('row')).left === '34px' && $('down').getBoundingClientRect().top === 60)
const seen = id => $(id).getClientRects().length > 0
await key('.', mod); ok('the interface goes away', !seen('bar') && !seen('zoom') && !seen('left') && !seen('rulers'))
await key('.', mod); await key('r', { shiftKey: true }); ok('and comes back', seen('bar') && $('rulers').hidden)
$('percent').click(); await wait(50)
const field = document.querySelector('#menu input'); field.value = '33'; field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await wait(100)
ok('typing a zoom', near(view().z, 0.33, 0.001), view())
await wait(400); ok('the view is remembered', near(parts.kept.get(`view ${S.path} ${S.page.id}`).z, 0.33, 0.001))
dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true, cancelable: true, ...mod })); await wait(80)
const find = document.querySelector('.palette input'); find.value = 'zoom 200'; find.dispatchEvent(new Event('input')); find.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await wait(80)
ok('a command by its name', near(view().z, 2, 0.001) && !document.querySelector('.palette'), view())
$('search').click(); const seek = await until(() => document.querySelector('.palette input')); seek.value = 'checkout'; seek.dispatchEvent(new Event('input')); seek.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
ok('the search at the top finds a frame', await until(() => S.picked[0]?.f.name === 'Checkout form' && !S.picked[0].id), S.picked[0]?.f.name)
ok('what is selected stands on the right', await until(() => $('right').textContent.includes('Fit to content')))
await pick([]); ok('and otherwise the agents', await until(() => /No agents yet/.test($('right').textContent)), $('right').textContent.slice(0, 60))
$('right').querySelector('[aria-label=Rules]').click(); await until(() => /What agents have to keep to/.test($('right').textContent)); $('right').querySelector('[aria-label="Hide this panel"]').click()
ok('a closed panel leaves its buttons', await until(() => $('right').hidden && !$('rail').hidden && $('rail').querySelectorAll('button').length === 4)); $('rail').querySelector('[aria-label=Agents]').click(); await until(() => !$('right').hidden && $('rail').hidden)
const words = $('left').querySelector('.search input'), listed = () => [...$('left').querySelectorAll('.tree .row .name')].map(n => n.textContent); words.value = 'poster'; words.dispatchEvent(new Event('input'))
ok('looking for a layer', await until(() => listed().includes('Festival poster') && !listed().includes('Checkout form')), listed()); words.value = ''; words.dispatchEvent(new Event('input')); await until(() => listed().length >= 10)
// Every window that opens over the canvas stands in it whole, and none has to be scrolled sideways.
for (const name of ['shortcuts', 'settings', 'export', 'share']) {
  await run(name); const d = await until(() => document.querySelector('dialog[open]')), b = d.getBoundingClientRect()
  ok(`the window of ${name}`, b.width > 300 && b.height > 90 && b.top >= 0 && b.bottom <= innerHeight && d.scrollWidth <= d.clientWidth, [b.width, b.height, d.scrollWidth])
  d.close(); await wait(30)
}
// Between the panels there is always room for the tools and the zoom, however wide the panels are.
await pick({ f: S.frames[0], id: null }); await until(() => !$('right').hidden)
for (const wide of [264, 380, 470].map(w => Math.min(w, (innerWidth - 440) / 2 | 0) + 'px')) {
  for (const side of ['--left', '--right']) document.body.style.setProperty(side, wide)
  await wait(30); const [l, r, t, z] = ['left', 'right', 'tools', 'zoom'].map(i => $(i).getBoundingClientRect())
  ok(`tools and zoom between panels of ${wide}`, t.left >= l.right && t.right <= r.left && z.right <= r.left && (z.left >= t.right || z.bottom <= t.top), [l.right, t.left, t.right, z.left, z.bottom, t.top, r.left])
}
parts.tell('options')
// Everything is white, whatever the computer is set to; frame names can be read on that and on any colour of a page.
const white = 'rgb(255, 255, 255)', paper = e => getComputedStyle(e).backgroundColor, tone = () => getComputedStyle(S.frames[0].label).color
ok('the canvas, the list and the panels are white', [document.body, $('home'), $('left'), $('right'), $('tools')].every(e => paper(e) === white && getComputedStyle(e).backgroundImage === 'none') && tone() !== white, [paper(document.body), tone()])
const night = () => getComputedStyle(document.body).backgroundColor
$('top').querySelector('[aria-label="Dark or light"]').click(); await wait(100); ok('one press and it is dark, the bar at the top too', night() === 'rgb(14, 14, 14)' && paper($('top')) === night() && tone() !== white, [night(), paper($('top'))])
$('top').querySelector('[aria-label="Dark or light"]').click(); await wait(100); ok('and another and it is white', night() === white && paper($('top')) === white, night())
ok('a frame has an edge of one pixel at every zoom', [0.5, 1, 4].every(z => { parts.look({ ...parts.cam, z }, true); const f = S.frames.find(f => f.el.isConnected); return !f || near(parseFloat(f.el.style.getPropertyValue('--hair')) * z, 1, 1) }))
for (const [colour, dark] of [['#f4f4f2', true], ['#101014', false]]) { await edit(['set', S.page.id, { color: colour }]); await wait(30); ok(`and on ${colour}`, (tone() !== 'rgb(255, 255, 255)') === dark, tone()) }
await pick([]); parts.tell('set mode', 'proto'); await until(() => /Background/.test($('right').textContent) && $('right').querySelector('[aria-label=Remove]')); $('right').querySelector('[aria-label=Remove]').click()
ok('without a colour the page is white again', await until(() => $('right').querySelector('.field.colour input')?.value.toUpperCase().includes('FFFFFF') && !$('stage').style.background && !S.page.color), [$('right').textContent, $('right').querySelector('.field.colour input')?.value])
