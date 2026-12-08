import {
  analyzeCandles,
  type Candle,
  type IndexMarketSnapshot,
  type Instrument,
} from "./trading.analysis";

const ANGEL_ONE_API = "https://apiconnect.angelone.in";
const INDEX_TOKENS: Record<Instrument, string> = {
  NIFTY: "99926000",
  BANKNIFTY: "99926009",
};

export type AngelOneCredentials = {
  apiKey: string;
  clientCode: string;
  pin: string;
  totpSecret: string;
};

type AngelOneEnvelope = {
  status?: boolean | string;
  message?: string;
  data?: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

function baseHeaders(apiKey: string, clientIp: string): HeadersInit {
  return {
    Accept: "application/json",
    "Content-Type": "application/json",
    "X-UserType": "USER",
    "X-SourceID": "WEB",
    "X-ClientLocalIP": "127.0.0.1",
    "X-ClientPublicIP": clientIp,
    "X-MACAddress": "00:00:00:00:00:00",
    "X-PrivateKey": apiKey,
  };
}

function decodeBase32(secret: string): Uint8Array {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const normalized = secret.replace(/\s|=/g, "").toUpperCase();
  let accumulator = 0;
  let bits = 0;
  const bytes: number[] = [];

  for (const character of normalized) {
    const value = alphabet.indexOf(character);
    if (value < 0) throw new Error("The saved TOTP secret is not valid base32.");
    accumulator = (accumulator << 5) | value;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((accumulator >> bits) & 255);
    }
  }

  if (bytes.length === 0) throw new Error("The saved TOTP secret is empty.");
  return new Uint8Array(bytes);
}

async function createTotp(secret: string): Promise<string> {
  const decoded = decodeBase32(secret);
  const keyMaterial = new ArrayBuffer(decoded.length);
  new Uint8Array(keyMaterial).set(decoded);
  const key = await crypto.subtle.importKey(
    "raw",
    keyMaterial,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const counter = BigInt(Math.floor(Date.now() / 30_000));
  const counterBytes = new ArrayBuffer(8);
  new DataView(counterBytes).setBigUint64(0, counter);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, counterBytes));
  const offset = (digest.at(-1) ?? 0) & 0x0f;
  const binary =
    (((digest[offset] ?? 0) & 0x7f) << 24) |
    ((digest[offset + 1] ?? 0) << 16) |
    ((digest[offset + 2] ?? 0) << 8) |
    (digest[offset + 3] ?? 0);
  return String(binary % 1_000_000).padStart(6, "0");
}

async function readEnvelope(response: Response): Promise<AngelOneEnvelope> {
  try {
    const payload: unknown = await response.json();
    return isRecord(payload) ? (payload as AngelOneEnvelope) : {};
  } catch {
    return {};
  }
}

async function createSession(credentials: AngelOneCredentials, clientIp: string): Promise<string> {
  const response = await fetch(`${ANGEL_ONE_API}/rest/auth/angelbroking/user/v1/loginByPassword`, {
    method: "POST",
    headers: baseHeaders(credentials.apiKey, clientIp),
    body: JSON.stringify({
      clientcode: credentials.clientCode,
      password: credentials.pin,
      totp: await createTotp(credentials.totpSecret),
    }),
    redirect: "manual",
  });
  const envelope = await readEnvelope(response);
  const data = envelope.data;
  const token = isRecord(data) ? data["jwtToken"] : undefined;

  if (!response.ok || envelope.status !== true || typeof token !== "string") {
    throw new Error("Angel One sign-in was not accepted. Check the saved SmartAPI details.");
  }

  return token;
}

function localDateParts(date: Date): { date: string; minuteOfDay: number; weekday: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = new Map(parts.map((part) => [part.type, part.value]));
  const year = values.get("year") ?? "1970";
  const month = values.get("month") ?? "01";
  const day = values.get("day") ?? "01";
  const hour = Number(values.get("hour") ?? "0");
  const minute = Number(values.get("minute") ?? "0");
  const dayAnchor = new Date(`${year}-${month}-${day}T12:00:00.000Z`);

  return {
    date: `${year}-${month}-${day}`,
    minuteOfDay: hour * 60 + minute,
    weekday: dayAnchor.getUTCDay(),
  };
}

