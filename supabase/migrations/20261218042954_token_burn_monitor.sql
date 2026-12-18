-- One private snapshot. The local device may replace it, never read its contents.
create table public.token_burn_monitor (
  singleton boolean primary key default true check (singleton),
  owner_id uuid not null references auth.users(id) on delete cascade,
  device_sha256 text not null check (device_sha256 ~ '^[0-9a-f]{64}$'),
  snapshot jsonb check (jsonb_typeof(snapshot) = 'object' and octet_length(snapshot::text) <= 4096)
);
create index token_burn_monitor_owner on public.token_burn_monitor(owner_id);
alter table public.token_burn_monitor enable row level security;
revoke all on public.token_burn_monitor from public, anon, authenticated;
grant select (snapshot) on public.token_burn_monitor to authenticated;
create policy monitor_owner_read on public.token_burn_monitor for select to authenticated
  using ((select auth.uid()) = owner_id);

-- PostgREST needs visibility of the predicate column to update the singleton.
-- Never grant access to owner_id or the device digest.
grant select (singleton), update (snapshot) on public.token_burn_monitor to anon;
create policy monitor_device_target on public.token_burn_monitor for select to anon
  using (device_sha256 = encode(sha256(convert_to(
    current_setting('request.headers', true)::json ->> 'x-monitor-device', 'UTF8')), 'hex'));
create policy monitor_device_write on public.token_burn_monitor for update to anon
  using (device_sha256 = encode(sha256(convert_to(
    current_setting('request.headers', true)::json ->> 'x-monitor-device', 'UTF8')), 'hex'))
  with check (device_sha256 = encode(sha256(convert_to(
    current_setting('request.headers', true)::json ->> 'x-monitor-device', 'UTF8')), 'hex'));
