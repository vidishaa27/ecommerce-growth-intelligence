import { Router, type RequestHandler } from "express";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { Role } from "../../generated/prisma/enums.js";
import { requireRole } from "../../middleware/auth.js";
import {
  createOrderSchema,
  listOrdersQuerySchema,
  orderIdParamSchema,
} from "./schemas.js";
import { createOrder, getOrderById, listOrders } from "./service.js";

export function createOrdersRouter(
  prisma: PrismaClient,
  authenticate: RequestHandler,
): Router {
  const router = Router();

  router.post(
    "/",
    authenticate,
    requireRole(Role.SUPER_ADMIN, Role.STORE_ADMIN, Role.CUSTOMER),
    async (req, res, next) => {
      try {
        const input = createOrderSchema.parse(req.body);
        const order = await createOrder(prisma, input, req.user!);
        res.status(201).json({ data: order });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/",
    authenticate,
    requireRole(Role.SUPER_ADMIN, Role.STORE_ADMIN, Role.CUSTOMER),
    async (req, res, next) => {
      try {
        const query = listOrdersQuerySchema.parse(req.query);
        const result = await listOrders(prisma, query, req.user!);
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/:id",
    authenticate,
    requireRole(Role.SUPER_ADMIN, Role.STORE_ADMIN, Role.CUSTOMER),
    async (req, res, next) => {
      try {
        const { id } = orderIdParamSchema.parse(req.params);
        const order = await getOrderById(prisma, id, req.user!);
        res.status(200).json({ data: order });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
