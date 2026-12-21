# ADR 0007: Visual direction

## Context
Three style directions were mocked up as static HTML (minimal, warm, technical-dark) and shown to the user for a side-by-side comparison before committing to any theming work. The user picked **warm**.

## Decision
Build the frontend theme (Tailwind config + shadcn/ui CSS variables, ADR 0002) around these tokens, taken from the approved mockup:

| Token | Value | Used for |
|---|---|---|
| `background` | `#faf3ea` | page background |
| `surface` | `#ffffff` | cards, sidebar, panels |
| `text` | `#3a2f28` | primary text |
| `text-muted` | `#8a7a6c` / `#9a8b7c` | secondary text, timestamps, nav |
| `accent` | `#c2714f` | active states, links, primary actions |
| `accent-soft` | `#fdece0` / `#fdf1e7` | active-item and AI-bubble backgrounds |
| `border` | `#f0e3d3` | card borders, dividers |
| `radius-card` | `14px` | sidebar, main panel, AI panel |
| `radius-chip` | `10px` | sidebar items, citation chips, AI bubbles |
| `shadow-card` | `0 2px 10px rgba(120, 80, 40, 0.06)` | card elevation |

Font stays system-ui (no webfont dependency). Layout is unchanged from `docs/architecture/wireframes.md` — this ADR only fixes color/radius/shadow, not structure.

## Consequences
- shadcn/ui components (ADR 0002) are themed via these CSS variables at setup time, not restyled component-by-component later.
- Any new UI element should pull from this token table rather than inventing a new color/radius, so the app doesn't drift from the approved look.
