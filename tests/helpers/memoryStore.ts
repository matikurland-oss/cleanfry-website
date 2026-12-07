// מימוש בזיכרון של Store לבדיקות. משחזר את האילוצים החשובים של מסד הנתונים: ייחודיות קוד קופון,
// ייחודיות עסקה (provider, txn_index), וקביעת סטטוס ההזמנה כמו record_payment.
// דוח לפי אזור זמן נבדק מול Postgres אמיתי (tests/db), לא כאן.
import { randomUUID } from 'node:crypto';
import type { CouponRow } from '../../api/_lib/coupons';
import type {
  Actor, CouponInput, CouponPatch, CouponReportRow, EventOutcome, NewOrder, OrderRow,
  PartnerInput, PartnerMonthRow, PartnerPatch, PartnerRow, PartnerStats, PartnerTotalsRow,
  PaymentEventInput, PaymentEventRow, PushSubscriptionInput, PushSubscriptionRow, RecordPaymentResult, Store
} from '../../api/_lib/store';

export interface MemoryPayment {
  provider_txn_index: string;
  order_id: string;
  amount_agorot: number;
  currency: string;
}

export class MemoryStore implements Store {
  coupons: CouponRow[] = [];
  audit: { coupon_id: string; action: string; actor: Actor; changes: unknown }[] = [];
  orders: OrderRow[] = [];
  payments: MemoryPayment[] = [];
  events: PaymentEventRow[] = [];
  admins = new Set<string>();
  partners: PartnerRow[] = [];
  rateCounts = new Map<string, number>();
  /** מאפשר לבדיקה לדמות כשל זמני בשמירה */
  failNext: Partial<Record<keyof Store, number>> = {};

  constructor(private now: () => Date = () => new Date()) {}

  private maybeFail(method: keyof Store) {
    const remaining = this.failNext[method];
    if (remaining) {
      this.failNext[method] = remaining - 1;
      throw new Error(`simulated ${method} failure`);
    }
  }

  async hitRateLimit(key: string, max: number) {
    const count = (this.rateCounts.get(key) ?? 0) + 1;
    this.rateCounts.set(key, count);
    return count <= max;
  }

  addCoupon(partial: Partial<CouponRow> & { code: string; discount_percent: number }): CouponRow {
    const row: CouponRow = {
      id: randomUUID(), label: '', is_active: true, stacks_promotions: false, starts_at: null, expires_at: null,
      created_at: this.now().toISOString(), updated_at: this.now().toISOString(), ...partial
    };
    this.coupons.push(row);
    return row;
  }

  async getCouponByCode(code: string) { return this.coupons.find((c) => c.code === code) ?? null; }
  async getCoupon(id: string) { return this.coupons.find((c) => c.id === id) ?? null; }
  async listCoupons() { return [...this.coupons]; }

  async createCoupon(input: CouponInput, actor: Actor) {
    if (this.coupons.some((c) => c.code === input.code)) throw new Error('duplicate key value violates unique constraint');
    const row = this.addCoupon(input);
    this.audit.push({ coupon_id: row.id, action: 'create', actor, changes: input });
    return row;
  }

  async updateCoupon(id: string, patch: CouponPatch, actor: Actor) {
    const row = this.coupons.find((c) => c.id === id);
    if (!row) throw new Error('coupon_not_found');
    Object.assign(row, patch, { updated_at: this.now().toISOString() });
    this.audit.push({ coupon_id: id, action: 'update', actor, changes: patch });
    return { ...row };
  }

  async createOrder(order: NewOrder) {
    this.maybeFail('createOrder');
    const row: OrderRow = {
      ...structuredClone(order),
      id: randomUUID(),
      public_ref: randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase(),
      payment_status: 'pending',
      fulfillment_status: 'new',
      created_at: this.now().toISOString(),
      paid_at: null,
      paid_after_expiry: false,
      duplicate_payment: false,
      confirmation_email_sent_at: null,
      confirmation_email_attempts: 0,
      confirmation_email_last_error: null,
      unverified_notice_sent_at: null,
      manually_confirmed_at: null,
      manually_confirmed_by: null,
      // כמו הטריגר orders_set_partner
      ...this.partnerSnapshot(order.coupon_id)
    };
    this.orders.push(row);
    return { ...row };
  }

