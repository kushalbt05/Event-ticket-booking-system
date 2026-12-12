# Test execution report

Run locally on **12 December 2026** with Node.js 26.13.1 and npm 11.20.0.

| Command | Result |
| --- | --- |
| `npm test` | **Passed.** API: 7 files, 48 tests. Web: 2 files, 12 tests. Total: **60 passed**. |
| `npm run build` | **Passed.** Both TypeScript workspaces compiled and Vite built the web app. |

The API suite uses a separate SQLite database and applies the versioned migrations before running. The web suite uses React Testing Library and mocked HTTP responses.

## What was verified

- Authentication, user roles, protected routes, and the local JWT flow.
- Event listing, search, admin actions, unique codes, and inventory updates.
- Direct local booking with whole-number quantities, unchanged inventory on rejection, a saved purchase total, and one successful reservation when requests compete for the last seat.
- Owner-only cancellation, rejection after the event starts, and protection against restoring seats twice.
- Browser-facing flows for sign-in, registration, event search, quantity booking, My tickets, wishlist, and admin publishing and inventory changes.
- The example environment enables quantity booking in local development. Production rejects direct booking even when the local option is set. The web suite also checks the Razorpay checkout screen. Live Clerk identity and Razorpay transactions were outside this automated run.

The [Verify Spotlight workflow](https://github.com/kushalbt05/Event-ticket-booking-system/actions/workflows/verify.yml) installs locked dependencies, generates Prisma, runs both test suites, and builds both workspaces. Its run logs provide independent verification.

## Red, green, refactor evidence

| Stage | Evidence |
| --- | --- |
| Red | `8f66b55` added the assessment mode expectation, including cancellation inside the final 24 hours before a future event. The focused booking suite ran before the implementation and reported 13 failures, 3 passes. |
| Green | `6b85d71` implemented the local booking and cancellation path. The focused booking suite reported 16 passes. |
| Refactor and submission | Booking policy was moved out of the routes, and the web tests were updated to exercise the current screens. The full suite and both builds passed after these changes. |

The first published commit is a snapshot of the app. The red, green, and refactor evidence covers the follow-up booking work.

The fresh setup follow-up also started with a regression test in `811c74c`. It reproduced the `409` response using the example environment. Commit `f7ee13e` switches the example to direct mode, and `8e7e85a` reuses the booking request helper after the tests pass. A separate test checks that production continues to require payment.
