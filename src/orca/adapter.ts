// The only code that knows about Orca: turns Orca data into the core's Snapshot. Read-only.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { posix, win32 } from 'node:path'
import type { PluginEvents } from 'orca'
import type { OrcaWorkerApi } from 'orca/worker'
import type { Bot, BotState, Interaction, Outcome, RunOutcome, RunRecord, Snapshot } from '../core/model'

export type Deps = { runOrca: (args: string[]) => Promise<unknown> }
export type FoundBot = { id: string; name: string; paused: boolean; workspaceId: string | null; nextRunAt: number | null }

const READ_ONLY = new Set(['bot list', 'bot chats', 'orchestration inbox', 'automations runs', 'automations list'])
/** An unanswered bot-to-bot message counts as a chat for this long. */
export const STALE_MS = 10 * 60_000
const MAX_RUNS = 500
const SAFE_ARG = /^[A-Za-z0-9._:=\/+-]+$/

/** Only the read-only subcommands, plus `bot chats open` (opens a tab, sends nothing). */
export function isAllowed(args: string[]): boolean {
  if (!READ_ONLY.has(args.slice(0, 2).join(' '))) return false
  return !(args[0] === 'bot' && args[1] === 'chats' && args[2] !== undefined && args[2] !== 'open' && !args[2].startsWith('--'))
}

/**
 * The CLI to run. The plugin host is the Orca app (on macOS, since Orca 1.4.301, its Orca Helper) in Node mode, and on Windows its
 * ORCA_CLI_COMMAND (or a bare `orca` found in its cwd) can be that app, which reads `bot` as a script path.
 * So: ORCA_CLI_COMMAND unless it is the app, else the CLI bundled with the app, else `orca` on PATH.
 */
export function cliPath(env = process.env, exe = process.execPath, platform = process.platform, exists = existsSync): string {
  const win = platform === 'win32'
  const same = (a: string, b: string) => win ? a.toLowerCase() === b.toLowerCase() : a === b
  const set = env.ORCA_CLI_COMMAND
  if (set && !same(set, exe)) return set
  const { dirname, join } = win ? win32 : posix
  // macOS: the host may be Orca.app's own binary or the Orca Helper.app inside it; the CLI is in the outer app.
  const app = /^(.*?\.app)\/Contents\//.exec(exe)?.[1]
  const bundled = platform === 'darwin'
    ? join(app ?? join(dirname(exe), '..', '..'), 'Contents', 'Resources', 'bin', 'orca')
    : join(dirname(exe), 'resources', 'bin', win ? 'orca.exe' : 'orca')
  return exists(bundled) ? bundled : 'orca'
}

/** Runs the `orca` CLI with --json and returns its `result`; throws on a disallowed subcommand or ok:false. */
export function runOrca(args: string[]): Promise<unknown> {
  if (!isAllowed(args)) return Promise.reject(new Error(`orca ${args.join(' ')}: not allowed`))
  // Windows runs this through cmd.exe, which would parse `&`, quotes, spaces etc.; ids, cursors and flags never need them.
  const bad = args.find(a => !SAFE_ARG.test(a))
  if (bad !== undefined) return Promise.reject(new Error(`orca ${args[0]} ${args[1]}: unsafe argument ${JSON.stringify(bad)}`))
  const bin = cliPath()
  return new Promise((resolve, reject) => {
    // Windows installs `orca` as a .cmd launcher, which only a shell finds; SAFE_ARG above keeps cmd.exe from reading args as commands.
    // cmd.exe splits an unquoted path at its spaces (C:\Program Files\...).
    execFile(process.platform === 'win32' && bin.includes(' ') ? `"${bin}"` : bin, [...args, '--json'], { timeout: 10_000, maxBuffer: 64 * 1024 * 1024, shell: process.platform === 'win32' }, (err, stdout) => {
      let out: any
      try { out = JSON.parse(stdout) } catch { return reject(err ?? new Error(`orca ${args[0]} ${args[1]}: bad JSON`)) }
      if (out?.ok === false) return reject(new Error(`orca ${args[0]} ${args[1]}: ${out.error?.message ?? JSON.stringify(out.error)}`))
      if (err) return reject(err)
      resolve(out?.result)
    })
  })
}

