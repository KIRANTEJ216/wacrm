-- ============================================================
-- 096_lead_source_report.sql
--
-- Which source brings customers. Every contact counts once, under the first
-- source we know of:
--   indiamart, justdial  the first lead from that site
--   ad                   the first click on a Facebook or Instagram ad
--   whatsapp             wrote to us without an ad
--   added                imported or typed in by the team
-- A customer is a contact with a won deal or a payment received.
-- ============================================================

CREATE INDEX IF NOT EXISTS idx_deals_contact_status ON public.deals(contact_id, status);

CREATE OR REPLACE FUNCTION public.lead_source_report(p_account UUID, p_since TIMESTAMPTZ DEFAULT NULL)
RETURNS TABLE (
  source TEXT,
  -- The ad's headline; NULL for every other source.
  ad TEXT,
  people BIGINT,
  customers BIGINT,
  -- Value per currency, such as {"INR": 120000}.
  won JSONB,
  open JSONB
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_account_member(p_account) THEN
    RAISE EXCEPTION 'Not a member of this account' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH first_lead AS (
    SELECT DISTINCT ON (l.contact_id) l.contact_id, l.kind, l.created_at
    FROM public.leads l
    WHERE l.account_id = p_account AND l.contact_id IS NOT NULL AND NOT l.is_test
    ORDER BY l.contact_id, l.created_at
  ),
  person AS (
    SELECT c.id,
      CASE
        WHEN f.created_at IS NOT NULL AND (c.referral_received_at IS NULL OR f.created_at <= c.referral_received_at)
          THEN f.kind
        WHEN c.referral_source IS NOT NULL THEN 'ad'
        -- The contact was made by their own first message, not by the team.
        WHEN EXISTS (
          SELECT 1 FROM public.conversations v
          WHERE v.contact_id = c.id AND v.first_inbound_at <= c.created_at + INTERVAL '5 minutes'
        ) THEN 'whatsapp'
        ELSE 'added'
      END AS src,
      NULLIF(btrim(c.referral_source->>'headline'), '') AS headline
    FROM public.contacts c
    LEFT JOIN first_lead f ON f.contact_id = c.id
    WHERE c.account_id = p_account AND (p_since IS NULL OR c.created_at >= p_since)
  ),
  placed AS (
    SELECT p.id, p.src, CASE WHEN p.src = 'ad' THEN p.headline END AS ad_name,
      EXISTS (SELECT 1 FROM public.deals d WHERE d.contact_id = p.id AND d.status = 'won')
        OR EXISTS (SELECT 1 FROM public.payment_requests r WHERE r.contact_id = p.id AND r.status = 'paid') AS bought
    FROM person p
  ),
  money AS (
    SELECT p.src, p.ad_name, d.status, COALESCE(d.currency, 'USD') AS cur, sum(d.value) AS total
    FROM placed p
    JOIN public.deals d ON d.contact_id = p.id AND d.account_id = p_account AND d.status IN ('won', 'open') AND d.value > 0
    GROUP BY 1, 2, 3, 4
  )
  SELECT g.src, g.ad_name, g.n, g.b,
    COALESCE((SELECT jsonb_object_agg(m.cur, m.total) FROM money m
              WHERE m.src = g.src AND m.ad_name IS NOT DISTINCT FROM g.ad_name AND m.status = 'won'), '{}'::jsonb),
    COALESCE((SELECT jsonb_object_agg(m.cur, m.total) FROM money m
              WHERE m.src = g.src AND m.ad_name IS NOT DISTINCT FROM g.ad_name AND m.status = 'open'), '{}'::jsonb)
  FROM (
    SELECT p.src, p.ad_name, count(*) AS n, count(*) FILTER (WHERE p.bought) AS b
    FROM placed p GROUP BY 1, 2
  ) g
  ORDER BY g.b DESC, g.n DESC;
END;
$$;

ALTER FUNCTION public.lead_source_report(UUID, TIMESTAMPTZ) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.lead_source_report(UUID, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lead_source_report(UUID, TIMESTAMPTZ) TO authenticated, service_role;
