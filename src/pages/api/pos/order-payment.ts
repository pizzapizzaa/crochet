export const prerender = false;

import type { APIRoute } from 'astro';
import { guardApi } from '../../../lib/auth';
import { getSupabaseAdmin } from '../../../lib/supabaseAdmin';
import { settleOrder } from '../../../lib/orders';
import { nullableStr, safeNext, str, withFlash } from '../../../lib/posForms';
import type { Order } from '../../../lib/database.types';

/** Record a Wise transfer after staff have verified it arrived in the account. */
export const POST: APIRoute = async ({ request, cookies, redirect }) => {
  const denied = guardApi(cookies);
  if (denied) return denied;

  const form = await request.formData();
  const id = str(form, 'id');
  const reference = nullableStr(form, 'reference');
  const back = safeNext(form, '/pos/orders');

  const admin = getSupabaseAdmin();
  if (!admin) return redirect(withFlash(back, 'error', 'Supabase is not connected.'));
  if (!id) return redirect(withFlash(back, 'error', 'No order was named.'));

  const { data, error } = await admin.from('orders').select('*').eq('id', id).maybeSingle();
  const order = data as Order | null;
  if (error || !order) {
    return redirect(withFlash(back, 'error', 'That order no longer exists.'));
  }
  if (order.payment_provider !== 'wise_bank_transfer') {
    return redirect(withFlash(back, 'error', 'This order is not awaiting a Wise bank transfer.'));
  }
  if (order.payment_status !== 'unpaid' || order.status === 'cancelled') {
    return redirect(withFlash(back, 'error', `This order is ${order.payment_status} and cannot be marked paid.`));
  }

  const result = await settleOrder(admin, order.id, reference, 'staff');
  return redirect(
    withFlash(
      back,
      result === 'paid' ? 'ok' : 'error',
      result === 'paid'
        ? 'Transfer recorded and stock drawn down.'
        : 'Payment recorded, but stock needs attention.',
    ),
  );
};
