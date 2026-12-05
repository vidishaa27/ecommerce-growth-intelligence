import { Router, type RequestHandler } from "express";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { Role } from "../../generated/prisma/enums.js";
import { requireRole } from "../../middleware/auth.js";
import {
  createProductSchema,
  listProductsQuerySchema,
  productDetailQuerySchema,
  productIdParamSchema,
  updateProductSchema,
} from "./schemas.js";
import {
  createProduct,
  getProductById,
  listProducts,
  softDeleteProduct,
  updateProduct,
} from "./service.js";

export function createProductsRouter(
  prisma: PrismaClient,
  authenticate: RequestHandler,
): Router {
  const router = Router();

  router.get("/", authenticate, async (req, res, next) => {
    try {
      const query = listProductsQuerySchema.parse(req.query);
      const result = await listProducts(prisma, query, req.user!.role);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get("/:id", authenticate, async (req, res, next) => {
    try {
      const { id } = productIdParamSchema.parse(req.params);
      const query = productDetailQuerySchema.parse(req.query);
      const product = await getProductById(prisma, id, query, req.user!.role);
      res.status(200).json({ data: product });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/",
    authenticate,
    requireRole(Role.SUPER_ADMIN, Role.STORE_ADMIN),
    async (req, res, next) => {
      try {
        const input = createProductSchema.parse(req.body);
        const product = await createProduct(prisma, input, req.user!.role);
        res.status(201).json({ data: product });
      } catch (err) {
        next(err);
      }
    },
  );

  router.put(
    "/:id",
    authenticate,
    requireRole(Role.SUPER_ADMIN, Role.STORE_ADMIN),
    async (req, res, next) => {
      try {
        const { id } = productIdParamSchema.parse(req.params);
        const input = updateProductSchema.parse(req.body);
        const product = await updateProduct(prisma, id, input, req.user!.role);
        res.status(200).json({ data: product });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    "/:id",
    authenticate,
    requireRole(Role.SUPER_ADMIN, Role.STORE_ADMIN),
    async (req, res, next) => {
      try {
        const { id } = productIdParamSchema.parse(req.params);
        await softDeleteProduct(prisma, id);
        res.status(204).send();
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
