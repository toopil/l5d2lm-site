-- Agenda L5D2LM : données privées, projection publique et publication atomique.
begin;

create table public.l5d2lm_agenda_events (
  id uuid primary key,
  owner_id uuid not null references auth.users(id),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  category text not null check (category in (
    'massage-intuitif', 'massage-eclair', 'massage-aquatique', 'jeu-danse',
    'colo', 'animation', 'espaces', 'transmission', 'autre', 'personnel'
  )),
  stage text not null default 'idea'
    check (stage in ('idea', 'planning', 'confirmed', 'finished', 'cancelled')),
  registration text not null default 'closed'
    check (registration in ('closed', 'preopen', 'open', 'full')),
  start_date date check (start_date between date '0001-01-01' and date '9999-12-31'),
  end_date date,
  date_approximate boolean not null default false,
  start_time time check (start_time < time '24:00'),
  end_time time check (end_time < time '24:00'),
  place text not null default '' check (char_length(place) <= 200),
  address text not null default '' check (char_length(address) <= 300),
  photo_url text constraint agenda_public_photo_url check (
    char_length(photo_url) <= 2000
    and photo_url ~* '^https://[^/@?#[:space:][:cntrl:]]+([/?#][^[:space:][:cntrl:]]*)?$'
    and photo_url !~* '/storage/v1/(object|render/image)/(sign|authenticated)/'
    and photo_url !~* '/l5d2lm-(private-originals|admin-thumbnails)([/#?]|$)'
  ),
  photo_alt text not null default '' check (char_length(photo_alt) <= 200),
  description text not null default '' check (char_length(description) <= 8000),
  price text not null default '' check (char_length(price) <= 160),
  info_url text check (char_length(info_url) <= 2000 and info_url ~* '^https?://[^[:space:][:cntrl:]]+$'),
  registration_url text check (char_length(registration_url) <= 2000 and registration_url ~* '^https?://[^[:space:][:cntrl:]]+$'),
  private_notes text not null default '' check (char_length(private_notes) <= 12000),
  decision text not null default '' check (char_length(decision) <= 300),
  decision_resolved boolean not null default false,
  deadline_fixed date check (deadline_fixed between date '0001-01-01' and date '9999-12-31'),
  deadline_months smallint check (deadline_months between 1 and 4),
  deadline_due date generated always as (
    coalesce(deadline_fixed, (start_date - make_interval(months => deadline_months))::date)
  ) stored check (deadline_due between date '0001-01-01' and date '9999-12-31'),
  archived boolean not null default false,
  published_at timestamptz,
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  constraint agenda_date_order check (
    end_date is null or (start_date is not null and end_date >= start_date and end_date <= date '9999-12-31')
  ),
  constraint agenda_date_required check (
    start_date is not null or (not date_approximate and start_time is null and end_time is null and deadline_months is null)
  ),
  constraint agenda_time_order check (
    end_time is null or (start_time is not null and
      (coalesce(end_date, start_date) > start_date or end_time > start_time))
  ),
  constraint agenda_zurich_time check (
    (start_time is null or
      ((start_date + start_time) at time zone 'Europe/Zurich') at time zone 'Europe/Zurich' = start_date + start_time)
    and (end_time is null or
      ((coalesce(end_date, start_date) + end_time) at time zone 'Europe/Zurich') at time zone 'Europe/Zurich'
      = coalesce(end_date, start_date) + end_time)
  ),
  constraint agenda_deadline_kind check (
    num_nonnulls(deadline_fixed, deadline_months) <= 1 and
    (decision <> '' or (deadline_fixed is null and deadline_months is null and not decision_resolved))
  ),
  constraint agenda_publishable check (
    published_at is null or (category <> 'personnel' and not archived)
  )
);

create index l5d2lm_agenda_events_owner_idx on public.l5d2lm_agenda_events (owner_id, id);

