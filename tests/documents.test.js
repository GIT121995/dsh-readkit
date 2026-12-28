import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { deflateRawSync, crc32 } from 'node:zlib'
import { importText } from '../text-import.js'
import { apply } from '../index.js'

// Synthetic ZIP with both stored and deflated members.
function zip(files) {
  const local = [], central = []
  let offset = 0
  for (const [name, value] of Object.entries(files)) {
    const raw = Buffer.from(value), key = Buffer.from(name)
    const data = offset ? deflateRawSync(raw) : raw
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(offset ? 8 : 0, 8)
    header.writeUInt32LE(crc32(raw), 14)
    header.writeUInt32LE(data.length, 18)
    header.writeUInt32LE(raw.length, 22)
    header.writeUInt16LE(key.length, 26)
    const item = Buffer.alloc(46)
    item.writeUInt32LE(0x02014b50)
    header.copy(item, 6, 4)
    item.writeUInt32LE(offset, 42)
    local.push(header, key, data)
    central.push(item, key)
    offset += header.length + key.length + data.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(central.length / 2, 8)
  end.writeUInt16LE(central.length / 2, 10)
  end.writeUInt32LE(Buffer.concat(central).length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, ...central, end])
}

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'readkit-document-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }))
  const library = path.join(root, 'books')
  const tools = {}
  apply({ tools: { register(tool) { tools[tool.name] = tool } }, effect(fn) { fn() }, webServer: { register() {} } },
    { library, python: path.join(root, 'missing') })
  async function ingest(name, data) {
    const file = path.join(root, name)
    await writeFile(file, data)
    await tools.readkit.execute({ action: 'ingest', file })
    const dir = path.join(library, path.parse(name).name)
    const meta = JSON.parse(await readFile(path.join(dir, '00_meta.json'), 'utf8'))
    const first = await readFile(path.join(dir, 'chapters', meta.toc[0].file), 'utf8')
    return { meta, first }
  }
  return { root, library, ingest }
}

test('HTML imports ignore nonreading content and preserve entities and inline text', async t => {
  const { ingest } = await fixture(t)
  const { first } = await ingest('Body.HTML', '<title>skip</title><body><script>if(a<b)skip()</script>' +
    '<style>skip</style><nav>skip &NotEqualTilde;</nav><p title="a > b">A &amp; B <b>中文&#x1F600;</b>&copy;</p><footer>skip &nparsl;</footer></body>')
  assert.doesNotMatch(first, /skip/)
  assert.match(first, /A & B\s+中文😀\s+©/)
})

test('HTML punctuation and uppercase aliases stay offline', async t => {
  const { ingest } = await fixture(t)
  const { first } = await ingest('Punctuation.html',
    '<p>路径&colon; a&sol;b&quest;x&equals;1&AMP;y&equals;2 &lpar;&quot;中文&QUOT;&rpar; &fjlig;&hyphen;&filig;&mldr;</p>'.repeat(20))
  assert.ok(first.includes('路径: a/b?x=1&y=2 ("中文") fj‐ﬁ…'))
})

test('HTML publishing marks, quotation and symbol aliases stay offline', async t => {
  const { ingest } = await fixture(t)
  const { first } = await ingest('Marks.html',
    '<p>&COPY;&REG;&TRADE;&circledR;&bullet;&check;&checkmark;&cross;&star;&starf;&bigstar;&numero;&phone;</p>' +
    '<p>&OpenCurlyDoubleQuote;Title&CloseCurlyDoubleQuote;&OpenCurlyQuote;word&CloseCurlyQuote;&CenterDot;&centerdot;</p>' +
    '<p>&DoubleLeftRightArrow;&LeftArrow;&RightArrow;&UpArrow;&DownArrow;&PlusMinus;&half;&NotEqual;&GreaterEqual;&leq;&geq;</p>')
  assert.ok(first.includes('©®™®•✓✓✗☆★★№☎'))
  assert.ok(first.includes('“Title”‘word’··'))
  assert.ok(first.includes('⇔←→↑↓±½≠≥≤≥'))
})

