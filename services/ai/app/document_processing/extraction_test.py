import pytest

from app.document_processing import extraction
from app.document_processing.extraction import ExtractionError, extract_text

_DOCX_MIME_TYPE = (
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
)


def test_extracts_text_from_a_real_pdf_with_page_numbers():
    import fitz

    doc = fitz.open()
    page1 = doc.new_page()
    page1.insert_text((72, 72), "Hello from page one")
    page2 = doc.new_page()
    page2.insert_text((72, 72), "Hello from page two")
    result = extract_text(doc.tobytes(), "application/pdf")
    assert result.page_count == 2
    assert result.units[0][0] == 1
    assert "Hello from page one" in result.units[0][1]
    assert result.units[1][0] == 2
    assert "Hello from page two" in result.units[1][1]


def test_extracts_text_from_a_real_docx():
    import io

    from docx import Document as DocxDocument

    doc = DocxDocument()
    doc.add_paragraph("Hello from a DOCX")
    buf = io.BytesIO()
    doc.save(buf)
    docx_mime_type = (
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )
    result = extract_text(buf.getvalue(), docx_mime_type)
    assert "Hello from a DOCX" in result.units[0][1]
    assert result.units[0][0] is None
    assert result.page_count is None


def test_extracts_plain_text():
    result = extract_text(b"hello world", "text/plain")
    assert result.units == [(None, "hello world")]


def test_raises_extraction_error_for_empty_text():
    with pytest.raises(ExtractionError):
        extract_text(b"   \n\n  ", "text/plain")


def test_raises_extraction_error_for_corrupt_pdf():
    with pytest.raises(ExtractionError):
        extract_text(b"not a real pdf", "application/pdf")


def test_raises_extraction_error_for_oversized_docx_zip(monkeypatch):
    import io

    from docx import Document as DocxDocument

    # A real zip bomb needs a crafted zip whose central directory lies about
    # uncompressed size; building one in-memory isn't a one-liner, so instead
    # lower the threshold far below a normal small DOCX's real declared size
    # and confirm the guard rejects it before python-docx ever runs.
    monkeypatch.setattr(extraction, "_MAX_DOCX_UNCOMPRESSED_BYTES", 10)

    doc = DocxDocument()
    doc.add_paragraph("Hello from a DOCX")
    buf = io.BytesIO()
    doc.save(buf)

    with pytest.raises(ExtractionError):
        extract_text(buf.getvalue(), _DOCX_MIME_TYPE)


def test_raises_extraction_error_for_docx_with_too_many_zip_entries(monkeypatch):
    import io

    from docx import Document as DocxDocument

    monkeypatch.setattr(extraction, "_MAX_DOCX_ZIP_ENTRIES", 1)

    doc = DocxDocument()
    doc.add_paragraph("Hello from a DOCX")
    buf = io.BytesIO()
    doc.save(buf)

    with pytest.raises(ExtractionError):
        extract_text(buf.getvalue(), _DOCX_MIME_TYPE)


def test_legitimate_small_docx_passes_the_zip_bomb_guard():
    import io

    from docx import Document as DocxDocument

    doc = DocxDocument()
    doc.add_paragraph("Hello from a DOCX")
    buf = io.BytesIO()
    doc.save(buf)

    result = extract_text(buf.getvalue(), _DOCX_MIME_TYPE)
    assert "Hello from a DOCX" in result.units[0][1]
