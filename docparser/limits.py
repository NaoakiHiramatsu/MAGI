"""Hard limits for the document parser. All values can be overridden by environment variables."""
import os


def _int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, default))
    except ValueError:
        return default


MAX_FILE_BYTES = _int("MAGI_DOC_MAX_FILE_BYTES", 10 * 1024 * 1024)  # one uploaded file
MAX_REQUEST_BYTES = _int("MAGI_DOC_MAX_REQUEST_BYTES", 15 * 1024 * 1024)  # one HTTP body (base64 / chunks)
MAX_PDF_PAGES = _int("MAGI_DOC_MAX_PDF_PAGES", 300)
MAX_SHEETS = _int("MAGI_DOC_MAX_SHEETS", 30)
MAX_CELLS = _int("MAGI_DOC_MAX_CELLS", 200_000)  # xlsx cells read in total
MAX_ROWS = _int("MAGI_DOC_MAX_ROWS", 20_000)  # csv / xlsx rows per sheet
MAX_TEXT_CHARS = _int("MAGI_DOC_MAX_TEXT_CHARS", 1_000_000)  # extracted text per file
MAX_CHUNKS = _int("MAGI_DOC_MAX_CHUNKS", 2_000)  # chunks per file
MAX_UNZIPPED_BYTES = _int("MAGI_DOC_MAX_UNZIPPED_BYTES", 100 * 1024 * 1024)  # xlsx/docx expanded size
MAX_ZIP_ENTRIES = _int("MAGI_DOC_MAX_ZIP_ENTRIES", 5_000)
MAX_ZIP_RATIO = _int("MAGI_DOC_MAX_ZIP_RATIO", 200)  # expanded / compressed (zip-bomb guard)
CHUNK_CHARS = _int("MAGI_DOC_CHUNK_CHARS", 500)  # target size of one text chunk
TABLE_ROWS_PER_CHUNK = _int("MAGI_DOC_TABLE_ROWS_PER_CHUNK", 15)
MIN_TEXT_CHARS = _int("MAGI_DOC_MIN_TEXT_CHARS", 20)  # below this a file counts as "no text"
