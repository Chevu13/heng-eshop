import 'server-only';
import { SITE_URL } from '@/lib/env';
import { formatRsd } from '@/lib/format';

/**
 * Mejlovi kupcu — 01 primljena, 02 prihvaćena, 03 poslata.
 * HTML je tabelaran sa inline stilovima (Gmail, Outlook, Apple Mail),
 * uz tekstualnu verziju za klijente bez HTML-a.
 */

export interface MailItem {
  name: string;
  subtitle: string | null;     // kratak opis proizvoda
  details: string;             // dimenzije | obrada | količina
  price: string;               // već formatiran iznos stavke
  image: string | null;        // apsolutni URL
}

export interface MailOrder {
  reference: string;
  fullName: string;
  address: string;
  postalCode: string;
  city: string;
  phone: string;
  payment: 'pouzecem' | 'predracun';
  subtotal: number;
  delivery: number;
  total: number;
  items: MailItem[];
}

export interface RenderedMail { subject: string; html: string; text: string }

const C = {
  page: '#ECEAE5',
  card: '#FFFFFF',
  ink: '#2B2B2B',
  muted: '#8A8782',
  rule: '#E3E0DA',
  panel: '#F3F1ED',
  footer: '#2B2B2B',
};
const FONT = "'Lato','Helvetica Neue',Helvetica,Arial,sans-serif";

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function absoluteUrl(src: string | null | undefined): string | null {
  if (!src) return null;
  if (src.startsWith('http')) return src;
  if (src.startsWith('/')) return `${SITE_URL}${src}`;
  return null;
}

const p = (html: string, extra = '') =>
  `<p style="margin:0 0 16px;font-family:${FONT};font-size:15px;line-height:1.55;color:${C.ink};${extra}">${html}</p>`;

function layout(opts: { preheader: string; title: string; reference: string; body: string }): string {
  const link = (href: string, label: string, color: string) =>
    `<a href="${href}" style="color:${color};text-decoration:none;">${label}</a>`;
  const dot = `<span style="color:#8A8782;">&nbsp;&nbsp;·&nbsp;&nbsp;</span>`;

  return `<!DOCTYPE html>
<html lang="sr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><title>${esc(opts.title)}</title></head>
<body style="margin:0;padding:0;background:${C.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(opts.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.page};">
<tr><td align="center" style="padding:32px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:${C.card};">
  <tr><td style="padding:36px 32px 0;text-align:center;">
    <div style="font-family:${FONT};font-size:30px;letter-spacing:10px;color:${C.ink};padding-left:10px;">HENG</div>
    <div style="font-family:${FONT};font-size:10px;letter-spacing:1px;color:${C.muted};margin-top:6px;text-transform:uppercase;">Detalji koji znače.</div>
  </td></tr>
  <tr><td style="padding:16px 32px 0;"><div style="border-top:1px solid ${C.rule};font-size:0;line-height:0;">&nbsp;</div></td></tr>
  <tr><td style="padding:28px 32px 0;text-align:center;">
    <h1 style="margin:0;font-family:${FONT};font-size:26px;line-height:1.25;font-weight:700;color:${C.ink};">${esc(opts.title)}</h1>
    <div style="margin-top:10px;font-family:${FONT};font-size:13px;color:${C.muted};">Porudžbina ${esc(opts.reference)}</div>
  </td></tr>
  <tr><td style="padding:24px 32px 28px;">${opts.body}</td></tr>
  <tr><td style="background:${C.footer};padding:28px 24px;text-align:center;">
    <div style="font-family:${FONT};font-size:22px;letter-spacing:7px;color:#FFFFFF;padding-left:7px;">HENG</div>
    <div style="font-family:${FONT};font-size:13px;color:#D8D5CF;margin-top:6px;">Detalji koji znače.</div>
    <div style="font-family:${FONT};font-size:12px;margin-top:14px;">
      ${link(SITE_URL, 'Webshop', '#FFFFFF')}${dot}${link('https://www.instagram.com/heng.srb/', 'Instagram', '#FFFFFF')}${dot}${link(`${SITE_URL}/kontakt`, 'Kontakt', '#FFFFFF')}
    </div>
    <div style="font-family:${FONT};font-size:11px;margin-top:8px;">
      ${link(`${SITE_URL}/uslovi-koriscenja`, 'Uslovi kupovine', '#A9A6A0')}${dot}${link(`${SITE_URL}/politika-privatnosti`, 'Politika privatnosti', '#A9A6A0')}
    </div>
  </td></tr>
</table>
</td></tr></table>
</body></html>`;
}

const signOff = (lines: string[]) =>
  lines.map((l) => p(esc(l))).join('') +
  `<p style="margin:0;font-family:${FONT};font-size:15px;line-height:1.55;color:${C.ink};">Srdačno,<br>HENG tim</p>`;

const textFooter = ['', 'Srdačno,', 'HENG tim', '', 'HENG — Detalji koji znače.', SITE_URL];

