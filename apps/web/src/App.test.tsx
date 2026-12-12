import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./App";
import type { Booking, Event, Session } from "./types";

const event: Event = {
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
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function fixture(role: "ADMIN" | "USER" = "USER", events = [event]) {
  const session: Session = {
    token: "test-token",
    user: { id: "user-1", name: "Sample Buyer", email: "buyer@example.test", role },
  };
  const data = { events, bookings: [] as Booking[], wishlist: [] as Event[], started: [] as Event[] };
  const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, options) => {
    const path = String(input).split("?")[0];
    const method = options?.method ?? "GET";
    const body = options?.body ? JSON.parse(String(options.body)) : null;

    if (path === "/api/auth/login" || path === "/api/auth/register") return jsonResponse(session, path.endsWith("/register") ? 201 : 200);
    if (path === "/api/auth/session") return jsonResponse({ user: session.user });
    if (path === "/api/events/wishlist") return jsonResponse({ events: data.wishlist });
    if (path === "/api/events/status") return jsonResponse({ events: data.started });
    if (path === "/api/events/manage" || path === "/api/events/search" || (path === "/api/events" && method === "GET")) return jsonResponse({ events: data.events });
    if (path === "/api/events" && method === "POST") return jsonResponse({ event: { ...event, ...body } }, 201);
    if (path === "/api/events/event-1/add-seats") return jsonResponse({ event: { ...event, availableSeats: 22 } });
    if (path === "/api/events/event-1/wishlist" && method === "PUT") {
      data.wishlist = [event];
      return jsonResponse({ event });
    }
    if (path === "/api/events/event-1/book") {
      const booking: Booking = {
        id: "booking-1", tickets: body.tickets, totalPriceInMinorUnits: event.priceInMinorUnits * body.tickets,
        currency: "INR", status: "CONFIRMED", bookedAt: "2099-08-01T19:00:00.000Z", event,
      };
      data.bookings = [booking];
      return jsonResponse({ booking }, 201);
    }
    if (path === "/api/bookings/me") return jsonResponse({ bookings: data.bookings });
    if (path === "/api/bookings/booking-1/cancel") {
      const booking = { ...data.bookings[0], status: "CANCELLED" };
      return jsonResponse({ booking, cancellation: booking });
    }
    throw new Error(`Unexpected request: ${method} ${path}`);
  });
  return { session, data, fetchMock, persist: () => localStorage.setItem("afterhours-session", JSON.stringify(session)) };
}

