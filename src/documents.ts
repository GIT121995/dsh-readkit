// Generated from src/documents.ts by npm run build
import type { NativeExtract, ParsedText } from './contracts.js'
import path from 'node:path'
import { archive, unsupported, utf8 } from './document-zip.js'
import { chars, junk, parseDocument } from './text-parser.js'

// HTML 4, XML apos, and HTML 5 names for printable ASCII punctuation.
const entities = new Map(Object.entries({
  // Latin Extended-A, fractions and comparison signs used in typeset texts.
  Abreve: 'Ă', Amacr: 'Ā', Aogon: 'Ą', Cacute: 'Ć', Ccaron: 'Č', Ccirc: 'Ĉ', Cdot: 'Ċ',
  Dcaron: 'Ď', Dstrok: 'Đ', ENG: 'Ŋ', Ecaron: 'Ě', Edot: 'Ė', Emacr: 'Ē', Eogon: 'Ę',
  Gbreve: 'Ğ', Gcedil: 'Ģ', Gcirc: 'Ĝ', Gdot: 'Ġ', Hcirc: 'Ĥ', Hstrok: 'Ħ', IJlig: 'Ĳ',
  Idot: 'İ', Imacr: 'Ī', Iogon: 'Į', Itilde: 'Ĩ', Jcirc: 'Ĵ', Kcedil: 'Ķ', Lacute: 'Ĺ',
  Lcaron: 'Ľ', Lcedil: 'Ļ', Lmidot: 'Ŀ', Lstrok: 'Ł', Nacute: 'Ń', Ncaron: 'Ň', Ncedil: 'Ņ',
  Odblac: 'Ő', Omacr: 'Ō', Racute: 'Ŕ', Rcaron: 'Ř', Rcedil: 'Ŗ', Sacute: 'Ś',
  Scedil: 'Ş', Scirc: 'Ŝ', Tcaron: 'Ť', Tcedil: 'Ţ', Tstrok: 'Ŧ', Ubreve: 'Ŭ',
  Udblac: 'Ű', Umacr: 'Ū', Uogon: 'Ų', Uring: 'Ů', Utilde: 'Ũ', Wcirc: 'Ŵ', Ycirc: 'Ŷ',
  Zacute: 'Ź', Zcaron: 'Ž', Zdot: 'Ż', abreve: 'ă', amacr: 'ā', aogon: 'ą',
  cacute: 'ć', ccaron: 'č', ccirc: 'ĉ', cdot: 'ċ', dcaron: 'ď', dstrok: 'đ',
  ecaron: 'ě', edot: 'ė', emacr: 'ē', eng: 'ŋ', eogon: 'ę', frac13: '⅓', frac15: '⅕',
  frac16: '⅙', frac18: '⅛', frac23: '⅔', frac25: '⅖', frac35: '⅗', frac38: '⅜', frac45: '⅘',
  frac56: '⅚', frac58: '⅝', frac78: '⅞', gbreve: 'ğ', gcirc: 'ĝ', gdot: 'ġ', geqslant: '⩾',
  hcirc: 'ĥ', hstrok: 'ħ', ijlig: 'ĳ', imacr: 'ī', imath: 'ı', inodot: 'ı', iogon: 'į',
  itilde: 'ĩ', jcirc: 'ĵ', kcedil: 'ķ', kgreen: 'ĸ', lacute: 'ĺ', lcaron: 'ľ', lcedil: 'ļ',
  leqslant: '⩽', lmidot: 'ŀ', lstrok: 'ł', nacute: 'ń', napos: 'ŉ', ncaron: 'ň', ncedil: 'ņ',
  nequiv: '≢', nge: '≱', nle: '≰', nmid: '∤', npar: '∦', nsubseteq: '⊈', nsupseteq: '⊉',
  odblac: 'ő', omacr: 'ō', prec: '≺', racute: 'ŕ', rcaron: 'ř', rcedil: 'ŗ',
  sacute: 'ś', scedil: 'ş', scirc: 'ŝ', succ: '≻', tcaron: 'ť', tcedil: 'ţ',
  tstrok: 'ŧ', ubreve: 'ŭ', udblac: 'ű', umacr: 'ū', uogon: 'ų', uring: 'ů', utilde: 'ũ',
  wcirc: 'ŵ', ycirc: 'ŷ', zacute: 'ź', zcaron: 'ž', zdot: 'ż',
  // HTML5 aliases found in typeset ebooks, including nonbreaking spaces.
  NonBreakingSpace: '\u00a0', ThinSpace: '\u2009', VeryThinSpace: '\u200a', hairsp: '\u200a',
  numsp: '\u2007', puncsp: '\u2008', emsp13: '\u2004', emsp14: '\u2005', MediumSpace: '\u205f',
  ZeroWidthSpace: '\u200b', NoBreak: '\u2060', hyphen: '‐', dash: '‐', mldr: '…',
  lsquor: '‚', rsquor: '’', ldquor: '„', rdquor: '”', fjlig: 'fj', ffilig: 'ﬃ',
  fllig: 'ﬂ', filig: 'ﬁ', fflig: 'ﬀ', ffllig: 'ﬄ',
  // Common publication, quotation, list and math aliases used by HTML and EPUB.
  COPY: '©', REG: '®', TRADE: '™', circledR: '®', bullet: '•', check: '✓', checkmark: '✓',
  cross: '✗', star: '☆', starf: '★', bigstar: '★', numero: '№', phone: '☎',
  OpenCurlyDoubleQuote: '“', CloseCurlyDoubleQuote: '”', OpenCurlyQuote: '‘', CloseCurlyQuote: '’',
  CenterDot: '·', centerdot: '·', DoubleLeftRightArrow: '⇔', LeftArrow: '←', RightArrow: '→',
  UpArrow: '↑', DownArrow: '↓', PlusMinus: '±', half: '½', NotEqual: '≠', GreaterEqual: '≥',
  leq: '≤', geq: '≥',
  // Additional HTML 5 names for characters already supported in HTML 4.
  aleph: 'ℵ', angle: '∠', angst: 'Å', ap: '≈', approx: '≈', bot: '⊥', bottom: '⊥', Cedilla: '¸',
  CirclePlus: '⊕', CircleTimes: '⊗', clubsuit: '♣', Congruent: '≡', ddagger: '‡', Del: '∇',
  DiacriticalAcute: '´', DiacriticalTilde: '˜', diamondsuit: '♦', die: '¨', div: '÷', Dot: '¨',
  DoubleDot: '¨', DoubleDownArrow: '⇓', DoubleLeftArrow: '⇐', DoubleRightArrow: '⇒',
  DoubleUpArrow: '⇑', Downarrow: '⇓', downarrow: '↓', Element: '∈', emptyset: '∅', emptyv: '∅',
  epsi: 'ε', Exists: '∃', ForAll: '∀', heartsuit: '♥', iff: '⇔', Ifr: 'ℑ', Im: 'ℑ', imagpart: 'ℑ',
  Implies: '⇒', in: '∈', Integral: '∫', isinv: '∈', Leftarrow: '⇐', leftarrow: '←',
  LeftCeiling: '⌈', LeftFloor: '⌊', LeftRightArrow: '↔', Leftrightarrow: '⇔', leftrightarrow: '↔',
  lozenge: '◊', niv: '∋', NotElement: '∉', notinva: '∉', ohm: 'Ω', OverBar: '‾', PartialD: '∂',
  pm: '±', Product: '∏', Proportional: '∝', propto: '∝', Re: 'ℜ', realpart: 'ℜ',
  ReverseElement: '∋', Rfr: 'ℜ', Rightarrow: '⇒', rightarrow: '→', RightCeiling: '⌉',
  RightFloor: '⌋', ShortDownArrow: '↓', ShortLeftArrow: '←', ShortRightArrow: '→',
  ShortUpArrow: '↑', sigmav: 'ς', slarr: '←', spadesuit: '♠', Sqrt: '√', srarr: '→', strns: '¯',
  subset: '⊂', subseteq: '⊆', SubsetEqual: '⊆', SuchThat: '∋', Sum: '∑', Superset: '⊃',
  SupersetEqual: '⊇', supset: '⊃', supseteq: '⊇', Therefore: '∴', therefore: '∴', thetav: 'ϑ',
  thickapprox: '≈', thicksim: '∼', thkap: '≈', thksim: '∼', Tilde: '∼', TildeFullEqual: '≅',
  TildeTilde: '≈', Uparrow: '⇑', uparrow: '↑', Upsi: 'ϒ', upsi: 'υ', UpTee: '⊥', varnothing: '∅',
  varpi: 'ϖ', varpropto: '∝', varsigma: 'ς', vartheta: 'ϑ', vee: '∨', vprop: '∝', wedge: '∧',
  wp: '℘',
  "AElig":"Æ","Aacute":"Á","Acirc":"Â","Agrave":"À","Alpha":"Α","Aring":"Å","Atilde":"Ã","Auml":"Ä","Beta":"Β","Ccedil":"Ç","Chi":"Χ","Dagger":"‡","Delta":"Δ","ETH":"Ð","Eacute":"É","Ecirc":"Ê","Egrave":"È","Epsilon":"Ε","Eta":"Η","Euml":"Ë","Gamma":"Γ","Iacute":"Í","Icirc":"Î","Igrave":"Ì","Iota":"Ι","Iuml":"Ï","Kappa":"Κ","Lambda":"Λ","Mu":"Μ","Ntilde":"Ñ","Nu":"Ν","OElig":"Œ","Oacute":"Ó","Ocirc":"Ô","Ograve":"Ò","Omega":"Ω","Omicron":"Ο","Oslash":"Ø","Otilde":"Õ","Ouml":"Ö","Phi":"Φ","Pi":"Π","Prime":"″","Psi":"Ψ","Rho":"Ρ","Scaron":"Š","Sigma":"Σ","THORN":"Þ","Tau":"Τ","Theta":"Θ","Uacute":"Ú","Ucirc":"Û","Ugrave":"Ù","Upsilon":"Υ","Uuml":"Ü","Xi":"Ξ","Yacute":"Ý","Yuml":"Ÿ","Zeta":"Ζ","aacute":"á","acirc":"â","acute":"´","aelig":"æ","agrave":"à","alefsym":"ℵ","alpha":"α","amp":"&","and":"∧","ang":"∠","aring":"å","asymp":"≈","atilde":"ã","auml":"ä","bdquo":"„","beta":"β","brvbar":"¦","bull":"•","cap":"∩","ccedil":"ç","cedil":"¸","cent":"¢","chi":"χ","circ":"ˆ","clubs":"♣","cong":"≅","copy":"©","crarr":"↵","cup":"∪","curren":"¤","dArr":"⇓","dagger":"†","darr":"↓","deg":"°","delta":"δ","diams":"♦","divide":"÷","eacute":"é","ecirc":"ê","egrave":"è","empty":"∅","emsp":" ","ensp":" ","epsilon":"ε","equiv":"≡","eta":"η","eth":"ð","euml":"ë","euro":"€","exist":"∃","fnof":"ƒ","forall":"∀","frac12":"½","frac14":"¼","frac34":"¾","frasl":"⁄","gamma":"γ","ge":"≥","gt":">","hArr":"⇔","harr":"↔","hearts":"♥","hellip":"…","iacute":"í","icirc":"î","iexcl":"¡","igrave":"ì","image":"ℑ","infin":"∞","int":"∫","iota":"ι","iquest":"¿","isin":"∈","iuml":"ï","kappa":"κ","lArr":"⇐","lambda":"λ","lang":"〈","laquo":"«","larr":"←","lceil":"⌈","ldquo":"“","le":"≤","lfloor":"⌊","lowast":"∗","loz":"◊","lrm":"‎","lsaquo":"‹","lsquo":"‘","lt":"<","macr":"¯","mdash":"—","micro":"µ","middot":"·","minus":"−","mu":"μ","nabla":"∇","nbsp":" ","ndash":"–","ne":"≠","ni":"∋","not":"¬","notin":"∉","nsub":"⊄","ntilde":"ñ","nu":"ν","oacute":"ó","ocirc":"ô","oelig":"œ","ograve":"ò","oline":"‾","omega":"ω","omicron":"ο","oplus":"⊕","or":"∨","ordf":"ª","ordm":"º","oslash":"ø","otilde":"õ","otimes":"⊗","ouml":"ö","para":"¶","part":"∂","permil":"‰","perp":"⊥","phi":"φ","pi":"π","piv":"ϖ","plusmn":"±","pound":"£","prime":"′","prod":"∏","prop":"∝","psi":"ψ","quot":"\"","rArr":"⇒","radic":"√","rang":"〉","raquo":"»","rarr":"→","rceil":"⌉","rdquo":"”","real":"ℜ","reg":"®","rfloor":"⌋","rho":"ρ","rlm":"‏","rsaquo":"›","rsquo":"’","sbquo":"‚","scaron":"š","sdot":"⋅","sect":"§","shy":"­","sigma":"σ","sigmaf":"ς","sim":"∼","spades":"♠","sub":"⊂","sube":"⊆","sum":"∑","sup":"⊃","sup1":"¹","sup2":"²","sup3":"³","supe":"⊇","szlig":"ß","tau":"τ","there4":"∴","theta":"θ","thetasym":"ϑ","thinsp":" ","thorn":"þ","tilde":"˜","times":"×","trade":"™","uArr":"⇑","uacute":"ú","uarr":"↑","ucirc":"û","ugrave":"ù","uml":"¨","upsih":"ϒ","upsilon":"υ","uuml":"ü","weierp":"℘","xi":"ξ","yacute":"ý","yen":"¥","yuml":"ÿ","zeta":"ζ","zwj":"‍","zwnj":"‌","apos":"'","AMP":"&","ast":"*","bsol":"\\","colon":":","comma":",","commat":"@","DiacriticalGrave":"`","dollar":"$","equals":"=","excl":"!","grave":"`","GT":">","Hat":"^","lbrace":"{","lbrack":"[","lcub":"{","lowbar":"_","lpar":"(","lsqb":"[","LT":"<","midast":"*","num":"#","percnt":"%","period":".","plus":"+","quest":"?","QUOT":"\"","rbrace":"}","rbrack":"]","rcub":"}","rpar":")","rsqb":"]","semi":";","sol":"/","UnderBar":"_","verbar":"|","vert":"|","VerticalLine":"|"}))
