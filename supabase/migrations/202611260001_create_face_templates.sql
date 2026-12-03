-- Luma Vision: plantillas biométricas por usuario.
-- Ejecuta esta migración en el SQL Editor de Supabase.
create table if not exists public.face_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 50),
  descriptor real[] not null,
  created_at timestamptz not null default now(),
  constraint face_templates_descriptor_length check (cardinality(descriptor) = 128)
);

create index if not exists face_templates_user_created_idx
  on public.face_templates (user_id, created_at desc);

alter table public.face_templates enable row level security;

drop policy if exists "Users can read their own face templates" on public.face_templates;
create policy "Users can read their own face templates"
  on public.face_templates for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert their own face templates" on public.face_templates;
create policy "Users can insert their own face templates"
  on public.face_templates for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own face templates" on public.face_templates;
create policy "Users can delete their own face templates"
  on public.face_templates for delete to authenticated
  using ((select auth.uid()) = user_id);

grant select, insert, delete on public.face_templates to authenticated;
revoke all on public.face_templates from anon;
--no se que se va ejecutar si el create table hasta el punto y coma o todo