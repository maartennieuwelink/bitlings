// Scenarios for `orca plugin check` / `orca plugin shot --scenario`: the worker is stubbed with fixed plaza states.
import { defineCheck } from 'orca/testing'
import type { Bot, BotState, Interaction, ItemId, RunRecord } from './core/model'
import type { Progress } from './core/achievements'
import type { Saved } from './core/saved'
import type { PlazaState } from './protocol'
import type { Guest } from './lan/party'

const NOW = Date.now(), MIN = 60_000, HOUR = 60 * MIN
const bot = (id: string, name: string, state: BotState = 'idle', since = 12 * MIN): Bot => ({ id, name, state, stateSince: NOW - since })
const prog = (have: Partial<Record<ItemId, number>> = {}): Partial<Record<ItemId, Progress>> =>
  ({ tophat: { have: have.tophat ?? 3, need: 10 }, glasses: { have: have.glasses ?? 0, need: 1 }, beanie: { have: have.beanie ?? 2, need: 7 }, headphones: { have: have.headphones ?? 0, need: 3 }, partyhat: { have: have.partyhat ?? 1, need: 1 }, crown: { have: have.crown ?? 14, need: 100 }, wizard: { have: have.wizard ?? 4, need: 30 }, bowtie: { have: have.bowtie ?? 2, need: 25 }, nightcap: { have: have.nightcap ?? 0, need: 1 }, earlybird: { have: have.earlybird ?? 0, need: 1 }, umbrella: { have: have.umbrella ?? 0, need: 1 }, coin: { have: have.coin ?? 3, need: 7 } })

function plaza(opts: { bots: Bot[]; plazas?: [string, string][]; assignment?: Record<string, string>; interactions?: Interaction[]; runs?: RunRecord[]; prefs?: Saved['prefs']; progress?: PlazaState['progress']; errors?: string[]; room?: PlazaState['room']; guests?: Guest[]; moves?: PlazaState['moves'] }): PlazaState {
  const plazas = (opts.plazas ?? [['main', 'My bots']]).map(([id, name]) => ({ id, name }))
  return {
    snapshot: { bots: opts.bots, interactions: opts.interactions ?? [], runs: opts.runs ?? [], takenAt: NOW },
    saved: { version: 1, plazas, assignment: { ...Object.fromEntries(opts.bots.map(b => [b.id, plazas[0].id])), ...opts.assignment }, prefs: opts.prefs ?? {} },
    progress: opts.progress ?? Object.fromEntries(opts.bots.map(b => [b.id, prog()])),
    newlyEarned: {},
    errors: opts.errors ?? [],
    room: opts.room ?? { mode: 'off' },
    guests: opts.guests ?? [],
    moves: opts.moves ?? { pos: {}, avatars: [], live: [] },
  }
}
const stub = (state: PlazaState, storage: Record<string, any> = {}) => ({
  requests: { 'plaza.get': state, 'plaza.visible': null, 'plaza.openChat': null, 'plaza.edit': { saved: state.saved } },
  storage,
})

const crew = [bot('b-scout', 'Scout', 'working'), bot('b-review', 'Reviewer'), bot('b-writer', 'Writer', 'paused', 3 * HOUR), bot('b-plan', 'Planner')]
const hat = { nickname: null, earned: ['tophat'] as ItemId[], worn: ['tophat'] as ItemId[] }
const chat = (from: string, to: string): Interaction => ({ id: from + to, fromBotId: from, toBotId: to, startedAt: NOW - 20_000, endedAt: null })
const three: [string, string][] = [['main', 'Home'], ['work', 'Work'], ['lab', 'Lab']]

