// The plaza panel: one World per plaza tab, the active one animated on a canvas, plus the cousin card.
import { DEFAULT_ITEMS, inSeason, SEASON_ITEM, type Bot, type BotState, type ItemId } from './core/model'
import { displayName, owns } from './core/saved'
import { createWorld, setScene, step, MARGIN_PX, type Steer, type World } from './core/sim'
import { layoutScene, lightAt, seasonAt } from './core/scene'
import { buildSprite, colorFor, PALETTE } from './core/sprite'
import { cloudAt, drawGround, drawSparkles, drawWorld, hitTest, paintSprite, type Env, type Fx } from './core/render'
import { today } from './core/today'
import { emptyMessage, type PlazaEdit, type PlazaState } from './protocol'

const MIN_FIELD_H = 260, SCALE = 3, HEARTBEAT_MS = 5000, SPARKLE_MS = 2000, WARMUP_MS = 15000
const ME = 'me', MOVE_MS = 250, PLAYER_PX_PER_S = 60, DEFAULT_ME = 'Player'
const SAY_MIN_MS = 4000, SAY_MS_PER_CHAR = 60, SAY_MAX_MS = 10_000
const CHEER_MS = 1600, HEART_MS = 1500, SHRUG_MS = 3000, STRETCH_MS = 2 * 60_000, CLOUD_MAX_AGE_MS = 24 * 3_600_000
const ITEMS: [ItemId, string, string][] = [
  ['santa', 'Santa', 'Free in winter'],
  ['flowercrown', 'Flowers', 'Free in spring'],
  ['sunglasses', 'Shades', 'Free in summer'],
  ['scarf', 'Scarf', 'Free in autumn'],
  ['partyhat', 'Party hat', 'Finish your first run'],
  ['tophat', 'Top hat', 'Finish 10 runs'],
  ['glasses', 'Glasses', 'Chat with another bot'],
  ['beanie', 'Beanie', '7 days in a row with runs and no failures'],
  ['headphones', 'Phones', 'Chat with 3 different bots'],
  ['nightcap', 'Nightcap', 'Run a task between midnight and 5 am'],
  ['earlybird', 'Early bird', 'Run a task between 5 and 7 am'],
  ['umbrella', 'Umbrella', 'Finish a run within an hour of a failed one'],
  ['bowtie', 'Bow tie', 'Chat with other bots 25 times'],
  ['coin', 'Gold coin', '7 days in a row with runs, no failures, and every run priced at under $1 a day together'],
  ['wizard', 'Wizard', '30 days in a row with runs and no failures'],
  ['crown', 'Crown', 'Finish 100 runs'],
]
const BADGE: Record<BotState, [string, string]> = {
  idle: ['IDLE', '#8bd450'], working: ['WORKING', '#ff8a3d'], 'needs-you': ['NEEDS YOU', '#ff6b6b'], chatting: ['CHATTING', '#4aa3ff'], paused: ['PAUSED', '#999'],
}

const $ = (id: string) => document.getElementById(id)!
const canvas = $('c') as HTMLCanvasElement, ctx = canvas.getContext('2d')!
const esc = (s: string) => s.replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`)
/** "in 5 min", "in 2h 10m", "Mon 09:00": when a future time comes. */
const until = (t: number) => {
  const m = Math.ceil(Math.max(0, t - Date.now()) / 60_000)
  if (m <= 1) return 'in a minute'
  if (m < 60) return `in ${m} min`
  if (m < 24 * 60) return `in ${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`
  return new Date(t).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })
}
const ago = (t: number) => {
  const s = Math.max(0, (Date.now() - t) / 1000)
  return s < 60 ? 'now' : s < 3600 ? `${Math.floor(s / 60)} min` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`
}
/** The plaza fills the panel's height (the card sits over it). */
const fieldH = () => Math.max(MIN_FIELD_H, canvas.clientHeight || MIN_FIELD_H)
const seedOf = (s: string) => [...s].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619), 2166136261)

let state: PlazaState | null = null
let active = '', open: string | null = null, tabEdit: string | null = null, chatError = ''
const worlds = new Map<string, World>()
const sparkleUntil = new Map<string, number>(), cheerUntil = new Map<string, number>(), heartUntil = new Map<string, number>(), shrugUntil = new Map<string, number>()
/** Per bot, the newest success this panel has seen; primed: the first data only records, so old news doesn't make anyone jump. */
const okSeen = new Map<string, number>(), skipSeen = new Map<string, number>()
let primed = false
const seenSent = new Set<string>() // failures already reported seen, so a re-render doesn't send it again
let notice: { text: string; detail: string } | null = null // our own failure, shown in the muted footer
let needGet = true, pointerDown = false
let roomOpen = false, roomBusy = false
let moves: PlazaState['moves'] = { pos: {}, avatars: [], live: [] }
let me = { name: DEFAULT_ME, color: PALETTE[1] } // the player's own figure, shown while in a room
let movePending = false, moveTimer: ReturnType<typeof setInterval> | undefined
const keys = new Set<'left' | 'right' | 'up' | 'down'>()
let saying: { text: string; until: number } | null = null
let dpr = 1, raf = 0, heartbeat: ReturnType<typeof setInterval> | undefined, lastT = 0, running = false

