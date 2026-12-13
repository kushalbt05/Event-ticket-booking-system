# Incubyte assessment checklist

The checklist below maps the original Event Ticket Booking System brief to the implementation and test suites. The included `.env.example` enables direct booking in local development so the assessment flow works without payment credentials.

| Requirement | Implementation and verification |
| --- | --- |
| Node.js / TypeScript and persistent database | Express API with Prisma and a file-based SQLite database. [Schema and migrations](../apps/api/prisma). |
| React, HTML, CSS, and Tailwind | Vite and React SPA with Tailwind and application styles. [Web workspace](../apps/web). |
| Registration, login, and token authentication | `POST /api/auth/register` and `POST /api/auth/login` issue signed JWTs for local accounts. Protected routes validate the bearer token and role. Clerk is optional for hosted sign-in. |
| Upcoming events and search | `GET /api/events` returns upcoming non-archived listings. `GET /api/events/search` supports name, venue, category, date range, and price range. |
| Admin operations | `POST /api/events`, `PUT /api/events/:id`, `DELETE /api/events/:id`, and `POST /api/events/:id/add-seats` require the admin role. Duplicate event codes are rejected. Listings with booking history are preserved. |
| Quantity booking | `POST /api/events/:id/book` accepts `{"tickets": 2}` in local direct mode. It rejects `0`, `-1`, and `1.5` with HTTP `400` and leaves seats unchanged, as checked by the parameterized [API test](../apps/api/src/modules/bookings/booking.routes.test.ts). A valid booking decrements inventory atomically and stores user, event, count, booking time, status, and total. |
| Personal bookings and cancellation | `GET /api/bookings/me` is scoped to the user. `POST /api/bookings/:id/cancel` accepts an empty body for full cancellation of a local direct booking. It blocks non-owners, rejects started events and duplicate cancellation, and restores inventory. |
| Frontend workflow | Explore, protected search, quantity selection, booking review, My tickets, and Manage events are exercised by the web suite. In direct mode the Book tickets button is disabled when booking is closed. |
| Test report | See [the recorded test run](../TEST-REPORT.md) and [GitHub Actions verification](https://github.com/kushalbt05/Event-ticket-booking-system/actions/workflows/verify.yml). Payment-provider calls require a separate Razorpay Test Mode walkthrough. |
| Red, green, refactor | The [test report](../TEST-REPORT.md#red-green-refactor-evidence) links the test-first booking commit, implementation, and policy refactor. The initial application was published as one snapshot, so older features have no historical red-green-refactor commits in this repository. |
| AI disclosure and history | See [My AI Usage](../README.md#my-ai-usage) and the [available Codex project conversation](../prompts/README.md). |
| Live deployment | Optional. The repository includes [deployment instructions](ARCHITECTURE.md#deployment). |
