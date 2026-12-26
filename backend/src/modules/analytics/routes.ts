import { Router, type RequestHandler } from "express";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { requirePermission } from "../../middleware/auth.js";
import { resolveAnalyticsParams } from "./query.js";
import { analyticsQuerySchema } from "./schemas.js";
import {
  getCustomersAnalytics,
  getOverviewAnalytics,
  getProductsAnalytics,
  getRevenueAnalytics,
  getSalesAnalytics,
} from "./service.js";

export function createAnalyticsRouter(
  prisma: PrismaClient,
  authenticate: RequestHandler,
): Router {
  const router = Router();

  router.use(authenticate, requirePermission("analytics:read"));

  router.get("/overview", async (req, res, next) => {
    try {
      const parsed = analyticsQuerySchema.parse(req.query);
      const params = await resolveAnalyticsParams(
        prisma,
        parsed,
        req.query as Record<string, unknown>,
      );
      const result = await getOverviewAnalytics(prisma, params);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get("/revenue", async (req, res, next) => {
    try {
      const parsed = analyticsQuerySchema.parse(req.query);
      const params = await resolveAnalyticsParams(
        prisma,
        parsed,
        req.query as Record<string, unknown>,
      );
      const result = await getRevenueAnalytics(prisma, params);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get("/sales", async (req, res, next) => {
    try {
      const parsed = analyticsQuerySchema.parse(req.query);
      const params = await resolveAnalyticsParams(
        prisma,
        parsed,
        req.query as Record<string, unknown>,
      );
      const result = await getSalesAnalytics(prisma, params);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get("/products", async (req, res, next) => {
    try {
      const parsed = analyticsQuerySchema.parse(req.query);
      const params = await resolveAnalyticsParams(
        prisma,
        parsed,
        req.query as Record<string, unknown>,
      );
      const result = await getProductsAnalytics(prisma, params);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get("/customers", async (req, res, next) => {
    try {
      const parsed = analyticsQuerySchema.parse(req.query);
      const params = await resolveAnalyticsParams(
        prisma,
        parsed,
        req.query as Record<string, unknown>,
      );
      const result = await getCustomersAnalytics(prisma, params);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
