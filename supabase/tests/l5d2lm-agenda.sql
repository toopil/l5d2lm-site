-- Recette sur base de test uniquement. Toutes les fixtures sont annulées.
begin;

insert into auth.users (id, email) values
  ('bf000000-0000-4000-8000-000000000001', 'agenda-test-admin@example.test'),
  ('bf000000-0000-4000-8000-000000000002', 'agenda-test-visiteur@example.test'),
  ('bf000000-0000-4000-8000-000000000003', 'agenda-test-admin2@example.test');
insert into public.l5d2lm_admins (user_id) values
  ('bf000000-0000-4000-8000-000000000001'), ('bf000000-0000-4000-8000-000000000003');

set local role anon;
do $$
begin
  perform id from public.l5d2lm_agenda_public;
  begin
    perform id from public.l5d2lm_agenda_events;
    raise exception 'Lecture privée anonyme possible';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.l5d2lm_agenda_write('bb000000-0000-4000-8000-000000000001', null, 'save');
    raise exception 'Écriture anonyme possible';
  exception when insufficient_privilege then null;
  end;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bf000000-0000-4000-8000-000000000001","aal":"aal2"}', true);

do $$
declare
  public_id uuid := 'bb000000-0000-4000-8000-000000000001';
  personal_id uuid := 'bb000000-0000-4000-8000-000000000002';
  entry public.l5d2lm_agenda_events;
  draft jsonb := '{
    "title":"Activité test", "category":"jeu-danse", "stage":"confirmed",
    "registration":"open", "registration_url":"https://example.test/inscriptions",
    "start_date":"2028-03-31", "end_date":"2028-04-02", "start_time":"10:00", "end_time":"09:00",
    "place":"Salle de recette", "address":"18, rue Fictive", "photo_url":"https://example.test/atelier.jpg",
    "photo_alt":"Illustration de recette",
    "private_notes":"NOTE TEST PRIVÉE", "decision":"Préparer la salle", "deadline_months":1
  }';
begin
  entry := public.l5d2lm_agenda_write(public_id, null, 'save', draft);
  if entry.published_at is not null or entry.deadline_due is distinct from date '2028-02-29'
    or exists (select 1 from public.l5d2lm_agenda_public where id = public_id) then
    raise exception 'Publication automatique du brouillon ou erreur d’échéance';
  end if;
  begin
    perform public.l5d2lm_agenda_write(
      public_id, entry.version, 'save', draft || '{"start_date":"2028-03-26","start_time":"02:30"}'
    );
    raise exception 'Heure qui n’existe pas à Zurich acceptée';
  exception when check_violation then null;
  end;
  begin
    perform public.l5d2lm_agenda_write(public_id, entry.version, 'save',
      draft || '{"photo_url":"https://example.test/storage/v1/object/sign/l5d2lm-private-originals/atelier.jpg"}');
    raise exception 'Lien vers un original privé accepté';
  exception when check_violation then null;
  end;
  entry := public.l5d2lm_agenda_write(public_id, entry.version, 'publish');
  entry := public.l5d2lm_agenda_write(public_id, entry.version, 'save',
    draft || '{"title":"Brouillon modifié","start_date":"2028-04-30","end_date":"2028-05-01","address":"Adresse en cours","photo_url":null}');
  if entry.deadline_due is distinct from date '2028-03-30' then
    raise exception 'Échéance relative inchangée';
  end if;
  if not exists (
    select 1 from public.l5d2lm_agenda_public where id = public_id and address = '18, rue Fictive'
      and photo_url = 'https://example.test/atelier.jpg'
  ) then raise exception 'Adresse ou photo modifiée en public sans republication'; end if;
  begin
    perform public.l5d2lm_agenda_write(public_id, entry.version - 1, 'unpublish');
    raise exception 'Version périmée acceptée';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    update public.l5d2lm_agenda_public set title = 'Écriture directe' where id = public_id;
    raise exception 'Écriture directe de la projection possible';
  exception when insufficient_privilege then null;
  end;
  entry := public.l5d2lm_agenda_write(public_id, entry.version, 'cancel');
  if not exists (
    select 1 from public.l5d2lm_agenda_public where id = public_id and title = 'Activité test'
      and stage = 'cancelled' and registration = 'closed' and registration_url is null
  ) then raise exception 'Annulation publique incorrecte'; end if;
  entry := public.l5d2lm_agenda_write(public_id, entry.version, 'save', draft);
  entry := public.l5d2lm_agenda_write(public_id, entry.version, 'publish');

  entry := public.l5d2lm_agenda_write(personal_id, null, 'save',
    '{"title":"Indisponibilité test","category":"personnel","stage":"confirmed","registration":"closed",
      "start_date":"2028-03-30","decision":"Décision privée","deadline_fixed":"2028-03-01"}');
  entry := public.l5d2lm_agenda_write(personal_id, entry.version, 'save',
    '{"title":"Indisponibilité déplacée","category":"personnel","stage":"confirmed","registration":"closed",
      "start_date":"2028-04-01","decision":"Décision privée","deadline_fixed":"2028-03-01"}');
  if entry.deadline_due is distinct from date '2028-03-01' then raise exception 'Échéance fixe déplacée'; end if;
  begin
    perform public.l5d2lm_agenda_write(personal_id, entry.version, 'publish');
    raise exception 'Publication d’une indisponibilité possible';
  exception when invalid_parameter_value then null;
  end;
