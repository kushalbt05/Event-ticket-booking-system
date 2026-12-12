# Spotlight architecture

## System overview

```mermaid
flowchart LR
    Attendee[Attendee or admin] --> Web[React web app]
    Web <-->|Sign-in session| Clerk[Clerk]
    Web -->|REST JSON and bearer token| API[Express API]
    Web -->|Hosted checkout| Checkout[Razorpay Checkout]
    API -->|Orders, capture checks, refunds| Razorpay[Razorpay API]
    Razorpay -->|Signed payment webhook| API
    API -->|Prisma queries and transactions| DB[(SQLite)]
```

Vite serves the web app in development and proxies relative `/api` and `/health` requests to Express. Authentication middleware resolves the request to an application user. The database role determines access to event management.

## Feature boundaries

| Module | Responsibility |
| --- | --- |
| Authentication | Maps Clerk users to local accounts by Clerk ID or verified email. Supports email and phone password authentication with signed sessions when Clerk is unconfigured. |
| Events | Serves upcoming listings, search, started events, seat maps, and per-stand availability. Protects listing and inventory edits with the admin role. |
| Wishlist | Stores one saved-event row per user and event. Every read and write is scoped to the authenticated user. |
| Payments | Creates Razorpay orders from server-calculated totals and confirms captured payments through checkout verification or signed webhooks. |
| Bookings | Returns the current user’s tickets and supports eligible cancellations, original-method refunds, and restored inventory. |

## Booking flow

```mermaid
sequenceDiagram
    participant Web as Spotlight web app
    participant API as Express API
    participant Pay as Razorpay
    participant DB as SQLite

    Web->>API: Request order with event and ticket selections
    API->>DB: Check start time, inventory, and booking limit
    API->>Pay: Create order using calculated total
    API-->>Web: Return checkout order details
    Web->>Pay: Open hosted checkout
    Pay-->>Web: Return payment details
    Web->>API: Send checkout signature for verification
    API->>Pay: Fetch captured payment
    API->>DB: Recheck inventory and confirm in a transaction
    API-->>Web: Return confirmed booking
```

A signed `payment.captured` webhook can also trigger confirmation. The payment order identifies the booking so a repeat confirmation can return the existing booking. Inventory changes and booking creation occur in the same transaction. If a captured payment cannot be converted into a booking because the event has begun or the selection is unavailable, the API attempts to refund it.

Prices are stored in minor currency units. Theatre and cinema events can use numbered seats, and cricket events can use different prices and inventory for each stand. In Razorpay mode, an account can book up to three tickets per event. A customer can cancel eligible paid tickets more than 24 hours before the event, including selecting the seats or stand tickets to cancel where applicable. Refunds are requested through Razorpay to the original payment method.

## Data model

| Model | Stores |
| --- | --- |
| `User` | Account, optional Clerk identity, password hash for local sign-in, and application role |
| `Event` | Title, category, venue, start and optional end times, price, capacity, and availability |
| `SavedEvent` | Wishlist relationship, with a composite key over user and event |
| `PaymentOrder` | Checkout amount, ticket selection, provider IDs, and payment state |
| `Booking` | Owner, event, confirmed quantity, saved price, and seat or stand selection |
| `PasswordResetCode` | Hashed codes and expiry for local account recovery |

`startsAt` is the booking cutoff. `endsAt` is optional and determines whether a started event is currently running or has ended. Events without an end time display a general started status.

## API overview

| Access | Routes |
| --- | --- |
| Public | `GET /health` and account entry endpoints under `/api/auth`. |
| Authenticated | `GET /api/auth/session`; `GET /api/events`, `/api/events/search`, `/api/events/status`, and seat or stand availability. |
| Signed-in owner | Wishlist reads and writes, `GET /api/bookings/me`, and `POST /api/bookings/:id/cancel`. |
| Payments | `POST /api/payments/orders` and `POST /api/payments/verify` are authenticated. `POST /api/payments/webhook` verifies the Razorpay webhook signature. |
| Admin | `GET /api/events/manage` and event creation, editing, end time changes, seat additions, and deletion. |

Local assessment mode (`VITE_BOOKING_MODE=direct`) enables the quantity-based `POST /api/events/:id/book` contract without a payment provider. It uses the stored ticket price, checks available inventory and the start time, and reserves tickets in a transaction. Owners can cancel local bookings before the start without a payment refund. Paid bookings retain the 24-hour cancellation cutoff, Razorpay verification, and the three-ticket account limit.

## Deployment

1. Configure the host with production environment variables and secrets. The Clerk publishable key is supplied when building the web app. Keep `CLERK_SECRET_KEY`, `JWT_SECRET`, and Razorpay secrets on the API.
2. Install the locked dependencies, generate the Prisma client, and build the workspaces. Apply versioned migrations with `npm --workspace apps/api exec -- prisma migrate deploy` against the intended database. Seed credentials and sample records are for local development.
3. Serve `apps/web/dist` from an HTTPS origin, with an SPA fallback for paths such as `/sign-up`. Route `/api` and `/health` to the API from that same origin. Set `WEB_ORIGIN` to the public web origin.
4. The current server binds to `127.0.0.1`. Use a reverse proxy on the same host, or configure a host-appropriate listen address before deploying to a platform that requires external binding. Give the SQLite database a persistent volume with backups. Configure Razorpay webhooks for the public API URL.

Use the SQLite design with one durable database. A multi-instance deployment would need a shared database strategy and a review of concurrency and operations.
