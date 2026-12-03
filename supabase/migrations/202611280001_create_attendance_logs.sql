create table if not exists public.attendance_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  face_template_id uuid references public.face_templates (id) on delete set null,
  person_name text not null check (char_length(trim(person_name)) between 1 and 50),
  event_type text not null check (event_type in ('entrada', 'salida')),
  created_at timestamptz not null default now()
);

create index if not exists attendance_logs_user_created_idx
  on public.attendance_logs (user_id, created_at desc);

create index if not exists attendance_logs_cooldown_idx
  on public.attendance_logs (user_id, face_template_id, event_type, created_at desc);

alter table public.attendance_logs enable row level security;

drop policy if exists "Users can read their own attendance logs" on public.attendance_logs;
create policy "Users can read their own attendance logs"
  on public.attendance_logs for select to authenticated
  using ((select auth.uid()) = user_id);

grant select on public.attendance_logs to authenticated;
revoke all on public.attendance_logs from anon;

create or replace function public.record_attendance(
  p_user_id uuid,
  p_face_template_id uuid,
  p_event_type text
)
returns table (recorded boolean, logged_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := pg_catalog.now();
  v_person_name text;
  v_existing_at timestamptz;
  v_logged_at timestamptz;
begin
  if p_user_id is distinct from auth.uid() then
    raise exception 'User does not match the authenticated session'
      using errcode = '42501';
  end if;

  if p_face_template_id is null or p_event_type is null or p_event_type not in ('entrada', 'salida') then
    raise exception 'Invalid attendance event'
      using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      pg_catalog.concat_ws(':', p_user_id::text, p_face_template_id::text, p_event_type),
      0
    )
  );

  select ft.name
    into v_person_name
    from public.face_templates as ft
    where ft.id = p_face_template_id
      and ft.user_id = p_user_id;

  if not found then
    raise exception 'Face template not found for this user'
      using errcode = '23503';
  end if;

  select al.created_at
    into v_existing_at
    from public.attendance_logs as al
    where al.user_id = p_user_id
      and al.face_template_id = p_face_template_id
      and al.event_type = p_event_type
      and al.created_at >= v_now - interval '15 seconds'
    order by al.created_at desc
    limit 1;

  if found then
    return query select false, v_existing_at;
    return;
  end if;

  insert into public.attendance_logs (user_id, face_template_id, person_name, event_type)
    values (p_user_id, p_face_template_id, v_person_name, p_event_type)
    returning created_at into v_logged_at;

  return query select true, v_logged_at;
end;
$$;

revoke all on function public.record_attendance(uuid, uuid, text) from public, anon;
grant execute on function public.record_attendance(uuid, uuid, text) to authenticated;
