import "../src/config/environment.js";
import { prisma } from "../src/lib/prisma.js";
import { seedInitialData } from "../src/seed/seed-data.js";

try {
  await seedInitialData();
  console.info("Created or updated the admin account and three synthetic demo events.");
} catch (error) {
  console.error("Database seeding failed:", error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
