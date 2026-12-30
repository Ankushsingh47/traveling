/* Wildroot — shared behaviour, API client & interactive page controllers */
(() => {
const $ = (s, e = document) => e.querySelector(s);
const $$ = (s, e = document) => [...e.querySelectorAll(s)];
const D = window.WR;
const U = D.U;
const STATIC = location.hash === '#static';
const IS_FILE = location.protocol === 'file:';
const qs = new URLSearchParams(location.search);
if (STATIC) document.body.classList.add('static', 'ready');

const fmt = (cur, n) => cur + Math.round(Number(n) || 0).toLocaleString(cur === '₹' ? 'en-IN' : 'en-US');
const arrow = (c = '#F4E8D6') => `<svg width="16" height="16" viewBox="0 0 16 16"><path d="M4 12L12 4M6 4h6v6" fill="none" stroke="${c}" stroke-width="1.7" stroke-linecap="round"/></svg>`;
const right = (c = '#F4E8D6') => `<svg width="16" height="16" viewBox="0 0 16 16"><path d="M3 8h10M9 4l4 4-4 4" fill="none" stroke="${c}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const initials = (n) => String(n || 'WR').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/* ---------- toast ---------- */
let toastWrap = null;
function toast(msg, kind = 'ok') {
  if (STATIC) return;
  if (!toastWrap) {
    toastWrap = document.createElement('div');
    toastWrap.className = 'wr-toast-wrap';
    toastWrap.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastWrap);
  }
  const el = document.createElement('div');
  el.className = `wr-toast ${kind}`;
  el.textContent = msg;
  toastWrap.appendChild(el);
  requestAnimationFrame(() => el.classList.add('in'));
  setTimeout(() => {
    el.classList.remove('in');
    setTimeout(() => el.remove(), 350);
  }, 3200);
}
window.WRtoast = toast;

/* ---------- API + localStorage fallback ---------- */
const LS_KEYS = {
  favs: 'wr_favs_v1',
  user: 'wr_file_user_v1',
  bookings: 'wr_file_bookings_v1',
  stays: 'wr_file_stays_v1',
  reviews: 'wr_file_reviews_v1',
  comments: 'wr_file_comments_v1',
};

function readLS(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}
function writeLS(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {}
}

async function api(url, opts = {}) {
  if (IS_FILE) throw Object.assign(new Error('Running in offline file:// mode'), { isOffline: true });
  const init = {
    method: opts.method || 'GET',
    credentials: 'same-origin',
    headers: { ...(opts.headers || {}) },
  };
  if (opts.body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }
  const res = await fetch(url, init);
  let data = {};
  try {
    data = await res.json();
  } catch {}
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

/* ---------- global auth & favorites state ---------- */
const state = {
  authLoaded: false,
  user: null,
  bookings: [],
  stayBookings: [],
  treesPlanted: 0,
  favorites: new Set(readLS(LS_KEYS.favs, [])),
  readyCallbacks: [],
};
window.WRstate = state;

function syncFavButtons() {
  $$('.fav[data-id]').forEach((btn) => {
    const on = state.favorites.has(btn.dataset.id);
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.setAttribute('aria-label', on ? 'Remove saved trip' : 'Save trip');
  });
  $$('[data-fav-btn]').forEach((btn) => {
    const on = state.favorites.has(btn.dataset.favBtn);
    btn.classList.toggle('on', on);
    btn.textContent = on ? 'Saved ✓' : 'Save trail';
  });
}

function updateNavAuthUI() {
  const acct = $('.acct');
  if (acct) {
    if (state.user) {
      acct.href = 'account.html';
      acct.classList.add('signed');
      acct.setAttribute('aria-label', `Account (${state.user.name})`);
      acct.title = `${state.user.name} — View account`;
      acct.textContent = initials(state.user.name);
    } else {
      acct.href = 'signin.html';
      acct.classList.remove('signed');
      acct.setAttribute('aria-label', 'Sign in');
      acct.title = 'Sign in';
      acct.innerHTML = `<svg width="18" height="18" viewBox="0 0 18 18"><circle cx="9" cy="6" r="3.2" fill="none" stroke="#F4E8D6" stroke-width="1.5"/><path d="M3 16c.6-3.2 3-5 6-5s5.4 1.8 6 5" fill="none" stroke="#F4E8D6" stroke-width="1.5" stroke-linecap="round"/></svg>`;
    }
  }

  const mnav = $('#mnav');
  if (mnav) {
    let mAcct = $('#mnav-acct', mnav);
    if (!mAcct) {
      mAcct = document.createElement('a');
      mAcct.id = 'mnav-acct';
      mnav.appendChild(mAcct);
    }
    mAcct.href = state.user ? 'account.html' : 'signin.html';
    mAcct.textContent = state.user ? `Account (${state.user.name.split(' ')[0]})` : 'Sign in';

    const curFile = location.pathname.split('/').pop() || 'index.html';
    $$('a', mnav).forEach((a) => {
      a.classList.toggle('cur', a.getAttribute('href') === curFile);
    });
  }
}

async function refreshAuth() {
  if (STATIC) return;
  try {
    if (IS_FILE) {
      const localUser = readLS(LS_KEYS.user, null);
      state.user = localUser;
      state.bookings = readLS(LS_KEYS.bookings, []);
      state.stayBookings = readLS(LS_KEYS.stays, []);
      if (localUser && Array.isArray(localUser.favorites)) {
        state.favorites = new Set([...state.favorites, ...localUser.favorites]);
      }
    } else {
      const data = await api('/api/auth/me');
      state.user = data.user || null;
      state.bookings = data.bookings || [];
      state.stayBookings = data.stayBookings || [];
      state.treesPlanted = data.treesPlanted || 0;
      if (state.user) {
        const guestFavs = readLS(LS_KEYS.favs, []);
        const missing = guestFavs.filter((id) => !(state.user.favorites || []).includes(id));
        if (missing.length) {
          const synced = await api('/api/favorites/sync', { method: 'POST', body: { favorites: guestFavs } });
          state.user.favorites = synced.favorites;
        }
        state.favorites = new Set(state.user.favorites || []);
        writeLS(LS_KEYS.favs, [...state.favorites]);
      }
    }
  } catch {
    state.user = null;
  }
  state.authLoaded = true;
  updateNavAuthUI();
  syncFavButtons();
  state.readyCallbacks.splice(0).forEach((fn) => fn());
}

function onAuthReady(fn) {
  if (state.authLoaded) fn();
  else state.readyCallbacks.push(fn);
}

async function toggleFavorite(tripId) {
  if (!tripId) return;
  const wasSaved = state.favorites.has(tripId);
  if (wasSaved) state.favorites.delete(tripId);
  else state.favorites.add(tripId);
  writeLS(LS_KEYS.favs, [...state.favorites]);
  syncFavButtons();

  if (state.user && !IS_FILE) {
    try {
      const res = await api('/api/favorites/toggle', { method: 'POST', body: { tripId } });
      state.favorites = new Set(res.favorites);
      writeLS(LS_KEYS.favs, res.favorites);
      syncFavButtons();
    } catch {}
  } else if (state.user && IS_FILE) {
    state.user.favorites = [...state.favorites];
    writeLS(LS_KEYS.user, state.user);
  }
  toast(wasSaved ? 'Removed from saved trails' : 'Saved to your trail wishlist');
}

/* ---------- leaves ---------- */
const leaf = (fill, vein, shade) => `<svg viewBox="0 0 120 220"><path d="M60 214 C60 170 60 120 60 30" stroke="${vein}" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M60 18 C108 50 116 128 62 196 C6 130 12 50 60 18Z" fill="${fill}"/><path d="M60 18 C108 50 116 128 62 196 C60 140 60 80 60 18Z" fill="${shade}" opacity=".35"/><path d="M60 30 L60 190 M60 60 L84 44 M60 84 L92 64 M60 108 L94 88 M60 132 L90 114 M60 156 L82 142 M60 72 L36 56 M60 96 L28 78 M60 120 L28 102 M60 144 L32 128" stroke="${vein}" stroke-width="1.6" fill="none" stroke-linecap="round" opacity=".7"/></svg>`;
const L = { g: leaf('#5E8C61', '#2A4D41', '#1F3D33'), b: leaf('#A26B45', '#4E2C1C', '#4E2C1C'), t: leaf('#D9B48C', '#875335', '#875335'), c: leaf('#F4E8D6', '#F4E8D6', '#F4E8D6') };
window.WRleaf = L;
$$('[data-leaf]').forEach((e) => (e.innerHTML = L[e.dataset.leaf]));

/* ---------- card templates ---------- */
const heart = `<svg width="18" height="18" viewBox="0 0 18 18"><path d="M9 15.5S2 11.4 2 6.6A3.6 3.6 0 0 1 9 5a3.6 3.6 0 0 1 7 1.6C16 11.4 9 15.5 9 15.5z" fill="none" stroke="#4E2C1C" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
const pin = `<svg width="14" height="14" viewBox="0 0 14 14"><path d="M7 13s4.5-4.2 4.5-7.4A4.5 4.5 0 0 0 2.5 5.6C2.5 8.8 7 13 7 13z" fill="none" stroke="#875335" stroke-width="1.3"/></svg>`;
const tripCard = (t) => {
  const saved = state.favorites.has(t.id);
  return `<article class="trip" data-id="${t.id}" data-ty="${t.ty}" data-reg="${t.reg}" data-lv="${t.lv}" data-d="${t.d}" data-p="${t.p}" data-name="${esc((t.t + ' ' + t.r + ' ' + t.c + ' ' + (t.guide || '')).toLowerCase())}"><a href="expedition.html?t=${t.id}" class="im"><img src="${U(t.img, 800)}" alt="${esc(t.t)}"><span class="chip lvl" style="background:rgba(250,244,234,.88);color:#4E2C1C">${t.lv}</span></a><button class="fav${saved ? ' on' : ''}" data-id="${t.id}" aria-pressed="${saved ? 'true' : 'false'}" aria-label="${saved ? 'Remove saved trip' : 'Save trip'}">${heart}</button><div class="body"><div class="loc">${pin}${t.r}, ${t.c} · ★ ${Number(t.rt).toFixed(1)}</div><h3><a href="expedition.html?t=${t.id}">${esc(t.t)}</a></h3><div class="facts"><span>${t.d} days</span><span>${t.km} km</span><span>Max 8</span></div><div class="foot"><div class="price">${fmt(t.cur, t.p)} <small>/ person</small></div><a href="booking.html?t=${t.id}" class="book" aria-label="Book ${esc(t.t)}">${arrow()}</a></div></div></article>`;
};
const stayCard = (s) => `<a class="stay" href="stay.html?s=${s.id}" data-ty="${s.ty}"><img src="${U(s.img, 900)}" alt="${esc(s.t)}"><div class="cap"><div><h4>${esc(s.t)}</h4><small>${s.r} · from ${s.p} / night</small></div><span class="go">${arrow('#4E2C1C')}</span></div></a>`;
const guideCard = (g, i) => `<div class="guide" data-r data-sp="${g[2]}" data-i="${i}" tabindex="0" role="button" aria-label="View profile for ${esc(g[0])}" style="transition-delay:${(i % 4) * 0.07}s"><div class="av" style="background:${g[4]}">${initials(g[0])}${L.c}</div><h4>${esc(g[0])}</h4><p>${esc(g[1])} · ${g[3]} yrs</p><div class="soc"><span data-gsoc="ig" title="Copy handle ${esc(g[6] || '')}" aria-label="Instagram handle"><svg width="16" height="16" viewBox="0 0 18 18"><rect x="2" y="2" width="14" height="14" rx="4" fill="none" stroke="#6B3F2A" stroke-width="1.5"/><circle cx="9" cy="9" r="3.2" fill="none" stroke="#6B3F2A" stroke-width="1.5"/></svg></span><span data-gsoc="mail" title="Ask to walk with ${esc(g[0])}" aria-label="Message guide"><svg width="16" height="16" viewBox="0 0 16 16"><path d="M2 4h12v8H2zM2 4l6 5 6-5" fill="none" stroke="#6B3F2A" stroke-width="1.4" stroke-linejoin="round"/></svg></span></div></div>`;
const postCard = (p, i) => `<a href="article.html?p=${p.id}" class="post" data-r data-cat="${p.cat}" style="transition-delay:${(i % 3) * 0.07}s"><div class="im"><img src="${U(p.img, 800)}" alt=""></div><div class="b"><div class="meta"><span class="chip">${p.cat}</span>${p.min} min read</div><h4>${esc(p.t)}</h4><span class="more">Read story${right('#6B3F2A')}</span></div></a>`;

/* ---------- page transition ---------- */
const pt = document.createElement('div');
pt.className = 'pt' + (STATIC ? '' : ' boot');
pt.innerHTML = `<svg viewBox="0 0 120 120"><path d="M60 112 C60 90 60 70 60 40" stroke="#D9B48C" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M60 70 C40 66 28 52 30 36 C46 38 58 50 60 70Z" fill="#6E9B6F"/><path d="M60 58 C80 54 92 40 90 24 C74 26 62 38 60 58Z" fill="#A8C79A"/></svg>`;
document.body.appendChild(pt);
const hasLoader = !!$('#loader');
if (hasLoader || STATIC) pt.classList.remove('boot');
else requestAnimationFrame(() => requestAnimationFrame(() => { pt.classList.remove('boot'); document.body.classList.add('ready'); }));
document.addEventListener('click', (e) => {
  if (e.defaultPrevented) return;
  const a = e.target.closest('a[href]');
  if (!a || STATIC || e.metaKey || e.ctrlKey || e.shiftKey || a.target || a.hasAttribute('download')) return;
  const href = a.getAttribute('href');
  if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:') || /^https?:/.test(href)) return;
  e.preventDefault();
  pt.classList.add('cover');
  setTimeout(() => (location.href = href), 580);
});
addEventListener('pageshow', (e) => { if (e.persisted) pt.classList.remove('cover'); });

/* ---------- loader (home only) ---------- */
if (hasLoader) {
  if (STATIC) $('#loader').remove();
  else addEventListener('load', () => setTimeout(() => { $('#loader')?.classList.add('out'); document.body.classList.add('ready'); }, 650));
  setTimeout(() => { document.body.classList.add('ready'); $('#loader')?.classList.add('out'); }, 3200);
}

/* ---------- reveal, counters, bars ---------- */
const countUp = (n) => {
  const to = +n.dataset.c, s = n.dataset.s || '', t0 = performance.now();
  if (STATIC) { n.textContent = to.toLocaleString('en-IN') + s; return; }
  const f = (x) => { const p = Math.min(1, (x - t0) / 1800); n.textContent = Math.round(to * (1 - Math.pow(1 - p, 4))).toLocaleString('en-IN') + (p === 1 ? s : ''); p < 1 && requestAnimationFrame(f); };
  requestAnimationFrame(f);
};
const io = new IntersectionObserver((es) => es.forEach((e) => {
  if (!e.isIntersecting) return;
  const t = e.target; t.classList.add('in');
  $$('.fill', t).forEach((f) => setTimeout(() => (f.style.width = f.style.getPropertyValue('--w')), 200));
  $$('[data-c]', t).forEach(countUp);
  $$('.donut [data-off]', t).forEach((c) => (c.style.strokeDashoffset = c.dataset.off));
  io.unobserve(t);
}), { threshold: 0.12 });
const observe = () => $$('[data-r]:not(.obs),.map:not(.obs),#cta:not(.obs)').forEach((el) => { el.classList.add('obs'); io.observe(el); });

/* ---------- nav, back-to-top, parallax ---------- */
const nav = $('#nav'); let last = 0;
const onS = () => {
  const y = scrollY;
  if (nav) {
    nav.classList.toggle('solid', y > 30);
    nav.classList.toggle('up', y > last && y > 500 && !document.body.classList.contains('mopen'));
  }
  last = y;
  const h = Math.max(1, document.documentElement.scrollHeight - innerHeight);
  const tt = $('#totop'); if (tt) { tt.classList.toggle('on', y > 800); $('.p', tt).style.setProperty('--o', 163 - 163 * Math.min(1, y / h)); }
  $$('[data-par] img,.ph.a img').forEach((im) => { const r = im.parentElement.getBoundingClientRect(); im.style.translate = `0 ${(r.top + r.height / 2 - innerHeight / 2) * -0.06}px`; im.style.scale = '1.12'; });
  const rp = $('#rprog');
  const prose = $('.prose');
  if (rp && prose) { const a = prose.getBoundingClientRect(); rp.style.width = Math.min(100, Math.max(0, (-a.top + innerHeight * 0.3) / a.height * 100)) + '%'; }
  $$('.toc a').forEach((a) => {
    const href = a.getAttribute('href');
    if (!href || href.length < 2 || !/^#[A-Za-z_][\w-]*$/.test(href)) return;
    const s = $(href);
    if (s) a.classList.toggle('on', s.getBoundingClientRect().top < innerHeight * 0.4 && s.getBoundingClientRect().bottom > 0);
  });
};
if (!STATIC) { addEventListener('scroll', onS, { passive: true }); onS(); }
addEventListener('mousemove', (e) => { const x = e.clientX / innerWidth - 0.5, y = e.clientY / innerHeight - 0.5; $$('.leaf[data-depth]').forEach((l) => { const d = +l.dataset.depth; l.style.translate = `${x * d}px ${y * d}px`; }); });

/* ---------- micro-interactions (re-bindable) ---------- */
const bind = () => {
  $$('.magnet:not(.b)').forEach((b) => { b.classList.add('b'); b.addEventListener('mousemove', (e) => { const r = b.getBoundingClientRect(); b.style.transform = `translate(${(e.clientX - r.left - r.width / 2) * 0.18}px,${(e.clientY - r.top - r.height / 2) * 0.3}px)`; }); b.addEventListener('mouseleave', () => (b.style.transform = '')); });
  $$('.cat:not(.b),.guide:not(.b),.post:not(.b),.proj:not(.b)').forEach((c) => { c.classList.add('b'); c.addEventListener('mousemove', (e) => { const r = c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5; c.style.transform = `perspective(900px) rotateY(${x * 7}deg) rotateX(${-y * 7}deg) translateY(-6px)`; }); c.addEventListener('mouseleave', () => (c.style.transform = '')); });
  $$('.fav:not(.b)').forEach((f) => {
    f.classList.add('b');
    f.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const card = f.closest('[data-id]');
      toggleFavorite(f.dataset.id || (card && card.dataset.id));
    };
  });
  $$('details:not(.b)').forEach((d) => {
    d.classList.add('b');
    const s = $('summary', d), c = $('.in', d);
    if (!s || !c) return;
    let anim = null;
    s.addEventListener('click', (e) => {
      if (STATIC) return;
      e.preventDefault();
      if (anim) anim.cancel();
      if (d.open) {
        anim = c.animate(
          [{ height: c.offsetHeight + 'px', opacity: 1, paddingBottom: '18px' }, { height: '0px', opacity: 0, paddingBottom: '0px' }],
          { duration: 360, easing: 'cubic-bezier(.16,1,.3,1)' }
        );
        anim.onfinish = () => { d.open = false; anim = null; };
      } else {
        d.open = true;
        const h = c.offsetHeight;
        anim = c.animate(
          [{ height: '0px', opacity: 0, paddingBottom: '0px' }, { height: h + 'px', opacity: 1, paddingBottom: '18px' }],
          { duration: 460, easing: 'cubic-bezier(.16,1,.3,1)' }
        );
        anim.onfinish = () => { anim = null; };
      }
    });
  });
  observe();
};

/* ---------- mobile menu ---------- */
const toggleMenu = (open) => {
  const next = open === undefined ? !document.body.classList.contains('mopen') : open;
  document.body.classList.toggle('mopen', next);
  document.body.style.overflow = next ? 'hidden' : '';
  $('#burger')?.setAttribute('aria-expanded', next ? 'true' : 'false');
};
$('#burger') && ($('#burger').onclick = () => toggleMenu());
$$('#mnav a').forEach((a) => a.addEventListener('click', () => toggleMenu(false)));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.classList.contains('mopen')) toggleMenu(false); });

