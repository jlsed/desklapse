# ADR-0001: Tauri v2 + React 19 + TypeScript + Tailwind CSS 4 Stack

- **Status**: Accepted
- **Date**: 2026-11-20

## Context

DeskLapse is a multi-platform desktop timelapse recorder targeting Windows, macOS, and Linux. It must have a minimal idle footprint while running background screen captures and remain 60fps responsive in the UI.

## Decision

Adopt **Tauri v2** (Rust backend + native OS WebView) with a **React 19 + TypeScript + Vite + Tailwind CSS 4** frontend.

- **Backend (`src-tauri/`)**: Handles OS integration, background capture workers, file/session I/O, configuration persistence, and FFmpeg sidecar execution.
- **Frontend (`src/`)**: Handles presentation, user input, and lightweight UI state via typed Tauri IPC commands and events.
- **Styling**: Tailwind CSS 4 CSS-first configuration (`@import "tailwindcss";` and `@theme` in `src/styles/tokens.css`).

## Consequences

- **Positive**: Small binary size and low idle RAM compared to Electron (no bundled Chromium); native OS WebView; Rust's async/threading model keeps heavy I/O and encoding off the UI thread.
- **Trade-off**: Must account for OS-specific WebView differences (WebView2, WKWebView, WebKitGTK) and OS capture permissions (macOS Screen Recording, Linux Wayland/PipeWire vs X11).