  async getOrder(id: string) {
    const row = this.orders.find((o) => o.id === id);
    return row ? { ...row } : null;
  }

  async markAwaitingVerification(orderId: string) {
    const row = this.orders.find((o) => o.id === orderId);
    if (row && row.payment_status === 'pending') row.payment_status = 'awaiting_verification';
  }

  async recordPayment(orderId: string, txnIndex: string, amountAgorot: number, currency: string): Promise<RecordPaymentResult> {
    this.maybeFail('recordPayment');
    const order = this.orders.find((o) => o.id === orderId);
    if (!order) throw new Error('order_not_found');
    if (this.payments.some((p) => p.provider_txn_index === txnIndex)) {
      return { payment_recorded: false, order_newly_paid: false, order_payment_status: order.payment_status };
    }
    const hadPayment = this.payments.some((p) => p.order_id === orderId);
    this.payments.push({ provider_txn_index: txnIndex, order_id: orderId, amount_agorot: amountAgorot, currency });
    if (order.payment_status === 'paid' && order.manually_confirmed_at && !hadPayment) {
      if (amountAgorot !== order.total_agorot || currency !== order.currency) {
        order.payment_status = 'amount_mismatch';
        return { payment_recorded: true, order_newly_paid: false, order_payment_status: 'amount_mismatch' };
      }
      return { payment_recorded: true, order_newly_paid: false, order_payment_status: 'paid' };
    }
    if (order.payment_status === 'paid') {
      order.duplicate_payment = true;
      return { payment_recorded: true, order_newly_paid: false, order_payment_status: 'paid' };
    }
    const now = this.now();
    if (amountAgorot !== order.total_agorot || currency !== order.currency) {
      order.payment_status = 'amount_mismatch';
      order.paid_at ??= now.toISOString();
      return { payment_recorded: true, order_newly_paid: false, order_payment_status: 'amount_mismatch' };
    }
    order.payment_status = 'paid';
    order.paid_at = now.toISOString();
    order.paid_after_expiry = now > new Date(order.price_locked_until);
    return { payment_recorded: true, order_newly_paid: true, order_payment_status: 'paid' };
  }

  async recordEmailAttempt(orderId: string, error: string | null) {
    const order = this.orders.find((o) => o.id === orderId)!;
    order.confirmation_email_attempts++;
    order.confirmation_email_last_error = error;
    if (!error) order.confirmation_email_sent_at = this.now().toISOString();
  }

  async claimUnverifiedNotice(orderId: string) {
    const order = this.orders.find((o) => o.id === orderId)!;
    if (order.unverified_notice_sent_at) return false;
    order.unverified_notice_sent_at = this.now().toISOString();
    return true;
  }

  async listOrdersNeedingEmail(maxAttempts: number) {
    return this.orders.filter((o) => o.payment_status === 'paid' && !o.confirmation_email_sent_at && !o.manually_confirmed_at &&
      o.confirmation_email_attempts < maxAttempts);
  }

  async listAttentionOrders() {
    return this.orders.filter((o) =>
      o.payment_status === 'awaiting_verification' || o.payment_status === 'amount_mismatch' ||
      o.paid_after_expiry || o.duplicate_payment || (o.payment_status === 'paid' && !o.confirmation_email_sent_at && !o.manually_confirmed_at));
  }

  async confirmOrderManually(orderId: string, actorEmail: string) {
    const order = this.orders.find((o) => o.id === orderId);
    if (!order) throw new Error('order_not_found');
    if (order.payment_status !== 'awaiting_verification') throw new Error('order_not_confirmable');
    const notified = this.events.filter((e) => e.order_id === orderId && e.response_code === '000').map((e) => e.received_at).sort()[0];
    const paidAt = notified ? new Date(notified) : this.now();
    Object.assign(order, {
      payment_status: 'paid', paid_at: paidAt.toISOString(), paid_after_expiry: paidAt > new Date(order.price_locked_until),
      manually_confirmed_at: this.now().toISOString(), manually_confirmed_by: actorEmail
    });
    return { ...order };
  }

