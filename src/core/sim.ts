import type { Bot, BotState, Interaction } from './model'
import { makePigeons, stepPigeons, type Pigeon } from './pigeons'
import { blockAt, blocked, segmentClear, type Scene, type Spot } from './scene'

/** rest: ms an idle cousin still stands around before its next stroll; moving: whether it moved this step;
 *  seat: index into scene.seats of the bench seat a paused cousin holds;
 *  via: waypoints around a prop in the way of the target (tx, ty) they were made for. */
export interface Cousin { botId: string; x: number; y: number; targetX: number; targetY: number; facing: 1 | -1; rest: number; moving: boolean; seat: number | null; via: { tx: number; ty: number; pts: Spot[] } | null; activity: BotState; bubble: null | { kind: 'typing' | 'alert' | 'chat' | 'sleep'; withBotId?: string; remote?: boolean } }
/** birdRng: the pigeons' own random numbers, so adding them left the cousins' behaviour unchanged. */
export interface World { width: number; height: number; cousins: Cousin[]; rng: () => number; scene: Scene | null; pigeons: Pigeon[]; birdRng: () => number }

export const WALK_PX_PER_S = 22, RUN_PX_PER_S = 90, MEET_GAP_PX = 44, // sprite width 36 + a little air (plan said 28, which overlapped sprites)
  MIN_CHAT_MS = 3000, MARGIN_PX = 18,
  REST_MS: [number, number] = [1500, 7000], STROLL_PX: [number, number] = [15, 70]
const MAX_STEP_MS = 50
const SPRITE_H = 45 // 15 grid rows x scale 3; (x, y) is the feet position, so y needs a sprite of headroom

const mulberry32 = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const rand = (w: World, lo: number, hi: number) => lo + w.rng() * Math.max(0, hi - lo)
const randX = (w: World) => rand(w, MARGIN_PX, w.width - MARGIN_PX)
const randY = (w: World) => rand(w, MARGIN_PX + SPRITE_H, w.height - MARGIN_PX)
const isBlocked = (w: World, x: number, y: number) => w.scene !== null && blocked(w.scene, x, y)
const clear = (w: World, x0: number, y0: number, x1: number, y1: number) => w.scene === null || segmentClear(w.scene, x0, y0, x1, y1)

/** The nearest free point straight above or below (6px steps), within bounds. */
function escape(w: World, x: number, y: number): [number, number] {
  const lo = MARGIN_PX + SPRITE_H, hi = w.height - MARGIN_PX
  for (let d = 0; d <= w.height; d += 6) {
    for (const yy of [y + d, y - d]) if (yy >= lo && yy <= hi && !isBlocked(w, x, yy)) return [x, yy]
  }
  return [x, y]
}

/** Two waypoints around rect r: out to its nearer side, then along it to the goal's side. */
function around(w: World, r: { x: number; y: number; w: number; h: number }, x: number, y: number, gx: number, gy: number): Spot[] {
  const bx = (v: number) => clamp(v, MARGIN_PX, w.width - MARGIN_PX), by = (v: number) => clamp(v, MARGIN_PX + SPRITE_H, w.height - MARGIN_PX)
  if (y < r.y || y >= r.y + r.h) { // above or below it: pass by the left or right
    const mid = (x + gx) / 2, side = bx(Math.abs(mid - (r.x - 6)) <= Math.abs(r.x + r.w + 6 - mid) ? r.x - 6 : r.x + r.w + 6)
    return [{ x: side, y }, { x: side, y: by(gy) }]
  }
  const mid = (y + gy) / 2, side = by(Math.abs(mid - (r.y - 6)) <= Math.abs(r.y + r.h + 6 - mid) ? r.y - 6 : r.y + r.h + 6)
  return [{ x, y: side }, { x: bx(gx), y: side }]
}

const newCousin = (w: World, botId: string): Cousin => {
  let x = randX(w), y = randY(w)
  for (let i = 0; i < 20 && isBlocked(w, x, y); i++) { x = randX(w); y = randY(w) }
  ;[x, y] = escape(w, x, y)
  return { botId, x, y, targetX: x, targetY: y, facing: 1, rest: rand(w, 0, REST_MS[1]), moving: false, seat: null, via: null, activity: 'idle', bubble: null }
}

export function createWorld(width: number, height: number, botIds: string[], seed: number, scene: Scene | null = null): World {
  const w: World = { width, height, cousins: [], rng: mulberry32(seed), scene, pigeons: scene ? makePigeons(scene) : [], birdRng: mulberry32(seed ^ 0x5bd1e995) }
  w.cousins = botIds.map(id => newCousin(w, id))
  return w
}

