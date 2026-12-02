// Demonstrates connections prop + pcbFlex for a linear power filter.
import { sel } from "tscircuit"

export default () => (
  <board width="30mm" height="15mm">
    <chip name="U1" footprint="sot223"
      pinLabels={{ pin1: "IN", pin2: "GND", pin3: "OUT" }}
      connections={{ IN: sel.net.VIN, GND: sel.net.GND, OUT: sel.net.VOUT }}
    />
    <group pcbFlex pcbFlexDirection="row" pcbGap="2mm" pcbX={8} pcbY={0}>
      <capacitor name="C1" capacitance="10uF" footprint="0805"
        connections={{ pin1: sel.net.VIN, pin2: sel.net.GND }} />
      <capacitor name="C2" capacitance="100nF" footprint="0402"
        connections={{ pin1: sel.net.VOUT, pin2: sel.net.GND }} />
      <capacitor name="C3" capacitance="10uF" footprint="0805"
        connections={{ pin1: sel.net.VOUT, pin2: sel.net.GND }} />
    </group>
  </board>
)