/** The last line a precheck printed, cut to fit the card. */
export function precheckNote(stdout: unknown): string {
  // Strip terminal colour codes: a coloured precheck would show them as garbage on the card.
  const line = typeof stdout === 'string' ? stdout.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').split('\n').map(l => l.trim()).filter(Boolean).at(-1) ?? '' : ''
  return line.length > 120 ? line.slice(0, 119) + '…' : line
}

export function mapRunStatus(status: string): RunOutcome {
  if (status === 'completed') return 'finished'
  if (status.endsWith('_failed')) return 'failed'
  if (status.startsWith('skipped_')) return 'skipped'
  return 'other'
}

/** A run row → outcome: a precheck that timed out or couldn't start failed; its exit code 1 is the normal "nothing to do". */
export function runOutcome(r: any): RunOutcome {
  const o = mapRunStatus(String(r?.status ?? ''))
  return o === 'skipped' && r.status === 'skipped_precheck' && (r.precheckResult?.timedOut || r.precheckResult?.error) ? 'failed' : o
}

/** Orca agent states of one bot's chats → BotState. Paused wins, then needs-you, then working. */
export function liveState(agents: { state: string; stateStartedAt: number }[], paused: boolean): { state: BotState; since: number } {
  const latest = (xs: { stateStartedAt: number }[]) => Math.max(0, ...xs.map(a => a.stateStartedAt))
  if (paused) return { state: 'paused', since: 0 }
  const needs = agents.filter(a => a.state === 'blocked' || a.state === 'waiting')
  if (needs.length) return { state: 'needs-you', since: latest(needs) }
  const working = agents.filter(a => a.state === 'working')
  if (working.length) return { state: 'working', since: latest(working) }
  return { state: 'idle', since: latest(agents) }
}

const chatId = (handle: unknown) => typeof handle === 'string' && handle.startsWith('orca_session_id:') ? handle.slice('orca_session_id:'.length) : null
const botRequestFrom = (payload: unknown): string | null => {
  try { return JSON.parse(String(payload)).botRequest.from ?? null } catch { return null }
}

/** Inbox messages → bot-to-bot Interactions. A reply (any thread_id) only ends its thread's interaction, never starts one. */
export function interactionsFrom(messages: any[], chatToBot: Map<string, string>, nameToBot: Map<string, string>, now: number): Interaction[] {
  const out: Interaction[] = []
  for (const m of messages) {
    if (m.thread_id) continue
    const from = chatToBot.get(chatId(m.from_handle) ?? '') ?? nameToBot.get(botRequestFrom(m.payload) ?? '')
    const to = chatToBot.get(chatId(m.to_handle) ?? '')
    if (!from || !to || from === to) continue
    const startedAt = Date.parse(m.created_at)
    const replies = messages.filter(r => r.thread_id === m.id).map(r => Date.parse(r.created_at))
    const endedAt = replies.length ? Math.min(...replies) : now - startedAt > STALE_MS ? startedAt + STALE_MS : null
    out.push({ id: m.id, fromBotId: from, toBotId: to, startedAt, endedAt })
  }
  return out
}

/** Registered bots (`orca bot list`), each with its folder workspace: from bot automations, else the folder workspace named after it. */
export async function findBots(orca: OrcaWorkerApi, deps: Deps = { runOrca }, errors: string[] = []): Promise<FoundBot[]> {
  const [list, workspaces, autos] = await Promise.all([
    deps.runOrca(['bot', 'list']) as Promise<any>,
    attempt(errors, 'workspace.list', () => orca.host.call('workspace.list'), { workspaces: [] } as any),
    attempt(errors, 'automations list', () => deps.runOrca(['automations', 'list']) as Promise<any>, { automations: [] })
  ])
  // Rows from paired servers carry `server` (seen in Orca's source), paired computers' rows presumably `client`: other hosts are out of scope.
  return (list?.bots ?? []).filter((b: any) => !b.server && !b.client).map((b: any) => {
    const mine = (autos?.automations ?? []).filter((a: any) => a.bot?.botId === b.id)
    const auto = mine.find((a: any) => a.workspaceId)
    const next = mine.filter((a: any) => a.enabled !== false && typeof a.nextRunAt === 'number').map((a: any) => a.nextRunAt as number)
    // shortcut: name match can miss a bot renamed after its folder was made; read bot.json ids if that shows up
    const ws = workspaces.workspaces.find((w: any) => w.kind === 'folder' && w.name === b.name)
    return { id: b.id, name: b.name, paused: b.paused === true, workspaceId: auto?.workspaceId ?? ws?.id ?? null, nextRunAt: next.length ? Math.min(...next) : null }
  })
}

