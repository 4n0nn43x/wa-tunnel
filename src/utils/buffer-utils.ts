export function encodeBase64(buf: Buffer): string {
  return buf.toString('base64')
}

export function decodeBase64(str: string): Buffer {
  return Buffer.from(str, 'base64')
}

export function chunkString(str: string, len: number): string[] {
  const chunks: string[] = []
  for (let i = 0; i < str.length; i += len) {
    chunks.push(str.slice(i, i + len))
  }
  return chunks
}

// Iterative implementation — avoids stack overflow on large buffers (was recursive before)
export function indexOfMulti(
  buffer: Buffer | Uint8Array,
  needle: Uint8Array,
  fromIndex = 0,
): number {
  const bufLen = buffer.length
  const needleLen = needle.length
  if (needleLen === 0) return fromIndex

  outer: for (let i = fromIndex; i <= bufLen - needleLen; i++) {
    if (buffer[i] !== needle[0]) continue
    for (let j = 1; j < needleLen; j++) {
      if (buffer[i + j] !== needle[j]) continue outer
    }
    return i
  }
  return -1
}

export function splitBuffer(
  buffer: Buffer | Uint8Array,
  delimiter: Uint8Array,
  multi: boolean,
): Buffer[] {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer)

  if (!multi) {
    const idx = buf.indexOf(delimiter[0])
    if (idx === -1) return [buf]
    return [buf.subarray(0, idx), buf.subarray(idx + delimiter.length)]
  }

  const results: Buffer[] = []
  let start = 0
  let idx: number

  while ((idx = indexOfMulti(buf, delimiter, start)) !== -1) {
    if (idx > start) results.push(buf.subarray(start, idx))
    start = idx + delimiter.length
  }
  if (start < buf.length) results.push(buf.subarray(start))

  return results
}
