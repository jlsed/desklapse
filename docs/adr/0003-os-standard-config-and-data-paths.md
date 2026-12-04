# ADR-0003: OS-Standard Configuration and Application Data Paths

- **Status**: Accepted
- **Date**: 2026-11-20

## Context

Storing configuration files or captured session frames next to the executable fails when the application is installed into read-only system directories (`Program Files` on Windows, `.app` bundles on macOS, `/usr/bin` on Linux).

## Decision

Resolve all persistent configuration and application data directories through Tauri's `app.path().app_config_dir()` and `app.path().app_data_dir()` APIs, using `std::path::PathBuf` for all path construction.

## Consequences

- **Positive**: Respects each OS's standard user-writable locations (`%APPDATA%` / `%LOCALAPPDATA%` on Windows, `~/Library/Application Support` on macOS, `$XDG_CONFIG_HOME` / `$XDG_DATA_HOME` on Linux).
- **Trade-off**: None; standard desktop application practice.
