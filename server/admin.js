'use strict';

const $ = (id) => document.getElementById(id);
const view = $('view');
const dialog = $('dialog');
const tokenKey = 'helix-admin-session';
const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const filters = { status: '', doctor_id: '', date: '' };
let version = 0;
let savingDialog = false;

function updateThemeButton(dark) {
  const button = $('admin-theme');
  button.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
  button.innerHTML = dark
    ? '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="4" stroke="currentColor" stroke-width="1.8"/><path d="M10 2v2M10 16v2M2 10h2M16 10h2M4.34 4.34l1.42 1.42M14.24 14.24l1.42 1.42M15.66 4.34l-1.42 1.42M5.76 14.24l-1.42 1.42" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
    : '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M17.2 12.6A7.5 7.5 0 0 1 7.4 2.8a7.5 7.5 0 1 0 9.8 9.8Z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
}

function setTheme(dark) {
  updateThemeButton(dark);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  localStorage.setItem('helix-theme', dark ? 'dark' : 'light');
  document.querySelectorAll('.theme-toggle').forEach((button) => {
    button.setAttribute('aria-pressed', String(dark));
  });
}
const storedTheme = localStorage.getItem('helix-theme');
setTheme(storedTheme ? storedTheme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches);
document.querySelectorAll('.theme-toggle').forEach((button) => {
  button.onclick = () => setTheme(document.documentElement.dataset.theme !== 'dark');
});

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const dateLabel = (value) => new Date(value + 'T12:00').toLocaleDateString('en-IN', { dateStyle: 'medium' });
function timeLabel(value) {
  const [hour, minute] = value.split(':');
  return (Number(hour) % 12 || 12) + ':' + minute + (Number(hour) < 12 ? ' AM' : ' PM');
}
const isoDate = (date) => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'),
  String(date.getDate()).padStart(2, '0')].join('-');
const doctorPath = (id) => '/doctors/' + encodeURIComponent(id);
const apptPath = (id) => '/appointments/' + encodeURIComponent(id);
const values = (form) => Object.fromEntries(new FormData(form));

async function api(path, method = 'GET', body) {
  const login = path === '/auth/admin/login';
  const token = sessionStorage.getItem(tokenKey);
  const response = await fetch('/api' + path, {
    method,
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(!login && token && { Authorization: 'Bearer ' + token }),
    },
    body: body && JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!login && response.status === 401 && token === sessionStorage.getItem(tokenKey)) {
    showSignIn('Your session ended. Sign in again.');
  }
  if (!response.ok) {
    const error = new Error(data.error || 'The server could not complete this request.');
    error.status = response.status;
    throw error;
  }
  return data;
}
function showSignIn(message = '') {
  version++;
  sessionStorage.removeItem(tokenKey);
  Object.assign(filters, {status: '', doctor_id: '', date: ''});
  notice();
  setAdminMenu(false);
  if (dialog.open) dialog.close();
  view.replaceChildren();
  $('workspace').hidden = true;
  $('sign-in').hidden = false;
  $('login-error').textContent = message;
  $('signed-out').hidden = true;
}
function notice(message = '', detail = '') {
  const box = $('notice');
  const title = document.createElement('strong');
  title.textContent = message;
  const text = document.createElement('p');
  text.textContent = detail;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'secondary';
  close.textContent = 'Dismiss';
  close.onclick = () => notice();
  box.replaceChildren(title, text, close);
  text.hidden = !detail;
  box.hidden = !message;
}
function submit(form, error, work) {
  form.onsubmit = async (event) => {
    event.preventDefault();
    const button = form.querySelector('[type=submit]');
    if (button.disabled) return;
    const isDialog = dialog.contains(form);
    if (isDialog) savingDialog = true;
    button.disabled = true;
    error.textContent = '';
    try { await work(values(form)); }
    catch (err) { error.textContent = err.message; }
    finally {
      button.disabled = false;
      if (isDialog) savingDialog = false;
    }
  };
}
function showWorkspace() {
  $('sign-in').hidden = true;
  $('workspace').hidden = false;
  render();
}
const menu = $('admin-menu');
const mobileAdmin = matchMedia('(max-width: 760px)');
function setAdminMenu(open, restoreFocus = false) {
  menu.setAttribute('aria-expanded', String(open));
  $('workspace').classList.toggle('menu-open', open);
  $('admin-backdrop').hidden = !open;
  $('view').closest('main').inert = open;
  if (open) $('close-admin-menu').focus();
  else if (restoreFocus) menu.focus();
}
menu.onclick = () => setAdminMenu(menu.getAttribute('aria-expanded') !== 'true');
$('close-admin-menu').onclick = $('admin-backdrop').onclick = () => setAdminMenu(false, true);
mobileAdmin.addEventListener('change', () => setAdminMenu(false));
$('admin-navigation').addEventListener('click', event => {
  if (event.target.closest('a') && menu.getAttribute('aria-expanded') === 'true') setAdminMenu(false, true);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') setAdminMenu(false, true);
});
$('logout').onclick = () => {
  const form = editor('Sign out of Helix Admin?', '<p>You’ll need to sign in again to manage hospital records.</p>',
    'Sign out', () => {
      showSignIn();
      $('signed-out').hidden = false;
      $('login-form').elements.email.focus();
    });
  form.querySelector('[data-close]').textContent = 'Stay signed in';
};
submit($('login-form'), $('login-error'), async (body) => {
  const login = await api('/auth/admin/login', 'POST', body);
  sessionStorage.setItem(tokenKey, login.token);
  $('login-form').reset();
  showWorkspace();
});

