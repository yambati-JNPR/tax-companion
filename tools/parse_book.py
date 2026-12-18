#!/usr/bin/env python3
"""Parse a pdftotext -layout dump of an Income-tax Act / Rules book into structured JSON.

Usage: python3 -I tools/parse_book.py <book-id> <input.txt> <output.json> "<Title>" <unit: section|rule>

Every section/rule keeps:
  n        its number as printed ("2", "80C", "202")
  heading  the marginal heading printed above it
  chapter  / part it sits in
  text     the full text, line by line, page furniture stripped
  notes    amendment footnotes printed with it
  page     the PDF page it starts on (1-based), so the UI can open the original
The parser never rewrites legal text: it only removes page headers/footers.
"""
import json, re, sys

NOISE = [
    re.compile(r"^\s*Income Tax Department\s*$"),
    re.compile(r"^\s*Ministry of Finance, Government of India\s*$"),
    re.compile(r"Downloaded/Printed"),
    re.compile(r"^\s*\d+\s+\d+\s+of\s+\d+\s*$"),
]
HEADER = re.compile(r"^\s*Income Tax Department\s*$")
CHAPTER = re.compile(r"^\s+CHAPTER\s+([IVXLC]+(?:-[A-Z]+)?)\s*$")
PART = re.compile(r"^\s{6,}([A-Z])\.\u2014(\S.*)$")
SCHEDULE = re.compile(r"^\s+['\[\"]?(?:THE\s+)?SCHEDULE\s+([IVXLC]+)\b")
APPENDIX = re.compile(r"^\s+APPENDIX\s+([IVXLC]+)\s*$")
START = re.compile(r"^(\d{1,3})([A-Z]{0,5})\s?\.(?:[\s\u00ad]+|(?=\(|\d+\[|[A-Z]))(\S.*)$")
FOOTNOTE = re.compile(
    r"^\s*\d{1,3}[a-z]?\.\s+.*?(by (the )?(Act No|IT \(|Income-tax \(|Finance|Taxation)|Corrigendum|w\.e\.f\.|w\.r\.e\.f\.)"
)
QUOTE_END = re.compile(r"['\u2019\"\u201d][\.,;:]?\s*$")


def roman(s):
    vals = dict(I=1, V=5, X=10, L=50, C=100)
    total = 0
    for i, ch in enumerate(s):
        v = vals[ch]
        if i + 1 < len(s) and vals[s[i + 1]] > v:
            total -= v
        else:
            total += v
    return total


def clean(raw_lines):
    """Yield (pdf_page, line) with page furniture removed; page counts headers."""
    page = 0
    out = []
    for line in raw_lines:
        line = line.rstrip("\n").rstrip()
        if HEADER.match(line):
            page += 1
            out.append((page, None))  # page-break marker
            continue
        if any(p.search(line) for p in NOISE):
            continue
        out.append((max(page, 1), line.replace("\f", "")))
    return out


def tidy(lines):
    # trim blank runs at both ends, collapse 3+ blank lines to one
    while lines and not lines[0].strip():
        lines.pop(0)
    while lines and not lines[-1].strip():
        lines.pop()
    res, blank = [], 0
    for l in lines:
        if not l.strip():
            blank += 1
            if blank > 1:
                continue
        else:
            blank = 0
        res.append(l)
    return res


