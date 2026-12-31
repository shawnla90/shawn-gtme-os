import type { Wrapped } from './wrappedData'

/** The companions: everyone starts with the same egg, how you work decides what hatches. Same art as public/wrapped/ai-wrapped.mjs. */
export const LINES = {
  dragon: { who: 'The Sprinter', rule: 'a few huge days', why: (n: number) => `The biggest day was ${n}x a typical one`, names: ['Egg', 'Hatchling', 'Drake', 'Dragon', 'Mega Dragon'] },
  owl: { who: 'The Night Owl', rule: 'works after dark', why: (n: number) => `${n}% ran between 10pm and 5am`, names: ['Egg', 'Owlet', 'Owl', 'Great Owl', 'Moon Owl'] },
  fox: { who: 'The Shapeshifter', rule: 'switches between tools', why: (n: number) => `${n}% ran outside the main tool`, names: ['Egg', 'Pup', 'Fox', 'Fire Fox', 'Nine-Tails'] },
  tortoise: { who: 'The Marathoner', rule: 'shows up every day', why: (n: number) => `Showed up on ${n}% of days`, names: ['Egg', 'Pebble', 'Tortoise', 'Stoneback', 'World Turtle'] },
  wolf: { who: 'The Weekender', rule: 'builds on weekends', why: (n: number) => `${n}% ran on weekends`, names: ['Egg', 'Pup', 'Wolf', 'Dire Wolf', 'Storm Wolf'] },
}
export type Line = keyof typeof LINES
export const isLine = (s: unknown): s is Line => typeof s === 'string' && Object.hasOwn(LINES, s)

/** Tokens needed for each stage. */
export const AT = [0, 1e8, 1e9, 1e10, 2.5e10]
export const LAST = AT.length - 1
export const stageFor = (tokens: number) => AT.reduce((best, at, i) => (tokens >= at ? i : best), 0)

/** Cards made before creatures were picked by habit all had the dragon. */
export const lineOf = (w: Wrapped): Line => w.c?.[0] ?? 'dragon'
export const critterSrc = (line: Line, stage: number) => (stage ? `/wrapped/${line}-${stage + 1}.png` : '/wrapped/egg.png')

/** Loads one stage's art, ready to draw on a canvas. */
export async function loadCritter(line: Line, stage: number) {
  const img = new Image()
  img.src = critterSrc(line, stage)
  await img.decode()
  return img
}

/** Draws it with its feet on `bottom`, centred on `cx`, no wider than `wide`. */
export function drawCritter(ctx: CanvasRenderingContext2D, img: HTMLImageElement, cx: number, bottom: number, high: number, wide: number) {
  const height = Math.min(high, (wide * img.height) / img.width)
  const width = (height * img.width) / img.height
  ctx.save()
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(img, cx - width / 2, bottom - height, width, height)
  ctx.restore()
}
