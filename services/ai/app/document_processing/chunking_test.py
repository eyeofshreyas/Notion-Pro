from app.document_processing.chunking import chunk_text


def test_chunk_text_splits_long_text_into_overlapping_chunks():
    text = "para one.\n\n" + ("word " * 500) + "\n\npara three."
    chunks = chunk_text([(None, text)], chunk_size=200, overlap=20)
    assert len(chunks) > 1
    assert chunks[1].content[:20] == chunks[0].content[-20:]
    assert all(c.page_number is None for c in chunks)


def test_chunk_text_single_short_paragraph_is_one_chunk():
    chunks = chunk_text([(None, "short text")], chunk_size=1000, overlap=100)
    assert len(chunks) == 1
    assert chunks[0].content == "short text"


def test_chunk_text_never_mixes_content_from_two_pages_into_one_chunk():
    chunks = chunk_text(
        [(1, "page one text"), (2, "page two text")], chunk_size=1000, overlap=100
    )
    assert len(chunks) == 2
    assert chunks[0].page_number == 1
    assert chunks[1].page_number == 2
    assert chunks[0].index == 0
    assert chunks[1].index == 1


def test_chunk_text_hard_splits_a_single_paragraph_longer_than_chunk_size():
    # No blank-line breaks at all - one giant paragraph, well over chunk_size.
    # Nothing may be silently dropped: every character must show up exactly
    # once across the stitched-back-together, overlap-stripped chunks.
    paragraph = "x" * 950
    chunks = chunk_text([(None, paragraph)], chunk_size=200, overlap=20)
    assert len(chunks) > 1
    rebuilt = chunks[0].content
    for chunk in chunks[1:]:
        assert chunk.content[:20] == rebuilt[-20:]
        rebuilt += chunk.content[20:]
    assert rebuilt == paragraph


def test_chunk_text_respects_chunk_size_upper_bound():
    text = "\n\n".join(
        f"paragraph number {i} with some filler words" for i in range(40)
    )
    chunks = chunk_text([(None, text)], chunk_size=100, overlap=10)
    assert all(len(c.content) <= 100 for c in chunks)


def test_chunk_text_empty_units_list_returns_no_chunks():
    assert chunk_text([], chunk_size=100, overlap=10) == []