/* ---------- newsletter forms (all pages) ---------- */
$$('form.news').forEach((form) => {
  form.removeAttribute('onsubmit');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('input[type="email"]', form);
    const btn = $('button', form);
    const email = (input?.value || '').trim();
    if (!EMAIL_RE.test(email)) {
      toast('Please enter a valid email address.', 'err');
      input?.focus();
      return;
    }
    const prevText = btn ? btn.innerHTML : '';
    if (btn) btn.disabled = true;
    try {
      let msg = 'Subscribed! See you on the trail next month.';
      if (!IS_FILE) {
        const res = await api('/api/newsletter', { method: 'POST', body: { email, sourcePage: location.pathname } });
        msg = res.message || msg;
      }
      input.value = '';
      input.placeholder = 'Thanks — see you on the trail!';
      toast(msg, 'ok');
    } catch (err) {
      toast(err.message || 'Could not subscribe right now.', 'err');
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = prevText; }
    }
  });
});

/* ---------- sliding pill helpers (tabs / toggles) ---------- */
const pill = (wrap, bgSel, off) => { const b = $('.on', wrap), bg = $(bgSel, wrap); if (!b || !bg) return; bg.style.width = b.offsetWidth + 'px'; bg.style.transform = `translateX(${b.offsetLeft - off}px)`; };
const tabs = $('#tabs');
if (tabs) {
  const panes = $$('.tabpane');
  $$('button', tabs).forEach((b) => (b.onclick = () => { $$('button', tabs).forEach((x) => x.classList.toggle('on', x === b)); panes.forEach((p, i) => p.classList.toggle('on', i == b.dataset.t)); pill(tabs, '.pillbg', 6); }));
  addEventListener('load', () => pill(tabs, '.pillbg', 6)); setTimeout(() => pill(tabs, '.pillbg', 6), 300);
}

let currentBilling = qs.get('billing') === 'yearly' ? 'yearly' : 'monthly';
const tog = $('#toggle');
if (tog) {
  const applyBilling = (btn) => {
    $$('button', tog).forEach((x) => x.classList.toggle('on', x === btn));
    pill(tog, '.k', 5);
    const m = +btn.dataset.m;
    currentBilling = m > 1 ? 'yearly' : 'monthly';
    $$('.pr[data-p]').forEach((p) => {
      const v = +p.dataset.p;
      if (!v) return;
      p.innerHTML = `₹${(v * m).toLocaleString('en-IN')}<small> / ${m > 1 ? 'year' : 'month'}</small>`;
    });
    // Sync Home plan links with selected billing
    $$('#plans a[href*="membership.html"]').forEach((a) => {
      const u = new URL(a.getAttribute('href'), location.href);
      u.searchParams.set('billing', currentBilling);
      a.setAttribute('href', u.pathname.split('/').pop() + u.search);
    });
  };
  $$('button', tog).forEach((b) => (b.onclick = () => applyBilling(b)));
  const initialBtn = $(`button[data-m="${currentBilling === 'yearly' ? 10 : 1}"]`, tog) || $('button.on', tog);
  if (initialBtn) applyBilling(initialBtn);
  addEventListener('load', () => pill(tog, '.k', 5)); setTimeout(() => pill(tog, '.k', 5), 300);
}

/* ---------- Guide modal (reusable on Home, About, and Guides) ---------- */
function ensureGuideModal() {
  let m = $('#gmodal');
  if (!m) {
    m = document.createElement('div');
    m.className = 'modal';
    m.id = 'gmodal';
    m.innerHTML = `<div class="mbox"><div class="av"></div><div class="tx"><button class="close" aria-label="Close">✕</button><span class="kicker" style="color:var(--b6)">Wildroot guide</span><h2 id="mn" style="font-size:34px;margin:10px 0 4px"></h2><p id="ms" style="color:var(--muted);font-size:14px"></p><p id="mb" style="margin:18px 0 18px"></p><div id="mtrails" style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:22px"></div><div style="display:flex;gap:10px;flex-wrap:wrap"><a id="gsee" href="expeditions.html" class="btn dark magnet">See their trails<span class="ic">${right('#4E2C1C')}</span></a><a id="gask" href="contact.html" class="btn ghost" style="color:var(--ink);box-shadow:inset 0 0 0 1.5px var(--sand)">Request guide</a></div></div></div>`;
    document.body.appendChild(m);
  }
  return m;
}

function openGuideModal(idx) {
  const d = D.guides[idx];
  if (!d) return;
  const m = ensureGuideModal();
  const av = $('.av', m);
  av.style.background = d[4];
  av.innerHTML = `${initials(d[0])}${L.c}`;
  $('#mn', m).textContent = d[0];
  $('#ms', m).textContent = `${d[1]} · ${d[3]} years guiding · ${d[6] || ''}`;
  $('#mb', m).textContent = d[5];

  const guideTrips = (d[8] || []).map((id) => D.trips.find((t) => t.id === id)).filter(Boolean);
  let trBox = $('#mtrails', m);
  if (!trBox) {
    trBox = document.createElement('div');
    trBox.id = 'mtrails';
    trBox.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin-bottom:20px';
    $('#mb', m).after(trBox);
  }
  trBox.innerHTML = guideTrips.map((t) => `<a href="expedition.html?t=${t.id}" class="chip" style="background:var(--sand);color:var(--b8)">${esc(t.t)} →</a>`).join('');

  const see = $('a[href*="expeditions.html"]', m);
  if (see) see.href = `expeditions.html?type=${encodeURIComponent(d[7] || 'all')}`;
  let ask = $('#gask', m);
  if (ask) ask.href = `contact.html?topic=${encodeURIComponent('Plan a trip')}&guide=${encodeURIComponent(d[0])}`;
  m.classList.add('on');
}

function wireGuideContainer(container) {
  if (!container) return;
  const m = ensureGuideModal();
  if (!m.dataset.wired) {
    m.dataset.wired = '1';
    m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('.close')) m.classList.remove('on'); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && m.classList.contains('on')) m.classList.remove('on'); });
  }
  container.addEventListener('click', (e) => {
    const soc = e.target.closest('[data-gsoc]');
    const g = e.target.closest('.guide');
    if (!g) return;
    const d = D.guides[+g.dataset.i];
    if (!d) return;
    if (soc) {
      e.stopPropagation();
      if (soc.dataset.gsoc === 'mail') {
        const href = `contact.html?topic=${encodeURIComponent('Plan a trip')}&guide=${encodeURIComponent(d[0])}`;
        pt.classList.add('cover');
        setTimeout(() => (location.href = href), 580);
      } else {
        const handle = d[6] || `@${d[0].toLowerCase().replace(/\s+/g, '.')}`;
        navigator.clipboard?.writeText(handle).catch(() => {});
        toast(`Copied ${d[0]}’s handle (${handle})`);
      }
      return;
    }
    openGuideModal(+g.dataset.i);
  });
  container.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      const g = e.target.closest('.guide');
      if (g) { e.preventDefault(); openGuideModal(+g.dataset.i); }
    }
  });
}

/* ================= PAGE: HOME ================= */
if ($('#mq')) {
  const P = ['Leave No Trace', 'Adventure Travel Trade Assoc.', 'Green Key Eco-Label', 'WWF Trail Partner', '1% for the Planet', 'Ecotourism Society of India'];
  const pi = `<svg width="16" height="16" viewBox="0 0 16 16"><path d="M8 15 C8 10 8 6 8 2 M8 9 C5 8 3 6 4 3 C6 4 8 6 8 9Z" fill="none" stroke="#D9B48C" stroke-width="1.4" stroke-linecap="round"/></svg>`;
  $('#mq').innerHTML = [...P, ...P].map((p) => `<span>${pi}${p}</span>`).join('');
}

const heroSearch = $('.hero form.search');
if (heroSearch) {
  heroSearch.removeAttribute('onsubmit');
  const [whereSel, whenSel, typeSel] = $$('select', heroSearch);
  if (whereSel) {
    const places = [...new Set(D.trips.map((t) => `${t.r}, ${t.c}`))];
    whereSel.innerHTML = `<option value="">Anywhere</option>` + places.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
  }
  if (whenSel) {
    const months = ['Any month', 'Feb 2027', 'Mar 2027', 'Apr 2027', 'May 2027', 'Jun 2027', 'Jul 2027', 'Sep 2027', 'Oct 2027'];
    whenSel.innerHTML = months.map((m) => `<option value="${m === 'Any month' ? '' : esc(m)}">${esc(m)}</option>`).join('');
  }
  if (typeSel) {
    typeSel.innerHTML = `<option value="all">All trail types</option><option value="forest">Forest walk</option><option value="mountain">Mountain trek</option><option value="wildlife">Wildlife safari</option><option value="water">Rivers & lakes</option>`;
  }
  heroSearch.addEventListener('submit', (e) => {
    e.preventDefault();
    const params = new URLSearchParams();
    if (whereSel?.value) params.set('where', whereSel.value);
    if (whenSel?.value) params.set('month', whenSel.value);
    if (typeSel?.value && typeSel.value !== 'all') params.set('type', typeSel.value);
    const dest = 'expeditions.html' + (params.toString() ? `?${params.toString()}` : '');
    if (STATIC) { location.href = dest; return; }
    pt.classList.add('cover');
    setTimeout(() => (location.href = dest), 580);
  });
}

