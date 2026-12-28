#!/usr/bin/env python3
"""Makes apps/Example.design: the canvas somebody sees the first time. It is drawn through the agent tools of the app itself.
usage: apps/example.py [program]"""
import json, math, os, shutil, subprocess, sys, tempfile, time

here = os.path.dirname(os.path.abspath(__file__))
app = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else here + '/../target/release/design')
home = tempfile.mkdtemp(prefix='design-example')
open(home + '/wait.js', 'w').write('')
env = dict(os.environ, DESIGN_HOME=home, DESIGN_OCTROPY=home + '/none', DESIGN_TRY=home + '/wait.js', USER='Octropy Design')
page = subprocess.Popen([app, home + '/Example.design'], env=env, stdout=subprocess.DEVNULL)
while not os.path.exists(home + '/.own/agents'): time.sleep(0.1)
mcp = subprocess.Popen([app, 'mcp'], env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
def rpc(method, params):
    mcp.stdin.write(json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params}) + '\n'); mcp.stdin.flush()
    return json.loads(mcp.stdout.readline())['result']
def call(tool, **a):
    r = rpc('tools/call', {'name': tool, 'arguments': {'canvas': 'Example', **a}}); t = r['content'][0].get('text', '')
    if r.get('isError'): raise SystemExit(f'{tool}: {t}')
    try: return json.loads(t)
    except ValueError: return t
rpc('initialize', {'clientInfo': {'name': 'Octropy Design'}})
time.sleep(1)

font = call('upload_font', path=os.path.join(here, '../web/fonts/inter.woff2'))['font-family']
call('set_tokens', themes=[{'name': 'night'}], tokens=[
    {'name': 'paper', 'value': '#f6f1e7', 'themes': {'night': '#0d1a24'}, 'about': 'Behind everything'},
    {'name': 'card', 'value': '#ffffff', 'themes': {'night': '#152836'}},
    {'name': 'ink', 'value': '#10222f', 'themes': {'night': '#f1ede4'}},
    {'name': 'soft', 'value': '#5b6b76', 'themes': {'night': '#9db0bd'}},
    {'name': 'sea', 'value': '#1c7484', 'themes': {'night': '#4fb7c6'}, 'about': 'Water, and what is chosen'},
    {'name': 'coral', 'value': '#c9400f', 'themes': {'night': '#ff8a5f'}, 'about': 'The one thing to press'},
    {'name': 'round', 'value': '18px', 'kind': 'radius'}, {'name': 'text', 'value': f'"{font}", system-ui, sans-serif', 'kind': 'font'}])
base = 'body{margin:0;font-family:var(--text);background:var(--paper);color:var(--ink);-webkit-font-smoothing:antialiased}*{box-sizing:border-box}h1,h2,p{margin:0}'
def doc(css, body): return f'<!DOCTYPE html><html><head><meta charset="utf-8"><style>{base}{css}</style></head><body>{body}</body></html>'
def icon(name): return next(i for i in call('search_icons', words=name) if i['name'] == name)['svg']

# ---- what to do here ----
steps = [('mouse-pointer-2', 'Select', 'Click a frame, then a layer in it. Double-click a text to change it.'), ('move', 'Look around', 'Scroll to move, pinch or hold ⌘ or Ctrl and scroll to zoom. ⇧1 shows everything.'),
         ('component', 'Change once', 'The rows and the button on the right are components. Change one, and all its copies follow.'), ('palette', 'Colours with a name', 'Open the tokens on the left. The last phone wears the theme “night”.'),
         ('play', 'Play', 'Press ⇧E to see the links between screens, and then Play.'), ('bot', 'Let an agent help', 'Claude Code and others can design along with you: Agents, then the plus.')]
css = 'body{padding:64px;min-height:100vh}h1{font-size:52px;line-height:1.02;letter-spacing:-.035em;font-weight:680;max-width:11ch}.lead{font-size:18px;line-height:1.5;color:var(--soft);margin:20px 0 44px;max-width:44ch}.step{display:flex;gap:18px;padding:18px 0;border-top:1px solid color-mix(in srgb,var(--ink) 14%,transparent)}.step svg{width:22px;height:22px;flex:none;color:var(--sea);margin-top:1px}.step h2{font-size:16px;line-height:1.4;font-weight:600}.step p{font-size:15px;line-height:1.5;color:var(--soft)}'
start = call('create_frame', name='Start here', x=0, y=0, w=620, h=800, html=doc(css, '<h1>Every frame is a real page.</h1><p class="lead">What you see is HTML and CSS, in one file on your own computer. Change anything here: undo brings it back.</p>' + ''.join(f'<div class="step" data-o-name="{t}">{icon(i)}<div><h2>{t}</h2><p>{p}</p></div></div>' for i, t, p in steps)))['frame']
call('update_frame', frame=start, fit=True, cover=True)

