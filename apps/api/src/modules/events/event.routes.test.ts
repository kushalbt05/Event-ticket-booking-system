import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { createTestEvent, createTestUser } from "../../test/factories.js";

beforeEach(async () => {
  await prisma.booking.deleteMany();
  await prisma.event.deleteMany();
  await prisma.user.deleteMany();
});

describe("GET /api/events", () => {
  it("returns only upcoming, active events in start-time order", async () => {
    const { token } = await createTestUser();
    await createTestEvent({ name: "Later show", startsAt: new Date(Date.now() + 3 * 86400000) });
    await createTestEvent({ name: "Sooner show", startsAt: new Date(Date.now() + 86400000) });
    await createTestEvent({ name: "Past show", startsAt: new Date(Date.now() - 86400000) });
    await createTestEvent({ name: "Archived show", isArchived: true });

    const response = await request(app)
      .get("/api/events")
      .set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.events.map((event: { name: string }) => event.name)).toEqual([
      "Sooner show",
      "Later show",
    ]);
  });
});

describe("GET /api/events/search", () => {
  it("combines name, venue, category, date, and price filters", async () => {
    const { token } = await createTestUser();
    const now = Date.now();
    const matchingEvent = await createTestEvent({
      name: "Jazz by the River",
      venue: "River Hall",
      category: "concert",
      startsAt: new Date(now + 7 * 86400000),
      priceInMinorUnits: 240000,
    });
    await createTestEvent({
      name: "Jazz by the River",
      venue: "River Hall",
      category: "concert",
      startsAt: new Date(now + 10 * 86400000),
      priceInMinorUnits: 240000,
    });
    await createTestEvent({
      name: "Jazz by the River",
      venue: "River Hall",
      category: "concert",
      startsAt: new Date(now + 7 * 86400000),
      priceInMinorUnits: 260000,
    });

    const response = await request(app)
      .get("/api/events/search")
      .query({
        name: "jazz",
        venue: "river",
        category: "concert",
        from: new Date(now + 6 * 86400000).toISOString(),
        to: new Date(now + 8 * 86400000).toISOString(),
        minPrice: "200000",
        maxPrice: "250000",
      })
      .set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.events.map((event: { id: string }) => event.id)).toEqual([matchingEvent.id]);
  });

  it("rejects malformed date and price filters", async () => {
    const { token } = await createTestUser();
    const response = await request(app)
      .get("/api/events/search")
      .query({ from: "not-a-date", minPrice: "-1" })
      .set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(400);
    expect(response.body.error).toEqual(expect.any(String));
  });
});

describe("POST /api/events", () => {
  const eventPayload = {
    eventCode: "FEST-2027",
    name: "Spring Music Festival",
    venue: "Lakeside Grounds",
    category: "concert",
    startsAt: "2027-05-16T18:30:00.000Z",
    priceInMinorUnits: 350000,
    totalSeats: 900,
  };

  it("lets an admin create an event with all seats available", async () => {
    const { token } = await createTestUser("ADMIN");

    const response = await request(app)
      .post("/api/events")
      .set("Authorization", `Bearer ${token}`)
      .send(eventPayload);

    expect(response.status).toBe(201);
    expect(response.body.event).toMatchObject({
      eventCode: "FEST-2027",
      totalSeats: 900,
      availableSeats: 900,
      priceInMinorUnits: 350000,
    });
  });

  it("rejects event creation by a regular user", async () => {
    const { token } = await createTestUser("USER");

    const response = await request(app)
      .post("/api/events")
      .set("Authorization", `Bearer ${token}`)
      .send(eventPayload);

    expect(response.status).toBe(403);
  });

  it("rejects a duplicate event code with a clear conflict", async () => {
    const { token } = await createTestUser("ADMIN");
    await createTestEvent({ eventCode: "FEST-2027" });

    const response = await request(app)
      .post("/api/events")
      .set("Authorization", `Bearer ${token}`)
      .send(eventPayload);

    expect(response.status).toBe(409);
    expect(response.body.error).toMatch(/event code/i);
  });
});

describe("PUT /api/events/:id", () => {
  it("lets an admin update event details without changing seat counts", async () => {
    const { token } = await createTestUser("ADMIN");
    const event = await createTestEvent({ totalSeats: 120, availableSeats: 90 });

    const response = await request(app)
      .put(`/api/events/${event.id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({
        eventCode: "UPDATED-CODE",
        name: "Updated Jazz Night",
        venue: "New River Hall",
        category: "concert",
        startsAt: "2027-08-19T19:00:00.000Z",
        priceInMinorUnits: 275000,
        currency: "INR",
      });

    expect(response.status).toBe(200);
    expect(response.body.event).toMatchObject({
      eventCode: "UPDATED-CODE",
      name: "Updated Jazz Night",
      totalSeats: 120,
      availableSeats: 90,
    });
  });

  it("rejects changing an event code to one already in use", async () => {
    const { token } = await createTestUser("ADMIN");
    await createTestEvent({ eventCode: "TAKEN-CODE" });
    const event = await createTestEvent({ eventCode: "AVAILABLE-CODE" });

    const response = await request(app)
      .put(`/api/events/${event.id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({
        eventCode: "TAKEN-CODE",
        name: event.name,
        venue: event.venue,
        category: event.category,
        startsAt: event.startsAt.toISOString(),
        priceInMinorUnits: event.priceInMinorUnits,
        currency: event.currency,
      });

    expect(response.status).toBe(409);
    expect(response.body.error).toMatch(/event code/i);
  });
});

describe("DELETE /api/events/:id", () => {
  it("preserves an event and its booking history when bookings exist", async () => {
    const { token } = await createTestUser("ADMIN");
    const buyer = await createTestUser("USER");
    const event = await createTestEvent();
    await prisma.booking.create({
      data: {
        userId: buyer.user.id,
        eventId: event.id,
        tickets: 2,
        totalPriceInMinorUnits: 480000,
        currency: "INR",
      },
    });

    const response = await request(app)
      .delete(`/api/events/${event.id}`)
      .set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(409);
    expect(await prisma.event.findUnique({ where: { id: event.id } })).not.toBeNull();
    expect(await prisma.booking.count({ where: { eventId: event.id } })).toBe(1);
  });
});

describe("POST /api/events/:id/add-seats", () => {
  it("adds seats to both total and available inventory", async () => {
    const { token } = await createTestUser("ADMIN");
    const event = await createTestEvent({ totalSeats: 120, availableSeats: 90 });

    const response = await request(app)
      .post(`/api/events/${event.id}/add-seats`)
      .set("Authorization", `Bearer ${token}`)
      .send({ seats: 50 });

    expect(response.status).toBe(200);
    expect(response.body.event).toMatchObject({ totalSeats: 170, availableSeats: 140 });
  });

  it.each([0, -1, 1.5, "2"])("rejects invalid added seat count %s without changing inventory", async (seats) => {
    const { token } = await createTestUser("ADMIN");
    const event = await createTestEvent({ totalSeats: 120, availableSeats: 90 });

    const response = await request(app)
      .post(`/api/events/${event.id}/add-seats`)
      .set("Authorization", `Bearer ${token}`)
      .send({ seats });

    expect(response.status).toBe(400);
    const unchangedEvent = await prisma.event.findUniqueOrThrow({ where: { id: event.id } });
    expect(unchangedEvent).toMatchObject({ totalSeats: 120, availableSeats: 90 });
  });
});
