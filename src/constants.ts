export const LOGGER_TYPES = {
  INFO: 'INFO',
  ERROR: 'ERROR',
} as const

export type LoggerType = (typeof LOGGER_TYPES)[keyof typeof LOGGER_TYPES]

export const STATUS_CODES = {
  END: 'e',
  FULL: 'f',
  CACHE: 'c',
} as const

export type StatusCode = (typeof STATUS_CODES)[keyof typeof STATUS_CODES]

export const CHUNKSIZE = 20_000
export const DELIMITER = new Uint8Array([255, 255, 255, 255, 255])
export const RECONNECT_BASE_DELAY_MS = 1_000
export const RECONNECT_MAX_DELAY_MS = 60_000