test('HTML math and arrow aliases stay offline and keep case-sensitive meanings', async t => {
  const { ingest } = await fixture(t)
  const { first } = await ingest('Math.html',
    '<p>&Leftarrow;&leftarrow;&Rightarrow;&rightarrow;&DoubleLeftArrow;&ShortLeftArrow;</p>' +
    '<p>&Integral;&Sqrt;&Sum;&Product;&ForAll;&NotElement;&Element;&approx;&Therefore;</p>')
  assert.ok(first.includes('⇐←⇒→⇐←'))
  assert.ok(first.includes('∫√∑∏∀∉∈≈∴'))
})

test('HTML decodes multilingual names, fractions and mathematical typography offline', async t => {
  const { ingest } = await fixture(t)
  const { first } = await ingest('Reference.html',
    '<p>Praha &Ccaron; &scaron; &omacr; &Zdot; &frac13; &frac58; &minus; &leqslant; &geqslant; &nle; &npar;</p>')
  assert.ok(first.includes('Praha Č š ō Ż ⅓ ⅝ − ⩽ ⩾ ≰ ∦'))
})

test('DOCX legacy horizontal spans keep adjacent values and row structure', async t => {
  const { ingest } = await fixture(t)
  const cell = (merge, text) => '<w:tc><w:tcPr>' + merge +
    '</w:tcPr><w:p><w:r><w:t>' + text + '</w:t></w:r></w:p></w:tc>'
  const row = (v) => '<w:tr>' + cell('<w:hMerge w:val="restart"/>','A') +
    cell('<w:hMerge/>',v) + cell('','C') + '</w:tr>'
  const doc = rows => zip({ 'word/document.xml': '<w:document><w:body><w:tbl>' +
    rows + '</w:tbl></w:body></w:document>' })
  const { first } = await ingest('Horizontal.docx', doc(row('A') + row('B') + row('')))
  assert.match(first, /A \| C\s+A \| B \| C\s+A \| \| C/)
  await assert.rejects(ingest('Unsupported.docx', doc(row('A').replace('restart','bad'))), /需要 Python/)
})

test('EPUB follows spine order, relative hrefs and titles, skipping short pages', async t => {
  const { ingest } = await fixture(t)
  const files = { 'META-INF/container.xml': '<rootfile full-path="OPS/book.opf"/>' }
  const manifest = [], spine = []
  for (const i of [1, 2, 3, 4]) {
    manifest.push('<item id="s'+i+'" href="../x%20'+i+'.xhtml" media-type="application/xhtml+xml"/>')
    spine.unshift('<itemref idref="s'+i+'"/>')
    files['x '+i+'.xhtml'] = '<body><nav>&NotEqualTilde;</nav><h2>Page '+i+'</h2><p>卷&colon; A&sol;B &COPY; &Sum; &frac23; &emacr; ' + '内容'.repeat(i === 4 ? 1 : 510) + '</p></body>'
  }
  files['OPS/book.opf'] = '<package>' + manifest.join('') + spine.join('') + '</package>'
  const { meta, first } = await ingest('Novel.epub', zip(files))
  assert.ok(first.includes('卷: A/B © ∑ ⅔ ē'))
  assert.deepEqual(meta.toc.map(c => c.title), ['Page 3','Page 2','Page 1'])
  assert.equal(meta.extract.kept, 3)
})

test('EPUB resolves encoded package directories and local spine references', async t => {
  const { ingest } = await fixture(t)
  const files = {
    'META-INF/container.xml': '<rootfile full-path="Book%20Data/OPS/book.opf"/>',
    'Book Data/OPS/book.opf': '<package><manifest>' +
      '<item id="a" href="../Text/%E5%B1%B1.xhtml?edition=1#body" media-type="application/xhtml+xml"/>' +
      '<item id="b" href="/Book%20Data/Text/b.xhtml" media-type="text/html"/>' +
      '<item id="c" href="../Text/c.xhtml" media-type="text/html"/>' +
      '</manifest><spine><itemref idref="b"/><itemref idref="a"/><itemref idref="c"/></spine></package>',
    'Book Data/Text/c.xhtml': '<body><h1>Lake</h1><p>' + '湖泊'.repeat(500) + '</p></body>',
    'Book Data/Text/山.xhtml': '<body><h1>Mountain</h1><p>' + '山川'.repeat(500) + '</p></body>',
    'Book Data/Text/b.xhtml': '<body><h1>River</h1><p>' + '河流'.repeat(500) + '</p></body>',
  }
  const { meta } = await ingest('Paths.epub', zip(files))
  assert.deepEqual(meta.toc.map(c => c.title), ['River', 'Mountain', 'Lake'])
  const literal = await ingest('Literal.epub', zip({ ...files,
    'Book Data/Text/%E5%B1%B1.xhtml': '<body><h1>Literal</h1><p>' + '文字'.repeat(500) + '</p></body>',
  }))
  assert.equal(literal.meta.toc[1].title, 'Literal')
  for (const ref of ['../../../escape', 'https://host/path', '%2f%2fhost/path', '%2e%2e/%2e%2e/%2e%2e/escape']) {
    await assert.rejects(ingest('Invalid.epub', zip({ ...files,
      'Book Data/OPS/book.opf': files['Book Data/OPS/book.opf'].replace('../Text/c.xhtml', ref),
    })), /无效 EPUB 路径/)
  }
  files['META-INF/container.xml'] = '<container><rootfiles/></container>'
  assert.equal((await ingest('NoPointer.epub', zip(files))).meta.extract.kept, 3)
  files['other.opf'] = '<package/>'
  await assert.rejects(ingest('Ambiguous.epub', zip(files)), /书目/)
})

