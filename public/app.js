// Multi-Window Video & Watch Hours Testing Script
document.addEventListener('DOMContentLoaded', () => {
  // Initialize Lucide icons
  if (window.lucide) {
    lucide.createIcons();
  }

  // State
  let currentWindowCount = 16;
  let activePlatform = 'youtube'; // 'youtube', 'facebook', 'hls'
  let currentSourceType = 'iframe'; // 'iframe', 'hls', 'mp4'
  let currentEmbedUrl = 'https://www.youtube.com/embed/jfKfPfyJRdk?autoplay=1&mute=1&enablejsapi=1&loop=1&playlist=jfKfPfyJRdk';
  let isMutedAll = true;
  let isAudioOnlyMode = false;
  let totalWatchSeconds = 0;
  let completedViewsCount = 0;
  let tickerInterval = null;

  // IP Proxy Pools
  const ipPools = [
    { name: 'Group A', ip: '185.220.101.4', class: 'g1' },
    { name: 'Group B', ip: '104.28.19.82', class: 'g2' },
    { name: 'Group C', ip: '198.51.100.45', class: 'g3' },
    { name: 'Group D', ip: '203.0.113.12', class: 'g4' }
  ];

  // DOM Elements
  const videoGrid = document.getElementById('videoGrid');
  const gridButtons = document.querySelectorAll('.grid-btn');
  const platformTabs = document.querySelectorAll('.platform-tab');

  // Input sections
  const youtubeInputSection = document.getElementById('youtubeInputSection');
  const facebookInputSection = document.getElementById('facebookInputSection');
  const hlsInputSection = document.getElementById('hlsInputSection');

  const youtubeUrlInput = document.getElementById('youtubeUrl');
  const facebookUrlInput = document.getElementById('facebookUrl');

  const streamTypeSelect = document.getElementById('streamType');
  const streamPresetSelect = document.getElementById('streamPreset');
  const customUrlGroup = document.getElementById('customUrlGroup');
  const customUrlInput = document.getElementById('customUrl');

  const applySourceBtn = document.getElementById('applySourceBtn');
  const muteAllCheck = document.getElementById('muteAllCheck');
  const audioOnlyCheck = document.getElementById('audioOnlyCheck');

  // Top Controls
  const playAllBtn = document.getElementById('playAllBtn');
  const pauseAllBtn = document.getElementById('pauseAllBtn');
  const muteToggleBtn = document.getElementById('muteToggleBtn');
  const syncBtn = document.getElementById('syncBtn');

  // Metrics DOM
  const activeWindowsVal = document.getElementById('activeWindowsVal');
  const watchHoursVal = document.getElementById('watchHoursVal');
  const watchSecsVal = document.getElementById('watchSecsVal');
  const viewsCountVal = document.getElementById('viewsCountVal');
  const ipCountVal = document.getElementById('ipCountVal');
  const bandwidthVal = document.getElementById('bandwidthVal');

  // Docs Modal
  const docsModal = document.getElementById('docsModal');
  const openDocsBtn = document.getElementById('openDocsBtn');
  const closeDocsBtn = document.getElementById('closeDocsBtn');

  // Modal Listeners
  openDocsBtn?.addEventListener('click', () => docsModal.style.display = 'flex');
  closeDocsBtn?.addEventListener('click', () => docsModal.style.display = 'none');
  docsModal?.addEventListener('click', (e) => {
    if (e.target === docsModal) docsModal.style.display = 'none';
  });

  // URL Parsers
  function parseYouTubeUrl(url) {
    if (!url) return 'https://www.youtube.com/embed/jfKfPfyJRdk?autoplay=1&mute=1&enablejsapi=1';

    let videoId = '';
    // Standard youtube.com/watch?v=ID
    if (url.includes('v=')) {
      const match = url.match(/v=([a-zA-Z0-9_-]+)/);
      if (match) videoId = match[1];
    }
    // Shortened youtu.be/ID
    else if (url.includes('youtu.be/')) {
      const match = url.match(/youtu\.be\/([a-zA-Z0-9_-]+)/);
      if (match) videoId = match[1];
    }
    // Live stream or shorts youtube.com/live/ID or youtube.com/shorts/ID
    else if (url.includes('/live/') || url.includes('/shorts/') || url.includes('/embed/')) {
      const match = url.match(/\/(live|shorts|embed)\/([a-zA-Z0-9_-]+)/);
      if (match) videoId = match[2];
    }

    if (videoId) {
      return `https://www.youtube.com/embed/${videoId}?autoplay=1&mute=1&enablejsapi=1&loop=1&playlist=${videoId}`;
    }
    // Return original if already embed or unknown
    return url;
  }

  function parseFacebookUrl(url) {
    if (!url) return '';
    const encoded = encodeURIComponent(url);
    return `https://www.facebook.com/plugins/video.php?href=${encoded}&show_text=false&autoplay=true&mute=true`;
  }

  // Platform Tab Switches
  platformTabs.forEach(tab => {
    tab.addEventListener('click', () => {
      platformTabs.forEach(t => t.classList.remove('active'));
      tab.classList.add('active');

      activePlatform = tab.dataset.platform;

      youtubeInputSection.style.display = 'none';
      facebookInputSection.style.display = 'none';
      hlsInputSection.style.display = 'none';

      if (activePlatform === 'youtube') {
        youtubeInputSection.style.display = 'flex';
      } else if (activePlatform === 'facebook') {
        facebookInputSection.style.display = 'flex';
      } else if (activePlatform === 'hls') {
        hlsInputSection.style.display = 'flex';
      }
    });
  });

  // Preset Selection for HLS
  streamPresetSelect?.addEventListener('change', (e) => {
    if (e.target.value === 'custom') {
      customUrlGroup.style.display = 'flex';
    } else {
      customUrlGroup.style.display = 'none';
    }
  });

  // Apply Source Button Click
  applySourceBtn.addEventListener('click', () => {
    if (activePlatform === 'youtube') {
      const rawUrl = youtubeUrlInput.value.trim();
      currentEmbedUrl = parseYouTubeUrl(rawUrl);
      currentSourceType = 'iframe';
    } else if (activePlatform === 'facebook') {
      const rawUrl = facebookUrlInput.value.trim();
      currentEmbedUrl = parseFacebookUrl(rawUrl);
      currentSourceType = 'iframe';
    } else if (activePlatform === 'hls') {
      currentSourceType = streamTypeSelect.value;
      if (streamPresetSelect.value === 'custom') {
        currentEmbedUrl = customUrlInput.value.trim();
      } else {
        currentEmbedUrl = streamPresetSelect.value;
      }
    }

    renderGrid(currentWindowCount);
  });

  // Grid Presets (8, 16, 32, 64, 128)
  gridButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      gridButtons.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const count = parseInt(btn.dataset.count, 10);
      currentWindowCount = count;
      renderGrid(count);
    });
  });

  // Performance Controls
  muteAllCheck?.addEventListener('change', (e) => {
    isMutedAll = e.target.checked;
    updateAllMuteState();
  });

  audioOnlyCheck?.addEventListener('change', (e) => {
    isAudioOnlyMode = e.target.checked;
    renderGrid(currentWindowCount);
  });

  // Global Controls
  playAllBtn?.addEventListener('click', () => {
    const videos = document.querySelectorAll('.video-element');
    videos.forEach(v => v.play().catch(() => {}));
  });

  pauseAllBtn?.addEventListener('click', () => {
    const videos = document.querySelectorAll('.video-element');
    videos.forEach(v => v.pause());
  });

  muteToggleBtn?.addEventListener('click', () => {
    isMutedAll = !isMutedAll;
    if (muteAllCheck) muteAllCheck.checked = isMutedAll;
    updateAllMuteState();
  });

  syncBtn?.addEventListener('click', () => {
    renderGrid(currentWindowCount);
  });

  function updateAllMuteState() {
    const videos = document.querySelectorAll('.video-element');
    videos.forEach(v => v.muted = isMutedAll);
    muteToggleBtn.innerHTML = isMutedAll ? `<i data-lucide="volume-x"></i>` : `<i data-lucide="volume-2"></i>`;
    if (window.lucide) lucide.createIcons();
  }

  // Render Grid
  function renderGrid(count) {
    videoGrid.innerHTML = '';
    videoGrid.className = `video-grid grid-${count}`;

    for (let i = 1; i <= count; i++) {
      const card = createVideoCard(i, count);
      videoGrid.appendChild(card);
    }

    if (window.lucide) lucide.createIcons();
    updateMetrics();
  }

  // Create Video Card Component
  function createVideoCard(index, totalCount) {
    const card = document.createElement('div');
    card.className = 'video-card';

    // Assign IP Group based on index
    const ipGroupIndex = Math.floor((index - 1) / Math.max(1, Math.ceil(totalCount / 4))) % 4;
    const assignedIp = ipPools[ipGroupIndex];

    const cardHeader = document.createElement('div');
    cardHeader.className = 'video-card-header';
    cardHeader.innerHTML = `
      <span class="win-title">Win #${String(index).padStart(2, '0')}</span>
      <span class="ip-badge ${assignedIp.class}">IP: ${assignedIp.ip}</span>
    `;

    const videoContainer = document.createElement('div');
    videoContainer.className = 'video-container';

    if (isAudioOnlyMode) {
      // Audio / Lightweight Canvas Preview for 64/128 grids
      videoContainer.innerHTML = `
        <div class="canvas-preview">
          <i data-lucide="activity" class="pulse-icon"></i>
          <span>Stream Active</span>
          <span style="font-size:0.6rem; color:#64748b;">(Simulated Lightweight Load)</span>
        </div>
      `;
    } else if (currentSourceType === 'iframe') {
      const iframe = document.createElement('iframe');
      iframe.className = 'video-iframe';
      iframe.src = currentEmbedUrl;
      iframe.allow = "autoplay; encrypted-media; picture-in-picture";
      iframe.allowFullscreen = true;
      videoContainer.appendChild(iframe);
    } else {
      const video = document.createElement('video');
      video.className = 'video-element';
      video.autoplay = true;
      video.loop = true;
      video.muted = isMutedAll;
      video.playsInline = true;

      // Handle HLS vs MP4
      if (currentSourceType === 'hls' && window.Hls && Hls.isSupported()) {
        const hls = new Hls({
          maxBufferLength: 10,
          maxMaxBufferLength: 20,
          enableWorker: true
        });
        hls.loadSource(currentEmbedUrl);
        hls.attachMedia(video);
      } else {
        video.src = currentEmbedUrl;
      }

      video.addEventListener('ended', () => {
        completedViewsCount++;
        viewsCountVal.textContent = completedViewsCount;
      });

      videoContainer.appendChild(video);
    }

    const cardFooter = document.createElement('div');
    cardFooter.className = 'video-card-footer';
    cardFooter.innerHTML = `
      <span><span class="status-dot playing"></span> Playing</span>
      <span class="watch-time-lbl" data-sec="0">0s</span>
    `;

    card.appendChild(cardHeader);
    card.appendChild(videoContainer);
    card.appendChild(cardFooter);

    return card;
  }

  // Real-Time Watch Hours & Metrics Ticker
  function startTicker() {
    if (tickerInterval) clearInterval(tickerInterval);

    tickerInterval = setInterval(() => {
      // For each active window, increment watch seconds
      totalWatchSeconds += currentWindowCount;

      const watchHours = (totalWatchSeconds / 3600).toFixed(4);

      if (watchHoursVal) watchHoursVal.textContent = `${watchHours} hrs`;
      if (watchSecsVal) watchSecsVal.textContent = `${totalWatchSeconds.toLocaleString()} total window-sec`;

      // Update Individual Card Footer Time Labels
      document.querySelectorAll('.watch-time-lbl').forEach(lbl => {
        let currentSec = parseInt(lbl.getAttribute('data-sec') || '0', 10) + 1;
        lbl.setAttribute('data-sec', currentSec);
        lbl.textContent = `${currentSec}s`;
      });

      // Bandwidth estimation (~1.2 Mbps per window)
      const bwFactor = isAudioOnlyMode ? 0.1 : 1.2;
      const estBw = (currentWindowCount * bwFactor).toFixed(1);
      if (bandwidthVal) bandwidthVal.textContent = `${estBw} Mbps`;

    }, 1000);
  }

  function updateMetrics() {
    if (activeWindowsVal) activeWindowsVal.textContent = `${currentWindowCount} / ${currentWindowCount}`;
    if (ipCountVal) ipCountVal.textContent = `${ipPools.length} Proxy Pools`;
  }

  // Initial Load with YouTube embed
  currentEmbedUrl = parseYouTubeUrl(youtubeUrlInput.value);
  renderGrid(16);
  startTicker();
});
