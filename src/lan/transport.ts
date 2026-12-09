// LAN transport: one person hosts a room on a TCP port, others join with its address and code.
// Every peer proves it knows the code (HMAC both ways), then each connection gets its own AES-GCM key.
// The host passes each joiner's message on to the others. No third party, no state on disk.
import net from 'node:net'
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto'

export const PORT = 4817
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ' // no 0/O, 1/I/L, U: easy to read aloud and type
const CODE_LEN = 10 // ~49 bits; scrypt below makes guessing it from a sniffed handshake slow
const MAX_LINE = 64 * 1024
const MAX_BODY = 40 * 1024 // plaintext; base64 of it plus the tag stays under MAX_LINE
const MAX_PEERS = 8
const HANDSHAKE_MS = 5000
const IDLE_MS = 60_000 // the layer above sends every 20 s; silence this long is a dead peer

export interface Room { send(body: unknown): void; close(): void }
export interface Handlers { onMessage(from: string, body: unknown): void; onClose?(reason: string): void }

export function makeCode(): string {
  const c = Array.from({ length: CODE_LEN }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')
  return `${c.slice(0, 5)}-${c.slice(5)}`
}

export function normalizeCode(input: string): string | null {
  const c = input.toUpperCase().replace(/[^A-Z0-9]/g, '')
  return c.length === CODE_LEN && [...c].every(ch => ALPHABET.includes(ch)) ? c : null
}

const masterKey = (code: string) => new Promise<Buffer>((resolve, reject) =>
  scrypt(code, 'bitlings-lan-v1', 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, k) => e ? reject(e) : resolve(k)))
const derive = (master: Buffer, salt: Buffer, info: string) => Buffer.from(hkdfSync('sha256', master, salt, info, 32))
const mac = (key: Buffer, ...parts: (string | Buffer)[]) => { const h = createHmac('sha256', key); parts.forEach(p => h.update(p)); return h.digest() }
const sameMac = (a: Buffer, b: unknown) => typeof b === 'string' && (() => { const bb = Buffer.from(b, 'base64'); return bb.length === a.length && timingSafeEqual(a, bb) })()
const b64 = (b: Buffer) => b.toString('base64')

function readLines(sock: net.Socket, onLine: (line: string) => void): void {
  let buf = ''
  sock.setEncoding('utf8')
  sock.on('data', (chunk: string) => {
    buf += chunk
    let i
    while ((i = buf.indexOf('\n')) >= 0 && !sock.destroyed) { const line = buf.slice(0, i); buf = buf.slice(i + 1); onLine(line) }
    if (buf.length > MAX_LINE) sock.destroy()
  })
}

/** One connection's encryption. The IV is the direction plus a counter both sides keep, so it never
 *  travels: a replayed, dropped or reordered frame fails to decrypt. */
export function channel(key: Buffer, mine: 0 | 1) {
  let sent = 0n, received = 0n
  const iv = (dir: number, n: bigint) => { const b = Buffer.alloc(12); b[0] = dir; b.writeBigUInt64BE(n, 4); return b }
  return {
    seal(obj: unknown): string {
      const c = createCipheriv('aes-256-gcm', key, iv(mine, sent++))
      return b64(Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final(), c.getAuthTag()]))
    },
    open(line: string): unknown {
      const b = Buffer.from(line, 'base64')
      if (b.length < 16) throw new Error('short frame')
      const d = createDecipheriv('aes-256-gcm', key, iv(1 - mine, received++))
      d.setAuthTag(b.subarray(-16))
      return JSON.parse(Buffer.concat([d.update(b.subarray(0, -16)), d.final()]).toString('utf8'))
    }
  }
}
type Channel = ReturnType<typeof channel>

const checkSize = (body: unknown) => {
  if (Buffer.byteLength(JSON.stringify(body) ?? '') > MAX_BODY) throw new Error('message too large')
}
const newId = () => randomBytes(6).toString('hex')

