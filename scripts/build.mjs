import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";

const root = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, root), "utf8");
const repository = "https://github.com/5h1nRyu/MLPick";
const releaseAssets = repository + "/releases/latest/download/";
const [manifestText, phoneIdentity, phoneLayout, officialModule, orical, css, userscript, license] =
  await Promise.all([
    "manifest.json", "phone-identity.js", "phone-layout.js", "official.mjs",
    "orical.js", "orical.css", "userscript/start.js", "LICENSE"
  ].map(read));
const { name, version } = JSON.parse(manifestText);
const userscriptFile = name + ".user.js";
const metadataFile = name + ".meta.js";
const args = process.argv.slice(2);
const tag = args.find(arg => arg.startsWith("--tag="))?.slice(6);
if (tag !== undefined && tag !== "v" + version) {
  throw new Error("发布标签必须与 manifest.json 版本一致，当前版本为 v" + version);
}

const metadata = [
  "// ==UserScript==",
  "// @name         " + name,
  "// @namespace    " + repository,
  "// @version      " + version,
  "// @description  ORICAL 着顺预测的卡牌筛选、一键填入和长按换位",
  "// @license      MIT",
  "// @match        https://m-league.orical.jp/*",
  "// @run-at       document-start",
  "// @noframes",
  "// @sandbox      raw",
  "// @grant        unsafeWindow",
  "// @grant        GM_addStyle",
  "// @grant        GM_xmlhttpRequest",
  "// @connect      m-league.jp",
  "// @homepageURL  " + repository,
  "// @updateURL    " + releaseAssets + metadataFile,
  "// @downloadURL  " + releaseAssets + userscriptFile,
  "// ==/UserScript==",
  ""
].join("\n");

// official.mjs is shared with the extension. Only its trailing export needs adapting for a classic script.
const officialExports = /^export \{ [\w, ]+ \};\s*$/m;
if (!officialExports.test(officialModule)) throw new Error("official.mjs 缺少可打包的导出声明");
const official = officialModule.replace(officialExports, "").trimEnd();
const indent = (source, spaces) => source.trimEnd().split("\n")
  .map(line => line ? " ".repeat(spaces) + line : "").join("\n");

const bundle = [
  metadata,
  "/*\n" + license.trimEnd() + "\n*/",
  "(() => {",
  '  "use strict";',
  "  const { document, location, navigator } = unsafeWindow;",
  '  if (location.origin !== "https://m-league.orical.jp" || unsafeWindow.top !== unsafeWindow) return;',
  "",
  "  if (!/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)) {",
  "    try {",
  indent(phoneIdentity, 6),
  "    } catch {",
  "      // DevTools device emulation can supply the mobile identity if the page cannot be patched.",
  "    }",
  "  }",
  indent(phoneLayout, 2),
  "",
  indent(official, 2),
  "",
  indent(orical, 2),
  "",
  "  const mlchVersion = " + JSON.stringify(version) + ";",
  "  const mlchStyles = " + JSON.stringify(css) + ";",
  indent(userscript, 2),
  "})();",
  ""
].join("\n");

new Script(bundle, { filename: userscriptFile });
const dist = new URL("dist/", root);
await mkdir(dist, { recursive: true });
await Promise.all([
  writeFile(new URL(metadataFile, dist), metadata),
  writeFile(new URL(userscriptFile, dist), bundle)
]);

if (args.includes("--extension-zip")) {
  const extensionFiles = [
    "README.md", "LICENSE", "manifest.json", "background.js", "phone-rules.json", "phone-identity.js",
    "docs/screenshots/assistant.png", "docs/screenshots/settings.png",
    "phone-layout.js", "official.mjs", "official-bridge.js", "orical.js", "orical-entry.js", "orical.css"
  ];
  execFileSync("zip", ["-q", "-FS", "dist/" + name + "-extension.zip", ...extensionFiles], {
    cwd: fileURLToPath(root)
  });
}
