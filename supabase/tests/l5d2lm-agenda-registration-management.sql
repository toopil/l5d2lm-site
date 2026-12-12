-- Recette isolée : activités, inscriptions, destinataires et envois fictifs.
begin;

insert into auth.users (id, email, email_confirmed_at) values
  ('bf000000-0000-4000-8000-000000000051', 'gestion51@example.test', now()),
  ('bf000000-0000-4000-8000-000000000052', 'gestion52@example.test', now());
insert into public.l5d2lm_admins (user_id) values
  ('bf000000-0000-4000-8000-000000000051'), ('bf000000-0000-4000-8000-000000000052');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bf000000-0000-4000-8000-000000000051","aal":"aal2"}', true);
do $$
declare
  entry public.l5d2lm_agenda_events;
  draft jsonb := '{"title":"Atelier fictif","category":"jeu-danse","stage":"confirmed","registration":"open",
     "start_date":"2090-06-18","start_time":"18:00","capacity":1,"waitlist_enabled":true}';
begin
  entry := public.l5d2lm_agenda_write('bb000000-0000-4000-8000-000000000051', null, 'save', draft || '{"registration":"preopen"}');
  perform public.l5d2lm_agenda_write(entry.id, entry.version, 'publish');
  entry := public.l5d2lm_agenda_write('bb000000-0000-4000-8000-000000000052', null, 'save',
    draft || jsonb_build_object('registration_deadline', current_date - 2));
  perform public.l5d2lm_agenda_write(entry.id, entry.version, 'publish');
  entry := public.l5d2lm_agenda_write('bb000000-0000-4000-8000-000000000053', null, 'save',
    draft || jsonb_build_object('start_date', current_date - 1, 'start_time', null));
  perform public.l5d2lm_agenda_write(entry.id, entry.version, 'publish');
end;
$$;

set local role anon;
select set_config('request.jwt.claims', '{}', true);
do $$
declare
  activity uuid := 'bb000000-0000-4000-8000-000000000051';
  closed_id uuid;
begin
  if not exists (select 1 from public.l5d2lm_agenda_public
    where id = activity and registration_closes_at = timestamptz '2090-06-18 16:00:00+00') then
    raise exception 'Fermeture incorrecte en heure d’été de Zurich';
  end if;
  foreach closed_id in array array['bb000000-0000-4000-8000-000000000052'::uuid, 'bb000000-0000-4000-8000-000000000053'::uuid] loop
    begin
      perform public.l5d2lm_agenda_register(closed_id, 'Test', 'ferme51@example.test');
      raise exception 'Inscription acceptée après l’échéance';
    exception when sqlstate 'PT409' then null;
    end;
  end loop;
  perform public.l5d2lm_agenda_register(activity, 'Alex', 'alex51@example.test');
  perform public.l5d2lm_agenda_register(activity, 'Camille', 'camille51@example.test');
  begin
    perform public.l5d2lm_agenda_mail_status(activity);
    raise exception 'Un visiteur peut voir le suivi des courriels';
  exception when insufficient_privilege then null;
  end;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bf000000-0000-4000-8000-000000000051","aal":"aal2"}', true);
do $$
declare
  activity uuid := 'bb000000-0000-4000-8000-000000000051';
  entry public.l5d2lm_agenda_events;
  alex uuid;
  camille uuid;
