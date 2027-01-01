// ADR 0009: only http(s), relative, and mailto links are allowed. Anything
// else (notably javascript:/data:) is a stored-XSS vector once note content
// is later rendered read-only elsewhere, so it's rejected before TipTap's
// Link extension will ever attach it as an href — covers both `setLink`
// calls and paste/autolink, not just one path in. Also used to validate an
// image URL inserted via the slash command, for the same reason.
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