if ($('#cats')) {
  const CATS = [
    ['photo', '1425913397330-cf8af2ff40a1', 'Forest trails', 'Shaded paths, old trees and birdsong.', '34 trails', 'M14 24 C14 17 14 11 14 5 M14 15 C9 14 6 10 7 6 C11 7 14 10 14 15Z', 'forest'],
    ['b', null, 'Mountain treks', 'Ridges, passes and big skies.', '22 trails', 'M3 23 L11 9 L15 15 L18 11 L25 23Z', 'mountain'],
    ['g', null, 'Wildlife walks', 'Tracking tahr, elephants and birds.', '18 trails', 'M7 16c0-4 3-7 7-7s7 3 7 7-3 6-7 6-7-2-7-6zM10 9l-2-4M18 9l2-4', 'wildlife'],
    ['t', null, 'Rivers & lakes', 'Kayak mornings, lakeside camps.', '15 trails', 'M3 12c3-3 5-3 8 0s5 3 8 0 5-3 6 0M3 18c3-3 5-3 8 0s5 3 8 0 5-3 6 0', 'water'],
    ['photo', '1487730116645-74489c95b41b', 'Wild camping', 'Canvas, campfires and starlight.', '21 trails', 'M4 23 L14 6 L24 23 M14 6 L14 23 M10 23 L14 16 L18 23', 'forest'],
    ['g', null, 'Birding days', 'Dawn walks with binoculars.', '12 trails', 'M5 15c3 0 5-2 7-5 1 4 4 6 9 6-2 4-6 6-10 6-4 0-6-3-6-7zM19 9l3-1', 'wildlife'],
  ];
  $('#cats').innerHTML = CATS.map((c, i) => `<a href="expeditions.html?type=${c[6]}" class="cat ${c[0]}" data-r style="transition-delay:${i * 0.06}s">${c[1] ? `<img src="${U(c[1], 900)}" alt="">` : ''}<span class="count">${c[4]}</span><span class="ci"><svg width="28" height="28" viewBox="0 0 28 28"><path d="${c[5]}" fill="none" stroke="#F4E8D6" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span><div><h3>${c[2]}</h3><p>${c[3]}</p></div></a>`).join('');
}

const sl = $('#slider');
if (sl) {
  sl.innerHTML = D.trips.slice(0, 7).map(tripCard).join('');
  $('#next').onclick = () => sl.scrollBy({ left: 400, behavior: 'smooth' });
  $('#prev').onclick = () => sl.scrollBy({ left: -400, behavior: 'smooth' });
  let dn = false, sx = 0, s0 = 0, moved = false;
  sl.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') return; dn = true; moved = false; sx = e.clientX; s0 = sl.scrollLeft; sl.style.scrollSnapType = 'none'; });
  addEventListener('pointermove', (e) => { if (dn) { if (Math.abs(e.clientX - sx) > 5) moved = true; sl.scrollLeft = s0 - (e.clientX - sx); } });
  addEventListener('pointerup', () => { if (!dn) return; dn = false; sl.style.scrollSnapType = ''; });
  sl.addEventListener('click', (e) => { if (moved) { e.preventDefault(); e.stopPropagation(); } }, true);
}

if ($('#guides')) {
  $('#guides').innerHTML = D.guides.slice(0, +($('#guides').dataset.n || 4)).map(guideCard).join('');
  wireGuideContainer($('#guides'));
}

if ($('#rvs')) {
  const R = [['“Our guide Anjali heard a bird before we saw anything and named it from one note. I’ve booked three more trails since.”', 'Riya S.', 'Shola Forest Traverse', '#35604F'], ['“Small group, honest pace, ridiculous views. The lake cabin breakfast alone is worth the trip.”', 'Marco L.', 'Lakes of the Dolomites', '#6B3F2A'], ['“I came alone and left with five friends and a photo of my ten saplings. Exactly what I needed.”', 'Aditi N.', 'Mist Meadow Camp', '#A26B45']];
  const stage = $('#rvs');
  stage.innerHTML = R.map((r) => `<div class="rv"><div><div class="stars" style="color:#A26B45;margin-bottom:14px">★★★★★</div><blockquote>${r[0]}</blockquote></div><div class="who"><i style="background:${r[3]}">${r[1][0]}</i><div><b>${r[1]}</b><small>${r[2]}</small></div></div></div>`).join('');
  let ri = 0, busy = false, paused = false;
  const rvs = $$('.rv', stage);
  const paint = () => rvs.forEach((c, i) => (c.className = 'rv p' + ((i - ri + 3) % 3)));
  paint();
  const step = (d) => {
    if (busy) return;
    if (d > 0) {
      busy = true;
      rvs[ri].classList.add('gone');
      setTimeout(() => { ri = (ri + 1) % 3; paint(); busy = false; }, 350);
    } else {
      ri = (ri + 2) % 3;
      paint();
    }
  };
  let timer = STATIC ? null : setInterval(() => { if (!paused) step(1); }, 6500);
  const resetTimer = () => {
    if (STATIC) return;
    clearInterval(timer);
    timer = setInterval(() => { if (!paused) step(1); }, 6500);
  };
  $('#rnext').onclick = () => { step(1); resetTimer(); };
  $('#rprev').onclick = () => { step(-1); resetTimer(); };
  stage.addEventListener('mouseenter', () => (paused = true));
  stage.addEventListener('mouseleave', () => (paused = false));
}

if ($('#posts')) $('#posts').innerHTML = D.posts.slice(0, +($('#posts').dataset.n || 3)).map(postCard).join('');

// Live impact hydration on Home & Impact page
if (!STATIC && !IS_FILE && ($('#impact') || $('.donut-wrap'))) {
  api('/api/impact').then((imp) => {
    const homeImp = $('#impact');
    if (homeImp) {
      const rows = $$('.bar .row', homeImp);
      const fills = $$('.bar .fill', homeImp);
      if (rows[0]) {
        rows[0].children[1].textContent = `${imp.treesPlanted.toLocaleString('en-IN')} / ${imp.treesGoal.toLocaleString('en-IN')}`;
        fills[0]?.style.setProperty('--w', `${imp.treesPct}%`);
        if (homeImp.classList.contains('in') && fills[0]) fills[0].style.width = `${imp.treesPct}%`;
      }
      const bExp = $('.bigs [data-c="2300"]', homeImp);
      if (bExp) {
        bExp.dataset.c = String(imp.explorersCount);
        if (homeImp.classList.contains('in')) bExp.textContent = imp.explorersCount.toLocaleString('en-IN') + '+';
      }
    }
    const impactStat = $('.feat [data-c="48210"]');
    if (impactStat) {
      impactStat.dataset.c = String(imp.treesPlanted);
      if (impactStat.closest('.in')) impactStat.textContent = imp.treesPlanted.toLocaleString('en-IN');
    }
  }).catch(() => {});
}

