BEGIN;

UPDATE public.signup_settings SET invite_only = FALSE;

INSERT INTO auth.users (id, email) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'owner-a@ci.test'),
  ('b0000000-0000-4000-8000-000000000002', 'owner-b@ci.test');

DO $$
DECLARE
  v_user UUID := 'a0000000-0000-4000-8000-000000000001';
  v_account UUID;
  v_contact UUID;
  v_conversation UUID;
  v_stopped UUID;
  v_doc JSONB;
  v_quote public.billing_documents;
  v_invoice public.billing_documents;
  v_row public.payment_requests;
  v_first UUID;
  v_second UUID;
  v_n INTEGER;
BEGIN
  SELECT account_id INTO v_account FROM profiles WHERE user_id = v_user;
  INSERT INTO contacts (user_id, account_id, phone) VALUES (v_user, v_account, '15550001') RETURNING id INTO v_contact;
  INSERT INTO contacts (user_id, account_id, phone) VALUES (v_user, v_account, '15550002') RETURNING id INTO v_stopped;
  INSERT INTO conversations (user_id, account_id, contact_id) VALUES (v_user, v_account, v_contact)
  RETURNING id INTO v_conversation;
  INSERT INTO follow_up_opt_outs (account_id, contact_id) VALUES (v_account, v_stopped);

  -- Numbers run per kind and per tax year, which starts on 1 April.
  v_doc := jsonb_build_object('kind', 'quotation', 'prefix', 'QT', 'contact_id', v_contact, 'seller', '{}'::jsonb,
    'customer', '{"name":"A"}'::jsonb, 'issue_date', '2027-03-31', 'currency', 'INR', 'tax_mode', 'none',
    'items', '[]'::jsonb, 'subtotal', 100, 'tax_total', 0, 'total', 100);
  v_quote := public.create_billing_document(v_account, v_user, v_doc);
  IF v_quote.number <> 'QT/26-27/0001' THEN RAISE EXCEPTION 'first number: %', v_quote.number; END IF;
  v_invoice := public.create_billing_document(v_account, v_user, v_doc || '{"issue_date":"2027-04-01"}');
  IF v_invoice.number <> 'QT/27-28/0001' THEN RAISE EXCEPTION 'new year: %', v_invoice.number; END IF;
  v_invoice := public.create_billing_document(v_account, v_user, v_doc);
  IF v_invoice.number <> 'QT/26-27/0002' THEN RAISE EXCEPTION 'second number: %', v_invoice.number; END IF;

  -- One live invoice per quotation, and a refused one uses up no number.
  v_doc := v_doc || jsonb_build_object('kind', 'invoice', 'prefix', 'INV', 'source_document_id', v_quote.id);
  v_invoice := public.create_billing_document(v_account, v_user, v_doc);
  SELECT count(*) INTO v_n FROM billing_documents WHERE id = v_quote.id AND status = 'accepted';
  IF v_n <> 1 THEN RAISE EXCEPTION 'the quotation was not accepted'; END IF;
  BEGIN
    PERFORM public.create_billing_document(v_account, v_user, v_doc);
    RAISE EXCEPTION 'a quotation got two invoices';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  SELECT last_number INTO v_n FROM billing_counters WHERE account_id = v_account AND kind = 'invoice';
  IF v_n <> 1 THEN RAISE EXCEPTION 'a refused invoice used a number'; END IF;

  -- Part payments: the invoice is paid only when they add up, and only once each.
  INSERT INTO payment_requests (account_id, contact_id, conversation_id, document_id, amount, description, method, token)
  VALUES (v_account, v_contact, v_conversation, v_invoice.id, 60, 'part 1', 'upi', 'token-1') RETURNING id INTO v_first;
  INSERT INTO payment_requests (account_id, contact_id, conversation_id, document_id, amount, description, method, token, status)
  VALUES (v_account, v_contact, v_conversation, v_invoice.id, 40, 'part 2', 'razorpay', 'token-2', 'cancelled')
  RETURNING id INTO v_second;
  IF NOT public.mark_payment_paid(v_account, v_first, v_user, NULL, NULL) THEN RAISE EXCEPTION 'not marked'; END IF;
  IF public.mark_payment_paid(v_account, v_first, v_user, NULL, NULL) THEN RAISE EXCEPTION 'marked twice'; END IF;
  IF (SELECT status FROM billing_documents WHERE id = v_invoice.id) <> 'open' THEN RAISE EXCEPTION 'paid too early'; END IF;
  -- A person can't revive a cancelled request, but money that arrived counts.
  IF public.mark_payment_paid(v_account, v_second, v_user, NULL, NULL) THEN RAISE EXCEPTION 'revived by hand'; END IF;
  IF NOT public.mark_payment_paid(v_account, v_second, NULL, 'pay_1', NULL) THEN RAISE EXCEPTION 'money ignored'; END IF;
  IF (SELECT status FROM billing_documents WHERE id = v_invoice.id) <> 'paid' THEN RAISE EXCEPTION 'not paid'; END IF;
  SELECT count(*) INTO v_n FROM notifications WHERE account_id = v_account AND type = 'payment_received';
  IF v_n <> 1 THEN RAISE EXCEPTION 'expected one notification, got %', v_n; END IF;
  -- Another account can't touch it.
  IF public.mark_payment_paid((SELECT account_id FROM profiles WHERE email = 'owner-b@ci.test'), v_first, NULL, 'x', NULL)
  THEN RAISE EXCEPTION 'paid from another account'; END IF;

  -- Reminders: days 1, 3 and 7 on the account's clock.
  INSERT INTO billing_settings (account_id) VALUES (v_account);
  IF public.next_payment_reminder(v_account, '2027-01-01 20:00+00', 0) <> '2027-01-03 04:30+00' THEN
    RAISE EXCEPTION 'reminder time: %', public.next_payment_reminder(v_account, '2027-01-01 20:00+00', 0);
  END IF;
  IF public.next_payment_reminder(v_account, NOW(), 3) IS NOT NULL THEN RAISE EXCEPTION 'a fourth reminder'; END IF;
  DELETE FROM payment_requests WHERE account_id = v_account;
  INSERT INTO payment_requests (account_id, contact_id, conversation_id, amount, description, method, token, sent_at, next_reminder_at, status)
  VALUES
    (v_account, v_contact, v_conversation, 1, 'due', 'upi', 't-due', NOW(), NOW() - INTERVAL '1 minute', 'pending'),
    (v_account, v_contact, v_conversation, 1, 'late', 'upi', 't-late', NOW(), NOW() - INTERVAL '7 hours', 'pending'),
    (v_account, v_contact, v_conversation, 1, 'future', 'upi', 't-future', NOW(), NOW() + INTERVAL '1 hour', 'pending'),
    (v_account, v_contact, v_conversation, 1, 'paid', 'upi', 't-paid', NOW(), NOW() - INTERVAL '1 minute', 'paid'),
    (v_account, v_stopped, NULL, 1, 'stopped', 'upi', 't-stop', NOW(), NOW() - INTERVAL '1 minute', 'pending');
  SELECT count(*) INTO v_n FROM public.claim_payment_reminders();
  IF v_n <> 0 THEN RAISE EXCEPTION 'reminders went out while switched off'; END IF;
  UPDATE billing_settings SET reminders_enabled = TRUE WHERE account_id = v_account;
  v_n := 0;
  FOR v_row IN SELECT * FROM public.claim_payment_reminders() LOOP
    v_n := v_n + 1;
    IF v_row.description <> 'due' OR v_row.reminder_count <> 1 OR v_row.next_reminder_at <= NOW() THEN
      RAISE EXCEPTION 'wrong reminder: %', v_row;
    END IF;
  END LOOP;
  IF v_n <> 1 THEN RAISE EXCEPTION 'expected one reminder, got %', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.claim_payment_reminders();
  IF v_n <> 0 THEN RAISE EXCEPTION 'the same reminder twice'; END IF;
  IF (SELECT next_reminder_at FROM payment_requests WHERE token = 't-stop') IS NOT NULL THEN
    RAISE EXCEPTION 'STOP was ignored';
  END IF;
END;
$$;

-- What a signed-in member of another account, and of this one, can do.
DO $$
DECLARE
  v_n INTEGER;
  v_table TEXT;
BEGIN
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}', TRUE);
  SELECT (SELECT count(*) FROM billing_documents) + (SELECT count(*) FROM payment_requests) INTO v_n;
  IF v_n <> 0 THEN RAISE EXCEPTION 'another account can read billing rows'; END IF;

  PERFORM set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', TRUE);
  SELECT count(*) INTO v_n FROM payment_requests;
  IF v_n = 0 THEN RAISE EXCEPTION 'a member cannot read payment requests'; END IF;
  FOREACH v_table IN ARRAY ARRAY['payment_gateways', 'billing_counters'] LOOP
    BEGIN
      EXECUTE format('SELECT 1 FROM public.%I', v_table);
      RAISE EXCEPTION 'a member can read %', v_table;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;
  BEGIN
    UPDATE payment_requests SET status = 'paid';
    RAISE EXCEPTION 'a member can write payment requests directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.mark_payment_paid(gen_random_uuid(), gen_random_uuid(), NULL, NULL, NULL);
    RAISE EXCEPTION 'a member can call mark_payment_paid';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
END;
$$;

ROLLBACK;
