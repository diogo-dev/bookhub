import http from "http";
import { collectDefaultMetrics, register } from "@prometheus-io/client";

export function startMetricsServer(port: number) {
  collectDefaultMetrics();

  return http
    .createServer(async (request, response) => {
      if (request.url !== "/metrics") {
        response.writeHead(404).end();
        return;
      }

      try {
        const metrics = await register.metrics();
        response.writeHead(200, { "Content-Type": register.contentType }).end(metrics);
      } catch (error) {
        console.error("Failed to collect metrics:", error);
        response.writeHead(500).end();
      }
    })
    .listen(port, () => console.log(`metrics available on port ${port}`));
}
