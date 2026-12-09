import { assert, test } from 'orca/testing'
import { createWorld, setScene, step, MARGIN_PX, MEET_GAP_PX, MIN_CHAT_MS, type Steer, type World } from './sim'
import { blocked, layoutScene } from './scene'
import type { Bot, BotState, Interaction } from './model'

const T0 = 1_000_000, SPRITE_H = 45
const bot = (id: string, state: BotState = 'idle'): Bot => ({ id, name: id, state, stateSince: 0 })
const ix = (from: string, to: string, endedAt: number | null = null, startedAt = T0): Interaction => ({ id: from + to + startedAt, fromBotId: from, toBotId: to, startedAt, endedAt })
const inBounds = (w: World) => w.cousins.every(c => c.x >= MARGIN_PX && c.x <= w.width - MARGIN_PX && c.y >= MARGIN_PX + SPRITE_H && c.y <= w.height - MARGIN_PX)
const run = (w: World, bots: Bot[], ixs: Interaction[], ms: number, now = T0) => { for (let t = 0; t < ms; t += 100) w = step(w, bots, ixs, 100, now + t); return w }

test('idle cousins stay inside the margins over 10 simulated minutes', () => {
  const bots = ['a', 'b', 'c'].map(id => bot(id))
  let w = createWorld(300, 300, bots.map(b => b.id), 7)
  assert.ok(inBounds(w))
  for (let t = 0; t < 600_000; t += 100) { w = step(w, bots, [], 100, T0 + t); assert.ok(inBounds(w)) }
})
test('two cousins in an interaction meet within MEET_GAP_PX ± 1 and show chat bubbles', () => {
  const bots = [bot('a', 'working'), bot('b')]
  const w = run(createWorld(300, 300, ['a', 'b'], 1), bots, [ix('a', 'b')], 15_000)
  const [a, b] = w.cousins
  assert.ok(Math.abs(Math.hypot(a.x - b.x, a.y - b.y) - MEET_GAP_PX) <= 1)
  assert.equal(a.activity, 'chatting'); assert.equal(a.bubble?.kind, 'chat'); assert.equal(b.bubble?.kind, 'chat')
  assert.equal(a.bubble?.withBotId, 'b'); assert.ok(!a.bubble?.remote)
  assert.equal(a.facing, a.x < b.x ? 1 : -1); assert.equal(b.facing, -a.facing)
})
test('chat bubble stays at least MIN_CHAT_MS even if the interaction ended at once', () => {
  const bots = [bot('a'), bot('b')], i = ix('a', 'b', T0)
  let w = createWorld(300, 300, ['a', 'b'], 1)
  w = step(w, bots, [i], 100, T0 + MIN_CHAT_MS - 1)
  assert.equal(w.cousins[0].bubble?.kind, 'chat')
  w = step(w, bots, [i], 100, T0 + MIN_CHAT_MS)
  assert.equal(w.cousins[0].bubble, null); assert.equal(w.cousins[0].activity, 'idle')
})
test('remote interaction: cousin does not move and gets a remote chat bubble', () => {
  const bots = [bot('a')], w0 = createWorld(300, 300, ['a'], 3), x = w0.cousins[0].x, y = w0.cousins[0].y
  const w = run(w0, bots, [ix('a', 'elsewhere')], 5000)
  const c = w.cousins[0]
  assert.equal(c.x, x); assert.equal(c.y, y)
  assert.deepEqual(c.bubble, { kind: 'chat', withBotId: 'elsewhere', remote: true })
})
test('self-interaction and unknown-bot interaction are ignored', () => {
  const bots = [bot('a', 'working')]
  const w = step(createWorld(300, 300, ['a'], 3), bots, [ix('a', 'a'), ix('x', 'y')], 100, T0)
  assert.equal(w.cousins[0].bubble?.kind, 'typing'); assert.equal(w.cousins[0].activity, 'working')
})
test('state bubbles: needs-you, paused and working stand still', () => {
  const bots = [bot('a', 'needs-you'), bot('b', 'paused'), bot('c', 'working')]
  const w0 = createWorld(300, 300, ['a', 'b', 'c'], 2), p = w0.cousins.map(c => [c.x, c.y])
  const w = run(w0, bots, [], 3000)
  assert.deepEqual(w.cousins.map(c => c.bubble?.kind), ['alert', 'sleep', 'typing'])
  assert.deepEqual(w.cousins.map(c => [c.x, c.y]), p)
})
test('30 cousins in 300x300 all stay in bounds; step over 30 cousins runs under 2ms on average across 1000 steps', () => {
  const ids = Array.from({ length: 30 }, (_, i) => 'b' + i), bots = ids.map(id => bot(id))
  const ixs = [ix('b0', 'b1'), ix('b2', 'b3'), ix('b4', 'zzz')]
  let w = createWorld(300, 260, ids, 5, layoutScene(300, 260))
  const t0 = performance.now()
  for (let i = 0; i < 1000; i++) { w = step(w, bots, ixs, 100, T0 + i * 100); assert.ok(inBounds(w)) }
  assert.ok((performance.now() - t0) / 1000 < 2)
})
test('removed bots disappear, new bots appear', () => {
  let w = createWorld(300, 300, ['a', 'b'], 1)
  w = step(w, [bot('b'), bot('c')], [], 100, T0)
  assert.deepEqual(w.cousins.map(c => c.botId), ['b', 'c']); assert.ok(inBounds(w))
})
test('idle cousins rest between short strolls instead of walking all the time', () => {
  const bots = ['a', 'b', 'c'].map(id => bot(id))
  let w = createWorld(300, 300, bots.map(b => b.id), 9), still = 0, moving = 0
  for (let t = 0; t < 120_000; t += 100) { w = step(w, bots, [], 100, T0 + t); for (const c of w.cousins) c.moving ? moving++ : still++ }
  assert.ok(still > moving, `still ${still} vs moving ${moving}`)
  assert.ok(moving > 0)
})
test('the held cousin stands still, even when called to a chat', () => {
  const bots = [bot('a'), bot('b')], w0 = createWorld(300, 300, ['a', 'b'], 1), x = w0.cousins[0].x, y = w0.cousins[0].y
  let w = w0
  for (let t = 0; t < 10_000; t += 100) w = step(w, bots, [ix('a', 'b')], 100, T0 + t, 'a')
  assert.equal(w.cousins[0].x, x); assert.equal(w.cousins[0].y, y); assert.equal(w.cousins[0].moving, false)
})

