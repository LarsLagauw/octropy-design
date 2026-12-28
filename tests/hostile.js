// On tests/hostile: a frame tries everything to get out. run.sh listens on this computer meanwhile.
const hostile = document.querySelector('#world iframe')
const heard = new Promise(done => addEventListener('message', e => e.source === hostile.contentWindow && Array.isArray(e.data) && done(e.data)))
hostile.contentWindow.postMessage('go', '*')
const did = await Promise.race([heard, wait(8000)])
await wait(1500)
ok('a frame that tries everything gets nowhere', Array.isArray(did) && !did.length, did)
ok('the page is still ours', S.pages.length === 1 && location.pathname === '/')
ok('nothing without the key', (await fetch('/do/open', { method: 'POST' })).status === 404)