function header(title, description, action = '') {
  return '<header class="page-head"><div><h1>' + title + '</h1><p class="muted">' +
    description + '</p></div>' + action + '</header>';
}
function options(items, selected) {
  return items.map(([id, label]) => '<option value="' + esc(id) + '"' +
    (String(id) === String(selected) ? ' selected' : '') + '>' + esc(label) + '</option>').join('');
}
function doctorOptions(doctors) {
  return doctors.map((doctor) => [doctor.id, doctor.name]);
}
function table(title, columns, rows, empty, extraClass = '') {
  return  '<div class="panel table-wrap ' + extraClass + '" tabindex="0" role="region" aria-label="' + title +
    '"><table><thead><tr>' + columns.map((name) => '<th scope="col">' + name + '</th>').join('') +
    '</tr></thead><tbody>' + (rows.join('') || '<tr><td colspan="' + columns.length + '">' + empty +
      '</td></tr>') + '</tbody></table></div>';
}
function editor(title, content, action, save, success) {
  $('dialog-error').textContent = '';
  $('dialog-content').innerHTML = '<form><h2 id="dialog-title">' + title + '</h2>' + content +
    '<div class="actions"><button type="button" class="secondary" data-close>Back</button>' +
    '<button type="submit">' + action + '</button></div></form>';
  const form = dialog.querySelector('form');
  form.querySelector('[data-close]').onclick = () => { if (!savingDialog) dialog.close(); };
  submit(form, $('dialog-error'), async (body) => {
    await save(body);
    dialog.close();
    if (success) {
      notice(...(Array.isArray(success) ? success : [success]));
      await render();
    }
  });
  dialog.showModal();
  return form;
}
dialog.addEventListener('cancel', (event) => { if (savingDialog) event.preventDefault(); });

function appointmentActionButtons(item) {
  return ['Reschedule', 'Complete', 'Cancel'].map(action =>
    '<button type="button" class="secondary' + (action === 'Cancel' ? ' danger' : '') + '" data-action="' +
    action.toLowerCase() + '" data-id="' + esc(item.id) + '">' + action + '</button>').join('');
}

function appointmentEditor(item, action) {
  const details = '<p>' + esc(item.patient_name) + ' with ' + esc(item.doctor_name) + '</p>' +
    '<p class="muted">' + dateLabel(item.appt_date) + ' at ' + timeLabel(item.start_time) + '</p>';
  if (action !== 'reschedule') {
    const cancel = action === 'cancel';
    const label = cancel ? 'Cancel appointment' : 'Complete appointment';
    editor(label, details, label, () => api(apptPath(item.id) + '/' + action, 'PATCH'),
      cancel ? ['Appointment cancelled', item.patient_name + '’s visit with ' + item.doctor_name + ' was cancelled.'] :
        ['Visit marked complete', item.patient_name + '’s appointment is now in the completed list.']);
    return;
  }
  const today = new Date();
  const latest = new Date(today);
  latest.setDate(latest.getDate() + 7);
  const min = isoDate(today);
  const max = isoDate(latest);
  const initial = item.appt_date >= min && item.appt_date <= max ? item.appt_date : min;
  const form = editor('Reschedule appointment', details + '<label>New date <input type="date" name="date" min="' +
    min + '" max="' + max + '" value="' + esc(initial) + '" required></label>' +
    '<label>Available time <select name="start_time" required></select></label>' +
    '<p class="muted" data-slot-note role="status"></p>' +
    '<div><button type="button" class="secondary" data-find-date>Find an available date</button></div>',
    'Save new time', async (body) => {
      if (!body.date || !body.start_time) throw new Error('Choose a date and an available time.');
      date.disabled = time.disabled = findDate.disabled = true;
      try {
        await api(apptPath(item.id) + '/reschedule', 'PUT', body);
      } finally {
        date.disabled = time.disabled = findDate.disabled = false;
      }
    }, ['Appointment rescheduled', 'The updated date and time are listed on the appointment.']);
  const date = form.elements.date;
  const time = form.elements.start_time;
  const save = form.querySelector('[type=submit]');
  const findDate = form.querySelector('[data-find-date]');
  const note = form.querySelector('[data-slot-note]');
  let request = 0;
  let useDoctorSlots = false;
  const stillOpen = (current) => current === request && form.isConnected && dialog.open;

  async function timesFor(day) {
    const query = '?date=' + encodeURIComponent(day);
    let slots;
    if (!useDoctorSlots) {
      try {
        slots = await api('/admin' + apptPath(item.id) + '/reschedule-slots' + query);
      } catch (err) {
        if (err.status !== 404) throw err;
        useDoctorSlots = true;
      }
    }
    if (useDoctorSlots && !slots) slots = await api(doctorPath(item.doctor_id) + '/slots' + query);
    return slots.filter((slot) => slot.available && !(day === item.appt_date && slot.start === item.start_time));
  }

  function showTimes(slots, emptyMessage) {
    time.replaceChildren(new Option(slots.length ? 'Select a time' : 'No available times', ''),
      ...slots.map((slot) => new Option(timeLabel(slot.start) + ' – ' + timeLabel(slot.end), slot.start)));
    time.disabled = !slots.length;
    save.disabled = true;
    note.textContent = slots.length ? '' : emptyMessage;
  }

  async function loadTimes(search = false) {
    const current = ++request;
    const day = date.value;
    time.disabled = save.disabled = true;
    findDate.disabled = search;
    $('dialog-error').textContent = '';
    note.textContent = search ? 'Checking the next seven days…' : '';
    time.replaceChildren(new Option('Choose a date', ''));
    if (!search && (!day || !date.validity.valid)) return;
    time.replaceChildren(new Option('Loading times…', ''));
    try {
      if (search) {
        for (let offset = 0; offset <= 7; offset++) {
          const candidate = new Date(today);
          candidate.setDate(candidate.getDate() + offset);
          const candidateDay = isoDate(candidate);
          const slots = await timesFor(candidateDay);
          if (!stillOpen(current)) return;
          if (slots.length) {
            date.value = candidateDay;
            showTimes(slots);
            note.textContent = 'Available times found for ' + dateLabel(candidateDay) + '.';
            return;
          }
        }
        showTimes([], 'No new times are available in the seven-day booking window. Check this doctor’s weekly schedule.');
      } else {
        const slots = await timesFor(day);
        if (stillOpen(current)) showTimes(slots, 'No new times are available on this date. Try another date.');
      }
    } catch (err) {
      if (stillOpen(current)) {
        time.replaceChildren(new Option('Could not load times', ''));
        note.textContent = '';
        $('dialog-error').textContent = err.message;
      }
    } finally {
      if (stillOpen(current)) findDate.disabled = false;
    }
  }
  date.onchange = () => loadTimes();
  time.onchange = () => { save.disabled = !time.value; };
  findDate.onclick = () => loadTimes(true);
  loadTimes();
}

