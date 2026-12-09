// Draws a plaza World onto a 2D canvas in CSS pixels (the caller sets any devicePixelRatio transform).
import type { ItemId } from './model'
import type { Light, Prop, Scene, Season } from './scene'
import type { Cousin, World } from './sim'
import { buildSprite, type Pose } from './sprite'

export const FIELD = '#3f7d3a'
const ACCENT = '#ffd23f'
const PX = 3
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

export interface Env { light: Light; season: Season }
const DAY: Env = { light: 'day', season: 'summer' }

// Light is mixed into each colour (not laid over the canvas), so depth sorting holds and cousins stay brighter.
const TINT: Record<Light, [number, number, number] | null> = { day: null, evening: [0xff, 0x78, 0x3c], night: [0x0a, 0x14, 0x46] }
const STRENGTH: Record<Light, { scenery: number; cousin: number }> = { day: { scenery: 0, cousin: 0 }, evening: { scenery: 0.18, cousin: 0.08 }, night: { scenery: 0.42, cousin: 0.15 } }
// One cache per light and target, keyed by colour alone: this runs for every painted pixel.
const SHADED = { evening: { scenery: new Map<string, string>(), cousin: new Map<string, string>() }, night: { scenery: new Map<string, string>(), cousin: new Map<string, string>() } }
export function shade(hex: string, env: Env, who: 'scenery' | 'cousin'): string {
  const tint = TINT[env.light]
  if (!tint) return hex
  const cache = SHADED[env.light as 'evening' | 'night'][who]
  let out = cache.get(hex)
  if (out) return out
  const h = hex.length === 4 ? '#' + [...hex.slice(1)].map(c => c + c).join('') : hex
  const s = STRENGTH[env.light][who]
  out = '#' + [1, 3, 5].map((i, k) => Math.round(parseInt(h.slice(i, i + 2), 16) * (1 - s) + tint[k] * s).toString(16).padStart(2, '0')).join('')
  cache.set(hex, out)
  return out
}

export function paintSprite(ctx: CanvasRenderingContext2D, grid: (string | null)[][], left: number, top: number, px: number, flip = false, tone: (c: string) => string = c => c): void {
  grid.forEach((row, y) => row.forEach((col, x) => {
    if (!col) return
    ctx.fillStyle = tone(col)
    ctx.fillRect(left + (flip ? row.length - 1 - x : x) * px, top + y * px, px, px)
  }))
}

