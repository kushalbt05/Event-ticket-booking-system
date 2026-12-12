import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./App";

const event = {
  id: "event-1",
  eventCode: "ROOFTOP-JAZZ",
  name: "Rooftop Jazz Sessions",
  venue: "The Glasshouse, Bengaluru",
  category: "music",
  startsAt: "2099-09-21T19:00:00.000Z",
  priceInMinorUnits: 120000,
  currency: "INR",
  totalSeats: 30,
  availableSeats: 14,
  isDemo: true,
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Event booking experience", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("signs in and shows upcoming events from the protected API", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock.mockResolvedValueOnce(jsonResponse({
      token: "buyer-token",
      user: { id: "user-1", name: "Kushal", email: "k@example.com", role: "USER" },
    }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ events: [event] }));

    render(<App />);
    await userEvent.type(screen.getByLabelText(/email/i), "k@example.com");
    await userEvent.type(screen.getByLabelText(/password/i), "password123");
    await userEvent.click(screen.getByRole("button", { name: /sign in/i }));

    expect(await screen.findByRole("heading", { name: "Rooftop Jazz Sessions" })).toBeInTheDocument();
    expect(localStorage.getItem("etb.token")).toBe("buyer-token");
    expect(new Headers(fetchMock.mock.calls[1]?.[1]?.headers).get("Authorization")).toBe("Bearer buyer-token");
  });

  it("searches the catalogue and books a whole-number quantity", async () => {
    localStorage.setItem("etb.token", "buyer-token");
    localStorage.setItem("etb.user", JSON.stringify({ id: "user-1", name: "Kushal", email: "k@example.com", role: "USER" }));
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock.mockResolvedValueOnce(jsonResponse({ events: [event] }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ events: [event] }));
    fetchMock.mockResolvedValueOnce(jsonResponse({
      booking: { id: "booking-1", tickets: 2, totalPriceInMinorUnits: 240000, currency: "INR", status: "CONFIRMED", event },
    }, 201));
    fetchMock.mockResolvedValueOnce(jsonResponse({ events: [{ ...event, availableSeats: 12 }] }));

    render(<App />);
    const card = await screen.findByRole("article", { name: /rooftop jazz sessions/i });
    await userEvent.type(screen.getByLabelText(/search events/i), "jazz");
    await userEvent.click(screen.getByRole("button", { name: /find events/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/events/search?name=jazz"), expect.anything()));
    await userEvent.clear(within(card).getByLabelText("Tickets for Rooftop Jazz Sessions"));
    await userEvent.type(within(card).getByLabelText("Tickets for Rooftop Jazz Sessions"), "2");
    await userEvent.click(within(card).getByRole("button", { name: /book tickets/i }));

    expect(await screen.findByText(/2 tickets reserved/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/events/event-1/book", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ tickets: 2 }),
    }));
  });

  it("shows booking history and lets the owner cancel before the event starts", async () => {
    localStorage.setItem("etb.token", "buyer-token");
    localStorage.setItem("etb.user", JSON.stringify({ id: "user-1", name: "Kushal", email: "k@example.com", role: "USER" }));
    const booking = { id: "booking-1", tickets: 2, totalPriceInMinorUnits: 240000, currency: "INR", status: "CONFIRMED", bookedAt: "2026-12-01T12:00:00.000Z", event };
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock.mockResolvedValueOnce(jsonResponse({ events: [event] }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ bookings: [booking] }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ booking: { ...booking, status: "CANCELLED" } }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ events: [{ ...event, availableSeats: 16 }] }));
    vi.spyOn(window, "confirm").mockReturnValue(true);

    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: /my tickets/i }));
    expect(await screen.findByRole("heading", { name: "Rooftop Jazz Sessions" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /cancel booking/i }));

    expect(await screen.findByText(/booking cancelled/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/bookings/booking-1/cancel", expect.objectContaining({ method: "POST" }));
  });

  it("shows the admin event manager only to admins", async () => {
    localStorage.setItem("etb.token", "admin-token");
    localStorage.setItem("etb.user", JSON.stringify({ id: "admin-1", name: "Admin", email: "admin@example.com", role: "ADMIN" }));
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse({ events: [event] }));

    render(<App />);
    await screen.findByRole("article", { name: /rooftop jazz sessions/i });
    expect(screen.getByRole("button", { name: /manage events/i })).toBeInTheDocument();
  });

  it("registers a buyer without sending a client-selected role", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock.mockResolvedValueOnce(jsonResponse({
      token: "new-buyer-token",
      user: { id: "user-2", name: "Mira Rao", email: "mira@example.com", role: "USER" },
    }, 201));
    fetchMock.mockResolvedValueOnce(jsonResponse({ events: [] }));

    render(<App />);
    await userEvent.click(screen.getByRole("button", { name: /create an account/i }));
    await userEvent.type(screen.getByLabelText(/your name/i), "Mira Rao");
    await userEvent.type(screen.getByLabelText(/email address/i), "mira@example.com");
    await userEvent.type(screen.getByLabelText(/password/i), "secure-pass-123");
    await userEvent.click(screen.getByRole("button", { name: /create my account/i }));

    expect(await screen.findByText(/no plans found/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/register", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ name: "Mira Rao", email: "mira@example.com", password: "secure-pass-123" }),
    }));
    expect(localStorage.getItem("etb.token")).toBe("new-buyer-token");
  });

  it("lets an admin publish a new event through the protected endpoint", async () => {
    localStorage.setItem("etb.token", "admin-token");
    localStorage.setItem("etb.user", JSON.stringify({ id: "admin-1", name: "Admin", email: "admin@example.com", role: "ADMIN" }));
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock.mockResolvedValueOnce(jsonResponse({ events: [event] }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ event: { ...event, id: "event-2", name: "Midnight Sessions", eventCode: "MIDNIGHT-01" } }, 201));
    fetchMock.mockResolvedValueOnce(jsonResponse({ events: [event] }));

    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: /manage events/i }));
    await userEvent.type(screen.getByLabelText(/event code/i), "MIDNIGHT-01");
    await userEvent.type(screen.getByLabelText(/event name/i), "Midnight Sessions");
    await userEvent.type(screen.getByLabelText(/^venue/i), "The Lantern Room");
    await userEvent.type(screen.getByLabelText(/starts at/i), "2099-10-01T20:30");
    await userEvent.type(screen.getByLabelText(/ticket price/i), "950");
    await userEvent.type(screen.getByLabelText(/total seats/i), "60");
    await userEvent.click(screen.getByRole("button", { name: /publish event/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/events", expect.objectContaining({
      method: "POST",
      body: expect.stringContaining("\"eventCode\":\"MIDNIGHT-01\""),
    })));
    const requestBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body));
    expect(requestBody).toEqual(expect.objectContaining({
      eventCode: "MIDNIGHT-01",
      name: "Midnight Sessions",
      priceInMinorUnits: 95000,
      totalSeats: 60,
      currency: "INR",
    }));
  });

  it("adds inventory to an existing event through the admin endpoint", async () => {
    localStorage.setItem("etb.token", "admin-token");
    localStorage.setItem("etb.user", JSON.stringify({ id: "admin-1", name: "Admin", email: "admin@example.com", role: "ADMIN" }));
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock.mockResolvedValueOnce(jsonResponse({ events: [event] }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ event: { ...event, availableSeats: 22, totalSeats: 38 } }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ events: [{ ...event, availableSeats: 22, totalSeats: 38 }] }));

    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: /manage events/i }));
    await userEvent.type(screen.getByLabelText("Add seats for Rooftop Jazz Sessions"), "8");
    await userEvent.click(screen.getByRole("button", { name: "Add seats to Rooftop Jazz Sessions" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/events/event-1/add-seats", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ seats: 8 }),
    })));
    expect(await screen.findByText("8 seats added to Rooftop Jazz Sessions.")).toBeInTheDocument();
  });

  it("disables booking for sold-out and already-started events", async () => {
    localStorage.setItem("etb.token", "buyer-token");
    localStorage.setItem("etb.user", JSON.stringify({ id: "user-1", name: "Kushal", email: "k@example.com", role: "USER" }));
    const pastEvent = { ...event, id: "event-past", name: "Earlier Show", startsAt: "2020-01-01T19:00:00.000Z" };
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse({ events: [{ ...event, availableSeats: 0 }, pastEvent] }));

    render(<App />);
    const soldOut = within(await screen.findByRole("article", { name: /rooftop jazz sessions/i }));
    const started = within(screen.getByRole("article", { name: /earlier show/i }));
    expect(soldOut.getByRole("button", { name: /sold out/i })).toBeDisabled();
    expect(started.getByRole("button", { name: /event started/i })).toBeDisabled();
  });
});
