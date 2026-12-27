-- ============================================================
-- 091_lead_sources.sql
--
-- Leads that IndiaMART and JustDial send to a private link, and the
-- "take turns" assignment used by them and by Automations.
-- Every write goes through the server (service role).
-- ============================================================

-- Who was picked last, per automation or lead source.
CREATE TABLE IF NOT EXISTS public.assignment_rotations (
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  rotation_key TEXT NOT NULL,
  last_user_id UUID,
  PRIMARY KEY (account_id, rotation_key)
);

CREATE TABLE IF NOT EXISTS public.lead_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('indiamart', 'justdial')),
  -- The secret part of the link. Members can't read this table.
  token TEXT NOT NULL UNIQUE,
  -- Off until someone switches it on: this messages real buyers.
  auto_reply BOOLEAN NOT NULL DEFAULT FALSE,
  template_name TEXT,
  template_language TEXT,
  -- IndiaMART lead types that get the reply. JustDial has no known types.
  reply_types TEXT[] NOT NULL DEFAULT ARRAY['W', 'B', 'P', 'WA'],
  assign_user_ids UUID[] NOT NULL DEFAULT '{}',
  pipeline_id UUID REFERENCES public.pipelines(id) ON DELETE SET NULL,
  stage_id UUID REFERENCES public.pipeline_stages(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, kind),
  UNIQUE (id, account_id)
);

CREATE TABLE IF NOT EXISTS public.leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  source_id UUID NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('indiamart', 'justdial')),
  -- The site's own lead number; the same lead sent twice is stored once.
  external_id TEXT NOT NULL,
  lead_type TEXT,
  name TEXT,
  phone TEXT,
  email TEXT,
  company TEXT,
  city TEXT,
  product TEXT,
  message TEXT,
  do_not_disturb BOOLEAN NOT NULL DEFAULT FALSE,
  is_test BOOLEAN NOT NULL DEFAULT FALSE,
  enquired_at TIMESTAMPTZ NOT NULL,
  -- Exactly what the site sent, for checking an unexpected format.
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  contact_id UUID,
  conversation_id UUID,
  -- received: saved. processing: claimed. needs_person: could not finish.
  status TEXT NOT NULL DEFAULT 'received'
    CHECK (status IN ('received', 'processing', 'done', 'needs_person', 'handled')),
  reason TEXT,
  reply_status TEXT CHECK (reply_status IN ('sending', 'sent', 'skipped', 'failed')),
  reply_reason TEXT,
  error TEXT,
  claimed_at TIMESTAMPTZ,
  replied_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (source_id, external_id),
  FOREIGN KEY (source_id, account_id)
    REFERENCES public.lead_sources(id, account_id) ON DELETE CASCADE,
  FOREIGN KEY (contact_id, account_id)
    REFERENCES public.contacts(id, account_id) ON DELETE SET NULL (contact_id),
  FOREIGN KEY (conversation_id, account_id)
    REFERENCES public.conversations(id, account_id) ON DELETE SET NULL (conversation_id)
);

CREATE INDEX IF NOT EXISTS idx_leads_account_created ON public.leads(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leads_contact ON public.leads(contact_id);
CREATE INDEX IF NOT EXISTS idx_leads_unfinished
  ON public.leads(created_at) WHERE status IN ('received', 'processing');

ALTER TABLE public.assignment_rotations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.assignment_rotations, public.lead_sources, public.leads
  FROM anon, authenticated;
GRANT ALL ON TABLE public.assignment_rotations, public.lead_sources, public.leads TO service_role;

DROP POLICY IF EXISTS leads_select ON public.leads;
CREATE POLICY leads_select ON public.leads FOR SELECT
  USING (public.is_account_member(account_id));
GRANT SELECT ON TABLE public.leads TO authenticated;

-- The next teammate in turn. Only people who can answer chats count, so
-- viewers and people who left are passed over. NULL when nobody is left.
CREATE OR REPLACE FUNCTION public.next_in_rotation(
  p_account UUID, p_key TEXT, p_candidates UUID[] DEFAULT NULL
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_last UUID;
  v_next UUID;
BEGIN
  INSERT INTO public.assignment_rotations (account_id, rotation_key)
  VALUES (p_account, p_key) ON CONFLICT DO NOTHING;
  -- The row lock makes two leads arriving together take different people.
  SELECT last_user_id INTO v_last FROM public.assignment_rotations
  WHERE account_id = p_account AND rotation_key = p_key
  FOR UPDATE;

  SELECT p.user_id INTO v_next FROM public.profiles p
  WHERE p.account_id = p_account
    AND p.account_role <> 'viewer'
    AND (p_candidates IS NULL OR p.user_id = ANY (p_candidates))
  ORDER BY (v_last IS NOT NULL AND p.user_id <= v_last), p.user_id
  LIMIT 1;

  IF v_next IS NOT NULL THEN
    UPDATE public.assignment_rotations SET last_user_id = v_next
    WHERE account_id = p_account AND rotation_key = p_key;
  END IF;
  RETURN v_next;
END;
$$;

-- Claims the one automatic reply for a lead. Returns NULL when it may be
-- sent, otherwise why not. Locking the contact means two enquiries from
-- the same buyer can't both be greeted.
CREATE OR REPLACE FUNCTION public.claim_lead_reply(p_lead UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lead public.leads;
BEGIN
  SELECT * INTO v_lead FROM public.leads WHERE id = p_lead;
  PERFORM 1 FROM public.contacts WHERE id = v_lead.contact_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'no_contact'; END IF;
  -- Read again under the lock.
  SELECT * INTO v_lead FROM public.leads WHERE id = p_lead;
  IF v_lead.reply_status IS NOT NULL THEN RETURN 'interrupted'; END IF;

  IF EXISTS (SELECT 1 FROM public.follow_up_opt_outs
             WHERE account_id = v_lead.account_id AND contact_id = v_lead.contact_id) THEN
    RETURN 'opted_out';
  END IF;
  IF NOT v_lead.is_test THEN
    IF EXISTS (SELECT 1 FROM public.leads
               WHERE contact_id = v_lead.contact_id AND id <> p_lead
                 AND reply_status IN ('sending', 'sent')
                 AND updated_at > NOW() - INTERVAL '7 days') THEN
      RETURN 'recent_reply';
    END IF;
    IF EXISTS (SELECT 1 FROM public.messages
               WHERE conversation_id = v_lead.conversation_id
                 AND created_at > NOW() - INTERVAL '24 hours') THEN
      RETURN 'in_conversation';
    END IF;
  END IF;

  UPDATE public.leads SET reply_status = 'sending', updated_at = NOW() WHERE id = p_lead;
  RETURN NULL;
END;
$$;

DO $$
DECLARE
  v_fn TEXT;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['next_in_rotation(uuid, text, uuid[])', 'claim_lead_reply(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO postgres', v_fn);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', v_fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', v_fn);
  END LOOP;
END;
$$;

-- Same function as 090, plus the three tables above.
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
    UNION ALL SELECT 1 FROM catalog_settings WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM catalog_categories WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM catalog_items WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM assignment_rotations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM lead_sources WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM leads WHERE account_id = v_old_account_id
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
