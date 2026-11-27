import { Hono } from "hono"

import {
  forwardToCopilot,
  type PassthroughDependencies,
} from "../lib/passthrough"

export const createMessagesRoute = (deps: PassthroughDependencies): Hono => {
  const route = new Hono()
  route.post("/", (c) => forwardToCopilot(c, "/v1/messages", deps))
  return route
}
