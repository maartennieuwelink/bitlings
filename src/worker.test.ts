import { assert, test, mockHost, mountWorker } from 'orca/testing'
import { readFileSync } from 'node:fs'
import activate, { deactivate } from './worker'

const fx = (n: string): any => JSON.parse(readFileSync(new URL(`./orca/fixtures/${n}.json`, import.meta.url), 'utf8'))
const NOW = Date.parse('2026-12-07T18:00:00Z')
const REVIEWER = 'e7315865-6af7-47a3-b64b-df5b963de3c2'

function setup(opts: { storage?: Record<string, any>; inbox?: any } = {}) {
  const state = { clock: NOW, inbox: opts.inbox ?? { messages: [] } as any, botList: fx('bot-list') as any, runs: [] as any[], calls: {} as Record<string, number>, hold: null as Promise<void> | null }
  const count = (key: string) => state.calls[key] ?? 0
  const runOrca = async (args: string[]) => {
    const key = args.slice(0, 2).join(' ')
    state.calls[key] = count(key) + 1
    if (key === 'bot list') { if (state.botList instanceof Error) throw state.botList; return state.botList }
    if (key === 'orchestration inbox') { if (state.hold) await state.hold; return state.inbox }
    if (key === 'automations runs') return { runs: state.runs }
    if (key === 'automations list') return fx('automations-list')
    if (key === 'bot chats') {
      const bot = args[args.indexOf('--bot') + 1]
      return { chats: fx('bot-chats-' + (({ [REVIEWER]: 'reviewer', 'e1afadad-16aa-4f53-b1aa-1c6017c90036': 'socials' } as any)[bot] ?? 'content')).chats }
    }
    throw new Error('unexpected ' + args.join(' '))
  }
  const timers: { fn: () => void; ms: number }[] = []
  const lan = { handlers: null as any, sent: [] as any[] }
  const fakeRoom = { id: 'me', port: 4817, send: (b: unknown) => { lan.sent.push(b) }, close: () => {} }
  const deps = {
    runOrca, now: () => state.clock, timeZone: 'UTC',
    lan: { host: (async (_c: string, h: any) => { lan.handlers = h; return fakeRoom }) as any, join: (async () => { throw new Error('no host') }) as any, addresses: () => ['192.168.1.21'] },
    setInterval: ((fn: () => void, ms: number) => { const t = { fn, ms }; timers.push(t); return t }) as any,
    clearInterval: ((t: any) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1) }) as any
  }
  const host = mockHost({ capabilities: ['storage:own', 'workspace:read', 'agent:read', 'notifications:show'], storage: opts.storage, results: { 'workspace.list': fx('workspace-list'), 'agents.list': { agents: [] } } })
  /** Fires the current timer once per elapsed interval, moving the clock, and lets each poll settle. */
  const advance = async (ms: number) => {
    for (let left = ms; timers.length && left >= timers[0].ms; ) {
      const t = timers[0]
      left -= t.ms; state.clock += t.ms; t.fn()
      await settle()
    }
  }
  const mount = () => mountWorker({ default: (o: any) => activate(o, deps), deactivate }, { host })
  return { state, timers, advance, mount, host, count, lan }
}
const settle = () => new Promise(r => setTimeout(r, 20))

test('first get on empty storage returns defaults with all bots on "My bots"', async () => {
  const s = setup(); const w = await s.mount()
  const r = await w.request('plaza.get')
  assert.equal(r.snapshot.bots.length, 3)
  assert.deepEqual(r.saved.plazas.map(p => p.name), ['My bots'])
  assert.ok(r.snapshot.bots.every(b => r.saved.assignment[b.id] === 'main'))
  assert.deepEqual(r.errors, [])
  await w.deactivate()
})

test('edit ops persist to storage and post plaza.changed', async () => {
  const s = setup(); const w = await s.mount()
  const { snapshot } = await w.request('plaza.get')
  const id = snapshot.bots[0].id
  const { saved } = await w.request('plaza.edit', { op: 'rename', botId: id, nickname: 'Zed' })
  assert.equal(saved.prefs[id].nickname, 'Zed')
  assert.equal((s.host.data().storage.saved as any).prefs[id].nickname, 'Zed')
  const post = w.posts.filter(p => p.event === 'plaza.changed').at(-1)!
  assert.equal((post.payload as any).saved.prefs[id].nickname, 'Zed')
  await w.request('plaza.edit', { op: 'addPlaza', name: 'Second' })
  assert.equal((s.host.data().storage.saved as any).plazas.length, 2)
  await assert.rejects(w.request('plaza.edit', { op: 'nope' } as any), /unknown/i)
  await w.deactivate()
})

