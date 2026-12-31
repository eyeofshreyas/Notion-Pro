import type { Editor } from '@tiptap/core';
import { isSafeLinkUri } from '../NoteEditor';

export interface SlashCommandItem {
  title: string;
  description: string;
  glyph: string;
  run: (editor: Editor) => void;
}

// Every command here only ever invokes a node/mark already in ADR 0009's
// fixed extension set (docs/decisions/0009-note-editor-and-concurrency.md)
// — this is a faster way to reach an existing command, not a new one.
export const SLASH_COMMAND_ITEMS: SlashCommandItem[] = [
  {
    title: 'Text',
    description: 'Just start writing with plain text',
    glyph: 'Tx',
    run: (editor) => editor.chain().focus().setParagraph().run(),
  },
  {
    title: 'Heading 1',
    description: 'Big section heading',
    glyph: 'H1',
    run: (editor) => editor.chain().focus().toggleHeading({ level: 1 }).run(),
  },
  {
    title: 'Heading 2',
    description: 'Medium section heading',
    glyph: 'H2',
    run: (editor) => editor.chain().focus().toggleHeading({ level: 2 }).run(),
  },
  {
    title: 'Heading 3',
    description: 'Small section heading',
    glyph: 'H3',
    run: (editor) => editor.chain().focus().toggleHeading({ level: 3 }).run(),
  },
  {
    title: 'Bulleted list',
    description: 'A simple bulleted list',
    glyph: '•',
    run: (editor) => editor.chain().focus().toggleBulletList().run(),
  },
  {
    title: 'Numbered list',
    description: 'A list with numbering',
    glyph: '1.',
    run: (editor) => editor.chain().focus().toggleOrderedList().run(),
  },
  {
    title: 'Quote',
    description: 'Capture a quote',
    glyph: '"',
    run: (editor) => editor.chain().focus().toggleBlockquote().run(),
  },
  {
    title: 'Code block',
    description: 'Capture a code snippet',
    glyph: '</>',
    run: (editor) => editor.chain().focus().toggleCodeBlock().run(),
  },
  {
    title: 'Divider',
    description: 'Visually divide sections',
    glyph: '—',
    run: (editor) => editor.chain().focus().setHorizontalRule().run(),
  },
  {
    title: 'Table',
    description: 'A simple 3x3 table',
    glyph: '▦',
    run: (editor) =>
      editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
  },
  {
    title: 'Image',
    description: 'Embed an image by URL',
    glyph: '▭',
    run: (editor) => {
      const url = window.prompt('Image URL');
      if (url && isSafeLinkUri(url)) {
        editor.chain().focus().setImage({ src: url }).run();
      }
    },
  },
];
