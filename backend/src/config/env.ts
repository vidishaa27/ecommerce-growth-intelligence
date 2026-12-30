import "dotenv/config";
import { z } from "zod";

const authEnvSchema = z.object({
  JWT_SECRET: z
    .string({ error: "JWT_SECRET is required" })
    .min(32, "JWT_SECRET must be at least 32 characters"),
  RATE_LIMIT_WINDOW_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(15 * 60 * 1000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(15 * 60 * 1000),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
});

const envSchema = authEnvSchema.extend({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  REDIS_URL: z
    .string()
    .url("REDIS_URL must be a valid URL")
    .optional(),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(20),
  DB_POOL_CONNECTION_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(500)
    .max(60_000)
    .default(5_000),
});

const poolEnvSchema = z.object({
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(20),
  DB_POOL_CONNECTION_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(500)
    .max(60_000)
    .default(5_000),
});

export type PoolEnv = z.infer<typeof poolEnvSchema>;

export function parsePoolEnv(source: NodeJS.ProcessEnv = process.env): PoolEnv {
  return poolEnvSchema.parse(source);
}

export type AuthEnv = z.infer<typeof authEnvSchema>;
export type Env = z.infer<typeof envSchema>;

let cachedEnv: Env | undefined;

export function parseAuthEnv(source: NodeJS.ProcessEnv = process.env): AuthEnv {
  return authEnvSchema.parse(source);
}

export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  return envSchema.parse(source);
}

export function getEnv(): Env {
  if (!cachedEnv) {
    cachedEnv = parseEnv(process.env);
  }
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = undefined;
}
