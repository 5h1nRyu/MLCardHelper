import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { makeMatchData, matchDate } from "../official.mjs";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const script = read("dist/MLPick.user.js");
const metadata = read("dist/MLPick.meta.js");
const manifest = JSON.parse(read("manifest.json"));
const now = new Date().toISOString();
const nameList = ["内川幸太郎", "滝沢和典", "佐々木寿人", "伊達朱里紗"];
const players = nameList.map((name, index) => ({ name, playerId: "P" + index, teamId: "T" + index }));
const format = { mode: "api", stale: false, season: { id: "test", phase: "regular" } };
const games = { ...format, games: [{ no: 1, desk: 0, date: now, players }] };
const previewGames = { ...games, games: [{ ...games.games[0],
  players: players.map((player, index) => ({ ...player, playerId: "profile_" + index }))
}] };
const standings = {
  ...format,
  ranking: {
    teams: players.map(({ teamId }, index) => ({ id: teamId, rank: 4 - index })),
    groups: [{
      name: "個人スコア", rows: players.map(({ playerId, name }, index) => ({
        id: playerId, name: name.slice(0, 2) + "　" + name.slice(2), rank: index + 1
      }))
    }]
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
  get lastElementChild() { return this.children.at(-1); }
  hasAttribute(name) { return this.attributes.has(name); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  removeAttribute(name) { this.attributes.delete(name); }
  toggleAttribute(name, enabled) {
    if (enabled) this.setAttribute(name, "");
    else this.removeAttribute(name);
  }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  matches(selector) {
    return selector === "#" + this.id || this.className.split(" ").includes(selector.slice(1));
  }
  closest(selector) { return this.matches(selector) ? this : this.parentNode?.closest(selector); }
  querySelectorAll(selector) {
    return this.children.flatMap(child => [
      ...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)
    ]);
  }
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
  desks = ["aTable"], session = new Map(), pathname = "/mvp/mleague",
  closed = false, hasLineup = true, hasStandings = true, saved = new Map(),
  rates = [2, 2, 2, 2], selections = [1, 2, 3, 4],
  enoughSpaceForCards = wide, useProfileSlugs = false
} = {}) {
  const document = new EventTarget();
  const html = new Element();
  html.id = "html";
  const body = new Element();
  const nuxt = new Element();
  nuxt.id = "__nuxt";
  html.append(body);
  body.append(nuxt);
  const gambles = desks.map((type, index) => ({
    id: index + 1, date: now, status: closed ? "bet_closed" : "bet_open"
  }));
  const people = players.map((player, index) => ({ id: index + 1, name: player.name }));
  const ownedCard = (personId, rate) => ({
    id: personId * 10 + rate, amount: 1, card: { id: personId * 10 + rate, personId, rate }
  });
  const tables = desks.map((type, index) => {
    const table = new Element();
    nuxt.append(table);
    const slots = players.map((_, rank) => {
      const node = new Element();
      node.className = "e2e--mvp-mleague-slot";
      table.append(node);
      return { gambleTarget: { target: "mleague_" + ["1st", "2nd", "3rd", "4th"][rank] },
        cardUser: selections[rank] ? ownedCard(selections[rank], 1) : undefined };
    });
    const props = { type, gamble: gambles[index], isReadonly: closed, value: slots, initialSlots: slots };
    const setupState = { filteredSlots: slots, rarityBonusRatios: {}, calcTotalBonusValue: (_game, card) => card.rate };
    const updated = [];
    return { component: {
      type: { name: "OMvpTabContentMleague" }, props, setupState, updated,
      vnode: { el: table },
      emit(name, value) {
        assert.equal(name, "update:value");
        props.value = setupState.filteredSlots = value;
        updated.push(value);
      }
    } };
  });
  let scheduleReads = 0;
  const $Classes = {
    Gamble: { request: { async getGambles() { scheduleReads++; return gambles; } } },
    CardUser: { request: { async getCardUsers({ personId, page }) {
      return page === 1 ? [ownedCard(personId, 1), ownedCard(personId, rates[personId - 1])] : [];
    } } },
    Person: { store: { queryAll: () => people, queryById: id => people.find(person => person.id === id) } },
    Partner: { store: { queryById: () => ({ currentSeasonId: 2026 }) } }
  };
  const config = { globalProperties: { $Classes } };
  nuxt.__vue_app__ = { config };
  nuxt._vnode = { component: {
    type: { name: "MvpIndex" },
    setupState: { aTableGamble: {}, partnerUser: { screenName: "fixture" } },
    appContext: { config },
    subTree: { children: tables }
  } };
  const navigations = [];
  Object.assign(document, {
    documentElement: html, body, readyState: "loading",
    createElement: () => new Element(),
    createElementNS: () => new Element(),
    createTextNode: text => Object.assign(new Element(), { textContent: text }),
    getElementById: id => html.querySelector("#" + id),
    querySelector: selector => html.querySelector(selector)
  });
  const pageWindow = Object.assign(new EventTarget(), {
    document, Element, HTMLElement: Element,
    location: { origin, pathname, href: origin + pathname, assign: path => navigations.push(path) },
    navigator: { userAgent: "Desktop" },
    sessionStorage: {
      getItem: key => session.get(key) ?? null,
      setItem: (key, value) => session.set(key, value),
      removeItem: key => session.delete(key)
    },
    localStorage: {
      getItem: key => saved.get(key) ?? null,
      setItem: (key, value) => saved.set(key, value)
    },
    matchMedia: query => Object.assign(new EventTarget(), {
      matches: query.includes("650px") ? enoughSpaceForCards : wide
    })
  });
  pageWindow.top = iframe ? {} : pageWindow;
  const frames = [];
  const requests = [];
  const styles = [];
  const timers = new Map();
  const context = {
    window: pageWindow, document, unsafeWindow: pageWindow, Event, Element, AbortController,
    MutationObserver: class { observe() {} disconnect() {} },
    GM_addStyle: style => styles.push(style),
    GM_xmlhttpRequest(options) {
      requests.push(options);
      if (request) return request(options);
      const day = useProfileSlugs ? previewGames : games;
      const lineup = desks.includes("bTable")
        ? { ...day, games: [...day.games, { ...day.games[0], desk: 1 }] }
        : day;
      const data = options.url.endsWith("games") ? (hasLineup ? lineup : { ...games, games: [] })
        : hasStandings ? standings : null;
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
    context, document, pageWindow, styles, requests, timers, tables, navigations, $Classes, people, ownedCard,
    scheduleReads: () => scheduleReads,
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
    label: () => body.querySelector(".mlch-fill")?.lastElementChild.textContent,
    openPicker() {
      const root = new Element();
      root.className = "e2e--mvp-select-modal";
      body.append(root);
      const cards = [ownedCard(1, 2), ownedCard(99, 2), ownedCard(2, 1)];
      const instances = cards.map(cardUser => {
        const el = new Element();
        root.append(el);
        return { component: { type: { name: "Card" }, props: { cardUser, card: cardUser.card }, vnode: { el } } };
      });
      nuxt._vnode.component.subTree.children.push({ component: {
        type: { name: "MdMvpSelect" },
        props: { informationCommon: { isV2: true, gamble: gambles[0] } },
        setupState: { isUnselectable: cardUser => cardUser.card.rate === 1 },
        subTree: { children: instances }
      } });
      return root.children;
    }
  };
}

test("generated userscript and update metadata use the same name and version as the extension", () => {
  assert.ok(script.startsWith(metadata));
  assert.match(metadata, /^\/\/ @version\s+(\d+\.\d+\.\d+)$/m);
  assert.equal(metadata.match(/^\/\/ @version\s+(\S+)$/m)[1], manifest.version);
  const repository = "https://github.com/5h1nRyu/MLPick";
  const release = repository + "/releases/latest/download/";
  assert.equal(manifest.name, "MLPick");
  assert.equal(metadata.match(/^\/\/ @name\s+(\S+)$/m)[1], manifest.name);
  assert.equal(metadata.match(/^\/\/ @namespace\s+(\S+)$/m)[1], repository);
  assert.equal(metadata.match(/^\/\/ @homepageURL\s+(\S+)$/m)[1], repository);
  assert.equal(metadata.match(/^\/\/ @updateURL\s+(\S+)$/m)[1], release + "MLPick.meta.js");
  assert.equal(metadata.match(/^\/\/ @downloadURL\s+(\S+)$/m)[1], release + "MLPick.user.js");
  assert.match(metadata, /^\/\/ @connect\s+m-league\.jp$/m);
  assert.match(metadata, /^\/\/ @license\s+MIT$/m);
  assert.ok(script.includes(read("LICENSE").trimEnd()));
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
    assert.match(request.url, /^https:\/\/m-league\.jp\/api\/mleague\/data\?kind=(games|ranking)$/);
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

async function open(options, expand = true) {
  const site = fixture(options);
  runInNewContext(script, site.context);
  site.load();
  await site.refresh();
  if (expand) {
    site.document.querySelector(".mlch-reopen")?.dispatchEvent(new Event("click"));
    await site.refresh();
  }
  return site;
}

test("new pages begin collapsed even after expanding or upgrading with an old preference", async () => {
  const saved = new Map([["mlcardhelper:preferences", JSON.stringify({ strategy: "random", collapsed: false })]]);
  const home = await open({ pathname: "/home", saved }, false);
  const toggle = home.document.querySelector(".mlch-reopen");
  assert.equal(toggle.hidden, false);
  assert.equal(home.button().closest(".mlch-panel").hidden, true);
  toggle.dispatchEvent(new Event("click"));
  assert.equal(home.button().closest(".mlch-panel").hidden, false);

  const prediction = await open({ saved }, false);
  assert.equal(prediction.document.querySelector(".mlch-reopen").hidden, false);
  assert.equal(prediction.button().closest(".mlch-panel").hidden, true);
  const random = prediction.document.querySelector(".mlch-sidebar").querySelectorAll(".mlch-strategy")
    .find(input => input.value === "random");
  assert.equal(random.checked, true);
});

test("official rank matching prefers an exact ID and rejects ambiguous name matches", () => {
  const ambiguous = structuredClone(standings);
  ambiguous.ranking.groups[0].rows.push({ id: "other_player", name: nameList[0], rank: 7 });
  const date = matchDate(now);
  assert.equal(makeMatchData(games, ambiguous, date).tables[0].lineup[0].playerRank, 1);
  const { lineup } = makeMatchData(previewGames, ambiguous, date).tables[0];
  assert.deepEqual(lineup.map(player => player.playerRank), [null, 2, 3, 4]);
  assert.deepEqual(lineup.map(player => player.teamRank), [4, 3, 2, 1]);
});

test("a single assistant carries a user-triggered fill from a site page to both desks", async () => {
  const session = new Map();
  const desks = ["aTable", "bTable"];
  const home = await open({ pathname: "/home", session, desks, useProfileSlugs: true });
  assert.equal(home.label(), "一键填入");
  assert.equal(home.scheduleReads(), 1);
  const panel = home.document.querySelector(".mlch-sidebar");
  assert.equal(panel.children.filter(child => !child.hidden).length, 1);
  const features = panel.querySelectorAll(".mlch-feature-text");
  assert.deepEqual(features.map(feature => feature.children.map(item => item.textContent)), [
    ["一键填入", "自动读取官网对阵并填入选手最高倍率卡片"],
    ["长按换位", "长按已选卡片可以更换顺位"],
    ["卡片筛选", "预测卡库仅显示本场参赛选手的可用卡片"]
  ]);
  const settings = panel.querySelector(".mlch-settings-button");
  assert.equal(settings.attributes.get("aria-label"), "设置");
  assert.equal(settings.children.length, 1);
  assert.equal(settings.children[0].attributes.get("aria-hidden"), "true");
  assert.equal(settings.parentNode.lastElementChild, settings);
  assert.equal(panel.querySelector(".mlch-author").children[1].textContent, "豬頭神龍");
  assert.equal(panel.querySelector(".mlch-author").closest(".mlch-panel").hidden, false);
  const links = panel.querySelectorAll(".mlch-social");
  assert.deepEqual(links.map(link => [link.href, link.target]), [
    ["https://github.com/5h1nRyu", "_blank"],
    ["https://space.bilibili.com/3546925661948276", "_blank"]
  ]);
  assert.equal(panel.querySelector(".mlch-home-footer").querySelectorAll(".mlch-secondary").length, 0);
  assert.equal(panel.querySelector(".mlch-version").closest(".mlch-panel").hidden, true);
  settings.dispatchEvent(new Event("click"));
  const orders = panel.querySelector(".mlch-orders");
  assert.equal(orders.closest(".mlch-panel").firstElementChild.lastElementChild.textContent, "设置");
  assert.equal(orders.firstElementChild.textContent, "默认排序策略");
  assert.equal(panel.querySelector(".mlch-author").closest(".mlch-panel").hidden, true);
  assert.equal(panel.querySelector(".mlch-version-label").textContent, "当前版本");
  assert.equal(panel.querySelector(".mlch-version").textContent, "v" + manifest.version);
  assert.equal(panel.querySelector(".mlch-version").closest(".mlch-panel").hidden, false);
  panel.querySelector(".mlch-header-action").dispatchEvent(new Event("click"));
  home.button().dispatchEvent(new Event("click"));
  assert.equal(home.label(), "处理中");
  assert.equal(home.button().disabled, true);
  await home.refresh();
  assert.deepEqual(home.navigations, ["/mvp/mleague"]);
  assert.equal(session.size, 1);
  assert.equal(home.label(), "处理中");

  const prediction = await open({ session, desks, useProfileSlugs: true });
  assert.equal(session.size, 0);
  assert.equal(prediction.scheduleReads(), 0);
  assert.equal(prediction.label(), "一键填入");
  for (const { component } of prediction.tables) {
    assert.equal(component.updated.length, 1);
    assert.deepEqual(Array.from(component.props.value, s => s.cardUser.card.rate), [2, 2, 2, 2]);
  }
  const reopened = await open({ session, desks });
  assert.ok(reopened.tables.every(({ component }) => component.updated.length === 0));
});

test("the fill button remains disabled with the processing label until card requests finish", async () => {
  const site = await open();
  const { promise, resolve } = Promise.withResolvers();
  const request = site.$Classes.CardUser.request;
  const getCards = request.getCardUsers;
  request.getCardUsers = async params => {
    await promise;
    return getCards(params);
  };
  site.button().dispatchEvent(new Event("click"));
  assert.equal(site.label(), "处理中");
  await site.refresh();
  assert.equal(site.label(), "处理中");
  assert.equal(site.button().disabled, true);

  resolve();
  await setImmediate();
  await site.refresh();
  assert.equal(site.label(), "一键填入");
  assert.equal(site.button().disabled, false);
});

test("the same assistant waits for the prediction page after in-app navigation", async () => {
  const session = new Map();
  const site = await open({ pathname: "/home", desks: ["aTable", "bTable"], session });
  const { document, pageWindow } = site;
  const nuxt = document.getElementById("__nuxt");
  nuxt._vnode.component.setupState.peopleLoaded = false;
  const navigation = [];
  nuxt.__vue_app__.config.globalProperties.$router = {
    async push(path) {
      navigation.push(path);
      pageWindow.location.pathname = path;
    }
  };
  const panel = document.querySelector(".mlch-sidebar");
  const button = site.button();
  const requests = site.requests.length;

  button.dispatchEvent(new Event("click"));
  await site.refresh();
  assert.deepEqual(navigation, ["/mvp/mleague"]);
  assert.deepEqual(site.navigations, []);
  assert.equal(session.size, 0);
  assert.equal(site.label(), "处理中");
  assert.ok(site.tables.every(({ component }) => component.updated.length === 0));

  nuxt._vnode.component.setupState.peopleLoaded = true;
  document.dispatchEvent(new Event("visibilitychange"));
  await site.refresh();
  assert.equal(site.button(), button);
  assert.equal(document.querySelector(".mlch-sidebar"), panel);
  assert.equal(panel.hasAttribute("data-mlch-collapsed"), false);
  assert.equal(site.requests.length, requests);
  assert.ok(site.tables.every(({ component }) => component.updated.length === 1));
  assert.equal(site.label(), "一键填入");
});

test("a cancelled navigation discards the queued fill", async () => {
  const site = await open({ pathname: "/home" });
  const { document, pageWindow } = site;
  const config = document.getElementById("__nuxt").__vue_app__.config;
  config.globalProperties.$router = { async push() {} };

  site.button().dispatchEvent(new Event("click"));
  await site.refresh();
  assert.equal(site.label(), "一键填入");

  pageWindow.location.pathname = "/mvp/mleague";
  document.dispatchEvent(new Event("visibilitychange"));
  await site.refresh();
  assert.equal(site.tables[0].component.updated.length, 0);
});

test("an open B desk enables the same action on both pages with A closed", async () => {
  for (const pathname of ["/home", "/mvp/mleague"]) {
    const site = fixture({ pathname, desks: ["aTable", "bTable"] });
    site.tables[0].component.props.gamble.status = "bet_closed";
    runInNewContext(script, site.context);
    site.load();
    await site.refresh();
    assert.equal(site.label(), "一键填入", pathname);
    assert.equal(site.button().disabled, false);
    if (pathname === "/mvp/mleague") {
      site.button().dispatchEvent(new Event("click"));
      await site.refresh();
      assert.equal(site.tables[0].component.updated.length, 0);
      assert.equal(site.tables[1].component.updated.length, 1);
    }
  }
});

test("the disabled button distinguishes a closed prediction from missing lineups", async () => {
  for (const pathname of ["/home", "/mvp/mleague"]) {
    for (const { label, ...blocked } of [
      { closed: true, label: "预测尚未开始" },
      { closed: true, hasLineup: false, label: "预测尚未开始" },
      { hasLineup: false, label: "对阵尚未更新" },
      { hasStandings: false, label: "预测尚未开始" }
    ]) {
      const site = await open({ pathname, ...blocked });
      assert.equal(site.button().disabled, true);
      assert.equal(site.label(), label, pathname);
      site.button().dispatchEvent(new Event("click"));
      await site.refresh();
      assert.equal(site.navigations.length, 0);
      assert.equal(site.tables[0].component.updated.length, 0);
      assert.equal(site.document.querySelector(".mlch-share-message").closest(".mlch-panel").hidden, true);
    }
  }
});

test("the fill button becomes available when the open prediction gets its first lineup", async () => {
  for (const pathname of ["/home", "/mvp/mleague"]) {
    let receiveGames;
    const site = await open({ pathname, desks: ["aTable", "bTable"], request(options) {
      if (options.url.endsWith("games")) {
        receiveGames = () => options.onload({ status: 200, response: games });
      } else {
        queueMicrotask(() => options.onload({ status: 200, response: standings }));
      }
      return { abort() {} };
    } });
    assert.equal(site.label(), "对阵尚未更新", pathname);
    assert.equal(site.button().disabled, true);
    receiveGames();
    await setImmediate();
    await site.refresh();
    assert.equal(site.label(), "一键填入", pathname);
    assert.equal(site.button().disabled, false);
  }
});

test("a share navigation pending from an older version is restored once", async () => {
  const session = new Map([["mlcardhelper:pending-share", String(Date.now() + 10000)]]);
  const prediction = await open({ session, selections: [] });
  const share = prediction.document.querySelector(".mlch-share-message");
  assert.equal(share.closest(".mlch-panel").hidden, false);
  assert.equal(prediction.document.querySelector(".mlch-share-link"), null);
  assert.equal(session.size, 0);
  assert.equal(prediction.tables[0].component.updated.length, 0);

  const reopened = await open({ session });
  assert.equal(reopened.document.querySelector(".mlch-share-message").closest(".mlch-panel").hidden, true);
});

test("prediction inventory auto-filters on lineup and native eligibility", async () => {
  const site = await open();
  const cards = site.openPicker();
  site.pageWindow.dispatchEvent(new Event("popstate"));
  await site.refresh();
  assert.deepEqual(cards.map(card => card.hasAttribute("data-mlch-hidden")), [false, true, true]);
});

test("prediction loads missing people and searches cards under both ORICAL profiles", async () => {
  const site = await open({ desks: ["aTable", "bTable"] });
  const { $Classes, people, ownedCard } = site;
  const [current, ...others] = people;
  const old = { ...current, id: 41 };
  const rosterPages = [[old, ...others], [current], []];
  const requestedPages = [];
  const requestedPeople = new Set();
  $Classes.Person.store.queryAll = () => [old, ...others];
  $Classes.Person.store.queryById = id => $Classes.Person.store.queryAll().find(person => person.id === id);
  $Classes.Person.request = { async getPeople({ page }) {
    requestedPages.push(page);
    return rosterPages[page - 1];
  } };
  const inventory = $Classes.CardUser.request.getCardUsers;
  $Classes.CardUser.request.getCardUsers = params => {
    requestedPeople.add(params.personId);
    if (params.personId === old.id) return params.page === 1 ? [ownedCard(old.id, 3)] : [];
    if (params.personId === current.id) return params.page === 1 ? [ownedCard(current.id, 5)] : [];
    return inventory(params);
  };
  site.button().dispatchEvent(new Event("click"));
  await site.refresh();
  assert.deepEqual(requestedPages, [1, 2, 3]);
  assert.ok(requestedPeople.has(old.id));
  assert.ok(requestedPeople.has(current.id));
  for (const { component } of site.tables) {
    assert.equal(component.props.value[0].cardUser.card.personId, current.id);
    assert.equal(component.props.value[0].cardUser.card.rate, 5);
  }
});

test("inventory filtering uses the complete roster when card profiles are missing from the page cache", async () => {
  const site = await open();
  const { $Classes, people } = site;
  $Classes.Person.store.queryById = () => undefined;
  $Classes.Person.request = { async getPeople({ page }) { return page === 1 ? people : []; } };
  const cards = site.openPicker();
  site.pageWindow.dispatchEvent(new Event("popstate"));
  await site.refresh();
  assert.deepEqual(cards.map(card => card.hasAttribute("data-mlch-hidden")), [false, true, true]);
});

test("auto-fill falls back to the collection when a per-player lookup returns no cards", async () => {
  const site = await open();
  const { $Classes, ownedCard } = site;
  const inventory = $Classes.CardUser.request.getCardUsers;
  $Classes.CardUser.request.getCardUsers = params => {
    if (params.personId === 1) return [];
    if (params.personId === undefined) return params.page === 1 ? [ownedCard(1, 5)] : [];
    return inventory(params);
  };
  site.button().dispatchEvent(new Event("click"));
  await site.refresh();
  assert.equal(site.tables[0].component.props.value[0].cardUser.card.rate, 5);
});

test("panel preferences survive reload and exclude already selected players when filling blanks", async () => {
  const saved = new Map();
  const site = await open({ saved });
  const sidebar = site.document.querySelector(".mlch-sidebar");
  sidebar.querySelector(".mlch-settings-button").dispatchEvent(new Event("click"));
  const overwrite = sidebar.querySelector(".mlch-overwrite");
  assert.equal(overwrite.checked, true);
  overwrite.checked = false;
  overwrite.dispatchEvent(new Event("change"));
  const choices = sidebar.querySelectorAll(".mlch-strategy");
  assert.deepEqual(choices.map(input => input.parentNode.lastElementChild.textContent),
    ["选手排名排序", "队伍排名排序", "卡片倍率排序", "随机排序"]);
  const team = choices.find(input => input.value === "teamRank");
  team.checked = true;
  team.dispatchEvent(new Event("change"));
  assert.equal(sidebar.querySelector(".mlch-collapse"), null);
  const click = (target, button = 0) => {
    const event = Object.assign(new Event("click"), { button });
    Object.defineProperty(event, "target", { value: target });
    site.document.dispatchEvent(event);
  };
  click(overwrite);
  click(site.document.getElementById("__nuxt"));
  click(site.document.body, 2);
  assert.equal(sidebar.hasAttribute("data-mlch-collapsed"), false);
  click(site.document.body);
  assert.equal(sidebar.hasAttribute("data-mlch-collapsed"), true);
  const reopenButton = sidebar.querySelector(".mlch-reopen");
  assert.equal(reopenButton.hidden, false);
  assert.deepEqual(reopenButton.children.map(child => child.textContent), ["预测助手"]);

  const reopened = await open({ saved, selections: [3, null, null, null] }, false);
  const restored = reopened.document.querySelector(".mlch-sidebar");
  assert.equal(restored.hasAttribute("data-mlch-collapsed"), true);
  restored.querySelector(".mlch-reopen").dispatchEvent(new Event("click"));
  assert.equal(restored.hasAttribute("data-mlch-collapsed"), false);
  assert.equal(restored.querySelector(".mlch-overwrite").checked, false);
  assert.equal(restored.querySelectorAll(".mlch-strategy").find(input => input.value === "teamRank").checked, true);
  reopened.button().dispatchEvent(new Event("click"));
  await reopened.refresh();
  const slots = Array.from(reopened.tables[0].component.props.value, slot => slot.cardUser.card);
  assert.deepEqual(slots.map(card => card.personId), [3, 4, 2, 1]);
  assert.deepEqual(slots.map(card => card.rate), [1, 2, 2, 2]);
});

test("card-rate ordering can fill even when the standings request fails", async () => {
  const site = await open({ hasStandings: false, rates: [2, 4, 3, 5] });
  assert.equal(site.button().disabled, true);
  const sidebar = site.document.querySelector(".mlch-sidebar");
  const rate = sidebar.querySelectorAll(".mlch-strategy").find(input => input.value === "cardRate");
  rate.checked = true;
  rate.dispatchEvent(new Event("change"));
  await site.refresh();
  assert.equal(site.button().disabled, false);
  site.button().dispatchEvent(new Event("click"));
  await site.refresh();
  const cards = Array.from(site.tables[0].component.props.value, slot => slot.cardUser.card);
  assert.deepEqual(cards.map(card => card.personId), [4, 2, 3, 1]);
  assert.deepEqual(cards.map(card => card.rate), [5, 4, 3, 2]);
});

test("random ordering shuffles players but still picks their highest rates without standings", async () => {
  const site = await open({ hasStandings: false, rates: [2, 4, 3, 5] });
  site.context.Math = Object.create(Math);
  site.context.Math.random = () => 0;
  const sidebar = site.document.querySelector(".mlch-sidebar");
  const random = sidebar.querySelectorAll(".mlch-strategy").find(input => input.value === "random");
  random.checked = true;
  random.dispatchEvent(new Event("change"));
  await site.refresh();
  assert.equal(site.button().disabled, false);
  site.button().dispatchEvent(new Event("click"));
  await site.refresh();
  const cards = Array.from(site.tables[0].component.props.value, slot => slot.cardUser.card);
  assert.deepEqual(cards.map(card => card.personId), [2, 3, 4, 1]);
  assert.deepEqual(cards.map(card => card.rate), [4, 3, 5, 2]);
});

test("long press adds only source and target outlines and exchanges same-desk cards", async () => {
  const site = await open({ wide: false });
  const [{ component }] = site.tables;
  const slots = component.vnode.el.children;
  const dispatch = (type, target, props) => {
    const event = Object.assign(new Event(type, { cancelable: true }), props);
    Object.defineProperty(event, "target", { value: target });
    site.document.dispatchEvent(event);
  };
  dispatch("pointerdown", slots[0], { isPrimary: true, button: 0, pointerId: 1 });
  const [hold] = site.timers.values();
  hold();
  assert.deepEqual(slots.map(node => node.attributes.get("data-mlch-swap")), ["source", "target", "target", "target"]);
  dispatch("pointerup", slots[0], { pointerId: 1 });
  dispatch("click", slots[0], { detail: 1 });
  dispatch("click", slots[2], { detail: 1 });
  assert.deepEqual(Array.from(component.props.value, slot => slot.cardUser.card.personId), [3, 2, 1, 4]);
  assert.ok(slots.every(slot => !slot.hasAttribute("data-mlch-swap")));
});

test("stalled Tampermonkey calls leave a disabled button without an error message", async () => {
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
  assert.equal(site.button().disabled, true);
  assert.equal(site.label(), "对阵尚未更新");
  assert.equal(site.document.querySelector(".mlch-result"), null);
});

test("extension entry reads the installed version and match data through its bridge", async () => {
  const site = fixture();
  site.context.CustomEvent = CustomEvent;
  site.context.chrome = { runtime: {
    getManifest: () => ({ version: "9.8.7" }),
    async sendMessage(message) {
      assert.equal(message.type, "mlch-match-data");
      return {
        date: new Intl.DateTimeFormat("en-CA", {
          timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit"
        }).format(new Date(now)),
        tables: [{ lineup: players.map((player, index) => ({ ...player, playerRank: index + 1 })) }]
      };
    }
  } };
  runInNewContext(read("official-bridge.js"), site.context);
  const entry = manifest.content_scripts.find(item => item.run_at === "document_idle");
  runInNewContext(entry.js.map(read).join("\n"), site.context);
  await site.refresh();
  assert.equal(site.document.querySelector(".mlch-reopen").hidden, false);
  assert.equal(site.button().disabled, false);
  assert.equal(site.document.querySelector(".mlch-version").textContent, "v9.8.7");
  assert.equal(site.requests.length, 0);
});
