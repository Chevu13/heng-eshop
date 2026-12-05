'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireAdmin } from '@/lib/auth';
import { createAdminSupabase, createServerSupabase } from '@/lib/supabase/server';
import { sendMail } from '@/lib/mail';
import { sendConfirmedMail, sendShippedMail } from '@/lib/order-mails';
import { isEmailConfigured, SITE_URL } from '@/lib/env';
import { sanitize, mediaType, MAX_UPLOAD_BYTES } from '@/lib/validation';
import { slugify } from '@/lib/format';
import { publicMediaUrl, resolveMediaUrl } from '@/lib/admin/media';
import { ASSET_MANIFEST } from '@/lib/data/asset-manifest';
import { ARTICLE_CATEGORIES, ARTICLES, type Article, type ArticleCategory } from '@/lib/data/articles';

export interface ActionResult { ok: boolean; message: string; urls?: string[] }

const OK = (message: string): ActionResult => ({ ok: true, message });
const FAIL = (message: string): ActionResult => ({ ok: false, message });

async function client() {
  await requireAdmin();
  const sb = createServerSupabase();
  if (!sb) throw new Error('Supabase nije konfigurisan.');
  return sb;
}

function revalidateStore() {
  revalidatePath('/', 'layout');
}

const str = (fd: FormData, key: string, max = 4000): string | null => {
  const v = fd.get(key);
  if (typeof v !== 'string' || !v.trim()) return null;
  return sanitize(v, max);
};
const num = (fd: FormData, key: string): number | null => {
  const v = fd.get(key);
  if (typeof v !== 'string' || !v.trim()) return null;
  const n = Number(v.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};
const bool = (fd: FormData, key: string): boolean => fd.get(key) === 'on' || fd.get(key) === 'true';

// ==================== PROIZVODI ====================

export async function saveProduct(id: string | null, fd: FormData): Promise<ActionResult> {
  const sb = await client();

  const name = str(fd, 'name', 160);
  if (!name) return FAIL('Naziv proizvoda je obavezan.');

  const slug = slugify(str(fd, 'slug', 160) ?? name);
  if (!slug) return FAIL('Slug nije ispravan.');

  const priceOnRequest = bool(fd, 'price_on_request');
  const price = num(fd, 'price_rsd');
  const salePrice = num(fd, 'sale_price_rsd');

  if (!priceOnRequest && price === null) {
    return FAIL('Unesite redovnu cenu ili uključite „Nije na stanju”.');
  }
  if (salePrice !== null && price !== null && salePrice >= price) {
    return FAIL('Akcijska cena mora biti niža od redovne.');
  }

  const payload = {
    name,
    slug,
    category_id: str(fd, 'category_id', 60),
    short_description: str(fd, 'short_description', 400),
    description: str(fd, 'description', 8000),
    technical_info: str(fd, 'technical_info', 4000),
    installation_info: str(fd, 'installation_info', 4000),
    delivery_info: str(fd, 'delivery_info', 2000),
    material: str(fd, 'material', 200),
    dimensions: str(fd, 'dimensions', 200),
    sku: str(fd, 'sku', 60),
    price_rsd: priceOnRequest ? null : price,
    sale_price_rsd: priceOnRequest ? null : salePrice,
    sale_starts_at: str(fd, 'sale_starts_at', 40),
    sale_ends_at: str(fd, 'sale_ends_at', 40),
    price_on_request: priceOnRequest,
    tags: (str(fd, 'tags', 300) ?? '').split(',').map((t) => t.trim()).filter(Boolean),
    is_featured: bool(fd, 'is_featured'),
    is_published: bool(fd, 'is_published'),
    sort_order: Math.trunc(num(fd, 'sort_order') ?? 0),
    seo_title: str(fd, 'seo_title', 160),
    seo_description: str(fd, 'seo_description', 300),
    og_image: str(fd, 'og_image', 500),
  };

  if (id) {
    const { error } = await sb.from('products').update(payload).eq('id', id);
    if (error) {
      return FAIL(error.code === '23505' ? 'Slug već postoji.' : 'Izmena nije sačuvana.');
    }
    revalidateStore();
    return OK('Proizvod je sačuvan.');
  }

  const { data, error } = await sb.from('products').insert(payload).select('id').single();
  if (error || !data) {
    return FAIL(error?.code === '23505' ? 'Slug već postoji.' : 'Proizvod nije kreiran.');
  }
  revalidateStore();
  redirect(`/admin/proizvodi/${data.id}`);
}

export async function togglePublished(id: string, next: boolean): Promise<ActionResult> {
  const sb = await client();
  const { error } = await sb.from('products').update({ is_published: next }).eq('id', id);
  if (error) return FAIL('Status nije promenjen.');
  revalidateStore();
  return OK(next ? 'Proizvod je objavljen.' : 'Proizvod je povučen sa sajta.');
}

export async function toggleFeatured(id: string, next: boolean): Promise<ActionResult> {
  const sb = await client();
  const { error } = await sb.from('products').update({ is_featured: next }).eq('id', id);
  if (error) return FAIL('Status nije promenjen.');
  revalidateStore();
  return OK(next ? 'Proizvod je izdvojen.' : 'Proizvod više nije izdvojen.');
}

export async function archiveProduct(id: string, next: boolean): Promise<ActionResult> {
  const sb = await client();
  const { error } = await sb
    .from('products')
    .update({ is_archived: next, is_published: next ? false : undefined })
    .eq('id', id);
  if (error) return FAIL('Arhiviranje nije uspelo.');
  revalidateStore();
  return OK(next ? 'Proizvod je arhiviran.' : 'Proizvod je vraćen iz arhive.');
}

export async function duplicateProduct(id: string): Promise<ActionResult> {
  const sb = await client();

  const { data: source } = await sb
    .from('products').select('*, variants:product_variants(*), media:product_media(*)')
    .eq('id', id).maybeSingle();
  if (!source) return FAIL('Proizvod nije pronađen.');

  const src = source as Record<string, unknown> & {
    variants: Record<string, unknown>[]; media: Record<string, unknown>[];
  };
  const { id: _id, created_at, updated_at, variants, media, ...rest } = src;
  void _id; void created_at; void updated_at;

  const { data: copy, error } = await sb
    .from('products')
    .insert({
      ...rest,
      name: `${String(rest.name)} (kopija)`,
      slug: `${String(rest.slug)}-kopija-${Date.now().toString(36)}`,
      is_published: false,
      is_featured: false,
    })
    .select('id').single();
  if (error || !copy) return FAIL('Kopija nije napravljena.');

  const variantMap = new Map<string, string>();
  for (const v of variants ?? []) {
    const { id: vid, product_id, created_at: vc, updated_at: vu, ...vRest } = v;
    void product_id; void vc; void vu;
    const { data: newVariant } = await sb
      .from('product_variants').insert({ ...vRest, product_id: copy.id }).select('id').single();
    if (newVariant) variantMap.set(String(vid), newVariant.id as string);
  }

  if (media?.length) {
    await sb.from('product_media').insert(
      media.map((m) => {
        const { id: mid, product_id, created_at: mc, variant_id, ...mRest } = m;
        void mid; void product_id; void mc;
        return {
          ...mRest,
          product_id: copy.id,
          variant_id: variant_id ? (variantMap.get(String(variant_id)) ?? null) : null,
        };
      }),
    );
  }

  revalidateStore();
  redirect(`/admin/proizvodi/${copy.id}`);
}

export async function deleteProduct(id: string): Promise<ActionResult> {
  const sb = await client();
  const { error } = await sb.from('products').delete().eq('id', id);
  if (error) return FAIL('Brisanje nije uspelo. Proizvod je možda vezan za porudžbinu.');
  revalidateStore();
  redirect('/admin/proizvodi');
}

export async function reorderProduct(id: string, sortOrder: number): Promise<ActionResult> {
  const sb = await client();
  const { error } = await sb.from('products').update({ sort_order: sortOrder }).eq('id', id);
  if (error) return FAIL('Redosled nije sačuvan.');
  revalidateStore();
  return OK('Redosled je sačuvan.');
}

// ==================== VARIJANTE ====================

export async function saveVariant(
  productId: string, variantId: string | null, fd: FormData,
): Promise<ActionResult> {
  const sb = await client();

  const finishName = str(fd, 'finish_name', 80);
  if (!finishName) return FAIL('Naziv obrade je obavezan.');

  const payload = {
    product_id: productId,
    finish_name: finishName,
    finish_code: slugify(str(fd, 'finish_code', 80) ?? finishName),
    finish_swatch: str(fd, 'finish_swatch', 200),
    sku: str(fd, 'sku', 60),
    price_rsd: num(fd, 'price_rsd'),
    sale_price_rsd: num(fd, 'sale_price_rsd'),
    dimensions: str(fd, 'dimensions', 120),
    main_image: str(fd, 'main_image', 500),
    is_active: bool(fd, 'is_active'),
    sort_order: Math.trunc(num(fd, 'sort_order') ?? 0),
  };

  const query = variantId
    ? sb.from('product_variants').update(payload).eq('id', variantId)
    : sb.from('product_variants').insert(payload);

  const { error } = await query;
  if (error) {
    return FAIL(error.code === '23505' ? 'Ta obrada već postoji na proizvodu.' : 'Varijanta nije sačuvana.');
  }
  revalidateStore();
  revalidatePath(`/admin/proizvodi/${productId}`);
  return OK('Varijanta je sačuvana.');
}

export async function deleteVariant(productId: string, variantId: string): Promise<ActionResult> {
  const sb = await client();
  const { error } = await sb.from('product_variants').delete().eq('id', variantId);
  if (error) return FAIL('Varijanta nije obrisana.');
  revalidateStore();
  revalidatePath(`/admin/proizvodi/${productId}`);
  return OK('Varijanta je obrisana.');
}

// ==================== MEDIJI ====================

export async function uploadMedia(fd: FormData): Promise<ActionResult> {
  const sb = await client();
  const files = fd.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) return FAIL('Nije izabran nijedan fajl.');
  const urls: string[] = [];

  for (const file of files) {
    if (file.size > MAX_UPLOAD_BYTES * 2.5) {
      return FAIL(`„${file.name}” je veći od dozvoljenih 25 MB.`);
    }
    const type = mediaType(file.name, file.type);
    if (!type) return FAIL(`Format fajla „${file.name}” nije podržan.`);
    const ext = file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') ?? 'bin';
    const base = slugify(file.name.replace(/\.[^.]+$/, '')) || 'medij';
    const path = `katalog/${base}-${Date.now().toString(36)}.${ext}`;

    const { error } = await sb.storage
      .from('heng-media')
      .upload(path, await file.arrayBuffer(), { contentType: type, upsert: false });
    if (error) return FAIL(`Otpremanje „${file.name}” nije uspelo.`);
    urls.push(publicMediaUrl(path));
  }

  revalidatePath('/admin/mediji');
  return { ...OK(`Otpremljeno: ${files.length} ${files.length === 1 ? 'fajl' : 'fajla'}.`), urls };
}

