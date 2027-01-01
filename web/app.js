(function () {
  const APP_VERSION = "1.1.0";
  const UI_VERSION = "1.4.1";

  // Legacy keys preserved intact
  const CACHE_KEY = "leegoal_hub_cache_v1";
  const READ_KEY = "leegoal_read_v1";
  const SAVED_KEY = "leegoal_saved_v1";
  const FONT_SCALE_KEY = "leegoal_font_scale_v1";

  // New v1.4.0 local state keys
  const PROMO_STATE_KEY = "leegoal_promo_state_v1";
  const JOB_STATUS_KEY = "leegoal_job_status_v1";
  const TODO_DONE_KEY = "leegoal_todo_done_v1";

  const PAGE_SIZE = { news: 20, promos: 24, jobs: 20 };

  const FONT_PRESETS = [
    { id: "sm", label: "小", scale: 0.9 },
    { id: "md", label: "标准", scale: 1 },
    { id: "lg", label: "大", scale: 1.12 },
    { id: "xl", label: "特大", scale: 1.24 },
  ];

  const JOB_STATUS_OPTIONS = [
    { id: "", label: "未标记" },
    { id: "saved_watch", label: "待关注" },
    { id: "applied", label: "已投递" },
    { id: "interview", label: "面试中" },
    { id: "dropped", label: "已放弃" },
  ];

  const JOB_STATUS_BADGE = {
    saved_watch: { cls: "badge-head", text: "待关注" },
    applied: { cls: "badge-ok", text: "已投递" },
    interview: { cls: "badge-warn", text: "面试中" },
    dropped: { cls: "badge-neutral", text: "已放弃" },
  };

  function safeReadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed == null ? fallback : parsed;
    } catch {
      return fallback;
    }
  }

  function safeReadArray(key) {
    const val = safeReadJson(key, []);
    return Array.isArray(val) ? val.filter((x) => typeof x === "string") : [];
  }

  function safeReadMap(key) {
    const val = safeReadJson(key, {});
    return val && typeof val === "object" && !Array.isArray(val) ? val : {};
  }

  let fontPreset = localStorage.getItem(FONT_SCALE_KEY) || "md";
  if (!FONT_PRESETS.some((p) => p.id === fontPreset)) fontPreset = "md";

  function applyFontPreset(presetId) {
    const preset = FONT_PRESETS.find((p) => p.id === presetId) || FONT_PRESETS[1];
    fontPreset = preset.id;
    document.documentElement.style.setProperty("--font-scale", String(preset.scale));
    localStorage.setItem(FONT_SCALE_KEY, fontPreset);
  }
  applyFontPreset(fontPreset);

  let hubData = safeReadJson(CACHE_KEY, null) || {
    news: { items: [], stats: {}, dates: [] },
    promos: { items: [], stats: {} },
    todos: { items: [], stats: {} },
    jobs: { items: [], stats: {} },
  };
  let splitModeAvailable = null; // null = unknown, true = split files exist, false = hub.json fallback
  const loadedSections = new Set();

  let activeTab = "news";
  let newsFilter = "ALL";
  let promoFilter = "ACTIVE";
  let todoFilter = "OPEN";
  let jobFilter = "ALL";
  let savedFilter = "ALL";
  let selectedIssue = null; // null = always follow latest issue

  const searchQueries = { news: "", promos: "", jobs: "", saved: "" };
  const unreadOnly = { news: false, jobs: false, saved: false };
  const visibleLimits = { news: PAGE_SIZE.news, promos: PAGE_SIZE.promos, jobs: PAGE_SIZE.jobs };

  const readSet = new Set(safeReadArray(READ_KEY));
  const savedSet = new Set(safeReadArray(SAVED_KEY));
  const promoStateMap = safeReadMap(PROMO_STATE_KEY); // { promoId: "claimed" | "ignored" }
  const jobStatusMap = safeReadMap(JOB_STATUS_KEY);   // { jobId: "saved_watch" | "applied" | "interview" | "dropped" }
  const todoDoneMap = safeReadMap(TODO_DONE_KEY);     // { todoId: true | false }

  // DOM refs
  const headerTitle = document.getElementById("header-title");
  const headerSub = document.getElementById("header-sub");
  const filterBar = document.getElementById("filter-bar");
  const issueBar = document.getElementById("issue-bar");
  const searchBar = document.getElementById("search-bar");
  const searchInput = document.getElementById("search-input");
  const searchClear = document.getElementById("search-clear");
  const unreadToggle = document.getElementById("unread-toggle");
  const mainScroll = document.getElementById("main-scroll");
  const ptrIndicator = document.getElementById("ptr-indicator");
  const ptrText = document.getElementById("ptr-text");
  const viewRoot = document.getElementById("view-root");
  const offlineBanner = document.getElementById("offline-banner");
  const toastEl = document.getElementById("toast");

  const lightboxEl = document.getElementById("lightbox");
  const lightboxImg = document.getElementById("lightbox-img");
  const lightboxTitle = document.getElementById("lightbox-title");
  const lightboxSource = document.getElementById("lightbox-source");
  const lightboxOpen = document.getElementById("lightbox-open");
  const lightboxClose = document.getElementById("lightbox-close");
  const lightboxBackdrop = document.getElementById("lightbox-backdrop");

  // 1.5px stroke monochrome SVG icons (zero emoji)
  const ICONS = {
    ext: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7"/><path d="M8 7h9v9"/></svg>',
    bookmark: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>',
    bookmarkFill: '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>',
    check: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
    copy: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    expand: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="m21 3-7 7"/><path d="m3 21 7-7"/></svg>',
    ban: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m5.7 5.7 12.6 12.6"/></svg>',
    undo: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/></svg>',
    download: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/></svg>',
    upload: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/></svg>',
  };

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toastEl.classList.add("hidden"), 2200);
  }

  function persistState() {
    localStorage.setItem(READ_KEY, JSON.stringify([...readSet]));
    localStorage.setItem(SAVED_KEY, JSON.stringify([...savedSet]));
    localStorage.setItem(PROMO_STATE_KEY, JSON.stringify(promoStateMap));
    localStorage.setItem(JOB_STATUS_KEY, JSON.stringify(jobStatusMap));
    localStorage.setItem(TODO_DONE_KEY, JSON.stringify(todoDoneMap));
  }

  function persistHubCache() {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(hubData));
    } catch {
      // Ignore quota errors on restricted WebViews
    }
  }

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function textOrUnknown(val) {
    const s = typeof val === "string" ? val.trim() : "";
    return s || "未知";
  }

  function matchesQuery(fields, query) {
    const q = (query || "").trim().toLowerCase();
    if (!q) return true;
    const tokens = q.split(/\s+/).filter(Boolean);
    const hay = fields.map((f) => String(f || "")).join(" ").toLowerCase();
    return tokens.every((tok) => hay.includes(tok));
  }

  async function copyText(text, successMsg) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        showToast(successMsg);
        return;
      }
    } catch {
      // Fall back to execCommand below
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    try {
      const ok = document.execCommand("copy");
      showToast(ok ? successMsg : "复制失败，请长按文本复制");
    } catch {
      showToast("复制失败，请长按文本复制");
    } finally {
      ta.remove();
    }
  }

  const NEWS_CATEGORIES = ["赚钱与就业", "科研与毕业", "AI与前沿科技"];
  const NEWS_TOPICS = ["国家政策"];
  const NEWS_FILTER_LABELS = {
    "赚钱与就业": "赚钱就业",
    "科研与毕业": "科研毕业",
    "AI与前沿科技": "AI 前沿",
    "国家政策": "国家政策",
  };

  function matchesNewsFilter(item, filter) {
    if (filter === "ALL") return true;
    if (NEWS_TOPICS.includes(filter)) return Array.isArray(item.topics) && item.topics.includes(filter);
    return item.category === filter;
  }

  function effectiveTodoDone(item) {
    if (Object.prototype.hasOwnProperty.call(todoDoneMap, item.id)) {
      return Boolean(todoDoneMap[item.id]);
    }
    return Boolean(item.done);
  }

  function isTodoLocallyOverridden(item) {
    return Object.prototype.hasOwnProperty.call(todoDoneMap, item.id) &&
      Boolean(todoDoneMap[item.id]) !== Boolean(item.done);
  }

  function promoStatusBadge(item) {
    if (item.urgent) return { cls: "badge-danger", dot: "dot-danger", text: "即将到期" };
    if (item.status === "即将过期") return { cls: "badge-warn", dot: "dot-warn", text: `剩 ${item.days_left} 天` };
    if (item.status === "可领") return { cls: "badge-ok", dot: "dot-ok", text: "可领" };
    if (item.status === "待验证") return { cls: "badge-neutral", dot: "", text: "待验证" };
    return { cls: "badge-neutral", dot: "", text: "已结束" };
  }

  function difficultyMeter(level) {
    const n = Math.max(1, Math.min(5, Number(level) || 2));
    let dots = "";
    for (let i = 1; i <= 5; i += 1) {
      dots += `<span class="diff-dot ${i <= n ? "on" : ""}"></span>`;
    }
    return `<span class="diff-meter" aria-label="难度 ${n}/5" title="难度 ${n}/5">${dots}</span>`;
  }

  // Split JSON loading with transparent fallback to hub.json
  function updateHubGeneratedAt(ts) {
    if (!ts) return;
    if (!hubData.generated_at || String(ts) > String(hubData.generated_at)) {
      hubData.generated_at = ts;
    }
  }

  async function fetchSplitSection(section, forceNetwork) {
    const url = `./data/${section}.json?t=${Date.now()}`;
    const res = await fetch(url, { cache: forceNetwork ? "no-store" : "default" });
    if (res.status === 404) {
      const err = new Error("SPLIT_MISSING");
      err.code = "SPLIT_MISSING";
      throw err;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const { schema_version: _sv, generated_at: gen, ...rest } = data;
    hubData[section] = rest;
    updateHubGeneratedAt(gen);
    loadedSections.add(section);
    persistHubCache();
    return true;
  }

  async function fetchFullHub(forceNetwork) {
    const url = `./data/hub.json?t=${Date.now()}`;
    const res = await fetch(url, { cache: forceNetwork ? "no-store" : "default" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    hubData = await res.json();
    ["news", "promos", "todos", "jobs"].forEach((k) => loadedSections.add(k));
    persistHubCache();
    return true;
  }

  async function loadAllData(forceNetwork, notify) {
    let ok = false;
    try {
      if (splitModeAvailable !== false) {
        // Load lightweight news first so first screen renders fast
        await fetchSplitSection("news", forceNetwork);
        splitModeAvailable = true;
        offlineBanner.classList.add("hidden");
        render();
        // Load remaining sections in parallel
        await Promise.allSettled([
          fetchSplitSection("todos", forceNetwork),
          fetchSplitSection("jobs", forceNetwork),
          fetchSplitSection("promos", forceNetwork),
        ]);
        ok = true;
      } else {
        await fetchFullHub(forceNetwork);
        offlineBanner.classList.add("hidden");
        ok = true;
      }
    } catch (err) {
      if (err && err.code === "SPLIT_MISSING") {
        splitModeAvailable = false;
        try {
          await fetchFullHub(forceNetwork);
          offlineBanner.classList.add("hidden");
          ok = true;
        } catch {
          offlineBanner.classList.remove("hidden");
        }
      } else {
        // Network error: try keeping cached data
        offlineBanner.classList.remove("hidden");
      }
    }
    if (notify) {
      showToast(ok ? "数据已刷新至最新" : "网络不可用，已展示本地缓存");
    }
    render();
  }

  function issueDates() {
    const dates = Array.isArray(hubData?.news?.dates) ? hubData.news.dates.filter(Boolean) : [];
    if (dates.length) return [...dates].sort().reverse();
    const set = new Set((hubData?.news?.items || []).map((x) => x.date).filter(Boolean));
    return [...set].sort().reverse();
  }

  function currentIssue() {
    const dates = issueDates();
    if (!dates.length) return null;
    return dates.includes(selectedIssue) ? selectedIssue : dates[0];
  }

  function countPromoBuckets() {
    const all = hubData?.promos?.items || [];
    let available = 0;
    let expiring = 0;
    let unverified = 0;
    let handled = 0;
    for (const item of all) {
      if (promoStateMap[item.id]) {
        handled += 1;
        continue;
      }
      if (item.status === "可领") available += 1;
      else if (item.status === "即将过期") expiring += 1;
      else if (item.status === "待验证") unverified += 1;
    }
    return { available, expiring, unverified, handled };
  }

  function countEffectiveTodos() {
    const all = hubData?.todos?.items || [];
    let open = 0;
    let today = 0;
    let overdue = 0;
    for (const item of all) {
      if (effectiveTodoDone(item)) continue;
      open += 1;
      if (item.status === "today") today += 1;
      else if (item.status === "overdue") overdue += 1;
    }
    return { open, today, overdue };
  }

  function renderHeader() {
    if (activeTab === "news") {
      const issue = currentIssue();
      const q = searchQueries.news.trim();
      headerTitle.textContent = "新闻窗";
      if (q) {
        const cnt = getFilteredNews().length;
        headerSub.textContent = `跨期搜索「${q}」· ${cnt} 条`;
      } else {
        const cnt = getFilteredNews().length;
        headerSub.textContent = issue
          ? `${issue} · ${newsFilter === "ALL" ? `${cnt} 条` : `${NEWS_FILTER_LABELS[newsFilter] || newsFilter} ${cnt} 条`} · 共 ${issueDates().length} 期`
          : "等待同步最新新闻";
      }
    } else if (activeTab === "promos") {
      const b = countPromoBuckets();
      headerTitle.textContent = "福利";
      headerSub.textContent = `可领 ${b.available} · 快到期 ${b.expiring} · 已处理 ${b.handled}`;
    } else if (activeTab === "todos") {
      const t = countEffectiveTodos();
      headerTitle.textContent = "待办";
      headerSub.textContent = `未完成 ${t.open} · 今天 ${t.today} · 逾期 ${t.overdue}`;
    } else if (activeTab === "jobs") {
      const jobStats = hubData?.jobs?.stats || {};
      const tracked = Object.keys(jobStatusMap).filter((k) => jobStatusMap[k]).length;
      headerTitle.textContent = "就业市场";
      const today = jobDay();
      const count = (hubData?.jobs?.items || []).filter(x => !x.expired && x.added === today).length;
      headerSub.textContent = `今日新增 ${count} · 在招 ${jobStats.active || 0} · 已跟进 ${tracked}`;
    } else if (activeTab === "saved") {
      const nCnt = (hubData?.news?.items || []).filter((x) => savedSet.has(`news:${x.id}`)).length;
      const pCnt = (hubData?.promos?.items || []).filter((x) => savedSet.has(`promo:${x.id}`)).length;
      const jCnt = (hubData?.jobs?.items || []).filter((x) => savedSet.has(`job:${x.id}`)).length;
      const total = nCnt + pCnt + jCnt;
      headerTitle.textContent = "收藏";
      if (savedFilter === "ALL") {
        headerSub.textContent = `共 ${total} · 新闻 ${nCnt} · 福利 ${pCnt} · 岗位 ${jCnt}`;
      } else if (savedFilter === "PROMOS") {
        headerSub.textContent = `福利 ${pCnt} 条 · 共 ${total} 条`;
      } else if (savedFilter === "JOBS") {
        headerSub.textContent = `岗位 ${jCnt} 条 · 共 ${total} 条`;
      } else {
        const cnt = (hubData?.news?.items || []).filter((x) => savedSet.has(`news:${x.id}`) && matchesNewsFilter(x, savedFilter)).length;
        headerSub.textContent = `${NEWS_FILTER_LABELS[savedFilter] || savedFilter} ${cnt} 条 · 共 ${total} 条`;
      }
    } else {
      headerTitle.textContent = "我的";
      headerSub.textContent = `壳 v${APP_VERSION} · 界面 v${UI_VERSION}`;
    }
  }

  function renderIssueBar() {
    if (activeTab !== "news" || searchQueries.news.trim()) {
      issueBar.classList.add("hidden");
      issueBar.innerHTML = "";
      return;
    }
    const dates = issueDates();
    const cur = currentIssue();
    issueBar.classList.remove("hidden");
    if (!dates.length) {
      issueBar.innerHTML = "";
      return;
    }
    issueBar.innerHTML = dates
      .map((d) => {
        const isLatest = d === dates[0];
        const wd = "日一二三四五六"[new Date(`${d}T00:00:00`).getDay()];
        return `<button class="chip issue-chip ${d === cur ? "active" : ""}" type="button" data-issue="${esc(d)}">${esc(d.slice(5))} 周${wd}${isLatest ? '<span class="issue-latest">最新</span>' : ""}</button>`;
      })
      .join("");
  }

  function renderFilterBar() {
    if (activeTab === "news") {
      filterBar.classList.remove("hidden");
      const chips = [
        { id: "ALL", label: "全部" },
        ...NEWS_CATEGORIES.map((c) => ({ id: c, label: NEWS_FILTER_LABELS[c] })),
        ...NEWS_TOPICS.map((t) => ({ id: t, label: NEWS_FILTER_LABELS[t] || t })),
      ];
      filterBar.innerHTML = chips
        .map((c) => `<button class="chip ${newsFilter === c.id ? "active" : ""}" type="button" data-filter="${esc(c.id)}">${esc(c.label)}</button>`)
        .join("");
    } else if (activeTab === "promos") {
      filterBar.classList.remove("hidden");
      const chips = [
        { id: "ACTIVE", label: "可领" },
        { id: "EXPIRING", label: "即将过期" },
        { id: "Token", label: "Token" },
        { id: "会员", label: "会员" },
        { id: "云服务器", label: "云服务器" },
        { id: "GPU", label: "GPU" },
        { id: "待验证", label: "待验证" },
        { id: "HANDLED", label: "已领/忽略" },
      ];
      filterBar.innerHTML = chips
        .map((c) => `<button class="chip ${promoFilter === c.id ? "active" : ""}" type="button" data-filter="${esc(c.id)}">${esc(c.label)}</button>`)
        .join("");
    } else if (activeTab === "jobs") {
      filterBar.classList.remove("hidden");
      const chips = [
        { id: "ALL", label: "全部" },
        { id: "TODAY", label: "今日新增" },
        { id: "WEEK", label: "近7天新增" },
        { id: "TRACKED", label: "已跟进" },
        { id: "企业研发", label: "企业研发" },
        { id: "国央企", label: "国央企" },
        { id: "体制内", label: "体制内" },
        { id: "AI4S", label: "AI4S" },
        { id: "教职", label: "教职" },
        { id: "博后", label: "博后" },
        { id: "已截止", label: "往期" },
      ];
      filterBar.innerHTML = chips
        .map((c) => `<button class="chip ${jobFilter === c.id ? "active" : ""}" type="button" data-filter="${esc(c.id)}">${esc(c.label)}</button>`)
        .join("");
    } else if (activeTab === "todos") {
      filterBar.classList.remove("hidden");
      const chips = [
        { id: "OPEN", label: "待办" },
        { id: "TODAY", label: "今天" },
        { id: "DONE", label: "已完成" },
      ];
      filterBar.innerHTML = chips
        .map((c) => `<button class="chip ${todoFilter === c.id ? "active" : ""}" type="button" data-filter="${esc(c.id)}">${esc(c.label)}</button>`)
        .join("");
    } else if (activeTab === "saved") {
      filterBar.classList.remove("hidden");
      const chips = [
        { id: "ALL", label: "全部" },
        ...NEWS_CATEGORIES.map((c) => ({ id: c, label: NEWS_FILTER_LABELS[c] })),
        ...NEWS_TOPICS.map((t) => ({ id: t, label: NEWS_FILTER_LABELS[t] || t })),
        { id: "JOBS", label: "就业" },
        { id: "PROMOS", label: "福利" },
      ];
      filterBar.innerHTML = chips
        .map((c) => `<button class="chip ${savedFilter === c.id ? "active" : ""}" type="button" data-filter="${esc(c.id)}">${esc(c.label)}</button>`)
        .join("");
    } else {
      filterBar.classList.add("hidden");
      filterBar.innerHTML = "";
    }
  }

  function syncSearchBarUI() {
    const placeholders = {
      news: "跨期搜索标题、来源或点评",
      promos: "搜索活动、额度或门槛",
      jobs: "搜索岗位、公司或地点",
      saved: "搜索收藏内容",
    };
    const show = Object.prototype.hasOwnProperty.call(searchQueries, activeTab);
    searchBar.classList.toggle("hidden", !show);
    if (!show) return;
    searchInput.placeholder = placeholders[activeTab];
    const currentQ = searchQueries[activeTab] || "";
    if (searchInput.value !== currentQ) searchInput.value = currentQ;
    searchClear.classList.toggle("hidden", !currentQ);

    const hasUnread = Object.prototype.hasOwnProperty.call(unreadOnly, activeTab);
    unreadToggle.classList.toggle("hidden", !hasUnread);
    if (hasUnread) {
      const on = Boolean(unreadOnly[activeTab]);
      unreadToggle.classList.toggle("active", on);
      unreadToggle.setAttribute("aria-pressed", String(on));
    }
  }

  function coverFallbackArt(cat) {
    if (cat === "赚钱与就业") {
      return '<svg class="cover-art" viewBox="0 0 140 96" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M12 76h116"/><path d="M12 52h116" stroke-opacity="0.35" stroke-dasharray="3 4"/><path d="M12 28h116" stroke-opacity="0.35" stroke-dasharray="3 4"/><path d="M18 68 46 50 70 58 100 30 124 22"/><circle cx="100" cy="30" r="3.5" fill="currentColor"/><circle cx="124" cy="22" r="3.5" fill="currentColor"/></svg>';
    }
    if (cat === "科研与毕业") {
      return '<svg class="cover-art" viewBox="0 0 140 96" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><circle cx="42" cy="48" r="24"/><circle cx="90" cy="34" r="14"/><circle cx="98" cy="68" r="11"/><path d="M62 42 78 38"/><path d="M62 56 88 64"/><path d="M92 48 96 57"/><circle cx="42" cy="48" r="3.5" fill="currentColor"/><circle cx="90" cy="34" r="2.5" fill="currentColor"/></svg>';
    }
    return '<svg class="cover-art" viewBox="0 0 140 96" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><rect x="28" y="18" width="84" height="60" rx="8"/><path d="M28 38h84"/><path d="M28 58h84"/><path d="M56 18v60"/><path d="M84 18v60"/><circle cx="70" cy="48" r="8" fill="currentColor" fill-opacity="0.22"/><circle cx="70" cy="48" r="2.5" fill="currentColor"/></svg>';
  }

  function newsCoverHtml(item, isHead) {
    const coverUrl = typeof item.cover_url === "string" && /^https?:\/\//i.test(item.cover_url) ? item.cover_url : "";
    let domain = item.source_name || "LEEG";
    try {
      domain = new URL(item.source_url).hostname.replace(/^www\./, "").toUpperCase();
    } catch {}
    const hasImg = Boolean(coverUrl);
    const inner = `
      <div class="news-cover-wrap ${hasImg ? "" : "is-fallback"} ${isHead ? "is-headline" : ""}">
        ${hasImg ? `<img class="news-cover-img" src="${esc(coverUrl)}" alt="${esc(item.title)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentElement.classList.add('is-fallback');this.remove();" />` : ""}
        <div class="news-cover-fallback">
          <div class="cover-kicker">${esc(domain)}</div>
          ${coverFallbackArt(item.category)}
          <div class="cover-meta">
            <div class="cover-source">${esc(item.source_name)}</div>
            <div class="cover-cat">${esc(item.category)} · ${esc(item.date)}</div>
          </div>
        </div>
        ${hasImg ? `<span class="cover-zoom-hint" aria-hidden="true">${ICONS.expand}</span>` : ""}
      </div>
    `;
    if (hasImg) {
      return `<button class="news-cover-trigger" type="button" data-act="zoom-cover" data-src="${esc(coverUrl)}" data-title="${esc(item.title)}" data-source="${esc(item.source_name)}" data-url="${esc(item.source_url)}" aria-label="查看封面原图">${inner}</button>`;
    }
    return `<a class="news-cover-link" href="${esc(item.source_url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(item.title)}">${inner}</a>`;
  }

  function newsCardHtml(item) {
    const key = `news:${item.id}`;
    const isRead = readSet.has(key);
    const isSaved = savedSet.has(key);
    const isHead = item.priority === "headline";
    const topicBadges = (Array.isArray(item.topics) ? item.topics : [])
      .map((t) => `<span class="badge badge-neutral">${esc(t)}</span>`)
      .join("");
    return `
      <article class="card news-card ${isHead ? "headline" : ""} ${isRead ? "is-read" : ""}">
        ${newsCoverHtml(item, isHead)}
        <div class="news-card-inner">
          <div class="card-meta">
            <div class="badges">
              ${isHead ? '<span class="badge badge-head">头条</span>' : ""}
              <span class="badge badge-neutral">${esc(item.category)}</span>
              ${topicBadges}
            </div>
            <span class="date-text">${esc(item.date)}</span>
          </div>
          <h3 class="card-title">
            <a href="${esc(item.source_url)}" target="_blank" rel="noopener noreferrer">${esc(item.title)}</a>
          </h3>
          <p class="card-body">${esc(item.summary)}</p>
          <div class="note-block"><strong>老马评：</strong>${esc(item.laoma_take)}</div>
          <div class="card-foot">
            <a class="src-link" href="${esc(item.source_url)}" target="_blank" rel="noopener noreferrer">${esc(item.source_name)}${ICONS.ext}</a>
            <div class="actions">
              <button class="act-btn" type="button" data-act="copy-news" data-id="${esc(item.id)}" aria-label="复制摘要">${ICONS.copy}<span>复制</span></button>
              <button class="act-btn ${isSaved ? "on" : ""}" type="button" data-act="save" data-key="${esc(key)}">${isSaved ? ICONS.bookmarkFill : ICONS.bookmark}<span>${isSaved ? "已藏" : "收藏"}</span></button>
              <button class="act-btn ${isRead ? "on" : ""}" type="button" data-act="read" data-key="${esc(key)}">${isRead ? ICONS.check : ""}<span>${isRead ? "已读" : "标已读"}</span></button>
            </div>
          </div>
        </div>
      </article>
    `;
  }

  function promoCardHtml(item) {
    const key = `promo:${item.id}`;
    const isSaved = savedSet.has(key);
    const pState = promoStateMap[item.id] || "";
    const st = promoStatusBadge(item);
    const ddl = item.deadline ? item.deadline : "长期有效";
    const handledBadge = pState === "claimed"
      ? '<span class="badge badge-ok">已领</span>'
      : pState === "ignored"
        ? '<span class="badge badge-neutral">已忽略</span>'
        : "";
    const actionButtons = pState
      ? `<button class="act-btn" type="button" data-act="promo-state" data-id="${esc(item.id)}" data-state="">${ICONS.undo}<span>恢复</span></button>`
      : `
          <button class="act-btn" type="button" data-act="promo-state" data-id="${esc(item.id)}" data-state="claimed">${ICONS.check}<span>已领</span></button>
          <button class="act-btn" type="button" data-act="promo-state" data-id="${esc(item.id)}" data-state="ignored">${ICONS.ban}<span>忽略</span></button>
        `;
    return `
      <article class="card ${!pState && item.urgent ? "urgent" : ""} ${pState ? "is-read" : ""}">
        <div class="card-meta">
          <div class="badges">
            ${handledBadge || `<span class="badge ${st.cls}">${st.dot ? `<span class="dot ${st.dot}"></span>` : ""}${st.text}</span>`}
            <span class="badge badge-neutral">${esc(item.category)}</span>
            <span class="badge badge-neutral">${esc(item.source_layer)}</span>
          </div>
          ${difficultyMeter(item.difficulty)}
        </div>
        <h3 class="card-title">
          <a href="${esc(item.link)}" target="_blank" rel="noopener noreferrer">${esc(item.name)}</a>
        </h3>
        <div class="promo-kv">
          <div><span>额度：</span>${esc(item.amount)}</div>
          <div><span>截止：</span>${esc(ddl)}</div>
          <div class="kv-full"><span>门槛：</span>${esc(item.threshold)}</div>
        </div>
        <p class="card-body">${esc(item.note)}</p>
        <div class="card-foot">
          <a class="src-link" href="${esc(item.link)}" target="_blank" rel="noopener noreferrer">前往领取${ICONS.ext}</a>
          <div class="actions">
            ${actionButtons}
            <button class="act-btn ${isSaved ? "on" : ""}" type="button" data-act="save" data-key="${esc(key)}">${isSaved ? ICONS.bookmarkFill : ICONS.bookmark}<span>${isSaved ? "已藏" : "收藏"}</span></button>
          </div>
        </div>
      </article>
    `;
  }

  function getFilteredNews() {
    const all = hubData?.news?.items || [];
    const q = searchQueries.news.trim();
    const onlyUnread = unreadOnly.news;
    const issue = currentIssue();
    return all.filter((x) => {
      if (!q && x.date !== issue) return false;
      if (!matchesNewsFilter(x, newsFilter)) return false;
      if (onlyUnread && readSet.has(`news:${x.id}`)) return false;
      return matchesQuery([x.title, x.summary, x.laoma_take, x.source_name, x.category, ...(x.topics || [])], q);
    });
  }

  function renderNewsTab() {
    const all = hubData?.news?.items || [];
    if (!all.length) {
      viewRoot.innerHTML = '<div class="empty-box">暂无新闻内容，点击右上角刷新或等待 08:10 自动同步。</div>';
      return;
    }
    const q = searchQueries.news.trim();
    const list = getFilteredNews();
    if (!list.length) {
      viewRoot.innerHTML = `<div class="empty-box">${q ? `没有找到与「${esc(q)}」相关的新闻。` : "当前筛选下暂无新闻内容，可切换期数或关闭未读筛选。"}</div>`;
      return;
    }
    if (q) {
      const limit = visibleLimits.news;
      const shown = list.slice(0, limit);
      let html = `<div class="search-hint"><span>跨期搜索：共 <strong>${list.length}</strong> 条匹配</span><span>按日期倒序</span></div>`;
      html += shown.map(newsCardHtml).join("");
      if (list.length > limit) {
        html += `<button class="load-more-btn" type="button" data-act="load-more" data-tab="news">加载更多（剩余 ${list.length - limit} 条）</button>`;
      }
      viewRoot.innerHTML = html;
      return;
    }
    const heads = list.filter((x) => x.priority === "headline");
    const picks = list.filter((x) => x.priority !== "headline");
    let html = "";
    if (heads.length) {
      html += `<div class="section-label"><span class="section-title"><span class="dot dot-accent"></span>本期头条</span><span class="tabular">${heads.length} 条</span></div>`;
      html += heads.map(newsCardHtml).join("");
    }
    if (picks.length) {
      html += `<div class="section-label"><span class="section-title"><span class="dot"></span>本期精选</span><span class="tabular">${picks.length} 条</span></div>`;
      html += picks.map(newsCardHtml).join("");
    }
    viewRoot.innerHTML = html;
  }

  function renderPromosTab() {
    const all = hubData?.promos?.items || [];
    const q = searchQueries.promos.trim();
    let list;
    if (promoFilter === "HANDLED") {
      list = all.filter((x) => Boolean(promoStateMap[x.id]));
    } else if (promoFilter === "EXPIRING") {
      list = all
        .filter((x) => !promoStateMap[x.id] && x.status !== "已结束" && (
          x.status === "即将过期" || (x.days_left !== null && x.days_left >= 0 && x.days_left <= 7)
        ))
        .sort((a, b) => {
          if (Boolean(a.urgent) !== Boolean(b.urgent)) return a.urgent ? -1 : 1;
          const da = a.days_left == null ? 9999 : Number(a.days_left);
          const db = b.days_left == null ? 9999 : Number(b.days_left);
          if (da !== db) return da - db;
          return (Number(a.difficulty) || 5) - (Number(b.difficulty) || 5);
        });
    } else {
      list = all.filter((x) => {
        if (promoStateMap[x.id]) return false;
        if (promoFilter === "ACTIVE") return x.status === "可领" || x.status === "即将过期";
        if (promoFilter === "待验证") return x.status === "待验证";
        return x.status !== "已结束" && x.category === promoFilter;
      });
    }
    list = list.filter((x) => matchesQuery([x.name, x.amount, x.threshold, x.note, x.category, x.source_layer], q));
    if (!list.length) {
      viewRoot.innerHTML = `<div class="empty-box">${promoFilter === "HANDLED" ? "暂无已领或忽略的福利。" : q ? `没有找到与「${esc(q)}」相关的福利。` : "当前筛选下暂无在架福利。"}</div>`;
      return;
    }
    const limit = visibleLimits.promos;
    const shown = list.slice(0, limit);
    let html = shown.map(promoCardHtml).join("");
    if (list.length > limit) {
      html += `<button class="load-more-btn" type="button" data-act="load-more" data-tab="promos">加载更多（剩余 ${list.length - limit} 条）</button>`;
    }
    viewRoot.innerHTML = html;
  }

  function todoDueBadge(item, isDone) {
    if (isDone) return { cls: "badge-ok", dot: "dot-ok", text: "已完成" };
    if (item.status === "overdue") return { cls: "badge-danger", dot: "dot-danger", text: `逾期 ${Math.abs(item.days_left)} 天` };
    if (item.status === "today") return { cls: "badge-warn", dot: "dot-warn", text: "今天" };
    if (item.status === "upcoming") return { cls: "badge-neutral", dot: "", text: item.days_left === 1 ? "明天" : String(item.due || "").slice(5) };
    return { cls: "badge-neutral", dot: "", text: "未定日期" };
  }

  function todoCardHtml(item) {
    const isDone = effectiveTodoDone(item);
    const localMark = isTodoLocallyOverridden(item) ? '<span class="badge badge-neutral">本地勾选</span>' : "";
    const b = todoDueBadge(item, isDone);
    const remind = !isDone && item.remind_today ? '<span class="badge badge-head">提醒日</span>' : "";
    return `
      <article class="card todo-card ${isDone ? "is-done" : item.status === "overdue" ? "urgent" : ""}">
        <div class="card-meta">
          <div class="badges">
            <span class="badge ${b.cls}">${b.dot ? `<span class="dot ${b.dot}"></span>` : ""}${b.text}</span>
            ${remind}
            ${localMark}
          </div>
          ${item.due ? `<span class="date-text">${esc(item.due)}</span>` : ""}
        </div>
        <div class="todo-head">
          <button class="todo-check-btn ${isDone ? "is-checked" : ""}" type="button" data-act="toggle-todo" data-id="${esc(item.id)}" aria-label="${isDone ? "标为未完成" : "标为已完成"}">
            ${isDone ? ICONS.check : ""}
          </button>
          <div class="todo-head-body">
            <h3 class="todo-title"><span>${esc(item.title)}</span></h3>
            ${item.note ? `<p class="card-body">${esc(item.note)}</p>` : ""}
          </div>
        </div>
      </article>
    `;
  }

  function renderTodosTab() {
    const all = hubData?.todos?.items || [];
    const list = all.filter((x) => {
      const done = effectiveTodoDone(x);
      if (todoFilter === "OPEN") return !done;
      if (todoFilter === "TODAY") return !done && (x.status === "today" || x.status === "overdue");
      if (todoFilter === "DONE") return done;
      return true;
    });
    if (!all.length) {
      viewRoot.innerHTML = '<div class="empty-box">暂无待办。对老马说「帮我记个事：xxx，周五前做」即可同步到这里。</div>';
      return;
    }
    const hint = '<p class="todo-hint">勾选仅保存在本机，微信说「做完了 xxx」可同步给老马。</p>';
    if (!list.length) {
      viewRoot.innerHTML = `${hint}<div class="empty-box">${todoFilter === "DONE" ? "暂无已完成待办。" : "当前没有到期事项。"}</div>`;
      return;
    }
    viewRoot.innerHTML = hint + list.map(todoCardHtml).join("");
  }

  function jobKindBadge(kind) {
    if (kind === "教职") return "badge-head";
    if (kind === "国央企") return "badge-ok";
    if (kind === "体制内") return "badge-warn";
    return "badge-neutral";
  }

  // added is a Beijing calendar date, not the time of the last news sync.
  function jobDay(offset = 0) {
    return new Date(Date.now() + (8 + 24 * offset) * 3600000).toISOString().slice(0, 10);
  }

  function jobDeadlineText(item) {
    if (!item.deadline) return "长期";
    if (item.expired) return "已截止";
    const dl = Number(item.days_left);
    if (dl === 0) return "今天截止";
    if (dl > 0) return `截止 ${String(item.deadline).slice(5)} · 剩 ${dl} 天`;
    return `截止 ${String(item.deadline).slice(5)}`;
  }

  function jobCardHtml(item) {
    const key = `job:${item.id}`;
    const isSaved = savedSet.has(key);
    const isRead = readSet.has(key);
    const status = jobStatusMap[item.id] || "";
    const statusMeta = JOB_STATUS_BADGE[status];
    const orgText = textOrUnknown(item.org);
    const locText = textOrUnknown(item.location);
    const salaryText = typeof item.salary === "string" && item.salary.trim() ? item.salary.trim() : "未注明";
    const selectCls = status === "dropped" ? "is-dropped" : status ? "is-tracked" : "";
    const optionsHtml = JOB_STATUS_OPTIONS.map(
      (opt) => `<option value="${opt.id}" ${status === opt.id ? "selected" : ""}>${opt.label}</option>`
    ).join("");
    return `
      <article class="card job-card ${item.expired || isRead || status === "dropped" ? "is-read" : ""}">
        <div class="card-meta">
          <div class="badges">
            ${!item.expired && item.added === jobDay() ? '<span class="badge job-new">NEW</span>' : ""}
            <span class="badge ${jobKindBadge(item.kind)}">${esc(item.kind)}</span>
            <span class="badge badge-neutral">${esc(item.direction)}</span>
            ${statusMeta ? `<span class="badge ${statusMeta.cls}">${statusMeta.text}</span>` : ""}
          </div>
          <span class="date-text">${esc(jobDeadlineText(item))}</span>
        </div>
        <h3 class="card-title">
          <a href="${esc(item.source_url)}" target="_blank" rel="noopener noreferrer">${esc(item.title)}</a>
        </h3>
        ${item.added ? `<div class="date-text">${esc(item.added)} 收录</div>` : ""}
        <div class="job-kv">
          <div class="kv-full"><span class="kv-label">公司：</span><span class="kv-val ${orgText === "未知" ? "is-unknown" : ""}">${esc(orgText)}</span></div>
          <div><span class="kv-label">地点：</span><span class="kv-val ${locText === "未知" ? "is-unknown" : ""}">${esc(locText)}</span></div>
          <div><span class="kv-label">薪资：</span><span class="kv-val ${salaryText === "未注明" ? "is-unknown" : ""}">${esc(salaryText)}</span></div>
        </div>
        <div class="note-block"><strong>老马评：</strong>${esc(item.note)}</div>
        <div class="card-foot job-foot">
          <a class="src-link" href="${esc(item.source_url)}" target="_blank" rel="noopener noreferrer">${esc(item.source_name)}${ICONS.ext}</a>
          <div class="actions">
            <select class="job-status-select ${selectCls}" data-act="job-status" data-id="${esc(item.id)}" aria-label="投递状态">
              ${optionsHtml}
            </select>
            <button class="act-btn" type="button" data-act="copy-job" data-id="${esc(item.id)}" aria-label="复制摘要">${ICONS.copy}<span>复制</span></button>
            <button class="act-btn ${isSaved ? "on" : ""}" type="button" data-act="save" data-key="${esc(key)}">${isSaved ? ICONS.bookmarkFill : ICONS.bookmark}<span>${isSaved ? "已藏" : "收藏"}</span></button>
            <button class="act-btn ${isRead ? "on" : ""}" type="button" data-act="read" data-key="${esc(key)}">${isRead ? ICONS.check : ""}<span>${isRead ? "已读" : "标已读"}</span></button>
          </div>
        </div>
      </article>
    `;
  }

  function renderJobsTab() {
    const allItems = hubData?.jobs?.items || [];
    if (!allItems.length) {
      viewRoot.innerHTML = '<div class="empty-box">暂无岗位记录，同步后将展示企业研发、国央企、AI4S 与教职信息。</div>';
      return;
    }
    const active = allItems.filter((x) => !x.expired);
    const history = allItems.filter((x) => x.expired);
    const q = searchQueries.jobs.trim();
    const onlyUnread = unreadOnly.jobs;
    const note = hubData?.jobs?.market_note || "";

    let list;
    const today = jobDay();
    const weekStart = jobDay(-6);
    if (jobFilter === "ALL") list = active;
    else if (jobFilter === "TODAY") list = active.filter(x => x.added === today);
    else if (jobFilter === "WEEK") list = active.filter(x => x.added >= weekStart && x.added <= today);
    else if (jobFilter === "已截止") list = history;
    else if (jobFilter === "TRACKED") list = allItems.filter((x) => Boolean(jobStatusMap[x.id]));
    else list = active.filter((x) => x.kind === jobFilter);

    list = list.filter((x) => {
      if (onlyUnread && readSet.has(`job:${x.id}`)) return false;
      return matchesQuery([x.title, x.org, x.location, x.kind, x.direction, x.salary, x.note, x.source_name], q);
    });

    const updated = formatLocalTime(hubData.jobs.updated_at);
    let html = `<div class="jobs-update">岗位更新 ${esc(updated)} · 往期 ${history.length}</div>`;
    html += !q && note ? `<div class="note-block market-note"><strong>行情观察：</strong>${esc(note)}</div>` : "";
    if (!list.length) {
      html += `<div class="empty-box">${jobFilter === "TRACKED" ? "暂无已标记跟进状态的岗位。" : jobFilter === "已截止" ? "暂无往期岗位。" : q ? `没有找到与「${esc(q)}」相关的岗位。` : jobFilter === "TODAY" ? "今日暂无符合条件的新增岗位，试试「近7天新增」。" : jobFilter === "WEEK" ? "近7天暂无符合条件的新增岗位。" : "当前筛选下暂无在招岗位。"}</div>`;
      viewRoot.innerHTML = html;
      return;
    }
    const limit = visibleLimits.jobs;
    list.sort((a, b) => String(b.added || "").localeCompare(String(a.added || "")));
    html += list.slice(0, limit).map(jobCardHtml).join("");
    if (list.length > limit) {
      html += `<button class="load-more-btn" type="button" data-act="load-more" data-tab="jobs">加载更多（剩余 ${list.length - limit} 条）</button>`;
    }
    viewRoot.innerHTML = html;
  }

  function renderSavedTab() {
    const q = searchQueries.saved.trim();
    const onlyUnread = unreadOnly.saved;

    const newsItems = (hubData?.news?.items || []).filter((x) => {
      const key = `news:${x.id}`;
      if (!savedSet.has(key)) return false;
      if (onlyUnread && readSet.has(key)) return false;
      return matchesQuery([x.title, x.summary, x.laoma_take, x.source_name, x.category, ...(x.topics || [])], q);
    });
    const promoItems = (hubData?.promos?.items || []).filter((x) => {
      if (!savedSet.has(`promo:${x.id}`)) return false;
      return matchesQuery([x.name, x.amount, x.threshold, x.note, x.category], q);
    });
    const jobItems = (hubData?.jobs?.items || []).filter((x) => {
      const key = `job:${x.id}`;
      if (!savedSet.has(key)) return false;
      if (onlyUnread && readSet.has(key)) return false;
      return matchesQuery([x.title, x.org, x.location, x.kind, x.direction, x.note], q);
    });

    if (!newsItems.length && !promoItems.length && !jobItems.length) {
      viewRoot.innerHTML = `<div class="empty-box">${q ? `收藏中没有找到与「${esc(q)}」相关的内容。` : "暂无收藏内容。在新闻、福利或岗位卡片中点击「收藏」即可保存至此。"}</div>`;
      return;
    }

    let html = "";
    if (savedFilter === "PROMOS") {
      if (!promoItems.length) {
        viewRoot.innerHTML = '<div class="empty-box">暂无收藏的福利。</div>';
        return;
      }
      html += `<div class="section-label"><span class="section-title"><span class="dot"></span>福利</span><span class="tabular">${promoItems.length} 条</span></div>`;
      html += promoItems.map(promoCardHtml).join("");
      viewRoot.innerHTML = html;
      return;
    }
    if (savedFilter === "JOBS") {
      if (!jobItems.length) {
        viewRoot.innerHTML = '<div class="empty-box">暂无收藏的就业岗位。</div>';
        return;
      }
      html += `<div class="section-label"><span class="section-title"><span class="dot dot-accent"></span>就业岗位</span><span class="tabular">${jobItems.length} 条</span></div>`;
      html += jobItems.map(jobCardHtml).join("");
      viewRoot.innerHTML = html;
      return;
    }
    if (savedFilter !== "ALL") {
      const filtered = newsItems.filter((x) => matchesNewsFilter(x, savedFilter));
      if (!filtered.length) {
        viewRoot.innerHTML = `<div class="empty-box">「${esc(NEWS_FILTER_LABELS[savedFilter] || savedFilter)}」下暂无收藏的新闻。</div>`;
        return;
      }
      html += `<div class="section-label"><span class="section-title"><span class="dot dot-accent"></span>${esc(NEWS_FILTER_LABELS[savedFilter] || savedFilter)}</span><span class="tabular">${filtered.length} 条</span></div>`;
      html += filtered.map(newsCardHtml).join("");
      viewRoot.innerHTML = html;
      return;
    }

    const groupedCats = [...NEWS_CATEGORIES];
    newsItems.forEach((x) => {
      if (x.category && !groupedCats.includes(x.category)) groupedCats.push(x.category);
    });
    groupedCats.forEach((cat) => {
      const group = newsItems.filter((x) => x.category === cat);
      if (!group.length) return;
      html += `<div class="section-label"><span class="section-title"><span class="dot dot-accent"></span>${esc(cat)}</span><span class="tabular">${group.length} 条</span></div>`;
      html += group.map(newsCardHtml).join("");
    });
    if (jobItems.length) {
      html += `<div class="section-label"><span class="section-title"><span class="dot dot-accent"></span>就业岗位</span><span class="tabular">${jobItems.length} 条</span></div>`;
      html += jobItems.map(jobCardHtml).join("");
    }
    if (promoItems.length) {
      html += `<div class="section-label"><span class="section-title"><span class="dot"></span>福利</span><span class="tabular">${promoItems.length} 条</span></div>`;
      html += promoItems.map(promoCardHtml).join("");
    }
    viewRoot.innerHTML = html;
  }

  function formatLocalTime(isoStr) {
    if (!isoStr) return "尚未同步";
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return String(isoStr).replace("T", " ").slice(0, 19);
    return d.toLocaleString("zh-CN", {
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false
    }).replace(/\//g, "-");
  }

  function renderSettingsTab() {
    const updated = formatLocalTime(hubData?.generated_at);
    const activePreset = FONT_PRESETS.find((p) => p.id === fontPreset) || FONT_PRESETS[1];
    const promoHandledCount = Object.keys(promoStateMap).filter((k) => promoStateMap[k]).length;
    const jobTrackedCount = Object.keys(jobStatusMap).filter((k) => jobStatusMap[k]).length;
    const todoLocalCount = Object.keys(todoDoneMap).length;
    const segButtons = FONT_PRESETS.map(
      (p) => `<button class="seg-btn ${p.id === fontPreset ? "active" : ""}" type="button" data-font="${p.id}">${p.label}</button>`
    ).join("");
    viewRoot.innerHTML = `
      <section class="settings-card">
        <h3>阅读设置</h3>
        <div class="settings-row">
          <span>字体大小</span>
          <strong class="tabular">${activePreset.label}（${Math.round(activePreset.scale * 100)}%）</strong>
        </div>
        <div class="seg-control" id="font-seg" role="group" aria-label="字体大小">
          ${segButtons}
        </div>
        <div class="font-preview">
          <div class="font-preview-title">字号预览 · 新能源轻卡渗透率首破 50%</div>
          <div class="font-preview-body">切换后所有新闻、福利、待办和岗位卡片即时生效，并自动记住你的偏好。</div>
        </div>
      </section>
      <section class="settings-card">
        <h3>Leegoal 工作台</h3>
        <div class="settings-row"><span>安装包版本</span><strong>v${APP_VERSION}</strong></div>
        <div class="settings-row"><span>界面版本</span><strong>v${UI_VERSION}</strong></div>
        <div class="settings-row"><span>数据模式</span><strong>${splitModeAvailable === true ? "按页分片" : "兼容汇总"}</strong></div>
        <div class="settings-row"><span>最近同步</span><span class="tabular">${esc(updated)}</span></div>
        <div class="settings-row"><span>新闻窗</span><span class="tabular">07:30 采集 · 08:30 推送</span></div>
        <div class="settings-row"><span>领鸡蛋</span><span class="tabular">07:00 巡检 · 08:10 同步</span></div>
        <div class="settings-row"><span>待办提醒</span><span class="tabular">09:00 随早安推送</span></div>
        <button class="primary-btn" type="button" id="btn-check-update">检查安装包更新</button>
      </section>
      <section class="settings-card">
        <h3>数据与备份</h3>
        <div class="settings-row"><span>已读记录</span><strong class="tabular">${readSet.size} 条</strong></div>
        <div class="settings-row"><span>本地收藏</span><strong class="tabular">${savedSet.size} 条</strong></div>
        <div class="settings-row"><span>已处理福利</span><strong class="tabular">${promoHandledCount} 条</strong></div>
        <div class="settings-row"><span>跟进中岗位</span><strong class="tabular">${jobTrackedCount} 条</strong></div>
        <div class="settings-row"><span>本地勾选待办</span><strong class="tabular">${todoLocalCount} 条</strong></div>
        <div class="btn-row">
          <button class="secondary-btn" type="button" id="btn-export-backup">${ICONS.upload}<span>导出备份</span></button>
          <button class="secondary-btn" type="button" id="btn-toggle-import">${ICONS.download}<span>导入恢复</span></button>
        </div>
        <div id="backup-box" class="hidden">
          <textarea id="backup-text" class="backup-area" placeholder="粘贴此前导出的备份 JSON"></textarea>
          <button class="primary-btn" type="button" id="btn-apply-import">确认合并恢复</button>
        </div>
        <button class="ghost-btn" type="button" id="btn-clear-read">清空已读状态</button>
      </section>
    `;

    document.getElementById("font-seg").addEventListener("click", (e) => {
      const btn = e.target.closest(".seg-btn");
      if (!btn) return;
      applyFontPreset(btn.dataset.font);
      const picked = FONT_PRESETS.find((p) => p.id === fontPreset);
      showToast(`已切换为「${picked.label}」字号`);
      renderSettingsTab();
    });

    const backupBox = document.getElementById("backup-box");
    const backupText = document.getElementById("backup-text");
    const applyImportBtn = document.getElementById("btn-apply-import");

    document.getElementById("btn-export-backup").addEventListener("click", async () => {
      const payload = JSON.stringify({
        app: "Leegoal",
        exported_at: new Date().toISOString(),
        saved: [...savedSet],
        read: [...readSet],
        font_preset: fontPreset,
        promo_state: promoStateMap,
        job_status: jobStatusMap,
        todo_done: todoDoneMap,
      });
      backupText.value = payload;
      backupBox.classList.remove("hidden");
      applyImportBtn.classList.add("hidden");
      await copyText(payload, "备份已复制，可发给微信老马保存");
    });

    document.getElementById("btn-toggle-import").addEventListener("click", () => {
      backupText.value = "";
      backupBox.classList.remove("hidden");
      applyImportBtn.classList.remove("hidden");
      backupText.focus();
    });

    applyImportBtn.addEventListener("click", () => {
      try {
        const parsed = JSON.parse(backupText.value.trim());
        const s = Array.isArray(parsed.saved) ? parsed.saved : [];
        const r = Array.isArray(parsed.read) ? parsed.read : [];
        const ps = parsed.promo_state && typeof parsed.promo_state === "object" && !Array.isArray(parsed.promo_state) ? parsed.promo_state : {};
        const js = parsed.job_status && typeof parsed.job_status === "object" && !Array.isArray(parsed.job_status) ? parsed.job_status : {};
        const td = parsed.todo_done && typeof parsed.todo_done === "object" && !Array.isArray(parsed.todo_done) ? parsed.todo_done : {};
        const hasAny = s.length || r.length || parsed.font_preset || Object.keys(ps).length || Object.keys(js).length || Object.keys(td).length;
        if (!hasAny) throw new Error("empty");
        s.forEach((k) => typeof k === "string" && savedSet.add(k));
        r.forEach((k) => typeof k === "string" && readSet.add(k));
        Object.entries(ps).forEach(([k, v]) => {
          if (v === "claimed" || v === "ignored") promoStateMap[k] = v;
        });
        Object.entries(js).forEach(([k, v]) => {
          if (JOB_STATUS_BADGE[v]) jobStatusMap[k] = v;
        });
        Object.entries(td).forEach(([k, v]) => {
          if (typeof v === "boolean") todoDoneMap[k] = v;
        });
        if (parsed.font_preset && FONT_PRESETS.some((p) => p.id === parsed.font_preset)) {
          applyFontPreset(parsed.font_preset);
        }
        persistState();
        showToast(`已恢复：收藏 ${s.length} · 已读 ${r.length} · 跟进 ${Object.keys(js).length}`);
        render();
      } catch {
        showToast("备份格式有误，请完整粘贴 JSON");
      }
    });

    document.getElementById("btn-check-update").addEventListener("click", async () => {
      try {
        const res = await fetch(`./version.json?t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) throw new Error("无法获取版本信息");
        const ver = await res.json();
        // APK shell check stays strictly here (compare latest_version vs APP_VERSION)
        if (ver.latest_version && ver.latest_version !== APP_VERSION && ver.apk_url) {
          showToast(`发现新安装包 v${ver.latest_version}，正在打开下载`);
          window.open(ver.apk_url, "_blank", "noopener,noreferrer");
        } else {
          showToast(`当前安装包已是最新 v${ver.latest_version || APP_VERSION}`);
        }
      } catch {
        showToast("检查更新失败，请确认网络已连接");
      }
    });

    document.getElementById("btn-clear-read").addEventListener("click", () => {
      readSet.clear();
      persistState();
      showToast("已清空已读记录");
      render();
    });
  }

  function renderContentOnly() {
    if (activeTab === "news") renderNewsTab();
    else if (activeTab === "promos") renderPromosTab();
    else if (activeTab === "todos") renderTodosTab();
    else if (activeTab === "jobs") renderJobsTab();
    else if (activeTab === "saved") renderSavedTab();
    else renderSettingsTab();
  }

  function render() {
    renderHeader();
    renderIssueBar();
    renderFilterBar();
    syncSearchBarUI();
    renderContentOnly();
  }

  // Lightbox helpers
  function openLightbox({ src, title, source, url }) {
    if (!src) return;
    lightboxImg.src = src;
    lightboxTitle.textContent = title || "";
    lightboxSource.textContent = source || "";
    lightboxOpen.href = url || src;
    lightboxEl.classList.remove("hidden");
  }

  function closeLightbox() {
    lightboxEl.classList.add("hidden");
    lightboxImg.removeAttribute("src");
  }

  lightboxClose.addEventListener("click", closeLightbox);
  lightboxBackdrop.addEventListener("click", closeLightbox);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !lightboxEl.classList.contains("hidden")) {
      closeLightbox();
    }
  });

  // Shared refresh logic (bugfix #4: compare ui_version, never APP_VERSION!)
  let refreshing = false;
  async function triggerRefresh() {
    if (refreshing) return;
    refreshing = true;
    try {
      const res = await fetch(`./version.json?t=${Date.now()}`, { cache: "no-store" });
      if (res.ok) {
        const ver = await res.json();
        if (ver.ui_version && ver.ui_version !== UI_VERSION) {
          showToast(`发现界面新版 v${ver.ui_version}，正在热更新`);
          setTimeout(() => window.location.reload(), 400);
          return;
        }
      }
    } catch {
      // Proceed to data reload fallback
    }
    try {
      await loadAllData(true, true);
    } finally {
      refreshing = false;
    }
  }

  // Pull-to-refresh gesture (#9)
  let ptrStartY = 0;
  let ptrPullDist = 0;
  let ptrActive = false;
  const PTR_THRESHOLD = 58;

  function resetPtr() {
    ptrActive = false;
    ptrPullDist = 0;
    ptrIndicator.classList.remove("pulling", "ready", "loading");
    ptrIndicator.style.height = "0px";
    ptrIndicator.style.opacity = "0";
    ptrIndicator.style.marginBottom = "0px";
    ptrText.textContent = "下拉刷新";
  }

  mainScroll.addEventListener("touchstart", (e) => {
    if (refreshing || !lightboxEl.classList.contains("hidden")) return;
    if (mainScroll.scrollTop > 0) return;
    if (e.touches.length !== 1) return;
    const tag = e.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    ptrStartY = e.touches[0].clientY;
    ptrPullDist = 0;
    ptrActive = true;
  }, { passive: true });

  mainScroll.addEventListener("touchmove", (e) => {
    if (!ptrActive) return;
    const dy = e.touches[0].clientY - ptrStartY;
    if (dy <= 0 || mainScroll.scrollTop > 0) {
      if (ptrPullDist > 0) resetPtr();
      return;
    }
    ptrPullDist = Math.min(88, dy * 0.48);
    ptrIndicator.classList.add("pulling");
    ptrIndicator.style.height = `${Math.round(ptrPullDist)}px`;
    ptrIndicator.style.opacity = String(Math.min(1, ptrPullDist / 36));
    ptrIndicator.style.marginBottom = ptrPullDist > 8 ? "8px" : "0px";
    const ready = ptrPullDist >= PTR_THRESHOLD;
    ptrIndicator.classList.toggle("ready", ready);
    ptrText.textContent = ready ? "松开立即刷新" : "下拉刷新";
  }, { passive: true });

  mainScroll.addEventListener("touchend", async () => {
    if (!ptrActive) return;
    const shouldRefresh = ptrPullDist >= PTR_THRESHOLD;
    ptrActive = false;
    ptrIndicator.classList.remove("pulling");
    if (!shouldRefresh) {
      resetPtr();
      return;
    }
    ptrIndicator.classList.remove("ready");
    ptrIndicator.classList.add("loading");
    ptrIndicator.style.height = "40px";
    ptrIndicator.style.opacity = "1";
    ptrIndicator.style.marginBottom = "8px";
    ptrText.textContent = "正在同步...";
    try {
      await triggerRefresh();
    } finally {
      setTimeout(resetPtr, 250);
    }
  }, { passive: true });

  mainScroll.addEventListener("touchcancel", resetPtr, { passive: true });

  // Navigation & filter handlers
  document.querySelector(".bottom-nav").addEventListener("click", (e) => {
    const btn = e.target.closest(".nav-item");
    if (!btn) return;
    activeTab = btn.dataset.tab;
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("active", b === btn));
    mainScroll.scrollTop = 0;
    render();
  });

  issueBar.addEventListener("click", (e) => {
    const btn = e.target.closest(".issue-chip");
    if (!btn) return;
    const dates = issueDates();
    const picked = btn.dataset.issue;
    selectedIssue = picked === dates[0] ? null : picked;
    mainScroll.scrollTop = 0;
    render();
  });

  filterBar.addEventListener("click", (e) => {
    const btn = e.target.closest(".chip");
    if (!btn) return;
    if (activeTab === "news") {
      newsFilter = btn.dataset.filter;
      visibleLimits.news = PAGE_SIZE.news;
    } else if (activeTab === "promos") {
      promoFilter = btn.dataset.filter;
      visibleLimits.promos = PAGE_SIZE.promos;
    } else if (activeTab === "todos") {
      todoFilter = btn.dataset.filter;
    } else if (activeTab === "jobs") {
      jobFilter = btn.dataset.filter;
      visibleLimits.jobs = PAGE_SIZE.jobs;
    } else if (activeTab === "saved") {
      savedFilter = btn.dataset.filter;
    }
    mainScroll.scrollTop = 0;
    render();
  });

  // Search input (keep focus: only update header, issueBar & viewRoot)
  searchInput.addEventListener("input", () => {
    if (!Object.prototype.hasOwnProperty.call(searchQueries, activeTab)) return;
    searchQueries[activeTab] = searchInput.value;
    searchClear.classList.toggle("hidden", !searchInput.value);
    if (visibleLimits[activeTab] != null) visibleLimits[activeTab] = PAGE_SIZE[activeTab];
    renderHeader();
    renderIssueBar();
    renderContentOnly();
  });

  searchClear.addEventListener("click", () => {
    if (!Object.prototype.hasOwnProperty.call(searchQueries, activeTab)) return;
    searchQueries[activeTab] = "";
    searchInput.value = "";
    searchClear.classList.add("hidden");
    if (visibleLimits[activeTab] != null) visibleLimits[activeTab] = PAGE_SIZE[activeTab];
    searchInput.focus();
    renderHeader();
    renderIssueBar();
    renderContentOnly();
  });

  unreadToggle.addEventListener("click", () => {
    if (!Object.prototype.hasOwnProperty.call(unreadOnly, activeTab)) return;
    unreadOnly[activeTab] = !unreadOnly[activeTab];
    syncSearchBarUI();
    renderHeader();
    renderContentOnly();
  });

  // Delegated card actions
  viewRoot.addEventListener("change", (e) => {
    const sel = e.target.closest(".job-status-select");
    if (!sel) return;
    const id = sel.dataset.id;
    const val = sel.value;
    if (val && JOB_STATUS_BADGE[val]) {
      jobStatusMap[id] = val;
      showToast(`已标记为「${JOB_STATUS_BADGE[val].text}」`);
    } else {
      delete jobStatusMap[id];
      showToast("已清除跟进状态");
    }
    persistState();
    renderHeader();
    renderContentOnly();
  });

  viewRoot.addEventListener("click", (e) => {
    const zoomBtn = e.target.closest("[data-act='zoom-cover']");
    if (zoomBtn) {
      if (zoomBtn.querySelector(".news-cover-wrap.is-fallback")) {
        if (zoomBtn.dataset.url) window.open(zoomBtn.dataset.url, "_blank", "noopener,noreferrer");
        return;
      }
      openLightbox({
        src: zoomBtn.dataset.src,
        title: zoomBtn.dataset.title,
        source: zoomBtn.dataset.source,
        url: zoomBtn.dataset.url,
      });
      return;
    }

    const loadMoreBtn = e.target.closest("[data-act='load-more']");
    if (loadMoreBtn) {
      const tab = loadMoreBtn.dataset.tab;
      if (PAGE_SIZE[tab]) {
        visibleLimits[tab] = (visibleLimits[tab] || PAGE_SIZE[tab]) + PAGE_SIZE[tab];
        renderContentOnly();
      }
      return;
    }

    const todoBtn = e.target.closest("[data-act='toggle-todo']");
    if (todoBtn) {
      const id = todoBtn.dataset.id;
      const item = (hubData?.todos?.items || []).find((x) => x.id === id);
      if (!item) return;
      const nextDone = !effectiveTodoDone(item);
      if (nextDone === Boolean(item.done)) {
        delete todoDoneMap[id];
      } else {
        todoDoneMap[id] = nextDone;
      }
      persistState();
      showToast(nextDone ? "已本地勾选完成" : "已恢复为待办");
      renderHeader();
      renderContentOnly();
      return;
    }

    const btn = e.target.closest(".act-btn");
    if (!btn) return;
    const act = btn.dataset.act;
    const key = btn.dataset.key;

    if (act === "save") {
      savedSet.has(key) ? savedSet.delete(key) : savedSet.add(key);
      showToast(savedSet.has(key) ? "已加入收藏" : "已取消收藏");
      persistState();
      renderHeader();
      renderContentOnly();
    } else if (act === "read") {
      readSet.has(key) ? readSet.delete(key) : readSet.add(key);
      persistState();
      renderHeader();
      renderContentOnly();
    } else if (act === "promo-state") {
      const id = btn.dataset.id;
      const nextState = btn.dataset.state;
      if (nextState === "claimed" || nextState === "ignored") {
        promoStateMap[id] = nextState;
        showToast(nextState === "claimed" ? "已标记为已领" : "已忽略该福利");
      } else {
        delete promoStateMap[id];
        showToast("已恢复到可领列表");
      }
      persistState();
      renderHeader();
      renderContentOnly();
    } else if (act === "copy-news") {
      const id = btn.dataset.id;
      const item = (hubData?.news?.items || []).find((x) => x.id === id);
      if (!item) return;
      const summary = `【${item.title}】\n老马评：${item.laoma_take}\n来源：${item.source_name} ${item.source_url}`;
      copyText(summary, "已复制新闻摘要");
    } else if (act === "copy-job") {
      const id = btn.dataset.id;
      const item = (hubData?.jobs?.items || []).find((x) => x.id === id);
      if (!item) return;
      const orgText = textOrUnknown(item.org);
      const locText = textOrUnknown(item.location);
      const salaryPart = item.salary && item.salary.trim() ? ` | ${item.salary.trim()}` : "";
      const summary = `【${item.title}】\n公司：${orgText} | 地点：${locText}${salaryPart}\n老马评：${item.note}\n链接：${item.source_url}`;
      copyText(summary, "已复制岗位摘要");
    }
  });

  document.getElementById("btn-refresh").addEventListener("click", triggerRefresh);

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }

  // Initial render from cache (instant), then network sync
  render();
  loadAllData(false, false);
})();
