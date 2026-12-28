import io
import logging
import re
import threading
import zipfile
from dataclasses import dataclass

import fitz
from docx import Document

logger = logging.getLogger(__name__)

_DOCX_MIME_TYPE = (
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
)

# Mirrors apps/api/src/modules/documents/document.upload-validation.ts
SUPPORTED_MIME_TYPES = ("application/pdf", _DOCX_MIME_TYPE, "text/plain")

_RUNS_OF_BLANK_LINES = re.compile(r"\n{3,}")

# DOCX is a zip container. A crafted file can be tiny on disk but expand to
# an enormous amount of real content (a "zip bomb" - plain repetition
# compresses at 1000:1+ with DEFLATE), which would blow up memory inside
# python-docx well before any request-level CPU timeout notices - this is
# memory pressure, not CPU time. ZipInfo.file_size is metadata read straight
# from the zip's central directory - attacker-supplied, same as every other
# header field - so a check that only sums file_size without ever opening
# the entries is trusting a number the file itself provided instead of
# verifying it. The guard below does not read that field at all for the
# size decision; it measures real decompressed bytes by streaming each
# entry through zf.open() in fixed chunks and bailing the instant the
# running total crosses the cap, so memory is bounded by one chunk at a
# time, never a full entry, and the verdict never depends on metadata being
# honest.
#
# Lowered from the previous 500 MB (declared-size) cap now that this is a
# real-bytes measurement: python-docx hands the decompressed document.xml to
# lxml, which can multiply the raw XML's in-memory footprint several-fold
# (DOM nodes, text buffers, etc.), so 200 MB of real decompressed XML still
# leaves comfortable headroom under a typical container memory limit.
_MAX_DOCX_UNCOMPRESSED_BYTES = 200 * 1024 * 1024  # 200 MB of real decompressed bytes
_MAX_DOCX_ZIP_ENTRIES = 2000
_DOCX_ZIP_CHUNK_SIZE = 65536

# `ingest_document` runs as a plain `def` route handler (see documents.py),
# which FastAPI executes in its worker thread pool - so two concurrent
# ingest requests can genuinely run on different OS threads at once.
# PyMuPDF (fitz) isn't documented as safe for concurrent use of its native
# parser across threads; two threads opening/reading fitz.Document objects
# at the same time risks native-level memory corruption. This lock
# serializes all fitz usage across the whole process. DOCX/TXT extraction
# don't touch fitz and are not affected.
_FITZ_LOCK = threading.Lock()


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
        # Nested (not combined `with A, B:`) so there's no ambiguity about
        # ordering: doc's own native teardown (fitz.Document.__exit__, i.e.
        # close()) must happen BEFORE the lock releases, since that teardown
        # is itself unsafe to run concurrently with another thread's fitz
        # call - the same hazard this lock exists to prevent in the first
        # place, just at the end of the object's life instead of the start.
        with _FITZ_LOCK:
            with fitz.open(stream=file_bytes, filetype="pdf") as doc:
                units = [(i + 1, page.get_text()) for i, page in enumerate(doc)]
                page_count = doc.page_count
    except Exception as exc:
        logger.warning("Failed to parse PDF: %s", exc)
        raise ExtractionError("Unable to read PDF file") from exc
    return units, page_count


def _extract_docx(file_bytes: bytes) -> tuple[list[tuple[int | None, str]], None]:
    _check_docx_zip_bounds(file_bytes)
    try:
        doc = Document(io.BytesIO(file_bytes))
        text = "\n".join(p.text for p in doc.paragraphs)
    except Exception as exc:
        logger.warning("Failed to parse DOCX: %s", exc)
        raise ExtractionError("Unable to read DOCX file") from exc
    return [(None, text)], None


def _check_docx_zip_bounds(file_bytes: bytes) -> None:
    """Reject an oversized, over-populated, or exotically-compressed DOCX zip
    before python-docx parses it.

    Measures REAL decompressed bytes (not the attacker-controlled declared
    ZipInfo.file_size) by streaming each entry through zf.open() in fixed
    chunks, so at no point does this hold more than one chunk of actual
    decompressed data in memory while proving the real total stays under cap.
    """
    try:
        with zipfile.ZipFile(io.BytesIO(file_bytes)) as archive:
            infos = archive.infolist()
            if len(infos) > _MAX_DOCX_ZIP_ENTRIES:
                logger.warning(
                    "DOCX has too many zip entries (%d > %d)",
                    len(infos),
                    _MAX_DOCX_ZIP_ENTRIES,
                )
                raise ExtractionError("File exceeds processing limits")

            total_uncompressed = 0
            for info in infos:
                if info.compress_type not in (
                    zipfile.ZIP_STORED,
                    zipfile.ZIP_DEFLATED,
                ):
                    logger.warning(
                        "DOCX entry %r uses unsupported compression type %s",
                        info.filename,
                        info.compress_type,
                    )
                    raise ExtractionError("Unable to read DOCX file")
                with archive.open(info) as entry:
                    while chunk := entry.read(_DOCX_ZIP_CHUNK_SIZE):
                        total_uncompressed += len(chunk)
                        if total_uncompressed > _MAX_DOCX_UNCOMPRESSED_BYTES:
                            logger.warning(
                                "DOCX uncompressed size exceeds the %d byte limit",
                                _MAX_DOCX_UNCOMPRESSED_BYTES,
                            )
                            raise ExtractionError("File exceeds processing limits")
    except zipfile.BadZipFile as exc:
        logger.warning("Failed to parse DOCX: %s", exc)
        raise ExtractionError("Unable to read DOCX file") from exc
