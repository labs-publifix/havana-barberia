-- Services added to a started appointment and the per-service bonus. Rolled back.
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
exception when raise_exception or exclusion_violation or check_violation then
  if sqlerrm like 'FALLÓ%' then raise; end if;
  raise notice 'ok · %', what;
end $$;

insert into auth.users (id, email) values ('a3000000-0000-0000-0000-000000000001', 'dueno30@havana.test');
insert into public.profiles (id, name, email, role) values
  ('a3000000-0000-0000-0000-000000000001', 'Leo', 'dueno30@havana.test', 'owner')
on conflict (id) do nothing;
insert into public.customers (id, name, phone) values ('k30', 'Ana', '4425550301'), ('k31', 'Beto', '4425550302');
-- Started 10 minutes ago, the next appointment 35 minutes after it began; and a pair in the future.
insert into public.appointments (id, customer_id, staff_id, service_ids, starts_at, ends_at, duration_min, total_price, status, source) values
  ('e1', 'k30', 'isaac', '{corte-adulto}', now() - interval '10 minutes', now() + interval '20 minutes', 30, 280, 'confirmed', 'panel'),
  ('e2', 'k31', 'isaac', '{corte-adulto}', now() + interval '25 minutes', now() + interval '70 minutes', 45, 280, 'confirmed', 'panel'),
  ('f1', 'k30', 'isaac', '{corte-adulto}', now() + interval '3 days', now() + interval '3 days 30 minutes', 30, 280, 'confirmed', 'panel'),
  ('f2', 'k31', 'isaac', '{corte-adulto}', now() + interval '3 days 35 minutes', now() + interval '3 days 80 minutes', 45, 280, 'confirmed', 'panel');

set role authenticated;
set request.jwt.claim.sub = 'a3000000-0000-0000-0000-000000000001';

-- Already started: the beard is added even though the next appointment is right after.
select public.edit_appointment('e1', '{corte-adulto,afeitado-barba}', 'k30', '');
select pg_temp.check(
  (select total_price = 560 and ends_at = (select starts_at from public.appointments where id = 'e2')
     from public.appointments where id = 'e1'),
  'cita ya empezada: se agregan servicios y su hora termina donde empieza la siguiente');
select public.complete_appointment('e1', '{"method":"cash","tip":0,"tipMethod":"cash"}');
select pg_temp.check((select amount = 560 from public.payments where appointment_id = 'e1'), 'se cobra todo lo agregado');

-- Not started yet: still refused, the agenda never double-books.
select pg_temp.refused($$select public.edit_appointment('f1', '{corte-adulto,afeitado-barba}', 'k30', '')$$,
  'cita futura que ya no cabe: se rechaza');

-- Bonus paid per service: no goal allowed.
insert into public.bonus_rules (id, name, kind, amount) values ('por-servicio', 'Por servicio', 'per_service', 5);
select pg_temp.check((select kind = 'per_service' and threshold is null from public.bonus_rules where id = 'por-servicio'),
  'bono por cada servicio');
select pg_temp.refused($$insert into public.bonus_rules (name, kind, threshold, amount) values ('Mal', 'per_service', 3, 5)$$,
  'el bono por servicio no lleva meta');
select pg_temp.refused($$insert into public.bonus_rules (name, kind, amount) values ('Otro', 'raro', 5)$$,
  'tipo de bono desconocido');

rollback;
