#!/usr/bin/env python3
"""An agent works in the app over MCP, through `design mcp`, the way Claude Code does. usage: tests/agents.py [program]"""
import base64, json, os, subprocess, sys, tempfile, time, shutil

app = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '../target/release/design'))
home = tempfile.mkdtemp(prefix='design-agents')
env = dict(os.environ, DESIGN_HOME=home, DESIGN_OCTROPY=home + '/none', DESIGN_TRY=home + '/try.js')
# The page only waits, and says what it sees.
open(home + '/try.js', 'w').write("""(async () => { const say = t => fetch('/do/say', { method: 'POST', headers: { 'x-key': document.querySelector('meta[name=key]').content }, body: t })
let was = ''; parts.on('agents', l => say('SEES ' + l.map(a => a.name + ':' + a.doing).join())); parts.on('changed', c => say('CHANGED ' + Object.keys(c)))
setInterval(() => { const g = document.querySelectorAll('#ghosts > i').length, n = parts.S.frames.map(f => f.name).join('|') + ' ghosts ' + g; if (n !== was) say('NOW ' + (was = n)) }, 100) })()""")
bad, out = 0, open(home + '/out', 'w+')
page = subprocess.Popen([app, home + '/First.design'], env=env, stdout=out)
def ok(what, is_, more=''):
    global bad
    bad += not is_
    print('ok  ' if is_ else 'BAD ', what, '' if is_ else str(more)[:600])
