import { describe, it, expect } from 'vitest'
import {
  encodeBase64,
  decodeBase64,
  chunkString,
  indexOfMulti,
  splitBuffer,
} from '../src/utils/buffer-utils.js'

describe('encodeBase64 / decodeBase64', () => {
  it('round-trips arbitrary bytes', () => {
    const original = Buffer.from([0, 1, 2, 255, 128, 64])
    expect(decodeBase64(encodeBase64(original))).toEqual(original)
  })
})

describe('chunkString', () => {
  it('splits a string into chunks of given length', () => {
    const chunks = chunkString('ABCDEFGH', 3)
    expect(chunks).toEqual(['ABC', 'DEF', 'GH'])
  })

  it('returns single chunk when string is shorter than len', () => {
    expect(chunkString('AB', 10)).toEqual(['AB'])
  })

  it('handles a 65 000-char string into 20 000-char chunks', () => {
    const str = 'x'.repeat(65_000)
    const chunks = chunkString(str, 20_000)
    expect(chunks).toHaveLength(4)
    expect(chunks[0]).toHaveLength(20_000)
    expect(chunks[3]).toHaveLength(5_000)
  })
})

describe('indexOfMulti', () => {
  const needle = new Uint8Array([255, 255, 255, 255, 255])

  it('finds needle at the beginning', () => {
    const buf = Buffer.from([255, 255, 255, 255, 255, 1, 2])
    expect(indexOfMulti(buf, needle)).toBe(0)
  })

  it('finds needle in the middle', () => {
    const buf = Buffer.from([1, 2, 255, 255, 255, 255, 255, 3])
    expect(indexOfMulti(buf, needle)).toBe(2)
  })

  it('returns -1 when needle is absent', () => {
    const buf = Buffer.from([1, 2, 3, 4])
    expect(indexOfMulti(buf, needle)).toBe(-1)
  })

  it('does not stack overflow on a 500 000-byte buffer', () => {
    const large = Buffer.alloc(500_000, 1)
    expect(indexOfMulti(large, needle)).toBe(-1)
  })

  it('respects fromIndex', () => {
    const buf = Buffer.from([255, 255, 255, 255, 255, 0, 255, 255, 255, 255, 255])
    expect(indexOfMulti(buf, needle, 1)).toBe(6)
  })
})

describe('splitBuffer', () => {
  const delimiter = new Uint8Array([255, 255, 255, 255, 255])

  it('splits on delimiter in multi mode', () => {
    const a = Buffer.from('hello')
    const b = Buffer.from('world')
    const sep = Buffer.from(delimiter)
    const combined = Buffer.concat([a, sep, b])
    const parts = splitBuffer(combined, delimiter, true)
    expect(parts).toHaveLength(2)
    expect(parts[0]).toEqual(a)
    expect(parts[1]).toEqual(b)
  })

  it('returns single item when delimiter absent in multi mode', () => {
    const buf = Buffer.from('nodeli')
    expect(splitBuffer(buf, delimiter, true)).toHaveLength(1)
  })

  it('handles non-multi (indexOf) mode', () => {
    const buf = Buffer.from([1, 2, 255, 3, 4])
    const parts = splitBuffer(buf, new Uint8Array([255]), false)
    expect(parts[0]).toEqual(Buffer.from([1, 2]))
    expect(parts[1]).toEqual(Buffer.from([3, 4]))
  })
})
