BEGIN;

UPDATE public.signup_settings SET invite_only = FALSE;

INSERT INTO auth.users (id, email) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'owner-a@ci.test'),
  ('b0000000-0000-4000-8000-000000000002', 'owner-b@ci.test');

DO $$
DECLARE
  v_user UUID := 'a0000000-0000-4000-8000-000000000001';
  v_account UUID;
  v_source UUID;
  v_c UUID[];
  v_pipeline UUID;
  v_stage UUID;
  v_got TEXT;
BEGIN
  SELECT account_id INTO v_account FROM profiles WHERE user_id = v_user;
  WITH c AS (
    INSERT INTO contacts (user_id, account_id, phone, referral_source, referral_received_at)
    SELECT v_user, v_account, '1555000' || n,
      CASE WHEN n IN (2, 3) THEN '{"headline":"Diwali offer"}'::jsonb END,
      CASE WHEN n IN (2, 3) THEN NOW() END
    FROM generate_series(1, 5) n RETURNING id, phone
  ) SELECT array_agg(id ORDER BY phone) INTO v_c FROM c;
  INSERT INTO lead_sources (account_id, kind, token) VALUES (v_account, 'indiamart', 'tok-aaaaaaaaaaaaaaaaaaaa')
  RETURNING id INTO v_source;
  -- 1: IndiaMART. 2: IndiaMART first, an ad later. 3: an ad. 4: wrote to us. 5: imported.
  INSERT INTO leads (account_id, source_id, kind, external_id, enquired_at, contact_id, created_at, is_test) VALUES
    (v_account, v_source, 'indiamart', 'l1', NOW(), v_c[1], NOW(), FALSE),
    (v_account, v_source, 'indiamart', 'l2', NOW(), v_c[2], NOW() - INTERVAL '1 day', FALSE),
    (v_account, v_source, 'indiamart', 'l5', NOW(), v_c[5], NOW(), TRUE);
  INSERT INTO conversations (user_id, account_id, contact_id, first_inbound_at) VALUES
    (v_user, v_account, v_c[4], NOW()), (v_user, v_account, v_c[5], NOW() + INTERVAL '2 days');
  INSERT INTO pipelines (user_id, account_id, name) VALUES (v_user, v_account, 'P') RETURNING id INTO v_pipeline;
  INSERT INTO pipeline_stages (pipeline_id, name, position, color) VALUES (v_pipeline, 'S', 0, '#000000') RETURNING id INTO v_stage;
  INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, contact_id, title, value, currency, status) VALUES
    (v_user, v_account, v_pipeline, v_stage, v_c[1], 'a', 100, 'INR', 'won'),
    (v_user, v_account, v_pipeline, v_stage, v_c[1], 'b', 50, 'INR', 'won'),
    (v_user, v_account, v_pipeline, v_stage, v_c[2], 'c', 70, 'INR', 'open'),
    (v_user, v_account, v_pipeline, v_stage, v_c[3], 'd', 30, 'INR', 'lost');
  INSERT INTO payment_requests (account_id, contact_id, amount, description, method, token, status)
  VALUES (v_account, v_c[3], 10, 'x', 'upi', 't1', 'paid');

  PERFORM set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', TRUE);
  SELECT string_agg(concat_ws('/', source, ad, people, customers, won, open), ' ' ORDER BY source) INTO v_got
  FROM lead_source_report(v_account);
  IF v_got <> 'ad/Diwali offer/1/1/{}/{} added/1/0/{}/{} indiamart/2/1/{"INR": 150.00}/{"INR": 70.00} whatsapp/1/0/{}/{}' THEN
    RAISE EXCEPTION 'wrong report: %', v_got;
  END IF;
  IF EXISTS (SELECT 1 FROM lead_source_report(v_account, NOW() + INTERVAL '1 day')) THEN
    RAISE EXCEPTION 'the start date is ignored';
  END IF;

  PERFORM set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}', TRUE);
  BEGIN
    PERFORM lead_source_report(v_account);
    RAISE EXCEPTION 'another account can read the report';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;

ROLLBACK;