// ---------- data ----------
const bots = () => state?.snapshot.bots ?? []
const plazaOf = (id: string) => state?.saved.assignment[id] ?? state?.saved.plazas[0]?.id
const guests = () => state?.guests ?? []
const inRoom = () => !!state && state.room.mode !== 'off'
const peerOf = (id: string) => id.slice(0, id.indexOf(':'))
/** A peer sharing positions shows the bots on its open plaza only; one that isn't (panel closed) shows all, walking on their own. */
const shownGuests = () => guests().filter(g => !moves.live.includes(peerOf(g.id)) || g.id in moves.pos)
const figures = () => inRoom() ? [{ id: ME, name: me.name, color: me.color }, ...moves.avatars] : []
const guestBots = (): Bot[] => [
  ...shownGuests().map(g => ({ id: g.id, name: g.name, state: g.state, stateSince: 0 })),
  ...figures().map(f => ({ id: f.id, name: f.name, state: 'idle' as const, stateSince: 0 })),
]
/** Visitors from the room walk on whichever plaza is open. */
const plazaBots = (pid: string) => [...bots().filter(b => plazaOf(b.id) === pid), ...(pid === active ? guestBots() : [])]
const names = () => Object.fromEntries([...bots().map(b => [b.id, displayName(state!.saved, b)]), ...guests().map(g => [g.id, g.name]), ...figures().map(f => [f.id, f.name])])
const wornOf = (id: string): ItemId[] => inSeason(state?.saved.prefs[id]?.worn ?? [], env.season)
const wornAll = () => Object.fromEntries([...bots().map(b => [b.id, wornOf(b.id)]), ...guests().map(g => [g.id, inSeason(g.worn, env.season)])])
const colorOf = (id: string) => state?.saved.prefs[id]?.color ?? colorFor(id)
const colorsAll = () => Object.fromEntries([...bots().map(b => [b.id, colorOf(b.id)]), ...guests().map(g => [g.id, g.color]), ...figures().map(f => [f.id, f.color])])
/** Only interactions between bots Orca still lists; a partner on another plaza becomes the remote bubble. */
const interactions = () => {
  const ids = new Set(bots().map(b => b.id))
  return (state?.snapshot.interactions ?? []).filter(i => ids.has(i.fromBotId) && ids.has(i.toBotId))
}

function worldFor(pid: string): World {
  let w = worlds.get(pid)
  if (!w) {
    const list = plazaBots(pid)
    const width = canvas.clientWidth || 300
    w = createWorld(width, fieldH(), list.map(b => b.id), seedOf(pid), layoutScene(width, fieldH()))
    for (let t = 0; t < WARMUP_MS; t += 100) step(w, list, interactions(), 100, Date.now() - WARMUP_MS + t) // start mid-scene, not frozen
    worlds.set(pid, w)
  }
  return w
}

function apply(next: PlazaState): void {
  state = next
  moves = next.moves
  notice = null
  if (!state.saved.plazas.some(p => p.id === active)) active = state.saved.plazas[0].id
  for (const id of worlds.keys()) if (!state.saved.plazas.some(p => p.id === id)) worlds.delete(id)
  if (open && plazaOf(open) !== active) open = null
  const now = performance.now()
  for (const [id, items] of Object.entries(state.newlyEarned)) if (items.length) sparkleUntil.set(id, now + SPARKLE_MS)
  for (const b of bots()) {
    if (!b.last?.ok || b.last.at <= (okSeen.get(b.id) ?? -Infinity)) continue
    if (primed) cheerUntil.set(b.id, now + CHEER_MS)
    okSeen.set(b.id, b.last.at)
  }
  for (const r of state.snapshot.runs) { // newest skip per bot only (the worker keeps no more)
    const at = r.endedAt ?? r.startedAt
    if (r.outcome !== 'skipped' || at <= (skipSeen.get(r.botId) ?? -Infinity)) continue
    if (primed) shrugUntil.set(r.botId, now + SHRUG_MS)
    skipSeen.set(r.botId, at)
  }
  primed = true
  renderUI()
  draw(0)
}

/** A failure from the last day that the user hasn't opened the card for. */
const unseenFailure = (b: Bot) => !!b.last && !b.last.ok && Date.now() - b.last.at < CLOUD_MAX_AGE_MS && b.last.at > (state?.saved.prefs[b.id]?.seen ?? -Infinity)
const mySay = () => saying && saying.until > Date.now() ? saying.text : undefined
/** Speech bubbles: the player's own, and those of peers still sharing where they are. */
function says(): Map<string, string> {
  const m = new Map<string, string>(), mine = mySay()
  if (!inRoom()) return m
  if (mine) m.set(ME, mine)
  for (const a of moves.avatars) if (a.say && moves.live.includes(peerOf(a.id))) m.set(a.id, a.say)
  return m
}