describe("Event booking experience", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubEnv("VITE_BOOKING_MODE", "direct");
    vi.stubEnv("DEV", true);
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("signs in and loads upcoming events with a bearer token", async () => {
    const { fetchMock, session } = fixture();
    render(<App />);
    await userEvent.type(screen.getByLabelText(/email address/i), session.user.email);
    await userEvent.type(screen.getByLabelText(/password/i), "password123");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("article", { name: event.name })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("afterhours-session") ?? "{}").token).toBe(session.token);
    const request = fetchMock.mock.calls.find(([path]) => path === "/api/events");
    expect(new Headers(request?.[1]?.headers).get("Authorization")).toBe("Bearer test-token");
  });

  it("searches, selects two tickets on the details page, and confirms the reservation", async () => {
    const { fetchMock, persist } = fixture();
    persist();
    render(<App />);
    await screen.findByRole("article", { name: event.name });
    await userEvent.type(screen.getByLabelText(/search events/i), "jazz");
    await userEvent.click(screen.getByRole("button", { name: /find events/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/events/search?name=jazz"), expect.anything()));
    const card = screen.getByRole("article", { name: event.name });
    await userEvent.click(within(card).getByRole("button", { name: /book tickets/i }));
    const quantity = screen.getByRole("spinbutton", { name: /how many tickets/i });
    await userEvent.clear(quantity);
    await userEvent.type(quantity, "2");
    await userEvent.click(screen.getByRole("button", { name: /review booking/i }));
    await userEvent.click(screen.getByRole("button", { name: /confirm booking/i }));

    expect(await screen.findByText(/booking confirmed/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/events/event-1/book", expect.objectContaining({ method: "POST", body: JSON.stringify({ tickets: 2 }) }));
  });

  it("opens Razorpay checkout in the default booking mode", async () => {
    vi.stubEnv("VITE_BOOKING_MODE", "razorpay");
    const { persist } = fixture();
    persist();
    render(<App />);
    const card = await screen.findByRole("article", { name: event.name });
    await userEvent.click(within(card).getByRole("button", { name: /view event/i }));
    await userEvent.click(screen.getByRole("button", { name: /continue to payment/i }));
    expect(screen.getByText("Secure payment with Razorpay")).toBeInTheDocument();
  });

  it("shows booking history and cancels an eligible local booking", async () => {
    const { data, fetchMock, persist } = fixture();
    persist();
    data.bookings = [{ id: "booking-1", tickets: 1, totalPriceInMinorUnits: event.priceInMinorUnits, currency: "INR", status: "CONFIRMED", bookedAt: "2099-08-01T19:00:00.000Z", event }];
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: /my tickets/i }));
    await userEvent.click(await screen.findByRole("button", { name: /^cancel tickets$/i }));
    await userEvent.click(screen.getByRole("button", { name: /confirm cancellation/i }));

    expect(await screen.findByText(/your booking has been cancelled/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/bookings/booking-1/cancel", expect.objectContaining({ method: "POST" }));
  });

  it("registers a buyer without sending a client-selected role", async () => {
    const { fetchMock } = fixture("USER", []);
    render(<App />);
    await userEvent.click(screen.getByRole("button", { name: /create an account/i }));
    await userEvent.type(screen.getByLabelText(/your name/i), "Sample Buyer");
    await userEvent.type(screen.getByLabelText(/email address/i), "buyer@example.test");
    await userEvent.type(screen.getByLabelText(/password/i), "sample-pass-123");
    await userEvent.click(screen.getByRole("button", { name: /create my account/i }));

    expect(await screen.findByText(/no plans found/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/register", expect.objectContaining({
      method: "POST", body: JSON.stringify({ name: "Sample Buyer", email: "buyer@example.test", password: "sample-pass-123" }),
    }));
    expect(screen.queryByRole("button", { name: /manage events/i })).not.toBeInTheDocument();
  });

  it("lets an admin publish an event", async () => {
    const { fetchMock, persist } = fixture("ADMIN");
    persist();
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: /manage events/i }));
    await userEvent.type(screen.getByLabelText(/event code/i), "MIDNIGHT-01");
    await userEvent.type(screen.getByLabelText(/event name/i), "Midnight Sessions");
    await userEvent.type(screen.getByLabelText(/^venue$/i), "The Lantern Room");
    await userEvent.type(screen.getByLabelText(/starts at/i), "2099-10-01T20:30");
    await userEvent.type(screen.getByLabelText(/ticket price/i), "950");
    await userEvent.type(screen.getByLabelText(/total seats/i), "60");
    await userEvent.click(screen.getByRole("button", { name: /publish event/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/events", expect.objectContaining({
      method: "POST", body: expect.stringContaining('"priceInMinorUnits":95000'),
    })));
  });

  it("lets an admin add seats through the protected endpoint", async () => {
    const { fetchMock, persist } = fixture("ADMIN");
    persist();
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: /manage events/i }));
    await userEvent.type(await screen.findByLabelText("Add seats for Rooftop Jazz Sessions"), "8");
    await userEvent.click(screen.getByRole("button", { name: "Add seats to Rooftop Jazz Sessions" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/events/event-1/add-seats", expect.objectContaining({
      method: "POST", body: JSON.stringify({ seats: 8 }),
    })));
  });

  it("prevents booking sold-out or started events", async () => {
    const { data, persist } = fixture("USER", [{ ...event, availableSeats: 0 }]);
    data.started = [{ ...event, id: "past-event", name: "Earlier Show", startsAt: "2020-01-01T19:00:00.000Z", endsAt: "2020-01-01T21:00:00.000Z" }];
    persist();
    render(<App />);
    const card = await screen.findByRole("article", { name: event.name });
    expect(within(card).getByRole("button", { name: /booking closed/i })).toBeDisabled();
    await userEvent.click(within(card).getByRole("button", { name: event.name }));
    expect(screen.getByRole("button", { name: /sold out/i })).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: /event status/i }));
    await userEvent.click(await screen.findByRole("button", { name: /view event/i }));
    expect(screen.getByText("Event has ended")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /review booking/i })).not.toBeInTheDocument();
  });

  it("saves an Explore event and shows it on the Wishlist tab", async () => {
    const { persist } = fixture();
    persist();
    render(<App />);
    const card = await screen.findByRole("article", { name: event.name });
    const save = within(card).getByRole("button", { name: "Save Rooftop Jazz Sessions to wishlist" });
    await waitFor(() => expect(save).toBeEnabled());
    await userEvent.click(save);
    await waitFor(() => expect(save).toHaveAttribute("aria-pressed", "true"));
    await userEvent.click(screen.getByRole("button", { name: "Wishlist" }));
    expect(screen.getByRole("button", { name: event.name })).toBeInTheDocument();
  });
});
