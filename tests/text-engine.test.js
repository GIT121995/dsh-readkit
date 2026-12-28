import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, readFile, readdir, realpath, rm } from 'node:fs/promises'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'
import { runEdition } from '../editions.js'
import { nativePattern } from '../book-tools.js'
import { importText } from '../text-import.js'
import { parseText } from '../text-parser.js'

async function fixture(t, python) {
  const root = await mkdtemp(path.join(tmpdir(), 'readkit native-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }))
  const library = path.join(root, 'native')
  const tools = {}
  apply({ tools: { register(tool) { tools[tool.name] = tool } }, effect(fn) { fn() },
    webServer: { register() {} } }, { library, python: python ?? path.join(root, 'no-python') })
  return { root, library, execute: async (args, options) => (await tools.readkit.execute(args, options)).text }
}

const normalize = s => s.replace(/\r\n/g, '\n').trim()
async function cli(...args) {
  const { stdout } = await promisify(execFile)(process.env.READKIT_PYTHON || 'python',
    ['readkit/readkit.py', ...args], { windowsHide: true, env: { ...process.env, PYTHONUTF8: '1' } })
  return normalize(stdout)
}

const chapterText = ['# Chapter I', '第二章 例子', 'Part III', '附录']
  .map((title, i) => title + '\r\n\r\n' + ('中😀e\u0301 a\u200b题。Hello。\r\n'.repeat(i === 3 ? 2 : 120))).join('\r\n\r\n')

test('native imports agree with Python metadata and exact chapter bytes', async t => {
  const { root, library, execute } = await fixture(t)
  const oracle = path.join(root, 'oracle')
  const samples = [
    ['SAMPLE.MD', '\ufeff' + '序'.repeat(350) + '\n\n' + chapterText],
    ['No headings.txt', 'abc\rdef\t   ghi。 \r\nNext。\n\n'.repeat(7000)],
    ['长段.markdown', '📚段落'.repeat(22000)],
    ['legacy.txt', Buffer.from('d6d0cec4', 'hex')],
    ['weak.md', Array.from({ length: 5 }, (_, i) => (i + 1) + '. Item\n\n' + 'block\n\n'.repeat(810)).join('')],
    ['short.txt', '  Hello\u00a0\u3000world!  \r\nwith a line break  \r\n'],
  ]
  for (const [name, body] of samples) {
    const file = path.join(root, name)
    await writeFile(file, body)
    await cli('ingest', file, '--out', oracle)
    const result = await execute({ action: 'ingest', file })
    const id = JSON.parse(result.split('READKIT_ID=').at(-1))
    const metadata = async base => JSON.parse(await readFile(path.join(base, id, '00_meta.json'), 'utf8'))
    const meta = await metadata(oracle)
    assert.deepEqual(await metadata(library), meta, name)
    for (const c of meta.toc) {
      const chapter = base => readFile(path.join(base, id, 'chapters', c.file))
      assert.deepEqual(await chapter(library), await chapter(oracle), name + '/' + c.file)
    }
  }
})

test('native Agent commands match CLI results on existing books, including translated show', async t => {
  const { root, library, execute } = await fixture(t)
  const file = path.join(root, 'Demo.md')
  await writeFile(file, chapterText)
  await cli('ingest', file, '--out', library)
  const book = path.join(library, 'Demo')
  const zh = path.join(book, 'translations', 'zh')
  await mkdir(zh, { recursive: true })
  await writeFile(path.join(zh, '00_translation.json'), JSON.stringify({ chapters: { 1: { status: 'ready', file: '01.md' } } }))
  await writeFile(path.join(zh, '01.md'), '# 示例\n\n译文')
  for (const [action, options, flags] of [
    ['toc'], ['stat'], ['next'], ['progress'],
    ['show', { chapter: '例子', head: 45 }, ['例子', '--head', '45']],
    ['show', { chapter: 1, lang: 'zh' }, ['1', '--lang', 'zh']],
    ['search', { query: 'hello' }, ['hello', '--max', '20']],
  ]) {
    const result = await execute({ action, book, ...options })
    assert.equal(normalize(result), await cli(action, book, ...(flags ?? [])), action)
  }
  const notes = path.join(book, 'notes')
  const [first, second] = await Promise.all([1, 2].map(() => execute({ action: 'feynman', book })))
  assert.equal([first, second].filter(s => s.startsWith('已生成')).length, 1)
  const [name] = await readdir(notes)
  const draft = path.join(notes, name)
  assert.equal('讲稿已存在：' + first.slice(first.indexOf('：') + 1), await cli('feynman', book))
  await writeFile(draft, '## 3 分钟版\r\n' + '😀\r\n'.repeat(25) + '## 类比')
  assert.equal(await execute({ action: 'progress', book }), await cli('progress', book))
  await writeFile(draft, '## 3 分钟版\n' + '我的理解'.repeat(30) + '\n## 类比')
  for (const action of ['progress', 'next']) assert.equal(await execute({ action, book }), await cli(action, book))
  assert.equal((await execute({ action: 'feynman', book, chapter: 1 })).startsWith('讲稿已存在'), true)
  assert.match(await readFile(draft, 'utf8'), /我的理解/)
})

test('Agent regex queries keep Python syntax and results', async t => {
  const { root, library, execute } = await fixture(t, process.env.READKIT_PYTHON || 'python')
  const file = path.join(root, 'Regex.md')
  await writeFile(file, chapterText)
  await execute({ action: 'ingest', file })
  const book = path.join(library, 'Regex')
  const query = '(?P<word>Hel+)o'
  const result = await execute({ action: 'search', book, query })
  assert.match(result, /Hello/)
  assert.equal(normalize(result), await cli('search', book, query, '--max', '20'))
})

test('concurrent text imports preserve existing books and publish complete copies', async t => {
  const { root, library, execute } = await fixture(t)
  const file = path.join(root, 'Same.txt')
  await writeFile(file, 'original')
  await execute({ action: 'ingest', file })
  await writeFile(file, 'new content')
  await Promise.all([1, 2].map(() => execute({ action: 'ingest', file })))
  for (const name of ['Same', 'Same (2)', 'Same (3)']) {
    const book = path.join(library, name)
    const text = await execute({ action: 'show', book, chapter: 1 })
    assert.ok(text.endsWith(name === 'Same' ? 'original' : 'new content'))
  }
})

test('blank text, invalid bytes and cancellation never publish a pending directory', async t => {
  const { root, library } = await fixture(t)
  const file = path.join(root, 'Stop.txt')
  await writeFile(file, '    \n'.repeat(20000))
  await assert.rejects(importText(file, library, new AbortController().signal), /NO_TEXT/)
  await writeFile(file, '正文'.repeat(150000))
  await assert.rejects(importText(file, library, AbortSignal.timeout(5)), { name: 'TimeoutError' })
  assert.deepEqual(await readdir(library), ['.readkit'])
  assert.deepEqual(await readdir(path.join(library, '.readkit', 'imports')), [])
  assert.throws(() => parseText(Buffer.from([0xff, 0x81])), /UTF-8/)
})

test('Agent edition lists match the CLI without invoking Python', async t => {
  const { root, library, execute } = await fixture(t)
  const file = path.join(root, 'River.txt')
  await writeFile(file, 'The river flows. '.repeat(80))
  await execute({ action: 'ingest', file })
  const book = path.join(library, 'River')
  const tools = {}
  apply({ tools: { register(tool) { tools[tool.name] = tool } }, effect(fn) { fn() },
    webServer: { register() {} } }, { library, python: path.join(root, 'no-python') })
  const list = async (kind, signal) => JSON.parse((await tools['readkit_' + kind].execute(
    { action: 'list', book }, { signal })).text)
  const compare = async kind => assert.deepEqual(await list(kind), JSON.parse(await cli(kind, 'list', book)))
  await compare('translate')
  await compare('illustrate')
  const zh = path.join(root, 'translation.md')
  await writeFile(zh, '# 河流\n\n河流流淌。')
  await cli('translate', 'publish', book, '1', '--file', zh)
  await cli('illustrate', 'init', book, '1')
  const html = path.join(root, 'page.html')
  await writeFile(html, '<html><body><figure>河流</figure></body></html>')
  await cli('illustrate', 'publish', book, '01-v1', '--file', html)
  await cli('illustrate', 'init', book, '1')
  await compare('illustrate')
  await compare('translate')
  const [chapter] = (await list('translate')).chapters
  assert.equal(chapter.stale, false)
  await writeFile(path.join(book, 'chapters', chapter.file), 'changed')
  await compare('translate')
  assert.equal((await list('translate')).chapters[0].stale, true)
  const signal = AbortSignal.abort()
  for (const kind of ['translate', 'illustrate']) await assert.rejects(list(kind, signal), { name: 'AbortError' })
  await writeFile(path.join(book, 'translations/zh/00_translation.json'), '{"chapters":[]}')
  await assert.rejects(list('translate'), /manifest/)
})

test('Agent translate init matches CLI, serializes drafts and protects publication state', async t => {
  const { root, library, execute } = await fixture(t)
  const source = path.join(root, 'Draft.md')
  await writeFile(source, chapterText)
  await execute({ action: 'ingest', file: source })
  const book = path.join(library, 'Draft')
  const tools = {}
  apply({ tools: { register(tool) { tools[tool.name] = tool } }, effect(fn) { fn() },
    webServer: { register() {} } }, { library, python: path.join(root, 'no-python') })
  const init = async (chapter, signal) => JSON.parse((await tools.readkit_translate.execute(
    { action: 'init', book, chapter }, { signal })).text)
  const { toc } = JSON.parse(await readFile(path.join(book, '00_meta.json')))
  assert.ok(toc.length >= 2)
  const dir = path.join(book, 'translations/zh')
  const manifest = path.join(dir, '00_translation.json')
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, '_glossary.md'), '术语\r\nterm')
  await writeFile(path.join(book, 'chapters', toc[0].file), '\ufeff# Title\r\n\r\n😀 one\r\n\r\ntwo')
  await assert.rejects(init('1', AbortSignal.abort()), { name: 'AbortError' })
  const [first, second] = await Promise.all([init(toc[0].title), init('2')])
  assert.equal(first.existing, null)
  assert.equal(second.existing, null)
  assert.equal(first.sourceBlocks, 2)
  const draft = JSON.parse(await readFile(manifest))
  assert.deepEqual(Object.keys(draft.chapters), ['1', '2'])
  const compare = async () => assert.deepEqual(await init('1'), JSON.parse(await cli('translate', 'init', book, '1')))
  await compare()
  assert.deepEqual(JSON.parse(await readFile(manifest)), draft)
  const zh = path.join(root, 'zh.md')
  await writeFile(zh, '# 译文\n\n一\n\n二')
  await cli('translate', 'publish', book, '1', '--file', zh)
  const ready = await readFile(manifest)
  await writeFile(first.sourceFile, 'changed')
  await compare()
  assert.deepEqual(await readFile(manifest), ready)
  await writeFile(manifest, '{"chapters":[]}')
  await assert.rejects(init('2'), /manifest/)
  assert.equal(await readFile(manifest, 'utf8'), '{"chapters":[]}')
  await writeFile(manifest, ready)
  await mkdir(path.join(dir, '.publish-v1'))
  await assert.rejects(init('2'), /ENOENT/)
  assert.deepEqual(await readFile(manifest), ready)
})

