export type Role = "USER" | "ADMIN";
export type BookingStatus = "CONFIRMED" | "CANCELLED";

export interface User {
  id: string;
  name: string;
  email: string;
  phoneNumber?: string | null;
  role: Role;
}

export interface Event {
  id: string;
  eventCode: string;
  name: string;
  venue: string;
  category: string;
  startsAt: string;
  endsAt?: string | null;
  priceInMinorUnits: number;
  currency: string;
  totalSeats: number;
  availableSeats: number;
  ticketsSold?: number;
  ticketsBookedByCurrentUser?: number;
  isDemo?: boolean;
  isArchived?: boolean;
}

export interface Booking {
  id: string;
  tickets: number;
  totalPriceInMinorUnits: number;
  currency: string;
  status: BookingStatus;
  paymentOrderId?: string | null;
  bookedAt: string;
  standIds?: string | null;
  standId?: string | null;
  seatIds?: string | null;
  event: Event;
}

export interface Session {
  token: string;
  user: User;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "ApiError";
  }
}
