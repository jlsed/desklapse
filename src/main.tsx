import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { RegionOverlayApp } from "./components/RegionOverlayApp";
import "./styles/tokens.css";

const params = new URLSearchParams(window.location.search);
const isRegionOverlay = params.get("overlay") === "region";
const overlayIndex = Number.parseInt(params.get("idx") ?? "0", 10);

if (isRegionOverlay) {
  document.documentElement.style.backgroundColor = "transparent";
  document.body.style.backgroundColor = "transparent";
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {isRegionOverlay ? (
      <RegionOverlayApp
        overlayIndex={Number.isFinite(overlayIndex) ? overlayIndex : 0}
      />
    ) : (
      <App />
    )}
  </React.StrictMode>,
);
