create table public.company_public_offer_groups (
 company_id uuid primary key references public.companies(id) on delete cascade,
 company_name text not null check (length(btrim(company_name)) between 1 and 200),
 invite_url text check (invite_url is null or invite_url ~ '^https://chat[.]whatsapp[.]com/[A-Za-z0-9_-]{10,128}$')
);
alter table public.company_public_offer_groups enable row level security;
revoke all on public.company_public_offer_groups from public, anon, authenticated;
grant select on public.company_public_offer_groups to anon, authenticated;
grant insert, update on public.company_public_offer_groups to authenticated;
create policy "published invite links" on public.company_public_offer_groups for select to anon, authenticated using (invite_url is not null);
create policy "members read own invite settings" on public.company_public_offer_groups for select to authenticated using (auth.uid() is not null and public.is_company_member(company_id));
create policy "members insert own invite settings" on public.company_public_offer_groups for insert to authenticated with check (auth.uid() is not null and public.is_company_member(company_id));
create policy "members update own invite settings" on public.company_public_offer_groups for update to authenticated using (auth.uid() is not null and public.is_company_member(company_id)) with check (auth.uid() is not null and public.is_company_member(company_id));
