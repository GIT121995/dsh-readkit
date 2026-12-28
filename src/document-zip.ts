// Generated from src/document-zip.ts by npm run build
// Random access to the selected XML members only. Never materialize archive paths on disk.
import { crc32, inflateRawSync } from 'node:zlib'

export function unsupported(reason: string): never {
  throw Object.assign(new Error(reason + '，需要 Python 兼容引擎'), { code: 'DOCUMENT_FALLBACK' })
}

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('文档压缩包损坏或不受支持')
}

export const utf8 = (bytes: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(bytes)

export function archive(bytes: Buffer) {
  const u16 = (offset: number) => bytes.readUInt16LE(offset)
  const u32 = (offset: number) => bytes.readUInt32LE(offset)
  let end = bytes.length - 22
  const min = Math.max(0, end - 65535)
  while (end >= min && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--
  check(end >= min && u32(end + 4) === 0 && u16(end + 8) === u16(end + 10))
  let p = u32(end + 16)
  check(p + u32(end + 12) === end)
  const entries = new Map<string, number>()
  let expanded = 0
  for (let i = 0; i < u16(end + 10); i++) {
    check(p + 46 <= end && u32(p) === 0x02014b50)
    const next = p + 46 + u16(p + 28) + u16(p + 30) + u16(p + 32)
    check(next <= end)
    const name = utf8(bytes.subarray(p + 46, p + 46 + u16(p + 28)))
    check(!entries.has(name))
    expanded += u32(p + 24)
    entries.set(name, p)
    p = next
  }
  check(p === end)
  let remaining = 32 * 1024 * 1024
  function read(name: string) {
    const entry = entries.get(name)
    check(entry !== undefined && !(u16(entry + 8) & 1))
    const offset = u32(entry + 42)
    const method = u16(entry + 10)
    check(offset + 30 <= end && u32(offset) === 0x04034b50 && u16(offset + 8) === method)
    const start = offset + 30 + u16(offset + 26) + u16(offset + 28)
    const stop = start + u32(entry + 20)
    check(stop <= u32(end + 16) && utf8(bytes.subarray(offset + 30, offset + 30 + u16(offset + 26))) === name)
    const size = u32(entry + 24)
    if (size > remaining) throw new Error('文档解压正文超过 32 MiB 限制')
    remaining -= size
    check(method === 0 || method === 8)
    const data = bytes.subarray(start, stop)
    const raw = method === 0 ? data : inflateRawSync(data, { maxOutputLength: Math.max(1, size) })
    check(raw.length === size && crc32(raw) === u32(entry + 16))
    return utf8(raw)
  }
  return { read, names: () => entries.keys(), has: (name: string) => entries.has(name), expanded }
}
