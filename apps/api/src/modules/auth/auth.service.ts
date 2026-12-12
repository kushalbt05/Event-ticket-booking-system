import bcrypt from "bcryptjs";
import { randomInt } from "node:crypto";
import jwt, { type SignOptions } from "jsonwebtoken";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../shared/http-error.js";
import type { PublicUser } from "./auth.types.js";

const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_BYTES = 72;

type Credentials = { name?: string; email: string; password: string };

function normalizePhoneNumber(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new HttpError(400, "Enter a valid phone number.");
  }
  const trimmed = value.trim();
  let digits = trimmed.replace(/\D/g, "");
  if (!trimmed.startsWith("+") && digits.length === 10) digits = `91${digits}`;
  const phoneNumber = `+${digits}`;
  if (!/^\+[1-9]\d{7,14}$/.test(phoneNumber)) {
    throw new HttpError(400, "Enter a valid phone number with country code.");
  }
  return phoneNumber;
}

function parsePhoneCredentials(body: unknown): { phoneNumber: string; password: string } {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new HttpError(400, "A JSON object is required.");
  }
  const input = body as Record<string, unknown>;
  const password = typeof input.password === "string" ? input.password : "";
  if (password.length < PASSWORD_MIN_LENGTH || Buffer.byteLength(password, "utf8") > PASSWORD_MAX_BYTES) {
    throw new HttpError(400, "Password must be at least 8 characters and no more than 72 bytes.");
  }
  return { phoneNumber: normalizePhoneNumber(input.phoneNumber), password };
}

function parseAccountIdentifier(body: unknown): { email?: string; phoneNumber?: string } {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new HttpError(400, "A JSON object is required.");
  }
  const identifier = (body as Record<string, unknown>).identifier;
  if (typeof identifier !== "string" || !identifier.trim()) {
    throw new HttpError(400, "Enter your email address or phone number.");
  }
  const value = identifier.trim();
  if (value.includes("@")) {
    const email = value.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      throw new HttpError(400, "Enter a valid email address or phone number.");
    }
    return { email };
  }
  return { phoneNumber: normalizePhoneNumber(value) };
}

function parseCredentials(body: unknown, registering: boolean): Credentials {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new HttpError(400, "A JSON object is required.");
  }

  const input = body as Record<string, unknown>;
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  const password = typeof input.password === "string" ? input.password : "";
  const name = typeof input.name === "string" ? input.name.trim() : "";

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new HttpError(400, "Enter a valid email address.");
  }
  if (password.length < PASSWORD_MIN_LENGTH || Buffer.byteLength(password, "utf8") > PASSWORD_MAX_BYTES) {
    throw new HttpError(400, "Password must be at least 8 characters and no more than 72 bytes.");
  }
  if (registering && (name.length < 1 || name.length > 80)) {
    throw new HttpError(400, "Name must contain between 1 and 80 characters.");
  }

  return registering ? { name, email, password } : { email, password };
}

function tokenSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("JWT_SECRET must contain at least 32 characters.");
  }
  return secret;
}

function createToken(user: { id: string; role: string }): string {
  return jwt.sign({ role: user.role }, tokenSecret(), {
    subject: user.id,
    expiresIn: (process.env.JWT_EXPIRES_IN ?? "8h") as SignOptions["expiresIn"],
    algorithm: "HS256",
  });
}

function toPublicUser(user: { id: string; name: string; email: string; phoneNumber: string | null; role: string }): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phoneNumber: user.phoneNumber,
    role: user.role === "ADMIN" ? "ADMIN" : "USER",
  };
}

export async function registerAccount(body: unknown): Promise<{ user: PublicUser; token: string }> {
  const credentials = parseCredentials(body, true);
  const input = body as Record<string, unknown>;
  const phoneNumber = typeof input.phoneNumber === "string" && input.phoneNumber.trim()
    ? normalizePhoneNumber(input.phoneNumber)
    : null;
  const passwordHash = await bcrypt.hash(credentials.password, 12);

  try {
    const user = await prisma.user.create({
      data: {
        name: credentials.name!,
        email: credentials.email,
        phoneNumber,
        passwordHash,
        role: "USER",
      },
      select: { id: true, name: true, email: true, phoneNumber: true, role: true },
    });
    return { user: toPublicUser(user), token: createToken(user) };
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      throw new HttpError(409, "An account with this email or phone number already exists.");
    }
    throw error;
  }
}

export async function loginAccount(body: unknown): Promise<{ user: PublicUser; token: string }> {
  const credentials = parseCredentials(body, false);
  const user = await prisma.user.findUnique({ where: { email: credentials.email } });

  if (!user?.passwordHash || !(await bcrypt.compare(credentials.password, user.passwordHash))) {
    throw new HttpError(401, "Email or password is incorrect.");
  }

  return { user: toPublicUser(user), token: createToken(user) };
}

