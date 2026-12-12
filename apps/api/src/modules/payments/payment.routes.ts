import { createHmac, timingSafeEqual } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../shared/http-error.js";
import { isTheatre, occupiedSeats, parseSeatIds, seatLabels, seatPriceInMinorUnits } from "../events/theatre-seats.js";
import { CRICKET_STANDS, cricketStandAvailability, isCricketEvent, parseStandIds, parseStandSeatIds, standSeatLabels } from "../events/cricket-stands.js";
import { MAX_TICKETS_PER_USER_PER_EVENT } from "../bookings/booking-policy.js";

export const paymentRouter = Router();

type RazorpayOrderResponse = {
  id: string;
  amount: number;
  currency: string;
  status: string;
};

type RazorpayPaymentResponse = {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: string;
};

function razorpayCredentials() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  const missing = [
    !keyId?.trim() ? "RAZORPAY_KEY_ID" : "",
    !keySecret?.trim() ? "RAZORPAY_KEY_SECRET" : "",
  ].filter(Boolean);
  if (missing.length > 0) {
    throw new HttpError(503, `Razorpay configuration is missing ${missing.join(" and ")}. Check the project-root .env file and restart the API.`);
  }
  return { keyId: keyId!, keySecret: keySecret! };
}

async function razorpayRequest<T>(path: string, method: "GET" | "POST", body?: unknown): Promise<T> {
  const { keyId, keySecret } = razorpayCredentials();
  const response = await fetch(`https://api.razorpay.com/v1${path}`, {
    method,
    headers: {
      Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const result = await response.json().catch(() => ({})) as T & { error?: { description?: string } };
  if (!response.ok) {
    const detail = result.error?.description;
    console.error("Razorpay API request failed:", response.status, detail ?? "Unknown provider error");
    throw new HttpError(502, "Razorpay could not complete the payment request. Please try again.");
  }
  return result;
}

function readBody(request: Request): Record<string, unknown> {
  return typeof request.body === "object" && request.body !== null && !Array.isArray(request.body)
    ? request.body as Record<string, unknown>
    : {};
}

function signatureMatches(message: string, suppliedSignature: string, secret: string): boolean {
  const expected = createHmac("sha256", secret).update(message).digest();
  let supplied: Buffer;
  try {
    supplied = Buffer.from(suppliedSignature, "hex");
  } catch {
    return false;
  }
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

async function createConfirmedBooking(orderId: string, payment: RazorpayPaymentResponse) {
  const localOrder = await prisma.paymentOrder.findUnique({ where: { razorpayOrderId: orderId } });
  if (!localOrder) throw new HttpError(404, "Payment order not found.");
  if (localOrder.paymentId && localOrder.status === "PAID") {
    const booking = await prisma.booking.findUnique({ where: { paymentOrderId: localOrder.id }, include: { event: true } });
    if (booking) return booking;
  }
  if (localOrder.status !== "CREATED") throw new HttpError(409, "This payment order is no longer available for booking.");
  if (
    payment.order_id !== orderId ||
    payment.amount !== localOrder.amountInMinorUnits ||
    payment.currency !== localOrder.currency ||
    payment.status !== "captured"
  ) {
    throw new HttpError(400, "The Razorpay payment details do not match this booking.");
  }

  return prisma.$transaction(async (transaction) => {
    const currentOrder = await transaction.paymentOrder.findUniqueOrThrow({ where: { id: localOrder.id } });
    if (currentOrder.status === "PAID") {
      const booking = await transaction.booking.findUnique({ where: { paymentOrderId: currentOrder.id }, include: { event: true } });
      if (booking) return booking;
    }
    if (currentOrder.status !== "CREATED") throw new HttpError(409, "This payment order is no longer available for booking.");

    const currentBookings = await transaction.booking.aggregate({
      where: { userId: localOrder.userId, eventId: localOrder.eventId, status: "CONFIRMED" },
      _sum: { tickets: true },
    });
    if ((currentBookings._sum.tickets ?? 0) + localOrder.tickets > MAX_TICKETS_PER_USER_PER_EVENT) {
      throw new HttpError(409, "Your booking account is limited to 3 tickets for this event. The payment will be refunded.");
    }

    const eventForSeats = await transaction.event.findUniqueOrThrow({ where: { id: localOrder.eventId } });
    if (isTheatre(eventForSeats.category)) {
      const chosen = parseSeatIds(currentOrder.seatIds);
      const active = await transaction.booking.findMany({ where: { eventId: localOrder.eventId, status: "CONFIRMED" }, select: { seatIds: true } });
      const occupied = new Set(occupiedSeats(eventForSeats.totalSeats, eventForSeats.availableSeats, active));
      if (chosen.length !== localOrder.tickets || chosen.some((seat) => occupied.has(seat))) {
        throw new HttpError(409, "One or more selected seats are no longer available. The payment will be refunded.");
      }
    }
    if (isCricketEvent(eventForSeats)) {
      const active = await transaction.booking.findMany({ where: { eventId: localOrder.eventId, status: "CONFIRMED" }, select: { standId: true, standIds: true, tickets: true } });
      const choices = parseStandIds(currentOrder.standIds);
      const chosenSeats = parseStandSeatIds(currentOrder.standSeatIds);
      const stands = cricketStandAvailability(eventForSeats.totalSeats, eventForSeats.availableSeats, active);
      const booked = await transaction.booking.findMany({ where: { eventId: localOrder.eventId, status: "CONFIRMED" }, select: { standIds: true, standSeatIds: true, standId: true } });
      const conflicts = chosenSeats.length > 0 && booked.some((booking) => { const ids = parseStandIds(booking.standIds); const seats = parseStandSeatIds(booking.standSeatIds); return seats.some((seat, index) => ids[index] === choices[index] && seat === chosenSeats[index]); });
      const seatsValid = chosenSeats.length === 0 || (chosenSeats.length === localOrder.tickets && choices.every((id, index) => { const stand = stands.find((item) => item.id === id); return !!stand && !!chosenSeats[index] && standSeatLabels(stand.capacity).includes(chosenSeats[index]!) }));
      if (choices.length !== localOrder.tickets || !seatsValid || conflicts || stands.some((stand) => stand.available < choices.filter((id) => id === stand.id).length)) {
        throw new HttpError(409, "One or more selected stands no longer have enough places. The payment will be refunded.");
      }
    }

    const now = new Date();
    if (eventForSeats.startsAt <= now) {
      throw new HttpError(409, "This event has already started and cannot be booked. The payment will be refunded.");
    }
    const inventory = await transaction.event.updateMany({
      where: { id: localOrder.eventId, availableSeats: { gte: localOrder.tickets }, startsAt: { gt: now }, isArchived: false },
      data: { availableSeats: { decrement: localOrder.tickets } },
    });
    if (inventory.count !== 1) {
      throw new HttpError(409, "Tickets are no longer available for this event. The payment will be refunded.");
    }

    const booking = await transaction.booking.create({
      data: {
        userId: localOrder.userId,
        eventId: localOrder.eventId,
        tickets: localOrder.tickets,
        totalPriceInMinorUnits: localOrder.amountInMinorUnits,
        currency: localOrder.currency,
        status: "CONFIRMED",
        bookedAt: now,
        paymentOrderId: localOrder.id,
        seatIds: currentOrder.seatIds,
        standId: currentOrder.standId,
        standIds: currentOrder.standIds,
        standSeatIds: currentOrder.standSeatIds,
      },
      include: { event: true },
    });
    await transaction.paymentOrder.update({
      where: { id: localOrder.id },
      data: { status: "PAID", paymentId: payment.id },
    });
    return booking;
  });
}

async function refundPaymentOnce(orderId: string, paymentId: string) {
  const order = await prisma.paymentOrder.findUnique({ where: { razorpayOrderId: orderId } });
  if (!order || order.status !== "CREATED") return;
  await prisma.paymentOrder.update({ where: { id: order.id }, data: { status: "REFUND_PENDING", paymentId } });
  try {
    const refund = await razorpayRequest<{ id: string }>(`/payments/${encodeURIComponent(paymentId)}/refund`, "POST", {
      amount: order.amountInMinorUnits,
      notes: { payment_order_id: order.id, reason: "Tickets unavailable after payment verification" },
    });
    await prisma.paymentOrder.update({ where: { id: order.id }, data: { status: "REFUNDED", refundId: refund.id } });
  } catch (cause) {
    console.error("Razorpay refund needs reconciliation for payment order", order.id, cause);
  }
}

paymentRouter.post("/orders", async (request, response) => {
  const body = readBody(request);
  const eventId = body.eventId;
  const tickets = body.tickets;
  const requestedSeats = body.seatIds;
  const requestedStand = body.standId;
  const requestedStandIds = body.standIds;
  const requestedStandSeatIds = body.standSeatIds;
  if (typeof eventId !== "string" || !eventId.trim()) throw new HttpError(400, "eventId is required.");
  if (!Number.isSafeInteger(tickets) || (tickets as number) < 1 || (tickets as number) > MAX_TICKETS_PER_USER_PER_EVENT) {
    throw new HttpError(400, "tickets must be a whole number between one and three.");
  }
  const { keyId } = razorpayCredentials();
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event || event.isArchived) throw new HttpError(404, "Event not found.");
  if (event.startsAt <= new Date()) throw new HttpError(409, "This event has already started and cannot be booked.");
  if (event.availableSeats < (tickets as number)) throw new HttpError(409, "Not enough tickets are available for this event.");
  let seatIds: string | null = null;
  if (isTheatre(event.category)) {
    if (!Array.isArray(requestedSeats) || requestedSeats.length !== tickets || requestedSeats.some((seat) => typeof seat !== "string") || new Set(requestedSeats).size !== requestedSeats.length) {
      throw new HttpError(400, "Choose one unique seat for each ticket.");
    }
    const valid = new Set(seatLabels(event.totalSeats));
    const active = await prisma.booking.findMany({ where: { eventId, status: "CONFIRMED" }, select: { seatIds: true } });
    const occupied = new Set(occupiedSeats(event.totalSeats, event.availableSeats, active));
    if (requestedSeats.some((seat) => !valid.has(seat) || occupied.has(seat))) throw new HttpError(409, "One or more selected seats are no longer available. Refresh the seat map.");
    seatIds = JSON.stringify(requestedSeats);
  } else if (requestedSeats !== undefined) throw new HttpError(400, "Cricket tickets are selected by stand.");
  let standId: string | null = null;
  let standIds: string | null = null;
  let standSeatIds: string | null = null;
  if (isCricketEvent(event)) {
    const choices: unknown[] = Array.isArray(requestedStandIds) ? requestedStandIds : typeof requestedStand === "string" ? Array(tickets as number).fill(requestedStand) : [];
    const seatChoices: unknown[] = Array.isArray(requestedStandSeatIds) ? requestedStandSeatIds : [];
    if (choices.length !== tickets || choices.some((id) => typeof id !== "string" || !CRICKET_STANDS.some((stand) => stand.id === id))) throw new HttpError(400, "Choose a stand for each cricket ticket.");
    if (seatChoices.length !== 0 && (seatChoices.length !== tickets || seatChoices.some((seat) => typeof seat !== "string"))) throw new HttpError(400, "Choose a valid seat in each cricket stand.");
    const active = await prisma.booking.findMany({ where: { eventId, status: "CONFIRMED" }, select: { standId: true, standIds: true, tickets: true, standSeatIds: true } });
    const stands = cricketStandAvailability(event.totalSeats, event.availableSeats, active);
    if (stands.some((stand) => stand.available < choices.filter((id) => id === stand.id).length)) throw new HttpError(409, "One or more stands do not have enough places.");
    const occupied = active.flatMap((booking) => parseStandSeatIds(booking.standSeatIds));
    if (seatChoices.length && choices.some((id, index) => { const stand = stands.find((item) => item.id === id)!; return !standSeatLabels(stand.capacity).includes(seatChoices[index] as string) || occupied.includes(`${id}:${seatChoices[index]}`); })) throw new HttpError(409, "One or more selected stand seats are taken. Refresh the stadium map.");
    standIds = JSON.stringify(choices);
    standSeatIds = seatChoices.length ? JSON.stringify(choices.map((id, index) => `${id}:${seatChoices[index]}`)) : null;
    standId = choices.every((id) => id === choices[0]) ? choices[0] as string : null;
  } else if (requestedStand !== undefined || requestedStandIds !== undefined) throw new HttpError(400, "Stand selection is only available for cricket events.");
  const existing = await prisma.booking.aggregate({
    where: { userId: request.authContext!.id, eventId, status: "CONFIRMED" },
    _sum: { tickets: true },
  });
  if ((existing._sum.tickets ?? 0) + (tickets as number) > MAX_TICKETS_PER_USER_PER_EVENT) {
    throw new HttpError(409, "Your booking account is limited to 3 tickets for this event.");
  }
  const unitPrice = standId ? CRICKET_STANDS.find((stand) => stand.id === standId)!.priceInMinorUnits : event.priceInMinorUnits;
  const amount = standIds
    ? parseStandIds(standIds).reduce((sum, id) => sum + CRICKET_STANDS.find((stand) => stand.id === id)!.priceInMinorUnits, 0)
    : seatIds
    ? parseSeatIds(seatIds).reduce((sum, seat) => sum + seatPriceInMinorUnits(seat, event.priceInMinorUnits, isTheatre(event.category)), 0)
    : unitPrice * (tickets as number);
  if (!Number.isSafeInteger(amount) || amount < 1) throw new HttpError(400, "The requested booking total is invalid.");

  const localOrder = await prisma.paymentOrder.create({
    data: {
      userId: request.authContext!.id,
      eventId,
      tickets: tickets as number,
      seatIds,
      standId,
      standIds,
      amountInMinorUnits: amount,
      currency: event.currency,
    },
  });
  try {
    const providerOrder = await razorpayRequest<RazorpayOrderResponse>("/orders", "POST", {
      amount,
      currency: event.currency,
      receipt: localOrder.id,
      notes: { event_id: event.id, user_id: request.authContext!.id, payment_order_id: localOrder.id },
    });
    const order = await prisma.paymentOrder.update({
      where: { id: localOrder.id },
      data: { status: "CREATED", razorpayOrderId: providerOrder.id },
    });
    response.status(201).json({
      order: {
        id: order.id,
        razorpayOrderId: providerOrder.id,
        keyId,
        amount: providerOrder.amount,
        currency: providerOrder.currency,
        eventName: event.name,
        tickets: order.tickets,
      },
    });
  } catch (cause) {
    await prisma.paymentOrder.update({ where: { id: localOrder.id }, data: { status: "FAILED" } });
    throw cause;
  }
});

paymentRouter.post("/verify", async (request, response) => {
  const body = readBody(request);
  const orderId = body.razorpay_order_id;
  const paymentId = body.razorpay_payment_id;
  const signature = body.razorpay_signature;
  if (typeof orderId !== "string" || typeof paymentId !== "string" || typeof signature !== "string") {
    throw new HttpError(400, "Razorpay payment details are incomplete.");
  }
  const order = await prisma.paymentOrder.findUnique({ where: { razorpayOrderId: orderId } });
  if (!order || order.userId !== request.authContext!.id) throw new HttpError(404, "Payment order not found.");
  const { keySecret } = razorpayCredentials();
  if (!signatureMatches(`${orderId}|${paymentId}`, signature, keySecret)) {
    throw new HttpError(400, "Razorpay payment signature could not be verified.");
  }
  let payment = await razorpayRequest<RazorpayPaymentResponse>(`/payments/${encodeURIComponent(paymentId)}`, "GET");
  if (payment.status === "authorized") {
    payment = await razorpayRequest<RazorpayPaymentResponse>(`/payments/${encodeURIComponent(paymentId)}/capture`, "POST", {
      amount: order.amountInMinorUnits,
      currency: order.currency,
    });
  }
  try {
    const booking = await createConfirmedBooking(orderId, payment);
    response.status(200).json({ booking });
  } catch (cause) {
    if (cause instanceof HttpError && cause.message.includes("will be refunded")) {
      await refundPaymentOnce(orderId, paymentId);
    }
    throw cause;
  }
});

export async function razorpayWebhook(request: Request, response: Response): Promise<void> {
  const rawBody = request.body;
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  const signature = request.header("x-razorpay-signature");
  if (!webhookSecret || !Buffer.isBuffer(rawBody) || !signature) {
    response.status(400).json({ error: "Invalid Razorpay webhook request." });
    return;
  }
  if (!signatureMatches(rawBody.toString("utf8"), signature, webhookSecret)) {
    response.status(400).json({ error: "Razorpay webhook signature could not be verified." });
    return;
  }
  try {
    const payload = JSON.parse(rawBody.toString("utf8")) as {
      event?: string;
      payload?: { payment?: { entity?: RazorpayPaymentResponse } };
    };
    if (payload.event === "payment.captured") {
      const payment = payload.payload?.payment?.entity;
      if (payment?.order_id && payment.id) {
        try {
          await createConfirmedBooking(payment.order_id, payment);
        } catch (cause) {
          if (cause instanceof HttpError && cause.message.includes("will be refunded")) {
            await refundPaymentOnce(payment.order_id, payment.id);
          } else if (!(cause instanceof HttpError && cause.statusCode === 409)) {
            throw cause;
          }
        }
      }
    }
    response.status(200).json({ received: true });
  } catch (cause) {
    console.error("Razorpay webhook processing failed:", cause);
    response.status(500).json({ error: "Webhook processing failed." });
  }
}
