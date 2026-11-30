import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const script = read("dist/MLCardHelper.user.js");
const metadata = read("dist/MLCardHelper.meta.js");
const manifest = JSON.parse(read("manifest.json"));
const now = new Date().toISOString();
const nameList = ["内川幸太郎", "滝沢和典", "佐々木寿人", "伊達朱里紗"];
const players = nameList.map((name, index) => ({ name, playerId: "P" + index, teamId: "T" + index }));
const format = { mode: "api", stale: false, season: { id: "test", phase: "regular" } };
const games = { ...format, games: [{ no: 1, desk: 0, date: now, players }] };
const stats = {
  ...format,
  stats: {
    teams: players.map(({ teamId, name }, index) => ({
      id: teamId, players: [name], metrics: [{ name: "ポイント", values: [40 - index] }]
    }))
  }
};

class Element extends EventTarget {
  children = [];
  parentNode = null;
  attributes = new Map();
  className = "";
  textContent = "";

  get isConnected() { return this.id === "html" || Boolean(this.parentNode?.isConnected); }
  get firstElementChild() { return this.children[0]; }
  hasAttribute(name) { return this.attributes.has(name); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  remove() {
    if (!this.parentNode) return;
    const { children } = this.parentNode;
    children.splice(children.indexOf(this), 1);
    this.parentNode = null;
  }
  append(...nodes) {
    for (const node of nodes) {
      node.remove();
      node.parentNode = this;
      this.children.push(node);
    }
  }
  before(node) {
    node.remove();
    node.parentNode = this.parentNode;
    const { children } = this.parentNode;
    children.splice(children.indexOf(this), 0, node);
  }
  querySelector(selector) {
    for (const node of this.children) {
      if (selector === "#" + node.id || node.className.split(" ").includes(selector.slice(1))) return node;
      const match = node.querySelector(selector);
      if (match) return match;
    }
    return null;
  }
}

function fixture({
  origin = "https://m-league.orical.jp", wide = true, iframe = false, request,
  desks = ["aTable"], preferences = new Map()
} = {}) {
  const document = new EventTarget();
  const html = new Element();
  html.id = "html";
  const body = new Element();
  const nuxt = new Element();
  nuxt.id = "__nuxt";
  html.append(body);
  body.append(nuxt);
  const tables = desks.map((type, index) => {
    const table = new Element();
    nuxt.append(table);
    return { component: {
      type: { name: "OMvpTabContentMleague" },
      props: { type, gamble: { id: index + 1, date: now } },
      vnode: { el: table }
    } };
  });
  nuxt._vnode = { component: {
    type: { name: "MvpIndex" },
    setupState: { aTableGamble: {} },
    appContext: { config: { globalProperties: {} } },
    subTree: { children: tables }
  } };
  Object.assign(document, {
    documentElement: html, body, readyState: "loading",
    createElement: () => new Element(),
    createTextNode: text => Object.assign(new Element(), { textContent: text }),
    getElementById: id => html.querySelector("#" + id),
    querySelector: selector => html.querySelector(selector)
  });
  const pageWindow = Object.assign(new EventTarget(), {
    document, Element, HTMLElement: Element,
    location: { origin, pathname: "/mvp/mleague" },
    navigator: { userAgent: "Desktop" },
    localStorage: {
      getItem: key => preferences.get(key) ?? null,
      setItem: (key, value) => preferences.set(key, value)
    },
    matchMedia: () => Object.assign(new EventTarget(), { matches: wide })
  });
  pageWindow.top = iframe ? {} : pageWindow;
  const frames = [];
  const requests = [];
  const styles = [];
  const timers = new Map();
  const context = {
    window: pageWindow, document, unsafeWindow: pageWindow, Event, Element,
    MutationObserver: class { observe() {} disconnect() {} },
    GM_addStyle: style => styles.push(style),
    GM_xmlhttpRequest(options) {
      requests.push(options);
      if (request) return request(options);
      const lineup = desks.includes("bTable")
        ? { ...games, games: [...games.games, { ...games.games[0], desk: 1 }] }
        : games;
      const data = options.url.endsWith("games") ? lineup : stats;
      queueMicrotask(() => options.onload({ status: 200, finalUrl: options.url, response: data }));
      return { abort() {} };
    },
    setInterval() {},
    setTimeout(callback) {
      const id = Symbol();
      timers.set(id, callback);
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    requestAnimationFrame: callback => frames.push(callback)
  };
  return {
    context, document, pageWindow, styles, requests, timers,
    load() {
      document.readyState = "interactive";
      document.dispatchEvent(new Event("DOMContentLoaded"));
    },
    async refresh() {
      while (frames.length) {
        frames.shift()();
        await setImmediate();
      }
    },
    button: () => body.querySelector(".mlch-fill"),
    notes: () => body.querySelector(".mlch-panel")?.children.at(-2).textContent
  };
}

test("generated userscript and update metadata use the same extension version", () => {
  assert.ok(script.startsWith(metadata));
  assert.match(metadata, /^\/\/ @version\s+(\d+\.\d+\.\d+)$/m);
  assert.equal(metadata.match(/^\/\/ @version\s+(\S+)$/m)[1], manifest.version);
  const release = "https://github.com/5h1nRyu/MLCardHelper/releases/latest/download/";
  assert.equal(metadata.match(/^\/\/ @updateURL\s+(\S+)$/m)[1], release + "MLCardHelper.meta.js");
  assert.equal(metadata.match(/^\/\/ @downloadURL\s+(\S+)$/m)[1], release + "MLCardHelper.user.js");
  assert.match(metadata, /^\/\/ @connect\s+m-league\.jp$/m);
  assert.doesNotMatch(metadata, /@require|@resource/);
});

test("userscript initializes once and obtains A-desk lineup and ranking via Tampermonkey", async () => {
  const site = fixture();
  runInNewContext(script, site.context);
  assert.match(site.pageWindow.navigator.userAgent, /Android.*Mobile/);
  assert.equal(site.document.getElementById("__nuxt").parentNode.id, "mlch-phone");
  assert.equal(site.styles.length, 0);
  site.load();
  await site.refresh();
  assert.equal(site.styles.length, 1);
  assert.match(site.styles[0], /data-mlch-swap/);
  assert.equal(site.button().disabled, false);
  assert.equal(site.requests.length, 2);
  for (const request of site.requests) {
    assert.match(request.url, /^https:\/\/m-league\.jp\/api\/mleague\/data\?kind=(games|stats)$/);
    assert.equal(request.anonymous, true);
  }
  assert.equal(site.timers.size, 0);
  runInNewContext(script, site.context);
  await site.refresh();
  assert.equal(site.styles.length, 1);
  assert.equal(site.requests.length, 2);
});

test("userscript limits its scope to ORICAL top-level pages and leaves narrow panes disabled", async () => {
  const cases = [
    [fixture({ origin: "https://example.com" }), 0],
    [fixture({ iframe: true }), 0],
    [fixture({ wide: false }), 1]
  ];
  for (const [site, styles] of cases) {
    runInNewContext(script, site.context);
    site.load();
    await site.refresh();
    assert.equal(site.styles.length, styles);
    assert.equal(site.button(), null);
    assert.equal(site.requests.length, 0);
  }
});

test("desk checkboxes default to checked and restore each saved choice", async () => {
  const options = { preferences: new Map(), desks: ["aTable", "bTable"] };
  async function open() {
    const site = fixture(options);
    runInNewContext(script, site.context);
    site.load();
    await site.refresh();
    return site;
  }
  function checkboxes(site) {
    return site.document.querySelector(".mlch-sidebar").children.map(panel => {
      assert.equal(panel.querySelector(".mlch-fill").textContent, "一键填入");
      const overwrite = panel.querySelector(".mlch-check");
      const filter = panel.querySelector(".mlch-filter").querySelector(".mlch-check");
      assert.equal(filter.children[1].textContent, "只显示有效卡片");
      return [overwrite.firstElementChild, filter.firstElementChild];
    });
  }
  const checked = inputs => inputs.map(desk => desk.map(input => input.checked));
  const first = await open();
  const inputs = checkboxes(first);
  assert.deepEqual(checked(inputs), [[true, true], [true, true]]);

  for (const input of [inputs[0][0], inputs[1][1]]) {
    assert.equal(input.disabled, false);
    input.checked = false;
    input.dispatchEvent(new Event("change"));
  }
  await first.refresh();

  const reopened = await open();
  assert.deepEqual(checked(checkboxes(reopened)), [[false, true], [true, false]]);
});

test("stalled Tampermonkey calls are aborted, and the page shows data errors", async () => {
  let aborted = 0;
  const site = fixture({ request: () => ({ abort() { aborted++; } }) });
  runInNewContext(script, site.context);
  site.load();
  await site.refresh();
  assert.equal(site.timers.size, 2);
  for (const callback of site.timers.values()) callback();
  await setImmediate();
  await site.refresh();
  assert.equal(aborted, 2);
  assert.match(site.notes(), /阵容读取失败。个人积分读取失败/);
  assert.equal(site.button().disabled, true);
  const filter = site.document.querySelector(".mlch-filter").querySelector(".mlch-check").firstElementChild;
  assert.equal(filter.checked, true);
  assert.equal(filter.disabled, true);
});

test("extension entry still reads the background bridge and enables selection", async () => {
  const site = fixture();
  site.document.addEventListener("mlch-request-match-data", () => {
    const match = new Event("mlch-match-data");
    match.detail = JSON.stringify({
      date: new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit"
      }).format(new Date(now)),
      statsReady: true,
      tables: [{ lineup: players, rankingReady: true }]
    });
    site.document.dispatchEvent(match);
  });
  const entry = manifest.content_scripts.find(item => item.run_at === "document_idle");
  runInNewContext(entry.js.map(read).join("\n"), site.context);
  await site.refresh();
  assert.equal(site.button().disabled, false);
  assert.equal(site.requests.length, 0);
});
