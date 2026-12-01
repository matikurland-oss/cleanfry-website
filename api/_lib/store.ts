// שכבת הנתונים: ממשק אחד + מימוש מול Supabase. הבדיקות מחליפות אותו במימוש בזיכרון (tests/memoryStore.ts).
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { CouponRow } from './coupons.js';
import type { InvoiceLine } from '../../shared/pricing.js';

export interface NewOrder {
  quantity: number;
  delivery_method: 'delivery' | 'pickup';
  pickup_location: 'kfar-saba' | 'tel-aviv' | null;
  unit_price_agorot: number;
  subtotal_agorot: number;
  discount_agorot: number;
  shipping_agorot: number;
  total_agorot: number;
  currency: string;
  coupon_id: string | null;
  coupon_code_snapshot: string | null;
  discount_percent_snapshot: number | null;
  /** מחיר המדרגה למארז בזמן ההזמנה (unit_price_agorot = המחיר שעליו חושב סכום המוצרים בפועל) */
  tier_unit_price_agorot: number;
  /** ערך "כפל מבצעים" של הקופון בזמן ההזמנה */
  coupon_stacks_snapshot: boolean | null;
  /** האם הקופון שהוזן הוחל בפועל (false = מחיר החבילה היה זול יותר) */
  coupon_applied: boolean | null;
  customer_name: string;
  customer_phone: string;
  customer_email: string;
  customer_business_id: string;
  shipping_city: string;
  shipping_address: string;
  shipping_apartment: string;
  shipping_zip: string;
  invoice_lines: InvoiceLine[];
  price_locked_until: string;
}

export type PaymentStatus = 'pending' | 'awaiting_verification' | 'paid' | 'amount_mismatch';

export interface OrderRow extends NewOrder {
  id: string;
  public_ref: string;
  payment_status: PaymentStatus;
  fulfillment_status: 'new' | 'fulfilled' | 'cancelled';
  created_at: string;
  paid_at: string | null;
  paid_after_expiry: boolean;
  duplicate_payment: boolean;
  confirmation_email_sent_at: string | null;
  confirmation_email_attempts: number;
  confirmation_email_last_error: string | null;
  unverified_notice_sent_at: string | null;
  manually_confirmed_at: string | null;
  manually_confirmed_by: string | null;
  /** המשפיענית שהקופון היה שייך לה ביצירת ההזמנה, והאחוז שלה באותו רגע (נקבע במסד הנתונים) */
  partner_id: string | null;
  partner_commission_percent: number | null;
}

export interface PaymentEventInput {
  provider_txn_index: string | null;
  order_id: string | null;
  response_code: string | null;
  sum_raw: string | null;
  currency_raw: string | null;
  confirmation_code: string | null;
  payload: Record<string, string>;
}

export interface PaymentEventRow extends PaymentEventInput {
  id: string;
  received_at: string;
  attempts: number;
  processed_at: string | null;
  outcome: string | null;
  processing_error: string | null;
}

export type EventOutcome =
  | 'recorded'
  | 'duplicate'
  | 'declined'
  | 'unverified'
  | 'verification_failed'
  | 'invalid_reference'
  | 'amount_mismatch';

export interface RecordPaymentResult {
  payment_recorded: boolean;
  order_newly_paid: boolean;
  order_payment_status: PaymentStatus;
}

export interface CouponInput {
  code: string;
  label: string;
  discount_percent: number;
  is_active: boolean;
  stacks_promotions: boolean;
  starts_at: string | null;
  expires_at: string | null;
}

export type CouponPatch = Partial<Omit<CouponInput, 'code'>>;

export interface Actor {
  /** null בפעולות מערכת (ייבוא) */
  id: string | null;
  email: string;
}

