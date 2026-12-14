-- Bonus "per_service": the amount is paid for every service the barber did in the
-- week (e.g. $5 × 23 services). Like "manual", it has no goal (threshold).
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.bonus_rules'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%kind%'
  loop
    execute format('alter table public.bonus_rules drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.bonus_rules
  add constraint bonus_rules_kind_check check (kind in ('manual', 'services', 'products', 'per_service')),
  add constraint bonus_rules_no_goal_check check (kind not in ('manual', 'per_service') or threshold is null);
