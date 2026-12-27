BEGIN;

UPDATE public.signup_settings SET invite_only = FALSE;

INSERT INTO auth.users (id, email) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'owner-a@ci.test'),
  ('b0000000-0000-4000-8000-000000000002', 'owner-b@ci.test');

-- A fresh contact, conversation and scheduled follow-up in account A.
CREATE FUNCTION pg_temp.lead(p_n INTEGER, p_source TEXT, p_due TIMESTAMPTZ, p_created TIMESTAMPTZ)
RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE
  v_user UUID := 'a0000000-0000-4000-8000-000000000001';
  v_account UUID;
  v_contact UUID;
  v_conversation UUID;
  v_id UUID;
BEGIN
  SELECT account_id INTO v_account FROM profiles WHERE user_id = v_user;
  INSERT INTO contacts (user_id, account_id, phone) VALUES (v_user, v_account, '1555000' || p_n)
  RETURNING id INTO v_contact;
  INSERT INTO conversations (user_id, account_id, contact_id) VALUES (v_user, v_account, v_contact)
  RETURNING id INTO v_conversation;
  v_id := public.create_follow_up(v_account, v_contact, v_conversation, p_source, 'payment',
                                  'invoice', NULL, 'Hi', p_due, 'scheduled', NULL);
  UPDATE follow_ups SET created_at = p_created, updated_at = p_created WHERE id = v_id;
  RETURN v_id;
END;
$$;

