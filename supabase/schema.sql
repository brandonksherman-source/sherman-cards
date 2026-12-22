-- Sherman Cards – database setup for Supabase.
-- Paste this whole file into Supabase › SQL Editor › New query, then click Run. Safe to run once on a new project.
--
-- Who can do what (enforced by the database, not just the website):
--   * Anyone on the internet can VIEW active cards (through get_card) and send a contact / log a view.
--   * A signed-in person can create ONE card, only with a valid invite code, and edit only their own card.
--   * A company (team) owner can edit the company info shared by their team's cards and make invites for the team.
--   * Admins (you) can make invites for anyone, see every card, and turn cards off.

create extension if not exists citext;
create extension if not exists pgcrypto;

-- ---------- tables ----------

create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 120),
  tagline text not null default '' check (length(tagline) <= 160),
  about text not null default '' check (length(about) <= 1000),
  phone text not null default '' check (length(phone) <= 40),
  fax text not null default '' check (length(fax) <= 40),
  website text not null default '' check (length(website) <= 300),
  street text not null default '' check (length(street) <= 160),
  city text not null default '' check (length(city) <= 80),
  state text not null default '' check (length(state) <= 40),
  zip text not null default '' check (length(zip) <= 20),
  logo_url text not null default '' check (length(logo_url) <= 500),
  theme text not null default 'light' check (theme in ('ahrens','steel','safety','light','midnight','forest')),
  certifications text[] not null default '{}',
  services text[] not null default '{}',
  links jsonb not null default '[]' check (jsonb_typeof(links) = 'array' and jsonb_array_length(links) <= 20),
  lock_theme boolean not null default true,
  owner uuid references auth.users on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.cards (
  id uuid primary key references auth.users on delete cascade,
  slug citext not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  active boolean not null default true,
  first_name text not null default '' check (length(first_name) <= 60),
  last_name text not null default '' check (length(last_name) <= 60),
  title text not null default '' check (length(title) <= 100),
  company text not null default '' check (length(company) <= 120),   -- only used when not on a team
  tagline text not null default '' check (length(tagline) <= 160),
  email text not null default '' check (length(email) <= 200),
  mobile text not null default '' check (length(mobile) <= 40),
  office_phone text not null default '' check (length(office_phone) <= 40),
  website text not null default '' check (length(website) <= 300),
  address text not null default '' check (length(address) <= 200),
  bio text not null default '' check (length(bio) <= 1000),
  links jsonb not null default '[]' check (jsonb_typeof(links) = 'array' and jsonb_array_length(links) <= 20),
  services text[] not null default '{}',
  theme text not null default 'light' check (theme in ('ahrens','steel','safety','light','midnight','forest')),
  photo_url text not null default '' check (length(photo_url) <= 500),
  direct text not null default 'off' check (length(direct) <= 300),     -- 'off', 'contact', or an https:// link
  show_exchange boolean not null default true,
  team_id uuid references public.teams on delete set null,
  is_admin boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.invites (
  code text primary key default encode(gen_random_bytes(6), 'hex'),
  team_id uuid references public.teams on delete cascade,
  make_admin boolean not null default false,
  note text not null default '',
  max_uses int not null default 1 check (max_uses between 1 and 500),
  uses int not null default 0,
  expires_at timestamptz not null default now() + interval '30 days',
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.events (
  id bigserial primary key,
  card_id uuid not null references public.cards on delete cascade,
  event text not null,
  detail text not null default '',
  source text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists events_card_time on public.events (card_id, created_at desc);

create table if not exists public.contacts (
  id bigserial primary key,
  card_id uuid not null references public.cards on delete cascade,
  name text not null,
  phone text not null default '',
  email text not null default '',
  company text not null default '',
  note text not null default '',
  lat double precision,
  lon double precision,
  source text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists contacts_card_time on public.contacts (card_id, created_at desc);

-- ---------- helpers ----------

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from cards where id = auth.uid()), false);
$$;

create or replace function public.owns_team(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from teams where id = t and owner = auth.uid());
$$;

create or replace function public.clip(v text, n int) returns text
language sql immutable as $$ select left(coalesce(btrim(v), ''), n); $$;

create or replace function public.touch_updated() returns trigger
language plpgsql as $$ begin new.updated_at = now(); return new; end; $$;
drop trigger if exists cards_touch on public.cards;
create trigger cards_touch before update on public.cards for each row execute function public.touch_updated();

-- ---------- row level security ----------

alter table public.teams enable row level security;
alter table public.cards enable row level security;
alter table public.invites enable row level security;
alter table public.events enable row level security;
alter table public.contacts enable row level security;

drop policy if exists "own card read" on public.cards;
create policy "own card read" on public.cards for select to authenticated
  using (id = auth.uid() or public.is_admin() or (team_id is not null and public.owns_team(team_id)));
drop policy if exists "own card update" on public.cards;
create policy "own card update" on public.cards for update to authenticated
  using (id = auth.uid() or public.is_admin()) with check (id = auth.uid() or public.is_admin());

-- People may only change these columns on their own card (not slug, team, admin flag).
revoke update on public.cards from authenticated, anon;
grant update (first_name, last_name, title, company, tagline, email, mobile, office_phone, website, address, bio,
  links, services, theme, photo_url, direct, show_exchange) on public.cards to authenticated;

drop policy if exists "team read" on public.teams;
create policy "team read" on public.teams for select to authenticated
  using (owner = auth.uid() or public.is_admin() or id = (select team_id from public.cards where id = auth.uid()));
drop policy if exists "team update" on public.teams;
create policy "team update" on public.teams for update to authenticated
  using (owner = auth.uid() or public.is_admin()) with check (owner = auth.uid() or public.is_admin());
revoke update on public.teams from authenticated, anon;
grant update (name, tagline, about, phone, fax, website, street, city, state, zip, logo_url, theme,
  certifications, services, links, lock_theme) on public.teams to authenticated;

drop policy if exists "invites read" on public.invites;
create policy "invites read" on public.invites for select to authenticated
  using (public.is_admin() or (team_id is not null and public.owns_team(team_id)));
drop policy if exists "invites delete" on public.invites;
create policy "invites delete" on public.invites for delete to authenticated
  using (public.is_admin() or (team_id is not null and public.owns_team(team_id)));

drop policy if exists "events read" on public.events;
create policy "events read" on public.events for select to authenticated
  using (card_id = auth.uid() or public.is_admin());
drop policy if exists "contacts read" on public.contacts;
create policy "contacts read" on public.contacts for select to authenticated
  using (card_id = auth.uid() or public.is_admin());
drop policy if exists "contacts delete" on public.contacts;
create policy "contacts delete" on public.contacts for delete to authenticated
  using (card_id = auth.uid());

-- ---------- public functions (what the card pages call) ----------

-- Everything a card page needs, with the company info applied.
create or replace function public.get_card(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'slug', c.slug, 'first_name', c.first_name, 'last_name', c.last_name, 'title', c.title,
    'email', c.email, 'mobile', c.mobile, 'office_phone', c.office_phone, 'website', c.website,
    'address', c.address, 'bio', c.bio, 'links', c.links, 'photo_url', c.photo_url, 'direct', c.direct,
    'show_exchange', c.show_exchange,
    'theme', case when t.id is not null and t.lock_theme then t.theme else c.theme end,
    'services', case when t.id is not null and cardinality(t.services) > 0 then t.services else c.services end,
    'company', coalesce(t.name, c.company), 'tagline', coalesce(nullif(t.tagline, ''), c.tagline),
    'team', case when t.id is null then null else jsonb_build_object(
      'name', t.name, 'about', t.about, 'phone', t.phone, 'fax', t.fax, 'website', t.website,
      'street', t.street, 'city', t.city, 'state', t.state, 'zip', t.zip, 'logo_url', t.logo_url,
      'certifications', t.certifications, 'links', t.links) end)
  from cards c left join teams t on t.id = c.team_id
  where c.slug = p_slug and c.active;
$$;

create or replace function public.log_event(p_slug text, p_event text, p_detail text default '', p_source text default '')
returns void language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  select id into cid from cards where slug = p_slug and active;
  if cid is null then return; end if;
  if p_event not in ('view','save_contact','exchange_open','link','share','copy','call','text','email','wallet','qr') then return; end if;
  if (select count(*) from events where card_id = cid and created_at > now() - interval '1 minute') >= 120 then return; end if;
  insert into events (card_id, event, detail, source)
  values (cid, p_event, clip(p_detail, 120), clip(p_source, 10));
end $$;

create or replace function public.send_contact(p_slug text, p_name text, p_phone text default '', p_email text default '',
  p_company text default '', p_note text default '', p_lat double precision default null, p_lon double precision default null,
  p_source text default '') returns boolean
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  select id into cid from cards where slug = p_slug and active and show_exchange;
  if cid is null then return false; end if;
  if clip(p_name, 100) = '' or (clip(p_phone, 40) = '' and clip(p_email, 120) = '') then return false; end if;
  if (select count(*) from contacts where card_id = cid and created_at > now() - interval '1 minute') >= 5 then return false; end if;
  insert into contacts (card_id, name, phone, email, company, note, lat, lon, source)
  values (cid, clip(p_name, 100), clip(p_phone, 40), clip(p_email, 120), clip(p_company, 120), clip(p_note, 1000),
    case when p_lat between -90 and 90 then round(p_lat::numeric, 4)::double precision end,
    case when p_lon between -180 and 180 then round(p_lon::numeric, 4)::double precision end,
    clip(p_source, 10));
  return true;
end $$;

-- ---------- signed-in functions (what the editor calls) ----------

create or replace function public.slug_available(p_slug text) returns boolean
language sql stable security definer set search_path = public as $$
  select p_slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'
     and p_slug not in ('app','admin','assets','api','new','login','signup','www','help','about','index','404')
     and not exists (select 1 from cards where slug = p_slug);
$$;

-- Turn an invite into a card for the signed-in person.
create or replace function public.redeem_invite(p_code text, p_slug text, p_first text, p_last text) returns text
language plpgsql security definer set search_path = public as $$
declare inv invites; uid uuid := auth.uid(); em text;
begin
  if uid is null then raise exception 'Please sign in first.'; end if;
  if exists (select 1 from cards where id = uid) then raise exception 'You already have a card.'; end if;
  select * into inv from invites where code = lower(btrim(p_code)) for update;
  if inv.code is null or inv.uses >= inv.max_uses or inv.expires_at < now() then
    raise exception 'That invite code is not valid or has been used up.'; end if;
  if not slug_available(lower(btrim(p_slug))) then raise exception 'That card name is taken or not allowed.'; end if;
  select email into em from auth.users where id = uid;
  insert into cards (id, slug, first_name, last_name, email, team_id, is_admin, theme)
  values (uid, lower(btrim(p_slug)), clip(p_first, 60), clip(p_last, 60), coalesce(em, ''), inv.team_id, inv.make_admin,
    coalesce((select theme from teams where id = inv.team_id), 'light'));
  update invites set uses = uses + 1 where code = inv.code;
  -- the first admin becomes the owner of a company that has no owner yet
  if inv.make_admin and inv.team_id is not null then
    update teams set owner = uid where id = inv.team_id and owner is null;
  end if;
  return lower(btrim(p_slug));
end $$;

create or replace function public.create_invite(p_team uuid default null, p_uses int default 1, p_note text default '')
returns text language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if not (is_admin() or (p_team is not null and owns_team(p_team))) then raise exception 'Not allowed.'; end if;
  insert into invites (team_id, max_uses, note, created_by)
  values (p_team, greatest(1, least(coalesce(p_uses, 1), 500)), clip(p_note, 120), auth.uid())
  returning code into c;
  return c;
end $$;

-- Admin: make a company (team) and give it an owner (by their card name).
create or replace function public.create_team(p_name text, p_owner_slug text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare tid uuid; oid uuid;
begin
  if not is_admin() then raise exception 'Not allowed.'; end if;
  select id into oid from cards where slug = p_owner_slug;
  insert into teams (name, owner) values (clip(p_name, 120), coalesce(oid, auth.uid())) returning id into tid;
  return tid;
end $$;

-- Admin: move a card onto a team (or off with null), or turn it on/off.
create or replace function public.admin_set_card(p_slug text, p_team uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Not allowed.'; end if;
  update cards set team_id = p_team, active = p_active where slug = p_slug;
end $$;

revoke all on function public.redeem_invite, public.create_invite, public.create_team, public.admin_set_card from anon, public;
grant execute on function public.redeem_invite, public.create_invite, public.create_team, public.admin_set_card,
  public.slug_available to authenticated;
grant execute on function public.get_card, public.log_event, public.send_contact to anon, authenticated;

-- ---------- table access for the website (newer Supabase projects don't grant this automatically) ----------
grant usage on schema public to anon, authenticated;
grant select on public.cards, public.teams, public.invites, public.events, public.contacts to authenticated;
grant delete on public.contacts, public.invites to authenticated;
grant execute on function public.is_admin(), public.owns_team(uuid), public.clip(text, int) to anon, authenticated;

-- ---------- photo storage ----------
-- Public bucket: anyone can see photos; each person can only add/replace files in their own folder (their user id).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', true, 2097152, array['image/jpeg','image/png','image/webp','image/svg+xml'])
on conflict (id) do nothing;

drop policy if exists "photos own insert" on storage.objects;
create policy "photos own insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "photos own update" on storage.objects;
create policy "photos own update" on storage.objects for update to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "photos own delete" on storage.objects;
create policy "photos own delete" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------- starting company: Ahrens Contracting (public info from ahrenscontracting.com) ----------
insert into public.teams (name, tagline, about, phone, fax, website, street, city, state, zip, logo_url, theme,
  certifications, services, links)
select 'Ahrens Contracting, Inc.', 'Been there. Wrecked that.',
  'Woman owned and operated demolition and excavation contractor, founded in 1983. Located in St. Louis, Missouri and Illinois, servicing customers nationwide.',
  '314-631-7799', '314-621-0977', 'https://ahrenscontracting.com', '140 Lafayette Ave.', 'St. Louis', 'MO', '63104',
  'https://brandonksherman-source.github.io/sherman-cards/assets/ahrens-logo.svg', 'ahrens',
  array['WBE','WBENC','Avetta','ISN'],
  array['Demolition','Excavation','Environmental Remediation','Dumpsters & Hauling','Hydro Excavation','Emergency Services','Saw Cutting'],
  '[{"label":"Website","url":"https://ahrenscontracting.com","icon":"web"},
    {"label":"Request a bid","url":"https://ahrenscontracting.com","icon":"bid"},
    {"label":"Facebook","url":"https://www.facebook.com/profile.php?id=100057477587056","icon":"facebook"},
    {"label":"LinkedIn","url":"https://www.linkedin.com/company/ahrens-contracting-inc./","icon":"linkedin"},
    {"label":"Directions to the shop","url":"https://maps.google.com/?q=140+Lafayette+Ave,+St.+Louis,+MO+63104","icon":"map"}]'::jsonb
where not exists (select 1 from public.teams where name = 'Ahrens Contracting, Inc.');

-- ---------- your first invite ----------
-- Makes one admin invite (for you), on the Ahrens company. The code shows in the results below after you click Run.
insert into public.invites (team_id, make_admin, note, max_uses, expires_at)
select (select id from public.teams where name = 'Ahrens Contracting, Inc.'), true, 'Brandon (admin)', 1, now() + interval '60 days'
where not exists (select 1 from public.invites where make_admin);
select code as "Your admin invite code" from public.invites where make_admin and uses < max_uses;
