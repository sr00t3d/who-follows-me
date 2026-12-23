// Painel lateral: mostra a lista da última análise salva localmente.
// Nenhuma requisição ao Instagram é feita aqui; analisar/remover continua
// no painel principal, dentro da aba do Instagram.
(function initSidePanel() {
  const TEXT = {
    pt: {
      subtitle: "Lista da última análise, salva no seu navegador.",
      open: "Analisar no Instagram",
      copy: "Copiar visíveis",
      copied: (n) => `${n} @usuário(s) copiado(s).`,
      account: "Conta",
      search: "Buscar @usuário ou nome...",
      filters: { nonfollowers: "Não te seguem", followers_back: "Te seguem", lost: "Perdidos", protected: "Protegidos", verified: "Verificados", private: "Privados", noPic: "Sem foto", all: "Todos" },
      followsBack: "segue de volta",
      notFollows: "não segue de volta",
      lost: "deixou de seguir",
      protectedTag: "protegido",
      verifiedTag: "verificado",
      privateTag: "privado",
      noName: "Sem nome",
      emptyTitle: "Nenhuma análise salva ainda.",
      emptyText: "Abra o Instagram, clique no ícone da extensão e faça uma análise. A lista aparece aqui e fica visível ao lado da página.",
      noMatch: "Nenhum perfil com essa busca ou filtro.",
      status: (visible, total, date) => `${visible} de ${total} perfil(is)${date ? " · última análise em " + date : ""}`,
      showingFirst: (n) => `Mostrando os primeiros ${n}. Use a busca para encontrar o resto.`,
      footer: "Para remover alguém, use o painel principal na aba do Instagram, com as pausas de segurança.",
    },
    en: {
      subtitle: "Last check list, saved in your browser.",
      open: "Check on Instagram",
      copy: "Copy visible",
      copied: (n) => `${n} @username(s) copied.`,
      account: "Account",
      search: "Search @username or name...",
      filters: { nonfollowers: "Don't follow back", followers_back: "Follow you", lost: "Lost", protected: "Protected", verified: "Verified", private: "Private", noPic: "No pic", all: "All" },
      followsBack: "follows you back",
      notFollows: "does not follow back",
      lost: "unfollowed you",
      protectedTag: "protected",
      verifiedTag: "verified",
      privateTag: "private",
      noName: "No name",
      emptyTitle: "No saved check yet.",
      emptyText: "Open Instagram, click the extension icon and run a check. The list shows up here and stays visible next to the page.",
      noMatch: "No profile matches this search or filter.",
      status: (visible, total, date) => `${visible} of ${total} profile(s)${date ? " · last check on " + date : ""}`,
      showingFirst: (n) => `Showing the first ${n}. Use search to find the rest.`,
      footer: "To remove someone, use the main panel in the Instagram tab, with the safety pauses.",
    },
    es: {
      subtitle: "Lista del último análisis, guardada en tu navegador.",
      open: "Analizar en Instagram",
      copy: "Copiar visibles",
      copied: (n) => `${n} @usuario(s) copiado(s).`,
      account: "Cuenta",
      search: "Buscar @usuario o nombre...",
      filters: { nonfollowers: "No te siguen", followers_back: "Te siguen", lost: "Perdidos", protected: "Protegidos", verified: "Verificados", private: "Privados", noPic: "Sin foto", all: "Todos" },
      followsBack: "te sigue de vuelta",
      notFollows: "no te sigue de vuelta",
      lost: "dejó de seguirte",
      protectedTag: "protegido",
      verifiedTag: "verificado",
      privateTag: "privado",
      noName: "Sin nombre",
      emptyTitle: "Aún no hay análisis guardado.",
      emptyText: "Abre Instagram, haz clic en el icono de la extensión y haz un análisis. La lista aparece aquí y queda visible junto a la página.",
      noMatch: "Ningún perfil con esa búsqueda o filtro.",
      status: (visible, total, date) => `${visible} de ${total} perfil(es)${date ? " · último análisis el " + date : ""}`,
      showingFirst: (n) => `Mostrando los primeros ${n}. Usa la búsqueda para encontrar el resto.`,
      footer: "Para eliminar a alguien, usa el panel principal en la pestaña de Instagram, con las pausas de seguridad.",
    },
  };

  const els = {
    subtitle: document.getElementById("sp-subtitle"),
    open: document.getElementById("sp-open"),
    copy: document.getElementById("sp-copy"),
    accountWrap: document.getElementById("sp-account-wrap"),
    accountLabel: document.getElementById("sp-account-label"),
    account: document.getElementById("sp-account"),
    search: document.getElementById("sp-search"),
    filters: document.getElementById("sp-filters"),
    status: document.getElementById("sp-status"),
    list: document.getElementById("sp-list"),
    footer: document.getElementById("sp-footer"),
  };

  let accounts = [];
  let currentKey = "";
  let activeFilter = "nonfollowers";
  let lang = "pt";
  const RENDER_LIMIT = 500;

  function text() { return TEXT[lang] || TEXT.pt; }
  function escapeHTML(value) {
    return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
  }
  function safePic(value) {
    try {
      const url = new URL(String(value || ""));
      return url.protocol === "https:" ? url.href : "";
    } catch (_) { return ""; }
  }
  function isDefaultAvatar(url) {
    if (!url) return true;
    const lower = String(url).toLowerCase();
    return lower.includes("44884218_345707102882519") || lower.includes("default_profile_pic") || lower.includes("null");
  }
  function currentAccount() {
    return accounts.find((a) => a.key === currentKey) || accounts[0] || null;
  }

  function visibleUsers(account) {
    if (!account) return [];
    const term = els.search.value.trim().toLowerCase();
    const protectedIds = new Set(account.protectedIds || []);
    const lostIds = new Set((account.lostFollowers || []).map((u) => String(u.id)));
    let users = account.lastUsers || [];
    if (activeFilter === "lost") {
      const byId = new Map(users.map((u) => [String(u.id), u]));
      users = (account.lostFollowers || []).map((lost) => byId.get(String(lost.id)) || { ...lost, followsViewer: false });
    }
    return users.filter((user) => {
      if (activeFilter === "nonfollowers" && user.followsViewer) return false;
      if (activeFilter === "followers_back" && !user.followsViewer) return false;
      if (activeFilter === "protected" && !protectedIds.has(user.id)) return false;
      if (activeFilter === "verified" && !user.isVerified) return false;
      if (activeFilter === "private" && !user.isPrivate) return false;
      if (activeFilter === "noPic" && !isDefaultAvatar(user.profilePic)) return false;
      if (activeFilter === "lost" && !lostIds.has(String(user.id))) return false;
      if (!term) return true;
      return String(user.username || "").toLowerCase().includes(term) || String(user.fullName || "").toLowerCase().includes(term);
    });
  }

  function render() {
    const t = text();
    document.documentElement.lang = lang === "pt" ? "pt-BR" : lang;
    els.subtitle.textContent = t.subtitle;
    els.open.textContent = t.open;
    els.copy.textContent = t.copy;
    els.accountLabel.textContent = t.account;
    els.search.placeholder = t.search;
    els.footer.textContent = t.footer;
    els.filters.innerHTML = Object.entries(t.filters).map(([key, label]) =>
      `<button type="button" data-filter="${key}" class="${key === activeFilter ? "is-active" : ""}" aria-pressed="${key === activeFilter}">${escapeHTML(label)}</button>`
    ).join("");

    const account = currentAccount();
    els.accountWrap.hidden = accounts.length < 2;
    if (accounts.length >= 2) {
      els.account.innerHTML = accounts.map((a) =>
        `<option value="${escapeHTML(a.key)}" ${a.key === currentKey ? "selected" : ""}>${escapeHTML(a.label)}</option>`
      ).join("");
    }

    if (!account || !(account.lastUsers || []).length) {
      els.status.textContent = "";
      els.list.innerHTML = `<div class="sp-empty"><strong>${escapeHTML(t.emptyTitle)}</strong><br />${escapeHTML(t.emptyText)}</div>`;
      return;
    }

    const users = visibleUsers(account);
    const date = account.lastAnalysisAt ? new Date(account.lastAnalysisAt).toLocaleString(lang === "pt" ? "pt-BR" : lang === "es" ? "es-ES" : "en-US") : "";
    els.status.textContent = t.status(users.length, (account.lastUsers || []).length, date)
      + (users.length > RENDER_LIMIT ? " " + t.showingFirst(RENDER_LIMIT) : "");
    if (!users.length) {
      els.list.innerHTML = `<div class="sp-empty">${escapeHTML(t.noMatch)}</div>`;
      return;
    }
    const protectedIds = new Set(account.protectedIds || []);
    const lostIds = new Set((account.lostFollowers || []).map((u) => String(u.id)));
    const notes = account.notes || {};
    els.list.innerHTML = users.slice(0, RENDER_LIMIT).map((user) => {
      const pic = safePic(user.profilePic);
      const initial = escapeHTML(String(user.username || "?").charAt(0).toUpperCase());
      const tags = [];
      tags.push(user.followsViewer
        ? `<span class="sp-tag is-ok">${escapeHTML(t.followsBack)}</span>`
        : `<span class="sp-tag is-danger">${escapeHTML(t.notFollows)}</span>`);
      if (lostIds.has(String(user.id))) tags.push(`<span class="sp-tag is-danger">${escapeHTML(t.lost)}</span>`);
      if (protectedIds.has(user.id)) tags.push(`<span class="sp-tag is-ok">${escapeHTML(t.protectedTag)}</span>`);
      if (user.isVerified) tags.push(`<span class="sp-tag">${escapeHTML(t.verifiedTag)}</span>`);
      if (user.isPrivate) tags.push(`<span class="sp-tag">${escapeHTML(t.privateTag)}</span>`);
      if (notes[user.id]) tags.push(`<span class="sp-tag">${escapeHTML(notes[user.id])}</span>`);
      return `<a class="sp-row" href="https://www.instagram.com/${encodeURIComponent(user.username || "")}/" target="_blank" rel="noopener noreferrer">
        ${pic ? `<img src="${escapeHTML(pic)}" alt="" data-initial="${initial}" loading="lazy" />` : `<span class="sp-avatar">${initial}</span>`}
        <span class="sp-row-main"><strong>@${escapeHTML(user.username || "")}</strong><small>${escapeHTML(user.fullName || t.noName)}</small><span class="sp-tags">${tags.join("")}</span></span>
      </a>`;
    }).join("");
  }

  async function load() {
    const all = await chrome.storage.local.get(null);
    accounts = Object.entries(all || {})
      .filter(([key]) => key.startsWith("wfm_dashboard_state_v3:"))
      .map(([key, raw]) => {
        try {
          const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
          return { key, label: key.split(":").slice(1).join(":"), ...parsed };
        } catch (_) { return null; }
      })
      .filter(Boolean)
      .sort((a, b) => Number(b.savedAt || 0) - Number(a.savedAt || 0));
    if (!accounts.some((a) => a.key === currentKey)) {
      currentKey = accounts.length ? accounts[0].key : "";
    }
    const account = currentAccount();
    const savedLang = account && account.settings && account.settings.language;
    if (["pt", "en", "es"].includes(savedLang)) lang = savedLang;
    render();
  }

  els.filters.addEventListener("click", (event) => {
    const btn = event.target.closest("button[data-filter]");
    if (!btn) return;
    activeFilter = btn.getAttribute("data-filter");
    render();
  });
  els.search.addEventListener("input", render);
  els.account.addEventListener("change", () => { currentKey = els.account.value; load(); });
  els.list.addEventListener("error", (event) => {
    const img = event.target;
    if (img && img.tagName === "IMG") {
      const fallback = document.createElement("span");
      fallback.className = "sp-avatar";
      fallback.textContent = img.dataset.initial || "?";
      img.replaceWith(fallback);
    }
  }, true);
  els.open.addEventListener("click", () => {
    chrome.runtime.sendMessage({ action: "open-instagram-panel" }).catch(() => {});
  });
  els.copy.addEventListener("click", async () => {
    const users = visibleUsers(currentAccount());
    if (!users.length) return;
    const textToCopy = users.map((u) => "@" + u.username).join("\n");
    try { await navigator.clipboard.writeText(textToCopy); } catch (_) {}
    els.status.textContent = text().copied(users.length);
  });
  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener(() => { load(); });
  }
  load();
})();
