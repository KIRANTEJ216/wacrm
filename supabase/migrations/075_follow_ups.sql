-- Follow-ups: promise tracker, scheduled follow-up messages and the owner's
-- daily report. Nothing runs for an account until it switches the feature on.
-- Members read these tables through RLS; every write goes through the server.

CREATE TABLE IF NOT EXISTS public.follow_up_settings (
  account_id UUID PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  detect_promises BOOLEAN NOT NULL DEFAULT TRUE,
  auto_send BOOLEAN NOT NULL DEFAULT FALSE,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  send_time TIME NOT NULL DEFAULT '10:00',
  message_text TEXT NOT NULL CHECK (char_length(message_text) BETWEEN 1 AND 1000),
  template_name TEXT,
  template_language TEXT,
  report_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  report_time TIME NOT NULL DEFAULT '19:00',
  report_phone TEXT,
  report_template_name TEXT,
  report_template_language TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_id_account
  ON public.conversations(id, account_id);

CREATE TABLE IF NOT EXISTS public.follow_ups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL,
  conversation_id UUID NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('promise', 'manual')),
  kind TEXT NOT NULL DEFAULT 'other'
    CHECK (kind IN ('callback', 'payment', 'decision', 'visit', 'other')),
  topic TEXT NOT NULL DEFAULT '',
  -- The customer's own words the promise was read from.
  quote TEXT,
  message_text TEXT NOT NULL CHECK (char_length(message_text) BETWEEN 1 AND 1000),
  due_at TIMESTAMPTZ NOT NULL,
  -- suggested: needs a person. scheduled: will be sent. sending: claimed.
  status TEXT NOT NULL
    CHECK (status IN ('suggested', 'scheduled', 'sending', 'sent', 'done', 'cancelled', 'failed')),
  -- Why a row left the queue, went back to a person, or failed.
  reason TEXT,
  error TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  claimed_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  reminded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (contact_id, account_id)
    REFERENCES public.contacts(id, account_id) ON DELETE CASCADE,
  FOREIGN KEY (conversation_id, account_id)
    REFERENCES public.conversations(id, account_id) ON DELETE CASCADE
);

-- One open follow-up per contact, so a lead is never chased twice.
CREATE UNIQUE INDEX IF NOT EXISTS idx_follow_ups_one_open
  ON public.follow_ups(contact_id)
  WHERE status IN ('suggested', 'scheduled', 'sending');
CREATE INDEX IF NOT EXISTS idx_follow_ups_due
  ON public.follow_ups(due_at) WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS idx_follow_ups_account
  ON public.follow_ups(account_id, status, due_at);

CREATE TABLE IF NOT EXISTS public.follow_up_opt_outs (
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, contact_id),
  FOREIGN KEY (contact_id, account_id)
    REFERENCES public.contacts(id, account_id) ON DELETE CASCADE
);

-- One row per account and local day; inserting it is the claim to send.
CREATE TABLE IF NOT EXISTS public.follow_up_reports (
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  report_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'failed')),
  stats JSONB NOT NULL DEFAULT '{}'::jsonb,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, report_date)
);

DO $$
DECLARE
  v_table TEXT;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'follow_up_settings', 'follow_ups', 'follow_up_opt_outs', 'follow_up_reports'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_table || '_select', v_table);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT USING (public.is_account_member(account_id))',
      v_table || '_select', v_table);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', v_table);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', v_table);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', v_table);
  END LOOP;
END;
$$;

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'follow_up_due'));

ALTER TABLE public.ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_mode_check;
ALTER TABLE public.ai_usage_log ADD CONSTRAINT ai_usage_log_mode_check
  CHECK (mode IN ('auto_reply', 'draft', 'follow_up'));

