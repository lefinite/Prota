(() => {
  const CHECK_SVG =
    '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5 6.5 11.5 12.5 4.5"/></svg>';
  const ERROR_SVG =
    '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6"/><path d="M8 5.2v3.3"/><circle cx="8" cy="11" r="0.6" fill="currentColor" stroke="none"/></svg>';

  // Map internal bootstrap steps (1..4) to 3 plain-language user stages
  const STAGE_META = {
    1: {
      progress: 28,
      title: '正在准备基础组件',
      detail: '首次使用需要下载运行所需的基础组件，请稍候。',
    },
    2: {
      progress: 64,
      title: '正在安装所需依赖',
      detail: '正在自动安装依赖，完成后会自动进入工作台。',
    },
    3: {
      progress: 92,
      title: '正在打开工作台',
      detail: '准备工作已完成，即将进入工作台。',
    },
  };

  function toUserStage(rawStep) {
    const n = Number(rawStep) || 1;
    if (n <= 2) return 1;
    if (n === 3) return 2;
    return 3;
  }

  const card = document.getElementById('launchCard');
  const liveRegion = document.getElementById('launchLiveRegion');
  const titleEl = document.getElementById('launchTitle');
  const detailEl = document.getElementById('launchDetail');
  const progressBar = document.getElementById('launchProgressBar');
  const progressFill = document.getElementById('launchProgressFill');
  const stepEls = Array.from(document.querySelectorAll('.pl-step'));
  const actionsEl = document.getElementById('launchActions');
  const retryBtn = document.getElementById('launchRetryBtn');
  const toggleLogErrorBtn = document.getElementById('launchToggleLogError');
  const logPanel = document.getElementById('launchLogPanel');
  const logContent = document.getElementById('launchLogContent');
  const logPathEl = document.getElementById('launchLogPath');

  let redirecting = false;
  let logVisible = false;
  let consecutiveFailures = 0;
  let lastPortalUrl = '';
  let pollTimer = null;

  function setLogVisible(next) {
    logVisible = Boolean(next);
    logPanel.hidden = !logVisible;
    toggleLogErrorBtn.textContent = logVisible ? '收起详情' : '查看详情';
    toggleLogErrorBtn.setAttribute('aria-expanded', String(logVisible));
  }

  toggleLogErrorBtn.addEventListener('click', () => setLogVisible(!logVisible));

  function updateSteps(stage, state) {
    stepEls.forEach((el) => {
      const idx = Number(el.dataset.stage);
      const marker = el.querySelector('.pl-step__marker');
      let stepState = 'pending';
      if (state === 'ready') {
        stepState = 'done';
      } else if (state === 'error') {
        if (idx < stage) stepState = 'done';
        else if (idx === stage) stepState = 'error';
      } else {
        if (idx < stage) stepState = 'done';
        else if (idx === stage) stepState = 'active';
      }

      if (el.dataset.status !== stepState) {
        el.dataset.status = stepState;
        if (stepState === 'done') marker.innerHTML = CHECK_SVG;
        else if (stepState === 'error') marker.innerHTML = ERROR_SVG;
        else marker.innerHTML = '';
      }
    });
  }

  function applyStatus(data) {
    if (!data || typeof data !== 'object') return;
    const state = data.state === 'error' ? 'error' : data.state === 'ready' ? 'ready' : 'preparing';
    const stage = toUserStage(data.step);
    const meta = STAGE_META[stage] || STAGE_META[1];

    card.dataset.state = state;
    liveRegion.setAttribute('role', state === 'error' ? 'alert' : 'status');

    if (state === 'error') {
      titleEl.textContent = '准备未完成';
      detailEl.textContent = data.detail || '请检查网络连接后重试。';
    } else if (state === 'ready') {
      titleEl.textContent = '正在进入工作台';
      detailEl.textContent = '已准备就绪，即将跳转…';
    } else {
      titleEl.textContent = meta.title;
      detailEl.textContent = meta.detail;
    }

    const percent = state === 'ready' ? 100 : meta.progress;
    progressFill.style.width = `${percent}%`;
    progressBar.setAttribute('aria-valuenow', String(percent));

    updateSteps(stage, state);

    if (typeof data.logTail === 'string') {
      const nextText = data.logTail.trim() || '暂无更多信息。';
      if (logContent.textContent !== nextText) {
        const atBottom = logContent.scrollHeight - logContent.scrollTop - logContent.clientHeight < 24;
        logContent.textContent = nextText;
        if (atBottom) logContent.scrollTop = logContent.scrollHeight;
      }
    }
    if (data.logPath) {
      logPathEl.textContent = `日志位置：${data.logPath}`;
      logPathEl.hidden = false;
    }

    const isError = state === 'error';
    actionsEl.hidden = !isError;
    if (!isError) {
      if (logVisible) setLogVisible(false);
      retryBtn.removeAttribute('aria-busy');
      retryBtn.disabled = false;
    }

    if (data.url) {
      lastPortalUrl = data.url;
    }

    if (state === 'ready' && data.url && !redirecting) {
      redirecting = true;
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      window.location.replace(data.url);
    }
  }

  retryBtn.addEventListener('click', async () => {
    retryBtn.disabled = true;
    retryBtn.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch('/api/retry', { method: 'POST', cache: 'no-store' });
      if (response.ok) {
        applyStatus({ state: 'preparing', step: 1 });
      } else {
        retryBtn.disabled = false;
        retryBtn.removeAttribute('aria-busy');
      }
    } catch {
      retryBtn.disabled = false;
      retryBtn.removeAttribute('aria-busy');
    }
  });

  // Allow static preview mode for design/UI testing via ?preview=preparing|error|ready
  const params = new URLSearchParams(window.location.search);
  const previewMode = params.get('preview');
  if (previewMode) {
    if (previewMode === 'error') {
      applyStatus({
        state: 'error',
        step: 3,
        detail: '请检查网络连接，并确认产品文件夹可以写入后重试。已有项目与配置已保留。',
        logTail: 'network request failed',
        logPath: '~/Library/Caches/Prota/launcher.log',
      });
    } else if (previewMode === 'ready') {
      applyStatus({ state: 'ready', step: 4 });
    } else {
      applyStatus({ state: 'preparing', step: Number(params.get('step')) || 3 });
    }
    return;
  }

  async function poll() {
    if (redirecting) return;
    try {
      const response = await fetch('/api/status', { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      consecutiveFailures = 0;
      applyStatus(data);
    } catch {
      consecutiveFailures += 1;
      if (consecutiveFailures >= 8) {
        if (lastPortalUrl) {
          redirecting = true;
          window.location.replace(lastPortalUrl);
          return;
        }
        applyStatus({
          state: 'error',
          step: 1,
          detail: '启动器已关闭，请重新打开 Prota。',
        });
        retryBtn.hidden = true;
        return;
      }
    }
    if (!redirecting) {
      pollTimer = setTimeout(poll, 300);
    }
  }

  poll();
})();