export interface CouponReportRow {
  coupon_id: string | null;
  coupon_code: string | null;
  coupon_label: string | null;
  paid_orders: number;
  /** הזמנות שבהן ההנחה הוחלה בפועל */
  applied_orders: number;
  /** הזמנות שבהן הקוד הוזן אבל מחיר החבילה היה זול יותר, ולכן ההנחה לא הוחלה */
  not_applied_orders: number;
  units_sold: number;
  product_sales_agorot: number;
  discounts_agorot: number;
  gross_collected_agorot: number;
  refunds_agorot: number;
}

export interface PartnerRow {
  id: string;
  user_id: string;
  username: string;
  display_name: string;
  commission_percent: number;
  is_active: boolean;
  created_at: string;
}

export interface PartnerInput {
  user_id: string;
  username: string;
  display_name: string;
  commission_percent: number;
}

export type PartnerPatch = Partial<Pick<PartnerRow, 'display_name' | 'commission_percent' | 'is_active'>>;

/** סיכום מכירות של משפיענית — מספרים מצטברים בלבד, בלי פרטי לקוחות */
export interface PartnerStats {
  orders_count: number;
  units: number;
  sales_agorot: number;
  commission_agorot: number;
}

export interface PartnerMonthRow extends PartnerStats {
  /** YYYY-MM בשעון ישראל */
  month: string;
}

export interface PartnerTotalsRow extends PartnerStats {
  partner_id: string;
}

/** מנוי Web Push של מכשיר של מנהל */
export interface PushSubscriptionRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface Store {
  hitRateLimit(key: string, max: number, windowSeconds: number): Promise<boolean>;

  getCouponByCode(code: string): Promise<CouponRow | null>;
  getCoupon(id: string): Promise<CouponRow | null>;
  listCoupons(): Promise<CouponRow[]>;
  createCoupon(input: CouponInput, actor: Actor, action?: 'create' | 'import'): Promise<CouponRow>;
  updateCoupon(id: string, patch: CouponPatch, actor: Actor): Promise<CouponRow>;

  createOrder(order: NewOrder): Promise<OrderRow>;
  getOrder(id: string): Promise<OrderRow | null>;
  markAwaitingVerification(orderId: string): Promise<void>;
  recordPayment(orderId: string, txnIndex: string, amountAgorot: number, currency: string): Promise<RecordPaymentResult>;
  recordEmailAttempt(orderId: string, error: string | null): Promise<void>;
  /** מסמן שנשלחה לבעל האתר הודעת "ממתין לאימות". מחזיר false אם כבר נשלחה (נבדק אטומית) */
  claimUnverifiedNotice(orderId: string): Promise<boolean>;
  listOrdersNeedingEmail(maxAttempts: number): Promise<OrderRow[]>;
  listAttentionOrders(): Promise<OrderRow[]>;
  /** אישור ידני של הזמנה שממתינה לאימות. זורק order_not_confirmable אם היא במצב אחר */
  confirmOrderManually(orderId: string, actorEmail: string): Promise<OrderRow>;
  /** הזמנות ששולמו בתקופה + הזמנות שממתינות לאישור שנוצרו בתקופה (ימים בשעון ישראל) */
  listOrders(from: string, to: string): Promise<OrderRow[]>;

  insertPaymentEvent(event: PaymentEventInput): Promise<string>;
  finishPaymentEvent(id: string, outcome: EventOutcome, error: string | null, orderId: string | null): Promise<void>;
  failPaymentEvent(id: string, error: string): Promise<void>;
  listEventsToReprocess(limit: number, maxAttempts: number): Promise<PaymentEventRow[]>;

  couponReport(from: string, to: string): Promise<CouponReportRow[]>;
  isAdmin(userId: string): Promise<boolean>;

