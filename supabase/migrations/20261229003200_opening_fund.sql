-- Fondo inicial de la caja: se guarda por día en cuanto se captura (antes solo
-- vivía en la pantalla hasta cerrar la caja, y se perdía al recargar). Al cerrar,
-- el cierre lo vuelve a guardar con el monto usado. Un día cerrado no cambia.
create table public.cash_day_funds (
  date date primary key,
  amount int not null check (amount between 0 and 1000000),
  set_by_name text not null default '',
  set_at timestamptz not null default now()
);
alter table public.cash_day_funds enable row level security;
grant select on public.cash_day_funds to authenticated;
revoke insert, update, delete on public.cash_day_funds from authenticated;
create policy cash_day_funds_read on public.cash_day_funds for select to authenticated using (app.is_desk());

create trigger cash_day_funds_audit after insert or update or delete on public.cash_day_funds
  for each row execute function app.audit();

create or replace function public.set_opening_fund(p_date date, p_amount int) returns public.cash_day_funds
language plpgsql security definer set search_path = public, app as $$
declare r public.cash_day_funds;
begin
  if not app.is_desk() then raise exception 'Tu rol no permite capturar el fondo de caja.'; end if;
  if p_amount is null or p_amount < 0 or p_amount > 1000000 then raise exception 'Revisa el fondo inicial.'; end if;
  if exists (select 1 from public.daily_closes where date = p_date) then
    raise exception 'La caja de ese día ya está cerrada. Reábrela para hacer cambios.';
  end if;
  insert into public.cash_day_funds (date, amount, set_by_name, set_at)
  values (p_date, p_amount, app.my_name(), now())
  on conflict (date) do update set amount = excluded.amount, set_by_name = excluded.set_by_name, set_at = excluded.set_at
  returning * into r;
  return r;
end $$;
revoke all on function public.set_opening_fund(date, int) from public, anon;
grant execute on function public.set_opening_fund(date, int) to authenticated;

-- Closing keeps the fund it used, so the day shows the same one if it is reopened.
create or replace function app.keep_closing_fund() returns trigger
language plpgsql security definer set search_path = public, app as $$
begin
  insert into public.cash_day_funds (date, amount, set_by_name, set_at)
  values (new.date, new.opening_fund, coalesce(new.closed_by_name, ''), now())
  on conflict (date) do update set amount = excluded.amount
    where public.cash_day_funds.amount is distinct from excluded.amount;
  return new;
end $$;
revoke all on function app.keep_closing_fund() from public, anon, authenticated;
create trigger daily_closes_keep_fund after insert on public.daily_closes
  for each row execute function app.keep_closing_fund();
