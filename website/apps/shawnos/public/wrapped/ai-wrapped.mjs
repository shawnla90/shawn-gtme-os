#!/usr/bin/env node
// AI Wrapped: counts the tokens you ran through Claude Code, Codex, Cursor and omp this year.
//
//   curl -O https://shawnos.ai/wrapped/ai-wrapped.mjs
//   node ai-wrapped.mjs --name "Your Name"
//
// It reads log files on your computer and prints totals. It makes no network requests.
// The link it prints keeps your totals after the #, a part browsers never send to a server.
//
//   --name <text>     name on the card
//   --year <yyyy>     default: this year
//   --cursor <csv>    usage export from cursor.com/dashboard (Cursor keeps no token counts on disk)
//   --add <json>      merge the file this wrote on another computer (repeatable)
//   --out <json>      default: ai-wrapped-<year>.json
//
// Needs Node 18+. Compressed Codex sessions (.zst) need Node 22.15+.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import readline from 'node:readline'

const args = process.argv.slice(2)
const all = (flag) => args.flatMap((a, i) => (a === flag && args[i + 1] ? [args[i + 1]] : []))
const opt = (flag, fallback) => all(flag)[0] ?? fallback
if (args.includes('--help') || args.includes('-h')) {
  console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 17).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'))
  process.exit(0)
}
const YEAR = Number(opt('--year', new Date().getFullYear()))
const HOME = os.homedir()
const notes = []

// List price per million tokens: input, output, cache read, cache write. First match wins.
const PRICES = [
  [/fable-5-2/, 8, 40, 0.2, 10],
  [/fable-5-1/, 10, 50, 0.25, 12.5],
  [/fable/, 10, 50, 1, 12.5],
  [/opus-5-[56]/, 4, 20, 0.2, 5],
  [/opus-(4-[5-9]|5)/, 5, 25, 0.5, 6.25],
  [/opus/, 15, 75, 1.5, 18.75],
  [/sonnet-5-[56]/, 2, 10, 0.1, 2.5],
  [/sonnet-5/, 2, 10, 0.2, 2.5],
  [/sonnet/, 3, 15, 0.3, 3.75],
  [/haiku-5/, 0.1, 0.5, 0.01, 0.125],
  [/haiku/, 1, 5, 0.1, 1.25],
  [/gpt-6\.3-astra/, 8, 40, 0.4, 10],
  [/gpt-6-astra/, 10, 50, 1, 12.5],
  [/gpt-6\.1-sol/, 2, 10, 0.1, 2.5],
  [/gpt-6-sol/, 2, 10, 0.2, 2.5],
  [/gpt-6-luna/, 0.1, 0.5, 0.01, 0.125],
  [/gpt-5\.6-terra/, 2, 12, 0.2, 2.5],
  [/gpt-5\.6-luna/, 0.2, 1.2, 0.02, 0.25],
  [/gpt-5\.[56]|codex-auto-review/, 5, 30, 0.5, 6.25],
  [/gpt-5\.4/, 2.5, 15, 0.25, 0],
  [/gpt-5\.[23]/, 1.75, 14, 0.175, 0],
  [/gpt-5/, 1.25, 10, 0.125, 0],
]
const usd = (model, t) => {
  const p = PRICES.find(([re]) => re.test(model))
  return p ? (t[0] * p[1] + t[1] * p[2] + t[2] * p[3] + t[3] * p[4]) / 1e6 : 0
}

