---
name: verification-and-slices
description: Verification gates and slice completion checklist for DeskLapse.
---

# Verification & Slice Cadence

Every build slice must leave the repository compiling, lint-clean, tested, and runnable.

## Required Gates
1. `npm run build` (`tsc --noEmit && vite build`)
2. `npm run test` (Vitest)
3. `cargo test` (in `src-tauri/`)
4. `cargo clippy --all-targets` (in `src-tauri/`)
5. `npm run tauri dev` (smoke check that the desktop window launches cleanly)

## Versioning Gate
- Follow `AGENTS.md` **Rule 6: Semantic Versioning & Release Parity** on every feature, behavior change, or bug fix/patch.
- Verify the bumped SemVer version is synchronized across `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json` (and reflected in `src-tauri/Cargo.lock` after `cargo test` / `cargo clippy`).

## Memory Bank Update
- Only check off items in `memory-bank/progress.md` after running and observing passing results.
- Record concrete command outputs in `memory-bank/progress.md` and update `memory-bank/activeContext.md`.
