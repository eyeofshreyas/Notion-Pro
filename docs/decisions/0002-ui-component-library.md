# ADR 0002: UI component library

## Context
`plan.md` §5 asks for "a consistent accessible component library" on top of Tailwind CSS, without naming one. The app needs forms, modals, dropdowns, tooltips, and a rich-text toolbar — all accessibility-sensitive.

## Decision
Use **shadcn/ui** (Radix UI primitives + Tailwind, copied into `apps/web/src/components/ui`, not installed as an opaque dependency). Radix gives correct keyboard/focus/ARIA behavior for free; shadcn keeps the component source in-repo so it can be restyled without fighting a theming API.

## Consequences
- Component source lives in the repo and is reviewable/editable like any other code.
- No separate design-system package needed for a single-app frontend.
- Revisit only if the project grows a second frontend that must share the same components verbatim.
- Themed with the warm palette fixed in ADR 0007 — shadcn's CSS variables are set to those tokens at setup, not the library's default neutral theme.
