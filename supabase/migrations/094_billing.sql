-- ============================================================
-- 094_billing.sql
--
-- Quotations, invoices and payment requests. Members read through RLS;
-- every write goes through the server (service role).
-- redeem_invitation learns about these tables in 095.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.billing_settings (
  account_id UUID PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  business_name TEXT,
  address TEXT,
  phone TEXT,
  email TEXT,
  gstin TEXT,
  quotation_prefix TEXT NOT NULL DEFAULT 'QT',
  invoice_prefix TEXT NOT NULL DEFAULT 'INV',
  terms TEXT,
  -- Sends a PDF when the 24-hour window is closed.
  document_template_name TEXT,
  document_template_language TEXT,
  upi_id TEXT,
  reminders_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  -- Days after the request was sent.
  reminder_days INTEGER[] NOT NULL DEFAULT ARRAY[1, 3, 7],
  reminder_time TIME NOT NULL DEFAULT '10:00',
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  payment_template_name TEXT,
  payment_template_language TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Apart from the settings because members must never read it. The two
-- secrets are encrypted by the server.
CREATE TABLE IF NOT EXISTS public.payment_gateways (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL UNIQUE REFERENCES public.accounts(id) ON DELETE CASCADE,
  key_id TEXT NOT NULL,
  key_secret TEXT NOT NULL,
  webhook_secret TEXT,
  -- The private part of the address Razorpay calls.
  webhook_token TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.billing_counters (
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('quotation', 'invoice')),
  fiscal_year TEXT NOT NULL,
  last_number INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, kind, fiscal_year)
);

CREATE TABLE IF NOT EXISTS public.billing_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('quotation', 'invoice')),
  number TEXT NOT NULL,
  contact_id UUID,
  deal_id UUID REFERENCES public.deals(id) ON DELETE SET NULL,
  -- The quotation this invoice was made from.
  source_document_id UUID REFERENCES public.billing_documents(id) ON DELETE SET NULL,
  -- Both sides as they were on the day, so an old PDF never changes.
  seller JSONB NOT NULL DEFAULT '{}'::jsonb,
  customer JSONB NOT NULL DEFAULT '{}'::jsonb,
  issue_date DATE NOT NULL,
  -- Due date of an invoice, last valid day of a quotation.
  due_date DATE,
  currency TEXT NOT NULL,
  tax_mode TEXT NOT NULL CHECK (tax_mode IN ('none', 'cgst_sgst', 'igst')),
  items JSONB NOT NULL,
  subtotal NUMERIC(14, 2) NOT NULL,
  tax_total NUMERIC(14, 2) NOT NULL,
  total NUMERIC(14, 2) NOT NULL CHECK (total > 0),
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'paid', 'cancelled')),
  sent_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, kind, number),
  UNIQUE (id, account_id),
  FOREIGN KEY (contact_id, account_id)
    REFERENCES public.contacts(id, account_id) ON DELETE SET NULL (contact_id)
);

CREATE INDEX IF NOT EXISTS idx_billing_documents_account
  ON public.billing_documents(account_id, kind, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_billing_documents_contact ON public.billing_documents(contact_id);
CREATE INDEX IF NOT EXISTS idx_billing_documents_deal ON public.billing_documents(deal_id);
-- One live invoice per quotation, however often the button is pressed.
CREATE UNIQUE INDEX IF NOT EXISTS idx_billing_documents_one_invoice
  ON public.billing_documents(source_document_id) WHERE status <> 'cancelled';

CREATE TABLE IF NOT EXISTS public.payment_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id UUID,
  conversation_id UUID,
  document_id UUID,
  amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  description TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('razorpay', 'upi')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'cancelled', 'expired')),
  -- Opens the public payment page of a UPI request.
  token TEXT NOT NULL UNIQUE,
  -- Where the UPI money goes, as it was when the request was made.
  upi_id TEXT,
  payee_name TEXT,
  gateway_link_id TEXT UNIQUE,
  link_url TEXT,
  sent_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  -- Set when a person marked it paid; NULL when Razorpay confirmed it.
  paid_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  payment_ref TEXT,
  reminder_count INTEGER NOT NULL DEFAULT 0,
  next_reminder_at TIMESTAMPTZ,
  last_checked_at TIMESTAMPTZ,
  last_error TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (contact_id, account_id)
    REFERENCES public.contacts(id, account_id) ON DELETE SET NULL (contact_id),
  FOREIGN KEY (conversation_id, account_id)
    REFERENCES public.conversations(id, account_id) ON DELETE SET NULL (conversation_id),
  FOREIGN KEY (document_id, account_id)
    REFERENCES public.billing_documents(id, account_id) ON DELETE SET NULL (document_id)
);

