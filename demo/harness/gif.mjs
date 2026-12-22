/**
 * Dependency-free (except vendored gifenc) GIF encoding for the demo recorder.
 *
 * Strategy: every distinct frame is written as a full frame with its own
 * 256-colour palette. The previous "changed pixels only + transparent index"
 * delta mode was smaller, but re-quantising the changed pixels left faint
 * remnants of the previous screen inside held frames, so the demo now favours
 * clean frames over inter-frame compression.
 *
 * Consecutive identical frames are still merged and their delays summed.
 * Frames are stored as PNG buffers from Playwright and decoded one at a time,
 * so a 15 s recording does not need hundreds of megabytes of RGBA in memory.
 */
import { GIFEncoder, quantize, applyPalette } from '../vendor/gifenc.esm.js'

function padPalette(palette, maxColors = 256) {
  const table = palette.slice(0, maxColors).map((color) => [color[0], color[1], color[2]])
  while (table.length < 256) table.push([0, 0, 0])
  return table
}

function sameRgba(a, b) {
  if (a.length !== b.length) return false
  return Buffer.compare(a, b) === 0
}

/**
 * @param {{png: Buffer, delay: number}[]} items
 * @param {(png: Buffer) => {width:number,height:number,rgba:Buffer}} decode
 */
export function encodeGifFromPngs(items, decode) {
  if (!items.length) throw new Error('encodeGifFromPngs: no frames')
  const first = decode(items[0].png)
  const width = first.width
  const height = first.height
  const gif = GIFEncoder()
  let frameCount = 0
  let durationMs = 0

  const writeFrame = (frame, delayMs) => {
    const delay = Math.max(50, Math.round(delayMs / 10) * 10)
    gif.writeFrame(frame.indices, width, height, {
      palette: frame.palette,
      delay,
      transparent: false,
      dispose: 1,
      ...(frameCount === 0 ? { repeat: 0 } : {}),
    })
    frameCount += 1
    durationMs += delay
  }

  let pending = null
  let pendingDelay = 0

  for (const item of items) {
    const frame = decode(item.png)
    if (frame.width !== width || frame.height !== height) {
      throw new Error('encodeGifFromPngs: all frames must have the same size')
    }
    if (pending && sameRgba(pending.rgba, frame.rgba)) {
      pendingDelay += Math.max(0, Number(item.delay) || 0)
      continue
    }
    if (pending) writeFrame(pending, pendingDelay)
    const table = padPalette(quantize(frame.rgba, 256, { format: 'rgb565' }), 256)
    const indices = applyPalette(frame.rgba, table, 'rgb565')
    pending = { rgba: frame.rgba, indices, palette: table }
    pendingDelay = Math.max(0, Number(item.delay) || 0)
  }

  if (pending) writeFrame(pending, pendingDelay)
  gif.finish()
  return {
    bytes: Buffer.from(gif.bytes()),
    width,
    height,
    frameCount,
    durationMs,
    paletteSize: 256,
  }
}

/**
 * Independent structural GIF inspection (does not use the encoder state).
 * @param {Buffer} buffer
 */
export function inspectGif(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 13) throw new Error('inspectGif: file too small')
  const signature = buffer.toString('ascii', 0, 6)
  if (signature !== 'GIF87a' && signature !== 'GIF89a') throw new Error(`inspectGif: bad signature ${signature}`)
  const width = buffer.readUInt16LE(6)
  const height = buffer.readUInt16LE(8)
  const packed = buffer[10]
  let offset = 13
  if (packed & 0x80) offset += 3 * (1 << ((packed & 0x07) + 1))
  let frames = 0
  let durationMs = 0
  let loop = null
  let pendingDelay = 0
  const skipSubBlocks = () => {
    for (;;) {
      const size = buffer[offset]
      offset += 1
      if (size === 0) return
      offset += size
      if (offset > buffer.length) throw new Error('inspectGif: truncated sub-block')
    }
  }
  while (offset < buffer.length) {
    const marker = buffer[offset]
    offset += 1
    if (marker === 0x3b) break
    if (marker === 0x21) {
      const label = buffer[offset]
      offset += 1
      if (label === 0xf9) {
        const size = buffer[offset]
        offset += 1
        if (size !== 4) throw new Error('inspectGif: unexpected GCE size')
        pendingDelay = buffer.readUInt16LE(offset + 1) * 10
        offset += size
        offset += 1 // block terminator
      } else if (label === 0xff) {
        const size = buffer[offset]
        offset += 1
        const appId = buffer.toString('ascii', offset, offset + Math.min(size, 11))
        offset += size
        if (appId.startsWith('NETSCAPE')) {
          const sub = buffer[offset]
          if (sub === 3) loop = buffer.readUInt16LE(offset + 2)
        }
        skipSubBlocks()
      } else {
        skipSubBlocks()
      }
      continue
    }
    if (marker === 0x2c) {
      const imagePacked = buffer[offset + 8]
      offset += 9
      if (imagePacked & 0x80) offset += 3 * (1 << ((imagePacked & 0x07) + 1))
      offset += 1 // LZW minimum code size
      skipSubBlocks()
      frames += 1
      durationMs += pendingDelay
      pendingDelay = 0
      continue
    }
    throw new Error(`inspectGif: unexpected block marker 0x${marker.toString(16)} at ${offset - 1}`)
  }
  return { width, height, frames, durationMs, loop, bytes: buffer.length }
}
