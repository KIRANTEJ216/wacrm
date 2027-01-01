import type { Notification } from '@/types';
import type { Translate } from '@/lib/i18n/translate';

const EVENT_KEYS: Partial<Record<Notification['type'], string>> = {
  payment_received: 'payment',
  appointment_booked: 'appointment',
  appointment_cancelled: 'appointmentCancelled',
};

/** Localize system notifications without rewriting stored text or personal names. */
export function notificationText(
  notification: Pick<Notification, 'type' | 'title' | 'body'>,
  names: { actor?: string | null; contact?: string | null },
  t: Translate
): { title: string; body: string | undefined } {
  if (notification.type === 'follow_up_due') {
    const contact = names.contact || t('unknownContact');
    return {
      title: t('followUpTitle'),
      body: notification.body
        ? t('followUpBodyTopic', { contact, topic: notification.body })
        : t('followUpBody', { contact }),
    };
  }
  const key = EVENT_KEYS[notification.type];
  if (key) {
    return {
      title: t(`${key}Title`),
      // The amount, or the service and time.
      body: t(`${key}Body`, {
        contact: names.contact || t('unknownContact'),
        detail: notification.body ?? '',
      }),
    };
  }
  if (notification.type !== 'conversation_assigned') {
    return { title: notification.title, body: notification.body };
  }
  return {
    title: t('assignedTitle'),
    body: t('assignedBody', {
      actor: names.actor || t('unknownActor'),
      contact: names.contact || t('unknownContact'),
    }),
  };
}
