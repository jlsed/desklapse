# DeskLapse - Agent Guidelines

## Rule 1: Memory Bank Protocol
- At the start of every session, read all files in `memory-bank/` (`projectbrief.md`, `productContext.md`, `systemPatterns.md`, `techContext.md`, `activeContext.md`, `progress.md`) before making any changes.
- After significant changes or completing a slice, update `memory-bank/activeContext.md` and `memory-bank/progress.md` (and `systemPatterns.md` / `techContext.md` if architecture or tooling changed).

## Rule 2: Planning-Only Sessions
- When the user asks for planning, architecture, or discussion without implementation, modify **only** `memory-bank/`, `docs/`, and root `*.md` files. Do not touch application source code (`src/`, `src-tauri/`) during planning-only turns.

## Rule 3: Checklist Verification
- Checklist items in `memory-bank/progress.md` may **only** be checked off (`[x]`) after verifying concrete evidence in the codebase and running the relevant verification commands.
- Record validation evidence (commands run + observed results) in `memory-bank/progress.md`.

## Rule 4: Skills & Research
- Check `.agents/skills/` for project-specific workflows and conventions before implementing changes in those areas (Tauri IPC, React/Tailwind UI, FFmpeg/capture).
- Document hard-to-reverse architectural decisions, surprising constraints, or real trade-offs as an Architecture Decision Record in `docs/adr/`.

## Rule 5: Core Architectural Invariants
1. **Never block the UI or Rust main thread**: Capture ticks, image encoding, disk I/O, and FFmpeg compilation must run asynchronously on background worker threads or spawned sidecars.
2. **Cross-platform parity & path hygiene**: Target Windows, macOS, and Linux equally. Use Tauri's `app_config_dir` and `app_data_dir` (never relative paths next to the executable) and `std::path::PathBuf` (never hardcoded path separators).
3. **Slice cadence**: Every build slice must leave the application compilable, lint-clean, tested, and runnable (`npm run build`, `npm run test`, `cargo test`, `cargo clippy --all-targets`).

## Rule 6: Semantic Versioning & Release Parity
- Every new feature, behavior change, or bug fix/patch **must** bump the application version following Semantic Versioning (`MAJOR.MINOR.PATCH`):
  - **PATCH** (`x.y.Z`): Bug fixes, polish, or minor patches that do not add features or alter core behavior.
  - **MINOR** (`x.Y.0`): New features, milestone slices, or user-visible behavior changes (reset `PATCH` to `0`).
  - **MAJOR** (`X.0.0`): Breaking changes or major 1.0+ releases (reset `MINOR` and `PATCH` to `0`).
- Keep the version synchronized across all manifests (`package.json`, `package-lock.json` root entries, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json`) and let Cargo update `src-tauri/Cargo.lock`.
- Record the bumped version in `memory-bank/activeContext.md` and `memory-bank/progress.md`.
