-- Recette sur base de test uniquement. Toutes les fixtures sont annulées.
begin;

insert into auth.users (id, email, email_confirmed_at) values
  ('bf000000-0000-4000-8000-000000000011', 'organisateur-agenda@example.test', now()),
  ('bf000000-0000-4000-8000-000000000012', 'autre-organisateur@example.test', now());
insert into public.l5d2lm_admins (user_id) values
  ('bf000000-0000-4000-8000-000000000011'), ('bf000000-0000-4000-8000-000000000012');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bf000000-0000-4000-8000-000000000011","aal":"aal2"}', true);
do $$
declare
  entry public.l5d2lm_agenda_events;
  draft jsonb := '{"title":"Activité de recette","category":"jeu-danse","stage":"confirmed","registration":"open","start_date":"2028-04-04"}';
begin
  entry := public.l5d2lm_agenda_write('bb000000-0000-4000-8000-000000000011', null, 'save', draft);
  perform public.l5d2lm_agenda_write(entry.id, entry.version, 'publish');
  entry := public.l5d2lm_agenda_write('bb000000-0000-4000-8000-000000000012', null, 'save', draft || '{"registration":"preopen"}');
  perform public.l5d2lm_agenda_write(entry.id, entry.version, 'publish');
  entry := public.l5d2lm_agenda_write('bb000000-0000-4000-8000-000000000013', null, 'save', draft || '{"registration_url":"https://example.test/inscriptions"}');
  perform public.l5d2lm_agenda_write(entry.id, entry.version, 'publish');
  entry := public.l5d2lm_agenda_write('bb000000-0000-4000-8000-000000000014', null, 'save', draft || '{"registration":"closed"}');
  perform public.l5d2lm_agenda_write(entry.id, entry.version, 'publish');
  entry := public.l5d2lm_agenda_write('bb000000-0000-4000-8000-000000000015', null, 'save', draft);
end;
$$;

set local role anon;
select set_config('request.jwt.claims', '{}', true);
do $$
declare
  activity uuid := 'bb000000-0000-4000-8000-000000000011';
  signup_closed uuid;
begin
  if public.l5d2lm_agenda_register(activity, 'Camille Test', 'camille@example.test') is distinct from true
    or public.l5d2lm_agenda_register(activity, 'Autre nom', ' CAMILLE@example.test ') is distinct from true
    or public.l5d2lm_agenda_register('bb000000-0000-4000-8000-000000000012', 'Jo Test', 'jo@example.test') is distinct from true then
    raise exception 'Inscription ou préinscription non confirmée';
  end if;
  foreach signup_closed in array array['bb000000-0000-4000-8000-000000000013',
    'bb000000-0000-4000-8000-000000000014','bb000000-0000-4000-8000-000000000015']::uuid[]
  loop
    begin
      perform public.l5d2lm_agenda_register(signup_closed, 'Camille Test', 'camille@example.test');
      raise exception 'Inscription ouverte à tort';
    exception when sqlstate 'PT409' then null;
    end;
  end loop;
  begin
    perform public.l5d2lm_agenda_register(activity, 'Camille Test', 'adresse invalide');
    raise exception 'Adresse invalide acceptée';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform email from public.l5d2lm_agenda_registrations;
    raise exception 'Lecture anonyme des coordonnées possible';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.l5d2lm_agenda_registration_counts();
    raise exception 'Lecture anonyme des compteurs possible';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.l5d2lm_agenda_claim_registration_mail();
    raise exception 'Accès anonyme à la file d’envoi possible';
  exception when insufficient_privilege then null;
  end;
end;
$$;

set local role authenticated;
do $$
declare
  claims jsonb;
  activity uuid := 'bb000000-0000-4000-8000-000000000011';
begin
  for claims in select value from jsonb_array_elements('[
      {"sub":"bf000000-0000-4000-8000-000000000011","aal":"aal1"},
      {"sub":"bf000000-0000-4000-8000-000000000012","aal":"aal2"}
    ]')
  loop
    perform set_config('request.jwt.claims', claims::text, true);
    if exists (select email from public.l5d2lm_agenda_registrations where event_id = activity) or
      exists (select 1 from public.l5d2lm_agenda_registration_counts() where event_id = activity) then
      raise exception 'Les inscriptions sont visibles depuis un autre compte ou avec AAL1';
    end if;
  end loop;
  perform set_config('request.jwt.claims', '{"sub":"bf000000-0000-4000-8000-000000000011","aal":"aal2"}', true);
  if not exists (
    select 1 from public.l5d2lm_agenda_registration_counts()
    where event_id = activity and registrations = 1 and preregistrations = 0
  ) or not exists (
    select 1 from public.l5d2lm_agenda_registration_counts()
    where event_id = 'bb000000-0000-4000-8000-000000000012' and registrations = 0 and preregistrations = 1
  ) or not exists (
    select 1 from public.l5d2lm_agenda_registrations where event_id = activity
      and full_name = 'Camille Test' and email = 'camille@example.test'
  ) then raise exception 'Compteur, dédoublonnage ou fiche d’inscrit incorrect'; end if;
  begin
    perform mail_lease from public.l5d2lm_agenda_registrations;
    raise exception 'Les colonnes d’envoi sont visibles depuis l’agenda';
  exception when insufficient_privilege then null;
  end;
  perform public.l5d2lm_agenda_write(activity, 2, 'unpublish');
  if not exists (select 1 from public.l5d2lm_agenda_registration_counts() where event_id = activity) then
    raise exception 'Historique d’inscriptions effacé après la dépublication';
  end if;
end;
$$;

set local role service_role;
do $$
declare
  job record;
  handled integer := 0;
begin
  for job in select * from public.l5d2lm_agenda_claim_registration_mail() loop
    if job.recipient <> 'organisateur-agenda@example.test' or job.lease is null or
      job.owner_id is distinct from 'bf000000-0000-4000-8000-000000000011'::uuid then
      raise exception 'Mauvais destinataire ou réservation manquante';
    end if;
    perform public.l5d2lm_agenda_finish_registration_mail(job.registration_id, job.lease);
    handled := handled + 1;
  end loop;
  if handled <> 2 then raise exception 'Nombre de notifications incorrect'; end if;
  if exists (select 1 from public.l5d2lm_agenda_claim_registration_mail()) then
    raise exception 'Nouvelle notification pour une inscription déjà traitée';
  end if;
end;
$$;

rollback;