// ---------- scenery art (3px grid; letters map through each prop's palette) ----------
const TREE = ['....GGGG....', '..GGGgGGGG..', '.GGgggGGGGG.', 'GGGgGGGGgGGG', 'GGGGGGGggGGG', 'GgGGGGGGGGGG', '.GGGGGgGGGG.', '..GGGGGGGG..', '.....BB.....', '.....BB.....', '....BBBB....']
const TREE_SNOW = ['....WWWW....', '..WWWgWWWW..', '.WGgggGWWGW.', ...TREE.slice(3)]
const BENCH = ['BBBBBBBBBB', 'bbbbbbbbbb', 'BBBBBBBBBB', '.K......K.', '.K......K.']
const LAMP = ['.YY.', 'KYYK', '.KK.', '.KK.', '.KK.', '.KK.', '.KK.', '.KK.', '.KK.', 'KKKK']
const FLOWERS = ['r.y', '.r.', 'y.r']
const TREE_PAL = { G: '#2d6a2e', g: '#3f8f3f', B: '#6b4423', W: '#eef4f7' }
const TREES: Record<Season, [string[], Record<string, string>]> = {
  winter: [TREE_SNOW, TREE_PAL],
  spring: [TREE, { ...TREE_PAL, g: '#ffb3d1' }], // the light leaves become blossom
  summer: [TREE, TREE_PAL],
  autumn: [TREE, { ...TREE_PAL, G: '#b8571b', g: '#e0a030' }],
}
/** Grass speckles: snow, dandelions, plain, fallen leaves. */
const SPECKLE: Record<Season, string> = { winter: '#e8f0f4', spring: '#f3e37a', summer: '#4a8c43', autumn: '#c98a2e' }
/** What falls from the sky: colours, count, pixel size and fall speed divisor (higher is slower). */
const FALL: Partial<Record<Season, { cols: string[]; n: number; size: number; slow: number }>> = {
  winter: { cols: ['#fff'], n: 45, size: 2, slow: 25 },
  spring: { cols: ['#ffc6dc', '#ffe0ec'], n: 14, size: 2, slow: 45 },
  autumn: { cols: ['#e07a2e', '#c8651b', '#e0a030'], n: 16, size: 3, slow: 50 },
}
// Pigeons (2px grid, facing right): b body, h head, o beak and feet, w wing.
const PIGEON = { stand: ['...hh.', '.bbbho', 'bbbbb.', '.o.o..'], peck: ['......', '.bbb..', 'bbbbhh', '.o.o.o'], flyA: ['ww....', '.wwbhh', '.bbbbo', '......'], flyB: ['......', '.bbbhh', 'wwbbbo', 'w.....'] }
const PIGEON_PAL = { b: '#9aa0aa', h: '#5a6170', o: '#e0a040', w: '#7d838e' }
const HEART = ['.r.r.', 'rrrrr', 'rrrrr', '.rrr.', '..r..']
const CLIPBOARD = ['.BKB.', 'BWWWB', 'BKKWB', 'BWWWB', 'BKKKB', 'BBBBB']
const CLIPBOARD_PAL = { B: '#8b5a2b', W: '#fff', K: '#666' }
const CLOUD = ['..ggg..', '.ggggg.', 'ggggggg', '.gggggg']
const BENCH_PAL = { B: '#8b5a2b', b: '#6b4423', K: '#2a2a33' }
const FLOWER_PAL = { r: '#ff5f8f', y: '#ffd23f' }
const LAMP_ON = '#ffe680'

function art(ctx: CanvasRenderingContext2D, rows: string[], pal: Record<string, string>, left: number, top: number, tone: (c: string) => string, px = PX, flip = false) {
  rows.forEach((r, y) => [...r].forEach((ch, x) => { const c = pal[ch]; if (c) { ctx.fillStyle = tone(c); ctx.fillRect(left + (flip ? r.length - 1 - x : x) * px, top + y * px, px, px) } }))
}
/** A filled ellipse made of 3px rows, kept inside the canvas. */
function ell(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number, col: string, w: number, h: number) {
  ctx.fillStyle = col
  for (let y = -ry; y <= ry; y += PX) {
    const hw = Math.floor(rx * Math.sqrt(Math.max(0, 1 - (y / ry) ** 2)) / PX) * PX
    const top = Math.round((cy + y) / PX) * PX, l = clamp(Math.round((cx - hw) / PX) * PX, 0, w), r = clamp(Math.round((cx + hw) / PX) * PX, 0, w)
    if (r > l && top >= 0 && top + PX <= h) ctx.fillRect(l, top, r - l, PX)
  }
}

/** Everything that doesn't move: grass, path, square and the fountain basin. Cache it per size and env. */
export function drawGround(ctx: CanvasRenderingContext2D, scene: Scene, env: Env): void {
  const { width: w, height: h } = scene, { cx, cy, rx, ry } = scene.square, snow = env.season === 'winter'
  const t = (c: string) => shade(c, env, 'scenery')
  ctx.imageSmoothingEnabled = false
  ctx.fillStyle = t(snow ? '#5d8f58' : FIELD); ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = t(SPECKLE[env.season])
  for (let i = 0; i < 90; i++) ctx.fillRect(Math.floor(((i * 97) % w) / PX) * PX, Math.floor(((i * 53 + (i % 7) * 31) % h) / PX) * PX, PX, PX)
  ctx.fillStyle = t('#c9b48a'); ctx.fillRect(0, scene.pathY - 9, w, 21)
  ell(ctx, cx, cy, rx, ry, t('#c9b48a'), w, h)
  ctx.fillStyle = t('#b39e74')
  for (let x = 0; x + PX <= w; x += 12) ctx.fillRect(x, scene.pathY + 3 - (x % 24 ? 6 : 0), PX, PX)
  ell(ctx, cx, cy, 33, 18, t('#8a8f99'), w, h); ell(ctx, cx, cy - 3, 27, 12, t('#6fa8dc'), w, h)
  ctx.fillStyle = t('#9fc9ef'); ctx.fillRect(cx - 12, cy - 6, 6, PX); ctx.fillRect(cx + 6, cy - 3, 9, PX)
}

