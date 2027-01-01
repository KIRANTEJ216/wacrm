-- ============================================================
-- 095_appointments.sql
--
-- Customers pick a service, a day and a time in the chat; staff can book
-- for them too. Members read through RLS; every write goes through the
-- server (service role).
-- ============================================================

CREATE TABLE IF NOT EXISTS public.appointment_settings (
  account_id UUID PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  -- Customers can book in the chat. Staff can always book.
  is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  -- {"1": [["09:00", "13:00"], ["14:00", "18:00"]]}; 0 is Sunday.
  hours JSONB NOT NULL DEFAULT '{}'::jsonb,
  closed_dates DATE[] NOT NULL DEFAULT '{}',
  -- A slot starts every so many minutes.
  slot_minutes INTEGER NOT NULL DEFAULT 30 CHECK (slot_minutes BETWEEN 5 AND 480),
  -- How many customers fit at the same time.
  slot_capacity INTEGER NOT NULL DEFAULT 1 CHECK (slot_capacity BETWEEN 1 AND 100),
  min_notice_minutes INTEGER NOT NULL DEFAULT 60 CHECK (min_notice_minutes >= 0),
  days_ahead INTEGER NOT NULL DEFAULT 14 CHECK (days_ahead BETWEEN 1 AND 90),
  keywords TEXT[] NOT NULL DEFAULT '{}',
  intro_message TEXT,
  reminders_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  -- Hours before the appointment.
  reminder_hours INTEGER[] NOT NULL DEFAULT ARRAY[24, 2],
  -- Used when the 24-hour window is closed.
  template_name TEXT,
  template_language TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.appointment_services (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes BETWEEN 5 AND 480),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_appointment_services_account
  ON public.appointment_services(account_id, position);

CREATE TABLE IF NOT EXISTS public.appointments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id UUID,
  conversation_id UUID,
  service_id UUID REFERENCES public.appointment_services(id) ON DELETE SET NULL,
  -- As it was when booked.
  service_name TEXT NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL CHECK (ends_at > starts_at),
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'completed', 'cancelled', 'no_show')),
  source TEXT NOT NULL CHECK (source IN ('chat', 'staff')),
  notes TEXT,
  next_reminder_at TIMESTAMPTZ,
  last_error TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (contact_id, account_id)
    REFERENCES public.contacts(id, account_id) ON DELETE SET NULL (contact_id),
  FOREIGN KEY (conversation_id, account_id)
    REFERENCES public.conversations(id, account_id) ON DELETE SET NULL (conversation_id)
);

CREATE INDEX IF NOT EXISTS idx_appointments_account ON public.appointments(account_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_appointments_contact ON public.appointments(contact_id);
CREATE INDEX IF NOT EXISTS idx_appointments_service ON public.appointments(service_id);
CREATE INDEX IF NOT EXISTS idx_appointments_reminder
  ON public.appointments(next_reminder_at) WHERE status = 'booked';

DO $$
DECLARE
  v_table TEXT;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['appointment_settings', 'appointment_services', 'appointments'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', v_table);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', v_table);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', v_table);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_table || '_select', v_table);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT USING (public.is_account_member(account_id))',
      v_table || '_select', v_table);
  END LOOP;
END;
$$;

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'follow_up_due', 'payment_received',
                  'appointment_booked', 'appointment_cancelled'));

-- The next reminder still ahead of us, or NULL.
CREATE OR REPLACE FUNCTION public.next_appointment_reminder(p_account UUID, p_starts_at TIMESTAMPTZ)
RETURNS TIMESTAMPTZ
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT min(p_starts_at - make_interval(hours => h))
  FROM public.appointment_settings s, unnest(s.reminder_hours) AS h
  WHERE s.account_id = p_account AND p_starts_at - make_interval(hours => h) > NOW();
$$;

