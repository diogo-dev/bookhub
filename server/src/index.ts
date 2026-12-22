import "dotenv/config";
import fs from "fs";
import z from "zod";
import cors from "cors";
import https from "https";
import express, { Request, Response } from "express";
import "./scripts/refresh_catalog";

import { env } from './config/env';
import { HttpError } from './errors/HttpError';
import routes from './routes';
import { logger } from './infra/logging/logger';
import { requestLogger } from './infra/logging/http';
import { httpMetrics } from './infra/metrics/http';
import { startMetricsServer } from './infra/metrics/server';
import { semanticSearchService } from './container';

const app = express();
app.use(cors());
app.use(requestLogger);
app.use(httpMetrics);
app.use(express.json());

app.use(routes);

app.use((request: Request, response: Response) => {
  response.status(404).json({ message: "not found" });
});

app.use("/", (error: Error, request: Request, response: Response, next: Function) => {
  let code = 500;
  let message = "internal server error";
  let body: Record<string, string> | undefined = undefined;

  if (error instanceof SyntaxError && 'body' in error) {
    code = 400;
    message = "invalid JSON format in request body";
  }

  if (error instanceof z.ZodError) {
    code = 400;
    message = "validation error";

    body = {};
    for (const issue of error.issues) {
      body[issue.path.join(".")] = issue.message;
    }
  }

  if (error instanceof HttpError) {
    code = error.statusCode;
    message = error.message;
  }

  if (code >= 500) logger.error({ err: error }, "request failed");
  else logger.warn({ status: code, reason: message, fields: body && Object.keys(body) }, "request rejected");

  response.status(code).json({ message, body });
});

const PORT = env.PORT || 4000;

const serveHttps = env.SERVE_HTTPS ?? env.NODE_ENV == "production";

if (serveHttps) {
  const options = {
    key: fs.readFileSync(env.HTTPS_KEY_PATH || "key.pem"),
    cert: fs.readFileSync(env.HTTPS_CERT_PATH || "cert.pem")
  }

  https
    .createServer(options, app)
    .listen(PORT, () => logger.info(`server is running on port ${PORT}`));
} else app.listen(PORT, () => logger.info(`server is running on port ${PORT}`));

if (env.METRICS_PORT) startMetricsServer(env.METRICS_PORT);

// Sem await: o servidor não depende do Ollama para subir
void semanticSearchService.warmUp();
