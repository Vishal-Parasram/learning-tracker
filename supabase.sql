create table if not exists public.learning_entries (
  user_id uuid not null references auth.users(id) on delete cascade,
  entry_id text not null,
  payload jsonb not null,
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (user_id, entry_id)
);

alter table public.learning_entries enable row level security;

drop policy if exists "Users can read own learning entries" on public.learning_entries;
create policy "Users can read own learning entries"
  on public.learning_entries for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert own learning entries" on public.learning_entries;
create policy "Users can insert own learning entries"
  on public.learning_entries for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update own learning entries" on public.learning_entries;
create policy "Users can update own learning entries"
  on public.learning_entries for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete own learning entries" on public.learning_entries;
create policy "Users can delete own learning entries"
  on public.learning_entries for delete
  using (auth.uid() = user_id);
