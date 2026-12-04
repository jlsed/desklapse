---
name: react-tailwind-ui
description: Conventions for DeskLapse React 19 + TypeScript + Tailwind CSS 4 frontend components, tokens, and responsive 60fps UI.
---

# React 19 + Tailwind CSS 4 UI Conventions

## Styling & Design Tokens
- Use Tailwind CSS 4 CSS-first configuration in `src/styles/tokens.css` (`@import "tailwindcss";` + `@theme { ... }`). Do not add `tailwind.config.*`.
- Keep M0 neutral; introduce brand/surface/semantic tokens iteratively in M1+ slices.

## Component & IPC Architecture
- Keep Tauri `invoke` calls wrapped in typed client modules under `src/lib/` (e.g., `src/lib/tauri.ts`) rather than scattering raw `invoke` strings across components.
- Components remain pure presentation + lightweight UI state; never perform heavy image processing or blocking loops in the WebView.
- Write unit tests for frontend logic and components using Vitest + `@testing-library/react` (`npm run test`).
