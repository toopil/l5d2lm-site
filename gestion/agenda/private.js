import { byDate, createCalendar, escapeText, eventRow, formatDay, zurichToday } from '../../agenda/calendar.js';
import { eventForm, isPublishable, privateDetails, readEventForm } from './form.js';

const host = document.querySelector('[data-private]');
const status = document.querySelector('[data-status]');
const offline = document.querySelector('[data-offline]');
const retry = document.querySelector('[data-retry]');
const navigation = document.querySelector('[data-navigation]');
const signOut = document.querySelector('[data-sign-out]');
const authLink = document.querySelector('[data-auth-link]');
const config = window.l5d2lmSupabaseConfig;
const client = config && window.supabase?.createClient(config.url, config.publishableKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  global: { fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }) }
});

let entries = [];
let registrationCounts;
let userId;
let expiryTimer;
let generation = 0;
let loading = false;
let busy = false;
let screen = 'home';
let returnScreen = 'home';
let current;
let calendarFocusId;
let noticeRequestId;
let calendarHost;
let showCalendar;

const mailDateFormat = new Intl.DateTimeFormat('fr-CH', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Zurich'
});

function report(message, isError = false) {
  status.textContent = message;
  status.classList.toggle('agenda-error', isError);
}

function lock(message, showLogin = true) {
  generation += 1;
  clearTimeout(expiryTimer);
  userId = null;
  current = null;
  calendarFocusId = null;
  noticeRequestId = null;
  screen = returnScreen = 'home';
  entries = [];
  registrationCounts = null;
  busy = false;
  loading = false;
  if (calendarHost) calendarHost.replaceChildren();
  calendarHost = showCalendar = undefined;
  host.replaceChildren();
  navigation.hidden = signOut.hidden = true;
  authLink.hidden = !showLogin;
  retry.hidden = showLogin;
  report(message);
}

function monitorExpiry(session) {
  clearTimeout(expiryTimer);
  expiryTimer = setTimeout(() => {
    lock('Session expirée. Reconnectez-vous pour retrouver votre agenda.');
  }, Math.max(0, session.expires_at * 1000 - Date.now()));
}

async function loadEntries() {
  const rows = [];
  let lastId;
  for (;;) {
    let query = client.from('l5d2lm_agenda_events').select().order('id').limit(100);
    if (lastId) query = query.gt('id', lastId);
    const { data, error } = await query;
    if (error) throw error;
    if (!data.length) return rows;
    rows.push(...data);
    lastId = data.at(-1).id;
  }
}

async function loadRegistrationCounts() {
  const [{ data, error }, waiting] = await Promise.all([
    client.rpc('l5d2lm_agenda_registration_counts'), client.rpc('l5d2lm_agenda_waitlist_counts')
  ]);
  if (error || !Array.isArray(data)) return null;
  const counts = new Map(data.map((row) => [row.event_id, row]));
  for (const row of waiting.data ?? []) {
    counts.set(row.event_id, { ...(counts.get(row.event_id) ?? { registrations: 0, preregistrations: 0 }), waiting: row.waiting });
  }
  return counts;
}

function countsFor(id) {
  return registrationCounts && (registrationCounts.get(id) ?? { registrations: 0, preregistrations: 0 });
}

async function loadRegistrations(entry) {
  const result = host.querySelector('[data-registrant-list]');
  try {
    const participants = [];
    let after;
    for (;;) {
      let query = client.from('l5d2lm_agenda_registrations').select('id,full_name,email,kind,created_at,cancelled_at')
        .eq('event_id', entry.id).order('id').limit(100);
      if (after) query = query.gt('id', after);
      const { data, error } = await query;
      if (!result.isConnected) return;
      if (error) throw error;
      participants.push(...data);
      if (!data.length) break;
      after = data.at(-1).id;
    }
    if (!result.isConnected) return;
    participants.sort((a, b) => b.created_at.localeCompare(a.created_at));
    result.innerHTML = participants.length ? `<ul>${participants.map((person) =>
      `<li><strong>${escapeText(person.full_name)}</strong> · ${escapeText(person.email)}
        <small> · ${person.cancelled_at ? 'Désistement' : person.kind === 'waitlist' ? 'Liste d’attente' :
          person.kind === 'preregistration' ? 'Préinscription' : 'Inscription'}</small>
        ${person.cancelled_at ? '' : `<div class="agenda-toolbar">
          ${person.kind === 'preregistration' && entry.published_at && !entry.archived &&
            !['cancelled', 'finished'].includes(entry.stage) ?
            `<button type="button" data-action="confirm-registration" data-registration-id="${escapeText(person.id)}"
              aria-label="Confirmer la place de ${escapeText(person.full_name)}">Confirmer la place</button>` : ''}
          <button type="button" data-action="withdraw-registration" data-registration-id="${escapeText(person.id)}"
            aria-label="Enregistrer le désistement de ${escapeText(person.full_name)}">Enregistrer le désistement</button>
        </div>`}</li>`).join('')}</ul>` :
      '<p>Aucune inscription pour cette activité.</p>';
  } catch {
    if (result.isConnected) result.textContent = 'Impossible de charger les inscriptions.';
  }
}