/* ================= PAGE: EXPEDITIONS ================= */
const tlist = $('#tlist');
if (tlist) {
  const PAGE_SIZE = 6;
  const CURR_RATE = { '₹': 0.012, '€': 1.08, '£': 1.27, $: 1 };
  const st = {
    ty: qs.get('type') || 'all',
    reg: qs.get('reg') || 'all',
    where: qs.get('where') || '',
    month: qs.get('month') || '',
    guide: qs.get('guide') || '',
    q: qs.get('q') || '',
    sort: qs.get('sort') || 'pop',
    saved: qs.get('saved') === '1',
    page: Math.max(1, Number.parseInt(qs.get('page'), 10) || 1),
  };

  // Inject Saved toggle + Clear filter helper cleanly into existing filter bar
  const ctrlBox = $('.fbar > div:last-child');
  if (ctrlBox && !$('#fsaved')) {
    const savedBtn = document.createElement('button');
    savedBtn.type = 'button';
    savedBtn.id = 'fsaved';
    savedBtn.className = 'fsaved' + (st.saved ? ' on' : '');
    savedBtn.innerHTML = `<svg width="15" height="15" viewBox="0 0 18 18"><path d="M9 15.5S2 11.4 2 6.6A3.6 3.6 0 0 1 9 5a3.6 3.6 0 0 1 7 1.6C16 11.4 9 15.5 9 15.5z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>Saved`;
    savedBtn.onclick = () => {
      st.saved = !st.saved;
      st.page = 1;
      savedBtn.classList.toggle('on', st.saved);
      apply();
    };
    ctrlBox.appendChild(savedBtn);
  }
  const emptyBox = $('#empty');
  if (emptyBox && !$('#clearFilters')) {
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.id = 'clearFilters';
    clearBtn.className = 'btn';
    clearBtn.style.marginTop = '22px';
    clearBtn.innerHTML = `Clear all filters<span class="ic">${right()}</span>`;
    clearBtn.onclick = () => {
      st.ty = 'all'; st.reg = 'all'; st.where = ''; st.month = ''; st.guide = ''; st.q = ''; st.sort = 'pop'; st.saved = false; st.page = 1;
      $$('#ftype button').forEach((x) => x.classList.toggle('on', x.dataset.v === 'all'));
      $('#freg').value = 'all';
      $('#fsort').value = 'pop';
      $('#fq').value = '';
      $('#fsaved')?.classList.remove('on');
      apply();
    };
    emptyBox.appendChild(clearBtn);
  }

  // Add Rating sort option
  if ($('#fsort') && !$('option[value="rating"]', $('#fsort'))) {
    const opt = document.createElement('option');
    opt.value = 'rating';
    opt.textContent = 'Highest rated';
    $('#fsort').appendChild(opt);
  }

  $('#fq').value = st.q || st.where || '';
  $('#freg').value = st.reg;
  $('#fsort').value = st.sort;

  const syncUrl = () => {
    if (STATIC) return;
    const p = new URLSearchParams();
    if (st.ty !== 'all') p.set('type', st.ty);
    if (st.reg !== 'all') p.set('reg', st.reg);
    if (st.where) p.set('where', st.where);
    if (st.month) p.set('month', st.month);
    if (st.guide) p.set('guide', st.guide);
    if (st.q) p.set('q', st.q);
    if (st.sort !== 'pop') p.set('sort', st.sort);
    if (st.saved) p.set('saved', '1');
    if (st.page > 1) p.set('page', String(st.page));
    const nextUrl = location.pathname + (p.toString() ? `?${p.toString()}` : '');
    history.replaceState(null, '', nextUrl);
  };

  const renderPager = (totalPages) => {
    const pager = $('.pager');
    if (!pager) return;
    if (totalPages <= 1) { pager.innerHTML = ''; return; }
    let html = `<button type="button" data-pg="${st.page - 1}" ${st.page <= 1 ? 'disabled' : ''} aria-label="Previous page">←</button>`;
    for (let i = 1; i <= totalPages; i++) {
      html += `<button type="button" class="${i === st.page ? 'on' : ''}" data-pg="${i}">${i}</button>`;
    }
    html += `<button type="button" data-pg="${st.page + 1}" ${st.page >= totalPages ? 'disabled' : ''} aria-label="Next page">→</button>`;
    pager.innerHTML = html;
    $$('button', pager).forEach((b) => {
      b.onclick = () => {
        const next = Number(b.dataset.pg);
        if (!next || next < 1 || next > totalPages || next === st.page) return;
        st.page = next;
        apply();
        tlist.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
    });
  };

  const apply = () => {
    let list = [...D.trips];
    if (st.ty !== 'all') list = list.filter((t) => t.ty === st.ty);
    if (st.reg !== 'all') list = list.filter((t) => t.reg === st.reg);
    if (st.where) list = list.filter((t) => `${t.r}, ${t.c}`.toLowerCase().includes(st.where.toLowerCase()));
    if (st.month) list = list.filter((t) => (t.months || []).some((m) => m.toLowerCase() === st.month.toLowerCase()));
    if (st.guide) list = list.filter((t) => (t.guide || '').toLowerCase().includes(st.guide.toLowerCase()));
    if (st.q) list = list.filter((t) => `${t.t} ${t.r} ${t.c} ${t.ty} ${t.lv} ${t.guide || ''}`.toLowerCase().includes(st.q.toLowerCase()));
    if (st.saved) list = list.filter((t) => state.favorites.has(t.id));

    if (st.sort === 'low') list.sort((a, b) => a.p * (CURR_RATE[a.cur] || 1) - b.p * (CURR_RATE[b.cur] || 1));
    else if (st.sort === 'short') list.sort((a, b) => a.d - b.d);
    else if (st.sort === 'long') list.sort((a, b) => b.d - a.d);
    else if (st.sort === 'rating') list.sort((a, b) => b.rt - a.rt);

    const total = list.length;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    st.page = Math.min(st.page, totalPages);
    const startIdx = (st.page - 1) * PAGE_SIZE;
    const pageItems = STATIC ? list : list.slice(startIdx, startIdx + PAGE_SIZE);

    tlist.innerHTML = pageItems.map(tripCard).join('');
    bind();
    syncFavButtons();

    const activeTags = [];
    if (st.where) activeTags.push(st.where);
    if (st.month) activeTags.push(st.month);
    if (st.guide) activeTags.push(`Guide: ${st.guide}`);
    if (st.saved) activeTags.push('Saved wishlist');
    const tagStr = activeTags.length ? ` · Filtered by ${activeTags.join(', ')}` : '';
    $('#rescount').textContent = total
      ? `Showing ${startIdx + 1}–${startIdx + pageItems.length} of ${total} expeditions${tagStr}`
      : `Showing 0 of ${D.trips.length} expeditions${tagStr}`;
    $('#empty').style.display = total ? 'none' : 'block';
    renderPager(STATIC ? 1 : totalPages);
    syncUrl();

    if (!STATIC) {
      $$('.trip', tlist).forEach((c, i) =>
        c.animate([{ opacity: 0, transform: 'translateY(24px)' }, { opacity: 1, transform: 'none' }], {
          duration: 550,
          delay: i * 40,
          easing: 'cubic-bezier(.16,1,.3,1)',
          fill: 'backwards',
        })
      );
    }
  };

  $$('#ftype button').forEach((b) => {
    b.classList.toggle('on', b.dataset.v === st.ty);
    b.onclick = () => {
      st.ty = b.dataset.v;
      st.guide = '';
      st.page = 1;
      $$('#ftype button').forEach((x) => x.classList.toggle('on', x === b));
      apply();
    };
  });
  $('#freg').onchange = (e) => { st.reg = e.target.value; st.page = 1; apply(); };
  $('#fsort').onchange = (e) => { st.sort = e.target.value; st.page = 1; apply(); };
  $('#fq').oninput = (e) => { st.q = e.target.value.trim(); st.where = ''; st.page = 1; apply(); };
  apply();
  onAuthReady(() => { if (st.saved) apply(); });
}

/* ================= PAGE: EXPEDITION DETAIL ================= */
const tdet = $('#tdetail');
if (tdet) {
  const tripId = qs.get('t') || D.trips[0].id;
  let t = D.trips.find((x) => x.id === tripId) || D.trips[0];

  const renderExpedition = (trip) => {
    t = trip;
    document.title = `${t.t} — Wildroot`;
    $$('[data-f]').forEach((el) => {
      const k = el.dataset.f;
      el.textContent = {
        t: t.t,
        loc: `${t.r}, ${t.c}`,
        lv: t.lv,
        d: `${t.d} days · ${t.d - 1} nights`,
        km: `${t.km} km`,
        price: fmt(t.cur, t.p),
        rt: `★ ${Number(t.rt).toFixed(1)}`,
        head: t.head || `${t.d} days of slow walking through ${t.r}, ${t.c}.`,
      }[k];
    });
    const overviewEl = $('div[data-r] .lead', tdet);
    if (overviewEl && t.overview) overviewEl.textContent = t.overview;

    $('#heroImg').src = U(t.img, 2000);
    const imgs = [t.img, ...t.g];
    $('#gal').innerHTML = imgs.slice(0, 5).map((g, i) => `<a data-i="${i}"><img src="${U(g, i ? 700 : 1300)}" alt="${esc(t.t)} photo ${i + 1}">${i === 4 ? '<span class="all">View all photos</span>' : ''}</a>`).join('');
    lightbox($$('#gal a'), imgs);

    // Highlights
    const hlWrap = $('.hl', tdet);
    if (hlWrap && Array.isArray(t.highlights)) {
      const leafIco = `<svg width="16" height="16" viewBox="0 0 16 16"><path d="M8 14 C8 10 8 6 8 2 M8 9 C5 8 3 6 4 3 C6 4 8 6 8 9Z" fill="none" stroke="#F4E8D6" stroke-width="1.4" stroke-linecap="round"/></svg>`;
      hlWrap.innerHTML = t.highlights.map((h) => `<div><i>${leafIco}</i><div><b>${esc(h[0])}</b><br><span style="color:var(--muted);font-size:14px">${esc(h[1])}</span></div></div>`).join('');
    }

    // Day-by-day itinerary
    const daysArr = Array.isArray(t.days) && t.days.length
      ? t.days
      : Array.from({ length: t.d }, (_, i) => [`Day ${i + 1} on the trail`, `Guided exploration in ${t.r}.`]);
    $('#days').innerHTML = daysArr.map((d, i) => `<div class="tl" data-d="${i + 1}"><h4>Day ${i + 1} — ${esc(d[0])}</h4><p>${esc(d[1])}</p></div>`).join('');

    // Interactive Trail Map matching t.d days
    const mapSvg = $('.map svg', tdet);
    if (mapSvg) {
      const count = daysArr.length;
      const pts = Array.from({ length: count }, (_, i) => {
        const prog = count === 1 ? 0.5 : i / (count - 1);
        const x = Math.round(70 + prog * 670);
        const y = Math.round(255 - Math.sin(prog * Math.PI * 1.6) * 85 - prog * 95);
        return [x, y];
      });
      const pathD = pts.reduce((acc, p, i) => (i === 0 ? `M${p[0]} ${p[1]}` : `${acc} L${p[0]} ${p[1]}`), '');
      mapSvg.innerHTML = `<rect width="800" height="360" fill="#DCE6D2"/><path d="M0 250 C120 210 200 300 330 260 S560 170 800 230 V360 H0Z" fill="#C7D8BB"/><path d="M0 120 C150 80 260 160 400 110 S650 40 800 90 V0 H0Z" fill="#E6EDDD"/><g fill="#A8C79A"><circle cx="90" cy="180" r="22"/><circle cx="120" cy="196" r="16"/><circle cx="520" cy="140" r="26"/><circle cx="560" cy="160" r="18"/><circle cx="680" cy="280" r="24"/><circle cx="300" cy="90" r="18"/></g><path class="trail" d="${pathD}" fill="none" stroke="#6B3F2A" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="1400"/>` +
        pts.map((p, i) => `<g class="wp${i === 0 ? ' active' : ''}" data-day="${i + 1}" tabindex="0" aria-label="Day ${i + 1}"><circle cx="${p[0]}" cy="${p[1]}" r="13" fill="#F4E8D6" stroke="#2A4D41" stroke-width="3"/><text x="${p[0]}" y="${p[1] + 4}" text-anchor="middle" font-family="Poppins" font-size="11" font-weight="700" fill="#2A4D41">${i + 1}</text></g>`).join('');

      const activateDay = (dayNum) => {
        $$('.wp', mapSvg).forEach((g) => g.classList.toggle('active', +g.dataset.day === dayNum));
        $$('#days .tl').forEach((tl) => tl.classList.toggle('active', +tl.dataset.d === dayNum));
      };
      $$('.wp', mapSvg).forEach((g) => {
        g.onclick = () => {
          const day = +g.dataset.day;
          activateDay(day);
          const tl = $(`#days .tl[data-d="${day}"]`);
          tl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        };
      });
      $$('#days .tl').forEach((tl) => {
        tl.style.cursor = 'pointer';
        tl.onclick = () => activateDay(+tl.dataset.d);
      });
    }

    // Inclusions / Exclusions
    const inex = $('.inex', tdet);
    if (inex && t.included && t.excluded) {
      inex.innerHTML = `<ul class="y">${t.included.map((x) => `<li>${esc(x)}</li>`).join('')}</ul><ul class="n">${t.excluded.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
    }

    // Reviews + Write Review Form
    const revsBlock = $('.revs', tdet)?.closest('.block');
    if (revsBlock) {
      const revs = t.reviews || [];
      $('h3', revsBlock).innerHTML = `Explorer reviews <span style="font-size:16px;color:var(--muted);font-weight:500">★ ${Number(t.rt).toFixed(1)} · ${t.reviewCount || 180 + revs.length} reviews</span>`;
      $('.revs', revsBlock).innerHTML = revs.map((r) => `<div class="rcard"><div class="stars" style="color:#A26B45">${'★'.repeat(r.rating || 5)}${'☆'.repeat(5 - (r.rating || 5))}</div><p style="margin-top:8px">${esc(r.text)}</p><div class="who"><i style="background:${r.color || '#35604F'}">${esc((r.name || 'E')[0])}</i><div><b>${esc(r.name)}</b><small>${esc(r.date)}</small></div></div></div>`).join('');

      if (!$('#revForm', revsBlock)) {
        const form = document.createElement('form');
        form.id = 'revForm';
        form.className = 'rev-form on-light';
        form.innerHTML = `<h4 style="font-size:19px;margin-bottom:8px">Walked this trail? Leave a review</h4><div style="display:flex;align-items:center;gap:12px;margin-bottom:10px"><span style="font-size:13px;color:var(--muted)">Your rating</span><div class="star-pick" id="starPick">${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="on" data-r="${n}" aria-label="${n} stars">★</button>`).join('')}</div></div><div style="display:grid;grid-template-columns:1fr;gap:10px"><label class="field"><span>Your name</span><input name="name" placeholder="Riya S." required></label><label class="field"><span>Your trail experience</span><textarea name="text" placeholder="Tell future explorers about the pace, guide, and landscape…" style="height:95px" required></textarea></label></div><div class="form-msg" id="revMsg"></div><div style="margin-top:14px"><button class="btn dark">Post review<span class="ic">${right('#4E2C1C')}</span></button></div>`;
        revsBlock.appendChild(form);

        let selectedRating = 5;
        $$('#starPick button', form).forEach((b) => {
          b.onclick = () => {
            selectedRating = +b.dataset.r;
            $$('#starPick button', form).forEach((x) => x.classList.toggle('on', +x.dataset.r <= selectedRating));
          };
        });

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const msgEl = $('#revMsg', form);
          msgEl.className = 'form-msg';
          const name = $('input[name="name"]', form).value.trim();
          const text = $('textarea[name="text"]', form).value.trim();
          try {
            let updatedTrip;
            if (IS_FILE) {
              const rev = { id: `rev-${Date.now()}`, name, date: 'Verified · Just now', rating: selectedRating, text, color: '#35604F' };
              t.reviews = [rev, ...(t.reviews || [])];
              updatedTrip = t;
            } else {
              const res = await api(`/api/trips/${t.id}/reviews`, { method: 'POST', body: { name, text, rating: selectedRating } });
              updatedTrip = res.trip;
            }
            form.reset();
            renderExpedition(updatedTrip);
            toast('Thank you — your review is now live!');
          } catch (err) {
            msgEl.textContent = err.message;
            msgEl.className = 'form-msg err';
          }
        });
      }
      if (state.user) {
        const revName = $('#revForm input[name="name"]', revsBlock);
        if (revName && !revName.value) revName.value = state.user.name;
      }
    }

    // Sidebar Departures, Member Discount, Save button & Booking Calc
    const depSel = $('.bookcard select', tdet);
    if (depSel && Array.isArray(t.departures)) {
      depSel.innerHTML = t.departures
        .map((dep) => `<option value="${esc(dep.id)}" ${dep.spotsLeft === 0 ? 'disabled' : ''}>${esc(dep.label)} · ${dep.spotsLeft === 0 ? 'Sold out' : `${dep.spotsLeft} spots left`}</option>`)
        .join('');
    }

    const bookcard = $('.bookcard', tdet);
    if (bookcard && !$('[data-fav-btn]', bookcard)) {
      const favBtn = document.createElement('button');
      favBtn.type = 'button';
      favBtn.dataset.favBtn = t.id;
      favBtn.className = 'btn ghost w100';
      favBtn.style.marginTop = '10px';
      favBtn.style.justifyContent = 'center';
      favBtn.onclick = () => toggleFavorite(t.id);
      $('#bookgo').after(favBtn);
      syncFavButtons();
    }

    let n = Math.max(1, Math.min(8, Number.parseInt(qs.get('n'), 10) || 2));
    const calc = () => {
      const planPct = state.user?.membership === 'family' ? 15 : state.user?.membership === 'trail' ? 10 : 0;
      $('#gn').textContent = n;
      const sub = t.p * n;
      const disc = planPct ? Math.round(sub * (planPct / 100)) : 0;
      const net = sub - disc;
      const fee = Math.round(net * 0.05);
      $('#s1').textContent = `${fmt(t.cur, t.p)} × ${n}`;
      $('#s1v').textContent = fmt(t.cur, sub);
      let discRow = $('#sdiscRow');
      if (disc > 0) {
        if (!discRow) {
          discRow = document.createElement('div');
          discRow.id = 'sdiscRow';
          $('#s2v').parentElement.before(discRow);
        }
        discRow.innerHTML = `<span>Member discount (${planPct}%)</span><span>−${fmt(t.cur, disc)}</span>`;
      } else if (discRow) {
        discRow.remove();
      }
      $('#s2v').textContent = fmt(t.cur, fee);
      $('#stot').textContent = fmt(t.cur, net + fee);
      const depParam = depSel?.value ? `&dep=${encodeURIComponent(depSel.value)}` : '';
      $('#bookgo').href = `booking.html?t=${t.id}&n=${n}${depParam}`;
    };
    $('#gm').onclick = () => { n = Math.max(1, n - 1); calc(); };
    $('#gp').onclick = () => { n = Math.min(8, n + 1); calc(); };
    if (depSel) depSel.onchange = calc;
    calc();
    onAuthReady(calc);

    $('#similar').innerHTML = D.trips
      .filter((x) => x.id !== t.id && x.ty === t.ty)
      .concat(D.trips.filter((x) => x.id !== t.id && x.ty !== t.ty))
      .slice(0, 3)
      .map(tripCard)
      .join('');
    bind();
    syncFavButtons();
  };

  renderExpedition(t);
  if (!STATIC && !IS_FILE) {
    api(`/api/trips/${t.id}`).then((res) => { if (res.trip) renderExpedition(res.trip); }).catch(() => {});
  }
}