test('achievements earned while hidden are awarded on the next get, listed in newlyEarned once', async () => {
  const s = setup(); const w = await s.mount()
  await w.request('plaza.get')
  s.state.inbox = fx('inbox')
  await s.advance(60_000)
  assert.equal(w.posts.filter(p => p.event === 'plaza.changed').length, 0)
  const a = await w.request('plaza.get')
  const earned = Object.values(a.newlyEarned).flat()
  assert.ok(earned.includes('glasses'))
  assert.ok(Object.values(a.saved.prefs).some(p => p.earned.includes('glasses')))
  const b = await w.request('plaza.get')
  assert.deepEqual(Object.values(b.newlyEarned).flat(), [])
  assert.ok(Array.isArray(s.host.data().storage.interactions))
  await w.deactivate()
})

test('interaction history survives Orca deleting the inbox mail', async () => {
  const s = setup({ inbox: fx('inbox') }); const w = await s.mount()
  const a = await w.request('plaza.get')
  s.state.inbox = { messages: [] }
  const b = await w.request('plaza.get')
  assert.equal(b.snapshot.interactions.length, a.snapshot.interactions.length)
  assert.ok(a.snapshot.interactions.length > 0)
  await w.deactivate()
})

test('hidden: only the inbox every 60 s, the slow reads at most every 10 min; visible: inbox every 3 s, slow reads every 60 s', async () => {
  const s = setup(); const w = await s.mount()
  assert.deepEqual(s.timers.map(t => t.ms), [60_000])
  await w.request('plaza.get')
  const slow = () => [s.count('bot list'), s.count('automations list'), s.count('automations runs'), s.count('bot chats'), s.host.callsOf('agents.list').length]
  const once = slow()
  assert.deepEqual(once, [1, 1, 1, 3, 3])
  const inbox0 = s.count('orchestration inbox')
  await s.advance(9 * 60_000)
  assert.equal(s.count('orchestration inbox'), inbox0 + 9)
  assert.deepEqual(slow(), once)
  await s.advance(60_000) // 10 min since the slow reads
  assert.equal(s.count('orchestration inbox'), inbox0 + 10)
  assert.deepEqual(slow(), once.map(n => n * 2))

  await w.request('plaza.visible', { visible: true }, { panel: 'bitlings' })
  assert.deepEqual(s.timers.map(t => t.ms), [3000])
  await settle()
  const inbox1 = s.count('orchestration inbox'), twice = slow()
  for (let i = 0; i < 4; i++) { await s.advance(12_000); await w.request('plaza.visible', { visible: true }, { panel: 'bitlings' }) }
  assert.equal(s.count('orchestration inbox'), inbox1 + 16)
  assert.deepEqual(slow(), twice)
  await s.advance(12_000) // 60 s since the slow reads
  assert.deepEqual(slow(), once.map(n => n * 3))

  await w.request('plaza.visible', { visible: false }, { panel: 'bitlings' })
  assert.deepEqual(s.timers.map(t => t.ms), [60_000])
  await w.deactivate()
  assert.equal(s.timers.length, 0)
})

test('a tick while a poll is still running is skipped, not queued', async () => {
  const s = setup(); const w = await s.mount()
  await w.request('plaza.get')
  let release!: () => void
  s.state.hold = new Promise(r => { release = r })
  const before = s.count('orchestration inbox')
  s.timers[0].fn(); await settle()
  s.timers[0].fn(); s.timers[0].fn(); await settle()
  release(); s.state.hold = null; await settle()
  assert.equal(s.count('orchestration inbox'), before + 1)
  await w.deactivate()
})

test('showing right after a get does not start a second refresh', async () => {
  const s = setup(); const w = await s.mount()
  await w.request('plaza.get')
  const n = s.count('orchestration inbox')
  await w.request('plaza.visible', { visible: true }, { panel: 'p' }); await settle()
  assert.equal(s.count('orchestration inbox'), n)
  await w.deactivate()
})

