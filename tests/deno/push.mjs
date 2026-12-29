// Run via Deno. No network permission. Only synthetic keys, requests and endpoints.
import webpush from 'npm:web-push@3.6.7';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
const keys = webpush.generateVAPIDKeys();
const secret = crypto.randomUUID();
for (
  const [k, v] of Object.entries({
    VAPID_PRIVATE_KEY: keys.privateKey,
    VAPID_PUBLIC_KEY: keys.publicKey,
    VAPID_SUBJECT: 'mailto:demo@example.com',
    CHAT_HOOK_SECRET: secret,
    SUPABASE_URL: 'http://localhost',
    SUPABASE_SERVICE_ROLE_KEY: 'fake',
  })
) Deno.env.set(k, v);
const endpoint = 'https://fcm.googleapis.com/push/mock', dev = webpush.generateVAPIDKeys();
let handler, claimed = 0, push = 0, revoked = 0;
Deno.serve = (fn) => handler = fn;
globalThis.fetch = async (url, args) => {
  if (url.endsWith('/claim_chat_push')) {
    claimed++;
    return Response.json([{
      device_id: 'mock',
      endpoint,
      p256dh: dev.publicKey,
      auth_key: randomBytes(16).toString('base64url'),
    }]);
  }
  if (url.endsWith('/drop_chat_device')) {
    revoked++;
    return new Response(null, { status: 204 });
  }
  assert.equal(url, endpoint);
  console.log('Notification request', Object.keys(args.headers), args.body.length);
  assert.equal(args.headers['Content-Encoding'], 'aes128gcm');
  assert.match(args.headers.Authorization, /^vapid /);
  assert.equal(args.redirect, 'error');
  push++;
  return new Response(null, { status: 410 });
};
await import('../../supabase/functions/chat-push/index.ts');
const url = 'http://localhost';
assert.deepEqual(await (await handler(new Request(url))).json(), { publicKey: keys.publicKey });
assert.equal((await handler(new Request(url, { method: 'POST' }))).status, 403);
const req = (table) =>
  new Request(url, {
    method: 'POST',
    headers: { 'x-chat-secret': secret },
    body: JSON.stringify({
      type: 'INSERT',
      schema: 'public',
      table,
      record: { id: crypto.randomUUID() },
    }),
  });
assert.equal((await handler(req('messages'))).status, 400);
const response = await handler(req('chat_push_jobs'));
console.log(response.status, await response.text(), { claimed, push, revoked });
assert.equal(response.status, 200);
assert.equal(push, 1);
assert.equal(revoked, 1);
