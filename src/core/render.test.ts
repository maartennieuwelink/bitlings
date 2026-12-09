import { assert, test } from 'orca/testing'
import { createWorld, type World } from './sim'
import { cloudAt, drawWorld, hitTest, shade, wrap, FIELD, type Env } from './render'
import { layoutScene } from './scene'

const W = 300, H = 260

// Records fillRect calls; every other canvas method is a no-op.
function stubCtx() {
  const rects: [number, number, number, number][] = [], styles: string[] = []
  const ctx: any = new Proxy({ rects, styles, fillStyle: '', imageSmoothingEnabled: true, measureText: (s: string) => ({ width: s.length * 5.4 }) }, {
    get: (t: any, k) => k in t ? t[k] : k === 'fillRect' ? (x: number, y: number, w: number, h: number) => { rects.push([x, y, w, h]); styles.push(t.fillStyle) } : () => {},
    set: (t: any, k, v) => { t[k] = v; return true },
  })
  return ctx
}

function worldAt(pos: [string, number, number][], park = false): World {
  const w = createWorld(W, H, pos.map(p => p[0]), 1, park ? layoutScene(W, H) : null)
  w.cousins.forEach((c, i) => { c.x = c.targetX = pos[i][1]; c.y = c.targetY = pos[i][2] })
  return w
}

test('hitTest finds the cousin under the point and null on grass', () => {
  const w = worldAt([['a', 60, 120], ['b', 200, 200]])
  assert.equal(hitTest(w, 60, 100, 3), 'a') // body, above the feet
  assert.equal(hitTest(w, 205, 160, 3), 'b')
  assert.equal(hitTest(w, 130, 40, 3), null)
  assert.equal(hitTest(w, 60, 130, 3), null) // below the feet
})

const ENVS: Env[] = [{ light: 'day', season: 'summer' }, { light: 'day', season: 'spring' }, { light: 'evening', season: 'autumn' }, { light: 'night', season: 'winter' }, { light: 'evening', season: 'summer' }]
for (const [park, env] of [[false, ENVS[0]], ...ENVS.map(e => [true, e])] as [boolean, Env][]) test(`drawWorld paints only inside the canvas (${park ? 'park' : 'plain'}, ${env.light}/${env.season})`, () => {
  // Cousins at the sim's extremes, with every bubble kind, a long name and all accessories.
  const w = worldAt([['a', 18, 63], ['b', W - 18, 63], ['c', 18, H - 18], ['d', W - 18, H - 18], ['e', 150, 63]], park)
  w.cousins[0].bubble = { kind: 'alert' }; w.cousins[0].activity = 'needs-you'
  w.cousins[1].bubble = { kind: 'chat', withBotId: 'zz', remote: true }; w.cousins[1].activity = 'chatting'
  w.cousins[2].bubble = { kind: 'sleep' }; w.cousins[2].activity = 'paused'
  w.cousins[3].bubble = { kind: 'typing' }; w.cousins[3].activity = 'working'
  w.cousins[4].bubble = { kind: 'chat', withBotId: 'a' }
  const names = { a: 'A very long bot name indeed', b: 'B', c: 'C', d: 'Dddddddddddddddd', e: 'E' }
  const worn = { a: ['tophat', 'glasses'], b: ['headphones'], c: ['beanie'], d: ['santa'] } as any
  w.cousins[4].moving = true
  const all = new Set(['a', 'b', 'c', 'd', 'e']), fx = { cheer: all, heart: all, cloud: all, shrug: all, stretch: all }
  w.pigeons.forEach((p, i) => { p.mode = i ? 'fly' : 'land'; p.x = i % 2 ? -5 : W + 5; p.y = i * 3 })
  for (let t = 0; t < 4000; t += 97) {
    const ctx = stubCtx()
    drawWorld(ctx, w, names, worn, { a: '#ff8a3d' }, t, 3, env, undefined, fx)
    assert.equal(ctx.imageSmoothingEnabled, false)
    assert.ok(ctx.rects.length > 100)
    for (const [x, y, rw, rh] of ctx.rects) assert.ok(x >= 0 && y >= 0 && x + rw <= W && y + rh <= H, `rect ${[x, y, rw, rh]} at t=${t}`)
  }
})

