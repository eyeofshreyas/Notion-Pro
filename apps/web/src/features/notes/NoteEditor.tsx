import { EditorContent, useEditor } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Link from '@tiptap/extension-link';
import Image from '@tiptap/extension-image';
import { Table } from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableHeader from '@tiptap/extension-table-header';
import TableCell from '@tiptap/extension-table-cell';
import { isSafeLinkUri } from '../../lib/safeUri';
import { SlashCommand } from './editor/slashCommand';
import { BlockHoverControls } from './editor/BlockHoverControls';
import { EditorToolbar } from './editor/EditorToolbar';

// Re-exported for backward compatibility — NoteEditor.test.tsx imports this
// from here; the implementation itself now lives in lib/safeUri.ts so the
// slash command's "Image" item can validate a URL the same way without a
// circular import back into this file.
export { isSafeLinkUri } from '../../lib/safeUri';

export interface NoteEditorProps {
  content: Record<string, unknown>;
  onChange: (json: Record<string, unknown>) => void;
  editable?: boolean;
}

// This app's doc schema (StarterKit's Document node) requires `block+` — at
// least one block node — but a brand-new note's stored content is `{ type:
// 'doc', content: [] }` (note.service.ts's own default), and a pre-schema
// legacy note can carry no `content` key at all. TipTap accepts either as
// the editor's initial content without enforcing `block+`, rendering a
// completely childless contenteditable div: no paragraph to click into, no
// visible cursor target, just empty space. Normalizing here, the one place
// that turns stored JSON into a live editor, fixes every caller at once.
function normalizeContent(content: Record<string, unknown>): Record<string, unknown> {
  const nodes = Array.isArray(content.content) ? content.content : [];
  return nodes.length > 0 ? content : { type: 'doc', content: [{ type: 'paragraph' }] };
}

// The extension set, and every option shown here, is fixed by ADR 0009 —
// not an implementer's choice. Autosave/debounce (Task 6) is deliberately
// not this component's job: it reports every `update` event verbatim.
//
// StarterKit v3 bundles its own default-configured Link and Underline
// internally unless told not to — disabling them here is required, not
// cosmetic: a live duplicate pair would use TipTap's wider default
// isAllowedUri, not isSafeLinkUri below, silently reopening the XSS hole
// this file exists to close.
export function NoteEditor({ content, onChange, editable = true }: NoteEditorProps) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ link: false, underline: false }),
      Underline,
      Link.configure({
        openOnClick: false,
        isAllowedUri: (uri) => isSafeLinkUri(uri),
      }),
      Image,
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
      // Pure UI/interaction extensions below — neither adds a node or mark,
      // so ADR 0009's fixed extension set above is unchanged.
      SlashCommand,
      BlockHoverControls,
    ],
    content: normalizeContent(content),
    editable,
    onUpdate: ({ editor: updatedEditor }) => {
      onChange(updatedEditor.getJSON());
    },
    editorProps: {
      attributes: {
        class: 'note-prose min-h-[60vh] focus:outline-none',
      },
    },
  });

  return (
    // `data-note-editor-root` gives BlockHoverControls a stable element to
    // anchor its absolutely-positioned buttons to — `EditorContent` inserts
    // its own unstyled wrapper div around the actual ProseMirror root, so
    // `view.dom.parentElement` lands on that div, not this one.
    <div className="relative pl-16" data-note-editor-root>
      {editor && (
        <BubbleMenu editor={editor}>
          <EditorToolbar editor={editor} />
        </BubbleMenu>
      )}
      <EditorContent editor={editor} />
    </div>
  );
}
