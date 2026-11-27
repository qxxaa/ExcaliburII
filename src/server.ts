import { Hono } from "hono"

import { createAuthMiddleware } from "./lib/auth"
import type { AppConfig } from "./lib/config"
import { createLogger, type Logger } from "./lib/logger"
import type { PassthroughDependencies } from "./lib/passthrough"
import type { CopilotCredentials, FetchLike } from "./lib/token"
import { createChatCompletionsRoute } from "./routes/chat-completions"
import { createEmbeddingsRoute } from "./routes/embeddings"
import { createMessagesRoute } from "./routes/messages"
import { createModelsRoute } from "./routes/models"
import { createResponsesRoute } from "./routes/responses"

export interface CreateServerOptions {
  config: AppConfig
  tokenManager: {
    getCredentials: () => CopilotCredentials
    notifyUpstreamAuthFailure: () => Promise<void>
  }
  fetchImpl?: FetchLike
  logger?: Logger
}

export const createServer = (options: CreateServerOptions): Hono => {
  const logger = options.logger ?? createLogger(options.config.logLevel)
  const deps: PassthroughDependencies = {
    config: options.config,
    tokenManager: options.tokenManager,
    fetchImpl: options.fetchImpl ?? fetch,
    logger,
  }

  const app = new Hono()

  app.get("/", (c) => c.text("Server running"))

  app.use("*", async (c, next) => {
    const start = performance.now()
    await next()
    const elapsedMs = Math.round(performance.now() - start)
    logger.info(`${c.req.method} ${c.req.path} -> ${c.res.status} (${elapsedMs}ms)`)
  })

  const auth = createAuthMiddleware(() => options.config.apiKey)
  const models = createModelsRoute(deps)
  const embeddings = createEmbeddingsRoute(deps)
  const chatCompletions = createChatCompletionsRoute(deps)
  const responses = createResponsesRoute(deps)
  const messages = createMessagesRoute(deps)

  for (const prefix of ["", "/v1"] as const) {
    app.use(`${prefix}/models`, auth)
    app.use(`${prefix}/models/*`, auth)
    app.route(`${prefix}/models`, models)

    app.use(`${prefix}/embeddings`, auth)
    app.use(`${prefix}/embeddings/*`, auth)
    app.route(`${prefix}/embeddings`, embeddings)

    app.use(`${prefix}/chat/completions`, auth)
    app.use(`${prefix}/chat/completions/*`, auth)
    app.route(`${prefix}/chat/completions`, chatCompletions)

    app.use(`${prefix}/responses`, auth)
    app.use(`${prefix}/responses/*`, auth)
    app.route(`${prefix}/responses`, responses)

    app.use(`${prefix}/messages`, auth)
    app.use(`${prefix}/messages/*`, auth)
    app.route(`${prefix}/messages`, messages)
  }

  return app
}
