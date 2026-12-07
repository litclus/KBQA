"""PDF layout parser used by the ingestion worker.

Returns a Document AST (sections + blocks) instead of a flat string. Scanned
PDFs are reported as unsupported; this service intentionally does not OCR.
"""

from __future__ import annotations

import os
import re
import statistics
import tempfile
from typing import Any

import pdfplumber
from fastapi import FastAPI, File, HTTPException, UploadFile
from pypdf import PdfReader

MAX_BYTES = int(os.getenv("MAX_PDF_BYTES", str(50 * 1024 * 1024)))
MAX_PAGES = int(os.getenv("MAX_PDF_PAGES", "500"))

CJK_RE = re.compile(r"[\u4e00-\u9fff]")
NUMBERED_RE = re.compile(
    r"^(第[一二三四五六七八九十百千0-9]+[章节篇部]|[0-9]+(?:\.[0-9]+){0,3}[\.、\s]|[一二三四五六七八九十]+、)"
)

app = FastAPI(title="KBQA PDF Parser", version="0.1.0")


def join_words(words: list[dict[str, Any]]) -> str:
    parts = [str(word.get("text", "")) for word in words]
    text = "".join(parts) if CJK_RE.search("".join(parts)) else " ".join(parts)
    return re.sub(r"[ \t]+", " ", text).strip()


def group_lines(words: list[dict[str, Any]]) -> list[dict[str, Any]]:
    ordered = sorted(words, key=lambda word: (round(float(word["top"]) / 3), float(word["x0"])))
    lines: list[dict[str, Any]] = []
    current: list[dict[str, Any]] = []
    current_top = 0.0
    for word in ordered:
        top = float(word["top"])
        if not current or abs(top - current_top) <= 3:
            current.append(word)
            current_top = top if not current[:-1] else current_top
        else:
            lines.append(
                {
                    "text": join_words(current),
                    "size": max(float(item.get("size", 0)) for item in current),
                    "font": str(current[0].get("fontname", "")),
                    "top": current_top,
                    "bottom": max(float(item.get("bottom", 0)) for item in current),
                    "x0": min(float(item.get("x0", 0)) for item in current),
                }
            )
            current = [word]
            current_top = top
    if current:
        lines.append(
            {
                "text": join_words(current),
                "size": max(float(item.get("size", 0)) for item in current),
                "font": str(current[0].get("fontname", "")),
                "top": current_top,
                "bottom": max(float(item.get("bottom", 0)) for item in current),
                "x0": min(float(item.get("x0", 0)) for item in current),
            }
        )
    return [line for line in lines if line["text"]]


def table_to_markdown(table: list[list[Any]]) -> str:
    if not table:
        return ""
    rows = [["" if cell is None else str(cell).replace("\n", " ").replace("|", "\\|") for cell in row] for row in table]
    width = max(len(row) for row in rows)
    rows = [row + [""] * (width - len(row)) for row in rows]
    header = rows[0]
    body = rows[1:]
    lines = [
        "| " + " | ".join(header) + " |",
        "| " + " | ".join(["---"] * width) + " |",
    ]
    lines.extend("| " + " | ".join(row) + " |" for row in body)
    return "\n".join(lines)


def read_outline(path: str) -> list[dict[str, Any]]:
    try:
        reader = PdfReader(path)
        result: list[dict[str, Any]] = []

        def walk(items: Any, level: int = 1) -> None:
            if not isinstance(items, list):
                return
            for item in items:
                if isinstance(item, list):
                    walk(item, level + 1)
                else:
                    try:
                        page = reader.get_destination_page_number(item) + 1
                    except Exception:
                        page = None
                    title = str(getattr(item, "title", "") or "").strip()
                    if title:
                        result.append({"title": title, "level": min(level, 6), "page": page})

        walk(reader.outline)
        return result
    except Exception:
        return []


def heading_level(line: dict[str, Any], body_size: float, size_rank: dict[float, int]) -> int | None:
    text = line["text"].strip()
    if not text or len(text) > 120:
        return None
    size = line["size"]
    font = line["font"].lower()
    numbered = bool(NUMBERED_RE.match(text))
    bold = "bold" in font
    if size >= body_size * 1.12 or (bold and size >= body_size * 1.02) or numbered:
        if numbered:
            if re.match(r"^第[一二三四五六七八九十百千0-9]+[章节篇部]", text):
                return 1
            dots = text.split("、")[0].count(".")
            return min(max(dots + 1, 1), 6)
        return size_rank.get(round(size, 1), 2)
    return None