  /** בלי סינון תקופה: גבולות ימים לפי שעון ישראל נבדקים מול Postgres אמיתי (supabase/tests) */
  async listOrders() {
    return this.orders.filter((o) => o.payment_status === 'paid' || o.payment_status === 'awaiting_verification').map((o) => ({ ...o }));
  }

  async insertPaymentEvent(event: PaymentEventInput) {
    this.maybeFail('insertPaymentEvent');
    const id = randomUUID();
    this.events.push({
      ...structuredClone(event), id, received_at: this.now().toISOString(), attempts: 0,
      processed_at: null, outcome: null, processing_error: null
    });
    return id;
  }

  async finishPaymentEvent(id: string, outcome: EventOutcome, error: string | null, orderId: string | null) {
    const event = this.events.find((e) => e.id === id)!;
    Object.assign(event, { outcome, processing_error: error, order_id: orderId, processed_at: this.now().toISOString(), attempts: event.attempts + 1 });
  }

  async failPaymentEvent(id: string, error: string) {
    const event = this.events.find((e) => e.id === id)!;
    Object.assign(event, { processing_error: error, attempts: event.attempts + 1 });
  }

  async listEventsToReprocess(limit: number, maxAttempts: number) {
    return this.events
      .filter((e) => (e.processed_at === null || e.outcome === 'unverified' || e.outcome === 'verification_failed') && e.attempts < maxAttempts)
      .slice(0, limit)
      .map((e) => structuredClone(e));
  }

  async couponReport(): Promise<CouponReportRow[]> {
    const groups = new Map<string | null, OrderRow[]>();
    for (const o of this.orders.filter((x) => x.payment_status === 'paid')) {
      groups.set(o.coupon_id, [...(groups.get(o.coupon_id) ?? []), o]);
    }
    return [...groups.entries()].map(([couponId, orders]) => ({
      coupon_id: couponId,
      coupon_code: orders[0].coupon_code_snapshot,
      coupon_label: this.coupons.find((c) => c.id === couponId)?.label ?? null,
      paid_orders: orders.length,
      applied_orders: orders.filter((o) => o.coupon_id && o.coupon_applied !== false).length,
      not_applied_orders: orders.filter((o) => o.coupon_id && o.coupon_applied === false).length,
      units_sold: orders.reduce((s, o) => s + o.quantity, 0),
      product_sales_agorot: orders.reduce((s, o) => s + o.subtotal_agorot - o.discount_agorot, 0),
      discounts_agorot: orders.reduce((s, o) => s + o.discount_agorot, 0),
      gross_collected_agorot: orders.reduce((s, o) => {
        const paid = this.payments.filter((p) => p.order_id === o.id);
        if (paid.length === 0 && o.manually_confirmed_at) return s + o.total_agorot;
        return s + paid.reduce((t, p) => t + p.amount_agorot, 0);
      }, 0),
      refunds_agorot: 0
    })).sort((a, b) => b.paid_orders - a.paid_orders);
  }

  async isAdmin(userId: string) { return this.admins.has(userId); }

  private partnerSnapshot(couponId: string | null) {
    const partnerId = this.coupons.find((c) => c.id === couponId)?.partner_id ?? null;
    const partner = this.partners.find((p) => p.id === partnerId);
    return { partner_id: partner?.id ?? null, partner_commission_percent: partner?.commission_percent ?? null };
  }

  async getPartner(id: string) { return this.partners.find((p) => p.id === id) ?? null; }
  async getPartnerByUserId(userId: string) { return this.partners.find((p) => p.user_id === userId) ?? null; }
  async getPartnerByUsername(username: string) { return this.partners.find((p) => p.username === username) ?? null; }
  async listPartners() { return [...this.partners]; }

