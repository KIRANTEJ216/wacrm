# Account security

## Who can sign up

Migration 092 makes sign-up invite-only. The database enforces it, so it
also covers requests that skip the sign-up page. These people can still
create an account:

- anyone with a valid invitation link (**Settings → Team members**);
- anyone whose email is on the allowed list below;
- the first person on a new installation.

To let a new client open an account of their own, run this in the
Supabase SQL editor, with the email in lower case:

```sql
INSERT INTO signup_allowed_emails (email) VALUES ('owner@client.com');
```

Keep **Confirm email** on in Supabase (Authentication → Sign In /
Providers → Email). Without it, anyone who guesses an allowed email could
sign up with it.

To open sign-up to everyone, or close it again:

```sql
UPDATE signup_settings SET invite_only = FALSE; -- TRUE closes it
```

Users added from the Supabase dashboard follow the same rule, so put their
email on the allowed list first.

## Passwords

The app asks for at least 10 characters. Set the same minimum in Supabase
(Authentication → Sign In / Providers → Email), because Supabase has the
final say. If you turn on its leaked-password check too, common passwords
are refused.

## CAPTCHA

Supabase limits sign-in attempts per address. A CAPTCHA also stops
password guessing spread over many addresses.

1. Create a Turnstile widget for your domain in the Cloudflare dashboard.
2. Set `NEXT_PUBLIC_TURNSTILE_SITE_KEY` to its **site key**, then rebuild
   and deploy the app.
3. In Supabase, open Authentication → Attack Protection, turn on CAPTCHA
   protection, choose Turnstile and paste the **secret key**.

Keep this order: once Supabase asks for a CAPTCHA, nobody can sign in
through an app that doesn't send one. The secret key belongs only in
Supabase.

## Repeated bad requests

The public API and the WhatsApp webhook's verification step pause an address
for up to a minute after 30 refused requests. This needs
`TRUSTED_CLIENT_IP_HEADER` (see [docker.md](docker.md)). Valid requests are
not counted.

WhatsApp deliveries and lead links are left out on purpose. Meta, IndiaMART
and JustDial send every customer's traffic from shared addresses, so blocking
one could lose real messages or leads.

Limits are kept in the app's memory, so each server counts on its own. If
you run several, use a shared store such as Redis instead.
