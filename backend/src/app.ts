import cors from "cors";
import express from "express";
import helmet from "helmet";
import { parseAuthEnv } from "./config/env.js";
import type { PrismaClient } from "./generated/prisma/client.js";
import { getPrisma } from "./lib/prisma.js";
import { createAuthenticate } from "./middleware/auth.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { createRateLimiters } from "./middleware/rateLimit.js";
import { createAuthRouter } from "./modules/auth/routes.js";
import { createAnalyticsRouter } from "./modules/analytics/routes.js";
import { createCategoriesRouter } from "./modules/categories/routes.js";
import { createCustomersRouter } from "./modules/customers/routes.js";
import { createOrdersRouter } from "./modules/orders/routes.js";
import { createProductsRouter } from "./modules/products/routes.js";
import { createUsersRouter } from "./modules/users/routes.js";

export interface CreateAppOptions {
  prisma?: PrismaClient;
}

export function createApp(options?: CreateAppOptions): express.Express {
  parseAuthEnv();

  const corsOrigin = process.env.CORS_ORIGIN?.trim() || "http://localhost:5173";
  if (corsOrigin === "*") {
    throw new Error("CORS_ORIGIN must not be '*'");
  }

  const prisma =
    options?.prisma ??
    getPrisma(process.env.DATABASE_URL ?? process.env.TEST_DATABASE_URL);
  const authenticate = createAuthenticate(prisma);
  const { apiLimiter, authLimiter } = createRateLimiters();

  const app = express();

  app.use(helmet());
  app.use(cors({ origin: [corsOrigin] }));
  app.use(express.json({ limit: "10kb" }));

  app.get("/health", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });

  app.use("/api", apiLimiter);
  app.use("/api/auth", createAuthRouter(prisma, authenticate, authLimiter));
  app.use("/api/users", createUsersRouter(prisma, authenticate));
  app.use("/api/categories", createCategoriesRouter(prisma, authenticate));
  app.use("/api/products", createProductsRouter(prisma, authenticate));
  app.use("/api/orders", createOrdersRouter(prisma, authenticate));
  app.use("/api/customers", createCustomersRouter(prisma, authenticate));
  app.use("/api/analytics", createAnalyticsRouter(prisma, authenticate));

  app.use(errorHandler);

  return app;
}