async function loadMailStatus(entry) {
  const result = host.querySelector('[data-mail-status]');
  if (!result || result.getAttribute('aria-busy') === 'true') return;
  result.setAttribute('aria-busy', 'true');
  result.textContent = 'Chargement…';
  const labels = { sent: 'Envoyé', pending: 'En attente', failed: 'En erreur · réessai prévu', skipped: 'Écarté' };
  try {
    const messages = [];
    for (;;) {
      const { data, error } = await client.rpc('l5d2lm_agenda_mail_status', {
        p_event_id: entry.id, p_offset: messages.length
      });
      if (!result.isConnected) return;
      if (error) throw error;
      messages.push(...data);
      if (data.length < 100) break;
    }
    result.innerHTML = messages.length ? `<ul>${messages.map((message) =>
      `<li><strong>${escapeText(message.subject)}</strong>${message.recipient ? ' · ' + escapeText(message.recipient) : ''}
        <small> · ${escapeText(labels[message.status] ?? 'État inconnu')}${message.sent_at ?
          ' · ' + escapeText(mailDateFormat.format(new Date(message.sent_at))) : ''}</small></li>`).join('')}</ul>` :
      '<p>Aucun courriel pour cette activité.</p>';
  } catch {
    result.textContent = 'Impossible de charger le suivi des courriels.';
  } finally {
    result.setAttribute('aria-busy', 'false');
  }
}

async function manageRegistration(button, action) {
  if (loading) {
    report('Actualisation en cours. Réessayez dans un instant.');
    return;
  }
  const attempt = generation;
  const activity = current;
  const confirmation = action === 'confirm';
  if (!confirm(confirmation ? 'Confirmer la place de cette personne ?' :
    'Enregistrer ce désistement ? Si une place se libère, elle peut être attribuée à la première personne en attente.')) return;
  button.disabled = true;
  busy = true;
  try {
    const { data, error } = await client.rpc('l5d2lm_agenda_manage_registration', {
      p_event_id: activity.id, p_registration_id: button.dataset.registrationId, p_action: action
    });
    if (attempt !== generation) return;
    if (error) throw error;
    if (data !== true) throw new Error('Opération non confirmée.');
    const counts = await loadRegistrationCounts();
    if (attempt !== generation) return;
    registrationCounts = counts;
    report(confirmation ? 'Place confirmée.' : 'Désistement enregistré.');
    render(true);
  } catch (error) {
    if (attempt !== generation) return;
    if (error.code === '42501') {
      lock('Cette session n’a plus accès à l’agenda. Reconnectez-vous dans Gestion.');
      return;
    }
    report(error.code === 'PT409' ? error.message : 'Opération non confirmée. Actualise les inscriptions avant de réessayer.', true);
  } finally {
    if (attempt === generation) busy = false;
    button.disabled = false;
  }
}