function drawProp(ctx: CanvasRenderingContext2D, p: Prop, env: Env, tMs: number) {
  const t = (c: string) => shade(c, env, 'scenery')
  if (p.kind === 'tree') art(ctx, TREES[env.season][0], TREES[env.season][1], p.left, p.top, t)
  else if (p.kind === 'bench') art(ctx, BENCH, BENCH_PAL, p.left, p.top, t)
  else if (p.kind === 'flowers') art(ctx, FLOWERS, FLOWER_PAL, p.left, p.top, t)
  else if (p.kind === 'lamp') art(ctx, LAMP, { Y: env.light === 'day' ? '#d8d2b0' : LAMP_ON, K: '#2a2a33' }, p.left, p.top, c => c === LAMP_ON ? c : t(c))
  else { // fountain pillar and its jumping water (3 frames)
    const cx = p.left + 33, cy = p.top + 36, f = Math.floor(tMs / 200) % 3
    ctx.fillStyle = t('#8a8f99'); ctx.fillRect(cx - 3, cy - 21, 6, 18)
    ctx.fillStyle = t('#cfe6fb')
    ctx.fillRect(cx - 3, cy - 30 - f * 3, 6, 9); ctx.fillRect(cx - 9 - f * 3, cy - 24 + f * 3, PX, PX); ctx.fillRect(cx + 6 + f * 3, cy - 24 + f * 3, PX, PX)
  }
}

// ---------- cousins ----------
const poseOf = (c: Cousin): Pose => c.activity === 'paused' ? 'sleep' : c.activity === 'needs-you' ? 'worried' : 'stand'

/** Per-cousin time offset, so blinks and breaths don't happen in sync. */
const phaseOf = (id: string) => { let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0; return (h >>> 0) % 5000 }

/** Short-lived effects the panel asks for, by bot id: a jump with a ✓ (a finished run), a heart (petted), a rain cloud (an unseen failure),
 *  a look at the clipboard (a run skipped: nothing to do), a stretch (a run is about to start). */
export interface Fx { cheer?: ReadonlySet<string>; heart?: ReadonlySet<string>; cloud?: ReadonlySet<string>; shrug?: ReadonlySet<string>; stretch?: ReadonlySet<string>; say?: ReadonlyMap<string, string> }
const NO_FX: Fx = {}

/** Vertical offset of the sprite: cheering cousins leap, walkers bob, working/chatting cousins hop, needs-you cousins jump, idlers breathe. */
function bounce(c: Cousin, t: number, fx: Fx): number {
  if (fx.cheer?.has(c.botId)) return [0, -9, -15, -9][Math.floor(t / 110) % 4]
  if (c.activity === 'needs-you') return [0, -10, -4][Math.floor(t / 200) % 3]
  if (c.moving) return Math.floor(t / 150) % 2 ? -2 : 0
  if (c.activity === 'working' || c.activity === 'chatting') return Math.floor(t / 250) % 2 ? -3 : 0
  return c.activity === 'paused' ? 0 : Math.floor((t + phaseOf(c.botId)) / 800) % 2 ? -1 : 0
}
const legsOf = (c: Cousin, t: number): 0 | 1 | 2 => c.moving ? (Math.floor(t / 150) % 2 ? 1 : 2) : 0
const blinks = (c: Cousin, t: number) => c.activity !== 'paused' && (t + phaseOf(c.botId) * 2) % 9000 < 140

