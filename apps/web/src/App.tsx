import { useCallback, useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { SignIn, SignUp } from "@clerk/react";
import {
  ArrowDownRight,
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  CalendarHeart,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  Compass,
  Heart,
  LogOut,
  MapPin,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Ticket,
  Trash2,
  UserRound,
} from "lucide-react";
import { apiRequest } from "./api";
import type { Booking, Event, Session, User } from "./types";

type Page = "explore" | "event" | "bookings" | "admin" | "checkout" | "account" | "wishlist" | "status";
type EventReturnPage = "explore" | "account" | "wishlist" | "status";
type ClerkAuth = {
  isLoaded: boolean;
  isSignedIn: boolean;
  getToken: () => Promise<string | null>;
  signOut: (options?: { redirectUrl?: string }) => Promise<void>;
  openUserProfile: () => void;
  profileName?: string | null;
  profileEmail?: string;
  profileImage?: string;
};
const CURRENCY = import.meta.env.VITE_CURRENCY ?? "INR";
const MAX_TICKETS_PER_EVENT = 3;
function directBookingEnabled() {
  return import.meta.env.DEV && import.meta.env.VITE_BOOKING_MODE === "direct";
}
const CANCELLATION_CUTOFF_MS = 24 * 60 * 60 * 1000;
const CRICKET_STAND_PRICES: Record<string, number> = { A: 500000, B: 1000000, C: 1500000, D: 200000 };

function SpotlightLogoMark() {
  return <svg className="spotlight-mark" viewBox="0 0 64 64" aria-hidden="true">
    <defs>
      <linearGradient id="spotlight-beam" x1="0" x2="1" y1="0" y2="1"><stop stopColor="#ffe68a" stopOpacity=".04" /><stop offset="1" stopColor="#ffc64a" stopOpacity=".38" /></linearGradient>
      <linearGradient id="spotlight-lamp" x1="0" x2="1" y1="0" y2="1"><stop stopColor="#ffe48a" /><stop offset="1" stopColor="#f0a92e" /></linearGradient>
    </defs>
    <path d="M24 12h16l16 39H8L24 12Z" fill="url(#spotlight-beam)" />
    <path d="M26 10h12l12 34H14L26 10Z" fill="url(#spotlight-lamp)" />
    <ellipse cx="32" cy="46" rx="19" ry="5.5" fill="#ffd15a" />
    <path d="M27 9a5 5 0 0 1 10 0" fill="none" stroke="#fff1b5" strokeWidth="2.5" strokeLinecap="round" />
  </svg>;
}

function seatPrice(seat: string, fallback: number, tiered = true): number {
  if (!tiered) return fallback;
  const row = seat.match(/^[A-Z]+/)?.[0];
  if (row && row.length === 1 && "IJKL".includes(row)) return 19900;
  if (row && row.length === 1 && "EFGH".includes(row)) return 29900;
  if (row && row.length === 1 && "ABCD".includes(row)) return 39900;
  return fallback;
}
let razorpayScriptPromise: Promise<void> | null = null;

function loadRazorpayCheckout(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  if (!razorpayScriptPromise) {
    razorpayScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        razorpayScriptPromise = null;
        reject(new Error("Razorpay Checkout could not be loaded. Check your internet connection and try again."));
      };
      document.head.appendChild(script);
    });
  }
  return razorpayScriptPromise;
}

function money(valueInMinorUnits: number, currency: string): string {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 2 })
    .format(valueInMinorUnits / 100);
}

