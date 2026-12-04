---
name: tauri-ipc-and-rust
description: Conventions for DeskLapse Rust backend modules, typed Tauri v2 IPC commands, OS-standard path resolution, and FFmpeg sidecar execution.
---

# Tauri v2 IPC & Rust Backend Conventions

## IPC Boundary
- Expose typed `#[tauri::command]` functions returning `Result<T, String>` (or a serializable error enum) with `#[derive(serde::Serialize, serde::Deserialize)]` payloads using `#[serde(rename_all = "camelCase")]` for TypeScript ergonomics.
- Register every command in `src-tauri/src/lib.rs` inside `tauri::generate_handler![...]`.
- Use Tauri events (`app.emit(...)`) for streaming background progress/logs; never block a command handler on long-running work.

## Paths & Cross-Platform Hygiene
- Always resolve persistent paths via `app.path().app_config_dir()` and `app.path().app_data_dir()`.
- Never construct paths with hardcoded `/` or `\\` string concatenation; use `std::path::PathBuf::join`.
- Keep path and sidecar resolution logic in pure helper functions so `cargo test` can unit-test them without a running GUI.

## FFmpeg Sidecar
- Bundled binary name: `ffmpeg` (configured via `bundle.externalBin` in `tauri.conf.json`).
- Always check the optional user-configured custom FFmpeg path override before falling back to the bundled sidecar.
