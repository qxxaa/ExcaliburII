import { type AppConfig, githubTokenExchangeHeaders } from "./config"
import type { Logger } from "./logger"

export interface CopilotTokenResponse {
  token: string
  expires_at: number
  refresh_in?: number
  endpoints?: {
    api?: string
  }
}

export interface CopilotCredentials {
  copilotToken: string
  copilotApiUrl: string
}

const TOKEN_EXCHANGE_URL = "https://api.github.com/copilot_internal/v2/token"
const DEFAULT_COPILOT_API_URL = "https://api.githubcopilot.com"
const REFRESH_MARGIN_SECONDS = 120
const MIN_REFRESH_DELAY_MS = 5_000
const MAX_BACKOFF_DELAY_MS = 60_000
const AUTH_FAILURE_COOLDOWN_MS = 30_000

const stripTrailingSlashes = (url: string): string => url.replace(/\/+$/u, "")

export const resolveCopilotApiUrl = (
  response: Pick<CopilotTokenResponse, "token" | "endpoints">,
): string => {
  const explicitApi = response.endpoints?.api?.trim()
  if (explicitApi) {
    return stripTrailingSlashes(explicitApi)
  }

  for (const part of response.token.split(";")) {
    const trimmed = part.trim()
    if (trimmed.startsWith("proxy-ep=")) {
      const rawHost = stripTrailingSlashes(
        trimmed.slice("proxy-ep=".length).trim().replace(/^https?:\/\//iu, ""),
      )
      if (rawHost) {
        const apiHost = rawHost.startsWith("proxy.")
          ? `api.${rawHost.slice("proxy.".length)}`
          : rawHost
        return `https://${apiHost}`
      }
    }
  }

  return DEFAULT_COPILOT_API_URL
}

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>

export interface TokenManagerOptions {
  config: Pick<AppConfig, "ghToken" | "vscodeVersion" | "copilotChatVersion">
  logger: Logger
  fetchImpl?: FetchLike
  now?: () => number
  scheduleTimer?: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>
  clearTimer?: (timer: ReturnType<typeof setTimeout>) => void
}

export class TokenManager {
  private readonly config: Pick<
    AppConfig,
    "ghToken" | "vscodeVersion" | "copilotChatVersion"
  >
  private readonly logger: Logger
  private readonly fetchImpl: FetchLike
  private readonly now: () => number
  private readonly scheduleTimer: (
    callback: () => void,
    delayMs: number,
  ) => ReturnType<typeof setTimeout>
  private readonly clearTimer: (timer: ReturnType<typeof setTimeout>) => void

  private copilotToken = ""
  private copilotApiUrl = DEFAULT_COPILOT_API_URL
  private lastExchangeMs = 0
  private consecutiveFailures = 0
  private refreshTimer: ReturnType<typeof setTimeout> | undefined
  private inFlightRefresh: Promise<void> | undefined
  private stopped = false

  constructor(options: TokenManagerOptions) {
    this.config = options.config
    this.logger = options.logger
    this.fetchImpl = options.fetchImpl ?? fetch
    this.now = options.now ?? (() => Date.now())
    this.scheduleTimer =
      options.scheduleTimer ?? ((fn, ms) => setTimeout(fn, ms))
    this.clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer))
  }

  async initialize(): Promise<void> {
    this.stopped = false
    await this.exchangeToken()
    this.logger.info(`Copilot endpoint resolved: ${this.copilotApiUrl}`)
  }

  getCredentials(): CopilotCredentials {
    if (!this.copilotToken) {
      throw new Error("Copilot token is not initialized")
    }
    return {
      copilotToken: this.copilotToken,
      copilotApiUrl: this.copilotApiUrl,
    }
  }

  async notifyUpstreamAuthFailure(): Promise<void> {
    if (this.stopped) {
      return
    }
    if (this.now() - this.lastExchangeMs < AUTH_FAILURE_COOLDOWN_MS) {
      this.logger.debug(
        "Skipping forced token refresh within cooldown window",
      )
      return
    }
    await this.refreshSafely()
  }

  stop(): void {
    this.stopped = true
    if (this.refreshTimer !== undefined) {
      this.clearTimer(this.refreshTimer)
      this.refreshTimer = undefined
    }
  }

  private async refreshSafely(): Promise<void> {
    if (this.inFlightRefresh) {
      await this.inFlightRefresh
      return
    }

    this.inFlightRefresh = (async () => {
      try {
        await this.exchangeToken()
        this.logger.debug("Refreshed Copilot token")
      } catch (error) {
        this.consecutiveFailures += 1
        const backoffMs = Math.min(
          MAX_BACKOFF_DELAY_MS,
          MIN_REFRESH_DELAY_MS * 2 ** (this.consecutiveFailures - 1),
        )
        const reason = error instanceof Error ? error.message : String(error)
        this.logger.error(
          `Copilot token refresh failed (${reason}); retrying in ${backoffMs}ms`,
        )
        this.armTimer(backoffMs)
      } finally {
        this.inFlightRefresh = undefined
      }
    })()

    await this.inFlightRefresh
  }

  private async exchangeToken(): Promise<void> {
    const response = await this.fetchImpl(TOKEN_EXCHANGE_URL, {
      method: "GET",
      headers: githubTokenExchangeHeaders(this.config),
    })

    if (!response.ok) {
      throw new Error(
        `GitHub Copilot token exchange failed with HTTP ${response.status}`,
      )
    }

    const data = (await response.json()) as Partial<CopilotTokenResponse>
    if (
      typeof data.token !== "string" ||
      !data.token ||
      typeof data.expires_at !== "number"
    ) {
      throw new Error(
        "GitHub Copilot token exchange returned an incomplete payload",
      )
    }

    this.copilotToken = data.token
    this.copilotApiUrl = resolveCopilotApiUrl({
      token: data.token,
      ...(data.endpoints ? { endpoints: data.endpoints } : {}),
    })
    this.lastExchangeMs = this.now()
    this.consecutiveFailures = 0

    const nowSec = Math.floor(this.lastExchangeMs / 1000)
    const refreshDelayMs = Math.max(
      MIN_REFRESH_DELAY_MS,
      (data.expires_at - nowSec - REFRESH_MARGIN_SECONDS) * 1000,
    )
    this.armTimer(refreshDelayMs)
  }

  private armTimer(delayMs: number): void {
    if (this.stopped) {
      return
    }
    if (this.refreshTimer !== undefined) {
      this.clearTimer(this.refreshTimer)
    }
    this.refreshTimer = this.scheduleTimer(() => {
      void this.refreshSafely()
    }, delayMs)
  }
}
