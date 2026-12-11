import { timingSafeEqual } from 'node:crypto';

type MailJob = {
  registration_id: string;
  lease: string;
  event_title: string;
  kind: 'registration' | 'preregistration';
  owner_id: string;
  recipient: string;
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

  let jobs: MailJob[];
  try {
    const response = await rpc('l5d2lm_agenda_claim_registration_mail');
    if (!response.ok) return json({ error: 'queue_unavailable' }, 502);
    jobs = await response.json();
  } catch {
    return json({ error: 'queue_unavailable' }, 502);
  }

  let delivered = 0;
  let retry = 0;
  for (const job of jobs) {
    try {
      const kind = job.kind === 'preregistration' ? 'préinscription' : 'inscription';
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + resendKey,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'l5d2lm/agenda/' + job.registration_id,
        },
        body: JSON.stringify({
          from: sender,
          to: [job.owner_id === notificationOwner && notificationAddress ? notificationAddress : job.recipient],
          subject: `L5D2LM · Nouvelle ${kind}`,
          text: `Une nouvelle ${kind} a été enregistrée pour « ${job.event_title} ».\n\nRetrouve les inscriptions et le nombre de personnes dans Mon agenda.\n${agendaUrl}`,
        }),
        signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) {
        retry += 1;
        continue;
      }

      const finished = await rpc('l5d2lm_agenda_finish_registration_mail', {
        p_id: job.registration_id,
        p_lease: job.lease,
      });
      if (finished.ok) delivered += 1;
      else retry += 1;
    } catch {
      retry += 1;
    }
  }

  return json({ delivered, retry }, retry ? 502 : 200);
});
