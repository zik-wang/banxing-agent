"""Read the document text embedded in a PPTX, in presentation order."""
import json
import posixpath
from pathlib import Path
from urllib.parse import unquote
from xml.etree import ElementTree as ET
from zipfile import ZipFile

P = "{http://schemas.openxmlformats.org/presentationml/2006/main}"
A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
R = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
M = "{http://schemas.openxmlformats.org/officeDocument/2006/math}"


def xml_part(package, name):
    member = package.getinfo(name)
    if member.file_size > 32 * 1024 * 1024:
        raise ValueError("PPTX_XML_PART_TOO_LARGE")
    raw = package.read(member)
    if b"<!DOCTYPE" in raw or b"<!ENTITY" in raw:
        raise ValueError("PPTX_UNSUPPORTED_XML_DECLARATION")
    return ET.fromstring(raw)


def read_pptx(source, output):
    slides = []
    text_length = 0
    with ZipFile(source) as package:
        presentation = xml_part(package, "ppt/presentation.xml")
        if presentation.tag != P + "presentation":
            raise ValueError("PPTX_UNSUPPORTED_PRESENTATION_STRUCTURE")
        relationships = xml_part(package, "ppt/_rels/presentation.xml.rels")
        targets = {
            item.attrib["Id"]: item.attrib["Target"]
            for item in relationships
            if item.get("Type", "").endswith("/slide") and item.get("TargetMode") != "External"
        }
        slide_ids = presentation.findall(f"{P}sldIdLst/{P}sldId")
        for number, slide_id in enumerate(slide_ids, 1):
            member = unquote(targets[slide_id.attrib[R + "id"]])
            member = posixpath.normpath(member.lstrip("/") if member.startswith("/") else posixpath.join("ppt", member))
            if not member.startswith("ppt/"):
                raise ValueError("PPTX_INVALID_SLIDE_REFERENCE")
            slide = xml_part(package, member)
            body = slide.find(P + "cSld")
            if body is None:
                raise ValueError("PPTX_SLIDE_BODY_MISSING")
            paragraphs = []
            for paragraph in body.iter(A + "p"):
                text = "".join(
                    node.text or "" if node.tag in (A + "t", M + "t")
                    else "\n" if node.tag == A + "br" else ""
                    for node in paragraph.iter()
                )
                if text.strip():
                    paragraphs.append(text)
            text = "\n".join(paragraphs)
            text_length += len(text)
            if text_length > 4_000_000:
                raise ValueError("PPTX_TEXT_READBACK_LIMIT")
            slides.append({
                "slide": number,
                "text": text,
                "hasVisualObjects": any(body.iter(P + "pic")) or any(
                    not node.get("uri", "").endswith("/table") for node in body.iter(A + "graphicData")
                ),
            })

    metadata = {
        "slideCount": len(slides),
        "slidesWithText": sum(bool(slide["text"]) for slide in slides),
        "slidesWithoutText": [slide["slide"] for slide in slides if not slide["text"]],
        "slidesWithVisualObjects": [slide["slide"] for slide in slides if slide["hasVisualObjects"]],
        "contentCoverage": "slide body and table text by slide number",
        "warnings": ["图片、图表曲线、排版和嵌入对象需对照原件核查。"],
    }
    Path(output).write_text(json.dumps({"slides":slides,"metadata":metadata},ensure_ascii=False),encoding="utf-8")
    return metadata
