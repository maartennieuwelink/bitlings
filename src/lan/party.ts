// A room on the local network: who we share, who visits us, and the host/join/leave life cycle.
// Peers only see a bot's look and coarse state, under an id that means nothing outside this session.
import { randomBytes } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import { ITEM_SLOT, type Bot, type BotState, type ItemId } from '../core/model'
import { displayName, type Saved } from '../core/saved'
import { colorFor } from '../core/sprite'
import { host, join, makeCode, PORT, type Handlers, type Room } from './transport'

export const SEND_MS = 5000, GUEST_TTL_MS = 30_000, MOVE_MS = 250, LIVE_MS = 2000
const MAX_BOTS = 16, MAX_NAME = 24, MAX_WORN = 8, MAX_OFFSET = 4000
export const MAX_SAY = 120
const ALIAS = /^[a-z0-9]{1,16}$/, HEX = /^#[0-9a-f]{6}$/i
const STATES: readonly BotState[] = ['idle', 'working', 'needs-you', 'chatting', 'paused']

export interface Guest { id: string; name: string; state: BotState; color: string; worn: ItemId[] }
/** A person's own figure. x, y (here and in Moves) are offsets from the plaza square's centre: the fountain,
 *  benches and lamps sit at the same offsets on every screen, whatever its size. */
export interface Avatar { name: string; color: string; x: number; y: number; /** What the player is saying right now; gone when the bubble is. */ say?: string }
/** What the panel needs to show peers where they are. live: peers whose positions are fresh; their bots that
 *  aren't in pos are on another of their plazas. A peer that went quiet keeps its avatar where it stood. */
export interface Moves { pos: Record<string, [number, number]>; avatars: (Avatar & { id: string })[]; live: string[] }
export const NO_MOVES: Moves = { pos: {}, avatars: [], live: [] }
export type RoomState =
  | { mode: 'off'; error?: string }
  | { mode: 'hosting'; code: string; addresses: string[]; port: number }
  | { mode: 'joined'; address: string }

export function ownGuests(bots: Bot[], saved: Saved, alias: (botId: string) => string): Guest[] {
  return bots.slice(0, MAX_BOTS).map(b => ({
    id: alias(b.id),
    name: displayName(saved, b).slice(0, MAX_NAME),
    state: b.state,
    color: saved.prefs[b.id]?.color ?? colorFor(b.id),
    worn: (saved.prefs[b.id]?.worn ?? []).slice(0, MAX_WORN),
  }))
}

/** A peer's message, or null when anything in it is off: it comes from another machine. */
export function parseGuests(body: unknown): Guest[] | null {
  const list = (body as { v?: unknown; bots?: unknown })?.bots
  if ((body as { v?: unknown })?.v !== 1 || !Array.isArray(list) || list.length > MAX_BOTS) return null
  const out: Guest[] = []
  for (const g of list) {
    if (typeof g?.id !== 'string' || !ALIAS.test(g.id)) return null
    if (typeof g.name !== 'string' || !g.name.trim() || g.name.length > MAX_NAME) return null
    if (!STATES.includes(g.state)) return null
    if (typeof g.color !== 'string' || !HEX.test(g.color)) return null
    if (!Array.isArray(g.worn) || g.worn.length > MAX_WORN || !g.worn.every((i: unknown) => typeof i === 'string' && Object.hasOwn(ITEM_SLOT, i))) return null
    out.push({ id: g.id, name: g.name.trim(), state: g.state, color: g.color, worn: [...new Set<ItemId>(g.worn)] })
  }
  return out
}

const isOffset = (n: unknown): n is number => Number.isInteger(n) && Math.abs(n as number) <= MAX_OFFSET
function parseAvatar(a: any): Avatar | null {
  if (typeof a?.name !== 'string' || !a.name.trim() || a.name.length > MAX_NAME || typeof a.color !== 'string' || !HEX.test(a.color) || !isOffset(a.x) || !isOffset(a.y)) return null
  if (a.say !== undefined && (typeof a.say !== 'string' || !a.say.trim() || a.say.length > MAX_SAY)) return null
  const out: Avatar = { name: a.name.trim(), color: a.color, x: a.x, y: a.y }
  if (a.say !== undefined) out.say = a.say.trim().replace(/[\u0000-\u001f\u007f]/g, ' ')
  return out
}

/** A peer's positions message, or null when anything in it is off. */
export function parseMoves(body: unknown): { pos: Record<string, [number, number]>; me: Avatar | null } | null {
  const b = body as { v?: unknown; pos?: unknown; me?: unknown }
  if (b?.v !== 1 || typeof b.pos !== 'object' || b.pos === null || Array.isArray(b.pos)) return null
  const entries = Object.entries(b.pos)
  if (entries.length > MAX_BOTS) return null
  const pos: Record<string, [number, number]> = {}
  for (const [id, p] of entries) {
    if (!ALIAS.test(id) || !Array.isArray(p) || p.length !== 2 || !isOffset(p[0]) || !isOffset(p[1])) return null
    pos[id] = [p[0], p[1]]
  }
  const me = b.me == null ? null : parseAvatar(b.me)
  return b.me != null && !me ? null : { pos, me }
}

export const lanAddresses = () => Object.values(networkInterfaces()).flat()
  .filter(a => a?.family === 'IPv4' && !a.internal).map(a => a!.address)

/** "192.168.1.20" or "192.168.1.20:4900". */
export function parseAddress(input: string): { address: string; port: number } | null {
  const m = /^\s*([A-Za-z0-9.-]+)(?::(\d{1,5}))?\s*$/.exec(input)
  const port = m?.[2] ? Number(m[2]) : PORT
  return m && port > 0 && port < 65536 ? { address: m[1], port } : null
}

