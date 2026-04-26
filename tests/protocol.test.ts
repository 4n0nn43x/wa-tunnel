import { describe, it, expect, vi } from 'vitest'
import {
  processMessage,
  makeReassemblyState,
  makeOutgoingState,
  sendData,
  type WireMessage,
  type TunnelCallback,
} from '../src/protocol.js'
import { encodeBase64 } from '../src/utils/buffer-utils.js'

const JID = 'server@s.whatsapp.net'
const SOCK = 'sock-1'

function makeMsg(overrides: Partial<WireMessage>): WireMessage {
  return {
    statusCode: 'f',
    socksMessageNumber: 1,
    socketNumber: SOCK,
    dataPayload: encodeBase64(Buffer.from('hello')),
    ...overrides,
  }
}

describe('processMessage — FULL text message', () => {
  it('calls callback with decoded payload', () => {
    const state = makeReassemblyState()
    const cb: TunnelCallback = vi.fn()
    const payload = Buffer.from('test data')

    processMessage(makeMsg({ dataPayload: encodeBase64(payload) }), state, JID, cb)

    expect(cb).toHaveBeenCalledOnce()
    const [, , data] = (cb as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(Buffer.from(data)).toEqual(payload)
  })
})

describe('processMessage — CACHE + END (multi-part)', () => {
  it('accumulates CACHE chunks then delivers on END — no overwrite', () => {
    const state = makeReassemblyState()
    const cb: TunnelCallback = vi.fn()

    const part1 = 'AAAA'
    const part2 = 'BBBB'
    const fullPayload = encodeBase64(Buffer.from('test'))

    // Two CACHE messages with same socket number must be appended, not overwritten
    processMessage(makeMsg({ statusCode: 'c', socksMessageNumber: 1, dataPayload: part1 }), state, JID, cb)
    processMessage(makeMsg({ statusCode: 'c', socksMessageNumber: 2, dataPayload: part2 }), state, JID, cb)

    // Buffer should be accumulated, not overwritten
    const key = `${JID}:${SOCK}`
    expect(state.chunkBuffer.get(key)).toBe(part1 + part2)
    expect(cb).not.toHaveBeenCalled()

    // END delivers the full message
    const combined = part1 + part2
    processMessage(
      makeMsg({ statusCode: 'e', socksMessageNumber: 3, dataPayload: '' }),
      state,
      JID,
      cb,
    )

    expect(cb).toHaveBeenCalled()
    // Buffer is cleared
    expect(state.chunkBuffer.has(key)).toBe(false)
  })
})

describe('processMessage — lastSeq tracking', () => {
  it('updates lastSeq after processing', () => {
    const state = makeReassemblyState()
    const cb: TunnelCallback = vi.fn()

    processMessage(makeMsg({ socksMessageNumber: 5 }), state, JID, cb)
    expect(state.lastSeq.get(`${JID}:${SOCK}`)).toBe(5)
  })
})

describe('sendData', () => {
  it('sends a FULL message for small payloads', async () => {
    const state = makeOutgoingState()
    const sentMessages: unknown[] = []
    const mockSock = {
      sendMessage: vi.fn(async (_jid: string, content: unknown) => {
        sentMessages.push(content)
      }),
      presenceSubscribe: vi.fn(async () => {}),
    }

    await sendData(mockSock, Buffer.from('hello'), SOCK, JID, false, state)

    expect(sentMessages).toHaveLength(1)
    const msg = sentMessages[0] as { text: string }
    expect(msg.text).toMatch(/^f-/)
  })

  it('sends CACHE+END messages for payloads split across chunks', async () => {
    const state = makeOutgoingState()
    const sentMessages: unknown[] = []
    const mockSock = {
      sendMessage: vi.fn(async (_jid: string, content: unknown) => {
        sentMessages.push(content)
      }),
      presenceSubscribe: vi.fn(async () => {}),
    }

    // 50 000 chars base64-encoded will exceed CHUNKSIZE=20000, producing 3 text chunks
    const bigData = Buffer.alloc(37_500, 'x') // base64 = 50 000 chars

    await sendData(mockSock, bigData, SOCK, JID, true /* disableFiles */, state)

    expect(sentMessages.length).toBeGreaterThanOrEqual(2)
    const texts = (sentMessages as { text: string }[]).map((m) => m.text)
    // First chunk(s) should be CACHE, last should be END
    expect(texts[0]).toMatch(/^c-/)
    expect(texts[texts.length - 1]).toMatch(/^e-/)
  })
})