export async function host(code: string, h: Handlers, port = PORT, bind = '0.0.0.0'): Promise<Room & { id: string; port: number }> {
  const c = normalizeCode(code)
  if (!c) throw new Error('invalid room code')
  const master = await masterKey(c), auth = derive(master, Buffer.alloc(0), 'auth')
  const id = newId()
  const peers = new Map<string, { sock: net.Socket; ch: Channel }>()
  const broadcast = (from: string, body: unknown, except?: string) => {
    for (const [pid, p] of peers) if (pid !== except) p.sock.write(p.ch.seal({ from, body }) + '\n')
  }

  const server = net.createServer(sock => {
    if (peers.size >= MAX_PEERS) return sock.destroy()
    const hn = randomBytes(16)
    let pid: string | null = null, ch: Channel | null = null
    sock.setTimeout(HANDSHAKE_MS, () => sock.destroy())
    sock.on('error', () => {})
    sock.on('close', () => { if (pid) peers.delete(pid) })
    sock.write(JSON.stringify({ v: 1, n: b64(hn) }) + '\n')
    readLines(sock, line => {
      try {
        if (ch && pid) {
          const body = ch.open(line)
          h.onMessage(pid, body)
          broadcast(pid, body, pid)
          return
        }
        const m = JSON.parse(line)
        const cn = Buffer.from(String(m?.n), 'base64')
        if (cn.length !== 16 || !sameMac(mac(auth, 'join', hn, cn), m.mac)) return sock.destroy()
        pid = newId()
        ch = channel(derive(master, Buffer.concat([hn, cn]), 'session'), 0)
        peers.set(pid, { sock, ch })
        sock.setTimeout(IDLE_MS)
        sock.write(JSON.stringify({ mac: b64(mac(auth, 'host', cn, hn)) }) + '\n')
      } catch { sock.destroy() }
    })
  })

  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, bind, () => { server.off('error', reject); resolve() }) })
  let closed = false
  return {
    id,
    port: (server.address() as net.AddressInfo).port,
    send(body) { checkSize(body); broadcast(id, body) },
    close() {
      if (closed) return
      closed = true
      server.close()
      for (const p of peers.values()) p.sock.destroy()
      h.onClose?.('closed')
    }
  }
}

export async function join(code: string, address: string, h: Handlers, port = PORT): Promise<Room> {
  const c = normalizeCode(code)
  if (!c) throw new Error('invalid room code')
  const master = await masterKey(c), auth = derive(master, Buffer.alloc(0), 'auth')
  const cn = randomBytes(16)

  return new Promise<Room>((resolve, reject) => {
    let hn: Buffer | null = null, ch: Channel | null = null, room: Room | null = null, why = 'host closed the connection (wrong code?)'
    const sock = net.connect(port, address)
    const fail = (reason: string) => { why = reason; sock.destroy() }
    sock.setTimeout(HANDSHAKE_MS, () => fail('timeout'))
    sock.on('error', e => { why = e.message })
    sock.on('close', () => room ? h.onClose?.(why) : reject(new Error(why)))
    readLines(sock, line => {
      try {
        if (ch) {
          const m = ch.open(line) as { from?: unknown; body?: unknown }
          if (typeof m?.from !== 'string') return fail('bad frame')
          return h.onMessage(m.from, m.body)
        }
        const m = JSON.parse(line)
        if (!hn) {
          hn = Buffer.from(String(m?.n), 'base64')
          if (m?.v !== 1 || hn.length !== 16) return fail('not a Bitlings room')
          sock.write(JSON.stringify({ n: b64(cn), mac: b64(mac(auth, 'join', hn, cn)) }) + '\n')
          return
        }
        if (!sameMac(mac(auth, 'host', cn, hn), m?.mac)) return fail('host does not know the code')
        ch = channel(derive(master, Buffer.concat([hn, cn]), 'session'), 1)
        sock.setTimeout(IDLE_MS)
        const own = ch
        why = 'host left'
        room = {
          send(body) { checkSize(body); sock.write(own.seal(body) + '\n') },
          close() { why = 'closed'; sock.destroy() }
        }
        resolve(room)
      } catch { fail('bad frame') }
    })
  })
}