# ---- the parts ----
made = call('create_component', components=[
    {'name': 'Button', 'about': 'The one thing to press on a screen', 'props': [{'name': 'Label', 'type': 'text', 'default': 'Warn me'}], 'html': '<button style="display:block;width:345px;height:54px;border:0;border-radius:27px;background:var(--coral);color:var(--card);font:600 17px/1 var(--text)"><span data-o-bind="text:Label">Warn me</span></button>'},
    {'name': 'Tide row', 'about': 'One high or low water', 'props': [{'name': 'Time', 'type': 'text', 'default': '04:12'}, {'name': 'What', 'type': 'text', 'default': 'High water'}, {'name': 'Height', 'type': 'text', 'default': '4.61 m'}],
     'html': '<div style="display:flex;align-items:baseline;gap:14px;width:345px;padding:15px 0;border-bottom:1px solid color-mix(in srgb,var(--ink) 12%,transparent)"><b style="font:600 17px/1.3 var(--text);font-variant-numeric:tabular-nums;width:54px;color:var(--ink)" data-o-bind="text:Time">04:12</b><span style="flex:1;font:400 16px/1.3 var(--text);color:var(--soft)" data-o-bind="text:What">High water</span><span style="font:500 16px/1.3 var(--text);font-variant-numeric:tabular-nums;color:var(--ink)" data-o-bind="text:Height">4.61 m</span></div>'}])

# ---- the screens ----
W, H = 393, 852
def tide(w, h, lift): # A day of water: two highs, two lows.
    at = lambda x: h * (0.5 - 0.34 * math.cos((x / w * 24 - 4.2) / 12.4 * 2 * math.pi)) + lift
    line = ' '.join(f'{"M" if x == 0 else "L"}{x} {at(x):.1f}' for x in range(0, w + 1, 3))
    return line, at
line, at = tide(W, 210, 20)
now = 232
phone = 'body{height:852px;overflow:hidden;position:relative}.top{padding:70px 24px 0}.where{font-size:15px;color:var(--soft);font-weight:500}.big{font-size:84px;line-height:1;font-weight:650;letter-spacing:-.05em;margin-top:6px;font-variant-numeric:tabular-nums}.big small{font-size:28px;letter-spacing:-.02em;margin-left:6px;color:var(--soft);font-weight:500}.say{font-size:17px;line-height:1.4;margin-top:8px;color:var(--sea);font-weight:550}.list{padding:14px 24px 0}.foot{position:absolute;left:24px;bottom:38px}svg.sea{display:block;margin-top:26px}'
def today(theme=''):
    return doc(phone, f'<div class="top" data-o-name="Now"><p class="where">Oostende, Thursday</p><h1 class="big">2.38<small>m</small></h1><p class="say">Rising, high water at 16:36</p></div><svg class="sea" data-o-name="The day" width="{W}" height="230" viewBox="0 0 {W} 230"><path d="{line} L{W} 230 L0 230Z" fill="var(--sea)" fill-opacity=".16"/><path d="{line}" fill="none" stroke="var(--sea)" stroke-width="3"/><path d="M{now} 0V230" stroke="var(--ink)" stroke-opacity=".25" stroke-dasharray="3 5"/><circle cx="{now}" cy="{at(now):.1f}" r="8" fill="var(--coral)" stroke="var(--paper)" stroke-width="4"/></svg><div class="list" data-o-name="Tides"></div><div class="foot"></div>')
rows = [('04:12', 'High water', '4.61 m'), ('10:24', 'Low water', '0.58 m'), ('16:36', 'High water', '4.72 m'), ('22:49', 'Low water', '0.44 m')]
def layers(frame): # ids by class
    import re
    html = call('get_frame', frame=frame, ids=True)
    return {m[1] or m[0]: m[0] for m in re.findall(r'<(?:div|p|h1|svg|section|a)[^>]*?data-o="([^"]+)"[^>]*?class="(\w+)', html)} | {m[1]: m[0] for m in re.findall(r'data-o="([^"]+)"[^>]*?class="(\w+)', html)} | {m[0]: m[1] for m in re.findall(r'class="(\w+)[^"]*"[^>]*?data-o="([^"]+)"', html)}