/* ================= PAGE: STAYS ================= */
if ($('#staylist')) {
  const slist = $('#staylist');
  slist.innerHTML = D.stays.map(stayCard).join('');
  $$('#stype button').forEach((b) => (b.onclick = () => {
    const val = b.dataset.v;
    $$('#stype button').forEach((x) => x.classList.toggle('on', x === b));
    slist.classList.toggle('filtered', val !== 'all');
    $$('#staylist .stay').forEach((s) => {
      const ok = val === 'all' || s.dataset.ty === val;
      s.style.display = ok ? '' : 'none';
      if (ok && !STATIC) s.animate([{ opacity: 0, transform: 'scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: 480, easing: 'cubic-bezier(.16,1,.3,1)' });
    });
  }));
}

/* ================= PAGE: STAY DETAIL ================= */
if ($('#sdetail')) {
  const s = D.stays.find((x) => x.id === qs.get('s')) || D.stays[0];
  document.title = `${s.t} — Wildroot Eco Stays`;
  $$('[data-s]').forEach((el) => (el.textContent = { t: s.t, r: s.r, p: s.p, ty: s.ty, rt: `★ ${s.rt.toFixed(1)}` }[el.dataset.s]));
  const descP = $('div[data-r] .lead', $('#sdetail'));
  if (descP && s.desc) descP.textContent = s.desc;

  $('#heroImg').src = U(s.img, 2000);
  const imgs = [s.img, ...s.g];
  $('#gal').innerHTML = imgs.slice(0, 5).map((g, i) => `<a data-i="${i}"><img src="${U(g, i ? 700 : 1300)}" alt="${esc(s.t)} photo ${i + 1}">${i === 4 ? '<span class="all">View all photos</span>' : ''}</a>`).join('');
  lightbox($$('#gal a'), imgs);

  const cur = s.cur || '₹';
  const basePrice = s.priceNum || 4200;
  const ROOM_TIERS = [
    { id: 'forest_nook', mult: 1.0 },
    { id: 'canopy_suite', mult: 1.4 },
    { id: 'family_cabin', mult: 1.85 },
  ];
  let selectedRoomIdx = 0;

  const roomEls = $$('.rooms .room', $('#sdetail'));
  roomEls.forEach((el, idx) => {
    const tier = ROOM_TIERS[idx] || ROOM_TIERS[0];
    const pr = $('.pr', el);
    if (pr) {
      const nightly = Math.round(basePrice * tier.mult);
      pr.innerHTML = `${fmt(cur, nightly)}<small>per night</small>`;
    }
    const badge = document.createElement('span');
    badge.className = 'rsel';
    badge.textContent = idx === 0 ? '✓ Selected room' : 'Click to select';
    $('div:nth-child(2)', el)?.appendChild(badge);
    if (idx === 0) el.classList.add('selected');

    el.onclick = () => {
      selectedRoomIdx = idx;
      roomEls.forEach((r, j) => {
        r.classList.toggle('selected', j === idx);
        const rs = $('.rsel', r);
        if (rs) rs.textContent = j === idx ? '✓ Selected room' : 'Click to select';
      });
      updateStayQuote();
    };
  });

  const sb = $('.bookcard', $('#sdetail'));
  const dateInputs = $$('input[type="date"]', sb);
  const checkInEl = dateInputs[0];
  const checkOutEl = dateInputs[1];
  const guestSel = $('select', sb);
  const sumBox = $('.sum', sb);
  const actionBtn = $('a.btn, button.btn', sb);

  // Replace link with interactive availability + booking flow
  const statusEl = document.createElement('div');
  statusEl.className = 'stay-status';
  sumBox.after(statusEl);

  const guestFormWrap = document.createElement('div');
  guestFormWrap.id = 'stayGuestWrap';
  guestFormWrap.style.display = 'none';
  guestFormWrap.innerHTML = `<label class="field"><span>Your name</span><input id="sgName" placeholder="Aditi Nair"></label><label class="field"><span>Email</span><input id="sgEmail" type="email" placeholder="you@example.com"></label><label class="field"><span>Phone</span><input id="sgPhone" placeholder="+91 98450 00000"></label><button type="button" id="sgConfirm" class="btn w100" style="margin-top:16px">Confirm stay reservation<span class="ic">${right()}</span></button>`;
  actionBtn.after(guestFormWrap);

  const bigPriceEl = $('.big span[data-s="p"]', sb);
  const updateStayQuote = () => {
    const tier = ROOM_TIERS[selectedRoomIdx] || ROOM_TIERS[0];
    const nightly = Math.round(basePrice * tier.mult);
    if (bigPriceEl) bigPriceEl.textContent = fmt(cur, nightly);

    const d1 = new Date(`${checkInEl.value}T00:00:00Z`);
    const d2 = new Date(`${checkOutEl.value}T00:00:00Z`);
    const nights = Math.round((d2 - d1) / (1000 * 60 * 60 * 24));
    if (!Number.isFinite(nights) || nights < 1) {
      sumBox.innerHTML = `<div><span>Check-out must be after check-in</span><span>—</span></div>`;
      return null;
    }
    const sub = nightly * nights;
    const pct = state.user?.membership === 'family' ? 15 : state.user?.membership === 'trail' ? 10 : 0;
    const disc = pct ? Math.round(sub * (pct / 100)) : 0;
    const tot = sub - disc;
    sumBox.innerHTML = `<div><span>${fmt(cur, nightly)} × ${nights} ${nights === 1 ? 'night' : 'nights'}</span><span>${fmt(cur, sub)}</span></div>${disc ? `<div><span>Member discount (${pct}%)</span><span>−${fmt(cur, disc)}</span></div>` : ''}<div class="tot"><span>Total (pay at stay)</span><span>${fmt(cur, tot)}</span></div>`;
    return { nightly, nights, tot, roomId: tier.id };
  };

  checkInEl.onchange = () => { statusEl.className = 'stay-status'; guestFormWrap.style.display = 'none'; updateStayQuote(); };
  checkOutEl.onchange = () => { statusEl.className = 'stay-status'; guestFormWrap.style.display = 'none'; updateStayQuote(); };
  guestSel.onchange = () => { statusEl.className = 'stay-status'; updateStayQuote(); };
  updateStayQuote();
  onAuthReady(() => {
    updateStayQuote();
    if (state.user) {
      if ($('#sgName') && !$('#sgName').value) $('#sgName').value = state.user.name;
      if ($('#sgEmail') && !$('#sgEmail').value) $('#sgEmail').value = state.user.email;
      if ($('#sgPhone') && !$('#sgPhone').value) $('#sgPhone').value = state.user.phone || '';
    }
  });

  if (actionBtn) {
    actionBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      const q = updateStayQuote();
      if (!q) {
        statusEl.textContent = 'Please select a valid check-out date after check-in.';
        statusEl.className = 'stay-status err';
        return;
      }
      statusEl.textContent = 'Checking live availability…';
      statusEl.className = 'stay-status ok';
      try {
        let available = true, message = `Available — rooms open for ${q.nights} nights!`;
        if (!IS_FILE) {
          const res = await api(`/api/stays/${s.id}/check-availability`, {
            method: 'POST',
            body: { roomId: q.roomId, checkIn: checkInEl.value, checkOut: checkOutEl.value, guests: guestSel.value },
          });
          available = res.available;
          message = res.message;
        }
        statusEl.textContent = message;
        statusEl.className = `stay-status ${available ? 'ok' : 'err'}`;
        guestFormWrap.style.display = available ? 'block' : 'none';
      } catch (err) {
        statusEl.textContent = err.message;
        statusEl.className = 'stay-status err';
        guestFormWrap.style.display = 'none';
      }
    });
  }

  $('#sgConfirm')?.addEventListener('click', async () => {
    const q = updateStayQuote();
    if (!q) return;
    const name = $('#sgName').value.trim();
    const email = $('#sgEmail').value.trim();
    const phone = $('#sgPhone').value.trim();
    if (name.length < 2 || !EMAIL_RE.test(email) || phone.replace(/\D/g, '').length < 7) {
      statusEl.textContent = 'Please enter a valid name, email, and phone number.';
      statusEl.className = 'stay-status err';
      return;
    }
    try {
      let ref = `WR-STAY-${Math.floor(100000 + Math.random() * 899999)}`;
      if (IS_FILE) {
        const list = readLS(LS_KEYS.stays, []);
        list.unshift({ ref, stayId: s.id, stayTitle: s.t, checkIn: checkInEl.value, checkOut: checkOutEl.value, total: q.tot, currency: cur, status: 'confirmed' });
        writeLS(LS_KEYS.stays, list);
      } else {
        const res = await api(`/api/stays/${s.id}/book`, {
          method: 'POST',
          body: { roomId: q.roomId, checkIn: checkInEl.value, checkOut: checkOutEl.value, guests: guestSel.value, name, email, phone },
        });
        ref = res.reservation.ref;
      }
      guestFormWrap.style.display = 'none';
      statusEl.innerHTML = `Reservation confirmed! Ref <b>${esc(ref)}</b> · ${q.nights} nights (${fmt(cur, q.tot)} payable on arrival).`;
      statusEl.className = 'stay-status ok';
      toast(`Stay reserved (${ref})`);
    } catch (err) {
      statusEl.textContent = err.message;
      statusEl.className = 'stay-status err';
    }
  });

  $('#more').innerHTML = D.stays.filter((x) => x.id !== s.id).slice(0, 3).map(stayCard).join('');
}

/* ================= PAGE: GUIDES ================= */
if ($('#glist')) {
  const glist = $('#glist');
  glist.innerHTML = D.guides.map(guideCard).join('');
  $$('#gfilter button').forEach((b) => (b.onclick = () => {
    $$('#gfilter button').forEach((x) => x.classList.toggle('on', x === b));
    $$('#glist .guide').forEach((g) => {
      const ok = b.dataset.v === 'all' || g.dataset.sp === b.dataset.v;
      g.classList.toggle('hide', !ok);
      if (ok && !STATIC) g.animate([{ opacity: 0, transform: 'translateY(20px)' }, { opacity: 1, transform: 'none' }], { duration: 480, easing: 'cubic-bezier(.16,1,.3,1)' });
    });
  }));
  wireGuideContainer(glist);
}

/* ================= PAGE: IMPACT ================= */
if ($('.donut-wrap')) {
  const donut = $('.donut');
  const circles = $$('circle', donut);
  const legends = $$('.legend > div');
  const setActiveSlice = (idx) => {
    donut.classList.toggle('dim', idx !== null);
    circles.forEach((c, i) => c.classList.toggle('on', i === idx));
    legends.forEach((l, i) => l.classList.toggle('on', i === idx));
  };
  circles.forEach((c, i) => {
    c.addEventListener('mouseenter', () => setActiveSlice(i));
    c.addEventListener('mouseleave', () => setActiveSlice(null));
    c.addEventListener('click', () => setActiveSlice(c.classList.contains('on') ? null : i));
  });
  legends.forEach((l, i) => {
    l.addEventListener('mouseenter', () => setActiveSlice(i));
    l.addEventListener('mouseleave', () => setActiveSlice(null));
    l.addEventListener('click', () => setActiveSlice(l.classList.contains('on') ? null : i));
  });
  const repLink = $('a[href="journal.html"]', $('.impact')?.closest('.sec'));
  if (repLink && repLink.textContent.includes('full report')) repLink.href = 'article.html?p=saplings';
}

/* ================= PAGE: MEMBERSHIP ================= */
if ($('.ctable')) {
  const planLinks = $$('.plans .plan a.btn');
  const syncMemberButtons = () => {
    const activeTier = state.user?.membership || null;
    planLinks.forEach((a) => {
      const card = a.closest('.plan');
      const h3 = $('h3', card)?.textContent?.toLowerCase() || '';
      const planId = h3.includes('family') ? 'family' : h3.includes('trail') ? 'trail' : 'seedling';
      a.dataset.plan = planId;
      if (state.user && activeTier === planId) {
        a.innerHTML = `Active plan ✓<span class="ic">${right(planId === 'trail' ? '#F4E8D6' : '#4E2C1C')}</span>`;
        a.href = 'account.html';
      } else if (planId === 'seedling') {
        a.href = state.user ? 'account.html' : 'signin.html?mode=signup';
      }
    });
  };

  const openMembershipModal = (planId) => {
    const plan = D.plans[planId] || D.plans.trail;
    const price = currentBilling === 'yearly' ? plan.yearlyPrice : plan.monthlyPrice;
    let modal = $('#memModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'memModal';
      modal.className = 'wr-modal';
      document.body.appendChild(modal);
    }
    const needAuth = !state.user;
    modal.innerHTML = `<div class="wr-dialog on-light"><button class="close" aria-label="Close">✕</button><span class="kicker">${esc(plan.badge)}</span><h2 style="font-size:32px;margin:8px 0 4px">${esc(plan.name)}</h2><p style="color:var(--muted);font-size:14px;margin-bottom:18px">₹${price.toLocaleString('en-IN')} / ${currentBilling === 'yearly' ? 'year' : 'month'} · ${plan.discountPct}% off every expedition · cancel anytime</p><form id="memForm" novalidate>${needAuth ? `<div style="padding:14px;border-radius:16px;background:var(--sand);margin-bottom:12px;font-size:13px"><b>Create your explorer account</b> (or <a href="signin.html?redirect=${encodeURIComponent(`membership.html?plan=${planId}&billing=${currentBilling}`)}" style="text-decoration:underline;font-weight:600">sign in first</a>)</div><label class="field"><span>Full name</span><input name="name" placeholder="Aditi Nair" required></label><div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><label class="field"><span>Email</span><input name="email" type="email" placeholder="you@example.com" required></label><label class="field"><span>Password</span><input name="password" type="password" placeholder="Min 6 chars" required></label></div>` : `<div style="padding:12px 16px;border-radius:14px;background:var(--sand);font-size:14px;margin-bottom:12px">Activating for <b>${esc(state.user.name)}</b> (${esc(state.user.email)})</div>`}<label class="field"><span>Card number (test mode)</span><input name="card" placeholder="1234 5678 9012 3456" inputmode="numeric" required></label><div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><label class="field"><span>Expiry</span><input name="expiry" placeholder="MM / YY" required></label><label class="field"><span>CVC</span><input name="cvc" placeholder="123" inputmode="numeric" required></label></div><div class="form-msg" id="memMsg"></div><button class="btn dark w100" style="margin-top:18px">Activate ${esc(plan.name)} · ₹${price.toLocaleString('en-IN')}<span class="ic">${right('#4E2C1C')}</span></button></form></div>`;
    modal.classList.add('on');

    $('.close', modal).onclick = () => modal.classList.remove('on');
    modal.onclick = (e) => { if (e.target === modal) modal.classList.remove('on'); };

    const cardInp = $('input[name="card"]', modal);
    const expInp = $('input[name="expiry"]', modal);
    cardInp?.addEventListener('input', () => {
      const d = cardInp.value.replace(/\D/g, '').slice(0, 19);
      cardInp.value = d.replace(/(\d{4})(?=\d)/g, '$1 ');
    });
    expInp?.addEventListener('input', () => {
      const d = expInp.value.replace(/\D/g, '').slice(0, 4);
      expInp.value = d.length > 2 ? `${d.slice(0, 2)} / ${d.slice(2)}` : d;
    });

    $('#memForm', modal).addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.target;
      const msgEl = $('#memMsg', form);
      msgEl.className = 'form-msg';
      const cardNumber = $('input[name="card"]', form).value;
      const expiry = $('input[name="expiry"]', form).value;
      const cvc = $('input[name="cvc"]', form).value;
      try {
        if (needAuth) {
          const name = $('input[name="name"]', form).value.trim();
          const email = $('input[name="email"]', form).value.trim();
          const password = $('input[name="password"]', form).value;
          if (IS_FILE) {
            const u = { id: 'usr-local', name, email, membership: planId, billing: currentBilling, favorites: [...state.favorites] };
            writeLS(LS_KEYS.user, u);
            state.user = u;
          } else {
            const reg = await api('/api/auth/register', { method: 'POST', body: { name, email, password, favorites: [...state.favorites] } });
            state.user = reg.user;
          }
        }
        if (IS_FILE) {
          state.user.membership = planId;
          state.user.billing = currentBilling;
          writeLS(LS_KEYS.user, state.user);
        } else {
          const sub = await api('/api/membership/subscribe', {
            method: 'POST',
            body: { plan: planId, billing: currentBilling, cardNumber, expiry, cvc },
          });
          state.user = sub.user;
        }
        updateNavAuthUI();
        syncMemberButtons();
        modal.classList.remove('on');
        toast(`${plan.name} activated! Your expedition discount (${plan.discountPct}%) is live.`);
      } catch (err) {
        msgEl.textContent = err.message;
        msgEl.className = 'form-msg err';
      }
    });
  };

  planLinks.forEach((a) => {
    a.addEventListener('click', (e) => {
      const planId = a.dataset.plan;
      if (planId === 'trail' || planId === 'family') {
        if (state.user && state.user.membership === planId) return;
        e.preventDefault();
        openMembershipModal(planId);
      }
    });
  });

  syncMemberButtons();
  onAuthReady(syncMemberButtons);
  const autoPlan = qs.get('plan');
  if (!STATIC && (autoPlan === 'trail' || autoPlan === 'family')) {
    setTimeout(() => openMembershipModal(autoPlan), 500);
  }
}

/* ================= PAGE: JOURNAL ================= */
if ($('#plist')) {
  const PAGE_SIZE = 6;
  let cat = 'all', page = 1;
  // Ensure Night walks chip exists
  const pcat = $('#pcat');
  if (pcat && !$('button[data-v="Night walks"]', pcat)) {
    const nwBtn = document.createElement('button');
    nwBtn.dataset.v = 'Night walks';
    nwBtn.textContent = 'Night walks';
    pcat.appendChild(nwBtn);
  }

  const renderJournal = () => {
    let list = D.posts.slice(1);
    if (cat !== 'all') list = list.filter((p) => p.cat === cat);
    const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    page = Math.min(page, totalPages);
    const start = (page - 1) * PAGE_SIZE;
    const items = STATIC ? list : list.slice(start, start + PAGE_SIZE);
    $('#plist').innerHTML = items.map(postCard).join('');
    bind();

    const pager = $('.pager');
    if (pager) {
      if (totalPages <= 1) { pager.innerHTML = ''; }
      else {
        let html = `<button type="button" data-pg="${page - 1}" ${page <= 1 ? 'disabled' : ''}>←</button>`;
        for (let i = 1; i <= totalPages; i++) html += `<button type="button" class="${i === page ? 'on' : ''}" data-pg="${i}">${i}</button>`;
        html += `<button type="button" data-pg="${page + 1}" ${page >= totalPages ? 'disabled' : ''}>→</button>`;
        pager.innerHTML = html;
        $$('button', pager).forEach((b) => (b.onclick = () => {
          const nxt = Number(b.dataset.pg);
          if (!nxt || nxt < 1 || nxt > totalPages || nxt === page) return;
          page = nxt;
          renderJournal();
          $('#plist').scrollIntoView({ behavior: 'smooth', block: 'start' });
        }));
      }
    }
  };

  $$('#pcat button').forEach((b) => (b.onclick = () => {
    $$('#pcat button').forEach((x) => x.classList.toggle('on', x === b));
    cat = b.dataset.v;
    page = 1;
    renderJournal();
  }));
  renderJournal();
}

