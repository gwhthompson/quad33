/**
 * excellon.ts — independent Excellon drill reader for check:gerber-erc.
 *
 * The drill file is half of the manufactured-copper truth: gerbers say where
 * copper is on each layer, drills say which of those layers are electrically
 * joined (a plated barrel) and where copper is removed (a non-plated hole).
 * Neither can be inferred from the other, and neither is re-derived here from
 * circuit-json — both are read from the shipped bytes.
 *
 * Fail-closed like the gerber reader: any construct outside the enumerated
 * surface throws ExcellonParseError. Plating is taken from the file's own
 * `TF.FileFunction` attribute when present (Plated,…,PTH / NonPlated,…,NPTH)
 * and cross-checked against every tool's `TA.AperFunction`; a disagreement is
 * an error, never a guess.
 *
 * Supported: M48, `;` comments (incl. `#@!` attributes), FMAT,2, METRIC,
 * `%` header end, G90, G05, TnnC<dia>, Tnn, X…Y…, X…Y…G85X…Y… (routed slot),
 * M30/M00.
 * Rejected: INCH, G91 (incremental), leading/trailing-zero implicit formats
 * (`FORMAT=` must declare decimal), repeat codes (R), canned cycles other
 * than G85, tool changes to an undefined tool.
 */

export class ExcellonParseError extends Error {
  constructor(message: string, readonly file: string, readonly line: number, readonly text: string) {
    super(`${file}:${line}: ${message} — ${JSON.stringify(text)}`)
    this.name = "ExcellonParseError"
  }
}

export interface DrillHit {
  /** slot start; equals the end for a plain round hole. */
  ax: number
  ay: number
  bx: number
  by: number
  /** barrel radius = tool diameter / 2. */
  r: number
  tool: number
  slot: boolean
}

export interface ParsedDrill {
  hits: DrillHit[]
  /** true = plated through hole (joins copper layers); false = NPTH. */
  plated: boolean
  tools: Map<number, number>
}

export function parseExcellon(text: string, file: string): ParsedDrill {
  const lines = text.split("\n")
  let ln = 0
  const err: (m: string) => never = (m) => { throw new ExcellonParseError(m, file, ln, lines[ln - 1] ?? "") }

  const tools = new Map<number, number>()
  const hits: DrillHit[] = []
  let platedFile: boolean | null = null
  const platedTool: boolean[] = []
  let inHeader = false
  let started = false
  let metric = false
  let decimalFormat = false
  let cur = -1
  let ended = false

  for (let i = 0; i < lines.length; i++) {
    ln = i + 1
    const L = lines[i]!.trim()
    if (L === "") continue
    if (ended) err(`content after M30`)

    if (L.startsWith(";")) {
      const a = /#@!\s*(T[FA])\.([A-Za-z]+),(.*)$/.exec(L)
      if (a) {
        const [kind, name, val] = [a[1]!, a[2]!, a[3]!]
        if (kind === "TF" && name === "FileFunction") {
          const p = /^(Plated|NonPlated),/.exec(val)
          if (!p) err(`unrecognised TF.FileFunction value`)
          platedFile = p[1] === "Plated"
        } else if (kind === "TA" && name === "AperFunction") {
          const p = /^(Plated|NonPlated),/.exec(val)
          if (!p) err(`unrecognised TA.AperFunction value`)
          platedTool.push(p[1] === "Plated")
        }
      }
      if (/FORMAT=/.test(L)) decimalFormat = /decimal/i.test(L)
      continue
    }

    if (L === "M48") { inHeader = true; started = true; continue }
    if (!started) err(`content before M48`)

    if (inHeader) {
      if (L === "%") {
        inHeader = false
        if (!metric) err(`header ended without METRIC (inch drills are unsupported)`)
        if (!decimalFormat) err(`header did not declare a decimal coordinate FORMAT`)
        continue
      }
      if (L === "METRIC") { metric = true; continue }
      if (L === "INCH") err(`INCH drill units are unsupported`)
      if (L === "FMAT,2") continue
      let m: RegExpExecArray | null
      if ((m = /^T(\d+)C([\d.]+)$/.exec(L))) {
        const t = Number(m[1]!), d = Number(m[2]!)
        if (!Number.isFinite(d) || d <= 0) err(`tool T${t} has non-positive diameter`)
        if (tools.has(t)) err(`tool T${t} redefined`)
        tools.set(t, d)
        continue
      }
      err(`unrecognised header construct`)
    }

    if (L === "G90") continue
    if (L === "G91") err(`G91 incremental mode is unsupported`)
    if (L === "G05") continue
    if (L === "M30" || L === "M00" || L === "M95") { ended = true; continue }

    let m: RegExpExecArray | null
    if ((m = /^T(\d+)$/.exec(L))) {
      const t = Number(m[1]!)
      if (!tools.has(t)) err(`select of undefined tool T${t}`)
      cur = t
      continue
    }
    if ((m = /^X(-?[\d.]+)Y(-?[\d.]+)(?:G85X(-?[\d.]+)Y(-?[\d.]+))?$/.exec(L))) {
      if (cur < 0) err(`drill hit before any tool select`)
      const d = tools.get(cur)!
      const ax = Number(m[1]!), ay = Number(m[2]!)
      const slot = m[3] !== undefined
      const bx = slot ? Number(m[3]!) : ax
      const by = slot ? Number(m[4]!) : ay
      if (![ax, ay, bx, by].every(Number.isFinite)) err(`non-finite drill coordinate`)
      hits.push({ ax, ay, bx, by, r: d / 2, tool: cur, slot })
      continue
    }

    err(`unrecognised construct`)
  }

  if (!ended) err(`file has no M30`)
  if (platedFile === null) err(`no TF.FileFunction attribute — plating cannot be established from the bytes`)
  for (const t of platedTool)
    if (t !== platedFile)
      err(`TA.AperFunction plating disagrees with the file's TF.FileFunction (${platedFile ? "Plated" : "NonPlated"})`)

  return { hits, plated: platedFile, tools }
}