test('native illustration init mirrors CLI, reserves distinct drafts and accepts CLI publication', async t => {
  const { root, library, execute } = await fixture(t)
  const file = path.join(root, 'Rain.txt')
  await writeFile(file, 'Gentle rain. '.repeat(100))
  await execute({ action: 'ingest', file })
  const book = path.join(library, 'Rain')
  const tools = {}
  apply({ tools: { register(tool) { tools[tool.name] = tool } }, effect(fn) { fn() },
    webServer: { register() {} } }, { library, python: path.join(root, 'no-python') })
  const init = async (options = {}, signal) => JSON.parse((await tools.readkit_illustrate.execute(
    { action: 'init', book, chapter: '1', ...options }, { signal })).text)
  await assert.rejects(init(), /没有就绪/)
  await assert.rejects(init({ mode: 'bad' }), /mode/)
  await assert.rejects(init({}, AbortSignal.abort()), { name: 'AbortError' })
  const zh = path.join(root, 'zh.md')
  await writeFile(zh, '# 雨\n\n下雨了。')
  await cli('translate', 'publish', book, '1', '--file', zh)
  const options = { title: '雨', mode: 'explainer', style: 'custom' }
  const expected = JSON.parse(await cli('illustrate', 'init', book, '1', '--title', '雨',
    '--mode', 'explainer', '--style', 'custom'))
  const load = async result => {
    const { createdAt, updatedAt, ...data } = JSON.parse(await readFile(path.join(result.editionDir, 'meta.json')))
    assert.equal(createdAt, updatedAt)
    assert.ok(Date.parse(createdAt))
    return data
  }
  const old = await load(expected)
  const [a, b] = await Promise.all([init(options), init(options)])
  assert.deepEqual([a.edition, b.edition].sort(), ['01-v2', '01-v3'])
  for (const art of [a, b]) {
    assert.deepEqual(art, { ...expected, edition: art.edition,
      // Windows TEMP may use an 8.3 alias while the host returns the resolved path.
      editionDir: await realpath(path.join(book, 'illustrated', art.edition)) })
    assert.deepEqual(await load(art), { ...old, edition: art.edition })
  }
  assert.deepEqual(await load(expected), old)
  const html = path.join(root, 'page.html')
  await writeFile(html, '<html><body><figure>雨</figure></body></html>')
  await cli('illustrate', 'publish', book, a.edition, '--file', html)
  assert.equal(JSON.parse(await readFile(path.join(a.editionDir, 'meta.json'))).status, 'ready')
  await rm(zh)
  const [name] = await readdir(path.join(book, 'chapters'))
  await rm(path.join(book, 'translations/zh', name))
  await writeFile(path.join(book, 'chapters', name), '春雨绵绵。'.repeat(20))
  const original = await init()
  assert.equal(original.textSource, 'original')
  assert.equal(original.sourceHash, original.chapterHash)
  assert.equal(original.edition, '01-v4')
  await mkdir(path.join(book, 'translations/zh/.publish-v1'))
  await assert.rejects(init(), /ENOENT/)
  assert.equal((await readdir(path.join(book, 'illustrated'))).length, 4)
})

