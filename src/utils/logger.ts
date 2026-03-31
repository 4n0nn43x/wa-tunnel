import pino from 'pino'
import pretty from 'pino-pretty'

const stream = pretty({ colorize: true })
const pinoLogger = pino({ level: 'info' }, stream)

export function logger(message: unknown, type: 'INFO' | 'ERROR' = 'INFO'): void {
  if (type === 'ERROR') {
    pinoLogger.error(message)
  } else {
    pinoLogger.info(message)
  }
}
