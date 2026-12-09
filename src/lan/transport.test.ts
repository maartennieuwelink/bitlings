import { assert, test } from 'orca/testing'
import net from 'node:net'
import { randomBytes } from 'node:crypto'
import { channel, host, join, makeCode, normalizeCode, type Handlers } from './transport'

const LOCAL = '127.0.0.1'
const inbox = () => {
  const got: { from: string; body: unknown }[] = []
  let wake = () => {}
  const h: Handlers & { closed?: string } = { onMessage: (from, body) => { got.push({ from, body }); wake() }, onClose: r => { h.closed = r } }
  const next = (n = 1) => new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`waited for ${n}, got ${got.length}`)), 2000)
    wake = () => { if (got.length >= n) { clearTimeout(t); resolve() } }
    wake()
  })
  return { got, h, next }
}
const closed = (s: net.Socket) => new Promise<void>(resolve => s.on('close', () => resolve()).resume()) // a paused socket never reports close

test('makeCode makes codes normalizeCode accepts; input is forgiving about case and dashes', () => {
  for (let i = 0; i < 50; i++) assert.ok(normalizeCode(makeCode()))
  assert.equal(normalizeCode('abcde fghjk'), 'ABCDEFGHJK')
  assert.equal(normalizeCode('ABCDE-FGHJ'), null)
  assert.equal(normalizeCode('ABCDE-FGHJO'), null) // O is not in the alphabet
})

test('host passes each message to everyone else, tagged with who sent it', async () => {
  const code = makeCode()
  const H = inbox(), A = inbox(), B = inbox()
  const room = await host(code, H.h, 0, LOCAL)
  try {
    const a = await join(code, LOCAL, A.h, room.port)
    const b = await join(code, LOCAL, B.h, room.port)

    a.send({ hi: 'from a' })
    await H.next(); await B.next()
    assert.deepEqual(H.got[0].body, { hi: 'from a' })
    assert.equal(B.got[0].from, H.got[0].from)
    assert.equal(A.got.length, 0) // no echo to the sender

    room.send({ hi: 'from host' })
    await A.next(); await B.next(2)
    assert.deepEqual(A.got[0], { from: room.id, body: { hi: 'from host' } })
    assert.deepEqual(B.got[1], { from: room.id, body: { hi: 'from host' } })

    b.send({ n: 1 }); b.send({ n: 2 }) // counters advance per frame
    await A.next(3)
    assert.deepEqual(A.got.slice(1).map(m => m.body), [{ n: 1 }, { n: 2 }])
  } finally { room.close() }
})

test('a wrong code is refused and never delivers a message', async () => {
  const H = inbox()
  const room = await host(makeCode(), H.h, 0, LOCAL)
  try {
    await assert.rejects(join(makeCode(), LOCAL, inbox().h, room.port), /wrong code/)
    assert.equal(H.got.length, 0)
  } finally { room.close() }
})

test('a joiner refuses a host that does not know the code', async () => {
  // Answers the challenge with a made-up MAC, as a stranger listening on the port would.
  const fake = net.createServer(s => {
    s.write(JSON.stringify({ v: 1, n: Buffer.alloc(16, 1).toString('base64') }) + '\n')
    s.once('data', () => s.write(JSON.stringify({ mac: Buffer.alloc(32).toString('base64') }) + '\n'))
  })
  await new Promise<void>(r => fake.listen(0, LOCAL, r))
  try {
    await assert.rejects(join(makeCode(), LOCAL, inbox().h, (fake.address() as net.AddressInfo).port), /does not know the code/)
  } finally { fake.close() }
})

test('garbage or an oversized line drops the connection; the host keeps serving', async () => {
  const code = makeCode()
  const H = inbox()
  const room = await host(code, H.h, 0, LOCAL)
  try {
    const junk = net.connect(room.port, LOCAL)
    junk.on('error', () => {})
    junk.write('not json\n')
    await closed(junk)

    const big = net.connect(room.port, LOCAL)
    big.on('error', () => {})
    big.write('x'.repeat(70 * 1024))
    await closed(big)

    const a = await join(code, LOCAL, inbox().h, room.port)
    a.send({ ok: true })
    await H.next()
  } finally { room.close() }
})

test('a frame opens once, in order, and only untampered', () => {
  const key = randomBytes(32)
  const tx = channel(key, 1), rx = channel(key, 0)
  const f1 = tx.seal({ n: 1 }), f2 = tx.seal({ n: 2 })
  assert.throws(() => channel(key, 0).open(f2)) // out of order
  assert.deepEqual(rx.open(f1), { n: 1 })
  assert.throws(() => channel(key, 0).open(f1.slice(0, -4) + 'AAAA')) // tampered
  assert.throws(() => rx.open(f1)) // replayed
  assert.throws(() => channel(key, 1).open(f1)) // own direction reflected back
  assert.throws(() => channel(randomBytes(32), 0).open(f1)) // other key
})

test('oversized messages are refused before sending', async () => {
  const room = await host(makeCode(), inbox().h, 0, LOCAL)
  try { assert.throws(() => room.send({ s: 'x'.repeat(50 * 1024) }), /too large/) } finally { room.close() }
})

test('the joiner hears when the host closes the room', async () => {
  const code = makeCode()
  const room = await host(code, inbox().h, 0, LOCAL)
  const A = inbox()
  await join(code, LOCAL, A.h, room.port)
  const gone = new Promise<void>(r => { const t = setInterval(() => { if (A.h.closed) { clearInterval(t); r() } }, 10) })
  room.close()
  await gone
  assert.equal(A.h.closed, 'host left')
})
