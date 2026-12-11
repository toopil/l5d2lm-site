-- Informations publiques, jauge, liste d’attente et courriels aux participants.
begin;

alter table public.l5d2lm_agenda_events
  add column practical_info text not null default '' check (char_length(practical_info) <= 4000),
  add column capacity integer check (capacity > 0),
  add column waitlist_enabled boolean not null default true;

alter table public.l5d2lm_agenda_public
  add column practical_info text not null default '',
  add column capacity integer check (capacity > 0),
  add column waitlist_enabled boolean not null default true,
  add column booking_full boolean not null default false;

alter table public.l5d2lm_agenda_registrations
  drop constraint l5d2lm_agenda_registrations_kind_check,
  drop constraint l5d2lm_agenda_registrations_event_id_email_key,
  add constraint l5d2lm_agenda_registrations_kind_check
    check (kind in ('registration', 'preregistration', 'waitlist')),
  add column cancelled_at timestamptz,
  add column cancel_token uuid not null default gen_random_uuid() unique;

create unique index l5d2lm_agenda_active_registration_email_idx
  on public.l5d2lm_agenda_registrations (event_id, email) where cancelled_at is null;
create index l5d2lm_agenda_active_registration_kind_idx
  on public.l5d2lm_agenda_registrations (event_id, kind, created_at, id) where cancelled_at is null;

create table public.l5d2lm_agenda_notice_batches (
  id uuid primary key,
  event_id uuid not null references public.l5d2lm_agenda_events(id),
  created_at timestamptz not null default now(),
  queued_count integer not null default 0
);

create table public.l5d2lm_agenda_attendee_mail (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.l5d2lm_agenda_registrations(id),
  purpose text not null check (purpose in ('receipt', 'promotion', 'notice')),
  notice_id uuid references public.l5d2lm_agenda_notice_batches(id),
  subject text not null,
  body text not null,
  due_at timestamptz not null default now(),
  lease uuid,
  attempts integer not null default 0,
  sent_at timestamptz,
  skipped_at timestamptz
);
create index l5d2lm_agenda_attendee_mail_due_idx
  on public.l5d2lm_agenda_attendee_mail (due_at) where sent_at is null and skipped_at is null;

alter table public.l5d2lm_agenda_notice_batches enable row level security;
alter table public.l5d2lm_agenda_attendee_mail enable row level security;
revoke all on public.l5d2lm_agenda_notice_batches, public.l5d2lm_agenda_attendee_mail from public, anon, authenticated;
grant select (cancelled_at) on public.l5d2lm_agenda_registrations to authenticated;

create function public.l5d2lm_agenda_queue_receipt(
  p_registration_id uuid, p_kind text, p_entry public.l5d2lm_agenda_public, p_purpose text default 'receipt'
) returns void language sql set search_path = '' as $$
  insert into public.l5d2lm_agenda_attendee_mail (registration_id, purpose, subject, body)
  values (
    p_registration_id, p_purpose,
    case p_kind when 'registration' then 'Inscription confirmée'
      when 'preregistration' then 'Préinscription reçue' else 'Demande de place en liste d’attente reçue' end,
    'Activité : ' || p_entry.title || E'\n' ||
    concat_ws(' ', p_entry.start_date::text, to_char(p_entry.start_time, 'HH24:MI')) ||
    case when p_entry.end_date is not null or p_entry.end_time is not null then
      ' au ' || concat_ws(' ', coalesce(p_entry.end_date, p_entry.start_date)::text, to_char(p_entry.end_time, 'HH24:MI'))
      else '' end || E'\nHoraires de Suisse romande.' ||
    coalesce(E'\n' || nullif(concat_ws(' · ', nullif(p_entry.place, ''), nullif(p_entry.address, '')), ''), '') ||
    coalesce(E'\n\n' || nullif(p_entry.practical_info, ''), '') ||
    case p_kind when 'waitlist' then E'\n\nNous vous écrirons si une place se libère.'
      when 'preregistration' then E'\n\nVotre demande est enregistrée comme préinscription.' else '' end
  );
$$;

-- Les appelants verrouillent l’activité privée puis sa fiche publique.
create function public.l5d2lm_agenda_fill_places(p_event_id uuid)
returns void language plpgsql set search_path = '' as $$
declare
  entry public.l5d2lm_agenda_public;
  occupied integer;
  promoted uuid;
begin
  select * into entry from public.l5d2lm_agenda_public where id = p_event_id for update;
  if not found or entry.registration <> 'open' or entry.registration_url is not null
    or entry.stage in ('cancelled', 'finished') then
    update public.l5d2lm_agenda_public set booking_full = false where id = p_event_id;
    return;
  end if;

  select count(*) into occupied from public.l5d2lm_agenda_registrations
    where event_id = p_event_id and kind = 'registration' and cancelled_at is null;
  for promoted in
    update public.l5d2lm_agenda_registrations set kind = 'registration'
    where id in (
      select id from public.l5d2lm_agenda_registrations
      where event_id = p_event_id and kind = 'waitlist' and cancelled_at is null
      order by created_at, id
      limit case when entry.capacity is null then null else greatest(0, entry.capacity - occupied) end
    )
    returning id
  loop
    occupied := occupied + 1;
    update public.l5d2lm_agenda_attendee_mail set skipped_at = now()
      where registration_id = promoted and purpose = 'receipt' and sent_at is null;
    perform public.l5d2lm_agenda_queue_receipt(promoted, 'registration', entry, 'promotion');
  end loop;

  update public.l5d2lm_agenda_public set booking_full = entry.capacity is not null and occupied >= entry.capacity
    where id = p_event_id;
