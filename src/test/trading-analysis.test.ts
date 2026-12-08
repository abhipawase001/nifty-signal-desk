import { describe, expect, it } from "vitest";

import {
  SIGNAL_INTERVAL_MINUTES,
  ORDER_PLACEMENT_ENABLED,
  SUPPORTED_INSTRUMENTS,
  analyzeCandles,
  isSupportedInstrument,
  type Candle,
} from "@/lib/trading.analysis";

describe("intraday trading scope", () => {
  it("uses five-minute candles", () => {
    expect(SIGNAL_INTERVAL_MINUTES).toBe(5);
  });

  it("keeps broker order placement disabled", () => {
    expect(ORDER_PLACEMENT_ENABLED).toBe(false);
  });

  it("limits index analysis to NIFTY and Bank Nifty", () => {
    expect(SUPPORTED_INSTRUMENTS).toEqual(["NIFTY", "BANKNIFTY"]);
    expect(isSupportedInstrument("NIFTY")).toBe(true);
    expect(isSupportedInstrument("BANKNIFTY")).toBe(true);
    expect(isSupportedInstrument("SENSEX")).toBe(false);
  });

  it("does not create a directional signal without enough five-minute candles", () => {
    const shortSeries: Candle[] = Array.from({ length: 10 }, (_, index) => ({
      timestamp: `2026-12-08T09:${String(15 + index * 5).padStart(2, "0")}:00+05:30`,
      open: 100 + index,
      high: 102 + index,
      low: 99 + index,
      close: 101 + index,
      volume: 1000,
    }));

    expect(analyzeCandles(shortSeries)).toBeNull();
  });
});