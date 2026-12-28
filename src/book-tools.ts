// Generated from src/book-tools.ts by npm run build
import type { BookMeta, TocEntry, ReadingRequest } from './contracts.js'
// DSH adapter for existing readkit commands. The Python CLI remains the format oracle.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { missing } from './storage.js'
import { EOL } from 'node:os'
import { chars, number, roundEven, safeName } from './text-parser.js'

const pad = (n: string | number, width: number) => String(n).padStart(width)
const chapterNo = (c: TocEntry) => String(c.no).padStart(2, '0')
function prefix(s: string, n: number) {
  if (n >= s.length) return s
  let i = 0
  for (let j = 0; j < n && i < s.length; j++) i += s.codePointAt(i)! > 0xffff ? 2 : 1
  return s.slice(0, i)
}
function column(s: string, limit: number, width: number) {
  const value = prefix(s, limit)
  return value + ' '.repeat(width - chars(value))
}

const filename = (book: string, c: TocEntry) => path.join(book, 'chapters', path.basename(c.file))
const linesOf = async (file: string, signal?: AbortSignal) => (await readFile(file, { encoding: 'utf8', signal })).replace(/\r\n?/g, '\n')

function stats(m: BookMeta) {
  const counts = m.toc.map(c => c.chars).sort((a, b) => a - b)
  if (!counts.length) counts.push(0)
  const lines = ['书名   ' + m.book, '来源   ' + m.source, '格式   ' + m.format + '  (' + m.extract.extractor + ')']
  if ('outline_entries' in m.extract) lines.push('书签   ' + m.extract.outline_entries + ' 条')
  if ('two_column_pages' in m.extract) lines.push('双栏页 ' + m.extract.two_column_pages + ' 页')
  lines.push('字数   ' + number(m.chars) + '   章数 ' + m.chapters,
    '最长   ' + number(counts.at(-1)!) + ' 字   最短 ' + number(counts[0]) + ' 字   中位 ' + number(counts[counts.length >> 1]) + ' 字',
    '约合   ' + roundEven(m.chars * 0.7 / 1000) + 'k–' + roundEven(m.chars / 1000) + 'k tokens（中文粗估）')
  for (const warning of m.warnings ?? []) lines.push('⚠️  ' + warning)
  return lines.join('\n')
}

async function show(book: string, c: TocEntry, { lang, head = 8000 }: Extract<ReadingRequest, { action: 'show' }>, signal?: AbortSignal) {
  let file = filename(book, c)
  if (lang) {
    if (lang !== 'zh') throw new Error('不支持的 --lang：' + lang + '（目前只支持 zh）')
    const dir = path.join(book, 'translations', 'zh')
    const manifest = await linesOf(path.join(dir, '00_translation.json'), signal)
      .catch((error: unknown) => { if (!missing(error)) throw error; return '{}' })
    const record = JSON.parse(manifest).chapters?.[c.no]
    if (record?.status !== 'ready') throw new Error('第 ' + c.no + ' 章还没有已发布的 ready 译文：' + c.title)
    file = path.join(dir, path.basename(record.file || c.file))
  }
  const text = lang
    ? (await (await import('./publication.js')).publishedBytes(file, signal)).toString('utf8').replace(/\r\n?/g, '\n')
    : await linesOf(file, signal)
  const length = chars(text)
  if (!head || length <= head) return text.trim()
  const end = head < 0 ? Math.max(0, length + head) : head
  return (prefix(text, end) + '\n\n...（本章共 ' + number(length) + ' 字，已截断）').trim()
}

// Translate only bounded alternatives of literal text. Never forward user
// regex syntax to V8. Python re.I also folds dotted and dotless I.
const meta = /[.*+?^$(){}|[\]\\]/
const quote = (value: string) => value.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&').replace(/[iIİı]/g, '[iİı]')

