// 按空行把纯文本拆成段落，同时保留每段在原文里的字符区间（用于搜索命中高亮）。
const splitParagraphs = (source: string) => {
  const text = String(source ?? '')
  const parts: { text: string, start: number, end: number }[] = []
  const pushPart = (from: number, to: number) => {
    let start = from
    let end = to
    while (start < end && /\s/.test(text[start])) start += 1
    while (end > start && /\s/.test(text[end - 1])) end -= 1
    if (end > start) parts.push({ text: text.slice(start, end), start, end })
  }
  // 源文件常带 CRLF（\r\n）；必须把 "\r\n\r\n" 也识别为空行分隔，
  // 同时让 match.index 保持原始字符偏移，供搜索命中/跳转高亮使用。
  const re = /(?:\r?\n[ \t]*){2,}/g
  let last = 0
  let match
  while ((match = re.exec(text)) !== null) {
    pushPart(last, match.index)
    last = match.index + match[0].length
  }
  pushPart(last, text.length)
  if (parts.length === 0 && text.trim().length > 0) {
    const trimmed = text.trim()
    const start = text.indexOf(trimmed)
    parts.push({ text: trimmed, start, end: start + trimmed.length })
  }
  return parts
}
