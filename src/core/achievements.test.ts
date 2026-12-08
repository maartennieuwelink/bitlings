import { assert, test } from 'orca/testing'
import { evaluate } from './achievements'
import type { RunRecord, Interaction } from './model'

const DAY = 86_400_000, T0 = Date.UTC(2026, 0, 1, 12)
const run = (id: string, outcome: RunRecord['outcome'] = 'finished', startedAt = T0, endedAt: number | null = startedAt + 1000, botId = 'a'): RunRecord => ({ id, botId, outcome, startedAt, endedAt })
const many = (n: number, outcome: RunRecord['outcome'] = 'finished') => Array.from({ length: n }, (_, i) => run('r' + i, outcome))
const ix = (from: string, to: string): Interaction => ({ id: 'i', fromBotId: from, toBotId: to, startedAt: T0, endedAt: null })
const days = (n: number, fail?: number) => Array.from({ length: n }, (_, i) => run('d' + i, i === fail ? 'failed' : 'finished', T0 + i * DAY))

test('10 finished runs earn tophat, 9 do not', () => {
  let r = evaluate('a', many(9), [], 'UTC')
  assert.deepEqual(r.progress.tophat, { have: 9, need: 10 }); assert.ok(!r.earned.includes('tophat'))
  r = evaluate('a', many(10), [], 'UTC')
  assert.ok(r.earned.includes('tophat'))
})
test('failed and skipped runs do not count toward tophat', () => {
  assert.equal(evaluate('a', [...many(5, 'failed').map((r, i) => ({ ...r, id: 'f' + i })), ...many(5, 'skipped').map((r, i) => ({ ...r, id: 's' + i }))], [], 'UTC').progress.tophat.have, 0)
})
test('duplicate run ids count once', () => {
  assert.equal(evaluate('a', [run('x'), run('x')], [], 'UTC').progress.tophat.have, 1)
})
test("other bots' runs are ignored", () => {
  assert.equal(evaluate('a', [run('x', 'finished', T0, T0 + 1, 'b')], [], 'UTC').progress.tophat.have, 0)
})
test('glasses need an interaction with a different bot', () => {
  assert.ok(!evaluate('a', [], [ix('a', 'a')], 'UTC').earned.includes('glasses'))
  assert.ok(!evaluate('a', [], [ix('b', 'c')], 'UTC').earned.includes('glasses'))
  assert.ok(evaluate('a', [], [ix('b', 'a')], 'UTC').earned.includes('glasses'))
})
test('beanie: 7 consecutive clean days earn it', () => {
  assert.ok(evaluate('a', days(7), [], 'UTC').earned.includes('beanie'))
})
test('beanie: a failed run on day 4 resets the streak', () => {
  const r = evaluate('a', days(7, 3), [], 'UTC')
  assert.ok(!r.earned.includes('beanie')); assert.equal(r.progress.beanie.have, 3)
})
test('beanie: days use the given time zone', () => {
  // 23:30 UTC on Jan 1 is Jan 2 in Amsterdam, adjacent to a Jan 3 run only there
  const rs = [run('a1', 'finished', Date.UTC(2026, 0, 1, 23, 30)), run('a2', 'finished', Date.UTC(2026, 0, 3, 12))]
  assert.equal(evaluate('a', rs, [], 'Europe/Amsterdam').progress.beanie.have, 2)
  assert.equal(evaluate('a', rs, [], 'UTC').progress.beanie.have, 1)
})
test('headphones: 3 distinct partners earn it, 2 do not', () => {
  assert.ok(!evaluate('a', [], [ix('a', 'b'), ix('c', 'a')], 'UTC').earned.includes('headphones'))
  const r = evaluate('a', [], [ix('a', 'b'), ix('c', 'a'), ix('a', 'd')], 'UTC')
  assert.ok(r.earned.includes('headphones')); assert.deepEqual(r.progress.headphones, { have: 3, need: 3 })
})
test('headphones: repeated chats with the same bot count once', () => {
  const r = evaluate('a', [], [ix('a', 'b'), ix('b', 'a'), ix('a', 'b'), ix('a', 'a')], 'UTC')
  assert.equal(r.progress.headphones.have, 1)
})
test('crown: 100 finished runs earn it, 99 do not', () => {
  assert.ok(!evaluate('a', many(99), [], 'UTC').earned.includes('crown'))
  assert.ok(evaluate('a', many(100), [], 'UTC').earned.includes('crown'))
})
test('wizard: 30 clean days in a row earn it, 29 do not', () => {
  assert.ok(!evaluate('a', days(29), [], 'UTC').earned.includes('wizard'))
  assert.ok(evaluate('a', days(30), [], 'UTC').earned.includes('wizard'))
})
test('bow tie: 25 chats with other bots, self-chats do not count', () => {
  const chats = (n: number) => Array.from({ length: n }, () => ix('a', 'b'))
  assert.ok(!evaluate('a', [], [...chats(24), ix('a', 'a')], 'UTC').earned.includes('bowtie'))
  assert.ok(evaluate('a', [], chats(25), 'UTC').earned.includes('bowtie'))
})
test('nightcap: a finished run started before 5 am local time', () => {
  const at = Date.UTC(2026, 0, 1, 3, 30) // 03:30 UTC = 04:30 Amsterdam
  assert.ok(evaluate('a', [run('n', 'finished', at)], [], 'Europe/Amsterdam').earned.includes('nightcap'))
  assert.ok(!evaluate('a', [run('n', 'finished', at)], [], 'Asia/Tokyo').earned.includes('nightcap')) // 12:30 there
  assert.ok(!evaluate('a', [run('n', 'failed', at)], [], 'UTC').earned.includes('nightcap'))
})
test('party hat: the first finished run earns it', () => {
  assert.ok(!evaluate('a', [run('f', 'failed')], [], 'UTC').earned.includes('partyhat'))
  assert.ok(evaluate('a', many(1), [], 'UTC').earned.includes('partyhat'))
})