/** A white speech box with a 3px black shadow, kept inside the canvas; returns its top-left. */
function box(ctx: CanvasRenderingContext2D, w: World, cx: number, top: number, bw: number, bh: number): [number, number] {
  const x = Math.round(clamp(cx - bw / 2, 0, w.width - bw - 3)), y = Math.round(clamp(top, 0, w.height - bh - 3))
  ctx.fillStyle = '#000'; ctx.fillRect(x + 3, y + 3, bw, bh)
  ctx.fillStyle = '#fff'; ctx.fillRect(x, y, bw, bh)
  return [x, y]
}

const SAY_W = 140, SAY_LINES = 3

/** Words into lines that fit SAY_W; a word too long for a line is cut, and text past SAY_LINES ends in an ellipsis. */
export function wrap(text: string, fits: (s: string) => boolean): string[] {
  const lines: string[] = []
  let line = ''
  for (let word of text.split(/\s+/).filter(Boolean)) {
    while (!fits(word)) { // a long word: as much as fits on its own line
      let n = word.length - 1
      while (n > 1 && !fits(word.slice(0, n))) n--
      if (line) { lines.push(line); line = '' }
      lines.push(word.slice(0, n)); word = word.slice(n)
    }
    const next = line ? `${line} ${word}` : word
    if (fits(next)) line = next
    else { lines.push(line); line = word }
  }
  if (line) lines.push(line)
  if (lines.length <= SAY_LINES) return lines
  let last = lines[SAY_LINES - 1]
  while (last && !fits(`${last}…`)) last = last.slice(0, -1)
  return [...lines.slice(0, SAY_LINES - 1), `${last}…`]
}

/** What a player said, in a speech box with a tail pointing at its head. */
function speech(ctx: CanvasRenderingContext2D, w: World, c: Cousin, top: number, text: string): void {
  ctx.font = '9px monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'top'
  const lines = wrap(text, s => ctx.measureText(s).width <= SAY_W)
  const bw = Math.ceil(Math.max(...lines.map(l => ctx.measureText(l).width))) + 8, bh = lines.length * 11 + 5
  const [x, y] = box(ctx, w, c.x, top - bh - 6, bw, bh)
  const tx = Math.round(clamp(c.x, x + 3, x + bw - 6))
  ctx.fillStyle = '#fff'; ctx.fillRect(tx, y + bh, 4, 2); ctx.fillRect(tx + 1, y + bh + 2, 2, 2)
  ctx.fillStyle = '#111'
  lines.forEach((l, i) => ctx.fillText(l, x + 4, y + 3 + i * 11))
}

function dots(ctx: CanvasRenderingContext2D, x: number, y: number, n: number): void {
  ctx.fillStyle = '#111'
  for (let i = 0; i < n; i++) ctx.fillRect(x + 5 + i * 5, y + 6, 2, 2)
}

/** The working cousin's laptop (9x5 grid), on the side it faces, or the other side near an edge. */
function laptop(ctx: CanvasRenderingContext2D, w: World, c: Cousin, scale: number, tone: (c: string) => string): void {
  const lw = 9 * scale, gap = 6 * scale + 2
  let left = c.facing < 0 ? c.x - gap - lw : c.x + gap
  if (left < 0 || left + lw > w.width) left = c.facing < 0 ? c.x + gap : c.x - gap - lw
  const x = Math.round(left), y = Math.round(c.y - 5 * scale)
  ctx.fillStyle = tone('#bbb'); ctx.fillRect(x + scale, y, 7 * scale, 4 * scale)
  ctx.fillStyle = tone('#66ccff'); ctx.fillRect(x + 2 * scale, y + scale, 5 * scale, 2 * scale)
  ctx.fillStyle = tone('#888'); ctx.fillRect(x, y + 4 * scale, lw, scale)
}

