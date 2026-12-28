// What was once wrong, so that it stays right.
const { asOne, startPath, endPath, startTyping, stopTyping, turnTo, nudge, nudgeDone, layers, autoLayout, textStyle, info, dropPoint } = parts
const page = S.page, [made, ...more_] = await edit(['frame', page.id, { name: 'Mended', x: 5000, y: 0, w: 600, h: 400 }, `<body style="margin:0"><p data-n="p" style="position:absolute;left:20px;top:20px;width:200px;margin:0">Words</p>
<div data-n="a" style="position:absolute;left:20px;top:100px;width:50px;height:50px;background:#f00"></div><div data-n="b" style="position:absolute;left:120px;top:100px;width:50px;height:50px;background:#0f0"></div>
<div data-n="c" data-o-component="Chip" data-o-props='[{"name":"Label","type":"text","default":"chip"},{"name":"Big","type":"bool","default":"true"}]' style="position:absolute;left:20px;top:200px;width:120px"><b data-o-bind="text:Label">chip</b><i data-o-if="Big">!</i></div>
<svg data-n="s" data-o-draw="path" viewBox="0 0 100 50" preserveAspectRatio="none" style="position:absolute;left:300px;top:100px;width:100px;height:50px;overflow:visible;rotate:30deg"><path d="M0 0L100 0L100 50" fill="none" stroke="#111" stroke-width="2"/></svg></body>`])
const f = S.frames.find(f => f.id === made)
parts.show([f.x - 40, f.y - 40, f.x + f.w + 40, f.y + f.h + 40]); await wait(300); await f.loaded; await drawn()
const ids = {}; for (const { one } of (await tree(f)).of.values()) { const r = (await talk(f, 'read', { ids: [one.id], props: [] }))[0]; if (r.attrs['data-n']) ids[r.attrs['data-n']] = one.id }
const read = async (id, ...props) => (await talk(f, 'read', { ids: [id], props }))[0]
ok('everything is there', ['p', 'a', 'b', 'c', 's'].every(k => ids[k]), ids)

// Words that are being typed while one goes somewhere else.
await pick({ f, id: ids.p }); await startTyping(f, ids.p, { all: true })
await talk(f, 'format', { what: 'insertText', value: 'Kept words' }); await wait(50)
const [other] = await edit(['part', null, 'page', { name: 'Elsewhere' }])
await turnTo(S.pages.find(p => p.id === other)); await wait(50)
ok('typed words are kept on another page', /Kept words/.test(await html(ids.p)), await html(ids.p))
await turnTo(S.pages.find(p => p.id === page.id)); const g = S.frames.find(o => o.id === made)
ok('and the page is there again', g === f || !!g); await g.loaded; await drawn(); await wait(100)
const F = g, look = async (id, ...props) => (await talk(F, 'read', { ids: [id], props }))[0]

// The arrow keys, and at once something else is selected.
await pick({ f: F, id: ids.a }); await wait(50); nudge(10, 0); await pick({ f: F, id: ids.b }); await nudgeDone(); await wait(100)
ok('a nudge moves what was selected then', (await look(ids.a, 'left')).look.left === '30px' && (await look(ids.b, 'left')).look.left === '120px', [(await look(ids.a, 'left')).look.left, (await look(ids.b, 'left')).look.left])

// A step that fails takes nothing along, and nothing of it stays.
await edit(['set', ids.a, { $width: '60px' }]); let failed = false
await edit(['set', ids.a, { $width: '99px' }], ['set', '999@999', { $width: '1px' }]).catch(() => failed = true); await wait(150)
ok('a step that fails', failed && (await look(ids.a, 'width')).look.width === '60px', (await look(ids.a, 'width')).look.width)

// A copy of a component stays one: in the HTML that is changed, and over the clipboard.
const [copy] = await edit(['add', F.id + '#body', null, `<div data-o-copy="${ids.c}" style="position:absolute;left:300px;top:200px"></div>`]).catch(e => [String(e)])
const isCopy = async id => (await look(id))?.copy === ids.c
ok('a copy', await isCopy(copy), copy)
const source = await ask('html', { c: S.c, id: F.id, source: true })
const again = await ask('rewrite', { c: S.c, id: F.id, html: source.replace('Kept words', 'New words') }).catch(e => e)
if (again.changed) parts.tell('changed', again.changed); await wait(200)
ok('HTML that was changed keeps the copy', !!again.changed && await isCopy(copy) && /New words/.test(await html(ids.p)), String(again))