create table public.l5d2lm_agenda_public (
  id uuid primary key references public.l5d2lm_agenda_events(id) on delete cascade,
  title text not null,
  category text not null check (category <> 'personnel'),
  stage text not null,
  registration text not null,
  start_date date not null,
  end_date date,
  start_time time,
  end_time time,
  place text not null,
  address text not null,
  photo_url text,
  photo_alt text not null,
  description text not null,
  price text not null,
  info_url text,
  registration_url text,
  constraint agenda_public_no_inactive_signup check (
    registration_url is null or (stage not in ('cancelled', 'finished') and registration in ('preopen', 'open'))
  )
);

alter table public.l5d2lm_agenda_events enable row level security;
alter table public.l5d2lm_agenda_public enable row level security;

revoke all on public.l5d2lm_agenda_events, public.l5d2lm_agenda_public from public, anon, authenticated;
grant select on public.l5d2lm_agenda_events to authenticated;
grant select on public.l5d2lm_agenda_public to anon, authenticated;

create policy l5d2lm_agenda_owner_read on public.l5d2lm_agenda_events
for select to authenticated
using (owner_id = (select auth.uid()) and (select public.l5d2lm_can_admin()));

create policy l5d2lm_agenda_public_read on public.l5d2lm_agenda_public
for select to anon, authenticated using (true);