/** A new layout (e.g. after a resize): cousins standing in a block step out, seats that no longer exist are dropped. */
export function setScene(w: World, scene: Scene): void {
  w.scene = scene
  w.pigeons = makePigeons(scene)
  for (const c of w.cousins) {
    if (c.seat !== null && c.seat >= scene.seats.length) c.seat = null
    if (isBlocked(w, c.x, c.y)) { [c.x, c.y] = escape(w, c.x, c.y); c.targetX = c.x; c.targetY = c.y }
    if (isBlocked(w, c.targetX, c.targetY)) { c.targetX = c.x; c.targetY = c.y }
    c.via = null
  }
}

/** A cousin someone else moves: the player's keys (speed set), or a peer sharing where its bot is (speed closes the gap). */
export interface Steer { x: number; y: number; speed?: number }
const NO_STEER: ReadonlyMap<string, Steer> = new Map()
const JUMP_PX = 150 // a shared position this far off is a jump (a tab switch, a resize), not a walk

const find = (cs: Cousin[], id: string) => { for (const c of cs) if (c.botId === id) return c; return undefined }
const BUBBLE: Partial<Record<BotState, 'typing' | 'alert' | 'sleep'>> = { working: 'typing', 'needs-you': 'alert', paused: 'sleep' }
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y)