/** Posle otpremanja iz pregledača (MediaLibrary) osvežava listu medija. */
export async function mediaUploaded(): Promise<void> {
  await client();
  revalidatePath('/admin/mediji');
}

export interface PickerImage { url: string; name: string }

/** Sve fotografije za birač slika: otpremljene (najnovije prve) + brend materijal. */
export async function listMedia(): Promise<{ uploaded: PickerImage[]; brand: PickerImage[] }> {
  const sb = await client();
  const { data } = await sb.storage
    .from('heng-media')
    .list('katalog', { limit: 500, sortBy: { column: 'created_at', order: 'desc' } });
  return {
    uploaded: (data ?? [])
      .filter((f) => f.id && String(f.metadata?.mimetype ?? '').startsWith('image/'))
      .map((f) => ({ url: publicMediaUrl(`katalog/${f.name}`), name: f.name })),
    brand: ASSET_MANIFEST
      .filter((a) => /\.(jpe?g|png|webp|avif)$/i.test(a.path))
      .map((a) => ({ url: a.path, name: a.alt })),
  };
}

export async function deleteMediaFile(path: string): Promise<ActionResult> {
  const sb = await client();
  const { error } = await sb.storage.from('heng-media').remove([path]);
  if (error) return FAIL('Fajl nije obrisan.');
  revalidatePath('/admin/mediji');
  return OK('Fajl je obrisan.');
}

