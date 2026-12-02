import { describe, expect, test } from "bun:test"
import { extractDeckDevices, formatValue, parseSpiceValue, valuesMatch } from "./spice-value.ts"

describe("parseSpiceValue — suffixes", () => {
  test("MEG vs M is the load-bearing distinction", () => {
    expect(parseSpiceValue("1MEG")).toBe(1e6)
    expect(parseSpiceValue("1meg")).toBe(1e6)
    expect(parseSpiceValue("1Meg")).toBe(1e6)
    expect(parseSpiceValue("1M")).toBe(1e-3)
    expect(parseSpiceValue("1m")).toBe(1e-3)
    // The classic bug: 1MEG must never parse as 1 milli.
    expect(parseSpiceValue("1MEG")).not.toBe(parseSpiceValue("1M"))
  })

  test("metric suffixes", () => {
    expect(parseSpiceValue("100n")).toBeCloseTo(100e-9, 20)
    expect(parseSpiceValue("47u")).toBeCloseTo(47e-6, 15)
    expect(parseSpiceValue("150p")).toBeCloseTo(150e-12, 22)
    expect(parseSpiceValue("64.9k")).toBeCloseTo(64900, 6)
    expect(parseSpiceValue("1G")).toBe(1e9)
    expect(parseSpiceValue("2.2T")).toBeCloseTo(2.2e12, 0)
    expect(parseSpiceValue("1f")).toBeCloseTo(1e-15, 25)
  })

  test("trailing unit letters are ignored, as SPICE does", () => {
    expect(parseSpiceValue("10uF")).toBeCloseTo(10e-6, 15)
    expect(parseSpiceValue("4.7kOhm")).toBe(4700)
    expect(parseSpiceValue("100nF")).toBeCloseTo(100e-9, 20)
    expect(parseSpiceValue("22k")).toBe(22000)
    // A bare unit with no scale suffix keeps the mantissa.
    expect(parseSpiceValue("47ohm")).toBe(47)
  })

  test("plain numbers and scientific notation", () => {
    expect(parseSpiceValue("485")).toBe(485)
    expect(parseSpiceValue("0.03")).toBe(0.03)
    expect(parseSpiceValue(".5")).toBe(0.5)
    expect(parseSpiceValue("4.7e-6")).toBeCloseTo(4.7e-6, 15)
    expect(parseSpiceValue("1E3")).toBe(1000)
    expect(parseSpiceValue("-2.5")).toBe(-2.5)
  })

  test("equivalent spellings compare equal", () => {
    const forms = ["4.7u", "4.7e-6", "4700n", "0.0000047"]
    const vals = forms.map((f) => parseSpiceValue(f)!)
    for (const v of vals) expect(valuesMatch(v, 4.7e-6)).toBe(true)
  })

  test("RKM / IEC-60062 notation", () => {
    expect(parseSpiceValue("64k9")).toBeCloseTo(64900, 6)
    expect(parseSpiceValue("4R7")).toBeCloseTo(4.7, 10)
    expect(parseSpiceValue("1M5")).toBe(1.5e6) // RKM M is MEGA, unlike a SPICE suffix
  })

  test("non-numeric forms return null, never 0 or NaN", () => {
    expect(parseSpiceValue("{RWVAL}")).toBeNull()
    expect(parseSpiceValue("'R1*2'")).toBeNull()
    expect(parseSpiceValue("")).toBeNull()
    expect(parseSpiceValue("   ")).toBeNull()
    expect(parseSpiceValue("OPAx210")).toBeNull()
    expect(parseSpiceValue("4.7e-6u")).toBeNull() // suffix on top of an exponent is not valid
  })
})

describe("valuesMatch", () => {
  test("exact and near-exact match", () => {
    expect(valuesMatch(1e-6, 1e-6)).toBe(true)
    expect(valuesMatch(49.2e-9, 49.2e-9)).toBe(true)
    expect(valuesMatch(0, 0)).toBe(true)
  })
  test("a real component step is a mismatch", () => {
    expect(valuesMatch(1e-6, 10e-6)).toBe(false)   // the C_NR class: 1µ vs 10µ
    expect(valuesMatch(2.2e-6, 4.7e-6)).toBe(false) // the ADR-036 class
    expect(valuesMatch(64900, 63400)).toBe(false)   // V5.8 vs V5.5 RIAA
    expect(valuesMatch(768, 976)).toBe(false)
  })
  test("float noise inside tolerance passes", () => {
    expect(valuesMatch(49.2e-9, 49.2000001e-9)).toBe(true)
    expect(valuesMatch(1000, 1002)).toBe(true)   // 0.2 %
    expect(valuesMatch(1000, 1010)).toBe(false)  // 1 % — an E96 step must fail
  })
})

describe("extractDeckDevices", () => {
  const deck = [
    "* comment line",
    "R_CART cart_src cart_coil 485",
    "L_CART cart_coil cart_sig 550m",
    "C_IN cart_sig cart 330n",
    "R_LOAD ht 0 30                    ; ~500 mA load",
    "RW   seca0 seca {RWVAL}",
    "X_BUF ac_in out ht 0 out OPAx210",
    "V_HT ht 0 DC 15 AC 1",
    ".control",
    "let chain_1k_db = chain_1k",
    "linearize v(sk_out)",
    ".endc",
    ".end",
  ].join("\n")

  test("picks up R/C/L devices only", () => {
    const d = extractDeckDevices(deck)
    expect(d.map((x) => x.name)).toEqual(["R_CART", "L_CART", "C_IN", "R_LOAD", "RW"])
  })
  test("strips inline comments from the value token", () => {
    const d = extractDeckDevices(deck)
    expect(parseSpiceValue(d.find((x) => x.name === "R_LOAD")!.rawValue)).toBe(30)
  })
  test("control-block statements are never devices", () => {
    // `let ...` and `linearize ...` start with l/L and would otherwise match.
    expect(extractDeckDevices(deck).some((d) => d.name.startsWith("Let") || d.name.startsWith("linearize"))).toBe(false)
  })
  test("parameterised values survive extraction and parse as null", () => {
    const rw = extractDeckDevices(deck).find((x) => x.name === "RW")!
    expect(parseSpiceValue(rw.rawValue)).toBeNull()
  })
})

describe("formatValue", () => {
  test("engineering prefixes", () => {
    expect(formatValue(64900, "Ω")).toBe("64.9kΩ")
    expect(formatValue(1e-6, "F")).toBe("1µF")
    expect(formatValue(470e-9, "F")).toBe("470nF")
    expect(formatValue(100, "Ω")).toBe("100Ω")
  })
})
