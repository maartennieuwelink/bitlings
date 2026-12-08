import type { Season } from './scene'

export type BotState = 'idle' | 'working' | 'needs-you' | 'chatting' | 'paused'
export type ItemId = 'tophat' | 'glasses' | 'beanie' | 'headphones' | 'santa' | 'crown' | 'wizard' | 'nightcap' | 'bowtie' | 'partyhat' | 'umbrella' | 'earlybird' | 'coin' | 'flowercrown' | 'sunglasses' | 'scarf'
export type Slot = 'head' | 'face' | 'ears' | 'neck' | 'shoulder'
export const ITEM_SLOT: Record<ItemId, Slot> = { tophat: 'head', beanie: 'head', glasses: 'face', headphones: 'ears', santa: 'head', crown: 'head', wizard: 'head', nightcap: 'head', bowtie: 'neck', partyhat: 'head', umbrella: 'head', earlybird: 'shoulder', coin: 'neck', flowercrown: 'head', sunglasses: 'face', scarf: 'neck' }
/** Each season's free item: every bot has it, but it only shows (and can only be put on) in its season. */
export const SEASON_ITEM: Record<Season, ItemId> = { winter: 'santa', spring: 'flowercrown', summer: 'sunglasses', autumn: 'scarf' }
/** Wardrobe items every bot has from the start, no achievement needed. */
export const DEFAULT_ITEMS: ItemId[] = Object.values(SEASON_ITEM)
/** Worn items that show in `season`: a free item waits for its own season. */
export const inSeason = (worn: ItemId[], season: Season): ItemId[] => worn.filter(i => !DEFAULT_ITEMS.includes(i) || SEASON_ITEM[season] === i)

/** A bot's most recent finished or failed piece of work; chatId: the Orca chat it ran in, when known. */
export interface Outcome { at: number; ok: boolean; chatId?: string }
/** last: null when unknown (no failed run and no done event since the worker started).
 *  nextRunAt: when its next scheduled automation run starts, null when none is scheduled. */
export interface Bot { id: string; name: string; state: BotState; stateSince: number; last?: Outcome | null; nextRunAt?: number | null }
export interface Interaction { id: string; fromBotId: string; toBotId: string; startedAt: number; endedAt: number | null }
export type RunOutcome = 'finished' | 'failed' | 'skipped' | 'other'
/** note: for a skipped run, the last line its precheck printed (why there was nothing to do). */
export interface RunRecord { id: string; botId: string; outcome: RunOutcome; startedAt: number; endedAt: number | null; costUsd?: number; chatId?: string; note?: string }
export interface Snapshot { bots: Bot[]; interactions: Interaction[]; runs: RunRecord[]; takenAt: number }