function appointmentRows(list) {
  return list.map((item) => '<tr><td>' + dateLabel(item.appt_date) + '<small>' + timeLabel(item.start_time) +
    ' – ' + timeLabel(item.end_time) + '</small></td><td><strong>' + esc(item.patient_name) +
    '</strong><small>' + esc(item.patient_code) + '</small></td><td>' + esc(item.doctor_name) +
    '<small>' + esc(item.specialization) + '</small></td><td class="status ' + esc(item.status) + '">' +
    esc(item.status) + '</td><td>' + esc(item.appointment_code || '—') + '</td><td>' +
    (item.status === 'booked' ? '<button type="button" class="secondary compact-control appointment-menu" data-id="' +
      esc(item.id) + '" aria-haspopup="dialog">Manage</button><div class="actions">' + appointmentActionButtons(item) + '</div>' : '—') +
    '</td></tr>');
}
async function appointments(current) {
  const endpoint = state => '/appointments?' + new URLSearchParams(Object.entries(state).filter(([, value]) => value));
  const [list, doctors] = await Promise.all([api(endpoint(filters)), api('/admin/doctors')]);
  if (current !== version) return;
  const statuses = [['', 'All statuses'], ['booked', 'Booked'], ['completed', 'Completed'], ['cancelled', 'Cancelled']];
  const activeFilters = Object.values(filters).some(Boolean);
  view.innerHTML = header('Appointments', '', '<button type="button" class="secondary compact-control" id="toggle-filters" ' +
    'aria-controls="filters" aria-expanded="' + activeFilters + '">' + (activeFilters ? 'Filters on' : 'Filters') + '</button>') +
    '<form class="panel filters' + (activeFilters ? ' filters-open' : '') + '" id="filters"><label>Date <input type="date" name="date" value="' + esc(filters.date) +
    '"></label><label>Doctor <select name="doctor_id">' + options([['', 'All doctors'], ...doctorOptions(doctors)], filters.doctor_id) +
    '</select></label><label>Status <select name="status">' + options(statuses, filters.status) +
    '</select></label><button type="submit">Apply filters</button><button type="button" class="secondary" id="clear">Clear</button></form>' +
    table('Appointments', ['Date and time', 'Patient', 'Doctor', 'Status', 'Reference', 'Actions'], appointmentRows(list),
      'No appointments match these filters.', 'appointment-results');
  $('toggle-filters').onclick = () => {
    const open = $('filters').classList.toggle('filters-open');
    $('toggle-filters').setAttribute('aria-expanded', open);
  };
  const form = $('filters');
  const tbody = view.querySelector('.appointment-results tbody');
  const status = document.createElement('p');
  status.className = 'muted appointment-filter-status';
  status.setAttribute('role', 'status');
  status.textContent = list.length + (list.length === 1 ? ' appointment' : ' appointments');
  form.after(status);
  let request = 0;
  async function apply(next) {
    const pending = ++request;
    status.textContent = 'Updating results…';
    tbody.setAttribute('aria-busy', 'true');
    try {
      const results = await api(endpoint(next));
      if (current !== version || pending !== request) return;
      Object.assign(filters, next);
      tbody.innerHTML = appointmentRows(results).join('') ||
        '<tr><td colspan="6">No appointments match these filters.</td></tr>';
      labelTable(tbody.closest('table'));
      wireAppointmentActions(results);
      $('toggle-filters').textContent = Object.values(filters).some(Boolean) ? 'Filters on' : 'Filters';
      status.textContent = results.length + (results.length === 1 ? ' appointment' : ' appointments');
    } catch (err) {
      if (current === version && pending === request) status.textContent = err.message + ' Try applying the filters again.';
    } finally {
      if (pending === request) tbody.removeAttribute('aria-busy');
    }
  }
  form.onsubmit = event => {
    event.preventDefault();
    apply(values(form));
  };
  $('clear').onclick = () => {
    const next = { date: '', doctor_id: '', status: '' };
    for (const field of Object.keys(next)) form.elements[field].value = '';
    apply(next);
  };
  wireAppointmentActions(list);
}

