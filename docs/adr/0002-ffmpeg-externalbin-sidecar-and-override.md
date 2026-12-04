# ADR-0002: Bundled FFmpeg `externalBin` Sidecar with Custom Path Override

- **Status**: Accepted
- **Date**: 2026-11-20

## Context

DeskLapse compiles captured screenshot sequences into compressed timelapse videos using FFmpeg. Asking end users to manually install FFmpeg and add it to `PATH` causes setup friction across Windows, macOS, and Linux.

## Decision

Bundle FFmpeg as a Tauri `externalBin` sidecar (`binaries/ffmpeg` in `tauri.conf.json`, suffixed per target triple) and support an optional user-configured custom binary path override.

Resolution order:
1. If a custom FFmpeg path is configured and points to a valid file, use it.
2. Otherwise, fall back to the bundled Tauri sidecar binary.

## Consequences

- **Positive**: Works out of the box on fresh installs across all target platforms while allowing power users to swap in a custom FFmpeg build (e.g., hardware-accelerated codecs).
- **Trade-off**: Increases release bundle size per platform; platform binaries must be placed in `src-tauri/binaries/` (gitignored locally, populated in CI/release builds).
