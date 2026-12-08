import type { Interaction, ItemId, RunRecord } from './model'

export interface Progress { have: number; need: number }

const HOUR = 3_600_000
/** A day's finished runs are cheap when Orca priced every one and together they cost less than this. */
export const CHEAP_DAY_USD = 1

/** The longest run of consecutive day numbers. */
function longest(days: number[]): number {
  const sorted = [...new Set(days)].sort((a, b) => a - b)
  let best = 0, streak = 0
  sorted.forEach((d, i) => { streak = i > 0 && d === sorted[i - 1] + 1 ? streak + 1 : 1; best = Math.max(best, streak) })
  return best
}

export function evaluate(botId: string, runs: RunRecord[], interactions: Interaction[], timeZone: string) {
  const mine = [...new Map(runs.filter(r => r.botId === botId).map(r => [r.id, r])).values()]
  const finished = mine.filter(r => r.outcome === 'finished')

  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone }) // YYYY-MM-DD
  const dayNum = (t: number) => Date.parse(fmt.format(t) + 'T00:00:00Z') / 86_400_000
  const failedDays = new Set(mine.filter(r => r.outcome === 'failed').map(r => dayNum(r.startedAt)))
  const clean = finished.map(r => dayNum(r.startedAt)).filter(d => !failedDays.has(d)), best = longest(clean)
  const spend = new Map<number, number>() // per clean day, its cost; NaN once a run has no price
  for (const r of finished) { const d = dayNum(r.startedAt); spend.set(d, (spend.get(d) ?? 0) + (r.costUsd ?? NaN)) }
  const cheap = longest(clean.filter(d => spend.get(d)! < CHEAP_DAY_USD))
  const failed = mine.filter(r => r.outcome === 'failed')
  const comebacks = failed.filter(f => finished.some(r => r.startedAt > f.startedAt && r.startedAt <= f.startedAt + HOUR)).length

  const hourFmt = new Intl.DateTimeFormat('en-GB', { timeZone, hour: 'numeric', hourCycle: 'h23' })
  const chats = interactions.filter(i => (i.fromBotId === botId || i.toBotId === botId) && i.fromBotId !== i.toBotId).length
  const partners = new Set(interactions.flatMap(i => i.fromBotId === botId && i.toBotId !== botId ? [i.toBotId] : i.toBotId === botId && i.fromBotId !== botId ? [i.fromBotId] : []))
  const progress = {
    tophat: { have: finished.length, need: 10 },
    glasses: { have: chats, need: 1 },
    beanie: { have: best, need: 7 },
    headphones: { have: partners.size, need: 3 },
    partyhat: { have: finished.length, need: 1 },
    crown: { have: finished.length, need: 100 },
    wizard: { have: best, need: 30 },
    bowtie: { have: chats, need: 25 },
    nightcap: { have: finished.filter(r => Number(hourFmt.format(r.startedAt)) < 5).length, need: 1 }, // a run started between midnight and 5
    earlybird: { have: finished.filter(r => [5, 6].includes(Number(hourFmt.format(r.startedAt)))).length, need: 1 }, // started between 5 and 7
    umbrella: { have: comebacks, need: 1 }, // a run finished within an hour of a failed one
    coin: { have: cheap, need: 7 },
  }
  const earned: ItemId[] = (Object.keys(progress) as (keyof typeof progress)[]).filter(k => progress[k].have >= progress[k].need)
  return { earned, progress }
}
