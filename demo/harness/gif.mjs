/**
 * Dependency-free (except vendored gifenc) GIF encoding for the demo recorder.
 *
 * Strategy:
 *   - The first frame gets a 256-colour global palette.
 *   - Every later distinct frame only rewrites pixels that changed since the
 *     previous distinct frame; unchanged pixels use transparency (index 255)
 *     with disposal "do not dispose".
 *   - Each changed frame gets its own local 255-colour palette built from just
 *     its changed pixels. This is what keeps text anti-aliasing crisp: a
 *     single global palette would have to cover every scene at once.
 *   - Consecutive identical frames are merged and their delays summed.
 *
 * Frames are stored as PNG buffers from Playwright and decoded one at a time,
 * so a 15 s recording does not need hundreds of megabytes of RGBA in memory.
 */
import { GIFEncoder, quantize, applyPalette } from '../vendor/gifenc.esm.js'

function padPalette(palette, maxColors = 255) {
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
  const pixelCount = width * height
  const gif = GIFEncoder()
  let frameCount = 0
  let durationMs = 0

  const writePending = (pending, delayMs) => {
    const delay = Math.max(50, Math.round(delayMs / 10) * 10)
    gif.writeFrame(pending.indices, width, height, {
      palette: pending.palette,
      delay,
      transparent: pending.transparent,
      transparentIndex: 255,
      dispose: 1,
      ...(pending.first ? { repeat: 0 } : {}),
    })
    frameCount += 1
    durationMs += delay
  }

  let previousRgba = null
  let pending = null
  let pendingDelay = 0

  for (const item of items) {
    const frame = decode(item.png)
    if (frame.width !== width || frame.height !== height) {
      throw new Error('encodeGifFromPngs: all frames must have the same size')
    }
    const rgba = frame.rgba
    if (pending && sameRgba(pending.rgba, rgba)) {
      pendingDelay += Math.max(0, Number(item.delay) || 0)
      continue
    }
    if (pending) {
      writePending(pending, pendingDelay)
      previousRgba = pending.rgba
      pending = null
      pendingDelay = 0
    }

    if (previousRgba === null) {
      // First frame: full frame, 256-colour global palette, no transparency.
      const table = padPalette(quantize(rgba, 256, { format: 'rgb565' }), 256)
      const indices = applyPalette(rgba, table, 'rgb565')
      pending = { rgba, indices, palette: table, transparent: false, first: true }
    } else {
      // Later frame: only changed pixels, local 255-colour palette.
      const changed = []
      for (let p = 0; p < pixelCount; p += 1) {
        const src = p * 4
        if (rgba[src] !== previousRgba[src]
          || rgba[src + 1] !== previousRgba[src + 1]
          || rgba[src + 2] !== previousRgba[src + 2]
          || rgba[src + 3] !== previousRgba[src + 3]) {
          changed.push(p)
        }
      }
      const changedRgba = new Uint8Array(changed.length * 4)
      for (let k = 0; k < changed.length; k += 1) {
        const src = changed[k] * 4
        changedRgba[k * 4] = rgba[src]
        changedRgba[k * 4 + 1] = rgba[src + 1]
        changedRgba[k * 4 + 2] = rgba[src + 2]
        changedRgba[k * 4 + 3] = rgba[src + 3]
      }
      const table = padPalette(quantize(changedRgba, 255, { format: 'rgb565' }))
      const usable = table.slice(0, 255)
      const changedIndices = applyPalette(changedRgba, usable, 'rgb565')
      const indices = new Uint8Array(pixelCount).fill(255)
      for (let k = 0; k < changed.length; k += 1) {
        indices[changed[k]] = changedIndices[k]
      }
      pending = { rgba, indices, palette: table, transparent: true, first: false }
    }
    pendingDelay = Math.max(0, Number(item.delay) || 0)
  }

  if (pending) writePending(pending, pendingDelay)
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
