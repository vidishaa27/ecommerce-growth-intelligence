import type { PrismaClient } from "../../generated/prisma/client.js";
import { Role } from "../../generated/prisma/enums.js";
import { bumpAnalyticsCacheVersion } from "../../lib/cache.js";
import { AppError } from "../../lib/errors.js";
import { signAccessToken } from "./jwt.js";
import { hashPassword, verifyPassword } from "./password.js";
import type { LoginInput, RegisterInput } from "./schemas.js";

export async function registerCustomer(
  prisma: PrismaClient,
  input: RegisterInput,
) {
  const passwordHash = await hashPassword(input.password);

  const registered = await prisma.$transaction(async (tx) => {
    const seqRows = await tx.$queryRaw<Array<{ nextval: bigint }>>`
      SELECT nextval('customer_code_seq')
    `;
    const nextVal = seqRows[0]?.nextval;
    if (nextVal === undefined) {
      throw new Error("Failed to generate customer code");
    }
    const customerCode = `CUST-${String(nextVal).padStart(6, "0")}`;

    const user = await tx.user.create({
      data: {
        email: input.email,
        passwordHash,
        role: Role.CUSTOMER,
      },
      select: {
        id: true,
        email: true,
        role: true,
      },
    });

    const customer = await tx.customer.create({
      data: {
        customerCode,
        userId: user.id,
        name: input.name,
        email: input.email,
        phone: input.phone ?? null,
        city: input.city ?? null,
        state: input.state ?? null,
        signupDate: new Date(),
        isSynthetic: false,
      },
      select: {
        id: true,
        customerCode: true,
        name: true,
        email: true,
        phone: true,
        city: true,
        state: true,
      },
    });

    return { user, customer };
  });

  await bumpAnalyticsCacheVersion();
  return registered;
}

export async function loginUser(prisma: PrismaClient, input: LoginInput) {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: {
      id: true,
      email: true,
      passwordHash: true,
      role: true,
      isActive: true,
      tokenVersion: true,
    },
  });

  const passwordValid = await verifyPassword(user?.passwordHash, input.password);

  if (!user || !passwordValid || !user.isActive) {
    throw new AppError(
      401,
      "INVALID_CREDENTIALS",
      "Invalid email or password",
    );
  }

  const accessToken = signAccessToken({
    id: user.id,
    role: user.role,
    tokenVersion: user.tokenVersion,
  });

  return {
    accessToken,
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
    },
  };
}

export async function logoutUser(prisma: PrismaClient, userId: string) {
  await prisma.user.update({
    where: { id: userId },
    data: { tokenVersion: { increment: 1 } },
  });
}

export async function getCurrentUser(prisma: PrismaClient, userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      role: true,
      isActive: true,
      createdAt: true,
      customer: {
        select: {
          id: true,
          customerCode: true,
          name: true,
          email: true,
          phone: true,
          city: true,
          state: true,
          signupDate: true,
        },
      },
    },
  });

  if (!user) {
    throw new AppError(401, "UNAUTHORIZED", "Invalid or expired token");
  }

  return user;
}
