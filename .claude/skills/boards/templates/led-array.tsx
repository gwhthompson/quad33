// Demonstrates pcbGrid + board-level constraints for a regular component array.
export default () => (
  <board width="30mm" height="20mm">
    <group pcbGrid pcbGridCols={4} pcbGridGap="2mm" pcbX={0} pcbY={4}>
      {Array.from({ length: 8 }, (_, i) => (
        <led key={`D${i+1}`} name={`D${i+1}`} footprint="0603"
          connections={{ pin1: `R${i+1}.pin2`, pin2: "net.GND" }} />
      ))}
    </group>
    <group pcbGrid pcbGridCols={4} pcbGridGap="2mm" pcbX={0} pcbY={-4}>
      {Array.from({ length: 8 }, (_, i) => (
        <resistor key={`R${i+1}`} name={`R${i+1}`} resistance="330"
          footprint="0402" connections={{ pin1: "net.VCC" }} />
      ))}
    </group>
    <constraint pcb sameX for={[".D1", ".R1"]} />
  </board>
)
