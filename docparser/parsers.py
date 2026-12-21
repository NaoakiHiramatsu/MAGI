"""File -> normalized document.

Every format is reduced to the same structure so the deliberation side never sees format differences:

    {
      "doc_id": "d-<sha1 12>", "filename": str, "type": "pdf|xlsx|csv|docx|txt|md", "size": int,
      "status": "ready" | "empty" | "failed", "error": str | None, "warnings": [str],
      "stats": {...},
      "chunks": [{"n": int, "kind": "text|table|summary", "heading": str | None, "text": str,
                  "loc": {"page"?, "sheet"?, "range"?, "row_start"?, "row_end"?, "heading"?}}]
    }

Nothing is written to disk and nothing embedded in a file is executed (no macros, no PDF JavaScript).
"""
from __future__ import annotations

import csv
import hashlib
import io
import re
import statistics
import unicodedata
import zipfile
from typing import Any, Iterable

import limits

SUPPORTED = ("pdf", "xlsx", "csv", "docx", "txt", "md")


class ParseError(Exception):
    """Expected failure with a message safe to show to the user."""


# ---------------------------------------------------------------- helpers
def safe_filename(name: str) -> str:
    """Display-only name: no path parts, no control chars, bounded length. Never used as a path."""
    base = re.split(r"[\\/]", str(name or ""))[-1]
    base = "".join(ch for ch in base if unicodedata.category(ch)[0] != "C").strip()
    return (base or "untitled")[:120]


def ext_of(name: str) -> str:
    m = re.search(r"\.([A-Za-z0-9]+)$", name or "")
    return m.group(1).lower() if m else ""


def clean_text(s: Any) -> str:
    """Normalize whitespace; 【】 are reserved for prompt headings, so they are replaced."""
    t = str(s if s is not None else "")
    t = t.replace("【", "〔").replace("】", "〕").replace("\x00", "")
    t = re.sub(r"[ \t　]+", " ", t)
    t = re.sub(r"\n{3,}", "\n\n", t)
    return t.strip()


