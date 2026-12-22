import re
from dataclasses import dataclass

# Extraction already collapses runs of 3+ newlines down to exactly two
# (app/document_processing/extraction.py's _normalize), but a paragraph break
# can still show up as "\n\n" or "\n \n" depending on source whitespace, so
# the split tolerates either.
_PARAGRAPH_BREAK = re.compile(r"\n\s*\n")


@dataclass
class Chunk:
    index: int
    page_number: int | None
    content: str


def chunk_text(
    units: list[tuple[int | None, str]], chunk_size: int, overlap: int
) -> list[Chunk]:
    """Pack each (page_number, text) unit into overlapping chunks.

    Each unit is chunked independently, so a chunk never spans two units
    (and therefore never spans two PDF pages). `index` is assigned
    sequentially across the whole document, continuing across units.
    """
    chunks: list[Chunk] = []
    for page_number, text in units:
        _chunk_unit(text, page_number, chunk_size, overlap, chunks)
    return chunks


def _chunk_unit(
    text: str,
    page_number: int | None,
    chunk_size: int,
    overlap: int,
    chunks: list[Chunk],
) -> None:
    paragraphs = [p.strip() for p in _PARAGRAPH_BREAK.split(text) if p.strip()]
    if not paragraphs:
        return

    # Clamp so a misconfigured overlap >= chunk_size can never leave a
    # freshly-flushed chunk with zero room, which would spin forever below.
    overlap = max(0, min(overlap, chunk_size - 1))
    current = ""

    def flush() -> None:
        nonlocal current
        chunks.append(
            Chunk(index=len(chunks), page_number=page_number, content=current)
        )
        current = current[-overlap:] if overlap else ""

    for paragraph in paragraphs:
        # A paragraph boundary gets a blank-line separator; continuing the
        # same (hard-split) paragraph across chunks does not.
        pending = f"\n\n{paragraph}" if current else paragraph
        # Walk `pending` with an offset instead of re-slicing off the front
        # each iteration (`pending = pending[len(take):]`) - that re-slice
        # copies the entire remainder every time, which is O(n^2) over one
        # long paragraph. Advancing `pos` never copies more than `take`.
        pos = 0
        length = len(pending)
        while pos < length:
            room = chunk_size - len(current)
            if room <= 0:
                flush()
                continue
            take = pending[pos : pos + room]
            current += take
            pos += len(take)
            if pos < length:
                # The chunk is now exactly full and more of this paragraph
                # remains - hard-split it: flush and keep going with the
                # overlap tail seeded into the next chunk.
                flush()

    if current:
        chunks.append(
            Chunk(index=len(chunks), page_number=page_number, content=current)
        )
