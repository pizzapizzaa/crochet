import { describe, expect, it, vi } from 'vitest';
import type { APIContext } from 'astro';

const mocks = vi.hoisted(() => {
  const single = vi.fn(async () => ({ data: { id: 'order-id', order_number: 'ZZ-TEST' }, error: null }));
  const select = vi.fn(() => ({ single }));
  const insert = vi.fn(() => ({ select }));
  return { insert, admin: { from: vi.fn(() => ({ insert })) } };
});

vi.mock('../src/lib/supabaseAdmin', () => ({ getSupabaseAdmin: () => mocks.admin }));
vi.mock('../src/lib/auth', () => ({ setOrderReceiptAccess: () => true }));
vi.mock('../src/lib/rateLimit', () => ({
  consumeRateLimit: async () => true,
  rateLimitResponse: () => null,
}));
vi.mock('../src/lib/orders', () => ({
  orderNumber: () => 'ZZ-TEST',
  parseLines: () => [{ kind: 'made', id: 'kit', qty: 1 }],
  priceCart: async () => ({
    lines: [{ id: 'kit' }],
    units: [],
    subtotal: 10,
    shipping: 8,
    total: 18,
    problems: [],
  }),
}));

import { POST } from '../src/pages/api/shop/order-create';

const checkout = (country: string) => ({
  request: new Request('http://localhost/api/shop/order-create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Customer',
      email: 'customer@example.com',
      phone: '+1234567890',
      address: { line1: '123 Main Street', city: 'City', country, postcode: '' },
      lines: [{ kind: 'made', id: 'kit', qty: 1 }],
    }),
  }),
  cookies: {},
  clientAddress: '127.0.0.1',
}) as APIContext;

describe('international checkout addresses', () => {
  it('accepts and stores an address without a postal code', async () => {
    const response = await POST(checkout('Ireland'));
    expect(response.status).toBe(200);
    expect(mocks.insert).toHaveBeenLastCalledWith(expect.objectContaining({
      shipping_address: expect.objectContaining({ country: 'Ireland', postcode: '' }),
    }));
  });

  it('still requires a country', async () => {
    const response = await POST(checkout(''));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'We need a country.' });
  });
});