/* ================= PAGE: ARTICLE ================= */
if ($('#article')) {
  const p = D.posts.find((x) => x.id === qs.get('p')) || D.posts[0];
  document.title = `${p.t} — Wildroot Journal`;
  $$('[data-p]').forEach((el) => (el.textContent = { t: p.t, cat: p.cat, min: `${p.min} min read`, d: p.d }[el.dataset.p]));
  $('#heroImg').src = U(p.img, 2000);

  // Render full unique TOC & prose sections for every article
  const toc = $('.toc', $('#article'));
  const prose = $('.prose', $('#article'));
  const sections = p.sections || [];
  if (toc && sections.length) {
    toc.innerHTML = `<b>In this story</b>${sections.map((s, idx) => `<a href="#${s.id}" class="${idx === 0 ? 'on' : ''}">${esc(s.h)}</a>`).join('')}<div class="share"><button type="button" id="shareNative" aria-label="Share story" title="Share story"><svg width="16" height="16" viewBox="0 0 18 18"><rect x="2" y="2" width="14" height="14" rx="4" fill="none" stroke="#6B3F2A" stroke-width="1.5"/><circle cx="9" cy="9" r="3.2" fill="none" stroke="#6B3F2A" stroke-width="1.5"/></svg></button><button type="button" id="shareCopy" aria-label="Copy link" title="Copy article link"><svg width="16" height="16" viewBox="0 0 16 16"><path d="M6 10l4-4M5 7L3 9a2.8 2.8 0 0 0 4 4l2-2M11 9l2-2a2.8 2.8 0 0 0-4-4L7 5" fill="none" stroke="#6B3F2A" stroke-width="1.5" stroke-linecap="round"/></svg></button></div>`;

    $('#shareCopy', toc).onclick = async () => {
      try {
        await navigator.clipboard.writeText(location.href);
        toast('Article link copied to clipboard!');
      } catch {
        toast('Copy the URL from your address bar to share.', 'err');
      }
    };
    $('#shareNative', toc).onclick = async () => {
      if (navigator.share) {
        try { await navigator.share({ title: p.t, url: location.href }); return; } catch {}
      }
      await navigator.clipboard?.writeText(location.href).catch(() => {});
      toast('Link copied — ready to paste anywhere!');
    };
  }

  if (prose && sections.length) {
    const auth = p.author || { init: 'WR', name: 'Wildroot Editorial', role: 'Field team' };
    const figHtml = p.figure ? `<figure><img src="${U(p.figure.img, 1400)}" alt="${esc(p.t)}"><figcaption>${esc(p.figure.cap)}</figcaption></figure>` : '';
    const quoteHtml = p.quote ? `<blockquote>${esc(p.quote)}</blockquote>` : '';
    let bodyHtml = '';
    sections.forEach((s, idx) => {
      bodyHtml += `<h2 id="${s.id}">${esc(s.h)}</h2><p>${esc(s.p)}</p>`;
      if (idx === 0) bodyHtml += figHtml;
      if (idx === 1) bodyHtml += quoteHtml;
    });
    bodyHtml += `<div class="author"><i>${esc(auth.init)}</i><div><b>${esc(auth.name)}</b><br><span style="color:var(--muted);font-size:14px">${esc(auth.role)}</span></div></div>`;
    bodyHtml += `<div id="artComments" style="margin-top:48px;padding-top:32px;border-top:1px dashed var(--sand)"><h3 style="font-size:24px;margin-bottom:6px">Reader trail notes</h3><p style="font-size:14px;color:var(--muted)">Share a question or memory from this route.</p><form class="cmt-form" id="cmtForm"><div style="display:grid;gap:10px"><label class="field"><span>Your name</span><input name="name" placeholder="Karthik Rao" required></label><label class="field"><span>Comment</span><textarea name="text" placeholder="Write a note for the guide or fellow explorers…" style="height:90px" required></textarea></label></div><div class="form-msg" id="cmtMsg"></div><div style="margin-top:14px"><button class="btn dark">Post note<span class="ic">${right('#4E2C1C')}</span></button></div></form><div class="comments-list" id="cmtList"></div></div>`;
    prose.innerHTML = bodyHtml;

    const renderComments = (comments) => {
      const listEl = $('#cmtList', prose);
      if (!listEl) return;
      listEl.innerHTML = comments.length
        ? comments.map((c) => `<div class="cmt-card"><div class="meta"><b>${esc(c.name)}</b><span>${esc(c.date)}</span></div><p style="margin:0;font-size:15px">${esc(c.text)}</p></div>`).join('')
        : '<p style="font-size:14px;color:var(--muted)">No trail notes yet — start the conversation above.</p>';
    };

    const loadComments = async () => {
      if (IS_FILE) {
        const map = readLS(LS_KEYS.comments, {});
        renderComments(map[p.id] || []);
        return;
      }
      try {
        const res = await api(`/api/posts/${p.id}`);
        renderComments(res.comments || []);
      } catch {
        renderComments([]);
      }
    };
    loadComments();

    onAuthReady(() => {
      const nInp = $('#cmtForm input[name="name"]', prose);
      if (state.user && nInp && !nInp.value) nInp.value = state.user.name;
    });

    $('#cmtForm', prose).addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.target;
      const msgEl = $('#cmtMsg', form);
      msgEl.className = 'form-msg';
      const name = $('input[name="name"]', form).value.trim();
      const text = $('textarea[name="text"]', form).value.trim();
      try {
        if (IS_FILE) {
          const map = readLS(LS_KEYS.comments, {});
          const arr = map[p.id] || [];
          arr.unshift({ name, date: 'Just now', text });
          map[p.id] = arr;
          writeLS(LS_KEYS.comments, map);
          renderComments(arr);
        } else {
          const res = await api(`/api/posts/${p.id}/comments`, { method: 'POST', body: { name, text } });
          renderComments(res.comments || []);
        }
        form.reset();
        toast('Note added to journal!');
      } catch (err) {
        msgEl.textContent = err.message;
        msgEl.className = 'form-msg err';
      }
    });
  }

  $('#related').innerHTML = D.posts.filter((x) => x.id !== p.id).slice(0, 3).map(postCard).join('');
  bind();
}

