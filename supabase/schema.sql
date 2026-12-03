create table if not exists public.materials_hub_state (
  id integer primary key check (id = 1),
  subjects jsonb not null default '[]'::jsonb,
  posts jsonb not null default '[]'::jsonb,
  notifications jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

insert into public.materials_hub_state (id)
values (1)
on conflict (id) do nothing;

alter table public.materials_hub_state enable row level security;

drop policy if exists "public can read materials state" on public.materials_hub_state;
create policy "public can read materials state"
  on public.materials_hub_state for select
  to anon, authenticated
  using (true);

drop policy if exists "authenticated can write materials state" on public.materials_hub_state;
create policy "authenticated can write materials state"
  on public.materials_hub_state for update
  to authenticated
  using (true)
  with check (true);

drop policy if exists "authenticated can insert materials state" on public.materials_hub_state;
create policy "authenticated can insert materials state"
  on public.materials_hub_state for insert
  to authenticated
  with check (id = 1);

create or replace function public.touch_materials_hub_state()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists materials_hub_state_updated_at on public.materials_hub_state;
create trigger materials_hub_state_updated_at
before update on public.materials_hub_state
for each row execute function public.touch_materials_hub_state();
