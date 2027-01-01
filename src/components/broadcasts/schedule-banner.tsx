'use client';

import { useState } from 'react';
import { format } from 'date-fns';
import { CalendarClock, Loader2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCan } from '@/hooks/use-can';
import { browserTimeZone } from '@/lib/automations/time-of-day';
import { createClient } from '@/lib/supabase/client';
import { parseScheduleTime } from '@/lib/whatsapp/broadcast-schedule-time';
import type { Broadcast } from '@/types';

/** The job runs every minute, so five minutes late means it is not running. */
const OVERDUE_MS = 5 * 60 * 1000;

/** When a scheduled broadcast goes out, and the ways to change that. */
export function ScheduleBanner({
  broadcast,
  recipients,
  onChanged,
}: {
  broadcast: Broadcast;
  recipients: number;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('Broadcasts.detail.schedule');
  const locale = useLocale();
  const canSend = useCan('send-messages');
  const scheduled = broadcast.status === 'scheduled' && !!broadcast.scheduled_at;
  const at = broadcast.scheduled_at ? new Date(broadcast.scheduled_at) : null;
  const [loadedAt] = useState(() => Date.now());
  const overdue = scheduled && loadedAt - at!.getTime() > OVERDUE_MS;
  const [value, setValue] = useState(() =>
    format(Math.max(at?.getTime() ?? 0, loadedAt + 3_600_000), "yyyy-MM-dd'T'HH:mm"),
  );
  const [busy, setBusy] = useState(false);

  async function change(patch: { status: 'scheduled' | 'draft'; scheduled_at: string | null }, done: string) {
    setBusy(true);
    const { data, error } = await createClient()
      .from('broadcasts')
      .update(patch)
      .eq('id', broadcast.id)
      // It may have started while this page was open.
      .in('status', ['draft', 'scheduled'])
      .select('id');
    if (error || !data?.length) toast.error(t('tooLate'));
    else toast.success(done);
    await onChanged();
    setBusy(false);
  }

  function reschedule() {
    const next = parseScheduleTime(value);
    if (next) void change({ status: 'scheduled', scheduled_at: next }, t('saved'));
    else toast.error(t('timeInvalid'));
  }

  return (
    <div className="space-y-4 rounded-xl border border-border bg-card p-4">
      <div className="flex items-start gap-3">
        <CalendarClock className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
        <div className="text-sm">
          <p className="font-medium text-foreground">
            {scheduled
              ? t('goesOut', { when: at!.toLocaleString(locale, { dateStyle: 'full', timeStyle: 'short' }) })
              : t('notScheduled')}
          </p>
          <p className="mt-0.5 text-muted-foreground">
            {t('recipients', { count: recipients, zone: browserTimeZone() })}
          </p>
          {overdue && (
            <p role="alert" className="mt-2 text-destructive">
              {t('overdue')}
            </p>
          )}
        </div>
      </div>
      {canSend && (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="datetime-local"
            aria-label={t('newTime')}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="w-auto"
          />
          <Button size="sm" variant={scheduled ? 'outline' : 'default'} disabled={busy} onClick={reschedule}>
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {t(scheduled ? 'changeTime' : 'schedule')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void change({ status: 'scheduled', scheduled_at: new Date().toISOString() }, t('sendingSoon'))
            }
          >
            {t('sendNow')}
          </Button>
          {scheduled && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => void change({ status: 'draft', scheduled_at: null }, t('cancelled'))}
            >
              {t('cancel')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
