/** The companion: one original dragon, five stages, grown by tokens. Same art as public/wrapped/ai-wrapped.mjs. */
export type Stage = { name: string; at: number; line: string; src: string; w: number; h: number }

export const STAGES: Stage[] = [
  { name: 'Egg', at: 0, line: 'warm to the touch', src: '/wrapped/creature-1.png', w: 52, h: 64 },
  { name: 'Hatchling', at: 1e08, line: 'asks a lot of questions', src: '/wrapped/creature-2.png', w: 60, h: 76 },
  { name: 'Drake', at: 1e09, line: 'remembers the whole conversation', src: '/wrapped/creature-3.png', w: 101, h: 96 },
  { name: 'Dragon', at: 1e10, line: 'eats a codebase for breakfast', src: '/wrapped/creature-4.png', w: 168, h: 128 },
  { name: 'Mega Dragon', at: 2.5e10, line: 'runs on cache reads and purple fire', src: '/wrapped/creature-5.png', w: 180, h: 160 },
]

export const stageFor = (tokens: number) => STAGES.reduce((best, s, i) => (tokens >= s.at ? i : best), 0)

/** Loads one stage's art, ready to draw on a canvas. */
export async function loadCritter(stage: number) {
  const img = new Image()
  img.src = STAGES[stage].src
  await img.decode()
  return img
}

/** Draws it with its feet on `bottom`, centred on `cx`. */
export function drawCritter(ctx: CanvasRenderingContext2D, img: HTMLImageElement, cx: number, bottom: number, height: number) {
  const width = (height * img.width) / img.height
  ctx.save()
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(img, cx - width / 2, bottom - height, width, height)
  ctx.restore()
}
