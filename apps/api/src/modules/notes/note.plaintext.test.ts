import { extractPlainText } from './note.plaintext';

test('extracts plain text from a simple paragraph doc', () => {
  const content = {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello world' }] }],
  };
  expect(extractPlainText(content)).toBe('Hello world');
});

test('concatenates multiple inline text nodes within the same block with no separator', () => {
  const content = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Hello ' },
          { type: 'text', text: 'world', marks: [{ type: 'bold' }] },
        ],
      },
    ],
  };
  expect(extractPlainText(content)).toBe('Hello world');
});

test('joins separate block-level siblings with a newline', () => {
  const content = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'First' }] },
      { type: 'heading', content: [{ type: 'text', text: 'Second' }] },
    ],
  };
  expect(extractPlainText(content)).toBe('First\nSecond');
});

test('flattens a nested list into one line of text per item', () => {
  const content = {
    type: 'doc',
    content: [
      {
        type: 'bulletList',
        content: [
          {
            type: 'listItem',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'One' }] }],
          },
          {
            type: 'listItem',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Two' }] }],
          },
        ],
      },
    ],
  };
  expect(extractPlainText(content)).toBe('One\nTwo');
});

test('returns an empty string for empty, null, or malformed input', () => {
  expect(extractPlainText({ type: 'doc', content: [] })).toBe('');
  expect(extractPlainText(null)).toBe('');
  expect(extractPlainText(undefined)).toBe('');
  expect(extractPlainText('not an object')).toBe('');
  expect(extractPlainText({ type: 'doc' })).toBe(''); // missing content array
});
