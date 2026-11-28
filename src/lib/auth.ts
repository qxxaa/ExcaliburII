import { createHash, timingSafeEqual } from "node:crypto"

const sha256 = (value: string): Buffer =>
  createHash("sha256").update(value, "utf8").digest()

export const verifyApiKey = (
  expectedKey: string,
  candidate: string | undefined | null,
): boolean => {
  if (!expectedKey || !candidate) {
    return false
  }
  return timingSafeEqual(sha256(expectedKey), sha256(candidate))
}

const extractCandidateKey = (headers: Headers): string | undefined => {
  const authHeader = headers.get("authorization")
  if (authHeader) {
    const match = /^bearer\s+(.+)$/iu.exec(authHeader.trim())
    if (match?.[1]) {
      return match[1].trim()
    }
  }

  const xApiKey = headers.get("x-api-key")?.trim()
  if (xApiKey) {
    return xApiKey
  }

  return undefined
}

export const isAuthorized = (
  expectedKey: string,
  headers: Headers,
): boolean => verifyApiKey(expectedKey, extractCandidateKey(headers))

export const unauthorizedResponse = (): Response =>
  Response.json(
    {
      error: {
        message: "Unauthorized",
        type: "authentication_error",
      },
    },
    { status: 401 },
  )
