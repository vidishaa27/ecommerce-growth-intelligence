import { Router, type RequestHandler } from "express";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { Role } from "../../generated/prisma/enums.js";
import { requireRole } from "../../middleware/auth.js";
import {
  customerIdParamSchema,
  customerOrdersQuerySchema,
  listCustomersQuerySchema,
} from "./schemas.js";
import {
  getCustomerAnalytics,
  getCustomerById,
  getCustomerOrders,
  listCustomers,
} from "./service.js";

export function createCustomersRouter(
  prisma: PrismaClient,
  authenticate: RequestHandler,
): Router {
  const router = Router();

  router.get(
    "/",
    authenticate,
    requireRole(
      Role.SUPER_ADMIN,
      Role.STORE_ADMIN,
      Role.DATA_ANALYST,
      Role.MARKETING_MANAGER,
    ),
    async (req, res, next) => {
      try {
        const query = listCustomersQuerySchema.parse(req.query);
        const result = await listCustomers(prisma, query);
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/:id",
    authenticate,
    requireRole(
      Role.SUPER_ADMIN,
      Role.STORE_ADMIN,
      Role.DATA_ANALYST,
      Role.MARKETING_MANAGER,
      Role.CUSTOMER,
    ),
    async (req, res, next) => {
      try {
        const { id } = customerIdParamSchema.parse(req.params);
        const customer = await getCustomerById(prisma, id, req.user!);
        res.status(200).json({ data: customer });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/:id/orders",
    authenticate,
    requireRole(
      Role.SUPER_ADMIN,
      Role.STORE_ADMIN,
      Role.DATA_ANALYST,
      Role.MARKETING_MANAGER,
      Role.CUSTOMER,
    ),
    async (req, res, next) => {
      try {
        const { id } = customerIdParamSchema.parse(req.params);
        const query = customerOrdersQuerySchema.parse(req.query);
        const result = await getCustomerOrders(prisma, id, query, req.user!);
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/:id/analytics",
    authenticate,
    requireRole(
      Role.SUPER_ADMIN,
      Role.STORE_ADMIN,
      Role.DATA_ANALYST,
      Role.MARKETING_MANAGER,
      Role.CUSTOMER,
    ),
    async (req, res, next) => {
      try {
        const { id } = customerIdParamSchema.parse(req.params);
        const analytics = await getCustomerAnalytics(prisma, id, req.user!);
        res.status(200).json({ data: analytics });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
