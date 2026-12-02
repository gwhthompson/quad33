import { afterEach, expect, test } from "bun:test"
import { classifyComponentValue, fetchLivePart, parseLiveRow } from "./check-bom.ts"

const row = (componentCode: string, secondSortName: string, attrs: Record<string, string> = {}) => ({
  componentCode, secondSortName, stockCount: 354, componentSpecificationEn: "0805",
  attributes: Object.entries(attrs).map(([attribute_name_en, attribute_value_name]) => ({ attribute_name_en, attribute_value_name })),
})
const body = (...list: object[]) => ({ code: 200, data: { componentPageInfo: { list } } })

test("parseLiveRow takes only the exact componentCode and parses its value", () => {
  const b = body(row("C22336", "Capacitors", { Capacitance: "47nF" }), row("C2233", "Capacitors", { Capacitance: "1uF" }))
  expect(parseLiveRow(b, "C2233")).toEqual({ stock: 354, package: "0805", category: "Capacitors", resistance: null, capacitance: 1e-6 })
  expect(parseLiveRow(body(row("C257650", "Resistors")), "C25765")).toBeNull()
  expect(parseLiveRow(null, "C1")).toBeNull()
  expect(parseLiveRow(body(row("C1", "Resistors", { Resistance: "20kΩ" })), "C1")?.resistance).toBe(20e3)
  expect(parseLiveRow(body(row("C2", "Circuit Protection", { Capacitance: "110pF@1kHz" })), "C2")?.capacitance).toBeNull()
})

test("an unclean live value is uncheckable, a clean one is compared", () => {
  const verdicts = (attrs: Record<string, string>) =>
    classifyComponentValue({ designedCapacitance: 47e-9, catalogue: parseLiveRow(body(row("C3", "Capacitors", attrs)), "C3"), mpnValues: new Map() })
  expect(verdicts({ Capacitance: "47nF@1kHz" })).toEqual([{ reason: "value-uncheckable", kind: "capacitance", catalogue: null }])
  expect(verdicts({})).toEqual([{ reason: "value-uncheckable", kind: "capacitance", catalogue: null }])
  expect(verdicts({ Capacitance: "47nF" })).toEqual([])
  expect(verdicts({ Capacitance: "4.7nF" })[0]?.reason).toBe("value-mismatch")
})

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

test("fetchLivePart fails closed and asks once per PN", async () => {
  let calls = 0
  globalThis.fetch = (async () => { calls++; throw new Error("offline") }) as unknown as typeof fetch
  expect(await fetchLivePart("C900001")).toBeNull()
  globalThis.fetch = (async () => { calls++; return Response.json(body(row("C900002", "Resistors", { Resistance: "1kΩ" }))) }) as unknown as typeof fetch
  expect((await fetchLivePart("C900002"))?.resistance).toBe(1e3)
  expect((await fetchLivePart("C900002"))?.resistance).toBe(1e3)
  expect(calls).toBe(2)
})
