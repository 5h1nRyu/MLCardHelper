import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const chrome = process.env.MLCH_CHROME;

test("the phone and assistant are centered and fixed controls follow the phone", { skip: !chrome }, () => {
  const css = readFileSync(new URL("../orical.css", import.meta.url), "utf8");
  const sample = withSidebar => `<!doctype html><style>
    body { margin: 0 }
    #__nuxt { height: 900px }
    .e2e--layout-header, .m--popup-base, .o--nav-bar { position: fixed; left: 0; right: 0 }
    .mvp-select-collapsed-wrapper { position: fixed; right: 10px; width: 50px }
    </style><style>${css}</style>
    <div id="mlch-phone">
      <div id="__nuxt"><header class="e2e--layout-header"></header><nav class="o--nav-bar"></nav>
        <div class="mvp-select-collapsed-wrapper"></div></div>
      <div id="teleports"><div class="m--popup-base"></div></div>
    </div>
    ${withSidebar ? '<aside class="mlch-sidebar"><section class="mlch-panel">' +
      '<header class="mlch-header"><span class="mlch-symbol"></span><h2>预测助手</h2></header>' +
      '<button class="mlch-fill">一键填入</button><div class="mlch-author">@5h1nRyu</div></section></aside>' : ''}`;
  const scenarios = [[1200, true], [750, true], [649, true], [375, false], [1200, false]];
  const fixture = `<!doctype html><body><script>
    const wide = ${JSON.stringify(sample(true))};
    const solo = ${JSON.stringify(sample(false))};
    const scenarios = ${JSON.stringify(scenarios)};
    Promise.all(scenarios.map(([width, sidebar]) => new Promise(resolve => {
      const frame = document.createElement("iframe");
      frame.width = width;
      frame.height = 480;
      frame.onload = () => {
        const doc = frame.contentDocument;
        const rect = selector => {
          const node = doc.querySelector(selector);
          return node ? node.getBoundingClientRect().toJSON() : null;
        };
        const panel = doc.querySelector(".mlch-panel");
        const decoration = panel && ["::before", "::after"].map(part => {
          const style = frame.contentWindow.getComputedStyle(panel, part);
          return { clip: style.clipPath, pointerEvents: style.pointerEvents };
        });
        const authorGap = panel && rect(".mlch-author").top - rect(".mlch-fill").bottom;
        resolve({ width: doc.documentElement.clientWidth, phone: rect("#mlch-phone"),
          sidebar: rect(".mlch-sidebar"), fixed: [rect(".e2e--layout-header"), rect(".o--nav-bar"),
            rect(".m--popup-base")], reopen: rect(".mvp-select-collapsed-wrapper"), decoration, authorGap });
      };
      frame.srcdoc = sidebar ? wide : solo;
      document.body.append(frame);
    }))).then(results => {
      document.body.dataset.mlchLayout = btoa(JSON.stringify(results));
    });
    </script>`;
  const directory = mkdtempSync(join(tmpdir(), "mlch-layout-"));
  try {
    const file = join(directory, "layout.html");
    writeFileSync(file, fixture);
    const html = execFileSync(chrome, [
      "--headless", "--no-sandbox", "--disable-background-networking", "--dump-dom",
      "--virtual-time-budget=2000", pathToFileURL(file).href
    ], { encoding: "utf8", timeout: 20000, stdio: ["ignore", "pipe", "ignore"] });
    const output = html.match(/data-mlch-layout="([^"]+)"/)?.[1];
    assert.ok(output, "Chrome must report the rendered geometry");
    const results = JSON.parse(Buffer.from(output, "base64").toString("utf8"));
    assert.equal(results.length, scenarios.length);
    for (const [index, { width, phone, sidebar, fixed, reopen, decoration, authorGap }] of results.entries()) {
      const [viewport, withSidebar] = scenarios[index];
      const showSidebar = viewport >= 650 && withSidebar;
      const right = showSidebar ? sidebar.right : phone.right;
      assert.equal(Boolean(sidebar?.width), showSidebar);
      assert.ok(Math.abs(phone.left - (width - right)) <= 1, `Unequal margins at ${viewport}px`);
      if (showSidebar) {
        assert.ok(Math.abs(sidebar.left - phone.right - 16) <= 1);
        assert.equal(authorGap, 26);
        for (const part of decoration) {
          assert.match(part.clip, /^polygon\(/);
          assert.equal(part.pointerEvents, "none");
        }
      }
      for (const item of fixed) assert.ok(Math.abs(item.left - phone.left) <= 1);
      assert.ok(Math.abs(fixed.at(-1).right - phone.right) <= 1);
      assert.ok(Math.abs(reopen.right - phone.right + 10) <= 1,
        `Reopen control ends at ${reopen.right}px, expected ${phone.right - 10}px at ${viewport}px`);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
