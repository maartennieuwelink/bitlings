import { assert, test, mockHost, mountWorker } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import { readFileSync } from 'node:fs'
import { findBots, mapRunStatus, precheckNote, runOutcome, liveState, interactionsFrom, takeSnapshot, openChat, runOrca, isAllowed, cliPath, readSlow, applyStatus } from './adapter'

// Fixtures are real CLI / host payloads (redacted); see the Task 6 report for the two constructed rows.
const fx = (n: string): any => JSON.parse(readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url), 'utf8'))
const BOT = { reviewer: 'e7315865-6af7-47a3-b64b-df5b963de3c2', socials: 'e1afadad-16aa-4f53-b1aa-1c6017c90036', content: 'f032ebe1-679d-4203-aa26-16d7c5750c96' }
const WS = { reviewer: 'folder:7e827ad5-4fcc-485d-b718-8761950cf103', socials: 'folder:f09f885a-e5b0-4205-8e22-64e34b4b8b3c', content: 'folder:d1a2372d-0b08-43a0-af58-f240f018cd06' }
const NOW = Date.parse('2026-12-07T18:00:00Z')
const MIN = 60_000

function fakeOrca(over: Record<string, unknown> = {}) {
  const calls: string[][] = []
  const table: Record<string, unknown> = {
    'bot list': fx('bot-list'),
    'orchestration inbox': fx('inbox'),
    'automations runs': fx('runs'),
    'automations list': fx('automations-list'),
    [`bot chats ${BOT.reviewer}`]: fx('bot-chats-reviewer'),
    [`bot chats ${BOT.socials}`]: fx('bot-chats-socials'),
    [`bot chats ${BOT.content}`]: fx('bot-chats-content'),
    'bot chats open': { opened: true },
    ...over
  }
  const runOrca = async (args: string[]) => {
    calls.push(args)
    const key = args[0] === 'bot' && args[1] === 'chats' && args[2] !== 'open' ? `bot chats ${args[args.indexOf('--bot') + 1]}` : args.slice(0, args[2] === 'open' ? 3 : 2).join(' ')
    const v = table[key]
    if (v instanceof Error) throw v
    if (typeof v === 'function') return v(args)
    if (v === undefined) throw new Error(`unexpected orca ${args.join(' ')}`)
    return v
  }
  return { runOrca, calls }
}

async function api(results: Record<string, unknown> = {}) {
  let orca!: OrcaWorkerApi
  const host = mockHost({ capabilities: ['workspace:read', 'agent:read'], results: { 'workspace.list': fx('workspace-list'), 'agents.list': { agents: [] }, ...results } })
  const worker = await mountWorker({ default: (o: OrcaWorkerApi) => { orca = o } }, { host })
  return { orca, worker, host }
}

test('finds every bot from the sample', async () => {
  const { orca } = await api()
  const bots = await findBots(orca, fakeOrca())
  assert.deepEqual(bots.map(b => [b.id, b.name, b.workspaceId, b.paused]), [
    [BOT.socials, 'Socials', WS.socials, false],
    [BOT.content, 'Content', WS.content, false],
    [BOT.reviewer, 'Reviewer', WS.reviewer, false]
  ])
})

test("bots on a paired server or computer are left out (remote hosts are out of scope)", async () => {
  const { orca } = await api()
  const list = fx('bot-list')
  list.bots.push({ ...list.bots[0], id: 'remote-1', server: { name: 'studio', on: 'studio' } }, { ...list.bots[0], id: 'remote-2', client: { name: 'laptop' } })
  const bots = await findBots(orca, fakeOrca({ 'bot list': list }))
  assert.deepEqual(bots.map(b => b.id), [BOT.socials, BOT.content, BOT.reviewer])
})

test('a status event for a non-chat pane finds its bot by workspace; one for no bot is ignored', async () => {
  const { orca } = await api()
  const slow = await readSlow(orca, fakeOrca())
  const ev = { workspaceId: 'x', workspaceListId: WS.socials, paneKey: 'term-1', state: 'blocked' as const, receivedAt: 5 }
  assert.equal(applyStatus(slow, ev), true)
  assert.deepEqual(liveState([...slow.agents.get(BOT.socials)!.values()], false), { state: 'needs-you', since: 5 })
  assert.equal(applyStatus(slow, { ...ev, workspaceListId: 'elsewhere', workspaceId: null }), false)
})