def parse(book, path, title, unit):
    raw = open(path, encoding="utf-8", errors="replace").read().split("\n")
    stream = clean(raw)

    chapters, sections, schedules = [], [], []
    cur_ch = cur_part = None
    cur = None          # current section/rule/schedule dict
    pending = []        # lines since last page break: candidates for a heading
    last_num = 0
    in_tail = False     # schedules / appendices region
    fn_mode = False     # inside an amendment footnote (runs to the end of the page)
    fn_open_quote = False
    preamble = []
    tail_min = 500 if book == "act" else 300

    def flush():
        nonlocal cur
        if cur is not None:
            cur["text"] = "\n".join(tidy(cur["lines"]))
            del cur["lines"]
            cur = None

    def add_note(line, new):
        target = cur if cur is not None else None
        if target is None:
            return
        txt = re.sub(r"\s+", " ", line.strip())
        if new or not target["notes"]:
            target["notes"].append(txt)
        else:
            target["notes"][-1] += "\n" + txt

    for page, line in stream:
        if line is None:  # page break
            pending = []
            # a footnote quoting old text may spill onto the next page
            fn_mode = fn_mode and fn_open_quote
            continue

        # ---- amendment footnotes (never part of the operative text) ----
        if FOOTNOTE.match(line):
            fn_mode = True
            fn_open_quote = "read as under" in line or "read as follows" in line
            add_note(line, True)
            continue
        if fn_mode:
            if line.strip():
                add_note(line, False)
                if fn_open_quote and QUOTE_END.search(line):
                    fn_open_quote = False
            continue

        m_sched = SCHEDULE.match(line) or APPENDIX.match(line)
        if m_sched and last_num >= tail_min:
            sid = ("SCH-" if SCHEDULE.match(line) else "APP-") + m_sched.group(1)
            if not schedules or schedules[-1]["id"] != sid:
                flush()
                in_tail = True
                cur = {"id": sid, "num": m_sched.group(1),
                       "kind": "schedule" if sid.startswith("SCH") else "appendix",
                       "title": "", "page": page, "lines": [], "notes": []}
                schedules.append(cur)
                continue

        if in_tail:
            cur["lines"].append(line)
            st = line.strip()
            if not cur["title"] and st and not st.startswith(("(", "[")):
                cur["title"] = re.sub(r"\s+", " ", st)
            continue

        m_ch = CHAPTER.match(line)
        if m_ch:
            flush()
            cur_ch = {"id": m_ch.group(1), "title": "", "page": page, "parts": []}
            chapters.append(cur_ch)
            cur_part = None
            pending = ["__CHAPTER__"]
            continue
        if pending == ["__CHAPTER__"] and line.strip() and line.strip().isupper():
            cur_ch["title"] = (cur_ch["title"] + " " + line.strip()).strip()
            continue
        if pending and pending[0] == "__CHAPTER__" and not line.strip():
            continue

        m_pt = PART.match(line)
        if m_pt and cur_ch is not None:
            flush()
            cur_part = {"id": m_pt.group(1), "title": m_pt.group(2).strip()}
            cur_ch["parts"].append(cur_part)
            pending = []
            continue

        m = START.match(line)
        if m:
            num = int(m.group(1))
            suffix = m.group(2)
            ok = (num > last_num and num <= last_num + 12) or (num == last_num and suffix)
            heading_lines = [l for l in pending if l.strip() and l != "__CHAPTER__"]
            # a real marginal heading: 1-4 short lines directly above, ending with "."
            if heading_lines and (len(heading_lines) > 4 or not re.search(r"[.\]:]\s*$", heading_lines[-1])):
                # no full stop: still a heading if the number is exactly the next one expected
                strict_next = (num == last_num + 1 and not suffix) or (num == last_num and suffix)
                if not (strict_next and len(heading_lines) <= 3):
                    heading_lines = []
            inline_heading = None
            if ok and not heading_lines and len(m.group(3)) < 200 and m.group(3).rstrip().endswith(".") \
                    and not m.group(3).startswith("("):
                inline_heading = m.group(3).strip()
            lettered = (unit == "rule" and num == last_num and suffix
                        and re.match(r"^\d+[A-Z]+\s?\.\s?\S", line) is not None)
            if lettered and not heading_lines and not inline_heading:
                heading_lines = ["Rule " + m.group(1) + suffix]
            if ok and (heading_lines or inline_heading):
                if inline_heading:
                    heading_lines = [inline_heading]
                flush()
                heading = re.sub(r"\s+", " ", " ".join(l.strip() for l in heading_lines)).strip()
                heading = re.sub(r"^\d+[a-z]?\[", "", heading)
                cur = {"n": m.group(1) + suffix, "heading": heading,
                       "chapter": cur_ch["id"] if cur_ch else None,
                       "part": cur_part["id"] if cur_part else None,
                       "page": page, "lines": [line], "notes": []}
                sections.append(cur)
                last_num = num
                pending = []
                continue

        if pending and pending[0] == "__CHAPTER__":
            pending = []
        if cur is None:
            preamble.append(line)
        else:
            cur["lines"].append(line)
        pending.append(line)
    flush()

    # The heading of section k+1 was read as the trailing lines of section k when both
    # share a page; strip that echo from the end of section k.
    for a, b in zip(sections, sections[1:]):
        lines = a["text"].split("\n")
        hb = b["heading"]
        tail = ""
        for k in range(len(lines) - 1, max(len(lines) - 4, -1), -1):
            tail = (lines[k].strip() + " " + tail).strip()
            if re.sub(r"\s+", " ", tail) == hb:
                a["text"] = "\n".join(tidy(lines[:k]))
                break

    return {
        "book": book, "title": title, "unit": unit,
        "preamble": "\n".join(tidy(preamble)),
        "chapters": chapters, "sections": sections, "schedules": schedules,
    }


if __name__ == "__main__":
    book, src, dst, title, unit = sys.argv[1:6]
    data = parse(book, src, title, unit)
    with open(dst, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{book}: {len(data['chapters'])} chapters, {len(data['sections'])} {unit}s, "
          f"{len(data['schedules'])} schedules/appendices, "
          f"last {unit} {data['sections'][-1]['n'] if data['sections'] else '-'}")
