# Leegoal · 李哥专属移动端工作台

> **Android 独立 APK 壳 + GitHub Pages 免费热更新**
> - 📰 **新闻窗**：同步自 `muse-daily-space`（每天 14:00）
> - 🥚 **领鸡蛋**：同步自 `lingjidan-space`（每天 09:00）
> - ★ **本地收藏与已读**：支持离线缓存、单手触控、应用内检查 APK 更新

---

## 一、如何一键云端打包 APK（无需本机装 Android Studio）

1. 在你的 GitHub 上新建一个仓库（例如 `leegoal-app`，建议设为 Public 以免费使用 GitHub Pages）。
2. 在本目录绑定远程并首次推送：
   ```powershell
   cd C:\Users\lihaoran\HermesSpaces\leegoal-app
   git remote add origin https://github.com/<你的GitHub用户名>/leegoal-app.git
   git push -u origin master
   ```
3. **开启 GitHub Pages（实现内容和界面的免重装热更新）**：
   - 打开仓库 → `Settings` → `Pages` → `Build and deployment` 的 `Source` 选 **`GitHub Actions`**。
   - 推送后 `Deploy Leegoal Pages` 会自动把 `web/` 发布到 `https://<你的用户名>.github.io/leegoal-app/`。
4. **一键生成并下载安卓 APK**：
   - 打开仓库 → `Actions` → 点左侧 **`Build Leegoal Android APK`** → 点右上角 **`Run workflow`**（勾选 `Publish a GitHub Release`）。
   - 等待约 2–3 分钟，在仓库右侧 **`Releases`** 里直接下载 **`Leegoal-v1.0.0.apk`**！
   - *(可选进阶)* 如果希望以后每次大版本升级都能“直接覆盖安装不卸载”，在仓库 `Settings → Secrets → Actions` 里填入固定签名密钥：`ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`。不填也能正常出包安装。

---

## 二、荣耀手机（MagicOS）安装与更新指引

1. 把 `Leegoal-v1.0.0.apk` 发到荣耀手机上（微信文件传输或手机浏览器直接打开 GitHub Release 下载）。
2. 点击安装包：荣耀首次安装非应用市场 APK 会弹「外部来源应用 / 纯净模式风险提示」，选择 **「继续安装」** 并输入一次锁屏密码即可正常安装。
3. **日常更新（99% 免重装）**：以后每天新闻更新、改页面样式、加新 Tab 模块，只要推送 `web/`，打开手机上的 Leegoal 就会自动热更新。
4. **大版本 APK 升级**：在 App 底部 **「⚙️ 我的」→「检查新版本 APK」** 即可一键跳到最新版下载。

---

## 三、本地日常同步命令

```powershell
# 手动同步本地最新新闻 + 领鸡蛋数据并校验
python scripts/sync_data.py

# 同步并自动提交推送到 GitHub（触发手机端热更新）
python scripts/sync_data.py --push
```
