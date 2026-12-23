// Who Follows Me? - Background Service Worker (Manifest V3)

const ALARM_NAME = "wfm_background_auto_scan";

// Fallback do app id e ASBD id da web do Instagram (atualizado Out/2026: "359341").
const IG_WEB_APP_ID_FALLBACK = "936619743392459";
const IG_ASBD_ID = "359341";
const BG_FRIENDSHIPS_PAGE_SIZE = 200;
const BG_FRIENDSHIPS_PAGE_SAFETY_LIMIT = 1000;
const BG_FRIENDSHIP_STATUS_BATCH = 200;

function injectIntoTab(tabId) {
  chrome.scripting.insertCSS({
    files: ["contentScript.css"],
    target: { tabId },
  });

  chrome.scripting.executeScript({
    files: ["contentScript.js"],
    target: { tabId },
  });
}

function safeProfilePicUrl(value) {
  try {
    const parsed = new URL(String(value || ""));
    return parsed.protocol === "https:" ? parsed.href : "";
  } catch (_) {
    return "";
  }
}

function isInstagramUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") {
    return false;
  }

  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" && (parsed.hostname === "instagram.com" || parsed.hostname === "www.instagram.com");
  } catch (_) {
    return false;
  }
}

chrome.action.onClicked.addListener(async (tab) => {
  const onInstagram = isInstagramUrl(tab && tab.url);

  if (onInstagram) {
    injectIntoTab(tab.id);
    return;
  }

  const created = await chrome.tabs.create({ url: "https://www.instagram.com" });

  const listener = (tabId, changeInfo) => {
    if (tabId === created.id && changeInfo.status === "complete") {
      injectIntoTab(created.id);
      chrome.tabs.onUpdated.removeListener(listener);
    }
  };

  chrome.tabs.onUpdated.addListener(listener);
});

/* ==========================================================================
   Background Scheduler & Intelligent Auto-Scan Engine
   ========================================================================== */

const DEFAULT_SCHEDULE_CONFIG = {
  enabled: false,
  frequencyType: "interval", // 'interval' | 'daily' | 'weekly'
  intervalHours: 6,
  dailyTime: "09:00",
  weekDays: [1, 3, 5], // 0=Sun, 1=Mon, ..., 6=Sat
  notifyOnUnfollow: true,
  lastRun: null,
};

async function getScheduleConfig() {
  try {
    const data = await chrome.storage.local.get(["wfm_schedule_config"]);
    return { ...DEFAULT_SCHEDULE_CONFIG, ...(data.wfm_schedule_config || {}) };
  } catch (_) {
    return { ...DEFAULT_SCHEDULE_CONFIG };
  }
}

async function saveScheduleConfig(config) {
  const merged = { ...DEFAULT_SCHEDULE_CONFIG, ...config };
  await chrome.storage.local.set({ wfm_schedule_config: merged });
  await applySchedulerAlarm(merged);
  return merged;
}

function calculateNextRunMs(config) {
  const now = new Date();

  if (config.frequencyType === "interval") {
    const hours = Math.max(1, Number(config.intervalHours) || 6);
    return Date.now() + hours * 3600 * 1000;
  }

  const [targetH, targetM] = String(config.dailyTime || "09:00")
    .split(":")
    .map((v) => Number(v) || 0);

  if (config.frequencyType === "daily") {
    const next = new Date(now);
    next.setHours(targetH, targetM, 0, 0);
    if (next.getTime() <= now.getTime()) {
      next.setDate(next.getDate() + 1);
    }
    return next.getTime();
  }

  if (config.frequencyType === "weekly") {
    const allowedDays = Array.isArray(config.weekDays) && config.weekDays.length ? config.weekDays : [1];
    for (let dayOffset = 0; dayOffset < 8; dayOffset += 1) {
      const candidate = new Date(now);
      candidate.setDate(candidate.getDate() + dayOffset);
      candidate.setHours(targetH, targetM, 0, 0);

      if (allowedDays.includes(candidate.getDay()) && candidate.getTime() > now.getTime()) {
        return candidate.getTime();
      }
    }
  }

  return Date.now() + 6 * 3600 * 1000;
}

