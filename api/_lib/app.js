const express = require('express');
const crypto = require('crypto');
const {
  U,
  trips,
  stays,
  guides,
  posts,
  MEMBERSHIP_PLANS,
  BASE_IMPACT,
} = require('./catalog');
const {
  hashPassword,
  verifyPassword,
  sanitizeUser,
  setSessionCookie,
  clearSessionCookie,
  getSessionToken,
} = require('./auth');
const { detectMode, readDb, mutateDb } = require('./store');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false }));

const CURRENCY_USD_RATE = { '₹': 0.012, '€': 1.08, '£': 1.27, $: 1 };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isValidEmail(email) {
  return EMAIL_RE.test(String(email || '').trim());
}

function getEffectiveDepartures(trip, db) {
  const deltas = db.departureBookings || {};
  return (trip.departures || []).map((dep) => {
    const key = `${trip.id}:${dep.id}`;
    const used = Number(deltas[key] || 0);
    const spotsLeft = Math.max(0, Math.min(dep.totalSpots, dep.spotsLeft - used));
    return { ...dep, spotsLeft };
  });
}

function getEffectiveTrip(trip, db) {
  const reviews = (db.reviews && db.reviews[trip.id]) || trip.reviews || [];
  const avg =
    reviews.length > 0
      ? Number((reviews.reduce((sum, r) => sum + Number(r.rating || 5), 0) / reviews.length).toFixed(1))
      : trip.rt;
  // Blend original catalog rating with user-submitted ratings smoothly
  const rt = reviews.length > (trip.reviews || []).length ? avg : trip.rt;
  return {
    ...trip,
    rt,
    reviewCount: 180 + reviews.length,
    reviews,
    departures: getEffectiveDepartures(trip, db),
  };
}

function ensureUserFromToken(db, token) {
  if (!token || !token.id) return null;
  let user = db.users.find((u) => u.id === token.id || u.email === token.email);
  if (!user && token.email) {
    user = {
      id: token.id,
      name: token.name || 'Explorer',
      email: token.email,
      passwordHash: null,
      phone: token.phone || '',
      dietaryNotes: '',
      emergencyContact: '',
      membership: token.membership || 'seedling',
      billing: token.billing || 'monthly',
      provider: token.provider || 'email',
      favorites: [],
      createdAt: new Date().toISOString(),
    };
    db.users.push(user);
  }
  return user;
}

async function resolveSessionUser(req, db) {
  const token = getSessionToken(req);
  if (!token) return null;
  const existing = db.users.find((u) => u.id === token.id || u.email === token.email);
  if (existing) return existing;
  // Ephemeral cold start hydration on Vercel when no external DB is configured
  return mutateDb((freshDb) => ensureUserFromToken(freshDb, token));
}

function computeTripQuote({ trip, guests, roomType, payOption, membership }) {
  const n = Math.max(1, Math.min(8, Number.parseInt(guests, 10) || 2));
  const isPrivate = roomType === 'private' || roomType === '1' || roomType === 1;
  const payFull = payOption === 'full';
  const plan = MEMBERSHIP_PLANS[membership] || MEMBERSHIP_PLANS.seedling;

  const subtotal = trip.p * n;
  const roomUpgrade = isPrivate ? Math.round(trip.p * 0.12) * n : 0;
  const gross = subtotal + roomUpgrade;
  const memberDiscount = plan.discountPct > 0 ? Math.round(gross * (plan.discountPct / 100)) : 0;
  const afterMember = gross - memberDiscount;
  const payDiscount = payFull ? Math.round(afterMember * 0.03) : 0;
  const afterDiscounts = afterMember - payDiscount;
  const trailFund = Math.round(afterDiscounts * 0.05);
  const total = afterDiscounts + trailFund;
  const dueToday = payFull ? total : Math.round(total * 0.2);
  const balanceDue = Math.max(0, total - dueToday);

  return {
    tripId: trip.id,
    currency: trip.cur,
    unitPrice: trip.p,
    guests: n,
    roomType: isPrivate ? 'private' : 'shared',
    payOption: payFull ? 'full' : 'deposit',
    membership: plan.id,
    memberDiscountPct: plan.discountPct,
    subtotal,
    roomUpgrade,
    memberDiscount,
    payDiscount,
    trailFund,
    total,
    dueToday,
    balanceDue,
    treesPlanted: 10 * n,
  };
}

