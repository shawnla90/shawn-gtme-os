import { isLine, type Line } from './critters'
import shawn from './shawn-2026.json'

/** What public/wrapped/ai-wrapped.mjs writes. k = [input, output, cache read, cache write]; m = 12 monthly totals. */
export type Tool = { k: number[]; usd: number; m: number[] }
export type Wrapped = {
  v: 1
  year: number
  name: string
  tools: Record<string, Tool>
  models: [string, number][]
  peak: [string, number] | null
  estimated: number
  /** which creature hatched, and the number that explains it */
  c?: [Line, number]
}

export const SHAWN = shawn as unknown as Wrapped

export const KINDS = ['input', 'output', 'cache read', 'cache write'] as const
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)

export function totals(w: Wrapped) {
  const tools = Object.entries(w.tools).map(([name, t]) => ({ name, ...t, tokens: sum(t.k) }))
  const kinds = KINDS.map((_, i) => sum(tools.map((t) => t.k[i])))
  const months = MONTHS.map((_, i) => sum(tools.map((t) => t.m[i])))
  return { tools, kinds, months, tokens: sum(kinds), usd: sum(tools.map((t) => t.usd)) }
}

export function short(n: number, digits = 1) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(digits)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)}M`
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`
  return String(Math.round(n))
}
export const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`
export const share = (n: number, of: number) => (of ? `${((n / of) * 100).toFixed(n / of < 0.1 ? 1 : 0)}%` : '0%')
export function dayLabel(d: string) {
  const [, m, day] = d.split('-').map(Number)
  return `${MONTHS[m - 1]} ${day}`
}

/** Someone else's file or link: accept only the exact shape, so a bad one shows a message and never a broken card. */
export function parse(input: unknown): Wrapped | null {
  if (typeof input !== 'object' || !input) return null
  const o = input as Record<string, unknown>
  const num = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n < 1e15
  const list = (a: unknown, len: number): a is number[] => Array.isArray(a) && a.length === len && a.every(num)
  if (o.v !== 1 || !num(o.year) || typeof o.tools !== 'object' || !o.tools) return null
  const tools: Record<string, Tool> = {}
  for (const [name, t] of Object.entries(o.tools as Record<string, Partial<Tool>>).slice(0, 8)) {
    if (!t || !list(t.k, 4) || !list(t.m, 12) || !num(t.usd)) return null
    tools[name.slice(0, 20)] = { k: t.k, m: t.m, usd: t.usd }
  }
  if (!sum(Object.values(tools).map((t) => sum(t.k)))) return null
  const pair = (p: unknown): p is [string, number] => Array.isArray(p) && typeof p[0] === 'string' && num(p[1])
  return {
    v: 1,
    year: o.year,
    name: typeof o.name === 'string' ? o.name.slice(0, 40) : '',
    tools,
    models: Array.isArray(o.models) ? o.models.filter(pair).slice(0, 6).map(([m, n]) => [m.slice(0, 40), n]) : [],
    peak: pair(o.peak) && /^\d{4}-(0[1-9]|1[0-2])-\d\d$/.test(o.peak[0]) ? o.peak : null,
    estimated: num(o.estimated) ? o.estimated : 0,
    c: Array.isArray(o.c) && isLine(o.c[0]) && num(o.c[1]) ? [o.c[0], o.c[1]] : undefined,
  }
}

export function decode(text: string): Wrapped | null {
  try {
    const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'))
    return parse(JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))))
  } catch {
    return null
  }
}
export function encode(w: Wrapped) {
  const bin = Array.from(new TextEncoder().encode(JSON.stringify(w)), (b) => String.fromCharCode(b)).join('')
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
