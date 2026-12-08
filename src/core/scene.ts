// The plaza as a little park: where the props stand, what blocks walking, and the light. Orca-free.

export interface Rect { x: number; y: number; w: number; h: number }
export type PropKind = 'tree' | 'bench' | 'lamp' | 'flowers' | 'fountain'
/** left/top: where the prop's art starts; baseY: its feet line, for depth sorting; block: where cousins can't stand. */
export interface Prop { kind: PropKind; left: number; top: number; baseY: number; block: Rect | null }
/** A cousin's feet position. */
export interface Spot { x: number; y: number }
export interface Scene { width: number; height: number; props: Prop[]; seats: Spot[]; meet: [Spot, Spot]; square: { cx: number; cy: number; rx: number; ry: number }; pathY: number }

const PX = 3
const snap = (v: number) => Math.round(v / PX) * PX

export function layoutScene(width: number, height: number): Scene {
  const cx = snap(width / 2), cy = snap(height / 2 + 11) // 141 at the classic 260px height
  const props: Prop[] = [
    { kind: 'fountain', left: cx - 33, top: cy - 36, baseY: cy + 12, block: { x: cx - 33, y: cy - 18, w: 66, h: 30 } },
  ]
  const tree = (left: number, top: number) => props.push({ kind: 'tree', left, top, baseY: top + 33, block: { x: left + 12, y: top + 24, w: 12, h: 9 } }) // trunk only: cousins pass behind the crown
  tree(6, 21); tree(snap(width - 42), 27); tree(snap(width - 48), height - 33)
  const tall = height >= 420 // room above and below the square for a little more park
  if (tall) { tree(6, snap(cy + 90)); tree(snap(width - 42), snap(cy - 120)) }
  const seats: Spot[] = []
  for (const left of [cx - 81, cx + 51]) {
    props.push({ kind: 'bench', left, top: cy + 36, baseY: cy + 51, block: { x: left, y: cy + 45, w: 30, h: 6 } }) // the legs; the seat row stays free for sitters
    seats.push({ x: left + 9, y: cy + 42 }, { x: left + 21, y: cy + 42 })
  }
  for (const left of [cx - 99, cx + 87]) props.push({ kind: 'lamp', left, top: cy - 39, baseY: cy - 9, block: { x: left, y: cy - 15, w: 12, h: 6 } })
  const flowers = (left: number, top: number) => props.push({ kind: 'flowers', left, top, baseY: top + 9, block: null })
  flowers(24, height - 38); flowers(snap(width - 90), 84)
  if (tall) { flowers(snap(width / 2 + 40), height - 60); flowers(30, snap(cy - 80)) }
  return { width, height, props, seats, meet: [{ x: cx - 51, y: cy + 3 }, { x: cx + 51, y: cy + 3 }], square: { cx, cy, rx: 84, ry: 54 }, pathY: cy }
}

export const blockAt = (s: Scene, x: number, y: number): Rect | null =>
  s.props.find(p => p.block !== null && x >= p.block.x && x < p.block.x + p.block.w && y >= p.block.y && y < p.block.y + p.block.h)?.block ?? null
export const blocked = (s: Scene, x: number, y: number): boolean => blockAt(s, x, y) !== null

/** Samples the straight line every 6px, both ends included. */
export function segmentClear(s: Scene, x0: number, y0: number, x1: number, y1: number): boolean {
  const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 6))
  for (let i = 0; i <= n; i++) if (blocked(s, x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n)) return false
  return true
}

export type Light = 'day' | 'evening' | 'night'
export type Season = 'winter' | 'spring' | 'summer' | 'autumn'
const SEASONS: Season[] = ['winter', 'spring', 'summer', 'autumn']
export const seasonAt = (d: Date): Season => SEASONS[Math.floor(((d.getMonth() + 1) % 12) / 3)]
export function lightAt(d: Date): Light {
  const h = d.getHours()
  if (h >= 21 || h < 6) return 'night'
  return h >= (seasonAt(d) === 'winter' ? 17 : 18) ? 'evening' : 'day'
}
