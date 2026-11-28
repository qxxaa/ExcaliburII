import { isAuthorized, unauthorizedResponse } from "./lib/auth"
import type { AppConfig } from "./lib/config"
import { createLogger, type Logger } from "./lib/logger"
import {
  forwardToCopilot,
  type PassthroughDependencies,
  resolveUpstreamPath,
} from "./lib/passthrough"
import type { CopilotCredentials, FetchLike } from "./lib/token"

export interface CreateServerOptions {
  config: AppConfig
  tokenManager: {
    getCredentials: () => CopilotCredentials
    notifyUpstreamAuthFailure: () => Promise<void>
  }
  fetchImpl?: FetchLike
  logger?: Logger
}

export interface ServerApp {
  fetch: (req: Request) => Promise<Response>
}

export const createServer = (options: CreateServerOptions): ServerApp => {
  const logger = options.logger ?? createLogger(options.config.logLevel)
  const deps: PassthroughDependencies = {
    config: options.config,
    tokenManager: options.tokenManager,
    fetchImpl: options.fetchImpl ?? fetch,
    logger,
  }

  return {
    fetch: async (req: Request): Promise<Response> => {
      const url = new URL(req.url)

      if (req.method === "GET" && url.pathname === "/") {
        return new Response("Server running")
      }

      const start = performance.now()
      let response: Response
      if (!isAuthorized(options.config.apiKey, req.headers)) {
        response = unauthorizedResponse()
      } else {
        response = await forwardToCopilot(
          req,
          resolveUpstreamPath(url.pathname),
          url.search,
          deps,
        )
      }

      const elapsedMs = Math.round(performance.now() - start)
      logger.info(
        `${req.method} ${url.pathname} -> ${response.status} (${elapsedMs}ms)`,
      )
      return response
    },
  }
}
