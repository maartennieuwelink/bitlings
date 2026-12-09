// Connects the Orca adapter to the Orca-free core and answers the panel. Read-only toward bots.
import type { OrcaWorkerApi } from 'orca/worker'
import type { Interaction, ItemId, RunRecord, Snapshot } from './core/model'
import { evaluate } from './core/achievements'
import { addPlaza, assign, award, displayName, load, reconcile, removePlaza, rename, renamePlaza, setColor, setSeen, toggleWear, type Saved } from './core/saved'
import { applyStatus, botsOf, openChat, readSlow, runOrca, STALE_MS, takeSnapshot, type Slow } from './orca/adapter'
import { ownGuests, party, realPartyDeps, type PartyDeps } from './lan/party'
import type { PlazaEdit, PlazaState } from './protocol'

export type WorkerDeps = {
  runOrca: (args: string[]) => Promise<unknown>
  setInterval: (fn: () => void, ms: number) => unknown
  clearInterval: (t: unknown) => void
  now: () => number
  timeZone: string
  lan: Pick<PartyDeps, 'host' | 'join' | 'addresses'>
}
const realDeps = (): WorkerDeps => ({
  runOrca, setInterval: (fn, ms) => setInterval(fn, ms), clearInterval: t => clearInterval(t as any),
  now: () => Date.now(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, lan: realPartyDeps
})

// Fast tier (the inbox) runs on the timer; the slow tier (bot list, chats, runs, agents) only when this old.
const VISIBLE_MS = 3000
const HIDDEN_MS = 60_000
const SLOW_VISIBLE_MS = 60_000
const SLOW_HIDDEN_MS = 10 * 60_000
const SHOW_SKIP_MS = 2000 // a refresh this recent makes the show-triggered poll redundant
const KEEP = 2000
const RUNS_PER_BOT = 500
const LEASE_MS = 15_000 // a panel's visible:true lasts this long unless re-sent
const BAR = 'needs-you' // the status bar item in orca-plugin.json

const rows = <T extends { id: string; startedAt: number }>(raw: unknown): T[] =>
  Array.isArray(raw) ? raw.filter((r): r is T => typeof r?.id === 'string' && typeof r.startedAt === 'number') : []
/** Fresh rows win over stored ones (an interaction's end may arrive later); newest first. */
const merge = <T extends { id: string; startedAt: number }>(old: T[], fresh: T[]): T[] =>
  [...new Map([...old, ...fresh].map(r => [r.id, r])).values()].sort((a, b) => b.startedAt - a.startedAt)
/** A stored chat still open whose mail left the inbox will never see its reply: end it as the adapter ends unanswered mail. */
const closeGone = (old: Interaction[], fresh: Interaction[]): Interaction[] => {
  const seen = new Set(fresh.map(i => i.id))
  return old.map(i => i.endedAt === null && !seen.has(i.id) ? { ...i, endedAt: i.startedAt + STALE_MS } : i)
}
/** Finished and failed runs (achievements, the card), newest RUNS_PER_BOT per bot, plus each bot's newest
 *  skipped run (the card says why), which doesn't count: a bot that checks often skips a lot. */
const keepRuns = (runs: RunRecord[]): RunRecord[] => {
  const n = new Map<string, number>(), skipped = new Set<string>()
  return runs.filter(r => {
    if (r.outcome === 'skipped') return !skipped.has(r.botId) && !!skipped.add(r.botId)
    if (r.outcome !== 'finished' && r.outcome !== 'failed') return false
    const count = (n.get(r.botId) ?? 0) + 1
    n.set(r.botId, count)
    return count <= RUNS_PER_BOT
  })
}

const EDITS: Record<PlazaEdit['op'], (s: Saved, e: any) => Saved> = {
  rename: (s, e) => rename(s, e.botId, e.nickname),
  addPlaza: (s, e) => addPlaza(s, e.name),
  renamePlaza: (s, e) => renamePlaza(s, e.plazaId, e.name),
  removePlaza: (s, e) => removePlaza(s, e.plazaId),
  assign: (s, e) => assign(s, e.botId, e.plazaId),
  toggleWear: (s, e) => toggleWear(s, e.botId, e.item),
  color: (s, e) => setColor(s, e.botId, e.color),
  seen: (s, e) => setSeen(s, e.botId, Number(e.at))
}

let stop = () => {}
export function deactivate(): void { stop() }

export default function activate(orca: OrcaWorkerApi, deps: WorkerDeps = realDeps()): void {
  const visible = new Map<string, number>() // panel id -> lease expiry
  let stopped = false
  let lastSig = ''
  let changed = true // whether the last refresh differed from the one before
  let timer: unknown
  let last: Pick<PlazaState, 'snapshot' | 'progress' | 'errors'> | null = null, lastSaved: Saved | null = null
  let pending: Record<string, ItemId[]> = {}
  let chain: Promise<unknown> = Promise.resolve()
  let slow: Slow | null = null, slowAt = 0
  let inFlight = 0, lastDone = -Infinity // refreshes (get or poll) running, and when the last one ended
  let nick = new Map<string, string>() // display names as of the last refresh
  let barSig = '', needy: Set<string> | null = null // bots waiting at the last look; null before the first
  // One writer at a time: polls and edits both read-modify-write storage.
  const locked = <T,>(fn: () => Promise<T>): Promise<T> => { const p = chain.then(fn); chain = p.catch(() => {}); return p }

  const loadSaved = async () => load(await orca.storage.get('saved'))
  const payload = (saved: Saved): PlazaState => {
    const newlyEarned = pending
    pending = {}
    return { ...last!, saved, newlyEarned, room: room.state(), guests: room.guests(), moves: room.moves() }
  }
  const room = party({ ...deps.lan, now: deps.now, setInterval: deps.setInterval, clearInterval: deps.clearInterval }, () => {
    if (visible.size && last && lastSaved && !stopped) orca.panels.post('plaza.changed', payload(lastSaved))
  }, moves => { if (visible.size && !stopped) orca.panels.post('room.moves', moves) })
  const share = (saved: Saved) => { lastSaved = saved; if (last) room.share(ownGuests(last.snapshot.bots, saved, room.alias)) }

  async function refresh(slowEvery: number): Promise<PlazaState> {
    let snapshot: Snapshot, errors: string[]
    try {
      const now = deps.now()
      if (!slow || now - slowAt >= slowEvery) { slow = await readSlow(orca, { runOrca: deps.runOrca }, slow?.found, slow?.done); slowAt = now }
      ;({ snapshot, errors } = await takeSnapshot(orca, now, { runOrca: deps.runOrca }, slow))
    } catch (e) {
      snapshot = last?.snapshot ?? { bots: [], interactions: [], runs: [], takenAt: deps.now() }
      errors = [`snapshot: ${e instanceof Error ? e.message : String(e)}`]
    }
    // Orca deletes inbox mail within hours, so history lives in our own storage.
    const interactions = merge(closeGone(rows<Interaction>(await orca.storage.get('interactions')), snapshot.interactions), snapshot.interactions).slice(0, KEEP)
    const runs = keepRuns(merge(rows<RunRecord>(await orca.storage.get('runs')), snapshot.runs))

    let saved = reconcile(await loadSaved(), snapshot.bots)
    const progress: PlazaState['progress'] = {}
    for (const b of snapshot.bots) {
      const r = evaluate(b.id, runs, interactions, deps.timeZone)
      progress[b.id] = r.progress
      const a = award(saved, b.id, r.earned)
      saved = a.saved
      if (a.newlyEarned.length) pending[b.id] = [...(pending[b.id] ?? []), ...a.newlyEarned]
    }
    const sig = JSON.stringify([snapshot.bots.map(b => [b.id, b.name, b.state, b.stateSince, b.last?.at, b.last?.ok, b.nextRunAt]), interactions.map(i => [i.id, i.endedAt]), runs.map(r => [r.id, r.outcome]), saved, errors])
    changed = sig !== lastSig
    if (changed && !stopped) {
      await orca.storage.set('interactions', interactions as never)
      await orca.storage.set('runs', runs as never)
      await orca.storage.set('saved', saved as never)
      lastSig = sig
    }
    last = { snapshot: { ...snapshot, interactions, runs }, progress, errors }
    nick = new Map(snapshot.bots.map(b => [b.id, displayName(saved, b)]))
    share(saved)
    attend()
    return payload(saved)
  }

  /** Bots that need the person, outside the panel: a count in the status bar, and a notification for each new
   *  one while no panel shows the park. The first look only records, so opening Orca doesn't notify old news. */
  const attend = () => {
    if (!slow || stopped) return
    const waiting = botsOf(slow).filter(b => b.state === 'needs-you'), who = waiting.map(b => nick.get(b.id) ?? b.name)
    const sig = who.join('\n')
    if (sig !== barSig) {
      barSig = sig
      const text = waiting.length === 1 ? '1 bot needs you' : `${waiting.length} bots need you`
      void orca.host.call('statusBar.update', waiting.length ? { id: BAR, text, tone: 'warning', tooltip: `Bitlings: ${who.join(', ')}`, visible: true } : { id: BAR, visible: false })
        .catch(e => orca.log(`status bar: ${e instanceof Error ? e.message : String(e)}`))
    }
    // Only a bot that wasn't already waiting notifies: a second chat of the same bot asking too adds nothing.
    waiting.forEach((b, i) => {
      if (needy && !needy.has(b.id) && !visible.size) void orca.host.call('notifications.show', { title: `${who[i]} needs you`, body: 'Open Bitlings to see who is waiting.' })
        .catch(e => orca.log(`notification: ${e instanceof Error ? e.message : String(e)}`))
    })
    needy = new Set(waiting.map(b => b.id))
  }

  /** One refresh at a time through the lock; counted so ticks and shows can skip instead of queueing. */
  const tracked = <T,>(fn: () => Promise<T>): Promise<T> => {
    inFlight++
    return locked(fn).finally(() => { inFlight--; lastDone = deps.now() })
  }
  const poll = () => {
    if (inFlight) return // Orca is slow: skip this tick rather than pile up refreshes
    return tracked(async () => {
      prune()
      const p = await refresh(visible.size ? SLOW_VISIBLE_MS : SLOW_HIDDEN_MS)
      if (stopped) return
      const news = Object.keys(p.newlyEarned).length > 0
      // Hidden polls only keep history and awards; the next get delivers newlyEarned.
      if (visible.size && (changed || news)) orca.panels.post('plaza.changed', p)
      else pending = p.newlyEarned
    }).catch(e => orca.log(`poll failed: ${e instanceof Error ? e.message : String(e)}`))
  }

  const prune = () => {
    const was = visible.size
    for (const [id, until] of visible) if (until <= deps.now()) visible.delete(id)
    if (was && !visible.size) reschedule()
  }
  const reschedule = () => {
    if (timer !== undefined) deps.clearInterval(timer)
    timer = deps.setInterval(poll, visible.size ? VISIBLE_MS : HIDDEN_MS)
  }
  reschedule()
  // Shown only once a bot needs you; the worker now runs from Orca's start, before any read.
  void orca.host.call('statusBar.update', { id: BAR, visible: false }).catch(() => {})
  // Live state between slow reads; the next poll publishes it, the status bar hears it now.
  const sub = orca.events.on('agent.status.changed', e => { if (slow && applyStatus(slow, e)) attend() })
  void poll() // the status bar runs the worker from Orca's start: read now, not a minute later
  stop = () => { if (timer !== undefined) deps.clearInterval(timer); timer = undefined; visible.clear(); stopped = true; sub.dispose(); room.stop() }

  orca.panels.handle('plaza.get', () => tracked(() => refresh(SLOW_VISIBLE_MS)))
  orca.panels.handle('plaza.visible', (input, ctx) => {
    const wasVisible = visible.size > 0
    if (input?.visible) visible.set(ctx.panel.id, deps.now() + LEASE_MS); else visible.delete(ctx.panel.id)
    if (wasVisible !== visible.size > 0) reschedule()
    if (input?.visible && !wasVisible && !inFlight && deps.now() - lastDone >= SHOW_SKIP_MS) void poll()
    return null
  })
  orca.panels.handle('plaza.edit', (input) => locked(async () => {
    const fn = Object.hasOwn(EDITS, input?.op) ? EDITS[input.op] : null
    if (!fn) throw Object.assign(new Error(`unknown edit op: ${String((input as any)?.op)}`), { code: 'invalid_params' })
    const saved = fn(await loadSaved(), input)
    await orca.storage.set('saved', saved as never)
    lastSig = '' // saved changed outside refresh
    share(saved)
    if (last) orca.panels.post('plaza.changed', payload(saved))
    return { saved }
  }))
  orca.panels.handle('plaza.openChat', async (input) => {
    // Panel input: only a bot Orca listed may reach the CLI.
    if (!last?.snapshot.bots.some(b => b.id === input?.botId)) throw Object.assign(new Error(`unknown bot: ${String(input?.botId)}`), { code: 'invalid_params' })
    await openChat(orca, input.botId, { runOrca: deps.runOrca }, typeof input.chatId === 'string' ? input.chatId : undefined)
    return null
  })
  orca.panels.handle('room.host', () => room.host())
  orca.panels.handle('room.join', input => room.join(String(input?.code ?? ''), String(input?.address ?? '')))
  orca.panels.handle('room.leave', () => room.leave())
  orca.panels.handle('room.move', input => {
    // Only bots Orca listed go out, under their alias; the message check in move() catches the rest.
    const known = new Set(last?.snapshot.bots.map(b => b.id)), pos: Record<string, [number, number]> = {}
    for (const [id, p] of Object.entries(input?.pos ?? {})) if (known.has(id) && Array.isArray(p)) pos[room.alias(id)] = [Math.round(p[0]), Math.round(p[1])]
    const me = input?.me ? { ...input.me, x: Math.round(input.me.x), y: Math.round(input.me.y) } : null
    room.move(pos, me)
    return null
  })
}
