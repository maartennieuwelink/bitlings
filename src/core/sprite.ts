import type { ItemId } from './model'

export const PALETTE = ['#ff8a3d', '#7b6cff', '#2fc4b2', '#ff5f8f', '#ffd23f', '#4aa3ff', '#8bd450', '#c77dff']

export function colorFor(botId: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < botId.length; i++) h = Math.imul(h ^ botId.charCodeAt(i), 0x01000193)
  return PALETTE[(h >>> 0) % 8]
}

export type Pose = 'stand' | 'sleep' | 'worried'

// Letters: A accessory, W white, K black, R ruby, Y yellow, C bot colour, . transparent (or left as is in an overlay).
const TOP: Record<ItemId, string[]> = {
  tophat: ['...AAAAAA...', '...AAAAAA...', '..AAAAAAAA..'],
  glasses: ['............', '............', '............'],
  beanie: ['.....WW.....', '...AAAAAA...', '..AAAAAAAA..'],
  headphones: ['...AAAAAA...', '..A......A..', '..A......A..'],
  santa: ['.......AAAWW', '....AAAAAA..', '..WWWWWWWW..'],
  partyhat: ['.....WW.....', '....AYYA....', '...AAAAAA...'],
  crown: ['..A..AA..A..', '..AAAAAAAA..', '..ARAAAARA..'],
  wizard: ['.....AA.....', '....AAWA....', '.AAAAAAAAAA.'],
  nightcap: ['.WAAAA......', '...AAAAAA...', '..AAAAAAAA..'],
  bowtie: [...Array(9).fill('............'), '...A....A...', '...AAKKAA...', '...A....A...'], // on the chest, rows 9-11
  umbrella: ['...AAAAAA...', '.AAAAAAAAAA.', '.A...K....A.'],
  earlybird: ['.........AKY', '........AAA.', '.........K..'], // perched on the right, over any hat
  coin: [...Array(9).fill('............'), '....K..K....', '.....AA.....', '.....AA.....'],
  flowercrown: ['............', '............', '..RAYAWARA..'],
  sunglasses: ['............', '............', '............'], // the eye row, in buildSprite
  scarf: [...Array(9).fill('............'), '.AAAAAAAAAA.', '.......AA...', '.......AA...'],
}
const ACCENT: Record<ItemId, string> = { tophat: '#222', glasses: '#111', beanie: '#ffd23f', headphones: '#444', santa: '#d62828', crown: '#ffc107', wizard: '#5a3fc0', nightcap: '#4aa3ff', bowtie: '#e63946', partyhat: '#ff5f8f', umbrella: '#2fc4b2', earlybird: '#4aa3ff', coin: '#ffc107', flowercrown: '#3f8f3f', sunglasses: '#111', scarf: '#e07a2e' }
const INK: Record<string, string> = { W: '#fff', K: '#111', R: '#e63946', Y: '#ffd23f' }
const EMPTY = '............'
const LEGS = [['..KK....KK..', '..KK....KK..'], ['..KK....KK..', '.KK......KK.'], ['...KK..KK...', '...KK..KK...']]

/** step: 0 standing, 1 or 2 the two walking leg frames. blink closes the eyes for a frame. */
export function buildSprite(color: string, worn: ItemId[], pose: Pose, step: 0 | 1 | 2 = 0, blink = false): (string | null)[][] {
  // Head-slot items (and headphones) share rows 0-2; later overlay earlier, headphones first. The bow tie sits on the chest.
  const heads = (['headphones', 'tophat', 'beanie', 'santa', 'partyhat', 'crown', 'wizard', 'nightcap', 'umbrella', 'flowercrown', 'bowtie', 'coin', 'scarf', 'earlybird'] as ItemId[]).filter(i => worn.includes(i))
  const eyes = pose === 'sleep' || blink ? '.CCKKWWKKCC.' : worn.includes('sunglasses') ? '.CKKKKKKKKC.' : worn.includes('glasses') ? '.CKKKWWKKKC.' : '.CCWKWWKWCC.'
  const rows = [EMPTY, EMPTY, EMPTY, '...CCCCCC...', '..CCCCCCCC..', '.CCWWWWWWCC.', eyes, '.CCWWWWWWCC.',
    pose === 'worried' ? '.CCWKWWKWCC.' : '.CCWWKKWWCC.', '.CCCCCCCCCC.', '.CCCCCCCCCC.', '.CCCCCCCCCC.', '..CCCCCCCC..', ...LEGS[step]]
  const grid = rows.map(r => [...r].map((ch): string | null => ({ W: '#fff', K: '#111', C: color } as Record<string, string>)[ch] ?? null))
  for (const item of heads) {
    TOP[item].forEach((row, y) => [...row].forEach((ch, x) => {
      if (ch === 'A') grid[y][x] = ACCENT[item]
      else if (INK[ch]) grid[y][x] = INK[ch]
    }))
  }
  return grid
}
