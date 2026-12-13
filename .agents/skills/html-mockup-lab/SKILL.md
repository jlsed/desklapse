---
name: html-mockup-lab
description: Build several static, token-exact HTML mockups of DeskLapse desktop views or panels (real `src/styles/tokens.css` variables, real fonts/branding, key layout states and window sizes) in an out-of-repo temp workspace, render them to 2x PNGs with headless Chrome, read back every PNG to review and iterate on owner feedback, and present a combined option board for the owner to choose before any app code is touched. Use when the owner asks to "mockup/redesign a screen", wants layout or visual direction options for a new or existing workspace (e.g., GIF Converter, Combine Videos, Capture/Export/Settings docks), or says "show me the designs before building".
---

# HTML mockup lab

Produce quick, **token-exact static mockups** of DeskLapse views or panels as real HTML, render them to 2x PNGs with headless Chrome, and let the owner choose — before any application code changes. This is the fast lane of UI design: no Vite/Tauri/Rust rebuilds, seconds per iteration; the trade-off is that live `<canvas>` playback, drag splitters, keyboard focus ergonomics, Tauri IPC responsiveness, and OS-native overlays cannot be judged from static images.

## When to use / when not

- **Use** for screen-level redesigns, new workspace exploration (such as M3 GIF Converter or Combine Videos), and layout options across Capture/Export/Settings docks or modals when the owner wants to compare visual directions before committing.
- **Do not use** as final validation — static images never prove 60fps `<canvas>` preview streaming, draggable dock splitters, keyboard navigation, Tauri IPC responsiveness, or native OS tray/overlay behavior. State that explicitly in the report.
- **Do not use** for a single token tweak in `src/styles/tokens.css` (edit the token and verify normally) or for pure Rust/backend feature work.

## Phase 0 — Scope and references (no files written)

1. Read the `memory-bank/` core files, relevant ADRs in `docs/adr/` (e.g., `0006-realtime-preview-ipc-and-obs-studio-layout.md`), and the frontend conventions in `.agents/skills/react-tailwind-ui/SKILL.md`.
2. **Ask the owner the dials** before drawing anything: which view(s) or dock panels to mockup, the design goals, whether references come from the owner or are proposed by you, and how much layout freedom exists (all existing controls and states stay reachable by default). When scope is large, suggest `/grill-me` to align on requirements first.
3. **Analyze the references**: write a short `pattern -> DeskLapse component` mapping table (what to borrow and where it lands). References drive layout and hierarchy — **not** the palette, unless the owner asks to explore a new theme.
4. **Ground in the real code**: read `src/styles/tokens.css`, `src-tauri/tauri.conf.json` (default window `1280x800`, min `900x620`), and the target components under `src/components/`, so the mockup recreates DeskLapse rather than a generic web dashboard.

## Phase 1 — Workspace (outside the repo)

```text
$env:TEMP\desklapse\<name>-mockups\   (e.g. C:\Users\sed\AppData\Local\Temp\desklapse\<name>-mockups\)
  mock.css                # shared CSS variables mirroring src/styles/tokens.css
  variant-a.html          # one file per direction; N desktop frames behind ?i=
  variant-b.html
  board.html              # combined option board (embeds the rendered PNGs)
  assets\                 # optional: copy public\desklapse_logo.png and any local font files
  shots\*.png             # headless Chrome renders; never committed
```

