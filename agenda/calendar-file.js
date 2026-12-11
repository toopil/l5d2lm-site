const dayMs = 24 * 60 * 60 * 1000;
const zurichOffset = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Zurich', timeZoneName: 'longOffset'
});
const encoder = new TextEncoder();

function civilDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '') || value.startsWith('0000')) return null;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

function calendarStamp(date, dateOnly = false) {
  if (!date || date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) return '';
  const iso = date.toISOString();
  return (dateOnly ? iso.slice(0, 10) : iso.replace(/\.\d{3}Z$/, 'Z')).replace(/[-:]/g, '');
}

function offsetAt(time) {
  const offset = zurichOffset.formatToParts(time).find((part) => part.type === 'timeZoneName').value;
  const [, sign, hours, minutes, seconds = '0'] = offset.match(/^GMT([+-])(\d\d):(\d\d)(?::(\d\d))?$/) ?? [];
  return sign ? (sign === '-' ? -1 : 1) * (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000 : 0;
}

function zurichTime(date, time) {
  const local = Date.parse(date + 'T' + time.slice(0, 8) + 'Z');
  if (!Number.isFinite(local)) return null;
  // Match the wall time on either side of a clock change. Zurich's repeated
  // autumn hour uses the later instant, as PostgreSQL does.
  const candidates = [-dayMs, dayMs].map((delta) => local - offsetAt(local + delta))
    .filter((instant) => instant + offsetAt(instant) === local);
  return candidates.length ? new Date(Math.max(...candidates)) : null;
}

const escapeCalendarText = (value) => String(value ?? '')
  .replace(/[\x00-\x09\x0b\x0c\x0e-\x1f\x7f]/g, '')
  .replace(/\\/g, '\\\\')
  .replace(/\r\n|[\r\n]/g, '\\n')
  .replace(/[,;]/g, '\\$&');

function foldCalendarLine(line) {
  let bytes = 0;
  let folded = '';
  for (const character of line) {
    const length = encoder.encode(character).length;
    if (bytes + length > 75) {
      folded += '\r\n ';
      bytes = 1;
    }
    folded += character;
    bytes += length;
  }
  return folded;
}

export function calendarFile(entry, url = '', now = new Date()) {
  if (entry.date_approximate || ['cancelled', 'finished'].includes(entry.stage)) return '';
  const start = civilDate(entry.start_date);
  const lastDay = entry.end_date || entry.start_date;
  const last = civilDate(lastDay);
  if (!start || !last || last < start) return '';
  const nextDay = new Date(last.getTime() + dayMs);
  const allDay = !entry.start_time;
  const startStamp = calendarStamp(allDay ? start : zurichTime(entry.start_date, entry.start_time), allDay);
  if (!startStamp) return '';

  let endStamp = '';
  if (allDay) endStamp = calendarStamp(nextDay, true);
  else if (entry.end_time) endStamp = calendarStamp(zurichTime(lastDay, entry.end_time));
  else if (lastDay !== entry.start_date) {
    endStamp = calendarStamp(zurichTime(nextDay.toISOString().slice(0, 10), '00:00:00'));
  }
  if ((entry.end_time || lastDay !== entry.start_date) && !endStamp) return '';
  if (endStamp && endStamp <= startStamp) return '';

  const dateType = allDay ? ';VALUE=DATE' : '';
  const place = [entry.place, entry.address].filter(Boolean).join(' · ');
  const description = [entry.description, entry.practical_info].filter(Boolean).join('\n\n');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Les 5 doigts de la main//Agenda L5D2LM//FR',
    'BEGIN:VEVENT',
    'UID:' + escapeCalendarText(entry.id) + '@toopil.github.io',
    'DTSTAMP:' + calendarStamp(now),
    `DTSTART${dateType}:${startStamp}`,
    ...(endStamp ? [`DTEND${dateType}:${endStamp}`] : []),
    'SUMMARY:' + escapeCalendarText(entry.title),
    'STATUS:' + (entry.stage === 'confirmed' ? 'CONFIRMED' : 'TENTATIVE'),
    ...(place ? ['LOCATION:' + escapeCalendarText(place)] : []),
    ...(description ? ['DESCRIPTION:' + escapeCalendarText(description)] : []),
    ...(/^https?:\/\/[^\s]+$/.test(url) ? ['URL:' + url] : []),
    'END:VEVENT',
    'END:VCALENDAR',
    ''
  ];
  return lines.map(foldCalendarLine).join('\r\n');
}
