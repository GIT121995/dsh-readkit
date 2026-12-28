// Development only. Requires python-docx, bs4 and lxml to generate and check samples.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { apply } from '../../index.js'

const root = await mkdtemp(path.join(tmpdir(), 'readkit-docs-'))
const python = process.env.READKIT_PYTHON || 'python'
const library = path.join(root, 'native')
const oracle = path.join(root, 'cli')
const tools = {}
const run = (...args) => execFileSync(python, args, { cwd: root, windowsHide: true, env: { ...process.env, PYTHONUTF8: '1' } })
try {
  run('-c', String.raw`from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
from docx import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
def wrap(element):
    control = OxmlElement("w:sdt")
    props = OxmlElement("w:sdtPr")
    alias = OxmlElement("w:alias")
    alias.set(qn("w:val"), "not body text")
    props.append(alias)
    control.append(props)
    content = OxmlElement("w:sdtContent")
    element.addprevious(control)
    content.append(element)
    control.append(content)

d = Document()
pages = []
with ZipFile("Novel.epub","w", ZIP_DEFLATED) as z:
    z.writestr("META-INF/container.xml", '<container><rootfile full-path="OPS/book.opf"/></container>')
    items, spine = [], []
    for i in range(12):
        title = "Chapter " + str(i+1)
        text = "A long sentence. 阅读例子。" * 110
        d.add_heading(title, level=1)
        d.add_paragraph(text)
        controlled = d.add_paragraph("Field ")
        wrap(controlled.add_run("visible value " + str(i))._r)
        controlled.add_run(" end.")
        wrap(controlled._p)
        # Direct paragraphs and direct runs follow python-docx. Short
        # documents that may need the XML rescue path are tested separately.
        p = d.add_paragraph("direct before ")
        for tag in ("ins", "del"):
            revision = OxmlElement("w:" + tag)
            run = OxmlElement("w:r")
            value = OxmlElement("w:t" if tag == "ins" else "w:delText")
            value.text = "tracked " + tag
            run.append(value)
            revision.append(run)
            p._p.append(revision)
        p.add_run("direct after")
        outer = d.add_table(rows=1, cols=2)
        cell = outer.cell(0, 0)
        cell.text = "before table"
        wrap(cell.paragraphs[0]._p)
        cell.add_table(rows=1, cols=1).cell(0, 0).text = "inner"
        cell.paragraphs[-1].text = "after table"
        outer.cell(0, 1).text = "other cell"
        tb = d.add_table(rows=1,cols=3)
        tb.cell(0,0).text = "A"
        tb.cell(0,1).text = ["A", "B", ""][i % 3]
        tb.cell(0,2).text = "C"
        for j in (0, 1):
            merge = OxmlElement("w:hMerge")
            if not j:
                merge.set(qn("w:val"), "restart")
            tb.cell(0,j)._tc.get_or_add_tcPr().append(merge)
        page = ('<h1>'+title+'</h1><p>'+text+'</p><p>猫 &amp; dog</p>'
                '<p>Praha &Ccaron; &Zdot; &frac23; &frac58; &leqslant; &npar;</p>')
        pages.append(page)
        z.writestr("OPS/p%d.xhtml"%i, '<html><body>'+page+'</body></html>')
        items.append('<item id="x%d" href="p%d.xhtml" media-type="application/xhtml+xml"/>'%(i,i))
        spine.insert(0,'<itemref idref="x%d"/>'%i)
    z.writestr("OPS/book.opf",'<package><manifest>'+''.join(items)+'</manifest><spine>'+''.join(spine)+'</spine></package>')
with ZipFile("Poems.epub","w", ZIP_DEFLATED) as z:
    z.writestr("META-INF/container.xml", '<container><rootfile full-path="OPS/book.opf"/></container>')
    for i in range(12):
        z.writestr("OPS/p%d.xhtml"%i, '<html><body><p>短诗第%d首，月落山间。</p></body></html>'%i)
    z.writestr("OPS/book.opf",'<package><manifest>'+''.join(items)+'</manifest><spine>'+''.join(spine)+'</spine></package>')
d.save("Word.docx")
Path("Web.html").write_text("<html><body>"+''.join(pages)+"</body></html>",encoding="utf8")`)
  apply({ tools: { register(t) { tools[t.name] = t } }, effect(fn) { fn() }, webServer: { register() {} } },
    { library, python: path.join(root, 'no-python') })
  for (const name of ['Web.html', 'Novel.epub', 'Word.docx', 'Poems.epub']) {
    const file = path.join(root, name)
    const source = await readFile(file)
    const sample = async (action, dir, n) => {
      const start = performance.now()
      await action()
      const time = performance.now() - start
      const book = path.join(dir, path.parse(name).name + (n ? ' (' + (n + 1) + ')' : ''))
      const meta = JSON.parse(await readFile(path.join(book, '00_meta.json'), 'utf8'))
      const chapters = await Promise.all(meta.toc.map(c => readFile(path.join(book, 'chapters', c.file))))
      delete meta.extract.extractor
      return { time, meta, chapters }
    }
    const results = []
    for (let i = 0; i < 4; i++) {
      const old = await sample(() => run(path.resolve('readkit/readkit.py'), 'ingest', file, '--out', oracle), oracle, i)
      const current = await sample(() => tools.readkit.execute({ action: 'ingest', file }), library, i)
      assert.deepEqual(current.meta, old.meta)
      if (name === 'Poems.epub') {
        assert.equal(current.meta.extract.kept, 12)
        const poem = Buffer.concat(current.chapters).toString()
        assert.deepEqual([...poem.matchAll(/短诗第(\d+)首/g)].map(m => +m[1]),
          Array.from({ length: 12 }, (_, i) => 11 - i))
      } else {
        assert.equal(current.meta.chapters, 12)
      }
      if (name === 'Word.docx') {
        current.chapters.forEach((chapter, index) => {
          assert.ok(chapter.toString().includes('Field visible value ' + index + ' end.'))
          assert.ok(chapter.toString().includes('before table'))
          assert.doesNotMatch(chapter.toString(), /not body text/)
        })
      }
      assert.deepEqual(current.chapters, old.chapters)
      if (i) results.push([Math.round(old.time), Math.round(current.time)])
    }
    assert.deepEqual(await readFile(file), source)
    console.log(name, 'CLI / native (ms)', results)
  }
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
