// Public key discovery and private INSERT webhook. Never accept a recipient or message from the caller.
import webpush from 'npm:web-push@3.6.7';
import { timingSafeEqual } from 'node:crypto';

const env = (key: string) => Deno.env.get(key) || '';
const publicKey = env('VAPID_PUBLIC_KEY');
const privateKey = env('VAPID_PRIVATE_KEY');
const subject = env('VAPID_SUBJECT');
const hook = env('CHAT_HOOK_SECRET');
const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');

async function rpc(name: string, args: Record<string, string>) {
  const r = await fetch(env('SUPABASE_URL') + '/rest/v1/rpc/' + name, {
    method: 'POST',
    redirect: 'error',
    body: JSON.stringify(args),
    headers: {
      apikey: serviceKey,
      Authorization: 'Bearer ' + serviceKey,
      'Content-Type': 'application/json',
    },
  });
  if (!r.ok) throw new Error('RPC failed');
  return r.status === 204 ? null : r.json();
}

type Device = { device_id: string; endpoint: string; p256dh: string; auth_key: string };

async function notify(device: Device) {
  const { endpoint, p256dh, auth_key: auth } = device;
  const url = new URL(endpoint);
  if (
    url.protocol !== 'https:' || url.port || url.username || url.password ||
    !/^(fcm\.googleapis\.com|web\.push\.apple\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)$/
      .test(url.hostname)
  ) {
    throw new Error('Unknown provider');
  }
  const options = webpush.generateRequestDetails({ endpoint, keys: { p256dh, auth } }, 'chat', {
    TTL: 120,
    vapidDetails: { subject, publicKey, privateKey },
  });
  const result = await fetch(endpoint, {
    method: 'POST',
    redirect: 'error',
    headers: options.headers,
    body: options.body,
    signal: AbortSignal.timeout(6000),
  });
  await result.body?.cancel();
  if (result.status === 404 || result.status === 410) {
    return rpc('drop_chat_device', { p_id: device.device_id });
  }
  if (!result.ok) throw new Error('Push declined');
}

Deno.serve(async (req) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
  if (!publicKey || !privateKey || !subject || hook.length < 32 || !serviceKey) {
    return new Response('Not configured', { status: 503, headers: cors });
  }
  if (req.method === 'GET') return Response.json({ publicKey }, { headers: cors });
  const bytes = new TextEncoder();
  const supplied = bytes.encode(req.headers.get('x-chat-secret') || '');
  const expected = bytes.encode(hook);
  if (
    req.method !== 'POST' || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)
  ) {
    return new Response(null, { status: 403 });
  }
  try {
    const event = await req.json();
    if (
      event.type !== 'INSERT' || event.schema !== 'public' || event.table !== 'chat_push_jobs' ||
      !/^[a-f0-9-]{36}$/.test(event.record?.id)
    ) return new Response(null, { status: 400 });
    const devices: Device[] = await rpc('claim_chat_push', { p_job: event.record.id });
    const results = await Promise.allSettled(devices.map(notify));
    const failed = results.filter((item) => item.status === 'rejected').length;
    return Response.json({ failed }, { status: failed ? 502 : 200 });
  } catch {
    return new Response(null, { status: 500 });
  }
});
