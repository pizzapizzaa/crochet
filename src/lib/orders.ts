import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, MakeWithBundle, Order, Product } from './database.types';
import { completedPrice, kitHref, priceBundle, withResolvedItems } from './makes';
import { flagForAttention, logEvent } from './fulfilment';

/*
 * Where a basket turns into money.
 *
 * The browser sends nothing but { kind, id, qty, omit }. Names, prices, stock and the
 * bundle discount are all read back out of the database here, every time — so a
 * hand-edited localStorage buys nothing it should not. A kit bought completed
 * ('made') is priced from the kit's own completed price. Bundles are priced
 * through priceBundle(), the same function the make page and the POS quote
 * from, which is the only way those three can agree.
 */

type Admin = SupabaseClient<Database>;

/** Free over the threshold — the promise already printed on the product page. */
export const SHIPPING_FLAT = 8;
export const FREE_SHIPPING_OVER = 80;
export const CURRENCY = 'USD';

/*
 * The catalogue is priced in USD but payOS settles in VND, so the total is
 * converted at the moment of payment. This rate is a business decision, not a
 * live market feed: it is deliberately a constant you set, so a customer is
 * never quoted one number and charged another because a rate moved mid-basket.
 *
 * Override with VND_PER_USD in .env. Revisit it when the rate drifts enough to
 * matter — a few percent either way is the margin you are absorbing.
 */
export const VND_PER_USD = Number(import.meta.env.VND_PER_USD ?? 26_000);

/** VND has no minor unit, and payOS takes whole dong only. */
export const usdToVnd = (usd: number) => Math.round(usd * VND_PER_USD);

export interface RequestedLine {
  /**
   * 'bundle' is a kit to make; 'made' is the same kit bought as the completed
   * product. 'product' only arrives from a basket saved before loose products
   * stopped being sold.
   */
  kind: 'product' | 'bundle' | 'made';
  id: string;
  qty: number;
  /** Product ids to leave out of the kit, sorted. */
  omit: string[];
}

/** A line as the customer will see it on the order — priced, named, fixed. */
export interface PricedLine {
  /** A kit, or a kit bought completed ('made'). 'product' survives only on older orders. */
  kind: 'product' | 'bundle' | 'made';
  /** The same key the basket uses: kit and what was left out, together. Absent on older orders. */
  key?: string;
  id: string;
  /** What the customer left out of the kit, by name, for the receipt and the packing slip. */
  omitted?: string[];
  name: string;
  slug: string;
  href: string;
  image: string | null;
  /** Price for one of this line. A bundle's is the discounted whole. */
  unitPrice: number;
  qty: number;
  lineTotal: number;
  /** For a bundle, what the parts would have cost bought separately. */
  compareAt: number | null;
}

/** A line's name with what was left out of it, for anywhere a line is written as plain text. */
export const lineLabel = (line: Pick<PricedLine, 'name' | 'omitted'> & Partial<Pick<PricedLine, 'kind'>>) =>
  line.kind === 'made'
    ? `${line.name} (completed product)`
    : line.omitted?.length
      ? `${line.name} (without ${line.omitted.join(', ')})`
      : line.name;

/** One product and how many of it this basket draws off the shelf. */
export interface Unit {
  product_id: string;
  quantity: number;
}

export interface Problem {
  id: string;
  name: string;
  /** `gone` covers deleted and unpublished alike — from outside they look the same. */
  reason: 'gone' | 'stock';
  message: string;
}

export interface PricedCart {
  lines: PricedLine[];
  units: Unit[];
  subtotal: number;
  shipping: number;
  total: number;
  problems: Problem[];
}

const money = (n: number) => Math.round(n * 100) / 100;

/** Anything that is not a positive whole number of things is one thing. */
function cleanQty(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(99, Math.floor(n));
}

/** Matches lineKey in lib/cart.ts, so a priced line can be found in the basket it came from. */
const lineKeyOf = (kind: string, id: string, omit: string[]) => `${kind}:${id}:${omit.join(',')}`;

