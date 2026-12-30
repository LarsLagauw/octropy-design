// Run by blood/app/net_tests.blood in two windows at once: Anna (a) has a canvas, Bob (b) pastes her code.
const T = parts.together, C = parts.comments, me = WHO === 'a' ? 'Anna' : 'Bob', text = () => document.querySelector('dialog.share')?.textContent ?? '', press = name => [...document.querySelectorAll('dialog.share button')].find(b => b.ariaLabel === name)?.click()
try {
  await run('share')
  await until(() => T.P.octropy !== 'missing', 5000)
  // On a computer that never had an Octropy: nothing happens until somebody presses the button.
  if (T.P.octropy === 'brought') { ok('says what Octropy does first', text().includes('runs in the background')); press('Set it up') }
  await until(() => T.P.me, 20000)
  await ask('rename-me', { name: me }); await until(() => T.P.me.name === me, 5000)
  await say('CODE ' + T.P.me.code)
  const other = WHO === 'a' ? 'Bob' : 'Anna', friend = () => T.P.friends.find(f => f.name === other)
  let f
  if (WHO === 'a') {
    const [id] = await edit(['frame', S.page.id, { name: 'Anna made this', x: 0, y: 0, w: 400, h: 300 }, '<!DOCTYPE html><html><head></head><body style="margin:0"><h1 style="margin:40px">Hello</h1></body></html>']); f = S.frames.find(f => f.id === id)
    await until(() => text().includes('wants to work with you'), 40000)
    ok('the question arrives', text().includes('Bob'), text())
    press('Yes')
    ok('Bob is here', await until(() => friend()?.online, 30000), T.P)
    const choice = [...document.querySelectorAll('dialog.share select, dialog.share .choice')].at(-1)
    ok('and may be given something', !!choice)
    await ask('share', { c: S.c, friend: friend().id, role: 'edit' })
  } else {
    const input = [...document.querySelectorAll('dialog.share input')].find(i => i.ariaLabel === 'Their code'); input.value = CODE; press('Add')
    ok('Anna is here', await until(() => friend()?.online, 40000), T.P)
    ok('a canvas is offered', await until(() => text().includes('Plan'), 10000), text())
    press('Get it')
    const mine = await until(() => T.shares.canvases.find(c => c.path), 10000)
    ok('and arrives', !!mine, T.shares)
    await parts.openCanvas_(mine.path); await wait(300)
    f = S.frames[0]
    ok('with everything in it', f?.name === 'Anna made this' && (await html(f.id)).includes('Hello'))
  }
  document.querySelector('dialog.share')?.close()
  ok('they see each other', await until(() => T.here.size === 1 && [...T.here.values()][0].n === other, 20000), [...T.here])
  const h1 = async () => (await tree(f)).all[0]
  if (WHO === 'a') {
    await until(async () => (await html(f.id)).includes('Bob was here'), 10000)
    ok('what Bob types stands here', (await talk(f, 'read', { ids: [(await h1()).id], props: [] }))[0].words.includes('Bob was here'))
    await pick({ f, id: (await h1()).id })
    await edit(['set', (await h1()).id, { $color: '#ff0000' }])
    ok('a comment comes', await until(() => C.all.length === 1, 10000)); await wait(100)
    ok('and has a pin', document.querySelectorAll('#pins .face').length === 1)
    await edit(['part', C.all[0].id, 'answer', { text: 'Thank you @Bob', by: me, when: 1 }])
    await until(() => !T.here.size, 25000)
    ok('Bob has gone, and that shows', !T.here.size)
  } else {
    await edit(['fill', (await h1()).id, 'Bob was here'])
    ok('what Anna colours is red here', await until(async () => (await talk(f, 'read', { ids: [(await h1()).id], props: ['color'] }))[0].look.color === 'rgb(255, 0, 0)', 10000))
    ok('what she has in hand has a line around it', await until(() => document.querySelector('#marks').innerHTML.includes('Anna'), 5000))
    await hover(...at(f, 200, 100)); await run('toolComment'); await click(...at(f, 200, 250))
    const t = await until(() => document.querySelector('.thread textarea')); t.value = 'Beautiful'; t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    ok('an answer comes', await until(() => C.all[0]?.answers.length === 1, 10000), C.all)
  }
} catch (e) { bad++; await say('BAD  it stopped: ' + e + ' ' + e.stack?.split('\n')[0]) }
await over()