async function applySchedulerAlarm(config) {
  await chrome.alarms.clear(ALARM_NAME);

  if (!config || !config.enabled) {
    return;
  }

  const nextRunMs = calculateNextRunMs(config);
  const delayMinutes = Math.max(1, (nextRunMs - Date.now()) / 60000);

  chrome.alarms.create(ALARM_NAME, {
    delayInMinutes: delayMinutes,
  });
}

async function updateExtensionBadge(lostCount) {
  try {
    if (lostCount > 0) {
      chrome.action.setBadgeText({ text: String(lostCount) });
      chrome.action.setBadgeBackgroundColor({ color: "#dc3545" });
    } else {
      chrome.action.setBadgeText({ text: "" });
    }
  } catch (_) {}
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomBetween(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

async function runBackgroundScan() {
  const config = await getScheduleConfig();
  const startedAt = new Date().toISOString();

  let viewerId = "";
  let csrfToken = "";

  try {
    // Busca página inicial do Instagram para extrair sessão e tokens
    const homeRes = await fetch("https://www.instagram.com/", {
      credentials: "include",
      mode: "cors",
    });

    if (!homeRes.ok) {
      throw new Error(`HTTP ${homeRes.status} ao acessar Instagram`);
    }

    const homeHtml = await homeRes.text();
    const vMatch = homeHtml.match(/\\?"viewerId\\?":\\?"(\w+)\\?"/i);
    viewerId = vMatch ? vMatch[1] : "";

    const csrfMatch = homeHtml.match(/(?<="csrf_token":").+?(?=")/i);
    csrfToken = csrfMatch ? csrfMatch[0] : "";

    if (!viewerId) {
      throw new Error("Sessão do Instagram não identificada (faça login na web)");
    }

    const scopedKey = `wfm_dashboard_state_v3_${viewerId}`;
    const stored = await chrome.storage.local.get([scopedKey]);
    let persistedState = {};
    if (stored[scopedKey]) {
      try {
        persistedState = JSON.parse(stored[scopedKey]);
      } catch (_) {}
    }

    const previousSnapshot = Array.isArray(persistedState.followersSnapshot) ? persistedState.followersSnapshot : [];
    let lostFollowers = Array.isArray(persistedState.lostFollowers) ? persistedState.lostFollowers : [];
    const lostFollowerIds = new Set(lostFollowers.map((u) => String(u.id)));

    // Coleta silenciosa: o antigo endpoint GraphQL por query_hash passou a
    // responder 200 OK com edges vazias, então as listas agora vêm dos
    // endpoints REST privados usados pela própria interface do Instagram.
    const currentFollowers = [];
    let pageCount = 0;

    function notifyProgress(customText) {
      try {
        chrome.runtime.sendMessage({
          action: "scan-progress-update",
          page: pageCount,
          totalFound: currentFollowers.length,
          text: customText || "",
        }).catch(() => {});
      } catch (_) {}
    }

    async function bgFetchFriendshipsPage(kind, maxId) {
      let url = `https://www.instagram.com/api/v1/friendships/${encodeURIComponent(
        String(viewerId)
      )}/${kind}/?count=${BG_FRIENDSHIPS_PAGE_SIZE}`;

      if (maxId) {
        url += `&max_id=${encodeURIComponent(maxId)}`;
      }

      const res = await fetch(url, {
        headers: {
          "X-Ig-App-Id": IG_WEB_APP_ID_FALLBACK,
          "X-Asbd-Id": IG_ASBD_ID,
          "X-Requested-With": "XMLHttpRequest",
          ...(csrfToken ? { "X-Csrftoken": csrfToken } : {}),
        },
        credentials: "include",
        mode: "cors",
      });

      if (!res.ok) {
        throw new Error(`REST ${kind} HTTP ${res.status}`);
      }

      return res.json();
    }

    async function bgFetchFriendshipStatuses(ids) {
      try {
        const res = await fetch("https://www.instagram.com/api/v1/friendships/show_many/", {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            ...(csrfToken ? { "X-Csrftoken": csrfToken } : {}),
          },
          credentials: "include",
          mode: "cors",
          body: new URLSearchParams({
            ids: ids.join(","),
            include_mutual_follow_status: "false",
          }).toString(),
        });

        if (!res.ok) {
          return null;
        }

        const json = await res.json();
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

    notifyProgress("Conectando e iniciando leitura da lista...");

    // 1) Lista de quem você segue
    {
      let bgHasNext = true;
      let bgMaxId = "";

      while (bgHasNext && pageCount < BG_FRIENDSHIPS_PAGE_SAFETY_LIMIT) {
        pageCount += 1;
        const page = await bgFetchFriendshipsPage("following", bgMaxId);
        const pageUsers = Array.isArray(page && page.users) ? page.users : [];

        pageUsers.forEach((node) => {
          const id = node ? String(node.pk || node.id || "") : "";
          if (!id || currentFollowers.some((u) => u.id === id)) {
            return;
          }
          currentFollowers.push({
            id,
            username: String((node && node.username) || ""),
            fullName: String((node && node.full_name) || ""),
            profilePic: safeProfilePicUrl(node && node.profile_pic_url),
            followsViewer: false,
          });
        });

        bgHasNext = Boolean(page) && page.has_more !== false && Boolean(page.next_max_id);
        bgMaxId = page && page.next_max_id ? page.next_max_id : "";

        notifyProgress(`Buscando perfis seguidos... Página ${pageCount} (${currentFollowers.length} perfis)`);

        if (bgHasNext) {
          await sleep(randomBetween(1200, 2000));
        }
      }
    }

    // 2) Detecta quem segue de volta (show_many com fallback de paginação)
    {
      const bgFollowedIds = currentFollowers.map((u) => u.id);
      let bgMutualIds = null;

      if (bgFollowedIds.length) {
        bgMutualIds = new Map();
        for (let i = 0; i < bgFollowedIds.length && bgMutualIds; i += BG_FRIENDSHIP_STATUS_BATCH) {
          const chunkMap = await bgFetchFriendshipStatuses(bgFollowedIds.slice(i, i + BG_FRIENDSHIP_STATUS_BATCH));
          if (!chunkMap) {
            bgMutualIds = null;
          } else {
            chunkMap.forEach((value, key) => bgMutualIds.set(key, value));
          }
        }
      }

      if (!bgMutualIds && bgFollowedIds.length) {
        const bgFollowerIds = new Set();
        let bgFollowerHasNext = true;
        let bgFollowerMaxId = "";

        while (bgFollowerHasNext && pageCount < BG_FRIENDSHIPS_PAGE_SAFETY_LIMIT) {
          pageCount += 1;
          const page = await bgFetchFriendshipsPage("followers", bgFollowerMaxId);
          const pageUsers = Array.isArray(page && page.users) ? page.users : [];

          pageUsers.forEach((node) => {
            const id = node ? String(node.pk || node.id || "") : "";
            if (id) {
              bgFollowerIds.add(id);
            }
          });

          bgFollowerHasNext = Boolean(page) && page.has_more !== false && Boolean(page.next_max_id);
          bgFollowerMaxId = page && page.next_max_id ? page.next_max_id : "";

          notifyProgress(`Detectando quem segue de volta... Página ${pageCount} (${bgFollowerIds.size} seguidores lidos)`);

          if (bgFollowerHasNext) {
            await sleep(randomBetween(1200, 2000));
          }
        }

        bgMutualIds = new Map();
        bgFollowerIds.forEach((id) => bgMutualIds.set(id, true));
      }

      if (bgMutualIds) {
        currentFollowers.forEach((user) => {
          if (bgMutualIds.has(user.id)) {
            user.followsViewer = Boolean(bgMutualIds.get(user.id));
          }
        });
      }
    }

    // Processa os que seguem o usuário
    const currentFollowersBack = currentFollowers.filter((u) => u.followsViewer);
    const currentFollowerIdSet = new Set(currentFollowersBack.map((u) => u.id));
    const newLostList = [];

    if (previousSnapshot.length > 0) {
      previousSnapshot.forEach((oldFollower) => {
        if (oldFollower && oldFollower.id && !currentFollowerIdSet.has(oldFollower.id)) {
          if (!lostFollowerIds.has(oldFollower.id)) {
            lostFollowerIds.add(oldFollower.id);
            const lostItem = {
              id: oldFollower.id,
              username: oldFollower.username,
              fullName: oldFollower.fullName,
              profilePic: oldFollower.profilePic,
              lostAt: Date.now(),
            };
            lostFollowers.unshift(lostItem);
            newLostList.push(lostItem);
          }
        }
      });
      lostFollowers = lostFollowers.slice(0, 500);
    }

    // Salva novo estado
    persistedState.followersSnapshot = currentFollowersBack.map((u) => ({
      id: u.id,
      username: u.username,
      fullName: u.fullName,
      profilePic: u.profilePic,
    }));
    persistedState.lostFollowers = lostFollowers;

    await chrome.storage.local.set({ [scopedKey]: JSON.stringify(persistedState) });
    await updateExtensionBadge(lostFollowers.length);

    // Dispara notificação se houver novos unfollowers
    if (newLostList.length > 0 && config.notifyOnUnfollow) {
      const names = newLostList.slice(0, 3).map((u) => `@${u.username}`).join(", ");
      const extra = newLostList.length > 3 ? ` e mais ${newLostList.length - 3}` : "";
      chrome.notifications.create({
        type: "basic",
        iconUrl: "icon128.png",
        title: "Who Follows Me? - Alguém deixou de seguir você",
        message: `${newLostList.length} pessoa(s) deixaram de te seguir: ${names}${extra}`,
        priority: 2,
      });
    }

    // Atualiza log da execução
    config.lastRun = {
      timestamp: startedAt,
      status: "success",
      totalProcessed: currentFollowers.length,
      newLostCount: newLostList.length,
      totalLostCount: lostFollowers.length,
      error: "",
    };
    await chrome.storage.local.set({ wfm_schedule_config: config });
  } catch (err) {
    config.lastRun = {
      timestamp: startedAt,
      status: "error",
      totalProcessed: 0,
      newLostCount: 0,
      totalLostCount: 0,
      error: String(err.message || err),
    };
    await chrome.storage.local.set({ wfm_schedule_config: config });
  } finally {
    // Reagenda próximo ciclo
    if (config.enabled) {
      await applySchedulerAlarm(config);
    }
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm && alarm.name === ALARM_NAME) {
    runBackgroundScan();
  }
});

chrome.runtime.onInstalled.addListener(async () => {
  const config = await getScheduleConfig();
  if (config.enabled) {
    await applySchedulerAlarm(config);
  }
});

chrome.runtime.onStartup.addListener(async () => {
  const config = await getScheduleConfig();
  if (config.enabled) {
    await applySchedulerAlarm(config);
  }
});

// Executa o unfollow diretamente no MAIN world da aba do Instagram para enviar
// Origin/Referer/Sec-Fetch-Site legítimos da página + tokens fb_dtsg/lsd/jazoest
// e X-ASBD-ID atualizado ("359341").
async function mainWorldUnfollowInPage(targetUserId, targetUsername) {
  function getCookie(name) {
    const value = `; ${document.cookie || ""}`;
    const parts = value.split(`; ${name}=`);
    if (parts.length !== 2) return "";
    return decodeURIComponent(parts.pop().split(";").shift() || "");
  }

  function calcJazoest(dtsg) {
    let sum = 0;
    for (let i = 0; i < dtsg.length; i += 1) {
      sum += dtsg.charCodeAt(i);
    }
    return `2${sum}`;
  }

  function extractTokensFromHtml(html) {
    if (!html) return null;
    const dtsgMatch =
      /"DTSGInitialData",\[\],\{"token":"([^"]+)"/.exec(html) ||
      /"dtsg":\{"token":"([^"]+)"/.exec(html);
    const lsdMatch = /"LSD",\[\],\{"token":"([^"]+)"/.exec(html);
    const revMatch = /"client_revision":(\d+)/.exec(html);
    const fbDtsg = dtsgMatch ? dtsgMatch[1] : "";
    const lsd = lsdMatch ? lsdMatch[1] : "";
    if (!fbDtsg && !lsd) return null;
    return {
      fbDtsg,
      lsd,
      revision: revMatch ? revMatch[1] : "",
    };
  }

  async function resolveSessionTokens() {
    if (window.__wfmSessionTokens && window.__wfmSessionTokens.fbDtsg) {
      return window.__wfmSessionTokens;
    }
    try {
      const req = window.require;
      if (typeof req === "function") {
        let fbDtsg = "";
        let lsd = "";
        let revision = "";
        try { fbDtsg = (req("DTSGInitialData") && req("DTSGInitialData").token) || ""; } catch (_) {}
        if (!fbDtsg) {
          try { fbDtsg = (req("DTSG") && typeof req("DTSG").getToken === "function" && req("DTSG").getToken()) || ""; } catch (_) {}
        }
        try { lsd = (req("LSD") && req("LSD").token) || ""; } catch (_) {}
        try { revision = String((req("SiteData") && req("SiteData").client_revision) || ""); } catch (_) {}
        if (fbDtsg) {
          window.__wfmSessionTokens = { fbDtsg, lsd, revision };
          return window.__wfmSessionTokens;
        }
      }
    } catch (_) {}

    let parsed = extractTokensFromHtml(document.documentElement ? document.documentElement.innerHTML : "");
    if (!parsed || !parsed.fbDtsg) {
      try {
        const homeRes = await fetch("https://www.instagram.com/", { credentials: "same-origin" });
        const homeHtml = await homeRes.text();
        parsed = extractTokensFromHtml(homeHtml);
      } catch (_) {}
    }
    if (parsed && parsed.fbDtsg) {
      window.__wfmSessionTokens = parsed;
    }
    return parsed || { fbDtsg: "", lsd: "", revision: "" };
  }

  function findFriendshipStatus(node) {
    if (!node || typeof node !== "object") return null;
    if (node.friendship_status && typeof node.friendship_status === "object") {
      return node.friendship_status;
    }
    const keys = Object.keys(node);
    for (let i = 0; i < keys.length; i += 1) {
      const found = findFriendshipStatus(node[keys[i]]);
      if (found) return found;
    }
    return null;
  }

  if (!window.__wfmWebSessionId) {
    window.__wfmWebSessionId = [0, 0, 0]
      .map(() => Math.random().toString(36).slice(2, 8).padEnd(6, "0"))
      .join(":");
  }

  let wwwClaim = "0";
  try {
    wwwClaim = sessionStorage.getItem("www-claim-v2") || "0";
  } catch (_) {}

  function rememberClaim(res) {
    try {
      const nextClaim = res.headers.get("x-ig-set-www-claim");
      if (nextClaim) {
        sessionStorage.setItem("www-claim-v2", nextClaim);
      }
    } catch (_) {}
  }

  const csrftoken = getCookie("csrftoken");
  const viewerId = getCookie("ds_user_id");
  const tokens = await resolveSessionTokens();

  const baseHeaders = {
    "X-IG-App-ID": "936619743392459",
    "X-ASBD-ID": "359341",
    "X-IG-WWW-Claim": wwwClaim,
    "X-Web-Session-ID": window.__wfmWebSessionId,
    "X-Requested-With": "XMLHttpRequest",
    "Accept": "*/*",
    "Content-Type": "application/x-www-form-urlencoded",
    ...(csrftoken ? { "X-CSRFToken": csrftoken } : {}),
    ...(tokens.revision ? { "X-Instagram-AJAX": String(tokens.revision) } : {}),
  };

  // 1) Endpoint primário atual do botão Unfollow da web do Instagram (Out/2026+)
  const destroyParams = new URLSearchParams({
    container_module: "profile",
    nav_chain: "PolarisProfilePostsTabRoot:profilePage:1:via_cold_start",
    user_id: String(targetUserId),
  });
  if (tokens.fbDtsg) {
    destroyParams.set("jazoest", calcJazoest(tokens.fbDtsg));
    destroyParams.set("fb_dtsg", tokens.fbDtsg);
  }

  const candidates = [
    {
      kind: "destroy",
      url: `https://www.instagram.com/api/v1/friendships/destroy/${encodeURIComponent(String(targetUserId))}/`,
      headers: baseHeaders,
      body: destroyParams.toString(),
    },
  ];

  // 2) Fallback GraphQL Relay (usePolarisUnfollowMutation) com fb_dtsg e lsd reais
  if (tokens.fbDtsg || tokens.lsd) {
    const gqlParams = new URLSearchParams({
      av: viewerId || "0",
      __user: "0",
      __a: "1",
      fb_api_caller_class: "RelayModern",
      fb_api_req_friendly_name: "usePolarisUnfollowMutation",
      variables: JSON.stringify({ target_user_id: String(targetUserId), container_module: "profile" }),
      server_timestamps: "true",
      doc_id: "27789106940691111",
    });
    if (tokens.fbDtsg) {
      gqlParams.set("fb_dtsg", tokens.fbDtsg);
      gqlParams.set("jazoest", calcJazoest(tokens.fbDtsg));
    }
    if (tokens.lsd) {
      gqlParams.set("lsd", tokens.lsd);
    }
    candidates.push({
      kind: "api_graphql",
      url: "https://www.instagram.com/api/graphql",
      headers: {
        ...baseHeaders,
        "X-FB-Friendly-Name": "usePolarisUnfollowMutation",
        ...(tokens.lsd ? { "X-FB-LSD": tokens.lsd } : {}),
      },
      body: gqlParams.toString(),
    });
  }

  let lastDetail = "unfollow_failed";
  let lastStatus = 0;

  for (let i = 0; i < candidates.length; i += 1) {
    const c = candidates[i];
    try {
      const res = await fetch(c.url, {
        method: "POST",
        headers: c.headers,
        body: c.body,
        credentials: "same-origin",
      });
      rememberClaim(res);
      lastStatus = res.status;
      const raw = await res.text().catch(() => "");
      let data = null;
      try {
        data = JSON.parse(raw.replace(/^for \(;;\);/, ""));
      } catch (_) {}

      const errorText =
        JSON.stringify((data && (data.errors || data.error)) || "") +
        ` ${(data && data.message) || ""} ${(data && data.feedback_message) || ""} ${(data && data.errorSummary) || ""}`;

      if (
        res.status === 429 ||
        (data && (data.spam === true || data.feedback_required === true || data.challenge_url)) ||
        /feedback_required|checkpoint|challenge_required|action_blocked|try again later|rate limit/i.test(errorText)
      ) {
        return {
          outcome: "blocked",
          status: res.status,
          reason: /challenge|checkpoint/i.test(errorText)
            ? "challenge_required"
            : res.status === 429
            ? "rate_limited"
            : "feedback_required",
          detail: `HTTP ${res.status}: ${errorText.trim().slice(0, 200)}`,
        };
      }

      if (res.ok && data && !data.errors && !data.error) {
        const fs = findFriendshipStatus(data);
        if (fs && fs.following === false) {
          return { outcome: "unfollowed", status: res.status, kind: c.kind, detail: "confirmed" };
        }
        if (data.status === "ok" || (data.data && data.data.xdt_destroy_friendship)) {
          // Caso friendship_status venha omitido, confirma na lista se username estiver disponível
          if (viewerId && targetUsername) {
            try {
              const checkUrl = `https://www.instagram.com/api/v1/friendships/${encodeURIComponent(viewerId)}/following/?count=12&query=${encodeURIComponent(targetUsername)}&search_surface=follow_list_page`;
              const checkRes = await fetch(checkUrl, { credentials: "same-origin", headers: baseHeaders });
              if (checkRes.ok) {
                const checkJson = await checkRes.json();
                const stillThere = Array.isArray(checkJson && checkJson.users) && checkJson.users.some(
                  (u) => String(u.pk || u.pk_id || u.id || "") === String(targetUserId)
                );
                if (stillThere) {
                  lastDetail = `${c.kind}: HTTP ${res.status} respondeu ok mas conta permanece em seguindo`;
                  continue;
                }
              }
            } catch (_) {}
          }
          return { outcome: "unfollowed", status: res.status, kind: c.kind, detail: "ok" };
        }
      }

      lastDetail = `${c.kind} HTTP ${res.status}: ${data ? JSON.stringify(data).slice(0, 180) : raw.slice(0, 140)}`;
    } catch (err) {
      lastDetail = `${c.kind} exception: ${String(err)}`;
    }
  }

  return { outcome: "failed", status: lastStatus, detail: lastDetail };
}

