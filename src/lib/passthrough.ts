import type { Context } from "hono"

import { type AppConfig, copilotUpstreamHeaders } from "./config"
import type { Logger } from "./logger"
import type { CopilotCredentials, FetchLike } from "./token"

export interface PassthroughDependencies {
  config: AppConfig
  tokenManager: {
    getCredentials: () => CopilotCredentials
    notifyUpstreamAuthFailure: () => Promise<void>
  }
  fetchImpl: FetchLike
  logger: Logger
}

const FORWARDED_RESPONSE_HEADERS = [
  "content-type",
  "x-request-id",
  "retry-after",
  "cache-control",
] as const

export const forwardToCopilot = async (
  c: Context,
  upstreamPath: string,
  deps: PassthroughDependencies,
): Promise<Response> => {
  const { copilotToken, copilotApiUrl } = deps.tokenManager.getCredentials()
  const search = new URL(c.req.url).search
  const targetUrl = `${copilotApiUrl}${upstreamPath}${search}`
  const method = c.req.method

  const headers = copilotUpstreamHeaders({
    copilotToken,
    config: deps.config,
    incomingHeaders: c.req.raw.headers,
  })

  const hasBody = method !== "GET" && method !== "HEAD"

  let upstreamResponse: Response
  try {
    upstreamResponse = await deps.fetchImpl(targetUrl, {
      method,
      headers,
      ...(hasBody && c.req.raw.body ? { body: c.req.raw.body } : {}),
      signal: c.req.raw.signal,
    })
  } catch (error) {
    if (c.req.raw.signal.aborted) {
      return new Response(null, { status: 499 })
    }
    const reason = error instanceof Error ? error.message : String(error)
    deps.logger.error(`Upstream request to ${upstreamPath} failed: ${reason}`)
    return c.json(
      {
        error: {
          message: "Upstream Copilot request failed",
          type: "upstream_error",
        },
      },
      502,
    )
  }

  if (upstreamResponse.status === 401 || upstreamResponse.status === 403) {
    void deps.tokenManager.notifyUpstreamAuthFailure()
  }

  const responseHeaders = new Headers()
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = upstreamResponse.headers.get(name)
    if (value !== null) {
      responseHeaders.set(name, value)
    }
  }

  return new Response(upstreamResponse.body, {
    status: upstreamResponse.status,
    headers: responseHeaders,
  })
}
