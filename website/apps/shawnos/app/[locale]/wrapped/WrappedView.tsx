'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { KIND_TONES, drawCard } from './card'
import { AT, LAST, LINES, critterSrc, isLine, lineOf, loadCritter, stageFor, type Line } from './critters'
import { KINDS, MONTHS, SHAWN, dayLabel, decode, encode, money, parse, share, short, totals, type Wrapped } from './wrappedData'

const TOOL_TONES = ['#d97757', 'var(--aura)', 'color-mix(in srgb, var(--text-primary) 62%, transparent)', '#f4b183', 'var(--text-muted)']
const COMMANDS = 'curl -O https://shawnos.ai/wrapped/ai-wrapped.mjs\nnode ai-wrapped.mjs --name "Your Name"'

function Critter({ line, stage, height, reached = true }: { line: Line; stage: number; height: number; reached?: boolean }) {
  // eslint-disable-next-line @next/next/no-img-element -- pixel art, must not be resampled
  return <img src={critterSrc(line, stage)} alt={LINES[line].names[stage]} className="wr-critter" style={{ height, width: 'auto', filter: reached ? undefined : 'grayscale(1) opacity(0.45)' }} />
}

function Card({ data }: { data: Wrapped }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    let live = true
    const css = getComputedStyle(document.documentElement)
    const f = { mono: `${css.getPropertyValue('--font-mono')}, monospace`, sans: `${css.getPropertyValue('--font-sans')}, sans-serif` }
    const fonts = Promise.allSettled([document.fonts.load(`800 100px ${f.sans}`), document.fonts.load(`700 30px ${f.mono}`), document.fonts.load(`500 30px ${f.mono}`)])
    void Promise.all([loadCritter(lineOf(data), stageFor(totals(data).tokens)), fonts]).then(([creature]) => {
      const ctx = ref.current?.getContext('2d')
      if (live && ctx) drawCard(ctx, data, f, creature)
    })
    return () => {
      live = false
    }
  }, [data])
  const t = totals(data)

  const download = () =>
    ref.current?.toBlob((blob) => {
      if (!blob) return
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `ai-wrapped-${data.year}.png`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
    }, 'image/png')
  const copy = async () => {
    await navigator.clipboard.writeText(`https://shawnos.ai/wrapped${data === SHAWN ? '' : `#w=${encode(data)}`}`)
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }
  return (
    <div className="wr-card">
      <canvas ref={ref} width={1080} height={1350} role="img" aria-label={`AI Wrapped ${data.year}: ${short(t.tokens)} tokens. Companion: ${LINES[lineOf(data)].names[stageFor(t.tokens)]}.`} />
      <div className="wr-actions">
        <button type="button" onClick={download}>Download image</button>
        <button type="button" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</button>
      </div>
    </div>
  )
}

function Months({ data }: { data: Wrapped }) {
  const t = totals(data)
  const top = Math.max(...t.months)
  let running = 0
  let last = 0
  const grown = t.months.map((n) => {
    running += n
    const s = stageFor(running)
    const isNew = s > last
    last = Math.max(last, s)
    return isNew ? s : null
  })
  return (
    <figure className="wr-months">
      <ol>
        {t.months.map((n, i) => (
          <li key={MONTHS[i]} aria-label={`${MONTHS[i]}: ${n ? short(n) : 'nothing on record'}`}>
            <div className="wr-stack">
              {grown[i] !== null && <Critter line={lineOf(data)} stage={grown[i]} height={48} />}
              <span className="wr-val">{n ? short(n) : ''}</span>
              {[...t.tools].reverse().map((x) => {
                const at = t.tools.findIndex((y) => y.name === x.name)
                return x.m[i] ? <i key={x.name} style={{ height: `${(x.m[i] / top) * 200}px`, background: TOOL_TONES[at % TOOL_TONES.length] }} /> : null
              })}
            </div>
            <span className="wr-month">{MONTHS[i]}</span>
          </li>
        ))}
      </ol>
      <figcaption>
        {t.tools.map((x, i) => (
          <span key={x.name}>
            <i style={{ background: TOOL_TONES[i % TOOL_TONES.length] }} />
            {x.name}
          </span>
        ))}
      </figcaption>
    </figure>
  )
}