CREATE FUNCTION pg_temp.expect(p_id UUID, p_status TEXT, p_reason TEXT, p_what TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_got TEXT;
BEGIN
  SELECT status || '/' || COALESCE(reason, '-') INTO v_got FROM follow_ups WHERE id = p_id;
  IF v_got IS DISTINCT FROM p_status || '/' || COALESCE(p_reason, '-') THEN
    RAISE EXCEPTION '%: got %', p_what, v_got;
  END IF;
END;
$$;

DO $$
DECLARE
  v_user UUID := 'a0000000-0000-4000-8000-000000000001';
  v_account UUID;
  v_other UUID;
  v_due TIMESTAMPTZ := NOW() - INTERVAL '5 minutes';
  v_old TIMESTAMPTZ := NOW() - INTERVAL '2 days';
  v_plain UUID;
  v_future UUID;
  v_promise_reply UUID;
  v_grace_reply UUID;
  v_manual_reply UUID;
  v_opted UUID;
  v_won UUID;
  v_late UUID;
  v_stuck UUID;
  v_ids UUID[];
  v_pipeline UUID;
  v_stage UUID;
  v_new UUID;
  v_stats JSONB;
BEGIN
  SELECT account_id INTO v_account FROM profiles WHERE user_id = v_user;
  SELECT account_id INTO v_other FROM profiles WHERE user_id = 'b0000000-0000-4000-8000-000000000002';

  v_plain := pg_temp.lead(1, 'promise', v_due, v_old);
  v_future := pg_temp.lead(2, 'promise', NOW() + INTERVAL '1 day', v_old);
  v_promise_reply := pg_temp.lead(3, 'promise', v_due, v_old);
  v_grace_reply := pg_temp.lead(4, 'promise', v_due, v_old);
  v_manual_reply := pg_temp.lead(5, 'manual', v_due, v_old);
  v_opted := pg_temp.lead(6, 'promise', v_due, v_old);
  v_won := pg_temp.lead(7, 'promise', v_due, v_old);
  v_late := pg_temp.lead(8, 'promise', NOW() - INTERVAL '1 day', v_old);
  v_stuck := pg_temp.lead(9, 'promise', v_due, v_old);

  -- The feature is off: nothing may be handed out.
  SELECT array_agg(id) INTO v_ids FROM public.claim_due_follow_ups(50);
  IF v_ids IS NOT NULL THEN RAISE EXCEPTION 'follow-ups were claimed while the feature is off'; END IF;

  INSERT INTO follow_up_settings (account_id, is_enabled, message_text) VALUES (v_account, TRUE, 'Hi');

  INSERT INTO messages (conversation_id, sender_type, content_text, created_at)
  SELECT conversation_id, 'customer', 'hello', NOW() - INTERVAL '1 day' FROM follow_ups
  WHERE id IN (v_promise_reply, v_manual_reply);
  INSERT INTO messages (conversation_id, sender_type, content_text, created_at)
  SELECT conversation_id, 'customer', 'ok thanks', v_old + INTERVAL '5 minutes' FROM follow_ups
  WHERE id = v_grace_reply;
  INSERT INTO follow_up_opt_outs (account_id, contact_id) SELECT account_id, contact_id FROM follow_ups WHERE id = v_opted;
  INSERT INTO pipelines (user_id, account_id, name) VALUES (v_user, v_account, 'P') RETURNING id INTO v_pipeline;
  INSERT INTO pipeline_stages (pipeline_id, name) VALUES (v_pipeline, 'S') RETURNING id INTO v_stage;
  INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, contact_id, title, value, currency, status)
  SELECT v_user, v_account, v_pipeline, v_stage, contact_id, 'won', 10, 'INR', 'open' FROM follow_ups WHERE id = v_won;
  UPDATE deals SET status = 'won' WHERE title = 'won';
  INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, contact_id, title, value, currency, status)
  SELECT v_user, v_account, v_pipeline, v_stage, contact_id, 'open', 5000, 'INR', 'open' FROM follow_ups WHERE id = v_promise_reply;
  UPDATE follow_ups SET status = 'sending', claimed_at = NOW() - INTERVAL '1 hour' WHERE id = v_stuck;

  SELECT array_agg(id ORDER BY id) INTO v_ids FROM public.claim_due_follow_ups(50);
  IF v_ids IS DISTINCT FROM (SELECT array_agg(x ORDER BY x) FROM unnest(ARRAY[v_plain, v_grace_reply]) x) THEN
    RAISE EXCEPTION 'wrong follow-ups were claimed: %', v_ids;
  END IF;
  PERFORM pg_temp.expect(v_plain, 'sending', NULL, 'a due follow-up is claimed');
  PERFORM pg_temp.expect(v_grace_reply, 'sending', NULL, 'a thank-you right after the promise does not stop it');
  PERFORM pg_temp.expect(v_future, 'scheduled', NULL, 'a future follow-up waits');
  PERFORM pg_temp.expect(v_promise_reply, 'suggested', 'replied', 'a reply hands a promise to a person');
  PERFORM pg_temp.expect(v_manual_reply, 'cancelled', 'replied', 'a reply cancels a manual follow-up');
  PERFORM pg_temp.expect(v_opted, 'cancelled', 'opted_out', 'an opt-out cancels');
  PERFORM pg_temp.expect(v_won, 'cancelled', 'deal_closed', 'a won deal cancels');
  PERFORM pg_temp.expect(v_late, 'failed', 'overdue', 'a long overdue message is not sent');
  PERFORM pg_temp.expect(v_stuck, 'failed', 'interrupted', 'an interrupted send is not repeated');

  IF EXISTS (SELECT 1 FROM public.claim_due_follow_ups(50)) THEN
    RAISE EXCEPTION 'a follow-up was claimed twice';
  END IF;

  v_stats := public.follow_up_stats(v_account);
  IF (v_stats ->> 'missed')::int <> 3 OR (v_stats ->> 'waiting')::int <> 3
     OR v_stats -> 'atRisk' <> '[{"value": 5000.00, "currency": "INR"}]'::jsonb THEN
    RAISE EXCEPTION 'wrong report numbers: %', v_stats;
  END IF;

  IF public.remind_due_follow_ups() <> 3 OR public.remind_due_follow_ups() <> 0 THEN
    RAISE EXCEPTION 'each follow-up needing a person must be reminded exactly once';
  END IF;

  -- A newer promise replaces the open one; opted-out leads get none.
  SELECT public.create_follow_up(account_id, contact_id, conversation_id, 'promise', 'callback', '', NULL,
                                 'Hi', NOW() + INTERVAL '3 days', 'suggested', NULL)
  INTO v_new FROM follow_ups WHERE id = v_future;
  IF v_new IS NULL THEN RAISE EXCEPTION 'a newer promise was not stored'; END IF;
  PERFORM pg_temp.expect(v_future, 'cancelled', 'replaced', 'a newer promise replaces the old one');
  SELECT public.create_follow_up(account_id, contact_id, conversation_id, 'promise', 'callback', '', NULL,
                                 'Hi', NOW() + INTERVAL '3 days', 'suggested', NULL)
  INTO v_new FROM follow_ups WHERE id = v_opted;
  IF v_new IS NOT NULL THEN RAISE EXCEPTION 'an opted-out lead got a follow-up'; END IF;

  -- A follow-up can't point to another account's contact.
  SELECT public.create_follow_up(v_other, contact_id, conversation_id, 'manual', 'other', '', NULL,
                                 'Hi', NOW(), 'scheduled', NULL)
  INTO v_new FROM follow_ups WHERE id = v_plain;
  IF v_new IS NOT NULL THEN RAISE EXCEPTION 'a follow-up crossed accounts'; END IF;
END;
$$;

SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM follow_ups) OR EXISTS (SELECT 1 FROM follow_up_settings)
     OR EXISTS (SELECT 1 FROM follow_up_opt_outs) THEN
    RAISE EXCEPTION 'another account can read the follow-ups';
  END IF;
  BEGIN
    UPDATE follow_ups SET status = 'scheduled';
    RAISE EXCEPTION 'a member changed follow-ups without the server';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.follow_up_stats(gen_random_uuid());
    RAISE EXCEPTION 'a member called a server-only function';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RAISE NOTICE 'follow-up checks passed';
END;
$$;

ROLLBACK;
