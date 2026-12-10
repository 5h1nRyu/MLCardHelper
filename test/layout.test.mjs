import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const chrome = process.env.MLCH_CHROME;

test("the phone stays centered and the assistant fits its content", { skip: !chrome }, () => {
  const css = readFileSync(new URL("../orical.css", import.meta.url), "utf8");
  const features = [
    ["一键填入", "自动读取官网对阵并填入选手最高倍率卡片"],
    ["长按换位", "长按已选卡片可以更换顺位"],
    ["卡片筛选", "预测卡库仅显示本场参赛选手的可用卡片"]
  ].map(([title, text]) => '<div class="mlch-feature"><span class="mlch-symbol"></span>' +
    '<div class="mlch-feature-text"><h3>' + title + '</h3><p>' + text + '</p></div></div>').join("");
  const options = ["选手排名排序", "队伍排名排序", "卡片倍率排序", "随机排序"]
    .map(label => '<label class="mlch-order"><input type="radio">' + label + '</label>').join("");
  const sample = state => `<!doctype html><style>
    body { margin: 0 }
    #__nuxt { height: 900px }
    .parent-fit-top { top: 0; left: 0; right: 0 }
    .fixed, .m--popup-base, .o--nav-bar { position: fixed; left: 0; right: 0 }
    .absolute { position: absolute }
    .parent-fit { inset: 0 }
    .parent-fit-bottom { bottom: 0; left: 0; right: 0 }
    .a-video[data-v-test] { object-fit: cover }
    .animation-actions { box-sizing: border-box; padding: 20px; text-align: right }
    .account-row { display: flex; justify-content: space-between; padding: 0 10px }
    .account-name { width: 130px }
    .account-wallet { width: 135px }
    .mvp-select-collapsed-wrapper { position: fixed; right: 10px; width: 50px }
    </style><style>${css}</style>
    <div id="mlch-phone">
      <div id="__nuxt"><header class="e2e--layout-header parent-fit-top fixed">
        <div class="account-row"><span class="account-name">Account</span><span class="account-wallet">Wallet</span></div>
      </header><nav class="o--nav-bar"></nav>
        <div class="mvp-select-collapsed-wrapper"></div>
        <div class="absolute parent-fit">
          <video class="a-video absolute parent-fit e2e--animation-video" data-v-test style="width: 100%; height: 100%"></video>
          <div class="fixed parent-fit-bottom animation-actions"><button>Skip</button></div>
        </div>
      </div>
      <div id="teleports"><div class="m--popup-base"></div></div>
    </div>
    ${state === "open" ? '<aside class="mlch-sidebar"><div class="mlch-panel-stack"><section class="mlch-panel">' +
      '<header class="mlch-header"><span class="mlch-symbol"></span><h2>预测助手</h2></header>' +
      '<div class="mlch-panel-body">' + features + '</div>' +
      '<footer class="mlch-home-footer"><button class="mlch-fill">一键填入</button>' +
      '<div class="mlch-home-meta"><div class="mlch-author"><span class="mlch-avatar"></span>' +
      '<span class="mlch-author-name">豬頭神龍</span><a class="mlch-social"></a><a class="mlch-social"></a></div>' +
      '<button class="mlch-symbol mlch-settings-button" aria-label="设置"></button></div></footer></section>' +
      '<section class="mlch-panel" hidden><header class="mlch-header"><span class="mlch-symbol"></span><h2>设置</h2></header>' +
      '<div class="mlch-panel-body"><label class="mlch-coverage">覆盖原有卡片<input type="checkbox"></label>' +
      '<fieldset class="mlch-orders"><legend>默认排序策略</legend>' + options + '</fieldset></div>' +
      '<footer class="mlch-settings-footer"><span class="mlch-version-label">当前版本</span>' +
      '<span class="mlch-version">v9.8.7</span></footer></section></div>' +
      '<section class="mlch-panel" hidden><header class="mlch-header">分享预测</header>' +
      '<div class="mlch-panel-body"><div style="height:700px"></div></div>' +
      '<div class="mlch-actions mlch-share-actions"><button>复制图片</button></div></section></aside>' :
      state === "closed" ? '<aside class="mlch-sidebar" data-mlch-collapsed>' +
      '<button class="mlch-reopen">预测助手</button></aside>' : ''}`;
  const scenarios = [[1200, "open", 720], [900, "open", 720], [900, "open", 340], [899, "open"], [375, "none"],
    [1200, "none"], [1200, "closed"], [900, "closed"]];
  const fixture = `<!doctype html><body><script>
    const pages = ${JSON.stringify(Object.fromEntries(["open", "closed", "none"].map(state => [state, sample(state)])))};
    const scenarios = ${JSON.stringify(scenarios)};
    Promise.all(scenarios.map(([width, sidebar, height = 480]) => new Promise(resolve => {
      const frame = document.createElement("iframe");
      frame.width = width;
      frame.height = height;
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
        const meta = panel && rect(".mlch-home-meta");
        const author = panel && rect(".mlch-author");
        const settings = panel && rect(".mlch-settings-button");
        const featureGap = panel && rect(".mlch-fill").top - rect(".mlch-feature:last-child").bottom;
        const descriptionLineHeight = panel && frame.contentWindow
          .getComputedStyle(panel.querySelector(".mlch-feature p")).lineHeight;
        const panels = Array.from(doc.querySelectorAll(".mlch-panel"));
        const footers = [];
        const scrolls = [];
        const stack = doc.querySelector(".mlch-panel-stack");
        let version;
        const panelHeights = panels.map(current => {
          stack.hidden = current.parentElement !== stack;
          for (const item of panels) item.hidden = item !== current;
          const bounds = current.getBoundingClientRect();
          const footer = current.querySelector("footer")?.getBoundingClientRect();
          if (footer) footers.push(bounds.bottom - footer.bottom);
          const label = current.querySelector(".mlch-version-label")?.getBoundingClientRect();
          if (label) version = { footer, label, value: rect(".mlch-version") };
          const body = current.querySelector(".mlch-panel-body");
          scrolls.push(body.scrollHeight > body.clientHeight);
          return current.getBoundingClientRect().height;
        });
        const shareActions = rect(".mlch-share-actions");
        const collapsed = doc.querySelector(".mlch-sidebar[data-mlch-collapsed]");
        const video = doc.querySelector(".e2e--animation-video");
        const skip = doc.querySelector(".animation-actions button");
        const skipBounds = skip.getBoundingClientRect();
        resolve({ width: doc.documentElement.clientWidth, phone: rect("#mlch-phone"),
          sidebar: rect(".mlch-sidebar"), fixed: [rect(".e2e--layout-header"), rect(".o--nav-bar"),
            rect(".m--popup-base")], reopen: rect(".mvp-select-collapsed-wrapper"), decoration, meta, author, settings,
          wallet: rect(".account-wallet"), panelHeights, shareActions, scrolls, footers, version, featureGap, descriptionLineHeight,
          video: video.getBoundingClientRect().toJSON(),
          videoFit: frame.contentWindow.getComputedStyle(video).objectFit,
          skip: skipBounds.toJSON(),
          skipClickable: doc.elementFromPoint(skipBounds.left + skipBounds.width / 2,
            skipBounds.top + skipBounds.height / 2) === skip,
          collapsedOverflow: collapsed && frame.contentWindow.getComputedStyle(collapsed).overflow });
      };
      frame.srcdoc = pages[sidebar];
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
    for (const [index, result] of results.entries()) {
      const { width, phone, sidebar, fixed, reopen, decoration, meta, author, settings, wallet, panelHeights,
        shareActions, scrolls, footers, version, featureGap, descriptionLineHeight, collapsedOverflow,
        video, videoFit, skip, skipClickable } = result;
      const [viewport, state, height = 480] = scenarios[index];
      const showSidebar = viewport >= 900 && state !== "none";
      assert.equal(Boolean(sidebar?.width), showSidebar);
      assert.ok(Math.abs(phone.left - (width - phone.right)) <= 1, `Unequal margins at ${viewport}px`);
      if (showSidebar) {
        assert.ok(Math.abs(sidebar.left - phone.right - 16) <= 1);
        assert.ok(sidebar.right <= width - 15, `The assistant overflows at ${viewport}px`);
      }
      if (showSidebar && state === "closed") assert.equal(collapsedOverflow, "clip");
      if (showSidebar && state === "open") {
        assert.equal(settings.right, meta.right);
        assert.ok(settings.left >= author.right + 7);
        assert.ok(panelHeights.every(panelHeight => panelHeight <= height - 32),
          `Panels at ${viewport} × ${height}: ${panelHeights.join(", ")}`);
        assert.equal(panelHeights[0], panelHeights[1]);
        assert.equal(footers.length, 2);
        assert.ok(footers.every(gap => gap >= 12));
        assert.equal(version.label.left, version.footer.left);
        assert.equal(version.value.left - version.label.right, 6);
        if (height === 720) {
          assert.deepEqual(scrolls.slice(0, 2), [false, false]);
          assert.equal(featureGap, 8);
          assert.equal(descriptionLineHeight, "18px");
          assert.ok(panelHeights.slice(0, 2).every(panelHeight => panelHeight < 480));
        }
        assert.ok(scrolls[2]);
        assert.ok(shareActions.bottom <= sidebar.bottom);
        for (const part of decoration) {
          assert.match(part.clip, /^polygon\(/);
          assert.equal(part.pointerEvents, "none");
        }
      }
      for (const item of fixed) {
        assert.ok(Math.abs(item.left - phone.left) <= 1);
        assert.ok(Math.abs(item.right - phone.right) <= 1,
          `Fixed element ends at ${item.right}px, expected ${phone.right}px at ${viewport}px`);
      }
      assert.ok(Math.abs(wallet.right - phone.right + 10) <= 1);
      assert.ok(Math.abs(video.left - phone.left) <= 1 && Math.abs(video.right - phone.right) <= 1,
        `Draw video bounds ${video.left}–${video.right} exceed the phone column at ${viewport}px`);
      assert.equal(video.top, 0);
      assert.equal(video.bottom, height);
      assert.equal(videoFit, "contain");
      assert.ok(Math.abs(skip.right - (phone.right - 20)) <= 1);
      assert.equal(skip.bottom, height - 20);
      assert.ok(skipClickable, `Skip button is clipped at ${viewport}px`);
      assert.ok(Math.abs(reopen.right - phone.right + 10) <= 1,
        `Reopen control ends at ${reopen.right}px, expected ${phone.right - 10}px at ${viewport}px`);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
