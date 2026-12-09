import { assert, test } from 'orca/testing'
import { GUEST_TTL_MS, LIVE_MS, MOVE_MS, SEND_MS, ownGuests, parseAddress, parseGuests, parseMoves, party, type Guest, type Moves } from './party'
import type { Handlers } from './transport'
import type { Saved } from '../core/saved'

const guest = (over: Partial<Guest> = {}): Guest => ({ id: 'a1', name: 'Pixel', state: 'working', color: '#c77dff', worn: ['crown'], ...over })
const msg = (bots: unknown[]) => ({ v: 1, bots })

function setup() {
  let clock = 0
  const timers: { fn: () => void; ms: number }[] = []
  const sent: unknown[] = []
  const io = { handlers: null as Handlers | null, closed: 0, fail: null as Error | null, joinedWith: null as unknown }
  const fakeRoom = () => ({ id: 'me', port: 4817, send: (b: unknown) => { sent.push(b) }, close: () => { io.closed++ } })
  let changes = 0
  const moved: Moves[] = []
  const p = party({
    host: (async (_code: string, h: Handlers) => { if (io.fail) throw io.fail; io.handlers = h; return fakeRoom() }) as any,
    join: (async (code: string, address: string, h: Handlers, port: number) => { if (io.fail) throw io.fail; io.joinedWith = { code, address, port }; io.handlers = h; return fakeRoom() }) as any,
    addresses: () => ['192.168.1.21'],
    now: () => clock,
    setInterval: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t },
    clearInterval: t => { const i = timers.indexOf(t as any); if (i >= 0) timers.splice(i, 1) },
  }, () => { changes++ }, m => { moved.push(m) })
  const tick = (ms: number) => { clock += ms; for (const t of [...timers]) t.fn() }
  return { p, io, sent, timers, tick, moved, changes: () => changes }
}

test('parseGuests takes a well-formed message and drops duplicate items', () => {
  assert.deepEqual(parseGuests(msg([guest({ worn: ['crown', 'crown'] })])), [guest()])
  assert.deepEqual(parseGuests(msg([])), [])
})

test('parseGuests refuses anything off, since it comes from another machine', () => {
  for (const bad of [
    null, 'x', { v: 2, bots: [] }, { v: 1 }, msg([{}]),
    msg(Array.from({ length: 17 }, (_, i) => guest({ id: `a${i}` }))),
    msg([guest({ id: 'UPPER' })]), msg([guest({ id: '../x' })]),
    msg([guest({ name: '' })]), msg([guest({ name: '   ' })]), msg([guest({ name: 'x'.repeat(25) })]),
    msg([guest({ state: 'sleeping' as any })]),
    msg([guest({ color: 'red' })]), msg([guest({ color: '#fff;background:url(x)' })]),
    msg([guest({ worn: ['jetpack' as any] })]), msg([guest({ worn: ['__proto__' as any] })]),
    msg([guest({ worn: Array(9).fill('crown') })]),
  ]) assert.equal(parseGuests(bad), null, JSON.stringify(bad))
})

test('ownGuests shares look and status under the alias, and a message of them parses back', () => {
  const saved: Saved = { version: 1, plazas: [{ id: 'main', name: 'Home' }], assignment: {}, prefs: { b1: { nickname: 'Skipper', earned: ['tophat'], worn: ['tophat'], color: '#ff8a3d' } } as any }
  const own = ownGuests([{ id: 'b1', name: 'Scout', state: 'needs-you', stateSince: 5 }, { id: 'b2', name: 'Reviewer', state: 'idle', stateSince: 0 }], saved, id => `x${id}`)
  assert.deepEqual(own[0], { id: 'xb1', name: 'Skipper', state: 'needs-you', color: '#ff8a3d', worn: ['tophat'] })
  assert.equal(own[1].name, 'Reviewer')
  assert.deepEqual(parseGuests(msg(own)), own)
})

test('parseAddress takes an IP with or without a port', () => {
  assert.deepEqual(parseAddress(' 192.168.1.20 '), { address: '192.168.1.20', port: 4817 })
  assert.deepEqual(parseAddress('192.168.1.20:4900'), { address: '192.168.1.20', port: 4900 })
  assert.equal(parseAddress('192.168.1.20:99999'), null)
  assert.equal(parseAddress('http://x'), null)
})

test('hosting shows the code and address, sends our bots, and hears visitors under their peer', async () => {
  const s = setup()
  s.p.share([guest({ id: 'me1' })]) // before a room: nothing to send to
  assert.equal(s.sent.length, 0)
  const r = await s.p.host()
  assert.equal(r.mode, 'hosting')
  assert.deepEqual(r.mode === 'hosting' && r.addresses, ['192.168.1.21'])
  assert.deepEqual(s.sent, [msg([guest({ id: 'me1' })])])

  s.io.handlers!.onMessage('peer1', msg([guest()]))
  assert.deepEqual(s.p.guests(), [guest({ id: 'peer1:a1' })])
  s.io.handlers!.onMessage('peer1', { v: 1, bots: 'junk' })
  assert.deepEqual(s.p.guests(), [guest({ id: 'peer1:a1' })]) // a bad message changes nothing

  s.p.share([guest({ id: 'me1' })]) // unchanged: waits for the timer
  assert.equal(s.sent.length, 1)
  s.p.share([guest({ id: 'me1', state: 'idle' })])
  assert.equal(s.sent.length, 2)
  s.tick(SEND_MS)
  assert.equal(s.sent.length, 3) // the timer resends, so a newcomer sees us within SEND_MS
})