// Mensageria com a interface (contentScript.js)
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== "object") {
    return false;
  }

  // Só contextos da própria extensão podem falar com o background.
  if (!sender || sender.id !== chrome.runtime.id) {
    return false;
  }

  if (message.action === "main-world-unfollow") {
    const tabId = sender && sender.tab && sender.tab.id;
    const tabUrl = sender && sender.tab && sender.tab.url;
    if (!tabId || !isInstagramUrl(tabUrl)) {
      sendResponse({ ok: false, outcome: "failed", detail: "Aba do Instagram inválida" });
      return false;
    }

    chrome.scripting
      .executeScript({
        target: { tabId },
        world: "MAIN",
        func: mainWorldUnfollowInPage,
        args: [String(message.userId || ""), String(message.username || "")],
      })
      .then((results) => {
        const res = results && results[0] && results[0].result;
        if (!res) {
          sendResponse({ ok: false, outcome: "failed", detail: "Sem retorno do MAIN world" });
          return;
        }
        sendResponse({ ok: res.outcome === "unfollowed", ...res });
      })
      .catch((err) => {
        sendResponse({ ok: false, outcome: "failed", detail: String(err && err.message ? err.message : err) });
      });

    return true;
  }

  if (message.action === "get-schedule-status") {
    getScheduleConfig()
      .then((cfg) => sendResponse({ ok: true, config: cfg }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (message.action === "save-schedule-config") {
    saveScheduleConfig(message.config)
      .then((cfg) => sendResponse({ ok: true, config: cfg }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (message.action === "run-manual-background-scan") {
    (async () => {
      try {
        await runBackgroundScan();
        const cfg = await getScheduleConfig();
        sendResponse({ ok: true, config: cfg });
      } catch (err) {
        sendResponse({ ok: false, error: String(err.message || err) });
      }
    })();
    return true;
  }

  if (message.action === "open-side-panel") {
    (async () => {
      try {
        const tabId = sender && sender.tab && sender.tab.id;
        if (chrome.sidePanel && typeof chrome.sidePanel.open === "function" && tabId) {
          await chrome.sidePanel.open({ tabId });
          sendResponse({ ok: true });
          return;
        }
        if (chrome.sidebarAction && typeof chrome.sidebarAction.open === "function") {
          await chrome.sidebarAction.open();
          sendResponse({ ok: true });
          return;
        }
        sendResponse({ ok: false, error: "side-panel-unavailable" });
      } catch (err) {
        sendResponse({ ok: false, error: String(err && err.message ? err.message : err) });
      }
    })();
    return true;
  }

  if (message.action === "open-instagram-panel") {
    (async () => {
      try {
        const tabs = await chrome.tabs.query({ url: "https://www.instagram.com/*" });
        const existing = (tabs || []).find((tab) => isInstagramUrl(tab.url));
        if (existing) {
          await chrome.tabs.update(existing.id, { active: true });
          if (existing.windowId && chrome.windows && chrome.windows.update) {
            await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
          }
          injectIntoTab(existing.id);
        } else {
          const created = await chrome.tabs.create({ url: "https://www.instagram.com" });
          const listener = (tabId, changeInfo) => {
            if (tabId === created.id && changeInfo.status === "complete") {
              injectIntoTab(created.id);
              chrome.tabs.onUpdated.removeListener(listener);
            }
          };
          chrome.tabs.onUpdated.addListener(listener);
        }
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: String(err && err.message ? err.message : err) });
      }
    })();
    return true;
  }

  if (message.action === "update-badge") {
    updateExtensionBadge(Number(message.lostCount) || 0)
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  return false;
});
