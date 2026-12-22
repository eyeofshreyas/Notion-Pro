import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Link from '@tiptap/extension-link';
import Image from '@tiptap/extension-image';
import { Table } from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableHeader from '@tiptap/extension-table-header';
import TableCell from '@tiptap/extension-table-cell';

// ADR 0009: only http(s), relative, and mailto links are allowed. Anything
// else (notably javascript:/data:) is a stored-XSS vector once note content
// is later rendered read-only elsewhere, so it's rejected before TipTap's
// Link extension will ever attach it as an href — covers both `setLink`
// calls and paste/autolink, not just one path in.
const SAFE_LINK_PROTOCOLS = ['http:', 'https:', 'mailto:'];

function isSafeLinkUri(uri: string): boolean {
  if (!uri) return true;
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(uri);
  if (!hasScheme) return true; // relative link, e.g. "/workspaces/123"
  return SAFE_LINK_PROTOCOLS.some((protocol) => uri.toLowerCase().startsWith(protocol));
}

export interface NoteEditorProps {
  content: Record<string, unknown>;
  onChange: (json: Record<string, unknown>) => void;
  editable?: boolean;
}

// The extension set, and every option shown here, is fixed by ADR 0009 —
// not an implementer's choice. Autosave/debounce (Task 6) is deliberately
// not this component's job: it reports every `update` event verbatim.
export function NoteEditor({ content, onChange, editable = true }: NoteEditorProps) {
  const editor = useEditor({
    extensions: [
      StarterKit,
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
    ],
    content,
    editable,
    onUpdate: ({ editor: updatedEditor }) => {
      onChange(updatedEditor.getJSON());
    },
  });

  return <EditorContent editor={editor} />;
}
