import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { getAuth } from "@clerk/express";
import { prisma } from "../../lib/prisma.js";
import { syncClerkIdentity } from "./auth.identity.js";
import { HttpError } from "../../shared/http-error.js";
import type { AuthenticatedUser } from "./auth.types.js";

declare global {
  namespace Express {
    interface Request {
      authContext?: AuthenticatedUser;
    }
  }
}

export async function requireAuth(request: Request, _response: Response, next: NextFunction): Promise<void> {
  const token = request.header("authorization")?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) {
    next(new HttpError(401, "Sign in with a bearer token to continue."));
    return;
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET ?? "", { algorithms: ["HS256"] });
    if (typeof payload === "string" || !payload.sub) throw new Error("Invalid token");
    const user = await prisma.user.findUnique({ where: { id: payload.sub }, select: { id: true, role: true } });
    if (!user) throw new Error("Unknown user");
    request.authContext = { id: user.id, role: user.role === "ADMIN" ? "ADMIN" : "USER" };
    next();
  } catch {
    if (process.env.CLERK_SECRET_KEY?.trim() && process.env.VITE_CLERK_PUBLISHABLE_KEY?.trim()) {
      try {
        const { userId } = getAuth(request);
        if (userId) {
          const user = await syncClerkIdentity(userId);
          request.authContext = { id: user.id, role: user.role === "ADMIN" ? "ADMIN" : "USER" };
          next();
          return;
        }
      } catch (error) { next(error); return; }
    }
    next(new HttpError(401, "Your session has expired. Sign in again."));
  }
}

export function requireRole(...roles: Array<AuthenticatedUser["role"]>) {
  return (request: Request, _response: Response, next: NextFunction): void => {
    if (!request.authContext || !roles.includes(request.authContext.role)) {
      next(new HttpError(403, "You do not have permission to perform this action."));
      return;
    }
    next();
  };
}