screens = []
for name, x, theme in [('Today', 720, ''), ('Today, at night', 720 + 3 * 453, 'night')]:
    f = call('create_frame', name=name, x=x, y=0, w=W, h=H, html=today())['frame']
    ids = layers(f)
    for t, what, high in rows: call('insert_copy', component='Tide row', frame=f, parent=ids['list'], props={'Time': t, 'What': what, 'Height': high})
    b = call('insert_copy', component='Button', frame=f, parent=ids['foot'], props={'Label': 'Warn me before low water'})
    if theme: call('update_frame', frame=f, theme=theme)
    screens.append((f, b['copy']))
ask = call('create_frame', name='When to warn', x=720 + 453, y=0, w=W, h=430, html=doc('body{background:var(--card);border-radius:28px 28px 0 0;height:430px;padding:14px 24px;position:relative}html{background:transparent}.grip{width:40px;height:5px;border-radius:3px;background:color-mix(in srgb,var(--ink) 20%,transparent);margin:0 auto 26px}h1{font-size:26px;letter-spacing:-.025em;line-height:1.15;font-weight:650}.how{font-size:16px;line-height:1.45;color:var(--soft);margin:8px 0 26px}.row{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.row p{height:64px;border-radius:var(--round);display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:550;background:var(--paper)}.row p.on{background:var(--sea);color:var(--card)}.foot{position:absolute;left:24px;bottom:38px}',
    '<div class="grip"></div><h1>How long before?</h1><p class="how">You get one message, also when the app is closed.</p><div class="row"><p>15 min</p><p class="on">30 min</p><p>1 hour</p></div><div class="foot"></div>'))['frame']
b_ask = call('insert_copy', component='Button', frame=ask, parent=layers(ask)['foot'], props={'Label': 'Warn me at 22:19'})['copy']
done = call('create_frame', name='Warning is set', x=720 + 2 * 453, y=0, w=W, h=H, html=doc('body{height:852px;display:flex;flex-direction:column;justify-content:center;padding:0 24px;position:relative;background:var(--sea);color:var(--card)}svg{width:44px;height:44px;margin-bottom:26px}h1{font-size:46px;line-height:1.03;letter-spacing:-.04em;font-weight:660}p{font-size:18px;line-height:1.45;margin-top:16px;max-width:30ch}a{position:absolute;left:24px;bottom:56px;color:inherit;font-weight:600;font-size:17px}',
    f'{icon("bell-ring")}<h1>We wake you at 22:19.</h1><p>Low water is at 22:49, 0.44 m. The sandbank is dry from 21:50.</p><a href="#">Back to today</a>'))['frame']
import re
back = re.search(r'<a[^>]*data-o="([^"]+)"', call('get_frame', frame=done, ids=True))[1]
call('link', part=screens[0][1], actions=[{'on': 'click', 'do': 'open', 'to': ask, 'place': 'bottom center', 'dark': True, 'move': 'slide-up', 'ms': 300}])
call('link', part=b_ask, actions=[{'on': 'click', 'do': 'go', 'to': done, 'move': 'push-left', 'ms': 350}])
call('link', part=back, actions=[{'on': 'click', 'do': 'go', 'to': screens[0][0], 'move': 'push-right', 'ms': 350}])
page_ = call('get_canvas')['pages'][0]
call('update_page', page=page_['id'], name='A tide app', start=screens[0][0])
shelf = next(f for f in call('get_canvas')['pages'][0]['frames'] if f['name'] == 'Components')
call('update_frame', frame=shelf['id'], x=720, y=960, w=600, fit=True)
call('set_rules', name='Tone', text='Say it as a skipper would: short, exact, no exclamation marks.')
for f in [start, ask, done, *[s[0] for s in screens]]:
    problems = call('inspect_frame', frame=f)['problems']
    if problems: print(f, problems)
if os.environ.get('SHOW'):
    for i, f in enumerate([start, screens[0][0], ask, done, screens[1][0]]): call('export', frame=f, path=f"{os.environ['SHOW']}/example-{i}.png", scale=1)
mcp.stdin.close(); mcp.wait(5); page.terminate(); page.wait()
shutil.copy(home + '/Example.design', here + '/Example.design'); shutil.rmtree(home)
print(os.path.getsize(here + '/Example.design'), 'bytes')
