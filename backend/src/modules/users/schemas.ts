import { z } from "zod";
import { STAFF_ROLES } from "../auth/permissions.js";

export const createUserSchema = z
  .object({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email("Valid email is required")
      .max(255, "Email must be at most 255 characters"),
    password: z
      .string()
      .min(10, "Password must be at least 10 characters")
      .max(128, "Password must be at most 128 characters"),
    role: z.enum(STAFF_ROLES),
  })
  .strict();

export type CreateUserInput = z.infer<typeof createUserSchema>;
