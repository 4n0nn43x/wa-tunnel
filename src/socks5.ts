import net from 'node:net'
import { logger } from './utils/logger.js'

// SOCKS5 protocol constants
const SOCKS_VERSION = 0x05
const AUTH_NONE = 0x00
const CMD_CONNECT = 0x01
const ATYP_IPV4 = 0x01
const ATYP_DOMAIN = 0x03
const ATYP_IPV6 = 0x04
const REP_SUCCESS = 0x00
const REP_FAILURE = 0x01

export interface Socks5Connection {
  destHost: string
  destPort: number
  socket: net.Socket
}

type Socks5Callback = (conn: Socks5Connection) => void

/**
 * Wrap a raw TCP socket with SOCKS5 handshake logic.
 * Once the CONNECT negotiation completes, calls cb with the
 * resolved destination and the unwrapped socket ready for data.
 */
export function handleSocks5(socket: net.Socket, cb: Socks5Callback): void {
  let step: 'auth' | 'request' = 'auth'
  let buf = Buffer.alloc(0)

  const onData = (chunk: Buffer): void => {
    buf = Buffer.concat([buf, chunk])

    if (step === 'auth') {
      // Wait for full greeting: VER(1) + NMETHODS(1) + METHODS(NMETHODS)
      if (buf.length < 2) return
      const nmethods = buf[1]
      if (buf.length < 2 + nmethods) return

      if (buf[0] !== SOCKS_VERSION) {
        socket.destroy()
        return
      }

      // Reply: no auth required
      socket.write(Buffer.from([SOCKS_VERSION, AUTH_NONE]))
      buf = buf.subarray(2 + nmethods)
      step = 'request'
      // Fall through: buf may already contain the CONNECT request
    }

    if (step === 'request') {
      // Wait for VER(1) + CMD(1) + RSV(1) + ATYP(1) + addr + PORT(2)
      if (buf.length < 4) return

      const atyp = buf[3]
      let addrEnd: number
      let destHost: string

      if (atyp === ATYP_IPV4) {
        addrEnd = 4 + 4
        if (buf.length < addrEnd + 2) return
        destHost = `${buf[4]}.${buf[5]}.${buf[6]}.${buf[7]}`
      } else if (atyp === ATYP_DOMAIN) {
        if (buf.length < 5) return
        const len = buf[4]
        addrEnd = 5 + len
        if (buf.length < addrEnd + 2) return
        destHost = buf.subarray(5, addrEnd).toString()
      } else if (atyp === ATYP_IPV6) {
        addrEnd = 4 + 16
        if (buf.length < addrEnd + 2) return
        const parts: string[] = []
        for (let i = 0; i < 16; i += 2) {
          parts.push(buf.subarray(4 + i, 4 + i + 2).toString('hex'))
        }
        destHost = parts.join(':')
      } else {
        // Unsupported address type
        socket.write(Buffer.from([SOCKS_VERSION, REP_FAILURE, 0x00, ATYP_IPV4, 0, 0, 0, 0, 0, 0]))
        socket.destroy()
        return
      }

      if (buf[1] !== CMD_CONNECT) {
        socket.write(Buffer.from([SOCKS_VERSION, 0x07, 0x00, ATYP_IPV4, 0, 0, 0, 0, 0, 0]))
        socket.destroy()
        return
      }

      const destPort = buf.readUInt16BE(addrEnd)
      logger(`SOCKS5 CONNECT → ${destHost}:${destPort}`)

      // Send success reply
      socket.write(Buffer.from([SOCKS_VERSION, REP_SUCCESS, 0x00, ATYP_IPV4, 0, 0, 0, 0, 0, 0]))

      // Remove SOCKS5 handler before handing off the raw socket
      socket.off('data', onData)

      // Any remaining bytes after the CONNECT request are application payload
      const leftover = buf.subarray(addrEnd + 2)

      cb({ destHost, destPort, socket })

      if (leftover.length > 0) {
        socket.emit('data', leftover)
      }
    }
  }

  socket.on('data', onData)
  socket.on('error', (err) => logger(`SOCKS5 error: ${err.message}`, 'ERROR'))
}
