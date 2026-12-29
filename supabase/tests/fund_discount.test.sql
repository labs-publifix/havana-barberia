-- Opening fund saved per day and a discount tied to a service or a product. Rolled back.
\set ON_ERROR_STOP 1
begin;

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'FALLÓ: %', what; end if;
  raise notice 'ok · %', what;
end $$;
create function pg_temp.refused(sql text, what text) returns void language plpgsql as $$
begin
  execute sql;
  raise exception 'FALLÓ: %', what;
exception when raise_exception or exclusion_violation or check_violation or insufficient_privilege then
  if sqlerrm like 'FALLÓ%' then raise; end if;
  raise notice 'ok · %', what;
end $$;

insert into auth.users (id, email) values
  ('a3200000-0000-0000-0000-000000000001', 'dueno32@havana.test'),
  ('a3200000-0000-0000-0000-000000000002', 'recep32@havana.test');
insert into public.profiles (id, name, email, role) values
  ('a3200000-0000-0000-0000-000000000001', 'Leo', 'dueno32@havana.test', 'owner'),
  ('a3200000-0000-0000-0000-000000000002', 'Recepción', 'recep32@havana.test', 'reception')
on conflict (id) do update set role = excluded.role, name = excluded.name;
insert into public.products (id, name, price) values ('cera32', 'Cera', 150);
insert into public.customers (id, name, phone) values ('k32', 'Ana', '4425550321');
insert into public.appointments (id, customer_id, staff_id, service_ids, starts_at, ends_at, duration_min, total_price, status, source) values
  ('d1', 'k32', 'isaac', '{corte-adulto,afeitado-barba}', now() - interval '2 hours', now() - interval '1 hour', 60, 560, 'confirmed', 'panel'),
  ('d2', 'k32', 'isaac', '{corte-adulto}', now() - interval '3 hours', now() - interval '150 minutes', 30, 280, 'confirmed', 'panel');

set role authenticated;
set request.jwt.claim.sub = 'a3200000-0000-0000-0000-000000000002';

-- Opening fund: reception saves it; it can change while the drawer is open.
select public.set_opening_fund(current_date, 500);
select public.set_opening_fund(current_date, 600);
select pg_temp.check((select amount = 600 and set_by_name = 'Recepción' from public.cash_day_funds where date = current_date),
  'el fondo inicial se guarda por día y se puede cambiar');
select pg_temp.refused($$select public.set_opening_fund(current_date, -1)$$, 'fondo negativo: se rechaza');
select pg_temp.refused($$insert into public.cash_day_funds (date, amount) values (current_date + 1, 100)$$,
  'nadie escribe la tabla directo: solo con la función');

-- Discount on one service (reception needs the owner's approval; the owner charges here).
set request.jwt.claim.sub = 'a3200000-0000-0000-0000-000000000001';
select pg_temp.refused($$select public.complete_appointment('d1',
  '{"method":"cash","tip":0,"tipMethod":"cash","discount":{"amount":300,"reason":"Promo","target":{"kind":"service","id":"afeitado-barba"}}}')$$,
  'descuento mayor al precio del servicio elegido: se rechaza');
select pg_temp.refused($$select public.complete_appointment('d1',
  '{"method":"cash","tip":0,"tipMethod":"cash","discount":{"amount":50,"reason":"Promo","target":{"kind":"service","id":"bigote"}}}')$$,
  'servicio que no está en la cita: se rechaza');
select public.complete_appointment('d1',
  '{"method":"cash","tip":0,"tipMethod":"cash","discount":{"amount":80,"reason":"Promo","target":{"kind":"service","id":"afeitado-barba"}}}');
select pg_temp.check((select amount = 480 and discount -> 'target' ->> 'id' = 'afeitado-barba'
    and discount -> 'target' ->> 'name' = 'Afeitado y delineado de barba'
  from public.payments where appointment_id = 'd1'), 'descuento en un servicio: se resta y dice a cuál');

-- Discount on a product of the ticket: the services are charged in full.
select pg_temp.refused($$select public.complete_appointment('d2',
  '{"method":"cash","tip":0,"tipMethod":"cash","discount":{"amount":20,"reason":"Promo","target":{"kind":"product","id":"cera32"}}}')$$,
  'producto que no va en el ticket: se rechaza');
select pg_temp.refused($$select public.complete_appointment('d2',
  '{"method":"cash","tip":0,"tipMethod":"cash","products":[{"productId":"cera32","qty":1}],"discount":{"amount":151,"reason":"Promo","target":{"kind":"product","id":"cera32"}}}')$$,
  'descuento mayor al importe del producto: se rechaza');
select pg_temp.refused($$select public.complete_appointment('d2',
  '{"method":"card","tip":0,"tipMethod":"card","products":[{"productId":"cera32","qty":2}],"discount":{"amount":50,"reason":"Promo","target":{"kind":"product","id":"cera32"}},"splits":[{"method":"cash","amount":200},{"method":"card","amount":380}]}')$$,
  'el pago mixto debe sumar con el producto ya descontado');
select public.complete_appointment('d2',
  '{"method":"card","tip":0,"tipMethod":"card","products":[{"productId":"cera32","qty":2}],"discount":{"amount":50,"reason":"Promo","target":{"kind":"product","id":"cera32"}},"splits":[{"method":"cash","amount":200},{"method":"card","amount":330}]}');
select pg_temp.check((select amount = 280 and products -> 0 ->> 'discount' = '50' and discount -> 'target' ->> 'kind' = 'product'
  from public.payments where appointment_id = 'd2'), 'descuento en un producto: se queda en su línea y los servicios van completos');
-- Card expected for the day counts the product net of its discount (d1 was all cash).
reset role;
select pg_temp.check(app.day_in_by_method(current_date, 'card') >= 330
  and app.day_in_by_method(current_date, 'card') = (select coalesce(sum((x ->> 'amount')::int), 0)
    from public.payments p, jsonb_array_elements(p.splits) x
    where x ->> 'method' = 'card' and (p.paid_at at time zone 'America/Mexico_City')::date = current_date),
  'lo que entró por tarjeta cuadra con el pago mixto');
set role authenticated;

-- Closing keeps the fund it used; while closed nobody changes it.
select public.close_day(current_date, 700, 0, 330, 0, '');
select pg_temp.check((select amount = 700 from public.cash_day_funds where date = current_date),
  'el cierre guarda el fondo con el que cerró');
set request.jwt.claim.sub = 'a3200000-0000-0000-0000-000000000002';
select pg_temp.refused($$select public.set_opening_fund(current_date, 100)$$, 'caja cerrada: el fondo no cambia');

rollback;