/** Više fajlova odjednom (prevlačenje u galeriju); dodaju se na kraj. */
export async function attachMediaMany(
  productId: string, urls: string[], variantId: string | null, alt: string,
): Promise<ActionResult> {
  const sb = await client();
  const clean = urls.filter((u) => typeof u === 'string' && u.trim()).slice(0, 50);
  if (!clean.length) return FAIL('Nema fajlova za dodavanje.');

  const { data: last } = await sb
    .from('product_media').select('sort_order').eq('product_id', productId)
    .order('sort_order', { ascending: false }).limit(1);
  const start = (last?.[0]?.sort_order ?? -1) + 1;

  const { error } = await sb.from('product_media').insert(clean.map((u, i) => ({
    product_id: productId,
    variant_id: variantId || null,
    url: sanitize(u, 500),
    kind: /\.(mp4|webm)(\?|$)/i.test(u) ? 'video' : 'image',
    alt: sanitize(alt, 240) || null,
    is_cover: false,
    sort_order: start + i,
  })));
  if (error) return FAIL('Fotografije nisu dodate.');

  revalidateStore();
  revalidatePath(`/admin/proizvodi/${productId}`);
  return OK(clean.length === 1 ? 'Fotografija je dodata.' : `Dodato fotografija: ${clean.length}.`);
}

