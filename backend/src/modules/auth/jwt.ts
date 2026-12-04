import jwt from "jsonwebtoken";
import { z } from "zod";
import { parseAuthEnv } from "../../config/env.js";
import { Role } from "../../generated/prisma/enums.js";

const tokenPayloadSchema = z.object({
  id: z.string().uuid(),
  role: z.enum(Role),
  tokenVersion: z.number().int().nonnegative(),
});

export type AccessTokenPayload = z.infer<typeof tokenPayloadSchema>;

export function signAccessToken(payload: AccessTokenPayload): string {
  const { JWT_SECRET } = parseAuthEnv();
  return jwt.sign(
    {
      id: payload.id,
      role: payload.role,
      tokenVersion: payload.tokenVersion,
    },
    JWT_SECRET,
    {
      algorithm: "HS256",
      expiresIn: "1h",
    },
  );
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const { JWT_SECRET } = parseAuthEnv();
  const decoded = jwt.verify(token, JWT_SECRET, {
    algorithms: ["HS256"],
  });
  return tokenPayloadSchema.parse(decoded);
}