test('Agent literal alternatives and escaped punctuation agree with Python offline', async t => {
  const { root, library, execute } = await fixture(t)
  const file = path.join(root, 'Options.txt')
  await writeFile(file, '溪流|山谷\nI.i İ ı\nC++ [a]\ncat\nscatter\n雨\n第5章\n第12章\n第012章\n第99999章\n第三章\nA12\n_\n7\nİ\nı\nK\nſ\n'.repeat(30))
  await execute({ action: 'ingest', file })
  const book = path.join(library, 'Options')
  for (const query of ['\\(cat\\)', 'a\\(b\\)c', '^第(5|12|三)章$', '第(?:0|9)12章', 's(cat|dog)ter', 'C(AT|at)$', '^(?:A|B)12$',
    'i', 'İ', 'ı', '溪流|雨', 'C\\+\\+|\\[a\\]', '溪流\\|山谷', 'i|CAT', 'I\\.i', 'no|such',
    '^[a-zA-Z0-9_]$', '^第[1-9]{1,4}章$', '^第[0-5]章$', '^[2-5A-Z_]{1,3}$', '[5-5]', '^第[0-9]{2}章$', '第[0-9]{1,4}章', '^[A-Za-z0-9_]{2,8}$', '^[iI]{1,2}$', '^[0-9A-Z]12$', '[A-Za-z]', '^[A-Z]$', '[a-z]', '^[0-9]$', '第[0-9]章', '^第[一二三]章$', '[a]b', 'c[aA]t$', '^[a-z]12$', '[ab]', '[i雨]', '^[溪山]', '[雨t]$', '^[雨山]$', '^(cat|雨)$', '^(?:cat|scatter)', '(?:ter|雨)$', '(cat)', '(i$|^i)', '^cat$', '^C\\+\\+', 'ter$|^雨$', '^溪流\\|山谷$', 'i$|^i', '\\^cat\\$', '^cat|scatter$']) {
    assert.equal(normalize(await execute({ action: 'search', book, query })),
      await cli('search', book, query, '--max', '20'))
  }
  for (const query of ['a(b|)c', 'a(b|c)+', 'a(b$|c)d', 'a(b|c)(d|e)', 'a(?=b)c', '(a)|(b)', '((a))', '(?:a|)', '^(a|b)+$', '(?=a)', 'a|', '|a', 'a||b', 'a.b', '[9-1]', '[7-5A-Z]', '[1-80-5]{0}', '[0-9]{0}', '[A-Z]{2,1}', '[a]{9}', '[a]{1,}', '[0-9]{2}+', '[0-9]{2}{2}', '[a-z0-9-]', '[A-Za-z0-90-9]', '[a-Z]', '[a-f]', '[^a]', '[ab]+', '[a][b]', 'a.[0-9]', '[0-9]$x', 'a|[b]', '[abcdefghijklmnopq]', 'a*', '\\w', '^', '$', '^$', 'a^b', 'a$b', '^a$|', 'a|^$', 'a{2}',
    'abc\\', '\\n', 'é|b', 'a|'.repeat(16) + 'b', 'a'.repeat(511) + '|b']) {
    assert.equal(nativePattern(query), undefined, query)
  }
})

