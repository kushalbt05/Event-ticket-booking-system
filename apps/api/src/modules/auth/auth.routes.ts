import { Router } from "express";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../shared/http-error.js";
import { requireAuth } from "./auth.middleware.js";
import { registerAccount, loginAccount, loginWithPhone, linkPhoneAccount, startPasswordReset, completePasswordReset } from "./auth.service.js";

export const authRouter = Router();

authRouter.post("/register", async (request, response) => { response.status(201).json(await registerAccount(request.body)); });
authRouter.post("/login", async (request, response) => { response.json(await loginAccount(request.body)); });
authRouter.post("/login/phone", async (request, response) => { response.json(await loginWithPhone(request.body)); });
authRouter.post("/link-phone", requireAuth, async (request, response) => { response.json(await linkPhoneAccount(request.body)); });
authRouter.post("/password-reset/start", async (request, response) => { response.json(await startPasswordReset(request.body)); });
authRouter.post("/password-reset/complete", async (request, response) => { response.json(await completePasswordReset(request.body)); });

authRouter.get("/session", requireAuth, async (request, response) => {
  const user = await prisma.user.findUnique({
    where: { id: request.authContext!.id },
    select: { id: true, name: true, email: true, phoneNumber: true, role: true },
  });
  if (!user) throw new HttpError(401, "Your account could not be loaded. Sign in again.");
  response.status(200).json({
    user: { ...user, role: user.role === "ADMIN" ? "ADMIN" : "USER" },
  });
});
