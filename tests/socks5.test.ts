import { describe, it, expect, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { handleSocks5 } from '../src/socks5.js'
import type net from 'node:net'

function makeFakeSocket(chunks: Buffer[]): net.Socket {
  const emitter = new EventEmitter() as unknown as net.Socket
  ;(emitter as unknown as { write: ReturnType<typeof vi.fn> }).write = vi.fn()
  ;(emitter as unknown as { destroy: ReturnType<typeof vi.fn> }).destroy = vi.fn()

  // Emit chunks asynchronously so listeners can be attached first
  setTimeout(() => {
    for (const chunk of chunks) emitter.emit('data', chunk)
  }, 0)

  return emitter
}

describe('handleSocks5', () => {
  it('completes no-auth handshake and CONNECT with IPv4', () =>
    new Promise<void>((resolve) => {
      const greeting = Buffer.from([0x05, 0x01, 0x00])
      const connect = Buffer.from([
        0x05, 0x01, 0x00, 0x01,
        93, 184, 216, 34,  // 93.184.216.34 (example.com)
        0x00, 0x50,         // port 80
      ])

      const sock = makeFakeSocket([greeting, connect])

      handleSocks5(sock, ({ destHost, destPort }) => {
        expect(destHost).toBe('93.184.216.34')
        expect(destPort).toBe(80)
        resolve()
      })
    }))

  it('completes handshake with domain name address type', () =>
    new Promise<void>((resolve) => {
      const host = 'example.com'
      const greeting = Buffer.from([0x05, 0x01, 0x00])
      const connect = Buffer.concat([
        Buffer.from([0x05, 0x01, 0x00, 0x03, host.length]),
        Buffer.from(host),
        Buffer.from([0x01, 0xbb]),  // port 443
      ])

      const sock = makeFakeSocket([greeting, connect])

      handleSocks5(sock, ({ destHost, destPort }) => {
        expect(destHost).toBe('example.com')
        expect(destPort).toBe(443)
        resolve()
      })
    }))

  it('rejects unsupported SOCKS version', () =>
    new Promise<void>((resolve) => {
      const badGreeting = Buffer.from([0x04, 0x01, 0x00])  // SOCKS4
      const sock = makeFakeSocket([badGreeting])

      handleSocks5(sock, () => {
        throw new Error('callback should not be called')
      })

      setTimeout(() => {
        const { destroy } = sock as unknown as { destroy: ReturnType<typeof vi.fn> }
        expect(destroy).toHaveBeenCalled()
        resolve()
      }, 50)
    }))

  it('emits left-over payload bytes after handshake completes', () =>
    new Promise<void>((resolve) => {
      const host = 'api.example.com'
      const payload = Buffer.from('GET / HTTP/1.1\r\n\r\n')

      // All in one chunk: greeting + CONNECT + application payload
      const allInOne = Buffer.concat([
        Buffer.from([0x05, 0x01, 0x00]),
        Buffer.from([0x05, 0x01, 0x00, 0x03, host.length]),
        Buffer.from(host),
        Buffer.from([0x00, 0x50]),  // port 80
        payload,
      ])

      const sock = makeFakeSocket([allInOne])

      handleSocks5(sock, ({ socket }) => {
        socket.on('data', (chunk: Buffer) => {
          expect(chunk).toEqual(payload)
          resolve()
        })
      })
    }))
})
