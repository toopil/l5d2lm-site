import { createCalendar, eventDetails } from './calendar.js';
import { bindRegistrationForm } from './registration.js';

const root = document.querySelector('[data-agenda-public]');
const status = document.querySelector('[data-agenda-status]');
const calendarHost = document.createElement('div');
const detailHost = document.createElement('div');
root.append(calendarHost, detailHost);

const detailLink = (id) => '?activite=' + encodeURIComponent(id);
const showCalendar = createCalendar(calendarHost, { eventLink: detailLink });
const { url, publishableKey } = window.l5d2lmSupabaseConfig ?? {};
const fields = 'id,title,category,stage,registration,start_date,end_date,start_time,end_time,place,address,photo_url,photo_alt,description,price,info_url,registration_url';
let entries = [];
let request;
let renderedDetail;

bindRegistrationForm(detailHost, async (fields) => {
  const endpoint = new URL('/rest/v1/rpc/l5d2lm_agenda_register', url);
  const response = await fetch(endpoint, {
    method: 'POST', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(15_000),
    headers: { apikey: publishableKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(fields)
  });
  if (!response.ok) throw await response.json();
  if (await response.json() !== true) throw new Error('Inscription non confirmée.');
});

function render(focus = false) {
  const id = new URL(location.href).searchParams.get('activite');
  const entry = entries.find((item) => item.id === id);
  detailHost.hidden = !id;
  calendarHost.hidden = Boolean(id);
  if (id) {
    const detailKey = JSON.stringify([id, entry]);
    if (renderedDetail !== detailKey) {
      renderedDetail = detailKey;
      detailHost.innerHTML = '<p><a href="l5d2lm-agenda.html">Revenir à l’agenda</a></p>' +
        (entry ? eventDetails(entry, 'l5d2lm-contact.html', 'public', new URL(detailLink(entry.id), location.href).href) :
          '<h2 tabindex="-1">Activité indisponible</h2><p>Cette activité est introuvable ou a été retirée de l’agenda.</p>');
    }
    if (focus) detailHost.querySelector('h2').focus();
  } else {
    renderedDetail = null;
    detailHost.replaceChildren();
    showCalendar(entries);
  }
}

async function refresh(focus = false) {
  request?.abort();
  const controller = new AbortController();
  request = controller;
  try {
    const results = [];
    let lastId;
    for (;;) {
      const endpoint = new URL('/rest/v1/l5d2lm_agenda_public', url);
      endpoint.search = new URLSearchParams({ select: fields, order: 'id.asc', limit: '100' });
      if (lastId) endpoint.searchParams.set('id', 'gt.' + lastId);
      const response = await fetch(endpoint, {
        credentials: 'omit', cache: 'no-store', signal: controller.signal,
        headers: { apikey: publishableKey }
      });
      if (!response.ok) throw new Error('Agenda indisponible');
      const page = await response.json();
      if (!page.length) break;
      results.push(...page);
      lastId = page.at(-1).id;
    }
    if (request !== controller) return;
    const unchanged = JSON.stringify(entries) === JSON.stringify(results) && status.hidden;
    entries = results;
    status.hidden = true;
    if (!unchanged || focus) render(focus);
  } catch (error) {
    if (request !== controller || error.name === 'AbortError') return;
    entries = [];
    renderedDetail = null;
    calendarHost.hidden = true;
    detailHost.hidden = true;
    status.hidden = false;
    status.textContent = 'L’agenda est momentanément indisponible.';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = 'Réessayer';
    retry.addEventListener('click', () => refresh());
    status.append(' ', retry);
  }
}

root.addEventListener('click', (event) => {
  const link = event.target.closest('a');
  if (!link || link.origin !== location.origin || link.pathname !== location.pathname ||
      event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
  event.preventDefault();
  history.pushState(null, '', link.href);
  render(true);
  refresh();
});
window.addEventListener('popstate', () => {
  render(true);
  refresh();
});
window.addEventListener('pageshow', (event) => {
  if (event.persisted) refresh();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refresh();
});
setInterval(() => {
  if (!document.hidden) refresh();
}, 60_000);

refresh();
