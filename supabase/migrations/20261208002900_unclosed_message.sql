-- The section «Cierre y nómina» is now «Cierres» (tab «Nómina semanal»): the
-- message that asks to reopen a closed payroll week names it as it is now.

create or replace function app.assert_unclosed(p_at timestamptz, p_day date) returns void
language plpgsql security definer set search_path = public, app as $$
declare
  tz text;
  wsd int;
  d date;
  ws date;
begin
  select time_zone, week_start_day into tz, wsd from public.settings where id = 1;
  d := (p_at at time zone tz)::date;
  if exists (select 1 from public.daily_closes where date = d) then
    raise exception 'La caja del % ya está cerrada. Reábrela en Ventas › Caja del día para corregir.', to_char(d, 'DD/MM/YYYY');
  end if;
  ws := p_day - ((extract(dow from p_day)::int - wsd + 7) % 7);
  if exists (select 1 from public.payroll_closes where week_start = ws) then
    raise exception 'La semana de nómina del % ya está cerrada. Reábrela en Cierres › Nómina semanal para corregir.', to_char(ws, 'DD/MM/YYYY');
  end if;
end $$;
