export type LogLevel = "silent" | "error" | "info" | "debug"

export interface AppConfig {
  ghToken: string
  apiKey: string
  port: number
  vscodeVersion: string
  copilotChatVersion: string
  logLevel: LogLevel
}

export const DEFAULT_PORT = 4141
export const DEFAULT_VSCODE_VERSION = "1.144.0"
export const DEFAULT_COPILOT_CHAT_VERSION = "0.72.0"
export const GITHUB_API_VERSION = "2026-08-01"

const VALID_LOG_LEVELS = new Set<LogLevel>(["silent", "error", "info", "debug"])

const FORWARDED_CALLER_HEADERS = [
  "content-type",
  "accept",
  "copilot-vision-request",
  "anthropic-version",
  "anthropic-beta",
] as const

export const parseConfig = (
  env: Record<string, string | undefined> = process.env,
): AppConfig => {
  const ghToken = env["GH_TOKEN"]?.trim() ?? ""
  if (!ghToken) {
    throw new Error("Missing required environment variable: GH_TOKEN")
  }
  if (!ghToken.startsWith("ghu_")) {
    throw new Error("Invalid GH_TOKEN: expected a GitHub user-to-server token starting with 'ghu_'")
  }

  const apiKey = env["API_KEY"]?.trim() ?? ""
  if (!apiKey) {
    throw new Error("Missing required environment variable: API_KEY")
  }

  const rawPort = env["PORT"]?.trim()
  let port = DEFAULT_PORT
  if (rawPort !== undefined && rawPort !== "") {
    if (!/^\d+$/u.test(rawPort)) {
      throw new Error(`Invalid PORT '${rawPort}': expected an integer between 1 and 65535`)
    }
    port = Number.parseInt(rawPort, 10)
    if (port < 1 || port > 65535) {
      throw new Error(`Invalid PORT '${rawPort}': expected an integer between 1 and 65535`)
    }
  }

  const rawLogLevel = (env["LOG_LEVEL"]?.trim().toLowerCase() || "info") as LogLevel
  if (!VALID_LOG_LEVELS.has(rawLogLevel)) {
    throw new Error(
      `Invalid LOG_LEVEL '${env["LOG_LEVEL"]}': expected silent, error, info, or debug`,
    )
  }

  const vscodeVersion = env["VSCODE_VERSION"]?.trim() || DEFAULT_VSCODE_VERSION
  const copilotChatVersion =
    env["COPILOT_CHAT_VERSION"]?.trim() || DEFAULT_COPILOT_CHAT_VERSION

  return {
    ghToken,
    apiKey,
    port,
    vscodeVersion,
    copilotChatVersion,
    logLevel: rawLogLevel,
  }
}

export const githubTokenExchangeHeaders = (
  config: Pick<AppConfig, "ghToken" | "vscodeVersion" | "copilotChatVersion">,
): Record<string, string> => ({
  accept: "application/json",
  authorization: `token ${config.ghToken}`,
  "editor-version": `vscode/${config.vscodeVersion}`,
  "editor-plugin-version": `copilot-chat/${config.copilotChatVersion}`,
  "user-agent": `GitHubCopilotChat/${config.copilotChatVersion}`,
  "x-github-api-version": GITHUB_API_VERSION,
})

export const copilotUpstreamHeaders = (params: {
  copilotToken: string
  config: Pick<AppConfig, "vscodeVersion" | "copilotChatVersion">
  incomingHeaders: Headers
}): Headers => {
  const { copilotToken, config, incomingHeaders } = params
  const headers = new Headers()

  headers.set("authorization", `Bearer ${copilotToken}`)
  headers.set("editor-version", `vscode/${config.vscodeVersion}`)
  headers.set("editor-plugin-version", `copilot-chat/${config.copilotChatVersion}`)
  headers.set("copilot-integration-id", "vscode-chat")
  headers.set("user-agent", `GitHubCopilotChat/${config.copilotChatVersion}`)
  headers.set("openai-intent", "conversation-edits")
  headers.set("x-github-api-version", GITHUB_API_VERSION)

  const requestId = incomingHeaders.get("x-request-id")?.trim()
  headers.set("x-request-id", requestId || crypto.randomUUID())

  const initiator = incomingHeaders.get("x-initiator")?.trim()
  headers.set("x-initiator", initiator || "agent")

  for (const name of FORWARDED_CALLER_HEADERS) {
    const value = incomingHeaders.get(name)
    if (value !== null) {
      headers.set(name, value)
    }
  }

  return headers
}