test('maps every observed run status', () => {
  const want: Record<string, string> = {
    completed: 'finished', dispatch_failed: 'failed',
    skipped_precheck: 'skipped', skipped_missed: 'skipped', skipped_unavailable: 'skipped', skipped_needs_interactive_auth: 'skipped',
    pending: 'other', dispatching: 'other', dispatched: 'other'
  }
  for (const [s, o] of Object.entries(want)) assert.equal(mapRunStatus(s), o, s)
})

test('unknown status → other', () => {
  assert.equal(mapRunStatus('exploded'), 'other')
  assert.equal(mapRunStatus(''), 'other')
})

test('a run is attributed to the bot whose folder its workspace points at; runs in non-bot workspaces are dropped', async () => {
  const { orca } = await api()
  const { snapshot } = await takeSnapshot(orca, NOW, fakeOrca())
  assert.deepEqual(snapshot.runs.map(r => [r.id, r.botId, r.outcome]), [
    ['abc4c0d0-9470-4bdc-b4ed-3c8931814a71', BOT.reviewer, 'finished'],
    ['baa031ad-00bb-4e18-999a-00903cfba0be', BOT.socials, 'finished'],
    ['c8af27ee-4ef5-411d-9910-02e4ac686568', BOT.content, 'skipped']
  ])
  // completed runs have no reliable end in Orca (usage.collectedAt lags by up to hours) → null, never a false >1 h run
  assert.deepEqual(snapshot.runs.slice(0, 2).map(r => [r.startedAt, r.endedAt]), [[1796659252952, null], [1796654812589, null]])
  assert.deepEqual([snapshot.runs[2].startedAt, snapshot.runs[2].endedAt], [1796662907489, 1796662907519])
})

test('runs are paged with the cursor and capped at the 500 most recent', async () => {
  const { orca } = await api()
  let page = 0
  const runs = (args: string[]) => {
    assert.equal(args.includes('--cursor'), page > 0)
    page++
    return { runs: Array.from({ length: 100 }, (_, i) => ({ ...fx('runs').runs[0], id: `r${page}-${i}` })), nextCursor: `c${page}` }
  }
  const { snapshot } = await takeSnapshot(orca, NOW, fakeOrca({ 'automations runs': runs }))
  assert.equal(page, 5)
  assert.equal(snapshot.runs.length, 500)
})

test('blocked/waiting → needs-you, working → working, nothing → idle', () => {
  const a = (state: string, at = 1) => ({ state, stateStartedAt: at })
  assert.deepEqual(liveState([], false), { state: 'idle', since: 0 })
  assert.deepEqual(liveState([a('done', 5)], false), { state: 'idle', since: 5 })
  assert.deepEqual(liveState([a('blocked', 7)], false), { state: 'needs-you', since: 7 })
  assert.deepEqual(liveState([a('waiting', 8)], false), { state: 'needs-you', since: 8 })
  assert.deepEqual(liveState([a('working', 9), a('done', 3)], false), { state: 'working', since: 9 })
  assert.deepEqual(liveState([a('working', 9), a('blocked', 4)], false).state, 'needs-you')
  assert.deepEqual(liveState([a('working', 9)], true).state, 'paused')
})

test('snapshot reads live state per bot workspace and the paused flag from bot list', async () => {
  const agents = ({ workspaceId }: { workspaceId: string }) => ({
    agents: workspaceId === WS.reviewer ? [{ terminalId: null, title: null, agent: 'claude', state: 'working', stateStartedAt: 1796659908188, sessionId: 'x', task: null }] : []
  })
  const { orca, host } = await api({ 'agents.list': agents })
  const list = fx('bot-list')
  list.bots[1].paused = true
  const { snapshot, errors } = await takeSnapshot(orca, NOW, fakeOrca({ 'bot list': list }))
  assert.deepEqual(errors, [])
  const by = Object.fromEntries(snapshot.bots.map(b => [b.id, b]))
  assert.deepEqual([by[BOT.reviewer].state, by[BOT.reviewer].stateSince], ['working', 1796659908188])
  assert.equal(by[BOT.content].state, 'paused')
  assert.equal(by[BOT.socials].state, 'idle')
  assert.equal(snapshot.takenAt, NOW)
  assert.deepEqual(host.callsOf('agents.list').map((p: any) => p.workspaceId).sort(), Object.values(WS).sort())
})

