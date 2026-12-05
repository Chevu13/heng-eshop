-- =============================================================
-- HENG — mejlovi kupcu uz porudžbinu
-- 01 Porudžbina je primljena  → šalje se automatski pri poručivanju
-- 02 Porudžbina je prihvaćena → pri promeni statusa u „Potvrđena”
-- 03 Porudžbina je poslata    → pri promeni statusa u „Poslata”
--    (obavezni broj pošiljke i fiskalni račun kao PDF)
-- Pustiti u Supabase SQL Editor-u. Bezbedno je pokrenuti više puta.
-- =============================================================
alter table orders add column if not exists tracking_number text;
alter table orders add column if not exists received_mail_sent_at timestamptz;
alter table orders add column if not exists confirmed_mail_sent_at timestamptz;
alter table orders add column if not exists shipped_mail_sent_at timestamptz;

notify pgrst, 'reload schema';
