// Lines that people pull out of the rulers. They belong to the page: { "g:<name>": "v120" }.
import { $, RULER, S, TOP, edit, on, round } from './base.js'
import { cam, toCanvas } from './view.js'
import { draw, marks } from './pick.js'
import { drag } from './hands.js'

let chosen = null
export const guides = () => S.options.rulers ? Object.entries(S.page ?? {}).filter(([k]) => k.startsWith('g:')).map(([key, v]) => ({ key, axis: v[0], at: +v.slice(1) })) : []
export const guideAt = (x, y) => guides().find(g => Math.abs((g.axis === 'v' ? x - cam.x : y - cam.y) - g.at * cam.z) < 4)
const line = g => g.axis === 'v' ? `<line x1="${g.at * cam.z + cam.x}" x2="${g.at * cam.z + cam.x}" y1="0" y2="${innerHeight}"` : `<line y1="${g.at * cam.z + cam.y}" y2="${g.at * cam.z + cam.y}" x1="0" x2="${innerWidth}"`
marks.more.push(() => guides().map(g => line(g) + ` class="guide${g.key === chosen ? ' chosen' : ''}"/>`).join(''))

export function guideDrag(e, g) {
  if (S.fixed) return
  const fresh = !g.key, key = g.key ?? 'g:' + Math.random().toString(36).slice(2, 8), was = S.page[key]
  chosen = key
  const over = m => (g.axis === 'v' ? m.clientX : m.clientY - TOP) < RULER
  drag(e, {
    move(m) { const at = toCanvas(m.clientX, m.clientY)[g.axis === 'v' ? 0 : 1]; S.page[key] = g.axis + (m.shiftKey ? round(at, 0.1) : Math.round(at)); draw() },
    end(up, did) {
      if (!did) return
      if (over(up)) { const now = S.page[key]; delete S.page[key]; return fresh ? now : edit(['set', S.page.id, { [key]: null }]) }
      if (guides().length > 500) { delete S.page[key]; return }
      edit(['set', S.page.id, { [key]: S.page[key] }])
    },
    cancel() { was ? S.page[key] = was : delete S.page[key] },
  }, 0)
}
/** Deletes the chosen line; says whether there was one. */
export function dropGuide() {
  if (!chosen || !S.page[chosen]) return false
  edit(['set', S.page.id, { [chosen]: null }])
  chosen = null
  return true
}
on('guide', () => { if (chosen) { chosen = null; draw() } })
for (const [id, axis] of [['across', 'h'], ['down', 'v']]) $(id).addEventListener('pointerdown', e => { e.preventDefault(); guideDrag(e, { axis }) })
