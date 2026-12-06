-- Itinerary update notifications (applied to the Move project).
-- Every add / edit / move / delete on itinerary_items is logged with the person who made it.
-- The notify-next function (already run every minute by pg_cron) waits until that person has
-- stopped editing for 2 minutes, then sends one push to the other trip members:
--   "Tanay updated Goa"  /  "Added Flight to Goa · Changed Dinner at Thalassa · +2 more"
-- Ticking checklist items does not count as an update.

create table if not exists public.itinerary_changes (
  id bigserial primary key,
  trip_id text not null,
  actor_id uuid not null,
  item_id text not null,
  action text not null check (action in ('added', 'changed', 'moved', 'removed')),
  label text not null default '',
  created_at timestamptz not null default now(),
  notified_at timestamptz
);
create index if not exists itinerary_changes_pending on public.itinerary_changes (trip_id, actor_id) where notified_at is null;
alter table public.itinerary_changes enable row level security;
revoke all on public.itinerary_changes from anon, authenticated;

create or replace function public.itinerary_item_label(r public.itinerary_items)
returns text language sql immutable as $$
  select case
    when r.element_type = 'travel' and coalesce(r.to_location, '') <> '' then
      initcap(coalesce(nullif(r.travel_type, ''), 'travel')) || ' to ' || r.to_location
    when coalesce(r.title, '') <> '' then r.title
    when coalesce(r.location, '') <> '' then r.location
    else initcap(coalesce(r.element_type, 'item'))
  end
$$;

create or replace function public.log_itinerary_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  actor uuid := auth.uid();
  act text;
  r public.itinerary_items;
begin
  -- Only changes made by a signed-in person (not the service role or cron).
  if actor is null then return null; end if;

  if tg_op = 'INSERT' then
    act := 'added'; r := new;
  elsif tg_op = 'DELETE' then
    act := 'removed'; r := old;
  else
    r := new;
    if (to_jsonb(new) - 'checklist' - 'order_index') is distinct from (to_jsonb(old) - 'checklist' - 'order_index') then
      act := 'changed';
    elsif new.order_index is distinct from old.order_index then
      act := 'moved';
    else
      return null; -- saved with no real change, or only checklist ticks
    end if;
  end if;

  insert into itinerary_changes (trip_id, actor_id, item_id, action, label)
  values (r.trip_id, actor, r.id, act, itinerary_item_label(r));
  return null;
end $$;

drop trigger if exists itinerary_items_log_change on public.itinerary_items;
create trigger itinerary_items_log_change
  after insert or update or delete on public.itinerary_items
  for each row execute function public.log_itinerary_change();