function validateCard({ cardNumber, expiry, cvc }) {
  const digits = String(cardNumber || '').replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19) return 'Please enter a valid 13–19 digit card number.';
  const expMatch = String(expiry || '').trim().match(/^(\d{1,2})\s*\/\s*(\d{2,4})$/);
  if (!expMatch) return 'Please enter expiry as MM / YY.';
  const mm = Number.parseInt(expMatch[1], 10);
  let yy = Number.parseInt(expMatch[2], 10);
  if (yy < 100) yy += 2000;
  if (mm < 1 || mm > 12) return 'Invalid expiry month.';
  const now = new Date();
  const expEnd = new Date(yy, mm, 0, 23, 59, 59);
  if (expEnd < now) return 'Card appears to be expired.';
  const cvcDigits = String(cvc || '').trim();
  if (!/^\d{3,4}$/.test(cvcDigits)) return 'Please enter a valid 3 or 4 digit CVC.';
  return null;
}

const STAY_ROOMS = {
  forest_nook: { id: 'forest_nook', name: 'Forest Nook', mult: 1.0 },
  canopy_suite: { id: 'canopy_suite', name: 'Canopy Suite', mult: 1.4 },
  family_cabin: { id: 'family_cabin', name: 'Family Cabin', mult: 1.85 },
};