test('bot-to-bot sample message → one Interaction with correct from/to', async () => {
  const { orca } = await api()
  const { snapshot } = await takeSnapshot(orca, NOW, fakeOrca())
  assert.deepEqual(snapshot.interactions, [{
    id: 'msg_b2b_request', fromBotId: BOT.socials, toBotId: BOT.content,
    startedAt: Date.parse('2026-12-07T10:00:00Z'), endedAt: Date.parse('2026-12-07T10:03:00Z')
  }])
})

test('an unanswered message ends 10 min after it was sent, or is still open when recent', () => {
  const req = fx('inbox').messages.find((m: any) => m.id === 'msg_b2b_request')
  const chats = new Map([['caedc35c-5646-4d2a-b3c9-542bacf2d862', BOT.socials], ['3330490c-cf0a-4ffe-b210-9fd68638920a', BOT.content]])
  const t = Date.parse(req.created_at)
  assert.equal(interactionsFrom([req], chats, new Map(), t + 60 * MIN)[0].endedAt, t + 10 * MIN)
  assert.equal(interactionsFrom([req], chats, new Map(), t + 2 * MIN)[0].endedAt, null)
})

test('a reply whose request has left the inbox starts no interaction', () => {
  const ans = fx('inbox').messages.find((m: any) => m.id === 'msg_b2b_answer')
  const chats = new Map([['caedc35c-5646-4d2a-b3c9-542bacf2d862', BOT.socials], ['3330490c-cf0a-4ffe-b210-9fd68638920a', BOT.content]])
  assert.deepEqual(interactionsFrom([ans], chats, new Map(), NOW), [])
})

test('sender falls back to payload.botRequest.from; unknown or same-bot ends are dropped', () => {
  const req = fx('inbox').messages.find((m: any) => m.id === 'msg_b2b_request')
  const content = new Map([['3330490c-cf0a-4ffe-b210-9fd68638920a', BOT.content]])
  const names = new Map([['Socials', BOT.socials], ['Content', BOT.content]])
  assert.equal(interactionsFrom([req], content, names, NOW)[0].fromBotId, BOT.socials)
  assert.deepEqual(interactionsFrom([req], content, new Map(), NOW), [])
  const self = { ...req, payload: JSON.stringify({ botRequest: { from: 'Content' } }) }
  assert.deepEqual(interactionsFrom([self], content, names, NOW), [])
  assert.deepEqual(interactionsFrom([{ ...req, payload: '{not json' }], content, new Map(), NOW), [])
})

test('one failing source leaves that part empty and records the error', async () => {
  const { orca } = await api()
  const { snapshot, errors } = await takeSnapshot(orca, NOW, fakeOrca({ 'orchestration inbox': new Error('timed out') }))
  assert.equal(snapshot.bots.length, 3)
  assert.equal(snapshot.runs.length, 3)
  assert.deepEqual(snapshot.interactions, [])
  assert.equal(errors.length, 1)
  assert.match(errors[0], /inbox.*timed out/)
})

test('a failing host call does not fail the snapshot', async () => {
  const { orca } = await api({ 'agents.list': () => { throw new Error('nope') } })
  const { snapshot, errors } = await takeSnapshot(orca, NOW, fakeOrca())
  assert.deepEqual(snapshot.bots.map(b => b.state), ['idle', 'idle', 'idle'])
  assert.equal(errors.length, 3)
})

test("openChat opens the bot's Home chat", async () => {
  const { orca } = await api()
  const fake = fakeOrca()
  await openChat(orca, BOT.reviewer, fake)
  assert.deepEqual(fake.calls.at(-1), ['bot', 'chats', 'open', '9c4317a7-ae7e-4771-83e2-5ec08efda87e', '--bot', BOT.reviewer, '--focus'])
})

test("openChat opens a failed run's chat, but only one of that bot's chats", async () => {
  const { orca } = await api()
  const fake = fakeOrca()
  await openChat(orca, BOT.reviewer, fake, '3f82ca27-955a-4c6f-a25f-17aec64b7ec2')
  assert.deepEqual(fake.calls.at(-1), ['bot', 'chats', 'open', '3f82ca27-955a-4c6f-a25f-17aec64b7ec2', '--bot', BOT.reviewer, '--focus'])
  const n = fake.calls.length
  await assert.rejects(openChat(orca, BOT.socials, fake, '3f82ca27-955a-4c6f-a25f-17aec64b7ec2'), /no chat/)
  assert.equal(fake.calls.filter(c => c[2] === 'open').length, 1, `opened nothing after call ${n}`)
})

