import { parseConfig } from "./lib/config"
import { createLogger } from "./lib/logger"
import { TokenManager } from "./lib/token"
import { createServer } from "./server"

const main = async (): Promise<void> => {
  const config = parseConfig(process.env)
  const logger = createLogger(config.logLevel)

  const tokenManager = new TokenManager({ config, logger })
  await tokenManager.initialize()

  const app = createServer({ config, tokenManager, logger })
  const server = Bun.serve({
    port: config.port,
    fetch: app.fetch,
    idleTimeout: 255,
  })

  logger.info(`ExcaliburII listening on port ${server.port}`)

  const shutdown = (signal: string) => {
    logger.info(`Received ${signal}, shutting down`)
    tokenManager.stop()
    void server.stop()
  }

  process.once("SIGINT", () => shutdown("SIGINT"))
  process.once("SIGTERM", () => shutdown("SIGTERM"))
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  console.error(`Fatal startup error: ${message}`)
  process.exit(1)
})