/** Live effects by bot id; expired ones are dropped. */
function fxNow(t: number): Fx {
  const live = (m: Map<string, number>) => { for (const [id, until] of m) if (until <= t) m.delete(id); return new Set(m.keys()) }
  const soon = (b: Bot) => b.state === 'idle' && !!b.nextRunAt && b.nextRunAt > Date.now() && b.nextRunAt - Date.now() <= STRETCH_MS
  return { say: says(), cheer: live(cheerUntil), heart: live(heartUntil), shrug: live(shrugUntil), stretch: new Set(bots().filter(soon).map(b => b.id)), cloud: new Set(bots().filter(b => b.id !== open && unseenFailure(b)).map(b => b.id)) }
}

/** Opens the bot's Home chat in Orca, or the chat `chatId` names. */
const openChat = (botId: string, chatId: string | undefined, fail: (msg: string) => void): Promise<boolean> =>
  orca.plugin.request('plaza.openChat', chatId ? { botId, chatId } : { botId }).then(() => true, err => { fail(String(err?.message ?? err)); return false })

const saveUi = () => { orca.storage.set('panel.ui', { active, open }).catch(() => {}) }

function edit(e: PlazaEdit): void {
  orca.plugin.request('plaza.edit', e).then(r => { if (state) apply({ ...state, saved: r.saved, newlyEarned: {} }) })
    .catch(err => { notice = { text: "Couldn't save that change", detail: String(err?.message ?? err) }; renderUI() }) // UI is still the last known state
}

function get(): void {
  needGet = false
  orca.plugin.request('plaza.get', undefined).then(apply)
    .catch(err => { needGet = true; notice = { text: "Some Orca data couldn't be read", detail: String(err?.message ?? err) }; renderUI() }) // retried on the next heartbeat
}

// ---------- canvas ----------
let env: Env = { light: lightAt(new Date()), season: seasonAt(new Date()) }, envAt = -Infinity
const groundCanvas = document.createElement('canvas')
let groundKey = ''
/** The static park, drawn once per size, light and season. */
function ground(w: World): HTMLCanvasElement | undefined {
  if (!w.scene) return undefined
  const key = `${w.width}|${w.height}|${dpr}|${env.light}|${env.season}`
  if (key !== groundKey) {
    groundKey = key
    groundCanvas.width = Math.round(w.width * dpr); groundCanvas.height = Math.round(w.height * dpr)
    const g = groundCanvas.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    drawGround(g, w.scene, env)
  }
  return groundCanvas
}

/** Peers' bots and figures go where their owners say; the player's figure goes where the keys point. */
function steerFor(w: World): Map<string, Steer> {
  const m = new Map<string, Steer>(), sq = w.scene?.square
  if (!sq || !inRoom()) return m
  for (const [id, [x, y]] of Object.entries(moves.pos)) m.set(id, { x: sq.cx + x, y: sq.cy + y })
  for (const a of moves.avatars) m.set(a.id, { x: sq.cx + a.x, y: sq.cy + a.y })
  const c = w.cousins.find(o => o.botId === ME)
  if (c) {
    const dx = +keys.has('right') - +keys.has('left'), dy = +keys.has('down') - +keys.has('up'), n = Math.hypot(dx, dy) || 1
    m.set(ME, { x: c.x + dx / n * 12, y: c.y + dy / n * 12, speed: PLAYER_PX_PER_S })
  }
  return m
}

/** Where this plaza's own bots and the player stand, for the others in the room. */
function sendMoves(): void {
  if (!inRoom() || movePending) return
  const w = worldFor(active), sq = w.scene?.square
  if (!sq) return
  const mine = new Set(bots().filter(b => plazaOf(b.id) === active).map(b => b.id)), pos: Record<string, [number, number]> = {}
  let at: { x: number; y: number } | null = null
  for (const c of w.cousins) {
    if (mine.has(c.botId)) pos[c.botId] = [c.x - sq.cx, c.y - sq.cy]
    else if (c.botId === ME) at = { x: c.x - sq.cx, y: c.y - sq.cy }
  }
  movePending = true
  const say = mySay()
  orca.plugin.request('room.move', { pos, me: at && { ...me, ...at, ...(say ? { say } : {}) } })
    .catch(() => {}).finally(() => { movePending = false }) // a dropped update (rate limit) is fine: the next one says the same, newer
}

function draw(dt: number): void {
  const now = Date.now()
  if (now - envAt >= 1000) { const d = new Date(now); env = { light: lightAt(d), season: seasonAt(d) }; envAt = now }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  const w = state ? worldFor(active) : createWorld(canvas.clientWidth || 300, fieldH(), [], 1)
  // The cousin on the card holds still, above the card (feet, label and a little air).
  const card = $('card'), holdMaxY = open && !card.hidden ? card.getBoundingClientRect().top - canvas.getBoundingClientRect().top - 16 : Infinity
  if (state) step(w, plazaBots(active), interactions(), dt, Date.now(), open, holdMaxY, steerFor(w))
  const t = performance.now()
  drawWorld(ctx, w, names(), wornAll(), colorsAll(), t, SCALE, env, ground(w), state ? fxNow(t) : undefined)
  for (const [id, until] of sparkleUntil) {
    if (until <= t) sparkleUntil.delete(id); else drawSparkles(ctx, w, id, t, SCALE)
  }
}

