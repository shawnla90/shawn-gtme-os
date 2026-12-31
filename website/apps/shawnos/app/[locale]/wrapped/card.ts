import { AT, LINES, drawCritter, lineOf, stageFor } from './critters'
import { dayLabel, money, share, short, totals, type Wrapped } from './wrappedData'

const CLAY = '#d97757'
const INK = '#1d1411'
const CREAM = '#fff1df'
/** input, output, cache read, cache write */
export const KIND_TONES = ['#8a3f24', '#6d5ee9', CREAM, '#f4b183']

type Fonts = { mono: string; sans: string }

function text(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, font: string, color = INK, align: CanvasTextAlign = 'left', spacing = 0) {
  ctx.font = font
  ctx.fillStyle = color
  ctx.textAlign = align
  ctx.letterSpacing = `${spacing}px`
  ctx.fillText(s, x, y)
}
function fit(ctx: CanvasRenderingContext2D, s: string, width: number, size: number, font: (px: number) => string) {
  ctx.letterSpacing = '0px'
  for (ctx.font = font(size); ctx.measureText(s).width > width && size > 12; ctx.font = font(size)) size -= 2
  return size
}

function ground(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = CLAY
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = 'rgba(29,20,17,0.07)'
  for (let y = 0; y < h; y += 30) for (let x = 0; x < w; x += 30) ctx.fillRect(x, y, 3, 3)
}
function kindsBar(ctx: CanvasRenderingContext2D, kinds: number[], total: number, x: number, y: number, w: number, h: number) {
  let at = x
  kinds.forEach((n, i) => {
    const width = Math.max(n ? 5 : 0, (n / total) * w)
    ctx.fillStyle = KIND_TONES[i]
    ctx.fillRect(at, y, Math.min(width, x + w - at), h)
    at += width
  })
}

/** Portrait card, 1080 x 1350: the size feeds show without cropping. */
export function drawCard(ctx: CanvasRenderingContext2D, w: Wrapped, f: Fonts, creature: HTMLImageElement) {
  const t = totals(w)
  const stage = stageFor(t.tokens)
  const big = (px: number) => `800 ${px}px ${f.sans}`
  const mono = (px: number, weight = 500) => `${weight} ${px}px ${f.mono}`
  ctx.textBaseline = 'alphabetic'
  ground(ctx, 1080, 1350)

  text(ctx, `AI WRAPPED ${w.year}`, 64, 104, mono(30, 700), INK, 'left', 3)
  if (w.name) text(ctx, w.name, 1016, 104, mono(30), INK, 'right')

  const number = short(t.tokens)
  text(ctx, number, 52, 388, big(fit(ctx, number, 976, 330, big)))
  text(ctx, 'tokens', 64, 452, big(56))

  // the companion stands on a dark shelf
  ctx.fillStyle = INK
  ctx.fillRect(0, 852, 1080, 498)
  drawCritter(ctx, creature, 770, 856, 390, 474)
  const kind = LINES[lineOf(w)]
  text(ctx, kind.names[stage], 64, 760, big(64))
  text(ctx, stage && w.c?.[1] ? kind.who : `stage ${stage + 1} of ${AT.length}`, 64, 806, mono(28))

  kindsBar(ctx, t.kinds, t.tokens, 64, 906, 952, 40)
  const labels = ['input', 'output', 'cached, read', 'cached, written']
  t.kinds.forEach((n, i) => {
    const x = 64 + i * 244
    ctx.fillStyle = KIND_TONES[i]
    ctx.fillRect(x, 978, 16, 16)
    text(ctx, labels[i], x + 26, 994, mono(21), '#cdb8aa')
    text(ctx, short(n), x, 1044, mono(38, 700), CREAM)
  })

  const facts: [string, string][] = [
    [money(t.usd), 'at API list price'],
    [w.peak ? short(w.peak[1]) : share(t.kinds[2], t.tokens), w.peak ? `biggest day, ${dayLabel(w.peak[0])}` : 'read from cache'],
    [t.tools[0].name, `top tool, ${share(t.tools[0].tokens, t.tokens)}`],
  ]
  facts.forEach(([a, b], i) => {
    const x = 64 + i * 326
    ctx.fillStyle = 'rgba(255,241,223,0.22)'
    ctx.fillRect(x, 1104, 300, 2)
    text(ctx, a, x, 1164, mono(fit(ctx, a, 300, 44, (p) => mono(p, 700)), 700), CREAM)
    text(ctx, b, x, 1202, mono(20), '#cdb8aa')
  })
  text(ctx, 'make yours at shawnos.ai/wrapped', 64, 1290, mono(26), CLAY)
}

/** Link preview, 1200 x 630. */
export function drawPreview(ctx: CanvasRenderingContext2D, w: Wrapped, f: Fonts, creature: HTMLImageElement) {
  const t = totals(w)
  const big = (px: number) => `800 ${px}px ${f.sans}`
  const mono = (px: number, weight = 500) => `${weight} ${px}px ${f.mono}`
  ctx.textBaseline = 'alphabetic'
  ground(ctx, 1200, 630)
  ctx.fillStyle = INK
  ctx.fillRect(0, 470, 1200, 160)
  text(ctx, `AI WRAPPED ${w.year}`, 56, 84, mono(26, 700), INK, 'left', 3)
  const number = short(t.tokens)
  text(ctx, number, 46, 334, big(fit(ctx, number, 690, 260, big)))
  text(ctx, 'tokens', 56, 404, big(50))
  drawCritter(ctx, creature, 950, 474, 370, 430)
  kindsBar(ctx, t.kinds, t.tokens, 56, 506, 1088, 26)
  text(ctx, `${share(t.kinds[2], t.tokens)} read from cache  /  ${money(t.usd)} at API list price`, 56, 584, mono(24), CREAM)
  text(ctx, 'shawnos.ai/wrapped', 1144, 584, mono(24), CLAY, 'right')
}