export async function loginWithPhone(body: unknown): Promise<{ user: PublicUser; token: string }> {
  const credentials = parsePhoneCredentials(body);
  const user = await prisma.user.findUnique({ where: { phoneNumber: credentials.phoneNumber } });
  if (!user?.passwordHash || !(await bcrypt.compare(credentials.password, user.passwordHash))) {
    throw new HttpError(401, "Phone number or password is incorrect.");
  }
  return { user: toPublicUser(user), token: createToken(user) };
}

export async function linkPhoneAccount(body: unknown): Promise<{ message: string }> {
  const credentials = parseCredentials(body, false);
  const input = body as Record<string, unknown>;
  const phoneNumber = normalizePhoneNumber(input.phoneNumber);
  const user = await prisma.user.findUnique({ where: { email: credentials.email } });
  if (!user?.passwordHash || !(await bcrypt.compare(credentials.password, user.passwordHash))) {
    throw new HttpError(401, "Email or password is incorrect.");
  }
  if (user.phoneNumber && user.phoneNumber !== phoneNumber) {
    throw new HttpError(409, "A phone number is already linked to this account.");
  }
  try {
    await prisma.user.update({ where: { id: user.id }, data: { phoneNumber } });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      throw new HttpError(409, "This phone number is linked to another account.");
    }
    throw error;
  }
  return { message: "Phone number linked. You can now sign in with your phone and password." };
}

export async function startPasswordReset(body: unknown): Promise<{ message: string; developmentCode?: string }> {
  if (process.env.NODE_ENV === "production") {
    throw new HttpError(503, "Password reset delivery is not configured for this deployment.");
  }
  const identifier = parseAccountIdentifier(body);
  const user = await prisma.user.findFirst({ where: identifier });
  const message = "If an account matches, a password reset code is ready.";
  if (!user) return { message };

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const now = new Date();
  await prisma.passwordResetCode.updateMany({
    where: { userId: user.id, consumedAt: null },
    data: { consumedAt: now },
  });
  await prisma.passwordResetCode.create({
    data: {
      userId: user.id,
      codeHash: await bcrypt.hash(code, 10),
      expiresAt: new Date(now.getTime() + 10 * 60 * 1000),
    },
  });
  return { message, developmentCode: code };
}

export async function completePasswordReset(body: unknown): Promise<{ message: string }> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new HttpError(400, "A JSON object is required.");
  }
  const input = body as Record<string, unknown>;
  const identifier = parseAccountIdentifier(body);
  const code = typeof input.code === "string" ? input.code.trim() : "";
  const newPassword = typeof input.newPassword === "string" ? input.newPassword : "";
  if (!/^\d{6}$/.test(code)) throw new HttpError(400, "Enter the 6-digit reset code.");
  if (newPassword.length < PASSWORD_MIN_LENGTH || Buffer.byteLength(newPassword, "utf8") > PASSWORD_MAX_BYTES) {
    throw new HttpError(400, "Password must be at least 8 characters and no more than 72 bytes.");
  }

  const user = await prisma.user.findFirst({ where: identifier });
  const now = new Date();
  const challenge = user ? await prisma.passwordResetCode.findFirst({
    where: { userId: user.id, consumedAt: null, expiresAt: { gt: now }, attempts: { lt: 5 } },
    orderBy: { createdAt: "desc" },
  }) : null;
  if (!user || !challenge) throw new HttpError(400, "The reset code is invalid or expired.");

  if (!(await bcrypt.compare(code, challenge.codeHash))) {
    await prisma.passwordResetCode.updateMany({
      where: { id: challenge.id, consumedAt: null, attempts: { lt: 5 } },
      data: { attempts: { increment: 1 } },
    });
    throw new HttpError(400, "The reset code is invalid or expired.");
  }

  const passwordHash = await bcrypt.hash(newPassword, 12);
  await prisma.$transaction(async (transaction) => {
    const claimed = await transaction.passwordResetCode.updateMany({
      where: { id: challenge.id, consumedAt: null, expiresAt: { gt: now }, attempts: { lt: 5 } },
      data: { consumedAt: now },
    });
    if (claimed.count !== 1) throw new HttpError(400, "The reset code is invalid or expired.");
    await transaction.user.update({ where: { id: user.id }, data: { passwordHash } });
    await transaction.passwordResetCode.updateMany({
      where: { userId: user.id, consumedAt: null },
      data: { consumedAt: now },
    });
  });
  return { message: "Password updated. Sign in with your new password." };
}
