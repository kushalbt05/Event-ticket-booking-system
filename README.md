# Spotlight

[![Verify Spotlight](https://github.com/kushalbt05/Event-ticket-booking-system/actions/workflows/verify.yml/badge.svg)](https://github.com/kushalbt05/Event-ticket-booking-system/actions/workflows/verify.yml)

**Be where it happens.** Spotlight is a full-stack ticket booking app for concerts, cricket, cinema, theatre, comedy, and conferences.

**Live app:** [spotlight-bt-0438.vercel.app](https://spotlight-bt-0438.vercel.app/) · **API health:** [spotlight-api.event-ticket-booking-api.workers.dev/health](https://spotlight-api.event-ticket-booking-api.workers.dev/health)

## What you can do

| Attendees | Event administrators |
| --- | --- |
| Browse and filter upcoming events, open event details, and save favorites. | Create and edit listings, add seats, and set event end times. |
| Pick numbered seats, choose cricket stands by ticket, or select a ticket quantity. | View the published lineup, including events that have started. |
| Pay through Razorpay, view tickets, and cancel eligible tickets from My tickets. | Manage inventory without removing listings that have booking history. |

The **Event status** tab shows events that have started. Ticket sales close at the start time. A saved end time distinguishes an event that is running from one that has ended.

## Run locally

**For assessment reviewers:** Copying `.env.example` enables direct booking in local development. You can run the required booking and cancellation flow without Clerk or Razorpay credentials.

**Requirements:** Node.js 22.12+ on the 22.x line, or Node.js 24 LTS, and npm.

From the repository root in PowerShell:

```powershell
npm ci
Copy-Item .env.example .env
```

Edit the root `.env` with your own settings. At a minimum, set a private `JWT_SECRET`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` before seeding. Leave the development database and port defaults unless you need different ones.

| Configuration | Variables | Purpose |
| --- | --- | --- |
| App and database | `DATABASE_URL`, `PORT`, `WEB_ORIGIN`, `CURRENCY` | Local SQLite file, API port, allowed web origin, and default currency. |
| Local accounts | `JWT_SECRET`, `JWT_EXPIRES_IN` | Session signing and expiration for the local email or phone sign-in flow. |
| Clerk | `VITE_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Use a matching key pair from one Clerk Development instance. The secret belongs on the API. |
| Razorpay | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Use Test Mode keys for development. The webhook secret is needed only when configuring webhook delivery. |
| Seed admin | `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Creates the local admin record used by Manage events. |

| Booking mode | When to use it |
| --- | --- |
| `VITE_BOOKING_MODE=direct` | Default in the example file. Use it to review the assessment contract locally. Choose a quantity, review the reservation, and select **Confirm booking**. |
| `VITE_BOOKING_MODE=razorpay` | Use it to exercise paid checkout with Razorpay Test Mode credentials. Booking is confirmed after payment verification. |

The API requires payment in production, even when the local direct setting is present. For local sign-in, leave both Clerk keys empty.

Then initialize the database and start both apps:

```powershell
npm --workspace apps/api exec -- prisma generate
npm --workspace apps/api exec -- prisma migrate deploy
npm run db:seed
npm run dev
```

Open [Spotlight](http://127.0.0.1:5173). Vite proxies API requests to `http://127.0.0.1:3000`. You can check the API at [the health endpoint](http://127.0.0.1:3000/health).

- **Clerk:** With both keys configured, sign in through Clerk. To use the seeded admin account, sign in with the same verified email as `ADMIN_EMAIL`. Without Clerk keys the app uses its local sign-in flow.
- **Razorpay:** Checkout needs Test Mode API keys. To receive Razorpay webhooks, set a reachable HTTPS URL ending in `/api/payments/webhook`, subscribe to `payment.captured`, and configure the matching secret.
- **Sample data:** The seed creates example listings. It requires private admin credentials and stores the development data in `apps/api/dev.db` when using the example configuration.

## Architecture

Spotlight uses an npm workspace with **React, TypeScript, Vite, and Tailwind CSS** for the web app, and **Express, Prisma, and SQLite** for the API. Clerk handles hosted authentication when configured. Razorpay handles checkout and refunds.

| Location | Responsibility |
| --- | --- |
| [apps/web](apps/web) | Event browsing, wishlist, checkout, account pages, and admin screens |
| [apps/api/src/modules](apps/api/src/modules) | Authentication, events, booking rules, payments, and refunds |
| [apps/api/prisma](apps/api/prisma) | Database schema, migrations, and seed entry point |

See the [architecture guide](docs/ARCHITECTURE.md) for the system diagram, booking sequence, data model, and API boundaries.

## Assessment evidence

- [Requirements and API contract checklist](docs/ASSESSMENT.md)
- [Test execution report](TEST-REPORT.md) and [GitHub Actions verification](https://github.com/kushalbt05/Event-ticket-booking-system/actions/workflows/verify.yml)

## Screenshots

### Explore

![Spotlight Explore with the Ramayana carousel, search filters, and event cards](docs/screenshots/explore-ramayana.png)

### Cricket stand selection

![Cricket Match details with prices and availability for four stands](docs/screenshots/cricket-stand-selection.png)

### Admin access only · Manage events

The **Manage events** screen requires an admin account to publish or edit listings and manage availability.

![Admin-only Manage events screen with the new event listing form](docs/screenshots/admin-manage-events.png)

## My AI Usage

I used OpenAI Codex in the Codex desktop app to collaborate on Spotlight. I described the booking rules and showed the interface changes I wanted. Codex helped implement the React and Express workspaces, troubleshoot local configuration, and write and update tests and documentation.

I used AI to iterate on event discovery, photo selection, navigation, Clerk sign-in, Razorpay checkout, and different ticket selection flows. The conversation records the decisions I requested, including the ticket prices and seating layouts, and the revisions I asked for when a change did not match the intended design.

The assessment review showed where AI-assisted iterations had moved the product away from the original API contract. Running both test suites exposed stale assumptions about direct booking, cancellations, and the UI. I used that feedback to add an explicit local assessment flow and keep payment as the default. The most useful part of this workflow was turning requirements into checks that could catch those differences.

## Development commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the web app and API together. |
| `npm run dev:web` / `npm run dev:api` | Start one service in its own terminal. |
| `npm run build` | Compile the web and API workspaces. Generate the Prisma client first. |
| `npm test` | Run the workspace test suites. Generate the Prisma client first. |
| `npm run db:migrate` | Create or apply migrations during local schema development. |
| `npm run db:seed` | Populate the local database with the admin and sample events. |

## Deployment configuration

The live React app runs on Vercel. Its `/api/*` routes forward to the Express API on Cloudflare Workers. The Worker uses a request-scoped Prisma client and a persistent Turso SQLite database; database records survive Worker deployments and restarts. Clerk handles production sign-in. Payment operations require Razorpay Test Mode credentials on the API and use no real payments.

The Worker reads `TURSO_AUTH_TOKEN`, `CLERK_SECRET_KEY`, and `VITE_CLERK_PUBLISHABLE_KEY` from Cloudflare secrets, and `TURSO_DATABASE_URL` and `WEB_ORIGIN` from its Worker configuration. The Vercel production build needs the matching `VITE_CLERK_PUBLISHABLE_KEY`. Do not commit credentials. To deploy API changes after configuring Cloudflare access, run `npm run deploy:worker` from `apps/api`. [render.yaml](render.yaml) remains an alternative single-service deployment blueprint.

## Photo credits

- [Conference photo by Marwen Larafa](https://unsplash.com/photos/speaker-presenting-to-large-audience-in-auditorium-_96edJ8IVC4)
- [Comedy photo by Anita Jankovic](https://unsplash.com/photos/a-man-standing-in-front-of-a-red-curtain-holding-a-microphone-aW1ZmXO0mMY)
- [PVR auditorium photo credit and license](apps/web/public/images/pvr-cinema-credit.txt)