CREATE INDEX IF NOT EXISTS idx_payment_requests_account
  ON public.payment_requests(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_requests_contact ON public.payment_requests(contact_id);
CREATE INDEX IF NOT EXISTS idx_payment_requests_document ON public.payment_requests(document_id);
CREATE INDEX IF NOT EXISTS idx_payment_requests_pending
  ON public.payment_requests(next_reminder_at) WHERE status = 'pending';

DO $$
DECLARE
  v_table TEXT;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'billing_settings', 'payment_gateways', 'billing_counters', 'billing_documents', 'payment_requests'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', v_table);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', v_table);
  END LOOP;
  FOREACH v_table IN ARRAY ARRAY['billing_settings', 'billing_documents', 'payment_requests'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_table || '_select', v_table);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT USING (public.is_account_member(account_id))',
      v_table || '_select', v_table);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', v_table);
  END LOOP;
END;
$$;

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'follow_up_due', 'payment_received', 'appointment_booked'));

-- Takes the next number and saves the document in one step, so numbers have
-- no gaps and no repeats. India's tax year runs from April to March.
CREATE OR REPLACE FUNCTION public.create_billing_document(p_account UUID, p_user UUID, p_doc JSONB)
RETURNS public.billing_documents
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.billing_documents;
  v_start INTEGER;
  v_year TEXT;
  v_number INTEGER;
BEGIN
  v_row := jsonb_populate_record(NULL::public.billing_documents, p_doc);
  v_start := EXTRACT(YEAR FROM v_row.issue_date - INTERVAL '3 months')::INTEGER;
  v_year := lpad((v_start % 100)::TEXT, 2, '0') || '-' || lpad(((v_start + 1) % 100)::TEXT, 2, '0');

  INSERT INTO public.billing_counters AS c (account_id, kind, fiscal_year, last_number)
  VALUES (p_account, v_row.kind, v_year, 1)
  ON CONFLICT (account_id, kind, fiscal_year) DO UPDATE SET last_number = c.last_number + 1
  RETURNING last_number INTO v_number;

  INSERT INTO public.billing_documents (
    account_id, kind, number, contact_id, deal_id, source_document_id, seller, customer,
    issue_date, due_date, currency, tax_mode, items, subtotal, tax_total, total, notes, created_by
  ) VALUES (
    p_account, v_row.kind, (p_doc->>'prefix') || '/' || v_year || '/' || lpad(v_number::TEXT, 4, '0'),
    v_row.contact_id, v_row.deal_id, v_row.source_document_id, v_row.seller, v_row.customer,
    v_row.issue_date, v_row.due_date, v_row.currency, v_row.tax_mode, v_row.items,
    v_row.subtotal, v_row.tax_total, v_row.total, v_row.notes, p_user
  ) RETURNING * INTO v_row;

  IF v_row.source_document_id IS NOT NULL THEN
    UPDATE public.billing_documents SET status = 'accepted', updated_at = NOW()
    WHERE id = v_row.source_document_id AND account_id = p_account AND status = 'open';
  END IF;
  RETURN v_row;
END;
$$;

-- When reminder number p_count + 1 is due, or NULL when there is none left.
CREATE OR REPLACE FUNCTION public.next_payment_reminder(p_account UUID, p_sent_at TIMESTAMPTZ, p_count INTEGER)
RETURNS TIMESTAMPTZ
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT ((p_sent_at AT TIME ZONE s.timezone)::DATE + s.reminder_days[p_count + 1] + s.reminder_time)
         AT TIME ZONE s.timezone
  FROM public.billing_settings s WHERE s.account_id = p_account;
$$;

-- Hands out the reminders that may go now and books the next one first, so a
-- crash can skip a reminder but never send it twice. Stops for customers who
-- said STOP, and skips one that is hours late.
CREATE OR REPLACE FUNCTION public.claim_payment_reminders(p_limit INTEGER DEFAULT 20)
RETURNS SETOF public.payment_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.payment_requests;
  v_due TIMESTAMPTZ;
