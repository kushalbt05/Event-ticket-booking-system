import { clerkClient } from "@clerk/express";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../shared/http-error.js";

export async function syncClerkIdentity(clerkUserId: string) {
  const clerkUser = await clerkClient.users.getUser(clerkUserId);
  const primaryEmail = clerkUser.emailAddresses.find((email) => email.id === clerkUser.primaryEmailAddressId);
  if (!primaryEmail || primaryEmail.verification?.status !== "verified") {
    throw new HttpError(403, "Verify your email address in Clerk before using Afterhours.");
  }
  const email = primaryEmail.emailAddress.trim().toLowerCase();
  const name = [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(" ").trim() || clerkUser.username?.trim() || email.split("@")[0] || "Afterhours member";
  const primaryPhone = clerkUser.phoneNumbers.find((phone) => phone.id === clerkUser.primaryPhoneNumberId);
  const phoneNumber = primaryPhone?.verification?.status === "verified" ? primaryPhone.phoneNumber : null;
  const existing = await prisma.user.findUnique({ where: { clerkUserId } }) ?? await prisma.user.findUnique({ where: { email } });
  if (existing?.clerkUserId && existing.clerkUserId !== clerkUserId) throw new HttpError(409, "This email belongs to another Clerk account.");
  if (phoneNumber) {
    const phoneOwner = await prisma.user.findUnique({ where: { phoneNumber } });
    if (phoneOwner && phoneOwner.id !== existing?.id) throw new HttpError(409, "This phone number belongs to another account.");
  }
  const fields = { clerkUserId, name, email, ...(phoneNumber ? { phoneNumber } : {}) };
  const select = { id: true, role: true } as const;
  return existing
    ? prisma.user.update({ where: { id: existing.id }, data: fields, select })
    : prisma.user.create({ data: { ...fields, phoneNumber, passwordHash: null, role: "USER" }, select });
}
