-- Expenses by payment method: only cash from the drawer touches the corte.
-- Rolled back.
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
exception when raise_exception or check_violation or insufficient_privilege then
  if sqlerrm like 'FALLÓ%' then raise; end if;
  raise notice 'ok · %', what;
end $$;

insert into auth.users (id, email) values
  ('c1000000-0000-0000-0000-000000000001', 'dueno-gastos@havana.test'),
  ('c1000000-0000-0000-0000-000000000002', 'recepcion-gastos@havana.test'),
  ('c1000000-0000-0000-0000-000000000003', 'barbero-gastos@havana.test');
insert into public.profiles (id, name, email, role, staff_id) values
  ('c1000000-0000-0000-0000-000000000001', 'Leo', 'dueno-gastos@havana.test', 'owner', null),
  ('c1000000-0000-0000-0000-000000000002', 'Recepción', 'recepcion-gastos@havana.test', 'reception', null),
  ('c1000000-0000-0000-0000-000000000003', 'Isaac', 'barbero-gastos@havana.test', 'barber', 'isaac')
on conflict (id) do nothing;
update public.profiles set role = 'owner', name = 'Leo' where id = 'c1000000-0000-0000-0000-000000000001';
create temp table t_today as select (now() at time zone time_zone)::date as d from public.settings where id = 1;
grant select on t_today to authenticated;

set role authenticated;
set request.jwt.claim.sub = 'c1000000-0000-0000-0000-000000000001';
select public.add_expense((select d from t_today), 'servicios', 'Luz CFE', 850, 'transfer', false);
select public.add_expense((select d from t_today), 'insumos', 'Navajas', 300, 'card', false);
select public.add_expense((select d from t_today), 'insumos', 'Toallas', 120, 'cash', true);
select public.add_expense((select d from t_today), 'otros', 'Garrafón (de mi bolsa)', 40, 'cash', false);
select pg_temp.check(
  (select count(*) = 1 and sum(amount) = 120 from public.cash_moves where date = (select d from t_today)),
  'solo el efectivo de la caja es salida de caja; transferencia, tarjeta y efectivo de fuera no'
);
select pg_temp.check(
  (select count(*) = 4 and sum(amount) = 1310 from public.expenses where date = (select d from t_today))
  and (select cash_move_id is not null and method = 'cash' from public.expenses where concept = 'Toallas'),
  'los cuatro cuentan como gasto; el de la caja queda ligado a su salida'
);
select pg_temp.refused(
  $$select public.add_expense((select d from t_today), 'insumos', 'x', 10, 'transfer', true)$$,
  'una transferencia no puede salir de la caja'
);
select pg_temp.refused(
  $$update public.expenses set method = 'card' where concept = 'Toallas'$$,
  'un gasto de la caja siempre es efectivo'
);
select pg_temp.refused(
  $$select public.add_expense((select d from t_today), 'insumos', 'x', 10, null, false)$$,
  'hay que elegir cómo se pagó'
);

-- Reception: today's expenses from Caja, not other days; barbers can't.
set request.jwt.claim.sub = 'c1000000-0000-0000-0000-000000000002';
select public.add_expense((select d from t_today), 'insumos', 'Jabón', 60, 'cash', true);
select pg_temp.refused(
  $$select public.add_expense((select d - 1 from t_today), 'insumos', 'x', 10, 'cash', false)$$,
  'recepción no registra gastos de otros días'
);
-- If the cash didn't leave, the expense goes too (even though reception can't see expenses).
delete from public.cash_moves where concept = 'Jabón';
set request.jwt.claim.sub = 'c1000000-0000-0000-0000-000000000003';
select pg_temp.refused(
  $$select public.add_expense((select d from t_today), 'insumos', 'x', 10, 'cash', false)$$,
  'el barbero no registra gastos'
);
set request.jwt.claim.sub = 'c1000000-0000-0000-0000-000000000001';
select pg_temp.check(
  not exists (select 1 from public.expenses where concept = 'Jabón'),
  'borrar la salida de caja borra el gasto que salió de ella'
);

-- A closed day takes no more drawer expenses, but a transfer for that day is fine.
reset role;
insert into public.daily_closes (date, opening_fund, expected, counted, closed_by_name)
values ((select d - 2 from t_today), 0, 0, 0, 'Leo');
set role authenticated;
set request.jwt.claim.sub = 'c1000000-0000-0000-0000-000000000001';
select pg_temp.refused(
  $$select public.add_expense((select d - 2 from t_today), 'insumos', 'x', 10, 'cash', true)$$,
  'no sale efectivo de una caja ya cerrada'
);
select public.add_expense((select d - 2 from t_today), 'renta', 'Renta', 8000, 'transfer', false);
select pg_temp.check(
  (select count(*) = 1 from public.expenses where concept = 'Renta'),
  'una transferencia de un día cerrado no toca su caja'
);

reset role;
rollback;
