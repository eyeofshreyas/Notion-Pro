import pytest

from app.document_processing.extraction import ExtractionError, extract_text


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
