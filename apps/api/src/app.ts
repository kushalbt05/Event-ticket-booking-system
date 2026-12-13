import express from "express";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { clerkMiddleware } from "@clerk/express";
import { requireAuth } from "./modules/auth/auth.middleware.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { eventRouter } from "./modules/events/event.routes.js";
import { bookingRouter } from "./modules/bookings/booking.routes.js";
import { paymentRouter, razorpayWebhook } from "./modules/payments/payment.routes.js";
import { HttpError } from "./shared/http-error.js";
import { runWithRequestPrisma } from "./lib/prisma.js";

export const app = express();
app.use((_request, _response, next) => runWithRequestPrisma(next));
const allowedWebOrigin = process.env.WEB_ORIGIN ?? process.env.RENDER_EXTERNAL_URL ?? "http://127.0.0.1:5173";

app.use((request, response, next) => {
  const origin = request.header("origin");
  if (origin === allowedWebOrigin) {
    response.setHeader("Access-Control-Allow-Origin", allowedWebOrigin);
    response.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    response.setHeader("Vary", "Origin");
  }
  if (request.method === "OPTIONS" && origin === allowedWebOrigin) {
    response.status(204).end();
    return;
  }
  next();
});

app.post("/api/payments/webhook", express.raw({ type: "application/json" }), (request, response, next) => {
  void razorpayWebhook(request, response).catch(next);
});

app.use(express.json());

app.get("/health", (_request, response) => {
  response.status(200).json({ status: "ok" });
});

if (process.env.CLERK_SECRET_KEY?.trim() && process.env.VITE_CLERK_PUBLISHABLE_KEY?.trim()) {
  app.use(clerkMiddleware({ publishableKey: process.env.VITE_CLERK_PUBLISHABLE_KEY.trim() }));
}

app.use("/api/auth", authRouter);
app.use("/api", requireAuth);
app.use("/api/events", eventRouter);
app.use("/api/payments", paymentRouter);
app.use("/api", bookingRouter);

if (process.env.SERVE_WEB === "true") {
  const webDirectory = fileURLToPath(new URL("../../../web/dist/", import.meta.url));
  app.use(express.static(webDirectory));
  app.get("/{*path}", (request, response, next) => {
    if (request.path === "/api" || request.path.startsWith("/api/") || extname(request.path) || !request.accepts("html")) {
      return next();
    }
    response.sendFile("index.html", { root: webDirectory }, (error) => {
      if (error) next(error);
    });
  });
}

app.use((_request, response) => {
  response.status(404).json({ error: "Route not found." });
});

app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
  if (error instanceof HttpError) {
    response.status(error.statusCode).json({ error: error.message });
    return;
  }
  if (error instanceof SyntaxError && "body" in error) {
    response.status(400).json({ error: "Request body must contain valid JSON." });
    return;
  }
  console.error(error);
  response.status(500).json({ error: "An unexpected server error occurred." });
});
