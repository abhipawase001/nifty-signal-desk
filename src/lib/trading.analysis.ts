export const SUPPORTED_INSTRUMENTS = ["NIFTY", "BANKNIFTY"] as const;
export const SIGNAL_INTERVAL_MINUTES = 5 as const;
export const ORDER_PLACEMENT_ENABLED = false as const;

export type Instrument = (typeof SUPPORTED_INSTRUMENTS)[number];
export type SignalBias = "CALL" | "PUT" | "WAIT";

export type Candle = {
  timestamp: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type TrendAnalysis = {
  bias: SignalBias;
  confidence: number;
  lastPrice: number;
  changePercent: number;
  ema9: number;
  ema21: number;
  rsi14: number;
  vwap: number;
  bullishChecks: number;
  bearishChecks: number;
  candles: Candle[];
};

export type IndexMarketSnapshot = {
  instrument: Instrument;
  candles: Candle[];
  analysis: TrendAnalysis | null;
};

export type MarketSnapshot = {
  status: "ready" | "credentials_missing" | "no_candles" | "connection_error";
  sessionDate: string | null;
  refreshedAt: string | null;
  markets: IndexMarketSnapshot[];
  aiCommentary: { summary: string; caution: string } | null;
  message: string | null;
};

function calculateEma(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const seed = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  const multiplier = 2 / (period + 1);
  return values.slice(period).reduce((ema, value) => (value - ema) * multiplier + ema, seed);
}

function calculateRsi(values: number[], period = 14): number | null {
  if (values.length <= period) return null;
  let gains = 0;
  let losses = 0;
  const changes = values.slice(-period - 1).slice(1).map((value, index) => value - (values.slice(-period - 1)[index] ?? value));

  for (const change of changes) {
    if (change > 0) gains += change;
    if (change < 0) losses -= change;
  }

  if (losses === 0) return 100;
  const relativeStrength = gains / losses;
  return 100 - 100 / (1 + relativeStrength);
}

function calculateVwap(candles: Candle[]): number | null {
  const totalVolume = candles.reduce((sum, candle) => sum + Math.max(candle.volume, 0), 0);
  if (totalVolume === 0) return null;
  const weightedTotal = candles.reduce(
    (sum, candle) => sum + ((candle.high + candle.low + candle.close) / 3) * Math.max(candle.volume, 0),
    0,
  );
  return weightedTotal / totalVolume;
}

export function isSupportedInstrument(value: string): value is Instrument {
  return SUPPORTED_INSTRUMENTS.some((instrument) => instrument === value);
}

export function analyzeCandles(candles: Candle[]): TrendAnalysis | null {
  const normalized = candles
    .filter((candle) =>
      [candle.open, candle.high, candle.low, candle.close, candle.volume].every(Number.isFinite),
    )
    .sort((left, right) => left.timestamp.localeCompare(right.timestamp));
  const closes = normalized.map((candle) => candle.close);
  const ema9 = calculateEma(closes, 9);
  const ema21 = calculateEma(closes, 21);
  const rsi14 = calculateRsi(closes);
  const vwap = calculateVwap(normalized);
  const firstPrice = closes[0];
  const lastPrice = closes.at(-1);

  if (
    normalized.length < 22 ||
    ema9 === null ||
    ema21 === null ||
    rsi14 === null ||
    vwap === null ||
    firstPrice === undefined ||
    lastPrice === undefined ||
    firstPrice === 0
  ) {
    return null;
  }

  const bullishChecks = [
    lastPrice > ema9,
    ema9 > ema21,
    lastPrice > vwap,
    rsi14 >= 50 && rsi14 <= 70,
  ].filter(Boolean).length;
  const bearishChecks = [
    lastPrice < ema9,
    ema9 < ema21,
    lastPrice < vwap,
    rsi14 >= 30 && rsi14 <= 50,
  ].filter(Boolean).length;
  const bias: SignalBias = bullishChecks >= 3 ? "CALL" : bearishChecks >= 3 ? "PUT" : "WAIT";
  const confidence = bias === "CALL" ? bullishChecks * 25 : bias === "PUT" ? bearishChecks * 25 : 0;

  return {
    bias,
    confidence,
    lastPrice,
    changePercent: ((lastPrice - firstPrice) / firstPrice) * 100,
    ema9,
    ema21,
    rsi14,
    vwap,
    bullishChecks,
    bearishChecks,
    candles: normalized,
  };
}