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

export function isSafeLinkUri(uri: string): boolean {
  if (!uri) return true;
  // A protocol-relative URL ("//evil.com") has no scheme of its own, so
  // resolving it against our own origin below would inherit *our* http(s)
  // protocol and pass — accepting an arbitrary cross-origin absolute URL
  // under the "relative link" allowance ADR 0009 intends only for real
  // same-origin paths. Reject it before resolution rather than let origin
  // inheritance launder it into something that looks same-origin-relative.
  if (uri.startsWith('//')) return false;
  try {
    // Resolve against the page's own origin so a real relative link (no
    // scheme) comes back with http(s):, needing no separate "no scheme ->
    // allow" branch. The WHATWG URL parser (same normalization real
    // browsers use) strips tab/newline/carriage-return before scheme
    // detection, so "java\tscript:alert(1)" still resolves to protocol
    // "javascript:" here instead of slipping past a naive regex.
    const parsed = new URL(uri, window.location.origin);
    return SAFE_LINK_PROTOCOLS.includes(parsed.protocol);
  } catch {
    return false;
  }
}

export interface NoteEditorProps {
  content: Record<string, unknown>;
  onChange: (json: Record<string, unknown>) => void;
  editable?: boolean;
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
    ],
    content,
    editable,
    onUpdate: ({ editor: updatedEditor }) => {
      onChange(updatedEditor.getJSON());
    },
  });

  return <EditorContent editor={editor} />;
}
