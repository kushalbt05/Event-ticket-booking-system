export const CRICKET_STANDS = [
  { id: "A", label: "Stand A", priceInMinorUnits: 500000 },
  { id: "B", label: "Stand B", priceInMinorUnits: 1000000 },
  { id: "C", label: "Stand C", priceInMinorUnits: 1500000 },
  { id: "D", label: "Stand D", priceInMinorUnits: 200000 },
] as const;

export function isCricketEvent(event: { name: string; category: string }): boolean {
  return /cricket/i.test(event.name) && /sport|cricket/i.test(event.category);
}

export function parseStandIds(value: string | null): string[] {
  if (!value) return [];
  try { const result: unknown = JSON.parse(value); return Array.isArray(result) ? result.filter((item): item is string => typeof item === "string") : []; }
  catch { return []; }
}

export function parseStandSeatIds(value: string | null): string[] {
  if (!value) return [];
  try { const result: unknown = JSON.parse(value); return Array.isArray(result) ? result.filter((item): item is string => typeof item === "string") : []; }
  catch { return []; }
}

export function standSeatLabels(capacity: number): string[] {
  return Array.from({ length: capacity }, (_, index) => `R${Math.floor(index / 25) + 1}-${String(index % 25 + 1).padStart(2, "0")}`);
}

export function cricketStandAvailability(totalSeats: number, availableSeats: number, bookings: Array<{ standId: string | null; standIds?: string | null; tickets: number }>) {
  const base = Math.floor(totalSeats / 4);
  const capacities = CRICKET_STANDS.map((_, index) => base + (index < totalSeats % 4 ? 1 : 0));
  const filled = CRICKET_STANDS.map((stand) => bookings.reduce((sum, booking) => {
    const choices = parseStandIds(booking.standIds ?? null);
    return sum + (choices.length ? choices.filter((id) => id === stand.id).length : booking.standId === stand.id ? booking.tickets : 0);
  }, 0));
  let unassigned = Math.max(0, totalSeats - availableSeats - filled.reduce((sum, count) => sum + count, 0));
  capacities.forEach((capacity, index) => { const taken = Math.min(unassigned, Math.max(0, capacity - (filled[index] ?? 0))); filled[index] = (filled[index] ?? 0) + taken; unassigned -= taken; });
  return CRICKET_STANDS.map((stand, index) => ({ ...stand, capacity: capacities[index] ?? 0, filled: filled[index] ?? 0, available: Math.max(0, (capacities[index] ?? 0) - (filled[index] ?? 0)) }));
}