/** The costly reads, refreshed rarely and cached by the worker. `agents` holds each bot's chats' live
 *  states: from `agents.list` at read time, then kept current by `agent.status.changed` (applyStatus). */
/** done: each bot's latest success or failure from `agent.status.changed`; only events tell outcomes, so it's carried from read to read. */
export type Slow = { found: FoundBot[]; chatToBot: Map<string, string>; runs: RunRecord[]; agents: Map<string, Map<string, Agent>>; errors: string[]; done: Map<string, Outcome> }
type Agent = { state: string; stateStartedAt: number }

/** Bot list, bot chats, runs and agents. A failed `bot list` falls back to `lastBots`. */
export async function readSlow(orca: OrcaWorkerApi, deps: Deps = { runOrca }, lastBots: FoundBot[] = [], done = new Map<string, Outcome>()): Promise<Slow> {
  const errors: string[] = []
  const [found, rawRuns] = await Promise.all([
    attempt(errors, 'bot list', () => findBots(orca, deps, errors), lastBots),
    attempt(errors, 'automations runs', () => recentRuns(deps), [])
  ])
  const wsToBot = new Map(found.filter(b => b.workspaceId).map(b => [b.workspaceId!, b.id]))
  const [agentLists, chats] = await Promise.all([
    Promise.all(found.map(b => b.workspaceId ? attempt(errors, `agents.list ${b.name}`, async () => (await orca.host.call('agents.list', { workspaceId: b.workspaceId! })).agents, []) : [])),
    Promise.all(found.map(b => attempt(errors, `bot chats ${b.name}`, () => deps.runOrca(['bot', 'chats', '--bot', b.id, '--all']) as Promise<any>, { chats: [] })))
  ])
  const agents = new Map(found.map((b, i) => [b.id, new Map(agentLists[i].map((a, j) => [a.sessionId ?? `row:${j}`, a] as [string, Agent]))]))
  const chatToBot = new Map<string, string>(found.flatMap((b, i) => (chats[i]?.chats ?? []).map((c: any) => [c.id, b.id] as [string, string])))
  const runs: RunRecord[] = rawRuns.flatMap((r: any) => {
    const botId = wsToBot.get(r.workspaceId)
    if (!botId) return []
    const outcome = runOutcome(r)
    // Orca records no run end time; only a skipped run's precheck end is exact. Chats outlive their run, so no other source is.
    const endedAt = outcome === 'skipped' ? r.precheckResult?.completedAt ?? null : null
    const cost = r.usage?.estimatedCostUsd
    const note = outcome === 'skipped' ? precheckNote(r.precheckResult?.stdout) : ''
    return [{ id: r.id, botId, outcome, startedAt: r.startedAt ?? r.createdAt, endedAt, ...(typeof cost === 'number' ? { costUsd: cost } : {}), ...(typeof r.chatSessionId === 'string' ? { chatId: r.chatSessionId } : {}), ...(note ? { note } : {}) }]
  })
  return { found, chatToBot, runs, agents, errors, done }
}

