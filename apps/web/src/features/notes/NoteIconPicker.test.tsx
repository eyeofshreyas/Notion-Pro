import { fireEvent, render, screen } from '@testing-library/react';
import { NoteIconPicker } from './NoteIconPicker';

test('opens the picker, picks an icon, and calls onChange with it', () => {
  const onChange = vi.fn();
  render(<NoteIconPicker icon={null} onChange={onChange} />);

  fireEvent.click(screen.getByRole('button', { name: 'Add page icon' }));
  fireEvent.click(screen.getByRole('button', { name: 'Use 📚 as the page icon' }));

  expect(onChange).toHaveBeenCalledWith('📚');
  // Closes after a pick instead of staying open for another selection.
  expect(screen.queryByRole('button', { name: 'Use 📚 as the page icon' })).not.toBeInTheDocument();
});

test('shows a "Remove icon" option only once an icon is set, and clears it', () => {
  const onChange = vi.fn();
  render(<NoteIconPicker icon="📚" onChange={onChange} />);

  fireEvent.click(screen.getByRole('button', { name: 'Change page icon' }));
  fireEvent.click(screen.getByRole('button', { name: 'Remove icon' }));

  expect(onChange).toHaveBeenCalledWith(null);
});

test('closes on an outside click without calling onChange', () => {
  const onChange = vi.fn();
  render(
    <div>
      <NoteIconPicker icon={null} onChange={onChange} />
      <button type="button">outside</button>
    </div>,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Add page icon' }));
  expect(screen.getByRole('button', { name: 'Use 📚 as the page icon' })).toBeInTheDocument();

  fireEvent.mouseDown(screen.getByRole('button', { name: 'outside' }));

  expect(screen.queryByRole('button', { name: 'Use 📚 as the page icon' })).not.toBeInTheDocument();
  expect(onChange).not.toHaveBeenCalled();
});

test('closes on Escape', () => {
  const onChange = vi.fn();
  render(<NoteIconPicker icon={null} onChange={onChange} />);

  fireEvent.click(screen.getByRole('button', { name: 'Add page icon' }));
  fireEvent.keyDown(document, { key: 'Escape' });

  expect(screen.queryByRole('button', { name: 'Use 📚 as the page icon' })).not.toBeInTheDocument();
});
