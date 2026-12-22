export function extractPlainText(content: unknown): string {
  if (!isObject(content)) {
    return '';
  }

  const node = content as Record<string, unknown>;

  // If it's a text node, return its text property
  if (node.type === 'text') {
    const text = node.text;
    return typeof text === 'string' ? text : '';
  }

  // If there's no content array, return empty string
  const contentArray = node.content;
  if (!Array.isArray(contentArray)) {
    return '';
  }

  // Block-level nodes that join children with newline
  const blockTypes = new Set([
    'doc',
    'bulletList',
    'orderedList',
    'listItem',
    'blockquote',
    'table',
    'tableRow',
  ]);

  // Recursively extract text from all children
  const childTexts = contentArray
    .map((child) => extractPlainText(child))
    .filter((text) => text !== '');

  // Join with newline for block types, empty string for inline types
  const separator = blockTypes.has(String(node.type)) ? '\n' : '';
  return childTexts.join(separator);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
