// Shared by every page: API helper and login session (kept in localStorage).
const session = {
  get: () => {
    try {
      const saved = JSON.parse(localStorage.getItem('helix'));
      if (!saved) return null;
      const payload = JSON.parse(atob(saved.token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      if (Number(payload.exp) * 1000 > Date.now()) return saved;
    } catch { /* Discard invalid sessions. */ }
    localStorage.removeItem('helix');
    return null;
  },
  set: (s) => localStorage.setItem('helix', JSON.stringify(s)),
  clear: () => localStorage.removeItem('helix'),
};

async function api(method, url, body) {
  const s = session.get();
  let res, data;
  try {
    res = await fetch('/api' + url, {
      method,
      signal: AbortSignal.timeout(12000),
      headers: { 'Content-Type': 'application/json', ...(s && { Authorization: 'Bearer ' + s.token }) },
      body: body ? JSON.stringify(body) : undefined,
    });
    data = await res.json();
  } catch (cause) {
    if (res && !res.ok && cause instanceof SyntaxError) data = {};
    else throw new Error('The site could not get a response. Check your connection and try again.', { cause });
  }
  if (res.status === 401 && !url.startsWith('/auth/')) {
    const current = session.get();
    if (!current || current.token === s?.token) {
      session.clear();
      location.replace('/auth.html');
    }
  }
  if (!res.ok) {
    const error = new Error(data.error || 'Something went wrong.');
    error.status = res.status;
    throw error;
  }
  return data;
}

const home = (role) => (role === 'admin' ? '/admin/' : '/app.html');

// Theme management (light / dark)
const theme = {
  get: () => localStorage.getItem('helix-theme') || 'light',
  apply: (t) => {
    document.documentElement.setAttribute('data-theme', t);
    localStorage.setItem('helix-theme', t);
    document.querySelectorAll('.theme-toggle').forEach((btn) => {
      const isDark = t === 'dark';
      btn.setAttribute('aria-pressed', isDark);
      btn.setAttribute('title', isDark ? 'Switch to light mode' : 'Switch to dark mode');
      btn.innerHTML = isDark
        ? '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="4" stroke="currentColor" stroke-width="1.8"/><path d="M10 2v2M10 16v2M2 10h2M16 10h2M4.34 4.34l1.42 1.42M14.24 14.24l1.42 1.42M15.66 4.34l-1.42 1.42M5.76 14.24l-1.42 1.42" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
        : '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M17.2 12.6A7.5 7.5 0 0 1 7.4 2.8a7.5 7.5 0 1 0 9.8 9.8Z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    });
  },
  toggle: () => theme.apply(theme.get() === 'dark' ? 'light' : 'dark'),
};
theme.apply(theme.get());

function wireThemeToggles() {
  document.querySelectorAll('.theme-toggle').forEach((btn) => {
    btn.onclick = () => theme.toggle();
  });
  theme.apply(theme.get());
}
document.addEventListener('DOMContentLoaded', wireThemeToggles);

// Fills <nav id="nav"> according to whether someone is logged in.
function renderNav() {
  const s = session.get();
  const toggleBtn = `<button type="button" class="theme-toggle" aria-label="Toggle dark mode"></button>`;
  document.getElementById('nav').innerHTML = s
    ? `<a class="hide-sm" href="/#doctors">Doctors</a>
       <a class="hide-sm" href="/#how">How it works</a>
       ${toggleBtn}
       <a class="nav-user-pill" href="${home(s.role)}" title="Open ${s.role === 'admin' ? 'Admin Panel' : 'Patient Portal'}">
         <span class="nav-user-avatar">${docInitials(s.name || 'User')}</span>
         <span class="nav-user-name">${esc(s.name || (s.role === 'admin' ? 'Admin' : 'Patient'))}</span>
       </a>
       ${s.role === 'admin' ? '<a class="btn small" href="/admin/">Admin Panel</a>' : ''}
       <button type="button" class="nav-logout" id="logout">Log out</button>`
    : `<a class="hide-sm" href="/#doctors">Doctors</a>
       <a class="hide-sm" href="/#how">How it works</a>
       ${toggleBtn}
       <a href="/auth.html">Log in</a>
       <a class="btn small" href="/auth.html#register">Register</a>`;
  wireThemeToggles();
  const out = document.getElementById('logout');
  if (out) out.onclick = (e) => { e.preventDefault(); confirmLogout(); };
}
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Clean initials without "Dr." (e.g. Dr. Arun Kumar -> AK)
function docInitials(name) {
  const clean = String(name || '').replace(/^Dr\.?\s*/i, '').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (!parts.length) return 'DR';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

// Custom modern in-app toast notification
function toast(message, kind = 'ok', title = kind === 'err' ? 'Action could not be completed' : '') {
  let box = document.getElementById('toast-root');
  if (!box) {
    box = document.createElement('div');
    box.id = 'toast-root';
    box.className = 'toast-container';
    document.body.appendChild(box);
  }
  const el = document.createElement('div');
  el.className = `toast-item toast-${kind}`;
  el.setAttribute('role', kind === 'err' ? 'alert' : 'status');
  const icon = kind === 'err'
    ? '<svg width="18" height="18" viewBox="0 0 20 20" fill="none"><circle cx="10" cy="10" r="9" stroke="currentColor" stroke-width="1.8"/><path d="M10 6v5M10 14h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'
    : '<svg width="18" height="18" viewBox="0 0 20 20" fill="none"><circle cx="10" cy="10" r="9" stroke="currentColor" stroke-width="1.8"/><path d="M6 10l3 3 5-5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  el.innerHTML = `
    <span class="toast-icon">${icon}</span>
    <span class="toast-msg">${title ? `<strong class="toast-title">${esc(title)}</strong>` : ""}${esc(message)}</span>
    <button class="toast-close" type="button" aria-label="Dismiss notification">&times;</button>
  `;
  el.querySelector('.toast-close').onclick = () => el.remove();
  box.appendChild(el);
  setTimeout(() => {
    el.classList.add('toast-leaving');
    setTimeout(() => el.remove(), 250);
  }, 6500);
}

// Stylized medical portrait SVG for doctors (Apollo-style)
function docAvatarSvg(name, spec = '') {
  const ini = docInitials(name);
  const palettes = {
    Cardiology:      { bg: '#e8f3ec', fg: '#1a5632', coat: '#ffffff', accent: '#c8e2d0' },
    'General Medicine': { bg: '#eef3f8', fg: '#1e4b7a', coat: '#ffffff', accent: '#cadbeb' },
    Paediatrics:     { bg: '#fbf0e8', fg: '#9a4c16', coat: '#ffffff', accent: '#f4d8c2' },
    Orthopaedics:    { bg: '#eaf4f4', fg: '#1b6b6b', coat: '#ffffff', accent: '#c6e3e3' },
    Dermatology:     { bg: '#f6eff8', fg: '#743485', coat: '#ffffff', accent: '#e6cee9' },
    Neurology:       { bg: '#edf0fb', fg: '#2b3f8e', coat: '#ffffff', accent: '#ced6f4' },
    Gynaecology:     { bg: '#fbf0f4', fg: '#8a2c5a', coat: '#ffffff', accent: '#f5d1e1' },
  };
  const pal = palettes[spec] || { bg: '#e8f3ec', fg: '#1a5632', coat: '#ffffff', accent: '#c8e2d0' };

  return `
    <div class="apollo-portrait" style="background:${pal.bg};">
      <svg class="portrait-svg" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg">
        <circle cx="60" cy="60" r="58" fill="${pal.bg}"/>
        <!-- Lab coat & torso -->
        <path d="M22 120C22 92 38 82 60 82C82 82 98 92 98 120H22Z" fill="${pal.coat}" stroke="${pal.accent}" stroke-width="2"/>
        <!-- Shirt / tie / scrub -->
        <path d="M52 82L60 96L68 82H52Z" fill="${pal.fg}" fill-opacity="0.85"/>
        <path d="M48 82L60 102L72 82" stroke="${pal.accent}" stroke-width="2.5" stroke-linecap="round"/>
        <!-- Head -->
        <circle cx="60" cy="52" r="23" fill="#f6d3b8"/>
        <!-- Hair -->
        <path d="M37 50C37 36 46 29 60 29C74 29 83 36 83 50C83 44 76 35 60 35C44 35 37 44 37 50Z" fill="#2c2824"/>
        <!-- Stethoscope -->
        <path d="M42 90C42 104 50 112 60 112C70 112 78 104 78 90" stroke="${pal.fg}" stroke-width="3" stroke-linecap="round"/>
        <circle cx="60" cy="112" r="4.5" fill="${pal.fg}"/>
      </svg>
      <span class="portrait-initials" style="color:${pal.fg};">${ini}</span>
    </div>
  `;
}

function confirmLogout() {
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-labelledby', 'logout-title');
  dialog.innerHTML = '<form method="dialog"><h3 id="logout-title">Log out of Helix?</h3><p>You can sign in again to manage your appointments.</p><div class="dialog-actions"><button autofocus class="btn ghost" value="stay">Stay signed in</button><button class="btn" value="logout">Log out</button></div></form>';
  document.body.append(dialog);
  dialog.onclose = () => {
    dialog.remove();
    if (dialog.returnValue === 'logout') { session.clear(); location.href = '/'; }
  };
  dialog.showModal();
}
