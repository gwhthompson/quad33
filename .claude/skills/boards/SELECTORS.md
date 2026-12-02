# Selectors and the sel helper

## String selector syntax

Selectors use CSS-like semantics to identify components and pins.

| Syntax | Meaning | Example |
|--------|---------|---------|
| `.Name` | Component or pin with that name | `.R1`, `.pin1`, `.VCC` |
| `.A > .B` | Direct child B of A | `.R1 > .pin1` |
| `.A .B` | Descendant B inside A (crosses groups) | `.S1 .R1 .pin1` |
| `net.NAME` | A net named NAME | `net.GND`, `net.V3_3` |

```tsx
<trace from=".R1 > .pin1" to=".C1 > .pos" />
<trace from=".U1 > .SDA" to="net.SDA" />
```

## The sel helper

`sel` builds selector strings with dot-access instead of manual string concatenation. Import from `"tscircuit"`. Prefer `sel` over hand-written strings — it prevents typos and enables type-safe variants below.

```tsx
import { sel } from "tscircuit"

sel.R1.pin1   // ".R1 > .pin1"
sel.C1.pos    // ".C1 > .pos"
sel.U1.GPIO1  // ".U1 > .GPIO1"
sel.net.GND   // "net.GND"
sel.net.V3_3  // "net.V3_3"
```

## Type-safe chip pin selectors

Bind `sel` to a chip component to get TypeScript errors on invalid pin names.

```tsx
import { sel } from "tscircuit"
import type { ChipProps } from "tscircuit"

const pinLabels = { pin1: "VCC", pin2: "GND", pin3: "SDA", pin4: "SCL" } as const
const MySensor = (props: ChipProps<typeof pinLabels>) => (
  <chip {...props} pinLabels={pinLabels} footprint="soic4" />
)

const selU1 = sel.U1(MySensor)
selU1.VCC   // ".U1 > .VCC" — typos like selU1.VCX cause compile errors
selU1.SDA   // ".U1 > .SDA"
```

## Type-safe module selectors

For modules that accept a `connections` prop, `sel` infers pin names from the prop type.

```tsx
const PowerFilter = (props: {
  name: string
  connections: { VIN: string; VOUT: string; GND: string }
}) => ( /* ... */ )

const selPF1 = sel.PF1(PowerFilter)
selPF1.VIN   // ".PF1 > .VIN"
selPF1.GND   // ".PF1 > .GND"
```

For modules with a `selectors` prop (nested subcomponent access):

```tsx
const Regulator = (props: {
  name: string
  selectors: { U1: { EN: string; VOUT: string }; C1: { pos: string } }
}) => ( /* ... */ )

const selReg = sel.REG1(Regulator)
selReg.U1.EN    // ".REG1 > .U1 > .EN"
selReg.C1.pos   // ".REG1 > .C1 > .pos"
```

## Generic and dynamic selectors

When no component definition is available, constrain with a type parameter.

```tsx
// Generic pin set
const selU2 = sel.U2<"MOSI" | "MISO" | "SCK" | "CS">()
selU2.MOSI  // ".U2 > .MOSI"

// Generic net set
const nets = sel.net<"CLK_48M" | "RESET_N">()
nets.CLK_48M  // "net.CLK_48M"

// Dynamic reference designator (non-standard prefix)
const selSJ1 = sel<"A" | "B" | "C">("SJ1")
selSJ1.A  // ".SJ1 > .A"
```

## Subcircuit boundaries

**Selectors do not cross subcircuit boundaries by default.** `.R1` only matches within the subcircuit where it appears, never reaching into nested subcircuits.

To reference into a nested subcircuit, chain the subcircuit name:

```tsx
<subcircuit name="Power">
  <subcircuit name="Buck">
    <chip name="U1" /* ... */ />
  </subcircuit>
  <capacitor name="C1" capacitance="10uF" footprint="0805" />
  <trace from=".Buck .U1 .SW" to=".C1 .pin1" />
</subcircuit>
```

This isolation means different subcircuits can reuse the same reference designators (globally unique designators are generated on export).

## Convenience props

Shorthand props that accept selectors to auto-wire common patterns.

| Component | Props | What it wires |
|-----------|-------|---------------|
| `<resistor />` | `pullupFor`, `pullupTo` | Pullup from a pin to a rail |
| `<resistor />` | `pulldownFor`, `pulldownTo` | Pulldown from a pin to a rail |
| `<capacitor />` | `decouplingFor`, `decouplingTo` | Decoupling between power pin and rail |
| `<capacitor />` | `bypassFor`, `bypassTo` | Bypass cap (same wiring as decoupling) |

```tsx
<resistor name="R1" resistance="10k" footprint="0402"
  pullupFor={sel.U1.SDA} pullupTo={sel.net.V3_3} />
<capacitor name="C1" capacitance="100nF" footprint="0402"
  decouplingFor={sel.U1.VCC} decouplingTo={sel.net.GND} />
```
