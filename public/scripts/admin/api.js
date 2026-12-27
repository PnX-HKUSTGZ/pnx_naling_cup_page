/* ============================================================================
 * 文件：scripts/admin/api.js
 * 用途：管理后台 API 客户端，统一处理 Cookie + Bearer 鉴权、401 回调与错误解析。
 * ============================================================================ */
(function () {
  window.AdminApp = window.AdminApp || {};

  const TOKEN_KEY = 'pnx_admin_token';
  let onUnauthorized = null;

  function getToken() {
    try {
      return localStorage.getItem(TOKEN_KEY) || '';
    } catch (_) {
      return '';
    }
  }

  function setToken(token) {
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      else localStorage.removeItem(TOKEN_KEY);
    } catch (_) {
      // ignore storage failure
    }
  }

  function setUnauthorizedHandler(fn) {
    onUnauthorized = fn;
  }

  async function request(url, options = {}) {
    const token = getToken();
    const headers = {
      Accept: 'application/json',
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {})
    };

    const res = await fetch(url, {
      method: options.method || 'GET',
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined
    });

    let data = null;
    try {
      data = await res.json();
    } catch (_) {
      data = null;
    }

    if (res.status === 401 && !options.skipAuthHook) {
      if (typeof onUnauthorized === 'function') onUnauthorized();
      const err = new Error((data && data.error) || '登录已失效，请重新登录');
      err.status = 401;
      throw err;
    }

    if (!res.ok) {
      const err = new Error((data && data.error) || `请求失败（HTTP ${res.status}）`);
      err.status = res.status;
      err.payload = data;
      throw err;
    }

    return data;
  }

  window.AdminApp.api = {
    getToken,
    setToken,
    setUnauthorizedHandler,
    request,

    // Auth
    login: (username, password) => request('/api/admin/auth/login', { method: 'POST', body: { username, password }, skipAuthHook: true }),
    logout: () => request('/api/admin/auth/logout', { method: 'POST', skipAuthHook: true }),
    me: () => request('/api/admin/auth/me', { skipAuthHook: true }),
    changePassword: (currentPassword, newPassword) => request('/api/admin/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } }),

    // Dashboard & Events
    getEvents: () => request('/api/admin/events'),
    createEvent: (body) => request('/api/admin/events', { method: 'POST', body }),
    updateEvent: (id, body) => request(`/api/admin/events/${id}`, { method: 'PATCH', body }),
    getDashboard: (eventId) => request(`/api/admin/events/${eventId}/dashboard`),
    setFeaturedMatch: (eventId, matchId) => request(`/api/admin/events/${eventId}/featured-match`, { method: 'PUT', body: { matchId } }),
    getScoringConfig: (eventId) => request(`/api/admin/events/${eventId}/scoring-config`),
    saveScoringConfig: (eventId, body) => request(`/api/admin/events/${eventId}/scoring-config`, { method: 'PUT', body }),
    recompute: (eventId) => request('/api/admin/recompute', { method: 'POST', body: { eventId } }),

    // Levels
    getLevels: (eventId) => request(`/api/admin/events/${eventId}/levels`),
    createLevel: (body) => request('/api/admin/levels', { method: 'POST', body }),
    updateLevel: (id, body) => request(`/api/admin/levels/${id}`, { method: 'PATCH', body }),
    deleteLevel: (id) => request(`/api/admin/levels/${id}`, { method: 'DELETE' }),

    // Teams
    getTeams: (eventId) => request(`/api/admin/events/${eventId}/teams`),
    createTeam: (body) => request('/api/admin/teams', { method: 'POST', body }),
    updateTeam: (id, body) => request(`/api/admin/teams/${id}`, { method: 'PATCH', body }),
    deleteTeam: (id, soft = false) => request(`/api/admin/teams/${id}${soft ? '?soft=1' : ''}`, { method: 'DELETE' }),
    uploadLogo: (teamId, payload) => request(`/api/admin/teams/${teamId}/logo`, { method: 'POST', body: payload }),

    // Matches & Topology
    getMatches: (eventId, query = {}) => {
      const params = new URLSearchParams();
      if (query.stage) params.set('stage', query.stage);
      if (query.date) params.set('date', query.date);
      if (query.status) params.set('status', query.status);
      const qs = params.toString();
      return request(`/api/admin/events/${eventId}/matches${qs ? `?${qs}` : ''}`);
    },
    createMatch: (body) => request('/api/admin/matches', { method: 'POST', body }),
    updateMatch: (id, body) => request(`/api/admin/matches/${id}`, { method: 'PATCH', body }),
    deleteMatch: (id) => request(`/api/admin/matches/${id}`, { method: 'DELETE' }),
    updateMatchStatus: (id, status) => request(`/api/admin/matches/${id}/status`, { method: 'PATCH', body: { status } }),
    saveMatchResult: (id, body) => request(`/api/admin/matches/${id}/result`, { method: 'POST', body }),
    getMatchGames: (matchId) => request(`/api/admin/matches/${matchId}/games`),
    saveMatchGame: (matchId, gameNo, body) => request(`/api/admin/matches/${matchId}/games/${gameNo}`, { method: 'PUT', body }),
    patchMatchGameSection: (matchId, gameNo, body) => request(`/api/admin/matches/${matchId}/games/${gameNo}/section`, { method: 'PATCH', body }),
    updateMatchGameStatus: (matchId, gameNo, status, reason = '') => request(`/api/admin/matches/${matchId}/games/${gameNo}/status`, { method: 'PATCH', body: { status, reason } }),
    deleteMatchGame: (matchId, gameNo, reason = '') => request(`/api/admin/matches/${matchId}/games/${gameNo}${reason ? `?reason=${encodeURIComponent(reason)}` : ''}`, { method: 'DELETE' }),
    getSwissByes: (eventId) => request(`/api/admin/events/${eventId}/swiss-byes`),
    saveSwissByes: (eventId, byes) => request(`/api/admin/events/${eventId}/swiss-byes`, { method: 'PUT', body: { byes } }),
    generateSwissRound: (eventId, body = {}) => request(`/api/admin/events/${eventId}/generate-swiss-round`, { method: 'POST', body }),
    advanceKo: (eventId) => request(`/api/admin/events/${eventId}/advance-ko`, { method: 'POST', body: {} }),

    // Overrides & Audit
    getOverrides: (eventId, includeDeleted = false) => request(`/api/admin/events/${eventId}/overrides${includeDeleted ? '?includeDeleted=1' : ''}`),
    createOverride: (body) => request('/api/admin/overrides', { method: 'POST', body }),
    deleteOverride: (id) => request(`/api/admin/overrides/${id}`, { method: 'DELETE' }),
    getAudit: (query = {}) => {
      const params = new URLSearchParams();
      if (query.eventId) params.set('eventId', String(query.eventId));
      if (query.entityType) params.set('entityType', query.entityType);
      if (query.limit) params.set('limit', String(query.limit));
      const qs = params.toString();
      return request(`/api/admin/audit${qs ? `?${qs}` : ''}`);
    }
  };
})();
