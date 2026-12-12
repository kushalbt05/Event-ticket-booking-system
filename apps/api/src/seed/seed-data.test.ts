import bcrypt from "bcryptjs";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../lib/prisma.js";
import { seedInitialData } from "./seed-data.js";

beforeEach(async () => {
  await prisma.booking.deleteMany();
  await prisma.event.deleteMany();
  await prisma.user.deleteMany();
  process.env.ADMIN_NAME = "Local Assessment Admin";
  process.env.ADMIN_EMAIL = "seed-admin@example.test";
  process.env.ADMIN_PASSWORD = "local-admin-password-123";
  process.env.CURRENCY = "INR";
});

describe("seedInitialData", () => {
  it("creates a hashed admin account and clearly labeled synthetic upcoming events", async () => {
    await seedInitialData();

    const admin = await prisma.user.findUniqueOrThrow({ where: { email: "seed-admin@example.test" } });
    expect(admin.role).toBe("ADMIN");
    expect(admin.passwordHash).not.toBe("local-admin-password-123");
    expect(await bcrypt.compare("local-admin-password-123", admin.passwordHash)).toBe(true);

    const demoEvents = await prisma.event.findMany({ where: { isDemo: true } });
    expect(demoEvents.length).toBeGreaterThanOrEqual(3);
    expect(demoEvents.every((event) => event.name.startsWith("Demo:") && event.startsAt > new Date())).toBe(true);
    expect(demoEvents.every((event) => event.availableSeats === event.totalSeats)).toBe(true);
  });

  it("can run repeatedly without resetting inventory or duplicating events", async () => {
    await seedInitialData();
    const seededEvent = await prisma.event.findFirstOrThrow({ where: { isDemo: true } });
    await prisma.event.update({ where: { id: seededEvent.id }, data: { availableSeats: seededEvent.availableSeats - 2 } });

    await seedInitialData();

    expect(await prisma.user.count({ where: { email: "seed-admin@example.test" } })).toBe(1);
    expect(await prisma.event.count({ where: { isDemo: true } })).toBe(3);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: seededEvent.id } })).availableSeats).toBe(seededEvent.availableSeats - 2);
  });
});
