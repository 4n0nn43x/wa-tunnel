import { brotliCompressSync, brotliDecompressSync } from 'node:zlib'
import { CHUNKSIZE, DELIMITER, STATUS_CODES, type StatusCode } from './constants.js'
import { encodeBase64, decodeBase64, chunkString, splitBuffer } from './utils/buffer-utils.js'
import { logger } from './utils/logger.js'

export interface WireMessage {
  statusCode: StatusCode | string
  socksMessageNumber: number
  socketNumber: string
  dataPayload: string | Buffer
}

export interface ReassemblyState {
  chunkBuffer: Map<string, string>
  lastSeq: Map<string, number>
  outOfOrderQueue: Map<string, WireMessage[]>
}

export interface OutgoingState {
  seqCounter: Map<string, number>
}

export type TunnelCallback = (senderJid: string, socketNumber: string, data: Buffer) => void

// Minimal interface so protocol.ts stays independent of Baileys (testable with mocks)
export interface SendableSocket {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sendMessage: (jid: string, content: any) => Promise<unknown>
  presenceSubscribe: (jid: string) => Promise<unknown>
}

export function makeReassemblyState(): ReassemblyState {
  return {
    chunkBuffer: new Map(),
    lastSeq: new Map(),
    outOfOrderQueue: new Map(),
  }
}

export function makeOutgoingState(): OutgoingState {
  return { seqCounter: new Map() }
}

function compositeKey(senderJid: string, socketNumber: string): string {
  return `${senderJid}:${socketNumber}`
}

export async function sendData(
  waSock: SendableSocket,
  data: Buffer,
  socketNumber: string,
  remoteJid: string,
  disableFiles: boolean,
  state: OutgoingState,
): Promise<void> {
  const counter = state.seqCounter.get(socketNumber) ?? 0
  const compressedData = encodeBase64(data)

  await waSock.presenceSubscribe(remoteJid)

  if (compressedData.length > CHUNKSIZE && !disableFiles) {
    const seq = counter + 1
    state.seqCounter.set(socketNumber, seq)
    logger(`TX [file seq=${seq} ${compressedData.length}B] -> ${socketNumber}`)
    await waSock.sendMessage(remoteJid, {
      document: brotliCompressSync(data),
      mimetype: 'application/octet-stream',
      fileName: `f-${seq}-${socketNumber}`,
    })
    return
  }

  const chunks = chunkString(compressedData, CHUNKSIZE)
  let currentCounter = counter

  for (const [index, chunk] of chunks.entries()) {
    let statusCode: StatusCode
    if (chunks.length > 1 && index < chunks.length - 1) {
      statusCode = STATUS_CODES.CACHE
    } else if (chunks.length > 1) {
      statusCode = STATUS_CODES.END
    } else {
      statusCode = STATUS_CODES.FULL
    }

    currentCounter += 1
    state.seqCounter.set(socketNumber, currentCounter)

    logger(`TX [${index + 1}/${chunks.length} seq=${currentCounter}] -> ${socketNumber}`)
    await waSock.sendMessage(remoteJid, {
      text: `${statusCode}-${currentCounter}-${socketNumber}-${chunk}`,
    })
  }

  await new Promise((r) => setTimeout(r, 200))
}

export function processMessage(
  message: WireMessage,
  state: ReassemblyState,
  senderJid: string,
  callback: TunnelCallback,
): void {
  const { statusCode, dataPayload, socketNumber, socksMessageNumber } = message
  const key = compositeKey(senderJid, socketNumber)

  logger(`RX [seq=${socksMessageNumber}] -> ${socketNumber}`)

  if (statusCode === STATUS_CODES.CACHE) {
    // Accumulate partial chunks — fix: use else branch to avoid overwrite
    if (state.chunkBuffer.has(key)) {
      state.chunkBuffer.set(key, state.chunkBuffer.get(key)! + (dataPayload as string))
    } else {
      state.chunkBuffer.set(key, dataPayload as string)
    }
  } else {
    let decryptedData: Buffer
    let multi: boolean

    if (statusCode === STATUS_CODES.END) {
      const accumulated = (state.chunkBuffer.get(key) ?? '') + (dataPayload as string)
      decryptedData = decodeBase64(accumulated)
      state.chunkBuffer.delete(key)
      multi = true
    } else {
      // FULL — either file (Buffer) or single text message
      if (Buffer.isBuffer(dataPayload)) {
        decryptedData = brotliDecompressSync(dataPayload)
        multi = false
      } else {
        decryptedData = decodeBase64(dataPayload)
        multi = true
      }
    }

    const messages = splitBuffer(decryptedData, DELIMITER, multi)
    for (const chunk of messages) {
      callback(senderJid, socketNumber, chunk)
    }
  }

  state.lastSeq.set(key, socksMessageNumber)

  // Drain any queued out-of-order messages
  const queue = state.outOfOrderQueue.get(key)
  if (queue && queue.length > 0) {
    queue.sort((a, b) => a.socksMessageNumber - b.socksMessageNumber)
    const expectedNext = state.lastSeq.get(key)! + 1
    if (queue[0].socksMessageNumber === expectedNext) {
      const nextMsg = queue.shift()!
      processMessage(nextMsg, state, senderJid, callback)
    }
  }
}

export function bufferMessage(
  message: WireMessage,
  state: ReassemblyState,
  senderJid: string,
): void {
  const key = compositeKey(senderJid, message.socketNumber)
  if (!state.outOfOrderQueue.has(key)) {
    state.outOfOrderQueue.set(key, [])
  }
  state.outOfOrderQueue.get(key)!.push(message)
}
