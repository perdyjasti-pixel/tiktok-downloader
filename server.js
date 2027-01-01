const express = require('express');
const path = require('path');
const { Readable } = require('stream');

const app = express();
const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || (process.env.PORT || process.env.K_SERVICE || process.env.RENDER || process.env.RAILWAY_ENVIRONMENT ? '0.0.0.0' : '127.0.0.1');

app.set('trust proxy', 1);
app.disable('x-powered-by');

// Security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

// Simple per-IP rate limiter for API endpoints (max 30 requests / minute)
const rateBuckets = new Map();
function apiRateLimit(req, res, next) {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  const now = Date.now();
  const windowMs = 60_000;
  const maxReq = 30;
  const entry = rateBuckets.get(ip);

  if (!entry || now > entry.resetAt) {
    rateBuckets.set(ip, { count: 1, resetAt: now + windowMs });
    return next();
  }

  if (entry.count >= maxReq) {
    return res.status(429).json({
      ok: false,
      error: 'Terlalu banyak permintaan dalam waktu singkat. Silakan tunggu sebentar lalu coba lagi.',
    });
  }

  entry.count += 1;
  return next();
}

// Periodically clean up stale rate limit entries
setInterval(() => {
  const now = Date.now();
  for (const [key, val] of rateBuckets.entries()) {
    if (now > val.resetAt) rateBuckets.delete(key);
  }
}, 5 * 60_000).unref();

function getBaseUrl(req) {
  if (process.env.SITE_URL) {
    return process.env.SITE_URL.replace(/\/+$/, '');
  }
  const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
  const host = req.get('host');
  return `${proto}://${host}`;
}

// Dynamic SEO files (automatically match custom domain once connected)
app.get('/robots.txt', (req, res) => {
  const baseUrl = getBaseUrl(req);
  res.type('text/plain').send(
    [
      'User-agent: *',
      'Allow: /',
      'Disallow: /api/',
      'Disallow: /analytics',
      '',
      `Sitemap: ${baseUrl}/sitemap.xml`,
      '',
    ].join('\n')
  );
});

app.get('/sitemap.xml', (req, res) => {
  const baseUrl = getBaseUrl(req);
  const lastmod = new Date().toISOString().slice(0, 10);
  const pages = [
    { loc: '/', changefreq: 'daily', priority: '1.0' },
    { loc: '/tentang', changefreq: 'monthly', priority: '0.6' },
    { loc: '/kontak', changefreq: 'monthly', priority: '0.6' },
    { loc: '/privasi', changefreq: 'monthly', priority: '0.5' },
    { loc: '/ketentuan', changefreq: 'monthly', priority: '0.5' },
  ];

  const urls = pages
    .map(
      (p) =>
        `  <url>\n    <loc>${baseUrl}${p.loc}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>${p.changefreq}</changefreq>\n    <priority>${p.priority}</priority>\n  </url>`
    )
    .join('\n');

  res
    .type('application/xml')
    .send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`
    );
});

// Validate TikTok / Douyin URLs
function extractTikTokUrl(rawInput) {
  if (typeof rawInput !== 'string') return null;
  const trimmed = rawInput.trim();
  const match = trimmed.match(/https?:\/\/[^\s]+/i);
  const candidate = match ? match[0] : trimmed;

  try {
    const parsed = new URL(candidate);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    const host = parsed.hostname.toLowerCase();
    const allowed = [
      'tiktok.com',
      'www.tiktok.com',
      'm.tiktok.com',
      'vm.tiktok.com',
      'vt.tiktok.com',
      'lite.tiktok.com',
      'douyin.com',
      'www.douyin.com',
      'v.douyin.com',
    ];
    if (allowed.some((domain) => host === domain || host.endsWith('.' + domain))) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

// Guard proxy downloads against SSRF
function isAllowedMediaHost(urlString) {
  try {
    const parsed = new URL(urlString);
    if (!['http:', 'https:'].includes(parsed.protocol)) return false;
    const host = parsed.hostname.toLowerCase();
    const allowedSuffixes = [
      'tikwm.com',
      'tiktokcdn.com',
      'tiktokcdn-us.com',
      'tiktokcdn-eu.com',
      'tiktokv.com',
      'tiktokv.us',
      'muscdn.com',
      'byteoversea.com',
      'ibytedtos.com',
      'ibyteimg.com',
      'byteimg.com',
      'douyinpic.com',
      'douyinvod.com',
      'snssdk.com',
      'ttwstatic.com',
      'ipstatp.com',
      'akamaized.net',
    ];
    return allowedSuffixes.some((suffix) => host === suffix || host.endsWith('.' + suffix));
  } catch {
    return false;
  }
}

function sanitizeFilename(name, fallback) {
  if (!name || typeof name !== 'string') return fallback;
  const cleaned = name
    .replace(/[^\w\s\-().]/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 80)
    .trim();
  return cleaned || fallback;
}

function formatAbsoluteUrl(url) {
  if (!url || typeof url !== 'string') return null;
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  if (url.startsWith('/')) return `https://www.tikwm.com${url}`;
  return url;
}

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'tiktok-downloader' });
});

