import bcrypt from "bcryptjs";
import { prisma } from "../lib/prisma.js";

function futureUtcDate(daysFromNow: number, hourUtc: number): Date {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + daysFromNow);
  date.setUTCHours(hourUtc, 0, 0, 0);
  return date;
}

export async function seedInitialData(): Promise<void> {
  const adminName = process.env.ADMIN_NAME?.trim() || "Assessment Admin";
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD;
  const currency = (process.env.CURRENCY ?? "INR").trim().toUpperCase();

  if (!adminEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) {
    throw new Error("Set ADMIN_EMAIL to a valid email address before seeding.");
  }
  if (!adminPassword || adminPassword.length < 8 || Buffer.byteLength(adminPassword, "utf8") > 72) {
    throw new Error("Set ADMIN_PASSWORD to a password between 8 characters and 72 bytes before seeding.");
  }
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new Error("CURRENCY must be a three-letter currency code.");
  }

  const passwordHash = await bcrypt.hash(adminPassword, 12);
  await prisma.user.upsert({
    where: { email: adminEmail },
    create: { name: adminName, email: adminEmail, passwordHash, role: "ADMIN" },
    update: { name: adminName, passwordHash, role: "ADMIN" },
  });

  const demoEvents = [
    {
      eventCode: "DEMO-JAZZ",
      name: "Music Concert",
      venue: "Lakeside Amphitheatre",
      category: "concert",
      startsAt: futureUtcDate(5, 18),
      priceInMinorUnits: 159900,
      totalSeats: 180,
    },
    {
      eventCode: "DEMO-TECH",
      name: "Future Makers Conference",
      venue: "Meridian Convention Hall",
      category: "conference",
      startsAt: futureUtcDate(12, 9),
      priceInMinorUnits: 159900,
      totalSeats: 240,
    },
    {
      eventCode: "DEMO-THEATRE",
      name: "Stories on Stage",
      venue: "Old Town Playhouse",
      category: "theatre",
      startsAt: futureUtcDate(20, 17),
      priceInMinorUnits: 99900,
      totalSeats: 120,
    },
  ];

  for (const demoEvent of demoEvents) {
    const { totalSeats, ...details } = demoEvent;
    await prisma.event.upsert({
      where: { eventCode: demoEvent.eventCode },
      create: {
        ...details,
        currency,
        totalSeats,
        availableSeats: totalSeats,
        isDemo: true,
      },
      update: {
        ...details,
        currency,
        isDemo: true,
      },
    });
  }
}
