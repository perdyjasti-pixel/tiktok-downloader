(() => {
  const HISTORY_KEY = 'tiktok_downloader_history_v1';
  const THEME_KEY = 'tiktok_downloader_theme_v1';
  const MAX_HISTORY = 6;

  const form = document.getElementById('downloadForm');
  const urlInput = document.getElementById('tiktokUrlInput');
  const pasteBtn = document.getElementById('pasteBtn');
  const clearBtn = document.getElementById('clearBtn');
  const submitBtn = document.getElementById('submitBtn');
  const errorBanner = document.getElementById('errorBanner');
  const errorMessage = document.getElementById('errorMessage');
  const loadingSkeleton = document.getElementById('loadingSkeleton');
  const resultSection = document.getElementById('resultSection');
  const resultCard = document.getElementById('resultCard');
  const historySection = document.getElementById('historySection');
  const historyList = document.getElementById('historyList');
  const clearHistoryBtn = document.getElementById('clearHistoryBtn');
  const themeToggleBtn = document.getElementById('themeToggleBtn');
  const toastContainer = document.getElementById('toastContainer');

  // Theme setup
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {}
  }

  const savedTheme = (() => {
    try {
      return localStorage.getItem(THEME_KEY);
    } catch {
      return null;
    }
  })();

  if (savedTheme === 'dark' || savedTheme === 'light') {
    applyTheme(savedTheme);
  } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
    applyTheme('dark');
  }

  themeToggleBtn.addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme');
    applyTheme(current === 'dark' ? 'light' : 'dark');
  });

  // Toast helper
  function showToast(msg) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    toastContainer.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.2s ease';
      setTimeout(() => el.remove(), 220);
    }, 2600);
  }

  // Formatting helpers
  function formatNumber(n) {
    const num = Number(n) || 0;
    if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1).replace('.', ',')} jt`;
    if (num >= 1_000) return `${(num / 1_000).toFixed(1).replace('.', ',')} rb`;
    return String(num);
  }

  function formatDuration(sec) {
    const total = Math.max(0, Math.round(Number(sec) || 0));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function formatBytes(bytes) {
    const b = Number(bytes) || 0;
    if (b <= 0) return '';
    if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
    return `${Math.round(b / 1024)} KB`;
  }

  function buildDownloadUrl(mediaUrl, filename, type) {
    const params = new URLSearchParams({
      url: mediaUrl,
      filename,
      type,
    });
    return `/api/download?${params.toString()}`;
  }

  function createSvg(pathStrings, size = 18) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    pathStrings.forEach((d) => {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', d);
      svg.appendChild(path);
    });
    return svg;
  }

  // Input action helpers
  function syncClearButton() {
    clearBtn.classList.toggle('hidden', urlInput.value.trim().length === 0);
  }

  urlInput.addEventListener('input', () => {
    syncClearButton();
    hideError();
  });

  clearBtn.addEventListener('click', () => {
    urlInput.value = '';
    syncClearButton();
    hideError();
    urlInput.focus();
  });

  pasteBtn.addEventListener('click', async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text && text.trim()) {
        urlInput.value = text.trim();
        syncClearButton();
        hideError();
        showToast('Link berhasil ditempel');
        urlInput.focus();
      } else {
        showToast('Clipboard masih kosong');
      }
    } catch {
      urlInput.focus();
      showToast('Tekan Ctrl+V / tahan lalu Tempel');
    }
  });

  // Error & loading state
  function showError(msg) {
    errorMessage.textContent = msg;
    errorBanner.classList.remove('hidden');
  }

  function hideError() {
    errorBanner.classList.add('hidden');
  }

  function setLoading(isLoading) {
    submitBtn.disabled = isLoading;
    submitBtn.classList.toggle('loading', isLoading);
    loadingSkeleton.classList.toggle('hidden', !isLoading);
    if (isLoading) {
      resultSection.classList.add('hidden');
      hideError();
    }
  }

  // History persistence
  function loadHistory() {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveToHistory(data) {
    const existing = loadHistory().filter((item) => item.id !== data.id);
    const entry = {
      id: data.id || String(Date.now()),
      sourceUrl: data.sourceUrl,
      title: data.title,
      cover: data.cover,
      authorName: data.author.nickname || data.author.uniqueId,
      isSlideshow: data.isSlideshow,
    };
    const next = [entry, ...existing].slice(0, MAX_HISTORY);
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
    } catch {}
    renderHistory();
  }

  function renderHistory() {
    const items = loadHistory();
    historyList.replaceChildren();

    if (items.length === 0) {
      historySection.classList.add('hidden');
      return;
    }

    items.forEach((item) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'history-item';

      const img = document.createElement('img');
      img.className = 'history-thumb';
      img.src = item.cover || '';
      img.alt = '';
      img.loading = 'lazy';

      const meta = document.createElement('div');
      meta.className = 'history-meta';

      const title = document.createElement('p');
      title.className = 'history-item-title';
      title.textContent = item.title || 'Video TikTok';

      const author = document.createElement('p');
      author.className = 'history-item-author';
      author.textContent = `${item.authorName}${item.isSlideshow ? ' · Slideshow' : ''}`;

      meta.append(title, author);
      btn.append(img, meta);

      btn.addEventListener('click', () => {
        urlInput.value = item.sourceUrl;
        syncClearButton();
        fetchTikTok(item.sourceUrl);
      });

      historyList.appendChild(btn);
    });

    historySection.classList.remove('hidden');
  }

  clearHistoryBtn.addEventListener('click', () => {
    try {
      localStorage.removeItem(HISTORY_KEY);
    } catch {}
    renderHistory();
    showToast('Riwayat dibersihkan');
  });

  // Render fetched TikTok result safely (no untrusted innerHTML)
  function renderResult(data) {
    resultCard.replaceChildren();
    const safePrefix = `tiktok_downloader_${data.author.uniqueId || 'tiktok'}_${data.id || Date.now()}`;

    // Left column: preview thumbnail / inline video
    const mediaCol = document.createElement('div');
    mediaCol.className = 'media-column';

    const mediaFrame = document.createElement('div');
    mediaFrame.className = 'media-frame';

    if (data.cover) {
      const coverImg = document.createElement('img');
      coverImg.src = data.cover;
      coverImg.alt = data.title || 'Thumbnail video TikTok';
      mediaFrame.appendChild(coverImg);
    }

    if (!data.isSlideshow && data.media.play) {
      const playOverlay = document.createElement('button');
      playOverlay.type = 'button';
      playOverlay.className = 'play-overlay-btn';
      playOverlay.setAttribute('aria-label', 'Putar pratinjau video');

      const circle = document.createElement('span');
      circle.className = 'play-circle';
      circle.appendChild(createSvg(['M9 7l10 5-10 5V7z'], 22));

      const cap = document.createElement('span');
      cap.className = 'play-caption';
      cap.textContent = 'Putar Pratinjau';

      playOverlay.append(circle, cap);
      playOverlay.addEventListener('click', () => {
        const video = document.createElement('video');
        video.src = data.media.play;
        video.poster = data.cover || '';
        video.controls = true;
        video.autoplay = true;
        video.playsInline = true;
        mediaFrame.replaceChildren(video);
      });
      mediaFrame.appendChild(playOverlay);
    }

    if (data.duration > 0) {
      const durBadge = document.createElement('span');
      durBadge.className = 'duration-badge';
      durBadge.textContent = formatDuration(data.duration);
      mediaFrame.appendChild(durBadge);
    }

    mediaCol.appendChild(mediaFrame);

    // Right column: metadata + download actions
    const detailsCol = document.createElement('div');
    detailsCol.className = 'result-details';

    const infoTop = document.createElement('div');

    const authorRow = document.createElement('div');
    authorRow.className = 'author-row';

    if (data.author.avatar) {
      const avatar = document.createElement('img');
      avatar.className = 'author-avatar';
      avatar.src = data.author.avatar;
      avatar.alt = data.author.nickname;
      authorRow.appendChild(avatar);
    }

    const authorMeta = document.createElement('div');
    authorMeta.className = 'author-meta';

    const authorName = document.createElement('h3');
    authorName.className = 'author-name';
    authorName.textContent = data.author.nickname;

    const authorHandle = document.createElement('p');
    authorHandle.className = 'author-handle';
    authorHandle.textContent = `@${data.author.uniqueId}`;

    authorMeta.append(authorName, authorHandle);
    authorRow.appendChild(authorMeta);

    const caption = document.createElement('p');
    caption.className = 'video-caption';
    caption.textContent = data.title || 'Tanpa keterangan';

    const statsRow = document.createElement('div');
    statsRow.className = 'stats-row';

    const statItems = [
      { label: `${formatNumber(data.stats.playCount)} tayangan`, icon: ['M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'] },
      { label: `${formatNumber(data.stats.diggCount)} suka`, icon: ['M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 0 0 0-7.78z'] },
      { label: `${formatNumber(data.stats.commentCount)} komentar`, icon: ['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z'] },
    ];

    statItems.forEach((st) => {
      const chip = document.createElement('span');
      chip.className = 'stat-chip';
      chip.appendChild(createSvg(st.icon, 14));
      chip.appendChild(document.createTextNode(st.label));
      statsRow.appendChild(chip);
    });

    infoTop.append(authorRow, caption, statsRow);

    // Download buttons
    const actionsWrap = document.createElement('div');
    actionsWrap.className = 'download-actions';

    function makeDownloadLink({ label, meta, href, className, iconPaths }) {
      const a = document.createElement('a');
      a.className = `dl-btn ${className || ''}`;
      a.href = href;
      a.rel = 'noopener';

      const left = document.createElement('span');
      left.className = 'dl-btn-left';
      left.appendChild(createSvg(iconPaths, 18));
      left.appendChild(document.createTextNode(label));

      const right = document.createElement('span');
      right.className = 'dl-btn-meta';
      right.textContent = meta || '';

      a.append(left, right);
      a.addEventListener('click', () => showToast('Memulai unduhan...'));
      return a;
    }

    const dlIcon = ['M12 3v12m0 0-4-4m4 4 4-4', 'M5 19h14'];
    const musicIcon = ['M9 18V5l12-2v13', 'M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M18 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'];

    if (!data.isSlideshow && data.media.play) {
      actionsWrap.appendChild(
        makeDownloadLink({
          label: 'Download Tanpa Watermark (MP4)',
          meta: formatBytes(data.media.size) || 'SD / Fast',
          href: buildDownloadUrl(data.media.play, `${safePrefix}_nowm`, 'video'),
          className: 'dl-btn-primary',
          iconPaths: dlIcon,
        })
      );
    }

    if (!data.isSlideshow && data.media.hdplay) {
      actionsWrap.appendChild(
        makeDownloadLink({
          label: 'Download HD Tanpa Watermark',
          meta: formatBytes(data.media.hdSize) || 'HD',
          href: buildDownloadUrl(data.media.hdplay, `${safePrefix}_hd`, 'video'),
          className: 'dl-btn-hd',
          iconPaths: dlIcon,
        })
      );
    }

    const secondaryRow = document.createElement('div');
    secondaryRow.className = 'secondary-row';

    if (data.media.music) {
      secondaryRow.appendChild(
        makeDownloadLink({
          label: 'Download Audio MP3',
          meta: 'MP3',
          href: buildDownloadUrl(data.media.music, `${safePrefix}_audio`, 'audio'),
          iconPaths: musicIcon,
        })
      );
    }

    if (!data.isSlideshow && data.media.wmplay) {
      secondaryRow.appendChild(
        makeDownloadLink({
          label: 'Dengan Watermark',
          meta: formatBytes(data.media.wmSize) || 'MP4',
          href: buildDownloadUrl(data.media.wmplay, `${safePrefix}_wm`, 'video'),
          iconPaths: dlIcon,
        })
      );
    }

    if (secondaryRow.children.length > 0) {
      actionsWrap.appendChild(secondaryRow);
    }

    if (data.media.musicTitle) {
      const musicBar = document.createElement('div');
      musicBar.className = 'music-bar';
      const musicText = document.createElement('div');
      musicText.className = 'music-text';
      musicText.appendChild(createSvg(musicIcon, 15));
      const mTitle = document.createElement('span');
      mTitle.className = 'music-title';
      mTitle.textContent = `${data.media.musicTitle}${data.media.musicAuthor ? ' — ' + data.media.musicAuthor : ''}`;
      musicText.appendChild(mTitle);
      musicBar.appendChild(musicText);
      actionsWrap.appendChild(musicBar);
    }

    detailsCol.append(infoTop, actionsWrap);
    resultCard.append(mediaCol, detailsCol);

    // Slideshow Photo Gallery
    if (data.isSlideshow && data.images.length > 0) {
      const slideSection = document.createElement('div');
      slideSection.className = 'slideshow-section';

      const slideHead = document.createElement('div');
      slideHead.className = 'slideshow-head';
      const h4 = document.createElement('h4');
      h4.textContent = `Galeri Foto Slideshow (${data.images.length} foto)`;
      slideHead.appendChild(h4);

      const grid = document.createElement('div');
      grid.className = 'slideshow-grid';

      data.images.forEach((imgUrl, idx) => {
        const card = document.createElement('div');
        card.className = 'slide-item';

        const img = document.createElement('img');
        img.src = imgUrl;
        img.alt = `Foto slide ${idx + 1}`;
        img.loading = 'lazy';

        const dl = document.createElement('a');
        dl.className = 'slide-dl-link';
        dl.href = buildDownloadUrl(imgUrl, `${safePrefix}_slide_${idx + 1}`, 'image');
        dl.appendChild(createSvg(dlIcon, 14));
        dl.appendChild(document.createTextNode(`Foto ${idx + 1}`));
        dl.addEventListener('click', () => showToast(`Mengunduh foto ${idx + 1}...`));

        card.append(img, dl);
        grid.appendChild(card);
      });

      slideSection.append(slideHead, grid);
      resultCard.appendChild(slideSection);
    }

    resultSection.classList.remove('hidden');
    resultSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // Fetch API call
  async function fetchTikTok(rawUrl) {
    const cleaned = (rawUrl || '').trim();
    if (!cleaned) {
      showError('Tempelkan link video TikTok terlebih dahulu.');
      urlInput.focus();
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/fetch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: cleaned }),
      });

      const payload = await res.json().catch(() => null);

      if (!res.ok || !payload?.ok) {
        showError(payload?.error || 'Gagal memproses link TikTok. Pastikan tautan benar dan publik.');
        return;
      }

      renderResult(payload.data);
      saveToHistory(payload.data);
    } catch {
      showError('Tidak dapat terhubung ke server. Periksa koneksi internet lalu coba lagi.');
    } finally {
      setLoading(false);
    }
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    fetchTikTok(urlInput.value);
  });

  // Initial render
  renderHistory();
  syncClearButton();

  // Real-time visitor counter (deduplicated per tab, pauses when tab hidden)
  const liveVisitorsBar = document.getElementById('liveVisitorsBar');
  const onlineCountEl = document.getElementById('onlineCount');
  const todayCountEl = document.getElementById('todayCount');
  const totalCountEl = document.getElementById('totalCount');

  if (liveVisitorsBar && onlineCountEl && todayCountEl && totalCountEl) {
    const SESSION_KEY = 'tiktok_downloader_sid_v1';
    let sessionId = '';
    try {
      sessionId = sessionStorage.getItem(SESSION_KEY) || '';
      if (!sessionId) {
        sessionId =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `v_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        sessionStorage.setItem(SESSION_KEY, sessionId);
      }
    } catch {
      sessionId = `v_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    }

    let sentFirstVisit = false;
    async function pingVisitors() {
      if (document.visibilityState === 'hidden') return;
      try {
        const res = await fetch('/api/visitors/ping', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId,
            page: window.location.pathname || '/',
            referrer: document.referrer || '',
            isNew: !sentFirstVisit,
          }),
        });
        if (!res.ok) return;
        const stats = await res.json();
        if (stats && stats.ok) {
          sentFirstVisit = true;
          onlineCountEl.textContent = String(stats.online);
          todayCountEl.textContent = String(stats.today);
          totalCountEl.textContent = String(stats.total);
          liveVisitorsBar.classList.remove('hidden');
        }
      } catch {
        // Ignore transient network errors
      }
    }

    pingVisitors();
    setInterval(pingVisitors, 30_000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') pingVisitors();
    });
    window.addEventListener('pagehide', () => {
      try {
        if (navigator.sendBeacon) {
          const blob = new Blob([JSON.stringify({ sessionId })], {
            type: 'application/json',
          });
          navigator.sendBeacon('/api/visitors/leave', blob);
        }
      } catch {}
    });
  }
})();
