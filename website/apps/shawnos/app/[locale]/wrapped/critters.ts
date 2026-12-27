/**
 * The companion: one original pixel creature, five stages, grown by tokens.
 * Each row is the left half; the right half is its mirror.
 * o outline, b body, l light, s shade, e eye, a accent, w white
 */
export type Stage = { name: string; at: number; line: string; half: string[] }

export const STAGES: Stage[] = [
  {
    name: 'Promptling',
    at: 0,
    line: 'an egg with one instruction in it',
    half: [
      '........',
      '......oo',
      '.....obl',
      '....obll',
      '...obbll',
      '...obbbb',
      '..obaabb',
      '..obaabb',
      '.obbbbbb',
      '.obbbbba',
      '.obbbbaa',
      '.osbbbba',
      '..osabbb',
      '..ossbbb',
      '...oosss',
      '.....ooo',
    ],
  },
  {
    name: 'Tokit',
    at: 1e8,
    line: 'hatched, answers to its name',
    half: [
      '........',
      '.oo.....',
      '.obo....',
      '.obaoooo',
      '.obabbbb',
      '.obbbbbb',
      'obbbbbbb',
      'obbweobb',
      'obbeeobb',
      'obbbbbbb',
      'oabbbboo',
      'osbbblll',
      '.osbblll',
      '.osbblll',
      '..oobboo',
      '...ooo..',
    ],
  },
  {
    name: 'Contexo',
    at: 1e9,
    line: 'remembers the whole conversation',
    half: [
      '..oo......',
      '.oaao.....',
      '.oaaao....',
      '..oaabo...',
      '...obboooo',
      '...obbbbbb',
      '..obbbbbbb',
      '..obbwebbb',
      '..obbeebbb',
      '..obbbbbbb',
      '..osabbboo',
      '...osbbbbb',
      '.oooobllll',
      'obbbobaaaa',
      'obbbobllll',
      'osbbobaaaa',
      '.osoobllll',
      '..ooosbbbb',
      '...obbbooo',
      '...oooo...',
    ],
  },
  {
    name: 'Compactor',
    at: 1e10,
    line: 'folds a long day into one paragraph',
    half: [
      '....oo......',
      '...oaao.....',
      '...oaaaoo...',
      '....oaabbooo',
      '.....obbbbbb',
      '....obbbbbbb',
      '...obbbbbbbb',
      '...obbwwebbb',
      '...obbweebbb',
      '...obbbbbbbb',
      '...osbbbbooo',
      '.oooosbbbbbb',
      'obbbboooooob',
      'obbbbbbollll',
      'obbbbbobaaaa',
      'osbbbbobllll',
      'osbbbbobaaaa',
      '.osbbbobllll',
      '..osssobaaaa',
      '...ooosbllll',
      '....obsssbbb',
      '....obbbbooo',
      '...obbbbo...',
      '...oooooo...',
    ],
  },
  {
    name: 'Cachemere',
    at: 2.5e10,
    line: 'mostly wool, and the wool is cache reads',
    half: [
      '.......ooo..ooo',
      '.....oollloolll',
      '....ollllllllll',
      '...olllwwllllll',
      '..oolllwlllllll',
      '.oaaollllllllll',
      'oaaaaolllllllll',
      'oaaoaaoollooooo',
      'oaooaaobbbbbbbb',
      '.oaaaobbbbbbbbb',
      '..oaoobbbwwebbb',
      '...o.obbbweebbb',
      '.oo..obbbbbbbbb',
      'olloo.osbbbbooo',
      'olllloosbbbbbbb',
      'olllllloossbbbb',
      'ollllllllloooob',
      'olwlllllllllllo',
      '.olllllwlllllll',
      '.ollllllllllwll',
      '..ollllllllllll',
      '...oollllllllll',
      '....osoolloolll',
      '....osso.oo.ooo',
      '....osso.......',
      '....oooo.......',
    ],
  },
]

export const stageFor = (tokens: number) => STAGES.reduce((best, s, i) => (tokens >= s.at ? i : best), 0)

export const INK: Record<string, string> = {
  o: '#1d1411',
  b: '#f4b183',
  l: '#fff1df',
  s: '#c97a4e',
  e: '#1d1411',
  a: '#6d5ee9',
  w: '#ffffff',
}

/** Draws a stage with its feet on `bottom`, centred on `cx`. Returns the drawn width. */
export function drawCritter(ctx: CanvasRenderingContext2D, stage: number, cx: number, bottom: number, px: number, ghost?: string) {
  const { half } = STAGES[stage]
  const w = half[0].length
  half.forEach((row, y) => {
    for (let x = 0; x < w; x++) {
      const c = row[x]
      if (!c || c === '.') continue
      ctx.fillStyle = ghost ?? INK[c]
      const top = bottom - (half.length - y) * px
      ctx.fillRect(cx - (w - x) * px, top, px, px)
      ctx.fillRect(cx + (w - 1 - x) * px, top, px, px)
    }
  })
  return w * 2 * px
}