test('DOCX uses direct paragraphs for long revised documents and nested cells', async t => {
  const { ingest } = await fixture(t)
  const p = v => '<w:p><w:r><w:t>' + v + '</w:t></w:r></w:p>'
  const tbl = v => '<w:tbl><w:tr><w:tc>' + v + '</w:tc></w:tr></w:tbl>'
  const nested = tbl(p('left') + tbl(p('inner')) + p('right'))
  const rev = '<w:p><w:r><w:t>before</w:t></w:r><w:ins><w:r><w:t>inserted</w:t></w:r></w:ins>' +
    '<w:del><w:r><w:delText>removed</w:delText></w:r></w:del><w:r><w:t>after</w:t></w:r></w:p>'
  const doc = v => zip({ 'word/document.xml': '<w:document><w:body>' + v + '</w:body></w:document>' })
  const { first } = await ingest('Nested.docx', doc(p('正文'.repeat(350)) + nested + rev))
  assert.match(first, /left right\s+beforeafter/)
  assert.doesNotMatch(first, /inner|removed|inserted/)
  await assert.rejects(ingest('Short.docx', doc(nested + rev)), /需要 Python/)
  const ignored = '<w:ins>' + p('hidden revision') + '</w:ins>'
  await assert.rejects(ingest('Below.docx', doc(p('🌊'.repeat(499)) + ignored)), /需要 Python/)
  const edge = await ingest('Threshold.docx', doc(p('🌊'.repeat(500)) + ignored))
  assert.doesNotMatch(edge.first, /hidden revision/)
  await assert.rejects(ingest('Broken.docx', doc(nested.replace('inner</w:t>', 'inner</w:r>'))), /标签不匹配/)
})

