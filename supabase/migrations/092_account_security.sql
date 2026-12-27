-- Invite-only sign-up, and API key fingerprints hidden from the browser.

CREATE TABLE IF NOT EXISTS public.signup_settings (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  invite_only BOOLEAN NOT NULL DEFAULT TRUE
);
INSERT INTO public.signup_settings (id) VALUES (TRUE) ON CONFLICT DO NOTHING;

-- People who may open a new account of their own, such as a new client.
CREATE TABLE IF NOT EXISTS public.signup_allowed_emails (
  email TEXT PRIMARY KEY CHECK (email = lower(btrim(email))),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.signup_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.signup_allowed_emails ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.signup_settings, public.signup_allowed_emails FROM anon, authenticated;
GRANT ALL ON TABLE public.signup_settings, public.signup_allowed_emails TO service_role;

-- The sign-up form talks to Supabase directly, so only the database can
-- refuse. A separate trigger, because handle_new_user swallows its errors.
CREATE OR REPLACE FUNCTION public.enforce_invite_only_signup()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_token TEXT := NEW.raw_user_meta_data->>'invite_token';
BEGIN
  -- Never kept: it is a live credential until the invitation is redeemed.
  NEW.raw_user_meta_data := NEW.raw_user_meta_data - 'invite_token';

  IF NOT COALESCE((SELECT invite_only FROM public.signup_settings), TRUE)
     -- The first person on a new installation.
     OR NOT EXISTS (SELECT 1 FROM public.accounts)
     OR EXISTS (SELECT 1 FROM public.signup_allowed_emails
                WHERE email = lower(btrim(NEW.email)))
     OR EXISTS (SELECT 1 FROM public.account_invitations
                WHERE token_hash = encode(sha256(convert_to(v_token, 'UTF8')), 'hex')
                  AND accepted_at IS NULL
                  AND expires_at > NOW()) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'sign-up is by invitation only' USING ERRCODE = '42501';
END;
$$;

ALTER FUNCTION public.enforce_invite_only_signup() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enforce_invite_only_signup() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enforce_invite_only_signup ON auth.users;
CREATE TRIGGER enforce_invite_only_signup
  BEFORE INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.enforce_invite_only_signup();

-- Lets the sign-up page say so before the form is filled in.
CREATE OR REPLACE FUNCTION public.signup_is_invite_only()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((SELECT invite_only FROM public.signup_settings), TRUE)
     AND EXISTS (SELECT 1 FROM public.accounts);
$$;

ALTER FUNCTION public.signup_is_invite_only() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.signup_is_invite_only() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.signup_is_invite_only() TO anon, authenticated, service_role;

-- Every column except key_hash.
REVOKE SELECT ON TABLE public.api_keys FROM anon, authenticated;
GRANT SELECT (
  id, account_id, created_by, name, key_prefix, scopes, last_used_at,
  expires_at, revoked_at, created_at
) ON TABLE public.api_keys TO authenticated;
