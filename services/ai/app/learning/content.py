from app.vector_store.qdrant_store import get_chunks_by_source

_MAX_CONTEXT_CHARS = 6000


def assemble_content(
    source_type: str,
    owner_id: str,
    workspace_id: str,
    source_id: str,
    content: str | None,
) -> str:
    """
    Assemble text content for an AI tool to process.

    For notes, truncates the provided plain text to the budget.
    For documents, fetches and concatenates chunks from the vector store.

    Args:
        source_type: "note" or "document"
        owner_id: The owner's ID
        workspace_id: The workspace's ID
        source_id: The note or document ID
        content: Plain text (for notes) or None (for documents)

    Returns:
        The assembled text, truncated to _MAX_CONTEXT_CHARS.

    Raises:
        ValueError: If the final assembled text is empty.
    """
    if content is not None:
        text = content
    else:
        text = "\n\n".join(
            hit["content"]
            for hit in get_chunks_by_source(source_id, owner_id, workspace_id)
        )

    text = text[:_MAX_CONTEXT_CHARS]

    if not text.strip():
        raise ValueError("No content available to generate from")

    return text
