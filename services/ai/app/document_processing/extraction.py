import io
import re
from dataclasses import dataclass

import fitz
from docx import Document

_DOCX_MIME_TYPE = (
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
)

# Mirrors apps/api/src/modules/documents/document.upload-validation.ts
SUPPORTED_MIME_TYPES = ("application/pdf", _DOCX_MIME_TYPE, "text/plain")

_RUNS_OF_BLANK_LINES = re.compile(r"\n{3,}")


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
    try:
        doc = Document(io.BytesIO(file_bytes))
        text = "\n".join(p.text for p in doc.paragraphs)
    except Exception as exc:
        raise ExtractionError(f"Failed to parse DOCX: {exc}") from exc
    return [(None, text)], None