def decode_text(data: bytes) -> str:
    if b"\x00" in data[:4096]:
        raise ParseError("テキストファイルとして読めません（バイナリが含まれています）")
    for enc in ("utf-8-sig", "cp932", "euc-jp"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("latin-1")


def check_zip(data: bytes, required: str) -> None:
    """xlsx/docx are zip containers: validate structure and guard against zip bombs."""
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as e:
        raise ParseError("ファイルが壊れているか、形式が拡張子と一致しません") from e
    infos = zf.infolist()
    if len(infos) > limits.MAX_ZIP_ENTRIES:
        raise ParseError("ファイル内部の要素数が上限を超えています")
    total = sum(i.file_size for i in infos)
    compressed = max(1, sum(i.compress_size for i in infos))
    if total > limits.MAX_UNZIPPED_BYTES or total / compressed > limits.MAX_ZIP_RATIO:
        raise ParseError("展開後のデータ量が上限を超えています")
    names = {i.filename for i in infos}
    if "[Content_Types].xml" not in names or required not in names:
        raise ParseError("ファイルが壊れているか、形式が拡張子と一致しません")


def chunk_paragraphs(text: str, size: int) -> list[str]:
    """Split on blank lines / line breaks into chunks of about `size` chars."""
    parts = [p.strip() for p in re.split(r"\n\s*\n", text) if p.strip()]
    out: list[str] = []
    buf = ""
    for p in parts:
        while len(p) > size:  # very long paragraph: hard split
            head, p = p[:size], p[size:]
            if buf:
                out.append(buf)
                buf = ""
            out.append(head)
        if buf and len(buf) + len(p) + 1 > size:
            out.append(buf)
            buf = p
        else:
            buf = f"{buf}\n{p}" if buf else p
    if buf:
        out.append(buf)
    return out


def col_letter(idx: int) -> str:
    s = ""
    idx += 1
    while idx:
        idx, r = divmod(idx - 1, 26)
        s = chr(65 + r) + s
    return s


def to_number(v: Any) -> float | None:
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return float(v)
    if isinstance(v, str):
        s = v.strip().replace(",", "").replace("，", "").replace("¥", "").replace("￥", "").replace("円", "")
        if s.endswith("%"):
            s = s[:-1]
        try:
            return float(s) if re.fullmatch(r"[-+]?\d+(\.\d+)?", s) else None
        except ValueError:
            return None
    return None


def fmt_num(x: float) -> str:
    return f"{int(x):,}" if float(x).is_integer() else f"{x:,.2f}"


class Builder:
    """Collects chunks while enforcing per-file limits."""

    def __init__(self) -> None:
        self.chunks: list[dict] = []
        self.chars = 0
        self.warnings: list[str] = []
        self.truncated = False

    def add(self, kind: str, text: str, loc: dict, heading: str | None = None) -> bool:
        text = clean_text(text)
        if not text:
            return True
        if len(self.chunks) >= limits.MAX_CHUNKS or self.chars + len(text) > limits.MAX_TEXT_CHARS:
            if not self.truncated:
                self.warnings.append("抽出量が上限に達したため、以降の内容は省略しました")
                self.truncated = True
            return False
        self.chunks.append(
            {"n": len(self.chunks) + 1, "kind": kind, "heading": heading, "text": text, "loc": {k: v for k, v in loc.items() if v is not None}}
        )
        self.chars += len(text)
        return True


# ---------------------------------------------------------------- tables (csv / xlsx / docx)
def table_chunks(b: Builder, header: list[str], rows: list[tuple[int, list[str]]], loc_base: dict, title: str, range_of=None, summarize: bool = True) -> None:
    """rows: (row_number, cells). Emits row-group chunks (header repeated) and a code-computed summary."""
    if not rows:
        return
    head = " | ".join(h or f"列{i + 1}" for i, h in enumerate(header))
    step = limits.TABLE_ROWS_PER_CHUNK
    for i in range(0, len(rows), step):
        group = rows[i : i + step]
        lines = [head] + [" | ".join(c for c in cells) for _, cells in group]
        loc = dict(loc_base, row_start=group[0][0], row_end=group[-1][0])
        if range_of:
            loc["range"] = range_of(group[0][0], group[-1][0])
        if not b.add("table", "\n".join(lines), loc, heading=title):
            return
    summary = summarize_columns(header, [cells for _, cells in rows]) if summarize else []
    if summary:
        loc = dict(loc_base, row_start=rows[0][0], row_end=rows[-1][0])
        if range_of:
            loc["range"] = range_of(rows[0][0], rows[-1][0])
        b.add("summary", f"{title} の数値列の集計（コードで計算）\n" + "\n".join(summary), loc, heading=title)


TOTAL_LABEL = re.compile(r"^\s*(合計|小計|総計|総額|計|累計|total|subtotal|sum|grand total)\s*$", re.IGNORECASE)


def summarize_columns(header: list[str], rows: list[list[str]]) -> list[str]:
    """count / sum / mean / min / max for columns that are mostly numeric. Formula cells without a
    stored result are rendered as text (see xlsx) and therefore never counted. Rows labelled 合計/小計/total
    in any text cell are excluded so totals are not counted twice."""
    out = []
    totals = [r for r in rows if any(TOTAL_LABEL.match(str(c)) for c in r)]
    rows = [r for r in rows if r not in totals]
    width = max((len(r) for r in rows), default=0)
    for c in range(width):
        values = [r[c] for r in rows if c < len(r) and str(r[c]).strip() != ""]
        nums = [n for n in (to_number(v) for v in values) if n is not None]
        if len(nums) < 2 or len(nums) < 0.6 * len(values):
            continue
        name = header[c] if c < len(header) and header[c] else f"列{c + 1}"
        out.append(
            f"{name}: 件数 {len(nums)}、合計 {fmt_num(sum(nums))}、平均 {fmt_num(statistics.fmean(nums))}、"
            f"最小 {fmt_num(min(nums))}、最大 {fmt_num(max(nums))}"
            + (f"（数値以外 {len(values) - len(nums)} 件は除外）" if len(values) > len(nums) else "")
        )
    if out and totals:
        out.append(f"※ 合計・小計の行（{len(totals)} 行）は集計から除外")
    return out


# ---------------------------------------------------------------- formats
def parse_pdf(data: bytes, b: Builder, stats: dict) -> None:
    if not data.startswith(b"%PDF"):
        raise ParseError("ファイルが壊れているか、形式が拡張子と一致しません")
    from pypdf import PdfReader  # BSD; never executes embedded JavaScript

    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted and not reader.decrypt(""):
            raise ParseError("パスワード付きの PDF は読めません")
        pages = reader.pages
        n = len(pages)
    except ParseError:
        raise
    except Exception as e:  # noqa: BLE001 - corrupt file
        raise ParseError("PDF を読み込めません（ファイルが壊れている可能性があります）") from e
    stats["pages"] = n
    if n > limits.MAX_PDF_PAGES:
        b.warnings.append(f"ページ数が上限（{limits.MAX_PDF_PAGES}）を超えたため、先頭 {limits.MAX_PDF_PAGES} ページのみ読み込みました")
    for i in range(min(n, limits.MAX_PDF_PAGES)):
        try:
            text = pages[i].extract_text() or ""
        except Exception:  # noqa: BLE001
            b.warnings.append(f"{i + 1} ページ目のテキストを抽出できませんでした")
            continue
        for part in chunk_paragraphs(clean_text(text), limits.CHUNK_CHARS):
            if not b.add("text", part, {"page": i + 1}):
                return


def parse_xlsx(data: bytes, b: Builder, stats: dict) -> None:
    check_zip(data, "xl/workbook.xml")
    if any(name.lower().endswith("vbaproject.bin") for name in zipfile.ZipFile(io.BytesIO(data)).namelist()):
        b.warnings.append("マクロが含まれていますが、実行せずに無視しました")
    import openpyxl  # MIT; does not evaluate formulas or run macros

    try:
        wb_f = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=False)  # formulas
        wb_v = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)  # stored results
    except Exception as e:  # noqa: BLE001
        raise ParseError("Excel ファイルを読み込めません（ファイルが壊れている可能性があります）") from e
    names = wb_f.sheetnames
    stats["sheets"] = len(names)
    cells_read = 0
    no_value = 0
    if len(names) > limits.MAX_SHEETS:
        b.warnings.append(f"シート数が上限（{limits.MAX_SHEETS}）を超えたため、先頭 {limits.MAX_SHEETS} シートのみ読み込みました")
    for name in names[: limits.MAX_SHEETS]:
        ws_f, ws_v = wb_f[name], wb_v[name]
        grid: list[tuple[int, list[str]]] = []
        min_col, max_col = None, -1
        for r_idx, (row_f, row_v) in enumerate(zip(ws_f.iter_rows(), ws_v.iter_rows()), start=1):
            if r_idx > limits.MAX_ROWS or cells_read >= limits.MAX_CELLS:
                b.warnings.append(f"シート「{name}」は行数またはセル数の上限に達したため、途中まで読み込みました")
                break
            cells: list[str] = []
            for c_idx, (cf, cv) in enumerate(zip(row_f, row_v)):
                cells_read += 1
                f = getattr(cf, "value", None)
                v = getattr(cv, "value", None)
                if isinstance(f, str) and f.startswith("="):
                    if v is None:
                        no_value += 1
                        text = f"（数式 {f}、計算結果なし）"
                    else:
                        text = f"{fmt_num(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else v} [数式 {f}]"
                else:
                    text = "" if v is None else (fmt_num(v) if isinstance(v, float) else str(v))
                cells.append(clean_text(text).replace("\n", " "))
                if text:
                    min_col = c_idx if min_col is None else min(min_col, c_idx)
                    max_col = max(max_col, c_idx)
            if any(cells):
                grid.append((r_idx, cells))
        if not grid or min_col is None:
            continue
        rows = [(r, cells[min_col : max_col + 1] + [""] * max(0, max_col + 1 - len(cells))) for r, cells in grid]
        header_row, header = rows[0]
        body = rows[1:]
        title = f"シート「{name}」"
        # numeric columns are summarised from the stored values: "1,200 [数式 =...]" -> 1200
        def strip_formula(cells: list[str]) -> list[str]:
            return [re.sub(r" \[数式 .*\]$", "", c) for c in cells]

        rng = lambda r1, r2, c1=min_col, c2=max_col: f"{col_letter(c1)}{r1}:{col_letter(c2)}{r2}"  # noqa: E731
        if body:
            table_chunks(b, header, body, {"sheet": name}, title, range_of=rng, summarize=False)
            summary = summarize_columns(header, [strip_formula(c) for _, c in body])
            if summary:
                b.add(
                    "summary",
                    f"{title} の数値列の集計（コードで計算。計算結果のない数式セルは除外）\n" + "\n".join(summary),
                    {"sheet": name, "range": rng(body[0][0], body[-1][0]), "row_start": body[0][0], "row_end": body[-1][0]},
                    heading=title,
                )
        else:
            b.add("table", " | ".join(header), {"sheet": name, "range": rng(header_row, header_row), "row_start": header_row, "row_end": header_row}, heading=title)
    stats["cells"] = cells_read
    stats["formulas_without_value"] = no_value
    if no_value:
        b.warnings.append(f"計算結果が保存されていない数式セルが {no_value} 個あります（値は推測していません）")
    wb_f.close()
    wb_v.close()


