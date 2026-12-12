import { readFileSync } from "node:fs";
import { parse } from "dotenv";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { createTestEvent, createTestUser } from "../../test/factories.js";

beforeEach(async () => {
  vi.stubEnv("VITE_BOOKING_MODE", "direct");
  await prisma.booking.deleteMany();
  await prisma.event.deleteMany();
  await prisma.user.deleteMany();
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/events/:id/book", () => {
  const exampleMode = parse(readFileSync(new URL("../../../../../.env.example", import.meta.url))).VITE_BOOKING_MODE;

  it("accepts a quantity booking with the documented example configuration", async () => {
    vi.stubEnv("VITE_BOOKING_MODE", exampleMode);
    const { token } = await createTestUser();
    const event = await createTestEvent({ totalSeats: 4, availableSeats: 4 });
    const response = await request(app).post(`/api/events/${event.id}/book`)
      .set("Authorization", `Bearer ${token}`).send({ tickets: 2 });

    expect(response.status).toBe(201);
    expect(response.body.booking).toMatchObject({ tickets: 2, status: "CONFIRMED" });
    expect(response.body.booking.event.availableSeats).toBe(2);
  });

  it("requires payment in production even if the local assessment mode is configured", async () => {
    vi.stubEnv("VITE_BOOKING_MODE", "direct");
    vi.stubEnv("NODE_ENV", "production");
    const { token } = await createTestUser();
    const event = await createTestEvent();
    const response = await request(app).post(`/api/events/${event.id}/book`)
      .set("Authorization", `Bearer ${token}`).send({ tickets: 1 });

    expect(response.status).toBe(409);
    expect(response.body.error).toMatch(/payment/i);
    expect(await prisma.booking.count({ where: { eventId: event.id } })).toBe(0);
  });

  it("requires online payment unless direct booking mode is enabled", async () => {
    vi.stubEnv("VITE_BOOKING_MODE", "");
    const { token } = await createTestUser();
    const event = await createTestEvent();
    const response = await request(app).post(`/api/events/${event.id}/book`)
      .set("Authorization", `Bearer ${token}`).send({ tickets: 1 });
    expect(response.status).toBe(409);
    expect(response.body.error).toMatch(/payment/i);
    expect(await prisma.booking.count({ where: { eventId: event.id } })).toBe(0);
  });
  it("books whole tickets, stores the price at booking time, and decrements available seats", async () => {
    const { user, token } = await createTestUser();
    const event = await createTestEvent({ totalSeats: 10, availableSeats: 10, priceInMinorUnits: 240000 });

    const response = await request(app)
      .post(`/api/events/${event.id}/book`)
      .set("Authorization", `Bearer ${token}`)
      .send({ tickets: 4 });

    expect(response.status).toBe(201);
    expect(response.body.booking).toMatchObject({
      userId: user.id,
      eventId: event.id,
      tickets: 4,
      totalPriceInMinorUnits: 960000,
      currency: "INR",
      status: "CONFIRMED",
    });
    expect(response.body.booking.bookedAt).toEqual(expect.any(String));
    expect((await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).availableSeats).toBe(6);
  });

  it.each([0, -1, 1.5, "2", null])("rejects invalid ticket count %s without changing inventory", async (tickets) => {
    const { token } = await createTestUser();
    const event = await createTestEvent({ totalSeats: 10, availableSeats: 10 });

    const response = await request(app)
      .post(`/api/events/${event.id}/book`)
      .set("Authorization", `Bearer ${token}`)
      .send({ tickets });

    expect(response.status).toBe(400);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).availableSeats).toBe(10);
    expect(await prisma.booking.count({ where: { eventId: event.id } })).toBe(0);
  });

  it("rejects a request larger than available inventory without changing seats", async () => {
    const { token } = await createTestUser();
    const event = await createTestEvent({ totalSeats: 10, availableSeats: 3 });

    const response = await request(app)
      .post(`/api/events/${event.id}/book`)
      .set("Authorization", `Bearer ${token}`)
      .send({ tickets: 4 });

    expect(response.status).toBe(409);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).availableSeats).toBe(3);
    expect(await prisma.booking.count({ where: { eventId: event.id } })).toBe(0);
  });

  it("rejects booking an event whose start time has passed", async () => {
    const { token } = await createTestUser();
    const event = await createTestEvent({ startsAt: new Date(Date.now() - 1000) });

    const response = await request(app)
      .post(`/api/events/${event.id}/book`)
      .set("Authorization", `Bearer ${token}`)
      .send({ tickets: 1 });

    expect(response.status).toBe(409);
    expect(response.body.error).toMatch(/started|past/i);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).availableSeats).toBe(event.availableSeats);
  });

  it("allows only one booking when two requests compete for the final seat", async () => {
    const first = await createTestUser();
    const second = await createTestUser();
    const event = await createTestEvent({ totalSeats: 1, availableSeats: 1 });

    const responses = await Promise.all([
      request(app).post(`/api/events/${event.id}/book`).set("Authorization", `Bearer ${first.token}`).send({ tickets: 1 }),
      request(app).post(`/api/events/${event.id}/book`).set("Authorization", `Bearer ${second.token}`).send({ tickets: 1 }),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).availableSeats).toBe(0);
    expect(await prisma.booking.count({ where: { eventId: event.id, status: "CONFIRMED" } })).toBe(1);
  });
});

