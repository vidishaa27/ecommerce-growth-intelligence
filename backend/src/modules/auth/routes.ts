import { Router, type RequestHandler } from "express";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { loginSchema, registerSchema } from "./schemas.js";
import {
  getCurrentUser,
  loginUser,
  logoutUser,
  registerCustomer,
} from "./service.js";

export function createAuthRouter(
  prisma: PrismaClient,
  authenticate: RequestHandler,
  authLimiter: RequestHandler,
): Router {
  const router = Router();

  router.post("/register", authLimiter, async (req, res, next) => {
    try {
      const input = registerSchema.parse(req.body);
      const data = await registerCustomer(prisma, input);
      res.status(201).json({ data });
    } catch (err) {
      next(err);
    }
  });

  router.post("/login", authLimiter, async (req, res, next) => {
    try {
      const input = loginSchema.parse(req.body);
      const data = await loginUser(prisma, input);
      res.status(200).json({ data });
    } catch (err) {
      next(err);
    }
  });

  router.post("/logout", authenticate, async (req, res, next) => {
    try {
      await logoutUser(prisma, req.user!.id);
      res.status(200).json({ data: { message: "Logged out" } });
    } catch (err) {
      next(err);
    }
  });

  router.get("/me", authenticate, async (req, res, next) => {
    try {
      const user = await getCurrentUser(prisma, req.user!.id);
      res.status(200).json({ data: { user } });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