create function public.l5d2lm_agenda_write(
  p_id uuid, p_version integer, p_action text, p_fields jsonb default '{}'::jsonb
) returns public.l5d2lm_agenda_events
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  entry public.l5d2lm_agenda_events;
begin
  if actor is null or public.l5d2lm_can_admin() is distinct from true then
    raise exception 'Compte administrateur AAL2 requis' using errcode = '42501';
  end if;
  if p_id is null or p_action is null or p_action not in (
    'save', 'publish', 'unpublish', 'cancel', 'archive', 'restore'
  ) or (p_version is null and p_action <> 'save') then
    raise exception 'Opération inconnue' using errcode = '22023';
  end if;

  if p_version is null then
    -- Le même identifiant est conservé si le client réessaie après une coupure.
    insert into public.l5d2lm_agenda_events (id, owner_id, title, category)
    values (p_id, actor, p_fields ->> 'title', p_fields ->> 'category')
    on conflict (id) do nothing returning * into entry;
  else
    select * into entry from public.l5d2lm_agenda_events
      where id = p_id and owner_id = actor and version = p_version
      for update;
  end if;

  if not found then
    raise exception 'Activité absente ou version modifiée. Rechargez l’agenda.'
      using errcode = 'PT409';
  end if;

  if p_action = 'save' then
    -- Liste autorisée : aucun champ de propriété, de version ou de publication
    -- ne peut être modifié dans le formulaire.
    entry.title := btrim(p_fields ->> 'title');
    entry.category := p_fields ->> 'category';
    entry.stage := p_fields ->> 'stage';
    entry.registration := p_fields ->> 'registration';
    entry.start_date := (p_fields ->> 'start_date')::date;
    entry.end_date := (p_fields ->> 'end_date')::date;
    entry.date_approximate := coalesce((p_fields ->> 'date_approximate')::boolean, false);
    entry.start_time := (p_fields ->> 'start_time')::time;
    entry.end_time := (p_fields ->> 'end_time')::time;
    entry.place := coalesce(p_fields ->> 'place', '');
    entry.address := coalesce(p_fields ->> 'address', '');
    entry.photo_url := p_fields ->> 'photo_url';
    entry.photo_alt := coalesce(p_fields ->> 'photo_alt', '');
    entry.description := coalesce(p_fields ->> 'description', '');
    entry.price := coalesce(p_fields ->> 'price', '');
    entry.info_url := p_fields ->> 'info_url';
    entry.registration_url := p_fields ->> 'registration_url';
    entry.private_notes := coalesce(p_fields ->> 'private_notes', '');
    entry.decision := coalesce(btrim(p_fields ->> 'decision'), '');
    entry.decision_resolved := coalesce((p_fields ->> 'decision_resolved')::boolean, false);
    entry.deadline_fixed := (p_fields ->> 'deadline_fixed')::date;
    entry.deadline_months := (p_fields ->> 'deadline_months')::smallint;
  elsif p_action = 'archive' then
    entry.archived := true;
  elsif p_action = 'restore' then
    entry.archived := false;
  elsif p_action = 'cancel' then
    entry.stage := 'cancelled';
  end if;

  if entry.stage in ('cancelled', 'finished') then
    entry.registration := 'closed';
  end if;

  if p_action = 'publish' then
    if entry.category = 'personnel' or entry.archived or
      entry.start_date is null or entry.date_approximate then
      raise exception 'Une activité publique doit avoir une date ferme et une catégorie publiable.'
        using errcode = '22023';
    end if;
    insert into public.l5d2lm_agenda_public (
      id, title, category, stage, registration, start_date, end_date, start_time,
      end_time, place, address, photo_url, photo_alt, description, price, info_url, registration_url
    ) values (
      entry.id, entry.title, entry.category, entry.stage, entry.registration, entry.start_date,
      entry.end_date, entry.start_time, entry.end_time, entry.place, entry.address,
      entry.photo_url, entry.photo_alt, entry.description,
      entry.price, case when entry.stage <> 'cancelled' then entry.info_url end,
      case when entry.registration in ('open', 'preopen') then entry.registration_url end
    ) on conflict (id) do update set
      title = excluded.title, category = excluded.category, stage = excluded.stage,
      registration = excluded.registration, start_date = excluded.start_date,
      end_date = excluded.end_date, start_time = excluded.start_time, end_time = excluded.end_time,
      place = excluded.place, address = excluded.address,
      photo_url = excluded.photo_url, photo_alt = excluded.photo_alt,
      description = excluded.description, price = excluded.price,
      info_url = excluded.info_url, registration_url = excluded.registration_url;
    entry.published_at := now();
  elsif p_action = 'unpublish' or entry.archived or entry.category = 'personnel' then
    delete from public.l5d2lm_agenda_public where id = entry.id;
    entry.published_at := null;
  elsif entry.stage = 'cancelled' then
    -- Prévenir sur la fiche déjà annoncée sans publier les modifications du brouillon.
    update public.l5d2lm_agenda_public set stage = 'cancelled', registration = 'closed',
      info_url = null, registration_url = null where id = entry.id;
  end if;

  update public.l5d2lm_agenda_events set
    title = entry.title, category = entry.category, stage = entry.stage,
    registration = entry.registration, start_date = entry.start_date, end_date = entry.end_date,
    date_approximate = entry.date_approximate, start_time = entry.start_time, end_time = entry.end_time,
    place = entry.place, address = entry.address, photo_url = entry.photo_url, photo_alt = entry.photo_alt,
    description = entry.description, price = entry.price, info_url = entry.info_url,
    registration_url = entry.registration_url, private_notes = entry.private_notes,
    decision = entry.decision, decision_resolved = entry.decision_resolved,
    deadline_fixed = entry.deadline_fixed, deadline_months = entry.deadline_months,
    archived = entry.archived, published_at = entry.published_at, updated_at = now(),
    version = coalesce(p_version + 1, 1)
  where id = entry.id returning * into entry;

  insert into public.l5d2lm_admin_events (actor_id, event_type, object_type, object_id, summary)
  values (actor, case when p_version is null then 'create' else p_action end, 'agenda', entry.id, 'Agenda L5D2LM');
  return entry;
end;
$$;

revoke all on function public.l5d2lm_agenda_write(uuid, integer, text, jsonb) from public, anon, authenticated;
grant execute on function public.l5d2lm_agenda_write(uuid, integer, text, jsonb) to authenticated;

commit;