  getPartner(id: string): Promise<PartnerRow | null>;
  getPartnerByUserId(userId: string): Promise<PartnerRow | null>;
  getPartnerByUsername(username: string): Promise<PartnerRow | null>;
  listPartners(): Promise<PartnerRow[]>;
  createPartner(input: PartnerInput, actor: Actor): Promise<PartnerRow>;
  updatePartner(id: string, patch: PartnerPatch): Promise<PartnerRow>;
  /** משייך קופון למשפיענית (או מבטל שיוך עם null). בשיוך, הזמנות קודמות בקופון שלא שויכו נספרות לה */
  setCouponPartner(couponId: string, partnerId: string | null, actor: Actor): Promise<void>;
  partnerMonthly(partnerId: string): Promise<PartnerMonthRow[]>;
  partnerTotals(): Promise<PartnerTotalsRow[]>;

  /** שומר מנוי פוש של מנהל. אותו endpoint שנרשם שוב מעודכן (גם אם עבר למנהל אחר) */
  savePushSubscription(userId: string, input: PushSubscriptionInput): Promise<void>;
  /** מוחק מנוי. עם userId: רק אם הוא שייך למנהל הזה */
  deletePushSubscription(endpoint: string, userId?: string): Promise<void>;
  /** כל המנויים, או רק של מנהל אחד */
  listPushSubscriptions(userId?: string): Promise<PushSubscriptionRow[]>;
  markPushSubscriptionUsed(endpoint: string): Promise<void>;
}

let serviceClient: SupabaseClient | null = null;

