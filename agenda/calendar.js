import { calendarFile } from './calendar-file.js';

export const categories = {
  'massage-intuitif': ['Massage intuitif', '#bc8379', '50%'],
  'massage-eclair': ['Massage éclair', '#d1ad58', '45% 10%'],
  'massage-aquatique': ['Massage aquatique', '#81a8ba', '50% 50% 50% 5%'],
  'jeu-danse': ['Jeu danse', '#c5a15f', '40% 65% 35% 55%'],
  colo: ['Colo pour adultes', '#81977b', '25%'],
  animation: ['Animation participative', '#a395b3', '30% 50% 25% 50%'],
  espaces: ['Espaces à découvrir', '#779b87', '65% 15%'],
  transmission: ['Transmission', '#b49b7e', '35%'],
  autre: ['Autre activité', '#92969d', '25%'],
  personnel: ['Personnel / indisponible', '#777d82', '15%']
};

export const stages = {
  idea: 'Émergence', planning: 'Construction', confirmed: 'Confirmé',
  finished: 'Terminé', cancelled: 'Annulé'
};

export const registrationLabels = {
  closed: 'Fermées', preopen: 'Préinscriptions', open: 'Ouvertes', full: 'Complet'
};

const activityEnded = (entry) => ['cancelled', 'finished'].includes(entry.stage);
export const signupDeadlinePassed = (entry) => Date.parse(entry.registration_closes_at) <= Date.now();
const full = (entry) => !activityEnded(entry) && !signupDeadlinePassed(entry) &&
  (entry.booking_full || entry.registration === 'full');
const waiting = (entry) => !activityEnded(entry) && !signupDeadlinePassed(entry) && entry.booking_full &&
  entry.waitlist_enabled && entry.registration === 'open' && !entry.registration_url;

function registrationLabel(entry) {
  if (activityEnded(entry)) return '';
  if (signupDeadlinePassed(entry)) return 'Inscriptions fermées';
  if (waiting(entry)) return 'Complet · Liste d’attente';
  if (full(entry)) return 'Complet';
  if (entry.registration === 'open') return 'Inscriptions ouvertes';
  return entry.registration === 'preopen' ? 'Préinscriptions' : 'Inscriptions fermées';
}

