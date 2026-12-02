import React from "react"
import { createRoot } from "react-dom/client"
import App from "./App"

const { boards } = (await (await fetch("/api/healthcheck")).json()) as { boards: string[] }

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App boards={boards} />
  </React.StrictMode>,
)