test('new panel instances initialize and validate editions without Python', async t => {
  const { root, library, execute } = await fixture(t)
  const file = path.join(root, 'Panel.txt')
  await writeFile(file, '山谷河流'.repeat(100))
  await execute({ action: 'ingest', file })
  const book = path.join(library, 'Panel')
  const config = { root: path.resolve('readkit'), python: process.env.READKIT_PYTHON || 'python' }
  const init = (kind, instance = config) => runEdition(instance, kind, { action: 'init', book, chapter: 1 })
  const before = JSON.parse(await init('translate'))
  config.python = path.join(root, 'no-python')
  assert.equal(JSON.parse(await init('translate', { ...config })).sourceHash, before.sourceHash)
  const next = JSON.parse(await init('translate'))
  assert.equal(next.sourceHash, before.sourceHash)
  assert.equal(next.targetVersion, before.targetVersion)
  assert.equal(JSON.parse(await init('illustrate')).edition, '01-v1')
  await assert.rejects(runEdition(config, 'translate', { action: 'publish', book, chapter: 1, file }), /译文缺少标题/)
  await mkdir(path.join(book, 'translations/zh/.publish-v1'))
  await assert.rejects(init('illustrate'), /ENOENT/)
  assert.deepEqual(await readdir(path.join(book, 'illustrated')), ['01-v1'])
})
