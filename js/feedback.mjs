// Treat API messages as untrusted. Only show copy controlled by the app.
const errors = [
  [/invalid login credentials|invalid_credentials/i, 'Incorrect email or password.', 'password'],
  [/email not confirmed|email_not_confirmed/i, 'Confirm your email before logging in.', 'email'],
  [/weak_password|password should be/i, 'Choose a longer, stronger password.', 'password'],
  [/email_address_invalid|invalid email/i, 'Enter a valid email address.', 'email'],
  [/over_.*rate_limit|too many requests/i, 'Please wait a moment before trying again.'],
  [/failed to fetch|networkerror|network request failed|load failed/i, 'Check your connection and try again.'],
  [/capacidad del veh/i, 'Offer fewer seats or choose a larger vehicle.', 'seats'],
  [/salida debe ser futura/i, 'Choose a future departure time in Malta.', 'time'],
  [/vehículo está inactivo/i, 'Choose an active vehicle.', 'vehicle_id'],
  [/ya hay \d+ reservas aceptadas/i, 'There are already confirmed passengers on this ride.'],
  [/viaje ya está cerrado|ride closed/i, 'This ride has already closed.'],
  [/cambio de estado no permitido|action unavailable/i, 'This action is no longer available. Refresh your rides.'],
  [/viajes abiertos que ofrecen más asientos/i, 'An open ride needs more seats than this.'],
  [/no puede reservar su propio viaje/i, 'You cannot book your own ride.'],
  [/no admite reservas/i, 'This ride is no longer accepting bookings.'],
  [/no quedan asientos/i, 'No seats left. Try a different ride.'],
  [/rating window closed/i, 'The time to rate this ride has expired.'],
  [/profile photo required/i, 'Add your profile photo to continue.'],
  [/invalid profile photo|photo too large/i, 'Choose another clear photo and try again.'],
  [/enter your first name only/i, 'Enter your first name only.'],
  [/invalid meeting point/i, 'Choose a meeting point on the map.', 'pm'],
  [/outside tracking window/i, 'GPS is unavailable outside the ride window.'],
  [/accurate, recent GPS/i, 'Waiting for a recent GPS reading accurate to 10 m.'],
  [/confirmed participants only/i, 'Only confirmed participants can share their location.'],
  [/active account required/i, 'An active account is required.'],
];

export function friendlyError(error, context) {
  const { code, message } = error || {};
  if (code === '23505') {
    if (context === 'vf') return ['This plate is already registered.', 'registration'];
    if (context === 'booking') return ['You already requested a seat on this ride.'];
    if (context === 'rate') return ['You already rated this ride.'];
    return ['That entry already exists.'];
  }
  if (code === '23503' && context === 'delete') return ['This vehicle has linked rides. Deactivate it instead.'];
  if (code === '42501') return ['You do not have permission to do that.'];
  const match = errors.find(([pattern]) => pattern.test(code) || pattern.test(message));
  return match ? match.slice(1) : ['Something went wrong. Please try again.'];
}

const types = {
  error: ['Error', 'M12 7v6 M12 17v.1'],
  success: ['Success', 'M6.5 12l3.5 3.5 7.5-7.5'],
  warning: ['Warning', 'M12 7v6 M12 17v.1'],
  info: ['Info', 'M12 11v6 M12 7v.1'],
};

let timeout;
export function dismissToast() {
  clearTimeout(timeout);
  const box = document.querySelector('#toast');
  box.hidden = true;
  box.replaceChildren();
}

export function toast(message, type = 'info') {
  const box = document.querySelector('#toast');
  const [title, icon] = types[type];
  dismissToast();
  box.dataset.type = type;
  box.innerHTML = `
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
      <circle cx="12" cy="12" r="10"/><path d="${icon}"/>
    </svg>
    <div role="${type === 'error' ? 'alert' : 'status'}" aria-atomic="true">
      <strong>${title}</strong><span></span>
    </div>
    <button type="button" aria-label="Dismiss notification">×</button>`;
  box.hidden = false;
  box.querySelector('span').textContent = message;
  const close = box.querySelector('button');
  close.onclick = dismissToast;
  let hovering = false;
  const pause = () => clearTimeout(timeout);
  const resume = () => {
    pause();
    if (!box.hidden && !hovering && document.activeElement !== close) timeout = setTimeout(dismissToast, 3800);
  };
  box.onpointerenter = event => {
    if (event.pointerType === 'mouse') { hovering = true; pause(); }
  };
  box.onpointerleave = () => { hovering = false; resume(); };
  close.onfocus = pause;
  close.onblur = resume;
  resume();
}

let errorId = 0;
const hints = new WeakMap();
export function clearField(field) {
  const hint = hints.get(field);
  if (!hint) return;
  const ids = field.getAttribute('aria-describedby').split(' ').filter(id => id !== hint.id);
  if (ids.length) field.setAttribute('aria-describedby', ids.join(' '));
  else field.removeAttribute('aria-describedby');
  field.removeAttribute('aria-invalid');
  hint.remove();
  hints.delete(field);
}

function annotate(field, message) {
  clearField(field);
  const hint = document.createElement('small');
  hint.className = 'field-error';
  hint.id = 'field-error-' + ++errorId;
  hint.textContent = message;
  field.after(hint);
  field.setAttribute('aria-invalid', 'true');
  field.setAttribute('aria-describedby', [field.getAttribute('aria-describedby'), hint.id].filter(Boolean).join(' '));
  hints.set(field, hint);
}

export function fieldError(field, message) {
  annotate(field, message);
  field.focus();
  toast(message, 'error');
}

export function fail(error, form, context = form?.id) {
  const [message, key] = friendlyError(error, context);
  const field = key === 'pm' ? form?.querySelector('#pm') : form?.elements.namedItem(key);
  if (field && field.isConnected) fieldError(field, message);
  else toast(message, 'error');
}

// Native constraint validation still blocks submission. Show all problems in place.
export function setupFeedback(root) {
  let firstInvalid;
  root.addEventListener('invalid', event => {
    event.preventDefault();
    const field = event.target;
    annotate(field, field.validationMessage);
    if (!firstInvalid) {
      firstInvalid = field;
      queueMicrotask(() => {
        if (firstInvalid.isConnected && hints.has(firstInvalid)) {
          firstInvalid.focus();
          toast('Check the highlighted fields and try again.', 'error');
        }
        firstInvalid = null;
      });
    }
  }, true);
  root.addEventListener('input', ({target}) => {
    clearField(target);
    const form = target.form;
    if (!form) return;
    if (target.name === 'email') clearField(form.elements.password);
    if (target.name === 'origin_id') clearField(form.elements.destination_id);
    if (target.name === 'day') clearField(form.elements.time);
    if (target.name === 'vehicle_id') clearField(form.elements.seats);
  });
}
