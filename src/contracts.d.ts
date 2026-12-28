export interface ChapterText {
  title: string
  body: string
}

export interface ParsedText {
  length: number
  chapters: ChapterText[]
}

export type TextExtractor = 'text/utf-8-sig' | 'text/gb18030' | 'text/big5'

export type NativeExtract =
  | { extractor: 'html-text' }
  | { extractor: 'epub-spine', spine_items: number, kept: number }
  | { extractor: 'docx-xml', headings: number }
  | { extractor: TextExtractor }

export interface TocEntry {
  no: number
  title: string
  file: string
  chars: number
  pages?: string
}

export interface BookMeta {
  source: string
  book: string
  format: string
  extract: { extractor: string, outline_entries?: number, two_column_pages?: number }
  chars: number
  chapters: number
  avg_chars: number
  warnings: string[]
  toc: TocEntry[]
  keptBoth?: boolean
}

export interface NativeBook extends BookMeta {
  extract: NativeExtract
}

export interface ImportJob {
  file: string
  pending: string
}

export type ReadingRequest = { book: string } & (
  | { action: 'show', chapter: string | number, lang?: string, head?: number }
  | { action: 'search', query: string }
  | { action: 'feynman', chapter?: string | number }
  | { action: 'stat' | 'toc' | 'progress' | 'next' }
)