begin
  select id into strict alex from public.l5d2lm_agenda_registrations where event_id = activity and email = 'alex51@example.test';
  select id into strict camille from public.l5d2lm_agenda_registrations where event_id = activity and email = 'camille51@example.test';
  perform set_config('l5d2lm_test.alex', alex::text, true);
  begin
    perform public.l5d2lm_agenda_manage_registration(activity, alex, 'confirm');
    raise exception 'Place confirmée pendant la phase de préinscription';
  exception when sqlstate 'PT409' then null;
  end;
  select * into entry from public.l5d2lm_agenda_events where id = activity;
  entry := public.l5d2lm_agenda_write(entry.id, entry.version, 'save',
    to_jsonb(entry) || '{"registration":"open","registration_deadline":"2090-06-16"}');
  perform public.l5d2lm_agenda_write(entry.id, entry.version, 'publish');
  if not exists (select 1 from public.l5d2lm_agenda_public
    where id = activity and registration_closes_at = timestamptz '2090-06-16 22:00:00+00') then
    raise exception 'Le dernier jour est inclus et doit précéder le début';
  end if;
  perform public.l5d2lm_agenda_manage_registration(activity, alex, 'confirm');
  perform public.l5d2lm_agenda_manage_registration(activity, alex, 'confirm');
  begin
    perform public.l5d2lm_agenda_manage_registration(activity, camille, 'confirm');
    raise exception 'La confirmation manuelle dépasse la jauge';
  exception when sqlstate 'PT409' then null;
  end;
  if (select count(*) from public.l5d2lm_agenda_mail_status(activity)
    where subject = 'Inscription confirmée' and status = 'pending') <> 1 then
    raise exception 'Confirmation en file absente ou dupliquée';
  end if;
end;
$$;

select set_config('request.jwt.claims', '{"sub":"bf000000-0000-4000-8000-000000000052","aal":"aal2"}', true);
do $$
declare activity uuid := 'bb000000-0000-4000-8000-000000000051';
begin
  begin
    perform public.l5d2lm_agenda_manage_registration(activity, current_setting('l5d2lm_test.alex')::uuid, 'withdraw');
    raise exception 'Un autre administrateur peut modifier la liste';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.l5d2lm_agenda_mail_status(activity);
    raise exception 'Un autre administrateur peut lire les courriels';
  exception when insufficient_privilege then null;
  end;
end;
$$;

set local role anon;
select set_config('request.jwt.claims', '{}', true);
select public.l5d2lm_agenda_register('bb000000-0000-4000-8000-000000000051', 'Jo', 'jo51@example.test');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bf000000-0000-4000-8000-000000000051","aal":"aal2"}', true);
do $$
declare activity uuid := 'bb000000-0000-4000-8000-000000000051';
begin
  perform public.l5d2lm_agenda_manage_registration(activity, current_setting('l5d2lm_test.alex')::uuid, 'withdraw');
  perform public.l5d2lm_agenda_manage_registration(activity, current_setting('l5d2lm_test.alex')::uuid, 'withdraw');
  if not exists (select 1 from public.l5d2lm_agenda_registrations where event_id = activity
      and email = 'jo51@example.test' and kind = 'registration') or
    not exists (select 1 from public.l5d2lm_agenda_registration_counts() where event_id = activity and registrations = 1 and preregistrations = 1) then
    raise exception 'Le désistement n’a pas libéré la place pour la liste d’attente';
  end if;
end;
$$;

set local role service_role;
do $$
declare job record;
begin
  for job in select * from public.l5d2lm_agenda_claim_attendee_mail() loop
    if job.recipient = 'jo51@example.test' then
      perform public.l5d2lm_agenda_mail_failed(job.message_id, job.lease, true);
    elsif job.recipient = 'camille51@example.test' then
      perform public.l5d2lm_agenda_finish_attendee_mail(job.message_id, job.lease);
    end if;
  end loop;
end;
$$;

set local role authenticated;
do $$
declare activity uuid := 'bb000000-0000-4000-8000-000000000051';
begin
  if not exists (select 1 from public.l5d2lm_agenda_mail_status(activity) where recipient = 'jo51@example.test' and status = 'failed') or
    not exists (select 1 from public.l5d2lm_agenda_mail_status(activity) where recipient = 'camille51@example.test' and status = 'sent') or
    not exists (select 1 from public.l5d2lm_agenda_mail_status(activity) where recipient = 'alex51@example.test' and status = 'skipped') or
    not exists (select 1 from public.l5d2lm_agenda_mail_status(activity) where recipient is null and status = 'pending') then
    raise exception 'États de courriels incomplets';
  end if;
end;
$$;

rollback;
