import { Counter } from "@prometheus-io/client";

export const searchFallbacks = new Counter({
  name: "bookhub_search_fallbacks_total",
  help: "Semantic searches served by text search only, by reason",
  labelNames: ["reason"],
});

export const caughtDatabaseErrors = new Counter({
  name: "bookhub_caught_database_errors_total",
  help: "Database errors that were caught and did not become an HTTP error, by operation",
  labelNames: ["operation"],
});

for (const reason of ["error", "cooldown"]) searchFallbacks.inc({ reason }, 0);

for (const operation of ["full_text_search", "fuzzy_search", "find_by_text", "refresh_catalog"]) {
  caughtDatabaseErrors.inc({ operation }, 0);
}