const paymentText = (o: MailOrder) => (o.payment === 'predracun' ? 'Profakturom' : 'Pouzećem');

// ---------------------------------------------------------------- 01
export function receivedMail(o: MailOrder): RenderedMail {
  const items = o.items.map((i, idx) => {
    const img = i.image
      ? `<img src="${esc(i.image)}" width="72" height="72" alt="${esc(i.name)}" style="display:block;width:72px;height:72px;object-fit:cover;background:${C.panel};border:0;">`
      : `<div style="width:72px;height:72px;background:${C.panel};">&nbsp;</div>`;
    const border = idx < o.items.length - 1 ? `border-bottom:1px solid ${C.rule};` : '';
    return `<tr>
      <td width="72" valign="top" style="padding:12px 0;${border}">${img}</td>
      <td valign="top" style="padding:12px 0 12px 16px;${border}font-family:${FONT};">
        <div style="font-size:15px;font-weight:700;color:${C.ink};">${esc(i.name)}</div>
        ${i.subtitle ? `<div style="font-size:13px;color:${C.ink};margin-top:3px;">${esc(i.subtitle)}</div>` : ''}
        <div style="font-size:12px;color:${C.muted};margin-top:5px;">${esc(i.details)}</div>
      </td>
      <td valign="top" align="right" style="padding:12px 0 12px 12px;${border}font-family:${FONT};font-size:14px;color:${C.ink};white-space:nowrap;">${esc(i.price)}</td>
    </tr>`;
  }).join('');

  const row = (label: string, value: string, bold = false) =>
    `<tr><td style="font-family:${FONT};font-size:14px;color:${C.ink};padding:3px 0;${bold ? 'font-weight:700;' : ''}">${label}</td>
     <td align="right" style="font-family:${FONT};font-size:14px;color:${C.ink};padding:3px 0;white-space:nowrap;${bold ? 'font-weight:700;' : ''}">${esc(value)}</td></tr>`;

  const body =
    p(`Poštovani/a ${esc(o.fullName)},`) +
    p('Uspešno smo primili Vašu porudžbinu. Nakon obrade, putem emaila ćemo Vas obavestiti o njenom prihvatanju.', 'margin-bottom:20px;') +
    `<div style="border-top:2px solid ${C.rule};padding-top:18px;font-family:${FONT};font-size:12px;font-weight:700;letter-spacing:.5px;color:${C.ink};text-transform:uppercase;">Detalji porudžbine</div>
     <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:6px;">${items}</table>
     <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:2px solid ${C.rule};margin-top:4px;padding-top:12px;">
       ${row('Vrednost proizvoda', formatRsd(o.subtotal))}
       ${row('Troškovi dostave', o.delivery === 0 ? 'Besplatno' : formatRsd(o.delivery))}
       ${row('Ukupno za plaćanje', formatRsd(o.total), true)}
       <tr><td colspan="2" style="font-family:${FONT};font-size:12px;color:${C.muted};padding-top:4px;">Način plaćanja: ${paymentText(o)}</td></tr>
     </table>
     <div style="background:${C.panel};padding:16px 18px;margin:18px 0 22px;font-family:${FONT};">
       <div style="font-size:12px;font-weight:700;letter-spacing:.5px;color:${C.ink};text-transform:uppercase;margin-bottom:8px;">Podaci za dostavu</div>
       <div style="font-size:14px;line-height:1.6;color:${C.ink};">
         ${esc(o.fullName)}<br>${esc(o.address)}<br>${esc(`${o.postalCode} ${o.city}`)}<br>${esc(o.phone)}
       </div>
     </div>` +
    signOff([
      'Ukoliko imate dodatnih pitanja ili želite da izmenite porudžbinu, možete nas kontaktirati odgovorom na ovaj email.',
      'Hvala Vam što ste izabrali HENG.',
    ]);

  const text = [
    'HENG — Hvala Vam na porudžbini!',
    `Porudžbina ${o.reference}`,
    '',
    `Poštovani/a ${o.fullName},`,
    '',
    'Uspešno smo primili Vašu porudžbinu. Nakon obrade, putem emaila ćemo Vas obavestiti o njenom prihvatanju.',
    '',
    'DETALJI PORUDŽBINE',
    ...o.items.map((i) => `- ${i.name}${i.subtitle ? ` (${i.subtitle})` : ''} — ${i.details} — ${i.price}`),
    '',
    `Vrednost proizvoda: ${formatRsd(o.subtotal)}`,
    `Troškovi dostave: ${o.delivery === 0 ? 'Besplatno' : formatRsd(o.delivery)}`,
    `Ukupno za plaćanje: ${formatRsd(o.total)}`,
    `Način plaćanja: ${paymentText(o)}`,
    '',
    'PODACI ZA DOSTAVU',
    o.fullName, o.address, `${o.postalCode} ${o.city}`, o.phone,
    '',
    'Ukoliko imate dodatnih pitanja ili želite da izmenite porudžbinu, možete nas kontaktirati odgovorom na ovaj email.',
    '',
    'Hvala Vam što ste izabrali HENG.',
    ...textFooter,
  ].join('\n');

  const title = 'Hvala Vam na porudžbini!';
  return {
    subject: `Porudžbina ${o.reference} je primljena — HENG`,
    html: layout({ preheader: 'Uspešno smo primili Vašu porudžbinu.', title, reference: o.reference, body }),
    text,
  };
}

