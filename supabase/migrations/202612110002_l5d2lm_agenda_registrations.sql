-- Inscriptions de l’agenda et notifications à l’organisateur.
begin;

create table public.l5d2lm_agenda_registrations (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.l5d2lm_agenda_events(id),
  event_title text not null,
  full_name text not null,
  email text not null,
  kind text not null check (kind in ('registration', 'preregistration')),
  created_at timestamptz not null default now(),
  mail_due_at timestamptz not null default now(),
  mail_lease uuid,
  mail_attempts integer not null default 0,
  mail_sent_at timestamptz,
  unique (event_id, email)
);
create index l5d2lm_agenda_registrations_event_date_idx
  on public.l5d2lm_agenda_registrations (event_id, created_at);
create index l5d2lm_agenda_registrations_mail_due_idx
  on public.l5d2lm_agenda_registrations (mail_due_at) where mail_sent_at is null;

alter table public.l5d2lm_agenda_registrations enable row level security;
revoke all on public.l5d2lm_agenda_registrations from public, anon, authenticated;
grant select (id, event_id, full_name, email, kind, created_at)
  on public.l5d2lm_agenda_registrations to authenticated;

create policy l5d2lm_agenda_registrations_owner_read on public.l5d2lm_agenda_registrations
for select to authenticated
using ((select public.l5d2lm_can_admin()) and exists (
  select 1 from public.l5d2lm_agenda_events entry
  where entry.id = event_id and entry.owner_id = (select auth.uid())
));

create function public.l5d2lm_agenda_register(p_event_id uuid, p_name text, p_email text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  entry public.l5d2lm_agenda_public;
  contact_name text := btrim(p_name);
  contact_email text := lower(btrim(p_email));
begin
  if contact_name is null or char_length(contact_name) not between 1 and 120
    or contact_name ~ '[[:cntrl:]]' or contact_email is null
    or char_length(contact_email) > 254
    or contact_email !~ '^[^@[:cntrl:][:space:]]+@[^@[:cntrl:][:space:]]+[.][^@[:cntrl:][:space:]]+$' then
    raise exception 'Nom et e-mail valides requis.' using errcode = '22023';
  end if;

  -- Même ordre de verrouillage que la publication : activité, puis fiche.
  perform 1 from public.l5d2lm_agenda_events where id = p_event_id for key share;
  select * into entry from public.l5d2lm_agenda_public where id = p_event_id for update;
  if not found or entry.stage in ('cancelled', 'finished') or
    entry.registration not in ('open', 'preopen') or entry.registration_url is not null then
    raise exception 'Les inscriptions en ligne sont fermées pour cette activité.' using errcode = 'PT409';
  end if;

  if exists (
    select 1 from public.l5d2lm_agenda_registrations
    where event_id = entry.id and email = contact_email
  ) then
    -- Même réponse publique pour une inscription répétée.
    return true;
  end if;

  if (
    select count(*) from public.l5d2lm_agenda_registrations
    where event_id = entry.id and created_at >= now() - interval '1 minute'
  ) >= 30 then
    raise exception 'Le formulaire est momentanément très sollicité.' using errcode = 'PT429';
  end if;

  insert into public.l5d2lm_agenda_registrations (event_id, event_title, full_name, email, kind)
  values (entry.id, entry.title, contact_name, contact_email,
    case entry.registration when 'preopen' then 'preregistration' else 'registration' end);
  return true;
end;
$$;

create function public.l5d2lm_agenda_registration_counts()
returns table (event_id uuid, registrations bigint, preregistrations bigint)
language sql
stable
set search_path = ''
as $$
  select entry.event_id, count(*) filter (where entry.kind = 'registration'),
    count(*) filter (where entry.kind = 'preregistration')
  from public.l5d2lm_agenda_registrations entry
  group by entry.event_id;
$$;

-- Les colonnes de livraison restent réservées au traitement serveur.
create function public.l5d2lm_agenda_claim_registration_mail()
returns table (registration_id uuid, lease uuid, event_title text, kind text, owner_id uuid, recipient text)
language sql
security definer
set search_path = ''
as $$
  with picked as (
    select registration.id, entry.owner_id, organizer.email
    from public.l5d2lm_agenda_registrations registration
    join public.l5d2lm_agenda_events entry on entry.id = registration.event_id
    join public.l5d2lm_admins admin on admin.user_id = entry.owner_id and admin.active and admin.deactivated_at is null
    join auth.users organizer on organizer.id = entry.owner_id and organizer.email_confirmed_at is not null
    where registration.mail_sent_at is null and registration.mail_due_at <= now() and organizer.email is not null
    order by registration.mail_due_at, registration.id
    limit 10
    for update of registration skip locked
  )
  update public.l5d2lm_agenda_registrations registration
  set mail_lease = gen_random_uuid(),
    mail_attempts = registration.mail_attempts + 1,
    mail_due_at = now() + make_interval(mins => least(60, 5 * (registration.mail_attempts + 1)))
  from picked
  where registration.id = picked.id
  returning registration.id, registration.mail_lease, registration.event_title, registration.kind,
    picked.owner_id, picked.email;
$$;

create function public.l5d2lm_agenda_finish_registration_mail(p_id uuid, p_lease uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.l5d2lm_agenda_registrations
  set mail_sent_at = now(), mail_lease = null
  where id = p_id and mail_lease = p_lease and mail_sent_at is null;
$$;

revoke all on function public.l5d2lm_agenda_register(uuid, text, text) from public, anon, authenticated;
grant execute on function public.l5d2lm_agenda_register(uuid, text, text) to anon, authenticated;
revoke all on function public.l5d2lm_agenda_registration_counts() from public, anon, authenticated;
grant execute on function public.l5d2lm_agenda_registration_counts() to authenticated;
revoke all on function public.l5d2lm_agenda_claim_registration_mail() from public, anon, authenticated;
revoke all on function public.l5d2lm_agenda_finish_registration_mail(uuid, uuid) from public, anon, authenticated;
grant execute on function public.l5d2lm_agenda_claim_registration_mail() to service_role;
grant execute on function public.l5d2lm_agenda_finish_registration_mail(uuid, uuid) to service_role;

commit;