function wireAppointmentActions(list) {
  view.querySelectorAll('.appointment-menu').forEach(button => {
    button.onclick = () => {
      const item = list.find(({ id }) => String(id) === button.dataset.id);
      $('dialog-error').textContent = '';
      const content = $('dialog-content');
      content.innerHTML = '<h2 id="dialog-title">Manage appointment</h2><p>' + esc(item.patient_name) +
        ' · ' + esc(item.appointment_code) + '</p><div class="actions appointment-dialog-actions">' +
        appointmentActionButtons(item) + '<button type="button" class="secondary" data-close>Back</button></div>';
      content.querySelector('[data-close]').onclick = () => dialog.close();
      content.querySelectorAll('[data-action]').forEach(action => {
        action.onclick = () => {
          dialog.close();
          appointmentEditor(item, action.dataset.action);
        };
      });
      dialog.showModal();
    };
  });
  view.querySelectorAll('[data-action]').forEach((button) => {
    button.onclick = () => appointmentEditor(list.find(({ id }) => String(id) === button.dataset.id), button.dataset.action);
  });
}

const doctorFields = [
  ['name', 'Full name', 100, true], ['specialization', 'Specialty', 80, true], ['department', 'Department', 80, true],
  ['qualifications', 'Qualifications', 150], ['location', 'Clinic location', 150],
  ['phone', 'Phone', 20, false, 'tel'], ['email', 'Email address', 120, false, 'email'],
];
function doctorEditor(doctor) {
  const inputs = doctorFields.map(([name, label, limit, required, type = 'text']) => '<label>' + label +
    '<input name="' + name + '" type="' + type + '" maxlength="' + limit + '" value="' +
    esc(doctor?.[name]) + '"' + (required ? ' required' : '') + '></label>').join('');
  const experience = '<label>Years of experience <input name="experience_years" type="number" min="0" max="80" step="1" value="' +
    esc(doctor?.experience_years) + '"></label>';
  const availability = doctor ? '<label>Public booking<select name="availability">' +
    options([['open','Available'],['paused','Paused']], acceptsPublicBookings(doctor) ? 'open' : 'paused') + '</select></label>' : '';
  let openSchedule = false;
  const form = editor(doctor ? 'Edit doctor' : 'Add doctor', '<div class="field-grid">' + inputs + experience + availability + '</div>',
    doctor ? 'Save changes' : 'Add doctor', async (body) => {
      const goToSchedule = openSchedule;
      openSchedule = false;
      if (doctor) {
        body.public_bookable = body.availability === 'open';
        delete body.availability;
      }
      if (body.experience_years === '') delete body.experience_years;
      else body.experience_years = Number(body.experience_years);
      await api(doctor ? doctorPath(doctor.id) : '/doctors', doctor ? 'PUT' : 'POST', body);
      if (goToSchedule) location.hash = '#schedules/' + doctor.id;
    }, doctor ? ['Doctor details saved', 'The directory now shows the updated details.'] :
      ['Doctor added', 'Open Schedule to set consultation hours.']);
  if (doctor && !$('staff-schedules-link').hidden) {
    const schedule = document.createElement('button');
    schedule.type = 'button';
    schedule.className = 'secondary';
    schedule.textContent = 'Save and open schedule';
    schedule.onclick = () => {
      if (!form.reportValidity() || savingDialog) return;
      openSchedule = true;
      form.requestSubmit();
    };
    form.querySelector('.actions').prepend(schedule);
  }

}
const acceptsPublicBookings = (doctor) => Boolean(doctor.public_bookable ?? doctor.active);

