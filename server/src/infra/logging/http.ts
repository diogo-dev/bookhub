import { randomUUID } from "crypto";
import { NextFunction, Request, Response } from "express";
import { finalStatus, routePattern } from "@/infra/metrics/http";
import { logger, requestContext } from "./logger";

export function requestLogger(request: Request, response: Response, next: NextFunction) {
  const context = { requestId: randomUUID() };
  const startedAt = performance.now();

  response.setHeader("X-Request-Id", context.requestId);

  response.once("close", () => {
    const route = routePattern(request, response);
    const status = finalStatus(response);

    requestContext.run(context, () => {
      logger[levelFor(route, status)]({
        method: request.method,
        route,
        path: request.originalUrl.split("?")[0],
        status,
        durationMs: Math.round(performance.now() - startedAt),
      }, "request completed");
    });
  });

  requestContext.run(context, next);
}

function levelFor(route: string, status: number) {
  if (status >= 500) return "error";
  if (status === 499) return "warn";
  return route === "/" ? "debug" : "info";
}