const park = () => layoutScene(300, 260)
test('cousins never stand inside a block over 10 simulated minutes', () => {
  const sc = park(), ids = Array.from({ length: 10 }, (_, i) => 'c' + i), bots = ids.map(id => bot(id))
  let w = createWorld(300, 260, ids, 11, sc)
  for (let t = 0; t < 600_000; t += 100) { w = step(w, bots, [], 100, T0 + t); for (const c of w.cousins) assert.ok(!blocked(sc, c.x, c.y), `${c.botId} at ${c.x},${c.y}`) }
})
test('a paused cousin walks to a bench seat and sleeps there', () => {
  const sc = park(), w = run(createWorld(300, 260, ['a'], 4, sc), [bot('a', 'paused')], [], 20_000)
  const c = w.cousins[0]
  assert.notEqual(c.seat, null)
  assert.deepEqual([c.x, c.y], [sc.seats[c.seat!].x, sc.seats[c.seat!].y])
  assert.equal(c.bubble?.kind, 'sleep')
})
test('five paused cousins: four get seats, the fifth sleeps where it stands', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'], w = run(createWorld(300, 260, ids, 4, park()), ids.map(id => bot(id, 'paused')), [], 30_000)
  const seats = w.cousins.map(c => c.seat).filter(s => s !== null)
  assert.equal(seats.length, 4); assert.equal(new Set(seats).size, 4)
  assert.equal(w.cousins.filter(c => c.seat === null)[0].bubble?.kind, 'sleep')
})
test('a cousin that wakes leaves its seat free', () => {
  let w = run(createWorld(300, 260, ['a', 'b', 'c', 'd', 'e'], 4, park()), ['a', 'b', 'c', 'd', 'e'].map(id => bot(id, 'paused')), [], 30_000)
  const sitter = w.cousins.find(c => c.seat !== null)!, seat = sitter.seat, waiting = w.cousins.find(c => c.seat === null)!
  const bots = w.cousins.map(c => bot(c.botId, c === sitter ? 'idle' : 'paused'))
  w = run(w, bots, [], 30_000, T0 + 30_000)
  assert.equal(sitter.seat, null)
  assert.equal(waiting.seat, seat)
})
test('a chat pair meets at the fountain rim; a second pair meets halfway', () => {
  const sc = park(), ids = ['a', 'b', 'c', 'd']
  const w = run(createWorld(300, 260, ids, 6, sc), ids.map(id => bot(id)), [ix('a', 'b'), ix('c', 'd')], 15_000)
  const [a, b, c, d] = w.cousins
  const at = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.abs(p.x - q.x) <= 1 && Math.abs(p.y - q.y) <= 1
  assert.ok((at(a, sc.meet[0]) && at(b, sc.meet[1])) || (at(a, sc.meet[1]) && at(b, sc.meet[0])), `${a.x},${a.y} ${b.x},${b.y}`)
  assert.ok(Math.abs(Math.hypot(c.x - d.x, c.y - d.y) - MEET_GAP_PX) <= 1)
  assert.ok(!blocked(sc, c.x, c.y) && !blocked(sc, d.x, d.y))
})
test('setScene moves a cousin out of a new block', () => {
  const sc = park(), w = createWorld(300, 260, ['a'], 1)
  const c = w.cousins[0]; c.x = c.targetX = sc.square.cx; c.y = c.targetY = sc.square.cy
  setScene(w, sc)
  assert.ok(!blocked(sc, c.x, c.y)); assert.ok(inBounds(w))
})
test('a sleeper below a bench walks around its legs to the seat', () => {
  const sc = park(), ids = ['a', 'b', 'c', 'e']
  const w = createWorld(300, 260, ids, 4, sc)
  w.cousins.slice(0, 3).forEach((c, i) => { c.seat = i + 1; c.x = c.targetX = sc.seats[i + 1].x; c.y = c.targetY = sc.seats[i + 1].y })
  const e = w.cousins[3]; e.x = e.targetX = 80; e.y = e.targetY = 230
  run(w, ids.map(id => bot(id, 'paused')), [], 300_000)
  assert.equal(e.seat, 0)
  assert.deepEqual([e.x, e.y], [sc.seats[0].x, sc.seats[0].y])
})
test('a chat pair split by the fountain still meets', () => {
  const sc = park(), cx = sc.square.cx, ids = ['a', 'b', 'r', 's']
  const w = createWorld(300, 260, ids, 6, sc)
  const put = (i: number, x: number, y: number) => { const c = w.cousins[i]; c.x = c.targetX = x; c.y = c.targetY = y }
  put(0, 40, 80); put(1, 260, 80); put(2, cx - 5, 100); put(3, cx + 5, 200)
  run(w, ids.map(id => bot(id)), [ix('a', 'b'), ix('r', 's')], 30_000)
  const [, , r, s] = w.cousins
  assert.ok(Math.abs(Math.hypot(r.x - s.x, r.y - s.y) - MEET_GAP_PX) <= 1, `${r.x},${r.y} ${s.x},${s.y}`)
})
test('a held cousin below holdMaxY walks up to it, then stands still', () => {
  const w = createWorld(300, 600, ['a'], 1), c = w.cousins[0]
  c.x = c.targetX = 150; c.y = c.targetY = 560
  for (let t = 0; t < 30_000; t += 100) step(w, [bot('a')], [], 100, T0 + t, 'a', 300)
  assert.ok(Math.abs(c.y - 300) < 1); assert.equal(c.x, 150)
  for (let t = 0; t < 5000; t += 100) step(w, [bot('a')], [], 100, T0 + t, 'a', 300)
  assert.ok(Math.abs(c.y - 300) < 1); assert.equal(c.moving, false)
})
test('a runner stepped in 100 ms chunks never crosses a bench leg', () => {
  const sc = park(), bench = sc.props.find(p => p.kind === 'bench')!.block!
  const w = createWorld(300, 260, ['c', 'd', 'a', 'b'], 3, sc) // c and d hold the fountain, so a and b meet halfway, straight across the legs
  const [, , a, b] = w.cousins
  a.x = a.targetX = bench.x + 15; a.y = a.targetY = bench.y - 3 // just above the legs
  b.x = b.targetX = bench.x + 15; b.y = b.targetY = bench.y + 40 // straight below: a chat makes a run for it
  let px = a.x, py = a.y
  for (let t = 0; t < 5000; t += 100) {
    step(w, ['c', 'd', 'a', 'b'].map(id => bot(id)), [ix('c', 'd', null, T0 - 1), ix('a', 'b')], 100, T0 + t)
    const n = Math.ceil(Math.hypot(a.x - px, a.y - py))
    for (let i = 0; i <= n; i++) assert.ok(!blocked(sc, px + (a.x - px) * i / Math.max(1, n), py + (a.y - py) * i / Math.max(1, n)), `crossed at ${a.x},${a.y}`)
    px = a.x; py = a.y
  }
})
test('a newer chat pair does not take the fountain from an earlier one', () => {
  const sc = park(), ids = ['c', 'd', 'a', 'b']
  const w = run(createWorld(300, 260, ids, 6, sc), ids.map(id => bot(id)), [ix('a', 'b', null, T0), ix('c', 'd', null, T0 + 1)], 15_000)
  const [, , a, b] = w.cousins
  const at = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.abs(p.x - q.x) <= 1 && Math.abs(p.y - q.y) <= 1
  assert.ok((at(a, sc.meet[0]) && at(b, sc.meet[1])) || (at(a, sc.meet[1]) && at(b, sc.meet[0])), `${a.x},${a.y} ${b.x},${b.y}`)
})