function frame(t: number): void {
  raf = requestAnimationFrame(frame)
  draw(Math.max(0, Math.min(t - lastT, 100))) // a rAF timestamp can precede the performance.now() taken in show(); a negative dt makes step() produce NaN positions
  lastT = t
}

function resize(): void {
  dpr = window.devicePixelRatio || 1
  const width = canvas.clientWidth
  if (!width) return
  const height = fieldH()
  canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr)
  for (const w of worlds.values()) {
    w.width = width; w.height = height
    for (const c of w.cousins) {
      c.x = Math.min(c.x, width - MARGIN_PX); c.targetX = Math.min(c.targetX, width - MARGIN_PX)
      c.y = Math.min(c.y, height - MARGIN_PX); c.targetY = Math.min(c.targetY, height - MARGIN_PX)
    }
    setScene(w, layoutScene(width, height))
  }
  fitWardrobe() // the column count follows the width
  draw(0)
}
new ResizeObserver(resize).observe(canvas)

canvas.addEventListener('dblclick', e => { // pet a bot
  const id = state && hitTest(worldFor(active), e.offsetX, e.offsetY, SCALE)
  if (id) heartUntil.set(id, performance.now() + HEART_MS)
})
canvas.addEventListener('click', e => {
  if (!state) return
  const t = performance.now(), rained = cloudAt(worldFor(active), e.offsetX, e.offsetY, t, fxNow(t), SCALE)
  const bot = bots().find(b => b.id === rained)
  if (bot?.last?.chatId) { // the cloud opens the failed run; seeing it there clears the cloud too
    const { at } = bot.last
    void openChat(bot.id, bot.last.chatId, msg => { notice = { text: "Couldn't open the failed run", detail: msg }; renderUI() })
      .then(ok => { if (ok && !seenSent.has(`${bot.id}:${at}`)) { seenSent.add(`${bot.id}:${at}`); edit({ op: 'seen', botId: bot.id, at }) } })
    return
  }
  const found = rained ?? hitTest(worldFor(active), e.offsetX, e.offsetY, SCALE) // a cloud without a chat opens its bot's card
  const hit = bots().some(b => b.id === found) ? found : null // a visitor has no card
  if (hit !== open) wardrobeAll = false
  open = hit
  chatError = ''
  saveUi(); renderUI()
})

// ---------- DOM ----------
/** Rebuilds a region only when its markup changed, and never mid-press (that would eat the click). */
let deferred = false
const lastHtml = new WeakMap<HTMLElement, string>()
function setHtml(el: HTMLElement, html: string): boolean {
  if (lastHtml.get(el) === html) return false
  if (pointerDown) { deferred = true; return false }
  el.innerHTML = html; lastHtml.set(el, html)
  return true
}
document.addEventListener('pointerdown', () => { pointerDown = true }, true)
const pointerEnd = () => { pointerDown = false; if (deferred) { deferred = false; setTimeout(renderUI) } } // after the click lands
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) document.addEventListener(ev, pointerEnd, true)

const editing = (el: HTMLElement) => el.contains(document.activeElement) && /^(INPUT|SELECT)$/.test(document.activeElement!.tagName)

function renderUI(): void {
  const s = state
  $('count').textContent = s ? `${bots().length} bot${bots().length === 1 ? '' : 's'}${guests().length ? ` · ${guests().length} visiting` : ''}` : ''
  if (!editing($('room'))) renderRoom()
  if (s && !editing($('tabs'))) {
    const alert = new Set(bots().filter(b => b.state === 'needs-you').map(b => plazaOf(b.id)))
    setHtml($('tabs'), s.saved.plazas.map((p, i) => tabEdit === p.id
      ? `<div class="tab on"><input data-tab-input="${esc(p.id)}" value="${esc(p.name)}" maxlength="40"></div>`
      : `<div class="tab${p.id === active ? ' on' : ''}${p.id !== active && alert.has(p.id) ? ' alert' : ''}" data-tab="${esc(p.id)}" title="${esc(p.name)} · double-click to rename"><span>${esc(p.name)}${p.id !== active && alert.has(p.id) ? ' !' : ''}</span>${i > 0 ? `<span class="x" data-remove="${esc(p.id)}" title="Remove plaza (its bots move to ${esc(s.saved.plazas[0].name)})">×</span>` : ''}</div>`
    ).join('') + (tabEdit === '+'
      ? `<div class="tab on"><input data-tab-input="+" placeholder="Plaza name" maxlength="40"></div>`
      : `<div class="tab add" data-add title="Add a plaza">+</div>`))
    const input = $('tabs').querySelector('input')
    if (input) { input.focus(); input.select() }
  }
  const empty = $('empty')
  const none = s && !bots().length ? emptyMessage(s) : null
  const msg = !s ? 'Waking the plaza…' : none ? none.text
    : !plazaBots(active).length ? 'Nobody on this plaza yet. Open a Bitling and pick “Move to plaza”.' : ''
  empty.textContent = msg; empty.hidden = !msg; empty.title = none?.detail ?? ''
  const foot = $('foot')
  foot.hidden = !notice && !s?.errors.length
  foot.textContent = notice?.text ?? "Some Orca data couldn't be read"
  foot.title = notice?.detail ?? s?.errors.join('\n') ?? ''
  if (!editing($('card'))) renderCard()
}