def parse_pdf(path: str, filename: str) -> dict[str, Any]:
    outline = read_outline(path)
    outline_titles = {re.sub(r"\s+", "", item["title"]).lower() for item in outline if item.get("title")}

    with pdfplumber.open(path) as pdf:
        page_count = len(pdf.pages)
        if page_count > MAX_PAGES:
            raise HTTPException(status_code=413, detail=f"PDF has more than {MAX_PAGES} pages")

        pages: list[dict[str, Any]] = []
        total_chars = 0
        all_sizes: list[tuple[float, int]] = []

        for page_number, page in enumerate(pdf.pages, start=1):
            words = page.extract_words(extra_attrs=["size", "fontname"])
            total_chars += sum(len(str(word.get("text", ""))) for word in words)
            for word in words:
                size = float(word.get("size", 0))
                if size > 0:
                    all_sizes.append((size, len(str(word.get("text", "")))))
            lines = group_lines(words)

            tables: list[dict[str, Any]] = []
            table_boxes: list[tuple[float, float, float, float]] = []
            try:
                found = page.find_tables()
                for table in found:
                    box = tuple(float(value) for value in table.bbox)
                    table_boxes.append(box)  # type: ignore[arg-type]
                    data = table.extract()
                    markdown = table_to_markdown(data)
                    if markdown:
                        tables.append({"markdown": markdown, "page": page_number, "bbox": box})
            except Exception:
                pass

            def in_table(line: dict[str, Any]) -> bool:
                x = (float(line["x0"]) + 10, float(line["top"]) + 5)
                for x0, top, x1, bottom in table_boxes:
                    if x0 <= x[0] <= x1 and top <= x[1] <= bottom:
                        return True
                return False

            pages.append(
                {
                    "page": page_number,
                    "lines": [line for line in lines if not in_table(line)],
                    "tables": tables,
                }
            )

    if total_chars < 20:
        return {
            "title": filename.rsplit(".", 1)[0],
            "sourceType": "pdf",
            "pageCount": page_count,
            "status": "unsupported_scanned",
            "sections": [],
            "metadata": {"reason": "no text layer; OCR is not supported"},
        }

    sizes = [size for size, weight in all_sizes for _ in range(min(weight, 20))]
    body_size = statistics.median(sizes) if sizes else 11.0
    heading_sizes = sorted({round(line["size"], 1) for page in pages for line in page["lines"] if line["size"] >= body_size * 1.12}, reverse=True)
    size_rank = {size: index + 1 for index, size in enumerate(heading_sizes[:6])}

    # Remove repeated running headers/footers.
    repeated: set[str] = set()
    for page in pages:
        candidates = page["lines"][:2] + page["lines"][-2:]
        for line in candidates:
            key = re.sub(r"\d+", "", line["text"]).strip().lower()
            if len(key) < 4:
                continue
            count = sum(
                1
                for other in pages
                if any(re.sub(r"\d+", "", item["text"]).strip().lower() == key for item in other["lines"][:2] + other["lines"][-2:])
            )
            if count >= max(2, int(page_count * 0.5)):
                repeated.add(key)

    root: dict[str, Any] = {
        "level": 0,
        "heading": "正文",
        "path": "正文",
        "pageFrom": 1,
        "pageTo": page_count,
        "blocks": [],
        "children": [],
    }
    stack: list[dict[str, Any]] = [root]
    paragraph_buffer: list[str] = []
    buffer_page: int | None = None

    def flush_paragraph() -> None:
        nonlocal paragraph_buffer, buffer_page
        if not paragraph_buffer:
            return
        text = "\n".join(paragraph_buffer).strip()
        if text:
            stack[-1]["blocks"].append(
                {"type": "paragraph", "text": text, "page": buffer_page or 1}
            )
        paragraph_buffer = []
        buffer_page = None

    for page in pages:
        current_page = page["page"]
        for line in page["lines"]:
            text = line["text"].strip()
            key = re.sub(r"\d+", "", text).strip().lower()
            if not text or key in repeated:
                continue
            normalized = re.sub(r"\s+", "", text).lower()
            outline_hit = normalized in outline_titles
            level = heading_level(line, body_size, size_rank)
            if outline_hit and level is None:
                level = 2
            if level is not None:
                flush_paragraph()
                while len(stack) > 1 and stack[-1]["level"] >= level:
                    stack.pop()
                parent = stack[-1]
                path = text if parent["level"] == 0 else f"{parent['path']} > {text}"
                section = {
                    "level": level,
                    "heading": text,
                    "path": path,
                    "pageFrom": current_page,
                    "pageTo": current_page,
                    "blocks": [],
                    "children": [],
                }
                parent["children"].append(section)
                stack.append(section)
            else:
                if buffer_page is None:
                    buffer_page = current_page
                paragraph_buffer.append(text)
                stack[-1]["pageTo"] = max(stack[-1].get("pageTo", current_page), current_page)
                if sum(len(item) for item in paragraph_buffer) >= 600:
                    flush_paragraph()

        flush_paragraph()
        for table in page["tables"]:
            stack[-1]["blocks"].append(
                {
                    "type": "table",
                    "text": table["markdown"],
                    "markdown": table["markdown"],
                    "page": table["page"],
                    "bbox": table["bbox"],
                }
            )
            stack[-1]["pageTo"] = current_page

    reader = PdfReader(path)
    metadata = {}
    try:
        metadata = {key: str(value) for key, value in (reader.metadata or {}).items()}
    except Exception:
        pass

    return {
        "title": (metadata.get("/Title") or filename.rsplit(".", 1)[0]).strip(),
        "sourceType": "pdf",
        "pageCount": page_count,
        "status": "ok",
        "sections": root["children"],
        "metadata": {
            "outline": outline,
            "pdf": metadata,
            "bodyFontSize": body_size,
        },
    }


@app.get("/healthz")
def healthz() -> dict[str, Any]:
    return {"ok": True}


@app.post("/parse/pdf")
async def parse_pdf_endpoint(file: UploadFile = File(...)) -> dict[str, Any]:
    payload = await file.read()
    if len(payload) > MAX_BYTES:
        raise HTTPException(status_code=413, detail=f"PDF is larger than {MAX_BYTES // (1024 * 1024)}MB")
    suffix = ".pdf"
    handle, temp_path = tempfile.mkstemp(suffix=suffix)
    try:
        with os.fdopen(handle, "wb") as output:
            output.write(payload)
        return parse_pdf(temp_path, file.filename or "document.pdf")
    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(status_code=422, detail=f"PDF parse failed: {error}") from error
    finally:
        try:
            os.unlink(temp_path)
        except OSError:
            pass


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app:app", host="0.0.0.0", port=int(os.getenv("PORT", "8001")))