// ---------------------------------------------------------------- 02
export function confirmedMail(o: { reference: string; fullName: string }): RenderedMail {
  const title = 'Vaša porudžbina je potvrđena!';
  const body =
    p(`Poštovani/a ${esc(o.fullName)},`) +
    p(`Vaša porudžbina ${esc(o.reference)} je prihvaćena i trenutno je u pripremi za slanje.`) +
    signOff([
      'Čim porudžbina bude poslata, putem emaila ćemo Vam dostaviti broj pošiljke, informacije o očekivanoj isporuci i fiskalni račun.',
      'Za sva dodatna pitanja možete nas kontaktirati odgovorom na ovaj email.',
      'Hvala Vam na poverenju.',
    ]);

  const text = [
    `HENG — ${title}`,
    `Porudžbina ${o.reference}`,
    '',
    `Poštovani/a ${o.fullName},`,
    '',
    `Vaša porudžbina ${o.reference} je prihvaćena i trenutno je u pripremi za slanje.`,
    '',
    'Čim porudžbina bude poslata, putem emaila ćemo Vam dostaviti broj pošiljke, informacije o očekivanoj isporuci i fiskalni račun.',
    '',
    'Za sva dodatna pitanja možete nas kontaktirati odgovorom na ovaj email.',
    '',
    'Hvala Vam na poverenju.',
    ...textFooter,
  ].join('\n');

  return {
    subject: `Porudžbina ${o.reference} je potvrđena — HENG`,
    html: layout({ preheader: 'Vaša porudžbina je u pripremi za slanje.', title, reference: o.reference, body }),
    text,
  };
}

// ---------------------------------------------------------------- 03
export function shippedMail(o: {
  reference: string; fullName: string; trackingNumber: string;
  payment: 'pouzecem' | 'predracun'; total: number;
}): RenderedMail {
  const title = 'Vaša porudžbina je na putu!';
  const cod = o.payment === 'pouzecem';
  const label = (s: string) =>
    `<div style="font-family:${FONT};font-size:11px;letter-spacing:.4px;color:${C.muted};text-transform:uppercase;">${s}</div>`;
  const big = (s: string) =>
    `<div style="font-family:${FONT};font-size:22px;font-weight:700;color:${C.ink};margin-top:4px;">${esc(s)}</div>`;

  const body =
    p(`Poštovani/a ${esc(o.fullName)},`) +
    p(`Obaveštavamo Vas da je Vaša porudžbina ${esc(o.reference)} poslata. Isporuku možete očekivati u narednih 1–2 radna dana.`, 'margin-bottom:20px;') +
    `<div style="background:${C.panel};padding:20px;margin-bottom:24px;">
       ${label('Broj pošiljke')}${big(o.trackingNumber)}
       ${cod ? `<div style="height:18px;line-height:18px;font-size:0;">&nbsp;</div>${label('Iznos za plaćanje prilikom preuzimanja')}${big(formatRsd(o.total))}` : ''}
     </div>` +
    signOff([
      'Fiskalni račun nalazi se u prilogu ovog emaila.',
      'Za sva dodatna pitanja možete nas kontaktirati odgovorom na ovaj email.',
      'Hvala Vam na poverenju. Radujemo se što će HENG postati deo Vašeg prostora.',
    ]);

  const text = [
    `HENG — ${title}`,
    `Porudžbina ${o.reference}`,
    '',
    `Poštovani/a ${o.fullName},`,
    '',
    `Obaveštavamo Vas da je Vaša porudžbina ${o.reference} poslata. Isporuku možete očekivati u narednih 1–2 radna dana.`,
    '',
    `Broj pošiljke: ${o.trackingNumber}`,
    ...(cod ? [`Iznos za plaćanje prilikom preuzimanja: ${formatRsd(o.total)}`] : []),
    '',
    'Fiskalni račun nalazi se u prilogu ovog emaila.',
    '',
    'Za sva dodatna pitanja možete nas kontaktirati odgovorom na ovaj email.',
    '',
    'Hvala Vam na poverenju. Radujemo se što će HENG postati deo Vašeg prostora.',
    ...textFooter,
  ].join('\n');

  return {
    subject: `Porudžbina ${o.reference} je poslata — HENG`,
    html: layout({ preheader: `Broj pošiljke: ${o.trackingNumber}`, title, reference: o.reference, body }),
    text,
  };
}
