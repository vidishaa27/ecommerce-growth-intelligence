import rateLimit from "express-rate-limit";
import { parseAuthEnv } from "../config/env.js";

function rateLimitResponse() {
  return {
    error: {
      code: "RATE_LIMIT_EXCEEDED",
      message: "Too many requests, please try again later",
    },
  };
}

export function createRateLimiters() {
  const env = parseAuthEnv();

  const apiLimiter = rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    limit: env.RATE_LIMIT_MAX,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: rateLimitResponse(),
  });

  const authLimiter = rateLimit({
    windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
    limit: env.AUTH_RATE_LIMIT_MAX,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: rateLimitResponse(),
  });

  return { apiLimiter, authLimiter };
}
