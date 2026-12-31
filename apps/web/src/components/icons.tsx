// A small, deliberately narrow icon set: one quiet line weight, no fill, no
// color of their own (they inherit `currentColor` from whatever text color
// surrounds them). Used anywhere the UI needs a glyph instead of emoji —
// full-color emoji next to serious copy reads as a placeholder, not a
// finished interface.
const SHARED = {
  viewBox: '0 0 16 16',
  width: 14,
  height: 14,
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.3,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
};

export interface IconProps {
  className?: string;
}

// A page with a folded corner — every note/document row uses this same
// glyph, standing in for "a page" wherever one is referenced (sidebar rows,
// favorites, the dashboard's "Recent notes" card).
export function PageIcon({ className }: IconProps) {
  return (
    <svg {...SHARED} aria-hidden="true" className={className}>
      <path d="M4 1.75h4.25L10.75 4v9.25a.75.75 0 0 1-.75.75h-6a.75.75 0 0 1-.75-.75V2.5a.75.75 0 0 1 .75-.75Z" />
      <path d="M8.25 1.75V4a.75.75 0 0 0 .75.75h1.75" />
    </svg>
  );
}

export function ChatIcon({ className }: IconProps) {
  return (
    <svg {...SHARED} aria-hidden="true" className={className}>
      <path d="M2.5 3.5h11a.75.75 0 0 1 .75.75V10a.75.75 0 0 1-.75.75H6.5l-2.75 2.5v-2.5H2.5a.75.75 0 0 1-.75-.75V4.25a.75.75 0 0 1 .75-.75Z" />
    </svg>
  );
}

export function FolderIcon({ className }: IconProps) {
  return (
    <svg {...SHARED} aria-hidden="true" className={className}>
      <path d="M2 4.25a.75.75 0 0 1 .75-.75h3.19c.2 0 .39.08.53.22l.97.97c.14.14.33.22.53.22h5.28a.75.75 0 0 1 .75.75v6.5a.75.75 0 0 1-.75.75H2.75a.75.75 0 0 1-.75-.75Z" />
    </svg>
  );
}

export function TrashIcon({ className }: IconProps) {
  return (
    <svg {...SHARED} aria-hidden="true" className={className}>
      <path d="M3 4.5h10M6.5 4.5V3a1 1 0 0 1 1-1h1a1 1 0 0 1 1 1v1.5M4.5 4.5l.47 8.1a1 1 0 0 0 1 .9h4.06a1 1 0 0 0 1-.9l.47-8.1" />
    </svg>
  );
}

export function StarIcon({ className }: IconProps) {
  return (
    <svg {...SHARED} aria-hidden="true" className={className}>
      <path d="M8 1.75l1.78 3.6 3.97.58-2.88 2.8.68 3.97L8 10.77l-3.55 1.93.68-3.97-2.88-2.8 3.97-.58L8 1.75Z" />
    </svg>
  );
}

export function TagIcon({ className }: IconProps) {
  return (
    <svg {...SHARED} aria-hidden="true" className={className}>
      <path d="M2.25 2.75h4.69c.2 0 .39.08.53.22l6.06 6.06a.75.75 0 0 1 0 1.06l-4.69 4.69a.75.75 0 0 1-1.06 0L1.72 8.72a.75.75 0 0 1-.22-.53V3.5a.75.75 0 0 1 .75-.75Z" />
      <circle cx="4.75" cy="5.25" r="0.75" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function LinkIcon({ className }: IconProps) {
  return (
    <svg {...SHARED} aria-hidden="true" className={className}>
      <path d="M6.5 9.5l3-3" />
      <path d="M7 4.25l1.1-1.1a2.5 2.5 0 0 1 3.54 3.54L10.5 7.8" />
      <path d="M9 11.75l-1.1 1.1a2.5 2.5 0 0 1-3.54-3.54L5.5 8.2" />
    </svg>
  );
}

export function PlusIcon({ className }: IconProps) {
  return (
    <svg {...SHARED} aria-hidden="true" className={className}>
      <path d="M8 3v10M3 8h10" />
    </svg>
  );
}

// Two columns of three dots — the universal "grab to drag" affordance.
export function GripIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="14"
      height="14"
      aria-hidden="true"
      className={className}
      fill="currentColor"
    >
      <circle cx="6" cy="3.5" r="1.1" />
      <circle cx="6" cy="8" r="1.1" />
      <circle cx="6" cy="12.5" r="1.1" />
      <circle cx="10" cy="3.5" r="1.1" />
      <circle cx="10" cy="8" r="1.1" />
      <circle cx="10" cy="12.5" r="1.1" />
    </svg>
  );
}