test('agent.status.changed sets live state without another agents.list', async () => {
  const s = setup(); const w = await s.mount()
  await w.request('plaza.get')
  const lists = s.host.callsOf('agents.list').length
  await w.emit('agent.status.changed', { workspaceId: null, paneKey: 'structured-agent-session-5aacb16b-6f4c-4b8d-8af2-1244ea8ccdcf:tab', state: 'working', receivedAt: NOW, mainAgent: { state: 'working', stateStartedAt: NOW - 1000 }, sessionId: 's1' })
  const r = await w.request('plaza.get')
  const bot = r.snapshot.bots.find(b => b.id === REVIEWER)!
  assert.deepEqual([bot.state, bot.stateSince], ['working', NOW - 1000])
  assert.equal(s.host.callsOf('agents.list').length, lists)
  await w.emit('agent.status.changed', { workspaceId: null, paneKey: 'structured-agent-session-5aacb16b-6f4c-4b8d-8af2-1244ea8ccdcf:tab', state: 'done', receivedAt: NOW, mainAgent: { state: 'done', stateStartedAt: NOW }, sessionId: 's1' })
  assert.equal((await w.request('plaza.get')).snapshot.bots.find(b => b.id === REVIEWER)!.state, 'idle')
  await w.deactivate()
})

test('a bot renamed in Orca is posted even when nothing else changed', async () => {
  const s = setup(); const w = await s.mount()
  await w.request('plaza.visible', { visible: true }, { panel: 'p' }); await settle()
  const posts = changedPosts(w)
  s.state.botList = fx('bot-list'); s.state.botList.bots[0].name = 'Renamed'
  s.state.clock += 60_000
  await w.request('plaza.visible', { visible: true }, { panel: 'p' })
  s.timers[0].fn(); await settle()
  assert.equal(changedPosts(w), posts + 1)
  assert.ok((w.posts.at(-1)!.payload as any).snapshot.bots.some((b: any) => b.name === 'Renamed'))
  await w.deactivate()
})

test('a stored chat still open whose mail is gone ends 10 min after it started', async () => {
  const started = NOW - 30 * 60_000
  const open = { id: 'gone', fromBotId: REVIEWER, toBotId: 'e1afadad-16aa-4f53-b1aa-1c6017c90036', startedAt: started, endedAt: null }
  const s = setup({ storage: { interactions: [open] } }); const w = await s.mount()
  const r = await w.request('plaza.get')
  assert.equal(r.snapshot.interactions.find(i => i.id === 'gone')!.endedAt, started + 10 * 60_000)
  await w.deactivate()
})

test("runs keep finished and failed, newest 500 per bot, plus each bot's newest skip; skips never evict finishes", async () => {
  const SOCIALS = 'e1afadad-16aa-4f53-b1aa-1c6017c90036'
  const run = (id: string, botId: string, outcome: string, startedAt: number) => ({ id, botId, outcome, startedAt, endedAt: null })
  const stored = [
    ...Array.from({ length: 5 }, (_, i) => run(`old${i}`, SOCIALS, 'finished', NOW - 10 * 86_400_000 + i)),
    ...Array.from({ length: 2500 }, (_, i) => run(`skip${i}`, REVIEWER, 'skipped', NOW - i)),
    ...Array.from({ length: 600 }, (_, i) => run(`fin${i}`, REVIEWER, 'finished', NOW - 3000 - i)),
  ]
  const s = setup({ storage: { runs: stored } })
  const precheckResult = { ...fx('runs').runs[0].precheckResult, exitCode: 1, stdout: 'precheck: no open PRs\n' }
  s.state.runs = [{ ...fx('runs').runs[0], id: 'fresh-skip', status: 'skipped_precheck', startedAt: NOW + 1, precheckResult }] // a Reviewer run
  const w = await s.mount()
  const r = await w.request('plaza.get')
  const mine = (id: string, outcome = 'finished') => r.snapshot.runs.filter(x => x.botId === id && x.outcome === outcome)
  assert.equal(mine(SOCIALS).length, 5)
  assert.equal(mine(REVIEWER).length, 500)
  assert.equal(mine(REVIEWER)[0].id, 'fin0')
  assert.deepEqual(mine(REVIEWER, 'skipped').map(x => [x.id, x.note]), [['fresh-skip', 'precheck: no open PRs']])
  assert.equal(mine(SOCIALS, 'skipped').length, 0)
  await w.deactivate()
})

test('a failed bot list keeps the last good bots', async () => {
  const s = setup(); const w = await s.mount()
  await w.request('plaza.get')
  s.state.botList = new Error('orca timed out')
  s.state.clock += 60_000
  const r = await w.request('plaza.get')
  assert.equal(r.snapshot.bots.length, 3)
  assert.ok(r.errors.some(e => /^bot list: .*timed out/.test(e)))
  await w.deactivate()
})

