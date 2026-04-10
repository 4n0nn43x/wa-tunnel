import net from 'node:net'
import { randomUUID } from 'node:crypto'
import yargs from 'yargs'
import { hideBin } from 'yargs/helpers'

import { logger } from './utils/logger.js'
import { startSock } from './wasocket.js'

const argv = await yargs(hideBin(process.argv))
  .command(
    '$0 <local-port> <server-wa-num>',
    'Start a wa-tunnel client listening on <local-port>',
    (y) => {
      y.positional('local-port', {
        demandOption: true,
        describe: 'Local TCP port to listen on',
        type: 'number',
      })
        .positional('server-wa-num', {
          demandOption: true,
          describe: 'Server WhatsApp number (e.g. 22961234567)',
          type: 'string',
        })
        .option('phone-number', {
          describe: 'Your WhatsApp number in E.164 format for pairing code auth',
          type: 'string',
        })
        .option('disable-files', {
          describe: 'Disable WhatsApp file messages',
          default: false,
          type: 'boolean',
        })
        .version(false)
    },
  )
  .parse()

const localPort = argv.localPort as number
const disableFiles = argv.disableFiles as boolean
const phoneNumber = argv.phoneNumber as string | undefined
const remoteJid = `${argv.serverWaNum}@s.whatsapp.net`

// UUID-based socket map — avoids port reuse collisions
const sockets = new Map<string, net.Socket>()

const waSock = await startSock(
  {
    authFolder: 'clientauth',
    phoneNumber,
    remoteNums: [remoteJid],
    disableFiles,
  },
  (_senderJid, socketId, data) => {
    const sock = sockets.get(socketId)
    if (sock) {
      sock.write(data)
    } else {
      logger(`Socket already dead -> ${socketId}`, 'ERROR')
    }
  },
)

const server = net.createServer((sock) => {
  const socketId = randomUUID()
  sockets.set(socketId, sock)

  logger(`Connected [${socketId}] from ${sock.remoteAddress}:${sock.remotePort}`)
  logger(`Active sockets: ${sockets.size}`)

  sock.on('data', async (data) => {
    sock.pause()
    await waSock.sendData(data, socketId, remoteJid)
    sock.resume()
  })

  sock.on('close', () => {
    sockets.delete(socketId)
    logger(`Closed [${socketId}]`)
  })

  sock.on('error', (err) => {
    logger(`Error [${socketId}]: ${err.message}`, 'ERROR')
    sock.end()
    sockets.delete(socketId)
  })
})

server.listen(localPort, 'localhost', () => {
  logger(`wa-tunnel client listening on port ${localPort}`)
})
