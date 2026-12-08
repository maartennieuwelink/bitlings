import { DEFAULT_ITEMS, ITEM_SLOT } from './model'
import type { Bot, ItemId } from './model'

export interface Plaza { id: string; name: string }
/** seen: the time of the newest failure the user has looked at (its rain cloud is gone). */
export interface BotPrefs { nickname: string | null; earned: ItemId[]; worn: ItemId[]; color?: string; seen?: number }
export interface Saved { version: 1; plazas: Plaza[]; assignment: Record<string, string>; prefs: Record<string, BotPrefs> }

const blank = (): BotPrefs => ({ nickname: null, earned: [], worn: [] })
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const isColor = (x: unknown): x is string => typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x)
const isItem = (x: unknown): x is ItemId => typeof x === 'string' && Object.hasOwn(ITEM_SLOT, x)
const itemList = (x: unknown): ItemId[] => [...new Set(Array.isArray(x) ? x.filter(isItem) : [])]
const prefsOf = (s: Saved, id: string): BotPrefs => s.prefs[id] ?? blank()
const setPrefs = (s: Saved, id: string, p: BotPrefs): Saved => ({ ...s, prefs: { ...s.prefs, [id]: p } })
export const owns = (p: BotPrefs | undefined, item: ItemId) => DEFAULT_ITEMS.includes(item) || !!p?.earned.includes(item)
const wear = (worn: ItemId[], item: ItemId): ItemId[] => [...worn.filter(w => ITEM_SLOT[w] !== ITEM_SLOT[item]), item]

export const defaults = (): Saved => ({ version: 1, plazas: [{ id: 'main', name: 'My bots' }], assignment: {}, prefs: {} })

export function load(raw: unknown): Saved {
  const d = defaults()
  if (!isObj(raw)) return d
  const plazas = Array.isArray(raw.plazas)
    ? raw.plazas.filter((p): p is Plaza => isObj(p) && typeof p.id === 'string' && typeof p.name === 'string').map(p => ({ id: p.id, name: p.name }))
    : []
  if (plazas.length) d.plazas = plazas
  if (isObj(raw.assignment)) {
    for (const [bot, p] of Object.entries(raw.assignment)) if (d.plazas.some(x => x.id === p)) d.assignment[bot] = p as string
  }
  if (isObj(raw.prefs)) {
    for (const [bot, p] of Object.entries(raw.prefs)) {
      if (!isObj(p)) continue
      const earned = itemList(p.earned)
      d.prefs[bot] = { nickname: typeof p.nickname === 'string' && p.nickname.trim() ? p.nickname.trim() : null, earned, worn: itemList(p.worn).filter(w => earned.includes(w) || DEFAULT_ITEMS.includes(w)) }
      if (isColor(p.color)) d.prefs[bot].color = p.color.toLowerCase()
      if (typeof p.seen === 'number' && Number.isFinite(p.seen)) d.prefs[bot].seen = p.seen
    }
  }
  return d
}

export function reconcile(s: Saved, bots: Bot[]): Saved {
  const assignment = { ...s.assignment }
  for (const b of bots) if (!assignment[b.id]) assignment[b.id] = s.plazas[0].id
  return { ...s, assignment }
}

export const displayName = (s: Saved, bot: Bot): string => s.prefs[bot.id]?.nickname || bot.name

export const rename = (s: Saved, botId: string, nickname: string | null): Saved =>
  setPrefs(s, botId, { ...prefsOf(s, botId), nickname: nickname?.trim() || null })

/** null (or anything that isn't #rrggbb) goes back to the automatic colour. */
export function setColor(s: Saved, botId: string, color: string | null): Saved {
  const { color: _, ...p } = prefsOf(s, botId)
  return setPrefs(s, botId, isColor(color) ? { ...p, color: color.toLowerCase() } : p)
}

export function setSeen(s: Saved, botId: string, at: number): Saved {
  const p = prefsOf(s, botId)
  return Number.isFinite(at) && at > (p.seen ?? -Infinity) ? setPrefs(s, botId, { ...p, seen: at }) : s
}

export const addPlaza = (s: Saved, name: string): Saved => ({ ...s, plazas: [...s.plazas, { id: crypto.randomUUID(), name }] })

export const renamePlaza = (s: Saved, plazaId: string, name: string): Saved =>
  ({ ...s, plazas: s.plazas.map(p => p.id === plazaId ? { ...p, name } : p) })

export function removePlaza(s: Saved, plazaId: string): Saved {
  const plazas = s.plazas.filter(p => p.id !== plazaId)
  if (!plazas.length || plazas.length === s.plazas.length) return s
  const assignment = Object.fromEntries(Object.entries(s.assignment).map(([b, p]) => [b, p === plazaId ? plazas[0].id : p]))
  return { ...s, plazas, assignment }
}

export const assign = (s: Saved, botId: string, plazaId: string): Saved =>
  s.plazas.some(p => p.id === plazaId) ? { ...s, assignment: { ...s.assignment, [botId]: plazaId } } : s

export function award(s: Saved, botId: string, items: ItemId[]): { saved: Saved; newlyEarned: ItemId[] } {
  const p = prefsOf(s, botId)
  const newlyEarned = [...new Set(items)].filter(i => !p.earned.includes(i))
  if (!newlyEarned.length) return { saved: s, newlyEarned }
  const worn = newlyEarned.reduce(wear, p.worn)
  return { saved: setPrefs(s, botId, { ...p, earned: [...p.earned, ...newlyEarned], worn }), newlyEarned }
}

export function toggleWear(s: Saved, botId: string, item: ItemId): Saved {
  const p = prefsOf(s, botId)
  if (!owns(p, item)) return s
  return setPrefs(s, botId, { ...p, worn: p.worn.includes(item) ? p.worn.filter(w => w !== item) : wear(p.worn, item) })
}
