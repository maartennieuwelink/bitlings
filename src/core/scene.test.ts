import { assert, test } from 'orca/testing'
import { blocked, layoutScene, lightAt, seasonAt, segmentClear, type Rect } from './scene'

const H = 260
const SIZE: Record<string, [number, number]> = { tree: [36, 33], bench: [30, 15], lamp: [12, 30], flowers: [9, 9] }
const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

test('lightAt: night 21-06, evening 18-21 (17-21 in Dec-Feb), else day', () => {
  const at = (m: number, h: number, min = 0) => lightAt(new Date(2026, m, 1, h, min))
  assert.equal(at(6, 12), 'day'); assert.equal(at(6, 19), 'evening'); assert.equal(at(6, 17, 30), 'day')
  assert.equal(at(11, 17, 30), 'evening'); assert.equal(at(6, 23), 'night'); assert.equal(at(6, 5, 59), 'night'); assert.equal(at(6, 6), 'day')
  assert.equal(at(1, 17), 'evening'); assert.equal(at(2, 17), 'day')
})
test('seasonAt: Dec-Feb winter, Mar-May spring, Sep-Nov autumn, else summer', () => {
  const want = ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter']
  want.forEach((s, m) => assert.equal(seasonAt(new Date(2026, m, 10)), s, String(m)))
})
for (const [W, H] of [[260, 260], [300, 260], [400, 260], [300, 420], [300, 700], [400, 900]]) {
  test(`layout at ${W}x${H}: props inside, blocks disjoint, seats and meet spots free`, () => {
    const s = layoutScene(W, H)
    for (const p of s.props) {
      const [w, h] = SIZE[p.kind] ?? [66, 54]
      assert.ok(p.left >= 0 && p.top >= 0 && p.left + w <= W && p.top + h <= H, `${p.kind} at ${p.left},${p.top}`)
    }
    const blocks = s.props.flatMap(p => p.block ? [p.block] : [])
    blocks.forEach((a, i) => blocks.slice(i + 1).forEach(b => assert.ok(!overlap(a, b), `${JSON.stringify(a)} vs ${JSON.stringify(b)}`)))
    assert.equal(s.seats.length, 4)
    for (const p of [...s.seats, ...s.meet]) assert.ok(!blocked(s, p.x, p.y), JSON.stringify(p))
  })
}
test('blocked and segmentClear see the fountain', () => {
  const s = layoutScene(300, H), { cx, cy } = s.square
  assert.ok(blocked(s, cx, cy)); assert.ok(!blocked(s, cx, 30))
  assert.ok(!segmentClear(s, cx - 60, cy, cx + 60, cy)); assert.ok(segmentClear(s, 70, 70, 200, 70))
})
test('at 260px at least half the walkable area is free', () => {
  const s = layoutScene(260, H)
  let free = 0, all = 0
  for (let x = 18; x <= 242; x += 6) for (let y = 63; y <= 242; y += 6) { all++; if (!blocked(s, x, y)) free++ }
  assert.ok(free / all >= 0.5)
})
test('a tall panel centres the square and gets extra trees and flowers', () => {
  const short = layoutScene(300, 260), tall = layoutScene(300, 700)
  assert.equal(short.square.cy, 141)
  assert.ok(Math.abs(tall.square.cy - 350) <= 12)
  const n = (s: typeof tall, k: string) => s.props.filter(p => p.kind === k).length
  assert.ok(n(tall, 'tree') > n(short, 'tree')); assert.ok(n(tall, 'flowers') > n(short, 'flowers'))
})
