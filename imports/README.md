# Imports

These are the parts the boards use beyond tscircuit's built-in elements, among them the power supply's toroidal transformer, the streamer's ESP32-S3 module and the OPA2210 op-amp. Most were generated from the part's JLCPCB listing with tscircuit's importer (`tsci import`), and their 3D models load from tscircuit's model host. Each file is one part, named by its maker's part number, and gives its pins and footprint. Most also carry the JLCPCB part number the factory fits.

A board imports the part and places it like any other, as the power supply does with its transformer:

```tsx
import { Talema70013K } from "../../imports/Talema70013K"

<Talema70013K name="T1" pcbX={-4.1} pcbY={0} pcbRotation="-90deg" />
```

[`lib/cad-mesh.ts`](lib/cad-mesh.ts) gives the through-hole parts their coloured 3D bodies.
