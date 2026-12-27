BEGIN;

UPDATE public.signup_settings SET invite_only = FALSE;

INSERT INTO auth.users (id, email) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'owner-a@ci.test'),
  ('a0000000-0000-4000-8000-000000000002', 'agent-a@ci.test'),
  ('a0000000-0000-4000-8000-000000000003', 'viewer-a@ci.test'),
  ('b0000000-0000-4000-8000-000000000004', 'owner-b@ci.test');

DO $$
DECLARE
  v_owner UUID := 'a0000000-0000-4000-8000-000000000001';
  v_agent UUID := 'a0000000-0000-4000-8000-000000000002';
  v_viewer UUID := 'a0000000-0000-4000-8000-000000000003';
  v_other UUID := 'b0000000-0000-4000-8000-000000000004';
  v_account UUID;
  v_contact UUID;
  v_conversation UUID;
  v_source UUID;
  v_lead1 UUID;
  v_lead2 UUID;
  v_got UUID[];
BEGIN
  SELECT account_id INTO v_account FROM profiles WHERE user_id = v_owner;
  UPDATE profiles SET account_id = v_account, account_role = 'agent' WHERE user_id = v_agent;
  UPDATE profiles SET account_id = v_account, account_role = 'viewer' WHERE user_id = v_viewer;

  v_got := ARRAY[next_in_rotation(v_account, 'k'), next_in_rotation(v_account, 'k'), next_in_rotation(v_account, 'k')];
  IF v_got <> ARRAY[v_owner, v_agent, v_owner] THEN
    RAISE EXCEPTION 'the rotation does not take turns: %', v_got;
  END IF;
  IF next_in_rotation(v_account, 'k2', ARRAY[v_viewer, v_other]) IS NOT NULL THEN
    RAISE EXCEPTION 'a viewer or an outsider was given a lead';
  END IF;

  INSERT INTO contacts (user_id, account_id, phone) VALUES (v_owner, v_account, '919876543210')
  RETURNING id INTO v_contact;
  INSERT INTO conversations (user_id, account_id, contact_id) VALUES (v_owner, v_account, v_contact)
  RETURNING id INTO v_conversation;
  INSERT INTO lead_sources (account_id, kind, token) VALUES (v_account, 'indiamart', 'ci-token')
  RETURNING id INTO v_source;
  INSERT INTO leads (account_id, source_id, kind, external_id, enquired_at, contact_id, conversation_id)
  VALUES (v_account, v_source, 'indiamart', '1', NOW(), v_contact, v_conversation) RETURNING id INTO v_lead1;
  INSERT INTO leads (account_id, source_id, kind, external_id, enquired_at, contact_id, conversation_id)
  VALUES (v_account, v_source, 'indiamart', '2', NOW(), v_contact, v_conversation) RETURNING id INTO v_lead2;

  IF claim_lead_reply(v_lead1) IS NOT NULL THEN RAISE EXCEPTION 'the first reply was refused'; END IF;
  IF claim_lead_reply(v_lead1) IS DISTINCT FROM 'interrupted' THEN RAISE EXCEPTION 'a lead was greeted twice'; END IF;
  IF claim_lead_reply(v_lead2) IS DISTINCT FROM 'recent_reply' THEN RAISE EXCEPTION 'a buyer was greeted twice'; END IF;

  UPDATE leads SET reply_status = NULL;
  INSERT INTO follow_up_opt_outs (account_id, contact_id) VALUES (v_account, v_contact);
  IF claim_lead_reply(v_lead1) IS DISTINCT FROM 'opted_out' THEN RAISE EXCEPTION 'an opted-out buyer was greeted'; END IF;

  BEGIN
    INSERT INTO leads (account_id, source_id, kind, external_id, enquired_at)
    VALUES (v_account, v_source, 'indiamart', '1', NOW());
    RAISE EXCEPTION 'the same lead was stored twice';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  -- Deleting a contact keeps the enquiry.
  DELETE FROM contacts WHERE id = v_contact;
  IF (SELECT COUNT(*) FROM leads WHERE contact_id IS NULL AND conversation_id IS NULL) <> 2 THEN
    RAISE EXCEPTION 'deleting a contact lost its enquiries';
  END IF;
END;
$$;

-- Members see their own leads and never the link's secret.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000002","role":"authenticated"}', TRUE);
DO $$
BEGIN
  IF (SELECT COUNT(*) FROM public.leads) <> 2 THEN RAISE EXCEPTION 'a member cannot see their leads'; END IF;
  BEGIN
    PERFORM token FROM public.lead_sources;
    RAISE EXCEPTION 'a member can read the link secret';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000004","role":"authenticated"}', TRUE);
DO $$
BEGIN
  IF (SELECT COUNT(*) FROM public.leads) <> 0 THEN RAISE EXCEPTION 'leads are visible to another account'; END IF;
END;
$$;

ROLLBACK;
