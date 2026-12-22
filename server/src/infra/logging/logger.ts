import { AsyncLocalStorage } from "async_hooks";
import pino from "pino";

export const requestContext = new AsyncLocalStorage<{ requestId: string }>();

// Lê process.env direto: as migrations usam o logger sem as demais variáveis exigidas por config/env.
export const logger = pino({
  level: process.env.LOG_LEVEL || "info",
  base: undefined,
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: { level: label => ({ level: label }) },
  mixin: () => requestContext.getStore() ?? {},
});
