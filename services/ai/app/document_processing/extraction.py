import io
import re
import zipfile
from dataclasses import dataclass

import fitz
from docx import Document

_DOCX_MIME_TYPE = (
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
)

# Mirrors apps/api/src/modules/documents/document.upload-validation.ts
SUPPORTED_MIME_TYPES = ("application/pdf", _DOCX_MIME_TYPE, "text/plain")

_RUNS_OF_BLANK_LINES = re.compile(r"\n{3,}")

# DOCX is a zip container. A crafted file can declare a tiny on-disk size but
# an enormous uncompressed size (a "zip bomb"), which would blow up memory
# inside python-docx well before any request-level CPU timeout notices -
# this is memory pressure, not CPU time. Check the zip's own declared sizes
# before handing the bytes to python-docx. A legitimate DOCX has on the
# order of tens of internal entries (document.xml, styles, a few rels/media
# files) and nowhere near a gigabyte of text content, so these limits are
# generous for real documents while still catching a bomb early.
_MAX_DOCX_UNCOMPRESSED_BYTES = 500 * 1024 * 1024  # 500 MB
_MAX_DOCX_ZIP_ENTRIES = 2000


class ExtractionError(Exception):
    """Raised when a document is corrupted, unreadable, or has no extractable text."""


@dataclass
class ExtractedDocument:
    units: list[tuple[int | None, str]]
    page_count: int | None


def _normalize(text: str) -> str:
    return _RUNS_OF_BLANK_LINES.sub("\n\n", text)


def extract_text(file_bytes: bytes, mime_type: str) -> ExtractedDocument:
    if mime_type == "application/pdf":
        units, page_count = _extract_pdf(file_bytes)
    elif mime_type == _DOCX_MIME_TYPE:
        units, page_count = _extract_docx(file_bytes)
    elif mime_type == "text/plain":
        units = [(None, file_bytes.decode("utf-8", errors="replace"))]
        page_count = None
    else:
        raise ValueError(f"Unsupported MIME type: {mime_type}")

    units = [(page_number, _normalize(text)) for page_number, text in units]

    if not "".join(text for _, text in units).strip():
        raise ExtractionError("Document contains no extractable text")

    return ExtractedDocument(units=units, page_count=page_count)


def _extract_pdf(file_bytes: bytes) -> tuple[list[tuple[int | None, str]], int]:
    try:
        doc = fitz.open(stream=file_bytes, filetype="pdf")
        units = [(i + 1, page.get_text()) for i, page in enumerate(doc)]
        page_count = doc.page_count
    except Exception as exc:
        raise ExtractionError(f"Failed to parse PDF: {exc}") from exc
    return units, page_count


def _extract_docx(file_bytes: bytes) -> tuple[list[tuple[int | None, str]], None]:
    _check_docx_zip_bounds(file_bytes)
    try:
        doc = Document(io.BytesIO(file_bytes))
        text = "\n".join(p.text for p in doc.paragraphs)
    except Exception as exc:
        raise ExtractionError(f"Failed to parse DOCX: {exc}") from exc
    return [(None, text)], None


def _check_docx_zip_bounds(file_bytes: bytes) -> None:
    """Reject an oversized or over-populated DOCX zip before python-docx parses it."""
    try:
        with zipfile.ZipFile(io.BytesIO(file_bytes)) as archive:
            infos = archive.infolist()
    except zipfile.BadZipFile as exc:
        raise ExtractionError(f"Failed to parse DOCX: {exc}") from exc

    if len(infos) > _MAX_DOCX_ZIP_ENTRIES:
        raise ExtractionError(
            f"DOCX has too many zip entries ({len(infos)} > {_MAX_DOCX_ZIP_ENTRIES})"
        )

    total_uncompressed = sum(info.file_size for info in infos)
    if total_uncompressed > _MAX_DOCX_UNCOMPRESSED_BYTES:
        raise ExtractionError(
            f"DOCX uncompressed size ({total_uncompressed} bytes) exceeds the "
            f"{_MAX_DOCX_UNCOMPRESSED_BYTES} byte limit"
        )
