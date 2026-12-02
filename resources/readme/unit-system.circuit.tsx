import { systemblock } from "tscircuit"

export default () => (
  <systemblock.page name="unit" displayName="Quad 33, serial 6264, as it runs" direction="down">
    <systemblock.component name="discInput" displayName="SK1 Disc Input" description="DIN socket, rear panel" />
    <systemblock.component name="disc" displayName="Disc adaptor M12021" description="No active parts" />
    <systemblock.component name="preamp" displayName="Preamplifier M12019" description="RIAA stage and subsonic filter, OPA2210" />
    <systemblock.component name="keys" displayName="Selector keys" description="Push-button switch board" />
    <systemblock.component name="tape" displayName="Tape adaptor M12027" description="Passive coupling and the Wi-Fi streamer" />
    <systemblock.component name="volume" displayName="Volume RV1, RV2" description="50 k dual, with the mains switch S1" />
    <systemblock.component name="amps" displayName="Amplifier M12017 ×2" description="One card for each channel" />
    <systemblock.component name="tone" displayName="Tone controls" description="Bass, treble and balance" />
    <systemblock.component name="output" displayName="SK6 Output" description="Rear panel" />
    <systemblock.component name="supply" displayName="Power supply M12032" description="Mains through the T2A fuse and S1" />

    <systemblock.connection from="discInput" to="disc" label="left A6, right A11" />
    <systemblock.connection from="disc" to="preamp" label="to A4, A6" />
    <systemblock.connection from="preamp" to="disc" label="from A2, A1" />
    <systemblock.connection from="disc" to="keys" label="A3, A14" />
    <systemblock.connection from="keys" to="tape" direction="both" label="in A14, A3; out A13, A4" />
    <systemblock.connection from="keys" to="volume" />
    <systemblock.connection from="volume" to="amps" label="to A1" />
    <systemblock.connection from="amps" to="tone" direction="both" label="A5 to A7" />
    <systemblock.connection from="amps" to="output" label="from A4" />

    <systemblock.connection from="supply" to="disc" kind="power" label="HT to A2" />
    <systemblock.connection from="disc" to="preamp" kind="power" label="HT, A1 to A8" />
    <systemblock.connection from="supply" to="tape" kind="power" label="HT to A17" />
    <systemblock.connection from="supply" to="amps" kind="power" label="HT to A2" />
  </systemblock.page>
)
