import { useState, type ReactNode } from 'react';
import type { Editor } from '@tiptap/core';
import { isSafeLinkUri } from '../../../lib/safeUri';
import { LinkIcon } from '../../../components/icons';

function ToolbarButton({
  active,
  onClick,
  label,
  children,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      // onMouseDown (not onClick) keeps the editor's text selection alive —
      // a click on this button would otherwise blur the editor and collapse
      // the selection before the command runs, before the command below
      // gets a chance to use it.
      onMouseDown={(event) => {
        event.preventDefault();
        onClick();
      }}
      className={`flex h-7 w-7 items-center justify-center rounded-card text-xs hover:bg-accent-soft ${
        active ? 'bg-accent-soft text-text' : 'text-text-muted'
      }`}
    >
      {children}
    </button>
  );
}

// The BubbleMenu's content: a floating selection toolbar for inline marks,
// the same role Notion's own text-selection popup plays. Every button here
// invokes a mark already in ADR 0009's fixed extension set.
export function EditorToolbar({ editor }: { editor: Editor }) {
  const [isEditingLink, setIsEditingLink] = useState(false);
  const [draftUrl, setDraftUrl] = useState('');

  function startEditingLink() {
    setDraftUrl(editor.getAttributes('link').href ?? '');
    setIsEditingLink(true);
  }

  function applyLink() {
    const url = draftUrl.trim();
    setIsEditingLink(false);
    if (!url) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
      return;
    }
    if (!isSafeLinkUri(url)) return;
    editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
  }

  if (isEditingLink) {
    return (
      <div className="flex items-center gap-1 rounded-card border border-border bg-surface p-1">
        <input
          autoFocus
          aria-label="Link URL"
          value={draftUrl}
          onChange={(event) => setDraftUrl(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') applyLink();
            if (event.key === 'Escape') setIsEditingLink(false);
          }}
          placeholder="Paste a link…"
          className="h-7 w-48 rounded-card border-none bg-transparent px-2 text-sm text-text outline-none"
        />
      </div>
    );
  }

  return (
    <div className="flex items-center gap-0.5 rounded-card border border-border bg-surface p-1">
      <ToolbarButton
        label="Bold"
        active={editor.isActive('bold')}
        onClick={() => editor.chain().focus().toggleBold().run()}
      >
        <span className="font-bold">B</span>
      </ToolbarButton>
      <ToolbarButton
        label="Italic"
        active={editor.isActive('italic')}
        onClick={() => editor.chain().focus().toggleItalic().run()}
      >
        <span className="italic">I</span>
      </ToolbarButton>
      <ToolbarButton
        label="Underline"
        active={editor.isActive('underline')}
        onClick={() => editor.chain().focus().toggleUnderline().run()}
      >
        <span className="underline">U</span>
      </ToolbarButton>
      <ToolbarButton
        label="Strikethrough"
        active={editor.isActive('strike')}
        onClick={() => editor.chain().focus().toggleStrike().run()}
      >
        <span className="line-through">S</span>
      </ToolbarButton>
      <ToolbarButton
        label="Code"
        active={editor.isActive('code')}
        onClick={() => editor.chain().focus().toggleCode().run()}
      >
        <span className="font-mono">{'</>'}</span>
      </ToolbarButton>
      <ToolbarButton label="Link" active={editor.isActive('link')} onClick={startEditingLink}>
        <LinkIcon />
      </ToolbarButton>
    </div>
  );
}