/* ================= PAGE: CONTACT ================= */
const cf = $('#cform');
if (cf) {
  const preTopic = qs.get('topic');
  const preGuide = qs.get('guide');
  const radios = $$('input[name="tp"]', cf);
  radios.forEach((r) => {
    const label = r.parentElement?.querySelector('span')?.textContent?.trim();
    if (label) r.value = label;
    if (preTopic && label && label.toLowerCase() === preTopic.toLowerCase()) r.checked = true;
  });
  const msgArea = $('textarea', cf);
  if (preGuide && msgArea && !msgArea.value) {
    msgArea.value = `Hi Wildroot team — I’d love to plan an expedition guided by ${preGuide}.`;
  }
  onAuthReady(() => {
    if (!state.user) return;
    const nInp = $$('input', cf).find((i) => i.type !== 'radio' && i.type !== 'email');
    const eInp = $('input[type="email"]', cf);
    if (nInp && !nInp.value) nInp.value = state.user.name;
    if (eInp && !eInp.value) eInp.value = state.user.email;
  });

  const okBox = cf.closest('.cform')?.querySelector('.ok');
  if (okBox && !$('#cAgain', okBox)) {
    const again = document.createElement('button');
    again.type = 'button';
    again.id = 'cAgain';
    again.className = 'btn dark';
    again.style.marginTop = '22px';
    again.innerHTML = `Send another message<span class="ic">${right('#4E2C1C')}</span>`;
    again.onclick = () => {
      cf.reset();
      cf.closest('.cform').classList.remove('sent');
    };
    okBox.appendChild(again);
  }

  cf.addEventListener('submit', async (e) => {
    e.preventDefault();
    let ok = true;
    $$('[data-req]', cf).forEach((f) => {
      const i = $('input,textarea', f);
      const bad = !i.value.trim() || (i.type === 'email' && !EMAIL_RE.test(i.value.trim()));
      f.classList.toggle('err', bad);
      if (bad) ok = false;
    });
    if (!ok) return;

    const topic = ($('input[name="tp"]:checked', cf)?.value) || 'Plan a trip';
    const name = $$('input', cf).find((i) => i.type !== 'radio' && i.type !== 'email').value.trim();
    const email = $('input[type="email"]', cf).value.trim();
    const selects = $$('select', cf);
    const month = selects[0]?.value || 'Any time';
    const groupSize = selects[1]?.value || 'Just me';
    const message = $('textarea', cf).value.trim();

    const submitBtn = $('button.btn', cf);
    if (submitBtn) submitBtn.disabled = true;
    try {
      let ticketId = `WR-MSG-${Math.floor(1000 + Math.random() * 9000)}`;
      if (!IS_FILE) {
        const res = await api('/api/contact', { method: 'POST', body: { topic, name, email, month, groupSize, message } });
        ticketId = res.ticket?.id || ticketId;
      }
      if (okBox) {
        const p = $('p', okBox);
        if (p) p.innerHTML = `Reference <b>${esc(ticketId)}</b> — a trail planner will write back to ${esc(email)} within one working day.`;
      }
      cf.closest('.cform').classList.add('sent');
      toast('Message sent to our trail planners!');
    } catch (err) {
      toast(err.message || 'Could not send message.', 'err');
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
}

/* ================= PAGE: BOOKING ================= */
if ($('#booking')) {
  let t = D.trips.find((x) => x.id === qs.get('t')) || D.trips[0];
  let n = Math.max(1, Math.min(8, Number.parseInt(qs.get('n'), 10) || 2));
  let step = 0;
  let room = 0;
  let payMode = 'deposit';

  // Inject Expedition Picker at top of Step 1 so booking.html works standalone too
  const step0Wrap = $$('.bstep')[0]?.querySelector('.on-light');
  let tripSel = $('#btrip');
  if (step0Wrap && !tripSel) {
    const lbl = document.createElement('label');
    lbl.className = 'field';
    lbl.innerHTML = `<span>Expedition</span><select id="btrip">${D.trips.map((tr) => `<option value="${tr.id}" ${tr.id === t.id ? 'selected' : ''}>${esc(tr.t)} — ${esc(tr.r)}, ${esc(tr.c)} (${fmt(tr.cur, tr.p)})</option>`).join('')}</select>`;
    step0Wrap.prepend(lbl);
    tripSel = $('#btrip', step0Wrap);
  }
  const depSel = $$('.bstep')[0]?.querySelector('select:not(#btrip)');
  if (depSel) depSel.id = 'bdep';

  // Wire payment option values
  const payRadios = $$('input[name="pay"]');
  if (payRadios[0]) payRadios[0].value = 'deposit';
  if (payRadios[1]) payRadios[1].value = 'full';

  // Inject member discount + due today lines into booking sidebar summary
  const sumBox = $('.bookcard .sum', $('#booking'));
  let bDiscRow = $('#bdiscRow');
  if (sumBox && !bDiscRow) {
    bDiscRow = document.createElement('div');
    bDiscRow.id = 'bdiscRow';
    bDiscRow.style.display = 'none';
    sumBox.children[1]?.after(bDiscRow);
  }
  let bDueRow = $('#bdueRow');
  if (sumBox && !bDueRow) {
    bDueRow = document.createElement('div');
    bDueRow.id = 'bdueRow';
    bDueRow.style.color = 'var(--tan)';
    bDueRow.style.fontWeight = '600';
    sumBox.appendChild(bDueRow);
  }

  const refreshTripHeaderAndDeps = () => {
    $('#bimg').src = U(t.img, 400);
    $('#bt').textContent = t.t;
    $('#bl').textContent = `${t.r}, ${t.c} · ${t.d} days`;
    if (depSel && Array.isArray(t.departures)) {
      const preDep = qs.get('dep');
      depSel.innerHTML = t.departures
        .map((d) => `<option value="${esc(d.id)}" ${d.spotsLeft === 0 ? 'disabled' : ''} ${preDep === d.id ? 'selected' : ''}>${esc(d.label)} · ${d.spotsLeft === 0 ? 'Sold out' : `${d.spotsLeft} spots left`}</option>`)
        .join('');
    }
    if (!STATIC && !IS_FILE) {
      api(`/api/trips/${t.id}`).then((res) => {
        if (!res.trip) return;
        t = res.trip;
        if (depSel && Array.isArray(t.departures)) {
          const curVal = depSel.value;
          depSel.innerHTML = t.departures
            .map((d) => `<option value="${esc(d.id)}" ${d.spotsLeft === 0 ? 'disabled' : ''} ${curVal === d.id ? 'selected' : ''}>${esc(d.label)} · ${d.spotsLeft === 0 ? 'Sold out' : `${d.spotsLeft} spots left`}</option>`)
            .join('');
        }
        calc();
      }).catch(() => {});
    }
  };

  const calc = () => {
    const sub = t.p * n;
    const rm = room ? Math.round(t.p * 0.12) * n : 0;
    const gross = sub + rm;
    const memPct = state.user?.membership === 'family' ? 15 : state.user?.membership === 'trail' ? 10 : 0;
    const memDisc = memPct ? Math.round(gross * (memPct / 100)) : 0;
    const afterMem = gross - memDisc;
    const payDisc = payMode === 'full' ? Math.round(afterMem * 0.03) : 0;
    const afterAll = afterMem - payDisc;
    const fee = Math.round(afterAll * 0.05);
    const total = afterAll + fee;
    const dueToday = payMode === 'full' ? total : Math.round(total * 0.2);

    $('#bn').textContent = n;
    $('#b1').textContent = `${fmt(t.cur, t.p)} × ${n}`;
    $('#b1v').textContent = fmt(t.cur, sub);
    $('#b2v').textContent = fmt(t.cur, rm);
    if (bDiscRow) {
      const totalDisc = memDisc + payDisc;
      if (totalDisc > 0) {
        bDiscRow.style.display = 'flex';
        const labels = [];
        if (memDisc) labels.push(`Member ${memPct}%`);
        if (payDisc) labels.push('Full-pay 3%');
        bDiscRow.innerHTML = `<span>Discounts (${labels.join(' + ')})</span><span>−${fmt(t.cur, totalDisc)}</span>`;
      } else {
        bDiscRow.style.display = 'none';
      }
    }
    $('#b3v').textContent = fmt(t.cur, fee);
    $('#btot').textContent = fmt(t.cur, total);
    if (bDueRow) {
      bDueRow.innerHTML = `<span>${payMode === 'full' ? 'Due today (full)' : 'Due today (20% deposit)'}</span><span>${fmt(t.cur, dueToday)}</span>`;
    }
    const treeNote = $('.bookcard > div:last-child');
    if (treeNote) {
      treeNote.innerHTML = `<svg width="18" height="18" viewBox="0 0 18 18"><path d="M9 16 C9 11 9 7 9 3 M9 10 C5 9 3 6 4 3 C7 4 9 6 9 10Z" fill="none" stroke="#D9B48C" stroke-width="1.5" stroke-linecap="round"/></svg>Includes ${10 * n} native trees planted in your name`;
    }
  };

  tripSel?.addEventListener('change', () => {
    t = D.trips.find((x) => x.id === tripSel.value) || D.trips[0];
    refreshTripHeaderAndDeps();
    calc();
  });
  $('#bm').onclick = () => { n = Math.max(1, n - 1); calc(); };
  $('#bp').onclick = () => { n = Math.min(8, n + 1); calc(); };
  $$('input[name=room]').forEach((r) => (r.onchange = () => { room = +r.value; calc(); }));
  payRadios.forEach((r) => (r.onchange = () => { payMode = r.value; calc(); }));

  // Card formatting
  const step2El = $$('.bstep')[2];
  const cardInps = step2El ? $$('[data-req] input', step2El) : [];
  const cardNumInp = cardInps[0], cardExpInp = cardInps[1], cardCvcInp = cardInps[2];
  cardNumInp?.addEventListener('input', () => {
    const d = cardNumInp.value.replace(/\D/g, '').slice(0, 19);
    cardNumInp.value = d.replace(/(\d{4})(?=\d)/g, '$1 ');
  });
  cardExpInp?.addEventListener('input', () => {
    const d = cardExpInp.value.replace(/\D/g, '').slice(0, 4);
    cardExpInp.value = d.length > 2 ? `${d.slice(0, 2)} / ${d.slice(2)}` : d;
  });
  cardCvcInp?.addEventListener('input', () => {
    cardCvcInp.value = cardCvcInp.value.replace(/\D/g, '').slice(0, 4);
  });

  // Prefill explorer details when signed in
  onAuthReady(() => {
    calc();
    if (!state.user) return;
    const step1El = $$('.bstep')[1];
    if (!step1El) return;
    const inputs = $$('input', step1El);
    if (inputs[0] && !inputs[0].value) inputs[0].value = state.user.name || '';
    if (inputs[1] && !inputs[1].value) inputs[1].value = state.user.email || '';
    if (inputs[2] && !inputs[2].value) inputs[2].value = state.user.phone || '';
    const notes = $('textarea', step1El);
    if (notes && !notes.value && state.user.dietaryNotes) notes.value = state.user.dietaryNotes;
  });

  const show = (i) => {
    step = i;
    $$('.bstep').forEach((s, j) => s.classList.toggle('on', j === i));
    $$('.stepper div').forEach((s, j) => {
      s.classList.toggle('on', j === i);
      s.classList.toggle('done', j < i);
    });
    scrollTo({ top: 0, behavior: 'smooth' });
  };

  $$('.stepper div').forEach((pillEl, idx) => {
    pillEl.addEventListener('click', () => {
      if (idx < step && step < 3) show(idx);
    });
  });

  const validateStep = (idx) => {
    const cur = $$('.bstep')[idx];
    let ok = true;
    $$('[data-req]', cur).forEach((f) => {
      const i = $('input', f);
      const val = i.value.trim();
      let bad = !val;
      if (!bad && idx === 1) {
        if (i.type === 'email') bad = !EMAIL_RE.test(val);
        else if (i.placeholder.includes('+91')) bad = val.replace(/\D/g, '').length < 7;
        else bad = val.length < 2;
      }
      if (!bad && idx === 2) {
        if (i === cardNumInp) {
          const digits = val.replace(/\D/g, '');
          bad = digits.length < 13 || digits.length > 19;
        } else if (i === cardExpInp) {
          const m = val.match(/^(\d{1,2})\s*\/\s*(\d{2,4})$/);
          if (!m) bad = true;
          else {
            const mm = +m[1], yy = +m[2] < 100 ? +m[2] + 2000 : +m[2];
            bad = mm < 1 || mm > 12 || new Date(yy, mm, 0, 23, 59, 59) < new Date();
          }
        } else if (i === cardCvcInp) {
          bad = !/^\d{3,4}$/.test(val);
        }
      }
      f.classList.toggle('err', bad);
      if (bad) ok = false;
    });
    return ok;
  };

  $$('[data-next]').forEach((b) => (b.onclick = async () => {
    if (!validateStep(step)) {
      toast('Please check the highlighted fields.', 'err');
      return;
    }
    if (step === 2) {
      const step1 = $$('.bstep')[1];
      const leadInputs = $$('input', step1);
      const leadName = leadInputs[0].value.trim();
      const leadEmail = leadInputs[1].value.trim();
      const leadPhone = leadInputs[2].value.trim();
      const fitness = $('select', step1)?.value || 'I walk often';
      const notes = $('textarea', step1)?.value.trim() || '';
      const departureId = depSel?.value || (t.departures && t.departures[0]?.id) || '2027-02-06';

      b.disabled = true;
      try {
        let booking;
        if (IS_FILE) {
          booking = {
            ref: 'WR-' + Math.floor(100000 + Math.random() * 899999),
            tripTitle: t.t,
            departureLabel: depSel?.selectedOptions[0]?.textContent || departureId,
            guests: n,
            treesPlanted: 10 * n,
          };
          const list = readLS(LS_KEYS.bookings, []);
          list.unshift({ ...booking, tripId: t.id, tripLocation: `${t.r}, ${t.c}`, status: 'confirmed', createdAt: new Date().toISOString() });
          writeLS(LS_KEYS.bookings, list);
        } else {
          const res = await api('/api/bookings', {
            method: 'POST',
            body: {
              tripId: t.id,
              departureId,
              guests: n,
              roomType: room ? 'private' : 'shared',
              payOption: payMode,
              leadName,
              leadEmail,
              leadPhone,
              fitness,
              notes,
              cardNumber: cardNumInp.value,
              expiry: cardExpInp.value,
              cvc: cardCvcInp.value,
            },
          });
          booking = res.booking;
        }
        $('#ref').textContent = booking.ref;
        const confirmBox = $('.confirm .ok');
        if (confirmBox) {
          let extra = $('#confSummary', confirmBox);
          if (!extra) {
            extra = document.createElement('p');
            extra.id = 'confSummary';
            extra.style.cssText = 'color:var(--ink);font-size:14px;margin-top:12px;background:var(--paper);padding:14px 18px;border-radius:16px;display:inline-block';
            $('#ref').closest('p').after(extra);
          }
          extra.innerHTML = `${esc(booking.tripTitle)} · ${esc(booking.departureLabel)} · ${booking.guests} explorers · <b>${booking.treesPlanted} trees</b> pledged`;
          const acctLink = $('a[href="account.html"]', confirmBox);
          if (!acctLink && state.user) {
            const btnWrap = $('div:last-child', confirmBox);
            const a = document.createElement('a');
            a.href = 'account.html';
            a.className = 'btn dark magnet';
            a.innerHTML = `View in my trips<span class="ic">${right('#4E2C1C')}</span>`;
            btnWrap?.prepend(a);
          }
        }
        show(3);
        toast(`Booking confirmed (${booking.ref})!`);
      } catch (err) {
        toast(err.message || 'Could not confirm booking.', 'err');
      } finally {
        b.disabled = false;
      }
      return;
    }
    show(step + 1);
  }));
  $$('[data-back]').forEach((b) => (b.onclick = () => show(Math.max(0, step - 1))));

  refreshTripHeaderAndDeps();
  calc();
}

/* ================= PAGE: FAQ ================= */
if ($('#faqlist')) {
  let cat = 'all', q = '';
  const faqList = $('#faqlist');
  const emptyFaq = document.createElement('div');
  emptyFaq.className = 'empty';
  emptyFaq.style.background = 'rgba(244,232,214,.06)';
  emptyFaq.style.marginTop = '20px';
  emptyFaq.innerHTML = `<h3>No matching questions</h3><p class="lead" style="margin:8px auto 18px">Try clearing your search or send your question directly to our trail planners.</p><button type="button" class="btn" id="faqClear">Clear search<span class="ic">${right()}</span></button>`;
  faqList.after(emptyFaq);

  const ap = () => {
    let shown = 0;
    $$('#faqlist details').forEach((d) => {
      const ok = (cat === 'all' || d.dataset.cat === cat) && (!q || d.textContent.toLowerCase().includes(q));
      d.classList.toggle('hide', !ok);
      if (ok) shown++;
    });
    emptyFaq.style.display = shown ? 'none' : 'block';
  };
  $('#faqClear', emptyFaq).onclick = () => {
    cat = 'all'; q = '';
    $('#faqq').value = '';
    $$('#faqcats button').forEach((x) => x.classList.toggle('on', x.dataset.v === 'all'));
    ap();
  };
  $$('#faqcats button').forEach((b) => (b.onclick = () => { $$('#faqcats button').forEach((x) => x.classList.toggle('on', x === b)); cat = b.dataset.v; ap(); }));
  $('#faqq').oninput = (e) => { q = e.target.value.toLowerCase(); ap(); };
}

/* ================= PAGE: SIGN IN / REGISTER / RESET ================= */
const authSec = $('.auth');
if (authSec) {
  const formBox = $('.formside .box', authSec);
  const redirectTo = qs.get('redirect') || 'account.html';
  let mode = qs.get('mode') === 'signup' ? 'signup' : qs.get('mode') === 'forgot' ? 'forgot' : 'login';

  const renderAuthBox = () => {
    if (mode === 'forgot') {
      formBox.innerHTML = `<h1 style="font-size:40px">Reset password</h1><p class="lead" style="margin:8px 0 20px">Enter your account email to get a 6-digit verification code.</p><form id="forgotForm" novalidate><label class="field"><span>Email</span><input type="email" name="email" placeholder="you@example.com" required></label><div id="resetCodeStep" style="display:none"><div class="form-msg ok" id="demoCodeHint" style="display:block;margin-bottom:10px"></div><label class="field"><span>6-digit verification code</span><input name="code" placeholder="123456" inputmode="numeric"></label><label class="field"><span>New password</span><input type="password" name="newPassword" placeholder="Min 6 characters"></label></div><div class="form-msg" id="authMsg"></div><button class="btn w100" style="margin-top:20px" id="forgotBtn">Send verification code<span class="ic">${right()}</span></button></form><p style="text-align:center;font-size:14px;margin-top:18px;color:var(--cr-muted)"><button type="button" id="backLogin" style="color:var(--tan);font-weight:600">← Back to sign in</button></p>`;
      let codeSent = false;
      $('#backLogin', formBox).onclick = () => { mode = 'login'; renderAuthBox(); };
      $('#forgotForm', formBox).addEventListener('submit', async (e) => {
        e.preventDefault();
        const form = e.target;
        const msgEl = $('#authMsg', form);
        msgEl.className = 'form-msg';
        const email = $('input[name="email"]', form).value.trim();
        try {
          if (!codeSent) {
            const res = await api('/api/auth/forgot-password', { method: 'POST', body: { email } });
            codeSent = true;
            $('#resetCodeStep', form).style.display = 'block';
            $('#demoCodeHint', form).innerHTML = `Verification code generated (demo inbox): <b>${esc(res.demoCode)}</b>`;
            $('input[name="code"]', form).value = res.demoCode;
            $('#forgotBtn', form).innerHTML = `Update password &amp; sign in<span class="ic">${right()}</span>`;
          } else {
            const code = $('input[name="code"]', form).value.trim();
            const newPassword = $('input[name="newPassword"]', form).value;
            const res = await api('/api/auth/reset-password', { method: 'POST', body: { email, code, newPassword } });
            state.user = res.user;
            toast('Password updated — welcome back!');
            location.href = redirectTo;
          }
        } catch (err) {
          msgEl.textContent = err.message;
          msgEl.className = 'form-msg err';
        }
      });
      return;
    }

    const isSignup = mode === 'signup';
    formBox.innerHTML = `<h1 style="font-size:44px">${isSignup ? 'Join the trail' : 'Welcome back'}</h1><p class="lead" style="margin:8px 0 20px">${isSignup ? 'Create a free Seedling account to save trails and track your trees.' : 'Sign in to see your trips, trees and member perks.'}</p><button type="button" id="googleBtn" class="social-btn" style="width:100%"><svg width="18" height="18" viewBox="0 0 18 18"><circle cx="9" cy="9" r="7" fill="none" stroke="#F4E8D6" stroke-width="1.5"/><path d="M9 9h6" stroke="#F4E8D6" stroke-width="1.5"/></svg>Continue with Google</button><div class="or">or use email</div><form id="authForm" novalidate>${isSignup ? `<label class="field"><span>Full name</span><input name="name" placeholder="Aditi Nair" required></label>` : ''}<label class="field"><span>Email</span><input type="email" name="email" placeholder="you@example.com" required></label><label class="field"><span>Password</span><div class="pw-wrap"><input type="password" name="password" placeholder="••••••••" required><button type="button" class="pw-eye" aria-label="Show password">👁</button></div></label>${!isSignup ? `<div style="display:flex;justify-content:space-between;align-items:center;font-size:13px;margin:14px 0 10px;color:var(--cr-muted)"><label style="display:flex;gap:6px;align-items:center;cursor:pointer"><input type="checkbox" name="remember" checked> Remember me</label><button type="button" id="forgotLink" style="color:var(--tan)">Forgot password?</button></div>` : `<div style="height:10px"></div>`}<div class="form-msg" id="authMsg"></div><button class="btn w100" style="margin-top:12px">${isSignup ? 'Create free account' : 'Sign in'}<span class="ic">${right()}</span></button></form>${!isSignup ? `<div style="margin-top:14px;text-align:center"><button type="button" id="demoFill" style="font-size:13px;color:var(--tan2);text-decoration:underline">Fill demo explorer (demo@wildroot.in)</button></div>` : ''}<p style="text-align:center;font-size:14px;margin-top:18px;color:var(--cr-muted)">${isSignup ? 'Already have an account?' : 'New here?'} <button type="button" id="switchMode" style="color:var(--tan);font-weight:600">${isSignup ? 'Sign in' : 'Create a free account'}</button></p>`;

    $('#switchMode', formBox).onclick = () => { mode = isSignup ? 'login' : 'signup'; renderAuthBox(); };
    $('#forgotLink', formBox)?.addEventListener('click', () => { mode = 'forgot'; renderAuthBox(); });
    $('.pw-eye', formBox)?.addEventListener('click', () => {
      const inp = $('input[name="password"]', formBox);
      if (inp) inp.type = inp.type === 'password' ? 'text' : 'password';
    });
    $('#demoFill', formBox)?.addEventListener('click', () => {
      $('input[name="email"]', formBox).value = 'demo@wildroot.in';
      $('input[name="password"]', formBox).value = 'wildroot123';
      toast('Demo credentials filled — click Sign in!');
    });

    // Google OAuth simulated account chooser modal
    $('#googleBtn', formBox).onclick = () => {
      let gModal = $('#googleModal');
      if (!gModal) {
        gModal = document.createElement('div');
        gModal.id = 'googleModal';
        gModal.className = 'wr-modal';
        document.body.appendChild(gModal);
      }
      gModal.innerHTML = `<div class="wr-dialog on-light"><button class="close" aria-label="Close">✕</button><span class="kicker">Google Sign-In (Test Mode)</span><h2 style="font-size:28px;margin:8px 0 4px">Choose a Google account</h2><p style="color:var(--muted);font-size:14px">Pick a test profile or enter any Google address to continue without OAuth secrets.</p><div class="demo-accts"><button type="button" class="demo-acct" data-gemail="riya.sharma@gmail.com" data-gname="Riya Sharma"><i>RS</i><div><b>Riya Sharma</b><div style="font-size:13px;color:var(--muted)">riya.sharma@gmail.com</div></div></button><button type="button" class="demo-acct" data-gemail="marco.l@gmail.com" data-gname="Marco Rossi"><i>MR</i><div><b>Marco Rossi</b><div style="font-size:13px;color:var(--muted)">marco.l@gmail.com</div></div></button></div><form id="customGoogle"><label class="field"><span>Or use custom name &amp; email</span><input name="gname" placeholder="Full name" required></label><label class="field"><input name="gemail" type="email" placeholder="name@gmail.com" required></label><button class="btn dark w100" style="margin-top:14px">Continue with Google<span class="ic">${right('#4E2C1C')}</span></button></form></div>`;
      gModal.classList.add('on');
      $('.close', gModal).onclick = () => gModal.classList.remove('on');
      gModal.onclick = (e) => { if (e.target === gModal) gModal.classList.remove('on'); };

      const completeGoogle = async (name, email) => {
        if (IS_FILE) {
          const u = { id: 'usr-google', name, email, membership: 'seedling', billing: 'monthly', provider: 'google', favorites: [...state.favorites] };
          writeLS(LS_KEYS.user, u);
          location.href = redirectTo;
          return;
        }
        const res = await api('/api/auth/oauth', { method: 'POST', body: { provider: 'google', name, email, favorites: [...state.favorites] } });
        state.user = res.user;
        location.href = redirectTo;
      };

      $$('.demo-acct', gModal).forEach((btn) => (btn.onclick = () => completeGoogle(btn.dataset.gname, btn.dataset.gemail)));
      $('#customGoogle', gModal).onsubmit = (e) => {
        e.preventDefault();
        const name = $('input[name="gname"]', e.target).value.trim();
        const email = $('input[name="gemail"]', e.target).value.trim();
        if (name.length < 2 || !EMAIL_RE.test(email)) return toast('Enter valid name & email.', 'err');
        completeGoogle(name, email);
      };
    };

    $('#authForm', formBox).addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.target;
      const msgEl = $('#authMsg', form);
      msgEl.className = 'form-msg';
      const email = $('input[name="email"]', form).value.trim();
      const password = $('input[name="password"]', form).value;
      const remember = $('input[name="remember"]', form)?.checked ?? true;
      const name = $('input[name="name"]', form)?.value?.trim();

      try {
        if (IS_FILE) {
          if (!EMAIL_RE.test(email) || password.length < 6) throw new Error('Enter valid email and 6+ char password.');
          const u = { id: 'usr-local', name: name || email.split('@')[0], email, membership: 'seedling', billing: 'monthly', favorites: [...state.favorites] };
          writeLS(LS_KEYS.user, u);
        } else if (isSignup) {
          const res = await api('/api/auth/register', { method: 'POST', body: { name, email, password, remember, favorites: [...state.favorites] } });
          state.user = res.user;
        } else {
          const res = await api('/api/auth/login', { method: 'POST', body: { email, password, remember } });
          state.user = res.user;
        }
        toast(isSignup ? 'Account created — welcome to Wildroot!' : 'Signed in successfully!');
        location.href = redirectTo;
      } catch (err) {
        msgEl.textContent = err.message;
        msgEl.className = 'form-msg err';
      }
    });
  };

  renderAuthBox();
  onAuthReady(() => {
    if (!state.user || $('#signedBanner', formBox)) return;
    const banner = document.createElement('div');
    banner.id = 'signedBanner';
    banner.className = 'form-msg ok';
    banner.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:16px';
    banner.innerHTML = `<span>Signed in as <b>${esc(state.user.name)}</b></span><a href="account.html" style="text-decoration:underline;font-weight:600;white-space:nowrap">Open account →</a>`;
    formBox.prepend(banner);
  });
}

/* ================= PAGE: ACCOUNT DASHBOARD ================= */
if ($('#accountApp')) {
  const renderAccount = () => {
    const root = $('#accountApp');
    if (!state.user) {
      if (!STATIC && !IS_FILE) {
        location.href = 'signin.html?redirect=account.html';
        return;
      }
      if (IS_FILE && !readLS(LS_KEYS.user, null)) {
        location.href = 'signin.html?redirect=account.html';
        return;
      }
    }
    const u = state.user || { name: 'Aarav Menon', email: 'demo@wildroot.in', membership: 'trail', billing: 'yearly', phone: '+91 98450 12345', dietaryNotes: 'Vegetarian meals preferred', emergencyContact: '' };
    const plan = D.plans[u.membership] || D.plans.seedling;
    const myTrips = state.bookings || [];
    const myStays = state.stayBookings || [];
    const savedTrips = D.trips.filter((t) => state.favorites.has(t.id));
    const trees = myTrips.filter((b) => b.status !== 'cancelled').reduce((s, b) => s + Number(b.treesPlanted || 0), 0);

    root.innerHTML = `<div class="acct-grid"><aside style="display:flex;flex-direction:column;gap:20px"><div class="acct-card dark"><div style="display:flex;align-items:center;gap:14px;margin-bottom:18px"><div style="width:60px;height:60px;border-radius:50%;background:var(--tan);color:var(--b8);display:grid;place-items:center;font-weight:700;font-size:20px">${esc(initials(u.name))}</div><div><h3 style="font-size:22px">${esc(u.name)}</h3><div style="font-size:13px;color:var(--cr-muted)">${esc(u.email)}</div></div></div><div style="padding:14px 16px;border-radius:16px;background:rgba(0,0,0,.18);margin-bottom:18px"><div style="font-size:12px;color:var(--cr-muted)">Membership plan</div><div style="font-size:18px;font-weight:700;color:var(--tan)">${esc(plan.name)} · ${plan.discountPct ? `${plan.discountPct}% off trails` : 'Free tier'}</div></div><div style="display:flex;gap:8px;flex-wrap:wrap"><a href="membership.html" class="btn" style="height:46px;padding:0 16px;font-size:14px">${u.membership === 'seedling' ? 'Upgrade plan' : 'Change plan'}</a>${u.membership !== 'seedling' ? '<button type="button" id="cancelMemBtn" class="btn ghost" style="height:46px;padding:0 16px;font-size:14px">Cancel plan</button>' : ''}<button type="button" id="logoutBtn" class="btn ghost" style="height:46px;padding:0 16px;font-size:14px">Sign out</button></div></div><div class="acct-card on-light"><h3 style="font-size:20px;margin-bottom:10px">Explorer profile</h3><form id="profForm" novalidate><label class="field"><span>Full name</span><input name="name" value="${esc(u.name)}" required></label><label class="field"><span>Phone</span><input name="phone" value="${esc(u.phone || '')}" placeholder="+91 98450 00000"></label><label class="field"><span>Dietary or trail notes</span><input name="dietaryNotes" value="${esc(u.dietaryNotes || '')}" placeholder="Vegetarian, allergies…"></label><label class="field"><span>Emergency contact</span><input name="emergencyContact" value="${esc(u.emergencyContact || '')}" placeholder="Name & phone"></label><button class="btn dark w100" style="margin-top:16px">Save profile<span class="ic">${right('#4E2C1C')}</span></button></form></div></aside><div style="display:flex;flex-direction:column;gap:28px"><div class="acct-stats"><div class="acct-stat"><b>${myTrips.filter((b) => b.status !== 'cancelled').length}</b><span>Active expeditions</span></div><div class="acct-stat"><b>${trees}</b><span>Trees planted in your name</span></div><div class="acct-stat"><b>${savedTrips.length}</b><span>Saved wishlist trails</span></div></div><div class="acct-card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;flex-wrap:wrap;gap:10px"><h3 style="font-size:24px">My booked expeditions</h3><a href="expeditions.html" class="btn dark" style="height:44px;font-size:13px;padding:0 16px">Find another trail</a></div><div class="acct-list">${myTrips.length ? myTrips.map((b) => `<div class="bitem"><div><div style="display:flex;gap:8px;align-items:center;margin-bottom:4px"><b>${esc(b.tripTitle)}</b><span class="status-pill ${b.status === 'cancelled' ? 'cancelled' : 'confirmed'}">${b.status === 'cancelled' ? 'Cancelled' : 'Confirmed'}</span></div><div style="font-size:13px;color:var(--muted)">Ref ${esc(b.ref)} · ${esc(b.departureLabel)} · ${b.guests} explorers · ${b.treesPlanted} trees (${esc(b.gps || '')})</div></div><div style="display:flex;align-items:center;gap:12px"><b>${fmt(b.currency || '₹', b.total || 0)}</b>${b.status !== 'cancelled' ? `<button type="button" class="btn ghost cancel-booking" data-ref="${esc(b.ref)}" style="height:40px;padding:0 14px;font-size:13px;color:var(--ink);box-shadow:inset 0 0 0 1.5px var(--sand)">Cancel</button>` : ''}</div></div>`).join('') : '<p style="color:var(--muted)">No expedition bookings yet. <a href="expeditions.html" style="text-decoration:underline;font-weight:600">Browse 12 trails →</a></p>'}</div></div><div class="acct-card"><h3 style="font-size:24px;margin-bottom:16px">My eco stay reservations</h3><div class="acct-list">${myStays.length ? myStays.map((sb) => `<div class="bitem"><div><b>${esc(sb.stayTitle)}</b> <span class="status-pill confirmed">Confirmed</span><div style="font-size:13px;color:var(--muted)">Ref ${esc(sb.ref)} · ${esc(sb.checkIn)} to ${esc(sb.checkOut)} (${sb.nights} nights · ${esc(sb.roomName)})</div></div><b>${fmt(sb.currency || '₹', sb.total || 0)}</b></div>`).join('') : '<p style="color:var(--muted)">No eco stay bookings yet. <a href="stays.html" style="text-decoration:underline;font-weight:600">Explore 8 eco stays →</a></p>'}</div></div><div class="acct-card"><h3 style="font-size:24px;margin-bottom:16px">Saved wishlist trails</h3>${savedTrips.length ? `<div class="tgrid" style="grid-template-columns:repeat(auto-fill,minmax(260px,1fr))">${savedTrips.map(tripCard).join('')}</div>` : '<p style="color:var(--muted)">Tap the heart icon on any expedition to save it here.</p>'}</div></div></div>`;
    bind();
    syncFavButtons();

    $('#logoutBtn', root).onclick = async () => {
      if (!IS_FILE) await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
      else writeLS(LS_KEYS.user, null);
      state.user = null;
      toast('Signed out');
      location.href = 'index.html';
    };

    $('#cancelMemBtn', root)?.addEventListener('click', async () => {
      if (!IS_FILE) {
        const res = await api('/api/membership/cancel', { method: 'POST' });
        state.user = res.user;
      } else {
        state.user.membership = 'seedling';
        writeLS(LS_KEYS.user, state.user);
      }
      toast('Membership switched back to Free Day walker.');
      renderAccount();
    });

    $('#profForm', root).addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = Object.fromEntries(fd.entries());
      try {
        if (!IS_FILE) {
          const res = await api('/api/auth/profile', { method: 'PATCH', body });
          state.user = res.user;
        } else {
          Object.assign(state.user, body);
          writeLS(LS_KEYS.user, state.user);
        }
        updateNavAuthUI();
        toast('Profile saved!');
      } catch (err) {
        toast(err.message, 'err');
      }
    });

    $$('.cancel-booking', root).forEach((btn) => {
      btn.onclick = async () => {
        const ref = btn.dataset.ref;
        try {
          if (!IS_FILE) await api(`/api/bookings/${ref}/cancel`, { method: 'POST' });
          const target = state.bookings.find((b) => b.ref === ref);
          if (target) target.status = 'cancelled';
          toast(`Booking ${ref} cancelled.`);
          renderAccount();
        } catch (err) {
          toast(err.message, 'err');
        }
      };
    });
  };
  onAuthReady(renderAccount);
}

