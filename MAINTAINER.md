# Leegoal App · Hermes 维护与发版手册

本仓库已正式交接给 Hermes Agent（老马）长期维护。李哥在微信或桌面端要求修改界面、加新板块、改图标、或发新 APK 时，按本手册直接执行。

## 一、仓库与线上地址

- **本地路径**：`C:\Users\lihaoran\HermesSpaces\leegoal-app`
- **GitHub 仓库（小号隔离，勿与学术大号混淆）**：`https://github.com/charleslee41888-prog/leegoal-app`
- **热更新托管（GitHub Pages）**：`https://charleslee41888-prog.github.io/leegoal-app/`
- **Git 凭证**：已在本仓库配置 `credential.useHttpPath=true` 与独立 `origin`（含小号用户名）。本机 git 默认的 `credential.helper=helper-selector` 会要密码卡住，所以 `.git/config` 里加了 `credential.helper=""` + `credential.helper=manager`（走 Windows 凭据管理器里已存的 `git:https://github.com/charleslee41888-prog/leegoal-app.git`）。push 时带上 `GCM_INTERACTIVE=never GIT_TERMINAL_PROMPT=0 HTTPS_PROXY=http://127.0.0.1:7890`（需保证代理在跑），直接 `git push origin main` 即可。

## 二、核心目录与职责

| 路径 | 职责 |
|---|---|
| `web/index.html`, `web/styles.css`, `web/app.js`, `web/sw.js` | 手机端单手触控 Web App（五个底栏：新闻窗 / 领鸡蛋 / 待办 / 收藏 / 我的；顶部期号条可按日期切换期数，筛选含三大分类 + `国家政策` 主题板块，支持热更新、离线缓存、收藏/已读导出导入） |
| `web/data/hub.json`, `web/version.json` | 由 `scripts/sync_data.py` 自动生成的数据与版本清单（勿手改 `hub.json`） |
| `data/jobs.json` | 就业市场真源（`market_note` + `items`：id/title/org/kind∈企业研发·AI4S·教职·博后 /direction/location/salary/deadline/source_name/source_url/note）；由 `sync_data.py` 汇总进 hub.jobs（算出 `days_left`/`expired`/`stats`），App「就业」tab 展示 |
| `data/todos.json`, `scripts/todo.py` | 待办真源与管理 CLI（`add` / `done` / `edit` / `reopen` / `rm` / `list`，带 `--push` 自动同步上线） |
| `scripts/sync_data.py` | 汇总 `muse-daily-space/data/news.json`、`lingjidan-space/data/promos.json` 与 `data/todos.json` 并校验（仅标准库）；新闻只保留最近 60 天（`NEWS_RETENTION_DAYS`）进 hub.json，原始 news.json 仍是全量；透传每条新闻的可选 `topics` 数组（目前是 `国家政策`，与三大 `category` 正交），并汇总到 `news.stats.by_topic`；待办计算出 `status` / `days_left` / `remind_today` 与 `todos.stats` |
| `tests/test_sync_data.py` | 数据同步单元测试（改完脚本必须跑 `python -m unittest discover -s tests -v`） |
| `assets/icon-only.png`, `assets/icon-foreground.png`, `assets/icon-background.png` | Android 自适应黑金桌面图标源图（1024x1024 PNG） |
| `.github/workflows/deploy-pages.yml` | 推送 `web/**` 到 `main` 时自动部署 GitHub Pages 热更新 |
| `.github/workflows/build-apk.yml` | 推送 `v*` 标签（或手动触发）时云端编译并签名发布 Android Release APK |

## 三、两类更新的标准操作

### 1. 界面 / 新功能 / 新板块更新（热更新，手机免重装 APK）
1. 修改 `web/` 下的 HTML/CSS/JS；
2. 顺手递增三处版本号：`web/index.html` 里的 `?v=...` 查询参数、`web/sw.js` 里的 `CACHE_NAME`、`web/app.js` 顶部的 `UI_VERSION`（例如统一 `1.0.3-b4`）。**绝对不要动 `APP_VERSION`**——那是安装包版本，只在发新 APK 时改（见第 2 类更新），否则点 ↻ 会误报「发现界面新版」乱 reload，「检查新版本 APK」也会拿旧包骗下载；「我的」页里「安装包版本」和「界面版本（热更新）」分开显示，李哥看界面版本来确认热更有没有到；
3. 若改了 `scripts/sync_data.py`，必须跑 `python -m unittest discover -s tests -v` 和 `python scripts/sync_data.py`；
4. `git add` → `git commit` → `git push origin main`；约 40 秒后 GitHub Pages 自动生效，李哥在手机点右上角 `↻` 即可。

