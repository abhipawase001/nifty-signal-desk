CREATE TABLE public.signal_journal (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  instrument text NOT NULL CHECK (instrument IN ('NIFTY', 'BANKNIFTY')),
  option_type text NOT NULL CHECK (option_type IN ('CALL', 'PUT')),
  strike_price integer,
  expiry_date date,
  entry_price numeric(12, 2),
  stop_loss numeric(12, 2),
  target_price numeric(12, 2),
  status text NOT NULL DEFAULT 'watching' CHECK (status IN ('watching', 'entered', 'closed', 'skipped')),
  outcome text CHECK (outcome IN ('win', 'loss', 'breakeven')),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.signal_journal TO authenticated;
GRANT ALL ON public.signal_journal TO service_role;
ALTER TABLE public.signal_journal ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Traders can view their own journal entries" ON public.signal_journal FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Traders can add their own journal entries" ON public.signal_journal FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Traders can update their own journal entries" ON public.signal_journal FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Traders can delete their own journal entries" ON public.signal_journal FOR DELETE TO authenticated USING (auth.uid() = user_id);
CREATE INDEX signal_journal_user_created_at_idx ON public.signal_journal (user_id, created_at DESC);