async function verifyAccess(reload = false) {
  if (!client || loading || busy) return;
  loading = true;
  const attempt = generation;
  try {
    const { data: { session }, error } = await client.auth.getSession();
    if (attempt !== generation) return;
    if (error) throw error;
    if (!session) {
      lock('Connectez-vous avec votre compte Gestion L5D2LM.');
      return;
    }
    const permission = await client.rpc('l5d2lm_can_admin');
    if (attempt !== generation) return;
    if (permission.error) throw permission.error;
    if (permission.data !== true) {
      lock('Validez la double authentification du compte administrateur dans Gestion.');
      return;
    }
    if (userId && !reload) {
      monitorExpiry(session);
      const counts = await loadRegistrationCounts();
      if (attempt !== generation) return;
      registrationCounts = counts;
      if (screen === 'detail') render();
      return;
    }
    const [loaded, counts] = await Promise.all([loadEntries(), loadRegistrationCounts()]);
    if (attempt !== generation) return;
    entries = loaded;
    registrationCounts = counts;
    userId = session.user.id;
    monitorExpiry(session);
    navigation.hidden = signOut.hidden = false;
    authLink.hidden = retry.hidden = true;
    if (reload && !['home', 'calendar', 'archive'].includes(screen)) {
      current = entries.find((entry) => entry.id === current?.id);
      if (!current) screen = returnScreen;
      else if (screen !== 'registrations') screen = 'detail';
    }
    report('Agenda synchronisé.');
    render();
  } catch {
    if (attempt !== generation) return;
    if (!userId) {
      lock('Impossible de charger l’agenda. Vérifiez la connexion ou la configuration Supabase.', false);
      authLink.hidden = false;
    } else {
      report('La synchronisation est indisponible. Réessayez lorsque la connexion revient.', true);
      retry.hidden = false;
    }
  } finally {
    if (attempt === generation) loading = false;
  }
}

function open(entryId) {
  current = entries.find((entry) => entry.id === entryId);
  if (!current) return;
  returnScreen = screen;
  screen = 'detail';
  render(true);
}

function summary() {
  const today = zurichToday();
  const active = entries.filter((entry) => !entry.archived && !['cancelled', 'finished'].includes(entry.stage));
  const pending = active.filter((entry) => entry.decision && !entry.decision_resolved)
    .sort((a, b) => (a.deadline_due ?? '9999-12-31').localeCompare(b.deadline_due ?? '9999-12-31'));
  const scheduled = active.filter((entry) => entry.start_date &&
    (entry.end_date || entry.start_date) >= today).sort(byDate);
  const ideas = active.filter((entry) => !entry.start_date).sort(byDate);
  return `<section class="agenda-panel">
    <h2 tabindex="-1">Décisions à prendre</h2>
    ${pending.length ? pending.map((entry) => `<button type="button" class="agenda-event" data-event="${escapeText(entry.id)}">
      <span><strong>${escapeText(entry.decision)}</strong><small>${escapeText(entry.title)} ·
      ${entry.deadline_due ? formatDay(entry.deadline_due) : 'Sans échéance'}
      ${entry.deadline_due && entry.deadline_due < today ? ' · Échue' : ''}</small></span></button>`).join('') :
      '<p>Aucune décision en attente.</p>'}
    </section><section><h2>Prochaines activités</h2>
    ${scheduled.length ? scheduled.map((entry) => eventRow(entry, true)).join('') : '<p>Aucune activité à venir.</p>'}
    </section><section><h2>Idées sans date</h2>
    ${ideas.length ? ideas.map((entry) => eventRow(entry, true)).join('') : '<p>Aucune idée sans date.</p>'}
    </section>`;
}

