-- Keep the private workspace separate from the aggregate monitor.
-- Only fixed, role-specific wrappers are exposed to PostgREST.
create schema token_burn_private;
revoke all on schema token_burn_private from public, anon, authenticated;
grant usage on schema token_burn_private to anon, authenticated;

create function token_burn_private.write_workspace(packed text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  device text := current_setting('request.headers',true)::json ->> 'x-monitor-device';
  target uuid;
  secret_name text;
  existing uuid;
begin
  if device is null or device !~ '^[0-9a-f]{64}$' then
    raise insufficient_privilege;
  end if;
  select owner_id into target from public.token_burn_monitor
    where singleton and device_sha256 = encode(sha256(convert_to(device,'UTF8')),'hex')
    for update;
  if target is null then raise insufficient_privilege; end if;
  if packed is null or octet_length(packed) not between 32 and 2000000
    or packed !~ '^H4sI[A-Za-z0-9+/]+=*$' then
    raise exception 'Invalid workspace';
  end if;
  secret_name := 'token-burn-workspace:' || target::text;
  select id into existing from vault.secrets where name=secret_name;
  if existing is null then
    perform vault.create_secret(packed,secret_name);
  else
    perform vault.update_secret(existing,packed);
  end if;
  return true;
end;
$$;
create function token_burn_private.read_workspace() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  account uuid := auth.uid();
  answer jsonb;
begin
  if account is null or not exists (
    select 1 from public.token_burn_monitor where singleton and owner_id=account
  ) then raise insufficient_privilege; end if;
  select jsonb_build_object('packed',decrypted_secret,'published',floor(extract(epoch from updated_at)*1000))
    into answer from vault.decrypted_secrets where name='token-burn-workspace:' || account::text;
  return answer;
end;
$$;
revoke all on function token_burn_private.read_workspace(), token_burn_private.write_workspace(text)
  from public, anon, authenticated;
grant execute on function token_burn_private.write_workspace(text) to anon;
grant execute on function token_burn_private.read_workspace() to authenticated;

create function public.token_burn_publish_workspace(packed text) returns boolean
language sql security invoker set search_path = '' as $$
  select token_burn_private.write_workspace(packed);
$$;
create function public.token_burn_read_workspace() returns jsonb
language sql security invoker set search_path = '' as $$
  select token_burn_private.read_workspace();
$$;
revoke all on function public.token_burn_read_workspace(), public.token_burn_publish_workspace(text)
  from public, anon, authenticated;
grant execute on function public.token_burn_publish_workspace(text) to anon;
grant execute on function public.token_burn_read_workspace() to authenticated;
notify pgrst, 'reload schema';
