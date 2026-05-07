import P from 'pino'
import makeWASocket, {
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  DisconnectReason,
  downloadMediaMessage,
} from 'baileys'
import type { WASocket, BaileysEventMap } from 'baileys'
import { Boom } from '@hapi/boom'

import { logger } from './utils/logger.js'
import {
  makeReassemblyState,
  makeOutgoingState,
  processMessage,
  bufferMessage,
  sendData as protocolSendData,
  type TunnelCallback,
  type WireMessage,
  type ReassemblyState,
  type OutgoingState,
} from './protocol.js'
import { RECONNECT_BASE_DELAY_MS, RECONNECT_MAX_DELAY_MS } from './constants.js'

// Suppress noisy libsignal session logs from Baileys internals
const origConsoleInfo = console.info
const origConsoleWarn = console.warn
console.info = (...args: unknown[]) => {
  if (typeof args[0] === 'string' && args[0].startsWith('Closing session')) return
  origConsoleInfo.apply(console, args)
}
console.warn = (...args: unknown[]) => {
  if (typeof args[0] === 'string' && args[0].startsWith('Closing session')) return
  origConsoleWarn.apply(console, args)
}

export interface StartSockOptions {
  authFolder: string
  phoneNumber?: string
  remoteNums?: string[]
  disableFiles?: boolean
  onPairingCode?: (code: string) => void
}

export interface WASockHandle {
  sendData: (data: Buffer, socketId: string, remoteJid: string) => Promise<void>
  close: () => void
}

export async function startSock(
  options: StartSockOptions,
  callback: TunnelCallback,
): Promise<WASockHandle> {
  const { state: authState, saveCreds } = await useMultiFileAuthState(options.authFolder)
  const { version } = await fetchLatestBaileysVersion()
  logger(`Using WA version: ${version.join('.')}`)

  const reassembly: ReassemblyState = makeReassemblyState()
  const outgoing: OutgoingState = makeOutgoingState()

  let sock: WASocket
  let reconnectAttempts = 0
  let closed = false

  const connect = (): void => {
    sock = makeWASocket({
      version,
      logger: P({ level: 'silent' }),
      printQRInTerminal: !options.phoneNumber,
      auth: authState,
    })

    // Pairing code auth — no QR scan needed when phone number is provided
    if (!sock.authState.creds.registered && options.phoneNumber) {
      sock
        .requestPairingCode(options.phoneNumber)
        .then((code) => {
          logger(`Pairing code: ${code}`)
          options.onPairingCode?.(code)
        })
        .catch((err: unknown) => logger(`Pairing code error: ${String(err)}`, 'ERROR'))
    }

    sock.ev.process(async (events: Partial<BaileysEventMap>) => {
      if (events['creds.update']) {
        await saveCreds()
      }

      if (events['connection.update']) {
        const { connection, lastDisconnect } = events['connection.update']

        if (connection === 'open') {
          reconnectAttempts = 0
          logger('Connection opened')
        }

        if (connection === 'close') {
          const statusCode = (lastDisconnect?.error as Boom)?.output?.statusCode
          if (statusCode === DisconnectReason.loggedOut) {
            logger('Logged out — not reconnecting', 'ERROR')
            return
          }

          if (closed) return

          // Exponential backoff — avoids WhatsApp ban from rapid reconnects
          const delay = Math.min(
            RECONNECT_BASE_DELAY_MS * Math.pow(2, reconnectAttempts),
            RECONNECT_MAX_DELAY_MS,
          )
          reconnectAttempts++
          logger(`Reconnecting in ${delay}ms (attempt ${reconnectAttempts})`)
          setTimeout(connect, delay)
        }
      }

      if (events['messages.upsert']) {
        const { messages, type } = events['messages.upsert']
        if (type !== 'notify') return

        for (const msg of messages) {
          if (msg.key.fromMe) continue

          const senderJid = msg.key.remoteJid
          if (!senderJid) continue

          if (options.remoteNums && options.remoteNums.length > 0) {
            if (!options.remoteNums.includes(senderJid)) continue
          }

          if (!msg.message) continue

          await sock.readMessages([msg.key])

          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const msgContent = msg.message as any
          let wireMsg: WireMessage | null = null

          if (msgContent.documentMessage) {
            const downloaded = await downloadMediaMessage(
              msg as Parameters<typeof downloadMediaMessage>[0],
              'buffer',
              {},
            )
            const fileName: string = msgContent.documentMessage?.fileName ?? ''
            const parts = fileName.split('-')
            if (parts.length >= 3) {
              wireMsg = {
                statusCode: parts[0],
                socksMessageNumber: parseInt(parts[1], 10),
                socketNumber: parts[2],
                dataPayload: downloaded as Buffer,
              }
            }
          } else {
            const text: string =
              msgContent.extendedTextMessage?.text ?? msgContent.conversation ?? ''

            const dashIdx1 = text.indexOf('-')
            const dashIdx2 = text.indexOf('-', dashIdx1 + 1)
            const dashIdx3 = text.indexOf('-', dashIdx2 + 1)

            if (dashIdx3 !== -1) {
              wireMsg = {
                statusCode: text.slice(0, dashIdx1),
                socksMessageNumber: parseInt(text.slice(dashIdx1 + 1, dashIdx2), 10),
                socketNumber: text.slice(dashIdx2 + 1, dashIdx3),
                dataPayload: text.slice(dashIdx3 + 1),
              }
            }
          }

          if (!wireMsg) continue

          const key = `${senderJid}:${wireMsg.socketNumber}`
          const lastSeq = reassembly.lastSeq.get(key) ?? null

          const isOutOfOrder =
            (lastSeq !== null && wireMsg.socksMessageNumber > lastSeq + 1) ||
            (lastSeq === null && wireMsg.socksMessageNumber !== 1)

          if (isOutOfOrder) {
            logger(`Out-of-order [seq=${wireMsg.socksMessageNumber}] -> ${wireMsg.socketNumber}`)
            bufferMessage(wireMsg, reassembly, senderJid)
          } else {
            processMessage(wireMsg, reassembly, senderJid, callback)
          }
        }
      }
    })
  }

  connect()

  return {
    sendData: (data: Buffer, socketId: string, remoteJid: string) =>
      protocolSendData(
        {
          sendMessage: sock.sendMessage.bind(sock),
          presenceSubscribe: sock.presenceSubscribe.bind(sock),
        },
        data,
        socketId,
        remoteJid,
        options.disableFiles ?? false,
        outgoing,
      ),
    close: () => {
      closed = true
      sock?.end(undefined)
    },
  }
}
