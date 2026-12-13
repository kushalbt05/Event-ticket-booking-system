# Test execution report

Original run recorded on **12 December 2026** with Node.js 26.13.1 and npm 11.20.0. Reverified on **13 December 2026**: 48 API tests passed under Node.js 22.24.0, 12 web tests passed, and both production builds passed under Node.js 22.24.0.

| Command | Result |
| --- | --- |
| `npm test` | **Passed.** API: 7 files, 48 tests. Web: 2 files, 12 tests. Total: **60 passed**. |
| `npm run build` | **Passed.** Both TypeScript workspaces compiled and Vite built the web app. |

The API suite uses a separate SQLite database and applies the versioned migrations before running. The web suite uses React Testing Library and mocked HTTP responses.

## What was verified

- Authentication, user roles, protected routes, and the local JWT flow.
- Event listing, search, admin actions, unique codes, and inventory updates.
- Direct local booking with whole-number quantities, unchanged inventory on rejection, a saved purchase total, and one successful reservation when requests compete for the last seat. The parameterized booking test explicitly sends `0`, `-1`, and `1.5` tickets and checks for HTTP `400`, no new booking, and unchanged seat availability in each case. It also rejects a numeric string and `null`.
- Owner-only cancellation, rejection after the event starts, and protection against restoring seats twice.
- Browser-facing flows for sign-in, registration, event search, quantity booking, My tickets, wishlist, and admin publishing and inventory changes.
- The example environment enables quantity booking in local development. Production rejects direct booking even when the local option is set. The web suite also checks the Razorpay checkout screen. Live Clerk identity and Razorpay transactions were outside this automated run.

The [Verify Spotlight workflow](https://github.com/kushalbt05/Event-ticket-booking-system/actions/workflows/verify.yml) installs locked dependencies, generates Prisma, runs both test suites, and builds both workspaces. Its run logs provide independent verification.

## Red, green, refactor evidence

| Stage | Evidence |
| --- | --- |
| Red | [`8f66b55`](https://github.com/kushalbt05/Event-ticket-booking-system/commit/8f66b55) changed the booking tests before the implementation, including cancellation inside the final 24 hours before a future event. The focused booking suite ran before implementation and reported 13 failures, 3 passes. |
| Green | [`6b85d71`](https://github.com/kushalbt05/Event-ticket-booking-system/commit/6b85d71) implemented the local booking and cancellation path. The focused booking suite reported 16 passes. |
| Refactor | [`4f0e4a7`](https://github.com/kushalbt05/Event-ticket-booking-system/commit/4f0e4a7) extracted the shared booking policy, adjusted the routes, and updated the web tests. The full suite and both builds passed after these changes. |

The first published commit is a snapshot of the app. The red, green, and refactor evidence covers the follow-up booking work, not the initial development. Git history cannot retroactively demonstrate TDD for code committed before its tests.

The fresh setup follow-up also started with a regression test in [`811c74c`](https://github.com/kushalbt05/Event-ticket-booking-system/commit/811c74c). It reproduced the `409` response using the example environment. Commit [`f7ee13e`](https://github.com/kushalbt05/Event-ticket-booking-system/commit/f7ee13e) switches the example to direct mode, and [`8e7e85a`](https://github.com/kushalbt05/Event-ticket-booking-system/commit/8e7e85a) reuses the booking request helper after the tests pass. A separate test checks that production continues to require payment.