test('a steered cousin walks to its spot and stays there instead of strolling off', () => {
  const w = createWorld(400, 300, ['g'], 3)
  const c = w.cousins[0]
  c.x = 100; c.y = 150; c.targetX = 100; c.targetY = 150
  const steer = new Map<string, Steer>([['g', { x: 160, y: 150 }]])
  for (let t = 0; t < 5000; t += 100) step(w, [bot('g')], [], 100, T0 + t, null, Infinity, steer)
  assert.ok(Math.abs(c.x - 160) < 1 && Math.abs(c.y - 150) < 1, `at ${c.x},${c.y}`)
  for (let t = 0; t < 20_000; t += 100) step(w, [bot('g')], [], 100, T0 + t, null, Infinity, steer)
  assert.ok(Math.abs(c.x - 160) < 1, 'still there after 20 s')
})

test('a shared position far away is a jump; a steered working cousin keeps its bubble', () => {
  const w = createWorld(400, 300, ['g'], 3)
  const c = w.cousins[0]
  c.x = 30; c.y = 100
  step(w, [bot('g', 'working')], [], 16, T0, null, Infinity, new Map([['g', { x: 300, y: 250 }]]))
  assert.deepEqual([c.x, c.y], [300, 250])
  assert.equal(c.bubble?.kind, 'typing')
})

