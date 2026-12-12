-- Naturkort: kør dette én gang i Supabase → SQL Editor → New query → Run
create table if not exists public.nk_categories (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  color text not null default '#e4572e',
  updated_at timestamptz not null default now(),
  deleted boolean not null default false
);
create table if not exists public.nk_places (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  note text,
  lat double precision not null,
  lng double precision not null,
  cats uuid[] not null default '{}',
  addr text,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false
);
alter table public.nk_categories enable row level security;
alter table public.nk_places enable row level security;
-- Hver bruger kan kun se og ændre sine egne rækker
create policy "egne kategorier" on public.nk_categories for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "egne steder" on public.nk_places for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
