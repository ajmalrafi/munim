create table public.munim_campaigns (
  id uuid primary key,
  created_at timestamptz not null,
  report jsonb not null check (jsonb_typeof(report) = 'object' and jsonb_typeof(report->'calls') = 'array')
);
create index munim_campaigns_recent on public.munim_campaigns (created_at desc, id desc);
alter table public.munim_campaigns enable row level security;
revoke all on table public.munim_campaigns from public, anon, authenticated, service_role;
grant select, insert, update on table public.munim_campaigns to service_role;
