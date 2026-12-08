import { assert, test } from 'orca/testing'
import { defaults, load, reconcile, displayName, rename, addPlaza, removePlaza, assign, award, toggleWear, setColor, setSeen, owns } from './saved'
import type { Saved } from './saved'
import { inSeason, type Bot, type ItemId } from './model'

const bot = (id: string, name = id): Bot => ({ id, name, state: 'idle', stateSince: 0 })
const withPrefs = (earned: any[], worn: any[] = []): Saved => ({ ...defaults(), prefs: { a: { nickname: null, earned, worn } } })

test('defaults have one plaza "My bots"', () => {
  assert.deepEqual(defaults(), { version: 1, plazas: [{ id: 'main', name: 'My bots' }], assignment: {}, prefs: {} })
})
test('load(garbage) returns defaults', () => {
  for (const g of [null, 'x', { version: 99 }, { plazas: [] }]) assert.deepEqual(load(g), defaults())
})
test('load keeps earned items even if other fields are broken', () => {
  const s = load({ version: 1, plazas: 'nope', assignment: 5, prefs: { a: { nickname: 7, earned: ['tophat'], worn: 'x' } } })
  assert.deepEqual(s.prefs.a, { nickname: null, earned: ['tophat'], worn: [] })
  assert.deepEqual(s.plazas, defaults().plazas)
})
test('load drops unknown item ids and worn-but-not-earned items', () => {
  const s = load({ version: 1, plazas: [{ id: 'p', name: 'P' }], assignment: {}, prefs: { a: { nickname: 'Z', earned: ['tophat', 'cape'], worn: ['tophat', 'glasses', 'cape'] } } })
  assert.deepEqual(s.prefs.a, { nickname: 'Z', earned: ['tophat'], worn: ['tophat'] })
})
test("reconcile puts new bots on the first plaza and keeps vanished bots' data", () => {
  let s = assign(defaults(), 'gone', 'main')
  s = rename(s, 'gone', 'Ghost')
  const r = reconcile(s, [bot('x')])
  assert.equal(r.assignment.x, 'main')
  assert.equal(r.assignment.gone, 'main')
  assert.equal(r.prefs.gone.nickname, 'Ghost')
})
test('displayName prefers nickname, falls back to the live Orca name after a rename', () => {
  let s = rename(defaults(), 'a', '  Rex ')
  assert.equal(displayName(s, bot('a', 'orig')), 'Rex')
  s = rename(s, 'a', '   ')
  assert.equal(s.prefs.a.nickname, null)
  assert.equal(displayName(s, bot('a', 'renamed')), 'renamed')
})
test('removing a plaza moves its bots; removing the last plaza does nothing', () => {
  let s = addPlaza(defaults(), 'Two')
  const two = s.plazas[1].id
  s = assign(s, 'a', two)
  assert.equal(assign(s, 'a', 'nope').assignment.a, two)
  s = removePlaza(s, two)
  assert.equal(s.plazas.length, 1); assert.equal(s.assignment.a, 'main')
  assert.deepEqual(removePlaza(s, 'main'), s)
})
test('award never removes, auto-wears new items, swaps same-slot item', () => {
  const s = withPrefs(['tophat'], ['tophat'])
  const { saved, newlyEarned } = award(s, 'a', ['tophat', 'beanie'])
  assert.deepEqual(newlyEarned, ['beanie'])
  assert.deepEqual(saved.prefs.a.worn, ['beanie'])
  assert.ok(saved.prefs.a.earned.includes('tophat'))
  assert.equal(award(saved, 'a', []).saved.prefs.a.earned.length, 2)
  assert.equal(s.prefs.a.worn[0], 'tophat')
})
test('toggleWear refuses unearned items and enforces one item per slot', () => {
  let s = withPrefs(['tophat', 'beanie', 'glasses'])
  assert.deepEqual(toggleWear(s, 'a', 'headphones').prefs.a.worn, [])
  s = toggleWear(toggleWear(s, 'a', 'tophat'), 'a', 'glasses')
  s = toggleWear(s, 'a', 'beanie')
  assert.deepEqual([...s.prefs.a.worn].sort(), ['beanie', 'glasses'])
  assert.deepEqual(toggleWear(s, 'a', 'beanie').prefs.a.worn, ['glasses'])
})
test('santa hat is owned by every bot from the start', () => {
  const s = toggleWear(defaults(), 'a', 'santa')
  assert.deepEqual(s.prefs.a.worn, ['santa'])
  assert.deepEqual(load(JSON.parse(JSON.stringify(s))).prefs.a.worn, ['santa'])
})
test('setColor stores a #rrggbb colour, and null or junk resets it', () => {
  const s = setColor(defaults(), 'a', '#AABBCC')
  assert.equal(s.prefs.a.color, '#aabbcc')
  assert.equal(load(JSON.parse(JSON.stringify(s))).prefs.a.color, '#aabbcc')
  assert.equal(setColor(s, 'a', null).prefs.a.color, undefined)
  assert.equal(setColor(s, 'a', 'red; background:url(x)').prefs.a.color, undefined)
  assert.equal(load({ prefs: { a: { earned: [], worn: [], color: 'javascript:1' } } }).prefs.a.color, undefined)
})
test('setSeen remembers the newest failure the user has looked at; load keeps only a number', () => {
  let s = setSeen(defaults(), 'b', 500)
  assert.equal(s.prefs.b.seen, 500)
  s = setSeen(s, 'b', 400) // an older one never moves it back
  assert.equal(s.prefs.b.seen, 500)
  assert.equal(load(JSON.parse(JSON.stringify(s))).prefs.b.seen, 500)
  assert.equal(load({ prefs: { b: { seen: 'x' } } }).prefs.b.seen, undefined)
})

test("a free item shows only in its own season; earned items always do", () => {
  const worn: ItemId[] = ['santa', 'glasses', 'scarf']
  assert.deepEqual(inSeason(worn, 'winter'), ['santa', 'glasses'])
  assert.deepEqual(inSeason(worn, 'autumn'), ['glasses', 'scarf'])
  assert.deepEqual(inSeason(worn, 'spring'), ['glasses'])
  assert.ok(owns(undefined, 'flowercrown')) // every bot has each season's item
})