test('a visitor that goes quiet disappears after GUEST_TTL_MS', async () => {
  const s = setup()
  await s.p.host()
  s.io.handlers!.onMessage('peer1', msg([guest()]))
  for (let t = SEND_MS; t < GUEST_TTL_MS; t += SEND_MS) s.tick(SEND_MS)
  assert.equal(s.p.guests().length, 1)
  const before = s.changes()
  s.tick(SEND_MS)
  assert.deepEqual(s.p.guests(), [])
  assert.ok(s.changes() > before)
})

test('joining passes code, address and port; the host leaving ends the room with the reason', async () => {
  const s = setup()
  const r = await s.p.join('k7mpx-3rq9t', '192.168.1.20:4900')
  assert.deepEqual(r, { mode: 'joined', address: '192.168.1.20:4900' })
  assert.deepEqual(s.io.joinedWith, { code: 'k7mpx-3rq9t', address: '192.168.1.20', port: 4900 })
  s.io.handlers!.onMessage('host1', msg([guest()]))
  s.io.handlers!.onClose!('host left')
  assert.deepEqual(s.p.state(), { mode: 'off', error: 'Left the room: host left' })
  assert.deepEqual(s.p.guests(), [])
  assert.equal(s.timers.length, 0)
})

test('a failed join or host says why, and leaving clears everything', async () => {
  const s = setup()
  assert.match((await s.p.join('code', 'not an address')).mode === 'off' ? (s.p.state() as any).error : '', /address/)
  s.io.fail = new Error('connect ECONNREFUSED 192.168.1.20:4817')
  assert.match((await s.p.join('code', '192.168.1.20') as any).error, /nobody is hosting/)
  s.io.fail = new Error('listen EADDRINUSE: address already in use')
  assert.match((await s.p.host() as any).error, /already in use/)
  s.io.fail = null
  await s.p.host()
  s.io.handlers!.onMessage('peer1', msg([guest()]))
  const old = s.io.handlers!
  assert.deepEqual(s.p.leave(), { mode: 'off' })
  assert.equal(s.io.closed, 1)
  old.onMessage('peer1', msg([guest()])) // late frames of the closed room are ignored
  assert.deepEqual(s.p.guests(), [])
  assert.equal(s.timers.length, 0)
})

const me = { name: 'Joey', color: '#ff8a3d', x: -12, y: 30 }

test('parseMoves takes offsets and a figure, and refuses anything off', () => {
  assert.deepEqual(parseMoves({ v: 1, pos: { a1: [3, -4] }, me }), { pos: { a1: [3, -4] }, me })
  assert.deepEqual(parseMoves({ v: 1, pos: {}, me: null }), { pos: {}, me: null })
  for (const bad of [
    { v: 1, pos: [] }, { v: 1, pos: { a1: [1.5, 2] } }, { v: 1, pos: { a1: [1] } }, { v: 1, pos: { a1: [99999, 0] } },
    { v: 1, pos: { __proto__x: [1, 2] } }, { v: 1, pos: Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`a${i}`, [0, 0]])) },
    { v: 1, pos: {}, me: { ...me, name: '' } }, { v: 1, pos: {}, me: { ...me, color: 'red' } }, { v: 1, pos: {}, me: { ...me, x: NaN } },
  ]) assert.equal(parseMoves(bad), null, JSON.stringify(bad))
})

test('positions go out as they are; a bad one never leaves', async () => {
  const s = setup()
  s.p.move({ a1: [1, 2] }, me) // no room yet
  await s.p.host()
  const before = s.sent.length
  s.p.move({ a1: [1, 2] }, me)
  assert.deepEqual(s.sent.at(-1), { v: 1, pos: { a1: [1, 2] }, me })
  s.p.move({ a1: [NaN, 2] }, null)
  assert.equal(s.sent.length, before + 1)
})

test('peer positions reach the panel in batches; a quiet peer stops being live but its figure stays', async () => {
  const s = setup()
  await s.p.host()
  s.io.handlers!.onMessage('peer1', msg([guest(), guest({ id: 'b2' })]))
  s.io.handlers!.onMessage('peer1', { v: 1, pos: { a1: [5, 6] }, me })
  s.io.handlers!.onMessage('peer1', { v: 1, pos: { a1: [9999999, 6] }, me }) // ignored, the last good one stays
  assert.equal(s.moved.length, 0) // nothing before the flush timer
  s.tick(MOVE_MS)
  assert.deepEqual(s.moved.at(-1), { pos: { 'peer1:a1': [5, 6] }, avatars: [{ ...me, id: 'peer1:me' }], live: ['peer1'] })
  s.tick(MOVE_MS)
  assert.equal(s.moved.length, 1) // unchanged: no post
  s.tick(LIVE_MS)
  assert.deepEqual(s.moved.at(-1), { pos: {}, avatars: [{ ...me, id: 'peer1:me' }], live: [] })
  assert.deepEqual(s.p.moves(), s.moved.at(-1))
  s.p.leave()
  assert.deepEqual(s.p.moves(), { pos: {}, avatars: [], live: [] })
})

test('a figure can say something: trimmed, control characters blanked, too long or empty refused', () => {
  assert.equal(parseMoves({ v: 1, pos: {}, me: { ...me, say: '  hi there ' } })!.me!.say, 'hi there')
  assert.equal(parseMoves({ v: 1, pos: {}, me: { ...me, say: 'a\u0007b' } })!.me!.say, 'a b')
  for (const say of ['', '   ', 'x'.repeat(121), 42]) assert.equal(parseMoves({ v: 1, pos: {}, me: { ...me, say } }), null, JSON.stringify(say))
})

test('only the fields peers check leave this computer', async () => {
  const s = setup()
  await s.p.host()
  s.p.move({}, { ...me, say: 'hi', secret: 'x' } as any)
  assert.deepEqual(s.sent.at(-1), { v: 1, pos: {}, me: { ...me, say: 'hi' } })
})
