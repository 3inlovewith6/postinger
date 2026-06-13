-- Postinger database structure for Supabase.
-- Run this in the Supabase SQL editor after creating your project.

create extension if not exists pgcrypto;

do $$
begin
  if not exists (select 1 from pg_type where typname = 'user_role') then
    create type public.user_role as enum ('admin', 'member');
  end if;

  if not exists (select 1 from pg_type where typname = 'post_media_type') then
    create type public.post_media_type as enum ('image', 'video', 'external_video');
  end if;
end
$$;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,24}$'),
  auth_email text not null unique,
  full_name text not null,
  headline text not null default 'Career development member',
  avatar_url text,
  role public.user_role not null default 'member',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  body text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.post_media (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  media_type public.post_media_type not null default 'image',
  url text not null,
  storage_path text,
  external_provider text,
  alt_text text,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  parent_id uuid references public.comments(id) on delete cascade,
  body text not null check (char_length(trim(body)) > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists posts_author_created_idx on public.posts(author_id, created_at desc);
create index if not exists post_media_post_sort_idx on public.post_media(post_id, sort_order);
create index if not exists comments_post_created_idx on public.comments(post_id, created_at);
create index if not exists comments_parent_idx on public.comments(parent_id);

create or replace function public.is_admin(check_user_id uuid default auth.uid())
returns boolean
language sql
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = check_user_id
      and role = 'admin'
      and is_active = true
  );
$$;

create or replace function public.owns_post(check_post_id uuid, check_user_id uuid default auth.uid())
returns boolean
language sql
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.posts
    where id = check_post_id
      and author_id = check_user_id
  );
$$;

alter table public.profiles enable row level security;
alter table public.posts enable row level security;
alter table public.post_media enable row level security;
alter table public.comments enable row level security;

grant usage on schema public to authenticated;
grant select on public.profiles, public.posts, public.post_media, public.comments to authenticated;
grant insert on public.posts, public.post_media, public.comments to authenticated;
grant update on public.posts, public.comments to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'profiles'
  ) then
    alter publication supabase_realtime add table public.profiles;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'posts'
  ) then
    alter publication supabase_realtime add table public.posts;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'post_media'
  ) then
    alter publication supabase_realtime add table public.post_media;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'comments'
  ) then
    alter publication supabase_realtime add table public.comments;
  end if;
end
$$;

drop policy if exists "profiles_select_authenticated" on public.profiles;
create policy "profiles_select_authenticated"
on public.profiles for select
to authenticated
using (is_active = true or id = auth.uid() or public.is_admin());

drop policy if exists "profiles_update_owner_basic" on public.profiles;
create policy "profiles_update_owner_basic"
on public.profiles for update
to authenticated
using (id = auth.uid())
with check (id = auth.uid());

drop policy if exists "posts_select_authenticated" on public.posts;
create policy "posts_select_authenticated"
on public.posts for select
to authenticated
using (true);

drop policy if exists "posts_insert_owner" on public.posts;
create policy "posts_insert_owner"
on public.posts for insert
to authenticated
with check (author_id = auth.uid());

drop policy if exists "posts_update_owner" on public.posts;
create policy "posts_update_owner"
on public.posts for update
to authenticated
using (author_id = auth.uid())
with check (author_id = auth.uid());

drop policy if exists "post_media_select_authenticated" on public.post_media;
create policy "post_media_select_authenticated"
on public.post_media for select
to authenticated
using (true);

drop policy if exists "post_media_insert_post_owner" on public.post_media;
create policy "post_media_insert_post_owner"
on public.post_media for insert
to authenticated
with check (public.owns_post(post_id));

drop policy if exists "comments_select_authenticated" on public.comments;
create policy "comments_select_authenticated"
on public.comments for select
to authenticated
using (true);

drop policy if exists "comments_insert_owner" on public.comments;
create policy "comments_insert_owner"
on public.comments for insert
to authenticated
with check (author_id = auth.uid());

drop policy if exists "comments_update_owner" on public.comments;
create policy "comments_update_owner"
on public.comments for update
to authenticated
using (author_id = auth.uid())
with check (author_id = auth.uid());

revoke update on public.profiles from authenticated;
grant update (full_name, headline, avatar_url, updated_at) on public.profiles to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'profile-media',
  'profile-media',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']
)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'post-media',
  'post-media',
  true,
  20971520,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']
)
on conflict (id) do nothing;

grant select, insert, update, delete on storage.objects to authenticated;

drop policy if exists "media_select_public_buckets" on storage.objects;
create policy "media_select_public_buckets"
on storage.objects for select
to authenticated
using (bucket_id in ('profile-media', 'post-media'));

drop policy if exists "profile_media_upload_own_folder" on storage.objects;
create policy "profile_media_upload_own_folder"
on storage.objects for insert
to authenticated
with check (bucket_id = 'profile-media' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "post_media_upload_own_folder" on storage.objects;
create policy "post_media_upload_own_folder"
on storage.objects for insert
to authenticated
with check (bucket_id = 'post-media' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "media_update_own_folder" on storage.objects;
create policy "media_update_own_folder"
on storage.objects for update
to authenticated
using (bucket_id in ('profile-media', 'post-media') and (storage.foldername(name))[1] = auth.uid()::text)
with check (bucket_id in ('profile-media', 'post-media') and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "media_delete_own_folder" on storage.objects;
create policy "media_delete_own_folder"
on storage.objects for delete
to authenticated
using (bucket_id in ('profile-media', 'post-media') and (storage.foldername(name))[1] = auth.uid()::text);

-- Bootstrap the first admin:
-- 1. In Supabase Dashboard > Authentication > Users, create:
--    Email: 3inlovewith6@gmail.com
--    Password: use your private admin password.
-- 2. Copy that user's Auth UID and run this with the UID substituted:
--
-- insert into public.profiles (id, username, auth_email, full_name, headline, role)
-- values (
--   '<ADMIN_AUTH_USER_ID>',
--   '3inlovewith6',
--   '3inlovewith6@gmail.com',
--   'Admin',
--   'Portal administrator',
--   'admin'
-- )
-- on conflict (id) do update set role = 'admin', is_active = true;
