import { timingSafeEqual } from 'node:crypto';

type MailJob = {
  registration_id: string;
  lease: string;
  event_title: string;
  kind: 'registration' | 'preregistration' | 'waitlist';
  owner_id: string;
  recipient: string;
};

type AttendeeJob = {
  message_id: string;
  lease: string;
  event_id: string;
  recipient: string;
  subject: string;
  body: string;
  cancel_token: string;
};

const json = (body: object, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

Deno.serve(async (request) => {
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const scheduleToken = Deno.env.get('L5D2LM_AGENDA_MAIL_TOKEN');
  const actual = request.headers.get('Authorization') ?? '';
  const tokenEncoder = new TextEncoder();
  const expectedBytes = tokenEncoder.encode('Bearer ' + scheduleToken);
  const actualBytes = tokenEncoder.encode(actual);
  if (!scheduleToken || actualBytes.length !== expectedBytes.length || !timingSafeEqual(expectedBytes, actualBytes)) {
    return json({ error: 'unauthorized' }, 401);
  }

  const projectUrl = Deno.env.get('SUPABASE_URL');
  const projectSecrets = Deno.env.get('SUPABASE_SECRET_KEYS');
  const serviceKey: string | undefined = (projectSecrets && JSON.parse(projectSecrets).default) ||
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const resendKey = Deno.env.get('L5D2LM_AGENDA_RESEND_KEY');
  const sender = Deno.env.get('L5D2LM_AGENDA_MAIL_FROM');
  const agendaUrl = Deno.env.get('L5D2LM_AGENDA_ADMIN_URL');
  const notificationOwner = Deno.env.get('L5D2LM_AGENDA_MAIL_OWNER_ID');
  const notificationAddress = Deno.env.get('L5D2LM_AGENDA_MAIL_TO');
  if (!projectUrl || !serviceKey || !resendKey || !sender || !agendaUrl ||
      Boolean(notificationOwner) !== Boolean(notificationAddress)) {
    return json({ error: 'missing_configuration' }, 503);
  }

  const rpc = (name: string, args: object = {}) => fetch(projectUrl + '/rest/v1/rpc/' + name, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      ...(!serviceKey.startsWith('sb_secret_') ? { Authorization: 'Bearer ' + serviceKey } : {}),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(8_000),
  });

  async function claim<T>(name: string): Promise<T[] | null> {
    try {
      const response = await rpc(name);
      return response.ok ? await response.json() : null;
    } catch {
      return null;
    }
  }

  const [organizerJobs, attendeeJobs] = await Promise.all([
    claim<MailJob>('l5d2lm_agenda_claim_registration_mail'),
    claim<AttendeeJob>('l5d2lm_agenda_claim_attendee_mail')
  ]);
  if (!organizerJobs && !attendeeJobs) return json({ error: 'queue_unavailable' }, 502);

  async function deliver(id: string, lease: string, key: string, recipient: string,
    subject: string, text: string, attendee: boolean) {
    let accepted = false;
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + resendKey,
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
        },
        body: JSON.stringify({ from: sender, to: [recipient], subject, text }),
        signal: AbortSignal.timeout(8_000),
      });
      accepted = response.ok;
    } catch {
      // Une réponse perdue reste dédoublonnée par le prestataire au prochain essai.
    }

    const args = { p_id: id, p_lease: lease };
    try {
      if (!accepted) {
        await rpc('l5d2lm_agenda_mail_failed', { ...args, p_attendee: attendee });
        return false;
      }
      const ack = attendee ? 'l5d2lm_agenda_finish_attendee_mail' : 'l5d2lm_agenda_finish_registration_mail';
      return (await rpc(ack, args)).ok;
    } catch { return false; }
  }

  let delivered = 0;
  let retry = Number(!organizerJobs) + Number(!attendeeJobs);
  for (const job of organizerJobs ?? []) {
    const kind = job.kind === 'waitlist' ? 'demande en liste d’attente' :
      job.kind === 'preregistration' ? 'préinscription' : 'inscription';
    const recipient = job.owner_id === notificationOwner && notificationAddress ? notificationAddress : job.recipient;
    const sent = await deliver(job.registration_id, job.lease, 'l5d2lm/agenda/' + job.registration_id, recipient,
      `L5D2LM · Nouvelle ${kind}`,
      `Une nouvelle ${kind} a été enregistrée pour « ${job.event_title} ».\n\nRetrouve les inscriptions dans Mon agenda.\n${agendaUrl}`,
      false);
    if (sent) delivered += 1;
    else retry += 1;
  }
  for (const job of attendeeJobs ?? []) {
    try {
      const pending = await rpc('l5d2lm_agenda_attendee_mail_pending', { p_id: job.message_id, p_lease: job.lease });
      if (!pending.ok) throw new Error('État du message indisponible.');
      if (await pending.json() !== true) continue;
    } catch {
      retry += 1;
      continue;
    }
    const activityUrl = new URL('../../l5d2lm-agenda.html', agendaUrl);
    activityUrl.searchParams.set('activite', job.event_id);
    const cancelUrl = new URL(activityUrl);
    cancelUrl.hash = new URLSearchParams({ desistement: job.cancel_token }).toString();
    const text = `${job.body}\n\nFiche de l’activité\n${activityUrl}\n\nSe désister\n${cancelUrl}`;
    const sent = await deliver(job.message_id, job.lease, 'l5d2lm/agenda/participant/' + job.message_id,
      job.recipient, 'L5D2LM · ' + job.subject, text, true);
    if (sent) delivered += 1;
    else retry += 1;
  }
  return json({ delivered, retry }, retry ? 502 : 200);
});