function getLastSessionWindow(now: Date): { date: string; from: string; to: string } {
  const local = localDateParts(now);
  const currentDate = new Date(`${local.date}T12:00:00.000Z`);
  const beforeOpen = local.minuteOfDay < 9 * 60 + 15;
  const closedDay = local.weekday === 0 || local.weekday === 6;
  const shouldUsePreviousDay = beforeOpen || closedDay;

  if (shouldUsePreviousDay) {
    currentDate.setUTCDate(currentDate.getUTCDate() - 1);
    while (currentDate.getUTCDay() === 0 || currentDate.getUTCDay() === 6) {
      currentDate.setUTCDate(currentDate.getUTCDate() - 1);
    }
  }

  const sessionDate = currentDate.toISOString().slice(0, 10);
  const isCurrentSession = sessionDate === local.date;
  const marketClose = 15 * 60 + 30;
  const lastCompleteCandleMinute = Math.floor(local.minuteOfDay / 5) * 5 - 5;
  const endMinute = isCurrentSession
    ? Math.min(Math.max(lastCompleteCandleMinute, 9 * 60 + 15), marketClose)
    : marketClose - 5;
  const endHour = String(Math.floor(endMinute / 60)).padStart(2, "0");
  const endRemainder = String(endMinute % 60).padStart(2, "0");

  return {
    date: sessionDate,
    from: `${sessionDate} 09:15`,
    to: `${sessionDate} ${endHour}:${endRemainder}`,
  };
}

function parseCandle(row: unknown): Candle | null {
  if (!Array.isArray(row) || row.length < 6) return null;
  const [timestamp, open, high, low, close, volume] = row;
  const values = [open, high, low, close, volume].map(Number);
  if (typeof timestamp !== "string" || values.some((value) => !Number.isFinite(value))) return null;
  const [parsedOpen, parsedHigh, parsedLow, parsedClose, parsedVolume] = values;
  if (
    parsedOpen === undefined ||
    parsedHigh === undefined ||
    parsedLow === undefined ||
    parsedClose === undefined ||
    parsedVolume === undefined
  ) {
    return null;
  }
  return {
    timestamp,
    open: parsedOpen,
    high: parsedHigh,
    low: parsedLow,
    close: parsedClose,
    volume: parsedVolume,
  };
}

async function fetchIndexCandles(
  instrument: Instrument,
  jwtToken: string,
  credentials: AngelOneCredentials,
  clientIp: string,
  window: { from: string; to: string },
): Promise<Candle[]> {
  const response = await fetch(
    `${ANGEL_ONE_API}/rest/secure/angelbroking/historical/v1/getCandleData`,
    {
      method: "POST",
      headers: {
        ...baseHeaders(credentials.apiKey, clientIp),
        Authorization: `Bearer ${jwtToken}`,
      },
      body: JSON.stringify({
        exchange: "NSE",
        symboltoken: INDEX_TOKENS[instrument],
        interval: "FIVE_MINUTE",
        fromdate: window.from,
        todate: window.to,
      }),
      redirect: "manual",
    },
  );
  const envelope = await readEnvelope(response);
  if (!response.ok || envelope.status !== true || !Array.isArray(envelope.data)) {
    throw new Error("Angel One could not return five-minute candles for the selected session.");
  }
  return envelope.data.map(parseCandle).filter((candle): candle is Candle => candle !== null);
}

export async function fetchAngelOneMarkets(
  credentials: AngelOneCredentials,
  clientIp: string,
): Promise<{ sessionDate: string; markets: IndexMarketSnapshot[] }> {
  const window = getLastSessionWindow(new Date());
  const jwtToken = await createSession(credentials, clientIp);
  const instruments: Instrument[] = ["NIFTY", "BANKNIFTY"];
  const candleSets = await Promise.all(
    instruments.map((instrument) =>
      fetchIndexCandles(instrument, jwtToken, credentials, clientIp, window),
    ),
  );

  return {
    sessionDate: window.date,
    markets: instruments.map((instrument, index) => {
      const candles = candleSets[index] ?? [];
      return {
        instrument,
        candles,
        analysis: analyzeCandles(candles),
      };
    }),
  };
}