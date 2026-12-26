import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  useGetConversationQuery,
  useAskQuestionMutation,
  type MessageDTO,
} from '../../services/conversationsApi';
import { Button } from '../../components/ui/button';

type SendState =
  | { status: 'idle' }
  | { status: 'pending'; content: string }
  | { status: 'error'; content: string };

function citationHref(workspaceId: string, source: MessageDTO['sources'][number]): string {
  return source.sourceType === 'note'
    ? `/workspaces/${workspaceId}/notes/${source.sourceId}`
    : `/workspaces/${workspaceId}/documents`;
}

function citationLabel(index: number, source: MessageDTO['sources'][number]): string {
  const page =
    source.sourceType === 'document' && source.pageNumber != null
      ? ` (p. ${source.pageNumber})`
      : '';
  return `[${index}] ${source.title}${page}`;
}

// Cards render below the whole message, never inline in its text node — the
// backend's `content` is plain prose with no positional marker tying a word
// to a source, so there's nothing to anchor an inline citation to.
function CitationCards({
  workspaceId,
  sources,
}: {
  workspaceId: string;
  sources: MessageDTO['sources'];
}) {
  if (sources.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      {sources.map((source, index) => (
        <Link
          key={`${source.chunkId}-${index}`}
          to={citationHref(workspaceId, source)}
          className="rounded-card border border-border bg-surface px-3 py-2 text-xs text-text hover:bg-accent-soft"
        >
          <p className="font-medium">{citationLabel(index + 1, source)}</p>
          <p className="text-text-muted">{source.excerpt}</p>
        </Link>
      ))}
    </div>
  );
}

function MessageBubble({ workspaceId, message }: { workspaceId: string; message: MessageDTO }) {
  const isUser = message.role === 'user';
  return (
    <div className={`flex flex-col gap-2 ${isUser ? 'items-end' : 'items-start'}`}>
      <p
        className={`max-w-lg rounded-card px-3 py-2 text-sm ${
          isUser ? 'bg-accent text-white' : 'border border-border bg-surface text-text'
        }`}
      >
        {message.content}
      </p>
      {!isUser && <CitationCards workspaceId={workspaceId} sources={message.sources} />}
    </div>
  );
}

export function ChatThreadPage({
  workspaceId,
  conversationId,
}: {
  workspaceId: string;
  conversationId: string;
}) {
  const { data, isLoading, refetch } = useGetConversationQuery(conversationId);
  const [askQuestion] = useAskQuestionMutation();
  const [sendState, setSendState] = useState<SendState>({ status: 'idle' });
  const [draft, setDraft] = useState('');

  async function send(content: string) {
    setSendState({ status: 'pending', content });
    try {
      await askQuestion({ conversationId, content }).unwrap();
    } catch {
      setSendState({ status: 'error', content });
      return;
    }
    // Deliberately outside the try/catch above: a refetch failure here comes
    // after the message was already sent successfully, so it must not get
    // misattributed as a send failure (which would offer a Retry that
    // duplicates the message server-side). RTK Query keeps the previous
    // `data` around alongside the new `error`, and the render guard below
    // only bails on a missing `data`, so a failed refetch just leaves the
    // thread showing slightly stale content instead of blanking the page.
    await refetch();
    setSendState({ status: 'idle' });
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const content = draft.trim();
    if (!content) return;
    setDraft('');
    void send(content);
  }

  if (isLoading) {
    return <p className="text-text-muted">Loading…</p>;
  }

  // Only bails when there's genuinely nothing to show — a thread that's
  // already loaded stays rendered even if a LATER refetch (after a
  // successful send) fails; RTK Query keeps the stale `data` around
  // alongside the new `error` rather than clearing it.
  if (!data) {
    return <p className="text-sm text-red-600">Could not load conversation. Try again.</p>;
  }

  const isBusy = sendState.status === 'pending';

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-4">
        {data.messages.map((message) => (
          <MessageBubble key={message.id} workspaceId={workspaceId} message={message} />
        ))}

        {sendState.status !== 'idle' && (
          <>
            <MessageBubble
              workspaceId={workspaceId}
              message={{
                id: 'pending',
                conversationId,
                role: 'user',
                content: sendState.content,
                sources: [],
                createdAt: new Date().toISOString(),
              }}
            />
            {sendState.status === 'pending' && (
              <p className="text-sm text-text-muted" aria-live="polite">
                Thinking…
              </p>
            )}
            {sendState.status === 'error' && (
              <div className="flex items-center gap-2">
                <p className="text-sm text-red-600" role="alert">
                  Could not get a response. Try again.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void send(sendState.content)}
                >
                  Retry
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex items-end gap-2">
        <textarea
          aria-label="Message"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          disabled={isBusy}
          rows={2}
          className="min-h-10 flex-1 rounded-card border border-border bg-surface px-3 py-2 text-sm text-text placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50"
        />
        <Button type="submit" disabled={isBusy || !draft.trim()}>
          {sendState.status === 'pending' ? 'Sending…' : 'Send'}
        </Button>
      </form>
    </div>
  );
}
