import { fmt } from './malta.mjs';
import { firstName } from './profile.mjs';

const escape = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]),
  );
const textRule = 'Use letters and punctuation only. No numbers, phone details or links.';
const pushOwner = 'malta-ride.chat.device';
const supportsPush = () =>
  isSecureContext && 'serviceWorker' in navigator &&
  'PushManager' in window && 'Notification' in window;

export function createChat({ supabase, url, name, toast, phoneAlerts=false }) {
  const panel = document.createElement('dialog');
  panel.className = 'chat';
  panel.setAttribute('aria-labelledby', 'chat-title');
  document.body.append(panel);
  const el = (selector) => panel.querySelector(selector);
  let owner, controller, timer, inbox = [], selected, thread, running, again = false;

  const rpc = (method, args = {}) => supabase.rpc(method, args).abortSignal(controller.signal);
  const count = (id) =>
    id === 'all'
      ? inbox.reduce((n, row) => n + Number(row.unread), 0)
      : Number(inbox.find((row) => row.booking_id === id)?.unread || 0);
  function paintCounts() {
    for (const node of document.querySelectorAll('[data-unread]')) {
      const n = count(node.dataset.unread);
      node.hidden = !n;
      node.textContent = n || '';
      node.setAttribute('aria-label', n + ' unread messages');
    }
  }
  function button(id) {
    const n = count(id);
    return `<button type="button" class="btn ghost sm" data-chat="${id}">Chat <span
      data-unread="${id}" aria-label="${n} unread messages" ${n ? '' : 'hidden'}>${
      n || ''
    }</span></button>`;
  }
  function session(id) {
    // A session can expire or be replaced without our Log out button.
    const registered = phoneAlerts && localStorage.getItem(pushOwner);
    if (registered && registered !== id) disablePush();
    if (id === owner) {
      paintCounts();
      return;
    }
    clearInterval(timer);
    controller?.abort();
    close();
    owner = id;
    inbox = [];
    running = null;
    again = false;
    paintCounts();
    if (!id) return;
    controller = new AbortController();
    refresh();
    timer = setInterval(refresh, 12000);
  }
  function clearThread() {
    thread?.observer.disconnect();
    clearTimeout(thread?.readTimer);
    clearInterval(thread?.poll);
    thread = null;
  }
  function close() {
    clearThread();
    selected = null;
    panel.close();
    panel.replaceChildren();
  }
  function open(id = null) {
    if (!owner) return;
    clearThread();
    selected = id;
    panel.innerHTML = `<header class="chat-head">
      ${selected ? '<button type="button" data-back aria-label="All messages">←</button>' : ''}
      <h2 id="chat-title">Messages</h2>
      <button type="button" data-close aria-label="Close messages">×</button></header>
      <div class="chat-content"><p class="mut pad">Loading…</p></div>
      <div class="chat-feedback">
        <div class="chat-status" role="alert"></div>
        <button type="button" aria-label="Dismiss notification" data-dismiss>×</button>
      </div>`;
    el('[data-dismiss]').onclick = () => {
      el('.chat-status').textContent = '';
      el('.composer input')?.focus();
    };
    if (!panel.open) panel.showModal();
    refresh();
  }
  function showInbox() {
    const items = inbox.map((row) =>
      `<button type="button" class="chat-row" data-chat="${row.booking_id}">
      <strong>${escape(firstName(row.peer))} · ${row.peer_role}</strong>
      <span data-unread="${row.booking_id}" hidden></span>
      <span>${escape(name(row.origin_id))} → ${escape(name(row.destination_id))}</span>
      <small class="mut">${fmt(row.departure_at)}${row.can_send?'':' · Read only'}</small></button>`
    ).join('');
    const content = el('.chat-content');
    if (!el('.chat-list')) {
      content.innerHTML = '<div class="chat-list"></div>';
      if (phoneAlerts) content.insertAdjacentHTML('beforeend', `<div class="chat-push">
        <button class="btn ghost sm" type="button" data-push></button>
        <small class="mut">Only a generic alert appears on your lock screen. On iPhone, add Malta Ride to your Home Screen and open it there.</small></div>`);
      pushButton();
    }
    const list = el('.chat-list');
    const html = items || '<p class="mut">No chats yet. Request a seat to start a conversation.</p>';
    if (list.dataset.version !== html) {
      list.innerHTML = html;
      list.dataset.version = html;
    }
  }

  window.addEventListener('online', refresh);
  async function refresh() {
    if (!owner || document.hidden || !navigator.onLine) return;
    if (running) {
      again = true;
      return;
    }
    const task = controller;
    running = task;
    try {
      const { data, error } = await rpc('chat_inbox');
      if (task.signal.aborted) return;
      if (error) {
        if (panel.open) el('.chat-status').textContent = 'Messages unavailable. Retrying…';
        return;
      }
      inbox = data;
      paintCounts();
      if (!panel.open) return;
      if (el('.chat-status').textContent === 'Messages unavailable. Retrying…') {
        el('.chat-status').textContent = '';
      }
      if (!selected) {
        showInbox();
        paintCounts();
        return;
      }
      const row = inbox.find((r) => r.booking_id === selected);
      if (!row) {
        clearThread();
        el('#chat-title').textContent = 'Messages';
        el('.chat-content').innerHTML =
          '<p class="pad">This booking is no longer available for chat.</p>';
        return;
      }
      if (!thread) mount(row);
      if (thread.writable && !row.can_send) lockThread(thread);
      await loadMessages(thread);
    } finally {
      if (!task.signal.aborted) {
        running = null;
        if (again) {
          again = false;
          refresh();
        }
      }
    }
  }

  function lockThread(state) {
    state.writable=false;
    state.retry=null;
    const notice=document.createElement('p');
    notice.className='chat-locked';
    notice.textContent='This conversation is read only.';
    el('.composer')?.replaceWith(notice);
    el('.chat-status').textContent='';
  }
  function mount(row) {
    el('#chat-title').textContent = firstName(row.peer);
    el('.chat-content').innerHTML = `<div class="chat-route">
      <strong>${escape(name(row.origin_id))} → ${escape(name(row.destination_id))}</strong>
      <small>${fmt(row.departure_at)}</small></div>
      <div class="chat-scroll">
        <button class="btn ghost sm" data-older hidden>Earlier messages</button>
        <div class="bubbles" role="log" aria-label="Private messages"></div>
      </div>
      <form class="composer">
        <small class="mut" id="chat-help">Private chat with your ${row.peer_role.toLowerCase()}. Text only. No numbers or links.</small>
        <input aria-label="Message" aria-describedby="chat-help" autocomplete="off" placeholder="Write a message" maxlength="2000" required>
        <button class="btn" type="submit">Send</button>
      </form>
      <button type="button" data-mark hidden>Mark last received message as unread</button>`;
    const state = thread = {
      id: row.booking_id,
      writable: row.can_send===true,
      log: el('.bubbles'),
      scroll: el('.chat-scroll'),
      items: new Map(),
      visible: new Set(),
      retry: null,
    };
    state.poll = setInterval(refresh, 3500);
    state.observer = new IntersectionObserver((entries) => {
      if (thread !== state) return;
      for (const entry of entries) {
        const id = entry.target.dataset.id;
        if (entry.isIntersecting) state.visible.add(id);
        else state.visible.delete(id);
      }
      scheduleRead(state);
    }, { root: state.scroll });
    el('form').onsubmit = (e) => {
      e.preventDefault();
      if(state.writable) send(state);
    };
    if(!state.writable) lockThread(state);
    el('[data-older]').onclick = () => loadMessages(state, true);
    el('[data-mark]').onclick = async () => {
      if (!state.lastReceived) return;
      const { error } = await rpc('chat_mark', {
        p_booking: state.id,
        p_ids: [state.lastReceived],
        p_read: false,
      });
      if (thread !== state) return;
      if (error) el('.chat-status').textContent = 'Could not mark as unread.';
      else open();
    };
  }
  function scheduleRead(state) {
    if (!state.visible.size || state.readTimer) return;
    state.readTimer = setTimeout(async () => {
      state.readTimer = null;
      if (thread !== state || document.hidden || !document.hasFocus()) return;
      const ids = [...state.visible].filter((id) => state.items.get(id)?.unread);
      if (!ids.length) return;
      const { error } = await rpc('chat_mark', { p_booking: state.id, p_ids: ids, p_read: true });
      if (thread !== state || error) return;
      for (const id of ids) {
        state.visible.delete(id);
        const item = state.items.get(id);
        if (!item) continue;
        item.unread = false;
        state.observer.unobserve(item.node);
        item.node.querySelector('.new')?.remove();
      }
      refresh();
    }, 650);
  }
  function append(state, m, prepend) {
    const node = document.createElement('div');
    node.className = m.mine ? 'bubble mine' : 'bubble';
    node.dataset.id = m.id;
    const body = document.createElement('div');
    body.textContent = m.body;
    const time = document.createElement('small');
    time.textContent = new Date(m.sent_at).toLocaleString('en-GB', {
      timeZone: 'Europe/Malta',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
    node.append(body, time);
    if (m.unread) {
      const label = document.createElement('b');
      label.className = 'new';
      label.textContent = 'Unread';
      time.append(label);
      state.observer.observe(node);
    }
    state.items.set(m.id, { node, unread: m.unread });
    if (prepend) state.log.prepend(node);
    else state.log.append(node);
    state.first = Math.min(state.first ?? m.seq, m.seq);
    if (!m.mine && m.seq > (state.lastSeq || 0)) {
      state.lastSeq = m.seq;
      state.lastReceived = m.id;
      el('[data-mark]').hidden = false;
    }
  }
  async function loadMessages(state, older = false) {
    if (state.loading) return;
    state.loading = true;
    const { data, error } = await rpc('chat_page', {
      p_booking: state.id,
      p_before: older ? state.first : null,
    });
    state.loading = false;
    if (thread !== state) return;
    if (error) {
      el('.chat-status').textContent = 'Cannot load messages. Please retry.';
      return;
    }
    const { scroll, log } = state;
    const height = scroll.scrollHeight, bottom = height - scroll.scrollTop - scroll.clientHeight < 45;
    if (el('.chat-status').textContent === 'Cannot load messages. Please retry.') {
      el('.chat-status').textContent = '';
    }
    // A long disconnection may leave a gap larger than a page. Restart at
    // the most recent page so the earlier-messages cursor can fill that gap.
    if (!older && data.length === 50 && !data.some((m) => state.items.has(m.id))) {
      state.observer.disconnect();
      state.items.clear();
      state.visible.clear();
      state.first = undefined;
      state.lastSeq = undefined;
      state.lastReceived = undefined;
      el('[data-mark]').hidden = true;
    }
    const initial = !state.items.size;
    if (initial || older) el('[data-older]').hidden = data.length < 50;
    if (initial) log.textContent = data.length || !state.writable ? '' : 'Start the conversation.';
    for (const m of older ? data : data.reverse()) {
      const item = state.items.get(m.id);
      if (!item) append(state, m, older);
      else if (item.unread && !m.unread) {
        state.observer.unobserve(item.node);
        state.visible.delete(m.id);
        item.unread = false;
        item.node.querySelector('.new')?.remove();
      }
    }
    if (older) scroll.scrollTop += scroll.scrollHeight - height;
    else if (initial || bottom || state.justSent) scroll.scrollTop = scroll.scrollHeight;
    state.justSent = false;
    scheduleRead(state);
  }
  async function send(state) {
    const input = el('.composer input'), button = el('[type=submit]');
    const text = input.value.trim().normalize('NFC');
    if (button.disabled || !text) return;
    // The database enforces the full filter for all clients.
    if (!/^[a-zA-ZÀ-ÖØ-öø-ÿĊċĠġĦħŻż .,!?'’–—-]+$/u.test(text)) {
      el('.chat-status').textContent = textRule;
      return;
    }
    el('.chat-status').textContent = '';
    if (state.retry?.text !== text) state.retry = { text, ref: crypto.randomUUID() };
    button.disabled = true;
    const { error } = await rpc('chat_send', {
      p_booking: state.id,
      p_text: text,
      p_ref: state.retry.ref,
    });
    if (thread !== state || !state.writable) return;
    button.disabled = false;
    if (error) {
      if(error.code==='42501'){refresh();return;}
      el('.chat-status').textContent = error.code === '22023'
        ? textRule
        : error.code === 'P0001'
        ? 'Too many messages. Wait a minute.'
        : 'Could not send. Check the booking and your connection.';
      return;
    }
    state.retry = null;
    if (input.value.trim().normalize('NFC') === text) input.value = '';
    input.focus();
    state.justSent = true;
    refresh();
  }

  function pushButton() {
    const toggle = el('[data-push]');
    if (!toggle) return;
    toggle.textContent = localStorage.getItem(pushOwner) === owner
      ? 'Turn off phone alerts'
      : 'Enable phone alerts';
  }
  function deviceError(message) {
    if (panel.open) el('.chat-status').textContent = message;
    else toast(message, 'error');
  }
  async function disablePush() {
    if (!phoneAlerts || !supportsPush() || !localStorage.getItem(pushOwner)) return;
    const previous = localStorage.getItem(pushOwner);
    try {
      const reg = await navigator.serviceWorker.getRegistration('./');
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await sub.unsubscribe();
        if (previous === owner) {
          const { error } = await supabase.rpc('chat_device', { p_endpoint: sub.endpoint });
          if (error) deviceError('Could not turn off phone alerts. Try again.');
        }
      }
      if (localStorage.getItem(pushOwner) === previous) localStorage.removeItem(pushOwner);
    } catch {
      deviceError('Check phone notification settings.');
    }
    pushButton();
  }
  async function togglePush() {
    if (!supportsPush()) {
      return el('.chat-status').textContent =
        'Use a supported browser or install this app on your Home Screen.';
    }
    const toggle = el('[data-push]'), status = el('.chat-status'), id = owner;
    toggle.disabled = true;
    status.textContent = '';
    let sub;
    try {
      if (localStorage.getItem(pushOwner) === owner) {
        await disablePush();
        return;
      }
      if (await Notification.requestPermission() !== 'granted') {
        status.textContent = 'Phone alerts need notification permission.';
        return;
      }
      const result = await fetch(url + '/functions/v1/chat-push');
      if (!result.ok) throw new Error();
      const { publicKey } = await result.json();
      await navigator.serviceWorker.register('./sw.js', { scope: './' });
      const reg = await navigator.serviceWorker.ready;
      if (id !== owner) return;
      const previous = await reg.pushManager.getSubscription();
      if (previous) await previous.unsubscribe();
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
      if (id !== owner) throw new Error();
      const { keys } = sub.toJSON();
      const { error } = await rpc('chat_device', {
        p_endpoint: sub.endpoint,
        p_key: keys.p256dh,
        p_auth: keys.auth,
      });
      if (error || id !== owner) throw new Error();
      localStorage.setItem(pushOwner, id);
      pushButton();
    } catch {
      await sub?.unsubscribe().catch(() => {});
      status.textContent =
        'Could not activate phone alerts. Check browser permissions and server setup.';
    } finally {
      toggle.disabled = false;
    }
  }
  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-chat]');
    if (button) open(button.dataset.chat);
  });
  panel.addEventListener('click', (event) => {
    if (event.target.closest('[data-back]')) open();
    if (event.target.closest('[data-close]')) close();
    if (phoneAlerts && event.target.closest('[data-push]')) togglePush();
  });
  panel.addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('focus', refresh);
  if (phoneAlerts) navigator.serviceWorker?.addEventListener('message', (e) => {
    if (e.data === 'open-inbox') owner ? open() : location.hash = '#/auth';
  });
  return { session, button, open, disablePush };
}