test('corrupt stored state does not crash get', async () => {
  const s = setup({ storage: { saved: 'garbage', interactions: 42, runs: { x: 1 } } }); const w = await s.mount()
  const r = await w.request('plaza.get')
  assert.deepEqual(r.saved.plazas.map(p => p.name), ['My bots'])
  await w.deactivate()
})

test('one failing source does not make get throw', async () => {
  const s = setup(); const w = await s.mount()
  s.state.inbox = null
  const r = await w.request('plaza.get')
  assert.equal(r.snapshot.bots.length, 3)
  await w.deactivate()
})

const changedPosts = (w: any) => w.posts.filter((p: any) => p.event === 'plaza.changed').length
const storageWrites = (s: any) => s.host.callsOf('storage.set').length

test('identical visible polls post and write storage once', async () => {
  const s = setup(); const w = await s.mount()
  await w.request('plaza.visible', { visible: true }, { panel: 'p' })
  await new Promise(r => setTimeout(r, 50))
  const posts = changedPosts(w), writes = storageWrites(s)
  assert.equal(posts, 1)
  await s.advance(9000)
  assert.equal(changedPosts(w), posts)
  assert.equal(storageWrites(s), writes)
  await w.deactivate()
})

test('a poll in flight at deactivate neither posts nor writes', async () => {
  const s = setup(); const w = await s.mount()
  await w.request('plaza.visible', { visible: true }, { panel: 'p' })
  await new Promise(r => setTimeout(r, 50))
  s.state.inbox = fx('inbox')
  const writes = storageWrites(s), posts = changedPosts(w)
  s.timers[0].fn()
  await w.deactivate()
  await new Promise(r => setTimeout(r, 50))
  assert.equal(storageWrites(s), writes)
  assert.equal(changedPosts(w), posts)
})

test('without a heartbeat for 15 s the 3 s poll falls back to the 60 s one', async () => {
  const s = setup(); const w = await s.mount()
  await w.request('plaza.visible', { visible: true }, { panel: 'p' })
  assert.deepEqual(s.timers.map(t => t.ms), [3000])
  s.state.clock += 10_000
  await w.request('plaza.visible', { visible: true }, { panel: 'p' })
  s.state.clock += 10_000
  s.timers[0].fn(); await new Promise(r => setTimeout(r, 50))
  assert.deepEqual(s.timers.map(t => t.ms), [3000])
  s.state.clock += 6000
  s.timers[0].fn(); await new Promise(r => setTimeout(r, 50))
  assert.deepEqual(s.timers.map(t => t.ms), [60_000])
  await w.deactivate()
})

test('openChat for a bot not in the last snapshot rejects without running orca', async () => {
  const s = setup(); const w = await s.mount()
  await w.request('plaza.get')
  const before = { ...s.state.calls }
  await assert.rejects(w.request('plaza.openChat', { botId: 'x & calc' }), /unknown bot/)
  assert.deepEqual(s.state.calls, before)
  await w.deactivate()
})

test('a bot that needs you shows in the status bar, and notifies only while no panel is open', async () => {
  const s = setup(); const w = await s.mount()
  const bar = () => s.host.callsOf('statusBar.update').at(-1) as any
  assert.deepEqual(bar(), { id: 'needs-you', visible: false })
  await w.request('plaza.get')
  const blocked = (sessionId: string, at: number) => w.emit('agent.status.changed', { workspaceId: null, paneKey: 'structured-agent-session-5aacb16b-6f4c-4b8d-8af2-1244ea8ccdcf:tab', state: 'blocked', receivedAt: at, mainAgent: { state: 'blocked', stateStartedAt: at }, sessionId })
  await blocked('s1', NOW); await settle()
  assert.equal(bar().text, '1 bot needs you')
  assert.match(bar().tooltip, /Reviewer/)
  assert.deepEqual(s.host.callsOf('notifications.show'), [{ title: 'Reviewer needs you', body: 'Open Bitlings to see who is waiting.' }])
  await w.request('plaza.visible', { visible: true }, { panel: 'p' })
  await blocked('s2', NOW + 1000); await settle()
  assert.equal(s.host.callsOf('notifications.show').length, 1) // the panel shows it already
  await w.emit('agent.status.changed', { workspaceId: null, paneKey: 'structured-agent-session-5aacb16b-6f4c-4b8d-8af2-1244ea8ccdcf:tab', state: 'done', receivedAt: NOW + 2000, mainAgent: { state: 'done', stateStartedAt: NOW + 2000 }, sessionId: 's1' })
  await w.emit('agent.status.changed', { workspaceId: null, paneKey: 'structured-agent-session-5aacb16b-6f4c-4b8d-8af2-1244ea8ccdcf:tab', state: 'done', receivedAt: NOW + 2000, mainAgent: { state: 'done', stateStartedAt: NOW + 2000 }, sessionId: 's2' }); await settle()
  assert.deepEqual(bar(), { id: 'needs-you', visible: false })
  assert.deepEqual(s.host.refusals, [])
  await w.deactivate()
})

