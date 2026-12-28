// Shapes and lines.
parts.show([-900, 0, 0, 900]); await drawn(); await wait(150)
const p = (x, y) => toScreen([x, y])
await key('r'); await drag(...p(-800, 100), ...p(-600, 200), { ctrlKey: true })
let s = S.picked[0]?.f
ok('a rectangle on the empty canvas', s?.loose && near(s.w, 200) && near(s.h, 100) && s.name === 'Rectangle', [s?.w, s?.h])
await key('o'); await drag(...p(-500, 100), ...p(-400, 180), { shiftKey: true, ctrlKey: true })
const e = S.picked[0].f
ok('shift makes a circle', e.w === e.h && e.name === 'Ellipse', [e.w, e.h])
await pick([]); await drag(...p(-780, 150), ...p(-780, 350), { ctrlKey: true })
ok('a loose shape moves', near(s.y, 300, 2), s.y)
await click(...p(-450, 140), { shiftKey: true })
ok('two shapes', S.picked.length === 2, S.picked.length)
await run('group'); await wait(100)
const g = S.picked[0].f
ok('grouped they are one', S.picked.length === 1 && S.frames.filter(f => f.loose).length === 1 && near(g.w, 400, 2) && (await tree(g)).all[0].kids.length === 2, [g.w, S.frames.filter(f => f.loose).length])
await run('ungroup'); await wait(100)
ok('and apart again, in place', S.frames.filter(f => f.loose).length === 2 && S.frames.filter(f => f.loose).some(f => near(f.x, -500, 2) && near(f.y, 100, 2)), S.frames.filter(f => f.loose).map(f => [f.x, f.y]))
// The pen: three corners, closed.
await key('p'); await click(...p(-800, 500)); await click(...p(-700, 500)); await click(...p(-750, 600)); await click(...p(-800, 500)); await wait(150)
const t = S.picked[0]?.f
ok('the pen closes a line', t?.loose && near(t.w, 100, 2) && near(t.h, 100, 2) && S.tool === 'select', [t?.w, t?.h])
const svg = (await tree(t)).all[0]
ok('as a drawing with one line', (await html(svg.id)).includes('Z"') && svg.tag === 'svg', await html(svg.id))
await key('p'); await click(...p(-600, 500)); await drag(...p(-500, 600), ...p(-450, 600)); await key('Enter'); await wait(150)
const c = S.picked[0]?.f, d = async f => /d="([^"]+)"/.exec(await html((await tree(f)).all[0].id))[1]
ok('dragging makes a curve, enter ends it', (await d(c)).includes('C') && !(await d(c)).includes('Z'), await d(c))
// Changing its points.
await double(...p(-750, 530)); await wait(150)
ok('a double click shows its points', !!S.path_ && S.path_.kids[0].rows[0].points.length === 3, S.path_)
const [a, b] = p(-750, 600)
await drag(a, b, a, b + 40); await wait(150)
ok('a point moves, the drawing grows', near(t.h, 100 + 40 / parts.cam.z, 3), [t.h, 40 / parts.cam.z])
await click(...p(-750, 500)); await wait(150)
ok('a press on the line adds a point', S.path_.kids[0].rows[0].points.length === 4, S.path_.kids[0].rows[0].points.length)
await key('Backspace'); await wait(100)
ok('and away', S.path_.kids[0].rows[0].points.length === 3)
await key('Escape'); ok('escape ends it', !S.path_)
// Every way to write a line, there and back.
for (const text of ['M0 0h10v10H0z', 'M0 0C1 2 3 4 5 6S9 9 12 12', 'M0 0q5 5 10 0t10 0', 'M10 10a5 5 0 1 0 10 0a5 5 0 1 0 -10 0Z', 'M1 1L2 2M3 3l4 4']) {
  const once = parts.write(parts.read(text)), box = document.createElementNS('http://www.w3.org/2000/svg', 'path'), svg = $('marks').cloneNode()
  document.body.append(svg); svg.append(box)
  const size = v => { box.setAttribute('d', v); const b = box.getBBox(), l = box.getTotalLength(); return [b.x, b.y, b.width, b.height, l] }
  const [x, y] = [size(text), size(once)], [l, t, r, bottom] = parts.extent(parts.read(text))
  ok('path ' + text.slice(0, 14), x.every((v, i) => near(v, y[i], 0.05)) && near(l, x[0], 0.05) && near(r - l, x[2], 0.05) && near(bottom - t, x[3], 0.05), [x, y])
  svg.remove()
}
// A loose shape goes into a frame.
const f = frame('Checkout form')
parts.show([-900, 1500, 1700, 2950]); await drawn(); await wait(150)
await key('r'); await drag(...p(-300, 2000), ...p(-100, 2100), { ctrlKey: true }); await pick([])
await drag(...p(-200, 2050), ...p(1300, 2100), { ctrlKey: true }); await wait(300)
ok('a loose shape goes into a frame', S.picked[0]?.f === f && !!S.picked[0].id && near(infos.get(S.picked[0].id).rect[0], 200, 2 * off()), [S.picked[0]?.f.name, infos.get(S.picked[0]?.id)?.rect])
const [l0, t0, w0, h0] = infos.get(S.picked[0].id).rect
await drag(...at(f, l0 + w0 / 2, t0 + h0 / 2), ...p(-300, 2400), { ctrlKey: true }); await wait(300)
ok('and out of it again', S.picked[0]?.f.loose && near(S.picked[0].f.x, -400, 4), [S.picked[0]?.f.name, S.picked[0]?.f.x])
