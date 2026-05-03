import net from 'node:net'
import yargs from 'yargs'
import { hideBin } from 'yargs/helpers'

import { logger } from './utils/logger.js'
import { startSock } from './wasocket.js'
import { DELIMITER } from './constants.js'

const argv = await yargs(hideBin(process.argv))
  .command(
    '$0 <proxy-host> <proxy-port> [client-wa-nums]',
    'Start a wa-tunnel server',
    (y) => {
      y.positional('proxy-host', {
        demandOption: true,
        describe: 'Upstream proxy host',
        type: 'string',
      })
        .positional('proxy-port', {
          demandOption: true,
          describe: 'Upstream proxy port',
          type: 'number',
        })
        .positional('client-wa-nums', {
          describe: 'Comma-separated client WhatsApp numbers (e.g. 22961234567,33612345678). Omit to accept all.',
          type: 'string',
        })
        .option('phone-number', {
          describe: 'Server WhatsApp number in E.164 format for pairing code auth',
          type: 'string',
        })
        .option('disable-files', {
          describe: 'Disable WhatsApp file messages',
          default: false,
          type: 'boolean',
        })
        .option('transparent', {
          describe: 'Extract HOST:PORT from first chunk instead of using a fixed proxy (for mobile tun2socks clients)',
          default: false,
          type: 'boolean',
        })
        .version(false)
    },
  )
  .parse()

const proxyHost = argv.proxyHost as string
const proxyPort = argv.proxyPort as number
const disableFiles = argv.disableFiles as boolean
const transparent = argv.transparent as boolean
const phoneNumber = argv.phoneNumber as string | undefined

// In transparent mode, pending dest headers for new sockets not yet connected
const pendingDest = new Map<string, Map<string, { host: string; port: number }>>()

const remoteNums = argv.clientWaNums
  ? (argv.clientWaNums as string).split(',').map((n) => `${n.trim()}@s.whatsapp.net`)
  : []

// Two-level Maps: senderJid → socketNumber → value
const sockets = new Map<string, Map<string, net.Socket>>()
const cacheTimers = new Map<string, Map<string, NodeJS.Timeout>>()
const cacheRequests = new Map<string, Map<string, Buffer>>()

function getOrCreate<V>(map: Map<string, Map<string, V>>, jid: string): Map<string, V> {
  if (!map.has(jid)) map.set(jid, new Map())
  return map.get(jid)!
}

function cleanupSocket(senderJid: string, socketNumber: string): void {
  getOrCreate(sockets, senderJid).delete(socketNumber)
  const timer = getOrCreate(cacheTimers, senderJid).get(socketNumber)
  if (timer) clearTimeout(timer)
  getOrCreate(cacheTimers, senderJid).delete(socketNumber)
  getOrCreate(cacheRequests, senderJid).delete(socketNumber)
}

const waSock = await startSock(
  {
    authFolder: 'serverauth',
    phoneNumber,
    remoteNums,
    disableFiles,
  },
  (senderJid, socketNumber, decryptedData) => {
    const jidSockets = getOrCreate(sockets, senderJid)

    if (!jidSockets.has(socketNumber)) {
      logger(`New connection [${senderJid}] -> ${socketNumber}`)
      const client = new net.Socket()

      let connectHost = proxyHost
      let connectPort = proxyPort
      let firstPayload = decryptedData

      // Transparent mode: first chunk carries "HOST:PORT\n" prefix
      if (transparent) {
        const nlIdx = decryptedData.indexOf('\n')
        if (nlIdx !== -1) {
          const header = decryptedData.subarray(0, nlIdx).toString()
          const lastColon = header.lastIndexOf(':')
          connectHost = header.slice(0, lastColon)
          connectPort = parseInt(header.slice(lastColon + 1), 10)
          firstPayload = decryptedData.subarray(nlIdx + 1)
        }
      }

      client.connect(connectPort, connectHost, () => {
        logger(`Started [${senderJid}] -> ${socketNumber} => ${connectHost}:${connectPort}`)
        if (firstPayload.length > 0) client.write(firstPayload)
      })

      client.on('data', (data) => {
        logger(`Receiving [${data.length}B] [${senderJid}] -> ${socketNumber}`)

        const jidTimers = getOrCreate(cacheTimers, senderJid)
        const jidCache = getOrCreate(cacheRequests, senderJid)

        const existing = jidTimers.get(socketNumber)
        if (existing) clearTimeout(existing)

        const cached = jidCache.get(socketNumber)
        jidCache.set(
          socketNumber,
          cached ? Buffer.concat([cached, Buffer.from(DELIMITER), data]) : data,
        )

        jidTimers.set(
          socketNumber,
          setTimeout(async () => {
            const payload = jidCache.get(socketNumber)
            if (!payload) return
            jidCache.delete(socketNumber)
            await waSock.sendData(payload, socketNumber, senderJid)
          }, 300),
        )
      })

      client.on('end', () => {
        logger(`Closed [${senderJid}] -> ${socketNumber}`)
        cleanupSocket(senderJid, socketNumber)
      })

      client.on('error', (err) => {
        logger(`Error [${senderJid}] -> ${socketNumber}: ${err.message}`, 'ERROR')
        cleanupSocket(senderJid, socketNumber)
      })

      jidSockets.set(socketNumber, client)
    } else {
      jidSockets.get(socketNumber)!.write(decryptedData)
    }
  },
)

if (transparent) {
  logger('wa-tunnel server started — transparent mode (dest from first chunk)')
} else {
  logger(`wa-tunnel server started — proxy: ${proxyHost}:${proxyPort}`)
}
