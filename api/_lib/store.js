const fs = require('fs');
const path = require('path');
const { trips, posts } = require('./catalog');
const { hashPassword } = require('./auth');

const KV_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const KV_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const PG_URL = process.env.POSTGRES_URL || process.env.DATABASE_URL;
const KV_KEY = 'wildroot:db:v1';

let pgPool = null;
let pgReady = false;

function detectMode() {
  if (KV_URL && KV_TOKEN) return 'upstash-kv';
  if (PG_URL) return 'postgres';
  if (process.env.VERCEL) return 'tmp-ephemeral';
  return 'file';
}

function createSeedData() {
  const initialReviews = {};
  for (const trip of trips) {
    initialReviews[trip.id] = (trip.reviews || []).map((r) => ({ ...r }));
  }

  const initialComments = {
    'oldest-tree': [
      {
        id: 'cmt-1',
        name: 'Karthik Rao',
        date: 'Nov 20, 2026',
        text: 'Stopped beneath that exact fig on the October Shola traverse — ten quiet minutes felt longer and calmer than a whole week off.',
      },
    ],
    packing: [
      {
        id: 'cmt-2',
        name: 'Meghna S.',
        date: 'Oct 18, 2026',
        text: 'Ditching spare denim and borrowing rain shells at the lodge halved my pack weight. Great checklist.',
      },
    ],
  };
  for (const p of posts) {
    if (!initialComments[p.id]) initialComments[p.id] = [];
  }

  return {
    version: 1,
    users: [
      {
        id: 'usr-demo-1',
        name: 'Aarav Menon',
        email: 'demo@wildroot.in',
        passwordHash: hashPassword('wildroot123'),
        phone: '+91 98450 12345',
        dietaryNotes: 'Vegetarian meals preferred',
        emergencyContact: 'Kavya Menon · +91 98450 54321',
        membership: 'trail',
        billing: 'yearly',
        provider: 'email',
        favorites: ['shola', 'dolomites'],
        createdAt: '2026-08-14T09:30:00.000Z',
      },
    ],
    bookings: [
      {
        ref: 'WR-482190',
        userId: 'usr-demo-1',
        userEmail: 'demo@wildroot.in',
        tripId: 'shola',
        tripTitle: 'Shola Forest Traverse',
        tripLocation: 'Western Ghats, India',
        departureId: '2027-02-06',
        departureLabel: 'Sat, 6 Feb 2027',
        guests: 2,
        roomType: 'shared',
        payOption: 'deposit',
        currency: '₹',
        subtotal: 77000,
        roomUpgrade: 0,
        memberDiscount: 7700,
        payDiscount: 0,
        trailFund: 3465,
        total: 72765,
        paidNow: 14553,
        balanceDue: 58212,
        treesPlanted: 20,
        gps: '10.1724° N, 77.0595° E',
        leadName: 'Aarav Menon',
        leadEmail: 'demo@wildroot.in',
        leadPhone: '+91 98450 12345',
        fitness: 'I walk often',
        notes: 'Vegetarian meals preferred',
        status: 'confirmed',
        createdAt: '2026-11-10T11:20:00.000Z',
      },
    ],
    stayBookings: [],
    contacts: [],
    newsletter: ['demo@wildroot.in'],
    reviews: initialReviews,
    comments: initialComments,
    departureBookings: {},
    resetCodes: [],
    plantedTreesBonus: 0,
  };
}

function getLocalPath() {
  if (process.env.VERCEL) return '/tmp/wildroot-db.json';
  return path.join(process.cwd(), '.data', 'db.json');
}

async function kvCommand(args) {
  const res = await fetch(KV_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${KV_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  if (!res.ok) {
    throw new Error(`KV request failed (${res.status})`);
  }
  const data = await res.json();
  return data.result;
}

async function getPool() {
  if (!pgPool) {
    const { Pool } = require('pg');
    pgPool = new Pool({
      connectionString: PG_URL,
      ssl: PG_URL.includes('localhost') || PG_URL.includes('127.0.0.1') ? false : { rejectUnauthorized: false },
      max: 3,
    });
  }
  if (!pgReady) {
    await pgPool.query(
      'CREATE TABLE IF NOT EXISTS wildroot_state (key TEXT PRIMARY KEY, value JSONB NOT NULL, updated_at TIMESTAMPTZ DEFAULT NOW())'
    );
    pgReady = true;
  }
  return pgPool;
}

async function readDb() {
  const mode = detectMode();
  if (mode === 'upstash-kv') {
    const raw = await kvCommand(['GET', KV_KEY]);
    if (raw) {
      return typeof raw === 'string' ? JSON.parse(raw) : raw;
    }
    const seed = createSeedData();
    await kvCommand(['SET', KV_KEY, JSON.stringify(seed)]);
    return seed;
  }

  if (mode === 'postgres') {
    const pool = await getPool();
    const { rows } = await pool.query('SELECT value FROM wildroot_state WHERE key = $1', [KV_KEY]);
    if (rows.length > 0 && rows[0].value) {
      return rows[0].value;
    }
    const seed = createSeedData();
    await pool.query(
      'INSERT INTO wildroot_state (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()',
      [KV_KEY, JSON.stringify(seed)]
    );
    return seed;
  }

  const filePath = getLocalPath();
  if (fs.existsSync(filePath)) {
    try {
      const content = fs.readFileSync(filePath, 'utf8');
      if (content.trim()) return JSON.parse(content);
    } catch {
      // fall through to re-seed
    }
  }
  const seed = createSeedData();
  await writeDb(seed);
  return seed;
}

async function writeDb(data) {
  const mode = detectMode();
  if (mode === 'upstash-kv') {
    await kvCommand(['SET', KV_KEY, JSON.stringify(data)]);
    return data;
  }

  if (mode === 'postgres') {
    const pool = await getPool();
    await pool.query(
      'INSERT INTO wildroot_state (key, value, updated_at) VALUES ($1, $2::jsonb, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()',
      [KV_KEY, JSON.stringify(data)]
    );
    return data;
  }

  const filePath = getLocalPath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
  return data;
}

let writeQueue = Promise.resolve();

function mutateDb(mutator) {
  const task = writeQueue.then(async () => {
    const db = await readDb();
    const result = await mutator(db);
    await writeDb(db);
    return result;
  });
  writeQueue = task.catch(() => {});
  return task;
}

module.exports = {
  detectMode,
  readDb,
  writeDb,
  mutateDb,
};