test('a bot already waiting when Orca starts shows in the status bar right away, without a notification', async () => {
  const s = setup()
  s.host.respond('agents.list', { agents: [{ terminalId: null, title: null, agent: 'claude', state: 'blocked', stateStartedAt: NOW - 1000, sessionId: 's0' }] })
  const w = await s.mount(); await settle()
  const bar = s.host.callsOf('statusBar.update').at(-1) as any
  assert.match(bar.text, /need/)
  assert.equal(s.host.callsOf('notifications.show').length, 0) // old news
  await w.deactivate()
})

test('a second chat of a bot that is already waiting does not notify again', async () => {
  const s = setup(); const w = await s.mount()
  await w.request('plaza.get')
  const blocked = (sessionId: string, at: number) => w.emit('agent.status.changed', { workspaceId: null, paneKey: 'structured-agent-session-5aacb16b-6f4c-4b8d-8af2-1244ea8ccdcf:tab', state: 'blocked', receivedAt: at, mainAgent: { state: 'blocked', stateStartedAt: at }, sessionId })
  await blocked('s1', NOW); await blocked('s2', NOW + 1000); await settle()
  assert.equal(s.host.callsOf('notifications.show').length, 1)
  await w.deactivate()
})

test('a room shares our bots without their Orca ids and shows visitors to the open panel', async () => {
  const s = setup(); const w = await s.mount()
  const { snapshot } = await w.request('plaza.get')
  await w.request('plaza.visible', { visible: true })
  const r = await w.request('room.host')
  assert.equal(r.mode, 'hosting')

  const shared = s.lan.sent.at(-1).bots
  assert.equal(shared.length, snapshot.bots.length)
  assert.ok(shared.every((g: any) => !snapshot.bots.some(b => b.id === g.id)))
  assert.deepEqual(Object.keys(shared[0]).sort(), ['color', 'id', 'name', 'state', 'worn'])

  s.lan.handlers.onMessage('peer1', { v: 1, bots: [{ id: 'a1', name: 'Pixel', state: 'idle', color: '#c77dff', worn: [] }] })
  const post = w.posts.filter(p => p.event === 'plaza.changed').at(-1)!.payload as any
  assert.deepEqual(post.guests.map((g: any) => g.id), ['peer1:a1'])
  assert.equal(post.room.mode, 'hosting')
  await assert.rejects(w.request('plaza.openChat', { botId: 'peer1:a1' }), /unknown bot/)

  await w.request('room.move', { pos: { [snapshot.bots[0].id]: [10.4, -3.6], 'not-a-bot': [1, 1] }, me: { name: 'Joey', color: '#ff8a3d', x: 1.2, y: 2 } })
  const moveMsg = s.lan.sent.at(-1)
  assert.deepEqual(moveMsg.pos, { [shared[0].id]: [10, -4] }) // under its alias, rounded; unknown ids dropped
  assert.deepEqual(moveMsg.me, { name: 'Joey', color: '#ff8a3d', x: 1, y: 2 })

  s.lan.handlers.onMessage('peer1', { v: 1, pos: { a1: [5, 6] }, me: null })
  s.timers.find(t => t.ms === 250)!.fn() // the room's flush timer
  const moves = w.posts.filter(p => p.event === 'room.moves').at(-1)!.payload as any
  assert.deepEqual(moves.pos, { 'peer1:a1': [5, 6] })

  const j = await w.request('room.join', { code: 'K7MPX-3RQ9T', address: '192.168.1.20' })
  assert.deepEqual(j, { mode: 'off', error: "Couldn't join: no host" })
  await w.deactivate()
})
