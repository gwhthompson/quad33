/**
 * SPICE numeric-value parsing — shared by check:deck-values.
 *
 * SPICE value notation is deceptively hostile:
 *   • `M` is MILLI, `MEG` is MEGA — case-insensitively. `1M` ≠ `1MEG`, and a
 *     parser that lowercases then matches "m" first turns 1 MΩ into 1 mΩ, a
 *     10^9 error that reads as a plausible number.
 *   • Trailing unit letters are ignored by SPICE: `10uF`, `10u`, `4.7kOhm` all
 *     parse. So the suffix must be matched at the START of the trailing text,
 *     longest-token-first, and whatever follows is discarded.
 *   • Scientific notation coexists: `4.7e-6`, `1E3`.
 *   • RKM/IEC-60062 notation (`64k9` = 64.9 k, `4R7` = 4.7 Ω) appears in
 *     purchasing data and BOM prose even where the decks avoid it.
 *   • `{PARAM}` expressions and `'expr'` are NOT numbers — they must return
 *     null so the caller can skip rather than silently coerce to NaN or 0.
 */

/** Longest-first so MEG is matched before M — the load-bearing ordering. */
const SUFFIXES: [string, number][] = [
  ["MEG", 1e6],
  ["MIL", 25.4e-6],
  ["T", 1e12],
  ["G", 1e9],
  ["K", 1e3],
  ["M", 1e-3],
  ["U", 1e-6],
  ["N", 1e-9],
  ["P", 1e-12],
  ["F", 1e-15],
]

/** RKM letters that can stand in for a decimal point. R = Ω, and the metric set. */
const RKM: Record<string, number> = { R: 1, K: 1e3, M: 1e6, G: 1e9, U: 1e-6, N: 1e-9, P: 1e-12 }

/**
 * Parse a SPICE value token to a base-unit number.
 * Returns null for anything that is not a literal number (parameters,
 * expressions, node names) so callers can record a visible skip.
 */
export function parseSpiceValue(raw: string): number | null {
  if (raw == null) return null
  const tok = String(raw).trim()
  if (tok.length === 0) return null
  // Parameter / expression forms — never guess a value for these.
  if (/^[{'"]/.test(tok) || tok.includes("{")) return null

  // Plain or scientific number with an optional suffix+unit tail.
  // The exponent is only consumed when it is a real exponent (digits follow),
  // so `1e` or the `E` unit-tail case cannot swallow it.
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+))(e[+-]?\d+)?\s*([a-z]*)$/i.exec(tok)
  if (m) {
    const mantissa = Number(m[1])
    if (!Number.isFinite(mantissa)) return null
    if (m[2]) {
      // Scientific notation. A suffix on top of an exponent is not valid SPICE.
      const sci = Number(`${m[1]}${m[2]}`)
      return m[3] && m[3].length > 0 ? null : sci
    }
    const tail = (m[3] ?? "").toUpperCase()
    if (tail.length === 0) return mantissa
    for (const [suffix, mult] of SUFFIXES) {
      if (tail.startsWith(suffix)) return mantissa * mult
    }
    // Unknown tail (e.g. a bare unit like "OHM" or "V") — SPICE ignores it.
    return mantissa
  }

  // RKM: digits, a letter standing in for the decimal point, more digits.
  const rkm = /^(\d+)([RKMGUNP])(\d+)$/i.exec(tok)
  if (rkm) {
    const mult = RKM[rkm[2]!.toUpperCase()]
    if (mult === undefined) return null
    return Number(`${rkm[1]}.${rkm[3]}`) * mult
  }

  return null
}

/**
 * Relative comparison with an absolute floor, so femtofarad-scale values do not
 * fail on float noise. Default 0.5 % — tight enough to catch a real E96 step
 * (1 %) or any dielectric/decade change, loose enough for 49.2n vs 49.2e-9.
 */
export function valuesMatch(a: number, b: number, relTol = 0.005): boolean {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false
  if (a === b) return true
  const scale = Math.max(Math.abs(a), Math.abs(b))
  if (scale === 0) return true
  return Math.abs(a - b) / scale <= relTol
}

/** Human-readable engineering form, for findings that a person has to read. */
export function formatValue(v: number, unit = ""): string {
  const steps: [number, string][] = [
    [1e9, "G"], [1e6, "M"], [1e3, "k"], [1, ""],
    [1e-3, "m"], [1e-6, "µ"], [1e-9, "n"], [1e-12, "p"],
  ]
  const av = Math.abs(v)
  for (const [scale, prefix] of steps) {
    if (av >= scale) {
      const n = v / scale
      return `${Number(n.toPrecision(6))}${prefix}${unit}`
    }
  }
  return `${v}${unit}`
}

/**
 * Extract R/C/L device lines from a SPICE deck.
 * Deck lines look like `Rname n+ n- value [tail]`; continuation (`+`), comment
 * (`*`, `;`) and control-block lines are excluded. `.control` blocks contain
 * `let`/`linearize` statements that would otherwise look like devices.
 */
export function extractDeckDevices(deckText: string): { name: string; kind: "R" | "C" | "L"; rawValue: string; line: number }[] {
  const out: { name: string; kind: "R" | "C" | "L"; rawValue: string; line: number }[] = []
  let inControl = false
  const lines = deckText.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const trimmed = line.trim()
    if (/^\.control\b/i.test(trimmed)) { inControl = true; continue }
    if (/^\.endc\b/i.test(trimmed)) { inControl = false; continue }
    if (inControl) continue
    if (trimmed.length === 0 || /^[*;+.]/.test(trimmed)) continue
    // Device lines start in column 0 in every deck here; a leading-space line
    // inside a subckt body is still a device, so don't require column 0.
    const m = /^([RCL])([A-Za-z0-9_]+)\s+(\S+)\s+(\S+)\s+(\S+)/.exec(trimmed)
    if (!m) continue
    // Strip an inline comment from the value token.
    const rawValue = m[5]!.replace(/[;].*$/, "")
    out.push({ name: `${m[1]}${m[2]}`, kind: m[1] as "R" | "C" | "L", rawValue, line: i + 1 })
  }
  return out
}
