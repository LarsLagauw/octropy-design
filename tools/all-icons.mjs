// Writes web/icons.bin: every Lucide icon, for in designs. One per line: its name and what stands in its <svg>. Packed (zlib).
// usage: node tools/all-icons.mjs <lucide-react folder>
import { readFileSync, readdirSync, writeFileSync } from 'fs'
import { deflateSync } from 'zlib'
const from = process.argv[2] + '/dist/esm/icons/', out = [], seen = new Set
for (const f of readdirSync(from).filter(f => f.endsWith('.mjs')).sort()) {
  const all = readFileSync(from + f, 'utf8').match(/__iconData = (\{[\s\S]*?\n?\});\n/)
  if (!all) continue
  const inner = new Function('return ' + all[1])().node.map(([tag, a]) => `<${tag}${Object.entries(a).filter(([k]) => k !== 'key').map(([k, v]) => ` ${k}="${v}"`).join('')}/>`).join('')
  if (!seen.has(inner)) { seen.add(inner); out.push(f.slice(0, -4) + '\t' + inner) }
}
const packed = deflateSync(out.join('\n'), { level: 9 })
writeFileSync(new URL('../web/icons.bin', import.meta.url), packed)
console.log(out.length, 'icons,', packed.length, 'bytes')