end;
$$;

alter function public.l5d2lm_agenda_write(uuid, integer, text, jsonb) rename to l5d2lm_agenda_write_core;
revoke all on function public.l5d2lm_agenda_write_core(uuid, integer, text, jsonb) from public, anon, authenticated;

create function public.l5d2lm_agenda_write(
  p_id uuid, p_version integer, p_action text, p_fields jsonb default '{}'::jsonb
) returns public.l5d2lm_agenda_events
language plpgsql security definer set search_path = '' as $$
declare
  entry public.l5d2lm_agenda_events;
begin
  entry := public.l5d2lm_agenda_write_core(p_id, p_version, p_action, p_fields);
  if p_action = 'save' then
    update public.l5d2lm_agenda_events set
      practical_info = coalesce(p_fields ->> 'practical_info', entry.practical_info),
      capacity = case when p_fields ? 'capacity' then (p_fields ->> 'capacity')::integer else entry.capacity end,
      waitlist_enabled = coalesce((p_fields ->> 'waitlist_enabled')::boolean, entry.waitlist_enabled)
    where id = entry.id returning * into entry;
  elsif p_action = 'publish' then
    update public.l5d2lm_agenda_public set practical_info = entry.practical_info, capacity = entry.capacity,
      waitlist_enabled = entry.waitlist_enabled where id = entry.id;
    perform public.l5d2lm_agenda_fill_places(entry.id);
  end if;
  return entry;
end;
$$;

