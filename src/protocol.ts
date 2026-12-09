import type { Progress } from './core/achievements'
import type { ItemId, Snapshot } from './core/model'
import type { Saved } from './core/saved'
import type { Avatar, Guest, Moves, RoomState } from './lan/party'

export interface PlazaState {
  snapshot: Snapshot
  saved: Saved
  progress: Record<string, Partial<Record<ItemId, Progress>>>
  /** Items earned since the panel last heard; each is listed once. */
  newlyEarned: Record<string, ItemId[]>
  /** One line per Orca source that failed this round; the rest of the data is still valid. */
  errors: string[]
  room: RoomState
  /** Bots visiting from other people in the room; ids are "peer:bot" and never match an Orca bot. */
  guests: Guest[]
  moves: Moves
}

/** What the plaza says when it has no bots: an error from `bot list` (detail for the tooltip), or the friendly empty state. */
export function emptyMessage(s: PlazaState): { text: string; detail: string } {
  if (s.snapshot.bots.length) return { text: '', detail: '' }
  const failed = s.errors.filter(e => e.startsWith('bot list:'))
  return failed.length ? { text: "Couldn't read your bots from Orca", detail: failed.join('\n') } : { text: 'No Orca bots yet. Bots you make in Orca show up here.', detail: '' }
}

export type PlazaEdit =
  | { op: 'rename'; botId: string; nickname: string | null }
  | { op: 'addPlaza'; name: string }
  | { op: 'renamePlaza'; plazaId: string; name: string }
  | { op: 'removePlaza'; plazaId: string }
  | { op: 'assign'; botId: string; plazaId: string }
  | { op: 'toggleWear'; botId: string; item: ItemId }
  /** null = back to the automatic colour */
  | { op: 'color'; botId: string; color: string | null }
  /** The user saw the failure at `at` (opened the card): its rain cloud goes. */
  | { op: 'seen'; botId: string; at: number }

declare module 'orca' {
  interface PluginRequests {
    'plaza.get': { input: undefined; output: PlazaState }
    /** Heartbeat: Orca gives the worker no panel-close signal, so visible:true expires after 15 s.
     *  The panel sends visible:true on show and every 5 s while visible, and visible:false on hide. */
    'plaza.visible': { input: { visible: boolean }; output: null }
    'plaza.edit': { input: PlazaEdit; output: { saved: Saved } }
    /** chatId: one of the bot's chats (a failed run's); its Home chat when absent. */
    'plaza.openChat': { input: { botId: string; chatId?: string }; output: null }
    /** Each posts plaza.changed too; a failure comes back as mode 'off' with an error. */
    'room.host': { input: undefined; output: RoomState }
    'room.join': { input: { code: string; address: string }; output: RoomState }
    'room.leave': { input: undefined; output: RoomState }
    /** Where the open plaza's bots and the player's figure are, as offsets from the square's centre; sent a few times a second while in a room. */
    'room.move': { input: { pos: Record<string, [number, number]>; me: Avatar | null }; output: null }
  }
  interface PluginPanelEvents {
    'plaza.changed': PlazaState
    /** At most every 250 ms while peers move. */
    'room.moves': Moves
  }
}
