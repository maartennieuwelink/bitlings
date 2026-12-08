import { assert, test } from 'orca/testing'
import { makePigeons, stepPigeons, AWAY_MS, SCARE_PX } from './pigeons'
import { blocked, layoutScene } from './scene'

const sc = layoutScene(300, 260)
let seed = 1
const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647

test('pigeons start on free ground and peck near home while nobody walks by', () => {
  const ps = makePigeons(sc)
  assert.equal(ps.length, 3)
  for (const p of ps) assert.ok(!blocked(sc, p.x, p.y))
  for (let t = 0; t < 60_000; t += 100) stepPigeons(ps, [{ x: 20, y: 80, moving: true }], 300, 100, rng)
  for (const p of ps) { assert.equal(p.mode, 'peck'); assert.ok(Math.abs(p.x - p.homeX) <= 9 && p.y === p.homeY) }
})

test('a walking cousin close by scares a pigeon off the canvas; it comes home later', () => {
  const ps = makePigeons(sc), p = ps[0]
  const walker = { x: p.x + SCARE_PX - 5, y: p.y, moving: true }
  stepPigeons(ps, [walker], 300, 100, rng)
  assert.equal(p.mode, 'fly'); assert.ok(p.vx < 0, 'flies away from the walker')
  walker.moving = false
  let t = 0
  for (; t < 5000 && p.mode === 'fly'; t += 100) stepPigeons(ps, [walker], 300, 100, rng)
  assert.equal(p.mode, 'away')
  for (; t < 5000 + AWAY_MS[1] + 10_000 && p.mode !== 'peck'; t += 100) stepPigeons(ps, [walker], 300, 100, rng)
  assert.equal(p.mode, 'peck'); assert.deepEqual([p.x, p.y], [p.homeX, p.homeY])
})

test('a standing cousin does not scare pigeons', () => {
  const ps = makePigeons(sc)
  stepPigeons(ps, [{ x: ps[0].x, y: ps[0].y, moving: false }], 300, 100, rng)
  assert.equal(ps[0].mode, 'peck')
})
