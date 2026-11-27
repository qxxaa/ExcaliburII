import type { LogLevel } from "./config"

export interface Logger {
  debug: (message: string) => void
  info: (message: string) => void
  error: (message: string) => void
}

const LEVEL_RANK: Record<LogLevel, number> = {
  silent: 0,
  error: 1,
  info: 2,
  debug: 3,
}

export const createLogger = (level: LogLevel): Logger => {
  const threshold = LEVEL_RANK[level]
  const stamp = () => new Date().toISOString()

  return {
    debug(message: string) {
      if (threshold >= LEVEL_RANK.debug) {
        console.debug(`[${stamp()}] DEBUG ${message}`)
      }
    },
    info(message: string) {
      if (threshold >= LEVEL_RANK.info) {
        console.info(`[${stamp()}] INFO  ${message}`)
      }
    },
    error(message: string) {
      if (threshold >= LEVEL_RANK.error) {
        console.error(`[${stamp()}] ERROR ${message}`)
      }
    },
  }
}