const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeText = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => escapes[char]);
const civilDate = (date) => new Date(date + 'T12:00:00Z');
const isoDate = (date) => date.toISOString().slice(0, 10);
const monthFormat = new Intl.DateTimeFormat('fr-CH', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dateFormat = new Intl.DateTimeFormat('fr-CH', { dateStyle: 'long', timeZone: 'UTC' });
const zurichFormat = new Intl.DateTimeFormat('fr-CA', { dateStyle: 'short', timeZone: 'Europe/Zurich' });
const cutoffFormat = new Intl.DateTimeFormat('fr-CH', {
  dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Zurich'
});

export const zurichToday = () => zurichFormat.format(new Date());
export const formatDay = (date) => dateFormat.format(civilDate(date));

export function dateRange(entry) {
  if (!entry.start_date) return 'Date à définir';
  const date = formatDay(entry.start_date);
  const end = entry.end_date && entry.end_date !== entry.start_date ? formatDay(entry.end_date) : '';
  const time = entry.start_time?.slice(0, 5);
  const endTime = entry.end_time?.slice(0, 5);
  const startLabel = date + (time ? ' à ' + time : '');
  if (end) return (entry.date_approximate ? 'Période indicative · ' : '') +
    startLabel + ' au ' + end + (endTime ? ' à ' + endTime : '');
  return (entry.date_approximate ? 'Date indicative · ' : '') +
    startLabel + (endTime ? ' – ' + endTime : '');
}

export function safeUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

export function safePhotoUrl(value) {
  const link = safeUrl(value);
  if (!link || !link.startsWith('https://')) return '';
  const { pathname } = new URL(link);
  const protectedStoragePath = /\/storage\/v1\/(?:object|render\/image)\/(?:sign|authenticated)\//i;
  const privateBucket = /\/l5d2lm-(?:private-originals|admin-thumbnails)(?:\/|$)/i;
  return protectedStoragePath.test(pathname) || privateBucket.test(pathname) ? '' : link;
}

export function byDate(a, b) {
  return (a.start_date ?? '9999-12-31').localeCompare(b.start_date ?? '9999-12-31') ||
    (a.start_time ?? '').localeCompare(b.start_time ?? '') ||
    a.title.localeCompare(b.title, 'fr');
}

function mark(entry) {
  const [, color, shape] = categories[entry.category] || categories.autre;
  const stage = Object.hasOwn(stages, entry.stage) ? entry.stage : 'confirmed';
  const border = full(entry) ? ' agenda-mark-full' : '';
  return `<span aria-hidden="true" class="agenda-mark agenda-mark-${stage}${border}"
    style="--category-color:${color};--category-shape:${shape}"></span>`;
}

export function eventRow(entry, isPrivate, link = '') {
  const category = categories[entry.category]?.[0] ?? categories.autre[0];
  const status = [
    category, stages[entry.stage],
    isPrivate ? (full(entry) ? 'Complet' : '') : registrationLabel(entry),
    isPrivate ? (entry.published_at ? 'Publié' : 'Privé') : ''
  ].filter(Boolean).join(' · ');
  const content = `${mark(entry)}<span><strong>${escapeText(entry.title)}</strong>
    <small class="agenda-event-date">${escapeText(dateRange(entry))}${entry.place ? ' · ' + escapeText(entry.place) : ''}</small>
    <small>${escapeText(status)}</small></span>`;
  if (link) return `<a class="agenda-event" href="${escapeText(link)}">${content}</a>`;
  return `<button class="agenda-event" type="button" data-event="${escapeText(entry.id)}">${content}</button>`;
}

export function eventDetails(entry, contactUrl, registrationView, publicEventUrl) {
  const info = entry.stage !== 'cancelled' && safeUrl(entry.info_url);
  const registrationOpen = !activityEnded(entry) && !signupDeadlinePassed(entry) && ['open', 'preopen'].includes(entry.registration);
  const canRegister = registrationOpen &&
    (!full(entry) || waiting(entry));
  const signup = canRegister && safeUrl(entry.registration_url);
  const inlineSignup = canRegister && !signup && registrationView;
  const signupLabel = waiting(entry) ? 'Rejoindre la liste d’attente' :
    entry.registration === 'preopen' ? 'Se préinscrire' : 'S’inscrire';
  const category = categories[entry.category]?.[0] ?? categories.autre[0];
  const contact = !signup && !inlineSignup && !['cancelled', 'finished'].includes(entry.stage);
  const photo = safePhotoUrl(entry.photo_url);
  const calendar = registrationView === 'public' ? calendarFile(entry, publicEventUrl) : '';
  return `<article class="agenda-panel">
    <p class="agenda-toolbar">${mark(entry)} <span>${escapeText(category)}</span></p>
    <h2 tabindex="-1">${escapeText(entry.title)}</h2>
    <p><strong>${escapeText(stages[entry.stage])}</strong>
      ${registrationLabel(entry) ? ' · ' + registrationLabel(entry) : ''}</p>
    ${registrationOpen && entry.registration_closes_at ?
      `<p class="agenda-hint">Inscriptions jusqu’au ${escapeText(cutoffFormat.format(new Date(entry.registration_closes_at)))}.</p>` : ''}
    <p>${escapeText(dateRange(entry))}${entry.place ? ' · ' + escapeText(entry.place) : ''}</p>
    ${entry.address ? `<p class="agenda-text">${escapeText(entry.address)}</p>` : ''}
    ${photo ? `<img class="agenda-photo" src="${escapeText(photo)}" alt="${escapeText(entry.photo_alt)}"
      loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ''}
    ${entry.description ? `<p class="agenda-text">${escapeText(entry.description)}</p>` : ''}
    ${entry.practical_info ? `<h3>Infos pratiques</h3><p class="agenda-text">${escapeText(entry.practical_info)}</p>` : ''}
    ${entry.price ? `<p>${escapeText(entry.price)}</p>` : ''}
    <div class="agenda-toolbar">
      ${signup ? `<a class="btn btn-primary" href="${escapeText(signup)}" rel="noreferrer">${signupLabel}</a>` : ''}
      ${info ? `<a class="btn" href="${escapeText(info)}" rel="noreferrer">Informations pratiques</a>` : ''}
      ${contact ? `<a class="btn" href="${contactUrl}">Contact</a>` : ''}
      ${calendar ? `<a class="btn" download="activite-l5d2lm.ics"
        href="data:text/calendar;charset=utf-8,${encodeURIComponent(calendar)}">Ajouter à mon agenda</a>` : ''}
    </div>
    ${inlineSignup === 'public' ? `<details class="agenda-signup">
      <summary>${signupLabel}</summary>
      <form class="agenda-form" data-registration-form="${escapeText(entry.id)}"
        data-preregistration="${entry.registration === 'preopen'}" data-limited="${Boolean(entry.capacity)}">
        <fieldset>
          <div class="agenda-field"><label for="registration-name">Nom et prénom</label>
            <input id="registration-name" name="name" autocomplete="name" required maxlength="120"></div>
          <div class="agenda-field"><label for="registration-email">Adresse e-mail</label>
            <input id="registration-email" name="email" type="email" autocomplete="email" required maxlength="254"></div>
          <p class="agenda-hint">Ces coordonnées servent à l’organisation de cette activité.</p>
          <button type="submit" class="btn-primary">Confirmer</button>
        </fieldset>
        <p data-registration-feedback role="status"></p>
      </form>
    </details>` : inlineSignup === 'preview' ? `<p><strong>${signupLabel}</strong> · Formulaire sur la fiche publique</p>` : ''}
  </article>`;
}

const overlaps = (entry, first, last = first) => entry.start_date &&
  entry.start_date <= last && (entry.end_date || entry.start_date) >= first;

export function createCalendar(host, { isPrivate = false, eventLink, onSelect } = {}) {
  const choices = Object.keys(categories).filter((key) => isPrivate || key !== 'personnel');
  const filter = new Set(choices);
  let month = zurichToday().slice(0, 7) + '-01';
  let selected = '';
  let view = 'month';
  let filtersOpen = false;
  let legendOpen = false;
  let all = [];

  function render(focusSelector) {
    const listed = all.filter((entry) => filter.has(entry.category)).sort(byDate);
    const start = civilDate(month);
    const last = civilDate(month);
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    const offset = (start.getUTCDay() + 6) % 7;
    const dayCells = [];
    if (view === 'month') {
      for (let day = 1; day <= last.getUTCDate(); day += 1) {
        const date = month.slice(0, 8) + String(day).padStart(2, '0');
        const entries = listed.filter((entry) => overlaps(entry, date));
        const count = entries.length;
        const continuing = entries.some((entry) => (entry.end_date || entry.start_date) > entry.start_date);
        dayCells.push(`<button class="agenda-day${continuing ? ' agenda-continues' : ''}" type="button"
          data-day="${date}" aria-pressed="${selected === date}"
          ${date === zurichToday() ? 'aria-current="date"' : ''}
          aria-label="${formatDay(date)}, ${count} ${count === 1 ? 'activité' : 'activités'}">
          <span>${day}</span><span class="agenda-marks">${entries.slice(0, 3).map(mark).join('')}
          ${count > 3 ? `<small>+${count - 3}</small>` : ''}</span></button>`);
      }
    }
    const today = zurichToday();
    const upcoming = !isPrivate && !selected && view === 'list' && month === today.slice(0, 7) + '-01';
    const first = upcoming ? today : month;
    const inRange = listed.filter((entry) => selected ?
      overlaps(entry, selected) : overlaps(entry, first, isoDate(last)));
    const undated = isPrivate && !selected ? listed.filter((entry) => !entry.start_date) : [];
    const rows = (items) => items.map((entry) => eventRow(entry, isPrivate, eventLink?.(entry.id))).join('');

    const disclosures = `<section class="agenda-panel" aria-label="Catégories et légende">
      <details data-agenda-filters ${filtersOpen ? 'open' : ''}>
        <summary>Catégories${filter.size === choices.length ? '' : ` (${filter.size}/${choices.length})`}</summary>
        <div class="agenda-toolbar agenda-filters">
          ${choices.map((key) => `<button type="button" data-category="${key}" aria-pressed="${filter.has(key)}">
            ${mark({ category: key })} ${categories[key][0]}</button>`).join('')}
          <button type="button" data-all>Toutes les catégories</button>
        </div>
      </details>
      <details class="agenda-legend" ${legendOpen ? 'open' : ''}>
        <summary>Légende des symboles</summary>
        <p><strong>Formes et couleurs</strong></p>
        <ul class="agenda-legend-key">
          ${choices.map((key) => `<li>${mark({ category: key })} ${categories[key][0]}</li>`).join('')}
        </ul>
        <p><strong>Avancement et inscriptions</strong></p>
        <ul class="agenda-legend-key">
          ${Object.entries(stages).map(([stage, label]) => `<li>${mark({ category: 'autre', stage })} ${label}</li>`).join('')}
          <li>${mark({ category: 'autre', stage: 'confirmed', registration: 'full' })} Complet</li>
        </ul>
      </details>
    </section>`;

    host.innerHTML = `<section class="agenda-panel" aria-label="Calendrier">
      <div class="agenda-toolbar agenda-month">
        <button type="button" data-month="-1" aria-label="Mois précédent">‹</button>
        <strong aria-live="polite">${monthFormat.format(start)}</strong>
        <button type="button" data-month="1" aria-label="Mois suivant">›</button>
      </div>
      <div class="agenda-toolbar">
        <button type="button" data-now>Ce mois-ci</button>
        <button type="button" data-view="month" aria-pressed="${view === 'month'}">Mois</button>
        <button type="button" data-view="list" aria-pressed="${view === 'list'}">Liste</button>
      </div>
      ${view === 'month' ? `<div class="agenda-grid">
        ${['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'].map((day) => `<span class="agenda-weekday">${day}</span>`).join('')}
        ${'<span aria-hidden="true"></span>'.repeat(offset)}${dayCells.join('')}
      </div>` : ''}
    </section>
    ${isPrivate ? '' : disclosures}
    <section>
      <div class="agenda-toolbar"><h2>${selected ? formatDay(selected) : upcoming ? 'Prochaines activités' : 'Activités du mois'}</h2>
        ${selected ? '<button type="button" data-clear>Tout le mois</button>' : ''}</div>
      ${inRange.length ? rows(inRange) : '<p>Aucune activité pour cette période.</p>'}
    </section>
    ${undated.length ? `<section><h2>Dates à définir</h2>${rows(undated)}</section>` : ''}
    ${isPrivate ? disclosures : ''}`;

    host.querySelector('[data-agenda-filters]').addEventListener('toggle', (event) => {
      filtersOpen = event.target.open;
    });
    host.querySelector('.agenda-legend').addEventListener('toggle', (event) => {
      legendOpen = event.target.open;
    });
    if (focusSelector) host.querySelector(focusSelector)?.focus();
  }

  host.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-event')) {
      onSelect?.(button.dataset.event);
      return;
    }
    if (button.hasAttribute('data-month')) {
      const date = civilDate(month);
      date.setUTCMonth(date.getUTCMonth() + Number(button.dataset.month));
      if (date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) return;
      month = isoDate(date);
      selected = '';
      render(`[data-month="${button.dataset.month}"]`);
    } else if (button.hasAttribute('data-now')) {
      month = zurichToday().slice(0, 7) + '-01';
      selected = '';
      render('[data-now]');
    } else if (button.hasAttribute('data-view')) {
      view = button.dataset.view;
      selected = '';
      render(`[data-view="${view}"]`);
    } else if (button.hasAttribute('data-day')) {
      selected = selected === button.dataset.day ? '' : button.dataset.day;
      render(`[data-day="${button.dataset.day}"]`);
    } else if (button.hasAttribute('data-clear')) {
      selected = '';
      render('[data-now]');
    } else if (button.hasAttribute('data-category')) {
      const key = button.dataset.category;
      if (filter.has(key)) filter.delete(key);
      else filter.add(key);
      filtersOpen = true;
      render(`[data-category="${key}"]`);
    } else if (button.hasAttribute('data-all')) {
      choices.forEach((key) => filter.add(key));
      filtersOpen = true;
      render('[data-all]');
    }
  });

  return (entries, highlightedEntry) => {
    all = entries;
    if (highlightedEntry?.start_date) {
      selected = highlightedEntry.start_date;
      month = selected.slice(0, 7) + '-01';
      view = 'month';
      filter.add(highlightedEntry.category);
    }
    render(highlightedEntry?.start_date ? `[data-day="${selected}"]` : undefined);
  };
}