async function homepagePage(current) {
  let doctors, ids;
  try {
    [doctors, ids] = await Promise.all([api('/admin/doctors'), api('/homepage/doctors')]);
  } catch (error) {
    if (error.status === 404) throw new Error(
      'The running admin server does not have the homepage cards endpoint yet. Restart the Node server, then select Try again.');
    throw error;
  }
  if (current !== version) return;
  const directory = new Map(doctors.map((doctor) => [Number(doctor.id), doctor]));
  let saved = ids.filter((id) => directory.has(id));
  let selected = [...saved];
  let dragged = null;
  let saving = false;
  view.innerHTML = header('Homepage cards', 'Drag cards into order, or choose an exact position. Save to update the homepage.') +
    '<form id="homepage-form" class="panel homepage-form"><div class="homepage-toolbar">' +
    '<div class="actions"><label>Doctor to feature <select id="featured-choice"></select></label>' +
    '<button class="secondary" type="button" id="featured-add">Add card</button></div>' +
    '<div class="actions"><p class="muted" id="featured-count"></p>' +
    '<button type="button" class="secondary" id="featured-revert">Revert unsaved changes</button>' +
    '<button type="submit">Save homepage cards</button></div></div>' +
    '<p id="featured-feedback" class="visually-hidden" role="status"></p>' +
    '<ol id="featured-list" class="featured-list"></ol>' +
    '<p class="error" role="alert" id="homepage-error"></p></form>';
  const form = $('homepage-form');
  const list = form.querySelector('#featured-list');
  const choice = form.querySelector('#featured-choice');
  const add = form.querySelector('#featured-add');
  const revert = $('featured-revert');
  const save = form.querySelector('[type=submit]');
  const error = $('homepage-error');

  function updateButtons() {
    const changed = selected.length !== saved.length || selected.some((id, index) => id !== saved[index]);
    revert.disabled = save.disabled = !changed || saving;
  }

  form.onsubmit = async (event) => {
    event.preventDefault();
    if (save.disabled) return;
    const submitted = [...selected];
    saving = true;
    updateButtons();
    error.textContent = '';
    try {
      await api('/admin/homepage/doctors', 'PUT', { ids: submitted });
      saved = submitted;
      if (current === version) notice('Homepage cards saved', 'Visitors now see the selected doctors in the saved order.');
    } catch (err) {
      error.textContent = err.message;
    } finally {
      saving = false;
      updateButtons();
    }
  };

  function move(from, to, restoreFocus = false) {
    if (from === to || from < 0 || to < 0 || to >= selected.length) return;
    const [id] = selected.splice(from, 1);
    selected.splice(to, 0, id);
    draw();
    $('featured-feedback').textContent = directory.get(id).name + ' moved to position ' + (to + 1) + '.';
    if (restoreFocus) list.children[to].querySelector('[data-position]').focus();
  }

  function clearDrag() {
    dragged = null;
    list.querySelectorAll('.drag-source, .drop-target').forEach((row) =>
      row.classList.remove('drag-source', 'drop-target'));
  }

  function draw(focusIndex) {
    $('featured-count').textContent = selected.length + ' of 12 cards selected';
    const positions = selected.map((_, index) => [index, index + 1]);
    list.innerHTML = selected.map((id, index) => {
      const doctor = directory.get(id);
      return '<li class="featured-card"><div class="featured-card-heading">' +
        '<span class="drag-handle" draggable="true" aria-hidden="true" title="Drag to reorder">⠿</span>' +
        '<div><strong>' + esc(doctor.name) + '</strong><small>' + esc(doctor.specialization) +
        (acceptsPublicBookings(doctor) ? '' : ' · Not available for booking') + '</small></div></div>' +
        '<div class="actions"><label>Position <select data-position aria-label="' + esc(doctor.name) + ' position">' +
        options(positions, index) + '</select></label><button type="button" class="secondary" data-remove-card' +
        ' aria-label="Remove ' + esc(doctor.name) + '">Remove</button></div></li>';
    }).join('');
    [...list.children].forEach((row, index) => {
      const grip = row.querySelector('.drag-handle');
      grip.ondragstart = (event) => {
        dragged = index;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', String(index));
        event.dataTransfer.setDragImage(row, 20, 20);
        row.classList.add('drag-source');
      };
      grip.ondragend = clearDrag;
      row.ondragover = (event) => {
        if (dragged === null || dragged === index) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        row.classList.add('drop-target');
      };
      row.ondragleave = (event) => {
        if (!row.contains(event.relatedTarget)) row.classList.remove('drop-target');
      };
      row.ondrop = (event) => {
        if (dragged === null) return;
        event.preventDefault();
        const from = dragged;
        clearDrag();
        move(from, index);
      };
      row.querySelector('[data-position]').onchange = (event) => move(index, Number(event.target.value), true);
      row.querySelector('[data-remove-card]').onclick = () => {
        selected.splice(index, 1);
        draw(Math.min(index, selected.length - 1));
      };
    });
    const available = doctors.filter((doctor) => !selected.includes(Number(doctor.id)));
    choice.innerHTML = options([['', selected.length >= 12 ? '12 cards selected' : 'Choose a doctor'],
      ...doctorOptions(available)], '');
    choice.disabled = selected.length >= 12 || !available.length;
    add.disabled = true;
    updateButtons();
    if (focusIndex !== undefined) (list.children[focusIndex]?.querySelector('[data-remove-card]') || choice).focus();
  }
  revert.onclick = () => {
    selected = [...saved];
    error.textContent = '';
    notice();
    draw();
    $('featured-feedback').textContent = 'Restored the last saved card order.';
    (list.querySelector('[data-position]') || choice).focus();
  };
  choice.onchange = () => { add.disabled = !choice.value; };
  add.onclick = () => {
    if (!choice.value || selected.length >= 12) return;
    selected.push(Number(choice.value));
    draw(selected.length - 1);
  };
  draw();
}
async function doctorsPage(current) {
  const doctors = await api('/admin/doctors');
  if (current !== version) return;
  const rows = doctors.map((doctor) => '<tr><td><strong>' + esc(doctor.name) + '</strong><small>' +
    esc(doctor.qualifications) + '</small></td><td>' + esc(doctor.specialization) + '</td><td>' + esc(doctor.department) +
    '</td><td class="status ' + (acceptsPublicBookings(doctor) ? 'active">Available' : '">Not available') +
    '</td><td><div class="actions"><button type="button" class="secondary" data-edit="' + esc(doctor.id) +
    '">Edit</button></div></td></tr>');
  view.innerHTML = header('Doctors', doctors.length + ' in the directory', '<button id="add-doctor">Add doctor</button>') +
    '<label>Search doctors<input type="search" id="doctor-search" placeholder="Name, specialty or department"></label><p id="doctor-empty" hidden>No doctors match your search.</p>' +
    table('Doctors', ['Doctor', 'Specialty', 'Department', 'Public booking', 'Actions'], rows, 'No doctors have been added.', 'doctor-results');
  const doctorRows = [...view.querySelectorAll('.doctor-results tr:has([data-edit])')];
  const searchable = doctors.map(doctor => [doctor.name, doctor.specialization, doctor.department]
    .filter(Boolean).join(' ').toLowerCase());
  $('doctor-search').oninput = event => {
    const query = event.target.value.trim().toLowerCase();
    doctorRows.forEach((row, index) => { row.hidden = !searchable[index].includes(query); });
    $('doctor-empty').hidden = !doctorRows.length || doctorRows.some(row => !row.hidden);
  };
  $('add-doctor').onclick = () => doctorEditor();
  view.querySelectorAll('[data-edit]').forEach((button) => {
    button.onclick = () => doctorEditor(doctors.find(({ id }) => String(id) === button.dataset.edit));
  });
}

