import { NextFunction, Request, Response } from "express";
import { Counter, Gauge, Histogram } from "@prometheus-io/client";

const requestDuration = new Histogram({
  name: "http_request_duration_seconds",
  help: "HTTP request duration, by method, route pattern and status",
  labelNames: ["method", "route", "status"],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
});

const requestsInFlight = new Gauge({
  name: "http_requests_in_flight",
  help: "HTTP requests being processed",
});

const responses = new Counter({
  name: "http_responses_total",
  help: "HTTP responses by outcome, excluding the healthcheck. Starts at zero, so rate() sees the first error",
  labelNames: ["outcome"],
});

for (const outcome of ["success", "client_error", "client_closed", "server_error"]) responses.inc({ outcome }, 0);

const CLIENT_CLOSED_REQUEST = 499;

export function httpMetrics(request: Request, response: Response, next: NextFunction) {
  const stopTimer = requestDuration.startTimer();
  requestsInFlight.inc();

  response.once("close", () => {
    const route = routePattern(request, response);
    const status = finalStatus(response);

    requestsInFlight.dec();
    stopTimer({ method: request.method, route, status });
    if (route !== "/") responses.inc({ outcome: outcomeOf(status) });
  });

  next();
}

// O Express limpa request.baseUrl quando o erro sai do router, então o prefixo é guardado antes.
export function rememberRoutePrefix(request: Request, response: Response, next: NextFunction) {
  response.locals.routePrefix = request.baseUrl;
  next();
}

function outcomeOf(status: number) {
  if (status >= 500) return "server_error";
  if (status === CLIENT_CLOSED_REQUEST) return "client_closed";
  return status >= 400 ? "client_error" : "success";
}

export function finalStatus(response: Response): number {
  return response.writableFinished ? response.statusCode : CLIENT_CLOSED_REQUEST;
}

export function routePattern(request: Request, response: Response): string {
  const prefix: string | undefined = response.locals.routePrefix;

  if (!request.route) return prefix ? `${prefix}/*` : "unmatched";

  const path: string = request.route.path;
  return prefix ? prefix + (path === "/" ? "" : path) : path;
}