/** Čuva redosled galerije; prva fotografija postaje naslovna (kartica u katalogu). */
export async function reorderMedia(productId: string, ids: string[]): Promise<ActionResult> {
  const sb = await client();
  for (const [i, id] of ids.entries()) {
    const { error } = await sb
      .from('product_media').update({ sort_order: i, is_cover: i === 0 })
      .eq('id', id).eq('product_id', productId);
    if (error) return FAIL('Redosled nije sačuvan.');
  }
  revalidateStore();
  revalidatePath(`/admin/proizvodi/${productId}`);
  return OK('Redosled je sačuvan.');
}

export async function updateMedia(
  productId: string, mediaId: string, fd: FormData,
): Promise<ActionResult> {
  const sb = await client();
  // Redosled i naslovna se menjaju strelicama/prevlačenjem (reorderMedia).
  const { error } = await sb
    .from('product_media')
    .update({ alt: str(fd, 'alt', 240), variant_id: str(fd, 'variant_id', 60) })
    .eq('id', mediaId).eq('product_id', productId);
  if (error) return FAIL('Izmena nije sačuvana.');

  revalidateStore();
  revalidatePath(`/admin/proizvodi/${productId}`);
  return OK('Medij je ažuriran.');
}

export async function detachMedia(productId: string, mediaId: string): Promise<ActionResult> {
  const sb = await client();
  const { error } = await sb.from('product_media').delete().eq('id', mediaId);
  if (error) return FAIL('Medij nije uklonjen.');
  revalidateStore();
  revalidatePath(`/admin/proizvodi/${productId}`);
  return OK('Medij je uklonjen sa proizvoda.');
}

// ==================== KATEGORIJE ====================