function scheduleRow(session) {
  const row = document.createElement('div');
  row.className = 'schedule-row';
  row.innerHTML = '<label>Start <input required type="time" name="start_time" value="' + esc(session.start_time) +
    '"></label><label>End <input required type="time" name="end_time" value="' + esc(session.end_time) +
    '"></label><label>Slot minutes <input required type="number" name="slot_minutes" min="5" max="120" step="1" value="' +
    esc(session.slot_minutes) + '"></label><button type="button" class="secondary" data-remove>Remove session</button>';
  return row;
}

async function schedules(current, requested) {
  const doctors = await api('/admin/doctors');
  if (current !== version) return;
  const doctor = doctors.find(({ id }) => String(id) === requested) || doctors[0];
  const sessions = doctor ? await api(doctorPath(doctor.id) + '/schedules') : [];
  if (current !== version) return;

  const week = [1, 2, 3, 4, 5, 6, 0];
  view.innerHTML = header('Weekly schedules', 'Choose a doctor and set their recurring consultation hours.') +
    (doctor ? '<form id="schedule-form" class="panel schedule-form" novalidate>' +
      '<div class="schedule-toolbar"><label class="schedule-doctor">Doctor <select id="schedule-doctor">' +
      options(doctorOptions(doctors), doctor.id) + '</select></label>' +
      '<button type="button" class="secondary" id="bulk-session">Add hours to multiple days</button></div>' +
      '<div class="schedule-week">' + week.map(day => '<details class="week-day" id="schedule-day-' + day + '" data-weekday="' + day +
        '"><summary><strong>' + days[day] + '</strong><span class="day-hours"></span></summary><div class="day-editor">' +
        '<div class="schedule-rows"></div>' +
        '<div class="actions"><button type="button" class="secondary" data-add>Add session</button></div></div></details>').join('') +
      '</div><div class="schedule-save"><p class="muted schedule-note" id="schedule-state" role="status">Existing appointments keep their scheduled times.</p>' +
      '<div class="actions"><button type="button" class="secondary" id="revert-schedule" disabled>Discard edits</button>' +
      '<button type="submit" disabled>Save weekly schedule</button></div></div>' +
      '<p id="schedule-error" class="error" role="alert"></p></form>' :
      '<p class="panel">Add a doctor before setting a schedule. <a href="#doctors">Go to doctors</a></p>');
  if (!doctor) return;

  const form = $('schedule-form');
  const select = $('schedule-doctor');
  const save = form.querySelector('[type=submit]');
  const revert = $('revert-schedule');
  let dirty = false;
  let savedSessions = sessions;
  const panel = day => $('schedule-day-' + day);
  function showDay(day) {
    panel(day).open = true;
  }
  function updateDay(day) {
    const hours = [...panel(day).querySelectorAll('.schedule-row')].map(row => {
      const [start, end, length] = row.querySelectorAll('input');
      if (!start.value || !end.value) return 'Incomplete session';
      return timeLabel(start.value) + '–' + timeLabel(end.value) + (length.value ? ' · ' + length.value + ' min' : '');
    });
    panel(day).querySelector('.day-hours').textContent = hours.join(' / ') || 'No hours';
  }
  function setDirty(value) {
    dirty = value;
    save.disabled = revert.disabled = !value;
    $('schedule-state').textContent = value ? 'Unsaved changes' : 'Existing appointments keep their scheduled times.';
    $('schedule-error').textContent = '';
  }
  function changed() {
    setDirty(true);
    notice();
  }
  function add(day, session) {
    const row = scheduleRow(session);
    panel(day).querySelector('.schedule-rows').append(row);
    row.querySelector('[data-remove]').onclick = () => {
      row.remove();
      updateDay(day);
      changed();
      panel(day).querySelector('[data-add]').focus();
    };
    return row;
  }
  sessions.forEach((session) => add(session.weekday, session));
  week.forEach((day) => {
    updateDay(day);
    panel(day).querySelector('[data-add]').onclick = () => {
      const row = add(day, { start_time: '', end_time: '', slot_minutes: 20 });
      updateDay(day);
      changed();
      row.querySelector('input').focus();
    };
  });
  $('bulk-session').onclick = () => {
    const bulk = editor('Add session to multiple days',
      '<fieldset class="bulk-days"><legend>Days of the week</legend>' +
      '<div class="actions"><button type="button" class="secondary" data-all>Every day</button>' +
      '<button type="button" class="secondary" data-weekdays>Weekdays</button>' +
      '<button type="button" class="secondary" data-none>Clear days</button></div>' +
      week.map((day) => '<label><input type="checkbox" aria-label="' + days[day] + '" value="' + day + '">' + days[day].slice(0, 3) + '</label>').join('') +
      '</fieldset><div class="field-grid bulk-times"><label>Start <input type="time" name="start_time" required></label>' +
      '<label>End <input type="time" name="end_time" required></label>' +
      '<label>Slot minutes <input type="number" name="slot_minutes" min="5" max="120" value="20" required></label></div>',
      'Add to schedule', (body) => {
        const selectedDays = checks.filter((check) => check.checked).map((check) => Number(check.value));
        if (!selectedDays.length) throw new Error('Select at least one day.');
        const minutes = (time) => {
          const [hours, minutes] = time.split(':').map(Number);
          return hours * 60 + minutes;
        };
        const length = Number(body.slot_minutes);
        if (minutes(body.end_time) - minutes(body.start_time) < length) {
          throw new Error('The session must have room for at least one appointment.');
        }
        for (const day of selectedDays) {
          const rows = [...panel(day).querySelectorAll('.schedule-row')];
          if (rows.some((row) => {
            const [start, end] = row.querySelectorAll('input');
            return start.value && end.value && start.value < body.end_time && body.start_time < end.value;
          })) throw new Error(days[day] + ' already has a session that overlaps those hours.');
        }
        selectedDays.forEach((day) => {
          add(day, { ...body, slot_minutes: length });
          updateDay(day);
        });
        showDay(selectedDays[0]);
        changed();
        notice('Sessions added to the draft', 'Save the weekly schedule to update booking availability.');
      });
    const checks = [...bulk.querySelectorAll('input[type=checkbox]')];
    bulk.querySelector('[data-all]').onclick = () => checks.forEach((check) => { check.checked = true; });
    bulk.querySelector('[data-weekdays]').onclick = () => checks.forEach((check) => {
      check.checked = Number(check.value) >= 1 && Number(check.value) <= 5;
    });
    bulk.querySelector('[data-none]').onclick = () => checks.forEach((check) => { check.checked = false; });
  };
  form.addEventListener('input', event => {
    const day = event.target.closest('[data-weekday]');
    if (day) {
      updateDay(Number(day.dataset.weekday));
      changed();
    }
  });
  revert.onclick = () => {
    week.forEach(day => panel(day).querySelector('.schedule-rows').replaceChildren());
    savedSessions.forEach(session => add(session.weekday, session));
    week.forEach(updateDay);
    setDirty(false);
  };
  select.onchange = () => {
    const target = select.value;
    if (!dirty) {
      location.hash = 'schedules/' + target;
      return;
    }
    select.value = String(doctor.id);
    editor('Discard unsaved schedule edits?', '<p>Switching doctors will discard the current draft.</p>',
      'Discard and switch', () => { location.hash = 'schedules/' + target; });
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (save.disabled) return;
    const updated = [];
    for (const day of week) {
      for (const row of panel(day).querySelectorAll('.schedule-row')) {
        const [start, end, length] = row.querySelectorAll('input');
        const invalid = [start, end, length].find((input) => !input.validity.valid);
        if (invalid) {
          showDay(day);
          invalid.reportValidity();
          return;
        }
        if (start.value >= end.value) {
          showDay(day);
          $('schedule-error').textContent = days[day] + ' sessions must end after they start.';
          end.focus();
          return;
        }
        updated.push({ weekday: day, start_time: start.value, end_time: end.value, slot_minutes: Number(length.value) });
      }
    }
    const controls = [...form.querySelectorAll('input, select, button')];
    controls.forEach((control) => { control.disabled = true; });
    try {
      await api(doctorPath(doctor.id) + '/schedules', 'PUT', { sessions: updated });
      savedSessions = updated;
      if (form.isConnected) setDirty(false);
      if (current === version) notice('Weekly schedule saved', doctor.name + '’s new hours are available for future bookings.');
    } catch (err) {
      if (form.isConnected) $('schedule-error').textContent = err.message;
    } finally {
      controls.forEach((control) => { control.disabled = false; });
      save.disabled = revert.disabled = !dirty;
    }
  };
}

