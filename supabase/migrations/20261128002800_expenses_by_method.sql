-- Expenses with how they were paid (asked by the owner, Nov 2026). Before,
-- the only place to note an expense in Caja was a cash «Salida», so anything
-- paid by transfer or card was taken out of the drawer and the corte went
-- negative. Now:
-- · An expense says how it was paid: cash from the drawer, transfer, card, or
--   cash not from the drawer. Only cash from the drawer is a cash move (and
--   counts in the corte); the rest never touch the drawer.
-- · add_expense records both atomically (the drawer's closed-day guard
--   applies). Reception can note today's expenses from Caja; owner and
--   manager, any date.
-- · An expense taken from the drawer is always «cash».
-- · Deleting a drawer withdrawal deletes the expense made from it: if the
--   cash didn't leave, the expense didn't happen either.

alter table public.expenses
  add constraint expenses_drawer_is_cash check (cash_move_id is null or method = 'cash') not valid;

create or replace function public.add_expense(
  p_date date,
  p_category text,
  p_concept text,
  p_amount int,
  p_method text,
  p_from_drawer boolean
) returns public.expenses
language plpgsql security definer set search_path = public as $$
declare
  v_name text;
  v_today date;
  v_move text;
  r public.expenses;
begin
  if not app.is_desk() then raise exception 'Tu rol no permite registrar gastos.'; end if;
  select (now() at time zone time_zone)::date into v_today from public.settings where id = 1;
  if p_date is null or p_date > v_today then raise exception 'Revisa la fecha del gasto.'; end if;
  if not app.is_finance() and p_date <> v_today then
    raise exception 'Desde recepción solo se registran gastos de hoy.';
  end if;
  if coalesce(trim(p_concept), '') = '' then raise exception 'Escribe el concepto.'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 1000000 then raise exception 'Escribe el monto en pesos, sin centavos.'; end if;
  if p_method is null or p_method not in ('cash', 'card', 'transfer') then raise exception 'Elige cómo se pagó.'; end if;
  if p_from_drawer and p_method <> 'cash' then raise exception 'Solo el efectivo sale de la caja.'; end if;
  select name into v_name from public.profiles where id = auth.uid();

  if p_from_drawer then
    -- Fails if that day's drawer is already closed.
    insert into public.cash_moves (date, kind, amount, concept, by_name, created_by)
    values (p_date, 'out', p_amount, trim(p_concept), coalesce(v_name, 'Panel'), auth.uid())
    returning id into v_move;
  end if;
  insert into public.expenses (date, category, concept, amount, method, cash_move_id, by_name)
  values (p_date, p_category, trim(p_concept), p_amount, p_method, v_move, coalesce(v_name, 'Panel'))
  returning * into r;
  return r;
end $$;
revoke all on function public.add_expense(date, text, text, int, text, boolean) from public, anon;
grant execute on function public.add_expense(date, text, text, int, text, boolean) to authenticated;

-- Security definer: reception deletes drawer moves but can't see expenses.
create or replace function app.drop_expense_of_move() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.expenses where cash_move_id = old.id;
  return old;
end $$;
create trigger cash_moves_drop_expense before delete on public.cash_moves
  for each row execute function app.drop_expense_of_move();