BEGIN
  FOR v_row IN
    SELECT r.* FROM public.payment_requests r
    JOIN public.billing_settings s ON s.account_id = r.account_id AND s.reminders_enabled
    WHERE r.status = 'pending' AND r.next_reminder_at <= NOW()
    ORDER BY r.next_reminder_at
    LIMIT p_limit
    FOR UPDATE OF r SKIP LOCKED
  LOOP
    v_due := v_row.next_reminder_at;
    IF v_row.contact_id IS NULL OR EXISTS (
      SELECT 1 FROM public.follow_up_opt_outs o
      WHERE o.account_id = v_row.account_id AND o.contact_id = v_row.contact_id
    ) THEN
      UPDATE public.payment_requests SET next_reminder_at = NULL, updated_at = NOW() WHERE id = v_row.id;
      CONTINUE;
    END IF;

    UPDATE public.payment_requests
    SET reminder_count = reminder_count + 1,
        next_reminder_at = public.next_payment_reminder(account_id, sent_at, reminder_count + 1),
        updated_at = NOW()
    WHERE id = v_row.id
    RETURNING * INTO v_row;
    IF v_due > NOW() - INTERVAL '6 hours' THEN RETURN NEXT v_row; END IF;
  END LOOP;
END;
$$;

-- Tells the salesperson on the chat, or the owner and admins when nobody is.
CREATE OR REPLACE FUNCTION public.notify_chat_team(
  p_account UUID, p_type TEXT, p_contact UUID, p_conversation UUID, p_title TEXT, p_body TEXT
) RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH assigned AS (
    SELECT p.user_id FROM public.conversations c
    JOIN public.profiles p ON p.user_id = c.assigned_agent_id AND p.account_id = p_account
    WHERE c.id = p_conversation
  )
  INSERT INTO public.notifications (account_id, user_id, type, conversation_id, contact_id, title, body)
  SELECT p_account, p.user_id, p_type, p_conversation, p_contact, p_title, p_body
  FROM public.profiles p
  WHERE p.account_id = p_account
    AND (p.user_id IN (SELECT user_id FROM assigned)
         OR (p.account_role IN ('owner', 'admin') AND NOT EXISTS (SELECT 1 FROM assigned)));
$$;

-- Marks a request paid once. p_user is the person who says so; NULL means
-- Razorpay confirmed it, which also counts for a request cancelled here.
-- The invoice is paid when its requests add up to the total.
CREATE OR REPLACE FUNCTION public.mark_payment_paid(
  p_account UUID, p_request UUID, p_user UUID, p_ref TEXT, p_paid_at TIMESTAMPTZ
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.payment_requests;
BEGIN
  UPDATE public.payment_requests
  SET status = 'paid', paid_at = COALESCE(p_paid_at, NOW()), paid_by = p_user, payment_ref = p_ref,
      next_reminder_at = NULL, last_error = NULL, updated_at = NOW()
  WHERE id = p_request AND account_id = p_account
    AND (status IN ('pending', 'expired') OR (status = 'cancelled' AND p_user IS NULL))
  RETURNING * INTO v_row;
  IF NOT FOUND THEN RETURN FALSE; END IF;

  IF v_row.document_id IS NOT NULL THEN
    -- The lock makes two part payments arriving together add up.
    PERFORM 1 FROM public.billing_documents WHERE id = v_row.document_id FOR UPDATE;
    UPDATE public.billing_documents d
    SET status = 'paid', updated_at = NOW()
    WHERE d.id = v_row.document_id AND d.kind = 'invoice' AND d.status = 'open'
      AND d.total <= (SELECT SUM(r.amount) FROM public.payment_requests r
                      WHERE r.document_id = d.id AND r.status = 'paid');
  END IF;

  IF p_user IS NULL THEN
    PERFORM public.notify_chat_team(p_account, 'payment_received', v_row.contact_id, v_row.conversation_id,
      'Payment received', v_row.currency || ' ' || v_row.amount);
  END IF;
  RETURN TRUE;
END;
$$;

DO $$
DECLARE
  v_fn TEXT;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'create_billing_document(uuid, uuid, jsonb)',
    'next_payment_reminder(uuid, timestamptz, integer)',
    'claim_payment_reminders(integer)',
    'notify_chat_team(uuid, text, uuid, uuid, text, text)',
    'mark_payment_paid(uuid, uuid, uuid, text, timestamptz)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO postgres', v_fn);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', v_fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', v_fn);
  END LOOP;
END;
$$;