const sectionLabels = { appointments: 'Appointments', doctors: 'Doctors', schedules: 'Schedules', homepage: 'Homepage cards' };
function sectionFields(selected = []) {
  return '<fieldset class="settings-sections"><legend>Section access</legend>' +
    Object.entries(sectionLabels).map(([key, label]) => '<label><input type="checkbox" name="' + key + '"' +
      (selected.includes(key) ? ' checked' : '') + '>' + label + '</label>').join('') + '</fieldset>';
}
const selectedSections = body => Object.keys(sectionLabels).filter(section => body[section]);

function passwordEditor(account) {
  const reset = Boolean(account);
  editor(reset ? 'Reset password' : 'Change your password',
    (reset ? '<p>' + esc(account.email) + '</p>' : '') +
    '<label>Your current password<input required type="password" name="current" autocomplete="current-password"></label>' +
    '<label>New password<input required minlength="8" type="password" name="password" autocomplete="new-password"></label>' +
    '<p class="muted">Use uppercase, lowercase, a number and a symbol.</p>',
    reset ? 'Reset password' : 'Change password', async body => {
      await api('/admin/password', 'PUT', { ...body, ...(reset && { accountId: account.id }) });
      if (!reset) showSignIn('Password updated. Sign in with your new password.');
    }, reset ? ['Password reset', account.email + ' must sign in with the new password.'] : null);
}

