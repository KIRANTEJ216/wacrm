-- ============================================================
-- 093_scheduled_broadcasts.sql
--
-- Broadcasts that go out at a chosen date and time. The recipients
-- and their values are fixed when the broadcast is scheduled, and
-- GET /api/follow-ups/cron sends it.
-- ============================================================

-- The header image, video or file chosen for this broadcast. Until now it
-- lived only in the browser tab that was sending, so nothing else could
-- finish the job with the right picture.
ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS header_media_url TEXT;

CREATE INDEX IF NOT EXISTS idx_broadcasts_scheduled
  ON public.broadcasts(scheduled_at)
  WHERE scheduled_at IS NOT NULL AND status IN ('scheduled', 'sending');
