import { forwardRef, useEffect, useImperativeHandle, useState } from 'react';
import type { SlashCommandItem } from './slashCommandItems';

export interface SlashCommandListRef {
  onKeyDown: (event: KeyboardEvent) => boolean;
}

export interface SlashCommandListProps {
  items: SlashCommandItem[];
  command: (item: SlashCommandItem) => void;
}

export const SlashCommandList = forwardRef<SlashCommandListRef, SlashCommandListProps>(
  function SlashCommandList({ items, command }, ref) {
    const [selectedIndex, setSelectedIndex] = useState(0);

    // The query changes on every keystroke, which re-filters `items` — reset
    // to the top each time instead of pointing at a now-unrelated row.
    useEffect(() => setSelectedIndex(0), [items]);

    function select(index: number) {
      const item = items[index];
      if (item) command(item);
    }

    useImperativeHandle(
      ref,
      () => ({
        onKeyDown: (event) => {
          if (event.key === 'ArrowDown') {
            setSelectedIndex((index) => (index + 1) % items.length);
            return true;
          }
          if (event.key === 'ArrowUp') {
            setSelectedIndex((index) => (index + items.length - 1) % items.length);
            return true;
          }
          if (event.key === 'Enter') {
            select(selectedIndex);
            return true;
          }
          return false;
        },
      }),
      [items, selectedIndex],
    );

    if (items.length === 0) {
      return (
        <div className="w-64 rounded-card border border-border bg-surface p-2 text-sm text-text-muted">
          No matching blocks
        </div>
      );
    }

    return (
      <div className="flex max-h-80 w-64 flex-col gap-0.5 overflow-y-auto rounded-card border border-border bg-surface p-1">
        {items.map((item, index) => (
          <button
            key={item.title}
            type="button"
            onMouseDown={(event) => {
              event.preventDefault();
              select(index);
            }}
            className={`flex items-center gap-2 rounded-card px-2 py-1.5 text-left ${
              index === selectedIndex ? 'bg-accent-soft' : ''
            }`}
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-card border border-border text-xs text-text-muted">
              {item.glyph}
            </span>
            <span className="flex flex-col">
              <span className="text-sm text-text">{item.title}</span>
              <span className="text-xs text-text-muted">{item.description}</span>
            </span>
          </button>
        ))}
      </div>
    );
  },
);