export async function saveCategory(id: string | null, fd: FormData): Promise<ActionResult> {
  const sb = await client();

  const title = str(fd, 'title', 120);
  if (!title) return FAIL('Naziv kategorije je obavezan.');
  const slug = slugify(str(fd, 'slug', 120) ?? title);

  const payload = {
    title,
    slug,
    description: str(fd, 'description', 1000),
    cover_image: str(fd, 'cover_image', 500),
    sort_order: Math.trunc(num(fd, 'sort_order') ?? 0),
    is_published: bool(fd, 'is_published'),
  };

  const query = id
    ? sb.from('categories').update(payload).eq('id', id)
    : sb.from('categories').insert(payload);

  const { error } = await query;
  if (error) return FAIL(error.code === '23505' ? 'Slug već postoji.' : 'Kategorija nije sačuvana.');

  revalidateStore();
  revalidatePath('/admin/kategorije');
  return OK('Kategorija je sačuvana.');
}

export async function deleteCategory(id: string): Promise<ActionResult> {
  const sb = await client();

  const { count } = await sb
    .from('products').select('id', { count: 'exact', head: true }).eq('category_id', id);
  if ((count ?? 0) > 0) {
    return FAIL(
      `Kategorija sadrži ${count} proizvod(a). Premestite ih u drugu kategoriju pre brisanja.`,
    );
  }

  const { error } = await sb.from('categories').delete().eq('id', id);
  if (error) return FAIL('Kategorija nije obrisana.');
  revalidateStore();
  revalidatePath('/admin/kategorije');
  return OK('Kategorija je obrisana.');
}

// ==================== PORUDŽBINE ====================

export async function updateOrder(id: string, fd: FormData): Promise<ActionResult> {
  const sb = await client();
  const status = String(fd.get('status') ?? '');
  const allowed = ['nova', 'potvrdjena', 'u_pripremi', 'poslata', 'zavrsena', 'otkazana'];
  if (!allowed.includes(status)) return FAIL('Nepoznat status.');

  const { data: current } = await sb.from('orders').select('*').eq('id', id).maybeSingle();
  if (!current) return FAIL('Porudžbina nije pronađena.');

  const notifyCustomer = bool(fd, 'notify_customer');
  const tracking = str(fd, 'tracking_number', 60);
  const hasMailColumns = 'shipped_mail_sent_at' in current;
  const update: Record<string, unknown> = { status, internal_note: str(fd, 'internal_note', 2000) };
  if (hasMailColumns && tracking !== null) update.tracking_number = tracking;

  const MIGRACIJA = 'Pokrenite migraciju 0007_order_emails.sql u Supabase SQL Editor-u.';
  let mailNote = '';

  // ---- 03 Poslata: broj pošiljke + fiskalni račun su obavezni, mejl ide pre promene statusa.
  if (status === 'poslata' && notifyCustomer && !current.shipped_mail_sent_at) {
    if (!hasMailColumns) return FAIL(`Nedostaje polje za broj pošiljke. ${MIGRACIJA}`);
    if (!tracking) return FAIL('Unesite broj pošiljke pre slanja mejla.');
    if (!current.invoice_path) return FAIL('Otpremite fiskalni račun (PDF) pre slanja mejla.');
    if (!isEmailConfigured) return FAIL('Slanje mejlova nije podešeno (SMTP). Status nije promenjen.');

    const storage = createAdminSupabase();
    if (!storage) return FAIL('Nedostaje SUPABASE_SERVICE_ROLE_KEY na serveru.');
    const { data: blob, error: dlErr } = await storage.storage.from('heng-uploads').download(current.invoice_path);
    if (dlErr || !blob) return FAIL('Fiskalni račun nije pronađen u skladištu. Otpremite ga ponovo.');

    try {
      await sendShippedMail(current, tracking, Buffer.from(await blob.arrayBuffer()));
    } catch (err) {
      console.error('[mail 03] slanje nije uspelo', err);
      return FAIL('Mejl nije poslat, status nije promenjen. Proverite SMTP podešavanja.');
    }
    const now = new Date().toISOString();
    update.shipped_mail_sent_at = now;
    update.invoice_sent_at = now;
    mailNote = ` Kupcu je poslat mejl sa brojem pošiljke i fiskalnim računom (${current.email}).`;
  }

  // ---- 02 Potvrđena
  if (status === 'potvrdjena' && notifyCustomer && !current.confirmed_mail_sent_at) {
    if (!isEmailConfigured) {
      mailNote = ' Mejl kupcu nije poslat jer slanje nije podešeno (SMTP).';
    } else {
      try {
        await sendConfirmedMail(current);
      } catch (err) {
        console.error('[mail 02] slanje nije uspelo', err);
        return FAIL('Mejl nije poslat, status nije promenjen. Proverite SMTP podešavanja.');
      }
      if (hasMailColumns) update.confirmed_mail_sent_at = new Date().toISOString();
      mailNote = ` Kupcu je poslat mejl o potvrdi (${current.email}).`;
    }
  }

  const { error } = await sb.from('orders').update(update).eq('id', id);
  if (error) {
    return FAIL(mailNote
      ? `Mejl je poslat, ali porudžbina nije ažurirana. Promenite status ručno.${hasMailColumns ? '' : ` ${MIGRACIJA}`}`
      : 'Porudžbina nije ažurirana.');
  }

  revalidatePath('/admin/porudzbine');
  revalidatePath(`/admin/porudzbine/${id}`);
  return OK(`Porudžbina je ažurirana.${mailNote}`);
}

