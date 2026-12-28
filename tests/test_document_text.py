import importlib.util
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

from readkit import readkit as engine


class DocumentTextTests(unittest.TestCase):
    @unittest.skipUnless(importlib.util.find_spec("docx"), "requires python-docx")
    def test_short_section_properties_and_table_markup_are_not_text(self):
        from docx import Document
        from docx.oxml.ns import qn

        with TemporaryDirectory() as tmp:
            file = Path(tmp) / "sections.docx"
            doc = Document()
            doc.add_paragraph("Before")
            doc.add_section()
            doc.paragraphs[-1]._p.set(qn("w:rsidR"), "00000000")
            doc.paragraphs[0].paragraph_format.tab_stops.add_tab_stop(360000)
            doc.add_table(rows=1, cols=1).cell(0, 0).text = "Cell"
            doc.add_paragraph("After")
            doc.save(file)
            before = file.read_bytes()
            text, _ = engine.extract_docx(file)
            self.assertEqual(text.split(), ["Before", "Cell", "After"])
            self.assertEqual(file.read_bytes(), before)

    @unittest.skipUnless(importlib.util.find_spec("docx"), "requires python-docx")
    def test_short_text_box_keeps_visible_content_once(self):
        from docx import Document
        from docx.oxml import OxmlElement

        with TemporaryDirectory() as tmp:
            file = Path(tmp) / "box.docx"
            doc = Document()
            paragraph = doc.add_paragraph("Before ")
            parent = paragraph.add_run()._r
            for tag in ("pict", "txbxContent", "p", "r", "t"):
                node = OxmlElement("w:" + tag)
                parent.append(node)
                parent = node
            parent.text = "A & B"
            paragraph.add_run(" after")
            doc.save(file)
            text, _ = engine.extract_docx(file)
            self.assertEqual(text, "Before A & B after")

    @unittest.skipUnless(importlib.util.find_spec("bs4"), "requires BeautifulSoup")
    def test_comments_in_html_and_spine_are_not_visible(self):
        with TemporaryDirectory() as tmp:
            page = Path(tmp) / "story.html"
            page.write_text("<body><p>First<!-- Editorial note -->second<ruby>字<rt>zi</rt></ruby></p></body>", encoding="utf8")
            self.assertEqual(engine.extract_html(page)[0].split(), ["First", "second", "字", "zi"])
            if not importlib.util.find_spec("lxml"):
                self.skipTest("EPUB requires lxml")
            file = page.with_suffix(".epub")
            with ZipFile(file, "w") as archive:
                archive.writestr("META-INF/container.xml", '<rootfile full-path="book.opf"/>')
                archive.writestr("book.opf", '<package><manifest><item id="a" href="story.html" '
                                 'media-type="text/html"/></manifest><spine><itemref idref="a"/></spine></package>')
                archive.write(page, "story.html")
            self.assertEqual(engine.extract_epub(file)[0].split(), ["First", "second", "字", "zi"])
