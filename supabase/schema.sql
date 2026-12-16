begin;

create function public.hourly_billable_hours(time_in timestamptz, time_out timestamptz)
returns bigint language sql immutable strict set search_path = '' as $$
  select floor(seconds / 3600)::bigint
    + case when mod(seconds, 3600) > 14 * 60 then 1 else 0 end
  from (select extract(epoch from time_out - time_in) as seconds) duration;
$$;

create function public.hourly_room_price(time_in timestamptz, time_out timestamptz, room_type text)
returns bigint language sql immutable strict set search_path = '' as $$
  select case when hours <= 0 then 0
    when hours = 1 then case when room_type = 'double' then 130000 else 100000 end
    when room_type = 'double' then 130000 + (hours - 1) * 40000
    else 100000 + (hours - 1) * 30000
  end
  from (select public.hourly_billable_hours(time_in, time_out) as hours) billed;
$$;

create table public.hourly_stays (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id),
  room text not null check (char_length(trim(room)) between 1 and 30),
  room_type text not null check (room_type in ('single', 'double')),
  time_in timestamptz not null check (isfinite(time_in)),
  time_out timestamptz check (isfinite(time_out)),
  surcharge integer not null default 0 check (surcharge >= 0),
  notes text not null default '' check (char_length(notes) <= 500),
  billed_hours bigint generated always as (
    public.hourly_billable_hours(time_in, time_out)
  ) stored,
  room_price bigint generated always as (
    public.hourly_room_price(time_in, time_out, room_type)
  ) stored,
  total_price bigint generated always as (
    public.hourly_room_price(time_in, time_out, room_type) + surcharge
  ) stored,
  time_in_edited_at timestamptz,
  time_out_edited_at timestamptz,
  created_at timestamptz not null default now(),
  check (time_out is null or time_out >= time_in)
);

create index hourly_stays_owner_time_idx on public.hourly_stays (user_id, time_in desc);

create function public.hourly_record_time_edits()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.time_in is distinct from old.time_in then
    new.time_in_edited_at := now();
  end if;
  if old.time_out is not null and new.time_out is distinct from old.time_out then
    new.time_out_edited_at := now();
  end if;
  return new;
end;
$$;

create trigger hourly_record_time_edits before update on public.hourly_stays
for each row execute function public.hourly_record_time_edits();

revoke execute on function public.hourly_billable_hours(timestamptz, timestamptz),
    public.hourly_room_price(timestamptz, timestamptz, text), public.hourly_record_time_edits()
from public, anon, authenticated;
grant execute on function public.hourly_billable_hours(timestamptz, timestamptz),
    public.hourly_room_price(timestamptz, timestamptz, text) to authenticated, service_role;

alter table public.hourly_stays enable row level security;
revoke all on public.hourly_stays from public, anon, authenticated;
grant select on public.hourly_stays to authenticated;
grant insert (room, room_type, time_in, time_out, surcharge, notes),
      update (room, room_type, time_in, time_out, surcharge, notes)
on public.hourly_stays to authenticated;

create policy hourly_read_own on public.hourly_stays for select to authenticated
using ((select auth.uid()) = user_id);
create policy hourly_insert_own on public.hourly_stays for insert to authenticated
with check ((select auth.uid()) = user_id);
create policy hourly_update_own on public.hourly_stays for update to authenticated
using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

commit;