// ==================== FAKTURE ====================
// PDF se čuva u privatnom bucket-u `heng-uploads`; upis ide preko service_role
// klijenta (admin nema insert politiku na tom bucket-u), a tek posle provere admina.

export async function uploadInvoice(orderId: string, fd: FormData): Promise<ActionResult> {
  const sb = await client();
  const storage = createAdminSupabase();
  if (!storage) return FAIL('Nedostaje SUPABASE_SERVICE_ROLE_KEY na serveru.');

  const file = fd.get('invoice');
  if (!(file instanceof File) || file.size === 0) return FAIL('Izaberite PDF fakture.');
  if (file.size > MAX_UPLOAD_BYTES) return FAIL('PDF je veći od 10 MB.');
  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') return FAIL('Fajl nije PDF.');

  const { data: order } = await sb.from('orders').select('reference').eq('id', orderId).maybeSingle();
  if (!order) return FAIL('Porudžbina nije pronađena.');

  const path = `fakture/${slugify(order.reference as string)}.pdf`;
  const { error: upErr } = await storage.storage
    .from('heng-uploads')
    .upload(path, bytes, { contentType: 'application/pdf', upsert: true });
  if (upErr) return FAIL('Otpremanje fakture nije uspelo.');

  const { error } = await sb
    .from('orders').update({ invoice_path: path, invoice_sent_at: null }).eq('id', orderId);
  if (error) return FAIL('Faktura je otpremljena, ali nije vezana za porudžbinu. Da li je pokrenuta migracija 0005_invoices.sql?');

  revalidatePath(`/admin/porudzbine/${orderId}`);
  if (bool(fd, 'send')) return sendInvoice(orderId);
  return OK('Faktura je sačuvana.');
}

export async function sendInvoice(orderId: string): Promise<ActionResult> {
  const sb = await client();
  if (!isEmailConfigured) {
    return FAIL('Slanje mejlova nije podešeno (SMTP). Faktura je sačuvana, ali nije poslata.');
  }
  const storage = createAdminSupabase();
  if (!storage) return FAIL('Nedostaje SUPABASE_SERVICE_ROLE_KEY na serveru.');

  const { data: order } = await sb
    .from('orders').select('reference, full_name, email, invoice_path').eq('id', orderId).maybeSingle();
  if (!order?.invoice_path) return FAIL('Porudžbina nema fakturu.');

  const { data: blob, error: dlErr } = await storage.storage.from('heng-uploads').download(order.invoice_path);
  if (dlErr || !blob) return FAIL('Faktura nije pronađena u skladištu.');

  try {
    await sendMail({
      to: order.email,
      subject: `Faktura za porudžbinu ${order.reference} — HENG`,
      text: [
        `Poštovani/a ${order.full_name},`,
        '',
        `u prilogu vam šaljemo fakturu za porudžbinu ${order.reference}.`,
        '',
        'Hvala vam na kupovini.',
        '',
        'HENG',
        SITE_URL,
      ].join('\n'),
      attachments: [{
        filename: `Faktura-${order.reference}.pdf`,
        content: Buffer.from(await blob.arrayBuffer()),
        contentType: 'application/pdf',
      }],
    });
  } catch (err) {
    console.error('[faktura] slanje nije uspelo', err);
    return FAIL('Mejl nije poslat. Proverite SMTP podešavanja.');
  }

  await sb.from('orders').update({ invoice_sent_at: new Date().toISOString() }).eq('id', orderId);
  revalidatePath(`/admin/porudzbine/${orderId}`);
  return OK(`Faktura je poslata na ${order.email}.`);
}

