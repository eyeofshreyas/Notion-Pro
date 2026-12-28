import { render, screen, waitFor } from '@testing-library/react';
import { NoteEditor, isSafeLinkUri } from './NoteEditor';

const DOC_WITH_HELLO = {
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }],
};

test('renders the given TipTap content and reports changes via onChange', async () => {
  const onChange = vi.fn();
  render(<NoteEditor content={DOC_WITH_HELLO} onChange={onChange} />);

  expect(await screen.findByText('Hello')).toBeInTheDocument();

  // jsdom's contentEditable doesn't reliably run the browser input pipeline
  // ProseMirror's DOM observer depends on (no real selection/Range/
  // beforeinput support), so userEvent.type() into the editor surface is
  // flaky here by design, not by test bug — this is the environment gap the
  // task brief calls out. Driving the change through TipTap's own commands
  // API instead exercises the exact thing this component is responsible
  // for: wiring `onUpdate` to call `onChange(editor.getJSON())`. The editor
  // instance isn't exposed as a prop, so it's grabbed off the rendered
  // ProseMirror DOM node, which TipTap attaches to for every editor.
  const editorNode = screen.getByText('Hello').closest('.ProseMirror') as HTMLElement & {
    editor?: import('@tiptap/core').Editor;
  };
  const editor = editorNode.editor;
  expect(editor).toBeDefined();

  editor!.commands.insertContentAt(editor!.state.doc.content.size, ' world');

  await waitFor(() => {
    expect(onChange).toHaveBeenCalled();
  });

  const lastCallJson = onChange.mock.calls.at(-1)?.[0];
  expect(JSON.stringify(lastCallJson)).toContain('world');
});

test('does not call onChange on initial render', async () => {
  const onChange = vi.fn();
  render(<NoteEditor content={DOC_WITH_HELLO} onChange={onChange} />);
  await screen.findByText('Hello');
  expect(onChange).not.toHaveBeenCalled();
});

test("a brand-new note's empty doc still renders a paragraph to click into, not a bare empty div", async () => {
  const onChange = vi.fn();
  render(<NoteEditor content={{ type: 'doc', content: [] }} onChange={onChange} />);

  const editorNode = await screen.findByRole('textbox');
  await waitFor(() => {
    expect(editorNode.querySelector('p')).toBeInTheDocument();
  });
});

test('a malformed note with no content array at all also renders a paragraph, not nothing', async () => {
  const onChange = vi.fn();
  render(<NoteEditor content={{}} onChange={onChange} />);

  const editorNode = await screen.findByRole('textbox');
  await waitFor(() => {
    expect(editorNode.querySelector('p')).toBeInTheDocument();
  });
});

describe('isSafeLinkUri', () => {
  // Regression coverage for the control-character scheme-sniffing bypass: a
  // hand-rolled regex that didn't strip tab/newline/CR before matching a
  // scheme treated "java\tscript:alert(1)" as schemeless (so "safe,
  // relative") while a real browser still strips those characters and
  // executes it as javascript:. Parsing with the native URL constructor
  // (same normalization browsers apply) closes this.
  test.each([
    'javascript:alert(1)',
    'java\tscript:alert(1)',
    'java\nscript:alert(1)',
    '\tjavascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    '//evil.com', // protocol-relative — would otherwise inherit our own http(s) via origin resolution
  ])('rejects %j', (uri) => {
    expect(isSafeLinkUri(uri)).toBe(false);
  });

  test.each(['http://example.com', 'https://example.com', 'mailto:a@b.com', '/workspaces/123', ''])(
    'accepts %j',
    (uri) => {
      expect(isSafeLinkUri(uri)).toBe(true);
    },
  );
});
