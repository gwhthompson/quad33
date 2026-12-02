import { useEffect, useMemo, useState } from "react"
import type { AnyCircuitElement } from "circuit-json"

type BoardName = string

const getInitialBoard = (boards: readonly BoardName[]): BoardName => {
  const param = new URLSearchParams(window.location.search).get("board")
  return boards.find((b) => b === param) ?? boards[0]
}

const fetchCircuit = async (board: BoardName): Promise<AnyCircuitElement[]> => {
  const res = await fetch(`/dist/${board}/circuit.json?t=${Date.now()}`)
  if (!res.ok) {
    throw new Error(`fetch ${board}: HTTP ${res.status} (${res.statusText})`)
  }
  return res.json()
}

const useBoardCircuit = (board: BoardName) => {
  const [circuit, setCircuit] = useState<AnyCircuitElement[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    fetchCircuit(board)
      .then((c) => {
        if (cancelled) return
        setCircuit(c)
        setLoading(false)
      })
      .catch((e) => {
        if (cancelled) return
        setError(String(e))
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [board])

  return { circuit, error, loading }
}

export default function App({ boards }: { boards: readonly BoardName[] }) {
  const [board, setBoard] = useState<BoardName>(() => getInitialBoard(boards))
  const [hidePours, setHidePours] = useState(false)
  // "" = the runframe design view; "top"/"bottom" = the shipped-gerber render,
  // the only preview that shows the CAM passes (see the /renders route in
  // vite.config.ts). Static PNG: refresh the page after `render:gerber`.
  const [fab, setFab] = useState<"" | "top" | "bottom">("")
  const { circuit, error, loading } = useBoardCircuit(board)

  const drcCount = useMemo(() => {
    if (!circuit) return null
    return circuit.filter((e) => typeof e?.type === "string" && e.type.includes("error")).length
  }, [circuit])

  const onBoardChange = (next: BoardName) => {
    setBoard(next)
    const url = new URL(window.location.href)
    url.searchParams.set("board", next)
    window.history.replaceState({}, "", url.toString())
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <header
        style={{
          padding: "8px 16px",
          borderBottom: "1px solid #ddd",
          display: "flex",
          gap: 16,
          alignItems: "center",
          background: "#fafafa",
          flexShrink: 0,
        }}
      >
        <strong>Quad 33 board viewer</strong>
        <select value={board} onChange={(e) => onBoardChange(e.target.value)}>
          {boards.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>
        <select value={fab} onChange={(e) => setFab(e.target.value as "" | "top" | "bottom")}>
          <option value="">design view (circuit.json)</option>
          <option value="top">fab view: gerber top</option>
          <option value="bottom">fab view: gerber bottom</option>
        </select>
        <span style={{ color: "#666", fontSize: 12 }}>
          built by <code>bun run build:board</code>
        </span>
        <label style={{ fontSize: 12, display: "flex", gap: 4, alignItems: "center", cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={hidePours}
            onChange={(e) => setHidePours(e.target.checked)}
          />
          hide pours (show routing)
        </label>
        <span style={{ marginLeft: "auto", fontSize: 12 }}>
          {loading ? (
            "loading…"
          ) : error ? (
            <span style={{ color: "crimson" }}>{error}</span>
          ) : drcCount !== null ? (
            <span style={{ color: drcCount === 0 ? "green" : "crimson", fontWeight: 600 }}>
              {drcCount} DRC error{drcCount === 1 ? "" : "s"}
            </span>
          ) : null}
        </span>
      </header>
      <main style={{ flex: 1, minHeight: 0, position: "relative" }}>
        {/*
          The runframe lib-mode CircuitJsonPreview needs the consumer to set up
          Tailwind v3 with prefix `rf-` plus 7+ peer deps (see commit history).
          Iframe-loading runframe's published `standalone-preview.min.js` via
          our own preview.html sidesteps all of that — the bundle ships its own
          CSS, peers, and React tree, and auto-mounts on `#root` from
          `window.CIRCUIT_JSON` (verified at runframe@0.0.1944).
        */}
        {fab ? (
          <img
            src={`/renders/${board}-gerber-${fab}.png`}
            alt={`shipped gerbers — ${board} ${fab}`}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "contain",
              display: "block",
              background: "#111",
            }}
          />
        ) : circuit ? (
          <iframe
            key={`${board}-${hidePours}`}
            title={`runframe preview — ${board}`}
            src={`/preview.html?board=${board}${hidePours ? "&nopour=1" : ""}`}
            style={{ width: "100%", height: "100%", border: 0, display: "block" }}
          />
        ) : null}
      </main>
    </div>
  )
}
