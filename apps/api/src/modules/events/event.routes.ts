import { Router } from "express";
import type { Request } from "express";
import type { Prisma } from "../../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { requireRole } from "../auth/auth.middleware.js";
import { HttpError } from "../../shared/http-error.js";
import { isTheatre, occupiedSeats, seatLabels } from "./theatre-seats.js";
import { cricketStandAvailability, isCricketEvent, parseStandIds, parseStandSeatIds, standSeatLabels } from "./cricket-stands.js";

export const eventRouter = Router();

eventRouter.get("/:id/seats", async (request, response) => {
  const event = await prisma.event.findUnique({ where: { id: request.params.id } });
  if (!event || event.isArchived) throw new HttpError(404, "Event not found.");
  if (!isTheatre(event.category)) throw new HttpError(400, "Seat selection is available only for theatre and movie events.");
  const bookings = await prisma.booking.findMany({ where: { eventId: event.id, status: "CONFIRMED" }, select: { seatIds: true } });
  response.json({ seats: seatLabels(event.totalSeats), occupied: occupiedSeats(event.totalSeats, event.availableSeats, bookings) });
});

eventRouter.get("/:id/stands", async (request, response) => {
  const event = await prisma.event.findUnique({ where: { id: request.params.id } });
  if (!event || event.isArchived) throw new HttpError(404, "Event not found.");
  if (!isCricketEvent(event)) throw new HttpError(400, "Stand selection is available only for cricket events.");
  const bookings = await prisma.booking.findMany({ where: { eventId: event.id, status: "CONFIRMED" }, select: { standId: true, standIds: true, standSeatIds: true, tickets: true } });
  const stands = cricketStandAvailability(event.totalSeats, event.availableSeats, bookings);
  response.json({ stands: stands.map((stand) => ({ ...stand, seats: standSeatLabels(stand.capacity), occupied: bookings.flatMap((booking) => { const seats = parseStandSeatIds(booking.standSeatIds); const ids = parseStandIds(booking.standIds); return seats.filter((seat) => ids[seats.indexOf(seat)] === stand.id || (!ids.length && booking.standId === stand.id)); }) })) });
});

async function includeCurrentUserTicketCounts<T extends { id: string }>(events: T[], userId: string) {
  if (events.length === 0) return [];
  const eventIds = events.map((event) => event.id);
  const [totals, popularity] = await Promise.all([prisma.booking.groupBy({
    by: ["eventId"],
    where: {
      userId,
      status: "CONFIRMED",
      eventId: { in: eventIds },
    },
    _sum: { tickets: true },
  }), prisma.booking.groupBy({
    by: ["eventId"],
    where: { status: "CONFIRMED", eventId: { in: eventIds } },
    _sum: { tickets: true },
  })]);
  const totalsByEvent = new Map(totals.map((item) => [item.eventId, item._sum.tickets ?? 0]));
  const ticketsSoldByEvent = new Map(popularity.map((item) => [item.eventId, item._sum.tickets ?? 0]));
  return events.map((event) => ({
    ...event,
    ticketsBookedByCurrentUser: totalsByEvent.get(event.id) ?? 0,
    ticketsSold: ticketsSoldByEvent.get(event.id) ?? 0,
  }));
}

eventRouter.get("/wishlist", async (request, response) => {
  const userId = request.authContext!.id;
  const saved = await prisma.savedEvent.findMany({
    where: { userId, event: { isArchived: false } },
    orderBy: [{ savedAt: "desc" }, { eventId: "asc" }],
    select: { event: true },
  });
  response.json({ events: await includeCurrentUserTicketCounts(saved.map(({ event }) => event), userId) });
});

eventRouter.get("/status", async (_request, response) => {
  const events = await prisma.event.findMany({
    where: { isArchived: false, startsAt: { lte: new Date() } },
    orderBy: { startsAt: "desc" },
  });
  response.json({ events });
});

eventRouter.get("/manage", requireRole("ADMIN"), async (_request, response) => {
  const events = await prisma.event.findMany({
    where: { isArchived: false },
    orderBy: { startsAt: "desc" },
  });
  response.json({ events });
});

eventRouter.put("/:id/wishlist", async (request, response) => {
  const userId = request.authContext!.id;
  const eventId = request.params.id;
  const event = await prisma.$transaction(async (transaction) => {
    const event = await transaction.event.findFirst({ where: { id: eventId, isArchived: false } });
    if (!event) throw new HttpError(404, "This event is no longer available.");
    await transaction.savedEvent.upsert({
      where: { userId_eventId: { userId, eventId } },
      create: { userId, eventId },
      update: {},
    });
    return event;
  });
  const [savedEvent] = await includeCurrentUserTicketCounts([event], userId);
  response.json({ event: savedEvent });
});

eventRouter.delete("/:id/wishlist", async (request, response) => {
  await prisma.savedEvent.deleteMany({
    where: { userId: request.authContext!.id, eventId: request.params.id },
  });
  response.status(204).end();
});

