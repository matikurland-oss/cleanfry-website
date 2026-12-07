// התראות פוש למנהלים (מנהלים בלבד).
//   GET                                       { configured, publicKey, subscribed? } — subscribed עם ?endpoint=
//   POST { subscription: PushSubscriptionJSON }  רישום המכשיר הנוכחי
//   POST { action: 'test' }                       התראת בדיקה למכשירים של המנהל המחובר
//   DELETE { endpoint }                           ביטול המכשיר הנוכחי
import { requireAdmin } from '../_lib/adminAuth.js';
import { deps } from '../_lib/deps.js';
import { bodyObject, queryParam, type ApiRequest, type ApiResponse } from '../_lib/http.js';
import { notifyAdmins } from '../_lib/push.js';

const KEY_PATTERN = /^[A-Za-z0-9_-]+={0,2}$/;

// השרת שולח בקשות לכתובת של המנוי, ולכן מקבלים רק שירותי פוש אמיתיים של הדפדפנים (ולא כל כתובת https),
// כדי שאי אפשר יהיה לגרום לשרת לפנות לכתובת שרירותית.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^(?:[a-z0-9-]+\.)*push\.apple\.com$/, /^(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
  /^(?:[a-z0-9-]+\.)*notify\.windows\.com$/];

function validEndpoint(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 1000) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.port === '' && !url.username && !url.password &&
      PUSH_HOSTS.some((host) => host.test(url.hostname));
  } catch {
    return false;
  }
}

function parseSubscription(value: unknown) {
  if (!value || typeof value !== 'object') return null;
  const { endpoint, keys } = value as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const p256dh = keys?.p256dh;
  const auth = keys?.auth;
  if (!validEndpoint(endpoint)) return null;
  if (typeof p256dh !== 'string' || p256dh.length > 200 || !KEY_PATTERN.test(p256dh)) return null;
  if (typeof auth !== 'string' || auth.length > 100 || !KEY_PATTERN.test(auth)) return null;
  return { endpoint, p256dh, auth };
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  const { store, push } = deps();

  try {
    if (req.method === 'GET') {
      const endpoint = queryParam(req, 'endpoint');
      const subscribed = endpoint
        ? (await store.listPushSubscriptions(admin.id)).some((s) => s.endpoint === endpoint)
        : undefined;
      res.status(200).json({ configured: push.configured, publicKey: push.publicKey, subscribed });
      return;
    }

    if (req.method === 'POST') {
      const body = bodyObject(req);
      if (body.action === 'test') {
        const sent = await notifyAdmins({
          title: 'התראת בדיקה ✓',
          body: 'ההתראות על מכירות פעילות במכשיר הזה',
          url: '/admin',
          tag: 'test'
        }, admin.id);
        if (sent === 0) {
          res.status(409).json({ error: push.configured ? 'אין מכשיר רשום להתראות' : 'ההתראות לא הוגדרו בשרת' });
          return;
        }
        res.status(200).json({ ok: true, sent });
        return;
      }
      if (!push.configured) {
        res.status(409).json({ error: 'ההתראות לא הוגדרו בשרת' });
        return;
      }
      const subscription = parseSubscription(body.subscription);
      if (!subscription) {
        res.status(400).json({ error: 'פרטי המכשיר לא תקינים' });
        return;
      }
      await store.savePushSubscription(admin.id, subscription);
      res.status(201).json({ ok: true });
      return;
    }

    if (req.method === 'DELETE') {
      const endpoint = bodyObject(req).endpoint;
      if (!validEndpoint(endpoint)) {
        res.status(400).json({ error: 'בקשה לא תקינה' });
        return;
      }
      await store.deletePushSubscription(endpoint, admin.id);
      res.status(200).json({ ok: true });
      return;
    }

    res.status(405).json({ error: 'Method not allowed' });
  } catch {
    res.status(500).json({ error: 'שגיאת שרת, נסו שוב' });
  }
}
