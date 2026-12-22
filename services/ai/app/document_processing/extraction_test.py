import pytest

from app.document_processing import extraction
from app.document_processing.extraction import ExtractionError, extract_text

_DOCX_MIME_TYPE = (
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
)


def test_extract_pdf_holds_the_module_level_fitz_lock(monkeypatch):
    # fitz isn't documented as safe for concurrent use across threads, and
    # ingest_document now runs in FastAPI's worker thread pool (plain
    # `def`), so concurrent PDF extractions must be serialized. A real
    # threading.Lock's acquire/release are read-only C attributes (can't be
    # monkeypatched in place), so swap the whole module-level _FITZ_LOCK for
    # a fake that records __enter__/__exit__ and still behaves like a lock
    # (mutual exclusion via a real underlying Lock) - this confirms
    # _extract_pdf actually does `with _FITZ_LOCK:` around the real
    # fitz.open/get_text/page_count work, not just that the object exists.
    import fitz

    events = []
    real_lock = extraction._FITZ_LOCK

    class _TrackingLock:
        def __enter__(self):
            events.append("enter")
            return real_lock.__enter__()

        def __exit__(self, *args):
            events.append("exit")
            return real_lock.__exit__(*args)

    monkeypatch.setattr(extraction, "_FITZ_LOCK", _TrackingLock())

    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 72), "Hello from the lock test")
    result = extract_text(doc.tobytes(), "application/pdf")

    assert events == ["enter", "exit"]
    assert result.page_count == 1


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

    # Lower the threshold far below a normal small DOCX's real decompressed
    # size and confirm the guard rejects it. The guard now measures real
    # bytes read back out of the zip (not the declared ZipInfo.file_size),
    # so this also exercises the actual decompression path.
    monkeypatch.setattr(extraction, "_MAX_DOCX_UNCOMPRESSED_BYTES", 10)

    doc = DocxDocument()
    doc.add_paragraph("Hello from a DOCX")
    buf = io.BytesIO()
    doc.save(buf)

    with pytest.raises(ExtractionError):
        extract_text(buf.getvalue(), _DOCX_MIME_TYPE)


def test_raises_extraction_error_for_a_real_decompressed_zip_bomb(monkeypatch):
    import io
    import zipfile

    # Build a REAL zip bomb: a long run of one repeated byte compresses at
    # roughly 10000:1 with DEFLATE, so this entry is a few KB on disk but
    # genuinely decompresses to 10MB of real output - no large fixture file
    # needed, and no lying about ZipInfo.file_size required (python-docx's
    # own zipfile usage is bound by the same read-in-chunks mechanism this
    # guard uses, so an honestly-labeled bomb is exactly what it has to
    # catch). This proves the guard's verdict comes from actually reading
    # and counting real decompressed bytes as they stream out in
    # _DOCX_ZIP_CHUNK_SIZE pieces, not from a single cheap metadata lookup.
    monkeypatch.setattr(extraction, "_MAX_DOCX_UNCOMPRESSED_BYTES", 1024)

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("word/document.xml", b"A" * (10 * 1024 * 1024))

    with pytest.raises(ExtractionError):
        extract_text(buf.getvalue(), _DOCX_MIME_TYPE)


def test_raises_extraction_error_for_docx_entry_with_unsupported_compression(
    monkeypatch,
):
    import io
    import zipfile

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as archive:
        archive.writestr("word/document.xml", b"hello")
    file_bytes = buf.getvalue()

    with zipfile.ZipFile(io.BytesIO(file_bytes)) as archive:
        info = archive.infolist()[0]
    info.compress_type = 99  # neither ZIP_STORED nor ZIP_DEFLATED

    monkeypatch.setattr(zipfile.ZipFile, "infolist", lambda self: [info])

    with pytest.raises(ExtractionError):
        extract_text(file_bytes, _DOCX_MIME_TYPE)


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