function computeStayQuote({ stay, roomId, checkIn, checkOut, guests, membership }) {
  const start = new Date(`${checkIn}T00:00:00Z`);
  const end = new Date(`${checkOut}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return { error: 'Please select valid check-in and check-out dates.' };
  }
  const nights = Math.round((end - start) / (1000 * 60 * 60 * 24));
  if (nights < 1) return { error: 'Check-out must be at least 1 night after check-in.' };
  if (nights > 30) return { error: 'Stays over 30 nights require a custom request.' };

  const room = STAY_ROOMS[roomId] || STAY_ROOMS.forest_nook;
  const nightlyRate = Math.round(stay.priceNum * room.mult);
  const subtotal = nightlyRate * nights;
  const plan = MEMBERSHIP_PLANS[membership] || MEMBERSHIP_PLANS.seedling;
  const memberDiscount = plan.discountPct > 0 ? Math.round(subtotal * (plan.discountPct / 100)) : 0;
  const total = subtotal - memberDiscount;

  return {
    stayId: stay.id,
    roomId: room.id,
    roomName: room.name,
    currency: stay.cur,
    nightlyRate,
    nights,
    guests: String(guests || '2 adults'),
    subtotal,
    memberDiscount,
    memberDiscountPct: plan.discountPct,
    total,
    checkIn,
    checkOut,
  };
}

// ---------------- HEALTH & CATALOG ----------------

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    service: 'wildroot-api',
    storage: detectMode(),
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/catalog', async (req, res, next) => {
  try {
    const db = await readDb();
    res.json({
      trips: trips.map((t) => getEffectiveTrip(t, db)),
      stays,
      guides,
      posts,
      plans: MEMBERSHIP_PLANS,
    });
  } catch (err) {
    next(err);
  }
});

app.get('/api/impact', async (req, res, next) => {
  try {
    const db = await readDb();
    const bookedTrees = (db.bookings || [])
      .filter((b) => b.status !== 'cancelled')
      .reduce((sum, b) => sum + Number(b.treesPlanted || 0), 0);
    const treesPlanted = BASE_IMPACT.treesPlanted + bookedTrees + Number(db.plantedTreesBonus || 0);
    const activeExplorers =
      BASE_IMPACT.explorersCount + (db.bookings || []).filter((b) => b.status !== 'cancelled').length;

    res.json({
      ...BASE_IMPACT,
      treesPlanted,
      explorersCount: activeExplorers,
      treesPct: Math.min(100, Math.round((treesPlanted / BASE_IMPACT.treesGoal) * 100)),
      trailKmPct: Math.min(100, Math.round((BASE_IMPACT.trailKmRestored / BASE_IMPACT.trailKmGoal) * 100)),
      storageMode: detectMode(),
    });
  } catch (err) {
    next(err);
  }
});

// ---------------- TRIPS & REVIEWS ----------------

app.get('/api/trips', async (req, res, next) => {
  try {
    const db = await readDb();
    const user = await resolveSessionUser(req, db);
    const type = String(req.query.type || 'all').toLowerCase();
    const region = String(req.query.region || 'all').toLowerCase();
    const where = String(req.query.where || '').trim().toLowerCase();
    const month = String(req.query.month || '').trim().toLowerCase();
    const q = String(req.query.q || '').trim().toLowerCase();
    const sort = String(req.query.sort || 'pop').toLowerCase();
    const savedOnly = req.query.saved === '1';
    const guideFilter = String(req.query.guide || '').trim().toLowerCase();
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, Math.min(50, Number.parseInt(req.query.limit, 10) || 50));

    let list = trips.map((t) => getEffectiveTrip(t, db));

    if (type !== 'all') {
      list = list.filter((t) => t.ty === type);
    }
    if (region !== 'all') {
      list = list.filter((t) => t.reg === region);
    }
    if (where && where !== 'all') {
      list = list.filter((t) => `${t.r}, ${t.c}`.toLowerCase().includes(where));
    }
    if (month && month !== 'any' && month !== 'any month') {
      list = list.filter(
        (t) =>
          (t.months || []).some((m) => m.toLowerCase() === month) ||
          (t.departures || []).some((d) => d.month.toLowerCase() === month)
      );
    }
    if (guideFilter) {
      list = list.filter((t) => t.guide.toLowerCase().includes(guideFilter));
    }
    if (q) {
      list = list.filter((t) =>
        `${t.t} ${t.r} ${t.c} ${t.ty} ${t.lv} ${t.guide} ${t.overview}`.toLowerCase().includes(q)
      );
    }
    if (savedOnly) {
      const favIds = user ? user.favorites || [] : String(req.query.ids || '').split(',').filter(Boolean);
      list = list.filter((t) => favIds.includes(t.id));
    }

    if (sort === 'low') {
      list.sort((a, b) => a.p * (CURRENCY_USD_RATE[a.cur] || 1) - b.p * (CURRENCY_USD_RATE[b.cur] || 1));
    } else if (sort === 'short') {
      list.sort((a, b) => a.d - b.d);
    } else if (sort === 'long') {
      list.sort((a, b) => b.d - a.d);
    } else if (sort === 'rating') {
      list.sort((a, b) => b.rt - a.rt);
    }

    const total = list.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * limit;
    const items = list.slice(start, start + limit);

    res.json({ trips: items, total, page: safePage, totalPages, limit });
  } catch (err) {
    next(err);
  }
});

app.get('/api/trips/:id', async (req, res, next) => {
  try {
    const trip = trips.find((t) => t.id === req.params.id);
    if (!trip) return res.status(404).json({ error: 'Expedition not found.' });
    const db = await readDb();
    res.json({ trip: getEffectiveTrip(trip, db) });
  } catch (err) {
    next(err);
  }
});

app.post('/api/trips/:id/reviews', async (req, res, next) => {
  try {
    const trip = trips.find((t) => t.id === req.params.id);
    if (!trip) return res.status(404).json({ error: 'Expedition not found.' });

    const rating = Math.max(1, Math.min(5, Number.parseInt(req.body.rating, 10) || 5));
    const text = String(req.body.text || '').trim();
    const session = getSessionToken(req);
    const name = String(req.body.name || (session && session.name) || '').trim();

    if (name.length < 2) return res.status(400).json({ error: 'Please add your name.' });
    if (text.length < 8) return res.status(400).json({ error: 'Please share at least a few words about the trail.' });

    const palette = ['#35604F', '#6B3F2A', '#A26B45', '#4F7D5E', '#875335'];
    const nowLabel = new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
    const review = {
      id: `rev-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      name: name.slice(0, 50),
      date: `Verified · ${nowLabel}`,
      rating,
      text: text.slice(0, 600),
      color: palette[name.length % palette.length],
    };

    const updated = await mutateDb((db) => {
      if (!db.reviews) db.reviews = {};
      if (!db.reviews[trip.id]) db.reviews[trip.id] = [...(trip.reviews || [])];
      db.reviews[trip.id].unshift(review);
      return getEffectiveTrip(trip, db);
    });

    res.status(201).json({ review, trip: updated });
  } catch (err) {
    next(err);
  }
});

// ---------------- STAYS & STAY BOOKINGS ----------------

app.get('/api/stays', (req, res) => {
  const type = String(req.query.type || 'all');
  const list = type === 'all' ? stays : stays.filter((s) => s.ty === type);
  res.json({ stays: list });
});

app.get('/api/stays/:id', (req, res) => {
  const stay = stays.find((s) => s.id === req.params.id);
  if (!stay) return res.status(404).json({ error: 'Eco stay not found.' });
  res.json({ stay, rooms: STAY_ROOMS });
});