function stringFilter(request: Request, name: string): string | undefined {
  const value = request.query[name];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value.trim() || value.trim().length > 100) {
    throw new HttpError(400, `The ${name} filter must be a non-empty string of at most 100 characters.`);
  }
  return value.trim();
}

function dateFilter(request: Request, name: string): Date | undefined {
  const value = stringFilter(request, name);
  if (value === undefined) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new HttpError(400, `The ${name} filter must be a valid date and time.`);
  }
  return date;
}

function priceFilter(request: Request, name: string): number | undefined {
  const value = stringFilter(request, name);
  if (value === undefined) return undefined;
  const price = Number(value);
  if (!Number.isSafeInteger(price) || price < 0) {
    throw new HttpError(400, `The ${name} filter must be a non-negative integer in minor currency units.`);
  }
  return price;
}

function parseEndTime(value: unknown, startsAt: Date) {
  if (value === undefined || value === null) return value;
  const endsAt = typeof value === "string" && value.length <= 64 ? new Date(value) : null;
  if (!endsAt || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
    throw new HttpError(400, "The end time must be later than the start time.");
  }
  return endsAt;
}

function parseNewEvent(body: unknown) {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new HttpError(400, "An event object is required.");
  }

  const input = body as Record<string, unknown>;
  const requiredString = (key: string, maximumLength: number): string => {
    const value = input[key];
    if (typeof value !== "string" || !value.trim() || value.trim().length > maximumLength) {
      throw new HttpError(400, `${key} must be a non-empty string of at most ${maximumLength} characters.`);
    }
    return value.trim();
  };

  const eventCode = requiredString("eventCode", 64).toUpperCase();
  const startsAtText = requiredString("startsAt", 64);
  const startsAt = new Date(startsAtText);
  if (Number.isNaN(startsAt.getTime())) {
    throw new HttpError(400, "startsAt must be a valid date and time.");
  }

  const priceInMinorUnits = input.priceInMinorUnits;
  if (!Number.isSafeInteger(priceInMinorUnits) || (priceInMinorUnits as number) < 0) {
    throw new HttpError(400, "priceInMinorUnits must be a non-negative whole number.");
  }

  const totalSeats = input.totalSeats;
  if (!Number.isSafeInteger(totalSeats) || (totalSeats as number) < 1) {
    throw new HttpError(400, "totalSeats must be a whole number of at least one.");
  }

  const currency = typeof input.currency === "string" ? input.currency.trim().toUpperCase() : (process.env.CURRENCY ?? "INR");
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new HttpError(400, "currency must be a three-letter currency code.");
  }

  return {
    eventCode,
    name: requiredString("name", 120),
    venue: requiredString("venue", 120),
    category: requiredString("category", 40).toLowerCase(),
    startsAt,
    endsAt: parseEndTime(input.endsAt, startsAt),
    priceInMinorUnits: priceInMinorUnits as number,
    currency,
    totalSeats: totalSeats as number,
  };
}

function parseEventUpdate(body: unknown) {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new HttpError(400, "An event object is required.");
  }

  const input = body as Record<string, unknown>;
  const requiredString = (key: string, maximumLength: number): string => {
    const value = input[key];
    if (typeof value !== "string" || !value.trim() || value.trim().length > maximumLength) {
      throw new HttpError(400, `${key} must be a non-empty string of at most ${maximumLength} characters.`);
    }
    return value.trim();
  };

  const startsAt = new Date(requiredString("startsAt", 64));
  if (Number.isNaN(startsAt.getTime())) {
    throw new HttpError(400, "startsAt must be a valid date and time.");
  }
  const priceInMinorUnits = input.priceInMinorUnits;
  if (!Number.isSafeInteger(priceInMinorUnits) || (priceInMinorUnits as number) < 0) {
    throw new HttpError(400, "priceInMinorUnits must be a non-negative whole number.");
  }
  const currency = typeof input.currency === "string" ? input.currency.trim().toUpperCase() : (process.env.CURRENCY ?? "INR");
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new HttpError(400, "currency must be a three-letter currency code.");
  }

  return {
    eventCode: requiredString("eventCode", 64).toUpperCase(),
    name: requiredString("name", 120),
    venue: requiredString("venue", 120),
    category: requiredString("category", 40).toLowerCase(),
    startsAt,
    endsAt: parseEndTime(input.endsAt, startsAt),
    priceInMinorUnits: priceInMinorUnits as number,
    currency,
  };
}

eventRouter.post("/", requireRole("ADMIN"), async (request, response) => {
  const input = parseNewEvent(request.body);
  try {
    const event = await prisma.event.create({
      data: {
        ...input,
        availableSeats: input.totalSeats,
      },
    });
    response.status(201).json({ event });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      throw new HttpError(409, "An event with this event code already exists.");
    }
    throw error;
  }
});

