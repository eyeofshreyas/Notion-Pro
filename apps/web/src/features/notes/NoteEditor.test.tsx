import { render, screen, waitFor } from '@testing-library/react';
import { NoteEditor } from './NoteEditor';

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