-- Books one slot. Returns {"result": "booked" | "taken" | "limit" | "gone", "id"}.
-- The lock makes two customers tapping the same last slot take turns.
-- p_replaces is the booking being moved: it is cancelled in the same step.
CREATE OR REPLACE FUNCTION public.book_appointment(
  p_account UUID, p_contact UUID, p_conversation UUID, p_service UUID, p_starts_at TIMESTAMPTZ,
  p_source TEXT, p_user UUID, p_notes TEXT, p_replaces UUID
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_service public.appointment_services;
  v_ends TIMESTAMPTZ;
  v_capacity INTEGER;
  v_id UUID;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('appointments:' || p_account::TEXT, 0));

  SELECT * INTO v_service FROM public.appointment_services
  WHERE id = p_service AND account_id = p_account AND is_active;
  IF NOT FOUND THEN RETURN jsonb_build_object('result', 'gone'); END IF;
  v_ends := p_starts_at + make_interval(mins => v_service.duration_minutes);

  -- The same tap delivered twice is the same booking.
  SELECT id INTO v_id FROM public.appointments
  WHERE account_id = p_account AND contact_id = p_contact AND starts_at = p_starts_at
    AND service_id = p_service AND status = 'booked';
  IF FOUND THEN RETURN jsonb_build_object('result', 'booked', 'id', v_id, 'repeat', TRUE); END IF;

  IF p_replaces IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.appointments
    WHERE id = p_replaces AND account_id = p_account AND contact_id = p_contact AND status = 'booked'
  ) THEN RETURN jsonb_build_object('result', 'gone'); END IF;

  v_capacity := COALESCE((SELECT slot_capacity FROM public.appointment_settings WHERE account_id = p_account), 1);
  IF v_capacity <= (
    SELECT count(*) FROM public.appointments
    WHERE account_id = p_account AND status = 'booked' AND id IS DISTINCT FROM p_replaces
      AND starts_at < v_ends AND ends_at > p_starts_at
  ) THEN RETURN jsonb_build_object('result', 'taken'); END IF;

  -- One customer can't fill the calendar from the chat.
  IF p_source = 'chat' AND 3 <= (
    SELECT count(*) FROM public.appointments
    WHERE account_id = p_account AND contact_id = p_contact AND status = 'booked'
      AND starts_at > NOW() AND id IS DISTINCT FROM p_replaces
  ) THEN RETURN jsonb_build_object('result', 'limit'); END IF;

  UPDATE public.appointments SET status = 'cancelled', next_reminder_at = NULL, updated_at = NOW()
  WHERE id = p_replaces;
  INSERT INTO public.appointments (
    account_id, contact_id, conversation_id, service_id, service_name, starts_at, ends_at,
    source, notes, next_reminder_at, created_by
  ) VALUES (
    p_account, p_contact, p_conversation, p_service, v_service.name, p_starts_at, v_ends,
    p_source, p_notes, public.next_appointment_reminder(p_account, p_starts_at), p_user
  ) RETURNING id INTO v_id;
  RETURN jsonb_build_object('result', 'booked', 'id', v_id);
END;
$$;

-- Hands out the reminders that are due and books the next one first, so a
-- crash can skip a reminder but never send it twice.
CREATE OR REPLACE FUNCTION public.claim_appointment_reminders(p_limit INTEGER DEFAULT 20)
RETURNS SETOF public.appointments
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH due AS (
    SELECT a.id FROM public.appointments a
    JOIN public.appointment_settings s ON s.account_id = a.account_id AND s.reminders_enabled
    WHERE a.status = 'booked' AND a.next_reminder_at <= NOW() AND a.starts_at > NOW()
      AND a.contact_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.follow_up_opt_outs o
        WHERE o.account_id = a.account_id AND o.contact_id = a.contact_id)
    ORDER BY a.next_reminder_at
    LIMIT p_limit
    FOR UPDATE OF a SKIP LOCKED
  )
  UPDATE public.appointments a
  SET next_reminder_at = public.next_appointment_reminder(a.account_id, a.starts_at), updated_at = NOW()
  FROM due WHERE a.id = due.id
  RETURNING a.*;
$$;

-- New reminder times also count for bookings that already exist.
CREATE OR REPLACE FUNCTION public.reschedule_appointment_reminders(p_account UUID)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.appointments
  SET next_reminder_at = public.next_appointment_reminder(account_id, starts_at)
  WHERE account_id = p_account AND status = 'booked' AND starts_at > NOW();
$$;

DO $$
DECLARE
  v_fn TEXT;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'next_appointment_reminder(uuid, timestamptz)',
    'book_appointment(uuid, uuid, uuid, uuid, timestamptz, text, uuid, text, uuid)',
    'claim_appointment_reminders(integer)',
    'reschedule_appointment_reminders(uuid)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO postgres', v_fn);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', v_fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', v_fn);
  END LOOP;
END;
$$;

-- Same function as in 091, plus the tables from 094 and this file.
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
    UNION ALL SELECT 1 FROM billing_settings WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM payment_gateways WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM billing_counters WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM billing_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM payment_requests WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM appointment_settings WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM appointment_services WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM appointments WHERE account_id = v_old_account_id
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