app.post('/api/stays/:id/check-availability', async (req, res, next) => {
  try {
    const stay = stays.find((s) => s.id === req.params.id);
    if (!stay) return res.status(404).json({ error: 'Eco stay not found.' });

    const db = await readDb();
    const user = await resolveSessionUser(req, db);
    const quote = computeStayQuote({
      stay,
      roomId: req.body.roomId || 'forest_nook',
      checkIn: req.body.checkIn,
      checkOut: req.body.checkOut,
      guests: req.body.guests,
      membership: user ? user.membership : 'seedling',
    });
    if (quote.error) return res.status(400).json({ error: quote.error });

    const overlapping = (db.stayBookings || []).filter(
      (b) =>
        b.stayId === stay.id &&
        b.status !== 'cancelled' &&
        !(quote.checkOut <= b.checkIn || quote.checkIn >= b.checkOut)
    ).length;

    const roomsLeft = Math.max(0, stay.roomsAvailable - overlapping);
    res.json({
      available: roomsLeft > 0,
      roomsLeft,
      quote,
      message:
        roomsLeft > 0
          ? `Available — ${roomsLeft} ${roomsLeft === 1 ? 'room' : 'rooms'} open for your dates.`
          : 'Fully booked for those dates. Please try nearby dates.',
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/stays/:id/book', async (req, res, next) => {
  try {
    const stay = stays.find((s) => s.id === req.params.id);
    if (!stay) return res.status(404).json({ error: 'Eco stay not found.' });

    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const phone = String(req.body.phone || '').trim();
    if (name.length < 2) return res.status(400).json({ error: 'Please enter your full name.' });
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
    if (phone.replace(/\D/g, '').length < 7) return res.status(400).json({ error: 'Please enter a valid phone number.' });

    const session = getSessionToken(req);

    const reservation = await mutateDb((db) => {
      const user = session ? ensureUserFromToken(db, session) : null;
      const quote = computeStayQuote({
        stay,
        roomId: req.body.roomId || 'forest_nook',
        checkIn: req.body.checkIn,
        checkOut: req.body.checkOut,
        guests: req.body.guests,
        membership: user ? user.membership : 'seedling',
      });
      if (quote.error) {
        const err = new Error(quote.error);
        err.status = 400;
        throw err;
      }

      const overlapping = (db.stayBookings || []).filter(
        (b) =>
          b.stayId === stay.id &&
          b.status !== 'cancelled' &&
          !(quote.checkOut <= b.checkIn || quote.checkIn >= b.checkOut)
      ).length;
      if (stay.roomsAvailable - overlapping <= 0) {
        const err = new Error('Sorry, no rooms left for those dates.');
        err.status = 409;
        throw err;
      }

      const ref = `WR-STAY-${Math.floor(100000 + Math.random() * 899999)}`;
      const entry = {
        ref,
        userId: user ? user.id : null,
        stayId: stay.id,
        stayTitle: stay.t,
        stayRegion: stay.r,
        ...quote,
        guestName: name,
        guestEmail: email,
        guestPhone: phone,
        notes: String(req.body.notes || '').trim().slice(0, 400),
        status: 'confirmed',
        createdAt: new Date().toISOString(),
      };
      if (!db.stayBookings) db.stayBookings = [];
      db.stayBookings.unshift(entry);
      return entry;
    });

    res.status(201).json({ reservation });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
});

// ---------------- GUIDES & POSTS ----------------

app.get('/api/guides', (req, res) => {
  const sp = String(req.query.sp || 'all').toLowerCase();
  const list = sp === 'all' ? guides : guides.filter((g) => g[2] === sp);
  res.json({ guides: list });
});

app.get('/api/posts', (req, res) => {
  const cat = String(req.query.cat || 'all');
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.max(1, Math.min(30, Number.parseInt(req.query.limit, 10) || 30));
  const includeFeatured = req.query.includeFeatured !== '0';

  let list = includeFeatured ? [...posts] : posts.slice(1);
  if (cat !== 'all') list = list.filter((p) => p.cat === cat);

  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * limit;
  res.json({ posts: list.slice(start, start + limit), total, page: safePage, totalPages });
});

app.get('/api/posts/:id', async (req, res, next) => {
  try {
    const post = posts.find((p) => p.id === req.params.id);
    if (!post) return res.status(404).json({ error: 'Article not found.' });
    const db = await readDb();
    const comments = (db.comments && db.comments[post.id]) || [];
    res.json({ post, comments });
  } catch (err) {
    next(err);
  }
});

app.post('/api/posts/:id/comments', async (req, res, next) => {
  try {
    const post = posts.find((p) => p.id === req.params.id);
    if (!post) return res.status(404).json({ error: 'Article not found.' });

    const session = getSessionToken(req);
    const name = String(req.body.name || (session && session.name) || '').trim();
    const text = String(req.body.text || '').trim();

    if (name.length < 2) return res.status(400).json({ error: 'Please enter your name.' });
    if (text.length < 4) return res.status(400).json({ error: 'Please write a short comment.' });

    const comment = {
      id: `cmt-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      name: name.slice(0, 50),
      date: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
      text: text.slice(0, 600),
    };

    const comments = await mutateDb((db) => {
      if (!db.comments) db.comments = {};
      if (!db.comments[post.id]) db.comments[post.id] = [];
      db.comments[post.id].unshift(comment);
      return db.comments[post.id];
    });

    res.status(201).json({ comment, comments });
  } catch (err) {
    next(err);
  }
});

// ---------------- AUTH & PROFILE ----------------

app.post('/api/auth/register', async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const phone = String(req.body.phone || '').trim();
    const remember = req.body.remember !== false;

    if (name.length < 2) return res.status(400).json({ error: 'Please enter your full name.' });
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
    if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });

    const user = await mutateDb((db) => {
      const exists = db.users.find((u) => u.email === email);
      if (exists) {
        const err = new Error('An account with this email already exists. Please sign in instead.');
        err.status = 409;
        throw err;
      }
      const newUser = {
        id: `usr-${crypto.randomUUID()}`,
        name: name.slice(0, 80),
        email,
        passwordHash: hashPassword(password),
        phone: phone.slice(0, 30),
        dietaryNotes: '',
        emergencyContact: '',
        membership: 'seedling',
        billing: 'monthly',
        provider: 'email',
        favorites: Array.isArray(req.body.favorites) ? req.body.favorites.slice(0, 20) : [],
        createdAt: new Date().toISOString(),
      };
      db.users.push(newUser);
      return newUser;
    });

    setSessionCookie(req, res, user, remember);
    res.status(201).json({ user: sanitizeUser(user) });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
});

app.post('/api/auth/login', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const remember = req.body.remember !== false;

    if (!isValidEmail(email) || !password) {
      return res.status(400).json({ error: 'Please enter both your email and password.' });
    }

    const db = await readDb();
    const user = db.users.find((u) => u.email === email);
    if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    setSessionCookie(req, res, user, remember);
    res.json({ user: sanitizeUser(user) });
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/oauth', async (req, res, next) => {
  try {
    const provider = String(req.body.provider || 'google').toLowerCase();
    const email = String(req.body.email || '').trim().toLowerCase();
    const name = String(req.body.name || '').trim();

    if (!isValidEmail(email)) return res.status(400).json({ error: 'Please enter a valid Google email address.' });
    if (name.length < 2) return res.status(400).json({ error: 'Please enter your display name.' });

    const user = await mutateDb((db) => {
      let existing = db.users.find((u) => u.email === email);
      if (!existing) {
        existing = {
          id: `usr-${crypto.randomUUID()}`,
          name: name.slice(0, 80),
          email,
          passwordHash: null,
          phone: '',
          dietaryNotes: '',
          emergencyContact: '',
          membership: 'seedling',
          billing: 'monthly',
          provider,
          favorites: Array.isArray(req.body.favorites) ? req.body.favorites.slice(0, 20) : [],
          createdAt: new Date().toISOString(),
        };
        db.users.push(existing);
      }
      return existing;
    });

    setSessionCookie(req, res, user, true);
    res.json({ user: sanitizeUser(user) });
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/forgot-password', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });

    const result = await mutateDb((db) => {
      const user = db.users.find((u) => u.email === email);
      if (!user) return { found: false };
      const code = String(Math.floor(100000 + Math.random() * 899999));
      if (!db.resetCodes) db.resetCodes = [];
      db.resetCodes = db.resetCodes.filter((r) => r.email !== email);
      db.resetCodes.push({
        email,
        code,
        expiresAt: Date.now() + 15 * 60 * 1000,
      });
      return { found: true, code };
    });

    if (!result.found) {
      return res.status(404).json({ error: 'No Wildroot account found with that email.' });
    }

    res.json({
      ok: true,
      message: 'A 6-digit verification code has been generated (valid for 15 minutes).',
      demoCode: result.code,
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/reset-password', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const code = String(req.body.code || '').trim();
    const newPassword = String(req.body.newPassword || '');

    if (!isValidEmail(email)) return res.status(400).json({ error: 'Invalid email address.' });
    if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: 'Enter the 6-digit verification code.' });
    if (newPassword.length < 6) return res.status(400).json({ error: 'New password must be at least 6 characters.' });

    const user = await mutateDb((db) => {
      const entry = (db.resetCodes || []).find((r) => r.email === email && r.code === code);
      if (!entry || entry.expiresAt < Date.now()) {
        const err = new Error('Invalid or expired verification code.');
        err.status = 400;
        throw err;
      }
      const target = db.users.find((u) => u.email === email);
      if (!target) {
        const err = new Error('Account not found.');
        err.status = 404;
        throw err;
      }
      target.passwordHash = hashPassword(newPassword);
      db.resetCodes = db.resetCodes.filter((r) => r.email !== email);
      return target;
    });

    setSessionCookie(req, res, user, true);
    res.json({ ok: true, user: sanitizeUser(user) });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
});

app.post('/api/auth/logout', (req, res) => {
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.get('/api/auth/me', async (req, res, next) => {
  try {
    const db = await readDb();
    const user = await resolveSessionUser(req, db);
    if (!user) return res.json({ user: null });

    const myBookings = (db.bookings || []).filter(
      (b) => b.userId === user.id || b.userEmail === user.email || b.leadEmail === user.email
    );
    const myStays = (db.stayBookings || []).filter(
      (b) => b.userId === user.id || b.guestEmail === user.email
    );
    const treesPlanted = myBookings
      .filter((b) => b.status !== 'cancelled')
      .reduce((sum, b) => sum + Number(b.treesPlanted || 0), 0);

    res.json({
      user: sanitizeUser(user),
      bookings: myBookings,
      stayBookings: myStays,
      treesPlanted,
      plan: MEMBERSHIP_PLANS[user.membership] || MEMBERSHIP_PLANS.seedling,
    });
  } catch (err) {
    next(err);
  }
});

app.patch('/api/auth/profile', async (req, res, next) => {
  try {
    const session = getSessionToken(req);
    if (!session) return res.status(401).json({ error: 'Please sign in first.' });

    const name = String(req.body.name || '').trim();
    if (name.length < 2) return res.status(400).json({ error: 'Name must be at least 2 characters.' });

    const user = await mutateDb((db) => {
      const target = ensureUserFromToken(db, session);
      if (!target) {
        const err = new Error('User not found.');
        err.status = 404;
        throw err;
      }
      target.name = name.slice(0, 80);
      target.phone = String(req.body.phone || '').trim().slice(0, 30);
      target.dietaryNotes = String(req.body.dietaryNotes || '').trim().slice(0, 300);
      target.emergencyContact = String(req.body.emergencyContact || '').trim().slice(0, 120);
      return target;
    });

    setSessionCookie(req, res, user, true);
    res.json({ user: sanitizeUser(user) });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
});

// ---------------- FAVORITES ----------------

app.get('/api/favorites', async (req, res, next) => {
  try {
    const db = await readDb();
    const user = await resolveSessionUser(req, db);
    res.json({ favorites: user ? user.favorites || [] : [] });
  } catch (err) {
    next(err);
  }
});

app.post('/api/favorites/toggle', async (req, res, next) => {
  try {
    const tripId = String(req.body.tripId || '');
    if (!trips.some((t) => t.id === tripId)) {
      return res.status(400).json({ error: 'Invalid expedition ID.' });
    }
    const session = getSessionToken(req);
    if (!session) return res.status(401).json({ error: 'Sign in required to sync favorites.' });

    const result = await mutateDb((db) => {
      const user = ensureUserFromToken(db, session);
      const favs = new Set(user.favorites || []);
      let saved = false;
      if (favs.has(tripId)) {
        favs.delete(tripId);
        saved = false;
      } else {
        favs.add(tripId);
        saved = true;
      }
      user.favorites = [...favs];
      return { saved, favorites: user.favorites };
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.post('/api/favorites/sync', async (req, res, next) => {
  try {
    const session = getSessionToken(req);
    if (!session) return res.status(401).json({ error: 'Sign in required.' });
    const incoming = Array.isArray(req.body.favorites)
      ? req.body.favorites.filter((id) => trips.some((t) => t.id === id))
      : [];

    const favorites = await mutateDb((db) => {
      const user = ensureUserFromToken(db, session);
      const merged = new Set([...(user.favorites || []), ...incoming]);
      user.favorites = [...merged];
      return user.favorites;
    });

    res.json({ favorites });
  } catch (err) {
    next(err);
  }
});

// ---------------- EXPEDITION BOOKINGS ----------------

app.post('/api/bookings/quote', async (req, res, next) => {
  try {
    const trip = trips.find((t) => t.id === req.body.tripId);
    if (!trip) return res.status(404).json({ error: 'Expedition not found.' });
    const db = await readDb();
    const user = await resolveSessionUser(req, db);
    const quote = computeTripQuote({
      trip,
      guests: req.body.guests,
      roomType: req.body.roomType,
      payOption: req.body.payOption,
      membership: user ? user.membership : 'seedling',
    });
    res.json({ quote });
  } catch (err) {
    next(err);
  }
});

app.post('/api/bookings', async (req, res, next) => {
  try {
    const trip = trips.find((t) => t.id === req.body.tripId);
    if (!trip) return res.status(404).json({ error: 'Expedition not found.' });

    const leadName = String(req.body.leadName || '').trim();
    const leadEmail = String(req.body.leadEmail || '').trim().toLowerCase();
    const leadPhone = String(req.body.leadPhone || '').trim();
    const departureId = String(req.body.departureId || '');

    if (leadName.length < 2) return res.status(400).json({ error: 'Please enter the lead explorer’s full name.' });
    if (!isValidEmail(leadEmail)) return res.status(400).json({ error: 'Please enter a valid email address.' });
    if (leadPhone.replace(/\D/g, '').length < 7) return res.status(400).json({ error: 'Please enter a valid phone number.' });

    const cardErr = validateCard({
      cardNumber: req.body.cardNumber,
      expiry: req.body.expiry,
      cvc: req.body.cvc,
    });
    if (cardErr) return res.status(400).json({ error: cardErr });

    const session = getSessionToken(req);

    const booking = await mutateDb((db) => {
      const user = session ? ensureUserFromToken(db, session) : null;
      const effectiveDeps = getEffectiveDepartures(trip, db);
      const dep = effectiveDeps.find((d) => d.id === departureId || d.label === departureId) || effectiveDeps[0];
      const guests = Math.max(1, Math.min(8, Number.parseInt(req.body.guests, 10) || 2));

      if (!dep || dep.spotsLeft < guests) {
        const err = new Error(`Only ${dep ? dep.spotsLeft : 0} spots left on ${dep ? dep.label : 'that departure'}.`);
        err.status = 409;
        throw err;
      }

      const quote = computeTripQuote({
        trip,
        guests,
        roomType: req.body.roomType,
        payOption: req.body.payOption,
        membership: user ? user.membership : 'seedling',
      });

      const key = `${trip.id}:${dep.id}`;
      if (!db.departureBookings) db.departureBookings = {};
      db.departureBookings[key] = Number(db.departureBookings[key] || 0) + guests;

      const ref = `WR-${Math.floor(100000 + Math.random() * 899999)}`;
      const entry = {
        ref,
        userId: user ? user.id : null,
        userEmail: user ? user.email : leadEmail,
        tripId: trip.id,
        tripTitle: trip.t,
        tripLocation: `${trip.r}, ${trip.c}`,
        tripDays: trip.d,
        tripImg: U(trip.img, 400),
        departureId: dep.id,
        departureLabel: dep.label,
        ...quote,
        leadName: leadName.slice(0, 80),
        leadEmail,
        leadPhone: leadPhone.slice(0, 30),
        fitness: String(req.body.fitness || 'I walk often').slice(0, 60),
        notes: String(req.body.notes || '').trim().slice(0, 400),
        gps: trip.gps,
        status: 'confirmed',
        createdAt: new Date().toISOString(),
      };
      if (!db.bookings) db.bookings = [];
      db.bookings.unshift(entry);
      return entry;
    });

    res.status(201).json({ booking });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
});

app.get('/api/bookings/:ref', async (req, res, next) => {
  try {
    const db = await readDb();
    const booking = (db.bookings || []).find((b) => b.ref === req.params.ref);
    if (!booking) return res.status(404).json({ error: 'Booking not found.' });
    res.json({ booking });
  } catch (err) {
    next(err);
  }
});

app.post('/api/bookings/:ref/cancel', async (req, res, next) => {
  try {
    const session = getSessionToken(req);
    if (!session) return res.status(401).json({ error: 'Please sign in to manage bookings.' });

    const booking = await mutateDb((db) => {
      const target = (db.bookings || []).find((b) => b.ref === req.params.ref);
      if (!target) {
        const err = new Error('Booking not found.');
        err.status = 404;
        throw err;
      }
      if (target.userId && target.userId !== session.id && target.userEmail !== session.email) {
        const err = new Error('You do not have permission to cancel this booking.');
        err.status = 403;
        throw err;
      }
      if (target.status === 'cancelled') return target;

      target.status = 'cancelled';
      target.cancelledAt = new Date().toISOString();
      const key = `${target.tripId}:${target.departureId}`;
      if (db.departureBookings && db.departureBookings[key]) {
        db.departureBookings[key] = Math.max(0, Number(db.departureBookings[key]) - Number(target.guests || 1));
      }
      return target;
    });

    res.json({ booking });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
});

// ---------------- MEMBERSHIP ----------------

app.post('/api/membership/subscribe', async (req, res, next) => {
  try {
    const planId = String(req.body.plan || '').toLowerCase();
    const billing = req.body.billing === 'yearly' ? 'yearly' : 'monthly';
    const plan = MEMBERSHIP_PLANS[planId];
    if (!plan) return res.status(400).json({ error: 'Invalid membership plan.' });

    const session = getSessionToken(req);
    if (!session) {
      return res.status(401).json({ error: 'Please sign in or create an account to activate a membership.' });
    }

    if (plan.monthlyPrice > 0) {
      const cardErr = validateCard({
        cardNumber: req.body.cardNumber,
        expiry: req.body.expiry,
        cvc: req.body.cvc,
      });
      if (cardErr) return res.status(400).json({ error: cardErr });
    }

    const user = await mutateDb((db) => {
      const target = ensureUserFromToken(db, session);
      target.membership = plan.id;
      target.billing = billing;
      target.membershipUpdatedAt = new Date().toISOString();
      return target;
    });

    setSessionCookie(req, res, user, true);
    res.json({
      user: sanitizeUser(user),
      plan,
      charged: billing === 'yearly' ? plan.yearlyPrice : plan.monthlyPrice,
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/membership/cancel', async (req, res, next) => {
  try {
    const session = getSessionToken(req);
    if (!session) return res.status(401).json({ error: 'Please sign in first.' });

    const user = await mutateDb((db) => {
      const target = ensureUserFromToken(db, session);
      target.membership = 'seedling';
      target.billing = 'monthly';
      return target;
    });

    setSessionCookie(req, res, user, true);
    res.json({ user: sanitizeUser(user), plan: MEMBERSHIP_PLANS.seedling });
  } catch (err) {
    next(err);
  }
});

// ---------------- CONTACT & NEWSLETTER ----------------

app.post('/api/contact', async (req, res, next) => {
  try {
    const topic = String(req.body.topic || 'Plan a trip').trim();
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const month = String(req.body.month || 'Any time').trim();
    const groupSize = String(req.body.groupSize || 'Just me').trim();
    const message = String(req.body.message || '').trim();

    if (name.length < 2) return res.status(400).json({ error: 'Please add your name.' });
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Please add a valid email.' });
    if (message.length < 5) return res.status(400).json({ error: 'Please write a short message so we can help.' });

    const ticket = await mutateDb((db) => {
      const entry = {
        id: `WR-MSG-${Math.floor(1000 + Math.random() * 9000)}`,
        topic: topic.slice(0, 60),
        name: name.slice(0, 80),
        email,
        month: month.slice(0, 40),
        groupSize: groupSize.slice(0, 40),
        message: message.slice(0, 1500),
        createdAt: new Date().toISOString(),
      };
      if (!db.contacts) db.contacts = [];
      db.contacts.unshift(entry);
      return entry;
    });

    res.status(201).json({ ok: true, ticket });
  } catch (err) {
    next(err);
  }
});

app.post('/api/newsletter', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });

    const status = await mutateDb((db) => {
      if (!db.newsletter) db.newsletter = [];
      if (db.newsletter.includes(email)) return 'already_subscribed';
      db.newsletter.push(email);
      return 'subscribed';
    });

    res.status(status === 'subscribed' ? 201 : 200).json({
      ok: true,
      status,
      message:
        status === 'already_subscribed'
          ? 'You’re already on our trail notes list — thank you!'
          : 'Subscribed! See you on the trail next month.',
    });
  } catch (err) {
    next(err);
  }
});

// API 404 + Error Handler
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

app.use((err, req, res, _next) => {
  console.error('[wildroot-api]', err);
  res.status(500).json({ error: 'Something went wrong on our trail server. Please try again.' });
});

module.exports = app;
