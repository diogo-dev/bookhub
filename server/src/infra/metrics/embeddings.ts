import { Histogram } from "@prometheus-io/client";

export const queryEmbeddingDuration = new Histogram({
  name: "bookhub_query_embedding_duration_seconds",
  help: "Time to generate a search query embedding, by outcome",
  labelNames: ["outcome"],
  buckets: [0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 3, 4, 5],
});
