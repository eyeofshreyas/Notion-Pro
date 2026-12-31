import { useEffect, useRef, useState } from 'react';
import { PageIcon } from '../../components/icons';

// A small curated set rather than a full emoji picker library — this is a
// page icon, not a chat input, so a short, legible grid beats a huge
// searchable panel for the one thing this control needs to do.
const ICON_CHOICES = [
  '📄',
  '📝',
  '📚',
  '💡',
  '🎯',
  '🔥',
  '⭐',
  '📌',
  '🗂️',
  '💬',
  '🎨',
  '🚀',
  '🏠',
  '🔖',
  '📅',
  '✅',
  '❓',
  '⚠️',
  '🧩',
  '📖',
  '🎓',
  '💰',
  '📊',
  '🌱',
];

export function NoteIconPicker({
  icon,
  onChange,
  disabled = false,
}: {
  icon: string | null;
  onChange: (icon: string | null) => void;
  disabled?: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Closes on an outside click or Escape — the only two ways a Notion-style
  // icon popover is expected to dismiss without picking anything.
  useEffect(() => {
    if (!isOpen) return;
    function handlePointerDown(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setIsOpen(false);
    }
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  function choose(nextIcon: string | null) {
    onChange(nextIcon);
    setIsOpen(false);
  }

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        aria-label={icon ? 'Change page icon' : 'Add page icon'}
        disabled={disabled}
        onClick={() => setIsOpen((prev) => !prev)}
        className="flex h-12 w-12 items-center justify-center rounded-card text-4xl leading-none hover:bg-accent-soft disabled:opacity-50"
      >
        {icon ?? <PageIcon className="h-7 w-7 text-text-muted" />}
      </button>
      {isOpen && (
        <div className="absolute left-0 top-full z-10 mt-1 grid w-56 grid-cols-6 gap-1 rounded-card border border-border bg-surface p-2">
          {ICON_CHOICES.map((choice) => (
            <button
              key={choice}
              type="button"
              aria-label={`Use ${choice} as the page icon`}
              onClick={() => choose(choice)}
              className="flex h-8 w-8 items-center justify-center rounded-card text-xl leading-none hover:bg-accent-soft"
            >
              {choice}
            </button>
          ))}
          {icon && (
            <button
              type="button"
              onClick={() => choose(null)}
              className="col-span-6 mt-1 rounded-card px-2 py-1 text-left text-xs text-text-muted hover:bg-accent-soft hover:text-text"
            >
              Remove icon
            </button>
          )}
        </div>
      )}
    </div>
  );
}
