import bcrypt from "bcryptjs";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../../app.js";
import { prisma } from "../../lib/prisma.js";

beforeEach(async () => {
  await prisma.booking.deleteMany();
  await prisma.event.deleteMany();
  await prisma.user.deleteMany();
});

describe("POST /api/auth/register", () => {
  it("creates a user account and returns a bearer token", async () => {
    const response = await request(app).post("/api/auth/register").send({
      name: "Asha Rao",
      email: "REGISTER-SUCCESS@example.com",
      password: "correct-horse-battery",
    });

    expect(response.status).toBe(201);
    expect(response.body.user).toMatchObject({
      name: "Asha Rao",
      email: "register-success@example.com",
      role: "USER",
    });
    expect(response.body.user.passwordHash).toBeUndefined();
    expect(response.body.token).toEqual(expect.any(String));

    const savedUser = await prisma.user.findUnique({ where: { email: "register-success@example.com" } });
    expect(savedUser?.passwordHash).not.toBe("correct-horse-battery");
    expect(savedUser?.passwordHash).toMatch(/^\$2[aby]\$12\$/);
  });

  it("rejects invalid registration fields with a clear validation error", async () => {
    const response = await request(app).post("/api/auth/register").send({
      name: " ",
      email: "not-an-email",
      password: "short",
    });

    expect(response.status).toBe(400);
    expect(response.body.error).toEqual(expect.any(String));
  });

  it("does not allow a public registration request to grant an admin role", async () => {
    const response = await request(app).post("/api/auth/register").send({
      name: "Asha Rao",
      email: "role-escalation@example.com",
      password: "correct-horse-battery",
      role: "ADMIN",
    });

    expect(response.status).toBe(201);
    expect(response.body.user.role).toBe("USER");
  });

  it("rejects an email address that is already registered", async () => {
    await prisma.user.create({
      data: {
        name: "Existing account",
        email: "asha@example.com",
        passwordHash: await bcrypt.hash("correct-horse-battery", 12),
      },
    });

    const response = await request(app).post("/api/auth/register").send({
      name: "Asha Rao",
      email: "ASHA@example.com",
      password: "correct-horse-battery",
    });

    expect(response.status).toBe(409);
    expect(response.body.error).toMatch(/already exists/i);
  });
});

describe("POST /api/auth/login", () => {
  it("returns a bearer token for valid credentials", async () => {
    await prisma.user.create({
      data: {
        name: "Asha Rao",
        email: "login@example.com",
        passwordHash: await bcrypt.hash("correct-horse-battery", 12),
      },
    });

    const response = await request(app).post("/api/auth/login").send({
      email: "LOGIN@example.com",
      password: "correct-horse-battery",
    });

    expect(response.status).toBe(200);
    expect(response.body.user.email).toBe("login@example.com");
    expect(response.body.token).toEqual(expect.any(String));
  });

  it("rejects an incorrect password without revealing whether the email exists", async () => {
    await prisma.user.create({
      data: {
        name: "Asha Rao",
        email: "wrong-password@example.com",
        passwordHash: await bcrypt.hash("correct-horse-battery", 12),
      },
    });

    const response = await request(app).post("/api/auth/login").send({
      email: "wrong-password@example.com",
      password: "wrong-password",
    });

    expect(response.status).toBe(401);
    expect(response.body.error).toBe("Email or password is incorrect.");
  });
});