function render(focus = false) {
  for (const button of navigation.querySelectorAll('button')) {
    if (button.dataset.screen === screen) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (screen === 'calendar') {
    if (!calendarHost) {
      calendarHost = document.createElement('div');
      showCalendar = createCalendar(calendarHost, { isPrivate: true, onSelect: open });
    }
    host.replaceChildren(calendarHost);
    const active = entries.filter((entry) => !entry.archived);
    const highlight = active.find((entry) => entry.id === calendarFocusId);
    calendarFocusId = null;
    showCalendar(active, highlight);
  } else if (screen === 'home') {
    host.innerHTML = summary();
  } else if (screen === 'archive') {
    const archived = entries.filter((entry) => entry.archived).sort(byDate);
    host.innerHTML = '<h2 tabindex="-1">Archives</h2>' +
      (archived.length ? archived.map((entry) => eventRow(entry, true)).join('') : '<p>Aucune activité archivée.</p>');
  } else if (['new', 'edit', 'preview-edit'].includes(screen)) {
    host.innerHTML = eventForm(current, screen === 'preview-edit');
  } else if (screen === 'registrations') {
    const counts = countsFor(current.id);
    host.innerHTML = `<section class="agenda-panel">
      <div class="agenda-toolbar">
        <button type="button" data-action="detail">Retour à l’activité</button>
        ${counts?.registrations || counts?.preregistrations
          ? '<button type="button" data-action="notice">Prévenir les inscrits</button>' : ''}
      </div>
      <h2 tabindex="-1">Inscriptions · ${escapeText(current.title)}</h2>
      <div data-registrant-list aria-live="polite">Chargement…</div>
      <details>
        <summary>Suivi des courriels</summary>
        <button type="button" data-action="refresh-mail">Actualiser le suivi</button>
        <div data-mail-status aria-live="polite"></div>
      </details>
    </section>`;
    loadRegistrations(current);
    const entry = current;
    host.querySelector('details').addEventListener('toggle', (event) => {
      if (event.currentTarget.open) loadMailStatus(entry);
    });
  } else if (screen === 'notice' || screen === 'cancel-notice') {
    const cancellation = screen === 'cancel-notice';
    const label = cancellation ? 'Annuler et prévenir' : 'Prévenir les inscrits';
    const suggestedMessage = cancellation ? (current.start_date
      ? `L’activité du ${formatDay(current.start_date)} est annulée.` : 'Cette activité est annulée.') : '';
    host.innerHTML = `<section class="agenda-panel">
      <button type="button" data-action="detail">Retour à l’activité</button>
      <h2 tabindex="-1">${label} · ${escapeText(current.title)}</h2>
      <p>Ce message est destiné aux personnes inscrites et préinscrites.</p>
      ${cancellation && current.published_at ? '<p>La fiche publique affichera « Annulé ».</p>' : ''}
      <form class="agenda-form" data-notice-form="${screen}">
        <div class="agenda-field"><label for="agenda-notice">Message</label>
          <textarea id="agenda-notice" name="message" rows="6" required maxlength="4000">${escapeText(suggestedMessage)}</textarea></div>
        <button type="submit" class="btn-primary">${cancellation ? 'Confirmer l’annulation et prévenir' : 'Mettre le message en file d’envoi'}</button>
        <p data-notice-status role="status"></p>
      </form>
    </section>`;
  } else if (screen === 'detail' || screen === 'preview') {
    host.innerHTML = privateDetails(current, screen === 'preview', countsFor(current.id));
  }
  if (focus) host.querySelector('h2[tabindex="-1"]')?.focus();
}

const confirmations = {
  unpublish: 'Retirer cette fiche de l’agenda public ?',
  cancel: 'Annuler cette activité ? La fiche déjà publiée indiquera l’annulation.',
  archive: 'Archiver cette activité et la retirer de l’agenda public ?'
};
const success = {
  save: 'Activité enregistrée sur le serveur.',
  publish: 'Activité publiée.',
  unpublish: 'Activité retirée de l’agenda public.',
  cancel: 'Activité annulée.',
  archive: 'Activité archivée.',
  restore: 'Activité restaurée en privé.'
};

async function write(action, fields, submitter) {
  if (!userId || busy) return;
  if (loading) {
    report('Actualisation en cours. Réessayez dans un instant.');
    return;
  }
  const attempt = generation;
  const editedFromPreview = action === 'save' && screen === 'preview-edit';
  const formFields = submitter?.closest('fieldset');
  if (formFields) formFields.disabled = true;
  if (submitter) submitter.disabled = true;
  busy = true;
  const formError = host.querySelector('[data-form-error]');
  if (formError) formError.textContent = '';
  try {
    if (!navigator.onLine) throw new Error('Connexion indisponible. Saisie conservée dans ce formulaire.');
    const { data: { session }, error: sessionError } = await client.auth.getSession();
    if (attempt !== generation) return;
    if (sessionError) throw sessionError;
    if (!session || session.user.id !== userId || session.expires_at * 1000 <= Date.now()) {
      lock('Session expirée. Reconnectez-vous avant d’enregistrer.');
      return;
    }
    report('Synchronisation…');
    const { data, error } = await client.rpc('l5d2lm_agenda_write', {
      p_id: current.id, p_version: current.version ?? null, p_action: action, p_fields: fields ?? {}
    });
    if (attempt !== generation) return;
    if (error) throw error;
    const saved = Array.isArray(data) ? data[0] : data;
    if (!saved?.id) throw new Error('Le serveur n’a pas confirmé l’enregistrement.');
    entries = [...entries.filter((entry) => entry.id !== saved.id), saved];
    current = saved;
    if (action === 'save') calendarFocusId = saved.start_date ? saved.id : null;
    const returnToPreview = editedFromPreview && isPublishable(saved);
    screen = returnToPreview ? 'preview' : 'detail';
    if (action === 'archive') returnScreen = 'archive';
    if (action === 'restore') returnScreen = 'home';
    report(editedFromPreview && !returnToPreview
      ? 'Activité enregistrée. Pour la publier, choisissez une date ferme et une catégorie publique.'
      : success[action]);
    render(true);
  } catch (error) {
    if (attempt !== generation) return;
    if (error.code === '42501' || ['PGRST301', 'PGRST303'].includes(error.code)) {
      lock('Cette session n’a plus accès à l’agenda. Reconnectez-vous dans Gestion.');
      return;
    }
    const message = error.code === 'PT409' ?
      'Cette version a changé ou un enregistrement précédent a abouti. Rechargez l’agenda pour vérifier.' :
      error.code === '23514' && error.message?.includes('agenda_zurich_time') ?
        'Cette heure locale n’existe pas à Zurich ce jour-là. Vérifiez le changement d’heure.' :
        ['22023', '22P02'].includes(error.code) ? error.message :
          'Enregistrement non confirmé. Vérifiez votre connexion ou les champs, puis réessayez.';
    report(message, true);
    if (formError) formError.textContent = message;
    if (error.code === 'PT409') {
      const reload = document.createElement('button');
      reload.type = 'button';
      reload.textContent = 'Recharger l’agenda';
      reload.addEventListener('click', () => {
        if (!formError || confirm('Recharger les activités et fermer ce formulaire ?')) verifyAccess(true);
      });
      status.append(' ', reload);
    }
  } finally {
    if (attempt === generation) {
      busy = false;
      if (formFields) formFields.disabled = false;
      if (submitter) submitter.disabled = false;
    }
  }
}

navigation.addEventListener('click', (event) => {
  const button = event.target.closest('[data-screen]');
  if (!event.target.closest('button') || !userId || busy) return;
  if (host.querySelector('form[data-dirty]') && !confirm('Quitter ce formulaire sans enregistrer ?')) return;
  if (event.target.closest('[data-refresh]')) {
    verifyAccess(true);
    return;
  }
  if (!button) return;
  if (button.dataset.screen === 'new') {
    returnScreen = ['home', 'calendar', 'archive'].includes(screen) ? screen : returnScreen;
    current = { id: crypto.randomUUID() };
  }
  screen = button.dataset.screen;
  render(true);
});

host.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button || !userId || busy) return;
  if (button.dataset.event && screen !== 'calendar') {
    open(button.dataset.event);
    return;
  }
  const action = button.dataset.action;
  if (!action) return;
  if (action === 'confirm-registration' || action === 'withdraw-registration') {
    manageRegistration(button, action === 'confirm-registration' ? 'confirm' : 'withdraw');
    return;
  }
  if (action === 'refresh-mail') {
    loadMailStatus(current);
    return;
  }
  if (action === 'back') {
    if (host.querySelector('form[data-dirty]') && !confirm('Quitter ce formulaire sans enregistrer ?')) return;
    if (screen === 'preview-edit') screen = 'preview';
    else if (screen === 'edit') screen = 'detail';
    else screen = returnScreen;
  } else if (action === 'show-day') {
    calendarFocusId = current.id;
    screen = 'calendar';
  } else if (action === 'notice' || action === 'cancel-notice') {
    noticeRequestId = crypto.randomUUID();
    screen = action;
  } else if (action === 'duplicate') {
    current = { ...current, id: crypto.randomUUID(), title: current.title.slice(0, 151) + ' (copie)',
      version: null, archived: false, published_at: null, stage: 'idea', registration: 'closed', registration_deadline: null };
    screen = 'new';
  } else if (['edit', 'detail', 'preview', 'preview-edit', 'registrations'].includes(action)) {
    if (host.querySelector('form[data-notice-form][data-dirty]') &&
        !confirm('Quitter ce message sans le mettre en file d’envoi ?')) return;
    screen = action;
  } else {
    if (!confirmations[action] || confirm(confirmations[action])) write(action, null, button);
    return;
  }
  render(true);
});

