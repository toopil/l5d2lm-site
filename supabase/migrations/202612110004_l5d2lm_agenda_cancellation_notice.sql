-- Annulation d’une activité et mise en file de l’avis dans la même transaction.
begin;

alter table public.l5d2lm_agenda_notice_batches add column cancellation boolean not null default false;
alter table public.l5d2lm_agenda_attendee_mail drop constraint l5d2lm_agenda_attendee_mail_purpose_check,
  add constraint l5d2lm_agenda_attendee_mail_purpose_check
    check (purpose in ('receipt', 'promotion', 'notice', 'cancellation'));

create function public.l5d2lm_agenda_skip_cancelled_activity_mail()
returns trigger language plpgsql set search_path = '' as $$
begin
  update public.l5d2lm_agenda_attendee_mail mail set skipped_at = now()
    from public.l5d2lm_agenda_registrations registration
    where registration.id = mail.registration_id and registration.event_id = new.id
      and mail.sent_at is null and mail.skipped_at is null and mail.purpose <> 'cancellation';
  return new;
end;
$$;

create trigger l5d2lm_agenda_skip_cancelled_activity_mail
after update of stage on public.l5d2lm_agenda_events for each row
when (new.stage = 'cancelled' and old.stage is distinct from new.stage)
execute function public.l5d2lm_agenda_skip_cancelled_activity_mail();

create function public.l5d2lm_agenda_cancel_and_notify(
  p_request_id uuid, p_event_id uuid, p_version integer, p_message text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  entry public.l5d2lm_agenda_events;
  batch public.l5d2lm_agenda_notice_batches;
  queued integer;
begin
  if public.l5d2lm_can_admin() is distinct from true then
    raise exception 'Accès refusé.' using errcode = '42501';
  end if;
  select * into entry from public.l5d2lm_agenda_events
    where id = p_event_id and owner_id = auth.uid() for update;
  if not found then raise exception 'Accès refusé.' using errcode = '42501'; end if;

  select * into batch from public.l5d2lm_agenda_notice_batches where id = p_request_id;
  if found then
    if batch.event_id <> entry.id or not batch.cancellation then
      raise exception 'Identifiant déjà utilisé.' using errcode = 'PT409';
    end if;
    return jsonb_build_object('activity', to_jsonb(entry), 'queued_count', batch.queued_count);
  end if;
  if entry.archived or entry.stage in ('cancelled', 'finished') then
    raise exception 'Cette activité ne peut plus être annulée.' using errcode = 'PT409';
  end if;

  entry := public.l5d2lm_agenda_write(entry.id, p_version, 'cancel');
  queued := public.l5d2lm_agenda_queue_notice(p_request_id, entry.id, p_message);
  update public.l5d2lm_agenda_notice_batches set cancellation = true where id = p_request_id;
  update public.l5d2lm_agenda_attendee_mail set purpose = 'cancellation', subject = 'Activité annulée'
    where notice_id = p_request_id;
  return jsonb_build_object('activity', to_jsonb(entry), 'queued_count', queued);
end;
$$;

-- Recontrôle les courriels déjà pris en charge avant leur envoi par le prestataire.
create function public.l5d2lm_agenda_attendee_mail_pending(p_id uuid, p_lease uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.l5d2lm_agenda_attendee_mail mail
      join public.l5d2lm_agenda_registrations registration on registration.id = mail.registration_id
    where mail.id = p_id and mail.lease = p_lease and mail.sent_at is null
      and mail.skipped_at is null and registration.cancelled_at is null
  );
$$;

revoke all on function public.l5d2lm_agenda_skip_cancelled_activity_mail(),
  public.l5d2lm_agenda_cancel_and_notify(uuid, uuid, integer, text),
  public.l5d2lm_agenda_attendee_mail_pending(uuid, uuid) from public, anon, authenticated;
grant execute on function public.l5d2lm_agenda_cancel_and_notify(uuid, uuid, integer, text) to authenticated;
grant execute on function public.l5d2lm_agenda_attendee_mail_pending(uuid, uuid) to service_role;

commit;