export function WrappedView({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Wrapped>(SHAWN)
  const [problem, setProblem] = useState('')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const open = (text: string) => {
      const w = decode(text)
      if (w) {
        setData(w)
        setProblem('')
        return
      }
      sessionStorage.removeItem('wrapped')
      setProblem('That link is cut off or damaged. Run the tool again for a fresh one.')
    }
    // put there by wrappedLinkScript in the layout
    const shared = sessionStorage.getItem('wrapped')
    if (shared) open(shared)
    const onHash = () => {
      if (!location.hash.startsWith('#w=')) return
      const text = location.hash.slice(3)
      history.replaceState(null, '', location.pathname + location.search)
      open(text)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const load = async (file?: File) => {
    if (!file) return
    let w: Wrapped | null = null
    try {
      w = file.size < 200_000 ? parse(JSON.parse(await file.text())) : null
    } catch {
      // reported below
    }
    setProblem(w ? '' : `${file.name} is not a file from the tool. Look for ai-wrapped-${SHAWN.year}.json.`)
    if (!w) return
    setData(w)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const mine = data === SHAWN
  const t = totals(data)
  const stage = stageFor(t.tokens)
  const line = lineOf(data)
  const kind = LINES[line]
  return (
    <>
      <header className="wr-head">
        <h1>{mine ? `I ran ${short(t.tokens)} tokens through AI in ${data.year}.` : `${data.name || 'Your year'}: ${short(t.tokens)} tokens in ${data.year}.`}</h1>
        <p>
          {share(t.kinds[2], t.tokens)} of that was the model re-reading a conversation it already had. It wrote {short(t.kinds[1])} of it.
          {mine && ' Here is the whole year on one card, and a tool that makes yours from the logs already on your computer.'}
        </p>
        {!mine && (
          <button
            type="button"
            className="wr-back"
            onClick={() => {
              sessionStorage.removeItem('wrapped')
              setData(SHAWN)
            }}
          >
            Back to Shawn&apos;s card
          </button>
        )}
        {problem && <p role="alert" className="wr-problem">{problem}</p>}
      </header>

      <div className="wr-top">
        <Card data={data} />
        <div className="wr-side">
          <div className="wr-scroll">
            <table className="wr-sheet">
              <caption>Every token, by tool</caption>
              <thead>
                <tr>
                  <th scope="col">Tool</th>
                  {KINDS.map((k, i) => (
                    <th scope="col" key={k}>
                      <i style={{ background: KIND_TONES[i] }} />
                      {k}
                    </th>
                  ))}
                  <th scope="col">total</th>
                  <th scope="col">API value</th>
                </tr>
              </thead>
              <tbody>
                {t.tools.map((x) => (
                  <tr key={x.name}>
                    <th scope="row">{x.name}</th>
                    {x.k.map((n, i) => (
                      <td key={KINDS[i]}>{n ? short(n, 2) : '0'}</td>
                    ))}
                    <td>{short(x.tokens, 2)}</td>
                    <td>{money(x.usd)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Everything</th>
                  {t.kinds.map((n, i) => (
                    <td key={KINDS[i]}>{short(n, 2)}</td>
                  ))}
                  <td>{short(t.tokens, 2)}</td>
                  <td>{money(t.usd)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          {data.models.length > 0 && (
            <div className="wr-scroll">
              <table className="wr-sheet wr-models">
                <caption>Top models</caption>
                <tbody>
                  {data.models.slice(0, 5).map(([m, n]) => (
                    <tr key={m}>
                      <th scope="row">{m.replace(/^claude-/, '').replace(/-\d{8}$/, '')}</th>
                      <td className="wr-bar"><i style={{ width: `${(n / data.models[0][1]) * 100}%` }} /></td>
                      <td>{short(n, 2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data.peak && (
            <p className="wr-peak">
              Biggest day: {dayLabel(data.peak[0])}, {short(data.peak[1], 2)} tokens.
            </p>
          )}
        </div>
      </div>

      <section className="wr-section">
        <h2>Month by month</h2>
        <Months data={data} />
      </section>

      <section className="wr-section">
        <h2>It eats tokens and grows</h2>
        <p>
          Everyone starts with the same egg. How you work decides what hatches.
          {data.c && data.c[1] > 0 && stage > 0 && ` ${mine ? 'Mine is' : 'This one is'} ${kind.who}: ${kind.why(data.c[1]).replace(/^[A-Z]/, (x) => x.toLowerCase())}.`}
          {stage < LAST ? ` ${short(AT[stage + 1] - t.tokens)} to go until ${kind.names[stage + 1]}.` : ` ${kind.names[LAST]} is the last stage.`}
        </p>
        <ol className="wr-stages">
          {AT.map((at, i) => (
            <li key={at} data-now={i === stage || undefined}>
              <Critter line={line} stage={i} height={[48, 58, 72, 92, 112][i]} reached={i <= stage} />
              <b>{kind.names[i]}</b>
              <span>{at ? short(at, 0) : 'start'}</span>
            </li>
          ))}
        </ol>
        <h3 className="wr-kinds">What could hatch</h3>
        <ol className="wr-stages">
          {Object.keys(LINES).filter(isLine).map((l) => (
            <li key={l} data-now={l === line || undefined}>
              <Critter line={l} stage={LAST} height={92} />
              <b>{LINES[l].who}</b>
              <span>{LINES[l].rule}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="wr-section" id="make-yours">
        <h2>Make yours</h2>
        <p>
          Paste this into Terminal, or ask Claude Code or Codex to run it for you. It reads the logs on your computer, makes your own animated Wrapped,
          with music, that you can save as a video, and gives you a link to your card. It needs Node 18 or newer and sends nothing anywhere.
        </p>
        <div className="wr-code">
          <pre>{COMMANDS}</pre>
          <button
            type="button"
            onClick={async () => {
              await navigator.clipboard.writeText(COMMANDS)
              setCopied(true)
              setTimeout(() => setCopied(false), 1800)
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <ul className="wr-how">
          <li><b>Claude Code, Codex, omp</b> are picked up on their own.</li>
          <li><b>Cursor</b> keeps its counts online. Export the CSV from your Cursor dashboard and add <code>--cursor file.csv</code>.</li>
          <li><b>Want another creature?</b> Add <code>--creature owl</code>, or dragon, fox, tortoise or wolf.</li>
          <li><b>Two computers?</b> Run it on both, then add <code>--add other.json</code> on one of them.</li>
        </ul>
        <p>
          Your totals ride in the part of the link after the #. Browsers keep that part to themselves, and this page removes it before any analytics load.
          Anyone you send the link to can see the totals.
        </p>
        <label className="wr-file">
          <input type="file" accept="application/json,.json" onChange={(e) => void load(e.target.files?.[0])} />
          <span>Or open your ai-wrapped-{SHAWN.year}.json here</span>
        </label>
      </section>

      {mine && children}
    </>
  )
}
