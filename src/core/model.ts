export type BotState = 'idle' | 'working' | 'needs-you' | 'chatting' | 'paused'
export type ItemId = 'tophat' | 'glasses' | 'beanie' | 'headphones' | 'santa' | 'crown' | 'wizard' | 'nightcap' | 'bowtie' | 'partyhat' | 'umbrella' | 'earlybird' | 'coin'
export type Slot = 'head' | 'face' | 'ears' | 'neck' | 'shoulder'
export const ITEM_SLOT: Record<ItemId, Slot> = { tophat: 'head', beanie: 'head', glasses: 'face', headphones: 'ears', santa: 'head', crown: 'head', wizard: 'head', nightcap: 'head', bowtie: 'neck', partyhat: 'head', umbrella: 'head', earlybird: 'shoulder', coin: 'neck' }
/** Wardrobe items every bot has from the start, no achievement needed. */
export const DEFAULT_ITEMS: ItemId[] = ['santa']

/** A bot's most recent finished or failed piece of work; chatId: the Orca chat it ran in, when known. */
export interface Outcome { at: number; ok: boolean; chatId?: string }
/** last: null when unknown (no failed run and no done event since the worker started). */
export interface Bot { id: string; name: string; state: BotState; stateSince: number; last?: Outcome | null }
export interface Interaction { id: string; fromBotId: string; toBotId: string; startedAt: number; endedAt: number | null }
export type RunOutcome = 'finished' | 'failed' | 'skipped' | 'other'
/** note: for a skipped run, the last line its precheck printed (why there was nothing to do). */
export interface RunRecord { id: string; botId: string; outcome: RunOutcome; startedAt: number; endedAt: number | null; costUsd?: number; chatId?: string; note?: string }
export interface Snapshot { bots: Bot[]; interactions: Interaction[]; runs: RunRecord[]; takenAt: number }
