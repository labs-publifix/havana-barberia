-- Services added to an appointment that already started (the barber did more than
-- was booked) are always accepted: its time is capped at the start of the barber's
-- next appointment instead of being refused for overlapping it. Future appointments
-- still get the overlap warning, so the agenda never double-books.
create or replace function public.edit_appointment(p_id text, p_service_ids text[], p_customer_id text, p_notes text)
returns void
language plpgsql security definer set search_path = public, app as $$
declare
  a public.appointments;
  v_dur int;
  v_total int;
  v_end timestamptz;
  v_next timestamptz;
begin
  if not app.is_owner() then raise exception 'Solo el dueño o el desarrollador pueden editar una cita.'; end if;
  select * into a from public.appointments where id = p_id for update;
  if not found then raise exception 'No encontramos esa cita.'; end if;
  if a.status not in ('booked', 'confirmed') then raise exception 'Esta cita ya está cerrada; para un cobro usa «Corregir cobro».'; end if;
  if coalesce(cardinality(p_service_ids), 0) = 0 then raise exception 'Elige al menos un servicio.'; end if;
  if cardinality(p_service_ids) > 20 then raise exception 'Revisa los servicios.'; end if;
  if exists (select 1 from unnest(p_service_ids) x where not exists (select 1 from public.services v where v.id = x and v.active)) then
    raise exception 'Alguno de los servicios ya no está disponible.';
  end if;
  if not exists (select 1 from public.customers where id = p_customer_id) then raise exception 'No encontramos ese cliente.'; end if;
  select coalesce(sum(v.duration_min), 0), coalesce(sum(v.price), 0) into v_dur, v_total
    from unnest(p_service_ids) x join public.services v on v.id = x;
  v_end := a.starts_at + make_interval(mins => v_dur);
  if a.starts_at <= now() then
    select min(o.starts_at) into v_next from public.appointments o
      where o.staff_id = a.staff_id and o.id <> a.id and o.status in ('booked', 'confirmed', 'completed')
        and o.starts_at > a.starts_at and o.starts_at < v_end;
    if v_next is not null then v_end := v_next; end if;
  end if;
  update public.appointments set
    service_ids = p_service_ids,
    duration_min = v_dur,
    ends_at = v_end,
    total_price = v_total,
    customer_id = p_customer_id,
    loyalty_token = case when p_customer_id = a.customer_id then loyalty_token
      else (select token from public.loyalty_cards where customer_id = p_customer_id) end,
    notes = coalesce(trim(p_notes), '')
  where id = p_id;
end $$;