/** Accepts whatever arrived over the wire and keeps only what looks like a line. */
export function parseLines(input: unknown): RequestedLine[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const lines: RequestedLine[] = [];

  for (const raw of input.slice(0, 50)) {
    if (!raw || typeof raw !== 'object') continue;
    const { kind, id, qty, omit } = raw as Record<string, unknown>;
    if (kind !== 'product' && kind !== 'bundle' && kind !== 'made') continue;
    if (typeof id !== 'string' || !id) continue;

    // Nothing can be left out of a finished piece.
    const cleanOmit = Array.isArray(omit) && kind !== 'made'
      ? [...new Set(omit.filter((o): o is string => typeof o === 'string' && o.length > 0))].sort().slice(0, 30)
      : [];

    // A repeated line would otherwise be priced twice.
    const key = lineKeyOf(kind, id, cleanOmit);
    if (seen.has(key)) continue;
    seen.add(key);

    lines.push({ kind, id, qty: cleanQty(qty), omit: cleanOmit });
  }

  return lines;
}

export const shippingFor = (subtotal: number) =>
  subtotal <= 0 || subtotal >= FREE_SHIPPING_OVER ? 0 : SHIPPING_FLAT;

/**
 * Price a basket against the live catalogue.
 *
 * Lines that no longer exist are dropped and reported rather than silently
 * skipped, so the cart can say "this sold out" instead of just quietly costing
 * less than it did a moment ago.
 */
export async function priceCart(admin: Admin, requested: RequestedLine[]): Promise<PricedCart> {
  const makeIds = [...new Set(requested.filter((l) => l.kind !== 'product').map((l) => l.id))];

  const makeRes = makeIds.length
    ? await admin
        .from('makes')
        .select('*, items:make_items(*, product:products(*))')
        .in('id', makeIds)
        .eq('is_active', true)
    : { data: [] as unknown[] };

  const makes = new Map(
    ((makeRes.data ?? []) as unknown as Record<string, unknown>[]).map((row) => {
      const make = withResolvedItems(row);
      return [make.id, make];
    }),
  );

  const lines: PricedLine[] = [];
  const problems: Problem[] = [];
  // Two lines can share a product — the same kit with and without its hook —
  // so demand is totalled per product before it is checked against the shelf.
  const demand = new Map<string, number>();

  for (const line of requested) {
    // The shop sells kits only. A loose product can still arrive from a tab
    // opened before that changed; it is turned away, not quietly priced.
    if (line.kind === 'product') {
      problems.push({
        id: line.id,
        name: 'An item',
        reason: 'gone',
        message: 'Single items are no longer sold on their own. They come in our makes and bundles. It has been taken out of your basket.',
      });
      continue;
    }

    const make = makes.get(line.id);
    if (!make) {
      problems.push({
        id: line.id,
        name: 'A kit',
        reason: 'gone',
        message: 'This kit is no longer available, so it has been taken out of your basket.',
      });
      continue;
    }

    if (line.kind === 'made') {
      const price = completedPrice(make);
      if (price === null) {
        problems.push({
          id: line.id,
          name: make.title,
          reason: 'gone',
          message: `“${make.title}” is no longer offered as a completed product, so it has been taken out of your basket.`,
        });
        continue;
      }

      const unitPrice = money(price);
      lines.push({
        kind: 'made',
        key: lineKeyOf('made', make.id, []),
        id: make.id,
        name: make.title,
        slug: make.slug,
        href: kitHref(make),
        image: make.image_url,
        unitPrice,
        qty: line.qty,
        lineTotal: money(unitPrice * line.qty),
        compareAt: null,
      });

      // A finished piece is made to order, so it neither waits on the shelf
      // count of its materials nor draws them down. Someone buying a bag
      // should never be told that a yarn has run out.
      continue;
    }

    // Only items marked as skippable are ever left out, whatever the basket asks.
    const pricing = priceBundle(make, make.items, line.omit);
    if (pricing.included.length === 0) {
      problems.push({
        id: line.id,
        name: make.title,
        reason: 'gone',
        message: `“${make.title}” has no materials listed yet, so it cannot be bought.`,
      });
      continue;
    }

    const omit = pricing.omitted.map((i) => i.product_id).sort();
    const unitPrice = money(pricing.bundlePrice);
    lines.push({
      kind: 'bundle',
      key: lineKeyOf('bundle', make.id, omit),
      id: make.id,
      omitted: pricing.omitted.map((i) => i.product.name),
      name: make.title,
      slug: make.slug,
      href: kitHref(make),
      image: make.image_url,
      unitPrice,
      qty: line.qty,
      lineTotal: money(unitPrice * line.qty),
      compareAt: pricing.savings > 0 ? money(pricing.itemsSubtotal) : null,
    });

    for (const item of pricing.included) {
      const wanted = Number(item.quantity) * line.qty;
      demand.set(item.product_id, (demand.get(item.product_id) ?? 0) + wanted);
    }
  }

  // Stock is checked once per product against the total demand, so two lines
  // that each fit but together do not are caught.
  const units: Unit[] = [];
  for (const [productId, quantity] of demand) {
    const rounded = Math.ceil(quantity);
    units.push({ product_id: productId, quantity: rounded });

    const product = findInBundles(makes, productId);
    if (product && product.stock < rounded) {
      problems.push({
        id: productId,
        name: product.name,
        reason: 'stock',
        message:
          product.stock === 0
            ? `“${product.name}” has sold out.`
            : `There is not enough of “${product.name}” left for your basket. Try a smaller quantity.`,
      });
    }
  }

  const subtotal = money(lines.reduce((sum, l) => sum + l.lineTotal, 0));
  const shipping = shippingFor(subtotal);

  return { lines, units, subtotal, shipping, total: money(subtotal + shipping), problems };
}

