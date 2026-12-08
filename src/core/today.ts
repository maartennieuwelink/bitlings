// The card's "Today" line: one bot's work since local midnight. Orca-free.
import type { Interaction, RunRecord } from './model'

export interface Today { runs: number; failed: number; lastAt: number | null; chats: number; costUsd: number }

export function today(botId: string, runs: RunRecord[], interactions: Interaction[], now: number, timeZone?: string): Today {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone }) // YYYY-MM-DD
  const isToday = (t: number) => day.format(t) === day.format(now)
  const mine = runs.filter(r => r.botId === botId && (r.outcome === 'finished' || r.outcome === 'failed') && isToday(r.startedAt))
  return {
    runs: mine.length,
    failed: mine.filter(r => r.outcome === 'failed').length,
    lastAt: mine.length ? Math.max(...mine.map(r => r.startedAt)) : null,
    chats: interactions.filter(i => i.fromBotId !== i.toBotId && (i.fromBotId === botId || i.toBotId === botId) && isToday(i.startedAt)).length,
    costUsd: mine.reduce((sum, r) => sum + (r.costUsd ?? 0), 0),
  }
}
