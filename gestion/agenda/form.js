import {
  categories, stages, registrationLabels, escapeText, eventDetails, formatDay, safeUrl, safePhotoUrl
} from '../../agenda/calendar.js';

const defaults = { category: 'jeu-danse', stage: 'idea', registration: 'closed', waitlist_enabled: true };

export function isPublishable(entry) {
  return !entry.archived && entry.category !== 'personnel' &&
    Boolean(entry.start_date) && !entry.date_approximate;
}

export function eventForm(entry, fromPreview = false) {
  const values = { ...defaults, ...entry };
  const input = (name, label, type, attributes = '') => {
    const value = type === 'time' ? values[name]?.slice(0, 5) : values[name];
    return `<div class="agenda-field"><label for="agenda-${name}">${label}</label>
      <input id="agenda-${name}" type="${type}" name="${name}" value="${escapeText(value)}" ${attributes}></div>`;
  };
  const select = (name, label, choices, value = values[name]) => `<div class="agenda-field"><label for="agenda-${name}">${label}</label>
    <select id="agenda-${name}" name="${name}">${Object.entries(choices).map(([key, text]) =>
      `<option value="${key}" ${String(value) === key ? 'selected' : ''}>${text}</option>`).join('')}</select></div>`;
  const textarea = (name, label, max) => `<div class="agenda-field"><label for="agenda-${name}">${label}</label>
    <textarea id="agenda-${name}" name="${name}" rows="4" maxlength="${max}">${escapeText(values[name])}</textarea></div>`;
  const checkbox = (name, label) => `<label><input type="checkbox" name="${name}" ${values[name] ? 'checked' : ''}> ${label}</label>`;
  const labels = Object.fromEntries(Object.entries(categories).map(([key, [label]]) => [key, label]));
  const deadlineMode = values.deadline_fixed ? 'fixed' : values.deadline_months ? 'relative' : 'none';
  const registrationDestination = values.registration_url ? 'external' : 'agenda';
  return `<form class="agenda-form agenda-panel" autocomplete="off">
    <h2 tabindex="-1">${entry.version ? 'Modifier l’activité' : 'Nouvelle activité'}</h2>
    <fieldset data-fields>
      ${input('title', 'Titre', 'text', 'required maxlength="160"')}
      ${select('category', 'Catégorie', labels)}
      <div class="agenda-columns">
        ${input('start_date', 'Date de début', 'date', 'min="0001-01-01" max="9999-12-31"')}
        ${input('end_date', 'Date de fin incluse', 'date', 'min="0001-01-01" max="9999-12-31"')}
        ${input('start_time', 'Heure de début', 'time')}${input('end_time', 'Heure de fin', 'time')}
      </div>
      <p class="agenda-hint">Horaires de Zurich. Laissez les dates vides pour une idée.</p>
      ${checkbox('date_approximate', 'Date ou période indicative')}
      ${input('place', 'Lieu ou commune', 'text', 'maxlength="200"')}
      ${input('address', 'Adresse du lieu (facultative)', 'text', 'maxlength="300"')}
      ${select('stage', 'Avancement', stages)}
      ${textarea('description', 'Description publique', 8000)}
      <details ${values.practical_info ? 'open' : ''}>
        <summary>Infos pratiques</summary>
        ${textarea('practical_info', 'Point de rendez-vous, accès et matériel à prévoir', 4000)}
      </details>
      <details ${values.photo_url ? 'open' : ''}>
        <summary>Photo de l’activité</summary>
        ${input('photo_url', 'Lien HTTPS vers une photo publique', 'url', 'maxlength="2000"')}
        ${input('photo_alt', 'Texte alternatif (facultatif)', 'text', 'maxlength="200"')}
      </details>
      <details>
        <summary>Tarif, informations et inscriptions</summary>
        ${input('price', 'Tarif indicatif', 'text', 'maxlength="160"')}
        ${input('info_url', 'Lien vers un flyer ou des informations', 'url', 'maxlength="2000"')}
        ${select('registration', 'Inscriptions', registrationLabels)}
        ${input('registration_deadline', 'Dernier jour pour s’inscrire (facultatif)', 'date', 'min="0001-01-01" max="9999-12-31"')}
        <p class="agenda-hint">Les inscriptions ferment au début de l’activité, ou plus tôt si une date limite est fixée. Sans heure de début, elles ferment à minuit au début de la journée.</p>
        ${select('registration_destination', 'Où les visiteurs s’inscrivent',
          { agenda: 'Directement sur l’agenda', external: 'Via un formulaire externe' }, registrationDestination)}
        ${input('capacity', 'Nombre de places (facultatif)', 'number', 'min="1" max="2147483647" step="1"')}
        ${checkbox('waitlist_enabled', 'Ouvrir une liste d’attente quand l’activité est complète')}
        <p class="agenda-hint">La jauge s’applique aux inscriptions dans l’agenda après publication.</p>
        <div data-external-signup ${registrationDestination === 'agenda' ? 'hidden' : ''}>
          ${input('registration_url', 'Lien d’inscription ou de préinscription', 'url',
            registrationDestination === 'external' ? 'maxlength="2000"' : 'maxlength="2000" disabled')}
        </div>
      </details>
      <details>
        <summary>Notes privées et préparation</summary>
        ${textarea('private_notes', 'Notes privées', 12000)}
        ${input('decision', 'Décision à prendre', 'text', 'maxlength="300"')}
        ${select('deadline_mode', 'Échéance', { none: 'Aucune', fixed: 'Date fixe', relative: 'Avant l’activité' }, deadlineMode)}
        <div data-fixed ${deadlineMode !== 'fixed' ? 'hidden' : ''}>${input('deadline_fixed', 'Date fixe', 'date', 'min="0001-01-01" max="9999-12-31"')}</div>
        <div data-relative ${deadlineMode !== 'relative' ? 'hidden' : ''}>
          ${select('deadline_months', 'Nombre de mois avant le début', {
            1: '1 mois', 2: '2 mois', 3: '3 mois', 4: '4 mois'
          }, values.deadline_months ?? 1)}
        </div>
        ${checkbox('decision_resolved', 'Décision traitée')}
      </details>
      <div class="agenda-toolbar">
        <button type="submit" class="btn-primary">${fromPreview ? 'Enregistrer et revoir l’aperçu' : 'Enregistrer'}</button>
        <button type="button" data-action="back">${fromPreview ? 'Retour à l’aperçu' : 'Retour'}</button>
      </div>
    </fieldset>
    <p data-form-error class="agenda-error" role="alert"></p>
  </form>`;
}

