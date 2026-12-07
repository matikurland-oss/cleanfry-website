// התראות Web Push למנהלים (למשל "מכירה חדשה"). מפתחות VAPID מוגדרים ב-env של Vercel:
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:... או https://...)
// בלי המפתחות ההתראות פשוט לא נשלחות; שום דבר אחר לא נפגע.
import webpush from 'web-push';
import { deps } from './deps.js';
import type { OrderRow, PushSubscriptionRow } from './store.js';

export interface PushPayload {
  title: string;
  body: string;
  /** הדף שנפתח בלחיצה על ההתראה */
  url: string;
  /** התראות עם אותו tag מחליפות זו את זו במקום להצטבר */
  tag?: string;
}

/** שגיאת שליחה עם קוד HTTP מהשרת של הדפדפן (404/410 = המנוי כבר לא קיים) */
export interface PushSendError extends Error {
  statusCode?: number;
}

export interface PushSender {
  configured: boolean;
  publicKey: string | null;
  send(subscription: PushSubscriptionRow, payload: PushPayload): Promise<void>;
}

export function pushSenderFromEnv(): PushSender {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim() || null;
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim() || null;
  const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:admin@cleanfry.co.il';
  const configured = Boolean(publicKey && privateKey);
  return {
    configured,
    publicKey,
    async send(subscription, payload) {
      if (!configured) return;
      await webpush.sendNotification(
        { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
        JSON.stringify(payload),
        { vapidDetails: { subject, publicKey: publicKey!, privateKey: privateKey! }, TTL: 24 * 60 * 60, urgency: 'high' }
      );
    }
  };
}

/**
 * שולח התראה לכל המכשירים הרשומים (או רק של מנהל אחד). לא זורק אף פעם: כשל בהתראה לא יכול
 * לפגוע ברישום תשלום. מנויים שהדפדפן מחק (404/410) נמחקים גם אצלנו. מחזיר כמה נשלחו בהצלחה.
 */
export async function notifyAdmins(payload: PushPayload, userId?: string): Promise<number> {
  const { store, push } = deps();
  if (!push.configured) return 0;
  let sent = 0;
  try {
    const subscriptions = await store.listPushSubscriptions(userId);
    await Promise.all(subscriptions.map(async (subscription) => {
      try {
        await push.send(subscription, payload);
        sent++;
        await store.markPushSubscriptionUsed(subscription.endpoint).catch(() => {});
      } catch (error) {
        const status = (error as PushSendError).statusCode;
        if (status === 404 || status === 410) await store.deletePushSubscription(subscription.endpoint).catch(() => {});
      }
    }));
  } catch {
    // אין גישה למסד הנתונים כרגע: מוותרים על ההתראה
  }
  return sent;
}

const shekels = (agorot: number) => `₪${(agorot / 100).toLocaleString('he-IL', { maximumFractionDigits: 2 })}`;

/** התראה על מכירה חדשה. awaitingApproval: התשלום עוד לא אומת מול טרנזילה ומחכה ל"אישור מכירה" */
export function saleNotification(order: OrderRow, awaitingApproval: boolean): PushPayload {
  const details = [
    `${order.quantity} ${order.quantity === 1 ? 'מארז' : 'מארזים'}`,
    order.delivery_method === 'pickup' ? 'איסוף עצמי' : 'משלוח',
    order.coupon_code_snapshot ? `קופון ${order.coupon_code_snapshot}` : null,
    awaitingApproval ? 'ממתינה לאישור שלך' : null
  ].filter(Boolean).join(' · ');
  return {
    title: `מכירה חדשה ${shekels(order.total_agorot)}`,
    body: details,
    url: '/admin',
    tag: `order-${order.id}`
  };
}
