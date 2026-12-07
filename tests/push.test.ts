import { beforeEach, describe, expect, it, vi } from 'vitest';
import adminPush from '../api/admin/push';
import createOrder from '../api/create-order';
import tranzilaNotify from '../api/tranzila-notify';
import reconcile from '../api/cron/reconcile';
import { setDepsForTests } from '../api/_lib/deps';
import type { PushPayload, PushSender } from '../api/_lib/push';
import type { PushSubscriptionRow } from '../api/_lib/store';
import { noopVerifier, type TranzilaVerifier, type VerifyResult } from '../api/_lib/tranzila';
import { MemoryStore } from './helpers/memoryStore';
import { call } from './helpers/http';

process.env.ORDER_SIGNING_SECRET = 'test-secret';
process.env.CRON_SECRET = 'cron-secret';

const NOW = new Date('2026-11-08T10:00:00Z');
const ADMIN = { id: 'admin-1', email: 'owner@cleanfry.co.il' };
const OTHER_ADMIN = { id: 'admin-2', email: 'second@cleanfry.co.il' };
const USER = { id: 'user-2', email: 'someone@example.com' };
const tokens: Record<string, typeof ADMIN> = { 'admin-token': ADMIN, 'admin2-token': OTHER_ADMIN, 'user-token': USER };
const as = (token: string) => ({ authorization: `Bearer ${token}` });

let store: MemoryStore;
let sent: { endpoint: string; payload: PushPayload }[];
let failures: Map<string, number>;
let transactions: Map<string, VerifyResult>;

const fakePush = (configured = true): PushSender => ({
  configured,
  publicKey: configured ? 'BPublicKey' : null,
  async send(subscription: PushSubscriptionRow, payload: PushPayload) {
    const status = failures.get(subscription.endpoint);
    if (status) throw Object.assign(new Error('push failed'), { statusCode: status });
    sent.push({ endpoint: subscription.endpoint, payload });
  }
});

const verifier: TranzilaVerifier = {
  configured: true,
  async verify(index) { return transactions.get(index) ?? { kind: 'error', reason: 'not found' }; }
};

function useDeps(overrides: { push?: PushSender; verifier?: TranzilaVerifier } = {}) {
  setDepsForTests({
    store, verifier: overrides.verifier ?? verifier, now: () => NOW, sendEmail: async () => {},
    getUserFromToken: async (token) => tokens[token] ?? null,
    push: overrides.push ?? fakePush()
  });
}

beforeEach(() => {
  store = new MemoryStore(() => NOW);
  store.admins.add(ADMIN.id);
  store.admins.add(OTHER_ADMIN.id);
  sent = [];
  failures = new Map();
  transactions = new Map();
  useDeps();
});

