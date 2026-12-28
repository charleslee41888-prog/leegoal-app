(function () {
  const APP_VERSION = "1.1.0";
  const UI_VERSION = "1.3.2";
  const CACHE_KEY = "leegoal_hub_cache_v1";
  const READ_KEY = "leegoal_read_v1";
  const SAVED_KEY = "leegoal_saved_v1";
  const FONT_SCALE_KEY = "leegoal_font_scale_v1";

  const FONT_PRESETS = [
    { id: "sm", label: "小", scale: 0.9 },
    { id: "md", label: "标准", scale: 1 },
    { id: "lg", label: "大", scale: 1.12 },
    { id: "xl", label: "特大", scale: 1.24 },
  ];

  let fontPreset = localStorage.getItem(FONT_SCALE_KEY) || "md";
  if (!FONT_PRESETS.some((p) => p.id === fontPreset)) fontPreset = "md";

  function applyFontPreset(presetId) {
    const preset = FONT_PRESETS.find((p) => p.id === presetId) || FONT_PRESETS[1];
    fontPreset = preset.id;
    document.documentElement.style.setProperty("--font-scale", String(preset.scale));
    localStorage.setItem(FONT_SCALE_KEY, fontPreset);
  }
  applyFontPreset(fontPreset);

  let hubData = null;
  let activeTab = "news";
  let newsFilter = "ALL";
  let promoFilter = "ACTIVE";
  let todoFilter = "OPEN";
  let jobFilter = "ALL";
  let savedFilter = "ALL";
  let selectedIssue = null; // null = 始终跟随最新一期

  let readSet = new Set(JSON.parse(localStorage.getItem(READ_KEY) || "[]"));
  let savedSet = new Set(JSON.parse(localStorage.getItem(SAVED_KEY) || "[]"));

  const headerTitle = document.getElementById("header-title");
  const headerSub = document.getElementById("header-sub");
  const filterBar = document.getElementById("filter-bar");
  const issueBar = document.getElementById("issue-bar");
  const viewRoot = document.getElementById("view-root");
  const offlineBanner = document.getElementById("offline-banner");
  const toastEl = document.getElementById("toast");

  // 1.5px stroke monochrome SVG icons (zero emoji)
  const ICONS = {
    ext: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7"/><path d="M8 7h9v9"/></svg>',
    bookmark: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>',
    bookmarkFill: '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>',
    check: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
    checkCircle: '<svg class="inline-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8.5 12 2.5 2.5 4.5-5"/></svg>',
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
  }

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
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

  async function loadHub(forceNetwork) {
    try {
      const url = `./data/hub.json?t=${Date.now()}`;
      const res = await fetch(url, { cache: forceNetwork ? "no-store" : "default" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      hubData = await res.json();
      localStorage.setItem(CACHE_KEY, JSON.stringify(hubData));
      offlineBanner.classList.add("hidden");
      if (forceNetwork) showToast("已更新至最新一期");
    } catch (err) {
      const cached = localStorage.getItem(CACHE_KEY);
      if (cached) {
        hubData = JSON.parse(cached);
        offlineBanner.classList.remove("hidden");
        if (forceNetwork) showToast("网络不可用，已展示缓存");
      } else {
        hubData = { news: { items: [], stats: {} }, promos: { items: [], stats: {} } };
        offlineBanner.classList.remove("hidden");
      }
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

  function renderHeader() {
    const promoStats = hubData?.promos?.stats || {};
    if (activeTab === "news") {
      const issue = currentIssue();
      const issueItems = (hubData?.news?.items || []).filter((x) => x.date === issue);
      const count = issueItems.filter((x) => matchesNewsFilter(x, newsFilter)).length;
      headerTitle.textContent = "新闻窗";
      headerSub.textContent = issue
        ? `${issue} · ${newsFilter === "ALL" ? `${count} 条` : `${NEWS_FILTER_LABELS[newsFilter] || newsFilter} ${count} 条`} · 共 ${issueDates().length} 期`
        : "等待同步最新新闻";
    } else if (activeTab === "promos") {
      headerTitle.textContent = "福利";
      headerSub.textContent = `可领 ${promoStats.available || 0} · 快到期 ${promoStats.expiring || 0} · 待验证 ${promoStats.unverified || 0}`;
    } else if (activeTab === "todos") {
      const todoStats = hubData?.todos?.stats || {};
      headerTitle.textContent = "待办";
      headerSub.textContent = `未完成 ${todoStats.open || 0} · 今天 ${todoStats.today || 0} · 逾期 ${todoStats.overdue || 0}`;
    } else if (activeTab === "jobs") {
      const jobStats = hubData?.jobs?.stats || {};
      const byKind = jobStats.by_kind || {};
      headerTitle.textContent = "就业市场";
      headerSub.textContent = `在招 ${jobStats.active || 0} · 企业 ${byKind["企业研发"] || 0} · 国央企 ${byKind["国央企"] || 0} · 体制内 ${byKind["体制内"] || 0} · 往期 ${jobStats.history || 0}`;
    } else if (activeTab === "saved") {
      const savedNews = (hubData?.news?.items || []).filter((x) => savedSet.has(`news:${x.id}`));
      const savedPromos = (hubData?.promos?.items || []).filter((x) => savedSet.has(`promo:${x.id}`));
      const total = savedNews.length + savedPromos.length;
      headerTitle.textContent = "收藏";
      if (savedFilter === "ALL") {
        headerSub.textContent = `共 ${total} 条 · 新闻 ${savedNews.length} · 福利 ${savedPromos.length}`;
      } else if (savedFilter === "PROMOS") {
        headerSub.textContent = `福利 ${savedPromos.length} 条 · 共 ${total} 条`;
      } else {
        const cnt = savedNews.filter((x) => matchesNewsFilter(x, savedFilter)).length;
        headerSub.textContent = `${NEWS_FILTER_LABELS[savedFilter] || savedFilter} ${cnt} 条 · 共 ${total} 条`;
      }
    } else {
      headerTitle.textContent = "我的";
      headerSub.textContent = `壳 v${APP_VERSION} · 界面 v${UI_VERSION}`;
    }
  }

  function renderIssueBar() {
    if (activeTab !== "news") {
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
        .map((c) => `<button class="chip ${newsFilter === c.id ? "active" : ""}" type="button" data-filter="${c.id}">${c.label}</button>`)
        .join("");
    } else if (activeTab === "promos") {
      filterBar.classList.remove("hidden");
      const chips = [
        { id: "ACTIVE", label: "可领" },
        { id: "Token", label: "Token" },
        { id: "会员", label: "会员" },
        { id: "云服务器", label: "云服务器" },
        { id: "GPU", label: "GPU" },
        { id: "待验证", label: "待验证" },
      ];
      filterBar.innerHTML = chips
        .map((c) => `<button class="chip ${promoFilter === c.id ? "active" : ""}" type="button" data-filter="${c.id}">${c.label}</button>`)
        .join("");
    } else if (activeTab === "jobs") {
      filterBar.classList.remove("hidden");
      const chips = [
        { id: "ALL", label: "全部" },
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
        .map((c) => `<button class="chip ${todoFilter === c.id ? "active" : ""}" type="button" data-filter="${c.id}">${c.label}</button>`)
        .join("");
    } else if (activeTab === "saved") {
      filterBar.classList.remove("hidden");
      const chips = [
        { id: "ALL", label: "全部" },
        ...NEWS_CATEGORIES.map((c) => ({ id: c, label: NEWS_FILTER_LABELS[c] })),
        ...NEWS_TOPICS.map((t) => ({ id: t, label: NEWS_FILTER_LABELS[t] || t })),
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
    return `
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
      </div>
    `;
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
        <a class="news-cover-link" href="${esc(item.source_url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(item.title)}">
          ${newsCoverHtml(item, isHead)}
        </a>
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
    const st = promoStatusBadge(item);
    const ddl = item.deadline ? item.deadline : "长期有效";
    return `
      <article class="card ${item.urgent ? "urgent" : ""}">
        <div class="card-meta">
          <div class="badges">
            <span class="badge ${st.cls}">${st.dot ? `<span class="dot ${st.dot}"></span>` : ""}${st.text}</span>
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
            <button class="act-btn ${isSaved ? "on" : ""}" type="button" data-act="save" data-key="${esc(key)}">${isSaved ? ICONS.bookmarkFill : ICONS.bookmark}<span>${isSaved ? "已藏" : "收藏"}</span></button>
          </div>
        </div>
      </article>
    `;
  }

  function renderNewsTab() {
    const all = hubData?.news?.items || [];
    const issue = currentIssue();
    if (!issue) {
      viewRoot.innerHTML = '<div class="empty-box">暂无新闻内容，点击右上角刷新或等待 08:10 自动同步。</div>';
      return;
    }
    const list = all.filter((x) => x.date === issue && matchesNewsFilter(x, newsFilter));
    if (!list.length) {
      const fname = newsFilter === "ALL" ? "" : `${esc(newsFilter)} `;
      viewRoot.innerHTML = `<div class="empty-box">${esc(issue)} 本期暂无${fname}内容，可切换期数或刷新。</div>`;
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
    const list = all.filter((x) => {
      if (promoFilter === "ACTIVE") return x.status === "可领" || x.status === "即将过期";
      if (promoFilter === "待验证") return x.status === "待验证";
      return x.status !== "已结束" && x.category === promoFilter;
    });
    if (!list.length) {
      viewRoot.innerHTML = '<div class="empty-box">当前筛选下暂无在架福利。</div>';
      return;
    }
    viewRoot.innerHTML = list.map(promoCardHtml).join("");
  }

  function todoDueBadge(item) {
    if (item.done) return { cls: "badge-ok", dot: "dot-ok", text: "已完成" };
    if (item.status === "overdue") return { cls: "badge-danger", dot: "dot-danger", text: `逾期 ${Math.abs(item.days_left)} 天` };
    if (item.status === "today") return { cls: "badge-warn", dot: "dot-warn", text: "今天" };
    if (item.status === "upcoming") return { cls: "badge-neutral", dot: "", text: item.days_left === 1 ? "明天" : item.due.slice(5) };
    return { cls: "badge-neutral", dot: "", text: "未定日期" };
  }

  function todoCardHtml(item) {
    const b = todoDueBadge(item);
    const remind = !item.done && item.remind_today ? '<span class="badge badge-head">提醒日</span>' : "";
    return `
      <article class="card todo-card ${item.done ? "is-done" : item.status === "overdue" ? "urgent" : ""}">
        <div class="card-meta">
          <div class="badges">
            <span class="badge ${b.cls}">${b.dot ? `<span class="dot ${b.dot}"></span>` : ""}${b.text}</span>
            ${remind}
          </div>
          ${item.due ? `<span class="date-text">${esc(item.due)}</span>` : ""}
        </div>
        <h3 class="todo-title">${item.done ? ICONS.checkCircle : ""}<span>${esc(item.title)}</span></h3>
        ${item.note ? `<p class="card-body">${esc(item.note)}</p>` : ""}
      </article>
    `;
  }

  function renderTodosTab() {
    const all = hubData?.todos?.items || [];
    const list = all.filter((x) => {
      if (todoFilter === "OPEN") return !x.done;
      if (todoFilter === "TODAY") return !x.done && (x.status === "today" || x.status === "overdue");
      if (todoFilter === "DONE") return x.done;
      return true;
    });
    if (!all.length) {
      viewRoot.innerHTML = '<div class="empty-box">暂无待办。对老马说「帮我记个事：xxx，周五前做」即可同步到这里。</div>';
      return;
    }
    if (!list.length) {
      viewRoot.innerHTML = `<div class="empty-box">${todoFilter === "DONE" ? "暂无已完成待办。" : "当前没有到期事项。"}</div>`;
      return;
    }
    viewRoot.innerHTML = list.map(todoCardHtml).join("");
  }

  function jobKindBadge(kind) {
    if (kind === "教职") return "badge-head";
    if (kind === "国央企") return "badge-ok";
    if (kind === "体制内") return "badge-warn";
    return "badge-neutral";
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
    return `
      <article class="card job-card ${item.expired ? "is-read" : ""}">
        <div class="card-meta">
          <div class="badges">
            <span class="badge ${jobKindBadge(item.kind)}">${esc(item.kind)}</span>
            <span class="badge badge-neutral">${esc(item.direction)}</span>
          </div>
          <span class="date-text">${esc(jobDeadlineText(item))}</span>
        </div>
        <h3 class="card-title">
          <a href="${esc(item.source_url)}" target="_blank" rel="noopener noreferrer">${esc(item.title)}</a>
        </h3>
        <div class="job-org">${esc(item.org)} · ${esc(item.location)}${item.salary ? ` · ${esc(item.salary)}` : ""}</div>
        <div class="note-block"><strong>老马评：</strong>${esc(item.note)}</div>
        <div class="card-foot">
          <a class="src-link" href="${esc(item.source_url)}" target="_blank" rel="noopener noreferrer">${esc(item.source_name)}${ICONS.ext}</a>
        </div>
      </article>
    `;
  }

  function renderJobsTab() {
    const allItems = hubData?.jobs?.items || [];
    const active = allItems.filter((x) => !x.expired);
    const history = allItems.filter((x) => x.expired);
    if (!allItems.length) {
      viewRoot.innerHTML = '<div class="empty-box">暂无岗位记录，同步后将展示企业研发、国央企、AI4S 与教职信息。</div>';
      return;
    }
    const note = hubData?.jobs?.market_note || "";
    const list = jobFilter === "ALL" ? active
      : jobFilter === "已截止" ? history
      : active.filter((x) => x.kind === jobFilter);
    let html = note ? `<div class="note-block market-note"><strong>行情观察：</strong>${esc(note)}</div>` : "";
    html += list.length
      ? list.map(jobCardHtml).join("")
      : `<div class="empty-box">${jobFilter === "已截止" ? "暂无往期岗位。" : `「${esc(jobFilter)}」暂无在招岗位。`}</div>`;
    viewRoot.innerHTML = html;
  }

  function renderSavedTab() {
    const newsItems = (hubData?.news?.items || []).filter((x) => savedSet.has(`news:${x.id}`));
    const promoItems = (hubData?.promos?.items || []).filter((x) => savedSet.has(`promo:${x.id}`));
    if (!newsItems.length && !promoItems.length) {
      viewRoot.innerHTML = '<div class="empty-box">暂无收藏内容。在新闻或福利卡片中点击「收藏」即可保存至此。</div>';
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
      });
      backupText.value = payload;
      backupBox.classList.remove("hidden");
      applyImportBtn.classList.add("hidden");
      try {
        await navigator.clipboard.writeText(payload);
        showToast("备份已复制，可发给微信老马保存");
      } catch {
        backupText.focus();
        backupText.select();
        showToast("已生成备份文本，请全选复制");
      }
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
        if (!s.length && !r.length && !parsed.font_preset) throw new Error("empty");
        s.forEach((k) => typeof k === "string" && savedSet.add(k));
        r.forEach((k) => typeof k === "string" && readSet.add(k));
        if (parsed.font_preset && FONT_PRESETS.some((p) => p.id === parsed.font_preset)) {
          applyFontPreset(parsed.font_preset);
        }
        persistState();
        showToast(`已恢复：收藏 ${s.length} 条，已读 ${r.length} 条`);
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
        if (ver.latest_version && ver.latest_version !== APP_VERSION && ver.apk_url) {
          showToast(`发现新版本 v${ver.latest_version}，正在打开下载`);
          window.open(ver.apk_url, "_blank", "noopener,noreferrer");
        } else {
          showToast(`当前已是最新版本 v${ver.latest_version || APP_VERSION}`);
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

  function render() {
    renderHeader();
    renderIssueBar();
    renderFilterBar();
    if (activeTab === "news") renderNewsTab();
    else if (activeTab === "promos") renderPromosTab();
    else if (activeTab === "todos") renderTodosTab();
    else if (activeTab === "jobs") renderJobsTab();
    else if (activeTab === "saved") renderSavedTab();
    else renderSettingsTab();
  }

  document.querySelector(".bottom-nav").addEventListener("click", (e) => {
    const btn = e.target.closest(".nav-item");
    if (!btn) return;
    activeTab = btn.dataset.tab;
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("active", b === btn));
    document.getElementById("main-scroll").scrollTop = 0;
    render();
  });

  issueBar.addEventListener("click", (e) => {
    const btn = e.target.closest(".issue-chip");
    if (!btn) return;
    const dates = issueDates();
    const picked = btn.dataset.issue;
    selectedIssue = picked === dates[0] ? null : picked;
    document.getElementById("main-scroll").scrollTop = 0;
    render();
  });

  filterBar.addEventListener("click", (e) => {
    const btn = e.target.closest(".chip");
    if (!btn) return;
    if (activeTab === "news") newsFilter = btn.dataset.filter;
    else if (activeTab === "promos") promoFilter = btn.dataset.filter;
    else if (activeTab === "todos") todoFilter = btn.dataset.filter;
    else if (activeTab === "jobs") jobFilter = btn.dataset.filter;
    else if (activeTab === "saved") savedFilter = btn.dataset.filter;
    render();
  });

  viewRoot.addEventListener("click", (e) => {
    const btn = e.target.closest(".act-btn");
    if (!btn) return;
    const key = btn.dataset.key;
    const act = btn.dataset.act;
    if (act === "save") {
      savedSet.has(key) ? savedSet.delete(key) : savedSet.add(key);
      showToast(savedSet.has(key) ? "已加入收藏" : "已取消收藏");
    } else if (act === "read") {
      readSet.has(key) ? readSet.delete(key) : readSet.add(key);
    }
    persistState();
    render();
  });

  document.getElementById("btn-refresh").addEventListener("click", async () => {
    try {
      const res = await fetch(`./version.json?t=${Date.now()}`, { cache: "no-store" });
      if (res.ok) {
        const ver = await res.json();
        if (ver.latest_version && ver.latest_version !== APP_VERSION) {
          showToast(`发现新版本 v${ver.latest_version}，正在热更新`);
          setTimeout(() => window.location.reload(), 400);
          return;
        }
      }
    } catch {}
    loadHub(true);
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }

  loadHub(false);
})();
