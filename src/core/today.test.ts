import { assert, test } from 'orca/testing'
import { today } from './today'
import type { Interaction, RunRecord } from './model'

const TZ = 'Europe/Amsterdam'
const NOW = Date.parse('2026-12-08T15:00:00+01:00'), H = 3_600_000
const run = (id: string, botId: string, outcome: RunRecord['outcome'], startedAt: number, costUsd?: number): RunRecord => ({ id, botId, outcome, startedAt, endedAt: null, ...(costUsd === undefined ? {} : { costUsd }) })
const ix = (id: string, from: string, to: string, startedAt: number): Interaction => ({ id, fromBotId: from, toBotId: to, startedAt, endedAt: null })

test("today: only this bot's runs and chats since local midnight", () => {
  const runs = [run('1', 'a', 'finished', NOW - H, 0.1), run('2', 'a', 'failed', NOW - 2 * H), run('3', 'a', 'finished', NOW - 2 * H, 0.05),
    run('4', 'a', 'finished', NOW - 16 * H, 9), run('5', 'b', 'finished', NOW - H, 9), run('6', 'a', 'skipped', NOW - H)]
  const ixs = [ix('i', 'a', 'b', NOW - H), ix('j', 'c', 'a', NOW - 3 * H), ix('k', 'a', 'a', NOW - H), ix('l', 'a', 'b', NOW - 20 * H)]
  assert.deepEqual(today('a', runs, ixs, NOW, TZ), { runs: 3, failed: 1, lastAt: NOW - H, chats: 2, costUsd: 0.15000000000000002 })
})

test('today: nothing yet', () => {
  assert.deepEqual(today('a', [], [], NOW, TZ), { runs: 0, failed: 0, lastAt: null, chats: 0, costUsd: 0 })
})
