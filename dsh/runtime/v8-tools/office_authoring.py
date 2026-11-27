"""Author local, editable PPTX and text-searchable PDF from a submitted draft."""
from functools import lru_cache
from hashlib import sha256
import json
import os
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from unicodedata import normalize

from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont


class Fonts:
    def __init__(self):
        windows = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
        candidates = [
            (windows / "msyh.ttc", "Microsoft YaHei"),
            (windows / "seguisym.ttf", "Segoe UI Symbol"),
            (windows / "simsun.ttc", "SimSun"),
            (Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"), "DejaVu Sans"),
        ]
        self.fonts = []
        self.replacements = set()
        for file, family in candidates:
            if file.is_file():
                font = TTFont("DraftFont" + str(len(self.fonts)), str(file))
                pdfmetrics.registerFont(font)
                self.fonts.append((font, family))
        if not self.fonts:
            raise ValueError("DOCUMENT_FONT_UNAVAILABLE")

    @lru_cache(maxsize=8192)
    def select(self, char):
        return next(((font.fontName, family) for font, family in self.fonts
                     if ord(char) in font.face.charToGlyph), None)

    def visible(self, text):
        output = []
        for char in text.replace("\t", "    "):
            if char in "\ufe0e\ufe0f":
                continue
            if self.select(char):
                output.append(char)
            else:
                marker = f"U+{ord(char):04X}"
                self.replacements.add(marker)
                output.append("[" + marker + "]")
        return "".join(output)

    def runs(self, text):
        from itertools import groupby
        return [(name, family, "".join(chars)) for (name, family), chars in groupby(text, self.select)]

    def width(self, text, size):
        return sum(pdfmetrics.stringWidth(run, name, size) for name, _, run in self.runs(text))


def blocks(title, content, fonts):
    output = []
    for raw in content.splitlines():
        line = raw.strip()
        if not line or re.fullmatch(r"[-*_]{3,}", line):
            continue
        match = re.match(r"^#{1,6}\s+(.+)$", line)
        if match:
            line = match.group(1).strip()
            if not output and line == title:
                continue
        line = re.sub(r"\*\*([^*]+)\*\*|__([^_]+)__", lambda m: m.group(1) or m.group(2), line)
        line = re.sub(r"^[*-]\s+", "• ", line)
        output.append((bool(match), fonts.visible(line)))
    if not output:
        raise ValueError("DOCUMENT_CONTENT_REQUIRED")
    return output


def wrap(text, width, size, fonts):
    lines = []
    line = ""
    for token in re.findall(r"\S+|\s+", text):
        if token.isspace():
            if line:
                line += token
            continue
        if fonts.width(line + token, size) <= width:
            line += token
            continue
        if line.strip():
            lines.append(line.rstrip())
            line = ""
        if fonts.width(token, size) <= width:
            line = token
            continue
        for char in token:
            if fonts.width(line + char, size) > width:
                lines.append(line)
                line = ""
            line += char
    if line.strip():
        lines.append(line.rstrip())
    return lines


def make_pdf(title, content, output, fonts):
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfgen import canvas

    width, height = A4
    pdf = canvas.Canvas(str(output), pagesize=A4, invariant=1)
    pdf.setTitle(title)
    pages, current = [], []
    y = height - 60

    def end_page():
        pdf.setFillColor("#627180")
        pdf.setFont(fonts.fonts[0][0].fontName, 9)
        number = str(len(pages) + 1)
        pdf.drawRightString(width - 50, 32, number)
        pages.append("\n".join(current + [number]))
        current.clear()
        pdf.showPage()

    for size, shade, text in [(24, "#192D42", title)] + [
        (14, "#192D42", line) if heading else (11, "#253545", line)
        for heading, line in content
    ]:
        lines = wrap(text, width - 100, size, fonts)
        leading = size * 1.55
        if y - leading * (len(lines) + (1 if size >= 14 else 0)) < 60 and size >= 14 and current:
            end_page()
            y = height - 60
        for line in lines:
            if y < 60:
                end_page()
                y = height - 60
            pdf.setFillColor(shade)
            x = 50
            for font, _, run in fonts.runs(line):
                pdf.setFont(font, size)
                pdf.drawString(x, y, run)
                x += pdfmetrics.stringWidth(run, font, size)
            current.append(line)
            y -= leading
        y -= 6 if size >= 14 else 3

    if current:
        end_page()
    pdf.save()
    return pages


def make_pptx(title, content, output, fonts):
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.oxml.xmlchemy import OxmlElement
    from pptx.util import Pt

    deck = Presentation()
    deck.slide_width = Pt(960)
    deck.slide_height = Pt(540)
    deck.core_properties.title = title
    deck.core_properties.author = "伴行"
    sections = []
    heading = title
    body = []
    for is_heading, text in content:
        if is_heading:
            if body or heading != title:
                sections.append((heading, body))
            heading, body = text, []
        else:
            body.append(text)
    if body or heading != title or not sections:
        sections.append((heading, body))
    pages = []

    def add_lines(slide, lines, x, y, size, leading, shade):
        if not lines:
            return
        box = slide.shapes.add_textbox(Pt(x), Pt(y), Pt(960 - 2*x), Pt(len(lines) * leading + 2))
        frame = box.text_frame
        frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = 0
        frame.word_wrap = False
        for index, line in enumerate(lines):
            p = frame.paragraphs[0] if index == 0 else frame.add_paragraph()
            p.space_before = p.space_after = Pt(0)
            p.line_spacing = Pt(leading)
            for _, family, segment in fonts.runs(line):
                run = p.add_run()
                run.text = segment
                run.font.name = family
                run.font.size = Pt(size)
                run.font.color.rgb = RGBColor.from_string(shade)
                east_asian = OxmlElement("a:ea")
                east_asian.set("typeface", family)
                run._r.get_or_add_rPr().append(east_asian)

    for heading, paragraphs in sections:
        full_heading = wrap(heading, 809, 30, fonts)
        heading = " ".join(full_heading[:2])
        body_lines = [line for paragraph in full_heading[2:] + paragraphs for line in wrap(paragraph, 808, 21, fonts)]
        cursor = 0
        while cursor < len(body_lines) or cursor == 0:
            caption = heading + ("（续）" if cursor else "")
            headline = wrap(caption, 809, 30, fonts)
            y = 55 + len(headline)*39 + 27
            limit = max(1, int((490-y)//30))
            selected = body_lines[cursor:cursor+limit]
            slide = deck.slides.add_slide(deck.slide_layouts[6])
            slide.background.fill.solid()
            slide.background.fill.fore_color.rgb = RGBColor.from_string("FAFBFA")
            add_lines(slide, headline, 63, 54, 30, 39, "192D42")
            add_lines(slide, selected, 63, y, 21, 30, "253545")
            number = str(len(pages)+1)
            add_lines(slide, [number], 63, 503, 11, 17, "627180")
            pages.append("\n".join(headline + selected + [number]))
            cursor += max(1, len(selected))

    deck.save(str(output))
    return pages


def compact(pages):
    return ["".join(normalize("NFC", page).split()) for page in pages]


def create(job):
    spec = json.loads(Path(job["input"]).read_text(encoding="utf-8"))
    font = Fonts()
    title = font.visible(spec["title"].strip())
    content = blocks(spec["title"].strip(), spec["content"], font)
    output = Path(job["output"])
    with TemporaryDirectory(dir=output.parent) as directory:
        report = Path(directory) / "readback.json"
        if spec["format"] == "pdf":
            from pdf_conversion import verify
            expected = make_pdf(title, content, output, font)
            verify({"input": str(output), "output": str(report)})
            pages = [page["text"] for page in json.loads(report.read_text(encoding="utf-8"))["pages"]]
        elif spec["format"] == "pptx":
            from pptx_reader import read_pptx
            expected = make_pptx(title, content, output, font)
            read_pptx(output, report)
            pages = [slide["text"] for slide in json.loads(report.read_text(encoding="utf-8"))["slides"]]
        else:
            raise ValueError("UNSUPPORTED_NATIVE_DOCUMENT_FORMAT")
    rendered, planned = compact(pages), compact(expected)
    if rendered != planned:
        mismatch = next((i+1 for i, (left, right) in enumerate(zip(rendered, planned)) if left != right), None)
        raise ValueError(f"DOCUMENT_CONTENT_READBACK_MISMATCH at page {mismatch or 'count'}")
    payload = json.dumps(rendered, ensure_ascii=False, separators=(",", ":"))
    return {
        "format": spec["format"], "pageCount": len(pages), "textReadbackPassed": True,
        "textProjectionSha256": sha256(payload.encode("utf-8")).hexdigest(),
        "missingGlyphReplacements": sorted(font.replacements),
    }
