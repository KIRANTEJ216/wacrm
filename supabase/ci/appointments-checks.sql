BEGIN;

UPDATE public.signup_settings SET invite_only = FALSE;

INSERT INTO auth.users (id, email) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'owner-a@ci.test'),
  ('b0000000-0000-4000-8000-000000000002', 'owner-b@ci.test');

DO $$
DECLARE
  v_user UUID := 'a0000000-0000-4000-8000-000000000001';
  v_account UUID;
  v_other UUID;
  v_contacts UUID[];
  v_service UUID;
  v_day TIMESTAMPTZ := date_trunc('day', NOW()) + INTERVAL '3 days';
  v_r JSONB;
  v_first UUID;
  v_n INTEGER;
BEGIN
  SELECT account_id INTO v_account FROM profiles WHERE user_id = v_user;
  SELECT account_id INTO v_other FROM profiles WHERE email = 'owner-b@ci.test';
  WITH c AS (
    INSERT INTO contacts (user_id, account_id, phone)
    SELECT v_user, v_account, '1555000' || n FROM generate_series(1, 3) n RETURNING id
  ) SELECT array_agg(id) INTO v_contacts FROM c;
  INSERT INTO appointment_settings (account_id) VALUES (v_account);
  INSERT INTO appointment_services (account_id, name, duration_minutes) VALUES (v_account, 'Haircut', 60)
  RETURNING id INTO v_service;

  v_r := book_appointment(v_account, v_contacts[1], NULL, v_service, v_day, 'chat', NULL, NULL, NULL);
  IF v_r->>'result' <> 'booked' THEN RAISE EXCEPTION 'not booked: %', v_r; END IF;
  v_first := (v_r->>'id')::UUID;
  IF (SELECT next_reminder_at FROM appointments WHERE id = v_first) <> v_day - INTERVAL '24 hours' THEN
    RAISE EXCEPTION 'wrong first reminder';
  END IF;
  -- The same tap twice is one booking; someone else can't have the time.
  v_r := book_appointment(v_account, v_contacts[1], NULL, v_service, v_day, 'chat', NULL, NULL, NULL);
  IF v_r->>'id' <> v_first::TEXT THEN RAISE EXCEPTION 'booked twice: %', v_r; END IF;
  v_r := book_appointment(v_account, v_contacts[2], NULL, v_service, v_day + INTERVAL '30 minutes', 'chat', NULL, NULL, NULL);
  IF v_r->>'result' <> 'taken' THEN RAISE EXCEPTION 'overlap allowed: %', v_r; END IF;
  -- A time that starts when the other ends is free.
  v_r := book_appointment(v_account, v_contacts[2], NULL, v_service, v_day + INTERVAL '60 minutes', 'chat', NULL, NULL, NULL);
  IF v_r->>'result' <> 'booked' THEN RAISE EXCEPTION 'back to back refused: %', v_r; END IF;

  -- Moving frees the old time, keeps the customer's own place out of the count,
  -- and never moves somebody else's booking.
  v_r := book_appointment(v_account, v_contacts[3], NULL, v_service, v_day + INTERVAL '5 hours', 'chat', NULL, NULL, v_first);
  IF v_r->>'result' <> 'gone' THEN RAISE EXCEPTION 'moved a stranger''s booking: %', v_r; END IF;
  v_r := book_appointment(v_account, v_contacts[1], NULL, v_service, v_day - INTERVAL '30 minutes', 'chat', NULL, NULL, v_first);
  IF v_r->>'result' <> 'booked' THEN RAISE EXCEPTION 'move refused: %', v_r; END IF;
  IF (SELECT status FROM appointments WHERE id = v_first) <> 'cancelled' THEN RAISE EXCEPTION 'old booking kept'; END IF;

  -- Three bookings from the chat at most; staff may add more.
  PERFORM book_appointment(v_account, v_contacts[3], NULL, v_service, v_day + make_interval(hours => h), 'chat', NULL, NULL, NULL)
  FROM generate_series(5, 7) h;
  v_r := book_appointment(v_account, v_contacts[3], NULL, v_service, v_day + INTERVAL '9 hours', 'chat', NULL, NULL, NULL);
  IF v_r->>'result' <> 'limit' THEN RAISE EXCEPTION 'no limit: %', v_r; END IF;
  v_r := book_appointment(v_account, v_contacts[3], NULL, v_service, v_day + INTERVAL '9 hours', 'staff', v_user, NULL, NULL);
  IF v_r->>'result' <> 'booked' THEN RAISE EXCEPTION 'staff were limited: %', v_r; END IF;
  -- Another account can't use this service.
  v_r := book_appointment(v_other, v_contacts[1], NULL, v_service, v_day, 'chat', NULL, NULL, NULL);
  IF v_r->>'result' <> 'gone' THEN RAISE EXCEPTION 'service of another account: %', v_r; END IF;

  -- Reminders: one each, none for cancelled, past or STOP.
  DELETE FROM appointments WHERE account_id = v_account;
  INSERT INTO follow_up_opt_outs (account_id, contact_id) VALUES (v_account, v_contacts[2]);
  INSERT INTO appointments (account_id, contact_id, service_name, starts_at, ends_at, source, status, next_reminder_at)
  SELECT v_account, c, n, s, s + INTERVAL '1 hour', 'staff', st, NOW() - INTERVAL '1 minute'
  FROM (VALUES
    (v_contacts[1], 'due', NOW() + INTERVAL '23 hours', 'booked'),
    (v_contacts[1], 'past', NOW() - INTERVAL '10 minutes', 'booked'),
    (v_contacts[1], 'cancelled', NOW() + INTERVAL '23 hours', 'cancelled'),
    (v_contacts[2], 'stopped', NOW() + INTERVAL '23 hours', 'booked')) AS v(c, n, s, st);
  SELECT count(*) INTO v_n FROM claim_appointment_reminders() WHERE service_name = 'due'
    AND next_reminder_at = starts_at - INTERVAL '2 hours';
  IF v_n <> 1 THEN RAISE EXCEPTION 'expected one reminder, then one 2 hours before'; END IF;
  SELECT count(*) INTO v_n FROM claim_appointment_reminders();
  IF v_n <> 0 THEN RAISE EXCEPTION 'extra reminders: %', v_n; END IF;
END;
$$;

DO $$
DECLARE
  v_n INTEGER;
BEGIN
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}', TRUE);
  SELECT (SELECT count(*) FROM appointments) + (SELECT count(*) FROM appointment_services) INTO v_n;
  IF v_n <> 0 THEN RAISE EXCEPTION 'another account can read appointments'; END IF;
  PERFORM set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', TRUE);
  SELECT count(*) INTO v_n FROM appointments;
  IF v_n = 0 THEN RAISE EXCEPTION 'a member cannot read appointments'; END IF;
  BEGIN
    DELETE FROM appointments;
    RAISE EXCEPTION 'a member can delete appointments directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
END;
$$;

ROLLBACK;