describe("GET /api/bookings/me", () => {
  it("shows the logged-in user's bookings with the saved amount, not today's event price", async () => {
    const owner = await createTestUser();
    await createTestUser();
    const event = await createTestEvent({ priceInMinorUnits: 240000 });
    const bookingResponse = await request(app)
      .post(`/api/events/${event.id}/book`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ tickets: 2 });
    expect(bookingResponse.status).toBe(201);

    await prisma.event.update({ where: { id: event.id }, data: { priceInMinorUnits: 350000 } });

    const response = await request(app)
      .get("/api/bookings/me")
      .set("Authorization", `Bearer ${owner.token}`);

    expect(response.status).toBe(200);
    expect(response.body.bookings).toHaveLength(1);
    expect(response.body.bookings[0]).toMatchObject({
      id: bookingResponse.body.booking.id,
      totalPriceInMinorUnits: 480000,
      event: { priceInMinorUnits: 350000 },
    });
  });
});

describe("POST /api/bookings/:id/cancel", () => {
  async function prepareBooking() {
    const owner = await createTestUser();
    const event = await createTestEvent({ totalSeats: 10, availableSeats: 7 });
    const booking = await prisma.booking.create({
      data: {
        userId: owner.user.id,
        eventId: event.id,
        tickets: 3,
        totalPriceInMinorUnits: 720000,
        currency: "INR",
      },
    });
    return { owner, event, booking };
  }

  it("lets the owner cancel before the event and restores the booked seats", async () => {
    const { owner, event, booking } = await prepareBooking();
    await prisma.event.update({ where: { id: event.id }, data: { startsAt: new Date(Date.now() + 60 * 60 * 1000) } });

    const response = await request(app)
      .post(`/api/bookings/${booking.id}/cancel`)
      .set("Authorization", `Bearer ${owner.token}`);

    expect(response.status).toBe(200);
    expect(response.body.booking.status).toBe("CANCELLED");
    expect((await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).availableSeats).toBe(10);
  });

  it("prevents another user from cancelling the booking", async () => {
    const { event, booking } = await prepareBooking();
    const otherUser = await createTestUser();

    const response = await request(app)
      .post(`/api/bookings/${booking.id}/cancel`)
      .set("Authorization", `Bearer ${otherUser.token}`);

    expect(response.status).toBe(403);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).availableSeats).toBe(7);
  });

  it("does not allow cancellation after the event has started", async () => {
    const { owner, event, booking } = await prepareBooking();
    await prisma.event.update({ where: { id: event.id }, data: { startsAt: new Date(Date.now() - 1000) } });

    const response = await request(app)
      .post(`/api/bookings/${booking.id}/cancel`)
      .set("Authorization", `Bearer ${owner.token}`);

    expect(response.status).toBe(409);
    expect(response.body.error).toMatch(/started|past/i);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).availableSeats).toBe(7);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe("CONFIRMED");
  });

  it("cannot cancel twice or restore seats twice", async () => {
    const { owner, event, booking } = await prepareBooking();
    const cancel = () => request(app)
      .post(`/api/bookings/${booking.id}/cancel`)
      .set("Authorization", `Bearer ${owner.token}`);

    expect((await cancel()).status).toBe(200);
    const secondResponse = await cancel();

    expect(secondResponse.status).toBe(409);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).availableSeats).toBe(10);
  });

  it("restores seats at most once when two cancellation requests race", async () => {
    const { owner, event, booking } = await prepareBooking();
    const sendCancel = () => request(app)
      .post(`/api/bookings/${booking.id}/cancel`)
      .set("Authorization", `Bearer ${owner.token}`);

    const responses = await Promise.all([sendCancel(), sendCancel()]);

    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).availableSeats).toBe(10);
    expect(await prisma.booking.count({ where: { id: booking.id, status: "CANCELLED" } })).toBe(1);
  });
});