function bookingStands(booking: Booking): string[] {
  if (!booking.standIds) return booking.standId ? Array(booking.tickets).fill(booking.standId) : [];
  try {
    const value: unknown = JSON.parse(booking.standIds);
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function bookingSeats(booking: Booking): string[] {
  if (!booking.seatIds) return [];
  try {
    const value: unknown = JSON.parse(booking.seatIds);
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function dateParts(value: string) {
  const date = new Date(value);
  return {
    month: new Intl.DateTimeFormat("en", { month: "short" }).format(date).toUpperCase(),
    day: new Intl.DateTimeFormat("en", { day: "2-digit" }).format(date),
    full: new Intl.DateTimeFormat("en-IN", {
      weekday: "short",
      day: "numeric",
      month: "long",
      hour: "numeric",
      minute: "2-digit",
    }).format(date),
  };
}

const scheduleWeekday = new Intl.DateTimeFormat("en-IN", { weekday: "short" });
const scheduleMonth = new Intl.DateTimeFormat("en-IN", { month: "long" });
const scheduleTime = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });
const dayOrdinal = new Intl.PluralRules("en", { type: "ordinal" });
const daySuffix = { one: "st", two: "nd", few: "rd", other: "th", zero: "th", many: "th" };

function scheduleDay(date: Date) {
  const day = date.getDate();
  return `${scheduleWeekday.format(date)}, ${day}${daySuffix[dayOrdinal.select(day)]} ${scheduleMonth.format(date)}`;
}

function EventSchedule({ startsAt, endsAt }: Pick<Event, "startsAt" | "endsAt">) {
  const start = new Date(startsAt);
  const end = endsAt ? new Date(endsAt) : null;
  return <span>
    <time dateTime={startsAt}>{scheduleDay(start)} at {scheduleTime.format(start)}</time>
    {end ? (
      <> to <time dateTime={endsAt ?? undefined}>{end.toDateString() !== start.toDateString() && `${scheduleDay(end)} at `}{scheduleTime.format(end)}</time></>
    ) : " (end time to be announced)"}
  </span>;
}

type WishlistControls = {
  events: Event[] | null;
  pending: string[];
  toggle: (event: Event) => void;
};

function SaveEventButton({ event, wishlist }: { event: Event; wishlist: WishlistControls }) {
  const saved = wishlist.events?.some((item) => item.id === event.id) ?? false;
  return (
    <button
      className="save-event-button"
      type="button"
      aria-label={`Save ${event.name} to wishlist`}
      aria-pressed={saved}
      disabled={!wishlist.events || wishlist.pending.includes(event.id)}
      onClick={() => wishlist.toggle(event)}
    >
      <Heart size={16} fill={saved ? "currentColor" : "none"} aria-hidden="true" />
      {saved ? "Saved" : "Save"}
    </button>
  );
}

function closedEventStatus(event: Event, now = Date.now()) {
  if (Date.parse(event.startsAt) > now) return null;
  if (!event.endsAt) {
    return { label: "Event has started", message: "This event is underway or has already ended. You can no longer book tickets." };
  }
  if (Date.parse(event.endsAt) > now) {
    return { label: "Currently running", message: "This event is currently running. You can no longer book tickets." };
  }
  return { label: "Event has ended", message: "This event has already happened. You can no longer book tickets." };
}

function TrendingCarousel({
  events,
  onOpen,
  wishlist,
}: {
  events: Event[];
  onOpen: (event: Event) => void;
  wishlist: WishlistControls;
}) {
  const trendingEvents = useMemo(() => [...events]
    .filter((event) => new Date(event.startsAt).getTime() > Date.now())
    .sort((left, right) => (right.ticketsSold ?? 0) - (left.ticketsSold ?? 0)
      || new Date(left.startsAt).getTime() - new Date(right.startsAt).getTime())
    .slice(0, 5), [events]);
  const [activeIndex, setActiveIndex] = useState(0);
  const activeEvent = trendingEvents[activeIndex];

  useEffect(() => {
    setActiveIndex((index) => Math.min(index, Math.max(trendingEvents.length - 1, 0)));
  }, [trendingEvents.length]);

  useEffect(() => {
    if (trendingEvents.length < 2 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setTimeout(() => {
      setActiveIndex((index) => (index + 1) % trendingEvents.length);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [trendingEvents.length, activeIndex]);

  if (!activeEvent) {
    return (
      <section className="discovery-hero" aria-label="Discover events">
        <div className="hero-copy"><span className="eyebrow eyebrow-lime">SPOTLIGHT</span><h1>Find your moment.<br /><em>Live it.</em></h1><p>From electrifying concerts to thrilling sports and inspiring conferences, discover experiences worth showing up for.</p><div className="hero-signoff"><span className="signoff-line" /> BE WHERE IT HAPPENS</div></div>
        <div className="hero-aside"><span className="hero-aside-label"><CalendarHeart size={15} /> PICK YOUR NEXT PLAN</span><p>A live set, a late table, a story told close. There is something worth leaving home for.</p><div className="hero-route"><span>YOU ARE HERE</span><ArrowDownRight size={18} /><span>OUT THERE</span></div></div>
        <span className="hero-sun" aria-hidden="true" />
      </section>
    );
  }

  const artCategory = activeEvent.category.toLowerCase().replace(/[^a-z0-9]/g, "-");
  const photo = getEventCardPhoto(activeEvent);

  function move(direction: number) {
    setActiveIndex((index) => (index + direction + trendingEvents.length) % trendingEvents.length);
  }

  return (
    <section
      className="trending-carousel"
      aria-label="Trending upcoming events"
      aria-roledescription="carousel"
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") move(-1);
        if (event.key === "ArrowRight") move(1);
      }}
    >
      <div className="trending-copy" key={activeEvent.id}>
        <div className="trending-kicker"><span className="eyebrow eyebrow-lime"><span className="live-dot" /> {activeEvent.ticketsSold ? "TRENDING EVENT" : "UP NEXT IN YOUR CITY"}</span><span className="trending-position">{String(activeIndex + 1).padStart(2, "0")} <span>/ {String(trendingEvents.length).padStart(2, "0")}</span></span></div>
        <h1>{activeEvent.name}</h1>
        <p className="trending-description">{activeEvent.venue} <span aria-hidden="true">·</span> {dateParts(activeEvent.startsAt).full}</p>
        <div className="trending-stats">
          <span><strong>{activeEvent.ticketsSold ?? 0}</strong> {activeEvent.ticketsSold === 1 ? "ticket booked" : "tickets booked"}</span>
          <span><strong>{activeEvent.availableSeats}</strong> seats left</span>
          <span><strong>{money(activeEvent.priceInMinorUnits, activeEvent.currency)}</strong> / ticket</span>
        </div>
        <div className="event-card-actions">
          <button className="button button-primary trending-book" type="button" onClick={() => onOpen(activeEvent)}>
            Explore event <ArrowRight size={16} />
          </button>
          <SaveEventButton event={activeEvent} wishlist={wishlist} />
        </div>
      </div>
      <div
        className={`trending-art art-${artCategory}${photo ? " event-art-with-photo" : ""}`}
        key={`art-${activeEvent.id}`}
        style={photo ? { "--card-photo": `url("${photo}")` } as CSSProperties : undefined}
        aria-hidden="true"
      >
        <span className="art-orbit" /><span className="art-orbit art-orbit-two" />
        <span className="art-stamp">{activeEvent.category}</span>
      </div>
      {trendingEvents.length > 1 && <>
        <button className="trending-arrow trending-arrow-previous" type="button" aria-label="Previous trending event" onClick={() => move(-1)}><ArrowLeft size={20} /></button>
        <button className="trending-arrow trending-arrow-next" type="button" aria-label="Next trending event" onClick={() => move(1)}><ArrowRight size={20} /></button>
        <div className="trending-controls" aria-label="Carousel controls">
        <div className="trending-dots" role="group" aria-label="Choose an event">{trendingEvents.map((event, index) => <button key={event.id} type="button" className={index === activeIndex ? "trending-dot trending-dot-active" : "trending-dot"} aria-label={`Show ${event.name}`} aria-current={index === activeIndex ? "true" : undefined} onClick={() => setActiveIndex(index)} />)}</div>
      </div></>}
    </section>
  );
}

const clerkAppearance = {
  variables: {
    colorPrimary: "#d4e46a",
    colorText: "#142b3b",
    colorTextSecondary: "#66766e",
    colorBackground: "#fffdf8",
    colorInputBackground: "#fffdf8",
    colorInputText: "#142b3b",
    borderRadius: "10px",
    fontFamily: "Arial, sans-serif",
  },
  elements: {
    headerTitle: { display: "none" },
    headerSubtitle: { display: "none" },
    cardBox: { width: "100%", boxShadow: "none" },
    card: { width: "100%", boxShadow: "none", border: "1px solid #e8e4d8", borderRadius: "16px", background: "#fffdf8" },
    formButtonPrimary: { background: "#d4e46a", color: "#142b3b", fontWeight: 700, boxShadow: "none" },
    socialButtonsBlockButton: { color: "#142b3b", backgroundColor: "#fffdf8", border: "1px solid #d8d5c9" },
    socialButtonsBlockButtonText: { color: "#142b3b" },
    formFieldLabel: { color: "#142b3b" },
    formFieldInput: { color: "#142b3b", backgroundColor: "#fffdf8", borderColor: "#d8d5c9" },
    formResendCodeLink: { color: "#000", opacity: 1 },
    dividerText: { color: "#66766e" },
    footerActionText: { color: "#66766e" },
    footerActionLink: { color: "#5b4c99" },
    identityPreviewText: { color: "#142b3b" },
  },
};

function AuthScreen({ error, onSession, clerk }: { error?: string; onSession: (session: Session) => void; clerk?: ClerkAuth }) {
  const [mode, setMode] = useState<"login" | "register" | "forgot" | "reset">(window.location.pathname.startsWith("/sign-up") ? "register" : "login");
  const [method, setMethod] = useState<"email" | "phone">("email");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [localError, setLocalError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setLocalError(""); setMessage("");
    try {
      if (mode === "forgot") {
        const result = await apiRequest<{ message: string; developmentCode?: string }>("/api/auth/password-reset/start", undefined, { method: "POST", body: JSON.stringify({ identifier: method === "email" ? email : phoneNumber }) });
        setMessage(result.developmentCode ? `${result.message} Development code: ${result.developmentCode}` : result.message);
        setMode("reset");
      } else if (mode === "reset") {
        const result = await apiRequest<{ message: string }>("/api/auth/password-reset/complete", undefined, { method: "POST", body: JSON.stringify({ identifier: method === "email" ? email : phoneNumber, code, newPassword: password }) });
        setMessage(result.message); setMode("login"); setPassword("");
      } else {
        const path = mode === "register" ? "/api/auth/register" : method === "phone" ? "/api/auth/login/phone" : "/api/auth/login";
        const body = mode === "register" ? { name, email, phoneNumber: phoneNumber || undefined, password } : method === "phone" ? { phoneNumber, password } : { email, password };
        const result = await apiRequest<Session>(path, undefined, { method: "POST", body: JSON.stringify(body) });
        localStorage.setItem("afterhours-session", JSON.stringify(result));
        onSession(result);
      }
    } catch (cause) { setLocalError(cause instanceof Error ? cause.message : "Please try again."); }
    finally { setBusy(false); }
  }

  return (
    <main className="auth-layout">
      <section className="auth-story" aria-label="Spotlight introduction">
        <img className="auth-story-photo" src="/images/live-concert.webp" alt="" fetchPriority="high" />
        <a href="#welcome" className="brand brand-light auth-brand" onClick={(event) => event.preventDefault()} aria-label="Spotlight — Be where it happens">
          <SpotlightLogoMark />
          <span className="auth-wordmark">Spotlight<span className="auth-wordmark-period">.</span><small>Be where it happens.</small></span>
        </a>
        <div className="auth-story-copy">
          <span className="eyebrow eyebrow-lime"><span className="live-dot" /> YOUR CITY. YOUR STAGE.</span>
          <h1>Unlock a world<br />of <em>live events.</em></h1>
          <p>From the first note to the final cheer. Find concerts, theatre and match nights worth stepping out for.</p>
          <div className="auth-event-previews" aria-label="Explore live event types">
            <div className="auth-event-preview"><img src="/images/live-theatre.webp" alt="Live theatre performance" loading="lazy" /><span><small>ON STAGE</small><strong>Theatre nights</strong></span></div>
            <div className="auth-event-preview"><img src="/images/live-cricket.webp" alt="Night cricket match" loading="lazy" /><span><small>IN THE STANDS</small><strong>Match days</strong></span></div>
          </div>
        </div>
        <span className="story-coordinate"><Sparkles size={13} /> GOOD NIGHTS START HERE</span>
      </section>
      <section className="auth-panel">
        <div className="auth-card">
          <p className="eyebrow">YOUR NEXT GOOD NIGHT STARTS HERE</p>
          <h2>{mode === "register" ? "Step into the Spotlight." : mode === "login" ? "Welcome to Spotlight." : "Reset your password."}</h2>
          <p className="auth-intro">{mode === "register" ? "Discover incredible events, book your tickets and be part of the moments that matter." : mode === "login" ? "Your next unforgettable experience is just a ticket away." : "Sign in to reset your password."}</p>
          {(error || localError) && <div className="alert alert-error" role="alert">{localError || error}</div>}
          {message && <p className="inline-success" role="status">{message}</p>}
          {clerk ? <div className="clerk-auth-slot">{clerk.isSignedIn ? <div className="auth-recovery-links"><button type="button" className="text-button" onClick={() => window.location.reload()}>Retry account connection</button><button type="button" className="text-button" onClick={() => void clerk.signOut({ redirectUrl: "/" })}>Sign out</button></div> : mode === "register" ? <SignUp routing="path" path="/sign-up" signInUrl="/" fallbackRedirectUrl="/" appearance={clerkAppearance} /> : <SignIn routing="path" path="/" signUpUrl="/sign-up" fallbackRedirectUrl="/" appearance={clerkAppearance} />}</div> : <>
          {mode !== "register" && <div className="auth-method-tabs"><button className={`auth-method-tab ${method === "email" ? "auth-method-active" : ""}`} type="button" onClick={() => setMethod("email")}>Email</button><button className={`auth-method-tab ${method === "phone" ? "auth-method-active" : ""}`} type="button" onClick={() => setMethod("phone")}>Phone</button></div>}
          <form className="stack-form" onSubmit={(event) => void submit(event)}>
            {mode === "register" && <label className="field-label">Your name<input required value={name} onChange={(event) => setName(event.target.value)} /></label>}
            {(mode === "register" || method === "email") && <label className="field-label">Email address<input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>}
            {(mode === "register" || method === "phone") && <label className="field-label">Phone number{mode === "register" ? " (optional)" : ""}<input type="tel" required={mode !== "register"} value={phoneNumber} onChange={(event) => setPhoneNumber(event.target.value)} placeholder="+91 9876543210" /></label>}
            {mode === "reset" && <label className="field-label">Reset code<input required inputMode="numeric" value={code} onChange={(event) => setCode(event.target.value)} /></label>}
            {mode !== "forgot" && <label className="field-label">{mode === "reset" ? "New password" : "Password"}<input type="password" minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} /></label>}
            <button className="button button-primary auth-submit" type="submit" disabled={busy}>{busy ? "Please wait…" : mode === "register" ? "Create my account" : mode === "forgot" ? "Get reset code" : mode === "reset" ? "Update password" : "Sign in"} <ArrowRight size={16} /></button>
          </form>
          <div className="auth-recovery-links">{mode === "login" && <button className="text-button" type="button" onClick={() => { setMode("forgot"); setLocalError(""); }}>Forgot password?</button>}{mode !== "login" && <button className="text-button" type="button" onClick={() => { setMode("login"); setLocalError(""); }}>Back to sign in</button>}</div>
          <div className="auth-switch"><span>{mode === "register" ? "Already have an account?" : "New around here?"}</span><button className="text-button" type="button" onClick={() => { setMode(mode === "register" ? "login" : "register"); setLocalError(""); }}>{mode === "register" ? "Sign in" : "Create an account"}</button></div>
          </>}
          <p className="auth-footnote"><ShieldCheck size={14} /> Your account and bookings stay yours.</p>
        </div>
      </section>
    </main>
  );
}

function getEventCardPhoto(event: Event): string | undefined {
  const subject = `${event.name} ${event.category.replace(/[^a-z0-9]/gi, "-")}`;
  if (/\bcricket\b/i.test(subject)) return "/images/live-cricket.webp";
  if (/\b(?:conference|convention|seminar|summit)\b/i.test(subject)) return "/images/live-conference.webp";
  if (/\b(?:movie|cinema|film)\b/i.test(subject)) return "/images/pvr-cinema.jpg";
  if (/\b(?:comedy|stand[\s-]*up)\b/i.test(subject)) return "/images/live-comedy.webp";
  if (/\b(?:theatre|theater)\b/i.test(subject)) return "/images/live-theatre.webp";
  if (/\b(?:concert|music)\b/i.test(subject)) return "/images/live-concert.webp";
}

function EventCard({
  event,
  onOpen,
  wishlist,
}: {
  event: Event;
  onOpen: (event: Event) => void;
  wishlist: WishlistControls;
}) {
  const date = dateParts(event.startsAt);
  const category = event.category.toLowerCase().replace(/[^a-z0-9]/g, "-");
  const photo = getEventCardPhoto(event);
  const bookingUnavailable = event.availableSeats === 0 || closedEventStatus(event) !== null;
  return (
    <article className="event-card" aria-label={event.name}>
      <div className="event-date-ticket" aria-label={date.full}>
        <span>{date.month}</span><strong>{date.day}</strong>
        <span className="ticket-notch ticket-notch-top" /><span className="ticket-notch ticket-notch-bottom" />
      </div>
      <div
        className={`event-art art-${category}${photo ? " event-art-with-photo" : ""}`}
        style={photo ? { "--card-photo": `url("${photo}")` } as CSSProperties : undefined}
        aria-hidden="true"
      >
        <span className="art-orbit art-orbit-one" /><span className="art-orbit art-orbit-two" />
        <span className="art-stamp">{event.category}</span>
      </div>
      <div className="event-card-content">
        <div className="event-copy">
          <p className="event-date-line"><CalendarDays size={14} /> {date.full}</p>
          <h3><button className="event-title-link" type="button" onClick={() => onOpen(event)}>{event.name}</button></h3>
          <p className="event-venue"><MapPin size={14} /> {event.venue}</p>
        </div>
        <div className="event-meta-row">
          <div>
            <span className="meta-label">ENTRY FROM</span>
            <strong className="event-price">{money(event.priceInMinorUnits, event.currency)}</strong>
          </div>
          <span className={`seat-pill ${event.availableSeats <= 5 ? "seat-low" : ""}`}>
            <span className="seat-dot" /> {event.availableSeats > 0 ? `${event.availableSeats} left` : "Sold out"}
          </span>
        </div>
        <div className="event-card-actions">
          <button className="button button-dark book-button" type="button" disabled={directBookingEnabled() && bookingUnavailable} onClick={() => onOpen(event)}>
            {directBookingEnabled() ? (bookingUnavailable ? "Booking closed" : "Book tickets") : "View event"} <ArrowRight size={16} />
          </button>
          <SaveEventButton event={event} wishlist={wishlist} />
        </div>
      </div>
    </article>
  );
}

function EventDetail({ event, token, onBack, backLabel = "All events", onBook }: { event: Event; token: string; onBack: () => void; backLabel?: string; onBook: (event: Event, tickets: number, seatIds?: string[], standIds?: string[]) => void }) {
  const [tickets, setTickets] = useState(1);
  const [seatMap, setSeatMap] = useState<{ seats: string[]; occupied: string[] } | null>(null);
  const [selectedSeats, setSelectedSeats] = useState<string[]>([]);
  const [seatError, setSeatError] = useState("");
  const [standMap, setStandMap] = useState<{ stands: Array<{ id: string; label: string; priceInMinorUnits: number; capacity: number; filled: number; available: number }> } | null>(null);
  const [standIds, setStandIds] = useState<string[]>([]);
  const cricket = !directBookingEnabled() && /cricket/i.test(event.name) && /sport|cricket/i.test(event.category);
  const theatre = !directBookingEnabled() && /^(theatre|theater|movie)$/i.test(event.category.trim());
  const tieredSeats = theatre;
  useEffect(() => {
    if (!theatre) return;
    let active = true;
    void apiRequest<{ seats: string[]; occupied: string[] }>(`/api/events/${event.id}/seats`, token)
      .then((result) => { if (active) { setSeatMap(result); setSeatError(""); } })
      .catch((cause) => { if (active) setSeatError(cause instanceof Error ? cause.message : "Could not load seats."); });
    return () => { active = false; };
  }, [event.id, token, theatre]);
  useEffect(() => {
    if (!cricket) return;
    let active = true;
    void apiRequest<{ stands: Array<{ id: string; label: string; priceInMinorUnits: number; capacity: number; filled: number; available: number }> }>(`/api/events/${event.id}/stands`, token)
      .then((result) => { if (active) { setStandMap(result); setSeatError(""); } })
      .catch((cause) => { if (active) setSeatError(cause instanceof Error ? cause.message : "Could not load stands."); });
    return () => { active = false; };
  }, [event.id, token, cricket]);
  const booked = event.ticketsBookedByCurrentUser ?? 0;
  const remaining = directBookingEnabled() ? event.availableSeats : Math.max(0, MAX_TICKETS_PER_EVENT - booked);
  const max = Math.min(event.availableSeats, remaining);
  const closed = closedEventStatus(event);
  const started = closed !== null;
  const chosenStands = standIds.slice(0, tickets);
  const cricketReady = !cricket || (!!standMap && chosenStands.length === tickets && chosenStands.every(Boolean) && standMap.stands.every((stand) => chosenStands.filter((id) => id === stand.id).length <= stand.available));
  const photo = getEventCardPhoto(event) ?? (
    /theatre|movie|ramayana|comedy|arts/i.test(event.category) ? "/images/live-theatre.webp" :
    /sport|cricket/i.test(event.category) ? "/images/live-cricket.webp" : "/images/live-concert.webp"
  );
  return <div className={`event-detail-page${closed ? " event-detail-closed" : ""}`}>
    <button className="quiet-button detail-back" type="button" onClick={onBack}><ArrowLeft size={17} /> {backLabel}</button>
    {closed && <div className="event-closed-notice" role="status"><strong>{closed.label}</strong><p>{closed.message}</p></div>}
    <div className="detail-hero">
      <img src={photo} alt="" className="detail-hero-photo" />
      <div className="detail-hero-copy">
        <span className="eyebrow eyebrow-lime">{event.category.toUpperCase()}{!event.isDemo && ` · ${event.eventCode}`}</span>
        <h1>{event.name}</h1>
        <p><CalendarDays size={18} aria-hidden="true" /><EventSchedule startsAt={event.startsAt} endsAt={event.endsAt} /></p>
        <p><MapPin size={18} aria-hidden="true" /> {event.venue}</p>
      </div>
    </div>
    <div className="detail-content"><div className="detail-about">{cricket ? <><span className="eyebrow">PICK YOUR STAND</span><h2>Find your view.</h2><p>Each stand has its own ticket price. Choose one stand for each ticket, up to three in total.</p>{seatError && <p className="ticket-limit-note" role="alert">{seatError}</p>}<div className="cricket-stand-grid">{standMap?.stands.map((stand) => <div key={stand.id} className={`cricket-stand ${chosenStands.includes(stand.id) ? "cricket-stand-selected" : ""}`}><span>STAND {stand.id}</span><strong>{money(stand.priceInMinorUnits, event.currency)}</strong><small>{stand.available.toLocaleString()} of {stand.capacity.toLocaleString()} available</small></div>)}</div></> : theatre ? <><span className="eyebrow">PICK YOUR PLACE</span><h2>Choose your seats.</h2><p>{seatMap ? `${seatMap.occupied.length} filled · ${seatMap.seats.length - seatMap.occupied.length} open` : "Loading the seating plan…"}</p>{tieredSeats && <div className="seat-price-guide"><span>Rows I–L <strong>₹199</strong></span><span>Rows E–H <strong>₹299</strong></span><span>Rows A–D <strong>₹399</strong></span></div>}<div className="seat-legend"><span><i className="seat-swatch seat-open" /> Available</span><span><i className="seat-swatch seat-chosen" /> Selected</span><span><i className="seat-swatch seat-taken" /> Filled</span></div><div className="theatre-screen">{/^movie$/i.test(event.category) ? "SCREEN" : "STAGE"}</div>{seatError && <p className="ticket-limit-note" role="alert">{seatError}</p>}{seatMap && <div className="theatre-seat-rows">{Array.from({ length: Math.ceil(seatMap.seats.length / 10) }, (_, index) => { const row = Math.ceil(seatMap.seats.length / 10) - 1 - index; return <div className="theatre-seat-row" key={row}><span className="seat-row-label">{seatMap.seats[row * 10]?.replace(/\d+$/, "")}</span>{seatMap.seats.slice(row * 10, row * 10 + 10).map((seat) => { const occupied = seatMap.occupied.includes(seat); const selected = selectedSeats.includes(seat); return <button key={seat} type="button" className={`theatre-seat ${occupied ? "seat-occupied" : selected ? "seat-selected" : ""}`} disabled={occupied || started || max === 0} aria-label={`Seat ${seat}${occupied ? ", filled" : selected ? ", selected" : ", available"}`} aria-pressed={selected} onClick={() => setSelectedSeats((current) => selected ? current.filter((item) => item !== seat) : current.length < max ? [...current, seat] : current)}>{seat.replace(/^[A-Z]+/, "")}</button>; })}<small className="seat-row-price">{money(seatPrice(seatMap.seats[row * 10] ?? "", event.priceInMinorUnits, tieredSeats), event.currency)}</small></div>; })}</div>}</> : <><span className="eyebrow">YOUR NEXT LIVE MOMENT</span><h2>Be there when it happens.</h2><p>Make plans for {event.name}. Choose how many tickets you need, then {directBookingEnabled() ? "review your reservation." : "complete secure payment to confirm your booking."}</p><div className="detail-facts"><span><Ticket size={18} /> {event.availableSeats} tickets available</span><span><ShieldCheck size={18} /> Secure checkout</span></div></>}</div>
      <aside className="detail-booking"><span className="eyebrow">BOOK YOUR PLACE</span><h2>{money(tieredSeats ? 19900 : cricket ? 200000 : event.priceInMinorUnits, event.currency)} <small>{tieredSeats || cricket ? "starting / ticket" : "/ ticket"}</small></h2><p>{booked > 0 ? `You already have ${booked} ${booked === 1 ? "ticket" : "tickets"} for this event.` : "Select your tickets below."}</p>{!theatre && <><label htmlFor="detail-ticket-count">How many tickets?</label>{directBookingEnabled() ? <input id="detail-ticket-count" type="number" min={1} max={max} step={1} disabled={max === 0 || started} value={tickets || ""} onChange={(change) => setTickets(Number(change.target.value))} /> : <select id="detail-ticket-count" value={Math.min(tickets, Math.max(max, 1))} disabled={max === 0 || started} onChange={(change) => setTickets(Number(change.target.value))}>{Array.from({ length: Math.max(max, 1) }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1} {index === 0 ? "ticket" : "tickets"}</option>)}</select>}{cricket && <div className="stand-ticket-choices">{Array.from({ length: tickets }, (_, index) => <label key={index}>Ticket {index + 1}<select aria-label={`Stand for ticket ${index + 1}`} value={standIds[index] ?? ""} onChange={(change) => setStandIds((current) => { const next = [...current]; next[index] = change.target.value; return next; })}><option value="">Choose a stand</option>{standMap?.stands.map((stand) => <option key={stand.id} value={stand.id} disabled={stand.available === 0}>{stand.label} · {money(stand.priceInMinorUnits, event.currency)} ({stand.available} left)</option>)}</select></label>)}</div>}</>}{theatre && <p className="selected-seat-summary">{selectedSeats.length ? `Selected: ${selectedSeats.join(", ")}` : "Select up to three open seats on the map."}</p>}<div className="detail-total"><span>Total</span><strong>{money(theatre ? selectedSeats.reduce((sum, seat) => sum + seatPrice(seat, event.priceInMinorUnits, tieredSeats), 0) : cricket ? chosenStands.reduce((sum, id) => sum + (CRICKET_STAND_PRICES[id] ?? 0), 0) : event.priceInMinorUnits * Math.min(tickets, Math.max(max, 1)), event.currency)}</strong></div><button className="button button-primary detail-continue" type="button" disabled={started || max === 0 || (directBookingEnabled() && (!Number.isInteger(tickets) || tickets < 1 || tickets > max)) || (theatre && selectedSeats.length === 0) || (theatre && !seatMap) || !cricketReady} onClick={() => onBook(event, theatre ? selectedSeats.length : Math.min(tickets, max), theatre ? selectedSeats : undefined, cricket ? chosenStands : undefined)}>{started ? "Event started" : event.availableSeats === 0 ? "Sold out" : max === 0 ? "Limit reached" : directBookingEnabled() ? "Review booking" : "Continue to payment"}<ArrowRight size={17} /></button>{!directBookingEnabled() && remaining === 0 && <p className="ticket-limit-note">Your booking account is limited to 3 tickets for this event.</p>}{!directBookingEnabled() && remaining > 0 && <small>Maximum {remaining} more {remaining === 1 ? "ticket" : "tickets"} for your account.</small>}</aside>
    </div>
  </div>;
}

function CheckoutScreen({
  event,
  tickets,
  seatIds,
  standIds,
  busy,
  onPay,
  onBack,
}: {
  event: Event;
  tickets: number;
  seatIds?: string[];
  standIds?: string[];
  busy: boolean;
  onPay: () => void;
  onBack: () => void;
}) {
  const date = dateParts(event.startsAt);
  const total = seatIds?.length ? seatIds.reduce((sum, seat) => sum + seatPrice(seat, event.priceInMinorUnits, /^(theatre|theater|movie)$/i.test(event.category.trim())), 0)
    : standIds?.length ? standIds.reduce((sum, id) => sum + CRICKET_STAND_PRICES[id], 0)
    : event.priceInMinorUnits * tickets;

  return (
    <section className="checkout-page" aria-labelledby="checkout-title">
      <button className="quiet-button checkout-back" type="button" onClick={onBack}><ArrowLeft size={15} /> Back to events</button>
      <div className="checkout-heading"><p className="eyebrow">ONE LAST STEP</p><h1 id="checkout-title">Your moment awaits.</h1><p>{directBookingEnabled() ? "Review your tickets before confirming." : "Choose a payment method to reserve your tickets."}</p></div>
      <div className="checkout-layout">
        <form className="payment-panel" onSubmit={(submit) => { submit.preventDefault(); onPay(); }}>
          {directBookingEnabled() ? <p className="payment-methods-title">Confirm your reservation</p> : <><div className="payment-methods">
            <p className="payment-methods-title">Secure payment with Razorpay</p>
            <p className="payment-method-copy"><strong>Choose how to pay in the Razorpay checkout</strong><small>UPI, cards, net banking, and other enabled methods.</small></p>
          </div>
          <p className="demo-payment-note"><ShieldCheck size={15} /> Your tickets are confirmed only after Razorpay verifies your payment.</p></>}
          <button className="button button-primary payment-submit" type="submit" disabled={busy}>
            {directBookingEnabled() ? (busy ? "Confirming…" : "Confirm booking") : (busy ? "Opening secure checkout…" : "Pay " + money(total, event.currency) + " and book")}
            {!busy && <ArrowRight size={17} />}
          </button>
        </form>

        <aside className="checkout-summary" aria-label="Order summary">
          <p className="eyebrow">YOUR ORDER</p>
          <h2>{event.name}</h2>
          <p className="checkout-event-detail"><CalendarDays size={14} /> {date.full}</p>
          <p className="checkout-event-detail"><MapPin size={14} /> {event.venue}</p>
          {seatIds?.length ? <p className="checkout-event-detail">Seats {seatIds.join(", ")}</p> : null}
          {standIds?.length ? <p className="checkout-event-detail">Stands {standIds.join(", ")}</p> : null}
          <div className="checkout-price-row"><span>{tickets} {tickets === 1 ? "ticket" : "tickets"}{!standIds?.length && !seatIds?.length ? ` × ${money(event.priceInMinorUnits, event.currency)}` : ""}</span><strong>{money(total, event.currency)}</strong></div>
          <div className="checkout-total"><span>Total</span><strong>{money(total, event.currency)}</strong></div>
        </aside>
      </div>
    </section>
  );
}

function emptyEventForm() {
  return { eventCode: "", name: "", venue: "", category: "music", startsAt: "", endsAt: "", price: "", totalSeats: "" };
}

function localInputDate(value: string) {
  const date = new Date(value);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function EventStatusCard({ event, adminToken, onOpen, onSaved }: {
  event: Event;
  adminToken?: string;
  onOpen: () => void;
  onSaved: (event: Event) => void;
}) {
  const closed = closedEventStatus(event);
  const [endTime, setEndTime] = useState(() => event.endsAt ? localInputDate(event.endsAt) : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  async function saveEndTime(submit: React.FormEvent<HTMLFormElement>) {
    submit.preventDefault();
    if (!adminToken || saving) return;
    setError("");
    setSaved(false);
    const end = new Date(endTime);
    if (!Number.isFinite(end.getTime()) || end.getTime() <= Date.parse(event.startsAt)) {
      setError("Enter an end date and time later than the event start.");
      return;
    }
    setSaving(true);
    try {
      const { event: updated } = await apiRequest<{ event: Event }>(`/api/events/${encodeURIComponent(event.id)}/end-time`, adminToken, {
        method: "PUT",
        body: JSON.stringify({ endsAt: end.toISOString() }),
      });
      onSaved(updated);
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The end time could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <li className="event-closed-notice">
      <span className="event-status-badge">{closed?.label ?? "Booking closed"}</span>
      <h2>{event.name}</h2>
      <p>{dateParts(event.startsAt).full} · {event.venue}</p>
      {event.endsAt && <p>
        {Date.parse(event.endsAt) <= Date.now() ? "Ended " : "Ends "}
        <time dateTime={event.endsAt}>{new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(event.endsAt))}</time>
      </p>}
      <p>{closed?.message ?? "You can no longer book tickets."}</p>
      <button className="quiet-button" type="button" onClick={onOpen}>View event</button>
      {adminToken && (
        <details className="event-end-editor">
          <summary>{event.endsAt ? "Edit end date and time" : "Set end date and time"}</summary>
          <form onSubmit={(submit) => void saveEndTime(submit)}>
            <label className="field-label">
              End date and time (local time)
              <input type="datetime-local" min={localInputDate(event.startsAt)} required value={endTime} onChange={(change) => { setEndTime(change.target.value); setSaved(false); setError(""); }} disabled={saving} />
            </label>
            <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Saving…" : "Save end time"}</button>
          </form>
          {error && <p className="event-end-error" role="alert">{error}</p>}
          {saved && <p role="status">End time saved.</p>}
        </details>
      )}
    </li>
  );
}

function AdminPanel({
  events,
  token,
  onMutation,
  onError,
}: {
  events: Event[];
  token: string;
  onMutation: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [form, setForm] = useState(emptyEventForm());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [seatInputs, setSeatInputs] = useState<Record<string, string>>({});

  function updateField(field: keyof ReturnType<typeof emptyEventForm>, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function beginEdit(event: Event) {
    setEditingId(event.id);
    setForm({ eventCode: event.eventCode, name: event.name, venue: event.venue, category: event.category, startsAt: localInputDate(event.startsAt), endsAt: event.endsAt ? localInputDate(event.endsAt) : "", price: (event.priceInMinorUnits / 100).toFixed(2), totalSeats: String(event.totalSeats) });
    document.getElementById("event-form-title")?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  async function saveEvent(submit: React.FormEvent<HTMLFormElement>) {
    submit.preventDefault();
    onError("");
    setSaving(true);
    try {
      const payload = {
        eventCode: form.eventCode.trim().toUpperCase(),
        name: form.name.trim(),
        venue: form.venue.trim(),
        category: form.category.trim().toLowerCase(),
        startsAt: new Date(form.startsAt).toISOString(),
        endsAt: form.endsAt ? new Date(form.endsAt).toISOString() : null,
        priceInMinorUnits: Math.round(Number(form.price) * 100),
        currency: CURRENCY,
        ...(!editingId ? { totalSeats: Number(form.totalSeats) } : {}),
      };
      await apiRequest(editingId ? `/api/events/${editingId}` : "/api/events", token, {
        method: editingId ? "PUT" : "POST",
        body: JSON.stringify(payload),
      });
      onMutation(editingId ? "Event details updated." : "Event published to the listing.");
      setEditingId(null);
      setForm(emptyEventForm());
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "The event could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function addSeats(event: Event) {
    const seats = Number(seatInputs[event.id]);
    if (!Number.isSafeInteger(seats) || seats < 1) {
      onError("Enter a whole number of at least one seat.");
      return;
    }
    onError("");
    try {
      await apiRequest(`/api/events/${event.id}/add-seats`, token, { method: "POST", body: JSON.stringify({ seats }) });
      onMutation(`${seats} seats added to ${event.name}.`);
      setSeatInputs((current) => ({ ...current, [event.id]: "" }));
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "Seats could not be added.");
    }
  }

  async function deleteEvent(event: Event) {
    if (!window.confirm(`Delete ${event.name}? Events with booking history cannot be deleted.`)) return;
    onError("");
    try {
      await apiRequest(`/api/events/${event.id}`, token, { method: "DELETE" });
      onMutation("Event removed.");
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "The event could not be deleted.");
    }
  }

  return (
    <div className="admin-layout">
      <section className="admin-intro">
        <div>
          <p className="eyebrow"><ShieldCheck size={14} /> ADMIN SPACE</p>
          <h1>Put something<br /><em>on the calendar.</em></h1>
          <p>Create event listings, keep seat counts current, and make sure every detail reads right.</p>
        </div>
        <div className="admin-stat"><span>EVENT LISTINGS</span><strong>{events.length.toString().padStart(2, "0")}</strong><span>published events</span></div>
      </section>

      <section className="admin-form-panel">
        <div className="section-heading admin-form-heading">
          <div><p className="eyebrow">{editingId ? "EDIT EVENT" : "NEW LISTING"}</p><h2 id="event-form-title">{editingId ? "Update the details." : "Give the night a name."}</h2></div>
          {editingId && <button className="text-button" type="button" onClick={() => { setEditingId(null); setForm(emptyEventForm()); }}>Cancel edit</button>}
        </div>
        <form className="admin-event-form" onSubmit={saveEvent}>
          <label className="field-label">Event code<input required maxLength={64} value={form.eventCode} onChange={(event) => updateField("eventCode", event.target.value)} placeholder="NIGHT-JAZZ-01" /></label>
          <label className="field-label">Event name<input required maxLength={120} value={form.name} onChange={(event) => updateField("name", event.target.value)} placeholder="A night worth going out for" /></label>
          <label className="field-label">Venue<input required maxLength={120} value={form.venue} onChange={(event) => updateField("venue", event.target.value)} placeholder="Venue and neighborhood" /></label>
          <label className="field-label">Category<input required maxLength={40} value={form.category} onChange={(event) => updateField("category", event.target.value)} placeholder="music, theatre, food…" /></label>
          <label className="field-label">Starts at<input required type="datetime-local" value={form.startsAt} onChange={(event) => updateField("startsAt", event.target.value)} /></label>
          <label className="field-label">Ends at (optional)<input type="datetime-local" min={form.startsAt || undefined} value={form.endsAt} onChange={(event) => updateField("endsAt", event.target.value)} /></label>
          <label className="field-label">Ticket price ({CURRENCY})<input required type="number" min="0" step="0.01" value={form.price} onChange={(event) => updateField("price", event.target.value)} placeholder="0.00" /></label>
          {!editingId && <label className="field-label">Total seats<input required type="number" min="1" step="1" value={form.totalSeats} onChange={(event) => updateField("totalSeats", event.target.value)} placeholder="120" /></label>}
          <button className="button button-primary admin-submit" type="submit" disabled={saving}>{saving ? "Saving…" : editingId ? "Save changes" : "Publish event"}<ArrowRight size={16} /></button>
        </form>
      </section>

      <section className="admin-events">
        <div className="section-heading"><div><p className="eyebrow">YOUR EVENT LINEUP</p><h2>On the calendar.</h2></div><span className="count-label">{events.length} {events.length === 1 ? "event" : "events"}</span></div>
        {events.length === 0 ? <p className="empty-copy">Your next event will show here once it is published.</p> : (
          <div className="admin-event-list">{events.map((event) => (
            <article className="admin-event-row" key={event.id}>
              <div className="mini-date"><span>{dateParts(event.startsAt).month}</span><strong>{dateParts(event.startsAt).day}</strong></div>
              <div className="admin-event-info"><h3>{event.name}</h3><p><MapPin size={13} /> {event.venue}</p><span>{event.availableSeats} / {event.totalSeats} seats available</span></div>
              <div className="admin-row-actions">
                <button type="button" className="quiet-button" onClick={() => beginEdit(event)}>Edit</button>
                <div className="seat-add-form"><label htmlFor={`add-seats-${event.id}`}>Add seats</label><input id={`add-seats-${event.id}`} aria-label={`Add seats for ${event.name}`} type="number" min="1" step="1" value={seatInputs[event.id] ?? ""} onChange={(change) => setSeatInputs((current) => ({ ...current, [event.id]: change.target.value }))} /><button type="button" className="icon-button" aria-label={`Add seats to ${event.name}`} onClick={() => void addSeats(event)}><Plus size={15} /></button></div>
                <button type="button" className="icon-button icon-danger" aria-label={`Delete ${event.name}`} onClick={() => void deleteEvent(event)}><Trash2 size={15} /></button>
              </div>
            </article>
          ))}</div>
        )}
      </section>
    </div>
  );
}

export function App({ clerk }: { clerk?: ClerkAuth } = {}) {
  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [page, setPage] = useState<Page>("explore");
  const [events, setEvents] = useState<Event[]>([]);
  const [eventDirectory, setEventDirectory] = useState<{ page: "admin" | "status"; events: Event[] } | null>(null);
  const [directoryRevision, setDirectoryRevision] = useState(0);
  const [, setEventClock] = useState(Date.now);
  const [wishlistState, setWishlistState] = useState<{
    userId: string;
    events: Event[] | null;
    pending: string[];
    error: string;
  } | null>(null);
  const [wishlistRetry, setWishlistRetry] = useState(0);
  const [eventReturnPage, setEventReturnPage] = useState<EventReturnPage>("explore");
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [checkoutSelection, setCheckoutSelection] = useState<{ event: Event; tickets: number; seatIds?: string[]; standIds?: string[] } | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<Event | null>(null);
  const [cancellationSelection, setCancellationSelection] = useState<{ bookingId: string; tickets: number; standTicketIndexes: number[]; seatIds: string[]; refundMethod: string } | null>(null);
  const [cancelingBookingId, setCancelingBookingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyEvent, setBusyEvent] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [bookingConfirmations, setBookingConfirmations] = useState<string[]>([]);
  const [filters, setFilters] = useState({ name: "", category: "", venue: "", from: "", to: "", minPrice: "", maxPrice: "" });
  const profileName = clerk?.profileName?.trim() || session?.user.name || "Spotlight member";
  const firstName = profileName.trim().split(/\s+/)[0];
  const profileAvatar = clerk?.profileImage
    ? <img src={clerk.profileImage} alt="" />
    : <UserRound aria-hidden="true" />;

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        if (clerk) {
          if (!clerk.isLoaded) return;
          if (!clerk.isSignedIn) { if (active) { setSession(null); setAuthLoading(false); } return; }
          const token = await clerk.getToken();
          if (!token) throw new Error("Clerk could not create a session token.");
          const result = await apiRequest<{ user: User }>("/api/auth/session", token);
          if (active) { setSession({ token, user: result.user }); setError(""); setAuthLoading(false); }
          return;
        }
        const saved = localStorage.getItem("afterhours-session");
        if (!saved) { if (active) setAuthLoading(false); return; }
        const previous = JSON.parse(saved) as Session;
        const result = await apiRequest<{ user: User }>("/api/auth/session", previous.token);
        if (!active) return;
        setSession({ token: previous.token, user: result.user });
        setPage("explore");
        setAuthLoading(false);
      } catch (cause) {
        if (!active) return;
        if (!clerk) localStorage.removeItem("afterhours-session");
        setSession(null);
        if (!(cause instanceof Error && "status" in cause && cause.status === 401)) setError(cause instanceof Error ? cause.message : "Your account could not be loaded.");
        setAuthLoading(false);
      }
    })();
    return () => { active = false; };
  }, [clerk?.isLoaded, clerk?.isSignedIn]);

  useEffect(() => {
    if (!clerk || !session) return;
    const interval = window.setInterval(() => { void clerk.getToken().then((token) => { if (token) setSession((current) => current ? { ...current, token } : current); }); }, 45_000);
    return () => window.clearInterval(interval);
  }, [clerk?.isSignedIn, session?.user.id]);

  useEffect(() => {
    if (bookingConfirmations.length === 0) return;
    const timeout = window.setTimeout(() => {
      setBookingConfirmations((current) => current.slice(1));
    }, 4000);
    return () => window.clearTimeout(timeout);
  }, [bookingConfirmations]);

  const loadEvents = useCallback(async (query = "") => {
    if (!session) return;
    setLoading(true);
    setError("");
    try {
      const result = await apiRequest<{ events: Event[] }>(query ? `/api/events/search?${query}` : "/api/events", session.token);
      setEvents(result.events);
    } catch (cause) {
      if (cause instanceof Error && "status" in cause && cause.status === 401) {
        handleLogout();
        return;
      }
      setError(cause instanceof Error ? cause.message : "The event listing could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [session, handleLogout]);

  const loadBookings = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    setError("");
    try {
      const result = await apiRequest<{ bookings: Booking[] }>("/api/bookings/me", session.token);
      setBookings(result.bookings);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Your bookings could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    if (session) void loadEvents();
  }, [session?.user.id]);

  useEffect(() => {
    if (page !== "status" && page !== "event" && page !== "checkout") return;
    const timer = window.setInterval(() => setEventClock(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, [page]);

  useEffect(() => {
    if (!session || (page !== "status" && page !== "admin")) return;
    const controller = new AbortController();
    const path = page === "status" ? "/api/events/status" : "/api/events/manage";
    const token = session.token;
    setEventDirectory(null);
    void apiRequest<{ events: Event[] }>(path, token, { signal: controller.signal })
      .then(({ events }) => { if (!controller.signal.aborted) setEventDirectory({ page, events }); })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "The events could not be loaded.");
      });
    return () => controller.abort();
  }, [page, directoryRevision, session?.user.id]);

  useEffect(() => {
    if (!session) return;
    const { token, user: { id: userId } } = session;
    const controller = new AbortController();
    setWishlistState({ userId, events: null, pending: [], error: "" });
    void apiRequest<{ events: Event[] }>("/api/events/wishlist", token, { signal: controller.signal })
      .then(({ events }) => {
        if (!controller.signal.aborted) setWishlistState({ userId, events, pending: [], error: "" });
      })
      .catch(() => {
        if (!controller.signal.aborted) setWishlistState({ userId, events: null, pending: [], error: "Your wishlist couldn’t be loaded." });
      });
    return () => controller.abort();
  }, [session?.user.id, wishlistRetry]);

  const currentWishlist = wishlistState?.userId === session?.user.id ? wishlistState : null;

  async function toggleWishlist(event: Event) {
    if (!session || !currentWishlist?.events || currentWishlist.pending.includes(event.id)) return;
    const { token, user: { id: userId } } = session;
    const removing = currentWishlist.events.some((saved) => saved.id === event.id);
    const path = `/api/events/${encodeURIComponent(event.id)}/wishlist`;
    setWishlistState((state) => state?.userId === userId
      ? { ...state, pending: [...state.pending, event.id], error: "" }
      : state);
    try {
      let savedEvent: Event | null = null;
      if (removing) {
        await apiRequest<void>(path, token, { method: "DELETE" });
      } else {
        const result = await apiRequest<{ event: Event }>(path, token, { method: "PUT" });
        savedEvent = result.event;
      }
      setWishlistState((state) => {
        if (state?.userId !== userId || !state.events) return state;
        const remaining = state.events.filter(({ id }) => id !== event.id);
        return { ...state, events: savedEvent ? [savedEvent, ...remaining] : remaining };
      });
    } catch (cause) {
      setWishlistState((state) => state?.userId === userId
        ? { ...state, error: cause instanceof Error ? cause.message : "Your wishlist couldn’t be updated." }
        : state);
    } finally {
      setWishlistState((state) => state?.userId === userId
        ? { ...state, pending: state.pending.filter((id) => id !== event.id) }
        : state);
    }
  }

  function handleLogout() {
    if (clerk) void clerk.signOut({ redirectUrl: "/" });
    localStorage.removeItem("afterhours-session");
    setSession(null);
    setPage("explore");
    setEvents([]);
    setWishlistState(null);
    setBookings([]);
    setCheckoutSelection(null);
    setCancellationSelection(null);
    setNotice("");
    setError("");
  }

  async function handleSearch(submit: React.FormEvent<HTMLFormElement>) {
    submit.preventDefault();
    const query = new URLSearchParams();
    if (filters.name.trim()) query.set("name", filters.name.trim());
    if (filters.category) query.set("category", filters.category);
    if (filters.venue.trim()) query.set("venue", filters.venue.trim());
    if (filters.from) query.set("from", new Date(filters.from).toISOString());
    if (filters.to) {
      const end = new Date(filters.to);
      end.setHours(23, 59, 59, 999);
      query.set("to", end.toISOString());
    }
    if (filters.minPrice) query.set("minPrice", String(Math.round(Number(filters.minPrice) * 100)));
    if (filters.maxPrice) query.set("maxPrice", String(Math.round(Number(filters.maxPrice) * 100)));
    await loadEvents(query.toString());
  }

  function beginCheckout(event: Event, tickets: number, seatIds?: string[], standIds?: string[]) {
    const closed = closedEventStatus(event);
    if (closed) { setError(closed.message); return; }
    setError("");
    setNotice("");
    setCheckoutSelection({ event, tickets, seatIds, standIds });
    setPage("checkout");
  }

  function openEvent(event: Event, from: EventReturnPage = "explore") {
    setEventReturnPage(from);
    setSelectedEvent(event);
    setError("");
    setPage("event");
    window.scrollTo(0, 0);
  }

  async function completePayment() {
    if (!session || !checkoutSelection) return;
    const { event, tickets, seatIds, standIds } = checkoutSelection;
    const closed = closedEventStatus(event);
    if (closed) { setError(closed.message); return; }
    setBusyEvent(event.id);
    setError("");
    try {
      if (directBookingEnabled()) {
        const { booking } = await apiRequest<{ booking: Booking }>(`/api/events/${encodeURIComponent(event.id)}/book`, session.token, {
          method: "POST", body: JSON.stringify({ tickets }),
        });
        setBookings((current) => [booking, ...current.filter((item) => item.id !== booking.id)]);
        setBookingConfirmations((current) => [...current, "Booking confirmed. You're in the Spotlight!"]);
        setCheckoutSelection(null);
        setPage("bookings");
        setBusyEvent(null);
        await Promise.all([loadEvents(), loadBookings()]);
        return;
      }
      const { order } = await apiRequest<{ order: { id: string; razorpayOrderId: string; keyId: string; amount: number; currency: string; eventName: string; tickets: number } }>("/api/payments/orders", session.token, {
        method: "POST",
        body: JSON.stringify({ eventId: event.id, tickets, seatIds, standIds }),
      });
      await loadRazorpayCheckout();
      const closedBeforePayment = closedEventStatus(event);
      if (closedBeforePayment) throw new Error(closedBeforePayment.message);
      if (!window.Razorpay) throw new Error("Razorpay Checkout could not be loaded. Check your internet connection and try again.");
      let paymentVerificationStarted = false;
      const checkout = new window.Razorpay({
        key: order.keyId,
        order_id: order.razorpayOrderId,
        amount: order.amount,
        currency: order.currency,
        name: "Spotlight",
        description: `${order.tickets} ${order.tickets === 1 ? "ticket" : "tickets"} · ${order.eventName}`,
        prefill: { name: session.user.name, email: session.user.email, contact: session.user.phoneNumber ?? undefined },
        theme: { color: "#d4e46a" },
        handler: async (payment) => {
          paymentVerificationStarted = true;
          try {
            const result = await apiRequest<{ booking: Booking }>("/api/payments/verify", session.token, {
              method: "POST",
              body: JSON.stringify(payment),
            });
            setBookings((current) => [result.booking, ...current.filter((booking) => booking.id !== result.booking.id)]);
            setNotice("");
            setBookingConfirmations((current) => [...current, "You're all set. Let the experience begin! You're in the Spotlight! Get ready for an unforgettable experience."]);
            setCheckoutSelection(null);
            setPage("bookings");
            await Promise.all([loadEvents(), loadBookings()]);
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : "We could not verify the payment. Please check My tickets before trying again.");
          } finally {
            setBusyEvent(null);
          }
        },
        modal: { ondismiss: () => { if (!paymentVerificationStarted) setBusyEvent(null); } },
      });
      checkout.on("payment.failed", (payment) => {
        setError(payment.error?.description ?? "Payment did not go through. You can try again.");
        setBusyEvent(null);
      });
      checkout.open();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Your booking could not be completed.");
      setBusyEvent(null);
    }
  }

  async function handleCancel(booking: Booking, tickets: number, standTicketIndexes: number[] = [], seatIds: string[] = [], refundMethod?: string) {
    if (!session) return;
    setError("");
    setCancelingBookingId(booking.id);
    try {
      const result = await apiRequest<{ booking: Booking; cancellation: Booking; refund?: { status: string; amount: number } }>(`/api/bookings/${booking.id}/cancel`, session.token, { method: "POST", body: JSON.stringify({ tickets, standTicketIndexes, seatIds, refundMethod }) });
      setBookings((current) => {
        const updated = current.map((item) => item.id === result.booking.id ? result.booking : item);
        return result.cancellation.id === result.booking.id ? updated : [result.cancellation, ...updated];
      });
      setCancellationSelection(null);
      setNotice("");
      setBookingConfirmations((current) => [...current, `Your booking has been cancelled. We hope to see you at another event.${result.refund ? ` Refund of ${money(result.refund.amount, booking.currency)} is ${result.refund.status.toLowerCase()} to your original payment method.` : ""}`]);
      await loadEvents();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The booking could not be cancelled.");
    } finally {
      setCancelingBookingId(null);
    }
  }

  async function navigate(next: Page) {
    setPage(next);
    setError("");
    setNotice("");
    window.scrollTo(0, 0);
    if (next === "bookings") await loadBookings();
    if (next === "explore") await loadEvents();
  }

  async function refreshAfterAdmin(message: string) {
    setDirectoryRevision((revision) => revision + 1);
    await loadEvents();
    setNotice(message);
  }

  if (authLoading) return <main className="auth-loading"><span className="loading-orbit" /><p>Connecting your account…</p></main>;
  if (!session) return <AuthScreen error={error} clerk={clerk} onSession={(next) => { setError(""); setSession(next); setPage("explore"); }} />;

  const darkBackground = page === "explore" || page === "event" || page === "checkout" || page === "bookings" || page === "status";
  const directoryEvents = eventDirectory?.page === page ? eventDirectory.events : null;
  const checkoutClosed = checkoutSelection ? closedEventStatus(checkoutSelection.event) : null;
  const wishlist: WishlistControls = {
    events: currentWishlist?.events ?? null,
    pending: currentWishlist?.pending ?? [],
    toggle: (event) => void toggleWishlist(event),
  };
  const WishlistHeading = page === "wishlist" ? "h1" : "h2";
  const wishlistSection = (
    <section className="account-wishlist" aria-labelledby="wishlist-heading" aria-busy={!wishlist.events && !currentWishlist?.error}>
      <WishlistHeading id="wishlist-heading">Wishlist</WishlistHeading>
      {wishlist.events === null ? (
        !currentWishlist?.error && <p role="status">Loading saved events…</p>
      ) : wishlist.events.length === 0 ? (
        <div className="wishlist-empty">
          <p>Save events from Explore to find them here later.</p>
          <button className="quiet-button" type="button" onClick={() => void navigate("explore")}>Explore events</button>
        </div>
      ) : (
        <ul className="wishlist-events">
          {wishlist.events.map((event) => (
            <li key={event.id}>
              <div>
                <button className="event-title-link" type="button" onClick={() => openEvent(event, page === "wishlist" ? "wishlist" : "account")}>{event.name}</button>
                <p>{dateParts(event.startsAt).full} · {event.venue}</p>
              </div>
              <button className="quiet-button" type="button" aria-label={`Remove ${event.name} from wishlist`} disabled={wishlist.pending.includes(event.id)} onClick={() => wishlist.toggle(event)}>Remove</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
  return (
    <div className={`app-shell${darkBackground ? " app-shell-dark" : ""}`}>
      {bookingConfirmations.length > 0 && (
        <div className="booking-toast-stack" role="region" aria-label="Booking confirmations">
          {bookingConfirmations.map((message, index) => (
            <div className="booking-toast" role="status" key={`${message}-${index}`}>
              <span className="booking-toast-check"><Check size={16} /></span>
              <span>{message}</span>
            </div>
          ))}
        </div>
      )}
      <header className="topbar">
        <a href="#explore" className="brand" onClick={(event) => { event.preventDefault(); void navigate("explore"); }} aria-label="Spotlight home">
          <SpotlightLogoMark />
          <span className="spotlight-wordmark">Spotlight<span className="spotlight-wordmark-period">.</span><small>Be where it happens.</small></span>
        </a>
        <nav className="primary-nav" aria-label="Main navigation">
          <button className={page === "explore" ? "nav-link nav-link-active" : "nav-link"} type="button" onClick={() => void navigate("explore")}><Compass size={15} /> Explore</button>
          <button className={page === "bookings" ? "nav-link nav-link-active" : "nav-link"} type="button" onClick={() => void navigate("bookings")}><Ticket size={15} /> My tickets</button>
          <button className={page === "wishlist" ? "nav-link nav-link-active" : "nav-link"} type="button" aria-current={page === "wishlist" ? "page" : undefined} onClick={() => void navigate("wishlist")}><Heart size={15} aria-hidden="true" /> Wishlist</button>
          <button className={page === "status" ? "nav-link nav-link-active" : "nav-link"} type="button" aria-current={page === "status" ? "page" : undefined} onClick={() => void navigate("status")}><Clock3 size={15} aria-hidden="true" /> Event status</button>
          {session.user.role === "ADMIN" && <button className={page === "admin" ? "nav-link nav-link-active" : "nav-link"} type="button" onClick={() => void navigate("admin")}><ShieldCheck size={15} /> Manage events</button>}
        </nav>
        <div className="topbar-user">
          <button className="account-trigger" type="button" onClick={() => void navigate("account")} aria-label="My account" aria-current={page === "account" ? "page" : undefined}>
            <span className="user-avatar">{profileAvatar}</span>
            <span className="user-name">{firstName}</span>
          </button>
          <button className="logout-button" type="button" onClick={handleLogout} aria-label="Sign out"><LogOut size={16} /></button>
        </div>
      </header>

      <main className="main-content">
        {error && <div className="alert alert-error" role="alert"><span>{error}</span><button className="alert-close" onClick={() => setError("")} aria-label="Dismiss error">×</button></div>}
        {notice && <div className="alert alert-success" role="status"><Check size={16} /><span>{notice}</span><button className="alert-close" onClick={() => setNotice("")} aria-label="Dismiss message">×</button></div>}
        {(page === "explore" || page === "account" || page === "wishlist") && currentWishlist?.error && (
          <div className="alert alert-error" role="alert">
            <span>{currentWishlist.error}</span>
            {!wishlist.events && <button className="quiet-button" type="button" onClick={() => setWishlistRetry((attempt) => attempt + 1)}>Retry</button>}
          </div>
        )}

        {page === "wishlist" && <div className="account-dashboard">{wishlistSection}</div>}

        {page === "account" && (
          <section className="account-dashboard" aria-labelledby="account-heading">
            <button className="quiet-button account-back" type="button" onClick={() => void navigate("explore")}><ArrowLeft size={16} aria-hidden="true" /> Back to events</button>
            <div className="account-profile">
              <span className="user-avatar account-profile-avatar">{profileAvatar}</span>
              <div className="account-profile-details">
                <h1 id="account-heading">My account</h1>
                <strong>{profileName}</strong>
                <p>{clerk?.profileEmail || session.user.email}</p>
              </div>
            </div>
            <div className="account-actions">
              <button className="account-action" type="button" onClick={() => void navigate("bookings")}>
                <Ticket size={21} aria-hidden="true" />
                <span><strong>My tickets</strong><small>View bookings and manage cancellations.</small></span>
                <ChevronRight size={18} aria-hidden="true" />
              </button>
              {clerk && (
                <button className="account-action" type="button" onClick={clerk.openUserProfile}>
                  <Settings size={21} aria-hidden="true" />
                  <span><strong>Account settings</strong><small>Edit your profile and manage sign-in methods.</small></span>
                  <ChevronRight size={18} aria-hidden="true" />
                </button>
              )}
              {session.user.role === "ADMIN" && (
                <button className="account-action" type="button" onClick={() => void navigate("admin")}>
                  <ShieldCheck size={21} aria-hidden="true" />
                  <span><strong>Manage events</strong><small>Update event listings and availability.</small></span>
                  <ChevronRight size={18} aria-hidden="true" />
                </button>
              )}
              <button className="account-action" type="button" onClick={handleLogout}>
                <LogOut size={21} aria-hidden="true" />
                <span><strong>Sign out</strong></span>
              </button>
            </div>
            {wishlistSection}
            <details className="account-booking-help">
              <summary>Booking help</summary>
              <p>{directBookingEnabled() ? "Cancel local bookings from My tickets before the event starts." : "Cancel eligible tickets from My tickets more than 24 hours before the event. Razorpay returns refunds to the original payment method."}</p>
              <button className="quiet-button" type="button" onClick={() => void navigate("bookings")}>Go to My tickets</button>
            </details>
          </section>
        )}

        {page === "status" && (
          <section className="event-status-page" aria-labelledby="event-status-heading">
            <header className="checkout-heading">
              <h1 id="event-status-heading">Event status</h1>
              <p>Booking closes as soon as an event starts.</p>
            </header>
            {!directoryEvents ? (
              error ? <button className="button button-primary" type="button" onClick={() => { setError(""); setDirectoryRevision((revision) => revision + 1); }}>Retry</button>
                : <p className="loading-state" role="status">Loading event status…</p>
            ) : directoryEvents.length === 0 ? (
              <div className="event-closed-notice"><p>No events have started yet.</p></div>
            ) : (
              <ul className="event-status-list">
                {directoryEvents.map((event) => (
                  <EventStatusCard
                    key={event.id}
                    event={event}
                    adminToken={session.user.role === "ADMIN" ? session.token : undefined}
                    onOpen={() => openEvent(event, "status")}
                    onSaved={(updated) => setEventDirectory((current) => current?.page === "status"
                      ? { ...current, events: current.events.map((item) => item.id === updated.id ? updated : item) }
                      : current)}
                  />
                ))}
              </ul>
            )}
          </section>
        )}

        {page === "checkout" && checkoutClosed && (
          <section className="event-closed-notice" role="status">
            <strong>{checkoutClosed.label}</strong><p>{checkoutClosed.message}</p>
            <button className="quiet-button" type="button" onClick={() => void navigate("status")}>View event status</button>
          </section>
        )}

        {page === "checkout" && checkoutSelection && !checkoutClosed && (
          <CheckoutScreen
            event={checkoutSelection.event}
            tickets={checkoutSelection.tickets}
            seatIds={checkoutSelection.seatIds}
            standIds={checkoutSelection.standIds}
            busy={busyEvent === checkoutSelection.event.id}
            onPay={() => void completePayment()}
            onBack={() => { setCheckoutSelection(null); setPage("explore"); setError(""); }}
          />
        )}

        {page === "event" && selectedEvent && <EventDetail key={selectedEvent.id} event={eventReturnPage === "status" ? selectedEvent : events.find((item) => item.id === selectedEvent.id) ?? selectedEvent} token={session.token} onBack={() => void navigate(eventReturnPage)} backLabel={eventReturnPage === "status" ? "Back to Event status" : eventReturnPage === "explore" ? "All events" : "Back to Wishlist"} onBook={beginCheckout} />}

        {page === "explore" && (
          <>
            <section className="welcome-line"><div><span className="eyebrow eyebrow-dim"><span className="live-dot" /> WHAT'S ON IN YOUR CITY</span><h1>Find your moment. Live it.</h1><p>From electrifying concerts to thrilling sports and inspiring conferences, discover experiences worth showing up for.</p></div><span className="welcome-note">{events.length} upcoming {events.length === 1 ? "event" : "events"}</span></section>
            <TrendingCarousel events={events} onOpen={openEvent} wishlist={wishlist} />

            <section className="search-panel" aria-label="Find events">
              <form onSubmit={handleSearch}>
                <label className="search-main-field"><Search size={18} /><span className="sr-only">Search events</span><input aria-label="Search events" value={filters.name} onChange={(event) => setFilters((current) => ({ ...current, name: event.target.value }))} placeholder="An artist, a feeling, an event…" /></label>
                <span className="search-divider" />
                <label className="search-select-field"><span className="search-mini-icon"><Sparkles size={16} /></span><span className="sr-only">Category</span><select aria-label="Category" value={filters.category} onChange={(event) => setFilters((current) => ({ ...current, category: event.target.value }))}><option value="">All categories</option><option value="concert">Concert</option><option value="music">Music</option><option value="sports">Sports</option><option value="conference">Conference</option><option value="movie">Movie</option><option value="theatre">Theatre</option><option value="food">Food & drink</option><option value="comedy">Comedy</option><option value="arts">Arts & culture</option></select><ChevronDown size={14} className="select-chevron" /></label>
                <label className="search-select-field search-venue-field"><MapPin size={16} /><span className="sr-only">Venue</span><input aria-label="Venue" value={filters.venue} onChange={(event) => setFilters((current) => ({ ...current, venue: event.target.value }))} placeholder="Neighborhood or venue" /></label>
                <button className="button button-primary search-button" type="submit" disabled={loading}>Find events <ArrowRight size={16} /></button>
                <div className="advanced-filters">
                  <details><summary><span>More filters</span><ChevronDown size={14} /></summary><div className="advanced-filter-fields">
                    <label className="field-label">From<input type="date" value={filters.from} onChange={(event) => setFilters((current) => ({ ...current, from: event.target.value }))} /></label>
                    <label className="field-label">Through<input type="date" value={filters.to} onChange={(event) => setFilters((current) => ({ ...current, to: event.target.value }))} /></label>
                    <label className="field-label">Min price ({CURRENCY})<input type="number" min="0" step="0.01" aria-label={`Min price (${CURRENCY})`} value={filters.minPrice} onChange={(event) => setFilters((current) => ({ ...current, minPrice: event.target.value }))} placeholder="Any" /></label>
                    <label className="field-label">Max price ({CURRENCY})<input type="number" min="0" step="0.01" aria-label={`Max price (${CURRENCY})`} value={filters.maxPrice} onChange={(event) => setFilters((current) => ({ ...current, maxPrice: event.target.value }))} placeholder="Any" /></label>
                  </div></details>
                </div>
              </form>
            </section>

            <section className="event-section" aria-labelledby="events-heading">
              <div className="section-heading"><div><p className="eyebrow">THE SHORTLIST</p><h2 id="events-heading">Make it a night.</h2></div><div className="section-meta"><span>{loading ? "Finding your next plan…" : `${events.length} ${events.length === 1 ? "plan" : "plans"} worth making`}</span><CalendarDays size={17} /></div></div>
              {loading && events.length === 0 ? <div className="loading-state"><span className="loading-orbit" /><p>Checking what's happening…</p></div> : events.length === 0 ? (
                <div className="empty-state"><div className="empty-symbol"><Search size={23} /></div><h3>No plans found. Yet.</h3><p>Try a different search or clear a filter. The city is bigger than one result.</p><button className="quiet-button" type="button" onClick={() => { setFilters({ name: "", category: "", venue: "", from: "", to: "", minPrice: "", maxPrice: "" }); void loadEvents(); }}>Clear all filters</button></div>
              ) : (
                <div className="event-grid">{events.map((event) => <div id={`event-${event.id}`} key={event.id}><EventCard event={event} onOpen={openEvent} wishlist={wishlist} /></div>)}</div>
              )}
            </section>
          </>
        )}

        {page === "bookings" && (
          <section className="booking-page">
            <div className="booking-intro"><p className="eyebrow"><Ticket size={14} /> YOUR TICKETS, ALL HERE</p><h1>Plans worth<br /><em>keeping.</em></h1><p>Every ticket you have booked, in one place. {directBookingEnabled() ? "Local bookings can be cancelled before the event starts." : "Cancel tickets more than 24 hours before an event."}</p></div>
            <div className="section-heading booking-heading"><div><p className="eyebrow">BOOKING HISTORY</p><h2>Your experiences, all in one place.</h2></div><span className="count-label">{bookings.length} {bookings.length === 1 ? "booking" : "bookings"}</span></div>
            {loading && bookings.length === 0 ? <div className="loading-state"><span className="loading-orbit" /><p>Finding your tickets…</p></div> : bookings.length === 0 ? <div className="empty-state booking-empty"><div className="empty-symbol"><Ticket size={23} /></div><h3>Your next story starts outside.</h3><p>You have not booked an event yet. The next good night is one click away.</p><button className="button button-dark" type="button" onClick={() => void navigate("explore")}>Explore events <ArrowRight size={16} /></button></div> : (
              <div className="booking-list">{bookings.map((booking) => {
                const date = dateParts(booking.event.startsAt);
                const timeUntilEvent = new Date(booking.event.startsAt).getTime() - Date.now();
                const directBooking = directBookingEnabled() && !booking.paymentOrderId;
                const canCancel = booking.status === "CONFIRMED" && timeUntilEvent > (directBooking ? 0 : CANCELLATION_CUTOFF_MS);
                const isCricketBooking = !directBooking && /cricket/i.test(booking.event.name) && /sport|cricket/i.test(booking.event.category);
                const isTheatreBooking = !directBooking && /^(theatre|theater|movie)$/i.test(booking.event.category.trim());
                const standsForBooking = bookingStands(booking);
                const seatsForBooking = bookingSeats(booking);
                return <article className={`booking-card booking-${booking.status.toLowerCase()}`} key={booking.id} aria-label={`Booking: ${booking.event.name}`}>
                  <div className="booking-ticket-date"><span>{date.month}</span><strong>{date.day}</strong><span className="ticket-notch ticket-notch-top" /><span className="ticket-notch ticket-notch-bottom" /></div>
                  <div className="booking-card-main"><div className="booking-title-row"><div><p className="event-date-line"><Clock3 size={13} /> {date.full}</p><h3>{booking.event.name}</h3><p className="event-venue"><MapPin size={14} /> {booking.event.venue}</p></div><span className={`status-pill status-${booking.status.toLowerCase()}`}>{booking.status === "CONFIRMED" ? "Confirmed" : "Cancelled"}</span></div>
                    <div className="booking-details"><span>{booking.tickets} {booking.tickets === 1 ? "ticket" : "tickets"}</span><span>{money(booking.totalPriceInMinorUnits, booking.currency)}</span><span>Booked {new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" }).format(new Date(booking.bookedAt))}</span></div>
                    {canCancel ? (
                      <>
                        <button className="quiet-button cancel-booking" type="button" disabled={cancelingBookingId === booking.id} onClick={() => { setError(""); setCancellationSelection({ bookingId: booking.id, tickets: 1, standTicketIndexes: [], seatIds: [], refundMethod: "" }); }}>
                          {cancelingBookingId === booking.id ? "Cancelling…" : "Cancel tickets"}
                        </button>
                        {cancellationSelection?.bookingId === booking.id && (
                          <form className="cancel-quantity-form" onSubmit={(submit) => { submit.preventDefault(); const count = isCricketBooking ? cancellationSelection.standTicketIndexes.length : isTheatreBooking && seatsForBooking.length === booking.tickets ? cancellationSelection.seatIds.length : cancellationSelection.tickets; void handleCancel(booking, count, cancellationSelection.standTicketIndexes, cancellationSelection.seatIds, cancellationSelection.refundMethod); }}>
                            {isCricketBooking ? (
                              <fieldset className="cancel-stand-picker">
                                <legend>Choose the cricket ticket(s) to cancel</legend>
                                {standsForBooking.length === booking.tickets ? standsForBooking.map((stand, index) => (
                                  <label key={`${stand}-${index}`}>
                                    <input type="checkbox" checked={cancellationSelection.standTicketIndexes.includes(index)} disabled={cancelingBookingId === booking.id} onChange={(change) => setCancellationSelection((current) => {
                                      if (!current) return current;
                                      const indexes = new Set(current.standTicketIndexes);
                                      if (change.target.checked) indexes.add(index); else indexes.delete(index);
                                      return { ...current, standTicketIndexes: [...indexes].sort((a, b) => a - b) };
                                    })} />
                                    <span>Ticket {index + 1} · Stand {stand} · {money(CRICKET_STAND_PRICES[stand] ?? 0, booking.currency)}</span>
                                  </label>
                                )) : <p className="cancel-closed">Stand details are unavailable for this booking. Please contact the event administrator.</p>}
                              </fieldset>
                            ) : isTheatreBooking && seatsForBooking.length === booking.tickets ? (
                              <fieldset className="cancel-stand-picker">
                                <legend>Choose the seat(s) to cancel</legend>
                                {seatsForBooking.map((seat) => (
                                  <label key={seat}>
                                    <input type="checkbox" checked={cancellationSelection.seatIds.includes(seat)} disabled={cancelingBookingId === booking.id} onChange={(change) => setCancellationSelection((current) => {
                                      if (!current) return current;
                                      const seats = new Set(current.seatIds);
                                      if (change.target.checked) seats.add(seat); else seats.delete(seat);
                                      return { ...current, seatIds: [...seats] };
                                    })} />
                                    <span>Seat {seat} · {money(seatPrice(seat, booking.event.priceInMinorUnits), booking.currency)}</span>
                                  </label>
                                ))}
                              </fieldset>
                            ) : <label htmlFor={`cancel-count-${booking.id}`}>Tickets to cancel
                              <select id={`cancel-count-${booking.id}`} value={cancellationSelection.tickets} disabled={cancelingBookingId === booking.id} onChange={(change) => setCancellationSelection((current) => current ? { ...current, tickets: Number(change.target.value) } : current)}>
                                {Array.from({ length: booking.tickets }, (_, index) => index + 1).map((count) => <option key={count} value={count}>{count} {count === 1 ? "ticket" : "tickets"}</option>)}
                              </select>
                            </label>}
                            {!directBooking && <><label htmlFor={`refund-method-${booking.id}`}>Refund method
                              <select id={`refund-method-${booking.id}`} required value={cancellationSelection.refundMethod} disabled={cancelingBookingId === booking.id} onChange={(change) => setCancellationSelection((current) => current ? { ...current, refundMethod: change.target.value } : current)}><option value="">Choose refund method</option><option value="original_payment_method">Original payment method (Razorpay)</option></select>
                            </label>
                            <small className="refund-note">Razorpay sends refunds back to the payment source used for this booking.</small></>}
                            <div className="cancel-quantity-actions">
                              <button className="quiet-button" type="submit" disabled={cancelingBookingId === booking.id || (!directBooking && !cancellationSelection.refundMethod) || (isCricketBooking && (cancellationSelection.standTicketIndexes.length === 0 || standsForBooking.length !== booking.tickets)) || (isTheatreBooking && seatsForBooking.length === booking.tickets && cancellationSelection.seatIds.length === 0)}>Confirm cancellation</button>
                              <button className="text-button" type="button" disabled={cancelingBookingId === booking.id} onClick={() => setCancellationSelection(null)}>Keep booking</button>
                            </div>
                          </form>
                        )}
                      </>
                    ) : booking.status === "CONFIRMED" ? <p className="cancel-closed"><Clock3 size={13} /> {timeUntilEvent <= 0 ? "Cancellation closed — the event has started." : "Cancellation closes 24 hours before the event."}</p> : <p className="cancel-closed"><Check size={13} /> Seats have been returned to the listing.</p>}
                  </div>
                </article>;
              })}</div>
            )}
          </section>
        )}

        {page === "admin" && session.user.role === "ADMIN" && <AdminPanel events={directoryEvents ?? []} token={session.token} onMutation={(message) => void refreshAfterAdmin(message)} onError={setError} />}
      </main>
      <footer className="site-footer"><div className="footer-brand"><SpotlightLogoMark /><span className="spotlight-wordmark">Spotlight<span className="spotlight-wordmark-period">.</span><small>Be where it happens.</small></span></div><span>Good nights are better shared.</span><span>Event listings may include synthetic demo events.</span></footer>
    </div>
  );
}