function renderRoom(): void {
  const r = state?.room ?? { mode: 'off' as const }, el = $('room')
  $('together').classList.toggle('on', r.mode !== 'off')
  el.hidden = !roomOpen && r.mode === 'off' && !r.error
  const n = guests().length, visiting = `${n} bot${n === 1 ? '' : 's'} visiting`
  const you = `<div class="me"><span class="muted">You</span><input data-me-name value="${esc(me.name)}" maxlength="24" aria-label="Your name">${PALETTE.map(c => `<button data-me-color="${c}" class="${c === me.color ? 'on' : ''}" style="background:${c}" title="${c}"></button>`).join('')}</div>
    ${r.mode !== 'off' ? '<div class="muted">Click the plaza, then walk with the arrow keys or WASD. Press Enter to say something.</div>' : ''}`
  setHtml(el, roomBusy ? '<span class="muted">Connecting…</span>' : (r.mode === 'hosting' ? `<div>Hosting. Others join with code <b>${esc(r.code)}</b> and address <b>${esc(r.addresses[0] ?? 'this computer')}${r.port === 4817 ? '' : `:${r.port}`}</b></div>
      ${r.addresses.length > 1 ? `<div class="muted">Other addresses of this computer: ${r.addresses.slice(1).map(esc).join(', ')}</div>` : ''}
      <div class="muted">${visiting} · only people on your network can join</div><button class="link" data-room="leave">Stop hosting</button>`
    : r.mode === 'joined' ? `<div>In the room at <b>${esc(r.address)}</b></div><div class="muted">${visiting}</div><button class="link" data-room="leave">Leave</button>`
    : `<div class="muted">Walk on the same plaza with someone on your network. You walk around as your own figure. Your bots' names, colours, outfits, status and where they stand are shared, nothing else.</div>
      <button class="btn" data-room="host">Host a room</button>
      <div class="join"><input data-room-code placeholder="Code" maxlength="12" aria-label="Room code"><input data-room-addr placeholder="Address, e.g. 192.168.1.20" aria-label="Host address"><button class="btn" data-room="join">Join</button></div>
      ${r.error ? `<div class="err">${esc(r.error)}</div>` : ''}`) + you)
}

function setMe(patch: Partial<typeof me>): void {
  me = { ...me, ...patch }
  orca.storage.set('avatar', me).catch(() => {})
  renderRoom()
}

function room(req: Promise<unknown>): void {
  roomBusy = true; renderRoom()
  req.catch(err => { notice = { text: "Couldn't reach the room", detail: String(err?.message ?? err) } })
    .finally(() => { roomBusy = false; renderUI() }) // the worker's plaza.changed brings the new room state
}
const joinRoom = () => {
  const code = $('room').querySelector<HTMLInputElement>('[data-room-code]')?.value ?? '', address = $('room').querySelector<HTMLInputElement>('[data-room-addr]')?.value ?? ''
  room(orca.plugin.request('room.join', { code, address }))
}

function spriteCanvas(color: string, worn: ItemId[], pose: 'stand' | 'sleep' | 'worried', px: number, rows = 15): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.style.width = `${12 * px}px`; c.style.height = `${rows * px}px`; c.style.imageRendering = 'pixelated'
  c.width = Math.round(12 * px * dpr); c.height = Math.round(rows * px * dpr)
  const g = c.getContext('2d')!
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.imageSmoothingEnabled = false
  paintSprite(g, buildSprite(color, worn, pose).slice(0, rows), 0, 0, px)
  return c
}

function recentWork(bot: Bot, nameOf: Record<string, string>): string {
  const runs = state!.snapshot.runs.filter(r => r.botId === bot.id && r.outcome !== 'other')
    .map(r => ({ t: r.endedAt ?? r.startedAt, ok: r.outcome !== 'failed', skip: r.outcome === 'skipped', chat: r.outcome === 'failed' ? r.chatId : undefined,
      text: r.outcome === 'finished' ? 'run finished' : r.outcome === 'failed' ? 'run failed' : `nothing to do${r.note ? `: ${r.note}` : ''}` }))
  const chats = interactions().filter(i => i.fromBotId !== i.toBotId && (i.fromBotId === bot.id || i.toBotId === bot.id))
    .map(i => ({ t: i.startedAt, ok: true, text: `chatted with ${nameOf[i.fromBotId === bot.id ? i.toBotId : i.fromBotId]}` }))
  // A live outcome that isn't a failed run's (those are already listed, at the same time).
  const live = bot.last && !runs.some(r => r.t === bot.last!.at) ? [{ t: bot.last.at, ok: bot.last.ok, text: bot.last.ok ? 'finished a task' : 'a task failed', chat: bot.last.ok ? undefined : bot.last.chatId }] : []
  const rows: { t: number; ok: boolean; text: string; chat?: string; skip?: boolean }[] = [...runs, ...live, ...chats].sort((a, b) => b.t - a.t).slice(0, 3)
  return rows.length ? rows.map(r => `<div><span class="${r.skip ? 'muted' : r.ok ? 'ok' : 'bad'}">${r.skip ? '–' : r.ok ? '✔' : '✖'}</span> ${esc(r.text)} · ${ago(r.t)}${r.chat ? ` <button class="link" data-chat="${esc(r.chat)}" title="Open the chat this ran in">see why →</button>` : ''}</div>`).join('') : '<div class="muted">Nothing yet.</div>'
}