/** Records one `agent.status.changed` on the bot whose chat (from `paneKey`) or workspace it names; false when it is no bot's. */
export function applyStatus(slow: Slow, e: PluginEvents['agent.status.changed']): boolean {
  const chat = /^structured-agent-session-([^:]+)/.exec(e.paneKey)?.[1]
  const ws = e.workspaceListId ?? e.workspaceId
  const chatBot = chat ? slow.chatToBot.get(chat) : undefined
  const botId = chatBot || slow.found.find(b => b.workspaceId && b.workspaceId === ws)?.id
  if (!botId) return false
  // Keyed like agents.list rows (by session) so an event replaces the row it updates.
  const state = e.mainAgent?.state ?? e.state, at = e.mainAgent?.stateStartedAt ?? e.receivedAt
  slow.agents.get(botId)?.set(e.sessionId ?? e.paneKey, { state, stateStartedAt: at })
  const outcome = e.mainAgent?.outcome
  if (state === 'done' && (outcome === 'success' || outcome === 'failure') && at > (slow.done.get(botId)?.at ?? -Infinity)) slow.done.set(botId, { at, ok: outcome === 'success', ...(chatBot ? { chatId: chat! } : {}) })
  return true
}

/** The cheap part, read every poll: the inbox. `slow` is read fresh when not given. */
export async function takeSnapshot(orca: OrcaWorkerApi, now: number, deps: Deps = { runOrca }, slow?: Slow): Promise<{ snapshot: Snapshot; errors: string[]; slow: Slow }> {
  slow ??= await readSlow(orca, deps)
  const errors = [...slow.errors]
  const inbox = await attempt(errors, 'orchestration inbox', () => deps.runOrca(['orchestration', 'inbox', '--full']) as Promise<any>, { messages: [] })
  const bots = botsOf(slow)
  const nameToBot = new Map(slow.found.map(b => [b.name, b.id]))
  const interactions = interactionsFrom(inbox?.messages ?? [], slow.chatToBot, nameToBot, now)
  return { snapshot: { bots, interactions, runs: slow.runs, takenAt: now }, errors, slow }
}

/** Each bot as `slow` knows it now; no Orca calls. */
export function botsOf(slow: Slow): Bot[] {
  return slow.found.map((b): Bot => {
    const { state, since } = liveState([...(slow.agents.get(b.id)?.values() ?? [])], b.paused)
    return { id: b.id, name: b.name, state, stateSince: since, last: lastOutcome(slow.done.get(b.id), slow.runs.filter(r => r.botId === b.id)), nextRunAt: b.nextRunAt }
  })
}

/** The newer of a live outcome and the latest failed run (by its start: Orca has no reliable end). */
function lastOutcome(live: Outcome | undefined, runs: RunRecord[]): Outcome | null {
  const failed = runs.filter(r => r.outcome === 'failed').reduce<RunRecord | null>((a, r) => a && a.startedAt >= r.startedAt ? a : r, null)
  if (live && live.at >= (failed?.startedAt ?? -Infinity)) return live
  return failed ? { at: failed.startedAt, ok: false, ...(failed.chatId ? { chatId: failed.chatId } : {}) } : null
}

/** Opens one of the bot's chats in Orca (its Home chat unless `chatId` names another), the only outward action. */
export async function openChat(orca: OrcaWorkerApi, botId: string, deps: Deps = { runOrca }, chatId?: string): Promise<void> {
  const { chats } = await deps.runOrca(['bot', 'chats', '--bot', botId, ...(chatId ? ['--all'] : [])]) as any
  // Panel input: only a chat Orca lists for this bot may be opened.
  const chat = chatId ? chats?.find((c: any) => c.id === chatId) : chats?.find((c: any) => c.home && !c.closed)
  if (!chat) throw new Error(chatId ? `bot ${botId} has no chat ${chatId}` : `bot ${botId} has no open Home chat`)
  await deps.runOrca(['bot', 'chats', 'open', chat.id, '--bot', botId, '--focus'])
}

async function recentRuns(deps: Deps): Promise<any[]> {
  const runs: any[] = []
  let cursor: string | null = null
  do {
    const page = await deps.runOrca(['automations', 'runs', '--limit', '100', ...(cursor ? ['--cursor', cursor] : [])]) as any
    runs.push(...(page?.runs ?? []))
    cursor = page?.nextCursor ?? null
  } while (cursor && runs.length < MAX_RUNS)
  return runs.slice(0, MAX_RUNS)
}

async function attempt<T>(errors: string[], label: string, fn: () => Promise<T>, fallback: T): Promise<T> {
  try { return await fn() } catch (e) { errors.push(`${label}: ${e instanceof Error ? e.message : String(e)}`); return fallback }
}
