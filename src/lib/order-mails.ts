import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { sendMail } from '@/lib/mail';
import { isEmailConfigured } from '@/lib/env';
import { formatRsd } from '@/lib/format';
import { resolveMediaUrl } from '@/lib/admin/media';
import {
  absoluteUrl, confirmedMail, receivedMail, shippedMail, type MailItem, type MailOrder,
} from '@/lib/email-templates';

type Row = Record<string, any>;

const ITEM_SELECT =
  '*, product:products(short_description, dimensions, media:product_media(url, kind, is_cover, sort_order, variant_id)),' +
  ' variant:product_variants(main_image, dimensions)';

function itemImage(i: Row): string | null {
  const v = i.variant?.main_image as string | undefined;
  if (v) return absoluteUrl(resolveMediaUrl(v));
  const media = ((i.product?.media ?? []) as Row[])
    .filter((m) => m.kind === 'image')
    .sort((a, b) =>
      Number(b.variant_id === i.variant_id) - Number(a.variant_id === i.variant_id) ||
      Number(b.is_cover) - Number(a.is_cover) ||
      a.sort_order - b.sort_order);
  return media[0] ? absoluteUrl(resolveMediaUrl(media[0].url)) : null;
}

function oneLine(s: string | null | undefined, max = 70): string | null {
  if (!s) return null;
  const t = s.replace(/\s+/g, ' ').trim();
  if (!t) return null;
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

function toMailOrder(o: Row): MailOrder {
  const items: MailItem[] = ((o.items ?? []) as Row[]).map((i) => {
    const dims = i.variant?.dimensions || i.product?.dimensions;
    return {
      name: i.product_name,
      subtitle: oneLine(i.product?.short_description),
      details: [dims, i.finish_name, `Količina: ${i.quantity}`].filter(Boolean).join(' | '),
      price: i.line_total_rsd === null ? 'Cena na upit' : formatRsd(Number(i.line_total_rsd)),
      image: itemImage(i),
    };
  });
  return {
    reference: o.reference,
    fullName: o.full_name,
    address: o.address,
    postalCode: o.postal_code,
    city: o.city,
    phone: o.phone,
    payment: o.payment,
    subtotal: Number(o.subtotal_rsd),
    delivery: Number(o.delivery_rsd),
    total: Number(o.total_rsd),
    items,
  };
}

/**
 * 01 — Porudžbina je primljena. Poziva se odmah posle upisa porudžbine.
 * Ne baca grešku: porudžbina je već sačuvana i kupac ne sme da dobije grešku zbog mejla.
 */
export async function sendReceivedMail(sb: SupabaseClient, orderId: string): Promise<void> {
  if (!isEmailConfigured) {
    console.info('[mail 01] preskočeno — SMTP nije konfigurisan');
    return;
  }
  try {
    let { data: order, error } = await sb
      .from('orders').select(`*, items:order_items(${ITEM_SELECT})`).eq('id', orderId).single();
    if (error) {
      // Rezerva ako ugnježdeni upit ne prođe — mejl ide bez fotografija.
      console.error('[mail 01] upit sa slikama nije uspeo, šaljem bez njih', error);
      ({ data: order, error } = await sb
        .from('orders').select('*, items:order_items(*)').eq('id', orderId).single());
    }
    if (error || !order) throw error ?? new Error('Porudžbina nije pronađena.');

    const mail = receivedMail(toMailOrder(order));
    await sendMail({ to: order.email, ...mail });
    await sb.from('orders').update({ received_mail_sent_at: new Date().toISOString() }).eq('id', orderId);
  } catch (err) {
    console.error('[mail 01] slanje nije uspelo', err);
  }
}

/** 02 — Porudžbina je prihvaćena. Baca grešku ako slanje ne uspe. */
export async function sendConfirmedMail(order: Row): Promise<void> {
  const mail = confirmedMail({ reference: order.reference, fullName: order.full_name });
  await sendMail({ to: order.email, ...mail });
}

/** 03 — Porudžbina je poslata, sa fiskalnim računom u prilogu. Baca grešku ako slanje ne uspe. */
export async function sendShippedMail(order: Row, trackingNumber: string, receipt: Buffer): Promise<void> {
  const mail = shippedMail({
    reference: order.reference,
    fullName: order.full_name,
    trackingNumber,
    payment: order.payment,
    total: Number(order.total_rsd),
  });
  await sendMail({
    to: order.email,
    ...mail,
    attachments: [{
      filename: `Fiskalni-racun-${order.reference}.pdf`,
      content: receipt,
      contentType: 'application/pdf',
    }],
  });
}