try:
    for _ in range(100):
        if os.path.exists(home + '/.own/agents') and 'READY' in open(home + '/out').read(): break
        time.sleep(0.1)
    mcp = subprocess.Popen([app, 'mcp'], env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    n = 0
    def rpc(method, params=None):
        global n
        n += 1
        mcp.stdin.write(json.dumps({'jsonrpc': '2.0', 'id': n, 'method': method, 'params': params or {}}) + '\n'); mcp.stdin.flush()
        return json.loads(mcp.stdout.readline())['result']
    def call(tool, **a):
        r = rpc('tools/call', {'name': tool, 'arguments': a})
        t = r['content'][0]
        if r.get('isError'): return 'ERROR ' + t['text']
        if t['type'] == 'image': return base64.b64decode(t['data'])
        try: return json.loads(t['text'])
        except ValueError: return t['text']
    hi = rpc('initialize', {'protocolVersion': '2025-06-18', 'clientInfo': {'name': 'claude-code', 'version': '1'}})
    ok('it says hello, with the guide', hi['serverInfo']['name'] == 'octropy-design' and 'get_canvas' in hi['instructions'], hi)
    tools = rpc('tools/list')['tools']
    ok(f'{len(tools)} tools', len(tools) > 35 and all(t['inputSchema']['type'] == 'object' for t in tools))
    ok('guide by subject', 'data-o-bind' in call('get_guide', topic='components'))
    ok('canvases', [c['name'] for c in call('list_canvases')] == ['First'], call('list_canvases'))
    call('set_status', text='Making a price card')
    f = call('create_frame', name='Prices', w=600, h=400)
    ok('a frame', 'frame' in f, f); fid = f['frame']
    html = '<!DOCTYPE html><html><head><style>body{margin:0;font-family:Inter}.card{width:240px;padding:24px;background:var(--accent);color:#fff}.low{color:#eee;font-size:9px}</style></head><body><div class="card"><h2>Plan</h2><p class="low">Per month, without anything else to pay</p><button>Choose</button></div><div style="height:700px">Tall</div></body></html>'
    call('write_frame', frame='Prices', html=html[:170], more=True)
    half = call('get_frame', frame=fid); ok('while it grows never half a rule', '<style>' not in half and 'card' not in half, half)
    call('write_frame', frame='Prices', html=html[170:300], more=True); call('write_frame', frame='Prices', html=html[300:])
    ok('written in pieces', '<h2>Plan</h2>' in call('get_frame', frame=fid) and '.low' in call('get_frame', frame=fid))
    ok('tokens', call('set_tokens', tokens=[{'name': 'accent', 'value': '#2233aa', 'themes': {'dark': '#99aaff'}}], themes=[{'name': 'dark'}])['values'] == {'--accent': '#2233aa'}, call('get_tokens'))
    look = call('inspect_frame', frame=fid); what = ' '.join(p['what'] for p in look['problems'])
    ok('sees what is wrong', 'update_frame with fit' in what and 'very small text' in what, look)
    png = call('screenshot', frame=fid); ok('a picture', png[:4] == b'\x89PNG' and int.from_bytes(png[16:20], 'big') == 600, png[:200])
    ok('made to fit', call('update_frame', frame=fid, fit=True).get('height', 0) > 800)
    ok('a small change', call('edit_frame', frame=fid, edits=[{'old': '<h2>Plan</h2>', 'new': '<h2>Harbour</h2>'}]).startswith('Changed') and 'Harbour' in call('get_frame', frame=fid))
    ok('and no guess when the text is not there', 'ERROR' in call('edit_frame', frame=fid, edits=[{'old': 'nothing like it', 'new': 'x'}]))
    ok('data in HTML is refused', 'upload_asset' in call('write_frame', frame=fid, html='<img src="data:image/png;base64,' + 'A' * 3000 + '">'))
    ok('approving is for people', 'ERROR' in call('update_frame', frame=fid, status='approved'))
    o = call('create_component', components=[{'name': 'Tag', 'html': '<span style="padding:4px 8px;background:#eee"><b data-o-bind="text:Label">New</b></span>', 'props': [{'name': 'Label', 'type': 'text', 'default': 'New'}]}])
    ok('a component', isinstance(o, list) and 'component' in o[0], o)
    copy = call('insert_copy', component='Tag', frame=fid, props={'Label': 'Best'}); ok('a copy of it', 'copy' in copy, copy)
    ok('that copies follow', '1 copies' in call('update_component', component='Tag', html='<em style="padding:4px"><b data-o-bind="text:Label">New</b></em>') and call('get_component', component='Tag')['used'] == 1, call('get_component', component='Tag'))
    png = call('screenshot', component='Tag'); ok('a picture of it', png[:4] in (b'\x89PNG',), [png[:300], call('get_component', component='Tag')])
    call('set_rules', name='Tone', text='Short and warm.'); call('save_decision', text='Blue, because of the harbour.')
    c = call('get_canvas'); ok('rules and decisions stay', c['rules'][0]['text'] == 'Short and warm.' and c['decisions'][0]['by'] == 'Claude Code', c)
    open(home + '/p.png', 'wb').write(call('screenshot', frame=fid, scale=0.2))
    a = call('upload_asset', path=home + '/p.png'); ok('a picture goes in', a['src'].startswith('/asset/'), a)
    ok('icons', any(i['name'] == 'anchor' for i in call('search_icons', words='anchor')))
    out_ = home + '/out.pdf'; ok('out as a PDF', 'written' in call('export', frame=fid, path=out_) and open(out_, 'rb').read(5) == b'%PDF-')
    v = call('list_versions', part=fid); ok('versions, by whom', len(v) > 1 and v[0]['who'] == 'Claude Code', v)
    call('restore_version', part=fid, version=v[-1]['v']); ok('back to the first', 'Harbour' not in call('get_frame', frame=fid))
    new = call('create_canvas', name='Second'); ok('a new canvas opens', 'canvas' in new and call('get_canvas')['canvas'] == 'Second', new)
    ok('and works in one that is not in front', call('get_canvas', canvas='First')['canvas'] == 'First')
    mcp.stdin.close(); mcp.wait(5)
    time.sleep(0.5)
    said = open(home + '/out').read()
    ok('the person saw who it was', 'Claude Code:Making a price card' in said, said[-800:]); ok('and where it worked', 'ghosts 1' in said, said[-800:]); ok('and that it left', said.strip().count('SEES \n') or said.rstrip().endswith('SEES') or 'SEES \n' in said + '\n', said[-300:])
    ok('nobody without the word gets in', subprocess.run([sys.executable, '-c', f"import socket;p=int(open({(home + '/.own/agents')!r}).read().split()[0]);s=socket.create_connection(('127.0.0.1',p));s.sendall(b'wrong\\n'+b'{{\"id\":1,\"method\":\"ping\"}}\\n');s.settimeout(3)\ntry: print(len(s.recv(100)))\nexcept ConnectionResetError: print(0)"], capture_output=True, text=True).stdout.strip() == '0')
finally:
    page.terminate(); page.wait()
    shutil.rmtree(home)

# The app closed: an agent that only connects opens nothing, and its first use of a tool does. The program is copied out of the
# app around it, so that it starts itself, with this test's folder, and not the installed app.
home = tempfile.mkdtemp(prefix='design-agents')
env = dict(os.environ, DESIGN_HOME=home, DESIGN_OCTROPY=home + '/none', DESIGN_TRY=home + '/try.js')
open(home + '/try.js', 'w').write('')
program = os.path.realpath(shutil.copy(app, home + '/' + os.path.basename(app)))  # as the system will name it
mcp = subprocess.Popen([program, 'mcp'], env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
n = 0
def shut():  # the app this test opened, by the one path that only it has
    for line in subprocess.run(['ps', '-axo', 'pid=,args='], capture_output=True, text=True).stdout.splitlines():
        pid, _, args = line.strip().partition(' ')
        if args.strip() == program: os.kill(int(pid), 15)
    time.sleep(0.5)
try:
    mcp.stdin.write('{"jsonrpc": "2.0", "id": 1, "meth'); mcp.stdin.flush(); time.sleep(0.3)
    mcp.stdin.write('od": "initialize", "params": {"clientInfo": {"name": "claude-code"}}}\n'); mcp.stdin.flush(); n = 1
    hi = json.loads(mcp.stdout.readline())['result']
    ok('with the app closed it says hello all the same', hi['serverInfo']['name'] == 'octropy-design' and 'get_canvas' in hi['instructions'], hi)
    mcp.stdin.write('{"jsonrpc": "2.0", "method": "notifications/initialized"}\n')
    ok('and lists its tools', len(rpc('tools/list')['tools']) == len(tools))
    time.sleep(1.5)
    ok('without opening the app', not os.path.exists(home + '/.own/agents'))
    ok('the first tool opens it and is answered', 'canvas' in call('create_canvas', name='Cold'), '')
    ok('it is open now', os.path.exists(home + '/.own/agents'))
    call('save_decision', text='Kept closed until now.')
    c = call('get_canvas'); ok('the app knows who it is', c['decisions'][0]['by'] == 'Claude Code', c)
    mcp.stdin.close(); ok('and it leaves when the agent does', mcp.wait(10) == 0)
    shut()
    asked = ''.join(json.dumps(dict(jsonrpc='2.0', id=i, method=m, params=p)) + '\n' for i, m, p in
        [(1, 'initialize', {}), (2, 'tools/call', {'name': 'list_canvases', 'arguments': {}})])
    said = subprocess.run([program, 'mcp'], env=env, input=asked, capture_output=True, text=True, timeout=60).stdout.splitlines()
    ok('one that asks and closes its input at once is answered while the app still loads', len(said) == 2, said)
finally:
    mcp.kill(); mcp.wait()
    shut()
    shutil.rmtree(home)
print(f'{bad} BAD' if bad else 'ALL GOOD'); sys.exit(bool(bad))