-- Replaces the contact's open follow-up with a new one. Returns NULL when the
-- open one is being sent right now, or the contact opted out.
CREATE OR REPLACE FUNCTION public.create_follow_up(
  p_account UUID, p_contact UUID, p_conversation UUID, p_source TEXT, p_kind TEXT,
  p_topic TEXT, p_quote TEXT, p_message TEXT, p_due TIMESTAMPTZ, p_status TEXT, p_user UUID
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id UUID;
BEGIN
  IF p_status NOT IN ('suggested', 'scheduled') THEN
    RAISE EXCEPTION 'invalid initial status %', p_status USING ERRCODE = '22023';
  END IF;

  -- Serializes with other writers for this contact.
  PERFORM 1 FROM public.contacts WHERE id = p_contact AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF EXISTS (SELECT 1 FROM public.follow_up_opt_outs
             WHERE account_id = p_account AND contact_id = p_contact)
     OR EXISTS (SELECT 1 FROM public.follow_ups
                WHERE contact_id = p_contact AND status = 'sending') THEN
    RETURN NULL;
  END IF;

  UPDATE public.follow_ups
  SET status = 'cancelled', reason = 'replaced', updated_at = NOW()
  WHERE contact_id = p_contact AND status IN ('suggested', 'scheduled');

  INSERT INTO public.follow_ups (
    account_id, contact_id, conversation_id, source, kind, topic, quote,
    message_text, due_at, status, created_by, approved_by
  ) VALUES (
    p_account, p_contact, p_conversation, p_source, p_kind, p_topic, p_quote,
    p_message, p_due, p_status, p_user,
    CASE WHEN p_status = 'scheduled' THEN p_user END
  ) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- A reply stops the automatic message. A promise stays on the list for a
-- person, because "I will pay on the 5th" still stands after a question on the
-- 3rd. Messages within an hour of the promise belong to the same chat.
CREATE OR REPLACE FUNCTION public.stop_follow_ups_on_reply(p_contact UUID, p_reply_at TIMESTAMPTZ)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  UPDATE public.follow_ups
  SET status = CASE WHEN source = 'promise' THEN 'suggested' ELSE 'cancelled' END,
      reason = 'replied', updated_at = NOW()
  WHERE contact_id = p_contact
    AND status = 'scheduled'
    AND p_reply_at > GREATEST(
      created_at + CASE WHEN source = 'promise' THEN INTERVAL '1 hour' ELSE INTERVAL '0' END,
      -- Approving after a reply is a fresh decision to send.
      CASE WHEN approved_by IS NOT NULL THEN updated_at ELSE created_at END
    );
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- Hands out the follow-ups that may be sent now, re-checking every stop rule
-- in the same transaction. A row stuck in 'sending' may already have reached
-- the customer, so it goes to a person instead of being sent again.
CREATE OR REPLACE FUNCTION public.claim_due_follow_ups(p_limit INTEGER DEFAULT 20)
RETURNS SETOF public.follow_ups
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.follow_ups;
  v_last_inbound TIMESTAMPTZ;
BEGIN
  UPDATE public.follow_ups
  SET status = 'failed', reason = 'interrupted', updated_at = NOW()
  WHERE status = 'sending' AND claimed_at < NOW() - INTERVAL '10 minutes';

  FOR v_row IN
    SELECT f.* FROM public.follow_ups f
    JOIN public.follow_up_settings s ON s.account_id = f.account_id AND s.is_enabled
    WHERE f.status = 'scheduled' AND f.due_at <= NOW()
    ORDER BY f.due_at
    LIMIT p_limit
    FOR UPDATE OF f SKIP LOCKED
  LOOP
    IF EXISTS (SELECT 1 FROM public.follow_up_opt_outs o
               WHERE o.account_id = v_row.account_id AND o.contact_id = v_row.contact_id) THEN
      UPDATE public.follow_ups SET status = 'cancelled', reason = 'opted_out', updated_at = NOW()
      WHERE id = v_row.id;
      CONTINUE;
    END IF;

    IF EXISTS (SELECT 1 FROM public.deals d
               WHERE d.contact_id = v_row.contact_id AND d.status IN ('won', 'lost')
                 AND d.closed_at > v_row.created_at)
       AND NOT EXISTS (SELECT 1 FROM public.deals d
                       WHERE d.contact_id = v_row.contact_id
                         AND COALESCE(d.status, 'open') NOT IN ('won', 'lost')) THEN
      UPDATE public.follow_ups SET status = 'cancelled', reason = 'deal_closed', updated_at = NOW()
      WHERE id = v_row.id;
      CONTINUE;
    END IF;

    SELECT c.last_inbound_at INTO v_last_inbound
    FROM public.conversations c WHERE c.id = v_row.conversation_id;
    IF v_last_inbound IS NOT NULL
       AND public.stop_follow_ups_on_reply(v_row.contact_id, v_last_inbound) > 0 THEN
      CONTINUE;
    END IF;

    -- After a long outage a late message would only confuse the lead.
    IF v_row.due_at < NOW() - INTERVAL '12 hours' THEN
      UPDATE public.follow_ups SET status = 'failed', reason = 'overdue', updated_at = NOW()
      WHERE id = v_row.id;
      CONTINUE;
    END IF;

    UPDATE public.follow_ups
    SET status = 'sending', claimed_at = NOW(), reason = NULL, updated_at = NOW()
    WHERE id = v_row.id
    RETURNING * INTO v_row;
    RETURN NEXT v_row;
  END LOOP;
END;
$$;

-- Reminds the assigned salesperson, or the owner and admins when nobody is
-- assigned, once a follow-up needs a person.
CREATE OR REPLACE FUNCTION public.remind_due_follow_ups()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  WITH due AS (
    UPDATE public.follow_ups f
    SET reminded_at = NOW()
    FROM public.follow_up_settings s
    WHERE s.account_id = f.account_id AND s.is_enabled
      AND f.reminded_at IS NULL
      AND f.due_at <= NOW()
      AND (f.status IN ('suggested', 'failed') OR (f.status = 'sent' AND f.kind = 'callback'))
    RETURNING f.*
  ), recipients AS (
    SELECT d.id, d.account_id, d.contact_id, d.conversation_id, d.topic, p.user_id
    FROM due d
    JOIN public.conversations c ON c.id = d.conversation_id
    JOIN public.profiles p ON p.account_id = d.account_id
      AND (p.user_id = c.assigned_agent_id
           OR (p.account_role IN ('owner', 'admin') AND NOT EXISTS (
             SELECT 1 FROM public.profiles a
             WHERE a.account_id = d.account_id AND a.user_id = c.assigned_agent_id)))
  )
  INSERT INTO public.notifications (account_id, user_id, type, conversation_id, contact_id, title, body)
  SELECT r.account_id, r.user_id, 'follow_up_due', r.conversation_id, r.contact_id,
         'Follow-up due', NULLIF(r.topic, '')
  FROM recipients r;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- Numbers for the owner's report: leads waiting over an hour for a reply,
-- promises past their time that still need a person, and the open deal value
-- of those contacts, per currency.
CREATE OR REPLACE FUNCTION public.follow_up_stats(p_account UUID)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH waiting AS (
    SELECT c.contact_id FROM public.conversations c
    WHERE c.account_id = p_account
      AND c.status <> 'closed'
      AND c.last_inbound_at < NOW() - INTERVAL '1 hour'
      AND (c.last_reply_at IS NULL OR c.last_reply_at < c.last_inbound_at)
  ), missed AS (
    SELECT f.contact_id FROM public.follow_ups f
    WHERE f.account_id = p_account AND f.status IN ('suggested', 'failed') AND f.due_at < NOW()
  ), at_risk AS (
    SELECT COALESCE(NULLIF(d.currency, ''), 'USD') AS currency, SUM(d.value) AS total
    FROM public.deals d
    WHERE d.account_id = p_account
      AND COALESCE(d.status, 'open') NOT IN ('won', 'lost')
      AND d.contact_id IN (SELECT contact_id FROM waiting UNION SELECT contact_id FROM missed)
    GROUP BY 1
    HAVING SUM(d.value) > 0
  )
  SELECT jsonb_build_object(
    'waiting', (SELECT COUNT(DISTINCT contact_id) FROM waiting),
    'missed', (SELECT COUNT(*) FROM missed),
    'atRisk', COALESCE((SELECT jsonb_agg(jsonb_build_object('currency', currency, 'value', total)
                                         ORDER BY total DESC) FROM at_risk), '[]'::jsonb)
  );
$$;

DO $$
DECLARE
  v_fn TEXT;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'create_follow_up(uuid, uuid, uuid, text, text, text, text, text, timestamptz, text, uuid)',
    'stop_follow_ups_on_reply(uuid, timestamptz)',
    'claim_due_follow_ups(integer)',
    'remind_due_follow_ups()',
    'follow_up_stats(uuid)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO postgres', v_fn);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', v_fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', v_fn);
  END LOOP;
END;
$$;

-- Joining another account deletes the old one, so the check for existing data
-- must know the new tables. Otherwise unchanged from 047.
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM follow_up_settings WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM follow_ups WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM follow_up_opt_outs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM follow_up_reports WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;