// tools[name] = { k: [input, output, cacheRead, cacheWrite], usd, m: [12 monthly totals] }
const tools = {}
const models = {}
const days = {}
let estimated = 0
const pad = (n) => String(n).padStart(2, '0')
const localDay = (ts) => {
  const d = new Date(ts)
  return Number.isNaN(d.getTime()) ? null : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
function add(tool, day, model, t, cost) {
  if (!day || Number(day.slice(0, 4)) !== YEAR) return
  const n = t[0] + t[1] + t[2] + t[3]
  if (!(n > 0)) return
  const g = (tools[tool] ??= { k: [0, 0, 0, 0], usd: 0, m: Array(12).fill(0) })
  t.forEach((x, i) => (g.k[i] += x))
  g.usd += cost ?? usd(model, t)
  g.m[Number(day.slice(5, 7)) - 1] += n
  models[model] = (models[model] ?? 0) + n
  if (day.length === 10) days[day] = (days[day] ?? 0) + n
}

function* walk(dir) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) yield* walk(p)
    else if (e.isFile()) yield p
  }
}
async function* rows(file, needles) {
  let input
  if (file.endsWith('.zst')) {
    if (!zlib.createZstdDecompress) return void notes.push('Compressed Codex sessions were skipped. Node 22.15 or newer can read them.')
    input = fs.createReadStream(file).pipe(zlib.createZstdDecompress())
  } else input = fs.createReadStream(file)
  for await (const line of readline.createInterface({ input, crlfDelay: Infinity })) {
    if (!needles.some((n) => line.includes(n))) continue
    try {
      yield JSON.parse(line)
    } catch {
      // a line still being written
    }
  }
}

// ── Claude Code ──────────────────────────────────────────────────────────────
// One reply is logged as several lines, one per content block, and every line repeats the reply's
// usage. Keep the largest line per request. Skipping this more than doubles the total.
async function claude() {
  const roots = new Set([
    ...(process.env.CLAUDE_CONFIG_DIR ?? '').split(',').filter(Boolean),
    path.join(HOME, '.claude'),
    path.join(HOME, '.config', 'claude'),
  ])
  const replies = new Map()
  const raw = [0, 0, 0, 0]
  for (const root of roots) {
    for (const file of walk(path.join(root, 'projects'))) {
      if (!file.endsWith('.jsonl')) continue
      for await (const o of rows(file, ['"usage"'])) {
        const m = o.message
        const u = m?.usage
        if (o.type !== 'assistant' || !u || m.model === '<synthetic>') continue
        const t = [u.input_tokens ?? 0, u.output_tokens ?? 0, u.cache_read_input_tokens ?? 0, u.cache_creation_input_tokens ?? 0]
        t.forEach((n, i) => (raw[i] += n))
        const key = o.requestId ?? m.id
        const old = replies.get(key)
        if (!old || t[0] + t[1] + t[2] + t[3] > old.n) replies.set(key, { day: localDay(o.timestamp), model: m.model, t, n: t[0] + t[1] + t[2] + t[3] })
      }
    }
  }

  // Claude Code deletes transcripts after about 30 days. Its own stats file remembers older months, but
  // adds up the repeated lines, so divide by the repeat factor measured on the logs you still have.
  const once = [0, 0, 0, 0]
  for (const r of replies.values()) r.t.forEach((n, i) => (once[i] += n))
  const factor = [2.45, 2.97, 2.4, 2.7].map((d, i) => (replies.size >= 500 && once[i] ? raw[i] / once[i] : d))
  let coveredTo = ''
  for (const root of roots) {
    let s
    try {
      s = JSON.parse(fs.readFileSync(path.join(root, 'stats-cache.json'), 'utf8'))
    } catch {
      continue
    }
    if (!s.modelUsage || !s.dailyModelTokens?.length) continue
    coveredTo = s.lastComputedDate ?? ''
    for (const [model, u] of Object.entries(s.modelUsage)) {
      const byMonth = {}
      let sum = 0
      for (const d of s.dailyModelTokens) {
        const n = d.tokensByModel?.[model] ?? 0
        byMonth[d.date.slice(0, 7)] = (byMonth[d.date.slice(0, 7)] ?? 0) + n
        sum += n
      }
      const t = [u.inputTokens, u.outputTokens, u.cacheReadInputTokens, u.cacheCreationInputTokens].map((n, i) => (n ?? 0) / factor[i])
      for (const [month, n] of Object.entries(byMonth)) {
        if (!n) continue
        const part = t.map((x) => (x * n) / sum)
        add('Claude Code', month, model, part)
        if (Number(month.slice(0, 4)) === YEAR) estimated += part.reduce((a, b) => a + b)
      }
    }
    notes.push(`Claude Code up to ${coveredTo} comes from its stats file, with repeats divided out (about ${factor[2].toFixed(1)}x). Treat that part as an estimate.`)
    break
  }
  for (const r of replies.values()) if (r.day && r.day > coveredTo) add('Claude Code', r.day, r.model, r.t)
}