def parse_csv(data: bytes, b: Builder, stats: dict) -> None:
    text = decode_text(data)
    sample = text[:4096]
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",\t;")
    except csv.Error:
        dialect = csv.excel
    reader = csv.reader(io.StringIO(text), dialect)
    rows: list[tuple[int, list[str]]] = []
    for i, row in enumerate(reader, start=1):
        if i > limits.MAX_ROWS + 1:
            b.warnings.append(f"行数が上限（{limits.MAX_ROWS}）を超えたため、途中まで読み込みました")
            break
        cells = [clean_text(c).replace("\n", " ") for c in row]
        if any(cells):
            rows.append((i, cells))
    if not rows:
        return
    header = rows[0][1]
    stats["rows"] = len(rows) - 1
    table_chunks(b, header, rows[1:], {}, "CSV")
    if len(rows) == 1:
        b.add("table", " | ".join(header), {"row_start": rows[0][0], "row_end": rows[0][0]}, heading="CSV")


def parse_docx(data: bytes, b: Builder, stats: dict) -> None:
    check_zip(data, "word/document.xml")
    import docx  # python-docx, MIT
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    try:
        d = docx.Document(io.BytesIO(data))
    except Exception as e:  # noqa: BLE001
        raise ParseError("Word ファイルを読み込めません（ファイルが壊れている可能性があります）") from e
    heading: str | None = None
    buf: list[str] = []
    tables = 0

    def flush() -> bool:
        nonlocal buf
        text = "\n".join(buf)
        buf = []
        for part in chunk_paragraphs(text, limits.CHUNK_CHARS):
            if not b.add("text", part, {"heading": heading}, heading=heading):
                return False
        return True

    body = d.element.body
    for el in body.iterchildren():
        tag = el.tag.rsplit("}", 1)[-1]
        if tag == "p":
            p = Paragraph(el, d)
            text = clean_text(p.text)
            style = (p.style.name if p.style is not None else "") or ""
            if text and (style.lower().startswith("heading") or style.startswith("見出し") or style == "Title"):
                if not flush():
                    return
                heading = text
                buf.append(text)
            elif text:
                buf.append(text)
        elif tag == "tbl":
            if not flush():
                return
            tables += 1
            t = Table(el, d)
            rows = []
            for r_i, row in enumerate(t.rows, start=1):
                cells = []
                prev = None
                for cell in row.cells:  # merged cells repeat the same object
                    if cell._tc is prev:
                        continue
                    prev = cell._tc
                    cells.append(clean_text(cell.text).replace("\n", " "))
                rows.append((r_i, cells))
            if rows:
                title = f"表{tables}" + (f"（{heading}）" if heading else "")
                table_chunks(b, rows[0][1], rows[1:], {"heading": heading, "table": tables}, title)
    flush()
    stats["tables"] = tables


