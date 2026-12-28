// Runs inside the app (tests/measure.sh): stays still, or moves and zooms without a break, for as long as SECONDS says.
(async () => {
  const key = document.querySelector('meta[name=key]').content, post = (what, body) => fetch('/do/' + what, { method: 'POST', headers: { 'x-key': key }, body })
  const stage = document.getElementById('stage'), wheel = (deltaX, deltaY, ctrlKey) => stage.dispatchEvent(new WheelEvent('wheel', { deltaX, deltaY, ctrlKey, clientX: innerWidth / 2, clientY: innerHeight / 2, bubbles: true, cancelable: true }))
  localStorage.clear()
  await post('say', 'GO')
  const start = performance.now(), took = []
  if (MOVE) await new Promise(done => {
    let last = start
    requestAnimationFrame(function step(now) {
      const t = (now - start) / 1000
      took.push(now - last); last = now
      if (t > SECONDS) return done()
      wheel(Math.cos(t * 1.3) * 24, Math.sin(t * 1.7) * 16); wheel(0, Math.cos(t * 0.8) * -2.2, true)
      requestAnimationFrame(step)
    })
  })
  else await new Promise(done => setTimeout(done, SECONDS * 1000))
  const first = took[1]?.toFixed(0)
  took.sort((a, b) => a - b)
  if (MOVE) await post('say', `${took.length} pictures, ${(took.length / SECONDS).toFixed(0)} a second, middle ${took[took.length >> 1].toFixed(1)} ms, the first ${first} ms, 1 in 100 over ${took[Math.floor(took.length * 0.99)].toFixed(1)} ms`)
  localStorage.clear(); post('quit')
})()
