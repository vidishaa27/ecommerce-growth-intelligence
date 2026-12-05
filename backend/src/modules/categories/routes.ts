import { Router, type RequestHandler } from "express";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { Role } from "../../generated/prisma/enums.js";
import { requireRole } from "../../middleware/auth.js";
import {
  categoryIdParamSchema,
  createCategorySchema,
  updateCategorySchema,
} from "./schemas.js";
import { createCategory, listCategories, updateCategory } from "./service.js";

export function createCategoriesRouter(
  prisma: PrismaClient,
  authenticate: RequestHandler,
): Router {
  const router = Router();

  router.get("/", authenticate, async (_req, res, next) => {
    try {
      const categories = await listCategories(prisma);
      res.status(200).json({ data: categories });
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
        const input = createCategorySchema.parse(req.body);
        const category = await createCategory(prisma, input);
        res.status(201).json({ data: category });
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
        const { id } = categoryIdParamSchema.parse(req.params);
        const input = updateCategorySchema.parse(req.body);
        const category = await updateCategory(prisma, id, input);
        res.status(200).json({ data: category });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
