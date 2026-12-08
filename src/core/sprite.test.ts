import { assert, test } from 'orca/testing'
import { colorFor, buildSprite, PALETTE } from './sprite'

test('colour is stable per id and from the palette', () => {
  assert.equal(colorFor('a8a60c44'), colorFor('a8a60c44'))
  assert.ok(PALETTE.includes(colorFor('anything')))
})
test('sprite is 15x12', () => {
  const g = buildSprite('#ff8a3d', [], 'stand')
  assert.equal(g.length, 15); g.forEach(r => assert.equal(r.length, 12))
})
test('no accessory leaves the head rows empty', () => {
  const g = buildSprite('#ff8a3d', [], 'stand')
  assert.ok(g.slice(0, 3).every(r => r.every(c => c === null)))
})
test('tophat fills head rows; glasses change the eye row only', () => {
  assert.ok(buildSprite('#ff8a3d', ['tophat'], 'stand')[0].some(c => c !== null))
  const a = buildSprite('#ff8a3d', [], 'stand'), b = buildSprite('#ff8a3d', ['glasses'], 'stand')
  const changed = a.map((r, i) => r.join() !== b[i].join())
  assert.deepEqual(changed.map((c, i) => c ? i : -1).filter(i => i >= 0), [6])
})
test('body uses the given colour', () => {
  assert.ok(buildSprite('#123456', [], 'stand').flat().includes('#123456'))
})
test('santa hat fills the head rows; walking frames only change the legs', () => {
  assert.ok(buildSprite('#ff8a3d', ['santa'], 'stand')[0].includes('#d62828'))
  const a = buildSprite('#ff8a3d', [], 'stand'), b = buildSprite('#ff8a3d', [], 'stand', 1)
  assert.deepEqual(a.map((r, i) => r.join() !== b[i].join() ? i : -1).filter(i => i >= 0), [14])
})
test('crown and wizard sit on the head; the bow tie only changes the chest', () => {
  assert.ok(buildSprite('#ff8a3d', ['crown'], 'stand')[2].includes('#e63946'))
  assert.ok(buildSprite('#ff8a3d', ['wizard'], 'stand')[0].includes('#5a3fc0'))
  const a = buildSprite('#ff8a3d', [], 'stand'), b = buildSprite('#ff8a3d', ['bowtie'], 'stand')
  assert.deepEqual(a.map((r, i) => r.join() !== b[i].join() ? i : -1).filter(i => i >= 0), [9, 10, 11])
})
test('the early bird perches over a hat; the gold coin only changes the chest', () => {
  const hat = buildSprite('#ff8a3d', ['tophat'], 'stand'), both = buildSprite('#ff8a3d', ['tophat', 'earlybird'], 'stand')
  assert.equal(both[1][9], '#4aa3ff')
  assert.equal(hat[1][3], both[1][3]) // the hat is still there
  const a = buildSprite('#ff8a3d', [], 'stand'), b = buildSprite('#ff8a3d', ['coin'], 'stand')
  assert.deepEqual(a.map((r, i) => r.join() !== b[i].join() ? i : -1).filter(i => i >= 0), [9, 10, 11])
})
test('sunglasses only change the eye row; the scarf only the chest; flowers sit on the head', () => {
  const a = buildSprite('#ff8a3d', [], 'stand')
  const diff = (b: (string | null)[][]) => a.map((r, i) => r.join() !== b[i].join() ? i : -1).filter(i => i >= 0)
  assert.deepEqual(diff(buildSprite('#ff8a3d', ['sunglasses'], 'stand')), [6])
  assert.deepEqual(diff(buildSprite('#ff8a3d', ['scarf'], 'stand')), [9, 10, 11])
  assert.deepEqual(diff(buildSprite('#ff8a3d', ['flowercrown'], 'stand')), [2])
})
