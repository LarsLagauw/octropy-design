// Writes web/icons.js: the few Lucide icons the interface uses. usage: node tools/icons.mjs <lucide-react folder>
import { readFileSync, writeFileSync } from 'fs'
const names = {
  select: 'mouse-pointer-2', hand: 'hand', frame: 'frame', rect: 'square', ellipse: 'circle', pen: 'pen-tool', text: 'type', plus: 'plus', minus: 'minus', close: 'x', more: 'ellipsis',
  right: 'chevron-right', down: 'chevron-down', up: 'arrow-up', page: 'file', search: 'search', layers: 'layers', component: 'component', copy: 'diamond', tokens: 'braces', image: 'image',
  eye: 'eye', hidden: 'eye-off', lock: 'lock', unlock: 'lock-open', group: 'group', side: 'panel-left', fold: 'chevrons-down-up',
  left: 'align-start-vertical', center: 'align-center-vertical', rightEdge: 'align-end-vertical', top: 'align-start-horizontal', middle: 'align-center-horizontal', bottom: 'align-end-horizontal',
  turn: 'triangle-right', mirrorH: 'flip-horizontal-2', mirrorV: 'flip-vertical-2', link: 'link-2', unlink: 'unlink-2', opacity: 'droplet', radius: 'square-round-corner', padH: 'align-horizontal-space-around', padV: 'align-vertical-space-around', sides: 'square-dashed',
  gapH: 'between-horizontal-start', gapV: 'between-vertical-start', rowDir: 'arrow-right', colDir: 'arrow-down', wrap: 'wrap-text', reverse: 'arrow-left-right', stroke: 'equal', grid: 'layout-grid', undo: 'undo-2', redo: 'redo-2',
  follow: 'locate-fixed', share: 'share', reopen: 'circle-dashed', done: 'circle-check', table: 'table-properties', sort: 'arrow-up-down', rows: 'rows-3', tiles: 'layout-grid',
  bold: 'bold', italic: 'italic', underline: 'underline', strike: 'strikethrough', list: 'list', numbers: 'list-ordered', tleft: 'text-align-start', tcenter: 'text-align-center', tright: 'text-align-end', tjust: 'text-align-justify', chain: 'link',
  play: 'play', proto: 'route', design: 'pencil-ruler', import: 'download', export: 'external-link', agents: 'sparkle', activity: 'activity', sun: 'sun', moon: 'moon', people: 'users', bot: 'bot', settings: 'settings', help: 'circle-question-mark', home: 'house', history: 'history', check: 'check', drop: 'pipette', trash: 'trash-2', code: 'code', restart: 'rotate-ccw', full: 'maximize', prev: 'chevron-left', bell: 'bell', book: 'book-open', globe: 'globe', font: 'case-sensitive', comment: 'message-circle', pin: 'pin', swap: 'arrow-left-right', detach: 'unlink', slot: 'square-dashed-mouse-pointer',
}
const from = process.argv[2] + '/dist/esm/icons/', out = []
for (const [name, file] of Object.entries(names)) {
  let text
  try { text = readFileSync(from + file + '.mjs', 'utf8') } catch {}
  const again = text?.match(/export \{ default \} from '\.\/(.*?)'/)
  if (again) text = readFileSync(from + again[1], 'utf8')
  const all = text?.match(/__iconData = (\{[\s\S]*?\n?\});\n/)
  if (!all) { console.error('no', name, file); continue }
  out.push(`  ${name}: '${new Function('return ' + all[1])().node.map(([tag, a]) => `<${tag}${Object.entries(a).filter(([k]) => k !== 'key').map(([k, v]) => ` ${k}="${v}"`).join('')}/>`).join('')}',`)
}
writeFileSync(new URL('../web/icons.js', import.meta.url), `// Made by tools/icons.mjs from Lucide (ISC, licenses/Lucide.txt).\nexport const icons = {\n${out.join('\n')}\n}\n`)
console.log(out.length, 'icons')
