import { assert, test } from 'orca/testing'
import { emptyMessage, type PlazaState } from './protocol'

const state = (bots: number, errors: string[] = []): PlazaState => ({
  snapshot: { bots: Array.from({ length: bots }, (_, i) => ({ id: `b${i}`, name: `B${i}`, state: 'idle', stateSince: 0 })), interactions: [], runs: [], takenAt: 0 },
  saved: { version: 1, plazas: [{ id: 'main', name: 'My bots' }], assignment: {}, prefs: {} }, progress: {}, newlyEarned: {}, errors, room: { mode: 'off' }, guests: [], moves: { pos: {}, avatars: [], live: [] },
})

test('no bots because the bot list failed says so, with the error as detail', () => {
  assert.deepEqual(emptyMessage(state(0, ['bot list: orca timed out'])), { text: "Couldn't read your bots from Orca", detail: 'bot list: orca timed out' })
})

test('no bots and no bot-list error is the friendly empty plaza', () => {
  assert.equal(emptyMessage(state(0, ['orchestration inbox: x'])).text, 'No Orca bots yet. Bots you make in Orca show up here.')
  assert.equal(emptyMessage(state(2, ['bot list: x'])).text, '')
})
