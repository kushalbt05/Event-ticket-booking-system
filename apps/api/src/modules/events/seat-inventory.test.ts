import { describe, expect, it } from "vitest";
import { cricketStandAvailability } from "./cricket-stands.js";
import { occupiedSeats, seatLabels, seatPriceInMinorUnits } from "./theatre-seats.js";

describe("theatre seat inventory", () => {
  it("assigns stable labels and marks paid and legacy bookings as filled", () => {
    expect(seatLabels(12)).toEqual(["A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9", "A10", "B1", "B2"]);
    expect(occupiedSeats(12, 9, [{ seatIds: '["B2","A4"]' }])).toEqual(["A1", "A4", "B2"]);
  });
  it("reopens a seat when a cancelled booking is excluded", () => {
    expect(occupiedSeats(10, 9, [{ seatIds: '["A5"]' }])).toEqual(["A5"]);
    expect(occupiedSeats(10, 10, [])).toEqual([]);
  });
  it("charges each selected row at its own price", () => {
    expect(["L2", "H3", "A1"].reduce((sum, seat) => sum + seatPriceInMinorUnits(seat, 99900), 0)).toBe(89700);
    expect(seatPriceInMinorUnits("A1", 159900, false)).toBe(159900);
  });
});

describe("cricket stand inventory", () => {
  it("prices and counts each stand independently", () => {
    const stands = cricketStandAvailability(100, 97, [{ standId: "B", tickets: 3 }]);
    expect(stands.map((stand) => stand.priceInMinorUnits)).toEqual([500000, 1000000, 1500000, 200000]);
    expect(stands.map((stand) => stand.available)).toEqual([25, 22, 25, 25]);
  });
  it("counts tickets from different stands in the same booking", () => {
    const stands = cricketStandAvailability(100, 97, [{ standId: null, standIds: '["A","B","C"]', tickets: 3 }]);
    expect(stands.map((stand) => stand.available)).toEqual([24, 24, 24, 25]);
  });
});