create or replace function public.l5d2lm_agenda_register(p_event_id uuid, p_name text, p_email text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  entry public.l5d2lm_agenda_public;
  contact_name text := btrim(p_name);
  contact_email text := lower(btrim(p_email));
  signup_kind text;
  signup_id uuid;
begin
  if contact_name is null or char_length(contact_name) not between 1 and 120
    or contact_name ~ '[[:cntrl:]]' or contact_email is null
    or char_length(contact_email) > 254
    or contact_email !~ '^[^@[:cntrl:][:space:]]+@[^@[:cntrl:][:space:]]+[.][^@[:cntrl:][:space:]]+$' then
    raise exception 'Nom et e-mail valides requis.' using errcode = '22023';
  end if;
  perform 1 from public.l5d2lm_agenda_events where id = p_event_id for key share;
  select * into entry from public.l5d2lm_agenda_public where id = p_event_id for update;
  if not found or entry.stage in ('cancelled', 'finished') or
    entry.registration not in ('open', 'preopen') or entry.registration_url is not null
    or (entry.booking_full and not entry.waitlist_enabled) then
    raise exception 'Les inscriptions en ligne sont fermées pour cette activité.' using errcode = 'PT409';
  end if;
  if exists (
    select 1 from public.l5d2lm_agenda_registrations
    where event_id = entry.id and email = contact_email and cancelled_at is null
  ) then return true; end if;
  if (
    select count(*) from public.l5d2lm_agenda_registrations
    where event_id = entry.id and created_at >= now() - interval '1 minute'
  ) >= 30 then
    raise exception 'Le formulaire est momentanément très sollicité.' using errcode = 'PT429';
  end if;

  signup_kind := case when entry.registration = 'preopen' then 'preregistration'
    when entry.booking_full then 'waitlist' else 'registration' end;
  insert into public.l5d2lm_agenda_registrations (event_id, event_title, full_name, email, kind)
    values (entry.id, entry.title, contact_name, contact_email, signup_kind) returning id into signup_id;
  perform public.l5d2lm_agenda_queue_receipt(signup_id, signup_kind, entry);
  if signup_kind = 'registration' and entry.capacity is not null then
    perform public.l5d2lm_agenda_fill_places(entry.id);
  end if;
  return true;
end;
$$;

create function public.l5d2lm_agenda_cancel_registration(p_token uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  target_event uuid;
  cancelled_id uuid;
begin
  select event_id into target_event from public.l5d2lm_agenda_registrations where cancel_token = p_token;
  if not found then return false; end if;
  perform 1 from public.l5d2lm_agenda_events where id = target_event for key share;
  perform 1 from public.l5d2lm_agenda_public where id = target_event for update;
  update public.l5d2lm_agenda_registrations set cancelled_at = now()
    where cancel_token = p_token and cancelled_at is null returning id into cancelled_id;
  if cancelled_id is not null then
    update public.l5d2lm_agenda_attendee_mail set skipped_at = now()
      where registration_id = cancelled_id and sent_at is null;
    perform public.l5d2lm_agenda_fill_places(target_event);
  end if;
  return true;
end;
$$;

create or replace function public.l5d2lm_agenda_registration_counts()
returns table (event_id uuid, registrations bigint, preregistrations bigint)
language sql stable set search_path = '' as $$
  select entry.event_id, count(*) filter (where entry.kind = 'registration'),
    count(*) filter (where entry.kind = 'preregistration')
  from public.l5d2lm_agenda_registrations entry
  where cancelled_at is null group by entry.event_id;
$$;

create function public.l5d2lm_agenda_waitlist_counts()
returns table (event_id uuid, waiting bigint)
language sql stable set search_path = '' as $$
  select entry.event_id, count(*) from public.l5d2lm_agenda_registrations entry
  where kind = 'waitlist' and cancelled_at is null group by entry.event_id;
$$;

create function public.l5d2lm_agenda_queue_notice(p_request_id uuid, p_event_id uuid, p_message text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  entry public.l5d2lm_agenda_events;
  batch public.l5d2lm_agenda_notice_batches;
  queued integer;
  message text := btrim(p_message);
begin
  if public.l5d2lm_can_admin() is distinct from true then
    raise exception 'Accès refusé.' using errcode = '42501';
  end if;
  if message is null or char_length(message) not between 1 and 4000 or p_request_id is null then
    raise exception 'Indiquez un message de 1 à 4 000 caractères.' using errcode = '22023';
  end if;
  select * into entry from public.l5d2lm_agenda_events
    where id = p_event_id and owner_id = auth.uid() for update;
  if not found then raise exception 'Accès refusé.' using errcode = '42501'; end if;

  select * into batch from public.l5d2lm_agenda_notice_batches where id = p_request_id;
  if found then
    if batch.event_id <> entry.id then raise exception 'Identifiant déjà utilisé.' using errcode = 'PT409'; end if;
    return batch.queued_count;
  end if;

  insert into public.l5d2lm_agenda_notice_batches (id, event_id) values (p_request_id, entry.id);
  insert into public.l5d2lm_agenda_attendee_mail (registration_id, purpose, notice_id, subject, body)
    select registration.id, 'notice', p_request_id, 'Informations sur votre activité',
      'Activité : ' || entry.title || E'\n\n' || message
    from public.l5d2lm_agenda_registrations registration
    where registration.event_id = entry.id and registration.cancelled_at is null
      and registration.kind in ('registration', 'preregistration');
  get diagnostics queued = row_count;
  update public.l5d2lm_agenda_notice_batches set queued_count = queued where id = p_request_id;
  return queued;
end;
$$;

create function public.l5d2lm_agenda_claim_attendee_mail()
returns table (message_id uuid, lease uuid, event_id uuid, recipient text, subject text, body text, cancel_token uuid)
language sql security definer set search_path = '' as $$
  with picked as (
    select mail.id, registration.event_id, registration.email, registration.cancel_token
    from public.l5d2lm_agenda_attendee_mail mail
    join public.l5d2lm_agenda_registrations registration on registration.id = mail.registration_id
    where mail.sent_at is null and mail.skipped_at is null and mail.due_at <= now() and registration.cancelled_at is null
    order by mail.due_at, mail.id
    limit 10 for update of mail skip locked
  )
  update public.l5d2lm_agenda_attendee_mail mail
    set lease = gen_random_uuid(), attempts = mail.attempts + 1,
      due_at = now() + make_interval(mins => least(60, 5 * (mail.attempts + 1)))
    from picked where mail.id = picked.id
    returning mail.id, mail.lease, picked.event_id, picked.email, mail.subject, mail.body, picked.cancel_token;
$$;

create function public.l5d2lm_agenda_finish_attendee_mail(p_id uuid, p_lease uuid)
returns void language sql security definer set search_path = '' as $$
  update public.l5d2lm_agenda_attendee_mail set sent_at = now(), lease = null
    where id = p_id and lease = p_lease and sent_at is null and skipped_at is null;
$$;

revoke all on function public.l5d2lm_agenda_queue_receipt(uuid, text, public.l5d2lm_agenda_public, text),
  public.l5d2lm_agenda_fill_places(uuid),
  public.l5d2lm_agenda_write(uuid, integer, text, jsonb),
  public.l5d2lm_agenda_cancel_registration(uuid), public.l5d2lm_agenda_waitlist_counts(),
  public.l5d2lm_agenda_queue_notice(uuid, uuid, text),
  public.l5d2lm_agenda_claim_attendee_mail(), public.l5d2lm_agenda_finish_attendee_mail(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.l5d2lm_agenda_write(uuid, integer, text, jsonb),
  public.l5d2lm_agenda_waitlist_counts(), public.l5d2lm_agenda_queue_notice(uuid, uuid, text) to authenticated;
grant execute on function public.l5d2lm_agenda_cancel_registration(uuid) to anon, authenticated;
grant execute on function public.l5d2lm_agenda_claim_attendee_mail(),
  public.l5d2lm_agenda_finish_attendee_mail(uuid, uuid) to service_role;

commit;
