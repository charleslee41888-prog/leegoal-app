import { readFileSync, writeFileSync } from "node:fs";

const configPath = new URL("../capacitor.config.json", import.meta.url);
const contents = readFileSync(configPath, "utf8");
const config = JSON.parse(contents);
const pagesUrl = (process.env.LEEGOAL_PAGES_URL ?? "").trim();

if (pagesUrl) {
  let parsedUrl;
  try {
    parsedUrl = new URL(pagesUrl);
  } catch {
    // Invalid URLs are handled together below.
  }
  if (
    !pagesUrl.startsWith("https://") ||
    parsedUrl?.protocol !== "https:" ||
    !parsedUrl.hostname ||
    parsedUrl.username ||
    parsedUrl.password ||
    /[\s\\]/.test(pagesUrl)
  ) {
    throw new Error("LEEGOAL_PAGES_URL must be a valid https:// URL without credentials.");
  }
  config.server = { ...config.server, url: parsedUrl.href };
} else {
  delete config.server;
}

const updated = JSON.stringify(config, null, 2) + "\n";
if (updated !== contents) {
  writeFileSync(configPath, updated);
}