def parse_txt(data: bytes, b: Builder, stats: dict) -> None:
    text = clean_text(decode_text(data))
    for part in chunk_paragraphs(text, limits.CHUNK_CHARS):
        if not b.add("text", part, {}):
            return


def parse_md(data: bytes, b: Builder, stats: dict) -> None:
    text = decode_text(data).replace("\r\n", "\n")
    heading: str | None = None
    buf: list[str] = []

    def flush() -> bool:
        nonlocal buf
        body = clean_text("\n".join(buf))
        buf = []
        for part in chunk_paragraphs(body, limits.CHUNK_CHARS):
            if not b.add("text", part, {"heading": heading}, heading=heading):
                return False
        return True

    for line in text.split("\n"):
        m = re.match(r"^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$", line)
        if m:
            if not flush():
                return
            heading = clean_text(m.group(2))
            buf.append(heading)
        else:
            buf.append(line)
    flush()


PARSERS = {"pdf": parse_pdf, "xlsx": parse_xlsx, "csv": parse_csv, "docx": parse_docx, "txt": parse_txt, "md": parse_md}


def parse_document(filename: str, data: bytes) -> dict:
    name = safe_filename(filename)
    kind = ext_of(name)
    doc = {
        "doc_id": "d-" + hashlib.sha1(data).hexdigest()[:12],
        "filename": name,
        "type": kind,
        "size": len(data),
        "status": "failed",
        "error": None,
        "warnings": [],
        "stats": {},
        "chunks": [],
    }
    if kind not in PARSERS:
        doc["error"] = f"非対応のファイル形式です（対応：{', '.join(SUPPORTED).upper()}）"
        return doc
    if len(data) > limits.MAX_FILE_BYTES:
        doc["error"] = f"ファイルサイズが上限（{limits.MAX_FILE_BYTES // (1024 * 1024)}MB）を超えています"
        return doc
    if not data:
        doc["error"] = "空のファイルです"
        return doc
    b = Builder()
    stats: dict = {}
    try:
        PARSERS[kind](data, b, stats)
    except ParseError as e:
        doc["error"] = str(e)
        doc["warnings"] = b.warnings
        return doc
    except Exception:  # noqa: BLE001 - never leak internals
        doc["error"] = "解析中にエラーが発生しました（ファイルが壊れている可能性があります）"
        return doc
    stats.update(chunks=len(b.chunks), chars=b.chars)
    doc.update(stats=stats, chunks=b.chunks, warnings=b.warnings)
    if b.chars < limits.MIN_TEXT_CHARS:
        doc["status"] = "empty"
        doc["error"] = "テキストを抽出できませんでした（スキャン画像の PDF などは対象外です）"
    else:
        doc["status"] = "ready"
    return doc


def iter_text(doc: dict) -> Iterable[str]:
    for c in doc.get("chunks", []):
        yield c.get("text", "")