export function readEventForm(form) {
  const fields = Object.fromEntries(new FormData(form));
  if (fields.registration_destination !== 'external') fields.registration_url = '';
  if (fields.registration_destination === 'external' && !fields.registration_url?.trim()) {
    throw new Error('Ajoutez le lien du formulaire externe.');
  }
  delete fields.registration_destination;
  for (const key of ['title', 'place', 'address', 'photo_url', 'photo_alt', 'price', 'decision', 'info_url', 'registration_url']) {
    fields[key] = fields[key].trim();
  }
  for (const key of ['info_url', 'registration_url']) {
    if (fields[key] && !safeUrl(fields[key])) throw new Error('Utilisez une adresse HTTP ou HTTPS valide.');
    fields[key] = fields[key] ? safeUrl(fields[key]) : null;
  }
  const photo = safePhotoUrl(fields.photo_url);
  if (fields.photo_url && !photo) throw new Error('Choisissez un lien HTTPS vers une photo publique.');
  fields.photo_url = photo || null;
  for (const key of ['start_date', 'end_date', 'start_time', 'end_time', 'deadline_fixed', 'registration_deadline']) {
    fields[key] ||= null;
  }
  fields.capacity = fields.capacity ? Number(fields.capacity) : null;
  fields.waitlist_enabled = fields.waitlist_enabled === 'on';
  fields.date_approximate = fields.date_approximate === 'on';
  fields.decision_resolved = fields.decision_resolved === 'on';
  fields.deadline_months = fields.deadline_mode === 'relative' ? Number(fields.deadline_months) : null;
  if (fields.deadline_mode !== 'fixed') fields.deadline_fixed = null;
  if (!fields.title) throw new Error('Indiquez un titre.');
  if (fields.registration_deadline && fields.start_date && fields.registration_deadline > fields.start_date) {
    throw new Error('La date limite d’inscription doit être au plus tard à la date de début.');
  }
  if (fields.end_date && (!fields.start_date || fields.end_date < fields.start_date)) {
    throw new Error('La fin doit être à la date du début ou après.');
  }
  if (!fields.start_date && (fields.date_approximate || fields.start_time || fields.end_time || fields.deadline_months)) {
    throw new Error('Indiquez une date de début pour utiliser les horaires, une période indicative ou une échéance relative.');
  }
  if (fields.end_time && (!fields.start_time ||
      ((!fields.end_date || fields.end_date === fields.start_date) && fields.end_time <= fields.start_time))) {
    throw new Error('Ajoutez une heure de début et une heure de fin postérieure.');
  }
  if (fields.deadline_mode === 'fixed' && !fields.deadline_fixed) throw new Error('Indiquez la date fixe.');
  if (!fields.decision && (fields.deadline_fixed || fields.deadline_months || fields.decision_resolved)) {
    throw new Error('Indiquez la décision à préparer.');
  }
  delete fields.deadline_mode;
  return fields;
}

