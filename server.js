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

// Real-time privacy-friendly visitor tracker (deduplicated per tab sessionId, zero fake counts)
const ACTIVE_TTL_MS = 50_000;
const activeVisitors = new Map(); // sessionId -> lastSeen timestamp
const seenToday = new Set(); // unique sessionIds for current WIB date
const seenTotal = new Set(); // unique sessionIds seen by this server instance
let currentWibDate = getWibDateKey();

function getWibDateKey() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
}

function pruneVisitors() {
  const now = Date.now();
  for (const [id, lastSeen] of activeVisitors.entries()) {
    if (now - lastSeen > ACTIVE_TTL_MS) {
      activeVisitors.delete(id);
    }
  }
  const today = getWibDateKey();
  if (today !== currentWibDate) {
    currentWibDate = today;
    seenToday.clear();
  }
}

function sanitizeSessionId(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().slice(0, 80);
  return /^[a-zA-Z0-9_-]{8,80}$/.test(cleaned) ? cleaned : null;
}

app.post('/api/visitors/ping', (req, res) => {
  pruneVisitors();
  const sessionId = sanitizeSessionId(req.body?.sessionId);
  if (sessionId) {
    activeVisitors.set(sessionId, Date.now());
    seenToday.add(sessionId);
    seenTotal.add(sessionId);
    // Keep memory bounded on very high traffic
    if (seenTotal.size > 50_000) {
      const first = seenTotal.values().next().value;
      seenTotal.delete(first);
    }
  }
  res.json({
    ok: true,
    online: activeVisitors.size,
    today: seenToday.size,
    total: seenTotal.size,
  });
});

app.post('/api/visitors/leave', (req, res) => {
  const sessionId = sanitizeSessionId(req.body?.sessionId);
  if (sessionId) {
    activeVisitors.delete(sessionId);
  }
  res.status(204).end();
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
