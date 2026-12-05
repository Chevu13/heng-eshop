'use client';

import { useState } from 'react';
import { FormShell } from './FormShell';
import { updateOrder } from '@/lib/admin/actions';
import { formatDate } from '@/lib/format';
import type { OrderStatus } from '@/types';

const STATUSES: { value: OrderStatus; label: string; hint: string }[] = [
  { value: 'nova', label: 'Nova', hint: 'Primljena, još nije obrađena.' },
  { value: 'potvrdjena', label: 'Potvrđena', hint: 'Kupcu ide mejl da je porudžbina prihvaćena.' },
  { value: 'poslata', label: 'Poslata', hint: 'Kupcu ide mejl sa brojem pošiljke i fiskalnim računom.' },
  { value: 'zavrsena', label: 'Završena', hint: 'Isporučena i naplaćena.' },
  { value: 'otkazana', label: 'Otkazana', hint: 'Ne ulazi u zbir vrednosti.' },
];

export function OrderStatusForm({
  id, status, internalNote, trackingNumber, hasInvoice,
  receivedMailAt, confirmedMailAt, shippedMailAt,
}: {
  id: string; status: OrderStatus; internalNote: string | null;
  trackingNumber: string | null; hasInvoice: boolean;
  receivedMailAt: string | null; confirmedMailAt: string | null; shippedMailAt: string | null;
}) {
  const [selected, setSelected] = useState<OrderStatus>(status);

  const mailFor: Partial<Record<OrderStatus, string | null>> = {
    nova: receivedMailAt,
    potvrdjena: confirmedMailAt,
    poslata: shippedMailAt,
  };
  const willMail =
    (selected === 'potvrdjena' && !confirmedMailAt) || (selected === 'poslata' && !shippedMailAt);

  return (
    <FormShell action={(fd) => updateOrder(id, fd)} submitLabel={willMail ? 'Sačuvaj i pošalji mejl' : 'Sačuvaj'}>
      <fieldset>
        <legend className="field-label">Status</legend>
        <div className="space-y-2">
          {STATUSES.map((s) => (
            <label
              key={s.value}
              className="flex cursor-pointer items-start gap-3 rounded-sm border border-ink/12 p-3"
            >
              <input
                type="radio" name="status" value={s.value} checked={selected === s.value}
                onChange={() => setSelected(s.value)}
                className="mt-1 accent-[color:var(--color-maroon)]"
              />
              <span>
                <span className="block font-body text-[14px]">{s.label}</span>
                <span className="mt-0.5 block font-body text-[12px] text-ink/50">{s.hint}</span>
                {mailFor[s.value] && (
                  <span className="mt-1 block font-body text-[11px] text-ink/45">
                    Mejl poslat {formatDate(mailFor[s.value]!)}
                  </span>
                )}
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {(selected === 'poslata' || trackingNumber) && (
        <div className="mt-6">
          <label htmlFor="tracking_number" className="field-label">
            Broj pošiljke{selected === 'poslata' && !shippedMailAt ? ' *' : ''}
          </label>
          <input
            id="tracking_number" name="tracking_number" className="field"
            defaultValue={trackingNumber ?? ''} placeholder="npr. 123456789"
            required={selected === 'poslata' && !shippedMailAt}
          />
          {selected === 'poslata' && !shippedMailAt && !hasInvoice && (
            <p className="mt-2 font-body text-[12px]" style={{ color: 'var(--color-magenta)' }}>
              Pre slanja otpremite fiskalni račun (PDF) u polju „Fiskalni račun” iznad.
            </p>
          )}
        </div>
      )}

      {willMail && (
        <label className="mt-6 flex cursor-pointer items-start gap-3 rounded-sm border border-ink/12 p-3">
          <input type="checkbox" name="notify_customer" defaultChecked className="mt-1 accent-[color:var(--color-maroon)]" />
          <span className="font-body text-[13px]">Pošalji mejl kupcu</span>
        </label>
      )}

      <div className="mt-6">
        <label htmlFor="internal_note" className="field-label">Interna beleška</label>
        <textarea
          id="internal_note" name="internal_note" rows={5}
          className="field resize-y" defaultValue={internalNote ?? ''}
          placeholder="Vidljivo samo u admin panelu."
        />
      </div>
    </FormShell>
  );
}