function todayLine(bot: Bot): string {
  const d = today(bot.id, state!.snapshot.runs, interactions(), Date.now())
  const n = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`
  const parts = [
    d.runs ? n(d.runs, 'run') : '', d.failed ? `${d.failed} failed` : '',
    d.lastAt ? `last ${new Date(d.lastAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '',
    d.chats ? n(d.chats, 'chat') : '', d.costUsd >= 0.005 ? `≈$${d.costUsd.toFixed(2)}` : '',
  ].filter(Boolean)
  return parts.length ? esc(parts.join(' · ')) : 'Quiet so far.'
}

function renderCard(): void {
  const card = $('card'), bot = bots().find(b => b.id === open)
  $('field').classList.toggle('dim', !!bot)
  card.hidden = !bot
  if (!bot || !state) { setHtml(card, ''); return }
  if (unseenFailure(bot) && !seenSent.has(`${bot.id}:${bot.last!.at}`)) { // opening the card is seeing it: the rain cloud goes
    seenSent.add(`${bot.id}:${bot.last!.at}`)
    edit({ op: 'seen', botId: bot.id, at: bot.last!.at })
  }
  const s = state, nameOf = names(), name = nameOf[bot.id], color = colorOf(bot.id)
  const prefs = s.saved.prefs[bot.id], worn = wornOf(bot.id)
  const cousin = worldFor(active).cousins.find(c => c.botId === bot.id)
  const shown: BotState = cousin?.activity === 'chatting' ? 'chatting' : bot.state
  const [label, bg] = BADGE[shown]
  const renaming = tabEdit === `name:${bot.id}`
  const plazaName = s.saved.plazas.find(p => p.id === plazaOf(bot.id))?.name ?? ''
  const built = setHtml(card, `
    <button class="close" data-act="close" title="Close">✕</button>
    <div class="row"><div id="big"></div><div style="min-width:0;flex:1">
      <div>${renaming ? `<input type="text" data-rename value="${esc(name)}" placeholder="${esc(bot.name)}" maxlength="40">`
        : `<span class="nm">${esc(name)}</span><button class="link" data-act="rename">✎ rename</button>`}</div>
      <div style="margin-top:4px"><span class="badge" style="background:${bg}">${label}</span> &nbsp;<span id="dur"></span></div>
      <div class="muted" style="margin-top:4px">Orca bot: ${esc(bot.name)} · ${esc(plazaName)}</div>
      ${bot.state !== 'paused' && bot.nextRunAt && bot.nextRunAt > Date.now() ? `<div class="muted" title="${esc(new Date(bot.nextRunAt).toLocaleString())}">Next run ${until(bot.nextRunAt)}</div>` : ''}
    </div></div>
    <h4>Colour</h4>
    <div class="sw">${PALETTE.map(c => `<button data-color="${c}" class="${c === color ? 'on' : ''}" style="background:${c}" title="${c}"></button>`).join('')}<input type="color" data-color-pick value="${color}" title="Pick any colour">${prefs?.color ? `<button class="link" data-color="" title="Back to ${colorFor(bot.id)}">reset</button>` : ''}</div>
    <h4>Wardrobe · ${esc(name)}</h4>
    <div class="items">${ITEMS.filter(([id]) => !DEFAULT_ITEMS.includes(id) || SEASON_ITEM[env.season] === id) // other seasons' free items wait
      .map(it => [it, owns(prefs, it[0]) ? 2 : Math.min(1, (s.progress[bot.id]?.[it[0]]?.have ?? 0) / (s.progress[bot.id]?.[it[0]]?.need ?? 1))] as const)
      .sort((a, b) => b[1] - a[1]).map(([[id, title, how]]) => { // owned first, then the nearest to earning
      if (owns(prefs, id)) return `<button class="it${worn.includes(id) ? ' wear' : ''}" data-wear="${id}" title="${title}: ${how}. Click to ${worn.includes(id) ? 'take off' : 'wear'}."><i data-item="${id}"></i>${title}<span class="muted">${worn.includes(id) ? 'wearing' : DEFAULT_ITEMS.includes(id) ? 'free' : 'earned'}</span></button>`
      const p = s.progress[bot.id]?.[id] ?? { have: 0, need: 1 }, have = Math.min(p.have, p.need)
      return `<div class="it lock" tabindex="0" data-tip="${how}" aria-label="${title}, locked. ${how}. ${have} of ${p.need}."><i data-item="${id}"></i>${title}<span>${have}/${p.need}</span><div class="bar"><i style="width:${Math.round(100 * have / p.need)}%"></i></div></div>`
    }).join('')}<button class="it more" data-act="more"></button></div>
    <h4>Today</h4>
    <div class="muted" title="Runs started today; cost is Orca's estimate">${todayLine(bot)}</div>
    <h4>Recent work</h4>
    <div class="log">${recentWork(bot, nameOf)}</div>
    <button class="btn" data-act="chat">Open ${esc(name)}'s chat in Orca →</button>
    ${chatError ? `<div class="err">${esc(chatError)}</div>` : ''}
    ${s.saved.plazas.length > 1 ? `<label class="move"><span class="muted">Move to plaza</span><select data-move>${s.saved.plazas.map(p => `<option value="${esc(p.id)}"${p.id === plazaOf(bot.id) ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>` : ''}`)
  const dur = card.querySelector('#dur')
  if (dur) dur.textContent = bot.stateSince && shown === bot.state ? ago(bot.stateSince) : '' // the heartbeat only changes this
  if (!built) return
  fitWardrobe()
  $('big').append(spriteCanvas(color, worn, bot.state === 'paused' ? 'sleep' : bot.state === 'needs-you' ? 'worried' : 'stand', 4))
  card.querySelectorAll<HTMLElement>('i[data-item]').forEach(el => el.replaceWith(spriteCanvas(color, [el.dataset.item as ItemId], 'stand', 2, 12)))
  const input = card.querySelector<HTMLInputElement>('input[data-rename]')
  if (input) { input.focus(); input.select() }
}

/** The wardrobe shows two rows; the last tile says how many more there are and opens them. */
let wardrobeAll = false
function fitWardrobe(): void {
  const items = $('card').querySelector<HTMLElement>('.items')
  if (!items) return
  const tiles = Array.from(items.querySelectorAll<HTMLElement>('.it:not(.more)')), more = items.querySelector<HTMLElement>('.more')!
  const room = 2 * getComputedStyle(items).gridTemplateColumns.split(' ').length
  const shown = wardrobeAll || tiles.length <= room ? tiles.length : room - 1
  tiles.forEach((t, i) => { t.hidden = i >= shown })
  more.hidden = tiles.length <= room
  more.textContent = wardrobeAll ? 'show less' : `+${tiles.length - shown} more`
}

// A hint over a tile near the card's edge would be cut off: align it to that edge instead (the column count varies).
const alignTip = (e: Event) => {
  const it = (e.target as HTMLElement).closest<HTMLElement>('.it.lock')
  if (!it) return
  const r = it.getBoundingClientRect(), c = $('card').getBoundingClientRect()
  it.classList.toggle('tl', r.left - c.left < 75); it.classList.toggle('tr', c.right - r.right < 75)
}
for (const ev of ['mouseover', 'focusin']) $('card').addEventListener(ev, alignTip)

// One delegated handler per region; inputs commit on Enter and cancel on Escape or blur.
$('tabs').addEventListener('click', e => {
  const t = e.target as HTMLElement, rm = t.closest<HTMLElement>('[data-remove]'), tab = t.closest<HTMLElement>('[data-tab]')
  if (rm) { e.stopPropagation(); edit({ op: 'removePlaza', plazaId: rm.dataset.remove! }); return }
  if (t.closest('[data-add]')) { tabEdit = '+'; renderUI(); return }
  if (tab && tab.dataset.tab !== active) { active = tab.dataset.tab!; open = null; saveUi(); renderUI(); draw(0) }
})
$('tabs').addEventListener('dblclick', e => {
  const tab = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]')
  if (tab && !(e.target as HTMLElement).closest('[data-remove]')) { tabEdit = tab.dataset.tab!; renderUI() }
})
document.addEventListener('keydown', e => {
  const t = e.target as HTMLInputElement
  if (t.tagName !== 'INPUT' || (e.key !== 'Enter' && e.key !== 'Escape')) return
  if (t.closest('#room')) { if (e.key === 'Enter') t.dataset.meName !== undefined ? t.blur() : joinRoom(); return }
  if (t.id === 'say') { if (e.key === 'Enter') say(t.value); closeSay(); e.preventDefault(); return }
  if (e.key === 'Enter') {
    const v = t.value.trim()
    if (t.dataset.tabInput === '+') { if (v) edit({ op: 'addPlaza', name: v }) }
    else if (t.dataset.tabInput) { if (v) edit({ op: 'renamePlaza', plazaId: t.dataset.tabInput, name: v }) }
    else if (t.hasAttribute('data-rename') && open) edit({ op: 'rename', botId: open, nickname: v || null }) // empty = back to the Orca name
  }
  tabEdit = null; t.blur(); renderUI()
})
document.addEventListener('focusout', e => {
  if ((e.target as HTMLElement).tagName === 'INPUT' && tabEdit) { tabEdit = null; setTimeout(renderUI) }
})
$('card').addEventListener('click', e => {
  const t = e.target as HTMLElement, wear = t.closest<HTMLElement>('[data-wear]'), act = t.closest<HTMLElement>('[data-act]')?.dataset.act
  const swatch = t.closest<HTMLElement>('[data-color]'), chat = t.closest<HTMLElement>('[data-chat]')
  if (!open) return
  if (swatch) edit({ op: 'color', botId: open, color: swatch.dataset.color || null })
  else if (wear) edit({ op: 'toggleWear', botId: open, item: wear.dataset.wear as ItemId })
  else if (act === 'more') { wardrobeAll = !wardrobeAll; fitWardrobe() }
  else if (act === 'close') { open = null; chatError = ''; saveUi(); renderUI() }
  else if (act === 'rename') { tabEdit = `name:${open}`; renderCard() }
  else if (act === 'chat' || chat) {
    chatError = ''
    openChat(open, chat?.dataset.chat, msg => { chatError = `Couldn't open the chat: ${msg}`; renderCard() })
  }
})
$('together').addEventListener('click', () => { roomOpen = !roomOpen; renderRoom() })
$('room').addEventListener('click', e => {
  const act = (e.target as HTMLElement).closest<HTMLElement>('[data-room]')?.dataset.room
  if (act === 'host') room(orca.plugin.request('room.host', undefined))
  else if (act === 'join') joinRoom()
  else if (act === 'leave') { roomOpen = false; room(orca.plugin.request('room.leave', undefined)) }
  const color = (e.target as HTMLElement).closest<HTMLElement>('[data-me-color]')?.dataset.meColor
  if (color) setMe({ color })
})
$('room').addEventListener('change', e => {
  const t = e.target as HTMLInputElement
  if (t.dataset.meName !== undefined) setMe({ name: t.value.trim() || DEFAULT_ME })
})

const KEYS: Record<string, 'left' | 'right' | 'up' | 'down'> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', a: 'left', d: 'right', w: 'up', s: 'down', A: 'left', D: 'right', W: 'up', S: 'down' }
const steering = (e: KeyboardEvent) => inRoom() && Object.hasOwn(KEYS, e.key) && !typing(e) && !e.metaKey && !e.ctrlKey && !e.altKey
function openSay(): void {
  const input = $('say') as HTMLInputElement
  keys.clear() // the figure stops while you type
  input.value = ''; input.hidden = false; input.focus()
}
function closeSay(): void {
  const input = $('say') as HTMLInputElement
  input.hidden = true
  canvas.focus() // back to walking
}
function say(text: string): void {
  const t = text.trim().slice(0, 120)
  if (t) saying = { text: t, until: Date.now() + Math.min(SAY_MAX_MS, SAY_MIN_MS + t.length * SAY_MS_PER_CHAR) }
}
$('say').addEventListener('blur', () => { ($('say') as HTMLInputElement).hidden = true })
const typing = (e: KeyboardEvent) => /^(INPUT|SELECT|TEXTAREA)$/.test((e.target as HTMLElement).tagName)
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && inRoom() && !typing(e) && !e.isComposing) { openSay(); e.preventDefault(); return }
  if (steering(e)) { keys.add(KEYS[e.key]); e.preventDefault() }
})
document.addEventListener('keyup', e => { if (Object.hasOwn(KEYS, e.key)) keys.delete(KEYS[e.key]) })
addEventListener('blur', () => keys.clear()) // a key let go in another window never sends keyup here
$('card').addEventListener('change', e => {
  const sel = e.target as HTMLSelectElement
  if (sel.dataset.move !== undefined && open) { edit({ op: 'assign', botId: open, plazaId: sel.value }); sel.blur() }
  if (sel.dataset.colorPick !== undefined && open) { edit({ op: 'color', botId: open, color: sel.value }); sel.blur() }
})