test('umbrella: a run finished within an hour after a failed one', () => {
  const H = 3_600_000
  assert.ok(!evaluate('a', [run('f', 'failed'), run('ok', 'finished', T0 + 2 * H)], [], 'UTC').earned.includes('umbrella'))
  assert.ok(!evaluate('a', [run('ok', 'finished', T0 - 1000), run('f', 'failed')], [], 'UTC').earned.includes('umbrella')) // before it, not after
  assert.ok(evaluate('a', [run('f', 'failed'), run('ok', 'finished', T0 + H)], [], 'UTC').earned.includes('umbrella'))
})
test('early bird: a finished run started between 5 and 7 in the given time zone', () => {
  assert.ok(evaluate('a', [run('x', 'finished', Date.UTC(2026, 0, 1, 6, 59))], [], 'UTC').earned.includes('earlybird'))
  assert.ok(!evaluate('a', [run('x', 'finished', Date.UTC(2026, 0, 1, 7))], [], 'UTC').earned.includes('earlybird'))
  assert.ok(!evaluate('a', [run('x', 'finished', Date.UTC(2026, 0, 1, 4, 59))], [], 'UTC').earned.includes('earlybird'))
  assert.ok(evaluate('a', [run('x', 'finished', Date.UTC(2026, 0, 1, 5))], [], 'Europe/Amsterdam').earned.includes('earlybird')) // 6:00 there
})
test('gold coin: 7 clean days in a row, each priced and under $1', () => {
  const priced = (cost: number | undefined, skip?: number) => days(7).map((r, i) => ({ ...r, ...(cost === undefined || i === skip ? {} : { costUsd: cost }) }))
  assert.ok(evaluate('a', priced(0.3), [], 'UTC').earned.includes('coin'))
  assert.equal(evaluate('a', priced(1.2), [], 'UTC').progress.coin.have, 0)
  assert.equal(evaluate('a', priced(0.3, 3), [], 'UTC').progress.coin.have, 3) // day 4 has an unpriced run
  assert.equal(evaluate('a', [...priced(0.3), run('x', 'finished', T0 + 2 * DAY + 1)].map(r => r.id === 'x' ? { ...r, costUsd: 0.8 } : r), [], 'UTC').progress.coin.have, 4) // day 3 costs 1.1
})
