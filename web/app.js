(function () {
  const APP_VERSION = "1.1.0";
  const UI_VERSION = "1.2.2";
  const CACHE_KEY = "leegoal_hub_cache_v1";
  const READ_KEY = "leegoal_read_v1";
  const SAVED_KEY = "leegoal_saved_v1";

  let hubData = null;
  let activeTab = "news";
  let newsFilter = "ALL";
  let promoFilter = "ACTIVE";
  let todoFilter = "OPEN";
  let jobFilter = "ALL";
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

  function newsCatBadge(cat) {
    if (cat === "AI与前沿科技") return "badge-ai";
    if (cat === "赚钱与就业") return "badge-fin";
    return "badge-bj";
  }

  function matchesNewsFilter(item, filter) {
    if (filter === "ALL") return true;
    if (NEWS_TOPICS.includes(filter)) return Array.isArray(item.topics) && item.topics.includes(filter);
    return item.category === filter;
  }

  function promoStatusBadge(item) {
    if (item.urgent) return { cls: "badge-urgent", text: "🚨 即将到期" };
    if (item.status === "即将过期") return { cls: "badge-warn", text: `⏰ 剩 ${item.days_left} 天` };
    if (item.status === "可领") return { cls: "badge-ok", text: "可领" };
    if (item.status === "待验证") return { cls: "badge-muted", text: "待验证" };
    return { cls: "badge-muted", text: "已结束" };
  }

  async function loadHub(forceNetwork) {
    try {
      const url = `./data/hub.json?t=${Date.now()}`;
      const res = await fetch(url, { cache: forceNetwork ? "no-store" : "default" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      hubData = await res.json();
      localStorage.setItem(CACHE_KEY, JSON.stringify(hubData));
      offlineBanner.classList.add("hidden");
      if (forceNetwork) showToast("已更新到最新一期");
    } catch (err) {
      const cached = localStorage.getItem(CACHE_KEY);
      if (cached) {
        hubData = JSON.parse(cached);
        offlineBanner.classList.remove("hidden");
        if (forceNetwork) showToast("网络不可用，已展示本地缓存");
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
    const newsStats = hubData?.news?.stats || {};
    const promoStats = hubData?.promos?.stats || {};
    if (activeTab === "news") {
      const issue = currentIssue();
      const issueItems = (hubData?.news?.items || []).filter((x) => x.date === issue);
      const count = issueItems.filter((x) => matchesNewsFilter(x, newsFilter)).length;
      headerTitle.textContent = "Leegoal · 新闻窗";
      headerSub.textContent = issue
        ? `${issue} 期 · ${newsFilter === "ALL" ? `本期 ${count} 条` : `${NEWS_FILTER_LABELS[newsFilter] || newsFilter} ${count} 条`} · 共 ${issueDates().length} 期`
        : "等待同步最新新闻";
    } else if (activeTab === "promos") {
      headerTitle.textContent = "Leegoal · 领鸡蛋";
      headerSub.textContent = `可领 ${promoStats.available || 0} · 快到期 ${promoStats.expiring || 0} · 待验证 ${promoStats.unverified || 0}`;
    } else if (activeTab === "todos") {
      const todoStats = hubData?.todos?.stats || {};
      headerTitle.textContent = "Leegoal · 待办";
      headerSub.textContent = `未完成 ${todoStats.open || 0} · 今天 ${todoStats.today || 0} · 逾期 ${todoStats.overdue || 0}`;
    } else if (activeTab === "jobs") {
      const jobStats = hubData?.jobs?.stats || {};
      const byKind = jobStats.by_kind || {};
      headerTitle.textContent = "Leegoal · 就业市场";
      headerSub.textContent = `在招 ${jobStats.active || 0} 条 · 企业 ${byKind["企业研发"] || 0} · 国央企 ${byKind["国央企"] || 0} · 体制内 ${byKind["体制内"] || 0} · AI4S ${byKind["AI4S"] || 0} · 往期 ${jobStats.history || 0}`;
    } else if (activeTab === "saved") {
      headerTitle.textContent = "Leegoal · 收藏";
      headerSub.textContent = `已收藏 ${savedSet.size} 条内容`;
    } else {
      headerTitle.textContent = "Leegoal · 我的";
      headerSub.textContent = `安装包 v${APP_VERSION} · 界面 v${UI_VERSION}`;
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
        return `<button class="chip issue-chip ${d === cur ? "active" : ""}" data-issue="${esc(d)}">${esc(d.slice(5))} 周${wd}${isLatest ? '<span class="issue-latest">最新</span>' : ""}</button>`;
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
        .map((c) => `<button class="chip ${newsFilter === c.id ? "active" : ""}" data-filter="${c.id}">${c.label}</button>`)
        .join("");
    } else if (activeTab === "promos") {
      filterBar.classList.remove("hidden");
      const chips = [
        { id: "ACTIVE", label: "可领 / 快到期" },
        { id: "Token", label: "Token" },
        { id: "会员", label: "会员" },
        { id: "云服务器", label: "云服务器" },
        { id: "GPU", label: "GPU" },
        { id: "待验证", label: "待验证" },
      ];
      filterBar.innerHTML = chips
        .map((c) => `<button class="chip ${promoFilter === c.id ? "active" : ""}" data-filter="${c.id}">${c.label}</button>`)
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
        .map((c) => `<button class="chip ${jobFilter === c.id ? "active" : ""}" data-filter="${esc(c.id)}">${esc(c.label)}</button>`)
        .join("");
    } else if (activeTab === "todos") {
      filterBar.classList.remove("hidden");
      const chips = [
        { id: "OPEN", label: "待办" },
        { id: "TODAY", label: "今天" },
        { id: "DONE", label: "已完成" },
      ];
      filterBar.innerHTML = chips
        .map((c) => `<button class="chip ${todoFilter === c.id ? "active" : ""}" data-filter="${c.id}">${c.label}</button>`)
        .join("");
    } else {
      filterBar.classList.add("hidden");
      filterBar.innerHTML = "";
    }
  }

  function newsCardHtml(item) {
    const key = `news:${item.id}`;
    const isRead = readSet.has(key);
    const isSaved = savedSet.has(key);
    const isHead = item.priority === "headline";
    const topicBadges = (Array.isArray(item.topics) ? item.topics : [])
      .map((t) => `<span class="badge badge-policy">${esc(t)}</span>`)
      .join("");
    return `
      <article class="card ${isHead ? "headline" : ""} ${isRead ? "is-read" : ""}">
        <div class="card-meta">
          <div class="badges">
            ${isHead ? '<span class="badge badge-head">今日头条</span>' : ""}
            <span class="badge ${newsCatBadge(item.category)}">${esc(item.category)}</span>
            ${topicBadges}
          </div>
          <span class="date-text">${esc(item.date)}</span>
        </div>
        <h3 class="card-title">
          <a href="${esc(item.source_url)}" target="_blank" rel="noopener noreferrer">${esc(item.title)}</a>
        </h3>
        <p class="card-body">${esc(item.summary)}</p>
        <div class="laoma-box"><strong>老马说：</strong>${esc(item.laoma_take)}</div>
        <div class="card-foot">
          <a class="src-link" href="${esc(item.source_url)}" target="_blank" rel="noopener noreferrer">↗ ${esc(item.source_name)}</a>
          <div class="actions">
            <button class="act-btn ${isSaved ? "on" : ""}" data-act="save" data-key="${esc(key)}">${isSaved ? "★ 已藏" : "☆ 收藏"}</button>
            <button class="act-btn ${isRead ? "on" : ""}" data-act="read" data-key="${esc(key)}">${isRead ? "已读" : "标已读"}</button>
          </div>
        </div>
      </article>
    `;
  }

  function promoCardHtml(item) {
    const key = `promo:${item.id}`;
    const isSaved = savedSet.has(key);
    const st = promoStatusBadge(item);
    const stars = "★".repeat(Math.max(1, Math.min(5, Number(item.difficulty) || 2)));
    const ddl = item.deadline ? item.deadline : "长期有效";
    return `
      <article class="card ${item.urgent ? "urgent" : ""}">
        <div class="card-meta">
          <div class="badges">
            <span class="badge ${st.cls}">${st.text}</span>
            <span class="badge badge-muted">${esc(item.category)}</span>
            <span class="badge badge-muted">${esc(item.source_layer)}</span>
          </div>
          <span class="date-text">${stars}</span>
        </div>
        <h3 class="card-title">
          <a href="${esc(item.link)}" target="_blank" rel="noopener noreferrer">${esc(item.name)}</a>
        </h3>
        <div class="promo-kv">
          <div><span>额度：</span>${esc(item.amount)}</div>
          <div><span>截止：</span>${esc(ddl)}</div>
          <div style="grid-column: 1 / -1"><span>门槛：</span>${esc(item.threshold)}</div>
        </div>
        <p class="card-body">${esc(item.note)}</p>
        <div class="card-foot">
          <a class="src-link" href="${esc(item.link)}" target="_blank" rel="noopener noreferrer">↗ 前往领取</a>
          <div class="actions">
            <button class="act-btn ${isSaved ? "on" : ""}" data-act="save" data-key="${esc(key)}">${isSaved ? "★ 已藏" : "☆ 收藏"}</button>
          </div>
        </div>
      </article>
    `;
  }

  function renderNewsTab() {
    const all = hubData?.news?.items || [];
    const issue = currentIssue();
    if (!issue) {
      viewRoot.innerHTML = '<div class="empty-box">还没有新闻，点右上角 ↻ 刷新或等早上 08:10 同步。</div>';
      return;
    }
    const list = all.filter((x) => {
      if (x.date !== issue) return false;
      return matchesNewsFilter(x, newsFilter);
    });
    if (!list.length) {
      const fname = newsFilter === "ALL" ? "" : `该板块（${esc(newsFilter)}）`;
      viewRoot.innerHTML = `<div class="empty-box">${esc(issue)} 这一期没有${fname ? fname + "的" : ""}内容，换期数或点右上角 ↻ 刷新。</div>`;
      return;
    }
    const heads = list.filter((x) => x.priority === "headline");
    const picks = list.filter((x) => x.priority !== "headline");
    let html = "";
    if (heads.length) {
      html += `<div class="section-label"><span>🔥 本期头条</span><span>${heads.length} 条</span></div>`;
      html += heads.map(newsCardHtml).join("");
    }
    if (picks.length) {
      html += `<div class="section-label"><span>✨ 本期精选</span><span>${picks.length} 条</span></div>`;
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
      viewRoot.innerHTML = '<div class="empty-box">当前筛选下没有在架福利。</div>';
      return;
    }
    viewRoot.innerHTML = list.map(promoCardHtml).join("");
  }

  function todoDueBadge(item) {
    if (item.done) return { cls: "badge-ok", text: "已完成" };
    if (item.status === "overdue") return { cls: "badge-urgent", text: `逾期 ${Math.abs(item.days_left)} 天` };
    if (item.status === "today") return { cls: "badge-warn", text: "今天" };
    if (item.status === "upcoming") return { cls: "badge-muted", text: item.days_left === 1 ? "明天" : item.due.slice(5) };
    return { cls: "badge-muted", text: "未定日期" };
  }

  function todoCardHtml(item) {
    const b = todoDueBadge(item);
    const remind = !item.done && item.remind_today ? '<span class="badge badge-policy">🔔 提醒日</span>' : "";
    return `
      <article class="card todo-card ${item.done ? "is-done" : item.status === "overdue" ? "urgent" : ""}">
        <div class="card-meta">
          <div class="badges">
            <span class="badge ${b.cls}">${b.text}</span>
            ${remind}
          </div>
          ${item.due ? `<span class="date-text">${esc(item.due)}</span>` : ""}
        </div>
        <h3 class="todo-title">${item.done ? "✅ " : ""}${esc(item.title)}</h3>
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
      viewRoot.innerHTML = '<div class="empty-box">还没有待办。<br>跟老马说一句「帮我记个事：xxx，周五前做」，就会出现在这里；到点还会跟着早安一起发到微信。</div>';
      return;
    }
    if (!list.length) {
      viewRoot.innerHTML = `<div class="empty-box">${todoFilter === "DONE" ? "还没有已完成的待办。" : "没有到期的待办，清闲。"}</div>`;
      return;
    }
    viewRoot.innerHTML = list.map(todoCardHtml).join("");
  }

  function jobKindBadge(kind) {
    const map = { "企业研发": "badge-fin", "AI4S": "badge-ai", "国央企": "badge-ok", "体制内": "badge-bj", "教职": "badge-head", "博后": "badge-muted" };
    return map[kind] || "badge-muted";
  }

  function jobDeadlineText(item) {
    if (!item.deadline) return "长期";
    if (item.expired) return "已截止";
    const dl = Number(item.days_left);
    if (dl === 0) return "今天截止";
    if (dl > 0) return `截止 ${String(item.deadline).slice(5)}（${dl} 天）`;
    return `截止 ${String(item.deadline).slice(5)}`;
  }

  function jobCardHtml(item) {
    return `
      <article class="card job-card ${item.expired ? "is-read" : ""}">
        <div class="card-meta">
          <div class="badges">
            <span class="badge ${jobKindBadge(item.kind)}">${esc(item.kind)}</span>
            <span class="badge badge-muted">${esc(item.direction)}</span>
          </div>
          <span class="date-text">${esc(jobDeadlineText(item))}</span>
        </div>
        <h3 class="card-title">
          <a href="${esc(item.source_url)}" target="_blank" rel="noopener noreferrer">${esc(item.title)}</a>
        </h3>
        <div class="job-org">${esc(item.org)} · ${esc(item.location)}${item.salary ? ` · ${esc(item.salary)}` : ""}</div>
        <div class="laoma-box"><strong>老马说：</strong>${esc(item.note)}</div>
        <div class="card-foot">
          <a class="src-link" href="${esc(item.source_url)}" target="_blank" rel="noopener noreferrer">↗ ${esc(item.source_name)}</a>
        </div>
      </article>
    `;
  }

  function renderJobsTab() {
    const allItems = hubData?.jobs?.items || [];
    const active = allItems.filter((x) => !x.expired);
    const history = allItems.filter((x) => x.expired);
    if (!allItems.length) {
      viewRoot.innerHTML = '<div class="empty-box">就业市场还在搭，岗位马上来。<br>每天由老马从公司官网和招聘渠道整理，重点看企业研发、AI4S 和少量教职；已截止的岗位也留着做行情。</div>';
      return;
    }
    const note = hubData?.jobs?.market_note || "";
    const list = jobFilter === "ALL" ? active
      : jobFilter === "已截止" ? history
      : active.filter((x) => x.kind === jobFilter);
    let html = note ? `<div class="laoma-box market-note"><strong>老马看市场：</strong>${esc(note)}</div>` : "";
    html += list.length
      ? list.map(jobCardHtml).join("")
      : `<div class="empty-box">${jobFilter === "已截止" ? "还没有往期岗位。" : `「${esc(jobFilter)}」这个分类今天没有在招的岗位。`}</div>`;
    viewRoot.innerHTML = html;
  }

  function renderSavedTab() {
    const newsItems = (hubData?.news?.items || []).filter((x) => savedSet.has(`news:${x.id}`));
    const promoItems = (hubData?.promos?.items || []).filter((x) => savedSet.has(`promo:${x.id}`));
    if (!newsItems.length && !promoItems.length) {
      viewRoot.innerHTML = '<div class="empty-box">还没有收藏内容。在新闻窗或领鸡蛋里点「☆ 收藏」就会出现在这里。</div>';
      return;
    }
    let html = "";
    if (newsItems.length) {
      html += `<div class="section-label"><span>📰 收藏的新闻</span><span>${newsItems.length} 条</span></div>`;
      html += newsItems.map(newsCardHtml).join("");
    }
    if (promoItems.length) {
      html += `<div class="section-label"><span>🥚 收藏的福利</span><span>${promoItems.length} 条</span></div>`;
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
    viewRoot.innerHTML = `
      <section class="settings-card">
        <h3>Leegoal 个人工作台</h3>
        <div class="settings-row"><span>安装包版本</span><strong>v${APP_VERSION}</strong></div>
        <div class="settings-row"><span>界面版本（热更新）</span><strong>v${UI_VERSION}</strong></div>
        <div class="settings-row"><span>最近数据同步</span><span>${esc(updated)}</span></div>
        <div class="settings-row"><span>新闻窗定时</span><span>每天 07:30 采集 · 08:30 推微信</span></div>
        <div class="settings-row"><span>领鸡蛋定时</span><span>每天 07:00 巡检 · 08:10 同步</span></div>
        <div class="settings-row"><span>待办提醒</span><span>每天 09:00 随早安推送</span></div>
        <button class="primary-btn" id="btn-check-update">检查新版本 APK</button>
      </section>
      <section class="settings-card">
        <h3>数据与缓存</h3>
        <div class="settings-row"><span>已读记录</span><span>${readSet.size} 条</span></div>
        <div class="settings-row"><span>本地收藏</span><span>${savedSet.size} 条</span></div>
        <div class="btn-row">
          <button class="primary-btn" id="btn-export-backup">📤 导出备份</button>
          <button class="primary-btn" id="btn-toggle-import" style="background:#B45309;">📥 导入恢复</button>
        </div>
        <div id="backup-box" class="hidden">
          <textarea id="backup-text" class="backup-area" placeholder="在此粘贴之前导出的备份 JSON…"></textarea>
          <button class="primary-btn" id="btn-apply-import" style="background:#065F46;">确认恢复（合并现有记录）</button>
        </div>
        <button class="primary-btn" id="btn-clear-read" style="background:#52525B;">清空已读状态</button>
      </section>
    `;

    const backupBox = document.getElementById("backup-box");
    const backupText = document.getElementById("backup-text");
    const applyImportBtn = document.getElementById("btn-apply-import");

    document.getElementById("btn-export-backup").addEventListener("click", async () => {
      const payload = JSON.stringify({
        app: "Leegoal",
        exported_at: new Date().toISOString(),
        saved: [...savedSet],
        read: [...readSet],
      });
      backupText.value = payload;
      backupBox.classList.remove("hidden");
      applyImportBtn.classList.add("hidden");
      try {
        await navigator.clipboard.writeText(payload);
        showToast("备份已复制，直接发给微信老马保存即可");
      } catch {
        backupText.focus();
        backupText.select();
        showToast("已生成备份文本，全选复制保存即可");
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
        if (!s.length && !r.length) throw new Error("empty");
        s.forEach((k) => typeof k === "string" && savedSet.add(k));
        r.forEach((k) => typeof k === "string" && readSet.add(k));
        persistState();
        showToast(`已恢复：收藏 ${s.length} 条，已读 ${r.length} 条`);
        render();
      } catch {
        showToast("备份格式不对，请完整粘贴导出的 JSON");
      }
    });

    document.getElementById("btn-check-update").addEventListener("click", async () => {
      try {
        const res = await fetch(`./version.json?t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) throw new Error("无法获取版本信息");
        const ver = await res.json();
        if (ver.latest_version && ver.latest_version !== APP_VERSION && ver.apk_url) {
          showToast(`发现新版本 v${ver.latest_version}，正在跳转下载`);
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
    // 点回最新一期时回到「自动跟随」，以免新一期同步后还停在旧期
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
          showToast(`发现界面新版 v${ver.latest_version}，正在热更新…`);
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
