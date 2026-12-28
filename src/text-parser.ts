// Generated from src/text-parser.ts by npm run build
import type { ChapterText, ParsedText, TextExtractor } from './contracts.js'
// Match the existing readkit.py TXT/Markdown rules. Lengths here are Unicode
// code points (Python len), not the UTF-16 offsets used by the reading panel.
const strong = /^(?:第[一二三四五六七八九十百千零〇两0-9]{1,6}[章节回篇卷部集]|(?:Chapter|CHAPTER|Part|PART)\s*[0-9IVXLC]+|#{1,4}\s|序章|序言|前言|引言|导言|楔子|后记|附录|结语|尾声|跋|目录|参考文献|致谢)/
const weak = /^(?:[0-9]{1,2}[、.．]\s*|[（(][0-9一二三四五六七八九十]{1,2}[)）]\s*)\S/
const endings = '。！？；：”’」』）〕】…—.?!:;)]}'
export const junk = new Set(['', '未知', '无标题', '未命名', 'untitled', 'unknown', 'untitled document'])

const decimal = new Intl.NumberFormat('en-US')
export const number = (n: number) => decimal.format(n)
export function roundEven(n: number) {
  const lower = Math.floor(n)
  return n - lower === 0.5 && lower % 2 === 0 ? lower : Math.round(n)
}

export function chars(value: string) {
  let n = value.length
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i)
    if (c >= 0xd800 && c <= 0xdbff && value.codePointAt(i)! > 0xffff) { n--; i++ }
  }
  return n
}

export function safeName(value: string, limit = 40) {
  const clean = value.replace(/[\\/:*?"<>|\r\n\t]/g, ' ').trim().replace(/\s+/gu, '_')
  return (Array.from(clean).slice(0, limit).join('') || 'untitled').replace(/^_+|_+$/g, '')
}

function decode(bytes: Uint8Array) {
  for (const [encoding, extractor] of [
    ['utf-8', 'text/utf-8-sig'], ['gb18030', 'text/gb18030'], ['big5', 'text/big5'],
  ] as const) {
    try {
      return { raw: new TextDecoder(encoding, { fatal: true }).decode(bytes),
        extractor }
    } catch (error) {
      if (!(error instanceof Error) || !("code" in error) || error.code !== 'ERR_ENCODING_INVALID_ENCODED_DATA') throw error
    }
  }
  // Do not publish a lossy replacement when the source cannot be decoded.
  throw new Error('无法识别文本编码，请转换为 UTF-8 后重新导入')
}

function* trimmedLines(text: string) {
  let start = 0
  while (start < text.length) {
    const end = text.indexOf('\n', start)
    if (end < 0) { yield text.slice(start).trim(); return }
    yield text.slice(start, end).trim()
    start = end + 1
  }
}

function cleanAndMerge(raw: string, merge = true) {
  const clean = raw.replace(/\r\n?/g, '\n').replace(/[\u200b\u200c\u200d\ufeff\u00ad]/g, '')
    .normalize('NFC').replace(/[\u3000\u00a0]/g, ' ').replace(/[ \t]{2,}/g, ' ').trim()
  if (!merge) return clean.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n')
  let result = '', blank = false, last = ''
  for (const line of trimmedLines(clean)) {
    if (!line) { blank = true; continue }
    if (result) {
      if (blank) result += '\n\n'
      else if (endings.includes(last) || strong.test(line) || weak.test(line)) result += '\n'
    }
    last = line.at(-1)!
    result += line
    blank = false
  }
  return result
}

function chunks(blocks: string[], threshold: number) {
  const result = []
  let start = 0, size = 0
  for (const [i, block] of blocks.entries()) {
    size += chars(block)
    if (size < threshold) continue
    result.push(blocks.slice(start, i + 1).join('\n\n'))
    start = i + 1
    size = 0
  }
  if (start < blocks.length) result.push(blocks.slice(start).join('\n\n'))
  return result
}

function split(text: string): ChapterText[] {
  const blocks: string[] = [], headings: number[] = [], candidates: number[] = []
  let lines: string[] = []
  function flush() {
    if (lines.length) blocks.push(lines.join('\n'))
    lines = []
  }
  for (const line of trimmedLines(text)) {
    if (!line) { flush(); continue }
    if (line.length <= 120 && chars(line) <= 60 && (strong.test(line) || weak.test(line))) {
      flush()
      if (strong.test(line)) headings.push(blocks.length)
      candidates.push(blocks.length)
      blocks.push(line)
    } else lines.push(line)
  }
  flush()
  const cuts = headings.length >= 3 ? headings : candidates.length >= 5
    && candidates.at(-1)! - candidates[0] > 800 * (candidates.length - 1) ? candidates : []
  const chapters = []
  if (cuts.length) {
    const intro = blocks.slice(0, cuts[0]).join('\n\n')
    if (chars(intro) >= 300) chapters.push({ title: '前言', body: intro })
    for (const [i, at] of cuts.entries()) {
      const title = blocks[at].replace(/^#+/, '').trim() || '第 ' + (i + 1) + ' 节'
      const body = blocks.slice(at + 1, cuts[i + 1]).join('\n\n')
      if (body) chapters.push({ title, body })
    }
  }
  if (!chapters.length) {
    for (const body of chunks(blocks, 15000)) chapters.push({ title: '第 ' + (chapters.length + 1) + ' 部分', body })
  }
  const merged = []
  for (const chapter of chapters) {
    if (merged.length && chars(chapter.body) < 800) {
      merged.at(-1)!.body += '\n\n' + chapter.title + '\n\n' + chapter.body
    } else merged.push(chapter)
  }
  const final = []
  for (const { title, body } of merged) {
    if (chars(body) <= 60000) final.push({ title, body })
    else {
      const parts = chunks(body.split('\n\n'), 42000)
      for (const [i, section] of parts.entries()) {
        const splitTitle = parts.length === 1 && chars(section.replaceAll('\n\n', '')) < 42000
          ? title : title + '・' + (i + 1)
        final.push({ title: splitTitle, body: section })
      }
    }
  }
  for (const [i, chapter] of final.entries()) {
    if (!junk.has(chapter.title.toLowerCase())) continue
    const head = Array.from(chapter.body.slice(0, 3000)).slice(0, 1500).join('')
    const first = head.split('\n', 1)[0]
    chapter.title = /图书在版编目|ISBN|版权所有|CIP/.test(head) ? '版权与内容提要'
      : i === 0 ? '扉页' : chars(first) <= 24 ? first : '第 ' + (i + 1) + ' 段'
  }
  return final
}

export function parseDocument(raw: string): ParsedText {
  const text = cleanAndMerge(raw, false)
  if (!text) throw new Error('NO_TEXT: 没有提取到可读文字，请检查文件或 OCR 配置')
  return { length: chars(text), chapters: split(text) }
}

export function parseText(bytes: Uint8Array): ParsedText & { extractor: TextExtractor } {
  const { raw, extractor } = decode(bytes)
  const text = cleanAndMerge(raw)
  if (!text) throw new Error('NO_TEXT: 没有提取到可读文字，请检查文件或 OCR 配置')
  return { extractor, length: chars(text), chapters: split(text) }
}