test('shade: day is unchanged; at night scenery gets darker than cousins', () => {
  const day: Env = { light: 'day', season: 'summer' }, night: Env = { light: 'night', season: 'summer' }
  assert.equal(shade('#ffffff', day, 'scenery'), '#ffffff')
  const sum = (h: string) => [1, 3, 5].reduce((a, i) => a + parseInt(h.slice(i, i + 2), 16), 0)
  const sc = shade('#ffffff', night, 'scenery'), co = shade('#ffffff', night, 'cousin')
  assert.match(sc, /^#[0-9a-f]{6}$/); assert.ok(sum(sc) < sum(co)); assert.ok(sum(co) < 765)
  assert.equal(shade('#fff', night, 'cousin'), co)
})
test('bubbles stay unshaded at night', () => {
  const night: Env = { light: 'night', season: 'summer' }
  const w = worldAt([['a', 60, 120]], true)
  let ctx = stubCtx(); drawWorld(ctx, w, { a: 'A' }, {}, { a: '#ff8a3d' }, 0, 3, night)
  assert.ok(!ctx.styles.includes('#fff'))
  w.cousins[0].bubble = { kind: 'typing' }; w.cousins[0].activity = 'working'
  ctx = stubCtx(); drawWorld(ctx, w, { a: 'A' }, {}, { a: '#ff8a3d' }, 0, 3, night)
  assert.ok(ctx.styles.includes('#fff'))
})
test('a scene-less world still paints plain FIELD first', () => {
  const ctx = stubCtx(); drawWorld(ctx, worldAt([['a', 60, 120]]), { a: 'A' }, {}, {}, 0, 3)
  assert.equal(ctx.styles[0], FIELD); assert.deepEqual(ctx.rects[0], [0, 0, W, H])
})

test('cloudAt finds the rain cloud beside a cousin with one, not its head', () => {
  const w = worldAt([['a', 60, 120], ['b', 200, 200]])
  const fx = { cloud: new Set(['a']) }, top = 120 - 45 // feet minus sprite height (paused: no breathing bob)
  w.cousins[0].activity = 'paused'
  assert.equal(cloudAt(w, 60, top - 10, 0, fx, 3), 'a') // cloud spans x 56..76, y top-15..top
  assert.equal(cloudAt(w, 60, top + 12, 0, fx, 3), null) // the face
  assert.equal(cloudAt(w, 200, 200 - 55, 0, fx, 3), null) // b has no cloud
})

test('a stretching cousin stands one body row taller on the same feet', () => {
  const w = worldAt([['a', 60, 120]]); w.cousins[0].activity = 'paused' // no breathing bob
  const top = (fx: object) => { const ctx = stubCtx(); drawWorld(ctx, w, {}, {}, { a: '#123456' }, 0, 3, undefined, undefined, fx); const ys = ctx.rects.filter((_: any, i: number) => ctx.styles[i] === '#123456').map((r: number[]) => r[1]); return [Math.min(...ys), Math.max(...ys)] }
  const [still, stretched] = [top({}), top({ stretch: new Set(['a']) })]
  assert.equal(stretched[0], still[0] - 3)
  assert.equal(stretched[1], still[1])
})

test('wrap fills lines word by word, cuts a word too long for a line, and ends past three lines in an ellipsis', () => {
  const fits = (n: number) => (t: string) => t.length <= n
  assert.deepEqual(wrap('hello there friend', fits(11)), ['hello there', 'friend'])
  assert.deepEqual(wrap('  spaced   out  ', fits(20)), ['spaced out'])
  assert.deepEqual(wrap('abcdefghijkl', fits(5)), ['abcde', 'fghij', 'kl'])
  assert.deepEqual(wrap('one two three four five six', fits(7)), ['one two', 'three', 'four…'])
  assert.deepEqual(wrap('', fits(5)), [])
})

test('a figure that says something gets a speech box above its head, inside the field', () => {
  const ctx = stubCtx(), w = worldAt([['a', 290, 120]])
  drawWorld(ctx, w, {}, {}, {}, 0, 3, undefined, undefined, { say: new Map([['a', 'hello there, how is it going today?']]) })
  const box = ctx.rects.find((r: number[], i: number) => ctx.styles[i] === '#fff' && r[2] > 40)
  assert.ok(box, 'a wide white box')
  assert.ok(box[1] + box[3] < 120 - 45, 'above the head')
  assert.ok(box[0] + box[2] <= W, 'inside the field')
})