// Global Permanent Realtime Visitor Analytics (Upstash Redis / Vercel KV REST API)
// Automatically uses KV_REST_API_URL + KV_REST_API_TOKEN or UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN.
// All keys use the "tiksnap:" prefix so it safely shares the same Upstash Redis DB with other projects.
const ONLINE_TTL_MS = 60_000;
const MAX_RECENT_EVENTS = 25;
const REDIS_PREFIX = 'tiksnap:stats:';

function getRedisConfig() {
  const url = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const token = (process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  if (!url || !token) return null;
  return { url, token };
}

async function redisPipeline(cfg, commands) {
  const res = await fetch(`${cfg.url}/pipeline`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw new Error(`REDIS_${res.status}`);
  return res.json();
}

function getWibParts(ts = Date.now()) {
  const wib = new Date(ts + 7 * 60 * 60 * 1000);
  const yyyy = wib.getUTCFullYear();
  const mm = String(wib.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(wib.getUTCDate()).padStart(2, '0');
  const hh = String(wib.getUTCHours()).padStart(2, '0');
  const mi = String(wib.getUTCMinutes()).padStart(2, '0');
  const ss = String(wib.getUTCSeconds()).padStart(2, '0');
  return {
    day: `${yyyy}-${mm}-${dd}`,
    month: `${yyyy}-${mm}`,
    year: `${yyyy}`,
    hour: hh,
    timeLabel: `${hh}:${mi}:${ss} WIB`,
  };
}

function arrToNumMap(arr) {
  const out = {};
  if (!Array.isArray(arr)) return out;
  for (let i = 0; i < arr.length - 1; i += 2) {
    out[String(arr[i])] = Number(arr[i + 1]) || 0;
  }
  return out;
}

function sanitizeSessionId(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().slice(0, 80);
  return /^[a-zA-Z0-9_-]{8,80}$/.test(cleaned) ? cleaned : null;
}

function normalizePagePath(raw) {
  let p = String(raw || '/').split('?')[0].split('#')[0].trim();
  p = p.replace(/[^a-zA-Z0-9._/-]/g, '');
  if (!p.startsWith('/')) p = '/' + p;
  if (p === '/index.html' || p === '') return '/';
  return p.slice(0, 60);
}

function detectDevice(ua) {
  const s = String(ua || '').toLowerCase();
  if (/ipad|tablet|playbook|silk/.test(s)) return 'Tablet';
  if (/mobile|iphone|ipod|android|blackberry|opera mini|iemobile/.test(s)) return 'HP / Mobile';
  return 'Laptop / PC';
}

function classifyReferrer(rawRef) {
  const r = String(rawRef || '').toLowerCase();
  if (!r) return 'Langsung';
  if (r.includes('google.')) return 'Google Search';
  if (r.includes('whatsapp') || r.includes('wa.me')) return 'WhatsApp';
  if (r.includes('instagram')) return 'Instagram';
  if (r.includes('tiktok')) return 'TikTok';
  if (r.includes('facebook') || r.includes('fb.')) return 'Facebook';
  if (r.includes('t.co') || r.includes('twitter') || r.includes('x.com')) return 'X / Twitter';
  if (r.includes('tiksnap.my.id') || r.includes('vercel.app')) return 'Internal';
  return 'Lainnya';
}

function getCountryCode(req) {
  const header = req.get('x-vercel-ip-country') || req.get('cf-ipcountry') || '';
  const code = header.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : '';
}

function incMap(obj, key) {
  obj[key] = (obj[key] || 0) + 1;
}

// Fallback warm-memory store (used only when Upstash Redis env vars are not configured yet)
const memStore = globalThis.__TIKSNAP_ANALYTICS__ || {
  total: 0,
  daily: {},
  monthly: {},
  yearly: {},
  hourlyByDay: {},
  pages: {},
  devices: {},
  referrers: {},
  countries: {},
  online: new Map(), // sessionId -> lastSeen
  seenSessions: new Set(),
  recent: [],
};
globalThis.__TIKSNAP_ANALYTICS__ = memStore;

function pruneMemOnline(now = Date.now()) {
  for (const [id, ts] of memStore.online.entries()) {
    if (now - ts > ONLINE_TTL_MS) memStore.online.delete(id);
  }
}

async function recordVisitorPing(req, { sessionId, page, referrer, isNew }) {
  const now = Date.now();
  const wib = getWibParts(now);
  const cleanPage = normalizePagePath(page);
  const device = detectDevice(req.get('user-agent'));
  const refSource = classifyReferrer(referrer);
  const country = getCountryCode(req) || 'ID';
  const cfg = getRedisConfig();

  if (cfg) {
    try {
      const checkSeen = isNew !== false && sessionId;
      let shouldCountVisit = false;

      if (checkSeen) {
        const seenRes = await redisPipeline(cfg, [
          ['SADD', `${REDIS_PREFIX}seen:${wib.day}`, sessionId],
          ['EXPIRE', `${REDIS_PREFIX}seen:${wib.day}`, 60 * 60 * 24 * 3],
        ]);
        shouldCountVisit = Number(seenRes?.[0]?.result) === 1;
      }

      const cmds = [
        ['ZADD', `${REDIS_PREFIX}online`, String(now), sessionId || `anon_${now}`],
        ['ZREMRANGEBYSCORE', `${REDIS_PREFIX}online`, '-inf', String(now - ONLINE_TTL_MS)],
      ];

      if (shouldCountVisit) {
        const event = JSON.stringify({
          page: cleanPage,
          device,
          ref: refSource,
          country,
          ts: now,
        });
        cmds.push(
          ['INCR', `${REDIS_PREFIX}total`],
          ['HINCRBY', `${REDIS_PREFIX}daily`, wib.day, '1'],
          ['HINCRBY', `${REDIS_PREFIX}monthly`, wib.month, '1'],
          ['HINCRBY', `${REDIS_PREFIX}yearly`, wib.year, '1'],
          ['HINCRBY', `${REDIS_PREFIX}hourly:${wib.day}`, wib.hour, '1'],
          ['EXPIRE', `${REDIS_PREFIX}hourly:${wib.day}`, 60 * 60 * 24 * 7],
          ['HINCRBY', `${REDIS_PREFIX}pages`, cleanPage, '1'],
          ['HINCRBY', `${REDIS_PREFIX}devices`, device, '1'],
          ['HINCRBY', `${REDIS_PREFIX}refs`, refSource, '1'],
          ['HINCRBY', `${REDIS_PREFIX}countries`, country, '1'],
          ['LPUSH', `${REDIS_PREFIX}recent`, event],
          ['LTRIM', `${REDIS_PREFIX}recent`, '0', String(MAX_RECENT_EVENTS - 1)]
        );
      }

      cmds.push(
        ['ZCARD', `${REDIS_PREFIX}online`],
        ['GET', `${REDIS_PREFIX}total`],
        ['HGET', `${REDIS_PREFIX}daily`, wib.day]
      );

      const results = await redisPipeline(cfg, cmds);
      const len = results.length;
      return {
        ok: true,
        persistent: true,
        online: Number(results[len - 3]?.result) || 0,
        total: Number(results[len - 2]?.result) || 0,
        today: Number(results[len - 1]?.result) || 0,
      };
    } catch (err) {
      console.error('[analytics] Redis write error, falling back to memory:', err.message);
    }
  }

  // Warm-memory fallback
  pruneMemOnline(now);
  if (sessionId) {
    memStore.online.set(sessionId, now);
    const seenKey = `${wib.day}:${sessionId}`;
    if (isNew !== false && !memStore.seenSessions.has(seenKey)) {
      memStore.seenSessions.add(seenKey);
      if (memStore.seenSessions.size > 20_000) {
        memStore.seenSessions.delete(memStore.seenSessions.values().next().value);
      }
      memStore.total += 1;
      incMap(memStore.daily, wib.day);
      incMap(memStore.monthly, wib.month);
      incMap(memStore.yearly, wib.year);
      if (!memStore.hourlyByDay[wib.day]) memStore.hourlyByDay[wib.day] = {};
      incMap(memStore.hourlyByDay[wib.day], wib.hour);
      incMap(memStore.pages, cleanPage);
      incMap(memStore.devices, device);
      incMap(memStore.referrers, refSource);
      incMap(memStore.countries, country);
      memStore.recent.unshift({ page: cleanPage, device, ref: refSource, country, ts: now });
      if (memStore.recent.length > MAX_RECENT_EVENTS) {
        memStore.recent.length = MAX_RECENT_EVENTS;
      }
    }
  }

  return {
    ok: true,
    persistent: false,
    online: memStore.online.size,
    today: memStore.daily[wib.day] || 0,
    total: memStore.total,
  };
}

app.post('/api/visitors/ping', async (req, res) => {
  const sessionId = sanitizeSessionId(req.body?.sessionId);
  const data = await recordVisitorPing(req, {
    sessionId,
    page: req.body?.page || '/',
    referrer: req.body?.referrer || '',
    isNew: req.body?.isNew,
  });
  res.json(data);
});

app.post('/api/visitors/leave', async (req, res) => {
  const sessionId = sanitizeSessionId(req.body?.sessionId);
  if (sessionId) {
    const cfg = getRedisConfig();
    if (cfg) {
      try {
        await redisPipeline(cfg, [['ZREM', `${REDIS_PREFIX}online`, sessionId]]);
      } catch {}
    }
    memStore.online.delete(sessionId);
  }
  res.status(204).end();
});

app.get('/api/analytics', async (_req, res) => {
  const now = Date.now();
  const wib = getWibParts(now);
  const cfg = getRedisConfig();

  if (cfg) {
    try {
      const results = await redisPipeline(cfg, [
        ['ZREMRANGEBYSCORE', `${REDIS_PREFIX}online`, '-inf', String(now - ONLINE_TTL_MS)],
        ['ZCARD', `${REDIS_PREFIX}online`],
        ['GET', `${REDIS_PREFIX}total`],
        ['HGETALL', `${REDIS_PREFIX}daily`],
        ['HGETALL', `${REDIS_PREFIX}monthly`],
        ['HGETALL', `${REDIS_PREFIX}yearly`],
        ['HGETALL', `${REDIS_PREFIX}hourly:${wib.day}`],
        ['HGETALL', `${REDIS_PREFIX}pages`],
        ['HGETALL', `${REDIS_PREFIX}devices`],
        ['HGETALL', `${REDIS_PREFIX}refs`],
        ['HGETALL', `${REDIS_PREFIX}countries`],
        ['LRANGE', `${REDIS_PREFIX}recent`, '0', String(MAX_RECENT_EVENTS - 1)],
      ]);

      const rawRecent = Array.isArray(results[11]?.result) ? results[11].result : [];
      const recent = rawRecent
        .map((item) => {
          try {
            return JSON.parse(item);
          } catch {
            return null;
          }
        })
        .filter(Boolean);

      const daily = arrToNumMap(results[3]?.result);

      return res.json({
        ok: true,
        persistent: true,
        mode: 'global_upstash',
        updatedAt: wib.timeLabel,
        todayKey: wib.day,
        online: Number(results[1]?.result) || 0,
        total: Number(results[2]?.result) || 0,
        today: daily[wib.day] || 0,
        daily,
        monthly: arrToNumMap(results[4]?.result),
        yearly: arrToNumMap(results[5]?.result),
        hourly: arrToNumMap(results[6]?.result),
        pages: arrToNumMap(results[7]?.result),
        devices: arrToNumMap(results[8]?.result),
        referrers: arrToNumMap(results[9]?.result),
        countries: arrToNumMap(results[10]?.result),
        recent,
      });
    } catch (err) {
      console.error('[api/analytics] Redis read error:', err.message);
    }
  }

  pruneMemOnline(now);
  return res.json({
    ok: true,
    persistent: false,
    mode: 'memory_fallback',
    updatedAt: wib.timeLabel,
    todayKey: wib.day,
    online: memStore.online.size,
    total: memStore.total,
    today: memStore.daily[wib.day] || 0,
    daily: { ...memStore.daily },
    monthly: { ...memStore.monthly },
    yearly: { ...memStore.yearly },
    hourly: { ...(memStore.hourlyByDay[wib.day] || {}) },
    pages: { ...memStore.pages },
    devices: { ...memStore.devices },
    referrers: { ...memStore.referrers },
    countries: { ...memStore.countries },
    recent: [...memStore.recent],
  });
});

app.post('/api/fetch', apiRateLimit, async (req, res) => {
  const rawUrl = req.body?.url;
  const cleanUrl = extractTikTokUrl(rawUrl);

  if (!cleanUrl) {
    return res.status(400).json({
      ok: false,
      error: 'Link tidak valid. Pastikan kamu menempel tautan video atau slideshow TikTok yang benar.',
    });
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 18000);

    const apiParams = new URLSearchParams({
      url: cleanUrl,
      hd: '1',
    });

    const response = await fetch(`https://www.tikwm.com/api/?${apiParams.toString()}`, {
      method: 'GET',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      return res.status(502).json({
        ok: false,
        error: 'Server pemroses sedang sibuk. Silakan coba beberapa saat lagi.',
      });
    }

    const payload = await response.json();

    if (!payload || payload.code !== 0 || !payload.data) {
      const apiMsg = payload?.msg || '';
      const friendly =
        /private|not found|deleted|invalid|url/i.test(apiMsg)
          ? 'Video tidak ditemukan, sudah dihapus, atau akun kreator bersifat privat.'
          : 'Gagal mengambil data video TikTok. Pastikan tautan dapat diakses secara publik.';
      return res.status(422).json({
        ok: false,
        error: friendly,
      });
    }

    const d = payload.data;
    const images = Array.isArray(d.images) ? d.images.map(formatAbsoluteUrl).filter(Boolean) : [];
    const isSlideshow = images.length > 0;

    return res.json({
      ok: true,
      data: {
        id: d.id || '',
        sourceUrl: cleanUrl,
        title: d.title || 'Video TikTok',
        cover: formatAbsoluteUrl(d.cover || d.origin_cover),
        duration: Number(d.duration) || 0,
        createdAt: d.create_time ? Number(d.create_time) * 1000 : null,
        isSlideshow,
        images,
        author: {
          id: d.author?.id || '',
          uniqueId: d.author?.unique_id || 'tiktok',
          nickname: d.author?.nickname || d.author?.unique_id || 'Kreator TikTok',
          avatar: formatAbsoluteUrl(d.author?.avatar),
        },
        stats: {
          playCount: Number(d.play_count) || 0,
          diggCount: Number(d.digg_count) || 0,
          commentCount: Number(d.comment_count) || 0,
          shareCount: Number(d.share_count) || 0,
        },
        media: {
          play: formatAbsoluteUrl(d.play),
          hdplay: formatAbsoluteUrl(d.hdplay),
          wmplay: formatAbsoluteUrl(d.wmplay),
          music: formatAbsoluteUrl(d.music || d.music_info?.play),
          musicTitle: d.music_info?.title || 'Audio Original',
          musicAuthor: d.music_info?.author || d.author?.nickname || '',
          size: Number(d.size) || 0,
          hdSize: Number(d.hd_size) || 0,
          wmSize: Number(d.wm_size) || 0,
        },
      },
    });
  } catch (err) {
    console.error('[api/fetch] error:', err.message);
    if (err.name === 'AbortError') {
      return res.status(504).json({
        ok: false,
        error: 'Waktu koneksi habis. Periksa koneksi internet dan coba lagi.',
      });
    }
    return res.status(500).json({
      ok: false,
      error: 'Terjadi kesalahan saat memproses link TikTok. Coba lagi sebentar.',
    });
  }
});

app.get('/api/download', async (req, res) => {
  const targetUrl = req.query.url;
  const type = req.query.type || 'video';
  const rawFilename = req.query.filename || `tiktok_downloader_${Date.now()}`;

  if (typeof targetUrl !== 'string' || !isAllowedMediaHost(targetUrl)) {
    return res.status(400).send('URL unduhan tidak diizinkan atau tidak valid.');
  }

  let ext = '.mp4';
  let defaultMime = 'video/mp4';
  if (type === 'audio') {
    ext = '.mp3';
    defaultMime = 'audio/mpeg';
  } else if (type === 'image') {
    ext = '.jpg';
    defaultMime = 'image/jpeg';
  }

  const safeBase = sanitizeFilename(rawFilename, `tiktok_downloader_${Date.now()}`);
  const finalFilename = safeBase.toLowerCase().endsWith(ext) ? safeBase : `${safeBase}${ext}`;

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);

    const upstream = await fetch(targetUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Referer: 'https://www.tikwm.com/',
      },
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!upstream.ok || !upstream.body) {
      return res.status(502).send('Gagal mengunduh file dari server media.');
    }

    const contentType = upstream.headers.get('content-type') || defaultMime;
    const contentLength = upstream.headers.get('content-length');

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${finalFilename}"`);
    res.setHeader('Cache-Control', 'no-store');
    if (contentLength) {
      res.setHeader('Content-Length', contentLength);
    }

    const nodeStream = Readable.fromWeb(upstream.body);
    nodeStream.on('error', (streamErr) => {
      console.error('[api/download] stream error:', streamErr.message);
      if (!res.headersSent) res.status(500).end();
      else res.end();
    });
    nodeStream.pipe(res);
  } catch (err) {
    console.error('[api/download] error:', err.message);
    if (!res.headersSent) {
      res.status(500).send('Gagal memulai unduhan. Coba buka ulang atau unduh format lain.');
    }
  }
});

// Fallback to index.html for unknown routes
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

if (!process.env.VERCEL) {
  app.listen(PORT, HOST, () => {
    console.log(`TikTok Downloader berjalan di http://localhost:${PORT}`);
  });
}

module.exports = app;