export async function removeInvoice(orderId: string): Promise<ActionResult> {
  const sb = await client();
  const { data: order } = await sb.from('orders').select('invoice_path').eq('id', orderId).maybeSingle();
  if (order?.invoice_path) await sb.storage.from('heng-uploads').remove([order.invoice_path]);
  const { error } = await sb
    .from('orders').update({ invoice_path: null, invoice_sent_at: null }).eq('id', orderId);
  if (error) return FAIL('Faktura nije uklonjena.');
  revalidatePath(`/admin/porudzbine/${orderId}`);
  return OK('Faktura je uklonjena.');
}

export async function invoiceUrl(path: string): Promise<string | null> {
  const sb = await client();
  const { data } = await sb.storage.from('heng-uploads').createSignedUrl(path, 300);
  return data?.signedUrl ?? null;
}

// ==================== UPITI ====================

export async function updateInquiry(id: string, fd: FormData): Promise<ActionResult> {
  const sb = await client();
  const status = String(fd.get('status') ?? '');
  if (!['nov', 'kontaktiran', 'zavrsen'].includes(status)) return FAIL('Nepoznat status.');

  const { error } = await sb
    .from('project_inquiries')
    .update({ status, internal_note: str(fd, 'internal_note', 2000) })
    .eq('id', id);
  if (error) return FAIL('Upit nije ažuriran.');

  revalidatePath('/admin/upiti');
  return OK('Upit je ažuriran.');
}

export async function inquiryAttachmentUrl(path: string): Promise<string | null> {
  const sb = await client();
  const { data } = await sb.storage.from('heng-uploads').createSignedUrl(path, 300);
  return data?.signedUrl ?? null;
}

// ==================== POČETNA STRANA ====================

export async function saveSection(id: string, fd: FormData): Promise<ActionResult> {
  const sb = await client();

  const raw = String(fd.get('content') ?? '{}');
  let content: unknown;
  try {
    content = JSON.parse(raw);
  } catch {
    return FAIL('Sadržaj nije ispravan JSON. Proverite zareze i navodnike.');
  }

  const { error } = await sb
    .from('homepage_sections')
    .update({
      title: str(fd, 'title', 120),
      is_visible: bool(fd, 'is_visible'),
      sort_order: Math.trunc(num(fd, 'sort_order') ?? 0),
      content,
    })
    .eq('id', id);
  if (error) return FAIL('Sekcija nije sačuvana.');

  revalidateStore();
  revalidatePath('/admin/pocetna');
  return OK('Sekcija je sačuvana.');
}

// ==================== U PROSTORU (članci) ====================
// Čuvaju se kao red `articles` u homepage_sections, pa ne treba
// nova tabela ni RLS — važe postojeće politike „pocetna: admin upis”.

type Sb = Awaited<ReturnType<typeof client>>;

async function readItems<T>(sb: Sb, key: string, fallback: T[]): Promise<T[]> {
  const { data } = await sb.from('homepage_sections').select('content').eq('key', key).maybeSingle();
  return data ? (((data.content as { items?: T[] }).items) ?? []) : fallback;
}