  async createPartner(input: PartnerInput) {
    this.maybeFail('createPartner');
    if (this.partners.some((p) => p.username === input.username || p.user_id === input.user_id)) {
      throw new Error('duplicate key value violates unique constraint');
    }
    const row: PartnerRow = { ...input, id: randomUUID(), is_active: true, created_at: this.now().toISOString() };
    this.partners.push(row);
    return { ...row };
  }

  async updatePartner(id: string, patch: PartnerPatch) {
    const row = this.partners.find((p) => p.id === id);
    if (!row) throw new Error('partner_not_found');
    Object.assign(row, patch);
    return { ...row };
  }

  async setCouponPartner(couponId: string, partnerId: string | null, actor: Actor) {
    this.maybeFail('setCouponPartner');
    const coupon = this.coupons.find((c) => c.id === couponId);
    if (!coupon) throw new Error('coupon_not_found');
    const partner = partnerId ? this.partners.find((p) => p.id === partnerId) : null;
    if (partnerId && !partner) throw new Error('partner_not_found');
    if ((coupon.partner_id ?? null) === partnerId) return;
    coupon.partner_id = partnerId;
    if (partner) {
      for (const o of this.orders.filter((x) => x.coupon_id === couponId && !x.partner_id)) {
        o.partner_id = partner.id;
        o.partner_commission_percent = partner.commission_percent;
      }
    }
    this.audit.push({ coupon_id: couponId, action: partnerId ? 'assign_partner' : 'unassign_partner', actor, changes: { partner_id: partnerId } });
  }

  private partnerOrders(partnerId?: string) {
    return this.orders.filter((o) => o.partner_id && (!partnerId || o.partner_id === partnerId) &&
      o.payment_status === 'paid' && o.fulfillment_status !== 'cancelled');
  }

  private static stats(orders: OrderRow[]): PartnerStats {
    return {
      orders_count: orders.length,
      units: orders.reduce((s, o) => s + o.quantity, 0),
      sales_agorot: orders.reduce((s, o) => s + o.subtotal_agorot - o.discount_agorot, 0),
      commission_agorot: orders.reduce((s, o) =>
        s + Math.round((o.subtotal_agorot - o.discount_agorot) * o.partner_commission_percent! / 100), 0)
    };
  }

  async partnerMonthly(partnerId: string): Promise<PartnerMonthRow[]> {
    const byMonth = new Map<string, OrderRow[]>();
    for (const o of this.partnerOrders(partnerId)) {
      const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit' })
        .format(new Date(o.paid_at!));
      byMonth.set(month, [...(byMonth.get(month) ?? []), o]);
    }
    return [...byMonth.entries()].sort(([a], [b]) => b.localeCompare(a))
      .map(([month, orders]) => ({ month, ...MemoryStore.stats(orders) }));
  }

  async partnerTotals(): Promise<PartnerTotalsRow[]> {
    const ids = [...new Set(this.partnerOrders().map((o) => o.partner_id!))];
    return ids.map((id) => ({ partner_id: id, ...MemoryStore.stats(this.partnerOrders(id)) }));
  }

  pushSubscriptions: PushSubscriptionRow[] = [];

  async savePushSubscription(userId: string, input: PushSubscriptionInput) {
    this.pushSubscriptions = this.pushSubscriptions.filter((s) => s.endpoint !== input.endpoint);
    this.pushSubscriptions.push({ id: randomUUID(), user_id: userId, ...input });
  }

  async deletePushSubscription(endpoint: string, userId?: string) {
    this.pushSubscriptions = this.pushSubscriptions.filter((s) => s.endpoint !== endpoint || (userId !== undefined && s.user_id !== userId));
  }

  async listPushSubscriptions(userId?: string) {
    return this.pushSubscriptions.filter((s) => !userId || s.user_id === userId).map((s) => ({ ...s }));
  }

  async markPushSubscriptionUsed() {}
}
