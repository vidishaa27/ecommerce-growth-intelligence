import { Router, type RequestHandler } from "express";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { Role } from "../../generated/prisma/enums.js";
import { requireRole } from "../../middleware/auth.js";
import { createUserSchema } from "./schemas.js";
import { createStaffUser } from "./service.js";

export function createUsersRouter(
  prisma: PrismaClient,
  authenticate: RequestHandler,
): Router {
  const router = Router();

  router.post(
    "/",
    authenticate,
    requireRole(Role.SUPER_ADMIN),
    async (req, res, next) => {
      try {
        const input = createUserSchema.parse(req.body);
        const user = await createStaffUser(prisma, input);
        res.status(201).json({ data: { user } });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