export function privateDetails(entry, preview = false, counts = null) {
  const action = (name, label, primary = false) =>
    `<button type="button" data-action="${name}"${primary ? ' class="btn-primary"' : ''}>${label}</button>`;
  const quantity = (amount, label) => `${Number(amount)} ${label}${Number(amount) === 1 ? '' : 's'}`;
  const hasRecipients = counts?.registrations || counts?.preregistrations;
  if (preview) {
    const bookingFull = Boolean(entry.capacity && counts && !entry.registration_url &&
      entry.registration === 'open' && counts.registrations >= entry.capacity);
    return `<div class="agenda-toolbar">${action('detail', 'Retour à la fiche privée')}
      ${action('preview-edit', 'Modifier avant publication')}
      ${action('publish', entry.published_at ? 'Republier cette version' : 'Publier cette activité', true)}</div>
      <p>Aperçu de la version qui sera publiée.</p>
      ${eventDetails({ ...entry, booking_full: bookingFull }, '../../l5d2lm-contact.html', 'preview')}`;
  }
  return `<div class="agenda-toolbar">${action('back', 'Retour à la liste')}
      ${entry.start_date && !entry.archived ? action('show-day', 'Voir dans mon calendrier') : ''}</div>
    ${eventDetails(entry, '../../l5d2lm-contact.html')}
    <section class="agenda-panel">
      <h2>Organisation privée</h2>
      <p>${entry.archived ? 'Archivée' : entry.published_at ? 'Une version est publiée' : 'Privée'}</p>
      ${counts ? `<p><strong>Inscriptions dans l’agenda</strong> · ${quantity(counts.registrations, 'inscription')}
        · ${quantity(counts.preregistrations, 'préinscription')}
        ${counts.waiting ? ' · ' + Number(counts.waiting) + ' en liste d’attente' : ''}</p>
        ${entry.capacity ? `<p><strong>${Number(counts.registrations)} / ${Number(entry.capacity)}</strong> places prises</p>` : ''}
        <div class="agenda-toolbar">${action('registrations', 'Voir les inscriptions')}
          ${hasRecipients ? action('notice', 'Prévenir les inscrits') : ''}</div>` :
        '<p>Le suivi des inscriptions est indisponible.</p>'}
      ${entry.private_notes ? `<p class="agenda-text">${escapeText(entry.private_notes)}</p>` : ''}
      ${entry.decision ? `<p><strong>Décision ${entry.decision_resolved ? 'traitée' : 'à prendre'}</strong>
        · ${escapeText(entry.decision)}${entry.deadline_due ? ' · ' + formatDay(entry.deadline_due) : ''}</p>` : ''}
      ${entry.published_at ? `<p><a href="../../l5d2lm-agenda.html?activite=${encodeURIComponent(entry.id)}">Voir la fiche en ligne</a></p>` : ''}
      ${entry.published_at ? '<p class="agenda-hint">Pour rendre vos modifications visibles, republiez la fiche depuis l’aperçu.</p>' : ''}
      <div class="agenda-toolbar">
        ${entry.archived ? action('restore', 'Restaurer') : action('edit', 'Modifier')}
        ${action('duplicate', 'Dupliquer en privé')}
        ${isPublishable(entry) ? action('preview', 'Prévisualiser la publication') : ''}
        ${entry.published_at ? action('unpublish', 'Dépublier') : ''}
        ${!entry.archived && !['cancelled', 'finished'].includes(entry.stage)
          ? entry.published_at || hasRecipients
            ? action('cancel-notice', 'Annuler et prévenir')
            : action('cancel', 'Annuler l’activité')
          : ''}
        ${!entry.archived ? action('archive', 'Archiver') : ''}
      </div>
    </section>`;
}
