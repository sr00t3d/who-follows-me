(async function initWhoFollowsMe() {
  if (document.getElementById("wfm-overlay")) {
    return;
  }

  const HISTORY_LIMIT = 30;
  const APP_VERSION = (chrome.runtime && chrome.runtime.getManifest && chrome.runtime.getManifest().version) || "2.0.7";

  const DEFAULT_LANG = (() => {
    const loc = String(navigator.language || "").toLowerCase();
    if (loc.startsWith("es")) return "es";
    if (loc.startsWith("pt")) return "pt";
    return "en";
  })();

  function isDarkModeActive() {
    if (state && state.settings && state.settings.theme === "dark") {
      return true;
    }
    if (state && state.settings && state.settings.theme === "light") {
      return false;
    }
    return Boolean(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
  }

  function applyThemeToDOM(overlay) {
    const el = overlay || (typeof ui !== "undefined" && ui && ui.overlay) || document.getElementById("wfm-overlay");
    if (!el) return;
    const isDark = isDarkModeActive();
    el.classList.toggle("wfm-theme-dark", isDark);
    const themeBtn = el.querySelector("[data-action='toggle-theme']");
    if (themeBtn) {
      themeBtn.textContent = isDark ? "☀️" : "🌙";
      themeBtn.setAttribute(
        "title",
        isDark
          ? t("Alternar para modo claro", "Switch to light mode", "Cambiar a modo claro")
          : t("Alternar para modo escuro", "Switch to dark mode", "Cambiar a modo oscuro")
      );
    }
  }

  function safeProfilePicUrl(value) {
    try {
      const parsed = new URL(String(value || ""));
      return parsed.protocol === "https:" ? parsed.href : "";
    } catch (_) {
      return "";
    }
  }

  function isDefaultAvatar(url) {
    if (!url || typeof url !== "string") return true;
    const lower = url.toLowerCase();
    return (
      lower.includes("44884218_345707102882519") ||
      lower.includes("default_profile_pic") ||
      lower.includes("null") ||
      url.trim() === ""
    );
  }

  function getCurrentLang() {
    return (state && state.settings && state.settings.language) || DEFAULT_LANG;
  }

  function t(pt, en, es) {
    const lang = getCurrentLang();
    if (lang === "es") return es !== undefined ? es : (en !== undefined ? en : pt);
    if (lang === "en") return en !== undefined ? en : pt;
    return pt;
  }

  function getLocale() {
    const lang = getCurrentLang();
    if (lang === "es") return "es-ES";
    if (lang === "en") return "en-US";
    return "pt-BR";
  }

  function getUnfollowLabelDefault() {
    return t("NÃO TE SEGUE DE VOLTA", "DOESN'T FOLLOW YOU BACK", "NO TE SIGUE DE VUELTA");
  }

  function getUnfollowLabelHover() {
    return t("DEIXAR DE SEGUIR", "UNFOLLOW", "DEJAR DE SEGUIR");
  }

  function getUnfollowLabelDryDefault() {
    return t("SIMULAR UNFOLLOW", "SIMULATE UNFOLLOW", "SIMULAR DEJAR DE SEGUIR");
  }

  function getUnfollowLabelDryHover() {
    return t("SIMULAR UNFOLLOW", "SIMULATE UNFOLLOW", "SIMULAR DEJAR DE SEGUIR");
  }

  function getUnfollowLabelRemoving() {
    return t("REMOVENDO...", "REMOVING...", "ELIMINANDO...");
  }

  function getUnfollowLabelSimulating() {
    return t("SIMULANDO...", "SIMULATING...", "SIMULANDO...");
  }

  function getUnfollowLabelRemoved() {
    return t("REMOVIDO", "REMOVED", "ELIMINADO");
  }

  function getUnfollowLabelSimulated() {
    return t("SIMULADO", "SIMULATED", "SIMULADO");
  }

  // Fallback do app id da web do Instagram (usado quando a página não
  // expõe o header X-IG-App-ID).
  const IG_WEB_APP_ID_FALLBACK = "936619743392459";
  const IG_ASBD_ID = "359341";
  const WEB_SESSION_ID = [0, 0, 0]
    .map(() => Math.random().toString(36).slice(2, 8).padEnd(6, "0"))
    .join(":");
  const FRIENDSHIPS_PAGE_SIZE = 200;
  const FRIENDSHIPS_PAGE_SAFETY_LIMIT = 1000;
  const FRIENDSHIP_STATUS_BATCH = 200;

  const SPEED_PROFILES = {
    slow: {
      get label() { return t("Lento", "Slow", "Lento"); },
      fetchDelay: [1500, 2600],
      unfollowDelay: [2200, 3300],
      streamEveryMs: 1000,
    },
    normal: {
      get label() { return t("Normal", "Normal", "Normal"); },
      fetchDelay: [900, 1700],
      unfollowDelay: [1200, 2200],
      streamEveryMs: 700,
    },
    fast: {
      get label() { return t("Rápido", "Fast", "Rápido"); },
      fetchDelay: [500, 900],
      unfollowDelay: [800, 1300],
      streamEveryMs: 400,
    },
  };

  const state = {
    viewerId: null,
    workingUnfollowEndpointKind: null,
    lastCheckedUserId: null,
    lastProfileStatFetchAt: 0,
    profileStatsConsecutiveErrors: 0,
    profileStatsDisabled: false,
    headersGraphQL: {},
    headersUnfollow: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Requested-With": "XMLHttpRequest",
      "X-Asbd-Id": IG_ASBD_ID,
      "X-Web-Session-Id": WEB_SESSION_ID,
      "Accept": "*/*",
    },
    users: [],
    selected: new Set(),
    loading: false,
    stopRequested: false,
    pageCount: 0,
    totalFollowing: 0,
    dataSource: "live",
    resumeData: null,
    stats: {
      totalNonFollowers: 0,
      visible: 0,
      selected: 0,
      newNonFollowers: 0,
    },
    limits: {
      unfollowTimestamps: [],
      feedbackBlockUntil: 0,
      feedbackReason: "",
    },
    unfollowed: new Set(),
    failedQueue: new Set(),
    protectedIds: new Set(),
    lostFollowers: [],
    lostFollowerIds: new Set(),
    followersSnapshot: [],
    notes: {},
    history: [],
    lastUsers: [],
    lastAnalysisAt: "",
    settings: {
      language: DEFAULT_LANG,
      theme: "auto",
      safeMode: false,
      dryRun: false,
      speed: "normal",
      viewFilter: "nonfollowers",
      filterTier: "all",
      autoSlowOnFeedback: true,
      blacklistVerified: false,
      blacklistPrivate: false,
      blacklistWithNote: false,
      filterNoPic: false,
      filterVerified: false,
      filterPrivate: false,
      autoLoadProfileStats: false,
      onboardingDone: false,
      ratingPromptDone: false,
      customDelays: {
        minFetchDelay: 900,
        maxFetchDelay: 1700,
        minUnfollowDelay: 1200,
        maxUnfollowDelay: 2200,
        pauseEveryCount: 0,
        pauseSeconds: 30,
      },
    },
    simulated: new Set(),
    session: {
      startedAt: Date.now(),
      attempted: 0,
      success: 0,
      simulated: 0,
      failed: 0,
      feedbackErrors: 0,
      skipped: {
        safeMode: 0,
        cooldown: 0,
        protected: 0,
        followsBack: 0,
        verified: 0,
        private: 0,
        withNote: 0,
        alreadyRemoved: 0,
        unknown: 0,
      },
      lastError: "",
      lastActionAt: 0,
    },
    userIndex: {},
    profileStatsCache: {},
    profileStatsPending: new Set(),
    view: {
      filteredUsers: [],
      rowHeight: 76,
      overscan: 12,
      rafId: 0,
      lastRangeKey: "",
      virtualEnabled: false,
    },
    cooldown: {
      timerId: null,
      wasActive: false,
    },
    risk: {
      lastNoticeAt: 0,
    },
  };

  const html = document.body.innerHTML;

  function extractFromHTML(pattern) {
    const match = html.match(pattern);
    return match ? match[1] || match[0] : null;
  }

  function setupAuthContext() {
    const viewerId = extractFromHTML(/\\?"viewerId\\?":\\?"(\w+)\\?"/i);
    const appScopedIdentity = extractFromHTML(/\\?"appScopedIdentity\\?":\\?"(\w+)\\?"/i);
    const csrf = extractFromHTML(/(?<="csrf_token":").+?(?=")/i);
    const appId = extractFromHTML(/(?<="X-IG-App-ID":").+?(?=")/i);
    const rollout = extractFromHTML(/(?<="rollout_hash":").+?(?=")/i);

    state.viewerId = viewerId || appScopedIdentity;

    if (sessionStorage.getItem("www-claim-v2")) {
      state.headersUnfollow["X-Ig-Www-Claim"] = sessionStorage.getItem("www-claim-v2");
    }

    if (csrf) {
      state.headersGraphQL["X-Csrftoken"] = csrf;
      state.headersUnfollow["X-Csrftoken"] = csrf;
    }

    if (appId) {
      state.headersGraphQL["X-Ig-App-Id"] = appId;
      state.headersUnfollow["X-Ig-App-Id"] = appId;
    }

    if (rollout) {
      state.headersUnfollow["X-Instagram-Ajax"] = rollout;
    }
  }

  const STORAGE_KEY_PREFIX = "wfm_dashboard_state_v3";

  function getStorageApi() {
    if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) {
      return null;
    }
    return chrome.storage.local;
  }

  function getScopedStorageKey() {
    return `${STORAGE_KEY_PREFIX}:${state.viewerId || "anonymous"}`;
  }

  async function getFromExtensionStorage(keys) {
    const storage = getStorageApi();
    if (!storage) {
      return {};
    }

    return new Promise((resolve) => {
      storage.get(keys, (result) => {
        if (chrome.runtime && chrome.runtime.lastError) {
          resolve({});
          return;
        }
        resolve(result || {});
      });
    });
  }

  async function setInExtensionStorage(payload) {
    const storage = getStorageApi();
    if (!storage) {
      return;
    }

    await new Promise((resolve) => {
      storage.set(payload, () => resolve());
    });
  }



  function sanitizeId(value) {
    const id = String(value || "").trim();
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(id)) {
      return "";
    }
    return id;
  }

  function sanitizeIdList(values, maxItems) {
    if (!Array.isArray(values)) {
      return [];
    }

    const out = [];
    const seen = new Set();
    for (let i = 0; i < values.length && out.length < maxItems; i += 1) {
      const id = sanitizeId(values[i]);
      if (!id || seen.has(id)) {
        continue;
      }
      seen.add(id);
      out.push(id);
    }
    return out;
  }

  function sanitizeNotesMap(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return {};
    }

    const safe = {};
    const entries = Object.entries(input);
    for (let i = 0; i < entries.length; i += 1) {
      const [rawId, rawNote] = entries[i];
      const id = sanitizeId(rawId);
      if (!id) {
        continue;
      }
      const note = String(rawNote || "").trim().slice(0, 140);
      if (!note) {
        continue;
      }
      safe[id] = note;
    }
    return safe;
  }

  function sanitizeHistoryItems(input) {
    if (!Array.isArray(input)) {
      return [];
    }

    const validSpeed = new Set(["slow", "normal", "fast"]);
    const items = [];

    for (let i = 0; i < input.length && items.length < HISTORY_LIMIT; i += 1) {
      const row = input[i];
      if (!row || typeof row !== "object") {
        continue;
      }

      const timestamp = String(row.timestamp || "").slice(0, 40);
      const totalFollowing = Number.isFinite(Number(row.totalFollowing)) ? Math.max(0, Number(row.totalFollowing)) : 0;
      const totalProfiles = Number.isFinite(Number(row.totalProfiles)) ? Math.max(0, Number(row.totalProfiles)) : 0;
      const totalNonFollowers = Number.isFinite(Number(row.totalNonFollowers)) ? Math.max(0, Number(row.totalNonFollowers)) : 0;
      const nonFollowerUsernames = Array.isArray(row.nonFollowerUsernames)
        ? row.nonFollowerUsernames
            .map((u) => String(u || "").trim().slice(0, 64))
            .filter(Boolean)
            .slice(0, 3000)
        : [];
      const totalFollowersBack = Number.isFinite(Number(row.totalFollowersBack))
        ? Math.max(0, Number(row.totalFollowersBack))
        : Math.max(0, totalProfiles - totalNonFollowers);
      const source = row.source === "file" ? "file" : "live";
      const speed = validSpeed.has(row.speed) ? row.speed : "normal";
      const safeMode = Boolean(row.safeMode);

      items.push({
        timestamp,
        totalFollowing,
        totalProfiles,
        totalNonFollowers,
        totalFollowersBack,
        source,
        nonFollowerUsernames,
        speed,
        safeMode,
      });
    }

    return items.slice(-HISTORY_LIMIT);
  }

  function sanitizeSettings(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) return {};
    const out = {};
    if (["pt", "en", "es"].includes(input.language)) out.language = input.language;
    if (["light", "dark", "auto"].includes(input.theme)) out.theme = input.theme;
    if (["slow", "normal", "fast", "custom"].includes(input.speed)) out.speed = input.speed;
    if (["all", "nonfollowers", "followers_back", "protected", "with_note", "lost"].includes(input.viewFilter)) out.viewFilter = input.viewFilter;
    if (["all", "nano", "micro", "mid", "macro"].includes(input.filterTier)) out.filterTier = input.filterTier;
    ["safeMode", "dryRun", "autoSlowOnFeedback", "blacklistVerified", "blacklistPrivate", "blacklistWithNote", "filterNoPic", "filterVerified", "filterPrivate", "autoLoadProfileStats", "onboardingDone", "ratingPromptDone"].forEach((key) => {
      if (typeof input[key] === "boolean") out[key] = input[key];
    });
    if (input.customDelays && typeof input.customDelays === "object") {
      const cd = input.customDelays;
      out.customDelays = {
        minFetchDelay: Number.isFinite(cd.minFetchDelay) ? Math.max(300, cd.minFetchDelay) : 900,
        maxFetchDelay: Number.isFinite(cd.maxFetchDelay) ? Math.max(500, cd.maxFetchDelay) : 1700,
        minUnfollowDelay: Number.isFinite(cd.minUnfollowDelay) ? Math.max(500, cd.minUnfollowDelay) : 1200,
        maxUnfollowDelay: Number.isFinite(cd.maxUnfollowDelay) ? Math.max(800, cd.maxUnfollowDelay) : 2200,
        pauseEveryCount: Number.isFinite(cd.pauseEveryCount) ? Math.max(0, cd.pauseEveryCount) : 0,
        pauseSeconds: Number.isFinite(cd.pauseSeconds) ? Math.max(5, cd.pauseSeconds) : 30,
      };
    }
    return out;
  }

  function sanitizeScheduleConfig(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) return null;
    const out = {};
    if (typeof input.enabled === "boolean") out.enabled = input.enabled;
    if (["interval", "daily", "weekly"].includes(input.frequencyType)) out.frequencyType = input.frequencyType;
    if (Number.isFinite(Number(input.intervalHours))) out.intervalHours = Math.min(168, Math.max(1, Number(input.intervalHours)));
    if (/^\d{2}:\d{2}$/.test(String(input.dailyTime || ""))) out.dailyTime = String(input.dailyTime);
    if (Array.isArray(input.weekDays)) {
      out.weekDays = Array.from(new Set(input.weekDays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)));
    }
    if (typeof input.notifyOnUnfollow === "boolean") out.notifyOnUnfollow = input.notifyOnUnfollow;
    return Object.keys(out).length ? out : null;
  }

  function sanitizeUserSnapshot(input, maxItems) {
    if (!Array.isArray(input)) return [];
    const out = [];
    const seen = new Set();
    for (const row of input) {
      if (!row || typeof row !== "object" || out.length >= (maxItems || 5000)) continue;
      const username = String(row.username || "").trim().replace(/^@/, "").slice(0, 64);
      if (!/^[A-Za-z0-9._]+$/.test(username)) continue;
      const id = sanitizeId(row.id) || ("file:" + username.toLowerCase());
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        username,
        fullName: String(row.fullName || "").slice(0, 120),
        profilePic: safeProfilePicUrl(row.profilePic),
        isVerified: Boolean(row.isVerified),
        isPrivate: Boolean(row.isPrivate),
        followsViewer: Boolean(row.followsViewer),
      });
    }
    return out;
  }

  function buildLastUsersSnapshot(users) {
    return sanitizeUserSnapshot(users, 5000);
  }

  function filterUsersByFlags(users, flags) {
    const only = flags || {};
    return (Array.isArray(users) ? users : []).filter((user) => {
      if (!user) return false;
      if (only.verified && !user.isVerified) return false;
      if (only.private && !user.isPrivate) return false;
      if (only.noPic && !isDefaultAvatar(user.profilePic)) return false;
      return true;
    });
  }

  function buildCopySelectionText(users, selectedIds) {
    const selected = selectedIds instanceof Set ? selectedIds : new Set(selectedIds || []);
    return (Array.isArray(users) ? users : [])
      .filter((user) => user && selected.has(user.id) && user.username)
      .map((user) => "@" + String(user.username))
      .join("\n");
  }

  function sanitizeLostFollowers(input) {
    if (!Array.isArray(input)) return [];
    const out = [];
    const seen = new Set();
    for (const row of input) {
      if (!row || typeof row !== "object" || out.length >= 500) continue;
      const id = sanitizeId(row.id);
      const username = String(row.username || "").trim().replace(/^@/, "").slice(0, 64);
      if (!id || !/^[A-Za-z0-9._]+$/.test(username) || seen.has(id)) continue;
      seen.add(id);
      out.push({ id, username, fullName: String(row.fullName || "").slice(0, 120), profilePic: safeProfilePicUrl(row.profilePic), lostAt: Number.isFinite(Number(row.lostAt)) ? Number(row.lostAt) : 0 });
    }
    return out;
  }

  function parseBackupPayload(json) {
    if (!json || typeof json !== "object" || Array.isArray(json)) return null;
    const rawProtected = json.protectedIds || (Array.isArray(json.protectedUsers) ? json.protectedUsers.map((u) => u && u.id) : null);
    const hasKnown = ["protectedIds", "protectedUsers", "notes", "history", "settings", "lostFollowers", "followersSnapshot", "unfollowed", "users", "lastUsers", "schedule"].some((key) => key in json);
    if (!hasKnown) return null;
    return {
      viewerId: sanitizeId(json.viewerId),
      protectedIds: sanitizeIdList(rawProtected, 5000),
      notes: sanitizeNotesMap(json.notes),
      history: sanitizeHistoryItems(json.history),
      settings: sanitizeSettings(json.settings),
      lostFollowers: sanitizeLostFollowers(json.lostFollowers),
      followersSnapshot: sanitizeUserSnapshot(json.followersSnapshot, 10000),
      unfollowed: sanitizeIdList(json.unfollowed, 5000),
      users: sanitizeUserSnapshot(json.lastUsers || json.users, 5000),
      totalFollowing: Number.isFinite(Number(json.totalFollowing)) ? Math.max(0, Number(json.totalFollowing)) : 0,
      schedule: sanitizeScheduleConfig(json.schedule),
    };
  }

  function buildBackupPayload(input) {
    const data = input || {};
    return {
      app: "who-follows-me",
      kind: "backup",
      version: String(data.version || ""),
      exportedAt: String(data.exportedAt || new Date().toISOString()),
      viewerId: sanitizeId(data.viewerId),
      totalFollowing: Math.max(0, Number(data.totalFollowing) || 0),
      settings: sanitizeSettings(data.settings),
      protectedIds: sanitizeIdList(data.protectedIds, 5000),
      notes: sanitizeNotesMap(data.notes),
      history: sanitizeHistoryItems(data.history),
      lostFollowers: sanitizeLostFollowers(data.lostFollowers),
      followersSnapshot: sanitizeUserSnapshot(data.followersSnapshot, 10000),
      unfollowed: sanitizeIdList(data.unfollowed, 5000),
      lastUsers: sanitizeUserSnapshot(data.lastUsers || data.users, 5000),
      schedule: sanitizeScheduleConfig(data.schedule),
    };
  }

  function buildHistoryEntry(input) {
    const data = input || {};
    const users = Array.isArray(data.users) ? data.users : [];
    const nonFollowers = users.filter((u) => u && !u.followsViewer);
    return {
      timestamp: String(data.timestamp || new Date().toISOString()).slice(0, 40),
      totalFollowing: Math.max(0, Number(data.totalFollowing) || users.length),
      totalProfiles: users.length,
      totalNonFollowers: nonFollowers.length,
      totalFollowersBack: users.length - nonFollowers.length,
      source: data.source === "file" ? "file" : "live",
      nonFollowerUsernames: nonFollowers.map((u) => String(u.username || "")).filter(Boolean).slice(0, 3000),
      speed: ["slow", "normal", "fast"].includes(data.speed) ? data.speed : "normal",
      safeMode: Boolean(data.safeMode),
    };
  }

  function diffHistoryEntries(previous, current) {
    if (!previous || !current) return null;
    const prevSet = new Set(previous.nonFollowerUsernames || []);
    const curSet = new Set(current.nonFollowerUsernames || []);
    return {
      entered: Array.from(curSet).filter((u) => !prevSet.has(u)).sort(),
      left: Array.from(prevSet).filter((u) => !curSet.has(u)).sort(),
      followingDelta: (Number(current.totalFollowing) || 0) - (Number(previous.totalFollowing) || 0),
      followersBackDelta: (Number(current.totalFollowersBack) || 0) - (Number(previous.totalFollowersBack) || 0),
      nonFollowersDelta: (Number(current.totalNonFollowers) || 0) - (Number(previous.totalNonFollowers) || 0),
    };
  }

  function historyChartPoints(history, key, width, height) {
    const rows = Array.isArray(history) ? history : [];
    if (!rows.length) return "";
    const values = rows.map((row) => Math.max(0, Number(row[key]) || 0));
    const max = Math.max(1, ...values);
    const pad = 6;
    return values.map((value, index) => {
      const x = rows.length === 1 ? width / 2 : pad + (index * (width - pad * 2)) / (rows.length - 1);
      const y = height - pad - (value / max) * (height - pad * 2);
      return Math.round(x * 10) / 10 + "," + (Math.round(y * 10) / 10);
    }).join(" ");
  }

  function applyPersistedState(parsed) {
    if (!parsed || typeof parsed !== "object") {
      return;
    }

    if (parsed.settings && typeof parsed.settings === "object") {
      if (["pt", "en", "es"].includes(parsed.settings.language)) {
        state.settings.language = parsed.settings.language;
      }
      if (["light", "dark", "auto"].includes(parsed.settings.theme)) {
        state.settings.theme = parsed.settings.theme;
      }
      if (["slow", "normal", "fast", "custom"].includes(parsed.settings.speed)) {
        state.settings.speed = parsed.settings.speed;
      }
      if (["all", "nonfollowers", "followers_back", "protected", "with_note", "lost"].includes(parsed.settings.viewFilter)) {
        state.settings.viewFilter = parsed.settings.viewFilter;
      }
      if (["all", "nano", "micro", "mid", "macro"].includes(parsed.settings.filterTier)) {
        state.settings.filterTier = parsed.settings.filterTier;
      }
      state.settings.safeMode = Boolean(parsed.settings.safeMode);
      state.settings.dryRun = Boolean(parsed.settings.dryRun);
      if (typeof parsed.settings.autoSlowOnFeedback === "boolean") {
        state.settings.autoSlowOnFeedback = parsed.settings.autoSlowOnFeedback;
      }
      state.settings.blacklistVerified = Boolean(parsed.settings.blacklistVerified);
      state.settings.blacklistPrivate = Boolean(parsed.settings.blacklistPrivate);
      state.settings.blacklistWithNote = Boolean(parsed.settings.blacklistWithNote);
      state.settings.filterNoPic = Boolean(parsed.settings.filterNoPic);
      state.settings.filterVerified = Boolean(parsed.settings.filterVerified);
      state.settings.filterPrivate = Boolean(parsed.settings.filterPrivate);
      state.settings.autoLoadProfileStats = Boolean(parsed.settings.autoLoadProfileStats);
      state.settings.onboardingDone = Boolean(parsed.settings.onboardingDone);
      state.settings.ratingPromptDone = Boolean(parsed.settings.ratingPromptDone);
      if (parsed.settings.customDelays && typeof parsed.settings.customDelays === "object") {
        const cd = parsed.settings.customDelays;
        state.settings.customDelays = {
          minFetchDelay: Number.isFinite(cd.minFetchDelay) ? Math.max(300, cd.minFetchDelay) : 900,
          maxFetchDelay: Number.isFinite(cd.maxFetchDelay) ? Math.max(500, cd.maxFetchDelay) : 1700,
          minUnfollowDelay: Number.isFinite(cd.minUnfollowDelay) ? Math.max(500, cd.minUnfollowDelay) : 1200,
          maxUnfollowDelay: Number.isFinite(cd.maxUnfollowDelay) ? Math.max(800, cd.maxUnfollowDelay) : 2200,
          pauseEveryCount: Number.isFinite(cd.pauseEveryCount) ? Math.max(0, cd.pauseEveryCount) : 0,
          pauseSeconds: Number.isFinite(cd.pauseSeconds) ? Math.max(5, cd.pauseSeconds) : 30,
        };
      }
    }

    if (Number.isFinite(parsed.feedbackBlockUntil)) {
      state.limits.feedbackBlockUntil = Math.max(0, Number(parsed.feedbackBlockUntil));
    }

    sanitizeIdList(parsed.protectedIds, 5000).forEach((id) => state.protectedIds.add(id));
    sanitizeIdList(parsed.unfollowed, 5000).forEach((id) => state.unfollowed.add(id));

    state.lostFollowers = sanitizeLostFollowers(parsed.lostFollowers);
    state.lostFollowerIds = new Set(state.lostFollowers.map((u) => String(u.id)));
    state.followersSnapshot = sanitizeUserSnapshot(parsed.followersSnapshot, 10000);
    state.lastUsers = sanitizeUserSnapshot(parsed.lastUsers, 5000);
    state.lastAnalysisAt = String(parsed.lastAnalysisAt || "").slice(0, 40);
    if (Number.isFinite(Number(parsed.totalFollowing))) {
      state.totalFollowing = Math.max(0, Number(parsed.totalFollowing));
    }

    state.notes = sanitizeNotesMap(parsed.notes);
    state.history = sanitizeHistoryItems(parsed.history);

    if (
      parsed.resumeData &&
      Array.isArray(parsed.resumeData.users) &&
      parsed.resumeData.users.length &&
      Date.now() - Number(parsed.resumeData.savedAt || 0) < 24 * 60 * 60 * 1000
    ) {
      state.resumeData = {
        users: parsed.resumeData.users.slice(0, 20000),
        maxId: String(parsed.resumeData.maxId || ""),
        pageCount: Number(parsed.resumeData.pageCount || 0),
        savedAt: Number(parsed.resumeData.savedAt || 0),
      };
    }
  }

  async function loadPersistedState() {
    const scopedKey = getScopedStorageKey();
    let raw = "";

    try {
      const stored = await getFromExtensionStorage(scopedKey);
      raw = String(stored[scopedKey] || "");
    } catch (_) {
      raw = "";
    }

    if (!raw) {
      return;
    }

    try {
      const parsed = JSON.parse(raw);
      applyPersistedState(parsed);
    } catch (_) {
      // ignore parse/storage errors
    }
  }

  function persistState() {
    if (state.users.length) {
      state.lastUsers = buildLastUsersSnapshot(state.users);
    }
    const payload = {
      viewerId: state.viewerId || "",
      savedAt: Date.now(),
      lastAnalysisAt: state.lastAnalysisAt || "",
      totalFollowing: state.totalFollowing || state.lastUsers.length,
      lastUsers: state.lastUsers,
      settings: state.settings,
      feedbackBlockUntil: state.limits.feedbackBlockUntil,
      protectedIds: Array.from(state.protectedIds),
      unfollowed: Array.from(state.unfollowed).slice(-5000),
      lostFollowers: state.lostFollowers.slice(-500),
      followersSnapshot: state.followersSnapshot.slice(0, 10000),
      notes: state.notes,
      history: state.history.slice(-HISTORY_LIMIT),
      resumeData: state.resumeData,
    };

    const scopedKey = getScopedStorageKey();

    (async () => {
      try {
        await setInExtensionStorage({ [scopedKey]: JSON.stringify(payload) });
      } catch (_) {
        // ignore storage errors
      }
    })();
  }

  setupAuthContext();
  await loadPersistedState();
  state.view.rowHeight = estimateRowHeight();

  let ui = buildUI();
  hydrateCustomTooltips();
  syncControlsFromState();
  wireEvents(ui);

  document.body.style.overflowY = "hidden";

  const onResize = () => {
    state.view.rowHeight = estimateRowHeight();
    scheduleVirtualRender();
    updateQuickMenuPosition();
  };
  window.addEventListener("resize", onResize);

  function cleanup() {
    window.removeEventListener("resize", onResize);
    document.removeEventListener("keydown", handleShortcuts);
    stopCooldownWatcher();
    hideFloatTooltip();
    document.body.style.overflowY = "visible";
    ui.overlay.remove();
  }

  function getModalHTML() {
    const curLang = getCurrentLang();
    return `
      <div class="wfm-modal">
        <div class="wfm-panel" role="dialog" aria-modal="true" aria-label="Who Follows Me?">
          <header class="wfm-header">
            <div>
              <h1 class="wfm-title">${t("Who Follows Me?", "Who Follows Me?", "¿Quién me sigue?")}</h1>
              <p>${t("Veja quem não segue você de volta, proteja quem importa e limpe a lista com calma.", "See who does not follow you back, protect who matters and clean your list calmly.", "Mira quién no te sigue de vuelta, protege a quien importa y limpia tu lista con calma.")} <span class="wfm-version-badge">${t("Versão", "Version", "Versión")} ${APP_VERSION}</span></p>
              <p class="wfm-dev-credit">${t("Desenvolvido por perciocastelo", "Developed by perciocastelo", "Desarrollado por perciocastelo")}</p>
              <div class="wfm-dev-links">
                <a class="wfm-dev-link" href="https://perciocastelo.com.br/projetos/who-follows-me.html" target="_blank" rel="noopener noreferrer" title="${t("Abrir site oficial", "Open official website", "Abrir sitio web oficial")}">
                  <svg class="wfm-link-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zm0 0c2.2 2.3 3.5 5.5 3.5 9S14.2 18.7 12 21m0-18c-2.2 2.3-3.5 5.5-3.5 9S9.8 18.7 12 21m-8-9h16M5.4 7h13.2m-13.2 10h13.2"/></svg>
                  <span>${t("Site", "Website", "Sitio web")}</span>
                </a>
                <a class="wfm-dev-link" href="https://github.com/sr00t3d/who-follows-me" target="_blank" rel="noopener noreferrer" title="${t("Abrir repositório público (releases)", "Open public repository (releases)", "Abrir repositorio público (releases)")}">
                  <svg class="wfm-link-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 19c-4 1.2-4-2-6-2m12 4v-3.1a2.7 2.7 0 0 0-.8-2.1c2.6-.3 5.3-1.3 5.3-5.9A4.6 4.6 0 0 0 18 6.7A4.3 4.3 0 0 0 17.9 4s-1-.3-3.3 1.3a11.4 11.4 0 0 0-6 0C6.3 3.7 5.3 4 5.3 4A4.3 4.3 0 0 0 5.2 6.7a4.6 4.6 0 0 0-1.2 3.2c0 4.6 2.7 5.6 5.3 5.9a2.7 2.7 0 0 0-.8 2.1V21"/></svg>
                  <span>GitHub</span>
                </a>
                <a class="wfm-dev-link wfm-dev-link-donate" href="https://perciocastelo.com.br/doar.html" target="_blank" rel="noopener noreferrer" title="${t("Apoiar o desenvolvimento da ferramenta", "Support tool development", "Apoyar el desarrollo de la herramienta")}">
                  <svg class="wfm-link-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7-4.4-9.5-8.2A5.6 5.6 0 0 1 12 6a5.6 5.6 0 0 1 9.5 6.8C19 16.6 12 21 12 21z"/></svg>
                  <span>${t("Colaborar", "Support", "Colaborar")}</span>
                </a>
              </div>
            </div>
            <div class="wfm-header-right">
              <select class="wfm-select wfm-lang-select" data-setting="language" title="${t("Alterar idioma", "Change language", "Cambiar idioma")}">
                <option value="pt"${curLang === "pt" ? " selected" : ""}>🇧🇷 Português</option>
                <option value="en"${curLang === "en" ? " selected" : ""}>🇺🇸 English</option>
                <option value="es"${curLang === "es" ? " selected" : ""}>🇪🇸 Español</option>
              </select>
              <button class="wfm-theme-btn" data-action="toggle-theme" type="button" title="${isDarkModeActive() ? t("Alternar para modo claro", "Switch to light mode", "Cambiar a modo claro") : t("Alternar para modo escuro", "Switch to dark mode", "Cambiar a modo oscuro")}">${isDarkModeActive() ? "☀️" : "🌙"}</button>
              <button class="wfm-close" type="button" aria-label="${t("Fechar painel", "Close panel", "Cerrar panel")}" title="${t("Fechar", "Close", "Cerrar")}">x</button>
            </div>
          </header>

          <section class="wfm-toolbar">
            <div class="wfm-toolbar-row wfm-toolbar-top wfm-wrap">
              <button class="wfm-btn" data-action="stop" type="button" title="${t("Interrompe o carregamento em andamento", "Stops current loading", "Detiene la carga en curso")}" disabled>${t("Parar", "Stop", "Detener")}</button>
              <button class="wfm-btn wfm-btn-primary" data-action="refresh" type="button" title="${t("Limpa e busca novamente a lista", "Clears and reloads the list", "Limpia y recarga la lista")}">${t("Recarregar", "Reload", "Recargar")}</button>
              <input class="wfm-input wfm-input-search" data-filter="search" type="text" aria-label="${t("Buscar perfil na lista", "Search profile in the list", "Buscar perfil en la lista")}" placeholder="${t("Buscar...", "Search...", "Buscar...")}" title="${t("Filtra por @usuário, nome ou nota", "Filter by @user, name or note", "Filtrar por @usuario, nombre o nota")}" />
              <details class="wfm-quick">
                <summary class="wfm-btn" title="${t("Abre atalhos de exportação, seleção e configurações", "Open export, selection and settings shortcuts", "Abrir accesos de exportación, selección y ajustes")}">${t("Ações rápidas", "Quick actions", "Acciones rápidas")}</summary>
                <div class="wfm-quick-menu">
                  <div class="wfm-quick-grid">
                    <button class="wfm-btn" data-action="export-csv" type="button" title="${t("Baixa planilha CSV da lista visível, com os filtros atuais", "Download a CSV spreadsheet of the visible list, with current filters", "Descarga una hoja CSV de la lista visible, con los filtros actuales")}" disabled>${t("Exportar planilha (CSV)", "Export spreadsheet (CSV)", "Exportar hoja de cálculo (CSV)")}</button>
                    <button class="wfm-btn" data-action="export-xlsx" type="button" title="${t("Baixa planilha Excel da lista visível, com os filtros atuais", "Download an Excel spreadsheet of the visible list, with current filters", "Descarga una hoja de Excel de la lista visible, con los filtros actuales")}" disabled>${t("Exportar Excel (.xlsx)", "Export Excel (.xlsx)", "Exportar Excel (.xlsx)")}</button>
                    <button class="wfm-btn" data-action="export-txt" type="button" title="${t("Baixa a lista visível em texto simples, um perfil por linha", "Download the visible list as simple text, one profile per line", "Descarga la lista visible en texto simple, un perfil por línea")}" disabled>${t("Exportar lista (TXT)", "Export list (TXT)", "Exportar lista (TXT)")}</button>
                    <button class="wfm-btn" data-action="export-json" type="button" title="${t("Baixa um arquivo de dados com a lista completa e os números da análise", "Download a data file with the full list and check numbers", "Descarga un archivo de datos con la lista completa y los números del análisis")}" disabled>${t("Exportar dados (JSON)", "Export data (JSON)", "Exportar datos (JSON)")}</button>
                    <button class="wfm-btn" data-action="export-whitelist" type="button" title="${t("Salva um arquivo com suas notas e perfis protegidos, para restaurar depois", "Save a file with your notes and protected profiles to restore later", "Guarda un archivo con tus notas y perfiles protegidos para restaurar después")}">${t("Salvar protegidos e notas", "Save protected & notes", "Guardar protegidos y notas")}</button>
                    <button class="wfm-btn" data-action="import-whitelist" type="button" title="${t("Restaura suas notas e perfis protegidos a partir do arquivo salvo", "Restore your notes and protected profiles from the saved file", "Restaura tus notas y perfiles protegidos desde el archivo guardado")}">${t("Restaurar protegidos e notas", "Restore protected & notes", "Restaurar protegidos y notas")}</button>
                    <button class="wfm-btn" data-action="export-backup" type="button" title="${t("Salva uma cópia completa: histórico, protegidos, notas e configurações, para restaurar em outro navegador", "Save a full copy: history, protected profiles, notes and settings, to restore in another browser", "Guarda una copia completa: historial, protegidos, notas y ajustes, para restaurar en otro navegador")}">${t("Salvar cópia completa", "Save full backup", "Guardar copia completa")}</button>
                    <button class="wfm-btn" data-action="import-backup" type="button" title="${t("Restaura histórico, protegidos, notas e configurações de uma cópia salva pela extensão", "Restore history, protected profiles, notes and settings from a backup saved by the extension", "Restaura historial, protegidos, notas y ajustes desde una copia guardada por la extensión")}">${t("Restaurar cópia completa", "Restore full backup", "Restaurar copia completa")}</button>
                    <button class="wfm-btn" data-action="open-side-panel" type="button" title="${t("Abre a lista da última análise no painel lateral do navegador, ao lado do Instagram", "Open the last check list in the browser side panel, next to Instagram", "Abre la lista del último análisis en el panel lateral del navegador, junto a Instagram")}">${t("Abrir painel lateral", "Open side panel", "Abrir panel lateral")}</button>
                    <button class="wfm-btn" data-action="import-instagram-file" type="button" title="${t("Analisa o arquivo oficial Baixar suas informações do Instagram, sem fazer nenhuma requisição à sua conta", "Check the official Instagram Download your information file, without any request to your account", "Analiza el archivo oficial Descargar tu información de Instagram, sin ninguna solicitud a tu cuenta")}">${t("Importar arquivo do Instagram", "Import Instagram file", "Importar archivo de Instagram")}</button>
                    <button class="wfm-btn" data-action="select-visible" type="button" title="${t("Marca todos os perfis visíveis na tela", "Select all visible profiles", "Marcar todos los perfiles visibles en pantalla")}" disabled>${t("Selecionar visíveis", "Select Visible", "Seleccionar visibles")}</button>
                    <button class="wfm-btn" data-action="select-safe-batch" type="button" title="${t("Marca até 15 perfis que podem ser removidos com segurança", "Select up to 15 profiles that are safe to remove", "Marca hasta 15 perfiles que se pueden eliminar con seguridad")}" disabled>${t("Lote seguro (15)", "Safe Batch (15)", "Lote seguro (15)")}</button>
                    <button class="wfm-btn" data-action="clear-selection" type="button" title="${t("Remove todas as marcações atuais", "Clear current selection", "Eliminar todas las selecciones actuales")}" disabled>${t("Limpar seleção", "Clear Selection", "Limpiar selección")}</button>
                    <button class="wfm-btn" data-action="bulk-protect" type="button" title="${t("Adiciona todos os perfis marcados à lista protegida", "Add all selected profiles to protected whitelist", "Añadir todos los perfiles seleccionados a la lista protegida")}" disabled>${t("Proteger Selecionados", "Protect Selected", "Proteger Seleccionados")}</button>
                    <button class="wfm-btn" data-action="bulk-unprotect" type="button" title="${t("Remove todos os perfis marcados da lista protegida", "Remove all selected profiles from protected whitelist", "Quitar todos los perfiles seleccionados de la lista protegida")}" disabled>${t("Desproteger Selecionados", "Unprotect Selected", "Desproteger Seleccionados")}</button>
                    <button class="wfm-btn" data-action="open-insights" type="button" title="${t("Abre um resumo visual: quantos seguem você de volta, tipos de conta e gráficos simples", "Open a visual summary: how many follow you back, account types and simple charts", "Abre un resumen visual: cuántos te siguen de vuelta, tipos de cuenta y gráficos simples")}">${t("📊 Resumo da conta", "📊 Account summary", "📊 Resumen de la cuenta")}</button>
                    <button class="wfm-btn" data-action="copy-usernames" type="button" title="${t("Copia todos os @usuários da lista", "Copy all @usernames from the list", "Copiar todos los @usuarios de la lista")}" disabled>${t("Copiar @usuários", "Copy @usernames", "Copiar @usuarios")}</button>
                    <button class="wfm-btn" data-action="copy-selected" type="button" title="${t("Copia só os @usuários marcados na lista, um por linha", "Copy only the checked @usernames, one per line", "Copia solo los @usuarios marcados, uno por línea")}" disabled>${t("Copiar selecionados", "Copy selected", "Copiar seleccionados")}</button>
                    <button class="wfm-btn" data-action="copy-diagnostic" type="button" title="${t("Copia um resumo técnico sem nenhum nome de perfil, para colar ao pedir ajuda", "Copy a technical summary with no profile names, to paste when asking for help", "Copia un resumen técnico sin nombres de perfiles, para pegar al pedir ayuda")}">${t("Copiar diagnóstico", "Copy diagnostic", "Copiar diagnóstico")}</button>
                    <button class="wfm-btn" data-action="session-report" type="button" title="${t("Abre o resumo do que foi removido e testado nesta sessão", "Open a summary of what was removed and tested in this session", "Abre el resumen de lo eliminado y probado en esta sesión")}">${t("Relatório da sessão", "Session report", "Informe de sesión")}</button>
                    <button class="wfm-btn" data-action="session-reset" type="button" title="${t("Zera os contadores do relatório da sessão atual", "Reset current session report counters", "Reiniciar contadores del informe de sesión")}">${t("Zerar relatório", "Clear report", "Borrar informe")}</button>
                    <button class="wfm-btn" data-action="schedule-scan" type="button" title="${t("Configurar a análise automática que avisa quando alguém deixar de seguir você", "Set up the automatic check that alerts you when someone unfollows you", "Configurar el análisis automático que avisa cuando alguien deja de seguirte")}">${t("⏰ Aviso de seguidor perdido...", "⏰ Lost follower alerts...", "⏰ Aviso de seguidor perdido...")}</button>
                    <button class="wfm-btn" data-action="custom-pacing" type="button" title="${t("Configurar pausas e intervalos personalizados", "Configure custom delays and pauses", "Configurar pausas e intervalos personalizados")}">${t("Ajustar Ritmo...", "Custom Pacing...", "Ajustar Ritmo...")}</button>
                    <button class="wfm-btn" data-action="retry-failed" type="button" title="${t("Tenta remover de novo os perfis que falharam antes", "Try removing again the profiles that failed before", "Intenta eliminar de nuevo los perfiles que fallaron antes")}" data-tooltip-type="warn" disabled>${t("Tentar de novo os que falharam", "Retry the ones that failed", "Reintentar los que fallaron")}</button>
                    <button class="wfm-btn wfm-btn-danger" data-action="unfollow-selected" type="button" title="${t("Deixa de seguir todos os perfis marcados, um de cada vez e com pausas", "Unfollow all selected profiles, one at a time with pauses", "Deja de seguir a todos los perfiles marcados, uno por uno y con pausas")}" data-tooltip-type="danger" disabled>${t("Deixar de Seguir Selecionados", "Unfollow Selected", "Dejar de Seguir Selecionados")}</button>
                  </div>
                  <div class="wfm-quick-config">
                    <select class="wfm-select" data-filter="sort" title="${t("Escolhe a ordenação da lista", "Choose list ordering", "Elegir orden de la lista")}">
                      <option value="default" title="${t("Mantém ordem original da coleta", "Keep original collection order", "Mantener orden original de recolección")}">${t("Ordem original", "Original order", "Orden original")}</option>
                      <option value="username-asc" title="${t("Ordena @usuário de A para Z", "Sort @username A to Z", "Ordenar @usuario de A a Z")}">${t("Usuário A-Z", "Username A-Z", "Usuario A-Z")}</option>
                      <option value="username-desc" title="${t("Ordena @usuário de Z para A", "Sort @username Z to A", "Ordenar @usuario de Z a A")}">${t("Usuário Z-A", "Username Z-A", "Usuario Z-A")}</option>
                      <option value="name-asc" title="${t("Ordena nome de exibição de A para Z", "Sort display name A to Z", "Ordenar nombre de A a Z")}">${t("Nome A-Z", "Name A-Z", "Nombre A-Z")}</option>
                      <option value="name-desc" title="${t("Ordena nome de exibição de Z para A", "Sort display name Z to A", "Ordenar nombre de Z a A")}">${t("Nome Z-A", "Name Z-A", "Nombre Z-A")}</option>
                      <option value="followers-desc" title="${t("Mais seguidores primeiro", "Most followers first", "Más seguidores primero")}">${t("Mais Seguidores", "Most Followers", "Más Seguidores")}</option>
                      <option value="followers-asc" title="${t("Menos seguidores primeiro", "Fewest followers first", "Menos seguidores primero")}">${t("Menos Seguidores", "Fewest Followers", "Menos Seguidores")}</option>
                    </select>
                    <select class="wfm-select" data-filter="tier" title="${t("Filtrar por porte de seguidores da conta", "Filter by account follower count tier", "Filtrar por tamaño de seguidores de la cuenta")}">
                      <option value="all" title="${t("Todas as faixas de seguidores", "All follower tiers", "Todos los rangos de seguidores")}">${t("Todos os Portes", "All Tiers", "Todos los Portes")}</option>
                      <option value="nano" title="${t("Até 1.000 seguidores", "Up to 1,000 followers", "Hasta 1.000 seguidores")}">${t("Até 1k (Pessoais)", "Up to 1k (Personal)", "Hasta 1k (Personales)")}</option>
                      <option value="micro" title="${t("1.000 a 10.000 seguidores", "1,000 to 10,000 followers", "1.000 a 10.000 seguidores")}">${t("1k a 10k (Micro)", "1k to 10k (Micro)", "1k a 10k (Micro)")}</option>
                      <option value="mid" title="${t("10.000 a 100.000 seguidores", "10,000 to 100,000 followers", "10.000 a 100.000 seguidores")}">${t("10k a 100k (Médios)", "10k to 100k (Mid)", "10k a 100k (Medianos)")}</option>
                      <option value="macro" title="${t("Mais de 100.000 seguidores", "100,000+ followers", "Más de 100.000 seguidores")}">${t("100k+ (Famosos)", "100k+ (Macro)", "100k+ (Famosos)")}</option>
                    </select>
                    <select class="wfm-select" data-setting="speed" title="${t("Controla ritmo das requisições para reduzir bloqueios", "Controls request pacing to reduce blocks", "Controla el ritmo de peticiones para reducir bloqueos")}">
                      <option value="slow" title="${t("Mais seguro, menor risco de bloqueio", "Safer, lower block risk", "Más seguro, menor riesgo de bloqueo")}">${t("Velocidade: Lento", "Speed: Slow", "Velocidad: Lento")}</option>
                      <option value="normal" title="${t("Equilíbrio entre tempo e segurança", "Balanced speed and safety", "Equilibrio entre tiempo y seguridad")}">${t("Velocidade: Normal", "Speed: Normal", "Velocidad: Normal")}</option>
                      <option value="fast" title="${t("Mais rápido, maior risco de travas", "Faster, higher block risk", "Más rápido, mayor riesgo de bloqueos")}">${t("Velocidade: Rápido", "Speed: Fast", "Velocidad: Rápido")}</option>
                      <option value="custom" title="${t("Ritmo e pausas personalizados", "Custom delays and pauses", "Ritmo y pausas personalizados")}">${t("Velocidade: Personalizado", "Speed: Custom", "Velocidad: Personalizado")}</option>
                    </select>
                    <label class="wfm-check" title="${t("Não remove ninguém de verdade: só testa e mostra como ficaria", "Removes nobody for real: only tests and shows how it would look", "No elimina a nadie de verdad: solo prueba y muestra cómo quedaría")}"><input type="checkbox" data-setting="dry-run" /> ${t("Modo simulação", "Simulation mode", "Modo simulación")}</label>
                    <label class="wfm-check" title="${t("Quando ativo, trava todas as remoções: nada é removido", "When on, locks all removals: nothing is removed", "Cuando está activo, bloquea todas las eliminaciones: no se elimina nada")}"><input type="checkbox" data-setting="safe-mode" /> ${t("Modo seguro", "Safe mode", "Modo seguro")}</label>
                    <label class="wfm-check" title="${t("Não deixa de seguir contas verificadas", "Do not unfollow verified accounts", "No dejar de seguir cuentas verificadas")}"><input type="checkbox" data-setting="block-verified" /> ${t("Não remover verificados", "Never remove verified", "No eliminar verificados")}</label>
                    <label class="wfm-check" title="${t("Não deixa de seguir contas privadas", "Do not unfollow private accounts", "No dejar de seguir cuentas privadas")}"><input type="checkbox" data-setting="block-private" /> ${t("Não remover privados", "Never remove private", "No eliminar privados")}</label>
                    <label class="wfm-check" title="${t("Não deixa de seguir perfis que possuem nota", "Do not unfollow profiles with note", "No deixar de seguir perfiles con nota")}"><input type="checkbox" data-setting="block-with-note" /> ${t("Não remover quem tem nota", "Never remove noted profiles", "No eliminar perfiles con nota")}</label>
                  </div>
                </div>
              </details>
              <div class="wfm-view-switch">
                <button class="wfm-btn wfm-btn-chip" type="button" data-view-filter="nonfollowers" title="${t("Mostra apenas quem você segue e não segue de volta", "Show only people you follow who don't follow back", "Mostrar solo a quienes sigues y no te siguen de vuelta")}">${t("Não te seguem", "Don't follow back", "No te siguen")}</button>
                <button class="wfm-btn wfm-btn-chip" type="button" data-view-filter="followers_back" title="${t("Mostra perfis que também seguem você", "Show profiles that follow you back", "Mostrar perfiles que también te siguen")}">${t("Te seguem", "Follow you", "Te siguen")}</button>
                <button class="wfm-btn wfm-btn-chip" type="button" data-view-filter="lost" title="${t("Mostra perfis que deixaram de te seguir desde a última varredura", "Show profiles that unfollowed you since last scan", "Mostrar perfiles que dejaron de seguirte desde el último escaneo")}">${t("Perdidos", "Lost", "Perdidos")} <span class="wfm-chip-count" data-lost-count>0</span></button>
                <button class="wfm-btn wfm-btn-chip" type="button" data-view-filter="protected" title="${t("Mostra apenas perfis protegidos", "Show only protected profiles", "Mostrar solo perfiles protegidos")}">${t("Protegidos", "Protected", "Protegidos")}</button>
                <button class="wfm-btn wfm-btn-chip" type="button" data-view-filter="with_note" title="${t("Mostra apenas perfis com nota", "Show only profiles with notes", "Mostrar solo perfiles con notas")}">${t("Com nota", "With note", "Con nota")}</button>
                <button class="wfm-btn wfm-btn-chip" type="button" data-view-filter="all" title="${t("Mostra todos os perfis carregados", "Show all loaded profiles", "Mostrar todos los perfiles carregados")}">${t("Todos", "All", "Todos")}</button>
              </div>
              <label class="wfm-check" title="${t("Filtra apenas contas verificadas", "Filter verified accounts only", "Filtrar solo cuentas verificadas")}"><input type="checkbox" data-filter="verified" /> ${t("Verificados", "Verified", "Verificados")}</label>
              <label class="wfm-check" title="${t("Filtra apenas contas privadas", "Filter private accounts only", "Filtrar solo cuentas privadas")}"><input type="checkbox" data-filter="private" /> ${t("Privados", "Private", "Privados")}</label>
              <label class="wfm-check" title="${t("Filtra perfis sem foto personalizada", "Filter profiles with default avatar", "Filtrar perfiles sin foto personalizada")}"><input type="checkbox" data-filter="no-pic" /> ${t("Sem foto", "No pic", "Sin foto")}</label>
            </div>

            <div class="wfm-toolbar-row wfm-toolbar-stats">
              <div class="wfm-inline-stats">
                <div class="wfm-inline-stat" title="${t("Total de perfis que sua conta segue", "Total profiles your account follows", "Total de perfiles que tu cuenta sigue")}"><span>${t("Seguindo", "Following", "Siguiendo")}</span><strong data-stat="following">-</strong></div>
                <div class="wfm-inline-stat" title="${t("Quantidade de perfis que não seguem você de volta", "Profiles that don't follow you back", "Cantidad de perfiles que no te siguen de vuelta")}"><span>${t("Não seguidores", "Non Followers", "No seguidores")}</span><strong data-stat="nonFollowers">0</strong></div>
                <div class="wfm-inline-stat" title="${t("Quantidade após aplicar filtros atuais", "Amount after applying current filters", "Cantidad tras aplicar filtros actuales")}"><span>${t("Visíveis", "Visible", "Visibles")}</span><strong data-stat="visible">0</strong></div>
                <div class="wfm-inline-stat" title="${t("Perfis atualmente marcados", "Currently selected profiles", "Perfiles actualmente seleccionados")}"><span>${t("Selecionados", "Selected", "Seleccionados")}</span><strong data-stat="selected">0</strong></div>
                <div class="wfm-inline-stat" title="${t("Novos não seguidores em comparação com a última varredura", "New non-followers since last scan", "Nuevos no seguidores respecto al último escaneo")}"><span>${t("Novos", "New", "Nuevos")}</span><strong data-stat="newNonFollowers">0</strong></div>
              </div>
            </div>
          </section>

          <section class="wfm-status">
            <div class="wfm-status-top">
              <div class="wfm-status-line" data-status="text" role="status" aria-live="polite">${t("Pronto para carregar.", "Ready to load.", "Listo para cargar.")}</div>
              <div class="wfm-risk-panel">
                <span class="wfm-risk-pill is-low" data-risk-level title="${t("Chance estimada de o Instagram bloquear a conta pelo ritmo de remoções", "Estimated chance of Instagram blocking the account at this removal pace", "Probabilidad estimada de que Instagram bloquee la cuenta a este ritmo de eliminaciones")}" data-tooltip-type="warn">${t("Risco: Baixo", "Risk: Low", "Riesgo: Bajo")}</span>
                <span class="wfm-risk-count" data-risk-minute title="${t("Uso atual no limite por minuto", "Current usage against minute limit", "Uso actual respecto al límite por minuto")}" data-tooltip-type="warn">0/5 min</span>
                <span class="wfm-risk-count" data-risk-hour title="${t("Uso atual no limite por hora", "Current usage against hour limit", "Uso actual respecto al límite por hora")}" data-tooltip-type="warn">0/60 ${t("hora", "hour", "hora")}</span>
                <span class="wfm-risk-count" data-cooldown-counter hidden>Pausa: 00:00</span>
              </div>
            </div>
            <div class="wfm-risk-track" title="${t("Barra de aproximação de risco", "Risk approximation bar", "Barra de aproximación de riesgo")}"><div class="wfm-risk-fill" data-risk-bar></div></div>
            <div class="wfm-progress" title="${t("Progresso da leitura da lista", "List loading progress", "Progreso de lectura de la lista")}"><div class="wfm-progress-bar" data-status="progress"></div></div>
          </section>

          <section class="wfm-list" data-list></section>
        </div>
        <div class="wfm-float-tip" data-float-tip hidden></div>
      </div>
    `;
  }

  function getUIRefs(overlay) {
    const refs = {
      overlay,
      modal: overlay.querySelector(".wfm-modal"),
      panel: overlay.querySelector(".wfm-panel"),
      close: overlay.querySelector(".wfm-close"),
      quick: overlay.querySelector(".wfm-quick"),
      list: overlay.querySelector("[data-list]"),
      statusText: overlay.querySelector("[data-status='text']"),
      progressBar: overlay.querySelector("[data-status='progress']"),
      riskLevel: overlay.querySelector("[data-risk-level]"),
      riskMinute: overlay.querySelector("[data-risk-minute]"),
      riskHour: overlay.querySelector("[data-risk-hour]"),
      cooldownCounter: overlay.querySelector("[data-cooldown-counter]"),
      riskBar: overlay.querySelector("[data-risk-bar]"),
      floatTip: overlay.querySelector("[data-float-tip]"),
      search: overlay.querySelector("[data-filter='search']"),
      sort: overlay.querySelector("[data-filter='sort']"),
      tier: overlay.querySelector("[data-filter='tier']"),
      themeToggleBtn: overlay.querySelector("[data-action='toggle-theme']"),
      viewFilterButtons: Array.from(overlay.querySelectorAll("[data-view-filter]")),
      lostCount: overlay.querySelector("[data-lost-count]"),
      filterVerified: overlay.querySelector("[data-filter='verified']"),
      filterPrivate: overlay.querySelector("[data-filter='private']"),
      filterNoPic: overlay.querySelector("[data-filter='no-pic']"),
      dryRun: overlay.querySelector("[data-setting='dry-run']"),
      safeMode: overlay.querySelector("[data-setting='safe-mode']"),
      speed: overlay.querySelector("[data-setting='speed']"),
      blockVerified: overlay.querySelector("[data-setting='block-verified']"),
      blockPrivate: overlay.querySelector("[data-setting='block-private']"),
      blockWithNote: overlay.querySelector("[data-setting='block-with-note']"),
      language: overlay.querySelector("[data-setting='language']"),
      statFollowing: overlay.querySelector("[data-stat='following']"),
      statNonFollowers: overlay.querySelector("[data-stat='nonFollowers']"),
      statVisible: overlay.querySelector("[data-stat='visible']"),
      statSelected: overlay.querySelector("[data-stat='selected']"),
      statNewNonFollowers: overlay.querySelector("[data-stat='newNonFollowers']"),
    };

    if (refs.statFollowing) {
      refs.statFollowing.textContent = state.viewerId ? "..." : t("Sem login", "Signed out", "Sin sesión");
    }

    return refs;
  }

  function buildUI() {
    const overlay = document.createElement("div");
    overlay.id = "wfm-overlay";
    overlay.innerHTML = getModalHTML();
    document.body.prepend(overlay);
    applyThemeToDOM(overlay);
    return getUIRefs(overlay);
  }

  function rebuildUI() {
    const overlay = document.getElementById("wfm-overlay");
    if (!overlay) {
      return;
    }

    const currentSearch = ui && ui.search ? ui.search.value : "";
    const currentSort = ui && ui.sort ? ui.sort.value : "default";
    const currentTier = ui && ui.tier ? ui.tier.value : "all";
    const currentScroll = ui && ui.list ? ui.list.scrollTop : 0;

    overlay.innerHTML = getModalHTML();
    ui = getUIRefs(overlay);

    ui.search.value = currentSearch;
    ui.sort.value = currentSort;
    if (ui.tier) ui.tier.value = currentTier;

    applyThemeToDOM(overlay);
    syncControlsFromState();
    hydrateCustomTooltips(overlay);
    renderList({ resetScroll: false });
    if (ui.list) {
      ui.list.scrollTop = currentScroll;
    }
    updateStats();
    updateActionButtons();
    updateRiskIndicator();
  }

  function syncControlsFromState() {
    ui.dryRun.checked = state.settings.dryRun;
    ui.safeMode.checked = state.settings.safeMode;
    ui.speed.value = state.settings.speed;
    ui.blockVerified.checked = state.settings.blacklistVerified;
    ui.blockPrivate.checked = state.settings.blacklistPrivate;
    ui.blockWithNote.checked = state.settings.blacklistWithNote;
    if (ui.filterNoPic) {
      ui.filterNoPic.checked = state.settings.filterNoPic;
    }
    if (ui.filterVerified) {
      ui.filterVerified.checked = state.settings.filterVerified;
    }
    if (ui.filterPrivate) {
      ui.filterPrivate.checked = state.settings.filterPrivate;
    }
    if (ui.tier) {
      ui.tier.value = state.settings.filterTier || "all";
    }
    if (ui.language) {
      ui.language.value = state.settings.language;
    }
    if (ui.lostCount) {
      ui.lostCount.textContent = String(state.lostFollowers.length);
    }
    syncViewFilterButtons();
  }

  function syncViewFilterButtons() {
    ui.viewFilterButtons.forEach((btn) => {
      const value = btn.getAttribute("data-view-filter");
      const active = value === state.settings.viewFilter;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  function wireEvents(refs) {
    refs.overlay.addEventListener(
      "error",
      (event) => {
        const img = event.target;
        if (img && img.tagName === "IMG" && img.closest(".wfm-row-profile")) {
          const fallback = document.createElement("span");
          fallback.className = "wfm-avatar-fallback";
          fallback.textContent = img.dataset.initial || "?";
          img.replaceWith(fallback);
        }
      },
      true
    );
    refs.overlay.addEventListener("click", (event) => {
      hideFloatTooltip();

      if (event.target === refs.overlay || event.target === refs.modal) {
        cleanup();
        return;
      }

      if (event.target.closest(".wfm-close")) {
        cleanup();
        return;
      }

      const actionBtn = event.target.closest("button[data-action]");
      if (actionBtn) {
        const quick = actionBtn.closest(".wfm-quick");
        if (quick) {
          quick.open = false;
        }
        handleAction(actionBtn.getAttribute("data-action"));
        return;
      }

      const viewFilterBtn = event.target.closest("button[data-view-filter]");
      if (viewFilterBtn) {
        const value = viewFilterBtn.getAttribute("data-view-filter");
        if (value && value !== state.settings.viewFilter) {
          state.settings.viewFilter = value;
          persistState();
          syncViewFilterButtons();
          renderList({ resetScroll: true });
        }
        return;
      }

      const unfollowBtn = event.target.closest("button[data-unfollow]");
      if (unfollowBtn) {
        handleSingleUnfollow(unfollowBtn);
        return;
      }

      const protectBtn = event.target.closest("button[data-protect]");
      if (protectBtn) {
        toggleProtected(protectBtn.getAttribute("data-protect"));
        return;
      }

      const selectCheckbox = event.target.closest("input[data-select-id]");
      if (selectCheckbox) {
        const clickedId = selectCheckbox.getAttribute("data-select-id");
        if (event.shiftKey && state.lastCheckedUserId && state.lastCheckedUserId !== clickedId) {
          const visible = getFilteredUsers();
          const startIdx = visible.findIndex((u) => u.id === state.lastCheckedUserId);
          const endIdx = visible.findIndex((u) => u.id === clickedId);
          if (startIdx !== -1 && endIdx !== -1) {
            const [from, to] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
            const shouldSelect = selectCheckbox.checked;
            for (let idx = from; idx <= to; idx += 1) {
              const targetUser = visible[idx];
              if (!targetUser) continue;
              if (shouldSelect) {
                const check = evaluateUnfollowEligibility(targetUser, {
                  includeSafeMode: false,
                  includeCooldown: false,
                  includeAlreadyRemoved: true,
                });
                if (check.ok) state.selected.add(targetUser.id);
              } else {
                state.selected.delete(targetUser.id);
              }
            }
            renderList({ resetScroll: false });
          }
        }
        state.lastCheckedUserId = clickedId;
        return;
      }

      const noteBtn = event.target.closest("button[data-note]");
      if (noteBtn) {
        editNote(noteBtn.getAttribute("data-note"));
      }
    });

    refs.overlay.addEventListener("change", (event) => {
      const checkbox = event.target.closest("input[data-select-id]");
      if (checkbox) {
        const id = checkbox.getAttribute("data-select-id");
        if (checkbox.checked) {
          state.selected.add(id);
        } else {
          state.selected.delete(id);
        }
        updateSelectionStat();
        updateActionButtons();
      }

      const filter = event.target.getAttribute("data-filter");
      if (["sort", "tier", "verified", "private", "no-pic"].includes(filter)) {
        if (filter === "no-pic") {
          state.settings.filterNoPic = ui.filterNoPic.checked;
          persistState();
        }
        if (filter === "verified") {
          state.settings.filterVerified = ui.filterVerified.checked;
          persistState();
        }
        if (filter === "private") {
          state.settings.filterPrivate = ui.filterPrivate.checked;
          persistState();
        }
        if (filter === "tier" && ui.tier) {
          state.settings.filterTier = ui.tier.value;
          persistState();
        }
        renderList({ resetScroll: true });
      }

      const setting = event.target.getAttribute("data-setting");
      if (setting === "dry-run") {
        state.settings.dryRun = ui.dryRun.checked;
        if (!state.settings.dryRun) {
          state.simulated.clear();
        }
        persistState();
        renderList();
        updateActionButtons();
        setStatus(state.settings.dryRun ? t("Modo simulação ativado.", "Simulation mode enabled.", "Modo simulación activado.") : t("Modo simulação desativado.", "Simulation mode disabled.", "Modo simulación desactivado."), "ok");
      }

      if (setting === "safe-mode") {
        state.settings.safeMode = ui.safeMode.checked;
        persistState();
        renderList();
        updateActionButtons();
        setStatus(state.settings.safeMode ? t("Modo seguro ativado.", "Safe mode enabled.", "Modo seguro activado.") : t("Modo seguro desativado.", "Safe mode disabled.", "Modo seguro desactivado."), "ok");
      }

      if (setting === "speed") {
        state.settings.speed = ui.speed.value;
        persistState();
        setStatus(`${t("Velocidade ajustada para", "Speed set to", "Velocidad ajustada a")} ${SPEED_PROFILES[state.settings.speed].label}.`, "ok");
      }

      if (setting === "block-verified") {
        state.settings.blacklistVerified = ui.blockVerified.checked;
        persistState();
        renderList();
        setStatus(
          state.settings.blacklistVerified
            ? t("Proteção ativada: contas verificadas não serão removidas.", "Protection on: verified accounts will not be removed.", "Protección activada: las cuentas verificadas no se eliminarán.")
            : t("Proteção de verificados desativada.", "Verified protection off.", "Protección de verificados desactivada."),
          "ok"
        );
      }

      if (setting === "block-private") {
        state.settings.blacklistPrivate = ui.blockPrivate.checked;
        persistState();
        renderList();
        setStatus(
          state.settings.blacklistPrivate
            ? t("Proteção ativada: contas privadas não serão removidas.", "Protection on: private accounts will not be removed.", "Protección activada: las cuentas privadas no se eliminarán.")
            : t("Proteção de privados desativada.", "Private protection off.", "Protección de privados desactivada."),
          "ok"
        );
      }

      if (setting === "block-with-note") {
        state.settings.blacklistWithNote = ui.blockWithNote.checked;
        persistState();
        renderList();
        setStatus(
          state.settings.blacklistWithNote
            ? t("Proteção ativada: perfis com nota não serão removidos.", "Protection on: profiles with a note will not be removed.", "Protección activada: los perfiles con nota no se eliminarán.")
            : t("Proteção de perfis com nota desativada.", "Noted-profile protection off.", "Protección de perfiles con nota desactivada."),
          "ok"
        );
      }

      if (setting === "language") {
        const nextLang = event.target.value;
        if (["pt", "en", "es"].includes(nextLang) && nextLang !== state.settings.language) {
          state.settings.language = nextLang;
          persistState();
          rebuildUI();
          const langNames = { pt: "Português", en: "English", es: "Español" };
          setStatus(t(`Idioma alterado para ${langNames[nextLang]}.`, `Language changed to ${langNames[nextLang]}.`, `Idioma cambiado a ${langNames[nextLang]}.`), "ok");
        }
      }
    });

    refs.overlay.addEventListener("input", (event) => {
      if (event.target && event.target.matches("[data-filter='search']")) {
        renderList({ resetScroll: true });
      }
    });

    refs.overlay.addEventListener("mouseover", (event) => {
      const tipTarget = event.target.closest("[data-tooltip]");
      if (tipTarget && ui && ui.floatTip && !ui.floatTip.contains(event.target)) {
        showFloatTooltip(tipTarget, event);
      }

      const unfollowBtn = event.target.closest("button[data-unfollow]");
      if (!unfollowBtn || unfollowBtn.classList.contains("is-success") || unfollowBtn.disabled) {
        return;
      }
      unfollowBtn.textContent = unfollowBtn.getAttribute("data-hover-label") || getUnfollowLabelHover();
    });

    refs.overlay.addEventListener("mousemove", (event) => {
      if (ui.floatTip && !ui.floatTip.hidden) {
        placeFloatTooltip(event.clientX, event.clientY, true);
      }
    });

    refs.overlay.addEventListener("mouseout", (event) => {
      const tipTarget = event.target.closest("[data-tooltip]");
      if (tipTarget) {
        const next = event.relatedTarget;
        if (!next || !tipTarget.contains(next)) {
          hideFloatTooltip();
        }
      }

      const unfollowBtn = event.target.closest("button[data-unfollow]");
      if (!unfollowBtn || unfollowBtn.classList.contains("is-success") || unfollowBtn.disabled) {
        return;
      }
      unfollowBtn.textContent = unfollowBtn.getAttribute("data-base-label") || getUnfollowLabelDefault();
    });

    refs.overlay.addEventListener("focusin", (event) => {
      const tipTarget = event.target.closest("[data-tooltip]");
      if (tipTarget) {
        showFloatTooltip(tipTarget);
      }
    });

    refs.overlay.addEventListener("focusout", (event) => {
      const tipTarget = event.target.closest("[data-tooltip]");
      if (tipTarget) {
        hideFloatTooltip();
      }
    });

    refs.overlay.addEventListener(
      "scroll",
      (event) => {
        if (event.target && (event.target.matches("[data-list]") || event.target.closest("[data-list]"))) {
          scheduleVirtualRender();
          hydrateVisibleProfileStats();
        }
      },
      { passive: true, capture: true }
    );

    if (refs.quick) {
      refs.quick.addEventListener("toggle", () => {
        updateQuickMenuPosition();
      });
    }

    document.addEventListener("keydown", handleShortcuts);
  }

  function updateQuickMenuPosition() {
    if (!ui.quick) {
      return;
    }

    ui.quick.classList.remove("align-left", "align-center", "align-right");

    if (!ui.quick.open) {
      ui.quick.classList.add("align-left");
      return;
    }

    const menu = ui.quick.querySelector(".wfm-quick-menu");
    const host = ui.quick.getBoundingClientRect();
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 1200;
    const viewportMargin = 14;
    const modalEl = document.querySelector("#wfm-overlay .wfm-modal") || ui.overlay;
    const panelRect = modalEl
      ? modalEl.getBoundingClientRect()
      : { left: viewportMargin, right: viewportWidth - viewportMargin };

    const boundsLeft = Math.max(viewportMargin, panelRect.left + 8);
    const boundsRight = Math.min(viewportWidth - viewportMargin, panelRect.right - 8);
    const targetWidth = 520;

    // Como o botão Ações Rápidas fica do lado esquerdo, ancorar à esquerda (align-left)
    // permite que o menu se expanda naturalmente para o meio/direita do modal sem ser cortado à esquerda!
    if (host.left + targetWidth <= boundsRight || (host.left - boundsLeft) < (boundsRight - host.right)) {
      ui.quick.classList.add("align-left");
      const availableWidth = Math.max(260, Math.floor(boundsRight - host.left));
      if (menu) {
        menu.style.setProperty("--wfm-quick-max-width", `${availableWidth}px`);
      }
    } else {
      ui.quick.classList.add("align-right");
      const availableWidth = Math.max(260, Math.floor(host.right - boundsLeft));
      if (menu) {
        menu.style.setProperty("--wfm-quick-max-width", `${availableWidth}px`);
      }
    }
  }

  function handleShortcuts(event) {
    if (!ui.overlay.isConnected) {
      document.removeEventListener("keydown", handleShortcuts);
      return;
    }

    const tag = event.target && event.target.tagName ? event.target.tagName.toLowerCase() : "";
    const typing = tag === "input" || tag === "textarea" || tag === "select";

    if (event.key === "/") {
      event.preventDefault();
      ui.search.focus();
      return;
    }

    if (typing) {
      return;
    }

    const key = event.key.toLowerCase();
    if (key === "r" && !state.loading) {
      handleAction("refresh");
    }
    if (key === "p" && state.loading) {
      handleAction("stop");
    }
    if (key === "a") {
      handleAction("select-visible");
    }
    if (key === "c") {
      handleAction("clear-selection");
    }
  }

  function setStatus(message, type) {
    ui.statusText.textContent = message;
    ui.statusText.classList.remove("is-error", "is-ok");

    if (type === "error") {
      ui.statusText.classList.add("is-error");
    }

    if (type === "ok") {
      ui.statusText.classList.add("is-ok");
    }
  }

  function hydrateCustomTooltips(root) {
    const scope = root || ui.overlay;
    if (!scope) {
      return;
    }

    const candidates = [];
    if (scope.nodeType === 1 && scope.hasAttribute && scope.hasAttribute("title")) {
      candidates.push(scope);
    }

    scope.querySelectorAll("[title]").forEach((el) => candidates.push(el));

    candidates.forEach((el) => {
      const tip = el.getAttribute("title");
      if (!tip) {
        return;
      }
      el.setAttribute("data-tooltip", tip);
      if (!el.getAttribute("aria-label")) {
        el.setAttribute("aria-label", tip);
      }
      el.removeAttribute("title");
    });
  }

  function showFloatTooltip(target, mouseEvent) {
    if (!ui.floatTip || !target) {
      return;
    }

    const text = target.getAttribute("data-tooltip");
    if (!text) {
      return;
    }

    const type = target.getAttribute("data-tooltip-type") || "info";
    ui.floatTip.textContent = text;
    ui.floatTip.classList.remove("is-info", "is-warn", "is-danger");
    ui.floatTip.classList.add(type === "danger" ? "is-danger" : type === "warn" ? "is-warn" : "is-info");
    ui.floatTip.hidden = false;

    if (mouseEvent && Number.isFinite(mouseEvent.clientX) && Number.isFinite(mouseEvent.clientY)) {
      placeFloatTooltip(mouseEvent.clientX, mouseEvent.clientY, true);
      return;
    }

    const rect = target.getBoundingClientRect();
    placeFloatTooltip(rect.left + rect.width / 2, rect.top, false);
  }

  function hideFloatTooltip() {
    if (!ui.floatTip) {
      return;
    }
    ui.floatTip.hidden = true;
  }

  function placeFloatTooltip(clientX, clientY, fromPointer) {
    if (!ui.floatTip || ui.floatTip.hidden) {
      return;
    }

    const margin = 10;
    const gap = 10;
    const rect = ui.floatTip.getBoundingClientRect();
    const viewportW = window.innerWidth || document.documentElement.clientWidth || 1280;
    const viewportH = window.innerHeight || document.documentElement.clientHeight || 720;

    let x = fromPointer ? clientX + 12 : clientX;
    let y = fromPointer ? clientY - rect.height - 14 : clientY - rect.height - gap;

    if (y < margin) {
      y = fromPointer ? clientY + 18 : clientY + gap;
    }

    if (x + rect.width > viewportW - margin) {
      x = viewportW - rect.width - margin;
    }
    if (x < margin) {
      x = margin;
    }

    if (y + rect.height > viewportH - margin) {
      y = viewportH - rect.height - margin;
    }
    if (y < margin) {
      y = margin;
    }

    ui.floatTip.style.left = `${Math.round(x)}px`;
    ui.floatTip.style.top = `${Math.round(y)}px`;
  }

  function setProgress(ratio) {
    const clamped = Math.max(0, Math.min(1, Number(ratio) || 0));
    ui.progressBar.style.width = `${Math.round(clamped * 100)}%`;
  }

  function getUnfollowUsage() {
    const now = Date.now();
    const recentHour = state.limits.unfollowTimestamps.filter((ts) => now - ts < 3_600_000);
    state.limits.unfollowTimestamps = recentHour;
    const recentMinute = recentHour.filter((ts) => now - ts < 60_000);
    return {
      minuteCount: recentMinute.length,
      hourCount: recentHour.length,
    };
  }

  function getRiskState() {
    const usage = getUnfollowUsage();
    const minuteRatio = usage.minuteCount / 5;
    const hourRatio = usage.hourCount / 60;
    const ratio = Math.max(minuteRatio, hourRatio);

    if (ratio >= 0.8) {
      return { level: "high", label: t("Alto", "High", "Alto"), ratio, ...usage };
    }
    if (ratio >= 0.5) {
      return { level: "medium", label: t("Médio", "Medium", "Medio"), ratio, ...usage };
    }
    return { level: "low", label: t("Baixo", "Low", "Bajo"), ratio, ...usage };
  }

  function updateRiskIndicator() {
    const risk = getRiskState();
    if (!ui.riskLevel || !ui.riskMinute || !ui.riskHour || !ui.riskBar) {
      return risk;
    }

    ui.riskLevel.textContent = `${t("Risco", "Risk", "Riesgo")}: ${risk.label}`;
    ui.riskLevel.classList.remove("is-low", "is-medium", "is-high");
    ui.riskLevel.classList.add(
      risk.level === "high" ? "is-high" : risk.level === "medium" ? "is-medium" : "is-low"
    );
    ui.riskMinute.textContent = `${risk.minuteCount}/5 min`;
    ui.riskHour.textContent = `${risk.hourCount}/60 ${t("hora", "hour", "hora")}`;
    ui.riskBar.style.width = `${Math.round(Math.max(0, Math.min(1, risk.ratio)) * 100)}%`;
    const tipType = risk.level === "high" ? "danger" : "warn";
    ui.riskLevel.setAttribute("data-tooltip", t(`Nível ${risk.label}. Quanto mais alto, maior chance de bloqueio.`, `Level ${risk.label}. Higher means greater block chance.`, `Nivel ${risk.label}. Cuanto más alto, mayor riesgo de bloqueo.`));
    ui.riskMinute.setAttribute("data-tooltip", t(`Unfollows no último minuto: ${risk.minuteCount} de 5.`, `Unfollows in the last minute: ${risk.minuteCount} of 5.`, `Unfollows en el último minuto: ${risk.minuteCount} de 5.`));
    ui.riskHour.setAttribute("data-tooltip", t(`Unfollows na última hora: ${risk.hourCount} de 60.`, `Unfollows in the last hour: ${risk.hourCount} of 60.`, `Unfollows en la última hora: ${risk.hourCount} de 60.`));
    ui.riskLevel.setAttribute("data-tooltip-type", tipType);
    ui.riskMinute.setAttribute("data-tooltip-type", tipType);
    ui.riskHour.setAttribute("data-tooltip-type", tipType);

    return risk;
  }

  function maybeShowPreventiveWarning() {
    if (state.loading || getCooldownRemainingMs() > 0) {
      return;
    }

    const now = Date.now();
    if (now - state.risk.lastNoticeAt < 20_000) {
      return;
    }

    const risk = updateRiskIndicator();
    if (risk.level === "high") {
      state.risk.lastNoticeAt = now;
      setStatus(t(`Risco alto de bloqueio: ${risk.minuteCount}/5 no último minuto e ${risk.hourCount}/60 na última hora. Espere o contador baixar ou use a velocidade Lenta antes de continuar.`, `High block risk: ${risk.minuteCount}/5 in the last minute and ${risk.hourCount}/60 in the last hour. Wait for the counter to drop or switch to Slow speed before continuing.`, `Riesgo alto de bloqueo: ${risk.minuteCount}/5 en el último minuto y ${risk.hourCount}/60 en la última hora. Espere a que baje el contador o use la velocidad Lenta antes de continuar.`), "error");
      return;
    }

    if (risk.level === "medium" && risk.minuteCount >= 3) {
      state.risk.lastNoticeAt = now;
      setStatus(t(`Risco médio de bloqueio: ${risk.minuteCount}/5 no último minuto. Diminua o ritmo para não travar a conta.`, `Medium block risk: ${risk.minuteCount}/5 in the last minute. Slow down to avoid an account block.`, `Riesgo medio de bloqueo: ${risk.minuteCount}/5 en el último minuto. Reduzca el ritmo para no bloquear la cuenta.`), "error");
    }
  }

  function computeStats() {
    state.stats.totalNonFollowers = state.users.filter((u) => !u.followsViewer).length;
    state.stats.selected = state.selected.size;
  }


  function reconcileLostFollowers(lostFollowers, currentFollowerIdSet) {
    return (Array.isArray(lostFollowers) ? lostFollowers : []).filter(
      (u) => u && u.id && !currentFollowerIdSet.has(String(u.id))
    );
  }

  function buildLostViewUsers(users, lostFollowers) {
    const byId = new Map((users || []).map((u) => [String(u.id), u]));
    return (lostFollowers || []).map((lost) => {
      const current = byId.get(String(lost.id));
      if (current) return { ...current, lostAt: lost.lostAt };
      return {
        id: String(lost.id),
        username: lost.username || "",
        fullName: lost.fullName || "",
        profilePic: lost.profilePic || "",
        isVerified: false,
        isPrivate: false,
        followsViewer: false,
        lostAt: lost.lostAt,
        historyOnly: true,
      };
    });
  }

  function getFilteredUsers() {
    const searchTerm = (ui && ui.search ? ui.search.value : "").trim().toLowerCase();
    const onlyVerified = Boolean(ui && ui.filterVerified && ui.filterVerified.checked);
    const onlyPrivate = Boolean(ui && ui.filterPrivate && ui.filterPrivate.checked);
    const onlyNoPic = Boolean(ui && ui.filterNoPic && ui.filterNoPic.checked);
    const sort = (ui && ui.sort ? ui.sort.value : "default");
    const tier = (ui && ui.tier ? ui.tier.value : state.settings.filterTier || "all");

    const sourceUsers =
      state.settings.viewFilter === "lost"
        ? buildLostViewUsers(state.users, state.lostFollowers)
        : state.users;
    let result = filterUsersByFlags(sourceUsers, { verified: onlyVerified, private: onlyPrivate, noPic: onlyNoPic }).filter((user) => {
      if (state.settings.viewFilter === "nonfollowers" && user.followsViewer) {
        return false;
      }
      if (state.settings.viewFilter === "followers_back" && !user.followsViewer) {
        return false;
      }
      if (state.settings.viewFilter === "lost" && !state.lostFollowerIds.has(user.id)) {
        return false;
      }
      if (state.settings.viewFilter === "protected" && !state.protectedIds.has(user.id)) {
        return false;
      }
      if (state.settings.viewFilter === "with_note" && !String(state.notes[user.id] || "").trim()) {
        return false;
      }
      if (tier !== "all") {
        const stats = state.profileStatsCache[user.username];
        const fCount = stats && typeof stats.followers === "number" ? stats.followers : -1;
        if (fCount >= 0) {
          if (tier === "nano" && fCount > 1000) return false;
          if (tier === "micro" && (fCount <= 1000 || fCount > 10000)) return false;
          if (tier === "mid" && (fCount <= 10000 || fCount > 100000)) return false;
          if (tier === "macro" && fCount <= 100000) return false;
        }
      }
      if (!searchTerm) {
        return true;
      }
      const noteText = String(state.notes[user.id] || "").toLowerCase();
      return (
        user.username.toLowerCase().includes(searchTerm) ||
        user.fullName.toLowerCase().includes(searchTerm) ||
        noteText.includes(searchTerm)
      );
    });

    if (sort === "username-asc") {
      result = [...result].sort((a, b) => a.username.localeCompare(b.username));
    } else if (sort === "username-desc") {
      result = [...result].sort((a, b) => b.username.localeCompare(a.username));
    } else if (sort === "name-asc") {
      result = [...result].sort((a, b) => a.fullName.localeCompare(b.fullName));
    } else if (sort === "name-desc") {
      result = [...result].sort((a, b) => b.fullName.localeCompare(a.fullName));
    } else if (sort === "followers-desc") {
      result = [...result].sort((a, b) => {
        const fa = (state.profileStatsCache[a.username] && state.profileStatsCache[a.username].followers) || -1;
        const fb = (state.profileStatsCache[b.username] && state.profileStatsCache[b.username].followers) || -1;
        return fb - fa;
      });
    } else if (sort === "followers-asc") {
      result = [...result].sort((a, b) => {
        const fa = (state.profileStatsCache[a.username] && state.profileStatsCache[a.username].followers) || 999999999;
        const fb = (state.profileStatsCache[b.username] && state.profileStatsCache[b.username].followers) || 999999999;
        return fa - fb;
      });
    }

    return result;
  }


  function emptyState(title, text) {
    return `<div class="wfm-empty"><div class="wfm-empty-title">${title}</div><div class="wfm-empty-text">${text}</div></div>`;
  }

  function getEmptyStateHTML() {
    if (!state.viewerId) {
      return emptyState(
        t("Entre na sua conta do Instagram", "Sign in to your Instagram account", "Inicia sesión en tu cuenta de Instagram"),
        t("Não consegui identificar seu login nesta aba. Abra instagram.com, entre na sua conta e clique no ícone da extensão de novo.", "I could not find your login in this tab. Open instagram.com, sign in and click the extension icon again.", "No pude identificar tu sesión en esta pestaña. Abre instagram.com, inicia sesión y haz clic en el icono de la extensión de nuevo.")
      );
    }
    if (!state.users.length) {
      if (state.loading) {
        return emptyState(
          t("Analisando quem você segue...", "Checking who you follow...", "Analizando a quién sigues..."),
          t("Estou lendo sua lista e conferindo quem segue você de volta. Em contas grandes isso pode levar alguns minutos, pode deixar esta aba aberta.", "I am reading your list and checking who follows you back. On large accounts this can take a few minutes, keep this tab open.", "Estoy leyendo tu lista y comprobando quién te sigue de vuelta. En cuentas grandes puede tardar unos minutos, deja esta pestaña abierta.")
        );
      }
      return emptyState(
        t("Pronto para analisar", "Ready to check", "Listo para analizar"),
        t("Clique em Recarregar para ver quem não segue você de volta. Nada é removido sem você confirmar.", "Click Reload to see who does not follow you back. Nothing is removed without your confirmation.", "Haz clic en Recargar para ver quién no te sigue de vuelta. Nada se elimina sin tu confirmación.")
      );
    }
    const searchActive = Boolean(ui && ui.search && ui.search.value.trim());
    const filterActive = Boolean(
      (ui && ui.filterVerified && ui.filterVerified.checked) ||
      (ui && ui.filterPrivate && ui.filterPrivate.checked) ||
      (ui && ui.filterNoPic && ui.filterNoPic.checked) ||
      (ui && ui.tier && ui.tier.value && ui.tier.value !== "all")
    );
    if (searchActive || filterActive) {
      return emptyState(
        t("Nenhum perfil com essa busca ou filtro", "No profile matches this search or filter", "Ningún perfil con esa búsqueda o filtro"),
        t("Limpe a busca ou desligue um filtro para ver a lista de novo. Nada foi apagado.", "Clear the search or turn a filter off to see the list again. Nothing was deleted.", "Borra la búsqueda o desactiva un filtro para ver la lista de nuevo. No se borró nada.")
      );
    }
    if (state.settings.viewFilter === "lost") {
      return emptyState(
        t("Ninguém deixou de seguir você", "Nobody unfollowed you", "Nadie dejó de seguirte"),
        t("Desde a última análise, nenhum seguidor sumiu. Ative o aviso de seguidor perdido para ser avisado quando isso acontecer.", "Since the last check, no follower disappeared. Turn on lost follower alerts to be notified when it happens.", "Desde el último análisis, ningún seguidor desapareció. Activa el aviso de seguidor perdido para enterarte cuando pase.")
      );
    }
    if (state.settings.viewFilter === "protected") {
      return emptyState(
        t("Nenhum perfil protegido ainda", "No protected profile yet", "Ningún perfil protegido aún"),
        t("Toque em Proteger em quem você nunca quer remover, como amigos e clientes. Perfil protegido nunca entra na remoção em lote.", "Tap Protect on people you never want to remove, like friends and clients. Protected profiles never enter bulk removal.", "Toca Proteger en quien nunca quieres eliminar, como amigos y clientes. Un perfil protegido nunca entra en la eliminación en lote.")
      );
    }
    if (state.settings.viewFilter === "with_note") {
      return emptyState(
        t("Nenhum perfil com nota ainda", "No profile with a note yet", "Ningún perfil con nota aún"),
        t("Use Adicionar nota para lembrar quem é cada pessoa, por exemplo cliente, amigo ou não remover.", "Use Add note to remember who each person is, for example client, friend or do not remove.", "Usa Añadir nota para recordar quién es cada persona, por ejemplo cliente, amigo o no eliminar.")
      );
    }
    if (state.settings.viewFilter === "followers_back") {
      return emptyState(
        t("Ninguém segue você de volta nesta lista", "Nobody in this list follows you back", "Nadie de esta lista te sigue de vuelta"),
        t("Confira na aba Não te seguem para ver todos os perfis e decidir com calma quem fica.", "Check the Does not follow back tab to see every profile and calmly decide who stays.", "Mira la pestaña No te siguen para ver todos los perfiles y decidir con calma quién se queda.")
      );
    }
    return emptyState(
      t("Boa notícia: todos seguem você de volta", "Good news: everyone follows you back", "Buena noticia: todos te siguen de vuelta"),
      t("Quem você segue também segue você. Nada para limpar por aqui.", "Everyone you follow also follows you. Nothing to clean up here.", "Todos los que sigues también te siguen. Nada que limpiar por aquí.")
    );
  }

  function showOnboardingIfNeeded() {
    if (state.settings.onboardingDone || !state.viewerId || !ui || !ui.overlay) {
      return;
    }
    if (ui.overlay.querySelector(".wfm-onboarding-backdrop")) {
      return;
    }
    const backdrop = document.createElement("div");
    backdrop.className = "wfm-onboarding-backdrop";
    backdrop.innerHTML = `
      <div class="wfm-onboarding" role="dialog" aria-modal="true">
        <div class="wfm-onboarding-title">${t("Bem-vindo ao Who Follows Me?", "Welcome to Who Follows Me?", "Bienvenido a Who Follows Me?")}</div>
        <p class="wfm-onboarding-sub">${t("Em menos de um minuto você entende o painel. Nada é removido sem você confirmar.", "In under a minute you will understand the panel. Nothing is removed without your confirmation.", "En menos de un minuto entiendes el panel. Nada se elimina sin tu confirmación.")}</p>
        <ol class="wfm-onboarding-steps">
          <li><strong>${t("Analise", "Check", "Analiza")}</strong><span>${t("A extensão lê quem você segue e mostra quem não segue você de volta.", "The extension reads who you follow and shows who does not follow you back.", "La extensión lee a quién sigues y muestra quién no te sigue de vuelta.")}</span></li>
          <li><strong>${t("Proteja quem importa", "Protect who matters", "Protege a quien importa")}</strong><span>${t("Marque amigos e clientes como protegidos. Eles nunca entram na remoção em lote.", "Mark friends and clients as protected. They never enter bulk removal.", "Marca amigos y clientes como protegidos. Nunca entran en la eliminación en lote.")}</span></li>
          <li><strong>${t("Remova com calma", "Remove calmly", "Elimina con calma")}</strong><span>${t("Use o lote seguro de 15 ou teste antes no modo simulação. O ritmo é lento de propósito para não travar sua conta.", "Use the safe batch of 15 or test first in simulation mode. The pace is slow on purpose so your account is not blocked.", "Usa el lote seguro de 15 o prueba antes en modo simulación. El ritmo es lento a propósito para no bloquear tu cuenta.")}</span></li>
        </ol>
        <div class="wfm-onboarding-actions">
          <button type="button" class="wfm-btn" data-onboarding-later>${t("Ver depois", "Later", "Ver después")}</button>
          <button type="button" class="wfm-btn wfm-btn-primary" data-onboarding-start>${t("Entendi, começar", "Got it, start", "Entendido, empezar")}</button>
        </div>
      </div>`;
    backdrop.querySelector("[data-onboarding-start]").addEventListener("click", () => {
      state.settings.onboardingDone = true;
      persistState();
      backdrop.remove();
    });
    backdrop.querySelector("[data-onboarding-later]").addEventListener("click", () => {
      backdrop.remove();
    });
    ui.overlay.appendChild(backdrop);
  }



  function showResumeBannerIfNeeded() {
    if (!state.resumeData || !state.resumeData.users.length || state.loading) {
      return;
    }
    if (!ui || !ui.overlay || ui.overlay.querySelector(".wfm-resume-banner")) {
      return;
    }
    const count = state.resumeData.users.length;
    const card = document.createElement("div");
    card.className = "wfm-rating-prompt wfm-resume-banner";
    card.setAttribute("role", "dialog");
    card.innerHTML = `
      <div class="wfm-rating-text">
        <strong>${t("Análise interrompida", "Check interrupted", "Análisis interrumpido")}</strong>
        <span>${t(`A última análise parou com ${count} perfis lidos. Retomar continua de onde parou, sem reler tudo.`, `The last check stopped with ${count} profiles read. Resuming continues where it stopped, without reading everything again.`, `El último análisis se detuvo con ${count} perfiles leídos. Retomar continúa donde se detuvo, sin leer todo de nuevo.`)}</span>
      </div>
      <div class="wfm-rating-actions">
        <button type="button" class="wfm-btn" data-resume-fresh>${t("Começar do zero", "Start over", "Empezar de cero")}</button>
        <button type="button" class="wfm-btn wfm-btn-primary" data-resume-go>${t("Retomar análise", "Resume check", "Retomar análisis")}</button>
      </div>`;
    card.querySelector("[data-resume-fresh]").addEventListener("click", () => {
      state.resumeData = null;
      persistState();
      card.remove();
      loadData();
    });
    card.querySelector("[data-resume-go]").addEventListener("click", () => {
      card.remove();
      loadData({ resume: true });
    });
    ui.overlay.appendChild(card);
  }

  function showRatingPromptIfNeeded() {
    if (state.settings.ratingPromptDone || !state.settings.onboardingDone) {
      return;
    }
    if (!ui || !ui.overlay || ui.overlay.querySelector(".wfm-rating-prompt")) {
      return;
    }
    const card = document.createElement("div");
    card.className = "wfm-rating-prompt";
    card.setAttribute("role", "dialog");
    card.innerHTML = `
      <div class="wfm-rating-text">
        <strong>${t("A análise ajudou você?", "Did this check help you?", "¿Te ayudó el análisis?")}</strong>
        <span>${t("Uma avaliação na Chrome Web Store ajuda outras pessoas a encontrar a extensão. Leva menos de um minuto e não muda nada no seu uso.", "A rating on the Chrome Web Store helps other people find the extension. It takes under a minute and changes nothing in your use.", "Una valoración en la Chrome Web Store ayuda a otras personas a encontrar la extensión. Tarda menos de un minuto y no cambia nada en tu uso.")}</span>
      </div>
      <div class="wfm-rating-actions">
        <button type="button" class="wfm-btn" data-rating-dismiss>${t("Agora não", "Not now", "Ahora no")}</button>
        <button type="button" class="wfm-btn wfm-btn-primary" data-rating-open>${t("Avaliar na loja", "Rate on the store", "Valorar en la tienda")}</button>
      </div>`;
    const finish = () => {
      state.settings.ratingPromptDone = true;
      persistState();
      card.remove();
    };
    card.querySelector("[data-rating-dismiss]").addEventListener("click", finish);
    card.querySelector("[data-rating-open]").addEventListener("click", () => {
      window.open("https://chromewebstore.google.com/detail/ecfokafaabljgocaeheiejiffmdhbgll/reviews", "_blank", "noopener,noreferrer");
      finish();
    });
    ui.overlay.appendChild(card);
  }

  function renderList(options = {}) {
    const { resetScroll = false } = options;
    const users = getFilteredUsers();
    state.stats.visible = users.length;
    state.stats.selected = state.selected.size;
    state.view.filteredUsers = users;
    state.view.lastRangeKey = "";
    state.view.virtualEnabled = users.length > 1200;

    if (!state.users.length || !users.length) {
      ui.list.innerHTML = getEmptyStateHTML();
      updateStats();
      updateActionButtons();
      return;
    }

    if (!state.view.virtualEnabled) {
      renderFullRows(users);
      if (resetScroll) {
        ui.list.scrollTop = 0;
      }
      hydrateVisibleProfileStats();
      updateStats();
      updateActionButtons();
      return;
    }

    ensureVirtualListScaffold();

    if (resetScroll) {
      ui.list.scrollTop = 0;
    }

    renderVirtualRows(true);
    hydrateVisibleProfileStats();
    updateStats();
    updateActionButtons();
  }

  function ensureVirtualListScaffold() {
    if (ui.list.querySelector("[data-list-items]")) {
      return;
    }

    ui.list.innerHTML = `
      <div class="wfm-vpad" data-top-pad></div>
      <div data-list-items></div>
      <div class="wfm-vpad" data-bottom-pad></div>
    `;
  }

  function renderFullRows(users) {
    const rows = users.map((user) => renderUserRow(user)).join("");
    ui.list.innerHTML = rows;
    hydrateCustomTooltips(ui.list);
  }

  function renderVirtualRows(force = false) {
    const total = state.view.filteredUsers.length;
    const rowHeight = Math.max(54, state.view.rowHeight);
    const scrollTop = ui.list.scrollTop;
    const viewportHeight = ui.list.clientHeight || 420;

    const startIndex = Math.max(0, Math.floor(scrollTop / rowHeight) - state.view.overscan);
    const visibleCount = Math.ceil(viewportHeight / rowHeight) + state.view.overscan * 2;
    const endIndex = Math.min(total, startIndex + visibleCount);

    const rangeKey = `${startIndex}-${endIndex}-${total}`;
    if (!force && rangeKey === state.view.lastRangeKey) {
      return;
    }
    state.view.lastRangeKey = rangeKey;

    const topPad = startIndex * rowHeight;
    const bottomPad = Math.max(0, (total - endIndex) * rowHeight);

    const topPadEl = ui.list.querySelector("[data-top-pad]");
    const bottomPadEl = ui.list.querySelector("[data-bottom-pad]");
    const listItems = ui.list.querySelector("[data-list-items]");

    if (!topPadEl || !bottomPadEl || !listItems) {
      return;
    }

    topPadEl.style.height = `${topPad}px`;
    bottomPadEl.style.height = `${bottomPad}px`;

    const visibleUsers = state.view.filteredUsers.slice(startIndex, endIndex);
    const rows = visibleUsers.map((user) => renderUserRow(user)).join("");
    listItems.innerHTML = rows;
    hydrateCustomTooltips(listItems);
    hydrateVisibleProfileStats();

    // Recalibra altura real para reduzir drift em listas muito longas.
    const firstRow = listItems.querySelector(".wfm-row");
    if (firstRow) {
      const measured = Math.round(firstRow.getBoundingClientRect().height);
      if (measured > 40 && Math.abs(measured - state.view.rowHeight) > 4) {
        state.view.rowHeight = measured;
        state.view.lastRangeKey = "";
        scheduleVirtualRender();
      }
    }
  }

  function formatRelativeTime(ts) {
    if (!ts || !Number(ts)) return "";
    const diff = Date.now() - Number(ts);
    if (diff < 60000) return t("agora há pouco", "just now", "hace un momento");
    const mins = Math.floor(diff / 60000);
    if (mins < 60) return t(`há ${mins}m`, `${mins}m ago`, `hace ${mins}m`);
    const hours = Math.floor(mins / 60);
    if (hours < 24) return t(`há ${hours}h`, `${hours}h ago`, `hace ${hours}h`);
    const days = Math.floor(hours / 24);
    if (days < 30) return t(`há ${days}d`, `${days}d ago`, `hace ${days}d`);
    const date = new Date(ts);
    return `${date.getDate().toString().padStart(2, "0")}/${(date.getMonth() + 1).toString().padStart(2, "0")}`;
  }

  function renderUserRow(user) {
    const checked = state.selected.has(user.id) ? "checked" : "";
    const wasUnfollowed = state.unfollowed.has(user.id);
    const wasSimulated = state.simulated.has(user.id);
    const isProtected = state.protectedIds.has(user.id);
    const note = state.notes[user.id] || "";
    const dryRunMode = state.settings.dryRun;
    const eligibility = evaluateUnfollowEligibility(user, {
      includeSafeMode: !dryRunMode,
      includeCooldown: !dryRunMode,
      includeAlreadyRemoved: true,
    });
    const canUnfollow = eligibility.ok;
    const baseLabel = dryRunMode ? getUnfollowLabelDryDefault() : getUnfollowLabelDefault();
    const hoverLabel = dryRunMode ? getUnfollowLabelDryHover() : getUnfollowLabelHover();
    const buttonText = wasUnfollowed ? getUnfollowLabelRemoved() : wasSimulated ? getUnfollowLabelSimulated() : baseLabel;
    const extraClass = wasUnfollowed || wasSimulated ? " is-success" : "";
    const disabled = wasUnfollowed || wasSimulated || !canUnfollow ? "disabled" : "";
    const unfollowTipType = canUnfollow ? "danger" : "warn";
    const unavailableReason = eligibility.ok ? "" : mapSkipReasonToLabel(eligibility.reason);
    const metaText = getUserMetaText(user.username);
    const tipActionText = canUnfollow
      ? (dryRunMode
          ? t("Clique para testar sem remover de verdade", "Click to test without really removing", "Clic para probar sin eliminar de verdad")
          : t("Clique para deixar de seguir este perfil", "Click to unfollow this profile", "Clic para dejar de seguir a este perfil"))
      : `${t("Remoção indisponível", "Unfollow unavailable", "Dejar de seguir no disponible")}: ${escapeHTML(unavailableReason)}`;

    const lostTimeStr = user.lostAt ? ` (${formatRelativeTime(user.lostAt)})` : "";

    return `
      <article class="wfm-row" data-id="${escapeHTML(user.id)}">
        <label class="wfm-row-select">
          ${user.historyOnly ? "" : `<input type="checkbox" data-select-id="${escapeHTML(user.id)}" ${checked} />`}
        </label>

        <a href="https://www.instagram.com/${encodeURIComponent(user.username)}/" target="_blank" rel="noopener noreferrer" class="wfm-row-profile">
          <img src="${escapeHTML(safeProfilePicUrl(user.profilePic))}" alt="" data-initial="${escapeHTML((user.username || "?").charAt(0).toUpperCase())}" loading="lazy" />
          <span>
            <strong>@${escapeHTML(user.username)}</strong>
            <small>${escapeHTML(user.fullName || t("Sem nome", "No name", "Sin nombre"))}</small>
            ${metaText ? `<small class="wfm-meta" data-meta-username="${escapeHTML(user.username)}">${escapeHTML(metaText)}</small>` : ""}
          </span>
        </a>

        <div class="wfm-row-tags">
          ${user.followsViewer ? `<span class="wfm-tag wfm-tag-positive" title="${t("Este perfil segue você de volta", "This profile follows you back", "Este perfil te sigue de vuelta")}">${t("Segue você", "Follows you", "Te sigue")}</span>` : `<span class="wfm-tag wfm-tag-warn" title="${t("Este perfil não segue você de volta", "This profile does not follow you back", "Este perfil no te sigue de vuelta")}">${t("Não segue", "Doesn't follow", "No sigue")}</span>`}
          ${state.lostFollowerIds.has(user.id) ? `<span class="wfm-tag wfm-tag-lost" title="${t("Este perfil deixou de seguir você", "This profile unfollowed you", "Este perfil dejó de seguirte")}">${t("Deixou de seguir", "Unfollowed", "Dejó de seguir")}${escapeHTML(lostTimeStr)}</span>` : ""}
          ${user.historyOnly ? `<span class="wfm-tag" title="${t("Este perfil está só no histórico: você já não segue ele", "This profile is only in your history: you no longer follow them", "Este perfil está solo en tu historial: ya no lo sigues")}">${t("Você já não segue", "You no longer follow them", "Ya no lo sigues")}</span>` : ""}
          ${user.isVerified ? `<span class="wfm-tag" title="${t("Conta verificada pelo Instagram", "Instagram verified account", "Cuenta verificada por Instagram")}">${t("Verificado", "Verified", "Verificado")}</span>` : ""}
          ${user.isPrivate ? `<span class="wfm-tag" title="${t("Conta privada", "Private account", "Cuenta privada")}">${t("Privado", "Private", "Privado")}</span>` : ""}
          ${isProtected ? `<span class="wfm-tag wfm-tag-protect" title="${t("Perfil protegido: ele nunca entra na remoção em lote", "Protected profile: never included in bulk removal", "Perfil protegido: nunca entra en la eliminación en lote")}">${t("Protegido", "Protected", "Protegido")}</span>` : ""}
          ${note ? `<span class="wfm-tag wfm-tag-note">${t("Com nota", "With note", "Con nota")}</span>` : ""}
        </div>

        <div class="wfm-row-actions">
          <button class="wfm-btn wfm-btn-mini" data-protect="${escapeHTML(user.id)}" type="button" title="${isProtected ? t("Remove proteção deste perfil", "Remove this profile protection", "Quitar protección de este perfil") : t("Protege este perfil para ele nunca ser removido", "Protect this profile so it is never removed", "Protege este perfil para que nunca se elimine")}">${isProtected ? t("Desproteger", "Unprotect", "Desproteger") : t("Proteger", "Protect", "Proteger")}</button>
          <button class="wfm-btn wfm-btn-mini" data-note="${escapeHTML(user.id)}" type="button" title="${t("Adiciona ou edita uma nota para este perfil", "Add or edit a note for this profile", "Añadir o editar una nota para este perfil")}">${note ? t("Editar nota", "Edit note", "Editar nota") : t("Adicionar nota", "Add note", "Añadir nota")}</button>
          ${user.historyOnly ? "" : `<button
            class="wfm-btn wfm-btn-soft wfm-btn-alert${extraClass}"
            data-unfollow="${escapeHTML(user.id)}"
            data-base-label="${escapeHTML(baseLabel)}"
            data-hover-label="${escapeHTML(hoverLabel)}"
            type="button"
            title="${tipActionText}"
            data-tooltip-type="${unfollowTipType}"
            ${disabled}
          >
            ${buttonText}
          </button>`}
        </div>
        ${note ? `<div class="wfm-row-note">${escapeHTML(note)}</div>` : ""}
      </article>
    `;
  }

  function scheduleVirtualRender() {
    if (!state.view.virtualEnabled) {
      return;
    }

    if (state.view.rafId) {
      return;
    }

    state.view.rafId = window.requestAnimationFrame(() => {
      state.view.rafId = 0;
      renderVirtualRows();
    });
  }

  function rebuildUserIndex() {
    const index = {};
    state.users.forEach((user) => {
      index[user.id] = user;
    });
    state.userIndex = index;
  }

  function formatCount(value) {
    if (!Number.isFinite(value)) {
      return "...";
    }
    return Number(value).toLocaleString(getLocale());
  }

  function getUserMetaText(username) {
    const cached = state.profileStatsCache[username];
    const following = cached && Number.isFinite(cached.following) ? cached.following : null;
    const followers = cached && Number.isFinite(cached.followers) ? cached.followers : null;
    if (following === null && followers === null) {
      return "";
    }
    return `${t("Seguindo", "Following", "Siguiendo")}: ${formatCount(following)} | ${t("Seguidores", "Followers", "Seguidores")}: ${formatCount(followers)}`;
  }

  function applyProfileStatsToDOM(username) {
    const text = getUserMetaText(username);
    const selector = `[data-meta-username="${cssEscape(username)}"]`;
    ui.list.querySelectorAll(selector).forEach((el) => {
      el.textContent = text;
    });
  }

  async function fetchProfileStats(username) {
    if (state.profileStatsDisabled || !username || state.profileStatsCache[username] || state.profileStatsPending.has(username)) {
      return;
    }

    state.profileStatsPending.add(username);

    try {
      const headers = {
        ...state.headersGraphQL,
        "X-Ig-App-Id": state.headersGraphQL["X-Ig-App-Id"] || IG_WEB_APP_ID_FALLBACK,
        "X-Requested-With": "XMLHttpRequest",
      };
      const csrf = getCookieValue("csrftoken");
      if (csrf && !headers["X-Csrftoken"]) {
        headers["X-Csrftoken"] = csrf;
      }

      const response = await fetch(
        `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`,
        {
          headers,
          credentials: "include",
          mode: "cors",
        }
      );

      if (!response.ok) {
        if (response.status === 404 || response.status === 401) {
          state.profileStatsConsecutiveErrors += 1;
          if (state.profileStatsConsecutiveErrors >= 3) {
            state.profileStatsDisabled = true;
          }
        }
        throw new Error(`HTTP ${response.status}`);
      }

      state.profileStatsConsecutiveErrors = 0;

      const json = await response.json();
      const user =
        (json && json.data && json.data.user) ||
        (json && json.user) ||
        null;

      state.profileStatsCache[username] = {
        following:
          user && user.edge_follow && Number.isFinite(user.edge_follow.count)
            ? user.edge_follow.count
            : null,
        followers:
          user && user.edge_followed_by && Number.isFinite(user.edge_followed_by.count)
            ? user.edge_followed_by.count
            : null,
        fetchedAt: Date.now(),
      };
    } catch (_) {
      state.profileStatsCache[username] = {
        following: null,
        followers: null,
        fetchedAt: Date.now(),
      };
    } finally {
      state.profileStatsPending.delete(username);
      applyProfileStatsToDOM(username);
    }
  }

  function hydrateVisibleProfileStats() {
    if (!state.settings.autoLoadProfileStats) {
      return;
    }
    const now = Date.now();
    if (now - state.lastProfileStatFetchAt < 650 || state.profileStatsPending.size >= 1) {
      return;
    }

    const rows = ui.list.querySelectorAll(".wfm-row[data-id]");
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const id = row.getAttribute("data-id");
      const user = id ? state.userIndex[id] : null;
      if (!user || state.profileStatsCache[user.username] || state.profileStatsPending.has(user.username)) {
        continue;
      }

      state.lastProfileStatFetchAt = now;
      fetchProfileStats(user.username);
      break;
    }
  }

  function estimateRowHeight() {
    return window.matchMedia("(max-width: 920px)").matches ? 152 : 92;
  }

  function updateStats() {
    computeStats();
    ui.statFollowing.textContent = Number.isFinite(state.totalFollowing) ? String(state.totalFollowing) : "-";
    ui.statNonFollowers.textContent = String(state.stats.totalNonFollowers);
    ui.statVisible.textContent = String(state.stats.visible);
    ui.statSelected.textContent = String(state.stats.selected);
    ui.statNewNonFollowers.textContent = String(state.stats.newNonFollowers);
    updateRiskIndicator();
  }

  function updateSelectionStat() {
    state.stats.selected = state.selected.size;
    ui.statSelected.textContent = String(state.stats.selected);
  }

  function updateActionButtons() {
    const buttons = Array.from(ui.overlay.querySelectorAll("button[data-action]"));
    const hasUsers = state.users.length > 0;
    const hasVisible = state.stats.visible > 0;
    const hasSelection = state.selected.size > 0;
    const hasSelectionEligible = countSelectedEligibleUsers() > 0;
    const hasFailed = state.failedQueue.size > 0;
    const cooldownActive = getCooldownRemainingMs() > 0;

    buttons.forEach((btn) => {
      const action = btn.getAttribute("data-action");

      if (action === "stop") {
        btn.disabled = !state.loading;
      }

      if (action === "refresh") {
        btn.disabled = state.loading;
      }

      if (["export-csv", "export-txt", "export-xlsx", "export-json", "copy-usernames"].includes(action)) {
        btn.disabled = !hasUsers;
      }

      if (["select-visible", "select-safe-batch"].includes(action)) {
        btn.disabled = !hasVisible;
      }

      if (action === "retry-failed") {
        btn.disabled = state.settings.safeMode || hasFailed === false || state.loading;
      }

      if (action === "copy-selected") {
        btn.disabled = !hasSelection;
      }

      if (action === "clear-selection") {
        btn.disabled = !hasSelection;
      }

      if (["bulk-protect", "bulk-unprotect"].includes(action)) {
        btn.disabled = !hasSelection;
      }

      if (action === "open-insights") {
        btn.disabled = !hasUsers;
      }

      if (action === "unfollow-selected") {
        btn.disabled = !hasSelectionEligible;
      }

      if (action === "unfollow-selected" && (state.settings.safeMode || cooldownActive) && !state.settings.dryRun) {
        btn.disabled = true;
      }
    });
  }

  function countSelectedEligibleUsers() {
    let count = 0;
    state.selected.forEach((id) => {
      const user = state.userIndex[id];
      const check = evaluateUnfollowEligibility(user, {
        includeSafeMode: false,
        includeCooldown: false,
        includeAlreadyRemoved: true,
      });
      if (check.ok) {
        count += 1;
      }
    });
    return count;
  }

  function createEmptySessionStats() {
    return {
      startedAt: Date.now(),
      attempted: 0,
      success: 0,
      simulated: 0,
      failed: 0,
      feedbackErrors: 0,
      skipped: {
        safeMode: 0,
        cooldown: 0,
        protected: 0,
        followsBack: 0,
        verified: 0,
        private: 0,
        withNote: 0,
        alreadyRemoved: 0,
        unknown: 0,
      },
      lastError: "",
      lastActionAt: 0,
    };
  }

  function resetSessionStats() {
    state.session = createEmptySessionStats();
  }

  function mapSkipReasonToLabel(reason) {
    if (reason === "safe-mode") return t("Modo seguro", "Safe mode", "Modo seguro");
    if (reason === "cooldown") return t("Pausa de segurança ativa", "Safety pause active", "Pausa de seguridad activa");
    if (reason === "protected") return t("Protegido", "Protected", "Protegido");
    if (reason === "follows-back") return t("Te segue", "Follows you", "Te sigue");
    if (reason === "blacklist-verified") return t("Verificado", "Verified", "Verificado");
    if (reason === "blacklist-private") return t("Privado", "Private", "Privado");
    if (reason === "blacklist-with-note") return t("Com nota", "With note", "Con nota");
    if (reason === "already-removed") return t("Já removido", "Already removed", "Ya eliminado");
    if (reason === "history-only") return t("Você já não segue", "You no longer follow them", "Ya no lo sigues");
    return t("Outro", "Other", "Otro");
  }

  function mapSkipReasonToMessage(reason) {
    if (reason === "file-mode") return t("Modo arquivo: esta análise não remove ninguém. Para remover, clique em Recarregar e use a conta aberta.", "File mode: this check removes nobody. To remove, click Reload and use the signed-in account.", "Modo archivo: este análisis no elimina a nadie. Para eliminar, haz clic en Recargar y usa la cuenta abierta.");
    if (reason === "safe-mode") return t("Modo seguro ativo: nenhuma remoção será feita.", "Safe mode on: nothing will be removed.", "Modo seguro activo: no se eliminará nada.");
    if (reason === "cooldown") return t(`Limite de segurança: aguarde ${formatCooldown(getCooldownRemainingMs())} para novo unfollow.`, `Safety limit: wait ${formatCooldown(getCooldownRemainingMs())} for the next unfollow.`, `Límite de seguridad: espere ${formatCooldown(getCooldownRemainingMs())} para el siguiente unfollow.`);
    if (reason === "protected") return t("Perfil protegido: ele não será removido.", "Protected profile: it will not be removed.", "Perfil protegido: no se eliminará.");
    if (reason === "follows-back") return t("Este perfil segue você. Ação bloqueada para evitar remoção indevida.", "This profile follows you. Action blocked to prevent accidental removal.", "Este perfil te sigue. Acción bloqueada para evitar eliminación accidental.");
    if (reason === "blacklist-verified") return t("Regra ativa: contas verificadas não são removidas.", "Rule active: verified accounts are not removed.", "Regla activa: las cuentas verificadas no se eliminan.");
    if (reason === "blacklist-private") return t("Regra ativa: contas privadas não são removidas.", "Rule active: private accounts are not removed.", "Regla activa: las cuentas privadas no se eliminan.");
    if (reason === "blacklist-with-note") return t("Regra ativa: perfis com nota não são removidos.", "Rule active: profiles with notes are not removed.", "Regla activa: los perfiles con nota no se eliminan.");
    if (reason === "already-removed") return t("Este perfil já foi removido nesta sessão.", "This profile was already removed in this session.", "Este perfil ya fue eliminado en esta sesión.");
    if (reason === "history-only") return t("Você já não segue este perfil, então não há o que remover.", "You no longer follow this profile, so there is nothing to remove.", "Ya no sigues a este perfil, así que no hay nada que eliminar.");
    return t("Este perfil não pode ser removido agora.", "This profile cannot be removed right now.", "Este perfil no puede eliminarse ahora.");
  }

  function registerSessionSkip(reason) {
    const bucket = state.session.skipped;
    if (!bucket) {
      return;
    }

    if (reason === "safe-mode") bucket.safeMode += 1;
    else if (reason === "cooldown") bucket.cooldown += 1;
    else if (reason === "protected") bucket.protected += 1;
    else if (reason === "follows-back") bucket.followsBack += 1;
    else if (reason === "blacklist-verified") bucket.verified += 1;
    else if (reason === "blacklist-private") bucket.private += 1;
    else if (reason === "blacklist-with-note") bucket.withNote += 1;
    else if (reason === "already-removed") bucket.alreadyRemoved += 1;
    else bucket.unknown += 1;
  }

  function registerSessionFailure(error) {
    state.session.failed += 1;
    state.session.lastActionAt = Date.now();
    state.session.lastError = String(error);
    if (String(error).toLowerCase().includes("feedback_required")) {
      state.session.feedbackErrors += 1;
    }
  }

  function evaluateUnfollowEligibility(user, options = {}) {
    const includeSafeMode = options.includeSafeMode !== false;
    const includeCooldown = options.includeCooldown !== false;
    const includeAlreadyRemoved = options.includeAlreadyRemoved !== false;

    if (!user) {
      return { ok: false, reason: "unknown" };
    }
    if (user.historyOnly) {
      return { ok: false, reason: "history-only" };
    }
    if (state.dataSource === "file") {
      return { ok: false, reason: "file-mode" };
    }
    if (state.dataSource === "backup") {
      return { ok: false, reason: "backup-mode" };
    }
    if (includeAlreadyRemoved && state.unfollowed.has(user.id)) {
      return { ok: false, reason: "already-removed" };
    }
    if (user.followsViewer) {
      return { ok: false, reason: "follows-back" };
    }
    if (state.protectedIds.has(user.id)) {
      return { ok: false, reason: "protected" };
    }
    if (state.settings.blacklistVerified && user.isVerified) {
      return { ok: false, reason: "blacklist-verified" };
    }
    if (state.settings.blacklistPrivate && user.isPrivate) {
      return { ok: false, reason: "blacklist-private" };
    }
    if (state.settings.blacklistWithNote && String(state.notes[user.id] || "").trim()) {
      return { ok: false, reason: "blacklist-with-note" };
    }
    if (includeSafeMode && state.settings.safeMode) {
      return { ok: false, reason: "safe-mode" };
    }
    if (includeCooldown && getCooldownRemainingMs() > 0) {
      return { ok: false, reason: "cooldown" };
    }
    return { ok: true, reason: "" };
  }

  function formatSessionElapsed(ms) {
    const seconds = Math.max(0, Math.floor(ms / 1000));
    const hh = String(Math.floor(seconds / 3600)).padStart(2, "0");
    const mm = String(Math.floor((seconds % 3600) / 60)).padStart(2, "0");
    const ss = String(seconds % 60).padStart(2, "0");
    return `${hh}:${mm}:${ss}`;
  }

  async function showSessionReport() {
    const elapsed = formatSessionElapsed(Date.now() - state.session.startedAt);
    const skipLines = [
      `${t("Modo seguro", "Safe mode", "Modo seguro")}: ${state.session.skipped.safeMode}`,
      `Cooldown: ${state.session.skipped.cooldown}`,
      `${t("Protegido", "Protected", "Protegido")}: ${state.session.skipped.protected}`,
      `${t("Te segue", "Follows you", "Te sigue")}: ${state.session.skipped.followsBack}`,
      `${t("Verificado", "Verified", "Verificado")}: ${state.session.skipped.verified}`,
      `${t("Privado", "Private", "Privado")}: ${state.session.skipped.private}`,
      `${t("Com nota", "With note", "Con nota")}: ${state.session.skipped.withNote}`,
      `${t("Já removido", "Already removed", "Ya eliminado")}: ${state.session.skipped.alreadyRemoved}`,
      `${t("Outros", "Other", "Otros")}: ${state.session.skipped.unknown}`,
    ];

    const htmlContent = `
      <div style="text-align:left;font-size:13px;line-height:1.55">
        <div style="margin-bottom:3px"><strong>${t("Tempo da sessão", "Session time", "Tiempo de la sesión")}:</strong> ${escapeHTML(elapsed)}</div>
        <div style="margin-bottom:3px"><strong>${t("Tentativas", "Attempts", "Intentos")}:</strong> ${state.session.attempted}</div>
        <div style="margin-bottom:3px"><strong>${t("Removidos de verdade", "Actually removed", "Eliminados de verdad")}:</strong> ${state.session.success}</div>
        <div style="margin-bottom:3px"><strong>${t("Simulações", "Simulations", "Simulaciones")}:</strong> ${state.session.simulated}</div>
        <div style="margin-bottom:3px"><strong>${t("Falhas", "Failures", "Fallos")}:</strong> ${state.session.failed}</div>
        <div style="margin-bottom:3px"><strong>${t("Bloqueios do Instagram", "Instagram blocks", "Bloqueos de Instagram")}:</strong> ${state.session.feedbackErrors}</div>
        <div style="margin-top:10px;font-weight:700">${t("Não removidos por proteção", "Kept by protection rules", "No eliminados por protección")}:</div>
        <ul style="margin:4px 0 0 18px;padding:0">
          ${skipLines.map((line) => `<li style="margin-bottom:2px">${escapeHTML(line)}</li>`).join("")}
        </ul>
        ${state.session.lastError ? `<div style="margin-top:8px"><strong>${t("Último erro", "Last error", "Último error")}:</strong> ${escapeHTML(state.session.lastError)}</div>` : ""}
      </div>
    `;

    const swalApi = getSwalApi();
    if (swalApi) {
      await swalApi.fire({
        ...getSwalBaseOptions(),
        title: t("Relatório da sessão", "Session report", "Informe de sesión"),
        html: htmlContent,
        icon: "info",
        confirmButtonText: t("Fechar", "Close", "Cerrar"),
      });
      return;
    }

    await showFallbackDialog({
      title: t("Relatório da sessão", "Session report", "Informe de sesión"),
      html: htmlContent,
      confirmText: t("Fechar", "Close", "Cerrar"),
      showCancel: false,
    });
  }

  async function resetSessionReportWithConfirm() {
    const confirmed = await showConfirmDialog({
      title: t("Zerar relatório", "Clear report", "Borrar informe"),
      text: t("Deseja zerar todos os contadores da sessão atual?", "Do you want to reset all counters from the current session?", "¿Desea reiniciar todos los contadores de la sesión actual?"),
      icon: "warning",
      confirmText: t("Sim, resetar", "Yes, reset", "Sí, reiniciar"),
      cancelText: t("Cancelar", "Cancel", "Cancelar"),
    });

    if (!confirmed) {
      return;
    }

    resetSessionStats();
    setStatus(t("Relatório da sessão resetado.", "Session report reset.", "Informe de sesión reiniciado."), "ok");
  }

  function getCooldownInfo() {
    const now = Date.now();
    if (state.limits.feedbackBlockUntil > now) {
      return {
        ms: state.limits.feedbackBlockUntil - now,
        type: "feedback",
      };
    }

    const recentHour = state.limits.unfollowTimestamps.filter((ts) => now - ts < 3_600_000);
    state.limits.unfollowTimestamps = recentHour;

    const recentMinute = recentHour.filter((ts) => now - ts < 60_000);
    if (recentMinute.length >= 5) {
      const oldestMinuteTs = Math.min(...recentMinute);
      return {
        ms: Math.max(1_000, 60_000 - (now - oldestMinuteTs)),
        type: "minute",
      };
    }

    if (recentHour.length >= 60) {
      const oldestHourTs = Math.min(...recentHour);
      return {
        ms: Math.max(60_000, 3_600_000 - (now - oldestHourTs)),
        type: "hour",
      };
    }

    return { ms: 0, type: "" };
  }

  function getCooldownRemainingMs() {
    return getCooldownInfo().ms;
  }

  function formatCooldown(ms) {
    if (ms < 60_000) {
      const sec = Math.ceil(ms / 1000);
      return `${sec}s`;
    }
    const min = Math.ceil(ms / 60_000);
    return `${min} min`;
  }

  function formatCountdownClock(ms) {
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const hours = Math.floor(totalSec / 3600);
    const minutes = Math.floor((totalSec % 3600) / 60);
    const seconds = totalSec % 60;
    if (hours > 0) {
      return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
    }
    return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }

  function getCooldownTone(info) {
    if (!info || info.ms <= 0) {
      return "low";
    }

    if (info.type === "feedback") {
      if (info.ms > 10 * 60_000) {
        return "high";
      }
      if (info.ms > 3 * 60_000) {
        return "medium";
      }
      return "low";
    }

    if (info.ms > 30_000) {
      return "high";
    }
    if (info.ms > 12_000) {
      return "medium";
    }
    return "low";
  }

  function applyCooldownStatus(info) {
    if (info.type === "feedback") {
      setStatus(
        t(
          `O Instagram achou a atividade rápida demais e pausou as ações da conta. Aguarde ${formatCooldown(
            info.ms
          )} e evite novas ações por enquanto.`,
          `Instagram thought the activity was too fast and paused account actions. Wait ${formatCooldown(
            info.ms
          )} and avoid new actions for now.`,
          `Instagram consideró la actividad demasiado rápida y pausó las acciones de la cuenta. Espere ${formatCooldown(
            info.ms
          )} y evite nuevas acciones por ahora.`
        ),
        "error"
      );
      return;
    }
      setStatus(
        t(
          `Limite de segurança: aguarde ${formatCooldown(info.ms)} para novo unfollow.`,
          `Safety limit: wait ${formatCooldown(info.ms)} for the next unfollow.`,
          `Límite de seguridad: espere ${formatCooldown(info.ms)} para el siguiente unfollow.`
        ),
        "error"
      );
  }

  function updateCooldownTicker() {
    const info = getCooldownInfo();
    const active = info.ms > 0;

    if (active) {
      if (ui.cooldownCounter) {
        ui.cooldownCounter.hidden = false;
        ui.cooldownCounter.textContent = `${t("Pausa", "Pause", "Pausa")}: ${formatCountdownClock(info.ms)}`;
        ui.cooldownCounter.setAttribute(
          "data-tooltip",
          t(`Tempo restante de bloqueio: ${formatCooldown(info.ms)}.`, `Remaining block time: ${formatCooldown(info.ms)}.`, `Tiempo restante de bloqueo: ${formatCooldown(info.ms)}.`)
        );
        const tone = getCooldownTone(info);
        ui.cooldownCounter.classList.remove("is-cooldown-low", "is-cooldown-medium", "is-cooldown-high");
        ui.cooldownCounter.classList.add(
          tone === "high" ? "is-cooldown-high" : tone === "medium" ? "is-cooldown-medium" : "is-cooldown-low"
        );
        ui.cooldownCounter.setAttribute("data-tooltip-type", tone === "high" ? "danger" : "warn");
      }
      if (!state.loading) {
        applyCooldownStatus(info);
      }
      if (!state.cooldown.wasActive) {
        state.cooldown.wasActive = true;
        renderList();
        updateActionButtons();
      }
      return;
    }

    if (state.cooldown.wasActive) {
      state.cooldown.wasActive = false;
      renderList();
      updateActionButtons();
      setStatus(t("Limite liberado. Você pode continuar.", "Limit released. You can continue.", "Límite liberado. Puede continuar."), "ok");
    }

    if (ui.cooldownCounter) {
      ui.cooldownCounter.hidden = true;
      ui.cooldownCounter.classList.remove("is-cooldown-low", "is-cooldown-medium", "is-cooldown-high");
    }

    maybeShowPreventiveWarning();
  }

  function startCooldownWatcher() {
    if (state.cooldown.timerId) {
      updateCooldownTicker();
      return;
    }
    updateCooldownTicker();
    state.cooldown.timerId = window.setInterval(updateCooldownTicker, 1000);
  }

  function stopCooldownWatcher() {
    if (!state.cooldown.timerId) {
      return;
    }
    window.clearInterval(state.cooldown.timerId);
    state.cooldown.timerId = null;
    state.cooldown.wasActive = false;
  }

  function validateUnfollowLimits() {
    const info = getCooldownInfo();
    if (info.ms > 0) {
      applyCooldownStatus(info);
      updateCooldownTicker();
      return false;
    }

    return true;
  }

  function refreshUnfollowHeaders() {
    const csrf = getCookieValue("csrftoken");
    if (csrf) {
      state.headersUnfollow["X-Csrftoken"] = csrf;
    }

    const appId = state.headersGraphQL["X-Ig-App-Id"] || IG_WEB_APP_ID_FALLBACK;
    state.headersUnfollow["X-Ig-App-Id"] = appId;

    const claim = sessionStorage.getItem("www-claim-v2");
    if (claim) {
      state.headersUnfollow["X-Ig-Www-Claim"] = claim;
    } else {
      delete state.headersUnfollow["X-Ig-Www-Claim"];
    }
  }

  function getCookieValue(name) {
    const cookieName = `${name}=`;
    const parts = String(document.cookie || "").split(";");
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i].trim();
      if (part.startsWith(cookieName)) {
        return decodeURIComponent(part.slice(cookieName.length));
      }
    }
    return "";
  }

  function extractFromText(text, pattern) {
    const match = String(text || "").match(pattern);
    return match ? match[1] || match[0] : null;
  }

  function parseJsonSafe(raw) {
    try {
      return JSON.parse(raw);
    } catch (_) {
      return null;
    }
  }

  function getSwalApi() {
    const candidates = [
      window.Swal,
      window.SweetAlert2,
      window.Sweetalert2,
      globalThis.Swal,
      globalThis.SweetAlert2,
      globalThis.Sweetalert2,
      window.swal,
      globalThis.swal,
    ];
    for (let i = 0; i < candidates.length; i += 1) {
      const api = candidates[i];
      if (api && typeof api.fire === "function") {
        return api;
      }
    }
    return null;
  }

  function hasSwal() {
    return Boolean(getSwalApi());
  }

  function getSwalBaseOptions() {
    return {
      heightAuto: false,
      showClass: { popup: "swal2-noanimation", backdrop: "swal2-noanimation" },
      hideClass: { popup: "", backdrop: "" },
      didOpen: () => {
        const swalApi = getSwalApi();
        const container = swalApi && typeof swalApi.getContainer === "function"
          ? swalApi.getContainer()
          : null;
        if (container) {
          container.style.zIndex = "2147483647";
        }
      },
    };
  }

  function showFallbackDialog(options) {
    const opts = options || {};
    const titleText = String(opts.title || t("Who Follows Me?", "Who Follows Me?", "¿Quién me sigue?"));
    const bodyText = String(opts.text || "");
    const bodyHtml = String(opts.html || "");
    const confirmLabel = String(opts.confirmText || t("OK", "OK", "OK"));
    const cancelLabel = String(opts.cancelText || t("Cancelar", "Cancel", "Cancelar"));
    const showCancel = Boolean(opts.showCancel);
    const withInput = Boolean(opts.withInput);

    return new Promise((resolve) => {
      const host = document.getElementById("wfm-overlay") || document.body;
      const backdrop = document.createElement("div");
      backdrop.className = "wfm-inline-dialog-backdrop";

      const dialog = document.createElement("section");
      dialog.className = "wfm-inline-dialog";
      dialog.setAttribute("role", withInput ? "dialog" : "alertdialog");
      dialog.setAttribute("aria-modal", "true");

      const title = document.createElement("h3");
      title.className = "wfm-inline-dialog-title";
      title.textContent = titleText;
      dialog.appendChild(title);

      if (bodyHtml) {
        const body = document.createElement("div");
        body.className = "wfm-inline-dialog-text";
        body.innerHTML = bodyHtml;
        dialog.appendChild(body);
      } else if (bodyText) {
        const body = document.createElement("p");
        body.className = "wfm-inline-dialog-text";
        body.textContent = bodyText;
        dialog.appendChild(body);
      }

      let input = null;
      if (withInput) {
        input = document.createElement("input");
        input.type = "text";
        input.className = "wfm-inline-dialog-input";
        input.maxLength = Number(opts.inputMaxLength) > 0 ? Number(opts.inputMaxLength) : 140;
        input.value = String(opts.inputValue || "");
        if (opts.inputPlaceholder) {
          input.placeholder = String(opts.inputPlaceholder);
        }
        dialog.appendChild(input);
      }

      const actions = document.createElement("div");
      actions.className = "wfm-inline-dialog-actions";

      let settled = false;
      const closeDelayMs = 220;

      const finalize = (value) => {
        if (settled) {
          return;
        }
        settled = true;
        document.removeEventListener("keydown", onKeyDown, true);
        backdrop.classList.remove("is-open");
        backdrop.classList.add("is-closing");
        window.setTimeout(() => {
          backdrop.remove();
          resolve(value);
        }, closeDelayMs);
      };

      const confirmBtn = document.createElement("button");
      confirmBtn.type = "button";
      confirmBtn.className = "wfm-btn wfm-btn-primary";
      confirmBtn.textContent = confirmLabel;
      confirmBtn.addEventListener("click", () => {
        if (typeof opts.onConfirm === "function") {
          const res = opts.onConfirm(dialog);
          if (res !== false) {
            finalize(res !== undefined ? res : true);
          }
          return;
        }
        const value = withInput && input ? String(input.value || "") : true;
        finalize(value);
      });

      if (showCancel) {
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "wfm-btn";
        cancelBtn.textContent = cancelLabel;
        cancelBtn.addEventListener("click", () => {
          finalize(null);
        });
        actions.appendChild(cancelBtn);
      }

      actions.appendChild(confirmBtn);
      dialog.appendChild(actions);
      backdrop.appendChild(dialog);

      const onKeyDown = (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          finalize(null);
          return;
        }

        if (event.key === "Enter" && !event.target.closest("textarea")) {
          event.preventDefault();
          if (typeof opts.onConfirm === "function") {
            const res = opts.onConfirm(dialog);
            if (res !== false) {
              finalize(res !== undefined ? res : true);
            }
            return;
          }
          const value = withInput && input ? String(input.value || "") : true;
          finalize(value);
        }
      };

      backdrop.addEventListener("click", (event) => {
        if (event.target !== backdrop || !showCancel) {
          return;
        }
        finalize(null);
      });

      document.addEventListener("keydown", onKeyDown, true);
      host.appendChild(backdrop);
      window.requestAnimationFrame(() => backdrop.classList.add("is-open"));

      if (typeof opts.onOpen === "function") {
        try {
          opts.onOpen(dialog);
        } catch (_) {}
      }

      window.setTimeout(() => {
        if (withInput && input) {
          input.focus();
          input.select();
          return;
        }
        confirmBtn.focus();
      }, 0);
    });
  }

  async function showFallbackInfoDialog({ title, text, confirmText }) {
    await showFallbackDialog({
      title,
      text,
      confirmText: confirmText || t("Fechar", "Close", "Cerrar"),
      showCancel: false,
      withInput: false,
    });
  }

  async function showFallbackConfirmDialog({ title, text, confirmText, cancelText }) {
    const result = await showFallbackDialog({
      title: title || t("Confirmar ação", "Confirm action", "Confirmar acción"),
      text: text || t("Confirmar ação?", "Confirm action?", "¿Confirmar acción?"),
      confirmText: confirmText || t("Confirmar", "Confirm", "Confirmar"),
      cancelText: cancelText || t("Cancelar", "Cancel", "Cancelar"),
      showCancel: true,
      withInput: false,
    });

    return result !== null;
  }

  async function showFallbackPromptDialog(currentValue) {
    const result = await showFallbackDialog({
      title: t("Nota para este perfil", "Note for this profile", "Nota para este perfil"),
      text: t("Deixe vazio para remover a nota", "Leave blank to remove note", "Deje vacío para eliminar la nota"),
      confirmText: t("Salvar", "Save", "Guardar"),
      cancelText: t("Cancelar", "Cancel", "Cancelar"),
      showCancel: true,
      withInput: true,
      inputValue: currentValue || "",
      inputPlaceholder: t("Ex.: não remover, cliente, amigo...", "Ex.: do not remove, client, friend...", "Ej.: no eliminar, cliente, amigo..."),
      inputMaxLength: 140,
    });

    if (result === null) {
      return null;
    }
    return String(result);
  }

  async function showConfirmDialog({ title, text, icon, confirmText, cancelText }) {
    const swalApi = getSwalApi();
    if (!swalApi) {
      return showFallbackConfirmDialog({ title, text, confirmText, cancelText });
    }

    const result = await swalApi.fire({
      ...getSwalBaseOptions(),
      title: title || t("Confirmar ação", "Confirm action", "Confirmar acción"),
      text: text || "",
      icon: icon || "warning",
      showCancelButton: true,
      confirmButtonText: confirmText || t("Confirmar", "Confirm", "Confirmar"),
      cancelButtonText: cancelText || t("Cancelar", "Cancel", "Cancelar"),
      reverseButtons: true,
      focusCancel: true,
    });

    return Boolean(result && result.isConfirmed);
  }

  async function showNoteDialog(currentValue) {
    const swalApi = getSwalApi();
    if (!swalApi) {
      return showFallbackPromptDialog(currentValue);
    }

    const result = await swalApi.fire({
      ...getSwalBaseOptions(),
      title: t("Nota para este perfil", "Note for this profile", "Nota para este perfil"),
      input: "text",
      inputLabel: t("Deixe vazio para remover a nota", "Leave blank to remove note", "Deje vacío para eliminar la nota"),
      inputValue: currentValue || "",
      inputPlaceholder: t("Ex.: não remover, cliente, amigo...", "Ex.: do not remove, client, friend...", "Ej.: no eliminar, cliente, amigo..."),
      inputAttributes: {
        maxlength: "140",
        autocapitalize: "off",
        autocorrect: "off",
      },
      showCancelButton: true,
      confirmButtonText: t("Salvar", "Save", "Guardar"),
      cancelButtonText: t("Cancelar", "Cancel", "Cancelar"),
      reverseButtons: true,
      inputValidator: (value) => {
        if (String(value || "").length > 140) {
          return t("Limite de 140 caracteres.", "140 character limit.", "Límite de 140 caracteres.");
        }
        return null;
      },
    });

    if (!result || result.dismiss) {
      return null;
    }

    return typeof result.value === "string" ? result.value : "";
  }

  async function unfollowById(userId, button) {
    const id = String(userId);
    const user = state.userIndex[id] || state.users.find((item) => item.id === id);
    const dryRunMode = state.settings.dryRun;

    const eligibility = evaluateUnfollowEligibility(user, {
      includeSafeMode: !dryRunMode,
      includeCooldown: !dryRunMode,
      includeAlreadyRemoved: true,
    });

    if (!eligibility.ok) {
      registerSessionSkip(eligibility.reason);
      setStatus(mapSkipReasonToMessage(eligibility.reason), "error");
      return { ok: false, simulated: false, reason: eligibility.reason };
    }

    if (!dryRunMode && !validateUnfollowLimits()) {
      registerSessionSkip("cooldown");
      return { ok: false, simulated: false, reason: "cooldown" };
    }

    const risk = getRiskState();
    if (!dryRunMode && risk.level === "high") {
      const proceed = await showConfirmDialog({
        title: t("Risco alto detectado", "High risk detected", "Riesgo alto detectado"),
        text: t(
          `Você já removeu ${risk.minuteCount} contas no último minuto e ${risk.hourCount} na última hora. Continuar agora aumenta a chance de o Instagram bloquear temporariamente a conta. Deseja continuar mesmo assim?`,
          `You already removed ${risk.minuteCount} accounts in the last minute and ${risk.hourCount} in the last hour. Continuing now raises the chance of a temporary Instagram block. Continue anyway?`,
          `Ya eliminó ${risk.minuteCount} cuentas en el último minuto y ${risk.hourCount} en la última hora. Continuar ahora aumenta la probabilidad de un bloqueo temporal de Instagram. ¿Desea continuar de todos modos?`
        ),
        icon: "warning",
        confirmText: t("Continuar mesmo assim", "Continue anyway", "Continuar de todos modos"),
        cancelText: t("Cancelar", "Cancel", "Cancelar"),
      });
      if (!proceed) {
        return { ok: false, simulated: false, reason: "cancelled" };
      }
    }

    if (button) {
      button.disabled = true;
      button.classList.add("is-loading");
      button.textContent = dryRunMode ? getUnfollowLabelSimulating() : getUnfollowLabelRemoving();
    }

    state.session.attempted += 1;
    state.session.lastActionAt = Date.now();

    if (dryRunMode) {
      await sleep(randomBetween(220, 520));
      state.simulated.add(id);
      state.failedQueue.delete(id);
      state.session.simulated += 1;
      persistState();

      if (button) {
        button.classList.remove("is-loading");
        button.textContent = getUnfollowLabelSimulated();
        button.classList.add("is-success");
      }
      return { ok: true, simulated: true, reason: "" };
    }

    let fatalBlock = false;

    function calcLocalJazoest(dtsg) {
      let sum = 0;
      for (let i = 0; i < dtsg.length; i += 1) {
        sum += dtsg.charCodeAt(i);
      }
      return `2${sum}`;
    }

    function extractLocalTokens() {
      const html = document.documentElement ? document.documentElement.innerHTML : "";
      const dtsgMatch =
        /"DTSGInitialData",\[\],\{"token":"([^"]+)"/.exec(html) ||
        /"dtsg":\{"token":"([^"]+)"/.exec(html);
      const lsdMatch = /"LSD",\[\],\{"token":"([^"]+)"/.exec(html);
      const revMatch = /"client_revision":(\d+)/.exec(html);
      return {
        fbDtsg: dtsgMatch ? dtsgMatch[1] : "",
        lsd: lsdMatch ? lsdMatch[1] : "",
        revision: revMatch ? revMatch[1] : "",
      };
    }

    function markBlockAndThrow(reason, detail) {
      fatalBlock = true;
      state.limits.feedbackBlockUntil = Date.now() + 30 * 60_000;
      state.limits.feedbackReason = reason || "feedback_required";
      let extra = "";
      if (state.settings.autoSlowOnFeedback && state.settings.speed !== "slow") {
        state.settings.speed = "slow";
        if (ui.speed) {
          ui.speed.value = "slow";
        }
        extra = " | velocidade ajustada para Lento";
      }
      startCooldownWatcher();
      persistState();
      throw new Error(`${detail || reason} (bloqueio temporario${extra})`);
    }

    try {
      let succeeded = false;
      let lastError = "unfollow_failed";

      // 1) Caminho principal: executa no MAIN world da aba via Service Worker
      // para enviar Origin/Sec-Fetch-Site nativos da página + fb_dtsg/lsd/jazoest + X-ASBD-ID="359341".
      if (typeof chrome !== "undefined" && chrome.runtime && typeof chrome.runtime.sendMessage === "function") {
        try {
          const mwResult = await chrome.runtime.sendMessage({
            action: "main-world-unfollow",
            userId: id,
            username: user ? user.username : "",
          });

          if (mwResult && mwResult.outcome === "unfollowed") {
            succeeded = true;
          } else if (mwResult && mwResult.outcome === "blocked") {
            markBlockAndThrow(mwResult.reason || "feedback_required", mwResult.detail || "HTTP 429");
          } else if (mwResult && mwResult.detail) {
            lastError = mwResult.detail;
            console.warn("[Who Follows Me] main-world unfollow failed:", mwResult);
          }
        } catch (mwErr) {
          console.warn("[Who Follows Me] main-world bridge unavailable, using local fallback:", mwErr);
        }
      }

      // 2) Fallback direto no content script com X-ASBD-ID="359341" + fb_dtsg/jazoest
      if (!succeeded) {
        refreshUnfollowHeaders();
        const localTokens = extractLocalTokens();
        const reqHeaders = {
          ...state.headersUnfollow,
          "X-IG-WWW-Claim": sessionStorage.getItem("www-claim-v2") || "0",
          ...(localTokens.revision ? { "X-Instagram-AJAX": localTokens.revision } : {}),
        };
        const destroyBody = new URLSearchParams({
          container_module: "profile",
          nav_chain: "PolarisProfilePostsTabRoot:profilePage:1:via_cold_start",
          user_id: id,
        });
        if (localTokens.fbDtsg) {
          destroyBody.set("jazoest", calcLocalJazoest(localTokens.fbDtsg));
          destroyBody.set("fb_dtsg", localTokens.fbDtsg);
        }

        const response = await fetch(`https://www.instagram.com/api/v1/friendships/destroy/${encodeURIComponent(id)}/`, {
          method: "POST",
          headers: reqHeaders,
          body: destroyBody.toString(),
          credentials: "same-origin",
        });

        const newClaim = response.headers.get("x-ig-set-www-claim");
        if (newClaim) {
          try { sessionStorage.setItem("www-claim-v2", newClaim); } catch (_) {}
        }

        const raw = await response.text();
        const parsed = parseJsonSafe(raw.replace(/^for \(;;\);/, ""));
        const parsedMessage =
          (parsed && (parsed.message || parsed.error_type || parsed.feedback_message)) || "";
        const lowerMsg = String(parsedMessage).toLowerCase();

        if (
          lowerMsg.includes("feedback_required") ||
          lowerMsg.includes("challenge_required") ||
          response.status === 429 ||
          (parsed && (parsed.feedback_required === true || parsed.challenge_url || parsed.spam === true))
        ) {
          markBlockAndThrow(
            lowerMsg.includes("challenge") ? "challenge_required" : response.status === 429 ? "rate_limited" : "feedback_required",
            `HTTP ${response.status}: ${parsedMessage || "rate_limited"}`
          );
        }

        if (
          response.ok &&
          parsed &&
          !parsed.errors &&
          !parsed.error &&
          (parsed.status === "ok" || (parsed.friendship_status && parsed.friendship_status.following === false))
        ) {
          succeeded = true;
        } else {
          lastError = `HTTP ${response.status}${parsedMessage ? `: ${parsedMessage}` : ""}`;
          console.warn("[Who Follows Me] local fallback unfollow failed:", response.status, parsed || raw.slice(0, 160));
        }
      }

      if (!succeeded) {
        throw new Error(lastError);
      }

      state.failedQueue.delete(id);
      state.unfollowed.add(id);
      state.limits.unfollowTimestamps.push(Date.now());
      state.session.success += 1;
      if (Number.isFinite(state.totalFollowing) && state.totalFollowing > 0) {
        state.totalFollowing -= 1;
      }
      startCooldownWatcher();
      updateStats();
      persistState();

      if (button) {
        button.classList.remove("is-loading");
        button.textContent = getUnfollowLabelRemoved();
        button.classList.add("is-success");
      }

      return { ok: true, simulated: false, reason: "" };
    } catch (error) {
      state.failedQueue.add(id);
      registerSessionFailure(error);
      if (button) {
        button.disabled = false;
        button.classList.remove("is-loading");
        button.textContent = button.getAttribute("data-base-label") || getUnfollowLabelDefault();
      }
      updateActionButtons();
      setStatus(t(`Falha ao deixar de seguir (${String(error)}).`, `Failed to unfollow (${String(error)}).`, `Error al dejar de seguir (${String(error)}).`), "error");
      return { ok: false, simulated: false, reason: fatalBlock ? "rate-limited" : "request-failed", fatal: fatalBlock };
    }
  }

  // O antigo endpoint GraphQL por query_hash passou a responder 200 OK com
  // count correto e edges vazias (medida anti-scraping do Instagram). A
  // leitura das listas agora usa os endpoints REST privados que o próprio
  // Instagram usa na web.
  async function fetchFriendshipsPage(kind, maxId) {
    let url = `https://www.instagram.com/api/v1/friendships/${encodeURIComponent(
      String(state.viewerId)
    )}/${kind}/?count=${FRIENDSHIPS_PAGE_SIZE}`;

    if (maxId) {
      url += `&max_id=${encodeURIComponent(maxId)}`;
    }

    const headers = {
      "X-Ig-App-Id": state.headersGraphQL["X-Ig-App-Id"] || IG_WEB_APP_ID_FALLBACK,
      "X-Asbd-Id": IG_ASBD_ID,
      "X-Requested-With": "XMLHttpRequest",
    };

    if (state.headersGraphQL["X-Csrftoken"]) {
      headers["X-Csrftoken"] = state.headersGraphQL["X-Csrftoken"];
    }

    const response = await fetch(url, {
      headers,
      credentials: "include",
      mode: "cors",
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    return response.json();
  }

  function mapFriendshipUser(node, followsViewer) {
    return {
      id: String(node.pk || node.id || ""),
      username: String(node.username || ""),
      fullName: String(node.full_name || ""),
      profilePic: safeProfilePicUrl(node.profile_pic_url),
      isPrivate: Boolean(node.is_private),
      isVerified: Boolean(node.is_verified),
      followsViewer: Boolean(followsViewer),
    };
  }

  // Consulta em lote quem te segue entre os IDs informados.
  // Retorna Map(id -> boolean) ou null quando o endpoint não estiver
  // disponível (nesse caso o chamador deve usar o fallback).
  async function fetchFriendshipStatuses(ids) {
    try {
      const headers = {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Ig-App-Id": state.headersGraphQL["X-Ig-App-Id"] || IG_WEB_APP_ID_FALLBACK,
        "X-Asbd-Id": IG_ASBD_ID,
      };

      if (state.headersGraphQL["X-Csrftoken"]) {
        headers["X-Csrftoken"] = state.headersGraphQL["X-Csrftoken"];
      }

      const response = await fetch("https://www.instagram.com/api/v1/friendships/show_many/", {
        method: "POST",
        headers,
        credentials: "include",
        mode: "cors",
        body: new URLSearchParams({
          ids: ids.join(","),
          include_mutual_follow_status: "false",
        }).toString(),
      });

      if (!response.ok) {
        return null;
      }

      const json = await response.json();
      const statuses = json && json.friendship_statuses;
      if (!statuses || typeof statuses !== "object") {
        return null;
      }

      const result = new Map();
      Object.keys(statuses).forEach((id) => {
        result.set(String(id), Boolean(statuses[id] && statuses[id].followed_by));
      });
      return result;
    } catch (_) {
      return null;
    }
  }

  async function loadData(options = {}) {
    if (!state.viewerId) {
      setStatus(t("Você não está logado no Instagram nesta aba. Entre na sua conta e tente de novo.", "You are not signed in to Instagram in this tab. Sign in and try again.", "No iniciaste sesión en Instagram en esta pestaña. Inicia sesión e inténtalo de nuevo."), "error");
      return;
    }

    if (state.loading) {
      return;
    }

    state.loading = true;
    state.dataSource = "live";
    state.stopRequested = false;
    state.users = [];
    state.userIndex = {};
    state.selected.clear();
    state.simulated.clear();
    state.failedQueue.clear();
    state.totalFollowing = 0;
    state.pageCount = 0;
    state.stats.totalNonFollowers = 0;
    state.stats.visible = 0;
    resetSessionStats();

    renderList({ resetScroll: true });
    setProgress(0);
    setStatus(t("Carregando lista de perfis seguidos...", "Loading followed profiles list...", "Cargando lista de perfiles seguidos..."));
    updateActionButtons();

    const resuming = Boolean(options.resume && state.resumeData && state.resumeData.users.length);
    const found = resuming ? state.resumeData.users.slice() : [];
    const seenIds = new Set(found.map((u) => u.id));
    let maxId = resuming ? state.resumeData.maxId : "";
    if (resuming) {
      state.pageCount = state.resumeData.pageCount || 0;
      state.totalFollowing = found.length;
      setStatus(t(
        `Retomando a análise de onde parou: ${found.length} perfis já lidos.`,
        `Resuming the check where it stopped: ${found.length} profiles already read.`,
        `Retomando el análisis donde se detuvo: ${found.length} perfiles ya leídos.`
      ));
    } else {
      state.resumeData = null;
    }
    let followerPageCount = 0;
    let lastStreamRenderTs = 0;

    const speed = SPEED_PROFILES[state.settings.speed] || SPEED_PROFILES.normal;

    function streamUsers(force) {
      const now = Date.now();
      if (!force && now - lastStreamRenderTs < speed.streamEveryMs) {
        return;
      }
      lastStreamRenderTs = now;
      state.users = found.slice();
      rebuildUserIndex();
      computeStats();
      renderList();
    }

    try {
      while (!state.stopRequested) {
        const page = await fetchFriendshipsPage("following", maxId);
        const pageUsers = Array.isArray(page && page.users) ? page.users : [];

        state.pageCount += 1;

        pageUsers.forEach((node) => {
          const id = node ? String(node.pk || node.id || "") : "";
          if (!id || seenIds.has(id)) {
            return;
          }
          seenIds.add(id);
          found.push(mapFriendshipUser(node, false));
        });

        state.totalFollowing = found.length;

        const hasMore = Boolean(page) && page.has_more !== false && Boolean(page.next_max_id);
        const stopReading = !hasMore || pageUsers.length === 0 || state.pageCount >= FRIENDSHIPS_PAGE_SAFETY_LIMIT;

        setProgress(Math.min(0.7, state.pageCount * 0.035));
        setStatus(
          t(`Páginas lidas: ${state.pageCount} | Perfis processados: ${found.length}`, `Pages read: ${state.pageCount} | Profiles processed: ${found.length}`, `Páginas leídas: ${state.pageCount} | Perfiles procesados: ${found.length}`)
        );

        if (state.pageCount === 1 || state.pageCount % 5 === 0) {
          streamUsers(false);
        }

        state.resumeData = {
          users: found.slice(),
          maxId: page && page.next_max_id ? String(page.next_max_id) : "",
          pageCount: state.pageCount,
          savedAt: Date.now(),
        };
        persistState();

        if (stopReading) {
          break;
        }

        maxId = page.next_max_id;

        if (!state.stopRequested) {
          await sleep(randomBetween(speed.fetchDelay[0], speed.fetchDelay[1]));
        }
      }

      setProgress(0.7);

      // Detecta quem segue de volta: consulta em lote (show_many) com
      // fallback para paginar a lista de seguidores e cruzar os IDs.
      const followedIds = found.map((user) => user.id);
      let mutualIds = null;

      if (followedIds.length && !state.stopRequested) {
        mutualIds = new Map();
        for (let i = 0; i < followedIds.length && mutualIds && !state.stopRequested; i += FRIENDSHIP_STATUS_BATCH) {
          const chunkMap = await fetchFriendshipStatuses(followedIds.slice(i, i + FRIENDSHIP_STATUS_BATCH));
          if (!chunkMap) {
            mutualIds = null;
          } else {
            chunkMap.forEach((value, key) => mutualIds.set(key, value));
            if (i + FRIENDSHIP_STATUS_BATCH < followedIds.length) {
              await sleep(randomBetween(350, 700));
            }
          }
        }
      }

      if (!mutualIds && !state.stopRequested && followedIds.length) {
        const followerIds = new Set();
        maxId = "";
        followerPageCount = 0;

        while (!state.stopRequested) {
          const page = await fetchFriendshipsPage("followers", maxId);
          const pageUsers = Array.isArray(page && page.users) ? page.users : [];
          followerPageCount += 1;

          pageUsers.forEach((node) => {
            const id = node ? String(node.pk || node.id || "") : "";
            if (id) {
              followerIds.add(id);
            }
          });

          setProgress(Math.min(0.98, 0.7 + followerPageCount * 0.02));
          setStatus(
            t(
              `Detectando quem segue de volta... Página ${followerPageCount} (${followerIds.size} seguidores lidos)`,
              `Detecting who follows back... Page ${followerPageCount} (${followerIds.size} followers read)`,
              `Detectando quién te sigue... Página ${followerPageCount} (${followerIds.size} seguidores leídos)`
            )
          );

          const hasMore = Boolean(page) && page.has_more !== false && Boolean(page.next_max_id);
          if (!hasMore || pageUsers.length === 0 || followerPageCount >= FRIENDSHIPS_PAGE_SAFETY_LIMIT) {
            break;
          }
          maxId = page.next_max_id;

          await sleep(randomBetween(speed.fetchDelay[0], speed.fetchDelay[1]));
        }

        mutualIds = new Map();
        followerIds.forEach((id) => mutualIds.set(id, true));
      }

      if (mutualIds) {
        found.forEach((user) => {
          if (mutualIds.has(user.id)) {
            user.followsViewer = Boolean(mutualIds.get(user.id));
          }
        });
      }

      streamUsers(true);
      computeSnapshotDiffAndSave();

      if (state.stopRequested) {
        setStatus(t("Carregamento interrompido manualmente.", "Loading manually interrupted.", "Carga interrumpida manualmente."), "error");
      } else if (!state.users.length) {
        state.resumeData = null;
        persistState();
        setStatus(t("Nenhum perfil encontrado.", "No profiles found.", "Ningún perfil encontrado."), "ok");
      } else {
        setStatus(
          t(
            `Concluído. ${state.stats.totalNonFollowers} não seguidores. Novos: ${state.stats.newNonFollowers}.`,
            `Done. ${state.stats.totalNonFollowers} non-followers. New: ${state.stats.newNonFollowers}.`,
            `Completado. ${state.stats.totalNonFollowers} no seguidores. Nuevos: ${state.stats.newNonFollowers}.`
          ),
          "ok"
        );
        state.resumeData = null;
        persistState();
        showRatingPromptIfNeeded();
      }

      setProgress(1);
    } catch (error) {
      setStatus(t(`Erro ao consultar dados (${String(error)}).`, `Failed to query data (${String(error)}).`, `Error al consultar datos (${String(error)}).`), "error");
      renderList({ resetScroll: true });
    } finally {
      state.loading = false;
      updateActionButtons();
    }
  }

  function computeSnapshotDiffAndSave() {
    const timestamp = new Date().toISOString();
    const nonFollowers = state.users.filter((u) => !u.followsViewer).map((u) => u.username);
    const currentSet = new Set(nonFollowers);
    const prev = state.history.length ? state.history[state.history.length - 1] : null;
    let newCount = currentSet.size;

    if (prev && Array.isArray(prev.nonFollowerUsernames)) {
      const prevSet = new Set(prev.nonFollowerUsernames);
      let delta = 0;
      currentSet.forEach((u) => {
        if (!prevSet.has(u)) {
          delta += 1;
        }
      });
      newCount = delta;
    }

    state.stats.newNonFollowers = newCount;

    // Detecta quem deixou de te seguir (Lost Followers)
    const currentFollowers = state.users.filter((u) => u.followsViewer);
    const currentFollowerIdSet = new Set(currentFollowers.map((u) => u.id));

    state.lostFollowers = reconcileLostFollowers(state.lostFollowers, currentFollowerIdSet);
    state.lostFollowerIds = new Set(state.lostFollowers.map((u) => String(u.id)));

    if (Array.isArray(state.followersSnapshot) && state.followersSnapshot.length > 0) {
      state.followersSnapshot.forEach((oldFollower) => {
        if (oldFollower && oldFollower.id && !currentFollowerIdSet.has(oldFollower.id)) {
          if (!state.lostFollowerIds.has(oldFollower.id)) {
            state.lostFollowerIds.add(oldFollower.id);
            state.lostFollowers.unshift({
              id: oldFollower.id,
              username: oldFollower.username,
              fullName: oldFollower.fullName,
              profilePic: oldFollower.profilePic,
              lostAt: Date.now(),
            });
          }
        }
      });
      state.lostFollowers = state.lostFollowers.slice(0, 500);
    }

    // Salva o novo snapshot dos seguidores
    state.followersSnapshot = currentFollowers.map((u) => ({
      id: u.id,
      username: u.username,
      fullName: u.fullName,
      profilePic: u.profilePic,
    }));

    if (ui && ui.lostCount) {
      ui.lostCount.textContent = String(state.lostFollowers.length);
    }

    state.history.push(buildHistoryEntry({
      timestamp,
      totalFollowing: state.totalFollowing,
      users: state.users,
      source: state.dataSource,
      speed: state.settings.speed,
      safeMode: state.settings.safeMode,
    }));

    state.history = state.history.slice(-HISTORY_LIMIT);
    state.lastAnalysisAt = timestamp;
    state.lastUsers = buildLastUsersSnapshot(state.users);
    persistState();
    updateStats();
  }

  async function handleSingleUnfollow(button) {
    const userId = button.getAttribute("data-unfollow");
    if (!userId || button.disabled) {
      return;
    }

    const result = await unfollowById(userId, button);
    if (result.ok) {
      setStatus(
        result.simulated
          ? t("Simulação concluída para este perfil.", "Simulation completed for this profile.", "Simulación completada para este perfil.")
          : t("Perfil removido com sucesso.", "Profile unfollowed successfully.", "Perfil eliminado con éxito."),
        "ok"
      );
      updateActionButtons();
    }
  }

  async function bulkUnfollowSelected(ids) {
    const source = ids || state.users.filter((u) => state.selected.has(u.id)).map((u) => u.id);
    const targets = [];
    let skippedByRules = 0;

    source.forEach((id) => {
      const user = state.userIndex[id];
      const check = evaluateUnfollowEligibility(user, {
        includeSafeMode: false,
        includeCooldown: false,
        includeAlreadyRemoved: true,
      });
      if (!check.ok) {
        skippedByRules += 1;
        registerSessionSkip(check.reason);
        return;
      }
      targets.push(id);
    });

    if (!targets.length) {
      setStatus(t("Nenhum perfil da seleção pode ser removido agora.", "No selected profile can be removed right now.", "Ningún perfil de la selección puede eliminarse ahora."), "error");
      return;
    }

    if (state.settings.safeMode && !state.settings.dryRun) {
      setStatus(t("Modo seguro ativo: a remoção em lote está travada.", "Safe mode enabled: bulk unfollow blocked.", "Modo seguro activo: unfollow en lote bloqueado."), "error");
      return;
    }

    const risk = getRiskState();
    const riskPrefix =
      risk.level === "high"
        ? t(
            `Risco ALTO (${risk.minuteCount}/5 no minuto, ${risk.hourCount}/60 na hora). `,
            `HIGH risk (${risk.minuteCount}/5 in the last minute, ${risk.hourCount}/60 in the last hour). `,
            `Riesgo ALTO (${risk.minuteCount}/5 en el último minuto, ${risk.hourCount}/60 en la hora). `
          )
        : risk.level === "medium"
          ? t(`Risco médio (${risk.minuteCount}/5 no minuto). `, `Medium risk (${risk.minuteCount}/5 in the last minute). `, `Riesgo medio (${risk.minuteCount}/5 en el último minuto). `)
          : "";

    const confirmed = await showConfirmDialog({
      title: t("Confirmar remoção em lote", "Confirm bulk unfollow", "Confirmar unfollow en lote"),
      text: t(
        `${riskPrefix}${state.settings.dryRun ? "Deseja simular " : "Deseja deixar de seguir "}${targets.length} perfil(is)?${skippedByRules ? ` (${skippedByRules} ignorado(s) por regras)` : ""} ${state.settings.dryRun ? "Nenhuma ação real será executada." : "Esta ação não pode ser desfeita."}`,
        `${riskPrefix}${state.settings.dryRun ? "Simulate " : "Unfollow "}${targets.length} profile(s)?${skippedByRules ? ` (${skippedByRules} skipped by rules)` : ""} ${state.settings.dryRun ? "No real action will be executed." : "This action cannot be undone."}`,
        `${riskPrefix}${state.settings.dryRun ? "¿Desea simular " : "¿Desea dejar de seguir a "}${targets.length} perfil(es)?${skippedByRules ? ` (${skippedByRules} omitido(s) por reglas)` : ""} ${state.settings.dryRun ? "No se ejecutará ninguna acción real." : "Esta acción no se puede deshacer."}`
      ),
      icon: risk.level === "high" ? "warning" : "question",
      confirmText: state.settings.dryRun ? t("Sim, simular", "Yes, simulate", "Sí, simular") : t("Sim, deixar de seguir", "Yes, unfollow", "Sí, dejar de seguir"),
      cancelText: t("Cancelar", "Cancel", "Cancelar"),
    });

    if (!confirmed) {
      return;
    }

    const speed = SPEED_PROFILES[state.settings.speed] || SPEED_PROFILES.normal;
    let successCount = 0;
    let simulatedCount = 0;

    for (let i = 0; i < targets.length; i += 1) {
      if (state.stopRequested) {
        setStatus(t("Remoção em lote interrompida.", "Bulk unfollow interrupted.", "Unfollow en lote interrumpido."), "error");
        break;
      }

      if (!state.settings.dryRun && !validateUnfollowLimits()) {
        registerSessionSkip("cooldown");
        break;
      }

      const id = targets[i];
      const user = state.users.find((u) => u.id === id);
      setStatus(
        t(
          `${state.settings.dryRun ? "Simulando" : "Processando"} ${i + 1}/${targets.length}: @${user ? user.username : id}`,
          `${state.settings.dryRun ? "Simulating" : "Processing"} ${i + 1}/${targets.length}: @${user ? user.username : id}`,
          `${state.settings.dryRun ? "Simulando" : "Procesando"} ${i + 1}/${targets.length}: @${user ? user.username : id}`
        )
      );
      const button = ui.list.querySelector(`button[data-unfollow='${cssEscape(id)}']`);
      const result = await unfollowById(id, button || null);
      if (!result.ok) {
        if (result.fatal) {
          setStatus(
            t(
              "Lote interrompido automaticamente para proteger sua conta (limite/bloqueio detectado).",
              "Bulk unfollow aborted automatically to protect your account (rate-limit/block detected).",
              "Lote detenido automáticamente para proteger tu cuenta (límite/bloqueo detectado)."
            ),
            "error"
          );
          break;
        }
        continue;
      }

      successCount += 1;
      if (result.simulated) {
        simulatedCount += 1;
      }
      state.selected.delete(id);
      updateSelectionStat();
      updateActionButtons();

      const cd = state.settings.customDelays;
      const unfollowMin = state.settings.speed === "custom" ? cd.minUnfollowDelay : speed.unfollowDelay[0];
      const unfollowMax = state.settings.speed === "custom" ? cd.maxUnfollowDelay : speed.unfollowDelay[1];
      await sleep(randomBetween(unfollowMin, unfollowMax));

      if (cd.pauseEveryCount > 0 && successCount > 0 && successCount % cd.pauseEveryCount === 0 && i < targets.length - 1) {
        setStatus(t(`Pausa de segurança programada (${cd.pauseSeconds}s)...`, `Scheduled safety pause (${cd.pauseSeconds}s)...`, `Pausa de seguridad programada (${cd.pauseSeconds}s)...`));
        await sleep(cd.pauseSeconds * 1000);
      } else if (!state.settings.dryRun && cd.pauseEveryCount === 0 && targets.length > 10 && successCount > 0 && successCount % 12 === 0 && i < targets.length - 1) {
        const autoPauseSec = randomBetween(12, 20);
        setStatus(t(`Respiração anti-bloqueio (${autoPauseSec}s)...`, `Anti-ban breathing pause (${autoPauseSec}s)...`, `Pausa anti-bloqueo (${autoPauseSec}s)...`));
        await sleep(autoPauseSec * 1000);
      }
    }

    if (successCount > 0) {
      if (state.settings.dryRun) {
        setStatus(
          t(
            `Simulação em lote concluída. ${simulatedCount} perfil(is) simulados.${skippedByRules ? ` ${skippedByRules} ignorado(s) por regras.` : ""}`,
            `Bulk simulation finished. ${simulatedCount} profile(s) simulated.${skippedByRules ? ` ${skippedByRules} skipped by rules.` : ""}`,
            `Simulación en lote completada. ${simulatedCount} perfil(es) simulados.${skippedByRules ? ` ${skippedByRules} omitido(s) por reglas.` : ""}`
          ),
          "ok"
        );
      } else {
        setStatus(
          t(
            `Unfollow em lote concluído. ${successCount} perfil(is) removido(s).${skippedByRules ? ` ${skippedByRules} ignorado(s) por regras.` : ""}`,
            `Bulk unfollow finished. ${successCount} profile(s) removed.${skippedByRules ? ` ${skippedByRules} skipped by rules.` : ""}`,
            `Unfollow en lote completado. ${successCount} perfil(es) eliminados.${skippedByRules ? ` ${skippedByRules} omitido(s) por reglas.` : ""}`
          ),
          "ok"
        );
      }
      renderList();
    } else if (skippedByRules > 0) {
      setStatus(
        t(
          `Nenhuma ação executada. ${skippedByRules} perfil(is) bloqueado(s) pelas regras.`,
          `No action executed. ${skippedByRules} profile(s) blocked by rules.`,
          `Ninguna acción ejecutada. ${skippedByRules} perfil(es) bloqueados por las reglas.`
        ),
        "error"
      );
    }
  }

  async function retryFailedQueue() {
    const ids = Array.from(state.failedQueue);
    if (!ids.length) {
      setStatus(t("Fila de falhas vazia.", "Failed queue is empty.", "Cola de fallos vacía."), "ok");
      return;
    }

    setStatus(t(`Reprocessando ${ids.length} falha(s)...`, `Retrying ${ids.length} failure(s)...`, `Reintentando ${ids.length} fallo(s)...`));
    await bulkUnfollowSelected(ids);
  }

  function toggleProtected(id) {
    if (!id) {
      return;
    }
    if (state.protectedIds.has(id)) {
      state.protectedIds.delete(id);
    } else {
      state.protectedIds.add(id);
      state.selected.delete(id);
    }
    persistState();
    renderList();
  }

  async function editNote(id) {
    if (!id) {
      return;
    }

    const current = state.notes[id] || "";
    const next = await showNoteDialog(current);
    if (next === null) {
      return;
    }

    const cleaned = String(next).trim();
    if (cleaned) {
      state.notes[id] = cleaned.slice(0, 140);
    } else {
      delete state.notes[id];
    }

    persistState();
    renderList();
  }

  function escapeCSVCell(value) {
    const text = String(value ?? "");
    // Neutraliza formula injection: planilha não deve executar o campo.
    const safe = /^\s*[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return `"${safe.replaceAll('"', '""')}"`;
  }

  function toCSV(items) {
    const header = [
      "id",
      "username",
      "full_name",
      "follows_viewer",
      "is_private",
      "is_verified",
      "is_protected",
      "note",
      "profile_url",
    ];

    const lines = items.map((item) => {
      const cols = [
        item.id,
        item.username,
        item.fullName,
        item.followsViewer,
        item.isPrivate,
        item.isVerified,
        state.protectedIds.has(item.id),
        state.notes[item.id] || "",
        `https://www.instagram.com/${item.username}/`,
      ];

      return cols.map(escapeCSVCell).join(",");
    });

    return [header.join(","), ...lines].join("\n");
  }

  function toTXT(items, labels) {
    const text = labels || {};
    const followsLabel = text.followsBack || "follows you back";
    const notFollowsLabel = text.doesNotFollowBack || "does not follow you back";
    return (Array.isArray(items) ? items : []).map((item) => {
      const name = String(item.fullName || "").trim();
      const status = item.followsViewer ? followsLabel : notFollowsLabel;
      return "@" + String(item.username || "") + (name ? " - " + name : "") + " - " + status + " - https://www.instagram.com/" + String(item.username || "") + "/";
    }).join("\n");
  }

  function buildSpreadsheetRows(items, protectedIds, notes) {
    const protectedSet = protectedIds instanceof Set ? protectedIds : new Set(protectedIds || []);
    const noteMap = notes || {};
    const header = ["id", "username", "full_name", "follows_viewer", "is_private", "is_verified", "is_protected", "note", "profile_url"];
    const rows = (Array.isArray(items) ? items : []).map((item) => [
      String(item.id || ""),
      String(item.username || ""),
      String(item.fullName || ""),
      item.followsViewer ? "TRUE" : "FALSE",
      item.isPrivate ? "TRUE" : "FALSE",
      item.isVerified ? "TRUE" : "FALSE",
      protectedSet.has(item.id) ? "TRUE" : "FALSE",
      String(noteMap[item.id] || ""),
      "https://www.instagram.com/" + String(item.username || "") + "/",
    ]);
    return [header, ...rows];
  }

  function crc32(bytes) {
    let table = crc32.table;
    if (!table) {
      table = [];
      for (let n = 0; n < 256; n += 1) {
        let c = n;
        for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        table[n] = c >>> 0;
      }
      crc32.table = table;
    }
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) {
      crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  // ZIP sem compressão (store), suficiente para .xlsx e sem biblioteca externa.
  function buildZipStore(files) {
    const encoder = new TextEncoder();
    const chunks = [];
    const central = [];
    let offset = 0;
    (Array.isArray(files) ? files : []).forEach((file) => {
      const nameBytes = encoder.encode(String(file.name || ""));
      const data = typeof file.data === "string" ? encoder.encode(file.data) : new Uint8Array(file.data || []);
      const crc = crc32(data);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true);
      local.setUint16(8, 0, true);
      local.setUint16(10, 0, true);
      local.setUint16(12, 0x21, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, data.length, true);
      local.setUint32(22, data.length, true);
      local.setUint16(26, nameBytes.length, true);
      local.setUint16(28, 0, true);
      chunks.push(new Uint8Array(local.buffer), nameBytes, data);

      const dir = new DataView(new ArrayBuffer(46));
      dir.setUint32(0, 0x02014b50, true);
      dir.setUint16(4, 20, true);
      dir.setUint16(6, 20, true);
      dir.setUint16(8, 0x0800, true);
      dir.setUint16(10, 0, true);
      dir.setUint16(12, 0, true);
      dir.setUint16(14, 0x21, true);
      dir.setUint32(16, crc, true);
      dir.setUint32(20, data.length, true);
      dir.setUint32(24, data.length, true);
      dir.setUint16(28, nameBytes.length, true);
      dir.setUint32(42, offset, true);
      central.push(new Uint8Array(dir.buffer), nameBytes);
      offset += 30 + nameBytes.length + data.length;
    });
    const centralSize = central.reduce((sum, chunk) => sum + chunk.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, (files || []).length, true);
    end.setUint16(10, (files || []).length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);
    const all = [...chunks, ...central, new Uint8Array(end.buffer)];
    const out = new Uint8Array(all.reduce((sum, chunk) => sum + chunk.length, 0));
    let pos = 0;
    all.forEach((chunk) => { out.set(chunk, pos); pos += chunk.length; });
    return out;
  }

  function escapeXmlText(value) {
    const text = String(value ?? "");
    const safe = /^\s*[=+@]/.test(text) ? "'" + text : text;
    return safe.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  }

  function buildXlsxBytes(rows) {
    const columnName = (index) => {
      let name = "";
      let n = index + 1;
      while (n > 0) {
        const rest = (n - 1) % 26;
        name = String.fromCharCode(65 + rest) + name;
        n = Math.floor((n - 1) / 26);
      }
      return name;
    };
    const sheetRows = (Array.isArray(rows) ? rows : []).map((row, rowIndex) => {
      const cells = (Array.isArray(row) ? row : []).map((value, colIndex) =>
        `<c r="${columnName(colIndex)}${rowIndex + 1}" t="inlineStr"><is><t xml:space="preserve">${escapeXmlText(value)}</t></is></c>`
      ).join("");
      return `<row r="${rowIndex + 1}">${cells}</row>`;
    }).join("");
    const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`;
    return buildZipStore([
      { name: "[Content_Types].xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>` },
      { name: "_rels/.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
      { name: "xl/workbook.xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Who Follows Me" sheetId="1" r:id="rId1"/></sheets></workbook>` },
      { name: "xl/_rels/workbook.xml.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>` },
      { name: "xl/worksheets/sheet1.xml", data: sheet },
    ]);
  }

  function buildExportPayload() {
    return {
      app: "who-follows-me",
      kind: "export",
      version: APP_VERSION,
      viewerId: state.viewerId || "",
      exportedAt: new Date().toISOString(),
      filters: {
        search: ui.search.value || "",
        sort: ui.sort.value,
        viewFilter: state.settings.viewFilter,
        verifiedOnly: ui.filterVerified.checked,
        privateOnly: ui.filterPrivate.checked,
        noPicOnly: ui.filterNoPic.checked,
      },
      settings: { ...state.settings },
      notes: state.notes,
      history: state.history.slice(-HISTORY_LIMIT),
      lostFollowers: state.lostFollowers,
      followersSnapshot: state.followersSnapshot,
      unfollowed: Array.from(state.unfollowed),
      lastUsers: buildLastUsersSnapshot(state.users.length ? state.users : state.lastUsers),
      totalFollowing: state.totalFollowing,
      stats: {
        totalFollowing: state.totalFollowing,
        totalProfiles: state.users.length,
        totalNonFollowers: state.stats.totalNonFollowers,
        visible: state.stats.visible,
        selected: state.stats.selected,
        newNonFollowers: state.stats.newNonFollowers,
      },
      session: {
        startedAt: new Date(state.session.startedAt).toISOString(),
        attempted: state.session.attempted,
        success: state.session.success,
        simulated: state.session.simulated,
        failed: state.session.failed,
        feedbackErrors: state.session.feedbackErrors,
        skipped: state.session.skipped,
        lastError: state.session.lastError,
      },
      failedQueue: Array.from(state.failedQueue),
      protectedIds: Array.from(state.protectedIds),
      users: state.users.map((user) => ({
        ...user,
        isProtected: state.protectedIds.has(user.id),
        note: state.notes[user.id] || "",
        wasUnfollowedHere: state.unfollowed.has(user.id),
      })),
    };
  }

  function downloadText(filename, text, mimeType) {
    const blob = new Blob([text], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function downloadBytes(filename, bytes, mimeType) {
    const blob = new Blob([bytes], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  async function copyTextToClipboard(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (_) {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
    }
  }

  async function copyUsernames() {
    const usernames = state.users.map((user) => `@${user.username}`).join("\n");
    if (!usernames) {
      return;
    }
    await copyTextToClipboard(usernames);
    setStatus(t("Lista de @usuários copiada.", "@usernames list copied.", "Lista de @usuarios copiada."), "ok");
  }

  async function copySelectedUsernames() {
    const text = buildCopySelectionText(state.users, state.selected);
    if (!text) {
      setStatus(t("Nenhum perfil marcado para copiar. Marque as caixinhas da lista primeiro.", "No profile checked to copy. Tick the boxes in the list first.", "Ningún perfil marcado para copiar. Marca las casillas de la lista primero."), "error");
      return;
    }
    await copyTextToClipboard(text);
    const count = text.split("\n").length;
    setStatus(t(`${count} @usuário(s) selecionado(s) copiado(s).`, `${count} selected @username(s) copied.`, `${count} @usuario(s) seleccionado(s) copiado(s).`), "ok");
  }

  function clearAll(options = {}) {
    const { preserveStatus = false } = options;
    state.stopRequested = true;
    state.loading = false;
    state.users = [];
    state.userIndex = {};
    state.selected.clear();
    state.simulated.clear();
    state.failedQueue.clear();
    state.pageCount = 0;
    state.totalFollowing = 0;
    state.stats.totalNonFollowers = 0;
    state.stats.visible = 0;
    resetSessionStats();

    ui.search.value = "";
    ui.sort.value = "default";
    ui.filterPrivate.checked = false;
    ui.filterVerified.checked = false;
    if (ui.filterNoPic) ui.filterNoPic.checked = false;
    state.settings.filterVerified = false;
    state.settings.filterPrivate = false;
    state.settings.filterNoPic = false;

    setProgress(0);
    if (!preserveStatus) {
      setStatus(t("Painel limpo. Pronto para nova consulta.", "Dashboard cleared. Ready for a new scan.", "Panel limpio. Listo para una nueva consulta."));
    }
    renderList({ resetScroll: true });
    updateActionButtons();
  }

  function toggleTheme() {
    const isCurrentlyDark = isDarkModeActive();
    state.settings.theme = isCurrentlyDark ? "light" : "dark";
    persistState();
    applyThemeToDOM();
    setStatus(
      state.settings.theme === "dark"
        ? t("Modo escuro ativado.", "Dark mode enabled.", "Modo oscuro activado.")
        : t("Modo claro ativado.", "Light mode enabled.", "Modo claro activado."),
      "ok"
    );
  }

  function exportWhitelist() {
    const payload = {
      app: "who-follows-me",
      version: APP_VERSION,
      exportedAt: new Date().toISOString(),
      viewerId: state.viewerId,
      protectedIds: Array.from(state.protectedIds),
      protectedUsers: state.users
        .filter((u) => state.protectedIds.has(u.id))
        .map((u) => ({ id: u.id, username: u.username, fullName: u.fullName })),
      notes: state.notes,
    };

    downloadText(
      "who-follows-me-whitelist.json",
      JSON.stringify(payload, null, 2),
      "application/json;charset=utf-8"
    );
    setStatus(
      t(
        `Protegidos e notas salvos (${state.protectedIds.size} protegidos, ${Object.keys(state.notes).length} notas).`,
        `Protected profiles and notes saved (${state.protectedIds.size} protected, ${Object.keys(state.notes).length} notes).`,
        `Protegidos e notas salvos (${state.protectedIds.size} protegidos, ${Object.keys(state.notes).length} notas).`
      ),
      "ok"
    );
  }


  // Importação do arquivo oficial "Baixar suas informações" do Instagram.
  // Tudo é lido localmente: nenhuma requisição é feita à conta neste modo.
  function usernamesFromInstagramEntries(entries) {
    const names = [];
    const seen = new Set();
    (Array.isArray(entries) ? entries : []).forEach((entry) => {
      if (!entry || typeof entry !== "object") return;
      let name = "";
      const list = Array.isArray(entry.string_list_data) ? entry.string_list_data : [];
      for (const item of list) {
        if (item && typeof item.value === "string" && item.value.trim()) {
          name = item.value.trim();
          break;
        }
        if (item && typeof item.href === "string") {
          const m = item.href.match(/instagram\.com\/(?:_u\/)?([A-Za-z0-9._]+)/);
          if (m) { name = m[1]; break; }
        }
      }
      if (!name && typeof entry.title === "string") name = entry.title.trim();
      name = name.replace(/^@/, "").toLowerCase();
      if (name && /^[a-z0-9._]+$/.test(name) && !seen.has(name)) {
        seen.add(name);
        names.push(name);
      }
    });
    return names;
  }

  function parseInstagramDataJson(parsed) {
    if (Array.isArray(parsed)) {
      return { kind: "followers", usernames: usernamesFromInstagramEntries(parsed) };
    }
    if (parsed && typeof parsed === "object") {
      if (Array.isArray(parsed.relationships_following)) {
        return { kind: "following", usernames: usernamesFromInstagramEntries(parsed.relationships_following) };
      }
      if (Array.isArray(parsed.relationships_followers)) {
        return { kind: "followers", usernames: usernamesFromInstagramEntries(parsed.relationships_followers) };
      }
    }
    return null;
  }

  async function readZipTextEntries(arrayBuffer) {
    const view = new DataView(arrayBuffer);
    const bytes = new Uint8Array(arrayBuffer);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= 0 && i >= bytes.length - 66000; i -= 1) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("zip");
    const count = view.getUint16(eocd + 10, true);
    let offset = view.getUint32(eocd + 16, true);
    const decoder = new TextDecoder();
    const entries = [];
    for (let n = 0; n < count; n += 1) {
      if (view.getUint32(offset, true) !== 0x02014b50) break;
      const method = view.getUint16(offset + 10, true);
      const compressedSize = view.getUint32(offset + 20, true);
      const nameLen = view.getUint16(offset + 28, true);
      const extraLen = view.getUint16(offset + 30, true);
      const commentLen = view.getUint16(offset + 32, true);
      const localOffset = view.getUint32(offset + 42, true);
      const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLen));
      offset += 46 + nameLen + extraLen + commentLen;
      if (!/\.json$/i.test(name)) continue;
      if (view.getUint32(localOffset, true) !== 0x04034b50) continue;
      const localNameLen = view.getUint16(localOffset + 26, true);
      const localExtraLen = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLen + localExtraLen;
      const compressed = bytes.subarray(dataStart, dataStart + compressedSize);
      let text = "";
      if (method === 0) {
        text = decoder.decode(compressed);
      } else if (method === 8 && typeof DecompressionStream !== "undefined") {
        const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        text = await new Response(stream).text();
      } else {
        continue;
      }
      entries.push({ name, text });
    }
    return entries;
  }

  function buildUsersFromInstagramFile(followingNames, followerNames) {
    const followerSet = new Set(followerNames);
    return followingNames.map((username) => ({
      id: `file:${username}`,
      username,
      fullName: "",
      profilePic: "",
      isPrivate: false,
      isVerified: false,
      followsViewer: followerSet.has(username),
    }));
  }


  async function copyDiagnostic() {
    const statusEl = ui && ui.overlay ? ui.overlay.querySelector('[data-status="text"]') : null;
    const lines = [
      "Who Follows Me? diagnostic",
      `version: ${APP_VERSION}`,
      `language: ${getCurrentLang()}`,
      `dataSource: ${state.dataSource}`,
      `profilesLoaded: ${state.users.length}`,
      `nonFollowers: ${state.stats.totalNonFollowers}`,
      `protected: ${state.protectedIds.size}`,
      `safeMode: ${Boolean(state.settings.safeMode)}`,
      `speed: ${state.settings.speed}`,
      `lastStatus: ${statusEl ? statusEl.textContent.trim() : ""}`,
      `browser: ${navigator.userAgent}`,
      `generatedAt: ${new Date().toISOString()}`,
    ];
    const text = lines.join("\n");
    try {
      await navigator.clipboard.writeText(text);
    } catch (_) {
      const area = document.createElement("textarea");
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    setStatus(t(
      "Diagnóstico copiado, sem nenhum nome de perfil. Cole ao pedir ajuda.",
      "Diagnostic copied, with no profile names. Paste it when asking for help.",
      "Diagnóstico copiado, sin nombres de perfiles. Pégalo al pedir ayuda."
    ), "ok");
  }

  function importInstagramFile() {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = ".zip,.json,application/zip,application/json";

    input.addEventListener("change", async (event) => {
      const files = Array.from(event.target.files || []);
      if (!files.length) return;
      try {
        setStatus(t("Lendo o arquivo do Instagram no seu computador...", "Reading the Instagram file on your computer...", "Leyendo el archivo de Instagram en tu computadora..."));
        const texts = [];
        for (const file of files) {
          if (/\.zip$/i.test(file.name)) {
            const entries = await readZipTextEntries(await file.arrayBuffer());
            entries.forEach((e) => texts.push(e));
          } else {
            texts.push({ name: file.name, text: await file.text() });
          }
        }
        let following = null;
        let followers = null;
        for (const item of texts) {
          let parsed = null;
          try { parsed = JSON.parse(item.text); } catch (_) { continue; }
          const result = parseInstagramDataJson(parsed);
          if (!result || !result.usernames.length) continue;
          const lower = item.name.toLowerCase().split("/").pop();
          if (lower.includes("following") && !lower.includes("followers")) {
            following = result.usernames;
          } else if (lower.includes("followers")) {
            followers = (followers || []).concat(result.usernames);
          } else if (result.kind === "following") {
            following = result.usernames;
          } else {
            followers = (followers || []).concat(result.usernames);
          }
        }
        if (!following || !followers) {
          throw new Error(t(
            "Não encontrei as listas de seguidores e seguindo nesse arquivo. No Instagram, peça Baixar suas informações em formato JSON e envie o ZIP completo aqui.",
            "I could not find the followers and following lists in that file. On Instagram, request Download your information in JSON format and send the full ZIP here.",
            "No encontré las listas de seguidores y seguidos en ese archivo. En Instagram, pide Descargar tu información en formato JSON y envía el ZIP completo aquí."
          ));
        }
        state.dataSource = "file";
        state.users = buildUsersFromInstagramFile(following, Array.from(new Set(followers)));
        state.totalFollowing = state.users.length;
        state.selected.clear();
        state.lastAnalysisAt = new Date().toISOString();
        state.lastUsers = buildLastUsersSnapshot(state.users);
        rebuildUserIndex();
        computeStats();
        persistState();
        renderList({ resetScroll: true });
        setProgress(1);
        setStatus(t(
          `Arquivo analisado sem tocar na sua conta: ${state.stats.totalNonFollowers} de ${state.users.length} perfis não seguem você de volta. Neste modo ninguém é removido.`,
          `File checked without touching your account: ${state.stats.totalNonFollowers} of ${state.users.length} profiles do not follow you back. In this mode nobody is removed.`,
          `Archivo analizado sin tocar tu cuenta: ${state.stats.totalNonFollowers} de ${state.users.length} perfiles no te siguen de vuelta. En este modo no se elimina a nadie.`
        ), "ok");
      } catch (error) {
        setStatus(String(error && error.message ? error.message : error), "error");
      }
    });

    input.click();
  }

  async function exportBackup() {
    let schedule = null;
    try {
      const stored = await getFromExtensionStorage("wfm_schedule_config");
      schedule = stored.wfm_schedule_config || null;
    } catch (_) {}
    const payload = buildBackupPayload({
      version: APP_VERSION,
      viewerId: state.viewerId,
      totalFollowing: state.totalFollowing,
      settings: state.settings,
      protectedIds: Array.from(state.protectedIds),
      notes: state.notes,
      history: state.history,
      lostFollowers: state.lostFollowers,
      followersSnapshot: state.followersSnapshot,
      unfollowed: Array.from(state.unfollowed),
      lastUsers: state.users.length ? state.users : state.lastUsers,
      schedule,
    });
    downloadText("who-follows-me-backup.json", JSON.stringify(payload, null, 2), "application/json;charset=utf-8");
    setStatus(t(
      `Cópia completa salva: ${payload.history.length} análise(s) no histórico, ${payload.protectedIds.length} protegido(s), ${Object.keys(payload.notes).length} nota(s). Guarde o arquivo para restaurar depois.`,
      `Full backup saved: ${payload.history.length} check(s) in history, ${payload.protectedIds.length} protected, ${Object.keys(payload.notes).length} note(s). Keep the file to restore later.`,
      `Copia completa guardada: ${payload.history.length} análisis en el historial, ${payload.protectedIds.length} protegido(s), ${Object.keys(payload.notes).length} nota(s). Guarda el archivo para restaurar después.`
    ), "ok");
  }

  function importBackupFile() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";

    input.addEventListener("change", async (event) => {
      const file = event.target.files && event.target.files[0];
      if (!file) return;
      try {
        const json = JSON.parse(await file.text());
        const backup = parseBackupPayload(json);
        if (!backup) {
          throw new Error(t("Arquivo inválido. Escolha a cópia completa salva pela extensão (who-follows-me-backup.json).", "Invalid file. Choose the full backup saved by the extension (who-follows-me-backup.json).", "Archivo inválido. Elige la copia completa guardada por la extensión (who-follows-me-backup.json)."));
        }
        if (backup.viewerId && state.viewerId && backup.viewerId !== String(state.viewerId)) {
          const proceed = window.confirm(t(
            "Esta cópia é de outra conta do Instagram. Restaurar mesmo assim? Protegidos e histórico são somados aos atuais.",
            "This backup belongs to another Instagram account. Restore anyway? Protected profiles and history are added to the current ones.",
            "Esta copia es de otra cuenta de Instagram. ¿Restaurar de todos modos? Los protegidos y el historial se suman a los actuales."
          ));
          if (!proceed) return;
        }

        let addedProtected = 0;
        backup.protectedIds.forEach((id) => {
          if (!state.protectedIds.has(id)) { state.protectedIds.add(id); addedProtected += 1; }
        });
        let addedNotes = 0;
        Object.entries(backup.notes).forEach(([id, note]) => {
          if (state.notes[id] !== note) { state.notes[id] = note; addedNotes += 1; }
        });
        const knownHistory = new Set(state.history.map((row) => row.timestamp));
        let addedHistory = 0;
        backup.history.forEach((row) => {
          if (row.timestamp && !knownHistory.has(row.timestamp)) { state.history.push(row); addedHistory += 1; }
        });
        state.history = sanitizeHistoryItems(state.history.slice().sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp))));
        backup.lostFollowers.forEach((lost) => {
          if (!state.lostFollowerIds.has(lost.id)) {
            state.lostFollowers.unshift(lost);
            state.lostFollowerIds.add(lost.id);
          }
        });
        state.lostFollowers = state.lostFollowers.slice(0, 500);
        if (backup.followersSnapshot.length && !state.followersSnapshot.length) {
          state.followersSnapshot = backup.followersSnapshot;
        }
        backup.unfollowed.forEach((id) => state.unfollowed.add(id));
        if (Object.keys(backup.settings).length) {
          state.settings = { ...state.settings, ...backup.settings };
        }
        if (backup.schedule) {
          await setInExtensionStorage({ wfm_schedule_config: backup.schedule });
          sendBackgroundMessage({ action: "save-schedule-config", config: backup.schedule }).catch(() => {});
        }
        if (backup.users.length) {
          state.lastUsers = backup.users;
          if (!state.users.length) {
            state.users = backup.users;
            state.totalFollowing = backup.totalFollowing || backup.users.length;
            state.dataSource = "backup";
            state.selected.clear();
            rebuildUserIndex();
            computeStats();
          }
        }
        persistState();
        rebuildUI();
        setStatus(t(
          `Cópia restaurada: +${addedProtected} protegido(s), +${addedNotes} nota(s), +${addedHistory} análise(s) no histórico. Nada foi removido da sua conta.`,
          `Backup restored: +${addedProtected} protected, +${addedNotes} note(s), +${addedHistory} check(s) in history. Nothing was removed from your account.`,
          `Copia restaurada: +${addedProtected} protegido(s), +${addedNotes} nota(s), +${addedHistory} análisis en el historial. No se eliminó nada de tu cuenta.`
        ), "ok");
      } catch (err) {
        setStatus(t(`Não consegui restaurar a cópia: ${String(err.message || err)}`, `Could not restore the backup: ${String(err.message || err)}`, `No pude restaurar la copia: ${String(err.message || err)}`), "error");
      }
    });

    input.click();
  }

  function importWhitelist() {
    importBackupFile();
  }

  async function showCustomPacingDialog() {
    const cd = state.settings.customDelays;
    const promptHtml = `
      <div style="text-align:left;font-size:13px;line-height:1.5">
        <p style="margin:0 0 10px">${t("Ajuste os intervalos entre ações para equilibrar velocidade e segurança.", "Adjust intervals between actions to balance speed and safety.", "Ajuste los intervalos entre acciones para equilibrar velocidad y seguridad.")}</p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px">
          <label style="font-size:12px"><strong>${t("Pausa mínima entre remoções (ms)", "Shortest pause between removals (ms)", "Pausa mínima entre eliminaciones (ms)")}:</strong>
            <input id="wfm-cfg-min-unfollow" class="wfm-input" type="number" value="${cd.minUnfollowDelay}" min="400" max="10000" style="width:100%;padding:6px;border-radius:6px;margin-top:2px;box-sizing:border-box" />
          </label>
          <label style="font-size:12px"><strong>${t("Pausa máxima entre remoções (ms)", "Longest pause between removals (ms)", "Pausa máxima entre eliminaciones (ms)")}:</strong>
            <input id="wfm-cfg-max-unfollow" class="wfm-input" type="number" value="${cd.maxUnfollowDelay}" min="600" max="15000" style="width:100%;padding:6px;border-radius:6px;margin-top:2px;box-sizing:border-box" />
          </label>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
          <label style="font-size:12px"><strong>${t("Pausar a cada (ações)", "Pause every (actions)", "Pausar cada (acciones)")}:</strong>
            <input id="wfm-cfg-pause-count" class="wfm-input" type="number" value="${cd.pauseEveryCount}" min="0" max="100" placeholder="0 = desativado" style="width:100%;padding:6px;border-radius:6px;margin-top:2px;box-sizing:border-box" />
          </label>
          <label style="font-size:12px"><strong>${t("Duração da pausa (s)", "Pause duration (s)", "Duración de pausa (s)")}:</strong>
            <input id="wfm-cfg-pause-sec" class="wfm-input" type="number" value="${cd.pauseSeconds}" min="5" max="600" style="width:100%;padding:6px;border-radius:6px;margin-top:2px;box-sizing:border-box" />
          </label>
        </div>
      </div>
    `;

    const extractValues = (container) => {
      const minEl = (container || document).querySelector("#wfm-cfg-min-unfollow");
      const maxEl = (container || document).querySelector("#wfm-cfg-max-unfollow");
      const pCountEl = (container || document).querySelector("#wfm-cfg-pause-count");
      const pSecEl = (container || document).querySelector("#wfm-cfg-pause-sec");
      const minU = Number(minEl ? minEl.value : cd.minUnfollowDelay) || 1200;
      const maxU = Number(maxEl ? maxEl.value : cd.maxUnfollowDelay) || 2200;
      const pCount = Number(pCountEl ? pCountEl.value : cd.pauseEveryCount) || 0;
      const pSec = Number(pSecEl ? pSecEl.value : cd.pauseSeconds) || 30;
      return { minU, maxU, pCount, pSec };
    };

    const swalApi = getSwalApi();
    let savedValues = null;

    if (swalApi) {
      const result = await swalApi.fire({
        ...getSwalBaseOptions(),
        title: t("Ajustar Ritmo Personalizado", "Custom Pacing Settings", "Ajustar Ritmo Personalizado"),
        html: promptHtml,
        showCancelButton: true,
        confirmButtonText: t("Salvar Configurações", "Save Settings", "Guardar Configuración"),
        cancelButtonText: t("Cancelar", "Cancel", "Cancelar"),
        preConfirm: () => extractValues(),
      });
      if (result && result.isConfirmed && result.value) {
        savedValues = result.value;
      }
    } else {
      const result = await showFallbackDialog({
        title: t("Ajustar Ritmo Personalizado", "Custom Pacing Settings", "Ajustar Ritmo Personalizado"),
        html: promptHtml,
        showCancel: true,
        confirmText: t("Salvar Configurações", "Save Settings", "Guardar Configuración"),
        cancelText: t("Cancelar", "Cancel", "Cancelar"),
        onConfirm: (dialog) => extractValues(dialog),
      });
      if (result && typeof result === "object") {
        savedValues = result;
      }
    }

    if (savedValues) {
      const { minU, maxU, pCount, pSec } = savedValues;
      state.settings.customDelays.minUnfollowDelay = Math.min(minU, maxU);
      state.settings.customDelays.maxUnfollowDelay = Math.max(minU, maxU);
      state.settings.customDelays.pauseEveryCount = pCount;
      state.settings.customDelays.pauseSeconds = pSec;
      state.settings.speed = "custom";
      if (ui && ui.speed) {
        ui.speed.value = "custom";
      }
      persistState();
      setStatus(t("Ritmo personalizado salvo com sucesso.", "Custom pacing saved successfully.", "Ritmo personalizado guardado con éxito."), "ok");
    }
  }

  async function sendBackgroundMessage(message) {
    try {
      if (!chrome.runtime || !chrome.runtime.id) {
        throw new Error("extension-context-invalidated");
      }
      return await new Promise((resolve, reject) => {
        try {
          chrome.runtime.sendMessage(message, (response) => {
            const err = chrome.runtime.lastError;
            if (err) {
              reject(new Error(err.message || String(err)));
              return;
            }
            resolve(response);
          });
        } catch (e) {
          reject(e);
        }
      });
    } catch (err) {
      const errStr = String(err && err.message ? err.message : err);
      if (errStr.includes("Receiving end does not exist") || errStr.includes("Extension context") || errStr.includes("context-invalidated")) {
        throw new Error(t("A extensão foi atualizada. Por favor, dê F5 (recarregue) na página do Instagram para reconectar.", "The extension was updated. Please reload (F5) the Instagram tab to reconnect.", "La extensión fue actualizada. Por favor, recarga (F5) la pestaña de Instagram para reconectar."));
      }
      throw err;
    }
  }

  async function showBackgroundScanDialog() {
    let cfg = {
      enabled: false,
      frequencyType: "interval",
      intervalHours: 6,
      dailyTime: "09:00",
      weekDays: [1, 3, 5],
      notifyOnUnfollow: true,
      lastRun: null,
    };

    try {
      const resp = await sendBackgroundMessage({ action: "get-schedule-status" });
      if (resp && resp.ok && resp.config) {
        cfg = resp.config;
      }
    } catch (_) {}

    const dayLabels = [
      { day: 0, label: t("Dom", "Sun", "Dom") },
      { day: 1, label: t("Seg", "Mon", "Lun") },
      { day: 2, label: t("Ter", "Tue", "Mar") },
      { day: 3, label: t("Qua", "Wed", "Mié") },
      { day: 4, label: t("Qui", "Thu", "Jue") },
      { day: 5, label: t("Sex", "Fri", "Vie") },
      { day: 6, label: t("Sáb", "Sat", "Sáb") },
    ];

    const isDaySelected = (d) => Array.isArray(cfg.weekDays) && cfg.weekDays.includes(d);

    const lastRunHtml = cfg.lastRun
      ? `<div class="wfm-sched-status-box">
          <strong>${t("Última análise automática", "Last automatic check", "Último análisis automático")}:</strong><br/>
          ${t("Data", "Date", "Fecha")}: ${new Date(cfg.lastRun.timestamp).toLocaleString()}<br/>
          ${t("Status", "Status", "Estado")}: <span style="color:${cfg.lastRun.status === 'success' ? '#23A55A' : '#dc3545'}">${cfg.lastRun.status === 'success' ? t('Sucesso', 'Success', 'Éxito') : t('Falha: ' + (cfg.lastRun.error || 'Erro desconhecido'), 'Failed: ' + (cfg.lastRun.error || 'Unknown error'), 'Fallo: ' + (cfg.lastRun.error || 'Error desconocido'))}</span><br/>
          ${t("Perfis analisados", "Profiles analyzed", "Perfiles analizados")}: ${cfg.lastRun.totalProcessed || 0} | ${t("Novos perdidos", "New lost", "Nuevos perdidos")}: <strong>${cfg.lastRun.newLostCount || 0}</strong>
        </div>`
      : `<div class="wfm-sched-status-box">${t("Nenhuma análise automática foi feita ainda.", "No automatic check has run yet.", "Aún no se hizo ningún análisis automático.")}</div>`;

    const promptHtml = `
      <div style="text-align:left;font-size:13px;line-height:1.5">
        <p style="margin:0 0 12px">${t("A extensão confere sua lista de tempos em tempos e avisa quem deixou de seguir você, mesmo sem abrir o Instagram. Para funcionar, o navegador precisa estar aberto.", "The extension checks your list from time to time and alerts you who unfollowed you, even without opening Instagram. Your browser needs to be open for it to run.", "La extensión revisa tu lista de vez en cuando y avisa quién dejó de seguirte, incluso sin abrir Instagram. El navegador debe estar abierto para funcionar.")}</p>

        <label class="wfm-check" style="margin-bottom:12px;display:flex;align-items:center;padding:8px 10px;border-radius:8px">
          <input type="checkbox" id="wfm-sched-enabled" ${cfg.enabled ? "checked" : ""} />
          <strong style="margin-left:4px">${t("Ativar a análise automática", "Turn on automatic checks", "Activar el análisis automático")}</strong>
        </label>

        <div class="wfm-sched-grid">
          <div>
            <label style="font-size:12px"><strong>${t("Modo de Frequência", "Frequency Mode", "Modo de Frecuencia")}:</strong>
              <select id="wfm-sched-freq" class="wfm-select" style="width:100%;margin-top:4px">
                <option value="interval"${cfg.frequencyType === "interval" ? " selected" : ""}>${t("A cada X horas (Intervalo)", "Every X hours (Interval)", "Cada X horas (Intervalo)")}</option>
                <option value="daily"${cfg.frequencyType === "daily" ? " selected" : ""}>${t("Diário (Horário fixo)", "Daily (Fixed time)", "Diario (Hora fija)")}</option>
                <option value="weekly"${cfg.frequencyType === "weekly" ? " selected" : ""}>${t("Dias específicos da semana", "Specific days of week", "Días específicos de la semana")}</option>
              </select>
            </label>
          </div>

          <div id="wfm-sched-interval-wrap" style="${cfg.frequencyType === 'interval' ? '' : 'display:none'}">
            <label style="font-size:12px"><strong>${t("Intervalo entre análises", "Time between checks", "Intervalo entre análisis")}:</strong>
              <select id="wfm-sched-interval" class="wfm-select" style="width:100%;margin-top:4px">
                <option value="1"${cfg.intervalHours === 1 ? " selected" : ""}>1 ${t("hora", "hour", "hora")}</option>
                <option value="2"${cfg.intervalHours === 2 ? " selected" : ""}>2 ${t("horas", "hours", "horas")}</option>
                <option value="4"${cfg.intervalHours === 4 ? " selected" : ""}>4 ${t("horas", "hours", "horas")}</option>
                <option value="6"${cfg.intervalHours === 6 ? " selected" : ""}>6 ${t("horas", "hours", "horas")}</option>
                <option value="12"${cfg.intervalHours === 12 ? " selected" : ""}>12 ${t("horas", "hours", "horas")}</option>
                <option value="24"${cfg.intervalHours === 24 ? " selected" : ""}>24 ${t("horas", "hours", "horas")}</option>
              </select>
            </label>
          </div>

          <div id="wfm-sched-time-wrap" style="${cfg.frequencyType !== 'interval' ? '' : 'display:none'}">
            <label style="font-size:12px"><strong>${t("Horário da análise", "Check time", "Hora del análisis")}:</strong>
              <input id="wfm-sched-time" class="wfm-input" type="time" value="${cfg.dailyTime || '09:00'}" style="width:100%;margin-top:4px;padding:4px 8px;box-sizing:border-box" />
            </label>
          </div>
        </div>

        <div id="wfm-sched-weekdays-wrap" style="margin-top:10px;${cfg.frequencyType === 'weekly' ? '' : 'display:none'}">
          <label style="font-size:12px"><strong>${t("Dias da semana ativos", "Active weekdays", "Días de la semana activos")}:</strong></label>
          <div class="wfm-sched-weekdays">
            ${dayLabels.map(({ day, label }) => `
              <button type="button" class="wfm-sched-day${isDaySelected(day) ? ' is-selected' : ''}" data-day="${day}">${label}</button>
            `).join("")}
          </div>
        </div>

        <div style="margin-top:12px">
          <label class="wfm-check" s        <div id="wfm-sched-status-container">
          ${lastRunHtml}
        </div>

        <div id="wfm-sched-progress-wrap" style="display:none;margin-top:12px;padding:10px;border-radius:8px;border:1px solid #c7d7ea;background:#edf4fc">
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:11.5px;margin-bottom:6px">
            <span id="wfm-sched-progress-text" style="font-weight:600;color:#1e3a8a">⏳ Conectando ao Instagram...</span>
            <strong id="wfm-sched-progress-timer" style="font-family:monospace;font-size:12px;color:#2563eb">00:00s</strong>
          </div>
          <div style="height:7px;border-radius:999px;background:#cbd5e1;overflow:hidden">
            <div id="wfm-sched-progress-bar" style="width:10%;height:100%;background:linear-gradient(90deg, #3b82f6, #10b981);border-radius:999px;transition:width 300ms ease"></div>
          </div>
        </div>

        <div style="margin-top:12px;text-align:right">
          <button type="button" id="wfm-sched-test-btn" class="wfm-btn wfm-btn-mini" style="font-size:11px">${t("⚡ Fazer uma análise automática agora", "⚡ Run an automatic check now", "⚡ Hacer un análisis automático ahora")}</button>
        </div>
      </div>
    `;

    const result = await showFallbackDialog({
      title: t("⏰ Aviso de seguidor perdido", "⏰ Lost follower alerts", "⏰ Aviso de seguidor perdido"),
      html: promptHtml,
      showCancel: true,
      confirmText: t("Salvar Agendamento", "Save Schedule", "Guardar Programación"),
      cancelText: t("Cancelar", "Cancel", "Cancelar"),
      onOpen: (dialog) => {
        const freqSelect = dialog.querySelector("#wfm-sched-freq");
        const intervalWrap = dialog.querySelector("#wfm-sched-interval-wrap");
        const timeWrap = dialog.querySelector("#wfm-sched-time-wrap");
        const weekdaysWrap = dialog.querySelector("#wfm-sched-weekdays-wrap");
        const testBtn = dialog.querySelector("#wfm-sched-test-btn");
        const progressWrap = dialog.querySelector("#wfm-sched-progress-wrap");
        const progressText = dialog.querySelector("#wfm-sched-progress-text");
        const progressTimer = dialog.querySelector("#wfm-sched-progress-timer");
        const progressBar = dialog.querySelector("#wfm-sched-progress-bar");
        const statusContainer = dialog.querySelector("#wfm-sched-status-container");

        if (freqSelect) {
          freqSelect.addEventListener("change", () => {
            const val = freqSelect.value;
            if (intervalWrap) intervalWrap.style.display = val === "interval" ? "" : "none";
            if (timeWrap) timeWrap.style.display = val !== "interval" ? "" : "none";
            if (weekdaysWrap) weekdaysWrap.style.display = val === "weekly" ? "" : "none";
          });
        }

        dialog.querySelectorAll(".wfm-sched-day").forEach((btn) => {
          btn.addEventListener("click", () => {
            btn.classList.toggle("is-selected");
          });
        });

        if (testBtn) {
          testBtn.addEventListener("click", async () => {
            testBtn.disabled = true;
            testBtn.textContent = t("⏳ Analisando sua lista...", "⏳ Checking your list...", "⏳ Analizando tu lista...");

            if (progressWrap) {
              progressWrap.style.display = "block";
            }
            if (progressText) {
              progressText.textContent = t("⏳ Começando a análise automática...", "⏳ Starting the automatic check...", "⏳ Comenzando el análisis automático...");
            }
            if (progressBar) {
              progressBar.style.width = "15%";
              progressBar.style.background = "linear-gradient(90deg, #3b82f6, #10b981)";
            }

            const startTime = Date.now();
            let timerInterval = null;
            if (progressTimer) {
              progressTimer.textContent = "00:00s";
              timerInterval = setInterval(() => {
                const elapsedSec = Math.floor((Date.now() - startTime) / 1000);
                const mm = String(Math.floor(elapsedSec / 60)).padStart(2, "0");
                const ss = String(elapsedSec % 60).padStart(2, "0");
                progressTimer.textContent = `${mm}:${ss}s`;
              }, 1000);
            }

            const onProgressMessage = (msg) => {
              if (msg && msg.action === "scan-progress-update") {
                if (progressText && msg.text) {
                  progressText.textContent = msg.text;
                }
                if (progressBar && msg.page) {
                  const estPercent = Math.min(92, 15 + msg.page * 15);
                  progressBar.style.width = `${estPercent}%`;
                }
              }
            };

            chrome.runtime.onMessage.addListener(onProgressMessage);

            try {
              const res = await sendBackgroundMessage({ action: "run-manual-background-scan" });
              if (timerInterval) {
                clearInterval(timerInterval);
              }
              chrome.runtime.onMessage.removeListener(onProgressMessage);

              const elapsedTotalSec = Math.max(1, Math.round((Date.now() - startTime) / 1000));

              if (res && res.ok) {
                if (progressBar) {
                  progressBar.style.width = "100%";
                  progressBar.style.background = "#10b981";
                }
                const lr = (res.config && res.config.lastRun) || {};
                const total = lr.totalProcessed || 0;
                const lost = lr.newLostCount || 0;
                if (progressText) {
                  progressText.textContent = `✓ ${t("Concluído em", "Done in", "Completado en")} ${elapsedTotalSec}s (${total} ${t("analisados", "analyzed", "analizados")}, ${lost} ${t("novos perdidos", "new lost", "nuevos perdidos")})`;
                }

                if (statusContainer && lr.timestamp) {
                  statusContainer.innerHTML = `
                    <div class="wfm-sched-status-box">
                      <strong>${t("Última análise automática", "Last automatic check", "Último análisis automático")}:</strong><br/>
                      ${t("Data", "Date", "Fecha")}: ${new Date(lr.timestamp).toLocaleString()}<br/>
                      ${t("Status", "Status", "Estado")}: <span style="color:#23A55A">${t("Sucesso", "Success", "Éxito")}</span><br/>
                      ${t("Perfis analisados", "Profiles analyzed", "Perfiles analizados")}: ${total} | ${t("Novos perdidos", "New lost", "Nuevos perdidos")}: <strong>${lost}</strong>
                    </div>
                  `;
                }

                setStatus(t("Análise automática concluída!", "Automatic check finished!", "¡Análisis automático concluido!"), "ok");
                testBtn.textContent = t("✓ Análise concluída", "✓ Check done", "✓ Análisis concluido");
              } else {
                if (timerInterval) clearInterval(timerInterval);
                chrome.runtime.onMessage.removeListener(onProgressMessage);
                const errMsg = res && res.error ? res.error : "Erro no processamento";
                if (progressText) progressText.textContent = `❌ ${errMsg}`;
                if (progressBar) progressBar.style.background = "#dc3545";
                setStatus(t(`A análise automática falhou (${errMsg}). Confira se você está logado no Instagram e tente de novo.`, `The automatic check failed (${errMsg}). Make sure you are signed in to Instagram and try again.`, `El análisis automático falló (${errMsg}). Comprueba que iniciaste sesión en Instagram e inténtalo de nuevo.`), "error");
                testBtn.textContent = t("Erro na análise", "Check error", "Error en el análisis");
              }
            } catch (err) {
              if (timerInterval) clearInterval(timerInterval);
              chrome.runtime.onMessage.removeListener(onProgressMessage);
              const errMsg = String(err.message || err);
              if (progressText) progressText.textContent = `❌ ${errMsg}`;
              if (progressBar) progressBar.style.background = "#dc3545";
              setStatus(t(`Não consegui começar a análise (${errMsg}). Tente de novo em alguns segundos.`, `Could not start the check (${errMsg}). Try again in a few seconds.`, `No pude comenzar el análisis (${errMsg}). Inténtalo de nuevo en unos segundos.`), "error");
              testBtn.textContent = t("Erro na análise", "Check error", "Error en el análisis");
            }

            window.setTimeout(() => {
              testBtn.disabled = false;
              testBtn.textContent = t("⚡ Fazer uma análise automática agora", "⚡ Run an automatic check now", "⚡ Hacer un análisis automático ahora");
            }, 4000);
          });
        }
      },
      onConfirm: (dialog) => {
        const enabled = Boolean(dialog.querySelector("#wfm-sched-enabled")?.checked);
        const frequencyType = dialog.querySelector("#wfm-sched-freq")?.value || "interval";
        const intervalHours = Number(dialog.querySelector("#wfm-sched-interval")?.value) || 6;
        const dailyTime = dialog.querySelector("#wfm-sched-time")?.value || "09:00";
        const notifyOnUnfollow = Boolean(dialog.querySelector("#wfm-sched-notify")?.checked);

        const activeDays = [];
        dialog.querySelectorAll(".wfm-sched-day.is-selected").forEach((btn) => {
          activeDays.push(Number(btn.getAttribute("data-day")));
        });

        return {
          enabled,
          frequencyType,
          intervalHours,
          dailyTime,
          weekDays: activeDays.length ? activeDays : [1, 3, 5],
          notifyOnUnfollow,
        };
      },
    });

    if (result && typeof result === "object") {
      try {
        await sendBackgroundMessage({ action: "save-schedule-config", config: result });
        setStatus(
          result.enabled
            ? t("Análise automática ativada! Você será avisado quando alguém deixar de seguir você.", "Automatic checks on! You will be alerted when someone unfollows you.", "¡Análisis automático activado! Te avisaremos cuando alguien deje de seguirte.")
            : t("Análise automática desativada.", "Automatic checks off.", "Análisis automático desactivado."),
          "ok"
        );
      } catch (err) {
        setStatus(t(`Falha ao salvar agendamento (${String(err.message || err)}).`, `Failed to save schedule (${String(err.message || err)}).`, `Error al guardar programación (${String(err.message || err)}).`), "error");
      }
    }
  }

  function showInsightsModal() {
    const total = state.users.length;
    if (!total) {
      setStatus(t("Faça a análise primeiro para ver o resumo da conta.", "Run the check first to see your account summary.", "Haz el análisis primero para ver el resumen de tu cuenta."), "warn");
      return;
    }

    const nonFollowers = state.users.filter((u) => !u.followsViewer).length;
    const mutuals = state.users.filter((u) => u.followsViewer).length;
    const mutualRatio = total ? Math.round((mutuals / total) * 100) : 0;
    const nonFollowerRatio = 100 - mutualRatio;
    const protectedCount = state.protectedIds.size;
    const notesCount = Object.keys(state.notes).length;
    const lostCount = state.lostFollowers.length;
    const verifiedCount = state.users.filter((u) => u.isVerified).length;
    const privateCount = state.users.filter((u) => u.isPrivate).length;
    const noPicCount = state.users.filter((u) => isDefaultAvatar(u.profilePic)).length;

    let healthClass = "is-high";
    let healthTitle = t("Quase todos seguem você de volta", "Almost everyone follows you back", "Casi todos te siguen de vuelta");
    let healthDesc = t("A maior parte das pessoas que você segue também te segue de volta.", "Most people you follow also follow you back.", "La mayoría de las personas que sigues também te siguen de vuelta.");

    if (mutualRatio < 45) {
      healthClass = "is-low";
      healthTitle = t("Poucos seguem você de volta", "Few people follow you back", "Pocos te siguen de vuelta");
      healthDesc = t("Muitos perfis não te seguem de volta. Uma limpeza pode otimizar seu feed.", "Many profiles don't follow you back. Cleaning up can optimize your feed.", "Muchos perfiles no te siguen de vuelta. Una limpieza puede optimizar tu feed.");
    } else if (mutualRatio < 70) {
      healthClass = "is-medium";
      healthTitle = t("Metade segue você de volta", "About half follow you back", "La mitad te sigue de vuelta");
      healthDesc = t("Bom equilíbrio entre amigos mútuos e perfis que você apenas acompanha.", "Good balance between mutual friends and profiles you just follow.", "Buen equilibrio entre amigos mutuos y perfiles que solo sigues.");
    }

    const historyRows = state.history.slice(-30);
    const historyDiff = historyRows.length > 1
      ? diffHistoryEntries(historyRows[historyRows.length - 2], historyRows[historyRows.length - 1])
      : null;
    const fmtDate = (value) => {
      const d = new Date(value);
      return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(getLocale());
    };
    const signed = (n) => (n > 0 ? "+" + n : String(n));
    const historyHtml = historyRows.length
      ? `<div class="wfm-insights-chart-box wfm-history-box">
          <h3>📈 ${t("Histórico das suas análises", "Your check history", "Historial de tus análisis")}</h3>
          <p class="wfm-history-note">${t("Guardado só neste navegador, separado por conta. Cada análise nova vira um ponto no gráfico.", "Saved only in this browser, separately per account. Each new check adds a point to the chart.", "Guardado solo en este navegador, separado por cuenta. Cada análisis nuevo añade un punto al gráfico.")}</p>
          <svg class="wfm-history-chart" viewBox="0 0 320 110" role="img" aria-label="${t("Gráfico do histórico", "History chart", "Gráfico del historial")}">
            <polyline points="${historyChartPoints(historyRows, "totalFollowing", 320, 110)}" fill="none" stroke="#5865F2" stroke-width="2.5" />
            <polyline points="${historyChartPoints(historyRows, "totalFollowersBack", 320, 110)}" fill="none" stroke="#23A55A" stroke-width="2.5" />
            <polyline points="${historyChartPoints(historyRows, "totalNonFollowers", 320, 110)}" fill="none" stroke="#dc3545" stroke-width="2.5" />
          </svg>
          <div class="wfm-history-legend">
            <span><i style="background:#5865F2"></i>${t("Seguindo", "Following", "Siguiendo")}</span>
            <span><i style="background:#23A55A"></i>${t("Seguem de volta", "Follow back", "Te siguen")}</span>
            <span><i style="background:#dc3545"></i>${t("Não seguem de volta", "Don't follow back", "No te siguen")}</span>
          </div>
          ${historyDiff ? `<p class="wfm-history-note">${t("Desde a análise anterior", "Since the previous check", "Desde el análisis anterior")}: ${t("seguindo", "following", "siguiendo")} ${signed(historyDiff.followingDelta)} · ${t("seguem de volta", "follow back", "te siguen")} ${signed(historyDiff.followersBackDelta)} · ${t("não seguem", "don't follow", "no te siguen")} ${signed(historyDiff.nonFollowersDelta)}</p>
          ${historyDiff.entered.length ? `<p class="wfm-history-note">${t("Entraram na lista de quem não segue de volta", "Joined the don't-follow-back list", "Entraron en la lista de quienes no te siguen")}: ${historyDiff.entered.slice(0, 20).map((u) => "@" + escapeHTML(u)).join(", ")}${historyDiff.entered.length > 20 ? "…" : ""}</p>` : ""}
          ${historyDiff.left.length ? `<p class="wfm-history-note">${t("Saíram dessa lista", "Left that list", "Salieron de esa lista")}: ${historyDiff.left.slice(0, 20).map((u) => "@" + escapeHTML(u)).join(", ")}${historyDiff.left.length > 20 ? "…" : ""}</p>` : ""}` : `<p class="wfm-history-note">${t("Faça outra análise depois para ver o que mudou entre uma e outra.", "Run another check later to see what changed between them.", "Haz otro análisis después para ver qué cambió entre uno y otro.")}</p>`}
          <ul class="wfm-history-list">${historyRows.slice(-6).reverse().map((row) => `<li><span>${escapeHTML(fmtDate(row.timestamp))}</span><strong>${row.totalFollowing}</strong><span>${t("seguindo", "following", "siguiendo")} · ${row.totalFollowersBack} ${t("de volta", "back", "de vuelta")} · ${row.totalNonFollowers} ${t("não seguem", "don't follow", "no siguen")}</span></li>`).join("")}</ul>
        </div>`
      : "";

    const existing = document.querySelector(".wfm-insights-backdrop");
    if (existing) {
      existing.remove();
    }

    const backdrop = document.createElement("div");
    backdrop.className = "wfm-insights-backdrop";
    if (isDarkModeActive()) {
      backdrop.classList.add("wfm-theme-dark");
    }

    backdrop.innerHTML = `
      <div class="wfm-insights-box">
        <div class="wfm-insights-head">
          <h2>📊 ${t("Resumo da sua conta", "Your account summary", "Resumen de tu cuenta")}</h2>
          <button class="wfm-close" type="button" data-insights-close>x</button>
        </div>
        <div class="wfm-insights-body">
          <div class="wfm-insights-health ${healthClass}">
            <div class="wfm-insights-health-text">
              <strong>${healthTitle}</strong>
              <small>${healthDesc}</small>
            </div>
            <div class="wfm-insights-health-rate">${mutualRatio}%</div>
          </div>

          <div class="wfm-insights-grid">
            <div class="wfm-insights-card">
              <span>${t("Total Seguindo", "Total Following", "Total Siguiendo")}</span>
              <strong>${total}</strong>
            </div>
            <div class="wfm-insights-card">
              <span>${t("Não Te Seguem", "Don't Follow", "No Te Siguen")}</span>
              <strong style="color:#dc3545">${nonFollowers}</strong>
            </div>
            <div class="wfm-insights-card">
              <span>${t("Seguem de Volta", "Follow Back", "Te Siguen")}</span>
              <strong style="color:#23A55A">${mutuals}</strong>
            </div>
            <div class="wfm-insights-card">
              <span>${t("Unfollowers", "Lost Followers", "Perdidos")}</span>
              <strong style="color:#f59e0b">${lostCount}</strong>
            </div>
            <div class="wfm-insights-card">
              <span>${t("Protegidos", "Protected", "Protegidos")}</span>
              <strong>${protectedCount}</strong>
            </div>
            <div class="wfm-insights-card">
              <span>${t("Com Nota", "With Note", "Con Nota")}</span>
              <strong>${notesCount}</strong>
            </div>
            <div class="wfm-insights-card">
              <span>${t("Sem Foto", "No Pic", "Sin Foto")}</span>
              <strong>${noPicCount}</strong>
            </div>
            <div class="wfm-insights-card">
              <span>${t("Verificados", "Verified", "Verificados")}</span>
              <strong>${verifiedCount}</strong>
            </div>
          </div>

          <div class="wfm-insights-charts">
            <div class="wfm-insights-chart-box">
              <h3>🤝 ${t("Relação de Conexão", "Connection Relationship", "Relación de Conexión")}</h3>
              <div class="wfm-insights-bar-row">
                <div class="wfm-insights-bar-labels">
                  <span>${t("Seguem de Volta", "Follow Back", "Te Siguen")}</span>
                  <strong>${mutualRatio}% (${mutuals})</strong>
                </div>
                <div class="wfm-insights-bar-track">
                  <div class="wfm-insights-bar-fill" style="width:${mutualRatio}%;background:#23A55A"></div>
                </div>
              </div>
              <div class="wfm-insights-bar-row">
                <div class="wfm-insights-bar-labels">
                  <span>${t("Não Te Seguem", "Don't Follow", "No Te Siguen")}</span>
                  <strong>${nonFollowerRatio}% (${nonFollowers})</strong>
                </div>
                <div class="wfm-insights-bar-track">
                  <div class="wfm-insights-bar-fill" style="width:${nonFollowerRatio}%;background:#dc3545"></div>
                </div>
              </div>
            </div>

            <div class="wfm-insights-chart-box">
              <h3>🛡️ ${t("Tipos de Conta", "Account Types", "Tipos de Cuenta")}</h3>
              <div class="wfm-insights-bar-row">
                <div class="wfm-insights-bar-labels">
                  <span>${t("Contas Privadas", "Private Accounts", "Cuentas Privadas")}</span>
                  <strong>${total ? Math.round((privateCount / total) * 100) : 0}% (${privateCount})</strong>
                </div>
                <div class="wfm-insights-bar-track">
                  <div class="wfm-insights-bar-fill" style="width:${total ? Math.round((privateCount / total) * 100) : 0}%;background:#5865F2"></div>
                </div>
              </div>
              <div class="wfm-insights-bar-row">
                <div class="wfm-insights-bar-labels">
                  <span>${t("Sem Foto (Fantasma)", "Default Avatar", "Sin Foto")}</span>
                  <strong>${total ? Math.round((noPicCount / total) * 100) : 0}% (${noPicCount})</strong>
                </div>
                <div class="wfm-insights-bar-track">
                  <div class="wfm-insights-bar-fill" style="width:${total ? Math.round((noPicCount / total) * 100) : 0}%;background:#f59e0b"></div>
                </div>
              </div>
            </div>
          </div>
          ${historyHtml}
        </div>
        <div class="wfm-insights-foot">
          <button class="wfm-btn" type="button" data-insights-export>${t("Exportar Resumo", "Export Summary", "Exportar Resumen")}</button>
          <button class="wfm-btn wfm-btn-primary" type="button" data-insights-close>${t("Fechar", "Close", "Cerrar")}</button>
        </div>
      </div>
    `;

    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop || e.target.closest("[data-insights-close]")) {
        backdrop.remove();
      }
      if (e.target.closest("[data-insights-export]")) {
        const payload = {
          generatedAt: new Date().toISOString(),
          totalFollowing: total,
          nonFollowers,
          mutualFollowers: mutuals,
          reciprocityRate: `${mutualRatio}%`,
          lostFollowersCount: lostCount,
          protectedCount,
          notesCount,
          privateAccountsCount: privateCount,
          verifiedAccountsCount: verifiedCount,
          defaultAvatarAccountsCount: noPicCount,
          history: historyRows,
        };
        downloadText("who-follows-me-insights.json", JSON.stringify(payload, null, 2), "application/json;charset=utf-8");
        setStatus(t("Resumo da conta exportado com sucesso.", "Account summary exported successfully.", "Resumen de la cuenta exportado con éxito."), "ok");
      }
    });

    document.body.appendChild(backdrop);
  }

  function handleAction(action) {
    if (action === "toggle-theme") {
      toggleTheme();
      return;
    }

    if (action === "export-whitelist") {
      exportWhitelist();
      return;
    }

    if (action === "copy-diagnostic") {
      copyDiagnostic();
      return;
    }

    if (action === "import-instagram-file") {
      importInstagramFile();
      return;
    }

    if (action === "import-whitelist" || action === "import-backup") {
      importBackupFile();
      return;
    }

    if (action === "export-backup") {
      exportBackup();
      return;
    }

    if (action === "open-side-panel") {
      sendBackgroundMessage({ action: "open-side-panel" })
        .then((res) => {
          if (res && res.ok) {
            setStatus(t("Painel lateral aberto com a lista da última análise.", "Side panel opened with the last check list.", "Panel lateral abierto con la lista del último análisis."), "ok");
          } else {
            setStatus(t("Não consegui abrir o painel lateral daqui. Abra pelo botão de painel lateral do navegador e escolha Who Follows Me?.", "Could not open the side panel from here. Open it with the browser side panel button and choose Who Follows Me?.", "No pude abrir el panel lateral desde aquí. Ábrelo con el botón de panel lateral del navegador y elige Who Follows Me?."), "error");
          }
        })
        .catch(() => {
          setStatus(t("Não consegui abrir o painel lateral daqui. Abra pelo botão de painel lateral do navegador e escolha Who Follows Me?.", "Could not open the side panel from here. Open it with the browser side panel button and choose Who Follows Me?.", "No pude abrir el panel lateral desde aquí. Ábrelo con el botón de panel lateral del navegador y elige Who Follows Me?."), "error");
        });
      return;
    }

    if (action === "custom-pacing") {
      showCustomPacingDialog();
      return;
    }

    if (action === "schedule-scan") {
      showBackgroundScanDialog();
      return;
    }

    if (action === "stop") {
      state.stopRequested = true;
      setStatus(t("Parada solicitada. Aguarde a página atual finalizar.", "Stop requested. Wait for the current page to finish.", "Parada solicitada. Espere a que finalice la página actual."));
      return;
    }

    if (action === "refresh") {
      clearAll({ preserveStatus: true });
      loadData();
      return;
    }

    if (action === "session-report") {
      showSessionReport();
      return;
    }

    if (action === "session-reset") {
      resetSessionReportWithConfirm();
      return;
    }

    if (action === "export-csv") {
      const visible = getFilteredUsers();
      downloadText("who-follows-me.csv", toCSV(visible), "text/csv;charset=utf-8");
      setStatus(t(`Planilha CSV exportada com ${visible.length} perfil(is) visível(is).`, `CSV spreadsheet exported with ${visible.length} visible profile(s).`, `Hoja CSV exportada con ${visible.length} perfil(es) visible(s).`), "ok");
      return;
    }

    if (action === "export-xlsx") {
      const visible = getFilteredUsers();
      downloadBytes(
        "who-follows-me.xlsx",
        buildXlsxBytes(buildSpreadsheetRows(visible, state.protectedIds, state.notes)),
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      );
      setStatus(t(`Planilha Excel exportada com ${visible.length} perfil(is) visível(is).`, `Excel spreadsheet exported with ${visible.length} visible profile(s).`, `Hoja de Excel exportada con ${visible.length} perfil(es) visible(s).`), "ok");
      return;
    }

    if (action === "export-txt") {
      const visible = getFilteredUsers();
      downloadText("who-follows-me.txt", toTXT(visible, {
        followsBack: t("segue você de volta", "follows you back", "te sigue de vuelta"),
        doesNotFollowBack: t("não segue você de volta", "does not follow you back", "no te sigue de vuelta"),
      }), "text/plain;charset=utf-8");
      setStatus(t(`Lista em texto exportada com ${visible.length} perfil(is) visível(is).`, `Text list exported with ${visible.length} visible profile(s).`, `Lista en texto exportada con ${visible.length} perfil(es) visible(s).`), "ok");
      return;
    }

    if (action === "export-json") {
      downloadText(
        "who-follows-me.json",
        JSON.stringify(buildExportPayload(), null, 2),
        "application/json;charset=utf-8"
      );
      setStatus(t("JSON exportado.", "JSON exported.", "JSON exportado."), "ok");
      return;
    }

    if (action === "select-visible") {
      getFilteredUsers().forEach((user) => {
        const check = evaluateUnfollowEligibility(user, {
          includeSafeMode: false,
          includeCooldown: false,
          includeAlreadyRemoved: true,
        });
        if (check.ok) {
          state.selected.add(user.id);
        }
      });
      renderList();
      return;
    }

    if (action === "select-safe-batch") {
      state.selected.clear();
      let picked = 0;
      const filtered = getFilteredUsers();
      for (let i = 0; i < filtered.length && picked < 15; i += 1) {
        const user = filtered[i];
        const check = evaluateUnfollowEligibility(user, {
          includeSafeMode: false,
          includeCooldown: false,
          includeAlreadyRemoved: true,
        });
        if (check.ok) {
          state.selected.add(user.id);
          picked += 1;
        }
      }
      renderList();
      setStatus(
        t(
          `Lote seguro: ${picked} perfil(is) selecionado(s).`,
          `Safe batch: ${picked} profile(s) selected.`,
          `Lote seguro: ${picked} perfil(es) seleccionado(s).`
        ),
        "ok"
      );
      return;
    }

    if (action === "clear-selection") {
      state.selected.clear();
      renderList();
      return;
    }

    if (action === "bulk-protect") {
      const ids = Array.from(state.selected);
      if (!ids.length) {
        return;
      }
      ids.forEach((id) => state.protectedIds.add(id));
      state.selected.clear();
      persistState();
      renderList();
      setStatus(
        t(
          `${ids.length} perfil(is) adicionado(s) à lista protegida.`,
          `${ids.length} profile(s) added to protected whitelist.`,
          `${ids.length} perfil(es) añadido(s) a la lista protegida.`
        ),
        "ok"
      );
      return;
    }

    if (action === "bulk-unprotect") {
      const ids = Array.from(state.selected);
      if (!ids.length) {
        return;
      }
      ids.forEach((id) => state.protectedIds.delete(id));
      state.selected.clear();
      persistState();
      renderList();
      setStatus(
        t(
          `${ids.length} perfil(is) desprotegido(s) com sucesso.`,
          `${ids.length} profile(s) unprotected successfully.`,
          `${ids.length} perfil(es) desprotegido(s) con éxito.`
        ),
        "ok"
      );
      return;
    }

    if (action === "open-insights") {
      showInsightsModal();
      return;
    }

    if (action === "copy-usernames") {
      copyUsernames();
      return;
    }

    if (action === "copy-selected") {
      copySelectedUsernames();
      return;
    }

    if (action === "retry-failed") {
      retryFailedQueue();
      return;
    }

    if (action === "unfollow-selected") {
      if (!state.loading) {
        state.stopRequested = false;
        bulkUnfollowSelected();
      }
    }
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function randomBetween(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }

  function escapeHTML(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function cssEscape(value) {
    if (window.CSS && typeof window.CSS.escape === "function") {
      return window.CSS.escape(String(value));
    }
    return String(value).replace(/[^a-zA-Z0-9_-]/g, "\\$&");
  }

  document.addEventListener("keydown", (event) => {
    if (event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const activeTag = document.activeElement ? document.activeElement.tagName.toLowerCase() : "";
      if (activeTag !== "input" && activeTag !== "textarea" && activeTag !== "select") {
        if (ui && ui.search && document.body.contains(ui.search)) {
          event.preventDefault();
          ui.search.focus();
          ui.search.select();
        }
      }
    } else if (event.key === "Escape") {
      const hasInlineDialog = document.querySelector(".wfm-inline-dialog-backdrop");
      const hasInsights = document.querySelector(".wfm-insights-backdrop");
      if (hasInsights) {
        hasInsights.remove();
        return;
      }
      if (!hasInlineDialog && typeof cleanup === "function") {
        cleanup();
      }
    }
  });

  renderList();
  updateActionButtons();
  updateStats();
  updateQuickMenuPosition();
  startCooldownWatcher();
  maybeShowPreventiveWarning();

  // Limpa badge do ícone ao abrir o painel da extensão
  sendBackgroundMessage({ action: "update-badge", lostCount: 0 }).catch(() => {});

  if (!state.viewerId) {
    setStatus(
      t(
        "Não foi possível identificar sessão do Instagram. Abra instagram.com logado e tente novamente.",
        "Could not identify Instagram session. Open instagram.com logged in and try again.",
        "No se pudo identificar la sesión de Instagram. Abra instagram.com con sesión iniciada y vuelva a intentarlo."
      ),
      "error"
    );
  } else if (state.resumeData && state.resumeData.users.length) {
    setStatus(t("Você tem uma análise interrompida para retomar.", "You have an interrupted check to resume.", "Tienes un análisis interrumpido para retomar."));
    showOnboardingIfNeeded();
    showResumeBannerIfNeeded();
  } else {
    setStatus(t("Iniciando carregamento automático...", "Starting automatic loading...", "Iniciando carga automática..."));
    showOnboardingIfNeeded();
    loadData();
  }
})();