export default defineCheck({
  'plaza-idle': stub(plaza({ bots: crew, prefs: { 'b-scout': hat, 'b-plan': { nickname: null, earned: ['beanie'], worn: ['beanie'] } } })),
  'chat-local': stub(plaza({ bots: crew, interactions: [chat('b-scout', 'b-review')], prefs: { 'b-review': { nickname: null, earned: ['headphones'], worn: ['headphones'] } } })),
  'chat-remote': stub(plaza({
    bots: [...crew, bot('b-post', 'Poster')], plazas: three, assignment: { 'b-writer': 'work', 'b-post': 'work' },
    interactions: [chat('b-scout', 'b-post')], prefs: { 'b-post': hat },
  })),
  'needs-you-other-tab': stub(plaza({
    bots: [...crew, bot('b-post', 'Poster', 'needs-you')], plazas: three, assignment: { 'b-post': 'work', 'b-writer': 'lab' },
  })),
  'card-open': stub(plaza({
    bots: [{ ...crew[0], nextRunAt: NOW + 2 * HOUR + 10 * MIN }, ...crew.slice(1)], plazas: three,
    prefs: { 'b-scout': { nickname: 'Skipper', earned: ['partyhat', 'tophat', 'glasses'], worn: ['tophat'] } },
    progress: { 'b-scout': prog({ tophat: 14, glasses: 2, beanie: 4, headphones: 1 }) },
    runs: [
      { id: 'r1', botId: 'b-scout', outcome: 'finished', startedAt: NOW - 2 * HOUR, endedAt: null, costUsd: 0.42 },
      { id: 'r0', botId: 'b-scout', outcome: 'finished', startedAt: NOW - 30 * MIN, endedAt: null, costUsd: 0.07 },
      { id: 'r2', botId: 'b-scout', outcome: 'skipped', startedAt: NOW - 10 * MIN, endedAt: NOW - 10 * MIN, note: 'precheck: no open PRs' },
      { id: 'r3', botId: 'b-scout', outcome: 'failed', startedAt: NOW - 50 * MIN, endedAt: NOW - 50 * MIN, chatId: 'c-failed' },
    ],
    interactions: [{ id: 'i1', fromBotId: 'b-scout', toBotId: 'b-review', startedAt: NOW - 3 * HOUR, endedAt: NOW - 3 * HOUR + MIN }],
    errors: ['automations runs: orca exited with code 1'],
  }), { 'panel.ui': { active: 'main', open: 'b-scout' } }),
  // New wardrobe items in the park: umbrella, early bird over a top hat, gold coin, and the season's free item.
  'wardrobe-new': stub(plaza({
    bots: crew,
    prefs: { 'b-scout': { nickname: null, earned: ['umbrella'], worn: ['umbrella'] }, 'b-review': { nickname: null, earned: ['tophat', 'earlybird'], worn: ['tophat', 'earlybird'] },
      'b-writer': { nickname: null, earned: ['coin'], worn: ['coin', 'sunglasses'] }, 'b-plan': { nickname: null, earned: [], worn: ['santa', 'scarf', 'flowercrown'] } },
  })),
  // Reviewer's last task failed (rain cloud); Planner just finished one (no jump on a first load).
  'plaza-life': stub(plaza({
    bots: [crew[0], { ...crew[1], last: { at: NOW - 5 * MIN, ok: false } }, crew[2], { ...crew[3], last: { at: NOW - MIN, ok: true } }],
  })),
  'together-hosting': stub(plaza({
    bots: crew, room: { mode: 'hosting', code: 'K7MPX-3RQ9T', addresses: ['192.168.1.21'], port: 4817 },
    guests: [{ id: 'p1:g1', name: 'Pixel', state: 'working', color: '#c77dff', worn: ['crown'] }, { id: 'p1:g2', name: 'Bolt', state: 'idle', color: '#2fc4b2', worn: ['glasses'] }],
  })),
  'together-join-failed': stub(plaza({ bots: crew, room: { mode: 'off', error: "Couldn't join: host closed the connection (wrong code?)" } })),
  'no-bots': stub(plaza({ bots: [] })),
  'bot-list-failed': stub(plaza({ bots: [], errors: ['bot list: orca exited with code 1'] })),
})