end;
$$;

set local role anon;
do $$
declare
  item jsonb;
begin
  select to_jsonb(announcement) into item from public.l5d2lm_agenda_public announcement
    where id = 'bb000000-0000-4000-8000-000000000001';
  if item is null or item ->> 'title' <> 'Activité test' or item ->> 'end_date' <> '2028-04-02'
    or item ->> 'place' is distinct from 'Salle de recette'
    or item ->> 'address' is distinct from '18, rue Fictive'
    or item ->> 'photo_url' is distinct from 'https://example.test/atelier.jpg'
    or item ->> 'photo_alt' is distinct from 'Illustration de recette'
    or item ?| array['private_notes','decision','deadline_due','owner_id','version']
    or item::text like '%NOTE TEST PRIVÉE%' then
    raise exception 'Fiche publique invalide ou fuite de données privées';
  end if;
end;
$$;

set local role authenticated;
do $$
declare
  variant jsonb;
begin
  for variant in select value from jsonb_array_elements('[
    {"sub":"bf000000-0000-4000-8000-000000000001","aal":"aal1"},
    {"sub":"bf000000-0000-4000-8000-000000000002","aal":"aal2"},
    {"sub":"bf000000-0000-4000-8000-000000000003","aal":"aal2"}
  ]')
  loop
    perform set_config('request.jwt.claims', variant::text, true);
    if exists (select 1 from public.l5d2lm_agenda_events where id = 'bb000000-0000-4000-8000-000000000001') then
      raise exception 'Lecture par une autre session ou un autre compte possible';
    end if;
    begin
      perform public.l5d2lm_agenda_write('bb000000-0000-4000-8000-000000000001', 6, 'unpublish');
      raise exception 'Dépublication par une autre session ou un autre compte possible';
    exception when insufficient_privilege or sqlstate 'PT409' then null;
    end;
  end loop;
end;
$$;

select set_config('request.jwt.claims', '{"sub":"bf000000-0000-4000-8000-000000000001","aal":"aal2"}', true);
do $$
declare
  entry public.l5d2lm_agenda_events;
begin
  select * into entry from public.l5d2lm_agenda_events where id = 'bb000000-0000-4000-8000-000000000001';
  entry := public.l5d2lm_agenda_write(entry.id, entry.version, 'unpublish');
  if entry.published_at is not null or exists (select 1 from public.l5d2lm_agenda_public where id = entry.id) then
    raise exception 'Publication résiduelle après dépublication';
  end if;
  entry := public.l5d2lm_agenda_write(entry.id, entry.version, 'publish');
  entry := public.l5d2lm_agenda_write(entry.id, entry.version, 'archive');
  if not entry.archived or exists (select 1 from public.l5d2lm_agenda_public where id = entry.id) then
    raise exception 'Publication résiduelle après archivage';
  end if;
  entry := public.l5d2lm_agenda_write(entry.id, entry.version, 'restore');
  if entry.archived or entry.published_at is not null then raise exception 'Restauration publique inattendue'; end if;
end;
$$;

rollback;
