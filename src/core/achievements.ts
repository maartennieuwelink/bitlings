import type { Interaction, ItemId, RunRecord } from './model'

export interface Progress { have: number; need: number }

export function evaluate(botId: string, runs: RunRecord[], interactions: Interaction[], timeZone: string) {
  const mine = [...new Map(runs.filter(r => r.botId === botId).map(r => [r.id, r])).values()]
  const finished = mine.filter(r => r.outcome === 'finished')

  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone }) // YYYY-MM-DD
  const dayNum = (t: number) => Date.parse(fmt.format(t) + 'T00:00:00Z') / 86_400_000
  const failedDays = new Set(mine.filter(r => r.outcome === 'failed').map(r => dayNum(r.startedAt)))
  const days = [...new Set(finished.map(r => dayNum(r.startedAt)))].filter(d => !failedDays.has(d)).sort((a, b) => a - b)
  let best = 0, streak = 0
  days.forEach((d, i) => { streak = i > 0 && d === days[i - 1] + 1 ? streak + 1 : 1; best = Math.max(best, streak) })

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
  }
  const earned: ItemId[] = (Object.keys(progress) as (keyof typeof progress)[]).filter(k => progress[k].have >= progress[k].need)
  return { earned, progress }
}
