import { LovableMark } from "@lovable.dev/cloud-auth-js/react";
import { useServerFn } from "@tanstack/react-start";
import { createFileRoute } from "@tanstack/react-router";
import { Activity, ArrowDownRight, ArrowUpRight, BookOpen, LogOut, Plus, RefreshCw, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { lovable } from "@/integrations/lovable";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { getIndexSignals } from "@/lib/trading.functions";
import {
  SIGNAL_INTERVAL_MINUTES,
  SUPPORTED_INSTRUMENTS,
  type Instrument,
  type MarketSnapshot,
  type SignalBias,
} from "@/lib/trading.analysis";

type JournalEntry = Database["public"]["Tables"]["signal_journal"]["Row"];
type JournalStatus = JournalEntry["status"];
type JournalOutcome = NonNullable<JournalEntry["outcome"]>;
type TabValue = "dashboard" | "journal";

const JOURNAL_STATUSES: JournalStatus[] = ["watching", "entered", "closed", "skipped"];
const JOURNAL_OUTCOMES: JournalOutcome[] = ["win", "loss", "breakeven"];

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Index Signal Desk | NIFTY & Bank Nifty" },
      {
        name: "description",
        content: "Five-minute NIFTY and Bank Nifty trend signals with a private intraday journal.",
      },
      { property: "og:title", content: "Index Signal Desk | NIFTY & Bank Nifty" },
      {
        property: "og:description",
        content: "Five-minute NIFTY and Bank Nifty trend signals with a private intraday journal.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function formatPrice(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(value);
}

function formatTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return date.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

function pricePath(values: number[]): string {
  if (values.length < 2) return "";
  const low = Math.min(...values);
  const high = Math.max(...values);
  const range = high - low || 1;
  return values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * 1000;
      const y = 110 - ((value - low) / range) * 90;
      return `${index === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
}

function biasClass(bias: SignalBias | null | undefined): string {
  if (bias === "CALL") return "text-positive";
  if (bias === "PUT") return "text-negative";
  return "text-signal-wait";
}

function statusLabel(status: JournalStatus): string {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function GoogleMark() {
  return (
    <svg aria-hidden="true" className="h-[18px] w-[18px] shrink-0" viewBox="0 0 24 24">
      <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z" />
      <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z" />
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
    </svg>
  );
}

function Index() {
  const loadSignals = useServerFn(getIndexSignals);
  const [user, setUser] = useState<{ id: string; email: string | null } | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"signin" | "signup">("signin");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authMessage, setAuthMessage] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [activeTab, setActiveTab] = useState<TabValue>("dashboard");
  const [snapshot, setSnapshot] = useState<MarketSnapshot | null>(null);
  const [refreshBusy, setRefreshBusy] = useState(false);
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>([]);
  const [journalLoading, setJournalLoading] = useState(false);
  const [journalError, setJournalError] = useState("");
  const [journalFilter, setJournalFilter] = useState<"all" | JournalStatus>("all");
  const [entryOpen, setEntryOpen] = useState(false);
  const [entrySaving, setEntrySaving] = useState(false);
  const [entryError, setEntryError] = useState("");
  const [instrument, setInstrument] = useState<Instrument>("NIFTY");
  const [optionType, setOptionType] = useState<"CALL" | "PUT">("CALL");
  const [strike, setStrike] = useState("");
  const [expiry, setExpiry] = useState("");
  const [entryPrice, setEntryPrice] = useState("");
  const [stopLoss, setStopLoss] = useState("");
  const [targetPrice, setTargetPrice] = useState("");
  const [notes, setNotes] = useState("");

  useEffect(() => {
    let active = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (active) setUser(data.session?.user ? { id: data.session.user.id, email: data.session.user.email ?? null } : null);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ? { id: session.user.id, email: session.user.email ?? null } : null);
      if (!session?.user) {
        setJournalEntries([]);
        setSnapshot(null);
      }
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!user?.id) {
      setJournalEntries([]);
      return;
    }
    let active = true;
    setJournalLoading(true);
    setJournalError("");
    void supabase
      .from("signal_journal")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(100)
      .then(({ data, error }) => {
        if (!active) return;
        if (error) setJournalError("Your journal could not be loaded. Please try again.");
        else setJournalEntries(data ?? []);
        setJournalLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user?.id]);

  const filteredEntries = useMemo(
    () => journalFilter === "all" ? journalEntries : journalEntries.filter((entry) => entry.status === journalFilter),
    [journalEntries, journalFilter],
  );

  async function refreshMarkets() {
    if (!user) {
      setAuthOpen(true);
      return;
    }
    setRefreshBusy(true);
    setSnapshot(null);
    try {
      const result = await loadSignals();
      setSnapshot(result);
    } catch {
      setSnapshot({
        status: "connection_error",
        sessionDate: null,
        refreshedAt: null,
        markets: [],
        aiCommentary: null,
        message: "Sign in again before refreshing market data.",
      });
    } finally {
      setRefreshBusy(false);
    }
  }

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthBusy(true);
    setAuthMessage("");
    const result = authMode === "signin"
      ? await supabase.auth.signInWithPassword({ email: authEmail, password: authPassword })
      : await supabase.auth.signUp({
          email: authEmail,
          password: authPassword,
          options: { emailRedirectTo: window.location.origin },
        });
    setAuthBusy(false);
    if (result.error) {
      setAuthMessage(result.error.message);
      return;
    }
    if (authMode === "signup" && !result.data.session) {
      setAuthMessage("Check your inbox to confirm your email before signing in.");
      return;
    }
    setAuthOpen(false);
    setAuthPassword("");
  }

  async function signInWithProvider(provider: "google" | "lovable") {
    setAuthBusy(true);
    setAuthMessage("");
    const result = await lovable.auth.signInWithOAuth(provider, { redirect_uri: window.location.origin });
    setAuthBusy(false);
    if (result.error) setAuthMessage("Sign-in could not be completed. Please try again.");
    else if (!result.redirected) setAuthOpen(false);
  }

  async function signOut() {
    await supabase.auth.signOut();
    setUser(null);
    setJournalEntries([]);
    setSnapshot(null);
  }

  function openEntry(prefill?: { instrument: Instrument; optionType: "CALL" | "PUT"; note: string }) {
    setInstrument(prefill?.instrument ?? "NIFTY");
    setOptionType(prefill?.optionType ?? "CALL");
    setStrike("");
    setExpiry("");
    setEntryPrice("");
    setStopLoss("");
    setTargetPrice("");
    setNotes(prefill?.note ?? "");
    setEntryError("");
    setEntryOpen(true);
  }

  async function saveJournalEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) {
      setAuthOpen(true);
      return;
    }
    setEntrySaving(true);
    setEntryError("");
    const optionalNumber = (value: string) => value.trim() === "" ? null : Number(value);
    const { data, error } = await supabase
      .from("signal_journal")
      .insert({
        user_id: user.id,
        instrument,
        option_type: optionType,
        strike_price: strike.trim() ? Number(strike) : null,
        expiry_date: expiry || null,
        entry_price: optionalNumber(entryPrice),
        stop_loss: optionalNumber(stopLoss),
        target_price: optionalNumber(targetPrice),
        notes: notes.trim() || null,
      })
      .select("*")
      .single();
    setEntrySaving(false);
    if (error || !data) {
      setEntryError("This entry could not be saved. Check the prices and try again.");
      return;
    }
    setJournalEntries((current) => [data, ...current]);
    setEntryOpen(false);
  }

  async function updateEntryStatus(entry: JournalEntry, value: string) {
    const status = value as JournalStatus;
    if (!JOURNAL_STATUSES.includes(status)) return;
    const { data, error } = await supabase
      .from("signal_journal")
      .update({ status, outcome: status === "closed" ? entry.outcome : null, updated_at: new Date().toISOString() })
      .eq("id", entry.id)
      .eq("user_id", user?.id ?? "")
      .select("*")
      .single();
    if (error || !data) {
      setJournalError("That journal update could not be saved.");
      return;
    }
    setJournalEntries((current) => current.map((item) => item.id === data.id ? data : item));
  }

  async function updateEntryOutcome(entry: JournalEntry, value: string) {
    const outcome = value as JournalOutcome;
    if (!JOURNAL_OUTCOMES.includes(outcome)) return;
    const { data, error } = await supabase
      .from("signal_journal")
      .update({ outcome, updated_at: new Date().toISOString() })
      .eq("id", entry.id)
      .eq("user_id", user?.id ?? "")
      .select("*")
      .single();
    if (error || !data) {
      setJournalError("That result could not be saved.");
      return;
    }
    setJournalEntries((current) => current.map((item) => item.id === data.id ? data : item));
  }

  async function deleteEntry(entry: JournalEntry) {
    if (!user || !window.confirm("Delete this journal entry?")) return;
    const { error } = await supabase.from("signal_journal").delete().eq("id", entry.id).eq("user_id", user.id);
    if (error) setJournalError("That entry could not be deleted.");
    else setJournalEntries((current) => current.filter((item) => item.id !== entry.id));
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex min-h-16 max-w-[1480px] items-center justify-between gap-4 px-4 sm:px-7">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-foreground text-primary">
              <Activity className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold uppercase">Index Signal Desk</p>
              <p className="font-mono text-[10px] uppercase text-muted-foreground">India derivatives · 5m</p>
            </div>
          </div>
          <div className="flex items-center gap-2 sm:gap-4">
            <span className="hidden items-center gap-2 font-mono text-[11px] uppercase text-muted-foreground sm:inline-flex">
              <span className={`h-2 w-2 rounded-full ${snapshot?.status === "ready" ? "bg-positive" : "bg-signal-wait"}`} />
              {snapshot?.status === "ready" ? "Feed online" : "Feed offline"}
            </span>
            {user ? (
              <div className="flex items-center gap-2">
                <span className="hidden max-w-36 truncate text-xs text-muted-foreground md:block">{user.email ?? "Signed in"}</span>
                <Button variant="outline" size="sm" onClick={signOut} aria-label="Sign out">
                  <LogOut aria-hidden="true" /> <span className="hidden sm:inline">Sign out</span>
                </Button>
              </div>
            ) : (
              <Button size="sm" onClick={() => setAuthOpen(true)}>Sign in</Button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1480px] px-4 py-6 sm:px-7 sm:py-8">
        <div className="mb-6 flex flex-col justify-between gap-5 md:flex-row md:items-end">
          <div>
            <p className="mb-2 font-mono text-[11px] uppercase text-positive">Intraday signal terminal</p>
            <h1 className="text-3xl font-semibold sm:text-4xl">NIFTY <span className="text-muted-foreground">/</span> BANK NIFTY</h1>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">Five-minute trend analysis and a private signal journal. No orders are placed from this app.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={refreshMarkets} disabled={refreshBusy}>
              <RefreshCw className={refreshBusy ? "animate-spin" : ""} aria-hidden="true" />
              {refreshBusy ? "Refreshing" : "Refresh 5m data"}
            </Button>
            <Button onClick={() => user ? openEntry() : setAuthOpen(true)}>
              <Plus aria-hidden="true" /> Add journal entry
            </Button>
          </div>
        </div>

        <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as TabValue)}>
          <TabsList className="mb-5 h-10 rounded-md bg-secondary p-1">
            <TabsTrigger value="dashboard" className="rounded-sm px-4">Dashboard</TabsTrigger>
            <TabsTrigger value="journal" className="rounded-sm px-4">Signal journal <span className="ml-2 font-mono text-xs">{journalEntries.length}</span></TabsTrigger>
          </TabsList>

          <TabsContent value="dashboard" className="mt-0 space-y-5">
            <div className="grid grid-cols-2 border-y border-border bg-card md:grid-cols-4">
              <Metric label="Market" value="India · NSE" footnote="NIFTY / BANKNIFTY" />
              <Metric label="Candle interval" value={`${SIGNAL_INTERVAL_MINUTES} min`} footnote="Closed candles only" />
              <Metric label="Live session" value={snapshot?.sessionDate ?? "—"} footnote={snapshot?.refreshedAt ? `Updated ${formatTime(snapshot.refreshedAt)} IST` : "Waiting for Angel One"} />
              <Metric label="Saved signals" value={String(journalEntries.length)} footnote="Private to your account" last />
            </div>

            <div className="grid gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(280px,0.8fr)]">
              <section className="min-w-0">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold">Index trend</h2>
                    <p className="text-xs text-muted-foreground">NSE spot · five-minute candles</p>
                  </div>
                  <span className="font-mono text-[10px] uppercase text-muted-foreground">Signal only</span>
                </div>
                <div className="grid gap-4 lg:grid-cols-2">
                  {SUPPORTED_INSTRUMENTS.map((name) => {
                    const market = snapshot?.markets.find((item) => item.instrument === name);
                    const analysis = market?.analysis;
                    const path = pricePath((market?.candles ?? []).map((candle) => candle.close));
                    return (
                      <article key={name} className="min-w-0 border border-border bg-card p-4 sm:p-5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-mono text-[10px] uppercase text-muted-foreground">NSE index</p>
                            <h3 className="mt-1 text-base font-semibold">{name === "NIFTY" ? "Nifty 50" : "Nifty Bank"}</h3>
                          </div>
                          <span className={`inline-flex items-center gap-1 font-mono text-xs font-semibold ${biasClass(analysis?.bias)}`}>
                            {analysis?.bias === "CALL" ? <ArrowUpRight className="h-4 w-4" /> : analysis?.bias === "PUT" ? <ArrowDownRight className="h-4 w-4" /> : null}
                            {analysis?.bias ?? "WAIT"}
                          </span>
                        </div>
                        <div className="mt-4 flex items-end justify-between gap-3">
                          <p className="font-mono text-2xl font-semibold tabular-nums">{formatPrice(analysis?.lastPrice)}</p>
                          {analysis ? <p className={`font-mono text-xs tabular-nums ${analysis.changePercent >= 0 ? "text-positive" : "text-negative"}`}>{analysis.changePercent >= 0 ? "+" : ""}{analysis.changePercent.toFixed(2)}%</p> : <p className="text-xs text-muted-foreground">No live quote</p>}
                        </div>
                        <div className="mt-4 h-32 overflow-hidden border-y border-border/70 bg-background/50">
                          {path ? (
                            <svg aria-label={`${name} five-minute price line`} className="h-full w-full" viewBox="0 0 1000 120" preserveAspectRatio="none" role="img">
                              <path d="M 0 20 H 1000 M 0 60 H 1000 M 0 100 H 1000" stroke="var(--border)" strokeWidth="1" />
                              <path d={path} fill="none" stroke={analysis?.bias === "PUT" ? "var(--negative)" : "var(--positive)"} strokeWidth="3" vectorEffect="non-scaling-stroke" />
                            </svg>
                          ) : (
                            <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-xs text-muted-foreground">
                              <Activity className="h-5 w-5" aria-hidden="true" />
                              {snapshot?.status === "credentials_missing" ? "Connect Angel One to load candles" : "Waiting for five-minute candles"}
                            </div>
                          )}
                        </div>
                        <div className="mt-4 grid grid-cols-3 gap-2 font-mono text-[10px] uppercase">
                          <Indicator label="EMA 9 / 21" value={analysis ? `${formatPrice(analysis.ema9)} / ${formatPrice(analysis.ema21)}` : "—"} />
                          <Indicator label="RSI 14" value={analysis ? analysis.rsi14.toFixed(1) : "—"} />
                          <Indicator label="VWAP" value={analysis ? formatPrice(analysis.vwap) : "—"} />
                        </div>
                        <div className="mt-4 flex items-center justify-between border-t border-border pt-3">
                          <span className="text-xs text-muted-foreground">{analysis ? `Indicator agreement · ${analysis.confidence}%` : "No directional signal yet"}</span>
                          <Button variant="ghost" size="sm" disabled={!user || !analysis || analysis.bias === "WAIT"} onClick={() => analysis && analysis.bias !== "WAIT" && openEntry({ instrument: name, optionType: analysis.bias, note: `5-minute directional bias: ${analysis.bias}. Indicator agreement: ${analysis.confidence}%.` })}>
                            Save signal
                          </Button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>

              <aside className="space-y-4">
                <section className="border border-border bg-card p-4 sm:p-5">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-warning" aria-hidden="true" />
                    <h2 className="text-sm font-semibold">AI market read</h2>
                  </div>
                  {snapshot?.aiCommentary ? (
                    <div className="mt-4 space-y-3 text-sm">
                      <p>{snapshot.aiCommentary.summary}</p>
                      <p className="border-l-2 border-warning pl-3 text-xs text-muted-foreground">{snapshot.aiCommentary.caution}</p>
                    </div>
                  ) : (
                    <p className="mt-3 text-sm leading-6 text-muted-foreground">
                      {snapshot?.status === "credentials_missing"
                        ? "Add Angel One access in the secure setup to analyze the latest candles."
                        : "Refresh market data to generate a concise read of the current indicators."}
                    </p>
                  )}
                  {snapshot?.message && <p className="mt-3 text-xs text-warning">{snapshot.message}</p>}
                  <div className="mt-4 flex items-center gap-2 border-t border-border pt-3 text-[11px] text-muted-foreground">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-positive" aria-hidden="true" />
                    Informational only · no orders · no outcome guarantees
                  </div>
                </section>
                <section className="border border-border bg-secondary p-4 sm:p-5">
                  <p className="font-mono text-[10px] uppercase text-muted-foreground">Market data source</p>
                  <h2 className="mt-1 text-sm font-semibold">Angel One SmartAPI</h2>
                  <p className="mt-2 text-xs leading-5 text-muted-foreground">{snapshot?.status === "ready" ? "Five-minute candles loaded for the latest weekday session." : "Waiting for secure SmartAPI credentials. Refresh becomes available after setup."}</p>
                  {!user && <Button variant="outline" size="sm" className="mt-4 w-full" onClick={() => setAuthOpen(true)}>Sign in to continue</Button>}
                  {user && <Button variant="outline" size="sm" className="mt-4 w-full" onClick={refreshMarkets} disabled={refreshBusy}><RefreshCw aria-hidden="true" /> Refresh market data</Button>}
                </section>
              </aside>
            </div>
            <p className="flex items-start gap-2 border-t border-border pt-4 text-xs leading-5 text-muted-foreground">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              Signals are technical indicators, not investment advice or a probability of profit. Review the data and make every trading decision yourself.
            </p>
          </TabsContent>

          <TabsContent value="journal" className="mt-0">
            <section className="border border-border bg-card">
              <div className="flex flex-col justify-between gap-4 border-b border-border p-4 sm:flex-row sm:items-center sm:px-5">
                <div>
                  <h2 className="text-lg font-semibold">Signal journal</h2>
                  <p className="mt-1 text-xs text-muted-foreground">Private to your signed-in account</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Select value={journalFilter} onValueChange={(value) => setJournalFilter(value as "all" | JournalStatus)}>
                    <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All entries</SelectItem>
                      {JOURNAL_STATUSES.map((status) => <SelectItem key={status} value={status}>{statusLabel(status)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Button onClick={() => user ? openEntry() : setAuthOpen(true)}><Plus aria-hidden="true" /> New entry</Button>
                </div>
              </div>
              {journalError && <p className="px-5 pt-4 text-sm text-destructive">{journalError}</p>}
              {!user ? (
                <div className="flex min-h-64 flex-col items-center justify-center gap-3 p-6 text-center">
                  <BookOpen className="h-7 w-7 text-muted-foreground" aria-hidden="true" />
                  <h3 className="font-semibold">Sign in to open your journal</h3>
                  <p className="max-w-sm text-sm text-muted-foreground">Saved signals are private to your account and never shared publicly.</p>
                  <Button onClick={() => setAuthOpen(true)}>Sign in</Button>
                </div>
              ) : journalLoading ? (
                <div className="p-8 text-center text-sm text-muted-foreground">Loading your entries…</div>
              ) : filteredEntries.length === 0 ? (
                <div className="flex min-h-64 flex-col items-center justify-center gap-3 p-6 text-center">
                  <BookOpen className="h-7 w-7 text-muted-foreground" aria-hidden="true" />
                  <h3 className="font-semibold">No entries yet</h3>
                  <p className="max-w-sm text-sm text-muted-foreground">Record a signal with its planned entry, stop, target, and notes.</p>
                  <Button variant="outline" onClick={() => openEntry()}><Plus aria-hidden="true" /> Add first entry</Button>
                </div>
              ) : (
                <div className="divide-y divide-border">
                  {filteredEntries.map((entry) => (
                    <article key={entry.id} className="grid gap-3 p-4 sm:grid-cols-[1.2fr_1fr_1.2fr_auto] sm:items-center sm:px-5">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold">{entry.instrument}</span>
                          <span className={`font-mono text-xs font-semibold ${entry.option_type === "CALL" ? "text-positive" : "text-negative"}`}>{entry.option_type}</span>
                          <span className="text-xs text-muted-foreground">{entry.strike_price ?? "—"}</span>
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">{new Date(entry.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })}{entry.expiry_date ? ` · Exp ${entry.expiry_date}` : ""}</p>
                      </div>
                      <div className="grid grid-cols-3 gap-2 font-mono text-xs">
                        <span><span className="block text-[9px] uppercase text-muted-foreground">Entry</span>{formatPrice(entry.entry_price)}</span>
                        <span><span className="block text-[9px] uppercase text-muted-foreground">Stop</span>{formatPrice(entry.stop_loss)}</span>
                        <span><span className="block text-[9px] uppercase text-muted-foreground">Target</span>{formatPrice(entry.target_price)}</span>
                      </div>
                      <div className="min-w-0">
                        {entry.notes ? <p className="line-clamp-2 text-xs text-muted-foreground">{entry.notes}</p> : <span className="text-xs text-muted-foreground">No notes</span>}
                        {entry.status === "closed" && entry.outcome && <p className="mt-1 font-mono text-[10px] uppercase text-muted-foreground">Result · {entry.outcome}</p>}
                      </div>
                      <div className="flex items-center gap-2 sm:justify-end">
                        <Select value={entry.status} onValueChange={(value) => void updateEntryStatus(entry, value)}>
                          <SelectTrigger className="h-8 w-28 text-xs"><SelectValue /></SelectTrigger>
                          <SelectContent>{JOURNAL_STATUSES.map((status) => <SelectItem key={status} value={status}>{statusLabel(status)}</SelectItem>)}</SelectContent>
                        </Select>
                        {entry.status === "closed" && (
                          <Select value={entry.outcome ?? "none"} onValueChange={(value) => value !== "none" && void updateEntryOutcome(entry, value)}>
                            <SelectTrigger className="h-8 w-28 text-xs"><SelectValue placeholder="Result" /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="none">Result</SelectItem>
                              {JOURNAL_OUTCOMES.map((outcome) => <SelectItem key={outcome} value={outcome}>{statusLabel(outcome)}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        )}
                        <Button variant="ghost" size="icon" aria-label="Delete journal entry" title="Delete entry" onClick={() => void deleteEntry(entry)}><Trash2 aria-hidden="true" /></Button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </TabsContent>
        </Tabs>
      </main>

      <Dialog open={authOpen} onOpenChange={setAuthOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{authMode === "signin" ? "Welcome back" : "Create trader account"}</DialogTitle>
            <DialogDescription>Sign in to keep your journal private and synced.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Button type="button" variant="outline" className="auth-provider-button" disabled={authBusy} onClick={() => void signInWithProvider("google")}><GoogleMark /> Continue with Google</Button>
            <Button type="button" variant="outline" className="auth-provider-button" disabled={authBusy} onClick={() => void signInWithProvider("lovable")}><LovableMark /> Continue with Lovable</Button>
          </div>
          <div className="flex items-center gap-3 text-[10px] uppercase text-muted-foreground"><span className="h-px flex-1 bg-border" />Or with email<span className="h-px flex-1 bg-border" /></div>
          <form className="grid gap-3" onSubmit={(event) => void submitAuth(event)}>
            <label className="grid gap-1.5 text-xs font-medium">Email<Input type="email" autoComplete="email" required value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} /></label>
            <label className="grid gap-1.5 text-xs font-medium">Password<Input type="password" autoComplete={authMode === "signin" ? "current-password" : "new-password"} minLength={8} required value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} /></label>
            {authMessage && <p className="text-xs text-destructive" role="status">{authMessage}</p>}
            <Button type="submit" disabled={authBusy}>{authBusy ? "Please wait…" : authMode === "signin" ? "Sign in with email" : "Create account"}</Button>
          </form>
          <DialogFooter className="justify-center sm:justify-center">
            <Button variant="link" type="button" onClick={() => { setAuthMode(authMode === "signin" ? "signup" : "signin"); setAuthMessage(""); }}>
              {authMode === "signin" ? "Create an account" : "Already have an account? Sign in"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={entryOpen} onOpenChange={setEntryOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>New journal entry</DialogTitle>
            <DialogDescription>Save a signal or a planned option trade. Nothing is sent to Angel One.</DialogDescription>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={(event) => void saveJournalEntry(event)}>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1.5 text-xs font-medium">Index<Select value={instrument} onValueChange={(value) => setInstrument(value as Instrument)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="NIFTY">NIFTY</SelectItem><SelectItem value="BANKNIFTY">BANK NIFTY</SelectItem></SelectContent></Select></label>
              <label className="grid gap-1.5 text-xs font-medium">Option side<Select value={optionType} onValueChange={(value) => setOptionType(value as "CALL" | "PUT")}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="CALL">CALL</SelectItem><SelectItem value="PUT">PUT</SelectItem></SelectContent></Select></label>
              <label className="grid gap-1.5 text-xs font-medium">Strike<Input type="number" min="0" step="1" inputMode="numeric" value={strike} onChange={(event) => setStrike(event.target.value)} placeholder="Optional" /></label>
              <label className="grid gap-1.5 text-xs font-medium">Expiry<Input type="date" value={expiry} onChange={(event) => setExpiry(event.target.value)} /></label>
              <label className="grid gap-1.5 text-xs font-medium">Planned entry<Input type="number" min="0" step="0.05" value={entryPrice} onChange={(event) => setEntryPrice(event.target.value)} placeholder="Optional" /></label>
              <label className="grid gap-1.5 text-xs font-medium">Stop loss<Input type="number" min="0" step="0.05" value={stopLoss} onChange={(event) => setStopLoss(event.target.value)} placeholder="Optional" /></label>
              <label className="grid gap-1.5 text-xs font-medium sm:col-span-2">Target<Input type="number" min="0" step="0.05" value={targetPrice} onChange={(event) => setTargetPrice(event.target.value)} placeholder="Optional" /></label>
            </div>
            <label className="grid gap-1.5 text-xs font-medium">Notes<Textarea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Context, setup, or post-trade notes" /></label>
            {entryError && <p className="text-xs text-destructive" role="status">{entryError}</p>}
            <DialogFooter><Button type="submit" disabled={entrySaving}>{entrySaving ? "Saving…" : "Save to journal"}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Metric({ label, value, footnote, last = false }: { label: string; value: string; footnote: string; last?: boolean }) {
  return (
    <div className={`min-w-0 p-4 sm:p-5 ${last ? "" : "border-r border-border"}`}>
      <p className="font-mono text-[10px] uppercase text-muted-foreground">{label}</p>
      <p className="mt-2 truncate font-mono text-lg font-semibold tabular-nums">{value}</p>
      <p className="mt-1 truncate text-[11px] text-muted-foreground">{footnote}</p>
    </div>
  );
}

function Indicator({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0"><span className="block text-muted-foreground">{label}</span><span className="mt-1 block truncate text-foreground">{value}</span></div>;
}