/** The clipboard a cousin checks when a run had nothing to do (5x6 grid), held up on the side it faces. */
function clipboard(ctx: CanvasRenderingContext2D, w: World, c: Cousin, scale: number, tone: (c: string) => string): void {
  const cw = 5 * scale, gap = 6 * scale
  let left = c.facing < 0 ? c.x - gap - cw : c.x + gap
  if (left < 0 || left + cw > w.width) left = c.facing < 0 ? c.x + gap : c.x - gap - cw
  art(ctx, CLIPBOARD, CLIPBOARD_PAL, Math.round(left), Math.round(c.y - 10 * scale), tone, scale)
}

export function drawWorld(ctx: CanvasRenderingContext2D, w: World, names: Record<string, string>, worn: Record<string, ItemId[]>, colors: Record<string, string>, tMs: number, scale: 3, env: Env = DAY, ground?: CanvasImageSource, fx: Fx = NO_FX): void {
  ctx.imageSmoothingEnabled = false
  const sc = w.scene
  if (ground) ctx.drawImage(ground, 0, 0, w.width, w.height)
  else if (sc) drawGround(ctx, sc, env)
  else { ctx.fillStyle = FIELD; ctx.fillRect(0, 0, w.width, w.height) }
  const tone = (c: string) => shade(c, env, 'cousin')
  const sw = 12 * scale, sh = 15 * scale
  const byY = [...w.cousins].sort((a, b) => a.y - b.y)
  const tops = new Map<string, number>()

  // Props and cousins in one depth order (by feet line); a seated cousin sorts before its bench, which hides its legs.
  const items: [number, () => void][] = (sc?.props ?? []).map(p => [p.baseY, () => drawProp(ctx, p, env, tMs)])
  for (const c of byY) items.push([c.y, () => {
    const left = Math.round(c.x - sw / 2), top = Math.round(c.y - sh + bounce(c, tMs, fx))
    tops.set(c.botId, top)
    const wiggle = fx.heart?.has(c.botId) && Math.floor(tMs / 120) % 2 === 1 // a petted cousin looks left and right
    let grid = buildSprite(colors[c.botId] ?? '#888', worn[c.botId] ?? [], poseOf(c), legsOf(c, tMs), blinks(c, tMs))
    const stretch = fx.stretch?.has(c.botId) && !c.moving && Math.floor(tMs / 700) % 2 === 0
    if (stretch) grid = [...grid.slice(0, 10), grid[9], ...grid.slice(10)] // one body row taller, standing on the same feet
    paintSprite(ctx, grid, left, stretch ? top - scale : top, scale, (c.facing < 0) !== !!wiggle, tone)
    if (c.activity === 'working') laptop(ctx, w, c, scale, tone)
    else if (fx.shrug?.has(c.botId)) clipboard(ctx, w, c, scale, tone)
  }])
  for (const [i, p] of w.pigeons.entries()) if (p.mode !== 'away') items.push([p.y, () => {
    const frame = p.mode === 'peck' ? (Math.floor((tMs + i * 333) / 400) % 3 ? PIGEON.stand : PIGEON.peck) : Math.floor(tMs / 100) % 2 ? PIGEON.flyA : PIGEON.flyB
    const left = Math.round(clamp(p.x - 6, 0, w.width - 12)), top = Math.round(p.y - 8)
    if (top >= 0 && top + 8 <= w.height) art(ctx, frame, PIGEON_PAL, left, top, c => shade(c, env, 'scenery'), 2, p.facing < 0)
  }])
  items.sort((a, b) => a[0] - b[0]).forEach(([, d]) => d())

  if (sc && env.light !== 'day') { // lamp glow
    for (const p of sc.props) if (p.kind === 'lamp') for (const [r, a] of [[30, 0.10], [18, 0.14], [9, 0.2]] as const) ell(ctx, p.left + 6, p.top + 6, r, r, `rgba(255,220,120,${a})`, w.width, w.height)
  }
  const fall = sc ? FALL[env.season] : undefined
  if (fall) { // snow, petals or leaves, drifting sideways as they fall
    for (let i = 0; i < fall.n; i++) {
      const s = fall.size + (i % 4 ? 0 : 1)
      ctx.fillStyle = fall.cols.length > 1 ? shade(fall.cols[i % fall.cols.length], env, 'scenery') : fall.cols[0]
      const x = Math.floor(((i * 71 + tMs / 40 * ((i % 3) + 1)) % (w.width - s) + w.width - s) % (w.width - s)), y = Math.floor((i * 37 + tMs / fall.slow * ((i % 2) + 1)) % (w.height - s))
      ctx.fillRect(x, y, s, s)
    }
  }

  // Name labels, then bubbles: on top of everything, at full brightness.
  const labels: [number, number, number][] = [] // placed name labels: left, right, baseline
  ctx.font = '9px monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'
  for (const c of byY) {
    const name = names[c.botId] ?? ''
    const half = ctx.measureText(name).width / 2
    const nx = Math.round(clamp(c.x, half + 1, w.width - half - 1))
    let ny = Math.round(c.y + 10)
    // Labels of cousins standing close (a chat pair) would overlap: push this one a line down.
    while (labels.some(([l, r, y]) => Math.abs(y - ny) < 10 && nx - half < r + 2 && nx + half > l - 2)) ny += 10
    ny = Math.min(ny, w.height - 2)
    labels.push([nx - half, nx + half, ny])
    ctx.fillStyle = '#000'; ctx.fillText(name, nx + 1, ny + 1)
    ctx.fillStyle = '#fff'; ctx.fillText(name, nx, ny)
  }

  for (const c of byY) {
    const b = c.bubble, top = tops.get(c.botId)!
    drawFx(ctx, w, c, top, tMs, fx)
    const said = fx.say?.get(c.botId)
    if (said) { speech(ctx, w, c, top, said); continue }
    if (!b) continue
    if (b.kind === 'typing') {
      const [x, y] = box(ctx, w, c.x, top - 18, 22, 14); dots(ctx, x, y, 1 + Math.floor(tMs / 300) % 3)
    } else if (b.kind === 'alert') {
      const [x, y] = box(ctx, w, c.x, top - 20, 12, 16)
      ctx.fillStyle = '#e33'; ctx.fillRect(x + 5, y + 3, 2, 7); ctx.fillRect(x + 5, y + 11, 2, 2)
    } else if (b.kind === 'sleep') {
      const p = (tMs % 2000) / 2000
      ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'
      ctx.font = 'bold 11px monospace'
      ctx.fillText('z', clamp(c.x + 12 + p * 8, 0, w.width - 8), clamp(top + 6 - p * 14, 10, w.height))
      ctx.font = 'bold 14px monospace'
      const q = (p + 0.5) % 1
      ctx.fillText('Z', clamp(c.x + 16 + q * 8, 0, w.width - 10), clamp(top - q * 14, 12, w.height))
    } else if (b.remote) {
      // The partner lives on another plaza: show a tiny portrait of it in the bubble.
      const [x, y] = box(ctx, w, c.x, top - 25, 18, 21)
      paintSprite(ctx, buildSprite(colors[b.withBotId ?? ''] ?? '#888', worn[b.withBotId ?? ''] ?? [], 'stand'), x + 3, y + 3, 1)
    } else if (b.withBotId && c.botId < b.withBotId) { // one bubble per local pair
      const other = w.cousins.find(o => o.botId === b.withBotId)
      const ot = other ? tops.get(other.botId)! : top
      const [x, y] = box(ctx, w, other ? (c.x + other.x) / 2 : c.x, Math.min(top, ot) - 18, 22, 14)
      dots(ctx, x, y, 1 + Math.floor(tMs / 300) % 3)
    }
  }
}

