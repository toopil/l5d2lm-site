-- Recette sur base de test. L’annulation et les avis sont annulés à la fin.
begin;

insert into auth.users (id, email, email_confirmed_at) values
  ('bf000000-0000-4000-8000-000000000041', 'organisation-annulation@example.test', now());
insert into public.l5d2lm_admins (user_id) values ('bf000000-0000-4000-8000-000000000041');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bf000000-0000-4000-8000-000000000041","aal":"aal2"}', true);
do $$
declare
  entry public.l5d2lm_agenda_events;
  draft jsonb := '{"title":"Activité de recette","category":"jeu-danse","stage":"confirmed","registration":"open","start_date":"2028-04-04"}';
begin
  entry := public.l5d2lm_agenda_write('bb000000-0000-4000-8000-000000000041', null, 'save', draft);
  perform public.l5d2lm_agenda_write(entry.id, entry.version, 'publish');
  entry := public.l5d2lm_agenda_write('bb000000-0000-4000-8000-000000000042', null, 'save', draft);
  perform public.l5d2lm_agenda_write(entry.id, entry.version, 'publish');
end;
$$;

set local role anon;
select set_config('request.jwt.claims', '{}', true);
select public.l5d2lm_agenda_register('bb000000-0000-4000-8000-000000000041', 'Alex', 'alex40@example.test');
select public.l5d2lm_agenda_register('bb000000-0000-4000-8000-000000000041', 'Jo', 'jo40@example.test');
select public.l5d2lm_agenda_register('bb000000-0000-4000-8000-000000000042', 'Camille', 'camille40@example.test');
do $$
begin
  perform public.l5d2lm_agenda_cancel_and_notify('bb000000-0000-4000-8000-000000000043',
    'bb000000-0000-4000-8000-000000000041', 2, 'Annulation fictive.');
  raise exception 'Un visiteur peut annuler une activité';
exception when insufficient_privilege then null;
end;
$$;

set local role service_role;
do $$
declare
  job record;
begin
  for job in select * from public.l5d2lm_agenda_claim_attendee_mail() loop
    if job.recipient = 'alex40@example.test' then
      perform set_config('l5d2lm_test.message_id', job.message_id::text, true);
      perform set_config('l5d2lm_test.lease', job.lease::text, true);
      if not public.l5d2lm_agenda_attendee_mail_pending(job.message_id, job.lease) then
        raise exception 'Courriel déjà indisponible avant annulation';
      end if;
    end if;
  end loop;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bf000000-0000-4000-8000-000000000041","aal":"aal2"}', true);
do $$
declare
  activity uuid := 'bb000000-0000-4000-8000-000000000041';
  request_id uuid := 'bb000000-0000-4000-8000-000000000043';
  result jsonb;
begin
  begin
    perform public.l5d2lm_agenda_cancel_and_notify(request_id, activity, 2, '');
    raise exception 'Une annulation avec message vide est acceptée';
  exception when invalid_parameter_value then null;
  end;
  if not exists (select 1 from public.l5d2lm_agenda_public where id = activity and stage = 'confirmed') then
    raise exception 'La transaction a annulé une activité sans avoir mis l’avis en file';
  end if;
  result := public.l5d2lm_agenda_cancel_and_notify(request_id, activity, 2, 'Annulation de recette. Merci de votre compréhension.');
  if result -> 'activity' ->> 'stage' <> 'cancelled' or (result ->> 'queued_count')::int <> 2 then
    raise exception 'L’activité ou les destinataires sont incorrects';
  end if;
  if not exists (select 1 from public.l5d2lm_agenda_public where id = activity and stage = 'cancelled' and registration = 'closed') then
    raise exception 'La fiche publique ne reflète pas l’annulation';
  end if;
  result := public.l5d2lm_agenda_cancel_and_notify(request_id, activity, 2, 'Réessai de la même opération.');
  if (result ->> 'queued_count')::int <> 2 then raise exception 'Réessai incohérent'; end if;
end;
$$;

set local role service_role;
do $$
declare
  job record;
  queued integer := 0;
begin
  if public.l5d2lm_agenda_attendee_mail_pending(
    current_setting('l5d2lm_test.message_id')::uuid, current_setting('l5d2lm_test.lease')::uuid
  ) then raise exception 'Une ancienne confirmation déjà prise en charge peut encore partir'; end if;
  for job in select * from public.l5d2lm_agenda_claim_attendee_mail() loop
    if job.subject <> 'Activité annulée' or not job.body like '%Annulation de recette%' or
      job.recipient not in ('alex40@example.test', 'jo40@example.test') then
      raise exception 'Avis d’annulation incorrect';
    end if;
    queued := queued + 1;
    perform public.l5d2lm_agenda_finish_attendee_mail(job.message_id, job.lease);
  end loop;
  if queued <> 2 then raise exception 'Nombre d’avis d’annulation incorrect ou doublons'; end if;
end;
$$;

reset role;
do $$
begin
  if not exists (select 1 from public.l5d2lm_agenda_attendee_mail mail
    join public.l5d2lm_agenda_registrations registration on registration.id = mail.registration_id
    where registration.email = 'camille40@example.test' and mail.skipped_at is null) then
    raise exception 'Un courriel lié à une autre activité a été écarté';
  end if;
end;
$$;

rollback;
