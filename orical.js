function mlchStartCardHelper(window, requestMatchData) {
  const { document, location, Element, HTMLElement } = window;
  const root = document.documentElement;
  if (root.hasAttribute("data-mlch-helper")) return;
  root.setAttribute("data-mlch-helper", "");

  const partnerId = 17;
  const kinds = ["mleague_1st", "mleague_2nd", "mleague_3rd", "mleague_4th"];
  const predictionPath = "/mvp/mleague";
  const route = /^\/mvp\/mleague\/?$/;
  const pendingKey = "mlcardhelper:pending-fill";
  const pendingDuration = 45000;
  const slotSelector = ".e2e--mvp-mleague-slot";
  const holdMs = 500;
  const moveTolerance = 10;
  const japanDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit"
  });
  const nameKey = name => typeof name === "string"
    ? name.normalize("NFKC").replace(/\s/gu, "").replace(/髙/gu, "高")
    : "";
  const wideLayout = window.matchMedia("(min-width: 650px)");
  const sidebar = element("aside", "mlch-sidebar");
  sidebar.setAttribute("aria-label", "预测助手");
  let hiddenCards = new Set();
  let match = null;
  let lastRequest = 0;
  let waiting = false;
  let scheduled = false;
  let activeFill;
  const button = createPanel();
  let queuedFillUntil = restorePendingFill();
  let navigating = false;
  if (queuedFillUntil) setTimeout(queueRefresh, queuedFillUntil - Date.now());
  let schedules = [];
  let lastScheduleDate = "";
  let lastScheduleRequest = 0;
  let checkingSchedule = false;
  let press;
  let swapMode;
  let ignoreHoldClick = false;

  function visit(vnode, callback) {
    if (!vnode || typeof vnode !== "object") return;
    if (vnode.component) {
      if (callback(vnode.component) !== false) visit(vnode.component.subTree, callback);
      return;
    }
    if (vnode.suspense?.activeBranch) visit(vnode.suspense.activeBranch, callback);
    else if (Array.isArray(vnode.children)) vnode.children.forEach(child => visit(child, callback));
  }

  function predictionView() {
    const view = { tables: [], page: null, modal: null };
    visit(document.getElementById("__nuxt")?._vnode, instance => {
      const name = instance.type.name ?? instance.type.__name;
      if (name === "MvpIndex" && "aTableGamble" in instance.setupState) view.page = instance;
      if (name === "OMvpTabContentMleague" && instance.props.gamble) view.tables.push(instance);
      if (name === "MdMvpSelect" && instance.props.informationCommon?.isV2) view.modal = instance;
    });
    return view;
  }

  function deskOf(table) {
    return table.props.type === "bTable" ? 1 : 0;
  }

  function officialTable(table) {
    const gamble = table.props.gamble;
    return isToday(gamble?.date) ? match?.tables?.[deskOf(table)] : null;
  }

  function isToday(value) {
    if (!match || !value) return false;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) && japanDate.format(date) === match.date;
  }

  function isOpen(gamble) {
    const end = Date.parse(gamble?.predictEndsAt);
    return gamble?.status === "bet_open" && isToday(gamble.date) &&
      (!Number.isFinite(end) || end > Date.now());
  }

  function classesOf(page) {
    const app = document.getElementById("__nuxt");
    const properties = page?.appContext?.config?.globalProperties ??
      app?.__vue_app__?.config?.globalProperties ?? app?._vnode?.component?.appContext?.config?.globalProperties;
    return properties?.$Classes ?? properties?.$nuxt?.$Classes;
  }

  function cardName(classes, card) {
    const person = card?.personId ? classes?.Person?.store.queryById(card.personId) : null;
    return nameKey(person?.name ?? card?.person?.name);
  }

  function eligible(classes, userCard, target, seasonId, initialIds) {
    const card = userCard?.card;
    if (!target || !userCard?.id || !card?.personId || !card.id || card.denyGamble ||
      !(userCard.amount > 0) || (card.memorialId && card.seasonId !== seasonId)) return false;
    if (userCard.pendingTradeAmount >= userCard.amount && !initialIds.has(userCard.id)) return false;
    if (target.gamblableType === "Person") return card.personId === target.gamblableId;
    if (target.gamblableType === "Unit") {
      const person = classes.Person.store.queryById(card.personId);
      return Boolean(person?.units?.some(unit => unit.id === target.unit?.id));
    }
    return !target.gamblableType;
  }

  function slotFromEvent(event) {
    return event.target instanceof Element ? event.target.closest(slotSelector) : null;
  }

  function swapDraft(node) {
    if (!node || activeFill || !route.test(location.pathname)) return null;
    const view = predictionView();
    if (!view.page || view.modal || view.page.setupState.isUpserting) return null;
    const table = view.tables.find(candidate => candidate.vnode.el?.contains?.(node));
    if (!table || table.props.isReadonly || table.isUnmounted) return null;
    const draft = table.props.value;
    const slots = table.setupState.filteredSlots;
    const nodes = Array.from(table.vnode.el.querySelectorAll(slotSelector));
    if (!Array.isArray(draft) || !Array.isArray(slots) ||
      nodes.length !== kinds.length || slots.length !== kinds.length ||
      !kinds.every(kind => slots.filter(slot => slot.gambleTarget?.target === kind).length === 1) ||
      !slots.every(slot => draft.includes(slot))) return null;
    const source = nodes.indexOf(node);
    if (source < 0 || !slots[source].cardUser?.id) return null;
    return { table, draft, slots, nodes, source };
  }

  function clearPress() {
    if (!press) return;
    clearTimeout(press.timer);
    press = undefined;
  }

  function endSwap() {
    if (!swapMode) return;
    for (const node of swapMode.nodes) node.removeAttribute("data-mlch-swap");
    swapMode = undefined;
  }

  function cancelGesture() {
    clearPress();
    endSwap();
  }

  function currentSwap() {
    const current = swapDraft(swapMode.nodes[swapMode.source]);
    if (!current || current.table !== swapMode.table || current.draft !== swapMode.draft ||
      current.table.props.gamble.id !== swapMode.gambleId ||
      current.nodes.some((node, index) => node !== swapMode.nodes[index] ||
        current.slots[index].cardUser !== swapMode.cards[index])) return null;
    return current;
  }

  function beginHold(event) {
    if (!event.isPrimary) {
      if (press) cancelGesture();
      return;
    }
    if (event.button !== 0) return;
    ignoreHoldClick = false;
    clearPress();
    if (swapMode) return;
    const node = slotFromEvent(event);
    const start = swapDraft(node);
    if (!start) return;
    const { pointerId, clientX, clientY } = event;
    const card = start.slots[start.source].cardUser;
    const startGamble = start.table.props.gamble.id;
    const timer = setTimeout(() => {
      const state = swapDraft(node);
      if (!state || state.table !== start.table || state.draft !== start.draft ||
        state.table.props.gamble.id !== startGamble || state.slots[state.source].cardUser !== card) return;
      swapMode = {
        table: state.table, draft: state.draft, nodes: state.nodes, source: state.source,
        cards: state.slots.map(slot => slot.cardUser), gambleId: startGamble
      };
      state.nodes.forEach((slot, index) => {
        slot.setAttribute("data-mlch-swap", index === state.source ? "source" : "target");
      });
      ignoreHoldClick = true;
    }, holdMs);
    press = { pointerId, clientX, clientY, node, timer };
  }

  function moveHold(event) {
    if (press?.pointerId === event.pointerId &&
      Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) > moveTolerance) cancelGesture();
  }

  function handleSwapClick(event) {
    if (ignoreHoldClick && event.detail > 0) {
      ignoreHoldClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (!swapMode) return;
    const targetNode = slotFromEvent(event);
    const target = swapMode.nodes.indexOf(targetNode);
    if (target < 0) return endSwap();
    event.preventDefault();
    event.stopImmediatePropagation();
    if (target === swapMode.source) return endSwap();
    const state = currentSwap();
    if (!state) return endSwap();
    const from = state.slots[state.source];
    const to = state.slots[target];
    const draft = state.draft.map(slot => {
      if (slot === from) return { ...slot, cardUser: to.cardUser?.id ? to.cardUser : undefined, personId: undefined };
      if (slot === to) return { ...slot, cardUser: from.cardUser, personId: undefined };
      return slot;
    });
    endSwap();
    state.table.emit("update:value", draft);
  }

  async function ownedCards(classes, screenName, seasonId, signal, personId) {
    const cards = new Map();
    const query = { partnerId, screenName, seasonId, cardType: "all", per: 50 };
    if (personId !== undefined) query.personId = personId;
    // The site's collection endpoint is paginated. An empty page marks the end.
    for (let page = 1; page <= 100; page += 1) {
      signal.throwIfAborted();
      const rows = await classes.CardUser.request.getCardUsers({ ...query, page });
      signal.throwIfAborted();
      if (!Array.isArray(rows)) throw new Error("卡库返回格式有变");
      if (!rows.length) return [...cards.values()];
      const previousSize = cards.size;
      for (const row of rows) {
        if (row?.id && (personId === undefined || row.card?.personId === personId)) cards.set(row.id, row);
      }
      if (cards.size === previousSize) throw new Error("无法确认卡库分页已读完");
    }
    throw new Error("无法确认卡库分页已读完");
  }

  function fillContext(view, table) {
    if (!view.page || view.modal || view.page.setupState.isUpserting || table.isUnmounted ||
      table.props.isReadonly || !isOpen(table.props.gamble)) return null;
    const data = officialTable(table);
    if (!data?.rankingReady) return null;
    const { gamble, value: original, initialSlots } = table.props;
    const classes = classesOf(view.page);
    const screenName = view.page.setupState.partnerUser?.screenName;
    const seasonId = classes?.Partner?.store?.queryById(partnerId)?.currentSeasonId;
    const { rarityBonusRatios: ratios, calcTotalBonusValue: bonus } = table.setupState;
    if (!Array.isArray(original) || !Array.isArray(initialSlots) ||
      !classes?.CardUser?.request?.getCardUsers || !classes.Person?.store?.queryById ||
      !screenName || !seasonId || !ratios || typeof bonus !== "function") return null;
    const positions = kinds.map(kind => original.find(slot => slot.gambleTarget?.target === kind));
    if (positions.some(slot => !slot)) return null;
    return { table, original, initialSlots, gamble, positions, data, classes, screenName, seasonId, ratios, bonus };
  }

  function readyTables(view) {
    if (view.page?.setupState.isGamblesLoading || view.page?.setupState.peopleLoaded === false) return [];
    const available = view.tables.filter(table => !table.props.isReadonly &&
      isOpen(table.props.gamble) && officialTable(table)?.rankingReady);
    const ready = available.map(table => fillContext(view, table));
    return ready.every(Boolean) ? ready : [];
  }

  async function fill({ table, original, initialSlots, gamble, positions, data, classes, screenName, seasonId, ratios, bonus },
    signal) {
    const ranked = [...data.lineup].sort((a, b) => b.pt - a.pt);
    const roster = classes.Person.store.queryAll?.(() => true);
    const people = Array.isArray(roster) ? roster : [];
    const readCards = personId => ownedCards(classes, screenName, seasonId, signal, personId);
    let collection;
    const candidates = await Promise.all(ranked.map(async player => {
      const key = nameKey(player.name);
      const personIds = new Set(people.filter(person => person?.id && nameKey(person.name) === key)
        .map(person => person.id));
      if (personIds.size) {
        const cards = (await Promise.all([...personIds].map(readCards))).flat();
        return { key, cards };
      }
      // A card can identify its player even when the prediction page's roster is missing that record.
      collection ??= readCards();
      const cards = (await collection).filter(userCard => cardName(classes, userCard.card) === key);
      return { key, cards };
    }));

    signal.throwIfAborted();
    const current = fillContext(predictionView(), table);
    if (!route.test(location.pathname) || !current || current.gamble.id !== gamble.id ||
      current.original !== original || current.data !== data) return;

    const initialIds = new Set([...initialSlots, ...positions].map(slot => slot.cardUser?.id));
    const replacements = new Map();
    const movedNames = new Set();
    const movedPersonIds = new Set();
    for (const [index, slot] of positions.entries()) {
      const player = candidates[index];
      const best = player?.cards.filter(card => eligible(classes, card, slot.gambleTarget, seasonId, initialIds))
        .map(card => ({ card, rate: Number(bonus(gamble, card.card, ratios)) }))
        .filter(candidate => Number.isFinite(candidate.rate) && candidate.rate > 0)
        .sort((a, b) => b.rate - a.rate || a.card.card.id - b.card.card.id)[0];
      if (!best) continue;
      replacements.set(slot, best.card);
      movedNames.add(player.key);
      movedPersonIds.add(best.card.card.personId);
    }
    if (!replacements.size) return;
    const updated = original.map(slot => {
      if (replacements.has(slot)) return { ...slot, cardUser: replacements.get(slot), personId: undefined };
      const card = slot.cardUser?.card;
      if (positions.includes(slot) && (movedPersonIds.has(card?.personId) || movedNames.has(cardName(classes, card)))) {
        return { ...slot, cardUser: undefined, personId: undefined };
      }
      return slot;
    });
    // This is the same draft event the site's card selector emits.
    table.emit("update:value", updated);
  }

  async function fillTables(tables) {
    const job = new AbortController();
    activeFill = job;
    cancelGesture();
    queueRefresh();
    try {
      for (const { table, gamble } of tables) {
        if (job.signal.aborted || !route.test(location.pathname)) break;
        const context = fillContext(predictionView(), table);
        if (!context || context.gamble.id !== gamble.id) continue;
        try {
          await fill(context, job.signal);
        } catch (error) {
          if (!job.signal.aborted) console.debug("MLCardHelper", error);
        }
      }
    } finally {
      if (activeFill === job) {
        activeFill = undefined;
        queueRefresh();
      }
    }
  }

  function restorePendingFill() {
    if (!route.test(location.pathname)) return 0;
    try {
      const expires = Number(window.sessionStorage.getItem(pendingKey));
      window.sessionStorage.removeItem(pendingKey);
      return expires > Date.now() && expires <= Date.now() + pendingDuration ? expires : 0;
    } catch {
      return 0;
    }
  }

  function startFill() {
    if (!wideLayout.matches || activeFill || navigating) return;
    if (route.test(location.pathname)) {
      const tables = readyTables(predictionView());
      if (tables.length) fillTables(tables);
      return;
    }
    if (!canFillFromHere()) return;
    const expires = Date.now() + pendingDuration;
    try {
      window.sessionStorage.setItem(pendingKey, String(expires));
      location.assign(predictionPath);
      navigating = true;
    } catch {
      // Nuxt can carry the pending operation in this document if storage is blocked.
      const app = document.getElementById("__nuxt");
      const properties = app?.__vue_app__?.config?.globalProperties ??
        app?._vnode?.component?.appContext?.config?.globalProperties;
      const router = properties?.$router ?? properties?.$nuxt?.$router;
      if (!router) return;
      queuedFillUntil = expires;
      setTimeout(queueRefresh, pendingDuration);
      Promise.resolve().then(() => router.push(predictionPath)).then(queueRefresh, () => {
        queuedFillUntil = 0;
        queueRefresh();
      });
    }
    queueRefresh();
  }

  function canFillFromHere() {
    // ORICAL reports the opening of the first desk as the site's prediction state.
    return isOpen(schedules[0]) &&
      schedules.some((gamble, desk) => isOpen(gamble) && match?.tables?.[desk]?.rankingReady);
  }

  function checkOutsideSchedule() {
    const date = match?.date;
    if (!match?.tables?.some(table => table.rankingReady) || checkingSchedule ||
      (lastScheduleDate === date && Date.now() - lastScheduleRequest < 60000)) return;
    const classes = classesOf();
    if (!classes?.Gamble?.request?.getGambles) return;
    lastScheduleDate = date;
    lastScheduleRequest = Date.now();
    checkingSchedule = true;
    Promise.resolve().then(() => classes.Gamble.request.getGambles({ partnerId, date, returnGambleCards: false }))
      .then(result => {
        schedules = Array.isArray(result) ? result.filter(gamble => isToday(gamble?.date))
          .sort((a, b) => a.id - b.id).slice(0, 2) : [];
      }, () => {
        schedules = [];
      })
      .finally(() => {
        checkingSchedule = false;
        queueRefresh();
      });
  }

  function element(tag, className, label) {
    const value = document.createElement(tag);
    value.className = className;
    value.textContent = label ?? "";
    return value;
  }

  function icon(name) {
    const outlines = {
      cards: "M8 7h12v14H8z M5 17H4V3h12v1 M12 15h4",
      bolt: "M13 2 5 14h6l-1 8 9-12h-6z",
      filter: "M3 4h18l-7 8v6l-4 2v-8z",
      swap: "M3 8h17l-4-4 M21 16H4l4 4"
    };
    const brands = {
      github: "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12",
      bilibili: "M17.813 4.653h.854c1.51.054 2.769.578 3.773 1.574 1.004.995 1.524 2.249 1.56 3.76v7.36c-.036 1.51-.556 2.769-1.56 3.773s-2.262 1.524-3.773 1.56H5.333c-1.51-.036-2.769-.556-3.773-1.56S.036 18.858 0 17.347v-7.36c.036-1.511.556-2.765 1.56-3.76 1.004-.996 2.262-1.52 3.773-1.574h.774l-1.174-1.12a1.234 1.234 0 0 1-.373-.906c0-.356.124-.658.373-.907l.027-.027c.267-.249.573-.373.92-.373.347 0 .653.124.92.373L9.653 4.44c.071.071.134.142.187.213h4.267a.836.836 0 0 1 .16-.213l2.853-2.747c.267-.249.573-.373.92-.373.347 0 .662.151.929.4.267.249.391.551.391.907 0 .355-.124.657-.373.906zM5.333 7.24c-.746.018-1.373.276-1.88.773-.506.498-.769 1.13-.786 1.894v7.52c.017.764.28 1.395.786 1.893.507.498 1.134.756 1.88.773h13.334c.746-.017 1.373-.275 1.88-.773.506-.498.769-1.129.786-1.893v-7.52c-.017-.765-.28-1.396-.786-1.894-.507-.497-1.134-.755-1.88-.773zM8 11.107c.373 0 .684.124.933.373.25.249.383.569.4.96v1.173c-.017.391-.15.711-.4.96-.249.25-.56.374-.933.374s-.684-.125-.933-.374c-.25-.249-.383-.569-.4-.96V12.44c0-.373.129-.689.386-.947.258-.257.574-.386.947-.386zm8 0c.373 0 .684.124.933.373.25.249.383.569.4.96v1.173c-.017.391-.15.711-.4.96-.249.25-.56.374-.933.374s-.684-.125-.933-.374c-.25-.249-.383-.569-.4-.96V12.44c.017-.391.15-.711.4-.96.249-.249.56-.373.933-.373Z"
    };
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", brands[name] ? "mlch-icon mlch-brand" : "mlch-icon");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", brands[name] ?? outlines[name]);
    svg.append(path);
    return svg;
  }

  function symbol(name) {
    const wrapper = element("span", "mlch-symbol");
    wrapper.append(icon(name));
    return wrapper;
  }

  function createPanel() {
    const panel = element("section", "mlch-panel");
    const header = element("header", "mlch-header");
    header.append(symbol("cards"), element("h2", "", "预测助手"));
    panel.append(header);
    const descriptions = [
      ["bolt", "一键填入", "读取官网对阵信息，自动填入各选手最高倍率卡片"],
      ["filter", "卡片筛选", "预测卡库仅显示本场参赛选手的可用卡片"],
      ["swap", "长按换位", "长按已选卡，再点同桌可更换顺位"]
    ];
    for (const [shape, title, description] of descriptions) {
      const feature = element("div", "mlch-feature");
      const text = element("div", "mlch-feature-text");
      text.append(element("h3", "", title), element("p", "", description));
      feature.append(symbol(shape), text);
      panel.append(feature);
    }
    const button = element("button", "mlch-fill");
    button.type = "button";
    button.disabled = true;
    button.append(icon("bolt"), element("span", "", "预测尚未开始"));
    button.addEventListener("click", startFill);
    const author = element("div", "mlch-author");
    const avatar = element("span", "mlch-avatar");
    avatar.setAttribute("aria-hidden", "true");
    author.append(avatar, element("span", "", "@5h1nRyu"));
    for (const [name, title, url] of [
      ["github", "GitHub", "https://github.com/5h1nRyu"],
      ["bilibili", "Bilibili", "https://space.bilibili.com/3546925661948276"]
    ]) {
      const link = element("a", "mlch-social");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.setAttribute("aria-label", title);
      link.title = title;
      link.append(icon(name));
      author.append(link);
    }
    panel.append(button, author);
    sidebar.append(panel);
    return button;
  }

  function filterModal(view) {
    const modal = view.modal;
    const info = modal?.props.informationCommon;
    const modalRoot = document.querySelector(".e2e--mvp-select-modal");
    const table = info && view.tables.find(item => item.props.gamble.id === info.gamble?.id);
    const classes = classesOf(view.page);
    const nativeEligibility = modal?.setupState.isUnselectable;
    const modalReady = Boolean(classes?.Person?.store) && typeof nativeEligibility === "function";
    const nextHidden = new Set();
    const data = table && officialTable(table);
    if (modalReady && modalRoot && data?.lineup?.length === 4) {
      const lineup = new Set(data.lineup.map(player => nameKey(player.name)));
      if (lineup.size === 4) {
        visit(modal.subTree, instance => {
          const props = instance.props;
          const node = instance.vnode.el;
          if (!props?.card || !("cardUser" in props) ||
            !(node instanceof HTMLElement) || !modalRoot.contains(node)) return;
          const selected = modal.setupState.selectedCards?.some(card => card.id === props.card.id);
          const cardUser = props.cardUser && { ...props.cardUser, card: props.card };
          if (!lineup.has(cardName(classes, props.card)) || !cardUser?.amount ||
            (!selected && nativeEligibility(cardUser))) {
            nextHidden.add(node);
          }
          return false;
        });
      }
    }
    if (hiddenCards.size === nextHidden.size && [...hiddenCards].every(card => nextHidden.has(card))) return;
    for (const card of hiddenCards) if (!nextHidden.has(card)) card.removeAttribute("data-mlch-hidden");
    for (const card of nextHidden) if (!hiddenCards.has(card)) card.setAttribute("data-mlch-hidden", "");
    hiddenCards = nextHidden;
  }

  function disableHelper() {
    activeFill?.abort();
    activeFill = undefined;
    queuedFillUntil = 0;
    sidebar.remove();
    for (const card of hiddenCards) card.removeAttribute("data-mlch-hidden");
    hiddenCards.clear();
  }

  function refresh() {
    const predictionPage = route.test(location.pathname);
    if (!predictionPage) {
      cancelGesture();
      activeFill?.abort();
    } else if (swapMode && !currentSwap()) {
      endSwap();
    }
    if (!wideLayout.matches) {
      disableHelper();
      return;
    }

    const now = Date.now();
    if (match && match.date !== japanDate.format(now)) match = null;
    if (!activeFill && !waiting && now - lastRequest >= 60000) {
      waiting = true;
      lastRequest = now;
      if (requestMatchData) {
        Promise.resolve().then(requestMatchData).then(receiveMatch, () => receiveMatch(null));
      } else {
        document.dispatchEvent(new Event("mlch-request-match-data"));
      }
    }

    const view = predictionPage ? predictionView() : { tables: [] };
    const tables = predictionPage ? readyTables(view) : [];
    if (queuedFillUntil && queuedFillUntil <= now) queuedFillUntil = 0;
    if (predictionPage) {
      if (queuedFillUntil && !activeFill && tables.length) {
        queuedFillUntil = 0;
        fillTables(tables);
      }
    } else {
      checkOutsideSchedule();
    }
    if (predictionPage || hiddenCards.size) filterModal(view);

    const busy = Boolean(activeFill || navigating || queuedFillUntil);
    const enabled = predictionPage ? tables.length > 0 : canFillFromHere();
    button.disabled = busy || !enabled;
    const label = busy ? "正在填入…" : enabled ? "一键填入" : "预测尚未开始";
    if (button.lastElementChild.textContent !== label) button.lastElementChild.textContent = label;
    if (document.body && !sidebar.isConnected) document.body.append(sidebar);
  }

  function queueRefresh() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      refresh();
    });
  }

  function receiveMatch(data) {
    match = data;
    waiting = false;
    queueRefresh();
  }

  if (!requestMatchData) {
    document.addEventListener("mlch-match-data", event => {
      let data = null;
      try {
        data = JSON.parse(event.detail);
      } catch {
        // Keep the helper available if the extension's data bridge fails.
      }
      receiveMatch(data);
    });
  }
  document.addEventListener("pointerdown", beginHold, true);
  document.addEventListener("pointermove", moveHold, { capture: true, passive: true });
  document.addEventListener("pointerup", event => {
    if (press?.pointerId === event.pointerId) clearPress();
  }, true);
  document.addEventListener("pointercancel", event => {
    if (press?.pointerId === event.pointerId) cancelGesture();
  }, true);
  document.addEventListener("scroll", () => { if (press) cancelGesture(); }, { capture: true, passive: true });
  document.addEventListener("click", handleSwapClick, true);
  document.addEventListener("contextmenu", event => {
    if (press && slotFromEvent(event) === press.node) event.preventDefault();
  }, true);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && (swapMode || press)) {
      cancelGesture();
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  window.addEventListener("blur", cancelGesture);
  new MutationObserver(queueRefresh).observe(document.documentElement, { childList: true, subtree: true });
  wideLayout.addEventListener("change", event => {
    if (event.matches) queueRefresh();
    else disableHelper();
  });
  window.addEventListener("popstate", queueRefresh);
  document.addEventListener("visibilitychange", queueRefresh);
  setInterval(() => { if (!document.hidden) queueRefresh(); }, 15000);
  queueRefresh();
}
