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

export const resolveUpstreamPath = (pathname: string): string => {
  if (pathname === "/messages" || pathname.startsWith("/messages/")) {
    return `/v1${pathname}`
  }
  if (pathname === "/images" || pathname.startsWith("/images/")) {
    return `/v1${pathname}`
  }
  if (
    pathname === "/v1/messages" ||
    pathname.startsWith("/v1/messages/") ||
    pathname === "/v1/images" ||
    pathname.startsWith("/v1/images/")
  ) {
    return pathname
  }
  if (pathname.startsWith("/v1/")) {
    return pathname.slice(3)
  }
  return pathname
}

export const forwardToCopilot = async (
  req: Request,
  upstreamPath: string,
  search: string,
  deps: PassthroughDependencies,
): Promise<Response> => {
  const { copilotToken, copilotApiUrl } = deps.tokenManager.getCredentials()
  const targetUrl = `${copilotApiUrl}${upstreamPath}${search}`
  const method = req.method

  const headers = copilotUpstreamHeaders({
    copilotToken,
    config: deps.config,
    incomingHeaders: req.headers,
  })

  const hasBody = method !== "GET" && method !== "HEAD"

  let upstreamResponse: Response
  try {
    upstreamResponse = await deps.fetchImpl(targetUrl, {
      method,
      headers,
      ...(hasBody && req.body ? { body: req.body } : {}),
      signal: req.signal,
    })
  } catch (error) {
    if (req.signal.aborted) {
      return new Response(null, { status: 499 })
    }
    const reason = error instanceof Error ? error.message : String(error)
    deps.logger.error(`Upstream request to ${upstreamPath} failed: ${reason}`)
    return Response.json(
      {
        error: {
          message: "Upstream Copilot request failed",
          type: "upstream_error",
        },
      },
      { status: 502 },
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