test("a failed outcome names the chat it ran in: a run's chat, or a live event's", async () => {
  const { orca } = await api()
  const runs = fx('runs')
  runs.runs[0] = { ...runs.runs[0], status: 'dispatch_failed', startedAt: NOW - 10 * MIN }
  const slow = await readSlow(orca, fakeOrca({ 'automations runs': runs }))
  const last = async () => (await takeSnapshot(orca, NOW, fakeOrca(), slow)).snapshot.bots.find(b => b.id === BOT.reviewer)!.last
  assert.deepEqual(await last(), { at: NOW - 10 * MIN, ok: false, chatId: '3f82ca27-955a-4c6f-a25f-17aec64b7ec2' })
  applyStatus(slow, { workspaceId: null, paneKey: 'structured-agent-session-5aacb16b-6f4c-4b8d-8af2-1244ea8ccdcf:tab', state: 'done', receivedAt: NOW, mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: NOW - MIN } })
  assert.deepEqual(await last(), { at: NOW - MIN, ok: false, chatId: '5aacb16b-6f4c-4b8d-8af2-1244ea8ccdcf' })
})

test('adapter never calls a write or send API', async () => {
  const { orca, worker, host } = await api()
  const fake = fakeOrca()
  await takeSnapshot(orca, NOW, fake)
  await openChat(orca, BOT.socials, fake)
  assert.deepEqual(worker.refusals, [])
  assert.deepEqual([...new Set(host.calls.map(c => c.method))].sort(), ['agents.list', 'workspace.list'])
  for (const m of ['terminal.sendText', 'agent.launch', 'automation.create', 'automation.update', 'automation.delete']) assert.equal(host.callsOf(m).length, 0, m)
  for (const args of fake.calls) assert.ok(isAllowed(args), args.join(' '))
})

test('runOrca refuses any subcommand outside the read-only allowlist', async () => {
  for (const args of [['bot', 'reply', 'x'], ['orchestration', 'send', '--to', 'bot:x'], ['automations', 'run'], ['bot', 'chats', 'close', 'x'], ['terminal', 'send'], []]) {
    assert.equal(isAllowed(args), false, args.join(' '))
    await assert.rejects(runOrca(args), /not allowed/)
  }
  assert.ok(isAllowed(['bot', 'chats', '--bot', 'x', '--all']))
  assert.ok(isAllowed(['bot', 'chats', 'open', 'id', '--bot', 'x']))
})

test('runOrca rejects any argument a shell could read as more than one word', async () => {
  for (const bad of ['x & calc', 'a b', 'x"y', "x'y", 'x|y', 'x;y', '%PATH%', '']) await assert.rejects(runOrca(['bot', 'chats', '--bot', bad]), /unsafe argument/)
})

test('the CLI is ORCA_CLI_COMMAND unless that names the Orca app itself, then the bundled CLI', () => {
  const winExe = 'C:\\Orca\\Orca.exe', winCli = 'C:\\Orca\\resources\\bin\\orca.exe'
  const win = (env: object) => cliPath(env, winExe, 'win32', p => p === winCli)
  assert.equal(win({ ORCA_CLI_COMMAND: winCli }), winCli)
  assert.equal(win({ ORCA_CLI_COMMAND: 'c:\\orca\\ORCA.EXE' }), winCli)
  assert.equal(win({}), winCli)
  assert.equal(cliPath({}, winExe, 'win32', () => false), 'orca')
  const macExe = '/Applications/Orca.app/Contents/MacOS/Orca'
  assert.equal(cliPath({ ORCA_CLI_COMMAND: macExe }, macExe, 'darwin', p => p === '/Applications/Orca.app/Contents/Resources/bin/orca'), '/Applications/Orca.app/Contents/Resources/bin/orca')
  assert.equal(cliPath({}, '/usr/bin/node', 'linux', () => false), 'orca')
})

test('on macOS the CLI is found from the Orca Helper the plugin host runs as, without ORCA_CLI_COMMAND or orca on PATH', () => {
  // Orca 1.4.301 runs workers in the helper app inside Orca.app and no longer sets ORCA_CLI_COMMAND.
  const helper = '/Applications/Orca.app/Contents/Frameworks/Orca Helper.app/Contents/MacOS/Orca Helper'
  const cli = '/Applications/Orca.app/Contents/Resources/bin/orca'
  assert.equal(cliPath({}, helper, 'darwin', p => p === cli), cli)
})

