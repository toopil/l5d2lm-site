# Agenda L5D2LM

## Parcours

- `l5d2lm-agenda.html` affiche le calendrier et la liste publics. Le lien d’une activité conserve son identifiant, y compris si sa date change.
- `gestion/agenda/` est l’espace personnel installable. Le compte du site et la connexion dans `gestion/` servent aussi à l’agenda.
- **Enregistrer** conserve le brouillon. **Prévisualiser la publication** puis **Publier cette activité** ou **Republier cette version** actualisent la fiche publique. **Dépublier** la retire. Une annulation reste visible sur une fiche annoncée et coupe ses liens. L’archivage retire la fiche et conserve son historique privé.
- Depuis l’aperçu, **Modifier avant publication** ouvre le formulaire. **Enregistrer et revoir l’aperçu** recharge la fiche avec les derniers changements. La publication se confirme depuis cet aperçu.
- Le lieu peut avoir une adresse. Une photo facultative utilise un lien HTTPS vers une image déjà publique, par exemple une photo publiée via Gestion. L’adresse et la photo apparaissent dans la fiche publique après publication.
- **Voir dans mon calendrier** ouvre le jour de l’activité. Les symboles de catégorie s’affichent à la date des activités privées et des brouillons datés. L’agenda public affiche les symboles des fiches publiées.
- **Catégories** et **Légende des symboles** se trouvent entre le calendrier public et **Activités du mois**. Les deux volets sont fermés à l’ouverture. **Ajouter à mon agenda** télécharge un fichier iCalendar contenant les données publiques de la fiche. Pour une activité sur plusieurs jours avec une heure de début et une fin sans heure, le fichier inclut jusqu’à la fin du dernier jour. L’import crée une copie de l’activité dans l’agenda choisi. [Format iCalendar](https://www.rfc-editor.org/rfc/rfc5545#section-3.6.1).
- Dans le formulaire, choisir **Ouvertes** ou **Préinscriptions**, puis **Directement sur l’agenda**. Après publication, la fiche publique recueille le nom et l’e-mail du visiteur. Une adresse compte pour une seule personne par activité. **Voir les inscriptions** affiche la liste privée et les deux compteurs dans la fiche de gestion. L’assurance AAL2 et la propriété de la fiche sont vérifiées côté serveur.
- Le formulaire public exige une adresse e-mail et affiche après l’enregistrement une confirmation à l’écran, avec le libellé de l’inscription ou de la préinscription.
- **Infos pratiques** renseigne le point de rendez-vous, le matériel et les conditions d’accès. En vue **Liste**, le mois en cours met les prochaines activités en tête. La date, le lieu et l’état des inscriptions sont lisibles sur chaque annonce.
- La jauge est facultative et s’applique aux inscriptions directes après publication. **Mon agenda** affiche les places prises, les préinscriptions et la liste d’attente. Lors d’un désistement, la première personne en attente est inscrite si les inscriptions directes sont toujours ouvertes. Le lien individuel de désistement, inclus dans le courriel, demande une confirmation avant de libérer la place.
- Les inscriptions ferment au début de l’activité, ou à minuit au début de la journée si elle est sans heure. Le dernier jour d’inscription facultatif est inclus et permet d’avancer la fermeture. Les dates suivent le fuseau Europe/Zurich. Pour un formulaire externe, le lien disparaît de l’agenda à l’échéance. Configurez aussi la fermeture sur le service externe.
- Dans **Voir les inscriptions**, l’organisateur peut confirmer une préinscription quand une place est disponible et que les inscriptions directes sont ouvertes, ou enregistrer un désistement. **Suivi des courriels** indique les envois en attente, acceptés par le prestataire, en erreur avec réessai, ou écartés.
- **Prévenir les inscrits**, depuis la fiche ou la liste des inscriptions, met en file un message pour les personnes inscrites et préinscrites encore actives. Les messages sont envoyés individuellement.
- **Annuler et prévenir** annule l’activité, ferme les inscriptions et met en file un avis adapté aux mêmes destinataires, en une seule opération. Les confirmations et informations antérieures encore en file pour cette activité sont écartées. La fiche publique affiche **Annulé**.
- Le choix **Via un formulaire externe** conserve le parcours existant. Les inscriptions recueillies par un formulaire externe restent consultables chez son prestataire.
- La publication exige une activité non personnelle et une date ferme. La colonne `version` détecte les modifications concurrentes. Après un conflit, **Recharger l’agenda** récupère la version serveur. Si une confirmation a été perdue sur le réseau, vérifier la liste avant de recréer l’activité.
- Le premier lot gère une décision par activité, avec une date fixe ou une échéance de un à quatre mois avant le début. Les mois calendaires se terminent au dernier jour valide. Les horaires sont civils, en Europe/Zurich. Le passage à l’heure d’été est vérifié côté serveur. Les heures répétées à l’automne sont affichées en heure locale.
- Sur Android, ouvrir `gestion/agenda/` dans Chrome, terminer la connexion et revenir à l’agenda, puis utiliser le menu Chrome pour l’installer. Une connexion réseau est nécessaire pour lire et écrire. Le service worker reste dans le dossier de l’agenda privé et ne stocke aucune réponse.

## Recette préalable sur Supabase de test

1. Vérifier la référence du projet et le journal des migrations. Sur une copie de test, appliquer les migrations existantes dans l’ordre, puis les migrations de l’agenda et des inscriptions. Les contrôles s’appuient sur les fonctions MFA et la liste des administrateurs de la migration de fondation.
2. Exécuter `psql -X -v ON_ERROR_STOP=1 -f supabase/tests/l5d2lm-agenda.sql -f supabase/tests/l5d2lm-agenda-registrations.sql -f supabase/tests/l5d2lm-agenda-logistics.sql -f supabase/tests/l5d2lm-agenda-cancellation-notice.sql -f supabase/tests/l5d2lm-agenda-registration-management.sql` avec une connexion configurée sur **la base de test**. Les scripts créent des comptes et inscriptions fictifs dans des transactions annulées.
3. Dans une copie locale du site, renseigner l’URL et la clé publiable du projet de test dans `gestion/supabase-config.js`. Autoriser l’URL de recette dans Supabase Auth si le parcours de récupération de mot de passe est testé. Lancer `python3 -m http.server 8000` à la racine ou servir le site sous HTTPS pour un essai sur téléphone.
4. Tester avec trois sessions isolées dans le navigateur. En anonyme, la page publique et les liens de fiches fonctionnent. Avec un compte ordinaire ou une session AAL1, l’agenda privé et ses mutations sont refusés. Avec l’administrateur AAL2, créer une fiche depuis Android et la retrouver après **Actualiser** sur Mac. Ajouter une note, publier, annuler, dépublier et contrôler chaque lecture publique depuis la fenêtre anonyme.
5. Ouvrir la même fiche sur deux appareils, enregistrer depuis le premier et vérifier le refus de la version périmée sur le second. Couper le réseau en cours de saisie, réessayer après reconnexion, puis tester déconnexion, expiration et installation Android. Vérifier les formulaires publics, les médias, les URL de redirection et Mission Déclic.
6. Exécuter `node --test tests/agenda-calendar-file.test.mjs` pour contrôler l’export iCalendar, y compris les dates sur plusieurs jours et les changements d’heure à Zurich.

## Production et retour arrière

Après recette et accord de Julien, vérifier que les migrations et le quota de production correspondent au projet L5D2LM. Avec la CLI liée explicitement au bon projet, `supabase migration list --linked` et `supabase db push --dry-run` permettent de vérifier l’écart. Réconcilier l’historique avant toute application si le plan contient des migrations existantes inattendues. Sauvegarder la base, appliquer les migrations d’agenda validées et vérifier les accès avant de déployer le site. Le build reste `python3 build/build.py`.

Pour mettre l’agenda hors service tout en gardant les données, retirer l’accès à l’écriture et à la projection publique sur Supabase, puis revenir à la version précédente du site. La réversion du site seule laisse l’API de l’agenda accessible. Le déploiement et le retour arrière doivent préserver les tables et l’historique existants.

```sql
begin;
revoke execute on function public.l5d2lm_agenda_write(uuid, integer, text, jsonb) from authenticated;
revoke execute on function public.l5d2lm_agenda_register(uuid, text, text) from anon, authenticated;
revoke select on public.l5d2lm_agenda_public from anon, authenticated;
commit;
```

Pour suspendre aussi la lecture privée, retirer `SELECT` sur `public.l5d2lm_agenda_events` à `authenticated`. Conserver les sauvegardes hors de GitHub Pages. Avec deux profils de connexion PostgreSQL locaux et une base de recette vide pour l’agenda, tester la restauration ainsi. Les mêmes UUID propriétaires doivent exister dans `auth.users` et les migrations doivent être appliquées.

```sh
pg_dump --dbname=service=l5d2lm-source --format=custom \
  --table=public.l5d2lm_agenda_events --table=public.l5d2lm_agenda_public \
  --table=public.l5d2lm_agenda_registrations --table=public.l5d2lm_agenda_notice_batches \
  --table=public.l5d2lm_agenda_attendee_mail \
  --file=agenda-prive.dump
pg_restore --dbname=service=l5d2lm-recette --data-only \
  --exit-on-error --single-transaction agenda-prive.dump
```

Garder la tâche Cron désactivée pendant la restauration. Vérifier ensuite le nombre de fiches, les droits des comptes de recette et les destinataires des courriels encore en file.

## Notifications d’inscription

La migration `202612110002_l5d2lm_agenda_registrations.sql` ajoute les inscriptions et la file de notification. Une inscription validée par la base reste acquise si le service d’e-mail est indisponible. Par défaut, le traitement utilise l’adresse vérifiée du compte Gestion propriétaire. Pour choisir une autre adresse de réception, configurer ensemble `L5D2LM_AGENDA_MAIL_OWNER_ID` avec l’UUID du compte concerné et `L5D2LM_AGENDA_MAIL_TO` avec son adresse de réception. L’e-mail contient le titre de la fiche et le lien vers l’agenda privé. La liste des contacts est consultable depuis Mon agenda.

La migration `202612110003_l5d2lm_agenda_logistics.sql` ajoute une file pour les confirmations, les préinscriptions, les demandes en attente et les messages envoyés aux participants. Le prestataire reçoit l’adresse du destinataire et le contenu du message. Les confirmations incluent les infos pratiques, le lien de la fiche et le lien individuel de désistement. Déployer la version du traitement de courriels après la migration.

La migration `202612110004_l5d2lm_agenda_cancellation_notice.sql` ajoute l’annulation groupée. Le traitement recontrôle que le message est encore d’actualité juste avant d’appeler le prestataire. Déployer la fonction après cette migration.

La migration de gestion des inscriptions ajoute la date de fermeture et le suivi des tentatives de courriel. Appliquer la migration avant le traitement de courriels et les pages qui lisent ces champs.

Pour la recette, employer un projet Supabase et une boîte de réception de test. L’envoi préparé utilise Resend avec un expéditeur vérifié. [Configuration du domaine d’envoi Resend](https://resend.com/docs/dashboard/domains/introduction).

1. Une fois la CLI liée au projet de test, déployer `supabase functions deploy l5d2lm-agenda-mail --no-verify-jwt`. La fonction contrôle un jeton dédié à la planification. Renseigner `L5D2LM_AGENDA_MAIL_TOKEN`, `L5D2LM_AGENDA_RESEND_KEY`, `L5D2LM_AGENDA_MAIL_FROM` et `L5D2LM_AGENDA_ADMIN_URL` dans les secrets de la fonction. L’URL d’administration se termine par `/gestion/agenda/`. [Secrets des fonctions Supabase](https://supabase.com/docs/guides/functions/secrets).
2. Dans Vault, créer `l5d2lm_agenda_mail_function_url` avec l’URL complète de la fonction et `l5d2lm_agenda_mail_token` avec le même jeton que celui de la fonction. Dans le projet où Cron et `pg_net` sont activés, planifier le traitement après un premier appel de recette réussi. [Planifier une fonction Supabase](https://supabase.com/docs/guides/functions/schedule-functions).

```sql
select cron.schedule('l5d2lm-agenda-mail', '* * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'l5d2lm_agenda_mail_function_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'l5d2lm_agenda_mail_token')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 90000
  );
$$);
```

3. Envoyer une inscription fictive depuis la page publique. Vérifier la confirmation à l’écran, la réception du mail et le compteur dans Gestion. Renvoyer le formulaire avec le même e-mail et vérifier que le compteur et le nombre de notifications restent inchangés. Pour suspendre les e-mails, désactiver la tâche Cron. Pour suspendre aussi la collecte, retirer `EXECUTE` sur `public.l5d2lm_agenda_register(uuid, text, text)` à `anon` et `authenticated`.
4. Publier une activité de test avec deux places. Inscrire trois personnes et vérifier les deux confirmations et le message de liste d’attente. Ouvrir un des liens de désistement, confirmer, puis vérifier l’envoi de la confirmation à la première personne en attente. Tester **Prévenir les inscrits** avec deux boîtes de recette et consulter les changements de statut dans Gestion.
5. Utiliser **Annuler et prévenir** sur cette activité. Vérifier la mention **Annulé**, le nombre d’avis mis en file et la réception du même avis dans chaque boîte concernée. Faire un essai où une confirmation attend encore son envoi pour contrôler son retrait de la file.

Les reprises utilisent l’identifiant de l’inscription pour dédoublonner les tentatives d’envoi. La fenêtre de dédoublonnage du prestataire est de 24 heures. [Clés d’idempotence Resend](https://resend.com/docs/dashboard/emails/idempotency-keys).

L’import des données du prototype, le téléversement de pièces jointes depuis l’agenda, la suppression définitive et les rappels d’échéance restent à définir. Les liens publics vers des documents existants sont pris en charge.
