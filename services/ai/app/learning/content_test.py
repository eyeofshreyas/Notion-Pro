import pytest

from app.learning.content import assemble_content


def test_assemble_content_truncates_given_note_content_to_budget(mocker):
    mocker.patch("app.learning.content._MAX_CONTEXT_CHARS", 10)

    result = assemble_content("note", "owner1", "ws1", "n1", "a" * 20)

    assert result == "a" * 10


def test_assemble_content_fetches_and_orders_document_chunks_when_content_is_none(mocker):
    chunks = [
        {"content": "first", "chunk_index": 0},
        {"content": "second", "chunk_index": 1},
    ]
    get_chunks_spy = mocker.patch(
        "app.learning.content.get_chunks_by_source", return_value=chunks
    )

    result = assemble_content("document", "owner1", "ws1", "d1", None)

    get_chunks_spy.assert_called_once_with("d1", "owner1", "ws1")
    assert result == "first\n\nsecond"


def test_assemble_content_truncates_concatenated_document_chunks_to_budget(mocker):
    mocker.patch("app.learning.content._MAX_CONTEXT_CHARS", 8)
    mocker.patch(
        "app.learning.content.get_chunks_by_source",
        return_value=[{"content": "a" * 20, "chunk_index": 0}],
    )

    result = assemble_content("document", "owner1", "ws1", "d1", None)

    assert result == "a" * 8


def test_assemble_content_raises_when_nothing_to_assemble(mocker):
    mocker.patch("app.learning.content.get_chunks_by_source", return_value=[])

    with pytest.raises(ValueError, match="No content available"):
        assemble_content("document", "owner1", "ws1", "d1", None)