test('a precheck that timed out or crashed is a failed run; exit 1 is a normal skip', () => {
  const pre = (r: object) => ({ status: 'skipped_precheck', precheckResult: { exitCode: 1, timedOut: false, error: null, ...r } })
  assert.equal(runOutcome(pre({})), 'skipped')
  assert.equal(runOutcome(pre({ timedOut: true })), 'failed')
  assert.equal(runOutcome(pre({ error: 'spawn ENOENT' })), 'failed')
  assert.equal(runOutcome({ status: 'precheck_failed' }), 'failed')
  assert.equal(runOutcome({ status: 'completed' }), 'finished')
})

test('a run keeps its estimated cost when Orca knows it', async () => {
  const { orca } = await api()
  const runs = fx('runs')
  runs.runs[0].usage = { status: 'known', estimatedCostUsd: 0.25 }
  runs.runs[1].usage = { status: 'unavailable', estimatedCostUsd: null }
  const { snapshot } = await takeSnapshot(orca, NOW, fakeOrca({ 'automations runs': runs }))
  assert.equal(snapshot.runs[0].costUsd, 0.25)
  assert.equal(snapshot.runs[1].costUsd, undefined)
})

test("a bot's last outcome: the latest of a live done event and a failed run", async () => {
  const { orca } = await api()
  const runs = fx('runs')
  runs.runs[1] = { ...runs.runs[1], status: 'dispatch_failed', startedAt: NOW - 10 * MIN }
  const slow = await readSlow(orca, fakeOrca({ 'automations runs': runs }))
  const done = (ws: string, outcome: 'success' | 'failure' | 'cancellation', at: number) =>
    applyStatus(slow, { workspaceId: ws, workspaceListId: ws, paneKey: 'term-1', state: 'done', receivedAt: at + 5, mainAgent: { state: 'done', outcome, stateStartedAt: at } })
  done(WS.reviewer, 'success', NOW - 2 * MIN)
  done(WS.reviewer, 'cancellation', NOW - MIN) // neither success nor failure: ignored
  done(WS.socials, 'success', NOW - 20 * MIN) // older than its failed run
  const last = async () => Object.fromEntries((await takeSnapshot(orca, NOW, fakeOrca(), slow)).snapshot.bots.map(b => [b.id, b.last]))
  let l = await last()
  assert.deepEqual(l[BOT.reviewer], { at: NOW - 2 * MIN, ok: true })
  assert.deepEqual(l[BOT.socials], { at: NOW - 10 * MIN, ok: false, chatId: '765e0d2d-5cf1-432d-8a10-fd5554c08843' })
  assert.equal(l[BOT.content], null)
  done(WS.socials, 'success', NOW - MIN)
  l = await last()
  assert.deepEqual(l[BOT.socials], { at: NOW - MIN, ok: true })
  // A fresh slow read keeps the live outcomes it is handed.
  const again = await readSlow(orca, fakeOrca(), slow.found, slow.done)
  assert.deepEqual(again.done.get(BOT.reviewer), { at: NOW - 2 * MIN, ok: true })
})

test("a skipped run's note is the precheck's last printed line, cut to 120 characters", () => {
  assert.equal(precheckNote('checking...\nprecheck: no new PRs\n\n'), 'precheck: no new PRs')
  assert.equal(precheckNote('\x1b[32mprecheck: all clear\x1b[0m\n'), 'precheck: all clear')
  assert.equal(precheckNote(''), '')
  assert.equal(precheckNote(null), '')
  assert.equal(precheckNote('x'.repeat(200)).length, 120)
})

test("a bot's next run is its soonest enabled automation's", async () => {
  const { orca } = await api()
  const autos = fx('automations-list')
  const mine = autos.automations.filter((a: any) => a.bot?.botId === BOT.reviewer)
  autos.automations.push({ ...mine[0], id: 'later', nextRunAt: NOW + 3 * MIN }, { ...mine[0], id: 'sooner', nextRunAt: NOW + MIN }, { ...mine[0], id: 'off', enabled: false, nextRunAt: NOW })
  const bots = await findBots(orca, fakeOrca({ 'automations list': autos }))
  assert.equal(bots.find(b => b.id === BOT.reviewer)!.nextRunAt, NOW + MIN)
  assert.equal(bots.find(b => b.id === BOT.socials)!.nextRunAt, null)
})