test('the player walks at its own speed and never into a prop; a shared spot in a prop or off the field ends up somewhere free', () => {
  const sc = layoutScene(400, 300)
  const w = createWorld(400, 300, ['me'], 3, sc)
  const c = w.cousins[0]
  c.x = 50; c.y = 250; c.targetX = 50; c.targetY = 250
  step(w, [bot('me')], [], 50, T0, null, Infinity, new Map([['me', { x: 200, y: 250, speed: 60 }]]))
  assert.ok(Math.abs(c.x - 53) < 0.01, `moved ${c.x - 50}px in 50 ms`)
  const fountain = sc.props.find(p => p.kind === 'fountain')!.block!
  step(w, [bot('me')], [], 16, T0, null, Infinity, new Map([['me', { x: fountain.x + 5, y: fountain.y + 5 }]])) // a peer's spot that is a prop here
  assert.ok(!blocked(sc, c.targetX, c.targetY))
  for (let t = 0; t < 3000; t += 50) step(w, [bot('me')], [], 50, T0, null, Infinity, new Map([['me', { x: c.x + 12, y: c.y, speed: 60 }]])) // holding a key into the fountain
  assert.ok(!blocked(sc, c.x, c.y))
  step(w, [bot('me')], [], 16, T0, null, Infinity, new Map([['me', { x: -500, y: 9999, speed: 60 }]]))
  assert.ok(c.targetX >= MARGIN_PX && c.targetY <= 300 - MARGIN_PX)
})