// ── Codex ────────────────────────────────────────────────────────────────────
// Each session keeps a running total. A helper thread starts with a copy of its parent's, so a step
// whose running total was already seen is a copy, not new work.
async function codex() {
  const root = process.env.CODEX_HOME ?? path.join(HOME, '.codex')
  const steps = []
  for (const dir of ['sessions', 'archived_sessions']) {
    for (const file of walk(path.join(root, dir))) {
      if (!/rollout-.*\.jsonl(\.zst)?$/.test(file)) continue
      let model = 'unknown'
      let prev = null
      for await (const o of rows(file, ['"token_count"', '"turn_context"'])) {
        if (o.type === 'turn_context') {
          model = o.payload?.model ?? model
          continue
        }
        const info = o.payload?.info
        const t = info?.total_token_usage
        if (o.payload?.type !== 'token_count' || !t || (prev && t.total_tokens === prev.total_tokens)) continue
        const fresh = !prev || t.total_tokens < prev.total_tokens
        const get = (k) => (fresh ? ((info.last_token_usage ?? t)[k] ?? 0) : Math.max(0, (t[k] ?? 0) - (prev[k] ?? 0)))
        const read = get('cached_input_tokens')
        steps.push({ ts: o.timestamp, model, id: `${t.input_tokens},${t.cached_input_tokens},${t.output_tokens}`, t: [get('input_tokens') - read, get('output_tokens'), read, 0] })
        prev = t
      }
    }
  }
  steps.sort((a, b) => (a.ts < b.ts ? -1 : 1))
  const seen = new Set()
  for (const s of steps) {
    if (seen.has(s.id)) continue
    seen.add(s.id)
    add('Codex', localDay(s.ts), s.model, s.t)
  }
}

// ── omp ──────────────────────────────────────────────────────────────────────
async function omp() {
  const seen = new Set()
  for (const file of walk(path.join(HOME, '.omp', 'agent', 'sessions'))) {
    if (!file.endsWith('.jsonl')) continue
    for await (const o of rows(file, ['"usage"'])) {
      const m = o.type === 'model_usage' ? o : o.message?.role === 'assistant' ? o.message : null
      const key = m?.responseId ?? `${o.id}${o.timestamp}`
      if (!m?.usage || m.provider === 'cursor' || seen.has(key)) continue // Cursor's own export has those
      seen.add(key)
      add('omp', localDay(o.timestamp), m.model, [m.usage.input ?? 0, m.usage.output ?? 0, m.usage.cacheRead ?? 0, m.usage.cacheWrite ?? 0])
    }
  }
}

