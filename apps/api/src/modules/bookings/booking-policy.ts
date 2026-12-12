export const MAX_TICKETS_PER_USER_PER_EVENT = 3;
export const CANCELLATION_CUTOFF_MS = 24 * 60 * 60 * 1000;

export function directBookingEnabled(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.VITE_BOOKING_MODE === "direct";
}