/** A bundle's components are only loaded through the make, not the product map. */
function findInBundles(makes: Map<string, MakeWithBundle>, productId: string): Product | null {
  for (const make of makes.values()) {
    const item = make.items.find((i) => i.product_id === productId);
    if (item) return item.product;
  }
  return null;
}

/*
 * Order numbers.
 *
 * Deliberately not sequential: an order number goes in an email and gets read
 * out over the phone, and a guessable one would let anyone with a customer's
 * address walk the catalogue of everything else that has been sold. The
 * alphabet drops the characters people misread aloud — no O/0, no I/1/L.
 */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function orderNumber(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  let code = '';
  for (const byte of bytes) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  return `ZZ-${code}`;
}

/**
 * An order number on its own is not a credential — it is printed on packing
 * slips and forwarded in emails. Pairing it with the address the order was
 * placed under is what makes a lookup safe, so the two always travel together.
 */
export async function findOrder(
  admin: Admin,
  number: string,
  email: string,
): Promise<Order | null> {
  const trimmed = number.trim().toUpperCase();
  const address = email.trim().toLowerCase();
  if (!trimmed || !address) return null;

  const exactAddressPattern = address.replace(/[\\%_]/g, '\\$&');

  const { data } = await admin
    .from('orders')
    .select('*')
    .eq('order_number', trimmed)
    .ilike('customer_email', exactAddressPattern)
    .maybeSingle();

  return (data as Order) ?? null;
}

/** The snapshot stored on the order row. See the column comment in shop-schema.sql. */
export interface OrderItems {
  lines: PricedLine[];
  units: Unit[];
}

export function orderItems(order: Order): OrderItems {
  const raw = order.items as unknown as Partial<OrderItems> | null;
  return { lines: raw?.lines ?? [], units: raw?.units ?? [] };
}

/** A unit of stock with enough about it to actually go and find the thing. */
export interface PickLine extends Unit {
  name: string;
  slug: string | null;
  /** Where it sits in the shelf list, when the supplier gave it a code. */
  sku: string | null;
  image: string | null;
  /** How many are left after this order — a heads-up while picking. */
  stock: number | null;
  /** True when the product has since been deleted from the catalogue. */
  missing: boolean;
}

