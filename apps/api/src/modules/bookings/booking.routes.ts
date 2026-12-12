import { createHash } from "node:crypto";
import { Router } from "express";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../shared/http-error.js";
import { isTheatre, parseSeatIds, seatPriceInMinorUnits } from "../events/theatre-seats.js";
import { CRICKET_STANDS, isCricketEvent, parseStandIds, parseStandSeatIds } from "../events/cricket-stands.js";

export const bookingRouter = Router();

const CANCELLATION_CUTOFF_MS = 24 * 60 * 60 * 1000;

async function issueRazorpayRefund(paymentId: string, amount: number, receipt: string, bookingId: string) {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) throw new HttpError(503, "Razorpay refunds are not configured. Contact the event administrator.");
  const response = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refund`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ amount, speed: "optimum", receipt, notes: { booking_id: bookingId, reason: "Ticket cancellation" } }),
  });
  const result = await response.json().catch(() => ({})) as { id?: string; status?: string; error?: { description?: string } };
  if (!response.ok || !result.id) {
    console.error("Razorpay refund request failed:", response.status, result.error?.description ?? "Unknown provider error");
    throw new HttpError(502, "Razorpay could not start the refund, so the tickets were not cancelled. Please try again.");
  }
  return { id: result.id, status: result.status ?? "pending" };
}

function directBookingEnabled() {
  return process.env.NODE_ENV !== "production" && process.env.VITE_BOOKING_MODE === "direct";
}

bookingRouter.post("/events/:id/book", async (request, response) => {
  if (!directBookingEnabled()) {
    throw new HttpError(409, "Online payment is required before tickets can be booked. Start checkout to create a Razorpay order.");
  }
  const tickets: unknown = request.body?.tickets;
  if (typeof tickets !== "number" || !Number.isSafeInteger(tickets) || tickets < 1) {
    throw new HttpError(400, "tickets must be a whole number of at least one.");
  }
  const userId = request.authContext!.id;
  const eventId = request.params.id;
  const booking = await prisma.$transaction(async (transaction) => {
    const event = await transaction.event.findUnique({ where: { id: eventId } });
    if (!event || event.isArchived) throw new HttpError(404, "Event not found.");
    if (event.startsAt <= new Date()) throw new HttpError(409, "This event has already started.");
    if (tickets > event.availableSeats) throw new HttpError(409, "There are not enough available seats.");
    const existing = await transaction.booking.aggregate({
      where: { userId, eventId, status: "CONFIRMED" },
      _sum: { tickets: true },
    });
    if ((existing._sum.tickets ?? 0) + tickets > 3) {
      throw new HttpError(409, "Your booking account is limited to 3 tickets for this event.");
    }
    const bookedAt = new Date();
    const inventory = await transaction.event.updateMany({
      where: { id: eventId, availableSeats: { gte: tickets }, startsAt: { gt: bookedAt }, isArchived: false },
      data: { availableSeats: { decrement: tickets } },
    });
    if (inventory.count !== 1) throw new HttpError(409, "This event is no longer available for booking.");
    return transaction.booking.create({
      data: { userId, eventId, tickets, totalPriceInMinorUnits: tickets * event.priceInMinorUnits, currency: event.currency, bookedAt },
      include: { event: true },
    });
  });
  response.status(201).json({ booking });
});

bookingRouter.get("/bookings/me", async (request, response) => {
  const bookings = await prisma.booking.findMany({
    where: { userId: request.authContext!.id },
    include: { event: true },
    orderBy: { bookedAt: "desc" },
  });
  response.status(200).json({ bookings });
});

bookingRouter.post("/bookings/:id/cancel", async (request, response) => {
  const userId = request.authContext!.id;
  const now = new Date();
  const body = request.body;
  const requestedTickets = typeof body === "object" && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>).tickets
    : undefined;
  const requestedStandTicketIndexes = typeof body === "object" && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>).standTicketIndexes
    : undefined;
  const requestedSeatIds = typeof body === "object" && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>).seatIds
    : undefined;
  const refundMethod = typeof body === "object" && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>).refundMethod
    : undefined;
  if (requestedTickets !== undefined && (!Number.isSafeInteger(requestedTickets) || (requestedTickets as number) < 1)) {
    throw new HttpError(400, "tickets must be a whole number of at least one.");
  }

  const result = await prisma.$transaction(async (transaction) => {
    const existing = await transaction.booking.findUnique({
      where: { id: request.params.id },
      include: { event: true },
    });
    if (!existing) throw new HttpError(404, "Booking not found.");
    if (existing.userId !== userId) throw new HttpError(403, "Only the booking owner can cancel this booking.");
    if (existing.status !== "CONFIRMED") throw new HttpError(409, "This booking has already been cancelled.");

    const direct = !existing.paymentOrderId && directBookingEnabled();
    const cricket = !direct && isCricketEvent(existing.event);
    const theatre = !direct && isTheatre(existing.event.category);
    const ticketsToCancel = requestedTickets === undefined ? existing.tickets : requestedTickets as number;
    if (ticketsToCancel > existing.tickets) {
      throw new HttpError(409, "You cannot cancel more tickets than this booking contains.");
    }
    const timeUntilEvent = existing.event.startsAt.getTime() - now.getTime();
    if (timeUntilEvent <= 0) throw new HttpError(409, "This event has already started.");
    if (!direct && timeUntilEvent <= CANCELLATION_CUTOFF_MS) {
      throw new HttpError(409, "Tickets can only be cancelled more than 24 hours before the event starts.");
    }

    const existingSeats = parseSeatIds(existing.seatIds);
    let seatsToCancel = existingSeats.slice(-ticketsToCancel);
    let seatsRemaining = existingSeats.slice(0, existingSeats.length - ticketsToCancel);
    if (theatre && existingSeats.length === existing.tickets) {
      if (!Array.isArray(requestedSeatIds) || requestedSeatIds.length !== ticketsToCancel || requestedSeatIds.some((seat) => typeof seat !== "string") || new Set(requestedSeatIds).size !== ticketsToCancel || requestedSeatIds.some((seat) => !existingSeats.includes(seat as string))) {
        throw new HttpError(400, "Select the theatre seat(s) you want to cancel.");
      }
      seatsToCancel = requestedSeatIds as string[];
      seatsRemaining = existingSeats.filter((seat) => !seatsToCancel.includes(seat));
    }
    const isFullCancellation = ticketsToCancel === existing.tickets;
    const existingStandIds = parseStandIds(existing.standIds);
    if (cricket && existingStandIds.length === 0 && existing.standId) existingStandIds.push(...Array(existing.tickets).fill(existing.standId));
    let selectedStandIndexes: number[] = [];
    if (!direct && refundMethod !== "original_payment_method") throw new HttpError(400, "Choose the original payment method for the Razorpay refund.");
    if (cricket) {
      if (!Array.isArray(requestedStandTicketIndexes) || requestedStandTicketIndexes.length !== ticketsToCancel || requestedStandTicketIndexes.some((index) => !Number.isSafeInteger(index) || (index as number) < 0 || (index as number) >= existing.tickets) || new Set(requestedStandTicketIndexes).size !== ticketsToCancel || existingStandIds.length !== existing.tickets) {
        throw new HttpError(400, "Select the cricket stand ticket(s) you want to cancel.");
      }
      selectedStandIndexes = requestedStandTicketIndexes as number[];
    }
    const existingStandSeatIds = parseStandSeatIds(existing.standSeatIds);
    const standsToCancel = cricket ? selectedStandIndexes.map((index) => existingStandIds[index]!) : existingStandIds.slice(-ticketsToCancel);
    const standsRemaining = cricket ? existingStandIds.filter((_id, index) => !selectedStandIndexes.includes(index)) : existingStandIds.slice(0, existingStandIds.length - ticketsToCancel);
    const standSeatsToCancel = cricket ? selectedStandIndexes.map((index) => existingStandSeatIds[index]).filter((seat): seat is string => !!seat) : existingStandSeatIds.slice(-ticketsToCancel);
    const standSeatsRemaining = cricket ? existingStandSeatIds.filter((_seat, index) => !selectedStandIndexes.includes(index)) : existingStandSeatIds.slice(0, existingStandSeatIds.length - ticketsToCancel);
    const pricedSeatTotal = existingSeats.reduce((sum, seat) => sum + seatPriceInMinorUnits(seat, existing.event.priceInMinorUnits, isTheatre(existing.event.category)), 0);
    const standPrice = (id: string) => CRICKET_STANDS.find((stand) => stand.id === id)?.priceInMinorUnits ?? 0;
    const pricedStandTotal = existingStandIds.reduce((sum, id) => sum + standPrice(id), 0);
    const cancelledAmount = existingStandIds.length === existing.tickets && pricedStandTotal === existing.totalPriceInMinorUnits
      ? standsToCancel.reduce((sum, id) => sum + standPrice(id), 0)
      : existingSeats.length === existing.tickets && pricedSeatTotal === existing.totalPriceInMinorUnits
      ? seatsToCancel.reduce((sum, seat) => sum + seatPriceInMinorUnits(seat, existing.event.priceInMinorUnits, isTheatre(existing.event.category)), 0)
      : existing.totalPriceInMinorUnits / existing.tickets * ticketsToCancel;
    if (!Number.isSafeInteger(cancelledAmount) || cancelledAmount < (direct ? 0 : 1)) {
      throw new HttpError(409, "The cancellation amount could not be calculated for this booking.");
    }
    let refund: { status: string; amount: number } | null = null;
    if (!direct) {
      if (!existing.paymentOrderId) throw new HttpError(409, "No Razorpay payment is linked to this booking. Contact the event administrator for a refund.");
      const order = await transaction.paymentOrder.findUnique({ where: { id: existing.paymentOrderId } });
      if (!order?.paymentId) throw new HttpError(409, "The original Razorpay payment could not be found. The booking was not cancelled.");
      const receiptHash = createHash("sha256").update(`${existing.id}:${existing.tickets}:${ticketsToCancel}:${selectedStandIndexes.slice().sort((a, b) => a - b).join(",")}:${seatsToCancel.slice().sort().join(",")}:${cancelledAmount}`).digest("hex").slice(0, 24);
      const razorpayRefund = await issueRazorpayRefund(order.paymentId, cancelledAmount, `cancel-${receiptHash}`, existing.id);
      await transaction.paymentOrder.update({ where: { id: order.id }, data: { refundId: razorpayRefund.id } });
      refund = { status: razorpayRefund.status, amount: cancelledAmount };
    }
    const transition = await transaction.booking.updateMany({
      where: {
        id: existing.id,
        userId,
        status: "CONFIRMED",
        tickets: { gte: ticketsToCancel },
      },
      data: isFullCancellation
        ? { status: "CANCELLED" }
        : {
            tickets: { decrement: ticketsToCancel },
            totalPriceInMinorUnits: { decrement: cancelledAmount },
            seatIds: existing.seatIds ? JSON.stringify(seatsRemaining) : null,
            standIds: existing.standIds ? JSON.stringify(standsRemaining) : null,
            standSeatIds: existing.standSeatIds ? JSON.stringify(standSeatsRemaining) : null,
          },
    });
    if (transition.count !== 1) throw new HttpError(409, "The booking changed before cancellation could be completed.");

    const inventory = await transaction.event.updateMany({
      where: { id: existing.eventId },
      data: { availableSeats: { increment: ticketsToCancel } },
    });
    if (inventory.count !== 1) throw new HttpError(409, "The event inventory could not be restored.");

    const booking = await transaction.booking.findUniqueOrThrow({
      where: { id: existing.id },
      include: { event: true },
    });
    const cancellation = isFullCancellation ? booking : await transaction.booking.create({
      data: {
        userId,
        eventId: existing.eventId,
        tickets: ticketsToCancel,
        totalPriceInMinorUnits: cancelledAmount,
        currency: existing.currency,
        status: "CANCELLED",
        bookedAt: existing.bookedAt,
        seatIds: existing.seatIds ? JSON.stringify(seatsToCancel) : null,
        standId: existing.standId,
        standIds: existing.standIds ? JSON.stringify(standsToCancel) : null,
        standSeatIds: existing.standSeatIds ? JSON.stringify(standSeatsToCancel) : null,
      },
      include: { event: true },
    });
    return { booking, cancellation, refund };
  });

  response.status(200).json(result);
});
