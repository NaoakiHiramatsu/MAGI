"""Deterministic, persona-aware chunk selection (no LLM, no embeddings).

score(chunk, unit) = relevance(proposal, chunk)            character 2/3-gram overlap (no tokenizer needed for Japanese)
                   + persona_weight * persona term hits     e.g. MELCHIOR: 費用/統計, BALTHASAR: リスク/安全 ...
                   + numeric_bonus  (units that prefer numbers, for chunks with figures / code-computed summaries)

Chunks get run-wide ids D1, D2 ... (position over all attached documents), so the same passage has the same id
for every unit. Each unit receives its best chunks until its character budget is used up; lower-scored chunks
are the ones left out. To move to embeddings / RAG later, only `score_chunks` needs replacing.
"""
from __future__ import annotations

import math
import re
import unicodedata

DEFAULT_OPTIONS = {
    "max_chars": 2000,  # doc context per unit
    "max_refs": 8,  # chunks per unit
    "max_chars_per_ref": 400,  # one chunk in the context
    "persona_weight": 0.08,
    "persona_cap": 5,  # max counted hits per chunk
    "numeric_bonus": 0.15,
    "min_score": 0.02,  # chunks scoring below this are never sent
    "persona_terms": {},  # unit -> [terms]
    "numeric_units": [],  # units that get numeric_bonus
}

_WORD = re.compile(r"[0-9a-z]+|[぀-ヿ㐀-鿿豈-﫿]+")
_NUM = re.compile(r"\d[\d,]*(\.\d+)?\s*(%|円|万|億|千|件|人|時間|日|ヶ月|か月|年)?")


def normalize(s: str) -> str:
    return unicodedata.normalize("NFKC", s or "").lower()


def grams(s: str) -> set[str]:
    out: set[str] = set()
    for w in _WORD.findall(normalize(s)):
        if w.isascii():
            if len(w) > 1:
                out.add(w)
            continue
        for n in (2, 3):
            out.update(w[i : i + n] for i in range(len(w) - n + 1))
        if len(w) == 1:
            out.add(w)
    return out


def relevance(q: set[str], c: set[str]) -> float:
    if not q or not c:
        return 0.0
    return len(q & c) / math.sqrt(len(q) * len(c))


def location_label(doc: dict, chunk: dict) -> str:
    loc = chunk.get("loc") or {}
    parts = []
    if "page" in loc:
        parts.append(f"p.{loc['page']}")
    if "sheet" in loc:
        parts.append(f"{loc['sheet']}!{loc['range']}" if loc.get("range") else str(loc["sheet"]))
    elif "row_start" in loc:
        parts.append(f"{loc['row_start']}〜{loc['row_end']}行" if loc.get("row_end") != loc.get("row_start") else f"{loc['row_start']}行")
    if loc.get("heading") and "sheet" not in loc:
        parts.append(str(loc["heading"])[:40])
    if "table" in loc:
        parts.append(f"表{loc['table']}")
    return " / ".join(parts)


def flatten(documents: list[dict]) -> list[dict]:
    """All usable chunks with run-wide ids D1..Dn."""
    flat = []
    for doc in documents:
        if not isinstance(doc, dict) or doc.get("status") != "ready":
            continue
        for ch in doc.get("chunks") or []:
            text = str(ch.get("text") or "").strip()
            if not text:
                continue
            flat.append(
                {
                    "id": f"D{len(flat) + 1}",
                    "doc_id": str(doc.get("doc_id") or ""),
                    "filename": str(doc.get("filename") or "document"),
                    "type": str(doc.get("type") or ""),
                    "kind": str(ch.get("kind") or "text"),
                    "heading": ch.get("heading"),
                    "text": text,
                    "loc": ch.get("loc") or {},
                    "label": location_label(doc, ch),
                }
            )
    return flat


def score_chunks(proposal: str, chunks: list[dict], terms: list[str], numeric: bool, opt: dict) -> list[tuple[float, dict]]:
    q = grams(proposal)
    norm_terms = [normalize(t) for t in terms if t]
    scored = []
    for ch in chunks:
        body = f"{ch.get('heading') or ''}\n{ch['text']}"
        rel = relevance(q, grams(body))
        low = normalize(body)
        hits = min(opt["persona_cap"], sum(low.count(t) for t in norm_terms))
        bonus = 0.0
        if numeric and ch["kind"] == "summary":
            bonus = opt["numeric_bonus"] * 1.5  # code-computed figures beat raw rows
        elif numeric and len(_NUM.findall(body)) >= 3:
            bonus = opt["numeric_bonus"]
        scored.append((rel + opt["persona_weight"] * hits + bonus, ch))
    scored.sort(key=lambda x: (-x[0], int(x[1]["id"][1:])))
    return scored


def cut(s: str, n: int) -> str:
    return s if len(s) <= n else s[: max(0, n - 1)] + "…"


def select(proposal: str, units: list[str], documents: list[dict], options: dict | None = None) -> dict:
    opt = {**DEFAULT_OPTIONS, **(options or {})}
    chunks = flatten(documents)
    out = {}
    for unit in units:
        scored = score_chunks(proposal, chunks, opt["persona_terms"].get(unit, []), unit in opt["numeric_units"], opt)
        picked, used, dropped = [], 0, 0
        for score, ch in scored:
            if score < opt["min_score"]:
                dropped += 1
                continue
            header = f"[{ch['id']}] {ch['filename']}" + (f" / {ch['label']}" if ch["label"] else "")
            body = cut(ch["text"], opt["max_chars_per_ref"])
            block = f"{header}\n{body}"
            add = len(block) + (2 if picked else 0)
            if len(picked) >= opt["max_refs"] or used + add > opt["max_chars"]:
                dropped += 1
                continue
            picked.append((score, ch, block))
            used += add
        # context in relevance order; ids stay run-wide
        refs = [
            {
                "id": ch["id"],
                "doc_id": ch["doc_id"],
                "filename": ch["filename"],
                "type": ch["type"],
                "kind": ch["kind"],
                "loc": ch["loc"],
                "label": ch["label"],
                "excerpt": cut(ch["text"], 300),
                "score": round(score, 4),
            }
            for score, ch, _ in picked
        ]
        out[unit] = {
            "context": "\n\n".join(block for _, _, block in picked),
            "refs": refs,
            "chars": used,
            "files": len({r["doc_id"] for r in refs}),
            "dropped": dropped,
        }
    return {"units": out, "total_chunks": len(chunks)}
