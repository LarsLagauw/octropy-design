// What the tests use to work with the app as a hand does. Runs in the page itself, before the test.
const { S, $, talk, toScreen, toCanvas, outof, run, pick, infos, tree, edit, ask, measure } = parts
const say = text => fetch('/do/say', { method: 'POST', headers: { 'x-key': document.querySelector('meta[name=key]').content }, body: text })
const sleep = ms => new Promise(done => setTimeout(done, ms)), wait = ms => ms < 100 ? sleep(ms) : quiet(ms)
const drawn = async (n = 3) => { for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame) }
let bad = 0
// The real mouse stays out of it: another window that opens under it is enough to make it speak.
for (const kind of ['pointermove', 'pointerdown', 'pointerup', 'mousemove', 'wheel', 'blur']) addEventListener(kind, e => e.isTrusted && e.stopImmediatePropagation(), true)
const ok = (what, is, more = '') => { if (!is) bad++; return say(`${is ? 'ok  ' : 'BAD '} ${what} ${is ? '' : typeof more === 'string' ? more : JSON.stringify(more)}`) }
const until = async (is, ms = 3000) => { const end = performance.now() + ms; let v; while (!(v = await is()) && performance.now() < end) await wait(15); return v }
const near = (a, b, by = 1) => Math.abs(a - b) <= by
// How far off a hand can be: a pointer stands on whole points of the screen, on some systems.
const off = () => Math.max(3, 1.6 / parts.cam.z)
const point = (type, x, y, more = {}) => ($('stage').contains(more.on) ? more.on : $('stage')).dispatchEvent(new PointerEvent(type, { pointerId: 1, bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1, ...more }))
$('stage').setPointerCapture = () => {}; $('stage').releasePointerCapture = () => {} // There is no real pointer to hold.
// A slow computer needs longer: until nothing is being asked any more and the frames have answered.
let busy = 0, since = 0; const fetch_ = fetch
globalThis.fetch = async (...a) => { const counts = !/shoot|say/.test(a[0]); busy += counts; try { return await fetch_(...a) } finally { busy -= counts; if (counts) since = performance.now() } }
const quiet = async ms => { await sleep(ms); do { await Promise.all(S.frames.filter(f => f.el?.isConnected && !f.stuck).map(f => Promise.race([Promise.resolve(f.loaded).then(() => talk(f, 'info', [])), sleep(1500)]))); await Promise.race([drawn(2), sleep(1000)]) } while (busy || performance.now() - since < 25) }
const click = async (x, y, more) => { point('pointerdown', x, y, more); await wait(10); point('pointerup', x, y, more); await quiet(40) }
const double = async (x, y, more) => { await click(x, y, more); await click(x, y, more); $('stage').dispatchEvent(new MouseEvent('dblclick', { clientX: x, clientY: y, bubbles: true, ...more })); await quiet(80) }
const hover = async (x, y, more) => { point('pointermove', x, y, { buttons: 0, ...more }); await wait(60) }
// ⌃ lets go of the lines while moving; where it is also the ⌘ of the Mac, it is pressed after the mouse.
const drag = async (x, y, X, Y, more) => { point('pointerdown', x, y, /Mac/.test(navigator.platform) ? more : { ...more, ctrlKey: false }); await wait(30); for (let i = 1; i <= 5; i++) { point('pointermove', x + (X - x) * i / 5, y + (Y - y) * i / 5, more); await wait(25) } await quiet(40); point('pointerup', X, Y, more); await quiet(80) }
const key = async (k, more = {}) => { dispatchEvent(new KeyboardEvent('keydown', { key: k, code: more.code ?? (/^[a-z]$/i.test(k) ? 'Key' + k.toUpperCase() : /^\d$/.test(k) ? 'Digit' + k : k), bubbles: true, cancelable: true, ...more })); dispatchEvent(new KeyboardEvent('keyup', { key: k, bubbles: true, ...more })); await quiet(50) }
const mod = /Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true }
const at = (f, x, y) => toScreen(outof(f, [x, y]))
const html = id => ask('html', { c: S.c, id })
const frame = name => S.frames.find(f => f.name === name)
const over = async () => { await say(bad ? `${bad} BAD` : 'ALL GOOD'); localStorage.clear(); ask('quit') }
