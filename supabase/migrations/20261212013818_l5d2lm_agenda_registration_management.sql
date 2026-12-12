-- Fermeture des inscriptions, gestion des participants et suivi des courriels.
begin;

alter table public.l5d2lm_agenda_events
  add column registration_deadline date constraint agenda_registration_deadline check (
    registration_deadline between date '0001-01-01' and date '9999-12-31'
  );
alter table public.l5d2lm_agenda_public add column registration_deadline date;

-- Une date limite est inclusive, dans la limite du début de l’activité à Zurich.
alter table public.l5d2lm_agenda_events add column registration_closes_at timestamptz generated always as (
  case when start_date is not null then least(
    (start_date + coalesce(start_time, time '00:00')) at time zone 'Europe/Zurich',
    (registration_deadline + interval '1 day') at time zone 'Europe/Zurich'
  ) end
) stored;
alter table public.l5d2lm_agenda_public add column registration_closes_at timestamptz generated always as (
  least(
    (start_date + coalesce(start_time, time '00:00')) at time zone 'Europe/Zurich',
    (registration_deadline + interval '1 day') at time zone 'Europe/Zurich'
  )
) stored;

alter table public.l5d2lm_agenda_registrations add column mail_failed_at timestamptz;
alter table public.l5d2lm_agenda_attendee_mail add column failed_at timestamptz;

create or replace function public.l5d2lm_agenda_fill_places(p_event_id uuid)
returns void language plpgsql set search_path = '' as $$
declare
  entry public.l5d2lm_agenda_public;
  occupied integer;
  promoted uuid;
begin
  select * into entry from public.l5d2lm_agenda_public where id = p_event_id for update;
  if not found or entry.registration <> 'open' or entry.registration_url is not null
    or entry.stage in ('cancelled', 'finished') or entry.registration_closes_at <= clock_timestamp() then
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

create or replace function public.l5d2lm_agenda_write(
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
      waitlist_enabled = coalesce((p_fields ->> 'waitlist_enabled')::boolean, entry.waitlist_enabled),
      registration_deadline = case when p_fields ? 'registration_deadline'
        then (p_fields ->> 'registration_deadline')::date else entry.registration_deadline end
    where id = entry.id returning * into entry;
    if entry.registration_deadline > entry.start_date then
      raise exception 'La date limite d’inscription doit être au plus tard à la date de début.' using errcode = '22023';
    end if;
  elsif p_action = 'publish' then
    update public.l5d2lm_agenda_public set practical_info = entry.practical_info, capacity = entry.capacity,
      waitlist_enabled = entry.waitlist_enabled, registration_deadline = entry.registration_deadline where id = entry.id;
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
    or entry.registration_closes_at <= clock_timestamp()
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

create function public.l5d2lm_agenda_manage_registration(p_event_id uuid, p_registration_id uuid, p_action text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  entry public.l5d2lm_agenda_public;
  attendee public.l5d2lm_agenda_registrations;
begin
  if auth.uid() is null or public.l5d2lm_can_admin() is distinct from true then
    raise exception 'Accès refusé.' using errcode = '42501';
  end if;
  perform 1 from public.l5d2lm_agenda_events where id = p_event_id and owner_id = auth.uid() for update;
  if not found then raise exception 'Accès refusé.' using errcode = '42501'; end if;
  select * into attendee from public.l5d2lm_agenda_registrations
    where id = p_registration_id and event_id = p_event_id;
  if not found then raise exception 'Inscription introuvable.' using errcode = 'PT409'; end if;

  if p_action = 'withdraw' then
    return public.l5d2lm_agenda_cancel_registration(attendee.cancel_token);
  end if;
  if p_action is distinct from 'confirm' then
    raise exception 'Opération inconnue.' using errcode = '22023';
  end if;
  if attendee.kind = 'registration' and attendee.cancelled_at is null then return true; end if;
  if attendee.kind <> 'preregistration' or attendee.cancelled_at is not null then
    raise exception 'Cette personne n’a plus de préinscription active.' using errcode = 'PT409';
  end if;

  select * into entry from public.l5d2lm_agenda_public where id = p_event_id for update;
  if not found or entry.registration <> 'open' or entry.registration_url is not null
    or entry.stage in ('cancelled', 'finished') or entry.registration_closes_at <= clock_timestamp() then
    raise exception 'Publiez d’abord une fiche avec les inscriptions ouvertes directement dans l’agenda.' using errcode = 'PT409';
  end if;
  if entry.booking_full then raise exception 'Toutes les places sont prises.' using errcode = 'PT409'; end if;
  update public.l5d2lm_agenda_registrations set kind = 'registration' where id = attendee.id;
  update public.l5d2lm_agenda_attendee_mail set skipped_at = now()
    where registration_id = attendee.id and purpose = 'receipt' and sent_at is null and skipped_at is null;
  perform public.l5d2lm_agenda_queue_receipt(attendee.id, 'registration', entry, 'promotion');
  perform public.l5d2lm_agenda_fill_places(entry.id);
  return true;
end;
$$;

create function public.l5d2lm_agenda_mail_status(p_event_id uuid, p_offset integer default 0)
returns table (subject text, recipient text, status text, sent_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or public.l5d2lm_can_admin() is distinct from true or not exists (
    select 1 from public.l5d2lm_agenda_events where id = p_event_id and owner_id = auth.uid()
  ) then
    raise exception 'Accès refusé.' using errcode = '42501';
  end if;

  return query
    select messages.subject, messages.recipient, messages.status, messages.sent_at
    from (
      select mail.id, coalesce(batch.created_at, registration.created_at) as created_at,
        mail.subject, registration.email as recipient,
        case when mail.sent_at is not null then 'sent' when mail.skipped_at is not null then 'skipped'
          when mail.failed_at is not null then 'failed' else 'pending' end as status, mail.sent_at
      from public.l5d2lm_agenda_attendee_mail mail
      join public.l5d2lm_agenda_registrations registration on registration.id = mail.registration_id
      left join public.l5d2lm_agenda_notice_batches batch on batch.id = mail.notice_id
      where registration.event_id = p_event_id
      union all
      select registration.id, registration.created_at, 'Notification à l’organisateur', null,
        case when registration.mail_sent_at is not null then 'sent'
          when registration.mail_failed_at is not null then 'failed' else 'pending' end, registration.mail_sent_at
      from public.l5d2lm_agenda_registrations registration
      where registration.event_id = p_event_id
    ) messages
    order by messages.created_at desc, messages.id desc
    offset greatest(0, p_offset) limit 100;
end;
$$;

create function public.l5d2lm_agenda_mail_failed(p_id uuid, p_lease uuid, p_attendee boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_attendee then
    update public.l5d2lm_agenda_attendee_mail set failed_at = now(), lease = null
      where id = p_id and lease = p_lease and sent_at is null and skipped_at is null;
  else
    update public.l5d2lm_agenda_registrations set mail_failed_at = now(), mail_lease = null
      where id = p_id and mail_lease = p_lease and mail_sent_at is null;
  end if;
end;
$$;

revoke all on function public.l5d2lm_agenda_manage_registration(uuid, uuid, text),
  public.l5d2lm_agenda_mail_status(uuid, integer), public.l5d2lm_agenda_mail_failed(uuid, uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.l5d2lm_agenda_manage_registration(uuid, uuid, text),
  public.l5d2lm_agenda_mail_status(uuid, integer) to authenticated;
grant execute on function public.l5d2lm_agenda_mail_failed(uuid, uuid, boolean) to service_role;

notify pgrst, 'reload schema';
commit;
