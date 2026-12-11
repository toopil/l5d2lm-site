# Agenda L5D2LM

## Parcours

- `l5d2lm-agenda.html` affiche le calendrier et la liste publics. Le lien d’une activité conserve son identifiant, y compris si sa date change.
- `gestion/agenda/` est l’espace personnel installable. Le compte du site et la connexion dans `gestion/` servent aussi à l’agenda.
- **Enregistrer** conserve le brouillon. **Prévisualiser la publication** puis **Publier cette activité** ou **Republier cette version** actualisent la fiche publique. **Dépublier** la retire. Une annulation reste visible sur une fiche annoncée et coupe ses liens. L’archivage retire la fiche et conserve son historique privé.
- Depuis l’aperçu, **Modifier avant publication** ouvre le formulaire. **Enregistrer et revoir l’aperçu** recharge la fiche avec les derniers changements. La publication se confirme depuis cet aperçu.
- Le lieu peut avoir une adresse. Une photo facultative utilise un lien HTTPS vers une image déjà publique, par exemple une photo publiée via Gestion. L’adresse et la photo apparaissent dans la fiche publique après publication.
- **Voir dans mon calendrier** ouvre le jour de l’activité. Les symboles de catégorie s’affichent à la date des activités privées et des brouillons datés. L’agenda public affiche les symboles des fiches publiées.
- La publication exige une activité non personnelle et une date ferme. La colonne `version` détecte les modifications concurrentes. Après un conflit, **Recharger l’agenda** récupère la version serveur. Si une confirmation a été perdue sur le réseau, vérifier la liste avant de recréer l’activité.
- Le premier lot gère une décision par activité, avec une date fixe ou une échéance de un à quatre mois avant le début. Les mois calendaires se terminent au dernier jour valide. Les horaires sont civils, en Europe/Zurich. Le passage à l’heure d’été est vérifié côté serveur. Les heures répétées à l’automne sont affichées en heure locale.
- Sur Android, ouvrir `gestion/agenda/` dans Chrome, terminer la connexion et revenir à l’agenda, puis utiliser le menu Chrome pour l’installer. Une connexion réseau est nécessaire pour lire et écrire. Le service worker reste dans le dossier de l’agenda privé et ne stocke aucune réponse.

## Recette préalable sur Supabase de test

1. Vérifier la référence du projet et le journal des migrations. Sur une copie de test, appliquer les migrations existantes dans l’ordre et la migration `202612110001_l5d2lm_agenda.sql`. Les contrôles s’appuient sur les fonctions MFA et la liste des administrateurs de la migration de fondation.
2. Exécuter `psql -X -v ON_ERROR_STOP=1 -f supabase/tests/l5d2lm-agenda.sql` avec une connexion configurée sur **la base de test**. Le script crée des comptes et fiches fictifs dans une transaction annulée.
3. Dans une copie locale du site, renseigner l’URL et la clé publiable du projet de test dans `gestion/supabase-config.js`. Autoriser l’URL de recette dans Supabase Auth si le parcours de récupération de mot de passe est testé. Lancer `python3 -m http.server 8000` à la racine ou servir le site sous HTTPS pour un essai sur téléphone.
4. Tester avec trois sessions isolées dans le navigateur. En anonyme, la page publique et les liens de fiches fonctionnent. Avec un compte ordinaire ou une session AAL1, l’agenda privé et ses mutations sont refusés. Avec l’administrateur AAL2, créer une fiche depuis Android et la retrouver après **Actualiser** sur Mac. Ajouter une note, publier, annuler, dépublier et contrôler chaque lecture publique depuis la fenêtre anonyme.
5. Ouvrir la même fiche sur deux appareils, enregistrer depuis le premier et vérifier le refus de la version périmée sur le second. Couper le réseau en cours de saisie, réessayer après reconnexion, puis tester déconnexion, expiration et installation Android. Vérifier les formulaires publics, les médias, les URL de redirection et Mission Déclic.

## Production et retour arrière

Après recette et accord de Julien, vérifier que les migrations et le quota de production correspondent au projet L5D2LM. Avec la CLI liée explicitement au bon projet, `supabase migration list --linked` et `supabase db push --dry-run` permettent de vérifier l’écart. Réconcilier l’historique avant toute application si le plan contient des migrations existantes inattendues. Sauvegarder la base, appliquer seulement la migration validée et vérifier les accès avant de déployer le site. Le build reste `python3 build/build.py`.

Pour mettre l’agenda hors service tout en gardant les données, retirer l’accès à l’écriture et à la projection publique sur Supabase, puis revenir à la version précédente du site. La réversion du site seule laisse l’API de l’agenda accessible. Le déploiement et le retour arrière doivent préserver les tables et l’historique existants.

```sql
begin;
revoke execute on function public.l5d2lm_agenda_write(uuid, integer, text, jsonb) from authenticated;
revoke select on public.l5d2lm_agenda_public from anon, authenticated;
commit;
```

Pour suspendre aussi la lecture privée, retirer `SELECT` sur `public.l5d2lm_agenda_events` à `authenticated`. Conserver les sauvegardes hors de GitHub Pages. Avec deux profils de connexion PostgreSQL locaux et une base de recette vide pour l’agenda, tester la restauration ainsi. Les mêmes UUID propriétaires doivent exister dans `auth.users` et les migrations doivent être appliquées.

```sh
pg_dump --dbname=service=l5d2lm-source --format=custom \
  --table=public.l5d2lm_agenda_events --table=public.l5d2lm_agenda_public \
  --file=agenda-prive.dump
pg_restore --dbname=service=l5d2lm-recette --data-only \
  --exit-on-error --single-transaction agenda-prive.dump
```

Vérifier ensuite le nombre de fiches privées et publiques et les droits des comptes de recette.

L’import des données du prototype, le téléversement de pièces jointes depuis l’agenda, la suppression définitive et les notifications restent à définir. Les liens publics vers des documents existants sont pris en charge.
