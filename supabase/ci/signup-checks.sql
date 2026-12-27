-- Sign-up is invite-only: who gets in, who doesn't, and what is kept.
BEGIN;

DO $$
DECLARE
  v_account UUID;
  v_owner CONSTANT UUID := 'c0000000-0000-4000-8000-000000000092';
  v_refused BOOLEAN;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.accounts) THEN
    IF public.signup_is_invite_only() THEN
      RAISE EXCEPTION 'a new installation does not offer sign-up';
    END IF;
  ELSE
    INSERT INTO public.signup_allowed_emails VALUES ('signup-owner@ci.test');
  END IF;
  INSERT INTO auth.users (id, email) VALUES (v_owner, 'signup-owner@ci.test');
  SELECT account_id INTO STRICT v_account FROM public.profiles WHERE user_id = v_owner;

  IF NOT public.signup_is_invite_only() THEN
    RAISE EXCEPTION 'sign-up is open after the first account';
  END IF;

  INSERT INTO public.account_invitations (account_id, token_hash, role, created_by_user_id, expires_at)
  VALUES
    (v_account, encode(sha256('ci-valid'), 'hex'), 'agent', v_owner, NOW() + INTERVAL '1 day'),
    (v_account, encode(sha256('ci-expired'), 'hex'), 'agent', v_owner, NOW() - INTERVAL '1 day');

  -- No token, a made-up one, an expired one, and a token's stored hash.
  FOR i IN 1..4 LOOP
    v_refused := FALSE;
    BEGIN
      INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (
        gen_random_uuid(), 'signup-stranger@ci.test',
        (ARRAY[
          NULL,
          '{"invite_token": "made-up"}'::JSONB,
          '{"invite_token": "ci-expired"}'::JSONB,
          jsonb_build_object('invite_token', encode(sha256('ci-valid'), 'hex'))
        ])[i]
      );
    EXCEPTION WHEN insufficient_privilege THEN
      v_refused := TRUE;
    END;
    IF NOT v_refused THEN
      RAISE EXCEPTION 'a stranger signed up without a valid invitation (case %)', i;
    END IF;
  END LOOP;

  INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (
    gen_random_uuid(), 'signup-invited@ci.test',
    '{"full_name": "Invited", "invite_token": "ci-valid"}'
  );
  IF (SELECT raw_user_meta_data FROM auth.users WHERE email = 'signup-invited@ci.test')
     IS DISTINCT FROM '{"full_name": "Invited"}'::JSONB THEN
    RAISE EXCEPTION 'the invitation token was stored with the user';
  END IF;

  INSERT INTO public.signup_allowed_emails VALUES ('signup-client@ci.test');
  INSERT INTO auth.users (id, email) VALUES (gen_random_uuid(), 'Signup-Client@ci.test');

  UPDATE public.signup_settings SET invite_only = FALSE;
  INSERT INTO auth.users (id, email) VALUES (gen_random_uuid(), 'signup-open@ci.test');

  IF has_table_privilege('authenticated', 'public.signup_settings', 'SELECT, INSERT, UPDATE, DELETE')
     OR has_table_privilege('anon', 'public.signup_settings', 'SELECT, INSERT, UPDATE, DELETE')
     OR has_table_privilege('authenticated', 'public.signup_allowed_emails', 'SELECT, INSERT, UPDATE, DELETE')
     OR has_table_privilege('anon', 'public.signup_allowed_emails', 'SELECT, INSERT, UPDATE, DELETE') THEN
    RAISE EXCEPTION 'the sign-up rules can be read or changed from the browser';
  END IF;
END
$$;

ROLLBACK;
