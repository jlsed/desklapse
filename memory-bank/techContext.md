# DeskLapse - Tech Context

## Stack (M0 + M1 Complete)

| Layer | Choice | Notes |
| --- | --- | --- |
| Desktop Runtime | Tauri v2 (`tray-icon`, `macos-private-api`) | Multi-platform (Windows, macOS, Linux) via native OS WebViews & system tray |
| Global Shortcuts | `tauri-plugin-global-shortcut` v2 | Configurable system-wide Pause/Resume & Stop hotkeys (Wayland no-op fallback) |
| Backend Language | Rust (stable) | Async background workers, OS integration, sidecar management |
| Frontend Framework | React 19 + TypeScript + Vite | Strict TypeScript (`tsc --noEmit` in build) |
| Styling | Tailwind CSS 4 | CSS-first `@theme` tokens in `src/styles/tokens.css` (no `tailwind.config.*`) |
| UI Icons | `lucide-react` | Lightweight tree-shakable vector icons |
| Native Dialogs | `tauri-plugin-dialog` v2 + `@tauri-apps/plugin-dialog` | OS-native output directory picker |
| Screen Capture (M1+) | `xcap` 0.9 + `image` 0.25 | Cross-platform multi-monitor capture & JPEG/PNG encoding (Windows, macOS, Linux X11/Wayland) |
| OS Lock Detection (M1.2+) | `windows-sys` 0.61 (Win32) / `ioreg` / `loginctl` | Native Windows input desktop check + macOS/Linux screen lock detection |
| Time & Serialization | `chrono` 0.4 + `base64` 0.22 | Timestamped session IDs/logs and on-demand monitor thumbnails |
| Video Compilation | FFmpeg (`externalBin` sidecar) | Bundled per-OS target triple, with optional custom path override |
| Frontend Testing | Vitest | Unit/logic tests (`npm run test`) |
| Backend Testing & Lint | `cargo test` + `cargo clippy` | Rust unit tests and strict lint gate |

## Tooling & Commands (Target M0)

- `npm run dev` — Vite frontend dev server.
- `npm run tauri dev` — Full Tauri desktop app in development mode.
- `npm run build` — TypeScript check (`tsc --noEmit`) + Vite production build.
- `npm run tauri build` — Full desktop bundle build.
- `npm run test` — Vitest frontend test suite.
- `cargo test` (in `src-tauri/`) — Rust unit & integration tests.
- `cargo clippy --all-targets` (in `src-tauri/`) — Rust linter.

## Platform Constraints & Notes

- **Windows**: Requires WebView2 runtime (built into Windows 10/11); sidecar binary uses `-x86_64-pc-windows-msvc.exe` suffix.
- **macOS**: Uses WKWebView; screen capture in M1+ requires macOS Screen Recording permission; sidecar binaries target `aarch64-apple-darwin` / `x86_64-apple-darwin`.
- **Linux**: Uses WebKitGTK; screen capture in M1+ must handle both X11 and Wayland (PipeWire portal); sidecar binary uses `-x86_64-unknown-linux-gnu` suffix.
