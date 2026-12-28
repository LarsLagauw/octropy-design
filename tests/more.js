// Fonts, finding, versions, cropping, PDF.
const { finds: F, crops: K, exports: X, imports: I } = parts, f = frame('Tidewater, landing page'), all = async f => (await tree(f)).all.flatMap(function walk(o) { return [o, ...o.kids.flatMap(walk)] })
const look = async (f, id, ...props) => (await talk(f, 'read', { ids: [id], props }))?.[0]
// Finding: words in texts and names, on pages that are not open too.
const words = async (w, more = {}) => { Object.assign(F.how, { words: w, kind: 'all', case: false, whole: false, ...more }); await F.look(); return F.found() }
const tide = await words('tide'), whole = await words('tide', { whole: true }), upper = await words('Tide', { case: true })
ok('finds words, in capitals or not', tide.length > whole.length && whole.length >= 1 && upper.length >= 1 && upper.length < tide.length, [tide.length, whole.length, upper.length])
ok('names of frames', (await words('landing', { kind: 'frame' })).length === 1)
await words('Harmonic'); await F.step(1)
ok('goes there', S.picked[0]?.f === f && S.picked[0].id === F.found()[0].part, S.picked)
F.how.to = 'Exact'; await F.replace()
ok('replaces one', (await html(S.picked[0]?.id ?? f.id)).includes('Exact predictions') || (await html(f.id)).includes('Exact predictions'))
const n = (await words('the')).filter(h => h.frame === f.id).length; F.how.to = 'THE_'
await F.replaceAll(); const after = await html(f.id)
ok('replaces all in one step', n > 3 && (await words('THE_')).length >= n, [n, F.found().length])
await run('undo'); ok('and takes it back in one', !(await html(f.id)).includes('THE_'))
// A change after approval has to be looked at again.
await edit(['set', f.id, { status: 'approved' }]); await edit(['set', f.id, { x: f.x + 5 }])
ok('moving a frame is no change of it', f.status === 'approved', f.status)
const h1 = (await all(f)).find(o => o.tag === 'h1')
await edit(['set', h1.id, { $color: '#123456' }]); ok('a change after approval: review again', f.status === 'review', f.status)
// Versions.
await edit(['fill', h1.id, 'Something else'])
const list = await ask('versions', { c: S.c, id: f.id })
ok('versions, with who and when', list.length >= 1 && list[0].who && Date.now() / 1000 - list[0].when < 100, list.slice(0, 2))
const first = list.at(-1), old = await (await fetch(`/version/${S.c}/${f.id}/${first.v}`)).text()
ok('one can be looked at', old.includes('<h1') && !old.includes('Something else'), old.length)
const { changed } = await ask('restore', { c: S.c, id: f.id, v: first.v }); parts.tell('changed', changed)
ok('and brought back', (await html(f.id)).includes('Know the tide') && !(await html(f.id)).includes('Something else'))
await run('undo'); ok('what was there is kept', (await html(f.id)).includes('Something else'))
// Fonts.
const names = await ask('families', {})
ok('fonts of this computer', names.length > 5)
const mine = names.find(n => ['Avenir Next', 'DejaVu Sans', 'Segoe UI', 'Noto Sans', 'Arial'].includes(n)) ?? names[0]
const got = await ask('computer-font', { c: S.c, name: mine }), fonts = await ask('top', { c: S.c, kind: 'fonts' })
await edit(...got.map(g => ['part', fonts, 'font', { ...g, name: 'Kept font' }]))
await edit(['set', h1.id, { '$font-family': '"Kept font"' }]); await wait(300)
ok('a font kept in the canvas works', (await talk(f, 'fits')) && (await fetch('/frame/' + S.c + '/' + f.id).then(r => r.text())).includes('font-family:"Kept font"') && (await fetch('/asset/' + got[0].asset)).status === 200, got[0])
// Cropping.
const w = frame('Photo wall'), img = (await all(w)).find(o => o.tag === 'img')
parts.show([w.x, w.y, w.x + w.w, w.y + w.h]); await drawn(); await w.loaded; await wait(200)
const before = (await talk(w, 'info', [img.id]))[0]
parts.tell('crop', { f: w, id: img.id }); await until(K.cropping)
const c = K.cropping(), was = { ...c.pic }
ok('the picture shows whole', c.pic.w >= c.box.w - 1 && c.pic.h >= c.box.h - 1 && !!document.querySelector('#crop .ghost'), c.pic)
K.zoom(2); ok('it can be larger', near(K.cropping().pic.w, was.w * 2, 0.5))
const [x, y] = at(w, before.rect[0] + before.rect[2] / 2, before.rect[1] + before.rect[3] / 2), over_ = document.querySelector('#crop .ghost')
const pull = (t, x, y) => (t === 'pointerdown' ? over_ : $('stage')).dispatchEvent(new PointerEvent(t, { pointerId: 1, bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: 1 }))
const p0 = K.cropping().pic.x; pull('pointerdown', x, y); await wait(30); pull('pointermove', x + 25, y); await wait(30); pull('pointermove', x + 30, y); await wait(30); pull('pointerup', x + 30, y); await wait(60)
ok('and be moved', near(K.cropping().pic.x - p0, 30 / parts.cam.z, 4), [K.cropping().pic.x - p0, 30 / parts.cam.z])
await key('Enter'); await wait(300)
const now = (await talk(w, 'info', [S.picked[0].id]))[0], l = await look(w, S.picked[0].id, 'background-size', 'background-image')
ok('enter keeps it, in the same box', near(now.w, before.w) && near(now.h, before.h) && l.look['background-image'].includes('/asset/') && parseFloat(l.look['background-size']) > 150, [now.w, before.w, l.look])
await run('undo'); ok('one step back', (await html(w.id)).split('<img').length > 2)
// A PDF of ours, back in.
const key_ = document.querySelector('meta[name=key]').content, pdf = await (await fetch('/do/shoot', { method: 'POST', headers: { 'x-key': key_ }, body: JSON.stringify({ c: S.c, pdf: [f.id, frame('Checkout form').id] }) })).blob()
ok('a PDF', (await pdf.slice(0, 5).text()) === '%PDF-', pdf.size)
await I.take([new File([pdf], 'Out.pdf', { type: 'application/pdf' })], [0, 5000]); await until(() => S.picked.length === 2, 8000)
const [a, b] = S.picked.map(p => p.f), page = await html(a.id) + await html(b.id)
ok('its pages are frames of the same size', S.picked.length === 2 && near(a.w, f.w, 2) && near(a.h, f.h, 2), [a?.w, a?.h])
ok('with real text in its own font', />[^<]*(Something else|Delivery)/.test(page) && page.includes('@font-face') && page.includes('data-o-draw="text"'), page.slice(0, 200))
// Following a link, and statuses of its own.
await edit(['set', h1.id, { '@href': null }]); const link = (await all(f)).find(o => o.tag === 'a' || o.tag === 'nav')
const g2 = frame('Checkout form'), [a2] = await edit(['add', f.id + '#body', null, `<a href="#frame=${g2.id}" style="position:absolute;left:20px;top:20px;width:200px;height:60px;background:#eee">There</a>`])
parts.show([f.x, f.y, f.x + f.w, f.y + f.h]); await drawn(); await f.loaded; await pick({ f, id: null }); await wait(100)
await click(...at(f, 100, 50), mod); ok('⌘ on a link goes there', await until(() => S.picked[0]?.f.id === g2.id, 2000), S.picked[0])
await ask('setting', { c: S.c, key: 'statuses', value: [{ name: 'With legal', color: '#aa00ff' }] }).then(r => Object.assign(S, r.outline))
await edit(['set', g2.id, { status: 'With legal' }]); await pick({ f: g2, id: null }); await wait(150)
ok('an own status', $('right').textContent.includes('With legal'))
ok('undoing has a name too', (await ask('notes', { c: S.c })).changes.every(c => c.who || !c.when), (await ask('notes', { c: S.c })).changes.slice(0, 4))
// Components out of another canvas.
const other = await ask('new', { name: 'Other' }), here = S.path
await parts.files.open(other); const [cf] = await edit(['frame', S.page.id, { name: 'Lib', x: 0, y: 0, w: 300, h: 200 }, '<!DOCTYPE html><html><head></head><body><button style="color:var(--loud);width:80px" data-o-component="Pill">Go</button></body></html>'], ['part', await ask('top', { c: S.c, kind: 'tokens' }), 'token', { name: 'loud', v: '#ff0055', kind: 'color' }])
const pill = (await ask('components', { c: S.c }))[0]
await parts.files.open(here); const r1 = await ask('import', { c: S.c, path: other, names: ['Pill'] }); parts.tell('changed', r1.changed)
const got1 = (await ask('components', { c: S.c })).find(c => c.name === 'Pill'), tok = (await ask('tokens', { c: S.c })).tokens.find(t => t.name === 'loud')
ok('a component comes over with its token', got1 && got1.from.endsWith(pill.id) && tok?.v === '#ff0055', [got1, tok])
await parts.files.open(other); await edit(['fill', pill.id, 'Went']); await parts.files.open(here)
await ask('import', { c: S.c, path: other, names: ['Pill'] }).then(r => parts.tell('changed', r.changed))
ok('and its later change too', (await html(got1.id)).includes('Went') && (await ask('components', { c: S.c })).filter(c => c.name === 'Pill').length === 1, await html(got1.id))
await parts.files.open(other); await edit(['part', await ask('top', { c: S.c, kind: 'rules' }), 'rule', { name: 'Tone', text: 'Warm' }], ['part', await ask('top', { c: S.c, kind: 'tokens' }), 'token', { name: 'quiet', v: '#eee', kind: 'color' }]); await parts.files.open(here)
await ask('import', { c: S.c, path: other, names: [], style: true }).then(r => parts.tell('changed', r.changed))
ok('a whole style comes over when asked', (await ask('notes', { c: S.c })).rules.some(r => r.name === 'Tone') && (await ask('tokens', { c: S.c })).tokens.some(t => t.name === 'quiet') && (await ask('components', { c: S.c })).filter(c => c.name === 'Pill').length === 1)
// A loose picture: smaller, squeezed, and cut off at once.
const g_ = new OffscreenCanvas(200, 100); g_.getContext('2d').fillRect(0, 0, 200, 100)
await I.take([new File([await g_.convertToBlob()], 'Black.png', { type: 'image/png' })], [0, 9000]); ok('it knows it is a picture', await until(() => S.picked[0]?.f.keep, 4000))
const pic = S.picked[0].f; parts.show([pic.x - 100, pic.y - 100, pic.x + pic.w + 100, pic.y + pic.h + 100]); await drawn(); await pic.loaded; await wait(150)
const corner = () => at(pic, pic.w, pic.h), k_ = () => 30 / parts.cam.z
await drag(...corner(), corner()[0] + 30, corner()[1]); ok('a loose picture keeps its shape', near(pic.w / pic.h, 2, 0.03) && pic.w > 201, [pic.w, pic.h])
const w0 = pic.w, h0 = pic.h; await drag(...at(pic, pic.w, pic.h / 2), at(pic, pic.w, 0)[0] + 30, at(pic, 0, pic.h / 2)[1], { ctrlKey: true }); ok('⌃ squeezes it', pic.w > w0 + 5 && near(pic.h, h0), [pic.w, pic.h, w0, h0])
const w1 = pic.w, from_ = at(pic, pic.w, pic.h / 2); await drag(...from_, from_[0] - 60, from_[1], { metaKey: true }); await until(() => !K.cropping() && pic.w < w1 - 5, 2000)
ok('⌘ cuts it off', pic.w < w1 - 5 && near(pic.h, h0), [pic.w, w1])
