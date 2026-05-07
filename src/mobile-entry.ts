// Entry point for nodejs-mobile-react-native
// Communicates with React Native via rn-bridge EventEmitter
// eslint-disable-next-line @typescript-eslint/no-require-imports
const rnBridge = require('rn-bridge')

import net from 'node:net'
import { randomUUID } from 'node:crypto'
import { startSock, type WASockHandle } from './wasocket.js'
import { handleSocks5 } from './socks5.js'
import { logger } from './utils/logger.js'

const SOCKS5_PORT = 1080

let tunnelHandle: WASockHandle | null = null
let proxyServer: net.Server | null = null
const activeSockets = new Map<string, net.Socket>()

interface StartConfig {
  serverWaNum: string
  phoneNumber?: string
}

function stopAll(): void {
  tunnelHandle?.close()
  tunnelHandle = null
  proxyServer?.close()
  proxyServer = null
  for (const sock of activeSockets.values()) sock.destroy()
  activeSockets.clear()
}

rnBridge.channel.on('start', async (config: StartConfig) => {
  try {
    stopAll()

    const remoteJid = `${config.serverWaNum}@s.whatsapp.net`
    const authFolder = `${rnBridge.app.datadir()}/clientauth`

    tunnelHandle = await startSock(
      {
        authFolder,
        phoneNumber: config.phoneNumber,
        remoteNums: [remoteJid],
        onPairingCode: (code) => rnBridge.channel.post('pairing-code', code),
      },
      (_senderJid, socketId, data) => {
        activeSockets.get(socketId)?.write(data)
      },
    )

    // SOCKS5 proxy on 127.0.0.1:1080 — tun2socks points here.
    // After the local SOCKS5 handshake, we prepend "HOST:PORT\n" to the
    // first payload chunk so the server side knows where to CONNECT.
    proxyServer = net.createServer((sock) => {
      handleSocks5(sock, ({ destHost, destPort, socket }) => {
        const socketId = randomUUID()
        activeSockets.set(socketId, socket)

        const destHeader = Buffer.from(`${destHost}:${destPort}\n`)
        let headerSent = false

        socket.on('data', async (chunk: Buffer) => {
          socket.pause()
          let payload: Buffer
          if (!headerSent) {
            headerSent = true
            payload = Buffer.concat([destHeader, chunk])
          } else {
            payload = chunk
          }
          await tunnelHandle!.sendData(payload, socketId, remoteJid)
          socket.resume()
        })

        socket.on('close', () => activeSockets.delete(socketId))
        socket.on('error', () => { socket.destroy(); activeSockets.delete(socketId) })

        logger(`SOCKS5 [${socketId}] → ${destHost}:${destPort}`)
      })
    })

    proxyServer.listen(SOCKS5_PORT, '127.0.0.1', () => {
      logger(`SOCKS5 proxy on 127.0.0.1:${SOCKS5_PORT}`)
      rnBridge.channel.post('status', { connected: true })
    })

    proxyServer.on('error', (err) => {
      logger(`Proxy error: ${err.message}`, 'ERROR')
      rnBridge.channel.post('error', { message: err.message })
    })
  } catch (err: unknown) {
    rnBridge.channel.post('error', { message: String(err) })
  }
})

rnBridge.channel.on('stop', () => {
  stopAll()
  rnBridge.channel.post('status', { connected: false })
  logger('wa-tunnel stopped')
})

// nodejs-mobile background pause hook — release the lock immediately so the
// Android system doesn't kill the background thread.
rnBridge.channel.on('pause', (pauseLock: { release: () => void }) => {
  pauseLock.release()
})