export function nativePattern(query: string) {
  if (!meta.test(query)) return new RegExp(quote(query), 'iu')
  if (query.length > 512 || /[^\x20-\x7e\u4e00-\u9fff]/.test(query)) return
  // One positive set, optional bounded width, no user-defined regex
  // syntax in the generated class. Keep Python re.I's dotted/dotless I.
  const chars = /^(\^?)([^\[\]]*)\[([a-zA-Z0-9\u4e00-\u9fff]{1,16}|(?:A-Z|a-z|[0-9]-[0-9]){1,3}_?)\](?:\{([1-8])(?:,([1-8]))?\})?([^\[\]$]*)(\$?)$/.exec(query)
  if (chars) {
    const [, start, before, set, min, max, after, end] = chars
    if (meta.test(before) || meta.test(after) || (max && Number(max) < Number(min))) return
    // Reversed ranges stay with the CLI, which reports invalid expressions.
    for (const range of set.match(/[0-9]-[0-9]/g) ?? []) if (range[0] > range[2]) return
    const values = set.replace(/a-z|A-Z/g, 'abcdefghijklmnopqrstuvwxyz')
      .replace(/[0-9]-[0-9]/g, range => '0123456789'.slice(Number(range[0]), Number(range[2]) + 1))
    const choices = [...new Set(values.replace(/[iI]/g, 'iİı'))].join('')
    const width = min ? '{' + min + (max ? ',' + max : '') + '}' : ''
    return new RegExp(start + quote(before) + '[' + choices + ']' + width + quote(after) + end, 'iu')
  }
  // One group with literal surroundings. Anchors inside a group are
  // supported only when it has no literal prefix or suffix.
  let group = /^(\^?)([^()]*?)\((?:\?:)?(.+)\)([^()]*?)(\$?)$/.exec(query)
  if (group && (meta.test(group[2]) || meta.test(group[4]))) group = null
  if (group) query = group[3]
  const terms: string[] = []
  let i = 0
  while (i < query.length) {
    if (terms.length === 16) return
    const start = query[i] === '^'
    if (start) i++
    let term = ''
    while (i < query.length && query[i] !== '|' && query[i] !== '$') {
      const ch = query[i++]
      if (ch === '\\') {
        const next = query[i++]
        if (!next || !meta.test(next)) return
        term += next
      } else if (meta.test(ch)) return
      else term += ch
    }
    if (!term) return
    const end = query[i] === '$'
    if (end) i++
    if (group && (group[2] || group[4]) && (start || end)) return
    const literal = quote(term)
    terms.push((start ? '^' : '') + literal + (end ? '$' : ''))
    if (i === query.length) break
    if (query[i++] !== '|' || i === query.length) return
  }
  const body = terms.join('|')
  return new RegExp(group ? group[1] + quote(group[2]) + '(?:' + body + ')' + quote(group[4]) + group[5] : body, 'iu')
}

async function search(book: string, toc: TocEntry[], pattern: RegExp, signal?: AbortSignal) {
  const output = []
  let hits = 0
  for (const c of toc) {
    signal?.throwIfAborted()
    let text
    try {
      text = await linesOf(filename(book, c), signal)
    } catch (error) {
      if (!(error instanceof Error) || !("code" in error) || error.code === 'ENOENT') continue
      throw error
    }
    const lines = text.split('\n')
    for (const [i, line] of lines.entries()) {
      if (!pattern.test(line)) continue
      hits++
      if (hits > 20) continue
      output.push('', '[' + chapterNo(c) + ' ' + prefix(c.title, 30) + '] 第 ' + (i + 1) + ' 行')
      for (let j = Math.max(0, i - 1); j <= Math.min(i + 1, lines.length - 1); j++) {
        output.push((j === i ? ' » ' : '   ') + prefix(lines[j], 200))
      }
    }
  }
  output.push('', '共命中 ' + hits + ' 处，显示 ' + Math.min(hits, 20) + ' 处')
  return output.join('\n').trim()
}

