#!/usr/bin/env node
// AI Wrapped: counts the tokens you ran through Claude Code, Codex, Cursor and omp this year.
//
//   curl -O https://shawnos.ai/wrapped/ai-wrapped.mjs
//   node ai-wrapped.mjs --name "Your Name"
//
// It reads log files on your computer, prints totals and writes an animated chart of your year
// (ai-wrapped-<year>.html, with a Save video button). It makes no network requests.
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
  console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 18).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'))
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
const days = {} // days[tool][yyyy-mm-dd]
let estimated = 0
let guessedTo = ''
const prompts = {} // prompts typed into Claude Code per day
let gaps = [] // [first mm-dd, last mm-dd, prompts] where the logs are gone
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
  ;(days[tool] ??= {})[day] = (days[tool][day] ?? 0) + n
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

  for (const root of roots) {
    if (!fs.existsSync(path.join(root, 'history.jsonl'))) continue
    for await (const o of rows(path.join(root, 'history.jsonl'), ['"timestamp"'])) {
      const day = localDay(o.timestamp)
      if (day && Number(day.slice(0, 4)) === YEAR) prompts[day] = (prompts[day] ?? 0) + 1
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
      const perDay = s.dailyModelTokens.map((d) => [d.date, d.tokensByModel?.[model] ?? 0])
      const sum = perDay.reduce((x, [, n]) => x + n, 0)
      const t = [u.inputTokens, u.outputTokens, u.cacheReadInputTokens, u.cacheCreationInputTokens].map((n, i) => (n ?? 0) / factor[i])
      for (const [day, n] of perDay) {
        if (!n) continue
        const part = t.map((x) => (x * n) / sum)
        add('Claude Code', day, model, part)
        if (Number(day.slice(0, 4)) !== YEAR) continue
        estimated += part.reduce((a, b) => a + b)
        if (day > guessedTo) guessedTo = day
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

// Logos belong to their owners. Fonts: Archivo Black and JetBrains Mono, SIL Open Font License 1.1.
const ART = {
  big: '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',
  mono: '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',
  logos: {
    claude: { box: 24, d: 'M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z' },
    clawd: { box: 24, d: 'M20.998 10.949H24v3.102h-3v3.028h-1.487V20H18v-2.921h-1.487V20H15v-2.921H9V20H7.488v-2.921H6V20H4.487v-2.921H3V14.05H0V10.95h3V5h17.998v5.949zM6 10.949h1.488V8.102H6v2.847zm10.51 0H18V8.102h-1.49v2.847z' },
    codex: { box: 24, d: 'M8.086.457a6.105 6.105 0 013.046-.415c1.333.153 2.521.72 3.564 1.7a.117.117 0 00.107.029c1.408-.346 2.762-.224 4.061.366l.063.03.154.076c1.357.703 2.33 1.77 2.918 3.198.278.679.418 1.388.421 2.126a5.655 5.655 0 01-.18 1.631.167.167 0 00.04.155 5.982 5.982 0 011.578 2.891c.385 1.901-.01 3.615-1.183 5.14l-.182.22a6.063 6.063 0 01-2.934 1.851.162.162 0 00-.108.102c-.255.736-.511 1.364-.987 1.992-1.199 1.582-2.962 2.462-4.948 2.451-1.583-.008-2.986-.587-4.21-1.736a.145.145 0 00-.14-.032c-.518.167-1.04.191-1.604.185a5.924 5.924 0 01-2.595-.622 6.058 6.058 0 01-2.146-1.781c-.203-.269-.404-.522-.551-.821a7.74 7.74 0 01-.495-1.283 6.11 6.11 0 01-.017-3.064.166.166 0 00.008-.074.115.115 0 00-.037-.064 5.958 5.958 0 01-1.38-2.202 5.196 5.196 0 01-.333-1.589 6.915 6.915 0 01.188-2.132c.45-1.484 1.309-2.648 2.577-3.493.282-.188.55-.334.802-.438.286-.12.573-.22.861-.304a.129.129 0 00.087-.087A6.016 6.016 0 015.635 2.31C6.315 1.464 7.132.846 8.086.457zm-.804 7.85a.848.848 0 00-1.473.842l1.694 2.965-1.688 2.848a.849.849 0 001.46.864l1.94-3.272a.849.849 0 00.007-.854l-1.94-3.393zm5.446 6.24a.849.849 0 000 1.695h4.848a.849.849 0 000-1.696h-4.848z' },
    cursor: { box: 24, d: 'M22.106 5.68L12.5.135a.998.998 0 00-.998 0L1.893 5.68a.84.84 0 00-.419.726v11.186c0 .3.16.577.42.727l9.607 5.547a.999.999 0 00.998 0l9.608-5.547a.84.84 0 00.42-.727V6.407a.84.84 0 00-.42-.726zm-.603 1.176L12.228 22.92c-.063.108-.228.064-.228-.061V12.34a.59.59 0 00-.295-.51l-9.11-5.26c-.107-.062-.063-.228.062-.228h18.55c.264 0 .428.286.296.514z' },
    openai: { box: 24, d: 'M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z' },
    grok: { box: 24, d: 'M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815' },
    gemini: { box: 24, d: 'M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z' },
    omp: { box: 64, d: 'M10 14h45v9h-9v33h-9V23h-9v22h-9V23h-9z' },
  },
  stages: [
    { at: 0, ember: null, png: 'iVBORw0KGgoAAAANSUhEUgAAADQAAABACAMAAABiFaQOAAAAkFBMVEUAAADmfk385KHngU+uSUQ5Bgn836ropnCyU06CNTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACKht4zAAAAMHRSTlMA////////////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACxt8v8AAACYklEQVR42p2X2aLqIAxFTUOE/v8PXzIRxtpz81CrZbkzEfHz2Rq5fd5aXQsAhe1+y7EAmsE7qCMQxH5jQQiTxJ6xXoUZ5+4nisq3GuIg90OLvt+Aqg5C+HiiKHcQTJEdPCQTGt1jK0cPaw4WBvx60nIIpzy0ZGzC4mQPCIC/RL1+Qtd1cbHCvQUiWqKvkCTdBDetUaE5HlbSzpDuWCG60SEWkJqqUr3JF0PqYZ/BERqU+CakurCY6dzSMARiUYHXbhqykMVB0ESIl5p2HKExcwohqHtg7xCmtNMm2SbB95du4GlDkgpYS/eQVUt3CCyQrtGnbblcsu1grHcBkZdFQ9b1YYbgpZCViqxbFFsgdY3vSqSidpBFilcEP0hxQtnNHaQPT+ZNcRuEWgkLbGt90l3JEof4xBjEFMWuAdxTCBNERYUAIxm/oYRPsQyWs9b3r1A2CP5TqbN3Md09hC+h1BGnpsBd9oRABDxGs4Okiw79oO2Ka3FjS+U5F2guZxwg2+bh/eKYYiUg0jnajZBdEoQfuhzbfPMFfm0U16Kbl/qDAZYg9TPbLAcfnTIlyqSEUWFf1g1ahVLqoaGNcIRgHpY+Y6kXQl1kv4SqjH1lY1gODdua0D/ZQ8U6r83k3i+F0gylVHxeQwshgtlEpFQyocXPEyOQ7409lFZIKe70quhq+Yrv0LKW8aRDTCWB2uGw1QDhvvl5KcvpQyh2o8BkPL45V6UsBzH9Lhj2vlyt45jZnPaSpSOYvj58Rt8d+Oyxlxlbiz4dmYnS0Z5OvvRnRI7/970SP/870KL27i8KjbYu+Aestxx6nZUAbAAAAABJRU5ErkJggg==' },
    { at: 100000000, ember: [0.04, 0.7], png: 'iVBORw0KGgoAAAANSUhEUgAAADwAAABMCAMAAAAGACSBAAAAkFBMVEUAAAD5fDvORhwWAwT75qH6gzkiAQb4mXlBDA7JVC74xXjebTmkXXKCLSTxgkTaUR33fkaqS2oAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJSYvCAAAAMHRSTlMA//////////////////////8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABoPzxlAAADIUlEQVR42s2Y0bajIAxFi5EQpODM///sJIgIAtL2ac5qV3u12wMBQrivVxaIXg96uk+iRxhxBIMWDW+z7660gincbV6C+02/YHDOQQ/WAnfbnmGQb4gdeJfrWnWejAmGIbwsWnuvdcAWlgezCLELM05KyS8eYD2MOqA74E6zl2VXNSzROcW9QUCSe6515i4t0itdRF0dCulTIZHvwz7Sqe1O3BLCI5TkvR9MQ4kzZvOAKjNZ8lTqxTI9gJK5ohO4P0C58RQXd61b10KexmuHm64mggd2Cof+yv4MVv21JahTc4Xeupv4npHUql053s/g6ytBb4o+weHCv4B1M13uMD7C6ieYo3QF6hdn9Z2zVoEli1mXy/JD5xA3IGjXxXGV8BFe13cP5usRht9gmsNq0Gybmv3fwOX0NCY8wtqOnQ3raajk9tBZ4PfbOmt7s+uPmcLGDOfm17DjDWOZwpkO32SxtF99tqyuAgGSEr1/x2Lso0+D9YE5ZtScQhy1XPeN4S1DKhIYPvI+N0qgkxWapJaY4Ta3mU7URFrMM97IOt6LXF4T4As20uYBXmJtU1fKmRVd3eY97y6idpMqYAAbt8k43j0YWtpk32qHDVspCRZRS5NUbOJbxXVdbQmvkq87JUkqtGtfgeMrvkUCl2Uvx/7KJRW6rRGzF8u092UtxT3J9qrne4d9ntha84X9rGaqbLEdzbW2YGO7VSo/ZV9Yt23fa9hSghllxSe08B6EPWGo4MxZa7vOXGMLfEQfR84D+LUfqThVvQdZwLawL+Az3LuLO3U89AD+tUdVfQTMHtG+O3uoDh5sHvMDkrdSj3uVm30bK9nVoSo38/AsJCW+v4bqhAvnemVIhX7CRQrJ47zW44xtvm7hYPK0LrvcnE9yvVqVFZxU1krbZoocdCuz68Qn8HaDw0LdE24DC73xa0sf/IVvwuBgI/keqUq5QpqUCYJbRnCcYpxiatgUaeRoFjz9S6GE98VfWiZwPeYc++MQGqfc9zDkaznpv6Yw1zGcoy1VcDyEIkxoJctK3lhNAv4bJzDPNhvhcmOBrNdEH//yH6PuLsYMLFsWAAAAAElFTkSuQmCC' },
    { at: 1000000000, ember: [0.08, 0.68], png: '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' },
    { at: 10000000000, ember: [0.155, 0.62], png: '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' },
    { at: 25000000000, ember: [0.16, 0.68], png: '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' },
  ],
}

// ── The film ─────────────────────────────────────────────────────────────────
// Runs in the browser, inside the page this writes. Every frame is a function of time alone.
async function film(D, ART) {
  const W = 1080, H = 1350, L = 72, R = 1008
  const INK = '#1d1411', CREAM = '#fff1df', CLAY = '#d97757', VIOLET = '#5a48e0', SUN = '#ffc52e', PINK = '#ff8fb8', GREEN = '#0f5c4b', NIGHT = '#0d1117'
  const HEAT = ['#1b222c', '#0e4429', '#006d32', '#26a641', '#39d353']
  const BIG = 'Wrapped, "Arial Black", Impact, sans-serif', MONO = 'WrappedMono, ui-monospace, Menlo, Consolas, monospace'
  const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')
  const canvas = document.querySelector('canvas')
  const ctx = canvas.getContext('2d')
  for (const [name, data] of [['Wrapped', ART.big], ['WrappedMono', ART.mono]]) {
    document.fonts.add(await new FontFace(name, `url(data:font/woff2;base64,${data})`).load())
  }
  const tint = (img, color) => {
    const c = document.createElement('canvas')
    ;[c.width, c.height] = [img.width, img.height]
    const x = c.getContext('2d')
    x.drawImage(img, 0, 0)
    x.globalCompositeOperation = 'source-in'
    x.fillStyle = color
    x.fillRect(0, 0, c.width, c.height)
    return c
  }
  const sprites = await Promise.all(ART.stages.map(async ({ png }) => {
    const img = new Image()
    img.src = `data:image/png;base64,${png}`
    await img.decode()
    return { img, light: tint(img, CREAM), dark: tint(img, INK) }
  }))

  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
  const out = (x) => 1 - (1 - clamp(x)) ** 4
  const both = (x) => ((x = clamp(x)), x * x * (3 - 2 * x))
  const mix = (a, b, k) => a + (b - a) * k
  const spring = (x) => (x <= 0 ? 0 : 1 - Math.exp(-7 * x) * Math.cos(11 * x))
  const sum = (a) => a.reduce((x, y) => x + y, 0)
  const noise = (i) => ((Math.sin(i * 127.1 + 11.7) * 43758.5453) % 1 + 1) % 1
  const short = (n, d = 1) => (n >= 1e9 ? `${(n / 1e9).toFixed(d)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(n < 1e8 ? 1 : 0)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : `${Math.round(n)}`)
  const words = (n) => (n >= 1e9 ? [(n / 1e9).toFixed(1), 'billion'] : n >= 1e6 ? [(n / 1e6).toFixed(1), 'million'] : [Math.round(n).toLocaleString('en-US'), ''])
  const modelName = (m) => {
    const s = m.split('/').at(-1).replace(/^claude-/, '').replace(/-\d{8}$/, '')
    if (/^(gpt|o\d)/.test(s)) return s.replace(/^gpt-/, 'GPT-').replace(/-(\w)/g, (_, c) => (/\d/.test(c) ? `-${c}` : ` ${c.toUpperCase()}`))
    return s.replace(/(\d)-(\d)/, '$1.$2').replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
  }
  const maker = (m) => (/claude|opus|sonnet|haiku|fable/.test(m) ? 'claude' : /gpt|codex/.test(m) ? 'openai' : /grok/.test(m) ? 'grok' : /gemini/.test(m) ? 'gemini' : '')
  const LOGO = { 'Claude Code': 'clawd', Codex: 'codex', Cursor: 'cursor', omp: 'omp' }
  const TONE = { 'Claude Code': '#e27f5c', omp: '#9a8cff', Cursor: '#fff1df', Codex: '#ffc52e' }

  // ── the numbers
  const names = Object.keys(D.tools).sort((a, b) => sum(D.tools[b].k) - sum(D.tools[a].k)).slice(0, 5)
  const tone = (name, k) => TONE[name] ?? ['#4fc3a1', '#ff8fb8'][k % 2]
  const keys = names.flatMap((t) => Object.keys(D.d[t] ?? {})).sort()
  const gaps = (D.g ?? []).filter(([, b]) => b >= keys[0])
  const days = []
  for (let d = new Date(`${D.year}-${keys[0]}T12:00:00Z`); ; d = new Date(+d + 864e5)) {
    const key = d.toISOString().slice(5, 10)
    const v = names.map((t) => D.d[t]?.[key] ?? 0)
    days.push({ key, v, n: sum(v), m: d.getUTCMonth(), date: d.getUTCDate(), label: `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`, lost: gaps.some(([a, b]) => key >= a && key <= b) })
    if (key >= keys.at(-1)) break
  }
  const N = days.length
  const share = names.map((t) => sum(D.tools[t].k))
  const kinds = [0, 1, 2, 3].map((i) => sum(Object.values(D.tools).map((t) => t.k[i])))
  const total = sum(kinds)
  const usd = sum(Object.values(D.tools).map((t) => t.usd))
  const best = days.reduce((a, d) => (d.n > a.n && `${D.year}-${d.key}` > (D.e ?? '') ? d : a), { n: 0 })
  const top = Math.max(...days.map((d) => d.n))
  const active = days.filter((d) => d.n > 0)
  const usual = active.map((d) => d.n).sort((a, b) => a - b)[Math.floor(active.length / 2)]
  const running = [0]
  days.forEach((d, i) => running.push(running[i] + d.n))
  const hikes = []
  for (const i of days.map((_, i) => i).sort((a, b) => days[b].n - days[a].n)) {
    if (hikes.length < 6 && days[i].n > top * 0.15 && hikes.every((h) => Math.abs(h - i) >= Math.max(3, Math.round(N / 16)))) hikes.push(i)
  }
  const main = names[0] === 'Claude Code' ? 'claude' : LOGO[names[0]] ?? 'claude'

  // ── drawing helpers
  const paths = {}
  const logo = (name, cx, cy, size, color, turn = 0) => {
    const art = ART.logos[name]
    if (!art || size <= 0) return
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(turn)
    ctx.scale(size / art.box, size / art.box)
    ctx.translate(-art.box / 2, -art.box / 2)
    ctx.fillStyle = color
    ctx.fill((paths[name] ??= new Path2D(art.d)), 'evenodd')
    ctx.restore()
  }
  const font = (px, face = BIG) => (ctx.font = `${px}px ${face}`)
  const fit = (s, px, width, face = BIG) => (font(px, face), Math.min(px, (px * width) / ctx.measureText(s).width))
  const text = (s, x, y, px, color, { face = BIG, align = 'left', alpha = 1 } = {}) => {
    if (alpha <= 0) return
    ctx.globalAlpha = clamp(alpha)
    font(px, face)
    ctx.textAlign = align
    ctx.fillStyle = color
    ctx.fillText(s, x, y)
    ctx.globalAlpha = 1
  }
  // Words land one after another, each from slightly too big.
  const say = (s, x, y, px, color, t, { gap = 0.09, align = 'left', face = BIG } = {}) => {
    font(px, face)
    const space = ctx.measureText(' ').width
    const list = s.split(' ').map((w) => [w, ctx.measureText(w).width])
    let at = align === 'center' ? x - (sum(list.map(([, w]) => w)) + space * (list.length - 1)) / 2 : x
    list.forEach(([w, width], i) => {
      const k = out((t - i * gap) / 0.32)
      if (k > 0) {
        ctx.save()
        ctx.translate(at + width / 2, y - px * 0.35)
        ctx.scale(mix(1.5, 1, k), mix(1.5, 1, k))
        text(w, 0, px * 0.35, px, color, { face, align: 'center', alpha: k * 2 })
        ctx.restore()
      }
      at += width + space
    })
  }
  // Text rises out of a hidden edge.
  const rise = (s, x, y, px, color, t, opts = {}) => {
    const k = out(t / 0.55)
    if (k <= 0) return
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, y - px * 0.95, W, px * 1.22)
    ctx.clip()
    text(s, x, y + (1 - k) * px * 1.2, px, color, opts)
    ctx.restore()
  }
  const ground = (color, dots = 'rgba(29,20,17,0.09)') => {
    ctx.fillStyle = color
    ctx.fillRect(0, 0, W, H)
    ctx.fillStyle = dots
    for (let y = 15; y < H; y += 30) for (let x = 15; x < W; x += 30) ctx.fillRect(x, y, 3, 3)
  }
  const tile = (name, x, y, size, k = 1) => {
    if (k <= 0) return
    const s = size * k, cx = x + size / 2, cy = y + size / 2
    ctx.fillStyle = INK
    ctx.beginPath()
    ctx.roundRect(cx - s / 2, cy - s / 2, s, s, s * 0.22)
    ctx.fill()
    if (LOGO[name]) logo(LOGO[name], cx, cy, s * 0.62, tone(name, 0))
    else text(name[0].toUpperCase(), cx, cy + s * 0.2, s * 0.55, CREAM, { align: 'center' })
  }

  // ── the creature: grows as the tokens add up
  const LAST = ART.stages.length - 1
  const stageAt = (n) => ART.stages.reduce((b, s, i) => (n >= s.at ? i : b), 0)
  const finalStage = stageAt(total)
  const creature = (stage, cx, feet, high, { t = 0, squash = 0, shape, outline, alpha = 1 } = {}) => {
    const { img, light, dark } = sprites[stage], { ember } = ART.stages[stage]
    const k = high / img.height, w = img.width * k
    ctx.save()
    ctx.imageSmoothingEnabled = false
    ctx.globalAlpha = clamp(alpha)
    ctx.translate(cx, feet)
    ctx.scale(1 + squash * 0.6, 1 - squash)
    if (outline) for (const [x, y] of [[-4, 0], [4, 0], [0, -4], [0, 4]]) ctx.drawImage(light, -w / 2 + x, -high + y, w, high)
    ctx.drawImage(shape === 'light' ? light : shape === 'dark' ? dark : img, -w / 2, -high, w, high)
    // sparks off the tail
    if (ember && !shape) for (let q = 0; q < 5; q++) {
      const life = (t * 1.3 + q / 5) % 1, size = Math.max(4, high * 0.022) * (1 - life)
      ctx.fillStyle = stage === LAST ? ['#d9a3ff', '#a02bd6'][q % 2] : [SUN, '#ff8a3c'][q % 2]
      ctx.fillRect(-w / 2 + ember[0] * w + (noise(q + Math.floor(t * 1.3 + q / 5) * 7) - 0.5) * high * 0.1, -high + ember[1] * high - life * high * 0.17, size, size)
    }
    ctx.restore()
  }
  const rays = (cx, cy, size, color, turn) => logo('claude', cx, cy, size, color, turn)

  // ── 1. cover: every tool fills the screen, then they line up
  const SKIN = { 'Claude Code': [CLAY, CREAM, 'claude'], omp: [VIOLET, CREAM, 'omp'], Cursor: [CREAM, INK, 'cursor'], Codex: [SUN, INK, 'codex'] }
  function cover(t) {
    ground(INK, 'rgba(255,241,223,0.06)')
    const n = names.length, cols = n < 4 ? 1 : 2, lines = Math.ceil(n / cols), dock = Math.min(216, (R - L - (n - 1) * 24) / n)
    rise('THE AI', L, 580, 196, CREAM, t - 1.75)
    rise('WRAPPED', L, 772, fit('WRAPPED', 196, R - L), CREAM, t - 1.88)
    rise(`${D.year}`, L, 1096, fit(`${D.year}`, 400, R - L), CLAY, t - 2.02)
    text(D.name || 'here are the numbers', L, 1196, D.name ? fit(D.name, 54, R - L) : 34, CREAM, { face: D.name ? BIG : MONO, alpha: (t - 2.35) / 0.25 })
    if (D.name) text('here are the numbers', L, 1246, 30, '#cdb8aa', { face: MONO, alpha: (t - 2.5) / 0.25 })
    names.forEach((name, i) => {
      const [bg, fg, mark] = SKIN[name] ?? [PINK, INK, '']
      const col = i % cols, row = Math.floor(i / cols), wide = i === n - 1 && n % cols ? W : W / cols
      const k = both((t - 1.15 - i * 0.07) / 0.55)
      const x = mix(col * (W / cols), L + i * (dock + 24), k), y = mix(row * (H / lines), 110, k), w = mix(wide, dock, k), h = mix(H / lines, dock, k)
      ctx.fillStyle = bg
      ctx.beginPath()
      ctx.roundRect(x, y, w + (k ? 0 : 1), h + (k ? 0 : 1), 44 * k)
      ctx.fill()
      const beat = spring((t + 0.32 - i * 0.16) * 1.3), size = Math.min(w, h) * 0.6 * mix(0.5, 1, beat)
      if (mark) logo(mark, x + w / 2, y + h / 2, size, fg, mark === 'claude' ? (1 - out((t + 0.3) / 1.6)) * -3 : (1 - beat) * -0.5)
      else text(name[0].toUpperCase(), x + w / 2, y + h / 2 + size * 0.35, size, fg, { align: 'center' })
    })
  }

  // ── 2. the number, over a year of days
  const sorted = active.map((d) => d.n).sort((a, b) => a - b)
  const quarter = [0.25, 0.5, 0.75].map((q) => sorted[Math.floor(sorted.length * q)])
  const heat = (n) => (n <= 0 ? 0 : 1 + quarter.filter((q) => n > q).length)
  const byKey = Object.fromEntries(days.map((d) => [d.key, d]))
  const jan1 = new Date(`${D.year}-01-01T12:00:00Z`), firstDay = jan1.getUTCDay()
  const year = []
  for (let d = jan1; d.getUTCFullYear() === D.year; d = new Date(+d + 864e5)) {
    const key = d.toISOString().slice(5, 10), i = year.length + firstDay
    year.push({ key, week: Math.floor(i / 7), row: i % 7, m: d.getUTCMonth(), date: d.getUTCDate(), level: heat(byKey[key]?.n ?? 0), lost: gaps.some(([a, b]) => key >= a && key <= b) })
  }
  const square = (d, x, y, size, k) => {
    if (k <= 0) return
    const s = size * Math.min(k, 1.2)
    ctx.beginPath()
    ctx.roundRect(x + (size - s) / 2, y + (size - s) / 2, s, s, size * 0.2)
    ctx.fillStyle = HEAT[d.level]
    ctx.fill()
    if (d.lost && !d.level) {
      ctx.strokeStyle = 'rgba(255,143,184,0.65)'
      ctx.lineWidth = Math.max(1, size * 0.08)
      ctx.stroke()
    }
  }
  // Two half-years stacked, so each day is big enough to see on a phone.
  function calendar(t, top) {
    const step = (R - L) / 27, half = 27
    for (const part of [0, 1]) {
      const y0 = top + part * (step * 7 + 62)
      year.forEach((d) => {
        if ((d.week >= half ? 1 : 0) !== part) return
        const x = L + (d.week % half) * step, y = y0 + d.row * step
        ctx.fillStyle = HEAT[0]
        square({ level: 0 }, x, y, step - 5, clamp(t / 0.3))
        const i = year.indexOf(d)
        square(d, x, y, step - 5, spring((t - 0.35 - (i / year.length) * 2.3 - noise(i) * 0.15) * 1.5))
        if (d.date === 1 ? !(part === 0 && d.week === half - 1) : part === 1 && d.week === half && d.row === 0) text(MONTHS[d.m], x + (d.row ? step : 0), y0 - 14, 24, '#8b949e', { face: MONO, alpha: t / 0.3 })
      })
    }
    const y = top + step * 14 + 62 + 34
    text('Less', R - 292, y + 21, 23, '#8b949e', { face: MONO, alpha: t / 0.3 })
    HEAT.forEach((_, i) => square({ level: i }, R - 222 + i * 31, y, 26, clamp(t / 0.3)))
    text('More', R, y + 21, 23, '#8b949e', { face: MONO, align: 'right', alpha: t / 0.3 })
    if (gaps.length) {
      square({ level: 0, lost: true }, L, y, 26, clamp(t / 0.3))
      text('logs deleted', L + 40, y + 21, 23, '#8b949e', { face: MONO, alpha: t / 0.3 })
    }
  }
  function count(t) {
    ground(NIGHT, 'rgba(255,255,255,0.025)')
    calendar(t - 0.2, 668)
    const hello = D.name ? `${D.name.split(' ')[0]}, you ran` : 'You ran'
    say(hello, L, 146, fit(hello, 62, R - L), CREAM, t - 0.25)
    const full = Math.round(total).toLocaleString('en-US'), wide = (s) => sum([...s].map((c) => (c === ',' ? 0.34 : 0.72)))
    const px = Math.min(220, (R - L) / wide(full)), slam = t - 2.75
    if (slam < 0) {
      let x = L
      ;[...full].forEach((c, i) => {
        const w = (c === ',' ? 0.34 : 0.72) * px, stop = 0.9 + i * 0.12
        if (c === ',') text(c, x + w / 2, 340, px, CREAM, { align: 'center', alpha: (t - 0.5) / 0.2 })
        else {
          const roll = Number(c) + (1 - out((t - 0.4) / stop)) * (14 + i * 2), base = Math.floor(roll), f = roll - base
          ctx.save()
          ctx.beginPath()
          ctx.rect(x, 340 - px * 0.86, w, px * 1.02)
          ctx.clip()
          for (const s of [0, 1]) text(`${(base + s) % 10}`, x + w / 2, 340 + (f - s) * px, px, CREAM, { align: 'center', alpha: (t - 0.4) / 0.15 })
          ctx.restore()
        }
        x += w
      })
    } else {
      const [a, b] = words(total), k = out(slam / 0.35), size = fit(a, 330, R - L)
      const shake = (1 - clamp(slam / 0.35)) * 16
      ctx.save()
      ctx.translate(Math.sin(slam * 90) * shake, Math.cos(slam * 70) * shake)
      ctx.translate(L + 380, 404)
      ctx.scale(mix(1.3, 1, k), mix(1.3, 1, k))
      text(a, -390, 0, size, CREAM)
      ctx.restore()
      rise(`${b} tokens`.trim(), L, 506, fit(`${b} tokens`.trim(), 96, R - L), HEAT[4], slam - 0.12)
      const books = Math.round((total * 0.75) / 9e4)
      if (books >= 2) text(`about ${(books >= 1000 ? Math.round(books / 1000) * 1000 : books).toLocaleString('en-US')} novels of text`, L, 566, 30, '#8b949e', { face: MONO, alpha: (slam - 0.6) / 0.3 })
    }
  }

  // ── 3. day by day, with the creature riding the bars
  const evolves = ART.stages.flatMap((s, k) => (k && k < Math.max(finalStage, 1) ? [running.findIndex((n) => n >= s.at) - 1] : [])).filter((i) => i >= 0)
  const RUN = 9.4, C0 = 0.9, ZOOM = C0 + RUN + 0.15
  const reach = [0]
  days.forEach((_, i) => reach.push(reach[i] + 6 / N + (hikes.includes(i) ? 0.4 : 0) + (evolves.includes(i) ? 0.75 : 0)))
  const headAt = (t) => {
    const at = clamp((t - C0) / RUN) * reach[N]
    let i = 0
    while (i < N - 1 && reach[i + 1] <= at) i++
    return i + clamp((at - reach[i]) / (reach[i + 1] - reach[i]))
  }
  const arrive = (i) => C0 + (reach[i] / reach[N]) * RUN
  const VIEW = Math.min(64, N)
  const leftAt = (h) => clamp(h - VIEW * 0.7, 0, N - VIEW * 0.86)
  const FPS = 60, scale = [], ride = []
  for (let f = 0, y = 0, r = 0; f <= (ZOOM + 3) * FPS; f++) {
    const t = f / FPS, h = headAt(t)
    let want = top * 0.03
    for (let i = Math.floor(leftAt(h)); i < h; i++) want = Math.max(want, days[i].n * out((t - arrive(i)) / 0.4))
    y = Math.max(y ? y + (want * 1.45 - y) * (want * 1.45 > y ? 0.14 : 0.03) : want * 1.45, want * 1.32)
    scale.push(y)
    const i = Math.min(N - 1, Math.floor(h)), here = days[i].n * out((t - arrive(i)) / 0.4)
    r = here > r ? r + (here - r) * 0.45 : r + (here - r) * 0.09
    ride.push(r / y)
  }
  const grown = evolves.map((i) => arrive(i) + 0.1)
  function chart(t) {
    ground(INK, 'rgba(255,241,223,0.05)')
    const h = headAt(t), i = Math.min(N - 1, Math.floor(h)), f = clamp(Math.round(t * FPS), 0, scale.length - 1)
    const zoom = both((t - ZOOM) / 1.1)
    const left = mix(leftAt(h), 0, zoom), span = mix(VIEW, N, zoom), max = mix(scale[f], top * 1.22, zoom)
    const y0 = 1120, y1 = 440
    const X = (d) => L + ((d - left) / span) * (R - L), Y = (n) => y0 - (n / max) * (y0 - y1)
    const now = t < C0 ? 0 : running[i] + days[i].n * (h >= N ? 1 : h - i)

    say('Day by day', L, 170, 92, CREAM, t - 0.2)
    text(short(now), R, 290, 92, CLAY, { align: 'right', alpha: (t - 0.5) / 0.3 })
    text(days[i].label, L, 286, 54, CREAM, { alpha: (t - 0.5) / 0.3 })

    const slot = (R - L) / span
    ctx.save()
    ctx.beginPath()
    ctx.rect(L - 4, 0, R - L + 40, H)
    ctx.clip()
    // stretches where the logs are gone
    for (const [a, b] of gaps) {
      const from = Math.max(0, days.findIndex((d) => d.key >= a)), to = Math.min(h, days.findLastIndex((d) => d.key <= b) + 1)
      if (to <= from) continue
      const xa = Math.max(L - 4, X(from)), xb = X(to)
      if (xb <= L) continue
      ctx.save()
      ctx.beginPath()
      ctx.rect(xa, y1 + 170, xb - xa, y0 - y1 - 170)
      ctx.clip()
      ctx.strokeStyle = 'rgba(255,143,184,0.4)'
      ctx.lineWidth = 3
      const shift = X(from) % 22
      for (let x = xa - 700 - (xa % 22) + shift; x < xb; x += 22) {
        ctx.beginPath()
        ctx.moveTo(x, y0)
        ctx.lineTo(x + 600, y0 - 600)
        ctx.stroke()
      }
      ctx.restore()
      if (xb - xa > 200) {
        text('logs deleted', (xa + xb) / 2, y1 + 150, 26, PINK, { face: MONO, align: 'center' })
      }
    }
    for (let j = Math.max(0, Math.floor(left) - 1); j < Math.min(N, Math.ceil(h)); j++) {
      const grow = out((t - arrive(j)) / 0.4), w = Math.max(1.4, slot * 0.8)
      let base = 0
      days[j].v.forEach((n, k) => {
        if (!n) return
        ctx.fillStyle = tone(names[k], k)
        const a = Y((base + n) * grow)
        ctx.fillRect(X(j), a, w, Y(base * grow) - a + 0.5)
        base += n
      })
    }
    days.forEach((d, j) => {
      if ((d.date !== 1 && j) || j > h || (j === 0 && d.date > 20)) return
      const x = X(j)
      if (x > R - 34) return
      text(MONTHS[d.m], x, y0 + 46, 26, '#b9a699', { face: MONO, alpha: Math.min((h - j) / 2, (x - L + 40) / 40) })
    })
    const placed = []
    for (const j of hikes) {
      const a = out((h - j - 3.5) / 3) || (h >= N && j >= N - 5 ? out((t - ZOOM - 0.5) / 0.4) : 0)
      const x = X(j) + slot * 0.4, big = days[j].n === top, px = big ? 50 : 34, label = short(days[j].n, days[j].n >= 1e9 ? 2 : 1)
      if (a <= 0 || x < L) continue
      font(px)
      const half = Math.max(ctx.measureText(label).width / 2, 46), cx = clamp(x, L + half, R + 30 - half), y = Y(days[j].n) - 16
      if (placed.some((p) => Math.abs(p.cx - cx) < p.half + half + 12 && Math.abs(p.y - y) < 90)) continue
      placed.push({ cx, half, y })
      const fade = a * mix(clamp((x - L - 60) / 60), 1, zoom ** 4)
      text(label, cx, y - 30, px, CREAM, { align: 'center', alpha: fade })
      text(days[j].label, cx, y, 23, '#b9a699', { face: MONO, align: 'center', alpha: fade })
    }
    ctx.restore()
    ctx.fillStyle = CREAM
    ctx.fillRect(L, y0, (R - L) * out((t - 0.3) / 0.6), 4)

    const [gm, gd] = (D.e ?? '').split('-').slice(1).map(Number)
    const caption = [gaps.length ? 'striped: logs deleted' : '', gm ? `estimated until ${MONTHS[gm - 1]} ${gd}` : ''].filter(Boolean).join('  /  ')
    text(caption, R, 1208, 22, PINK, { face: MONO, align: 'right', alpha: zoom })

    names.forEach((n, k) => {
      const x = L + ((R - L) / Math.max(3, names.length)) * k, used = t < C0 ? 0 : sum(days.slice(0, i).map((d) => d.v[k])) + days[i].v[k]
      ctx.globalAlpha = used ? 1 : 0.3
      logo(LOGO[n] ?? '', x + 24, 1262, 48, tone(n, k))
      if (!LOGO[n]) { ctx.fillStyle = tone(n, k); ctx.fillRect(x + 6, 1244, 36, 36) }
      text(short(used), x + 62, 1277, 38, CREAM, { alpha: used ? 1 : 0.3 })
    })

    // rides the newest bar, grows at each milestone, hops off before the year fits on screen
    const off = clamp((t - ZOOM + 0.25) / 0.6), stage = grown.filter((g) => t >= g + 0.55).length
    const since = Math.min(...grown.filter((g) => t >= g && t < g + 1).map((g) => t - g), 9), changing = since < 0.55
    const pop = since >= 0.55 && since < 1 ? 1 - (since - 0.55) / 0.45 : 0
    const hop = changing ? 0 : Math.abs(Math.sin(t * 7.5)), high = (k) => [104, 132, 186, 236, 260][k]
    const x = X(Math.min(h, N)) + off * 420, y = y0 - ride[f] * (y0 - y1) - 4 - hop * 18 - Math.sin(off * Math.PI) * 190
    if (off < 1) {
      if (changing) {
        // old and new shape flicker, faster and faster
        const next = Math.sin(since * since * 150) > 0 ? 1 : 0
        rays(x, y - high(stage) / 2, 420 * out(since / 0.4), 'rgba(255,197,46,0.4)', since * 3)
        creature(stage + next, x, y, high(stage + next), { shape: 'light' })
      } else {
        for (let q = 0; pop > 0 && q < 16; q++) {
          const a = (q / 16) * Math.PI * 2, d = 110 + (1 - pop) * 190
          ctx.fillStyle = [SUN, PINK, CREAM][q % 3]
          ctx.fillRect(x + Math.cos(a) * d - 8, y - high(stage) / 2 + Math.sin(a) * d - 8, 16 * pop, 16 * pop)
        }
        creature(stage, x, y, high(stage) * (1 + pop * 0.25), { t, squash: (1 - hop) * 0.08, shape: pop > 0.85 ? 'light' : undefined, outline: true })
        if (days[i].lost && t > C0) text('?', x + high(stage) * 0.55, y - high(stage) * 0.9, 84, PINK, { align: 'center' })
      }
    }
  }

  // ── 4. the biggest day
  function record(t) {
    ground(SUN)
    say('Your biggest day', L, 178, fit('Your biggest day', 110, R - L), INK, t - 0.15)
    const k = spring((t - 0.45) * 0.9), tilt = mix(-0.5, -0.06, k)
    ctx.save()
    ctx.translate(W / 2 - 130, mix(-500, 560, Math.min(k, 1.06)))
    ctx.rotate(tilt)
    ctx.fillStyle = INK
    ctx.fillRect(-248, -266, 520, 560)
    ctx.fillStyle = CREAM
    ctx.fillRect(-268, -286, 520, 560)
    ctx.fillStyle = CLAY
    ctx.fillRect(-268, -286, 520, 130)
    text(MONTHS[best.m].toUpperCase(), -8, -190, 92, CREAM, { align: 'center' })
    text(`${best.date}`, -8, 210, 370, INK, { align: 'center' })
    ctx.restore()
    const s = short(best.n, best.n >= 1e9 ? 2 : 1), slam = out((t - 1.1) / 0.3)
    if (slam > 0) {
      ctx.save()
      ctx.translate(L, 1110)
      ctx.scale(mix(1.5, 1, slam), mix(1.5, 1, slam))
      text(s, -6, 0, fit(s, 230, 620), INK, { alpha: slam * 2 })
      ctx.restore()
    }
    text('tokens in one day', L, 1172, 36, INK, { face: MONO, alpha: (t - 1.35) / 0.25 })
    const times = Math.round(best.n / usual)
    if (times >= 2) text(`${times}x a typical day`, L, 1226, 36, INK, { face: MONO, alpha: (t - 1.6) / 0.25 })
    const jump = clamp((t - 1.3) / 0.5), hop = Math.abs(Math.sin((t - 1.8) * 6)) * (t > 1.8 ? 26 : 0)
    if (jump > 0) creature(Math.min(stageAt(running[days.indexOf(best)]), Math.max(finalStage - 1, 0)), 872, mix(1700, 1290, out(jump)) - hop, 262, { t, squash: t > 1.8 ? (1 - hop / 26) * 0.08 : 0 })
  }

  // ── 5. tools
  function tools(t) {
    ground(CREAM)
    say('What you ran it on', L, 178, fit('What you ran it on', 110, R - L), INK, t - 0.15)
    const high = Math.min(250, 1000 / names.length)
    names.forEach((n, k) => {
      const s = t - 0.45 - (names.length - 1 - k) * 0.22, y = 262 + k * high, grow = out((s - 0.15) / 0.9)
      if (s <= 0) return
      tile(n, L, y, 150, spring(s))
      const bar = Math.max(10, (R - L - 180) * (share[k] / share[0]) * grow)
      ctx.fillStyle = INK
      ctx.fillRect(L + 180, y + 84, bar, 66)
      ctx.fillStyle = tone(n, k)
      ctx.fillRect(L + 184, y + 88, Math.max(0, bar - 8), 58)
      text(n, L + 180, y + 60, 54, INK, { alpha: s / 0.25 })
      text(short(share[k] * grow), R, y + 60, 54, INK, { align: 'right', alpha: s / 0.25 })
    })
  }

  // ── 6. models
  const models = (D.models ?? []).slice(0, 5)
  function model(t) {
    ground(PINK)
    const [m, n] = models[0], name = modelName(m), spin = out(t / 1.1)
    logo(maker(m), 850, 330, 620 * out((t + 0.1) / 0.6), 'rgba(29,20,17,0.13)', (1 - spin) * -2.4 + t * 0.05)
    say('Your top model', L, 178, 72, INK, t - 0.15)
    const parts = name.split(' '), first = parts.slice(0, -1).join(' ') || name, last = parts.length > 1 ? parts.at(-1) : ''
    rise(first, L, 460, fit(first, 270, R - L), INK, t - 0.55)
    if (last) rise(last, L, 700, fit(last, 270, R - L), INK, t - 0.7)
    text(`${short(n)} tokens`, L, 772, 40, INK, { face: MONO, alpha: (t - 1) / 0.25 })
    models.slice(1).forEach(([m, n], k) => {
      const s = out((t - 1.15 - k * 0.12) / 0.45), y = 890 + k * 104
      if (s <= 0) return
      const x = L + (1 - s) * 500
      ctx.fillStyle = INK
      ctx.fillRect(x, y - 62, R - L, 4)
      text(`${k + 2}`, x, y + 14, 50, INK)
      logo(maker(m), x + 104, y - 4, 50, INK)
      text(modelName(m), x + 154, y + 14, 50, INK)
      text(short(n), x + R - L, y + 14, 50, INK, { align: 'right' })
    })
  }

  // ── 7. what the tokens were
  function reread(t) {
    ground(GREEN, 'rgba(255,241,223,0.07)')
    const p = Math.round((kinds[2] / total) * 100), k = both((t - 0.4) / 1.5)
    text(`${Math.round(p * k)}%`, L - 8, 330, 300, CREAM, { alpha: (t - 0.15) / 0.2 })
    say('was re-reading what', L, 420, 56, CREAM, t - 0.5, { gap: 0.06 })
    say('it already knew', L, 488, 56, CREAM, t - 0.75, { gap: 0.06 })
    const size = 62, wrote = Math.max(1, Math.round((kinds[1] / total) * 100))
    for (let i = 0; i < 100; i++) {
      const s = spring((t - 0.4 - (i / 100) * 1.5) * 1.4)
      if (s <= 0) continue
      const x = L + (i % 10) * (size + 2) + size / 2, y = 560 + Math.floor(i / 10) * (size + 2) + size / 2, w = (size - 8) * Math.min(s, 1.15)
      ctx.fillStyle = i < p ? CREAM : i < 100 - wrote ? '#5e9384' : SUN
      ctx.fillRect(x - w / 2, y - w / 2, w, w)
    }
    const s = t - 2
    say('It wrote', 742, 1000, 44, SUN, s)
    rise(short(kinds[1]), 742, 1086, fit(short(kinds[1]), 100, R - 742), SUN, s - 0.1)
    text(`tokens, ${kinds[1] / total < 0.01 ? 'under 1' : Math.round((kinds[1] / total) * 100)}%`, 742, 1132, 26, SUN, { face: MONO, alpha: (s - 0.3) / 0.2 })
  }

  // ── 8. what it grew into
  function evolve(t) {
    const from = Math.max(0, finalStage - 1), turn = 2.1, done = t - turn, egg = finalStage === 0
    const lit = egg ? 0 : out(done / 0.5)
    ground(INK, 'rgba(255,241,223,0.05)')
    if (lit > 0) {
      ctx.globalAlpha = lit
      ctx.fillStyle = finalStage === LAST ? '#4a1578' : '#8a3418'
      ctx.fillRect(0, 0, W, H)
      ctx.globalAlpha = 1
      rays(W / 2, 800, 1900 * lit, 'rgba(255,241,223,0.13)', t * 0.16)
    }
    const tall = (k) => [430, 500, 600, 640, 740][k], feet = 1190
    say(egg ? 'Still an egg' : done < 0 ? "Wait, it's evolving" : finalStage === LAST ? 'Final form' : `Stage ${finalStage + 1} of ${LAST + 1}`, L, 190, egg || done < 0 ? 76 : fit(finalStage === LAST ? 'Final form' : 'Stage 5 of 5', 150, R - L), CREAM, done < 0 || egg ? t - 0.2 : done - 0.05)
    if (done < 0 || egg) {
      const heatUp = egg ? 0 : clamp((t - 0.7) / 1.4), shake = Math.sin(t * 60) * 10 * heatUp
      if (heatUp > 0) rays(W / 2, 860, 1100 * out(heatUp), `rgba(255,197,46,${0.3 * heatUp})`, t * (1 + heatUp * 2))
      const k = heatUp > 0.12 && Math.sin(heatUp * heatUp * 95) > 0.1 ? finalStage : from
      // squares of the heat map feed it
      for (let q = 0; q < 46; q++) {
        const life = clamp((t - 0.2 - q * 0.035) / 0.5)
        if (life <= 0 || life >= 1) continue
        const a = noise(q) * Math.PI * 2, d = 760 * (1 - life ** 2)
        ctx.fillStyle = HEAT[1 + (q % 4)]
        ctx.fillRect(W / 2 + Math.cos(a) * d - 13, 900 + Math.sin(a) * d - 13, 26, 26)
      }
      creature(k, W / 2 + shake, feet, tall(k), { t, shape: heatUp > 0.12 ? 'light' : undefined, squash: Math.sin(t * 5) * 0.02, outline: heatUp <= 0.12 })
    } else {
      const land = spring(done * 1.1), breathe = Math.sin(done * 2.6) * 0.012
      for (let q = 0; q < 40; q++) {
        const a = noise(q) * Math.PI * 2, d = 180 + out(done / 1.1) * (380 + noise(q + 9) * 420), z = 26 * (1 - clamp(done / 1.2))
        ctx.fillStyle = [SUN, PINK, CREAM, HEAT[4]][q % 4]
        ctx.fillRect(W / 2 + Math.cos(a) * d - z / 2, 820 + Math.sin(a) * d - z / 2, z, z)
      }
      creature(finalStage, W / 2, feet, tall(finalStage) * mix(0.82, 1, land), { t, squash: breathe, outline: true })
      if (done < 0.16) {
        ctx.globalAlpha = 1 - done / 0.16
        ctx.fillStyle = CREAM
        ctx.fillRect(0, 0, W, H)
        ctx.globalAlpha = 1
      }
    }
    // the whole line, so the last one makes sense
    const s = egg ? t - 0.8 : done - 0.5
    ART.stages.forEach((_, k) => {
      const x = L + 88 + k * 190, on = k <= finalStage
      creature(k, x, 1324, 86, { shape: on ? undefined : 'dark', outline: k === finalStage, alpha: out((s - k * 0.09) / 0.3) * (on ? 1 : 0.6), t })
    })
  }

  // ── 9. the card people share
  function card(t) {
    ground(CLAY)
    text(`AI WRAPPED ${D.year}`, L, 118, 36, INK, { alpha: t / 0.2 })
    text(D.name ?? '', R, 118, fit(D.name || ' ', 36, 460), INK, { align: 'right', alpha: t / 0.2 })
    const [a, b] = words(total), k = out((t - 0.15) / 0.35), px = fit(short(total), 330, R - L)
    ctx.save()
    ctx.translate(L, 408)
    ctx.scale(mix(1.3, 1, k), mix(1.3, 1, k))
    text(short(total), -10, 0, px, INK, { alpha: k * 2 })
    ctx.restore()
    rise('tokens', L, 496, 84, INK, t - 0.35)
    names.forEach((n, i) => tile(n, L + (i % (names.length === 4 ? 2 : 3)) * 122, 566 + Math.floor(i / (names.length === 4 ? 2 : 3)) * 122, 106, spring(t - 0.6 - i * 0.1)))
    ctx.fillStyle = INK
    ctx.fillRect(0, 860, W, 490)
    const land = clamp((t - 0.5) / 0.45), s = t - 0.95
    rays(770, 706, 500 * out((t - 0.9) / 0.5), 'rgba(255,241,223,0.5)', t * 0.12)
    ctx.fillStyle = INK
    ctx.fillRect(0, 860, W, 490)
    creature(finalStage, 770, mix(-60, 868, land ** 2), [330, 340, 360, 370, 420][finalStage], { t, outline: true, squash: s > 0 ? Math.exp(-5 * s) * Math.cos(s * 16) * 0.22 : 0 })
    // the year, once more
    const step = (R - L) / 53.2
    year.forEach((d, i) => square(d, L + d.week * step, 904 + d.row * step, step - 3, out((t - 0.8 - (i / year.length) * 0.7) / 0.3)))
    const facts = [[`$${Math.round(usd).toLocaleString('en-US')}`, 'at API list price'], [short(best.n, best.n >= 1e9 ? 2 : 1), `biggest day, ${best.label}`], models[0] ? [modelName(models[0][0]), 'top model'] : [names[0], 'top tool']]
    facts.forEach(([a, b], i) => {
      const s = t - 1.3 - i * 0.12, x = L + i * 320
      rise(a, x, 1142, fit(a, 50, 296), CREAM, s)
      text(b, x, 1182, 22, '#cdb8aa', { face: MONO, alpha: (s - 0.2) / 0.25 })
    })
    text('make yours at shawnos.ai/wrapped', L, 1284, 28, CLAY, { face: MONO, alpha: (t - 1.9) / 0.3 })
  }

  const scenes = [[cover, 3.5], [count, 5], [chart, ZOOM + 2.6], [record, 3.4], [tools, 3.8]]
  if (models.length) scenes.push([model, 3.6])
  scenes.push([reread, 3.6], [evolve, 5.4], [card, 5])
  const starts = []
  let END = 0
  for (const [, length] of scenes) (starts.push(END), (END += length))

  // The next scene arrives in blocks, like tokens landing.
  const BLOCK = 90, WIPE = 0.5
  function draw(t) {
    ctx.textBaseline = 'alphabetic'
    let i = scenes.length - 1
    while (i && t < starts[i]) i--
    scenes[i][0](t - starts[i])
    const next = starts[i + 1] - t
    if (next < WIPE) {
      const k = 1 - next / WIPE
      ctx.save()
      ctx.beginPath()
      for (let y = 0; y < H / BLOCK; y++) for (let x = 0; x < W / BLOCK; x++) {
        const at = i % 2 ? (x + y) / 27 : 1 - y / 15
        if (k > at * 0.72 + noise(x * 31 + y * 7 + i) * 0.26) ctx.rect(x * BLOCK, y * BLOCK, BLOCK + 0.5, BLOCK + 0.5)
      }
      ctx.clip()
      scenes[i + 1][0](-next * 0.4)
      ctx.restore()
    }
    const w = (W - 2 * 40 - (scenes.length - 1) * 10) / scenes.length
    scenes.forEach(([, length], j) => {
      ctx.fillStyle = 'rgba(29,20,17,0.28)'
      ctx.fillRect(40 + j * (w + 10), 34, w, 8)
      ctx.fillStyle = scenes[i][0] === tools ? INK : CREAM
      ctx.fillRect(40 + j * (w + 10), 34, w * clamp((t - starts[j]) / length), 8)
    })
  }

  let start = 0, after = null, playing = false
  const loop = (now) => {
    const t = (now - start) / 1000
    draw(clamp(t, 0, END))
    if (t < END) return void requestAnimationFrame(loop)
    playing = false
    after?.()
    after = null
  }
  const play = (from = 0) => {
    start = performance.now() - from * 1000
    if (!playing) requestAnimationFrame(loop)
    playing = true
  }
  const save = document.querySelector('#save'), note = document.querySelector('#note')
  document.querySelector('#play').onclick = () => play()
  // tap the right side for the next slide, the left side for the one before
  canvas.onclick = (e) => {
    if (save.disabled) return
    const t = clamp((performance.now() - start) / 1000, 0, END - 0.01), i = starts.findLastIndex((s) => s <= t), box = canvas.getBoundingClientRect()
    play(starts[clamp(i + (e.clientX - box.left > box.width / 3 ? 1 : -1), 0, starts.length - 1)])
  }
  save.onclick = () => {
    const type = ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m))
    const rec = new MediaRecorder(canvas.captureStream(60), { mimeType: type, videoBitsPerSecond: 12e6 })
    const parts = []
    rec.ondataavailable = (e) => parts.push(e.data)
    rec.onstop = () => {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob(parts, { type }))
      a.download = `ai-wrapped-${D.year}.${type.includes('mp4') ? 'mp4' : 'webm'}`
      a.click()
      save.disabled = false
      note.textContent = `Saved ${a.download} to your downloads.`
    }
    save.disabled = true
    note.textContent = `Recording, about ${Math.ceil(END)} seconds. Keep this tab in front.`
    after = () => rec.stop()
    rec.start()
    play()
  }
  window.film = { draw, seconds: END, starts }
  play()
}
const page = (data) => `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>AI Wrapped ${data.year}</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-content:center;justify-items:center;gap:16px;background:#0c0a09;color:#fff1df;font:16px system-ui}
canvas{height:min(84vh,120vw);width:auto;display:block;cursor:pointer}
button{font:inherit;padding:10px 18px;border:1px solid #6b5d54;background:none;color:inherit;cursor:pointer}
button:disabled{opacity:.4}p{margin:0;min-height:1.4em;color:#a8978b}
</style>
<canvas width="1080" height="1350" role="img" aria-label="AI Wrapped ${data.year}, an animated summary of tokens used"></canvas>
<div><button id="play">Replay</button> <button id="save">Save video</button></div><p id="note"></p>
<script>(${film})(${JSON.stringify(data).replace(/</g, '\\u003c')}, ${JSON.stringify(ART)})</script>
</html>`

// Days with prompts but almost no tokens: the logs were deleted. Show them as lost, never as zero.
function lostLogs() {
  const used = days['Claude Code'] ?? {}
  const busy = Object.values(used).sort((a, b) => a - b)
  const quiet = (busy[busy.length >> 1] ?? 0) * 0.04
  const runs = []
  let open = null
  const last = Object.keys(prompts).sort().at(-1)
  for (let d = new Date(`${YEAR}-01-01T12:00:00Z`); last && d.toISOString().slice(0, 10) <= last; d = new Date(+d + 864e5)) {
    const day = d.toISOString().slice(0, 10)
    if ((used[day] ?? 0) >= Math.max(quiet, 1)) open = null
    else if (prompts[day]) {
      if (!open) runs.push((open = [day.slice(5), '', 0]))
      open[1] = day.slice(5)
      open[2] += prompts[day]
    }
  }
  return runs.filter(([a, b, n]) => n >= 20 && a !== b)
}

await claude()
await codex()
await omp()
all('--cursor').forEach(cursor)

gaps = lostLogs()
const from = Object.values(days).flatMap(Object.keys).sort()[0]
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
  if (!o.d) throw new Error(`${file} was written by an older version. Run this version on that computer first.`)
  for (const [name, d] of Object.entries(o.d)) for (const [day, n] of Object.entries(d)) (days[name] ??= {})[`${YEAR}-${day}`] = (days[name]?.[`${YEAR}-${day}`] ?? 0) + n
  estimated += o.estimated ?? 0
  if ((o.e ?? '') > guessedTo) guessedTo = o.e
  gaps.push(...(o.g ?? []))
}

for (const [a, b, n] of gaps) notes.push(`${a} to ${b}: you typed ${n} prompts, but Claude Code has deleted those logs. The real total is higher.`)
if (!tools.Cursor) notes.push('Cursor is not included. Export the CSV from cursor.com/dashboard and pass it with --cursor.')
const total = Object.values(tools).reduce((s, g) => s + g.k.reduce((a, b) => a + b), 0)
if (!total) {
  console.log(`No ${YEAR} usage found on this computer.`)
  process.exit(1)
}
const round = Math.round
const perDay = {}
for (const d of Object.values(days)) for (const [day, n] of Object.entries(d)) perDay[day] = (perDay[day] ?? 0) + n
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
  peak: Object.entries(perDay).filter(([d]) => d > guessedTo).sort((a, b) => b[1] - a[1]).map(([d, n]) => [d, round(n)])[0] ?? null,
  estimated: round(estimated),
}
// Per-day totals drive the film. They stay out of the link, which would get too long.
const daily = {
  ...result,
  d: Object.fromEntries(Object.entries(days).map(([t, d]) => [t, Object.fromEntries(Object.entries(d).sort().map(([day, n]) => [day.slice(5), round(n)]))])),
  e: guessedTo,
  g: gaps,
}
const out = opt('--out', `ai-wrapped-${YEAR}.json`)
const movie = out.replace(/(\.json)?$/, '.html')
fs.writeFileSync(out, JSON.stringify(daily, null, 1))
fs.writeFileSync(movie, page(daily))

const short = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(0)}K` : String(round(n)))
const line = (name, k, cost) => console.log([name.padEnd(13), ...[...k, k.reduce((a, b) => a + b)].map((n) => short(n).padStart(10)), `$${round(cost).toLocaleString('en-US')}`.padStart(10)].join(''))
console.log(`\nAI Wrapped ${YEAR}${from ? `, counted from ${from}` : ''}\n`)
console.log(['', 'input', 'output', 'cache read', 'cache write', 'total', 'API value'].map((h, i) => (i ? h.padStart(i === 4 ? 11 : 10) : h.padEnd(12))).join(''))
for (const [name, g] of Object.entries(result.tools)) line(name, g.k, g.usd)
line('Everything', [0, 1, 2, 3].map((i) => Object.values(result.tools).reduce((s, g) => s + g.k[i], 0)), Object.values(result.tools).reduce((s, g) => s + g.usd, 0))
console.log('')
for (const n of new Set(notes)) console.log(`* ${n}`)
console.log(`\nSaved ${out}\nYour animation: ${path.resolve(movie)}\nYour card: https://shawnos.ai/wrapped#w=${Buffer.from(JSON.stringify(result)).toString('base64url')}\n`)