host.addEventListener('input', (event) => {
  const form = event.target.form;
  if (form) form.setAttribute('data-dirty', '');
});
host.addEventListener('change', (event) => {
  const form = event.target.form;
  if (event.target.name === 'deadline_mode') {
    form.querySelector('[data-fixed]').hidden = event.target.value !== 'fixed';
    form.querySelector('[data-relative]').hidden = event.target.value !== 'relative';
  }
  if (event.target.name === 'registration_destination') {
    const isExternal = event.target.value === 'external';
    form.querySelector('[data-external-signup]').hidden = !isExternal;
    form.elements.registration_url.disabled = !isExternal;
  }
});
host.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (event.target.matches('[data-notice-form]')) {
    const form = event.target;
    const status = form.querySelector('[data-notice-status]');
    const button = form.querySelector('button[type="submit"]');
    const message = new FormData(form).get('message').trim();
    if (!userId || !current || !message || button.disabled) return;
    const cancellation = form.dataset.noticeForm === 'cancel-notice';
    if (!confirm(cancellation ? 'Annuler cette activité et mettre l’avis en file pour les inscrits et préinscrits ?' :
      'Mettre ce message en file d’envoi pour les inscrits et préinscrits ?')) return;
    const attempt = generation;
    button.disabled = true;
    try {
      const { data, error } = await client.rpc(cancellation ? 'l5d2lm_agenda_cancel_and_notify' : 'l5d2lm_agenda_queue_notice', {
        p_request_id: noticeRequestId, p_event_id: current.id, p_message: message,
        ...(cancellation ? { p_version: current.version } : {})
      });
      if (error) throw error;
      if (attempt !== generation) return;
      const count = Number(cancellation ? data.queued_count : data);
      const result = count ? `Message mis en file pour ${count} personne${count === 1 ? '' : 's'}.` :
        'Aucune inscription active pour ce message.';
      if (cancellation) {
        const activity = data.activity;
        entries = entries.map((entry) => entry.id === activity.id ? activity : entry);
        if (form.isConnected) {
          current = activity;
          screen = 'detail';
          report('Activité annulée. ' + result);
          render(true);
        }
        return;
      }
      if (!form.isConnected) return;
      status.textContent = result;
      form.removeAttribute('data-dirty');
      form.querySelector('textarea').readOnly = true;
    } catch (error) {
      if (form.isConnected) status.textContent = error.code === 'PT409'
        ? 'L’activité a changé. Actualise ton agenda avant de réessayer.'
        : 'L’opération n’a pas été confirmée. Réessaie.';
      button.disabled = false;
    }
    return;
  }
  try {
    const fields = readEventForm(event.target);
    write('save', fields, event.submitter);
  } catch (error) {
    event.target.querySelector('[data-form-error]').textContent = error.message;
  }
});