const joinError = (e: Error) => `Couldn't join: ${
  /ECONNREFUSED/.test(e.message) ? 'nobody is hosting at that address'
  : /ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|timeout/.test(e.message) ? "can't reach that address. Are you on the same network?"
  : /ENOTFOUND|EAI_AGAIN/.test(e.message) ? 'that address is unknown'
  : e.message}`

export type PartyDeps = {
  host: typeof host
  join: typeof join
  addresses: () => string[]
  now: () => number
  setInterval: (fn: () => void, ms: number) => unknown
  clearInterval: (t: unknown) => void
}
export const realPartyDeps = { host, join, addresses: lanAddresses }

export function party(deps: PartyDeps, onChange: () => void, onMoves: (m: Moves) => void = () => {}) {
  let room: Room | null = null, state: RoomState = { mode: 'off' }, session = 0
  let own: Guest[] = [], sentSig = '', movesSig = JSON.stringify(NO_MOVES)
  const visitors = new Map<string, { list: Guest[]; at: number }>()
  const moves = new Map<string, { pos: Record<string, [number, number]>; me: Avatar | null; at: number }>()
  const aliases = new Map<string, string>()
  let timers: unknown[] = []

  const send = () => {
    if (!room) return
    sentSig = JSON.stringify(own)
    try { room.send({ v: 1, bots: own }) } catch {} // a dead socket is noticed by its close
  }
  const tick = () => {
    let gone = false
    for (const [peer, v] of visitors) if (deps.now() - v.at >= GUEST_TTL_MS) { visitors.delete(peer); gone = true }
    for (const [peer, m] of moves) if (deps.now() - m.at >= GUEST_TTL_MS) moves.delete(peer)
    send()
    if (gone) onChange()
  }
  const movesView = (): Moves => {
    const out: Moves = { pos: {}, avatars: [], live: [] }
    for (const [peer, m] of moves) {
      if (deps.now() - m.at < LIVE_MS) { out.live.push(peer); for (const [id, p] of Object.entries(m.pos)) out.pos[`${peer}:${id}`] = p }
      if (m.me) out.avatars.push({ ...m.me, id: `${peer}:me` })
    }
    return out
  }
  const flush = () => {
    const m = movesView(), sig = JSON.stringify(m)
    if (sig !== movesSig) { movesSig = sig; onMoves(m) }
  }
  const stopTimers = () => { timers.forEach(t => deps.clearInterval(t)); timers = [] }
  const reset = (next: RoomState) => {
    session++
    room?.close()
    room = null
    stopTimers()
    visitors.clear()
    moves.clear()
    movesSig = JSON.stringify(NO_MOVES)
    state = next
    onChange()
  }
  const handlers = (mine: number): Handlers => ({
    onMessage(from, body) {
      if (mine !== session) return
      if ((body as { pos?: unknown })?.pos !== undefined) {
        const m = parseMoves(body)
        if (m) moves.set(from, { ...m, at: deps.now() })
        return
      }
      const list = parseGuests(body)
      if (!list) return
      const before = JSON.stringify(visitors.get(from)?.list)
      visitors.set(from, { list, at: deps.now() })
      if (JSON.stringify(list) !== before) onChange()
    },
    onClose(reason) { if (mine === session && state.mode === 'joined') reset({ mode: 'off', error: `Left the room: ${reason}` }) },
  })
  const start = async (open: (h: Handlers) => Promise<Room>, next: (r: Room) => RoomState, failText: (e: Error) => string) => {
    reset({ mode: 'off' })
    const mine = session
    try {
      const r = await open(handlers(mine))
      if (mine !== session) { r.close(); return state }
      room = r
      timers = [deps.setInterval(tick, SEND_MS), deps.setInterval(flush, MOVE_MS)]
      state = next(r)
      send()
      onChange()
    } catch (e) {
      if (mine === session) { state = { mode: 'off', error: failText(e instanceof Error ? e : new Error(String(e))) }; onChange() }
    }
    return state
  }

  return {
    state: () => state,
    guests: (): Guest[] => [...visitors].flatMap(([peer, v]) => v.list.map(g => ({ ...g, id: `${peer}:${g.id}` }))),
    alias(botId: string): string {
      let a = aliases.get(botId)
      if (!a) aliases.set(botId, a = randomBytes(6).toString('hex'))
      return a
    },
    moves: movesView,
    share(next: Guest[]) { own = next; if (JSON.stringify(own) !== sentSig) send() },
    /** pos: keyed by alias. Sent in the form peers' check gives it, so only known fields leave. */
    move(pos: Record<string, [number, number]>, me: Avatar | null) {
      const m = parseMoves({ v: 1, pos, me })
      if (room && m) try { room.send({ v: 1, ...m }) } catch {}
    },
    host: () => {
      const code = makeCode()
      return start(h => deps.host(code, h), r => ({ mode: 'hosting', code, addresses: deps.addresses(), port: (r as Room & { port: number }).port }),
        e => /EADDRINUSE/.test(e.message) ? `Port ${PORT} is already in use on this computer` : `Couldn't host: ${e.message}`)
    },
    join: (code: string, input: string) => {
      const a = parseAddress(input)
      if (!a) { reset({ mode: 'off', error: 'That address doesn\'t look right. Use the one the host sees, like 192.168.1.20' }); return Promise.resolve(state) }
      return start(h => deps.join(code, a.address, h, a.port), () => ({ mode: 'joined', address: input.trim() }), joinError)
    },
    leave: () => { reset({ mode: 'off' }); return state },
    stop: () => { session++; room?.close(); room = null; stopTimers() },
  }
}
export type Party = ReturnType<typeof party>
