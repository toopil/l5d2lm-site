import assert from 'node:assert/strict';
import test from 'node:test';
import { calendarFile } from '../agenda/calendar-file.js';

const entry = { id: 'test-activity', title: 'Jeu danse', stage: 'confirmed', start_date: '2026-12-18' };
const now = new Date('2026-12-11T12:00:00Z');

test('exports all-day dates with an exclusive end', () => {
  const exported = calendarFile({ ...entry, end_date: '2026-12-20' }, '', now);
  assert.match(exported, /DTSTART;VALUE=DATE:20261218\r\nDTEND;VALUE=DATE:20261221/);
  assert.match(exported, /UID:test-activity@toopil\.github\.io\r\nDTSTAMP:20261211T120000Z/);
  assert.match(calendarFile(entry), /DTEND;VALUE=DATE:20261219/);
});

test('converts Zurich winter and summer hours to UTC', () => {
  const winter = calendarFile({ ...entry, start_time: '18:30:00', end_time: '20:00:00' });
  assert.match(winter, /DTSTART:20261218T173000Z\r\nDTEND:20261218T190000Z/);

  const summer = calendarFile({ ...entry, start_date: '2027-07-18', start_time: '18:30' });
  assert.match(summer, /DTSTART:20270718T163000Z/);
  assert.doesNotMatch(summer, /DTEND/);
});

test('honors Zurich clock changes and inclusive last dates', () => {
  assert.equal(calendarFile({ ...entry, start_date: '2027-03-28', start_time: '02:30' }), '');
  assert.match(calendarFile({ ...entry, start_date: '2027-10-31', start_time: '02:30' }),
    /DTSTART:20271031T013000Z/);
  assert.match(calendarFile({ ...entry, start_date: '2027-03-27', start_time: '22:00', end_date: '2027-03-28' }),
    /DTSTART:20270327T210000Z\r\nDTEND:20270328T220000Z/);
  assert.equal(calendarFile({ ...entry, start_date: '2027-03-28', start_time: '01:30', end_time: '02:30' }), '');
});

test('escapes and folds public fields without including private data', () => {
  const exported = calendarFile({
    ...entry,
    title: 'Jeu, danse; mouvement',
    description: 'Première ligne\\avec un retour\n' + 'É'.repeat(65),
    place: 'Salle de démonstration',
    address: '18, rue Fictive',
    private_notes: 'Note privée fictive',
    registrations: [{ email: 'personne@example.test' }]
  }, 'https://example.test/agenda?activite=test');
  for (const line of exported.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75);
  const unfolded = exported.replace(/\r\n /g, '');
  assert.ok(unfolded.includes('SUMMARY:Jeu\\, danse\\; mouvement'));
  assert.ok(unfolded.includes('DESCRIPTION:Première ligne\\\\avec un retour\\n' + 'É'.repeat(65)));
  assert.ok(unfolded.includes('LOCATION:Salle de démonstration · 18\\, rue Fictive'));
  assert.match(unfolded, /URL:https:\/\/example\.test\/agenda\?activite=test/);
  assert.doesNotMatch(exported, /Note privée|personne@example\.test/);
});

test('omits entries without a usable date or with a cancelled or finished status', () => {
  assert.equal(calendarFile({ ...entry, start_date: '' }), '');
  assert.equal(calendarFile({ ...entry, date_approximate: true }), '');
  assert.equal(calendarFile({ ...entry, stage: 'cancelled' }), '');
  assert.equal(calendarFile({ ...entry, stage: 'finished' }), '');
});