### 2. 改桌面图标 / 加原生安卓权限 / 发新版 APK
1. 替换 `assets/icon-only.png`、`assets/icon-foreground.png`、`assets/icon-background.png` 与 `web/assets/icon-*.png`；
2. 同步升级 `package.json` 的 `version` 与 `web/app.js` 的 `APP_VERSION`（例如 `1.0.3`）；
3. 运行：
   `python scripts/sync_data.py --app-version 1.0.3 --version-code <递增整数> --apk-url "https://github.com/charleslee41888-prog/leegoal-app/releases/download/v1.0.3/Leegoal-v1.0.3.apk"`
4. 提交并推标签：`git tag v1.0.3 && git push origin main --tags`（云端自动编译并发布 Release）。
5. 固定签名证书存于本地 `.local-signing-secrets.txt`（已 gitignore，**严禁提交或泄露到公开仓库**）。

## 四、早晨自动流水线（Hermes Cron）

- `07:00`：`领鸡蛋 Space · 每日巡检`（更新 `promos.json` 并推微信）
- `07:30`：`Muse 每日新闻窗`（早间采集、更新 `news.json`、生成 `dashboard.html` 与 `reports/YYYY-MM-DD.md`，不发微信）
- `08:30`：`Leegoal 手机端自动同步`（`sync_leegoal.py`，0 Token 静默把最新新闻 + 领鸡蛋推上 GitHub Pages；随后跑 `scripts/pages_watchdog.py` 盯 Deploy Pages 的结果——`deploy-pages` 偶发 `No artifacts named "github-pages"` 假失败（12-15、12-17 各一次），watchdog 会在 run 失败或线上 `hub.json` 的 `generated_at` 落后时用 API 重新 `workflow_dispatch` 部署（最多 2 次）并核对线上与本地一致，不行才 exit 1；cron 已设 `failure_deliver=weixin`，失败会微信告警；`sync_leegoal.py` 末尾还会检查 `news.latest_date` 是否等于今天，不等于（07:30 采集挂了）同样 exit 2 触发微信告警）
- `08:30`：`Muse 每日新闻窗 · 08:30 准点推送`（`send_muse_report.py`，0 Token 准点把当天 `reports/YYYY-MM-DD.md` 推到微信）
- `09:00`：`每日早安问候（北京）`（挂了 `todos_brief.py`：上下文带入【今日待办】，早安消息后面自动附上当日到期 / 逾期 / 提醒日的待办）

## 五、待办管理（Leegoal · 待办板块）

- 真源：`data/todos.json`（**不要**手改 `web/data/hub.json`）。字段：`id` / `title` / `note` / `due`（截止日 `YYYY-MM-DD` 或 `null`）/ `remind_on`（指定提醒日或 `null`）/ `done` / `created_at` / `done_at`。
- 李哥聊天里说「帮我记个事：xxx，周五前」时，直接用 CLI 操作并推送：
  - `python scripts/todo.py add "交报销单" --due 2026-12-18 --remind 2026-12-18 --note "带发票" --push`
  - `python scripts/todo.py done <id 或标题关键词> --push`（还有 `reopen` / `edit --due ...` / `rm` / `list [--all]`）
  - `--push` = 保存后自动跑 `sync_data.py --push`，约 40 秒后手机上点 ↻ 生效。
- 微信提醒规则：每天 09:00 的早安 cron（33ed25baf5ec）带 `todos_brief.py`，列出「今天要办（`due` 到当天或已逾期）」和「`remind_on` 已到日的」未完成待办，最多 8 条；没有到期待办就不提。
- App 端「待办」页只读：筛选 待办 / 今天 / 已完成，按 逾期 → 今天 → 未来 → 未定日期 → 已完成 排序。

## 六、就业市场板块（2026-12-23 加）

- 真源：`data/jobs.json`（不要手改 `web/data/hub.json`）。`kind` 仅限 `企业研发` / `AI4S` / `教职` / `博后`；`deadline` 可为 `null`；过期岗位保留 180 天做行情分析（`JOB_HISTORY_DAYS`），App 里「往期」筛选可见；更早的丢弃。
- 内容口径（李哥要求）：岗位信息面向他本人——北理工力学直博（2029 毕业）、电化学固体力学/电池负极界面电子转移（DFT/VASP、MD、MLIP）；重心放**企业研发岗**（宁德时代、比亚迪、华为、寒武纪、特变电工、中科海钠、深势科技、晶泰科技、安世亚太、索辰科技 + AI4S 新公司），教职少量保留、博后尽量减少、**北上广降权**；`market_note` 由老马每天写 3–5 句行业观察。
- 改完 `data/jobs.json` 后：`python scripts/sync_data.py --out web/data/hub.json --version-out web/version.json --push`，再 `python scripts/pages_watchdog.py` 确认上线。
