import { Hono } from "hono"

import {
  forwardToCopilot,
  type PassthroughDependencies,
} from "../lib/passthrough"

export const createResponsesRoute = (deps: PassthroughDependencies): Hono => {
  const route = new Hono()
  route.post("/", (c) => forwardToCopilot(c, "/responses", deps))
  return route
}
