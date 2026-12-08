import { GatewayError, streamResponse } from "@lovable.dev/ai-gateway";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { fetchAngelOneMarkets } from "./angel-one.server";
import type { AngelOneCredentials } from "./angel-one.server";
import type { IndexMarketSnapshot, MarketSnapshot } from "./trading.analysis";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

async function createAiCommentary(
  markets: IndexMarketSnapshot[],
): Promise<MarketSnapshot["aiCommentary"]> {
  const eligibleMarkets = markets.filter((market) => market.analysis !== null);
  if (eligibleMarkets.length === 0) return null;

  try {
    const stream = await streamResponse({
      model: "openai/gpt-6-astra",
      reasoning: { effort: "low" },
      instructions:
        "Write concise market commentary for an intraday index dashboard. Use only the supplied five-minute technical indicators. Do not change the supplied CALL/PUT/WAIT bias, select an option contract, predict returns, promise outcomes, or instruct the user to place an order. Mention uncertainty plainly. Return a short summary and one risk caution.",
      input: JSON.stringify({
        markets: eligibleMarkets.map(({ instrument, analysis }) => {
          if (!analysis) return { instrument };
          return {
            instrument,
            directional_bias: analysis.bias,
            confidence_score: analysis.confidence,
            last_price: analysis.lastPrice,
            change_percent: analysis.changePercent,
            ema_9: analysis.ema9,
            ema_21: analysis.ema21,
            rsi_14: analysis.rsi14,
            vwap: analysis.vwap,
          };
        }),
      }),
      text: {
        format: {
          type: "json_schema",
          name: "intraday_market_commentary",
          strict: true,
          schema: {
            type: "object",
            properties: {
              summary: { type: "string" },
              caution: { type: "string" },
            },
            required: ["summary", "caution"],
            additionalProperties: false,
          },
        },
      },
    });

    let output = "";
    for await (const event of stream) {
      if (event.type === "response.output_text.delta") output += event.delta;
    }

    const decoded: unknown = JSON.parse(output);
    if (!isRecord(decoded)) return null;
    const { summary, caution } = decoded;
    if (typeof summary !== "string" || typeof caution !== "string") return null;
    return { summary, caution };
  } catch (error) {
    if (error instanceof GatewayError) {
      console.error("[AI gateway] Market commentary failed", error.code);
    } else {
      console.error("[AI gateway] Market commentary could not be completed");
    }
    return null;
  }
}

export const getIndexSignals = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async (): Promise<MarketSnapshot> => {
    const credentials: AngelOneCredentials = {
      apiKey: process.env["ANGEL_ONE_API_KEY"] ?? "",
      clientCode: process.env["ANGEL_ONE_CLIENT_CODE"] ?? "",
      pin: process.env["ANGEL_ONE_PIN"] ?? "",
      totpSecret: process.env["ANGEL_ONE_TOTP_SECRET"] ?? "",
    };
    const hasCredentials = Object.values(credentials).every((value) => value.length > 0);

    if (!hasCredentials) {
      return {
        status: "credentials_missing",
        sessionDate: null,
        refreshedAt: null,
        markets: [],
        aiCommentary: null,
        message: "Add your Angel One SmartAPI details to load live five-minute candles.",
      };
    }

    const clientIp = getRequestHeader("cf-connecting-ip")?.split(",")[0]?.trim() || "127.0.0.1";

    try {
      const { sessionDate, markets } = await fetchAngelOneMarkets(credentials, clientIp);
      const hasCandles = markets.some((market) => market.candles.length > 0);
      const aiCommentary = hasCandles ? await createAiCommentary(markets) : null;
      return {
        status: hasCandles ? "ready" : "no_candles",
        sessionDate,
        refreshedAt: new Date().toISOString(),
        markets,
        aiCommentary,
        message: hasCandles
          ? null
          : "No five-minute candles were returned for the latest weekday session.",
      };
    } catch (error) {
      console.error(
        "[Angel One] Market refresh failed",
        error instanceof Error ? error.message : "Unknown provider error",
      );
      return {
        status: "connection_error",
        sessionDate: null,
        refreshedAt: null,
        markets: [],
        aiCommentary: null,
        message: "Angel One could not return market data. Check the saved details and try again.",
      };
    }
  });