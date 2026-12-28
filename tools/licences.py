#!/usr/bin/env python3
"""Writes licenses/crates.txt: every Rust crate that ends up in the app on any of the three systems, with its licence and the text of it.
Stops when one has a licence that may not go into an AGPL-3.0 program."""
import json, os, re, subprocess, sys, glob, hashlib
os.chdir(os.path.dirname(os.path.abspath(__file__)) + '/..')
FINE = {'MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', 'Zlib', 'Unicode-3.0', '0BSD', 'CC0-1.0', 'Unlicense', 'MPL-2.0', 'MPL-2.0+', 'BSL-1.0', 'MIT-0', 'Apache-2.0 WITH LLVM-exception', 'AGPL-3.0-only', 'bzip2-1.0.6', 'OFL-1.1'}
meta = json.loads(subprocess.check_output(['cargo', 'metadata', '--format-version', '1', '--locked']))
known = {(p['name'], p['version']): p for p in meta['packages']}
used = set()
for target in ['aarch64-apple-darwin', 'x86_64-unknown-linux-gnu', 'x86_64-pc-windows-msvc']:
    for line in subprocess.check_output(['cargo', 'tree', '--locked', '-e', 'normal', '--target', target, '--prefix', 'none', '-f', '{p}'], text=True).splitlines():
        m = re.match(r'(\S+) v(\S+)', line)
        if m: used.add((m[1], m[2]))
used = sorted(k for k in used if k[0] != 'design')
def fine(expr):
    expr = (expr or '').replace('/', ' OR ')
    return any(all(p.strip(' ()') in FINE for p in re.split(r'\bAND\b', re.sub(r'[()]', '', one))) for one in re.split(r'\bOR\b', expr)) if ' AND (' not in expr else all(fine(p) for p in re.split(r' AND ', expr))
texts, lines, bad = {}, [], []
for k in used:
    p = known[k]; lic = p['license'] or 'see its text'
    if not fine(p['license']): bad.append((k, lic))
    lines.append(f'{k[0]} {k[1]}: {lic}  {p["repository"] or ""}')
    for f in sorted(glob.glob(os.path.dirname(p['manifest_path']) + '/*')):
        if re.match(r'(licen[sc]e|copying|copyright|notice|unlicense)', os.path.basename(f), re.I) and os.path.isfile(f):
            t = open(f, errors='replace').read().strip()
            if t: texts.setdefault(re.sub(r'\s+', ' ', t), [t, []])[1].append(f'{k[0]} {k[1]}')
with open('licenses/crates.txt', 'w') as o:
    o.write('The Rust crates in Octropy Design, on the Mac, Linux and Windows together. Below the list: the texts of their licences.\n\n' + '\n'.join(lines) + '\n')
    for t, who in texts.values(): o.write('\n' + '=' * 100 + '\n' + ', '.join(sorted(set(who))) + '\n' + '-' * 100 + '\n' + t + '\n')
print(len(used), 'crates,', len(texts), 'texts,', os.path.getsize('licenses/crates.txt'), 'bytes')
if bad: print('NOT KNOWN TO BE FINE:', *bad, sep='\n  '); sys.exit(1)
