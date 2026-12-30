import { createHash } from "node:crypto";
import { Redis } from "ioredis";

export const ANALYTICS_CACHE_TTL_SECONDS = 300;
const ANALYTICS_VERSION_KEY = "analytics:version";
const FAILURE_SKIP_WINDOW_MS = 10_000;
const CONNECT_TIMEOUT_MS = 500;
const COMMAND_TIMEOUT_MS = 500;

let redisClient: Redis | null = null;
let redisClientUrl: string | undefined;
let skipUntilMs = 0;

function markRedisFailure(operation: string, err: unknown): void {
  skipUntilMs = Date.now() + FAILURE_SKIP_WINDOW_MS;
  const message = err instanceof Error ? err.message : String(err);
  console.warn(`Redis cache fail-open (${operation}): ${message}`);
}

function getRedisClient(): Redis | null {
  const url = process.env.REDIS_URL?.trim();
  if (!url) {
    return null;
  }

  if (Date.now() < skipUntilMs) {
    return null;
  }

  if (redisClient && redisClientUrl === url) {
    if (redisClient.status === "end") {
      redisClient = null;
    } else {
      return redisClient;
    }
  }

  if (redisClient) {
    redisClient.disconnect();
    redisClient = null;
  }

  const client = new Redis(url, {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: CONNECT_TIMEOUT_MS,
    commandTimeout: COMMAND_TIMEOUT_MS,
    retryStrategy: () => null,
    lazyConnect: false,
  });

  client.on("error", (err) => {
    markRedisFailure("error", err);
  });

  redisClient = client;
  redisClientUrl = url;
  return client;
}

export function hashAnalyticsParams(params: unknown): string {
  const serialized = JSON.stringify(params, (_k, v: unknown) =>
    v instanceof Date ? v.toISOString() : v,
  );
  return createHash("sha256").update(serialized).digest("hex").slice(0, 16);
}

export async function getAnalyticsCacheVersion(): Promise<string> {
  const client = getRedisClient();
  if (!client) {
    return "0";
  }

  try {
    const version = await client.get(ANALYTICS_VERSION_KEY);
    return version ?? "0";
  } catch (err) {
    markRedisFailure("get-version", err);
    return "0";
  }
}

export async function bumpAnalyticsCacheVersion(): Promise<void> {
  const client = getRedisClient();
  if (!client) {
    return;
  }

  try {
    await client.incr(ANALYTICS_VERSION_KEY);
  } catch (err) {
    markRedisFailure("bump-version", err);
  }
}

export async function buildAnalyticsCacheKey(
  endpoint: string,
  params: unknown,
): Promise<string> {
  const version = await getAnalyticsCacheVersion();
  const paramsHash = hashAnalyticsParams(params);
  return `analytics:v${version}:${endpoint}:${paramsHash}`;
}

export async function cached<T>(
  key: string,
  ttlSeconds: number,
  fn: () => Promise<T>,
): Promise<T> {
  const client = getRedisClient();
  if (client) {
    try {
      const hit = await client.get(key);
      if (hit !== null) {
        return JSON.parse(hit) as T;
      }
    } catch (err) {
      markRedisFailure("get", err);
    }
  }

  const value = await fn();

  const writeClient = getRedisClient();
  if (writeClient) {
    try {
      await writeClient.set(key, JSON.stringify(value), "EX", ttlSeconds);
    } catch (err) {
      markRedisFailure("set", err);
    }
  }

  return value;
}

export async function closeCache(): Promise<void> {
  skipUntilMs = 0;
  if (redisClient) {
    const client = redisClient;
    redisClient = null;
    redisClientUrl = undefined;
    try {
      await client.quit();
    } catch {
      client.disconnect();
    }
  }
}

export function resetCacheSkipWindowForTest(): void {
  skipUntilMs = 0;
}