/** Top-left of a cousin's rain cloud (21x12, rain below), beside the head and aside of a bubble. */
function cloudSpot(w: World, c: Cousin, top: number): [number, number] {
  const aside = c.bubble ? 24 : 0
  return [Math.round(clamp(c.x + 6 + aside - 10, 0, w.width - 21)), Math.round(clamp(top - 15, 0, w.height - 12))]
}

/** The cousin whose rain cloud is at (x, y): the cloud and the rain just under it, not the head. */
export function cloudAt(w: World, x: number, y: number, tMs: number, fx: Fx, scale: 3): string | null {
  for (const c of w.cousins) {
    if (!fx.cloud?.has(c.botId)) continue
    const [left, top] = cloudSpot(w, c, Math.round(c.y - 15 * scale + bounce(c, tMs, fx)))
    if (x >= left && x < left + 21 && y >= top && y < top + 15) return c.botId
  }
  return null
}

/** The panel's effects, above the bubbles; moved aside when the cousin has a bubble of its own. */
function drawFx(ctx: CanvasRenderingContext2D, w: World, c: Cousin, top: number, tMs: number, fx: Fx): void {
  const aside = c.bubble ? 24 : 0
  if (fx.cloud?.has(c.botId)) { // grey cloud with falling rain, beside the head
    const [left, ctop] = cloudSpot(w, c, top)
    art(ctx, CLOUD, { g: '#8a8f99' }, left, ctop, x => x)
    ctx.fillStyle = '#6fa8dc'
    for (let i = 0; i < 3; i++) {
      const y = ctop + 12 + ((tMs / 6 + i * 7) % 12)
      if (y + 3 <= w.height) ctx.fillRect(left + 3 + i * 6, Math.floor(y), 1, 3)
    }
  }
  if (fx.cheer?.has(c.botId)) { // green ✓ in a speech box
    const [x, y] = box(ctx, w, c.x - aside, top - 20, 14, 14)
    ctx.fillStyle = '#2a9d3a'
    ctx.fillRect(x + 3, y + 7, 2, 2); ctx.fillRect(x + 5, y + 9, 2, 2); ctx.fillRect(x + 7, y + 7, 2, 2); ctx.fillRect(x + 9, y + 5, 2, 2); ctx.fillRect(x + 10, y + 3, 2, 2)
  }
  if (fx.heart?.has(c.botId)) { // a heart floating up
    const rise = (tMs % 1200) / 1200 * 9
    art(ctx, HEART, { r: '#ff4d6d' }, Math.round(clamp(c.x - aside - 5, 0, w.width - 10)), Math.round(clamp(top - 14 - rise, 0, w.height - 10)), x => x, 2)
  }
}

/** Yellow pixel twinkles around a cousin, for a freshly earned item. */
export function drawSparkles(ctx: CanvasRenderingContext2D, w: World, botId: string, tMs: number, scale: 3): void {
  const c = w.cousins.find(o => o.botId === botId)
  if (!c) return
  ctx.fillStyle = ACCENT
  const spots: [number, number][] = [[-22, -40], [20, -46], [-18, -12], [22, -18], [0, -54]]
  spots.forEach(([dx, dy], i) => {
    if ((Math.floor(tMs / 150) + i) % 3 === 0) return
    const x = Math.round(clamp(c.x + dx, 3, w.width - 4)), y = Math.round(clamp(c.y + dy * scale / 3, 3, w.height - 4))
    ctx.fillRect(x - 1, y - 1, 3, 3); ctx.fillRect(x - 3, y, 7, 1); ctx.fillRect(x, y - 3, 1, 7)
  })
}

export function hitTest(w: World, x: number, y: number, scale: 3): string | null {
  const half = 6 * scale, h = 15 * scale
  const front = [...w.cousins].sort((a, b) => b.y - a.y) // topmost-drawn first
  return front.find(c => x >= c.x - half && x <= c.x + half && y >= c.y - h && y <= c.y)?.botId ?? null
}
