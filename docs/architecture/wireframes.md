# Initial UI wireframes

Text sketches for `plan.md` §12. Layout only — visual design/spacing is a frontend-design task later, not a Phase 0 concern.

## Shell / navigation

```text
┌──────────────┬──────────────────────────────────────────┐
│ [Workspace ▾] │  Home  Search  Notes  Documents  AI  …   │
├──────────────┤  ← top nav, Settings in a corner menu     │
│ + New page    │                                           │
│ ▸ Page A      │                                           │
│ ▾ Page B      │              (routed content)             │
│   ▸ Page B.1  │                                           │
│ Favorites     │                                           │
│ Collections   │                                           │
└──────────────┴──────────────────────────────────────────┘
```

## Dashboard

```text
┌───────────────────────────────────────────────────┐
│ Recent notes            │ Recent documents          │
│  - Page A  (2m ago)     │  - report.pdf  processing │
│  - Page B.1 (1h ago)    │  - notes.docx  completed   │
├──────────────────────────────────────────────────── │
│ Favorites                │ Recent conversations      │
│  ★ Page A                │  "Q3 planning" (3 msgs)   │
├──────────────────────────┴───────────────────────── │
│ [ + New note ]   [ ⭱ Upload document ]               │
└───────────────────────────────────────────────────┘
```

## Notes editor

```text
┌──────────┬────────────────────────────────┬──────────┐
│ sidebar  │ Title___________________        │ AI ▾     │
│ (as      │ Saving… / Saved / Error ⚠       │ Summarize│
│  above)  │ ────────────────────────────    │ Flashcrds│
│          │ [TipTap editor surface]         │ Questions│
│          │  paragraphs, headings, lists,   │          │
│          │  code blocks, tables, images    │          │
└──────────┴────────────────────────────────┴──────────┘
```
AI action result opens as an inline preview panel with **Accept** / **Discard** — never writes into the document directly.

## Document library

```text
┌───────────────────────────────────────────────────┐
│ [⭱ Upload]                     [filter: type ▾]     │
├───────────────────────────────────────────────────┤
│ 📄 report.pdf        processing   ●●●○○            │
│ 📄 notes.docx        completed    12 chunks         │
│ 📄 scan.pdf          failed  "No extractable text"  │
│                             [Reprocess]             │
└───────────────────────────────────────────────────┘
```

## AI assistant

```text
┌───────────────┬───────────────────────────────────┐
│ Conversations  │ Scope: [ All ▾ ]  Workspace/Coll.. │
│  "Q3 planning" ├────────────────────────────────── │
│  "Research"    │ You: What did we decide on auth?   │
│                │ AI: We chose rotation-based        │
│  + New chat    │     refresh tokens [1] [2]         │
│                │ ┌─────────────────────────────┐   │
│                │ │ [1] ADR 0004 — auth-strategy │   │
│                │ │ [2] Page B.1, "Decisions"     │   │
│                │ └─────────────────────────────┘   │
│                │ [ Ask a question...        ] [Send]│
└───────────────┴───────────────────────────────────┘
```
Clicking a citation card opens the source (note page or document viewer) in place; "insufficient evidence" renders as a plain inline notice, not a citation card.
