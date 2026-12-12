import jwt from "jsonwebtoken";
import { prisma } from "../lib/prisma.js";

export async function createTestUser(role: "USER" | "ADMIN" = "USER") {
  const user = await prisma.user.create({
    data: {
      name: `Test ${role}`,
      email: `${role.toLowerCase()}-${crypto.randomUUID()}@example.test`,
      passwordHash: "not-used-by-this-test",
      role,
    },
  });

  const token = jwt.sign({ role }, process.env.JWT_SECRET!, {
    subject: user.id,
    expiresIn: "5m",
    algorithm: "HS256",
  });

  return { user, token };
}

export async function createTestEvent(overrides: Partial<{
  eventCode: string;
  name: string;
  venue: string;
  category: string;
  startsAt: Date;
  priceInMinorUnits: number;
  currency: string;
  totalSeats: number;
  availableSeats: number;
  isDemo: boolean;
  isArchived: boolean;
}> = {}) {
  const defaults = {
    eventCode: `TEST-${crypto.randomUUID()}`,
    name: "Evening Jazz Session",
    venue: "River Hall",
    category: "concert",
    startsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    priceInMinorUnits: 240000,
    currency: "INR",
    totalSeats: 120,
    availableSeats: 120,
    isDemo: false,
    isArchived: false,
  };
  return prisma.event.create({ data: { ...defaults, ...overrides } });
}