export function getServiceClient(): SupabaseClient {
  if (!serviceClient) {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error('Server misconfigured: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set');
    serviceClient = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  return serviceClient;
}

function check<T>(result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

const toCoupon = (row: CouponRow): CouponRow => ({ ...row, discount_percent: Number(row.discount_percent) });
const toOrder = (row: OrderRow): OrderRow => ({
  ...row,
  discount_percent_snapshot: row.discount_percent_snapshot === null ? null : Number(row.discount_percent_snapshot),
  partner_commission_percent: row.partner_commission_percent == null ? null : Number(row.partner_commission_percent)
});
const toPartner = (row: PartnerRow): PartnerRow => ({ ...row, commission_percent: Number(row.commission_percent) });
const toStats = <T extends PartnerStats>(row: T): T => ({
  ...row,
  orders_count: Number(row.orders_count),
  units: Number(row.units),
  sales_agorot: Number(row.sales_agorot),
  commission_agorot: Number(row.commission_agorot)
});
const PARTNER_COLUMNS = 'id, user_id, username, display_name, commission_percent, is_active, created_at';

// הלקוח נוצר רק בשימוש הראשון, כך שחוסר בהגדרות מתגלה בתוך ה-try של הפונקציה (503) ולא מפיל אותה
export function createSupabaseStore(client?: SupabaseClient): Store {
  const db = () => client ?? getServiceClient();
  return {
    async hitRateLimit(key, max, windowSeconds) {
      return check(await db().rpc('hit_rate_limit', { p_key: key, p_max: max, p_window_seconds: windowSeconds })) as boolean;
    },

    async getCouponByCode(code) {
      const row = check(await db().from('coupons').select('*').eq('code', code).maybeSingle());
      return row ? toCoupon(row as CouponRow) : null;
    },
    async getCoupon(id) {
      const row = check(await db().from('coupons').select('*').eq('id', id).maybeSingle());
      return row ? toCoupon(row as CouponRow) : null;
    },
    async listCoupons() {
      const rows = check(await db().from('coupons').select('*').order('created_at', { ascending: false }));
      return (rows as CouponRow[]).map(toCoupon);
    },
    async createCoupon(input, actor, action = 'create') {
      const rows = check(await db().rpc('admin_create_coupon', {
        p_code: input.code,
        p_label: input.label,
        p_discount_percent: input.discount_percent,
        p_is_active: input.is_active,
        p_stacks_promotions: input.stacks_promotions,
        p_starts_at: input.starts_at,
        p_expires_at: input.expires_at,
        p_actor_id: actor.id,
        p_actor_email: actor.email,
        p_action: action
      }));
      return toCoupon((rows as CouponRow[])[0]);
    },
    async updateCoupon(id, patch, actor) {
      const rows = check(await db().rpc('admin_update_coupon', {
        p_id: id, p_patch: patch, p_actor_id: actor.id, p_actor_email: actor.email
      }));
      return toCoupon((rows as CouponRow[])[0]);
    },

    async createOrder(order) {
      return toOrder(check(await db().from('orders').insert(order).select('*').single()) as OrderRow);
    },
    async getOrder(id) {
      const row = check(await db().from('orders').select('*').eq('id', id).maybeSingle());
      return row ? toOrder(row as OrderRow) : null;
    },
    async markAwaitingVerification(orderId) {
      check(await db().from('orders').update({ payment_status: 'awaiting_verification' })
        .eq('id', orderId).eq('payment_status', 'pending'));
    },
    async recordPayment(orderId, txnIndex, amountAgorot, currency) {
      const rows = check(await db().rpc('record_payment', {
        p_order_id: orderId, p_provider: 'tranzila', p_txn_index: txnIndex,
        p_amount_agorot: amountAgorot, p_currency: currency
      }));
      return (rows as RecordPaymentResult[])[0];
    },
    async recordEmailAttempt(orderId, error) {
      const order = check(await db().from('orders').select('confirmation_email_attempts').eq('id', orderId).single()) as
        { confirmation_email_attempts: number };
      check(await db().from('orders').update({
        confirmation_email_attempts: order.confirmation_email_attempts + 1,
        confirmation_email_last_error: error,
        ...(error ? {} : { confirmation_email_sent_at: new Date().toISOString() })
      }).eq('id', orderId));
    },
    async claimUnverifiedNotice(orderId) {
      const rows = check(await db().from('orders').update({ unverified_notice_sent_at: new Date().toISOString() })
        .eq('id', orderId).is('unverified_notice_sent_at', null).select('id'));
      return (rows as unknown[]).length > 0;
    },
    async listOrdersNeedingEmail(maxAttempts) {
      const rows = check(await db().from('orders').select('*')
        .eq('payment_status', 'paid').is('confirmation_email_sent_at', null)
        // באישור ידני לא שולחים מייל ללקוח
        .is('manually_confirmed_at', null)
        .lt('confirmation_email_attempts', maxAttempts).limit(50));
      return (rows as OrderRow[]).map(toOrder);
    },
    async listAttentionOrders() {
      const rows = check(await db().from('orders').select('*')
        .or([
          'payment_status.eq.awaiting_verification',
          'payment_status.eq.amount_mismatch',
          'paid_after_expiry.eq.true',
          'duplicate_payment.eq.true',
          'and(payment_status.eq.paid,confirmation_email_sent_at.is.null,manually_confirmed_at.is.null)'
        ].join(','))
        .order('created_at', { ascending: false }).limit(200));
      return (rows as OrderRow[]).map(toOrder);
    },
    async confirmOrderManually(orderId, actorEmail) {
      const rows = check(await db().rpc('admin_confirm_order', { p_order_id: orderId, p_actor_email: actorEmail }));
      return toOrder((rows as OrderRow[])[0]);
    },
    async listOrders(from, to) {
      const rows = check(await db().rpc('admin_orders', { p_from: from, p_to: to }));
      return (rows as OrderRow[]).map(toOrder);
    },

    async insertPaymentEvent(event) {
      const row = check(await db().from('payment_events').insert(event).select('id').single()) as { id: string };
      return row.id;
    },
    async finishPaymentEvent(id, outcome, error, orderId) {
      const current = check(await db().from('payment_events').select('attempts').eq('id', id).single()) as { attempts: number };
      check(await db().from('payment_events').update({
        outcome, processing_error: error, order_id: orderId,
        processed_at: new Date().toISOString(), attempts: current.attempts + 1
      }).eq('id', id));
    },
    async failPaymentEvent(id, error) {
      const current = check(await db().from('payment_events').select('attempts').eq('id', id).single()) as { attempts: number };
      check(await db().from('payment_events').update({ processing_error: error, attempts: current.attempts + 1 }).eq('id', id));
    },
    async listEventsToReprocess(limit, maxAttempts) {
      const rows = check(await db().from('payment_events').select('*')
        .or('processed_at.is.null,outcome.eq.unverified,outcome.eq.verification_failed')
        .lt('attempts', maxAttempts)
        .order('received_at', { ascending: true }).limit(limit));
      return rows as PaymentEventRow[];
    },

    async couponReport(from, to) {
      const rows = check(await db().rpc('coupon_report', { p_from: from, p_to: to })) as CouponReportRow[];
      return rows.map((r) => ({
        ...r,
        paid_orders: Number(r.paid_orders),
        applied_orders: Number(r.applied_orders),
        not_applied_orders: Number(r.not_applied_orders),
        units_sold: Number(r.units_sold),
        product_sales_agorot: Number(r.product_sales_agorot),
        discounts_agorot: Number(r.discounts_agorot),
        gross_collected_agorot: Number(r.gross_collected_agorot),
        refunds_agorot: Number(r.refunds_agorot)
      }));
    },
    async isAdmin(userId) {
      const row = check(await db().from('admin_users').select('user_id').eq('user_id', userId).maybeSingle());
      return Boolean(row);
    },

    async getPartner(id) {
      const row = check(await db().from('partners').select(PARTNER_COLUMNS).eq('id', id).maybeSingle());
      return row ? toPartner(row as PartnerRow) : null;
    },
    async getPartnerByUserId(userId) {
      const row = check(await db().from('partners').select(PARTNER_COLUMNS).eq('user_id', userId).maybeSingle());
      return row ? toPartner(row as PartnerRow) : null;
    },
    async getPartnerByUsername(username) {
      const row = check(await db().from('partners').select(PARTNER_COLUMNS).eq('username', username).maybeSingle());
      return row ? toPartner(row as PartnerRow) : null;
    },
    async listPartners() {
      const rows = check(await db().from('partners').select(PARTNER_COLUMNS).order('created_at', { ascending: false }));
      return (rows as PartnerRow[]).map(toPartner);
    },
    async createPartner(input, actor) {
      const row = check(await db().from('partners').insert({ ...input, created_by: actor.id }).select(PARTNER_COLUMNS).single());
      return toPartner(row as PartnerRow);
    },
    async updatePartner(id, patch) {
      const row = check(await db().from('partners').update(patch).eq('id', id).select(PARTNER_COLUMNS).single());
      return toPartner(row as PartnerRow);
    },
    async setCouponPartner(couponId, partnerId, actor) {
      check(await db().rpc('admin_set_coupon_partner', {
        p_coupon_id: couponId, p_partner_id: partnerId, p_actor_id: actor.id, p_actor_email: actor.email
      }));
    },
    async partnerMonthly(partnerId) {
      const rows = check(await db().rpc('partner_monthly', { p_partner_id: partnerId })) as PartnerMonthRow[];
      return rows.map(toStats);
    },
    async partnerTotals() {
      const rows = check(await db().rpc('partner_totals')) as PartnerTotalsRow[];
      return rows.map(toStats);
    },
    async savePushSubscription(userId, input) {
      check(await db().from('admin_push_subscriptions')
        .upsert({ user_id: userId, ...input }, { onConflict: 'endpoint' }));
    },
    async deletePushSubscription(endpoint, userId) {
      let query = db().from('admin_push_subscriptions').delete().eq('endpoint', endpoint);
      if (userId) query = query.eq('user_id', userId);
      check(await query);
    },
    async listPushSubscriptions(userId) {
      let query = db().from('admin_push_subscriptions').select('id, user_id, endpoint, p256dh, auth');
      if (userId) query = query.eq('user_id', userId);
      return check(await query) as PushSubscriptionRow[];
    },
    async markPushSubscriptionUsed(endpoint) {
      check(await db().from('admin_push_subscriptions').update({ last_used_at: new Date().toISOString() }).eq('endpoint', endpoint));
    }
  };
}
