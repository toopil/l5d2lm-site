-- Données fictives, retirées à la fin de la transaction.
begin;

insert into auth.users (id, email, email_confirmed_at) values
  ('bf000000-0000-4000-8000-000000000021', 'organisation@example.test', now());
insert into public.l5d2lm_admins (user_id) values ('bf000000-0000-4000-8000-000000000021');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bf000000-0000-4000-8000-000000000021","aal":"aal2"}', true);
do $$
declare
  entry public.l5d2lm_agenda_events;
begin
  entry := public.l5d2lm_agenda_write('bb000000-0000-4000-8000-000000000021', null, 'save',
    '{"title":"Activité de recette","category":"jeu-danse","stage":"confirmed","registration":"open",
      "start_date":"2028-04-04","start_time":"19:30","end_time":"21:00","place":"Salle de recette",
      "practical_info":"Arrivée 10 minutes avant","capacity":2,"waitlist_enabled":true}');
  perform public.l5d2lm_agenda_write(entry.id, entry.version, 'publish');
end;
$$;

set local role anon;
select set_config('request.jwt.claims', '{}', true);
do $$
declare
  activity uuid := 'bb000000-0000-4000-8000-000000000021';
begin
  perform public.l5d2lm_agenda_register(activity, 'Alex', 'alex@example.test');
  perform public.l5d2lm_agenda_register(activity, 'Camille', 'camille@example.test');
  perform public.l5d2lm_agenda_register(activity, 'Jo', 'jo@example.test');
  perform public.l5d2lm_agenda_register(activity, 'Sacha', 'sacha@example.test');
  perform public.l5d2lm_agenda_register(activity, 'Doublon', ' JO@example.test ');
  if not exists (
    select 1 from public.l5d2lm_agenda_public where id = activity and booking_full and capacity = 2
      and waitlist_enabled and practical_info = 'Arrivée 10 minutes avant'
  ) then raise exception 'La capacité ou les infos pratiques ne sont pas publiées'; end if;
  if public.l5d2lm_agenda_cancel_registration('bb000000-0000-4000-8000-000000000022') then
    raise exception 'Lien de désistement inconnu accepté';
  end if;
  begin
    perform public.l5d2lm_agenda_claim_attendee_mail();
    raise exception 'Une session anonyme peut consulter les courriels';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
update public.l5d2lm_agenda_registrations set created_at = now() - interval '1 second'
  where email = 'jo@example.test' and event_id = 'bb000000-0000-4000-8000-000000000021';
select set_config('l5d2lm_test.token', cancel_token::text, true) from public.l5d2lm_agenda_registrations
  where email = 'alex@example.test' and event_id = 'bb000000-0000-4000-8000-000000000021';

set local role anon;
do $$
begin
  if not public.l5d2lm_agenda_cancel_registration(current_setting('l5d2lm_test.token')::uuid) or
    not public.l5d2lm_agenda_cancel_registration(current_setting('l5d2lm_test.token')::uuid) then
    raise exception 'Désistement ou réessai non confirmé';
  end if;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bf000000-0000-4000-8000-000000000021","aal":"aal2"}', true);
do $$
declare
  activity uuid := 'bb000000-0000-4000-8000-000000000021';
  request_id uuid := 'bb000000-0000-4000-8000-000000000023';
begin
  if not exists (select 1 from public.l5d2lm_agenda_registration_counts() where event_id = activity and registrations = 2)
    or not exists (select 1 from public.l5d2lm_agenda_waitlist_counts() where event_id = activity and waiting = 1)
    or not exists (select 1 from public.l5d2lm_agenda_registrations
      where event_id = activity and email = 'jo@example.test' and kind = 'registration' and cancelled_at is null) then
    raise exception 'La place n’a pas été réattribuée à la première personne en liste d’attente';
  end if;
  if public.l5d2lm_agenda_queue_notice(request_id, activity, 'Le rendez-vous est à 19 h 20.') <> 2 or
    public.l5d2lm_agenda_queue_notice(request_id, activity, 'Nouvel essai du même envoi') <> 2 then
    raise exception 'Le message n’est pas limité aux inscriptions actives ou est dupliqué';
  end if;
  begin
    perform cancel_token from public.l5d2lm_agenda_registrations;
    raise exception 'Le lien personnel de désistement est visible en lecture';
  exception when insufficient_privilege then null;
  end;
end;
$$;

set local role service_role;
do $$
declare
  job record;
  queued integer := 0;
  promotion boolean := false;
  notices integer := 0;
begin
  for job in select * from public.l5d2lm_agenda_claim_attendee_mail() loop
    if job.recipient = 'alex@example.test' or job.cancel_token is null then
      raise exception 'Courriel périmé ou lien de désistement manquant';
    end if;
    if job.recipient = 'jo@example.test' and job.subject = 'Inscription confirmée'
      and job.body like '%Arrivée 10 minutes avant%' and job.body like '%19:30%' then
      promotion := true;
    end if;
    if job.subject = 'Informations sur votre activité' then notices := notices + 1; end if;
    perform public.l5d2lm_agenda_finish_attendee_mail(job.message_id, job.lease);
    queued := queued + 1;
  end loop;
  if queued <> 5 or not promotion or notices <> 2 then
    raise exception 'File d’envoi incorrecte, position %, promotion %, annonces %', queued, promotion, notices;
  end if;
  if exists (select 1 from public.l5d2lm_agenda_claim_attendee_mail()) then
    raise exception 'Courriels déjà traités repris à tort';
  end if;
end;
$$;

rollback;
