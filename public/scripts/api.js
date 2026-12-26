/* ============================================================================
 * 文件：scripts/api.js
 * 用途：公开前台 API 客户端，负责拉取赛事列表（bootstrap）与完整快照（snapshot），
 *       支持超时保护与静默错误回退，供 app.js 初始化与轮询同步调用。
 * 启用时机：在 data.js 之前加载，挂载到 window.ScheduleApp.api。
 * ============================================================================ */
(function () {
  window.ScheduleApp = window.ScheduleApp || {};

  const DEFAULT_TIMEOUT_MS = 8000;

  async function requestJson(url, options = {}) {
    const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    try {
      const response = await fetch(url, {
        method: options.method || 'GET',
        headers: {
          Accept: 'application/json',
          ...(options.headers || {})
        },
        cache: 'no-store',
        signal: controller ? controller.signal : undefined
      });
      if (!response.ok) {
        let message = `HTTP ${response.status}`;
        try {
          const payload = await response.json();
          if (payload && payload.error) message = payload.error;
        } catch (_) {
          // ignore non-json error body
        }
        throw new Error(message);
      }
      return await response.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function fetchBootstrap(eventId) {
    const qs = eventId ? `?eventId=${encodeURIComponent(String(eventId))}` : '';
    return requestJson(`/api/public/bootstrap${qs}`);
  }

  function fetchSnapshot(eventId) {
    if (!eventId) return Promise.reject(new Error('eventId is required'));
    return requestJson(`/api/public/events/${encodeURIComponent(String(eventId))}/snapshot`);
  }

  window.ScheduleApp.api = {
    requestJson,
    fetchBootstrap,
    fetchSnapshot
  };
})();
