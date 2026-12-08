// A few pigeons pecking on the square. They fly off when a walking cousin comes close and return later. Orca-free.
import type { Scene } from './scene'

export type PigeonMode = 'peck' | 'fly' | 'away' | 'land'
/** (x, y) is the feet; t: ms until the next hop (peck) or the return (away). */
export interface Pigeon { x: number; y: number; homeX: number; homeY: number; mode: PigeonMode; t: number; vx: number; vy: number; facing: 1 | -1 }

export const SCARE_PX = 30, FLY_PX_PER_S = 110, AWAY_MS: [number, number] = [6000, 15000]

/** Three pigeons just below the fountain, in front of the benches. */
export function makePigeons(scene: Scene): Pigeon[] {
  const { cx, cy } = scene.square
  return [[-30, 24], [21, 27], [3, 30]].map(([dx, dy], i) => ({ x: cx + dx, y: cy + dy, homeX: cx + dx, homeY: cy + dy, mode: 'peck', t: 300 * i, vx: 0, vy: 0, facing: i % 2 ? -1 : 1 }))
}

export function stepPigeons(ps: Pigeon[], walkers: { x: number; y: number; moving: boolean }[], width: number, dtMs: number, rng: () => number): void {
  const dt = dtMs / 1000
  for (const p of ps) {
    if (p.mode === 'peck') {
      const scare = walkers.find(c => c.moving && Math.hypot(c.x - p.x, c.y - p.y) < SCARE_PX)
      if (scare) {
        const dir = p.x === scare.x ? (rng() < 0.5 ? -1 : 1) : Math.sign(p.x - scare.x)
        p.mode = 'fly'; p.vx = dir * FLY_PX_PER_S * 0.7; p.vy = -FLY_PX_PER_S; p.facing = dir > 0 ? 1 : -1
        continue
      }
      p.t -= dtMs
      if (p.t <= 0) { // a little hop, staying near home
        p.facing = rng() < 0.5 ? -1 : 1
        p.x = Math.max(p.homeX - 9, Math.min(p.homeX + 9, p.x + p.facing * 3))
        p.t = 400 + rng() * 1200
      }
    } else if (p.mode === 'fly') {
      p.x += p.vx * dt; p.y += p.vy * dt
      if (p.y < -12 || p.x < -12 || p.x > width + 12) { p.mode = 'away'; p.t = AWAY_MS[0] + rng() * (AWAY_MS[1] - AWAY_MS[0]) }
    } else if (p.mode === 'away') {
      p.t -= dtMs
      if (p.t <= 0) { p.mode = 'land'; p.x = p.homeX + (rng() < 0.5 ? -60 : 60); p.y = -12 }
    } else {
      const dx = p.homeX - p.x, dy = p.homeY - p.y, d = Math.hypot(dx, dy), move = FLY_PX_PER_S * 0.6 * dt
      p.facing = dx >= 0 ? 1 : -1
      if (d <= move) { p.x = p.homeX; p.y = p.homeY; p.mode = 'peck'; p.t = 500 } else { p.x += dx / d * move; p.y += dy / d * move }
    }
  }
}
