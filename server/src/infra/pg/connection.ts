import "dotenv/config";

import { Client } from "pg";
import { logger } from "../logging/logger";

const client = new Client({
  connectionString: process.env.DATABASE_URL,
  ssl: {
    rejectUnauthorized: false
  }
});

client.connect()
  .then(() => logger.info("connected to database"))
  .catch(error => logger.error({ err: error }, "database connection failed"));

export { client };
