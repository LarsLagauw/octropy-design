// The list of canvases, tabs, links, export and import.
const { files, exports: X, imports: I } = parts, first = S.path, list = () => [...document.querySelectorAll('#home .file')], home = first.replace(/[^/\\]+$/, '')
const f = frame('Tidewater, landing page')
const link = await files.linkTo(f.id)
ok('a link to a frame', /^octropy-design:\w{32}\/\d+@\d+$/.test(link), link)
await ask('edit', { c: S.c, things: [['set', f.id, { cover: true }]] }).then(r => parts.tell('changed', r.changed))
parts.tell('home'); await until(() => list().length)
ok('the list', !$('home').hidden && list().length >= 1 && document.body.classList.contains('home'), list().length)
parts.tell('new canvas'); await until(() => S.page && S.path !== first)
const second = S.path
ok('a new canvas opens', S.name === 'Untitled' && S.pages.length === 1 && $('home').hidden, S.name)
ok('two tabs', document.querySelectorAll('#bar .tab').length === 1)
parts.tell('rename canvas', 'My: plan'); await until(() => S.name === 'My- plan')
ok('renaming renames the file', S.path.endsWith('My- plan.design') && S.path !== second && (await ask('files', {})).some(f => f.name === 'My- plan'), S.path)
parts.tell('go to', link); await until(() => S.path === first && S.picked[0]?.f.name.startsWith('Tidewater'), 5000); await wait(100)
ok('the link leads there', S.path === first && S.picked[0]?.f.id === f.id, [S.path, S.picked.length])
const copy = await ask('duplicate', { path: first })
ok('a copy has another name, and its own link', copy.includes(' copy') && (await ask('where', { id: link.slice(15, 47) })) === first)
// In a real bin nothing of a test should land: only the other two are tried.
const all = await until(async () => { const l = await ask('files', { also: [first] }); return l.find(f => f.path === first)?.picture && l }, 6000)
ok('its picture is in the list', !!all, await ask('files', { also: [first] }))
// Out.
const t = frame('Tidewater, landing page'), big = await X.shoot({ f: t, id: null }, 2), bmp = await createImageBitmap(big)
ok('a frame as PNG', bmp.width === 2560 && bmp.height === 2800, [bmp.width, bmp.height])
const h1 = (await tree(t)).all.flatMap(function walk(o) { return [o, ...o.kids.flatMap(walk)] }).find(o => o.tag === 'h1')
const small = await createImageBitmap(await X.shoot({ f: t, id: h1.id })), c = document.createElement('canvas'); c.width = small.width; c.height = small.height; const x = c.getContext('2d'); x.drawImage(small, 0, 0)
const dots = x.getImageData(0, 0, c.width, c.height).data; let clear = 0, dark = 0; for (let i = 3; i < dots.length; i += 4) { if (dots[i] === 0) clear++; else if (dots[i] === 255) dark++ }
ok('a layer as PNG, with nothing behind it', clear > dark && dark > 500, [clear, dark, small.width])
const whole = await ask('html', { c: S.c, id: frame('Photo wall').id, whole: true })
ok('HTML with its pictures in it', whole.includes('data:image') && !whole.includes('/asset/') && !whole.includes('data-o='), whole.slice(0, 300))
ok('a CSS selector', await (async () => { const s = await talk(t, 'selector', h1.id); return s && !/undefined/.test(s) })(), await talk(t, 'selector', h1.id))
// In.
await pick([])
const png = new File([big], 'Photo.png', { type: 'image/png' }), n = S.frames.length
parts.show([-3000, -3000, -2000, -2000]); await drawn()
await I.take([png], [-2500, -2500]); await wait(200)
const p = S.picked[0]?.f
ok('a picture, loose', S.frames.length === n + 1 && p.loose && near(p.w / p.h, 2560 / 2800, 0.01) && (await html(p.id)).includes('asset/'), [p?.w, p?.h])
const drawing = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" width="400" height="200"><defs><linearGradient id="g"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs><style>.a{fill:#0a0}</style>
<g transform="translate(10 10) rotate(90 20 20)"><rect class="a" x="0" y="0" width="40" height="20" rx="4"/></g><circle id="Sun" cx="100" cy="50" r="30" fill="url(#g)" onclick="alert(1)"/><path d="M150 10l20 20h-20z" stroke="#00f" stroke-width="2" fill="none"/><text x="10" y="90" font-size="10" font-family="Arial">Hello</text><script>alert(1)</script></svg>`
const { layers, w, h } = await I.shapes(drawing)
ok('an SVG in its shapes', layers.length === 4 && w === 400 && h === 200, [layers?.length, w, h])
ok('turned and coloured', /left:60px;top:20px;width:40px;height:80px/.test(layers[0]) && layers[0].includes('rgb(0, 170, 0)'), layers[0])
ok('names and gradients stay, scripts go', layers[1].includes('data-o-name="Sun"') && layers[1].includes('linearGradient') && !layers.join().includes('alert'), layers[1])
ok('words are words', layers[3].includes('>Hello</div>') && layers[3].includes('font-size:20px'), layers[3])
await I.take([new File([drawing], 'Icon.svg', { type: 'image/svg+xml' })], [-2500, -1000]); await wait(200)
ok('as one group on the canvas', S.picked[0]?.f.loose && (await tree(S.picked[0].f)).all[0].kids.length === 4)
await I.take([new File(['<!DOCTYPE html><html><head><title>From outside</title></head><body style="margin:0"><div style="height:1500px">x</div></body></html>'], 'a.html', { type: 'text/html' })], [-2500, 1000]); await wait(300)
ok('HTML becomes a frame as high as it is', S.picked[0]?.f.name === 'From outside' && S.picked[0].f.h === 1500, [S.picked[0]?.f.name, S.picked[0]?.f.h])
await ask('duplicate', { path: S.path }); await parts.files.home()
// Only the one with nothing in it has none.
ok('the list makes the pictures that are missing', await until(() => [...document.querySelectorAll('.file')].filter(f => !f.querySelector('img')).map(f => f.querySelector('b').textContent).join() === 'My- plan', 9000), $('home').innerText.slice(0, 300))