type Archive = ReturnType<typeof archive>
type Attributes = Record<string, string>
type Token = { name: string, attrs: Attributes, close?: false, text?: undefined }
  | { name: string, attrs?: undefined, close: true, text?: undefined }
  | { name?: undefined, attrs?: undefined, close?: undefined, text: string, encoded?: boolean }
type DocumentText = { raw: string, extract: NativeExtract }

function decode(s: string) {
  return s.replace(/&(#x[\da-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]*);/g, (_: string, key: string) => {
    if (key[0] !== '#') return entities.get(key) ?? unsupported('未支持的文档实体')
    const n = key[1] === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1))
    if (!n || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) throw new Error('无效字符引用')
    return String.fromCodePoint(n)
  })
}

// Tokenize locally, without a DOM, external references or script evaluation.
function* tokens(source: string, html = false): Generator<Token, void, unknown> {
  const tag = /<(\/?)\s*([\w:.-]+)(?=[\s/>])/y
  const ignored = /<\/(script|style)\s*>/ig
  const attr = /(?:^|\s)([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g
  let pos = 0
  while (pos < source.length) {
    const start = source.indexOf('<', pos)
    if (start !== pos) {
      const raw = source.slice(pos, start < 0 ? undefined : start)
      // In HTML, ignore navigation and footers before resolving entities.
      yield html ? { text: raw, encoded: true } : { text: decode(raw) }
    }
    if (start < 0) return
    if (source.startsWith('<!--', start) || source.startsWith('<![CDATA[', start)) {
      const comment = source.startsWith('<!--', start)
      const end = source.indexOf(comment ? '-->' : ']]>', start + (comment ? 4 : 9))
      if (end < 0) throw new Error('文档注释或 CDATA 不完整')
      if (!comment) yield { text: source.slice(start + 9, end) }
      pos = end + 3
      continue
    }
    tag.lastIndex = start
    const match = tag.exec(source)
    if (!match && !['!', '?'].includes(source[start + 1])) {
      if (!html) throw new Error('无效的 XML 标签')
      yield { text: '<' }
      pos = start + 1
      continue
    }
    let quote = ''
    pos = start + 1
    for (; pos < source.length; pos++) {
      const c = source[pos]
      if (quote) { if (quote === c) quote = '' }
      else if (c === '"' || c === "'") quote = c
      else if (c === '>') break
    }
    if (pos++ >= source.length) throw new Error('文档标签不完整')
    if (!match) continue
    const name = match[2].toLowerCase().split(':').at(-1)!
    if (match[1]) { yield { name, close: true }; continue }
    if (html && (name === 'script' || name === 'style') && source[pos - 2] !== '/') {
      ignored.lastIndex = pos
      let end
      do { end = ignored.exec(source) } while (end && end[1].toLowerCase() !== name)
      if (!end) throw new Error('文档脚本或样式标签不完整')
      pos = ignored.lastIndex
      continue
    }
    const attrs: Attributes = Object.create(null)
    if (!html) {
      const raw = source.slice(tag.lastIndex, pos - 1)
      for (const a of raw.matchAll(attr)) attrs[a[1].split(':').at(-1)!.toLowerCase()] = decode(a[2] ?? a[3] ?? a[4])
    }
    yield { name, attrs }
    if (source[pos - 2] === '/') yield { name, close: true }
  }
}

function markup(source: string, short?: string[]) {
  const lines: string[] = [], title: string[] = [], heading: string[] = [], skip: string[] = []
  let body = false, ended = false, capture: string[] | null = null, foundHeading = false
  for (const token of tokens(source, true)) {
    const { name, text, close } = token
    if (name === 'nav' || (!short && name === 'footer')) {
      if (!close) skip.push(name)
      else if (skip.at(-1) === name) skip.pop()
    }
    if (skip.length) continue
    if (name === 'body') {
      if (!close && !body) lines.length = 0
      body = true
      ended = !!close
    }
    if (name === 'title') capture = close ? null : title
    if (name && /^h[123]$/.test(name)) {
      if (close) capture = null
      else if (!foundHeading) { capture = heading; foundHeading = true }
    }
    if (!text || ended) continue
    const line = (token.encoded ? decode(text) : text).replace(/\s+/g, ' ').trim()
    if (line) {
      lines.push(line)
      capture?.push(line)
    }
  }
  if (skip.length) unsupported('导航标记不完整')
  if (!short) return lines.join('\n\n')
  let label = heading.join(' ') || title.join(' ')
  if (junk.has(label.toLowerCase())) label = ''
  const content = lines.filter(line => line !== label).join('\n\n')
  const page = label && !content.startsWith(label) ? '# ' + label + '\n\n' + content : content
  if (chars(content) >= 120) return page
  if (content) short.push(page)
  return ''
}

// Resolve only archive members. A literal filename wins over URI decoding.
function member(zip: Archive, base: string, ref: string) {
  function local(s: string) {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(s) || s.includes('\\')) throw new Error('无效 EPUB 路径')
    const file = path.posix.join(s.startsWith('/') ? '' : base, s.replace(/^\//, ''))
    if (file.startsWith('../')) throw new Error('无效 EPUB 路径')
    return file
  }
  const href = ref.split('#')[0]
  const exact = local(href)
  if (zip.has(exact)) return exact
  const clean = href.split('?')[0]
  const literal = local(clean)
  return zip.has(literal) ? literal : local(decodeURIComponent(clean))
}

function epub(zip: Archive): DocumentText {
  let opf
  for (const t of tokens(zip.read('META-INF/container.xml'))) {
    if (t.name === 'rootfile' && t.attrs?.['full-path']) { opf = t.attrs['full-path']; break }
  }
  if (opf) opf = member(zip, '', opf)
  else {
    const candidates = [...zip.names()].filter(name => /\.opf$/i.test(name))
    if (candidates.length !== 1) throw new Error('EPUB 无法确定书目文件')
    opf = candidates[0]
  }
  const manifest = new Map<string, Attributes>(), spine = [], parts = [], short: string[] = []
  for (const { name, attrs } of tokens(zip.read(opf))) {
    if (name === 'item' && attrs) manifest.set(attrs.id, attrs)
    if (name === 'itemref' && attrs) spine.push(attrs.idref)
  }
  const order = spine.length ? spine : [...manifest.keys()]
  for (const id of order) {
    const item = manifest.get(id)
    if (!item?.href || !item['media-type']?.includes('html')) continue
    const content = markup(zip.read(member(zip, path.posix.dirname(opf), item.href)), short)
    if (content) parts.push(content)
  }
  // Keep the existing front-matter filter for books with full chapters.
  const kept = parts.length ? parts : short
  return { raw: kept.join('\n\n'), extract: { extractor: 'epub-spine', spine_items: order.length, kept: kept.length } }
}

function docx(zip: Archive): DocumentText {
  const levels = new Map<string, number>()
  if (zip.has('word/styles.xml')) {
    let id
    for (const { name, attrs } of tokens(zip.read('word/styles.xml'))) {
      if (name === 'style') id = attrs?.styleid
      if (id && name === 'name' && attrs?.val && /^(heading|标题)/i.test(attrs.val)) {
        levels.set(id, Math.min(4, Number(attrs.val.replace(/\D/g, '') || 1)))
      }
    }
  }
  const blocks: string[] = [], stack: string[] = []
  let headings = 0, level = 0
  let para: string[] | null = null, rows: string[] | null = null
  let cells: string[] = [], cell: string[] | null = null
  // Carry only explicit vertical merges into the next row. Grid spans are
  // indices, never allocation sizes. Deduplication happens after resolution.
  type Merge = { span: number, value: string }
  let above = new Map<number, Merge>(), next = new Map<number, Merge>()
  let column = 0, span = 1, merge = '', copied = 0
  let bodySeen = false, skipped = false, depth = 0
  for (const { name, attrs, text, close } of tokens(zip.read('word/document.xml'))) {
    if (name === 'body') bodySeen = true
    if (text !== undefined) {
      if (!depth && stack.at(-1) === 't' && para) para.push(text)
      continue
    }
    // python-docx reads direct paragraphs/runs only. Validate ignored
    // subtrees without disturbing the outer cell, style or merge state.
    if (!close && !depth && (name === 'ins' || name === 'del' ||
        (name === 'tbl' && cell && stack.at(-1) === 'tc'))) {
      skipped = true
      depth = stack.length + 1
    }
    if (!close && !depth && name === 'sdt' && !['body','tc','p','sdtcontent'].includes(stack.at(-1) ?? '')) {
      unsupported('复杂 Word 内容控件')
    }
    if (!close && !depth && (name === 'sdtpr' || name === 'sdtendpr')) depth = stack.length + 1
    if (depth) {
      if (!close) stack.push(name)
      else {
        if (stack.pop() !== name) throw new Error('Word XML 标签不匹配')
        if (stack.length < depth) depth = 0
      }
      continue
    }
    if (!close) {
      if (['txbxcontent','altchunk','alternatecontent','subdoc'].includes(name)) unsupported('复杂 Word 排版')
      if (name === 'tbl') {
        if (rows) unsupported('嵌套表格')
        above.clear()
        rows = []
      }
      if (name === 'tr') {
        cells = []
        column = 0
        next.clear()
      }
      if (name === 'tc') {
        cell = []
        span = 1
        merge = ''
      }
      // python-docx exposes legacy horizontal merge cells individually.
      // Keep their text and let the normal adjacent-cell deduplication run.
      if (name === 'hmerge' && (!cell || stack.at(-1) !== 'tcpr' ||
          !['restart', 'continue'].includes(attrs.val ?? 'continue'))) unsupported('无效 Word 合并方式')
      if (name === 'gridspan' || name === 'vmerge') {
        if (!cell || stack.at(-1) !== 'tcpr') unsupported('复杂 Word 单元格')
        if (name === 'gridspan') {
          span = Number(attrs.val)
          if (!Number.isInteger(span) || span < 1 || span > 16384) unsupported('无效 Word 列跨度')
        } else {
          merge = attrs.val ?? 'continue'
          if (merge !== 'restart' && merge !== 'continue') unsupported('无效 Word 合并方式')
        }
      }
      if (name === 'gridbefore') {
        column = Number(attrs.val)
        if (stack.at(-1) !== 'trpr' || !Number.isInteger(column) || column < 0 || column > 16384) {
          unsupported('无效 Word 起始列')
        }
      }
      if (name === 'p') { para = []; level = 0 }
      if (name === 'pstyle') level = levels.get(attrs.val) ?? 0
      if (name === 'tab' && stack.at(-1) === 'r') para?.push('\t')
      if (name === 'cr' || (name === 'br' && (!attrs.type || attrs.type === 'textWrapping'))) para?.push('\n')
      stack.push(name)
      continue
    }
    if (stack.pop() !== name) throw new Error('Word XML 标签不匹配')
    if (name === 'p') {
      if (!para) throw new Error('Word 段落或表格结构不完整')
      const value = para.join('')
      if (cell) cell.push(value)
      else if (value.trim()) {
        if (level) headings++
        blocks.push((level ? '#'.repeat(level) + ' ' : '') + value.trim())
      }
      para = null
    } else if (name === 'tc') {
      if (!cell) throw new Error('Word 段落或表格结构不完整')
      let value = cell.join('\n').trim().replaceAll('\n', ' ')
      if (merge === 'continue') {
        const prior = above.get(column)
        if (!prior || prior.span !== span || value) unsupported('不规则 Word 合并单元格')
        value = prior.value
        copied += value.length
        if (copied > 32 * 1024 * 1024) throw new Error('Word 合并内容过大')
      }
      if (merge) next.set(column, { span, value })
      column += span
      if (cells.at(-1) !== value) cells.push(value)
      cell = null
    } else if (name === 'tr') {
      if (!rows) throw new Error('Word 段落或表格结构不完整')
      const previous = above
      above = next
      next = previous
      if (cells.some(Boolean)) rows.push(cells.join(' | '))
    } else if (name === 'tbl') {
      if (!rows) throw new Error('Word 段落或表格结构不完整')
      if (rows.length) blocks.push(rows.join('\n'))
      rows = null
    }
  }
  if (stack.length || !bodySeen) throw new Error('Word 文档不完整')
  const raw = blocks.join('\n\n')
  // The CLI also scans raw XML for short documents. Preserve that fallback.
  if (skipped && chars(raw) < 500) unsupported('短篇 Word 修订或嵌套表格')
  return { raw, extract: { extractor: 'docx-xml', headings } }
}

export function extractDocument(bytes: Buffer, ext: string): ParsedText & { extract: NativeExtract } {
  const zip = ext === '.docx' || ext === '.epub' ? archive(bytes) : null
  try {
    const { raw, extract }: DocumentText = ext === '.epub' ? epub(zip!) : ext === '.docx' ? docx(zip!)
      : { raw: markup(utf8(bytes)), extract: { extractor: 'html-text' } }
    return { ...parseDocument(raw), extract }
  } catch (error) {
    // The legacy reader may expand additional members, including embedded media.
    if (error instanceof Error && 'code' in error && error.code === 'DOCUMENT_FALLBACK' && zip && zip.expanded > 32 * 1024 * 1024) {
      throw new Error('兼容引擎所需的解压内容超过 32 MiB 限制')
    }
    throw error
  }
}