Copy `public\desklapse_logo.png` (and any local font files if used) into `assets\`. **Never write mockup files or raw renders inside `e:\Projects\DeskLapse`** — scratch boards stay out of git.

## Phase 2 — Build the frames

- **Desktop-sized frames**: use `.frame` containers sized to `1280×800` CSS px (DeskLapse default window from `src-tauri/tauri.conf.json`) and, when testing dense dock/panel layouts, include `900×620` CSS px frames (the minimum window dimensions).
- **Frame selector, not scrolling**: each variant file holds N frames; show only the requested one — `.frame { display: none; }` / `.frame.show { display: flex; }` + `?i=` in the URL. Do **not** stack frames vertically and scroll: under headless Chrome `--virtual-time-budget`, tiles past the initial viewport render blank (see `references/render-and-verify.md`).
- **Exact tokens**: define CSS variables straight from `@theme` in `src/styles/tokens.css` (`--color-canvas`, `--color-surface`, `--color-surface-elevated`, `--color-surface-hover`, `--color-border`, `--color-border-strong`, `--color-ink`, `--color-ink-muted`, `--color-ink-subtle`, `--color-accent`, `--color-accent-hover`, `--color-rec`, `--color-rec-soft`, `--color-warn`, `--color-ok`, `--font-sans`, `--font-mono`). When intentionally exploring a new token or theme direction, label it clearly as a proposed token change on the board and in the final report.
- **States that decide the design**: idle/empty vs active/processing, populated queues or lists vs confirmation/warning dialogs, and standard `1280×800` vs compact `900×620` layouts.
- **Real DeskLapse content**: use realistic session IDs (`2026-12-04_14-30-00`), monitor/window labels (`DISPLAY1 · 2560×1440`, `Visual Studio Code`), FPS/CRF/duration/MB values, and realistic FFmpeg or activity log lines — never lorem ipsum.

## Phase 3 — Render

Serve the temp workspace over **http** (local assets and `@font-face` rules do not load reliably over `file://`) and screenshot each frame with headless Chrome at 2x DPR. Exact PowerShell commands, the board pass, and gotchas live in `references/render-and-verify.md`.

## Phase 4 — Review and iterate

Read back **every** rendered PNG with `read_file` before judging anything. Fix HTML/CSS -> re-render -> re-read — never claim "it should look right" without viewing the PNG. Iterate on owner feedback by editing the HTML/CSS in the temp workspace; each loop takes seconds without rebuilding Rust or Vite.

## Phase 5 — Present the option board

Present one combined option board (`board.png` + `board.html`) showing all directions × states alongside the individual PNG paths, a one-line description per direction, and a short "your call" list (which direction to pick and any open layout decisions). The owner chooses the look.

## Phase 6 — Promote the winner

Once the owner picks a direction, it becomes the visual spec:
1. Land it in `e:\Projects\DeskLapse` following the normal slice cadence (`src/styles/tokens.css` -> components -> workspace view).
2. Verify all 5 required gates (`npm run build`, `npm run test`, `cargo test`, `cargo clippy --all-targets`, `npm run tauri dev`) to confirm live behavior in the Tauri WebView.
3. Add an ADR in `docs/adr/` if architectural or UI design rules changed, update `memory-bank/`, and bump the synchronized SemVer version per `AGENTS.md` Rule 6.
4. Delete the temporary mockup workspace once the direction is landed or explicitly archived.

## Report format

Each phase ends with a short report:
- **Files changed** (or "none" in repo during mocking; list temp workspace files)
- **Commands run**
- **Screenshots with paths + the variant/state/size each shows**
- **Evidence for visual claims** (the viewed PNG path)
- **Next decision for the owner** as a clear question with options

## Hard rules

1. No repo writes during mocking; HTML/CSS and raw PNGs stay in `$env:TEMP\desklapse\<name>-mockups\`.
2. Mock token values mirror `src/styles/tokens.css` exactly unless the mockup is explicitly exploring a new palette (then label it).
3. Every visual claim is backed by a viewed PNG (`read_file`).
4. All existing controls, states, and workflows stay reachable unless the owner explicitly relaxes them.
5. Static mockups never validate 60fps `<canvas>` rendering, drag splitters, keyboard shortcuts, Tauri IPC, or native OS overlays — the winning direction still gets full verification in the live Tauri app.
6. The owner chooses the look; bring facts, candidates, and visual evidence.

## Related skills

`react-tailwind-ui` (DeskLapse Tailwind CSS 4 & component conventions), `verification-and-slices` (5-gate verification & SemVer checklist), `design-taste-frontend`, `ui-ux-pro-max`.
