import cron from "node-cron";
import { client } from "../infra/pg/connection";
import { logger } from "../infra/logging/logger";
import { caughtDatabaseErrors } from "../infra/metrics/hiddenFailures";

cron.schedule("0 * * * *", async () => {
  try {
    await client.query("REFRESH MATERIALIZED VIEW CONCURRENTLY book_popularity;");
  } catch (error) {
    caughtDatabaseErrors.inc({ operation: "refresh_catalog" });
    logger.error({ err: error }, "catalog refresh failed");
  }
});
