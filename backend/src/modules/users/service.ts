import type { PrismaClient } from "../../generated/prisma/client.js";
import { hashPassword } from "../auth/password.js";
import type { CreateUserInput } from "./schemas.js";

export async function createStaffUser(
  prisma: PrismaClient,
  input: CreateUserInput,
) {
  const passwordHash = await hashPassword(input.password);

  return prisma.user.create({
    data: {
      email: input.email,
      passwordHash,
      role: input.role,
    },
    select: {
      id: true,
      email: true,
      role: true,
      isActive: true,
      createdAt: true,
    },
  });
}