test('DOCX preserves run order, heading styles and rows with adjacent repeated cells', async t => {
  const { ingest } = await fixture(t)
  const p = value => '<w:p><w:r><w:t>' + value + '</w:t></w:r></w:p>'
  const row = ['A','A','B'].map(v => '<w:tc>' + p(v) + '</w:tc>').join('')
  const { first, meta } = await ingest('Word.docx', zip({
    'word/styles.xml': '<w:style w:styleId="H"><w:name w:val="heading 2"/></w:style>',
    'word/document.xml': '<w:document><w:body><w:p><w:pPr><w:pStyle w:val="H"/></w:pPr><w:r><w:t>章</w:t><w:t>节</w:t></w:r></w:p>' +
      '<w:tbl><w:tr>' + row + '</w:tr></w:tbl>' + p('end') + '</w:body></w:document>',
  }))
  assert.equal(meta.extract.headings, 1)
  assert.match(first, /## 章节\s+A \| B\s+end/)
})

test('DOCX carries vertical merges by grid column and resets them at table boundaries', async t => {
  const { ingest } = await fixture(t)
  const cell = (value, props = '') => '<w:tc><w:tcPr>' + props +
    '</w:tcPr><w:p><w:r><w:t>' + value + '</w:t></w:r></w:p></w:tc>'
  const row = (...cells) => '<w:tr>' + cells.join('') + '</w:tr>'
  const start = '<w:vMerge w:val="restart"/>'
  const span = '<w:gridSpan w:val="2"/>'
  const more = '<w:vMerge/>'
  const table = rows => '<w:tbl>' + rows + '</w:tbl>'
  const word = tables => zip({ 'word/document.xml': '<w:document><w:body>' + tables + '</w:body></w:document>' })
  const rows = row(cell('A', span + start), cell('B', start), cell('C')) +
    row(cell('', span + more), cell('', '<w:vMerge w:val="continue"/>'), cell('D')) +
    row(cell('E'), cell('E'), cell('', more), cell('F')) +
    row('<w:trPr><w:gridBefore w:val="2"/></w:trPr>', cell('', more), cell('G'))
  const { first } = await ingest('Merged.docx', word(table(rows)))
  assert.match(first, /A \| B \| C\s+A \| B \| D\s+E \| B \| F\s+B \| G/)
  for (const bad of [row(cell('', more)), row(cell('P', start)) + row(cell('', more + span)),
    row(cell('P', start)) + row(cell('end')) + row(cell('', more)),
    row(cell('P', start)) + row(cell('extra', more)), row(cell('P', '<w:gridSpan w:val="0"/>'))]) {
    await assert.rejects(ingest('Invalid.docx', word(table(rows) + table(bad))), /需要 Python 兼容引擎/)
  }
})

test('corrupt, over-budget and unsupported archives leave no published book', async t => {
  const { root, library, ingest } = await fixture(t)
  await assert.rejects(ingest('broken.docx', zip({
    'word/document.xml': '<w:document><w:body><w:tr><w:tc><w:p><w:t>cell</w:t></w:p></w:tc></w:tr></w:body></w:document>',
  })), /表格结构不完整/)
  const bad = zip({ 'word/document.xml': '<w:document/>' })
  bad[30 + 'word/document.xml'.length] ^= 1
  await assert.rejects(ingest('bad.docx', bad), /损坏/)
  bad.writeUInt32LE(34 * 1024 * 1024, bad.readUInt32LE(bad.length - 6) + 24)
  await assert.rejects(ingest('big.docx', bad), /32 MiB/)
  const file = path.join(root, 'Complex.docx')
  await writeFile(file, zip({ 'word/document.xml': '<w:document><w:txbxContent/></w:document>' }))
  await assert.rejects(importText(file, library, new AbortController().signal), { code: 'DOCUMENT_FALLBACK' })
  await assert.rejects(ingest('Unsupported.html', '<p>word &NotEqualTilde;</p>'), /需要 Python 兼容引擎/)
  assert.deepEqual(await readdir(library), ['.readkit'])
  assert.deepEqual(await readdir(path.join(library, '.readkit', 'imports')), [])
})

test('DOCX preserves visible content controls without copying the control properties', async t => {
  const { ingest } = await fixture(t)
  const control = text => '<w:sdt><w:sdtPr><w:alias w:val="hidden"/><w:rPr><w:t>hidden</w:t></w:rPr>' +
    '</w:sdtPr><w:sdtContent>' + text + '</w:sdtContent></w:sdt>'
  const run = text => '<w:r><w:t>' + text + '</w:t></w:r>'
  const p = '<w:p>' + run('before') + control(run('inside')) + run('after') + '</w:p>'
  const { first } = await ingest('Controls.docx', zip({
    'word/document.xml': '<w:document><w:body>' + control(p) + '</w:body></w:document>',
  }))
  assert.match(first, /beforeinsideafter/)
  assert.doesNotMatch(first, /hidden/)
})

test('EPUB made entirely of short spine chapters retains nonempty pages in order', async t => {
  const { ingest } = await fixture(t)
  const files = {
    'META-INF/container.xml': '<rootfile full-path="book.opf"/>',
    'book.opf': '<package><manifest><item id="a" href="a.html" media-type="text/html"/>' +
      '<item id="b" href="b.html" media-type="text/html"/></manifest>' +
      '<spine><itemref idref="b"/><itemref idref="a"/></spine></package>',
    'a.html': '<body><p>溪边的松树。</p></body>',
    'b.html': '<body><p>远处的群山。</p></body>',
  }
  const { first, meta } = await ingest('Poems.epub', zip(files))
  assert.equal(meta.extract.kept, 2)
  assert.match(first, /远处的群山。[\s\S]*溪边的松树。/)
})