async function writeItems(sb: Sb, key: string, title: string, items: unknown[]): Promise<boolean> {
  const { error } = await sb.from('homepage_sections').upsert(
    // Red mora biti vidljiv: javni sajt čita samo vidljive sekcije.
    { key, title, is_visible: true, content: { items } },
    { onConflict: 'key' },
  );
  if (error) return false;
  revalidateStore();
  revalidatePath('/admin/u-prostoru');
  return true;
}

export async function saveArticle(originalSlug: string | null, fd: FormData): Promise<ActionResult> {
  const sb = await client();

  const title = str(fd, 'title', 160);
  if (!title) return FAIL('Naslov je obavezan.');
  const slug = slugify(str(fd, 'slug', 160) ?? title);
  if (!slug) return FAIL('Slug nije ispravan.');
  const category = String(fd.get('category') ?? '') as ArticleCategory;
  if (!ARTICLE_CATEGORIES.some((c) => c.slug === category)) return FAIL('Izaberite kategoriju.');
  const date = str(fd, 'date', 10);
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return FAIL('Datum nije ispravan.');
  const media = str(fd, 'mediaUrl', 500);
  if (!media) return FAIL('Fotografija je obavezna.');

  // `sanitize` briše prelome redova, pa se tekst prvo deli na pasuse.
  const body = String(fd.get('body') ?? '')
    .split(/\r?\n\s*\r?\n/)
    .map((p) => sanitize(p, 8000))
    .filter(Boolean);

  const article: Article = {
    slug, category, date, title,
    excerpt: str(fd, 'excerpt', 400) ?? '',
    mediaUrl: resolveMediaUrl(media),
    mediaAlt: str(fd, 'mediaAlt', 240) ?? title,
    body,
  };

  const items = await readItems<Article>(sb, 'articles', ARTICLES);
  if (slug !== originalSlug && items.some((a) => a.slug === slug)) return FAIL('Slug već postoji.');
  const next = originalSlug
    ? items.map((a) => (a.slug === originalSlug ? article : a))
    : [article, ...items];

  if (!(await writeItems(sb, 'articles', 'Članci (U prostoru)', next))) return FAIL('Članak nije sačuvan.');
  return OK('Članak je sačuvan.');
}

export async function deleteArticle(slug: string): Promise<ActionResult> {
  const sb = await client();
  const items = await readItems<Article>(sb, 'articles', ARTICLES);
  const ok = await writeItems(sb, 'articles', 'Članci (U prostoru)', items.filter((a) => a.slug !== slug));
  return ok ? OK('Članak je obrisan.') : FAIL('Članak nije obrisan.');
}

// ==================== PODEŠAVANJA ====================

export async function saveSettings(fd: FormData): Promise<ActionResult> {
  const sb = await client();

  const methods = fd.getAll('payment_methods').map(String)
    .filter((m) => m === 'pouzecem' || m === 'predracun');
  if (!methods.length) return FAIL('Izaberite bar jedan način plaćanja.');

  const { error } = await sb.from('site_settings').upsert({
    id: 1,
    brand_name: str(fd, 'brand_name', 60) ?? 'HENG',
    contact_email: str(fd, 'contact_email', 160),
    phone: str(fd, 'phone', 40),
    instagram_url: str(fd, 'instagram_url', 240),
    address: str(fd, 'address', 240),
    currency: str(fd, 'currency', 8) ?? 'RSD',
    delivery_cost_rsd: Math.max(0, num(fd, 'delivery_cost_rsd') ?? 0),
    free_delivery_threshold_rsd: num(fd, 'free_delivery_threshold_rsd'),
    payment_methods: methods,
    seo_title: str(fd, 'seo_title', 160),
    seo_description: str(fd, 'seo_description', 300),
    footer_note: str(fd, 'footer_note', 240),
    terms_text: str(fd, 'terms_text', 20000),
    privacy_text: str(fd, 'privacy_text', 20000),
    delivery_text: str(fd, 'delivery_text', 20000),
  });
  if (error) return FAIL('Podešavanja nisu sačuvana.');

  revalidateStore();
  revalidatePath('/admin/podesavanja');
  return OK('Podešavanja su sačuvana.');
}