// ── Cursor ───────────────────────────────────────────────────────────────────
function csv(text) {
  const out = [[]]
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') cell += text[++i]
      else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === ',' || c === '\n') {
      out.at(-1).push(cell.replace(/\r$/, ''))
      cell = ''
      if (c === '\n') out.push([])
    } else cell += c
  }
  if (cell) out.at(-1).push(cell)
  return out.filter((r) => r.length > 1)
}
function cursor(file) {
  const [head, ...body] = csv(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  const col = (re) => head.findIndex((h) => re.test(h))
  const c = { date: col(/^date/i), model: col(/^model/i), write: col(/input.*w\/ cache|cache write/i), input: col(/input.*w\/o cache|^input tokens/i), read: col(/cache read/i), out: col(/output/i), cost: col(/^cost/i) }
  if (c.date < 0 || c.input < 0 || c.out < 0) throw new Error(`${file} does not look like Cursor's usage export. Columns found: ${head.join(', ')}`)
  const num = (r, i) => (i < 0 ? 0 : Number(String(r[i] ?? '').replace(/[$,]/g, '')) || 0)
  for (const r of body) {
    const model = r[c.model] || 'cursor'
    const t = [num(r, c.input), num(r, c.out), num(r, c.read), num(r, c.write)]
    add('Cursor', localDay(r[c.date]), model, t, num(r, c.cost) || usd(model, t))
  }
}

await claude()
await codex()
await omp()
all('--cursor').forEach(cursor)
if (!all('--cursor').length) notes.push('Cursor is not included. Export the CSV from cursor.com/dashboard and pass it with --cursor.')

let from = Object.keys(days).sort()[0]
for (const file of all('--add')) {
  const o = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (o.year !== YEAR) throw new Error(`${file} is for ${o.year}, not ${YEAR}`)
  for (const [name, g] of Object.entries(o.tools)) {
    const x = (tools[name] ??= { k: [0, 0, 0, 0], usd: 0, m: Array(12).fill(0) })
    g.k.forEach((n, i) => (x.k[i] += n))
    g.m.forEach((n, i) => (x.m[i] += n))
    x.usd += g.usd
  }
  for (const [model, n] of o.models) models[model] = (models[model] ?? 0) + n
  estimated += o.estimated ?? 0
}

const total = Object.values(tools).reduce((s, g) => s + g.k.reduce((a, b) => a + b), 0)
if (!total) {
  console.log(`No ${YEAR} usage found on this computer.`)
  process.exit(1)
}
const round = Math.round
const result = {
  v: 1,
  year: YEAR,
  name: String(opt('--name', '')).slice(0, 40),
  tools: Object.fromEntries(
    Object.entries(tools)
      .sort((a, b) => b[1].m.reduce((x, y) => x + y) - a[1].m.reduce((x, y) => x + y))
      .map(([n, g]) => [n, { k: g.k.map(round), usd: round(g.usd), m: g.m.map(round) }]),
  ),
  models: Object.entries(models).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([m, n]) => [m, round(n)]),
  peak: Object.entries(days).sort((a, b) => b[1] - a[1]).map(([d, n]) => [d, round(n)])[0] ?? null,
  estimated: round(estimated),
}
const out = opt('--out', `ai-wrapped-${YEAR}.json`)
fs.writeFileSync(out, JSON.stringify(result, null, 1))

const short = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(0)}K` : String(round(n)))
const line = (name, k, cost) => console.log([name.padEnd(13), ...[...k, k.reduce((a, b) => a + b)].map((n) => short(n).padStart(10)), `$${round(cost).toLocaleString('en-US')}`.padStart(10)].join(''))
console.log(`\nAI Wrapped ${YEAR}${from ? `, dated logs since ${from}` : ''}\n`)
console.log(['', 'input', 'output', 'cache read', 'cache write', 'total', 'API value'].map((h, i) => (i ? h.padStart(i === 4 ? 11 : 10) : h.padEnd(12))).join(''))
for (const [name, g] of Object.entries(result.tools)) line(name, g.k, g.usd)
line('Everything', [0, 1, 2, 3].map((i) => Object.values(result.tools).reduce((s, g) => s + g.k[i], 0)), Object.values(result.tools).reduce((s, g) => s + g.usd, 0))
console.log('')
for (const n of new Set(notes)) console.log(`* ${n}`)
console.log(`\nSaved ${out}\nYour card: https://shawnos.ai/wrapped#w=${Buffer.from(JSON.stringify(result)).toString('base64url')}\n`)