// ---------- lifecycle ----------
const visible = (v: boolean) => orca.plugin.request('plaza.visible', { visible: v }).catch(() => {})

function show(): void {
  if (running) return
  running = true
  get()
  visible(true)
  heartbeat = setInterval(() => { visible(true); if (needGet) get(); renderUI() }, HEARTBEAT_MS) // also refreshes the "12 min" durations
  moveTimer = setInterval(sendMoves, MOVE_MS)
  lastT = performance.now()
  raf = requestAnimationFrame(frame)
}
function hide(): void {
  if (!running) return
  running = false
  cancelAnimationFrame(raf); clearInterval(heartbeat); clearInterval(moveTimer)
  keys.clear()
  visible(false)
}

orca.plugin.on('plaza.changed', apply)
orca.plugin.on('room.moves', m => { moves = m })
document.addEventListener('visibilitychange', () => document.hidden ? hide() : show())
addEventListener('pagehide', hide)
orca.storage.get('avatar').then(a => {
  const v = (a ?? {}) as { name?: unknown; color?: unknown }
  if (typeof v.name === 'string' && v.name.trim()) me.name = v.name.trim().slice(0, 24)
  if (typeof v.color === 'string' && /^#[0-9a-f]{6}$/i.test(v.color)) me.color = v.color
}).catch(() => {})
orca.storage.get('panel.ui').then(ui => {
  const u = (ui ?? {}) as { active?: string; open?: string | null }
  if (typeof u.active === 'string') active = u.active
  if (typeof u.open === 'string') open = u.open
}).catch(() => {}).finally(() => { resize(); renderUI(); if (!document.hidden) show() })