signOut.addEventListener('click', async () => {
  lock('Déconnexion…', false);
  try {
    const { error } = await client.auth.signOut({ scope: 'local' });
    if (error) throw error;
    lock('Vous êtes déconnecté.');
  } catch {
    lock('La déconnexion n’a pas été confirmée. Réessayez depuis Gestion.', false);
    authLink.hidden = false;
  }
});
retry.addEventListener('click', () => verifyAccess(!host.querySelector('form[data-dirty]')));
const updateNetwork = () => { offline.hidden = navigator.onLine; };
window.addEventListener('online', updateNetwork);
window.addEventListener('offline', updateNetwork);
window.addEventListener('pagehide', () => lock('Vérification de la session…', false));
window.addEventListener('pageshow', (event) => {
  if (event.persisted) verifyAccess();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) verifyAccess();
});
updateNetwork();

if (client) {
  client.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT' || (userId && session?.user?.id !== userId)) {
      lock('Vous êtes déconnecté.');
    } else if (userId && session) {
      monitorExpiry(session);
    } else if (event === 'SIGNED_IN' && session) {
      setTimeout(() => verifyAccess(), 0);
    }
  });
  verifyAccess();
} else {
  lock('Impossible de charger le service de connexion. Rechargez la page.', false);
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {
    console.warn('Le service worker de l’agenda n’a pas pu démarrer.');
  });
}