eventRouter.put("/:id/end-time", requireRole("ADMIN"), async (request, response) => {
  const endTime: unknown = request.body?.endsAt;
  if (typeof endTime !== "string" || !endTime.trim()) {
    throw new HttpError(400, "Enter the event end date and time.");
  }
  const event = await prisma.$transaction(async (transaction) => {
    const current = await transaction.event.findFirst({
      where: { id: request.params.id, isArchived: false },
      select: { id: true, startsAt: true },
    });
    if (!current) throw new HttpError(404, "Event not found.");
    return transaction.event.update({
      where: { id: current.id },
      data: { endsAt: parseEndTime(endTime, current.startsAt) },
    });
  });
  response.json({ event });
});

eventRouter.put("/:id", requireRole("ADMIN"), async (request, response) => {
  const data = parseEventUpdate(request.body);
  try {
    const event = await prisma.$transaction(async (transaction) => {
      const where = { id: request.params.id };
      if (data.endsAt === undefined) {
        const existing = await transaction.event.findUniqueOrThrow({ where, select: { endsAt: true } });
        if (existing.endsAt && existing.endsAt <= data.startsAt) {
          throw new HttpError(400, "The end time must be later than the start time.");
        }
      }
      return transaction.event.update({ where, data });
    });
    response.status(200).json({ event });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error) {
      if (error.code === "P2002") throw new HttpError(409, "An event with this event code already exists.");
      if (error.code === "P2025") throw new HttpError(404, "Event not found.");
    }
    throw error;
  }
});

eventRouter.delete("/:id", requireRole("ADMIN"), async (request, response) => {
  const existingEvent = await prisma.event.findUnique({ where: { id: request.params.id } });
  if (!existingEvent) throw new HttpError(404, "Event not found.");

  const bookingCount = await prisma.booking.count({ where: { eventId: existingEvent.id } });
  if (bookingCount > 0) {
    throw new HttpError(409, "This event has booking history and cannot be deleted.");
  }

  try {
    await prisma.event.delete({ where: { id: existingEvent.id } });
    response.status(204).end();
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2003") {
      throw new HttpError(409, "This event has booking history and cannot be deleted.");
    }
    throw error;
  }
});

eventRouter.post("/:id/add-seats", requireRole("ADMIN"), async (request, response) => {
  const body = request.body;
  const seats = typeof body === "object" && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>).seats
    : undefined;
  if (!Number.isSafeInteger(seats) || (seats as number) < 1) {
    throw new HttpError(400, "seats must be a whole number of at least one.");
  }

  const event = await prisma.$transaction(async (transaction) => {
    const updateResult = await transaction.event.updateMany({
      where: { id: request.params.id, isArchived: false },
      data: {
        totalSeats: { increment: seats as number },
        availableSeats: { increment: seats as number },
      },
    });
    if (updateResult.count !== 1) throw new HttpError(404, "Event not found.");
    return transaction.event.findUnique({ where: { id: request.params.id } });
  });

  response.status(200).json({ event });
});

eventRouter.get("/search", async (request, response) => {
  const name = stringFilter(request, "name");
  const venue = stringFilter(request, "venue");
  const category = stringFilter(request, "category");
  const from = dateFilter(request, "from");
  const to = dateFilter(request, "to");
  const minPrice = priceFilter(request, "minPrice");
  const maxPrice = priceFilter(request, "maxPrice");

  if (from && to && from > to) {
    throw new HttpError(400, "The from date must be before or equal to the to date.");
  }
  if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
    throw new HttpError(400, "The minimum price must be less than or equal to the maximum price.");
  }

  const startsAt: Prisma.DateTimeFilter = { gt: new Date() };
  if (from) startsAt.gte = from;
  if (to) startsAt.lte = to;

  const where: Prisma.EventWhereInput = {
    isArchived: false,
    startsAt,
    ...(name ? { name: { contains: name } } : {}),
    ...(venue ? { venue: { contains: venue } } : {}),
    ...(category ? { category: { equals: category.toLowerCase() } } : {}),
    ...(minPrice !== undefined || maxPrice !== undefined
      ? {
          priceInMinorUnits: {
            ...(minPrice !== undefined ? { gte: minPrice } : {}),
            ...(maxPrice !== undefined ? { lte: maxPrice } : {}),
          },
        }
      : {}),
  };

  const events = await prisma.event.findMany({ where, orderBy: { startsAt: "asc" } });
  response.status(200).json({ events: await includeCurrentUserTicketCounts(events, request.authContext!.id) });
});

eventRouter.get("/", async (request, response) => {
  const events = await prisma.event.findMany({
    where: {
      startsAt: { gt: new Date() },
      isArchived: false,
    },
    orderBy: { startsAt: "asc" },
  });

  response.status(200).json({ events: await includeCurrentUserTicketCounts(events, request.authContext!.id) });
});