// Mutates the world and its cousins in place and returns the same object (allocation-light).
/** holdId: a cousin that stands still (the one the user is looking at); if it's below holdMaxY (hidden by the card) it first walks up to it. */
export function step(w: World, bots: Bot[], interactions: Interaction[], dtMs: number, nowMs: number, holdId: string | null = null, holdMaxY = Infinity, steer: ReadonlyMap<string, Steer> = NO_STEER): World {
  // A runner moves at most 4.5px per 50 ms, so it can't jump over a 6px bench leg or lamp foot between two checks.
  if (dtMs > MAX_STEP_MS) {
    const n = Math.ceil(dtMs / MAX_STEP_MS)
    for (let k = 1; k <= n; k++) step(w, bots, interactions, dtMs / n, nowMs - dtMs + k * dtMs / n, holdId, holdMaxY, steer)
    return w
  }
  const old = w.cousins
  if (old.length !== bots.length || bots.some((b, i) => old[i].botId !== b.id)) {
    w.cousins = bots.map(b => find(old, b.id) ?? newCousin(w, b.id))
  }
  const cs = w.cousins, sc = w.scene
  const partners: (Cousin | undefined)[] = new Array(cs.length) // local chat partner per cousin
  const best: (Interaction | undefined)[] = new Array(cs.length)
  let fountainPair: Interaction | undefined // only one pair meets at the fountain: the earliest-started local pair, so a newer one can't take it over

  for (let i = 0; i < cs.length; i++) {
    const c = cs[i]
    for (const it of interactions) {
      if (it.fromBotId === it.toBotId || (it.fromBotId !== c.botId && it.toBotId !== c.botId)) continue
      if (it.endedAt !== null && nowMs - it.endedAt >= MIN_CHAT_MS) continue
      if (!best[i] || it.startedAt > best[i]!.startedAt) best[i] = it
    }
    if (best[i]) {
      const it = best[i]!
      if (sc && (!fountainPair || it.startedAt < fountainPair.startedAt) && find(cs, it.fromBotId === c.botId ? it.toBotId : it.fromBotId)) fountainPair = it
    }
  }
  const taken = new Set<number>()
  for (let i = 0; i < cs.length; i++) if (bots[i].state === 'paused' && !best[i] && cs[i].seat !== null) taken.add(cs[i].seat!)

  // pass 1: activity, bubble and target (all targets from the same snapshot of positions)
  for (let i = 0; i < cs.length; i++) {
    const c = cs[i], bot = bots[i], it = best[i]
    c.activity = bot.state
    c.bubble = null
    const s = steer.get(c.botId)
    if (s) {
      c.seat = null
      const kind = BUBBLE[bot.state]
      if (kind) c.bubble = { kind }
      let tx = clamp(s.x, MARGIN_PX, w.width - MARGIN_PX), ty = clamp(s.y, MARGIN_PX + SPRITE_H, w.height - MARGIN_PX)
      if (s.speed === undefined && isBlocked(w, tx, ty)) [tx, ty] = escape(w, tx, ty) // the player walks into a prop and slides along it instead
      c.targetX = tx; c.targetY = ty
      continue
    }
    if (bot.state !== 'paused' || it) c.seat = null
    if (it) {
      const otherId = it.fromBotId === c.botId ? it.toBotId : it.fromBotId
      const other = find(cs, otherId)
      c.activity = 'chatting'
      if (!other) { // other bot lives in a different plaza: stay put
        c.targetX = c.x; c.targetY = c.y
        c.bubble = { kind: 'chat', withBotId: otherId, remote: true }
        continue
      }
      partners[i] = other
      c.bubble = { kind: 'chat', withBotId: otherId }
      if (it === fountainPair) {
        // The pairing of cousins to rim spots with the shortest total walk never makes their paths cross, and stays the shortest as they walk.
        const [m0, m1] = sc!.meet, from = c.botId === it.fromBotId ? c : other, to = from === c ? other : c
        const fromLeft = dist(from, m0) + dist(to, m1) <= dist(from, m1) + dist(to, m0)
        const mine = (c === from) === fromLeft ? m0 : m1
        c.targetX = mine.x; c.targetY = mine.y // walking around props gets them there; no fallback, so the pair never flips between rim and midpoint
        continue
      }
      const half = MEET_GAP_PX / 2
      const left = c.x !== other.x ? c.x < other.x : it.fromBotId === c.botId
      ;[c.targetX, c.targetY] = escape(w, clamp((c.x + other.x) / 2, MARGIN_PX + half, w.width - MARGIN_PX - half) + (left ? -half : half), (c.y + other.y) / 2)
      continue
    }
    if (bot.state === 'paused' && sc) {
      if (c.seat === null) {
        const free = sc.seats.map((_, k) => k).filter(k => !taken.has(k))
        const pick = free.find(k => clear(w, c.x, c.y, sc.seats[k].x, sc.seats[k].y)) ?? free[0]
        if (pick !== undefined) { c.seat = pick; taken.add(pick) }
      }
      if (c.seat !== null) {
        const s = sc.seats[c.seat]
        c.targetX = s.x; c.targetY = s.y
        if (c.x === s.x && c.y === s.y) c.bubble = { kind: 'sleep' }
        continue
      }
    }
    const kind = BUBBLE[bot.state]
    if (kind) { c.bubble = { kind }; c.targetX = c.x; c.targetY = c.y }
  }

  // pass 2: move
  const dt = dtMs / 1000
  for (let i = 0; i < cs.length; i++) {
    const c = cs[i], other = partners[i], s = steer.get(c.botId)
    c.moving = false
    if (s && s.speed === undefined && dist(c, { x: c.targetX, y: c.targetY }) > JUMP_PX) {
      c.x = c.targetX; c.y = c.targetY; c.via = null
      continue
    }
    if (c.botId === holdId) {
      if (c.y <= holdMaxY) continue
      c.targetX = c.x; c.targetY = Math.max(holdMaxY, MARGIN_PX + SPRITE_H)
    } else if (!s && c.activity === 'idle' && c.targetX === c.x && c.targetY === c.y) {
      if (c.rest > 0) { // stand around, now and then looking the other way
        c.rest -= dtMs
        if (w.rng() < dt * 0.25) c.facing = c.facing > 0 ? -1 : 1
        continue
      }
      for (let k = 0; k < 8; k++) {
        const a = w.rng() * Math.PI * 2, r = rand(w, STROLL_PX[0], STROLL_PX[1])
        const tx = clamp(c.x + Math.cos(a) * r, MARGIN_PX, w.width - MARGIN_PX)
        const ty = clamp(c.y + Math.sin(a) * r * 0.6, MARGIN_PX + SPRITE_H, w.height - MARGIN_PX)
        if (!isBlocked(w, tx, ty) && clear(w, c.x, c.y, tx, ty)) { c.targetX = tx; c.targetY = ty; break }
      }
      c.rest = rand(w, REST_MS[0], REST_MS[1]) // spent after arriving (or now, if no stroll was clear)
    }
    if (c.via && (c.via.tx !== c.targetX || c.via.ty !== c.targetY)) c.via = null
    if (c.via && c.via.pts[0].x === c.x && c.via.pts[0].y === c.y) { c.via.pts.shift(); if (!c.via.pts.length) c.via = null }
    const gx = c.via ? c.via.pts[0].x : c.targetX, gy = c.via ? c.via.pts[0].y : c.targetY
    const dx = gx - c.x, dy = gy - c.y, d = Math.hypot(dx, dy)
    const move = (s ? s.speed ?? Math.max(WALK_PX_PER_S, d * 3) : other || c.botId === holdId ? RUN_PX_PER_S : WALK_PX_PER_S) * dt // the held one hurries out from under the card
    let nx = gx, ny = gy
    if (d > move) { nx = c.x + (dx / d) * move; ny = c.y + (dy / d) * move }
    const wall = w.scene && blockAt(w.scene, nx, ny)
    if (wall) { // slide along the prop; if that gets nowhere, plan a walk around its near side
      const sx = !isBlocked(w, nx, c.y), sy = !sx && !isBlocked(w, c.x, ny)
      if (sx) ny = c.y; else if (sy) nx = c.x; else { nx = c.x; ny = c.y }
      if (Math.hypot(nx - c.x, ny - c.y) < move * 0.25 && !c.via) c.via = { tx: c.targetX, ty: c.targetY, pts: around(w, wall, c.x, c.y, gx, gy) }
    }
    c.moving = nx !== c.x || ny !== c.y
    c.x = nx; c.y = ny
    if (other && c.x === c.targetX && c.y === c.targetY) c.facing = other.x >= c.x ? 1 : -1
    else if (Math.abs(dx) > 0.01) c.facing = dx > 0 ? 1 : -1
  }
  stepPigeons(w.pigeons, cs, w.width, dtMs, w.birdRng)
  return w
}