// Names of settings, and of tokens.
await edit(['set', copy, { 'p:Label': 'mine' }]); await edit(['prop', ids.c, 'Label', 'Title']); await wait(100)
const all = await ask('html', { c: S.c, id: copy }); ok('a setting with another name', /mine/.test(all), all)
const home = await ask('top', { c: S.c, kind: 'tokens' }), [t1, t2] = await edit(['part', home, 'token', { name: 'one', kind: 'space', v: '8px' }], ['part', home, 'token', { name: 'two', kind: 'space', v: '9px' }])
ok('no two tokens with one name', await ask('rename-token', { c: S.c, id: t2, name: 'one' }).then(() => false, () => true))
await edit(['set', ids.c, { '$padding': 'var(--one)' }]); await wait(100)
ok('a token for all sides is that of each', (await look(ids.c, 'padding-top')).own['padding-top'] === 'var(--one)')

// Several edits, one step.
await pick({ f: F, id: ids.a }); await pick({ f: F, id: ids.b }, true); const before = await html(F.id)
await autoLayout(true); await wait(100); const after = await html(F.id); await parts.back(false); await wait(100)
ok('a row of two layers is one step', after !== before && await html(F.id) === before)

// Lines: turned ones, and flags that stand against each other.
const bow = parts.read('M0 0a5 5 0 0110 0'); ok('a short bow', bow[0]?.points.length === 3 && near(bow[0].points.at(-1).x, 10, 0.01), bow)
await startPath(F, ids.s); const P = S.path_, pts = () => S.path_.kids[0].rows[0].points.map(p => [p.x, p.y]), was = pts()
ok('a turned line can be changed, where it is seen', was?.length === 3 && near(Math.atan2(was[1][1] - was[0][1], was[1][0] - was[0][0]) * 180 / Math.PI, 30, 0.1) && near(Math.hypot(was[1][0] - was[0][0], was[1][1] - was[0][1]), 100, 0.1), was)
P.sel = P.kids[0].rows[0].points[2]; const to = toScreen(was[2]); await drag(to[0], to[1], to[0] + 240, to[1] + 180); await wait(200)
// A browser rounds where a box stands, to about a tenth of a point; more than that is ours.
const now = pts(); endPath(); await startPath(F, ids.s); const fresh = pts()
ok('only the point that was moved is elsewhere', now.every((p, i) => near(p[0], fresh[i][0], 0.25) && near(p[1], fresh[i][1], 0.25)) && near(was[0][0], fresh[0][0], 0.25) && Math.hypot(fresh[2][0] - was[2][0], fresh[2][1] - was[2][1]) > 5, { was, now, fresh })
endPath()

// Under and through, both.
await pick({ f: F, id: ids.p }); await textStyle('underline'); await textStyle('strikeThrough'); await wait(100)
const line = (await look(ids.p, 'text-decoration-line')).look['text-decoration-line']; ok('under and through', /underline/.test(line) && /line-through/.test(line), line)

// A file that is not there.
ok('a file that is gone is not made anew', await ask('open', { path: S.path.replace(/[^/\\]*$/, 'nowhere.design') }).then(() => false, e => /not there/.test(e.message)))
// Every frame has a copy of its own when it is pasted here.
await pick({ f: F, id: null }); await parts.copyNow(); await parts.paste(); await wait(400)
const twin = S.picked[0]?.f; ok('a frame with a copy of a component in it, pasted', twin && twin !== F && (await ask('html', { c: S.c, id: twin.id, source: true })).includes(`data-o-copy="${ids.c}"`), twin?.name)
// Who may only look.
Object.assign(document.body.dataset, { role: 'look' }); S.fixed = true; await run('toolPen'); const [lx] = [F.x]; await pick([]); await drag(...at(F, 500, 20), ...at(F, 560, 60)); await key('Backspace')
ok('who may only look changes nothing', S.tool === 'select' && F.x === lx && S.frames.includes(F) && $('left').querySelector('[aria-label="New page"]')?.offsetWidth === 0, [S.tool, F.x - lx])
Object.assign(document.body.dataset, { role: 'edit' }); S.fixed = false
// What asks for a layer that has just gone gets an answer.
ok('a frame always answers', await Promise.race([talk(F, 'carry', { id: 'gone' }).then(r => r === null), sleep(2000).then(() => false)]))