/* ================= LIGHTBOX ================= */
function lightbox(links, imgs) {
  let lb = $('.lbx');
  if (!lb) {
    lb = document.createElement('div');
    lb.className = 'lbx';
    lb.innerHTML = '<img alt=""><button class="x" aria-label="Close">✕</button><button class="l" aria-label="Previous">←</button><button class="r" aria-label="Next">→</button>';
    document.body.appendChild(lb);
    lb.addEventListener('click', (e) => { if (e.target === lb) lb.classList.remove('on'); });
  }
  let i = 0, touchX = 0;
  const show = (k) => { i = (k + imgs.length) % imgs.length; $('img', lb).src = U(imgs[i], 1600); };
  links.forEach((a) => (a.onclick = () => { show(+a.dataset.i); lb.classList.add('on'); }));
  $('.x', lb).onclick = () => lb.classList.remove('on');
  $('.l', lb).onclick = () => show(i - 1);
  $('.r', lb).onclick = () => show(i + 1);
  lb.ontouchstart = (e) => (touchX = e.touches[0].clientX);
  lb.ontouchend = (e) => {
    const dx = e.changedTouches[0].clientX - touchX;
    if (Math.abs(dx) > 40) show(dx > 0 ? i - 1 : i + 1);
  };
  if (!lb.dataset.keys) {
    lb.dataset.keys = '1';
    addEventListener('keydown', (e) => {
      if (!lb.classList.contains('on')) return;
      if (e.key === 'Escape') lb.classList.remove('on');
      if (e.key === 'ArrowRight') $('.r', lb).click();
      if (e.key === 'ArrowLeft') $('.l', lb).click();
    });
  }
}

bind();
refreshAuth();
if (STATIC) $$('.fill').forEach((f) => (f.style.width = f.style.getPropertyValue('--w')));
if (STATIC) $$('[data-c]').forEach(countUp);
})();
