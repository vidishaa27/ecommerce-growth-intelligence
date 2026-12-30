import type { RequestHandler } from "express";
import type { PrismaClient, Role } from "../generated/prisma/client.js";
import { AppError } from "../lib/errors.js";
import { hasPermission, type Permission } from "../modules/auth/permissions.js";
import { verifyAccessToken } from "../modules/auth/jwt.js";

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: Role;
  tokenVersion: number;
}

declare module "express-serve-static-core" {
  interface Request {
    user?: AuthenticatedUser;
  }
}

export function createAuthenticate(prisma: PrismaClient): RequestHandler {
  return async (req, _res, next) => {
    try {
      const header = req.headers.authorization;
      if (!header || !header.startsWith("Bearer ")) {
        throw new AppError(401, "UNAUTHORIZED", "Authentication required");
      }

      const token = header.slice("Bearer ".length).trim();
      if (!token) {
        throw new AppError(401, "UNAUTHORIZED", "Authentication required");
      }

      let payload;
      try {
        payload = verifyAccessToken(token);
      } catch {
        throw new AppError(401, "UNAUTHORIZED", "Invalid or expired token");
      }

      const user = await prisma.user.findUnique({
        where: { id: payload.id },
        select: {
          id: true,
          email: true,
          role: true,
          isActive: true,
          tokenVersion: true,
        },
      });

      if (!user || !user.isActive || user.tokenVersion !== payload.tokenVersion) {
        throw new AppError(401, "UNAUTHORIZED", "Invalid or expired token");
      }

      req.user = {
        id: user.id,
        email: user.email,
        role: user.role,
        tokenVersion: user.tokenVersion,
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) {
      next(new AppError(401, "UNAUTHORIZED", "Authentication required"));
      return;
    }

    if (!roles.includes(req.user.role)) {
      next(new AppError(403, "FORBIDDEN", "Insufficient permissions"));
      return;
    }

    next();
  };
}

export function requirePermission(permission: Permission): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) {
      next(new AppError(401, "UNAUTHORIZED", "Authentication required"));
      return;
    }

    if (!hasPermission(req.user.role, permission)) {
      next(new AppError(403, "FORBIDDEN", "Insufficient permissions"));
      return;
    }

    next();
  };
}