const subscription = (n: number) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/device-${n}`,
  keys: { p256dh: `BKey${n}_-abc`, auth: `Auth${n}` }
});

const subscribe = (token: string, n: number) =>
  call(adminPush, { method: 'POST', headers: as(token), body: { subscription: subscription(n) } });

async function placeOrder() {
  const res = await call(createOrder, {
    method: 'POST',
    body: { quantity: 4, deliveryMethod: 'delivery', displayedTotal: 239, name: 'ישראל', phone: '0501234567', email: 'a@b.co', city: 'חיפה', address: 'הנמל 1' }
  });
  expect(res.status).toBe(200);
  return { order: store.orders.at(-1)!, remarks: res.body.payment.remarks as string };
}

const notify = (body: Record<string, unknown>) => call(tranzilaNotify, { method: 'POST', body });

describe('admin push API', () => {
  it('is admin-only', async () => {
    expect((await call(adminPush, { method: 'GET' })).status).toBe(401);
    expect((await call(adminPush, { method: 'GET', headers: as('user-token') })).status).toBe(403);
    expect((await subscribe('user-token', 1)).status).toBe(403);
    expect(store.pushSubscriptions).toHaveLength(0);
  });

  it('returns the public key and whether this device is subscribed', async () => {
    await subscribe('admin-token', 1);
    const res = await call(adminPush, { method: 'GET', headers: as('admin-token'), query: { endpoint: subscription(1).endpoint } });
    expect(res.body).toEqual({ configured: true, publicKey: 'BPublicKey', subscribed: true });
    const other = await call(adminPush, { method: 'GET', headers: as('admin2-token'), query: { endpoint: subscription(1).endpoint } });
    expect(other.body.subscribed).toBe(false);
  });

  it('saves, re-saves and deletes a device', async () => {
    expect((await subscribe('admin-token', 1)).status).toBe(201);
    expect((await subscribe('admin-token', 1)).status).toBe(201);
    expect(store.pushSubscriptions).toHaveLength(1);
    expect(store.pushSubscriptions[0]).toMatchObject({ user_id: ADMIN.id, endpoint: subscription(1).endpoint, p256dh: 'BKey1_-abc', auth: 'Auth1' });

    // מנהל אחר לא יכול למחוק מכשיר שלא שלו
    await call(adminPush, { method: 'DELETE', headers: as('admin2-token'), body: { endpoint: subscription(1).endpoint } });
    expect(store.pushSubscriptions).toHaveLength(1);
    const res = await call(adminPush, { method: 'DELETE', headers: as('admin-token'), body: { endpoint: subscription(1).endpoint } });
    expect(res.status).toBe(200);
    expect(store.pushSubscriptions).toHaveLength(0);
  });

  it('rejects invalid subscriptions', async () => {
    const bad = [
      {},
      { endpoint: 'http://fcm.googleapis.com/fcm/send/x', keys: { p256dh: 'a', auth: 'b' } },
      { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: 'a b', auth: 'b' } },
      { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: 'a' } },
      // רק שירותי פוש של דפדפנים: לא כתובת שרירותית, לא IP פנימי, לא פורט אחר, לא דומיין שמתחזה
      { endpoint: 'https://example.com/hook', keys: { p256dh: 'a', auth: 'b' } },
      { endpoint: 'https://169.254.169.254/latest', keys: { p256dh: 'a', auth: 'b' } },
      { endpoint: 'https://fcm.googleapis.com:8443/fcm/send/x', keys: { p256dh: 'a', auth: 'b' } },
      { endpoint: 'https://fcm.googleapis.com.evil.com/x', keys: { p256dh: 'a', auth: 'b' } },
      { endpoint: 'https://evilpush.apple.com.attacker.net/x', keys: { p256dh: 'a', auth: 'b' } }
    ];
    for (const s of bad) {
      expect((await call(adminPush, { method: 'POST', headers: as('admin-token'), body: { subscription: s } })).status).toBe(400);
    }
    expect(store.pushSubscriptions).toHaveLength(0);
  });

  it('accepts the real browser push services', async () => {
    const endpoints = [
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://web.push.apple.com/QGx',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://wns2-db5p.notify.windows.com/w/?token=abc'
    ];
    for (const endpoint of endpoints) {
      const res = await call(adminPush, { method: 'POST', headers: as('admin-token'), body: { subscription: { endpoint, keys: { p256dh: 'BKey', auth: 'Auth' } } } });
      expect(res.status, endpoint).toBe(201);
    }
  });

  it('sends a test notification only to the current admin', async () => {
    await subscribe('admin-token', 1);
    await subscribe('admin2-token', 2);
    const res = await call(adminPush, { method: 'POST', headers: as('admin-token'), body: { action: 'test' } });
    expect(res.status).toBe(200);
    expect(sent.map((s) => s.endpoint)).toEqual([subscription(1).endpoint]);
  });

  it('explains when push is not configured on the server', async () => {
    useDeps({ push: fakePush(false) });
    const res = await call(adminPush, { method: 'GET', headers: as('admin-token') });
    expect(res.body).toMatchObject({ configured: false, publicKey: null });
    expect((await subscribe('admin-token', 1)).status).toBe(409);
    const test = await call(adminPush, { method: 'POST', headers: as('admin-token'), body: { action: 'test' } });
    expect(test.status).toBe(409);
    expect(test.body.error).toContain('לא הוגדרו');
  });
});

describe('sale notifications', () => {
  it('notifies every admin device once about a verified sale', async () => {
    await subscribe('admin-token', 1);
    await subscribe('admin2-token', 2);
    const { remarks } = await placeOrder();
    transactions.set('1001', { kind: 'verified', amountAgorot: 23900, currency: 'ILS', remarks });
    await notify({ Response: '000', index: '1001', sum: '239', remarks });
    await notify({ Response: '000', index: '1001', sum: '239', remarks }); // notify כפול מטרנזילה
    expect(sent).toHaveLength(2);
    expect(sent[0].payload).toMatchObject({ title: 'מכירה חדשה ₪239', url: '/admin' });
    expect(sent[0].payload.body).toBe('4 מארזים · משלוח');
  });

  it('without Tranzila keys notifies once as awaiting approval, and not again when later verified', async () => {
    await subscribe('admin-token', 1);
    useDeps({ verifier: noopVerifier });
    const { order, remarks } = await placeOrder();
    await notify({ Response: '000', index: '1001', sum: '239', remarks });
    await notify({ Response: '000', index: '1001', sum: '239', remarks });
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.body).toContain('ממתינה לאישור שלך');

    useDeps();
    transactions.set('1001', { kind: 'verified', amountAgorot: 23900, currency: 'ILS', remarks });
    await call(reconcile, { method: 'GET', headers: { authorization: 'Bearer cron-secret' } });
    expect((await store.getOrder(order.id))!.payment_status).toBe('paid');
    expect(sent).toHaveLength(1);
  });

  it('does not notify about a declined or forged payment', async () => {
    await subscribe('admin-token', 1);
    const { remarks } = await placeOrder();
    await notify({ Response: '004', index: '1001', sum: '239', remarks });
    await notify({ Response: '000', index: '999', sum: '239', remarks });
    expect(sent).toHaveLength(0);
  });

  it('removes devices the browser has dropped, and a push failure never breaks the payment', async () => {
    await subscribe('admin-token', 1);
    await subscribe('admin-token', 2);
    await subscribe('admin-token', 3);
    failures.set(subscription(1).endpoint, 410);
    failures.set(subscription(2).endpoint, 500);
    const { order, remarks } = await placeOrder();
    transactions.set('1001', { kind: 'verified', amountAgorot: 23900, currency: 'ILS', remarks });
    const res = await notify({ Response: '000', index: '1001', sum: '239', remarks });
    expect(res.body.outcome).toBe('recorded');
    expect((await store.getOrder(order.id))!.payment_status).toBe('paid');
    expect(sent.map((s) => s.endpoint)).toEqual([subscription(3).endpoint]);
    // 410 = המנוי לא קיים יותר: נמחק. 500 = תקלה זמנית: נשאר
    expect(store.pushSubscriptions.map((s) => s.endpoint)).toEqual([subscription(2).endpoint, subscription(3).endpoint]);
  });

  it('a database failure while notifying does not break the payment', async () => {
    await subscribe('admin-token', 1);
    store.listPushSubscriptions = vi.fn(async () => { throw new Error('db down'); });
    const { order, remarks } = await placeOrder();
    transactions.set('1001', { kind: 'verified', amountAgorot: 23900, currency: 'ILS', remarks });
    const res = await notify({ Response: '000', index: '1001', sum: '239', remarks });
    expect(res.body.outcome).toBe('recorded');
    expect((await store.getOrder(order.id))!.payment_status).toBe('paid');
  });
});
