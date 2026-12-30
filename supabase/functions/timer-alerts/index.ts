// Sends the notification for each cooking timer that has just ended.
// Called by the database when a timer is about to end: see timer_alerts.sql,
// which also explains how to set this up. Deploy with JWT verification off.
import postgres from "npm:postgres@3.4.7";
import webpush from "npm:web-push@3.6.7";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, {
  max: 3,
  idle_timeout: 10,
  prepare: false,
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Alert = {
  endpoint: string;
  p256dh: string;
  auth: string;
  timer: string;
  title: string;
  body: string;
  url: string;
};

async function send(alert: Alert, keys: { publicKey: string; privateKey: string }) {
  const origin = new URL(alert.url).origin;
  // Declarative Web Push: iOS 18.4+ shows this by itself, without waking the
  // app's service worker. Everything else hands it to the worker (sw.js).
  const payload = JSON.stringify({
    web_push: 8030,
    notification: {
      title: alert.title,
      body: alert.body,
      navigate: alert.url,
      tag: alert.timer,
      icon: `${origin}/icon-192.png`,
    },
  });
  const request = webpush.generateRequestDetails(
    { endpoint: alert.endpoint, keys: { p256dh: alert.p256dh, auth: alert.auth } },
    payload,
    {
      TTL: 3600, // a phone with no signal still hears about it within the hour
      urgency: "high",
      vapidDetails: { subject: origin, ...keys },
    },
  );
  const headers = { ...request.headers } as Record<string, string>;
  delete headers["Content-Length"]; // fetch sets its own
  for (let attempt = 1; ; attempt++) {
    let problem: string;
    try {
      const res = await fetch(request.endpoint, {
        method: "POST",
        headers,
        body: new Uint8Array(request.body!),
        redirect: "manual",
        signal: AbortSignal.timeout(4000),
      });
      const text = await res.text();
      if (res.ok) return;
      problem = `${res.status} ${text.slice(0, 200)}`;
      // Our mistake, or alerts were turned off there: trying again won't help.
      if (res.status < 500 && res.status !== 429) attempt = 3;
    } catch (e) {
      problem = String(e);
    }
    if (attempt >= 3) {
      console.error(`Alert not sent to ${new URL(alert.endpoint).host}: ${problem}`);
      return;
    }
    await sleep(1000);
  }
}

Deno.serve(async (req) => {
  let [config] = await sql`select * from push_config`;
  if (!config || req.headers.get("x-function-key") !== config.function_key)
    return new Response("Not allowed", { status: 401 });

  if (!config.vapid_public) {
    const { publicKey, privateKey } = webpush.generateVAPIDKeys();
    await sql`update push_config set vapid_public = ${publicKey},
      vapid_private = ${privateKey} where vapid_public is null`;
    [config] = await sql`select * from push_config`;
  }
  const keys = { publicKey: config.vapid_public, privateKey: config.vapid_private };

  const due = await sql`
    select id, fire_at::text as fire_at,
           extract(epoch from fire_at - clock_timestamp())::float8 * 1000 as wait
      from timer_alerts
     where fire_at < now() + interval '8 seconds'`;
  await Promise.all(
    due.map(async ({ id, fire_at, wait }) => {
      if (wait > 0) await sleep(wait);
      // Taking the row is what claims it: if the timer was paused, extended or
      // cancelled meanwhile, or another call got here first, there's no match.
      const [alert] = await sql<Alert[]>`
        delete from timer_alerts
         where id = ${id} and fire_at = ${fire_at}::text::timestamptz
        returning endpoint, p256dh, auth, timer, title, body, url`;
      // One bad alert mustn't stop the others.
      if (alert) await send(alert, keys).catch((e) => console.error(String(e)));
    }),
  );
  return new Response("ok");
});
