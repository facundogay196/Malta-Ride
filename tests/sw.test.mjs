import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('notification is generic and opens the scoped inbox on GitHub Pages', async () => {
  const handlers = {}, scope = 'https://example.com/Malta-Ride/';
  let received, opened, focused;
  const windows = [];
  const self = {
    addEventListener: (type, fn) => handlers[type] = fn,
    registration: { scope, showNotification: (title, options) => received = { title, ...options } },
    clients: { matchAll: async () => windows, openWindow: (url) => opened = url },
  };
  runInNewContext(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), { self, URL });
  let pending;
  const event = {
    waitUntil: (promise) => pending = promise,
    notification: { close() {} },
    data: 'Not for the lock screen',
  };
  handlers.push(event);
  await pending;
  assert.equal(received.title, 'Malta Ride');
  assert.equal(received.body, 'You have a new private message.');
  assert.ok(!JSON.stringify(received).includes(event.data));
  handlers.notificationclick(event);
  await pending;
  assert.equal(opened, scope + '#/messages');
  windows.push({ url: scope + '#/trips', focus: async () => {}, postMessage: (msg) => focused = msg });
  handlers.notificationclick(event);
  await pending;
  assert.equal(focused, 'open-inbox');
});