async function draft(book: string, c: TocEntry) {
  const dir = path.join(book, 'notes')
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, chapterNo(c) + '_讲稿_' + safeName(c.title, 24) + '.md')
  const template = ['# 第 ' + c.no + ' 章讲稿 · ' + c.title, '',
    '> 三条禁令：① 不许用原文措辞 ② 术语必须先用大白话解释 ③ 必须有一个自己的类比',
    '> 违反任意一条 = 这章还没懂，回去重读。', '', '## 3 分钟版（讲给一个没读过这本书的人）',
    '', '## 类比 / 我自己的例子（书里的不算）', '', '## 我预计听众会问的三个问题',
    '1.', '2.', '3.', '', '## 我卡住的地方（这里才是这章对我的价值）', '',
    '## 讲完之后：听众自己举出的新例子', ''].join(EOL)
  let status = '已生成讲稿：'
  try {
    await writeFile(file, template, { flag: 'wx' })
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== 'EEXIST') throw error
    status = '讲稿已存在：'
  }
  return [status + file, '', '原文：' + filename(book, c), '本章 ' + number(c.chars) + ' 字', '',
    '── 三条禁令 ──', '  ① 不许用原文措辞（出现就是背下来了）', '  ② 术语第一次出现必须用大白话解释',
    '  ③ 必须有一个自己的类比 / 例子', '', '── 验收判据 ──', '  讲完，听众能自己举出一个你没举过的例子 → 真懂',
    "  听众只能点头说'有道理'            → 你只是讲得顺", '', '写完 / 录音转文字后，把讲稿发给我，我按判据挑漏洞。'].join('\n')
}

export async function runBookTool(args: ReadingRequest, root: string, readDone: (dir: string) => Promise<Set<number>>, signal: AbortSignal | undefined, regexFallback: () => Promise<string>) {
  signal?.throwIfAborted()
  const pattern = args.action === 'search' ? nativePattern(args.query) : undefined
  if (args.action === 'search' && !pattern) return regexFallback()
  const book = path.resolve(root, args.book)
  const m: BookMeta = JSON.parse(await linesOf(path.join(book, '00_meta.json'), signal))
  const { toc } = m
  if (args.action === 'stat') return stats(m)
  if (args.action === 'toc') {
    const lines = [m.book + '  ·  ' + number(m.chars) + ' 字  ·  ' + m.chapters + ' 章', '']
    for (const c of toc) lines.push(pad(c.no, 3) + '. ' + column(c.title, 50, 52) + ' ' +
      pad(number(c.chars), 8) + '  ' + c.file + (c.pages ? '  第 ' + c.pages + ' 页' : ''))
    return lines.join('\n').trim()
  }
  if (args.action === 'search') return search(book, toc, pattern!, signal)
  const key = String('chapter' in args ? args.chapter ?? '' : '')
  const target = key && ((/^\d+$/.test(key) && toc.find(c => c.no === Number(key))) || toc.find(c => c.title.includes(key)))
  if (args.action === 'show') {
    if (!target) throw new Error('找不到章节：' + key)
    return show(book, target, args, signal)
  }
  if (args.action === 'feynman' && target) return draft(book, target)
  const done = await readDone(book)
  if (args.action === 'progress') {
    const lines = toc.map(c => (done.has(c.no) ? '✅' : '⬜') + ' ' + pad(c.no, 3) + '. ' +
      column(c.title, 44, 46) + ' ' + pad(number(c.chars), 7))
    lines.push('', '已读 ' + toc.filter(c => done.has(c.no)).length + '/' + m.chapters + ' 章')
    return lines.join('\n').trim()
  }
  const next = toc.find(c => !done.has(c.no))
  if (args.action === 'next') return next ? '下一章：' + chapterNo(next) + ' · ' + next.title +
    '  (' + number(next.chars) + ' 字)\n' + filename(book, next) : '全部读完 🎉  该做全书复盘了'
  if (args.action !== 'feynman') throw new Error('未知 action：' + args.action)
  if (!next) throw new Error('全部读完了，没有待讲的章节')
  signal?.throwIfAborted()
  return draft(book, next)
}