async function settingsPage(current, session) {
  const accounts = session.managesAccess ? await api('/admin/access') : [];
  if (current !== version) return;
  view.innerHTML = header('Settings', '', '') +
    '<section class="panel account-settings" aria-labelledby="account-title">' +
      '<h2 id="account-title">Your account</h2><dl><dt>Account role</dt><dd>' +
      (session.managesAccess ? 'Administrator' : 'Staff member') +
      '</dd><dt>Workspace access</dt><dd class="account-links">' +
      Object.entries(sectionLabels).filter(([key]) => session.sections.includes(key))
        .map(([key, label]) => '<a href="#' + key + '">' + label + '</a>').join('') +
      '</dd></dl><div class="account-security"><div><h3>Password</h3>' +
      '<small>Changing your password will ask you to sign in again.</small></div>' +
      '<button id="own-password" class="secondary">Change your password</button></div></section>' +
    (session.managesAccess ? '<section class="panel"><div class="day-heading"><h2>Staff accounts</h2>' +
      '<button id="add-staff">Add staff login</button></div><ul class="staff-list">' +
      accounts.map(account => '<li><div><strong>' + esc(account.email) + '</strong><small>' +
        (account.sections ? account.sections.map(key => sectionLabels[key]).join(' · ') : 'Full administrator') +
        '</small></div><div class="actions">' +
        (account.sections ? '<button class="secondary" data-access="' + account.id + '">Edit access</button>' : '') +
        (account.id !== session.id ? '<button class="secondary" data-reset="' + account.id + '">Reset password</button>' : '') +
        '</div></li>').join('') + '</ul></section>' : '');
  $('own-password').onclick = () => passwordEditor();
  if (!session.managesAccess) return;
  $('add-staff').onclick = () => editor('Add staff login',
    '<label>Email<input required type="email" name="email" maxlength="120" autocomplete="off"></label>' +
    '<label>Initial password<input required minlength="8" type="password" name="password" autocomplete="new-password"></label>' +
    '<p class="muted">Use uppercase, lowercase, a number and a symbol.</p>' + sectionFields(),
    'Create login', body => api('/admin/access', 'POST', { email: body.email, password: body.password, sections: selectedSections(body) }),
    ['Staff login created', 'The account can sign in and use the selected sections.']);
  view.querySelectorAll('[data-access]').forEach(button => {
    const account = accounts.find(item => item.id === Number(button.dataset.access));
    button.onclick = () => editor('Edit section access', '<p>' + esc(account.email) + '</p>' +
      sectionFields(account.sections), 'Save access',
      body => api('/admin/access/' + account.id, 'PUT', { sections: selectedSections(body) }), 'Staff access updated');
  });
  view.querySelectorAll('[data-reset]').forEach(button => {
    button.onclick = () => passwordEditor(accounts.find(item => item.id === Number(button.dataset.reset)));
  });
}
function labelTable(table) {
  const headings = [...table.querySelectorAll('thead th')].map(cell => cell.textContent);
  table.querySelectorAll('tbody tr').forEach(row => {
    [...row.cells].forEach((cell, index) => { cell.dataset.label = headings[index] || ''; });
  });
}
async function render() {
  const current = ++version;
  const [section, argument] = location.hash.slice(1).split('/');
  view.inert = true;
  if (!view.firstElementChild) view.innerHTML = '<p class="muted">Loading…</p>';
  try {
    const session = await api('/admin/session');
    if (current !== version) return;
    const allowed = [...session.sections, 'settings'];
    const route = allowed.includes(section) ? section : allowed.includes('appointments') ? 'appointments' : allowed[0];
    if (route !== section) history.replaceState(null, '', '#' + route);
    $('admin-page-title').textContent = sectionLabels[route] || 'Settings';
    $('admin-role').textContent = session.managesAccess ? 'Administrator' : 'Staff member';
    const topAction = document.querySelector('.admin-top-action');
    topAction.hidden = !session.sections.includes('appointments') || route === 'appointments';
    document.querySelectorAll('.sidebar nav a').forEach(link => {
      link.hidden = !allowed.includes(link.hash.slice(1));
      if (link.hash === '#' + route) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    if (route === 'doctors') await doctorsPage(current);
    else if (route === 'settings') await settingsPage(current, session);
    else if (route === 'homepage') await homepagePage(current);
    else if (route === 'schedules') await schedules(current, argument);
    else await appointments(current);
    if (current !== version) return;
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      view.animate([{opacity:0.75, transform:"translateY(4px)"}, {opacity:1, transform:"none"}], {duration:180, easing:"ease-out"});
    }
    view.querySelectorAll('table').forEach(labelTable);
  } catch (err) {
    if (current !== version) return;
    view.innerHTML = '<p class="error" role="alert">' + esc(err.message) + '</p><div><button id="retry">Try again</button></div>';
    $('retry').onclick = render;
  } finally {
    if (current === version) view.inert = false;
  }
}
window.addEventListener('hashchange', () => {
  if (!sessionStorage.getItem(tokenKey)) return;
  setAdminMenu(false);
  window.scrollTo(0, 0);
  notice();
  render();
});
if (sessionStorage.getItem(tokenKey)) showWorkspace();
else showSignIn();

