export function isTheatre(category: string): boolean {
  return category.trim().toLowerCase() === "theatre" || category.trim().toLowerCase() === "theater" || category.trim().toLowerCase() === "movie";
}

export function seatLabels(total: number): string[] {
  return Array.from({ length: total }, (_, index) => {
    let row = Math.floor(index / 10);
    let label = "";
    do { label = String.fromCharCode(65 + row % 26) + label; row = Math.floor(row / 26) - 1; } while (row >= 0);
    return `${label}${index % 10 + 1}`;
  });
}

export function parseSeatIds(value: string | null): string[] {
  if (!value) return [];
  try { const parsed: unknown = JSON.parse(value); return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : []; }
  catch { return []; }
}

export function seatPriceInMinorUnits(seat: string, fallbackPrice: number, tiered = true): number {
  if (!tiered) return fallbackPrice;
  const row = seat.match(/^[A-Z]+/)?.[0];
  if (row && "IJKL".includes(row) && row.length === 1) return 19900;
  if (row && "EFGH".includes(row) && row.length === 1) return 29900;
  if (row && "ABCD".includes(row) && row.length === 1) return 39900;
  return fallbackPrice;
}

export function occupiedSeats(total: number, available: number, bookings: Array<{ seatIds: string | null }>): string[] {
  const all = seatLabels(total);
  const assigned = new Set(bookings.flatMap((booking) => parseSeatIds(booking.seatIds)));
  const sold = Math.max(0, total - available);
  for (const label of all) {
    if (assigned.size >= sold) break;
    assigned.add(label);
  }
  return all.filter((label) => assigned.has(label));
}
