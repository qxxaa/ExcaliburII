import { Hono } from "hono"

import {
  forwardToCopilot,
  type PassthroughDependencies,
} from "../lib/passthrough"

export const createModelsRoute = (deps: PassthroughDependencies): Hono => {
  const route = new Hono()
  route.get("/", (c) => forwardToCopilot(c, "/models", deps))
  return route
}