/**
 * Turn the order's stock snapshot into something a person can pick from.
 *
 * `units` is stored as product ids and counts, which is exactly right for
 * drawing stock down and useless for standing in front of a shelf. A bundle
 * line hides its components entirely, so without this the picking list for a
 * bundle order is a single row saying "1 × Cosy Blanket Kit" and no clue what
 * goes in the box.
 *
 * A product deleted since the order was placed still gets a row — it was sold
 * and it has to be found — flagged so the gap is obvious rather than silent.
 */
export async function pickList(admin: Admin, units: Unit[]): Promise<PickLine[]> {
  if (units.length === 0) return [];

  const { data } = await admin
    .from('products')
    .select('id, name, slug, images, stock, supplier_sku')
    .in(
      'id',
      units.map((u) => u.product_id),
    );

  type Row = Pick<Product, 'id' | 'name' | 'slug' | 'images' | 'stock' | 'supplier_sku'>;
  const byId = new Map(((data ?? []) as Row[]).map((p) => [p.id, p]));

  return units
    .map((unit) => {
      const product = byId.get(unit.product_id);
      return {
        ...unit,
        name: product?.name ?? 'Deleted product',
        slug: product?.slug ?? null,
        sku: product?.supplier_sku ?? null,
        image: product?.images?.[0] ?? null,
        stock: product?.stock ?? null,
        missing: !product,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export interface ShippingAddress {
  line1: string;
  line2: string;
  city: string;
  region: string;
  postcode: string;
  country: string;
}

export function shippingAddress(order: Order): ShippingAddress {
  const raw = (order.shipping_address ?? {}) as Partial<ShippingAddress>;
  return {
    line1: raw.line1 ?? '',
    line2: raw.line2 ?? '',
    city: raw.city ?? '',
    region: raw.region ?? '',
    postcode: raw.postcode ?? '',
    country: raw.country ?? '',
  };
}

export type SettleResult = 'paid' | 'needs-attention';

/*
 * Turn a confirmed payment into a paid order. Provider-agnostic on purpose:
 * whatever takes the money hands over an order id and a reference, and the
 * rest is the same work every time.
 *
 * Two callers race this by design — the provider's webhook and the customer
 * landing back on the receipt. The webhook is the one that must always work,
 * since it fires whether or not the browser survives the round trip; the page
 * calls it too so nobody watches "awaiting payment" on something they just
 * paid for. commit_order is idempotent, so whichever arrives first wins.
 */
export async function settleOrder(
  admin: Admin,
  orderId: string,
  reference: string | null,
  actor = 'system',
): Promise<SettleResult> {
  const { error } = await admin.rpc('commit_order', {
    p_order_id: orderId,
    p_payment_ref: reference ?? '',
  });

  if (!error) {
    await logEvent(admin, {
      orderId,
      kind: 'payment',
      message: reference
        ? `Payment confirmed (${reference}) and stock drawn down.`
        : 'Payment confirmed and stock drawn down.',
      actor,
    });
    return 'paid';
  }

  /*
   * Money in, stock not moved — someone bought the last one while this customer
   * was scanning the QR code. The payment is real and must not be denied, so
   * the order is marked paid anyway and flagged for a human, who can either
   * restock the shelf and draw it down again or refund it. Both of those are
   * buttons on the order page; neither happens on its own.
   */
  console.error('commit_order failed', orderId, error.message);

  const { data } = await admin
    .from('orders')
    .select('id, customer_note')
    .eq('id', orderId)
    .maybeSingle();

  await admin
    .from('orders')
    .update({
      payment_status: 'paid',
      payment_reference: reference,
      paid_at: new Date().toISOString(),
    })
    .eq('id', orderId);

  await flagForAttention(
    admin,
    { id: orderId, customer_note: data?.customer_note ?? null },
    'Paid, but the stock could not be drawn down — something sold out mid-payment.',
    `⚠ Stock not adjusted: ${error.message}`,
  );

  return 'needs-attention';
}

/** One line per row, blanks dropped — for printing on a label or a POS card. */
export function formatAddress(address: ShippingAddress): string[] {
  return [
    address.line1,
    address.line2,
    [address.city, address.region].filter(Boolean).join(', '),
    address.postcode,
    address.country,
  ].filter(Boolean);
}
