import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(3000),
  // Sem valor, segue NODE_ENV (HTTPS em produção). Atrás do Caddy, use "false".
  SERVE_HTTPS: z.stringbool().optional(),
  HTTPS_KEY_PATH: z.string().optional(),
  HTTPS_CERT_PATH: z.string().optional(),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters for security"),
  JWT_EXPIRES_IN: z.string().default("1h"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  OLLAMA_BASE_URL: z.url().default("http://localhost:11434"),
  EMBEDDING_MODEL: z.string().min(1).default("bge-m3"),
  OLLAMA_KEEP_ALIVE: z.string().default("30m"),
  EMBEDDING_QUERY_TIMEOUT_MS: z.coerce.number().int().positive().default(4000),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error("Invalid environment variables:", parsed.error.issues);
  throw new Error("Invalid environment variables");
}

export const env = parsed.data;
