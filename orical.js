function mlchStartCardHelper(window, requestMatchData, version) {
  const { document, location, Element, HTMLElement } = window;
  const root = document.documentElement;
  if (root.hasAttribute("data-mlch-helper")) return;
  root.setAttribute("data-mlch-helper", "");

  const partnerId = 17;
  const kinds = ["mleague_1st", "mleague_2nd", "mleague_3rd", "mleague_4th"];
  const predictionPath = "/mvp/mleague";
  const route = /^\/mvp\/mleague\/?$/;
  const preferencesKey = "mlcardhelper:preferences";
  const pendingKey = "mlcardhelper:pending-fill";
  const pendingShareKey = "mlcardhelper:pending-share";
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
  const cardLayout = window.matchMedia("(min-width: 650px)");
  const wideLayout = window.matchMedia("(min-width: 900px)");
  const strategies = [
    ["playerRank", "选手排名排序"],
    ["teamRank", "队伍排名排序"],
    ["cardRate", "卡片倍率排序"],
    ["random", "随机排序"]
  ];
  const preferences = readPreferences();
  let collapsed = true;
  const sidebar = element("aside", "mlch-sidebar");
  sidebar.setAttribute("aria-label", "预测助手");
  let hiddenCards = new Set();
  let match = null;
  let lastRequest = 0;
  let waiting = false;
  let scheduled = false;
  let activeFill;
  // Finish share navigation already started by an older installed version.
  let panelPage = restorePending(pendingShareKey) ? "share" : "home";
  const panel = createPanel();
  let shareKey = "";
  let shareRender;
  let shareImageUrl = "";
  let shareBlob;
  let queuedFillUntil = restorePending(pendingKey);
  let navigating = false;
  if (queuedFillUntil) setTimeout(queueRefresh, queuedFillUntil - Date.now());
  let schedules = [];
  let lastScheduleDate = "";
  let lastScheduleRequest = 0;
  let checkingSchedule = false;
  let rosterRequest;
  let rosterPeople = new Map();
  let press;
  let swapMode;
  let ignoreHoldClick = false;

  function readPreferences() {
    let saved;
    try {
      saved = JSON.parse(window.localStorage.getItem(preferencesKey));
    } catch {
      // This page can still use the defaults if browser storage is unavailable.
    }
    return {
      overwrite: saved?.overwrite !== false,
      strategy: strategies.some(([key]) => key === saved?.strategy) ? saved.strategy : "playerRank"
    };
  }

  function setPreference(key, value) {
    preferences[key] = value;
    try {
      window.localStorage.setItem(preferencesKey, JSON.stringify(preferences));
    } catch {
      // Keep the choice for this page if browser storage is unavailable.
    }
    queueRefresh();
  }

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
    return isOnDate(gamble?.date, match?.date) ? match.tables?.[deskOf(table)] : null;
  }

  function isOnDate(value, day) {
    if (!day || !value) return false;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) && japanDate.format(date) === day;
  }

  function isOpen(gamble, today = japanDate.format(Date.now())) {
    const end = Date.parse(gamble?.predictEndsAt);
    return gamble?.status === "bet_open" && isOnDate(gamble.date, today) &&
      (!Number.isFinite(end) || end > Date.now());
  }

  function isTableOpen(table) {
    return !table.props.isReadonly && isOpen(table.props.gamble);
  }

  function classesOf(page) {
    const app = document.getElementById("__nuxt");
    const properties = page?.appContext?.config?.globalProperties ??
      app?.__vue_app__?.config?.globalProperties ?? app?._vnode?.component?.appContext?.config?.globalProperties;
    return properties?.$Classes ?? properties?.$nuxt?.$Classes;
  }

  function cardPerson(classes, card) {
    const id = card?.personId ?? card?.person?.id;
    return rosterPeople.get(id) ?? (id ? classes?.Person?.store?.queryById?.(id) : null) ?? card?.person;
  }

  function cardName(classes, card) {
    return nameKey(cardPerson(classes, card)?.name) || nameKey(card?.person?.name);
  }

  function eligible(classes, userCard, target, seasonId, initialIds) {
    const card = userCard?.card;
    if (!target || !userCard?.id || !card?.personId || !card.id || card.denyGamble ||
      !(userCard.amount > 0) || (card.memorialId && card.seasonId !== seasonId)) return false;
    if (userCard.pendingTradeAmount >= userCard.amount && !initialIds.has(userCard.id)) return false;
    if (target.gamblableType === "Person") return card.personId === target.gamblableId;
    if (target.gamblableType === "Unit") {
      const person = cardPerson(classes, card);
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
    queueRefresh();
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

  async function readRoster(personApi) {
    const people = new Map();
    for (let page = 1; ; page += 1) {
      const rows = await personApi.getPeople({ partnerId, activeType: "all", per: 100, page });
      if (!Array.isArray(rows)) throw new Error("选手目录返回格式有变");
      if (!rows.length) return people;
      const previousSize = people.size;
      for (const person of rows) {
        if (person?.id && nameKey(person.name)) people.set(person.id, person);
      }
      if (people.size === previousSize) return people;
    }
  }

  function loadRoster(classes) {
    const personApi = classes?.Person?.request;
    if (typeof personApi?.getPeople !== "function") return;
    rosterRequest ??= readRoster(personApi).then(people => {
      rosterPeople = people;
    }, error => {
      console.debug("MLCardHelper", error);
    }).finally(queueRefresh);
    return rosterRequest;
  }

  function hasLineup(data) {
    return data?.lineup?.length === 4;
  }

  function canRank(data, strategy = preferences.strategy) {
    return hasLineup(data) && (strategy === "cardRate" || strategy === "random" ||
      data.lineup.every(player => Number.isInteger(player[strategy]) && player[strategy] > 0));
  }

  function canFillTable(table, options = preferences) {
    return isTableOpen(table) && canRank(officialTable(table), options.strategy);
  }

  function hasSelection(slot) {
    return Boolean(slot?.cardUser?.id || slot?.personId);
  }

  function fillContext(view, table, options = preferences) {
    if (!view.page || view.modal || view.page.setupState.isUpserting || table.isUnmounted ||
      !canFillTable(table, options)) return null;
    const data = officialTable(table);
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
    const ready = view.tables.filter(table => canFillTable(table)).map(table => fillContext(view, table));
    return ready.every(Boolean) ? ready : [];
  }

  async function fill({ table, original, initialSlots, gamble, positions, data, classes, screenName, seasonId, ratios, bonus },
    signal, options) {
    const openPositions = options.overwrite ? positions : positions.filter(slot => !hasSelection(slot));
    if (!openPositions.length) return;
    await loadRoster(classes);
    signal.throwIfAborted();
    const preserved = positions.filter(slot => !openPositions.includes(slot));
    const preservedIds = new Set(preserved.map(slot => slot.cardUser?.card?.personId ?? slot.personId));
    const preservedNames = new Set(preserved.map(slot => cardName(classes, slot.cardUser?.card)));
    const initialIds = new Set([...initialSlots, ...positions].map(slot => slot.cardUser?.id));
    const cachedPeople = classes.Person.store.queryAll?.(() => true);
    const people = [...rosterPeople.values(), ...(Array.isArray(cachedPeople) ? cachedPeople : [])];
    const readCards = personId => ownedCards(classes, screenName, seasonId, signal, personId);
    let collection;
    const candidates = await Promise.all(data.lineup.map(async player => {
      const key = nameKey(player.name);
      if (preservedNames.has(key)) return null;
      const personIds = new Set(people.filter(person => person?.id && nameKey(person.name) === key)
        .map(person => person.id));
      if ([...personIds].some(id => preservedIds.has(id))) return null;
      let cards;
      if (personIds.size) {
        cards = (await Promise.all([...personIds].map(readCards))).flat();
      }
      if (!cards?.length) {
        // A card can identify a player missing from the roster or from a per-person inventory response.
        collection ??= readCards();
        cards = (await collection).filter(userCard => cardName(classes, userCard.card) === key);
      }
      if (cards.some(userCard => preservedIds.has(userCard.card?.personId))) return null;
      const rankedCards = cards.filter(card =>
        openPositions.some(slot => eligible(classes, card, slot.gambleTarget, seasonId, initialIds)))
        .map(card => ({ card, rate: Number(bonus(gamble, card.card, ratios)) }))
        .filter(({ rate }) => Number.isFinite(rate) && rate > 0)
        .sort((a, b) => b.rate - a.rate || a.card.card.id - b.card.card.id);
      return { player, key, rankedCards };
    }));

    signal.throwIfAborted();
    const current = fillContext(predictionView(), table, options);
    if (!route.test(location.pathname) || !current || current.gamble.id !== gamble.id ||
      current.original !== original || current.data !== data) return;

    const ranked = candidates.filter(Boolean);
    if (options.strategy === "random") {
      for (let index = ranked.length - 1; index > 0; index -= 1) {
        const drawn = Math.floor(Math.random() * (index + 1));
        [ranked[index], ranked[drawn]] = [ranked[drawn], ranked[index]];
      }
    } else {
      ranked.sort((a, b) => options.strategy === "cardRate"
        ? (b.rankedCards[0]?.rate ?? 0) - (a.rankedCards[0]?.rate ?? 0)
        : a.player[options.strategy] - b.player[options.strategy]);
    }
    const replacements = new Map();
    const movedNames = new Set();
    const movedPersonIds = new Set();
    for (const [index, slot] of openPositions.entries()) {
      const player = ranked[index];
      const best = player?.rankedCards.find(({ card }) =>
        !movedPersonIds.has(card.card.personId) && eligible(classes, card, slot.gambleTarget, seasonId, initialIds));
      if (!best) continue;
      replacements.set(slot, best.card);
      movedNames.add(player.key);
      movedPersonIds.add(best.card.card.personId);
    }
    if (!replacements.size) return;
    const updated = original.map(slot => {
      if (replacements.has(slot)) return { ...slot, cardUser: replacements.get(slot), personId: undefined };
      const card = slot.cardUser?.card;
      if (options.overwrite && positions.includes(slot) &&
        (movedPersonIds.has(card?.personId ?? slot.personId) || movedNames.has(cardName(classes, card)))) {
        return { ...slot, cardUser: undefined, personId: undefined };
      }
      return slot;
    });
    // This is the same draft event the site's card selector emits.
    table.emit("update:value", updated);
  }

  async function fillTables(tables) {
    const job = new AbortController();
    const options = { ...preferences };
    activeFill = job;
    renderFillButton();
    cancelGesture();
    queueRefresh();
    try {
      for (const { table, gamble } of tables) {
        if (job.signal.aborted || !route.test(location.pathname)) break;
        const context = fillContext(predictionView(), table, options);
        if (!context || context.gamble.id !== gamble.id) continue;
        try {
          await fill(context, job.signal, options);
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

  function restorePending(key) {
    if (!route.test(location.pathname)) return 0;
    try {
      const expires = Number(window.sessionStorage.getItem(key));
      window.sessionStorage.removeItem(key);
      return expires > Date.now() && expires <= Date.now() + pendingDuration ? expires : 0;
    } catch {
      return 0;
    }
  }

  function predictionRouter() {
    const app = document.getElementById("__nuxt");
    const properties = app?.__vue_app__?.config?.globalProperties ??
      app?._vnode?.component?.appContext?.config?.globalProperties;
    return properties?.$router ?? properties?.$nuxt?.$router;
  }

  function startFill() {
    if (!wideLayout.matches || activeFill || queuedFillUntil) return;
    const predictionPage = route.test(location.pathname);
    if (!fillAvailability(predictionPage ? predictionView() : null).canStart) return;

    const expires = Date.now() + pendingDuration;
    queuedFillUntil = expires;
    navigating = !predictionPage;
    renderFillButton();
    setTimeout(queueRefresh, pendingDuration);
    queueRefresh();
    if (predictionPage) return;

    const finishNavigation = () => {
      if (queuedFillUntil !== expires) return;
      navigating = false;
      if (!route.test(location.pathname)) queuedFillUntil = 0;
      queueRefresh();
    };
    const router = predictionRouter();
    if (typeof router?.push === "function") {
      Promise.resolve().then(() => router.push(predictionPath)).then(finishNavigation, finishNavigation);
      return;
    }

    try {
      window.sessionStorage.setItem(pendingKey, String(expires));
      location.assign(predictionPath);
    } catch {
      try {
        window.sessionStorage.removeItem(pendingKey);
      } catch {
        // Storage can be blocked by browser settings.
      }
      finishNavigation();
    }
  }

  function fillAvailability(view, today = japanDate.format(Date.now())) {
    // Before the prediction tables load, use the ORICAL schedule for the same desk checks.
    const desks = view?.page && !view.page.setupState.isGamblesLoading
      ? view.tables.filter(table => !table.props.isReadonly && !table.isUnmounted)
        .map(table => ({ desk: deskOf(table), gamble: table.props.gamble }))
      : schedules.map((gamble, desk) => ({ desk, gamble }));
    const lineups = match?.date === today ? match.tables : undefined;
    const openLineups = desks.filter(({ gamble }) => isOpen(gamble, today)).map(({ desk }) => lineups?.[desk]);
    const ready = openLineups.some(data => canRank(data));
    return {
      ready,
      canStart: ready && !view?.modal && !view?.page?.setupState.isUpserting,
      missingLineup: openLineups.length > 0 && !openLineups.some(hasLineup)
    };
  }

  function checkOutsideSchedule(date) {
    if (checkingSchedule ||
      (lastScheduleDate === date && Date.now() - lastScheduleRequest < 60000)) return;
    const classes = classesOf();
    if (!classes?.Gamble?.request?.getGambles) return;
    lastScheduleDate = date;
    lastScheduleRequest = Date.now();
    checkingSchedule = true;
    Promise.resolve().then(() => classes.Gamble.request.getGambles({ partnerId, date, returnGambleCards: false }))
      .then(result => {
        schedules = Array.isArray(result) ? result.filter(gamble => isOnDate(gamble?.date, date))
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
      swap: "M3 8h17l-4-4 M21 16H4l4 4",
      back: "M20 12H4l6-6 M4 12l6 6",
      settings: "M4 7h16 M4 17h16 M8 4v6 M16 14v6",
      download: "M12 3v12 M7 10l5 5 5-5 M4 16v4h16v-4",
      copy: "M8 8h12v12H8z M5 16H4V4h12v1"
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

  function action(className, shape, label, handler, iconOnly = false) {
    const button = element("button", className);
    button.type = "button";
    if (shape) button.append(icon(shape));
    if (iconOnly) {
      button.setAttribute("aria-label", label);
      button.title = label;
    } else {
      button.append(element("span", "", label));
    }
    button.addEventListener("click", handler);
    return button;
  }

  function openPanel(page) {
    panelPage = page;
    renderPanel();
    if (page === "home") {
      panel.settingsButton.focus?.();
    } else {
      panel.pages[page].firstElementChild.firstElementChild.focus?.();
    }
    queueRefresh();
  }

  function renderPanel() {
    sidebar.toggleAttribute("data-mlch-collapsed", collapsed);
    panel.toggle.hidden = !collapsed;
    panel.stack.hidden = collapsed || panelPage === "share";
    for (const [page, section] of Object.entries(panel.pages)) {
      section.hidden = collapsed || page !== panelPage;
    }
  }

  function changeCollapsed(nextCollapsed) {
    const focusWasInside = document.activeElement && sidebar.contains(document.activeElement);
    collapsed = nextCollapsed;
    renderPanel();
    if (!collapsed) panel.pages[panelPage].firstElementChild.lastElementChild.focus?.();
    else if (focusWasInside) panel.toggle.focus?.();
    queueRefresh();
  }

  function collapseOnBlankClick(event) {
    if (collapsed || !sidebar.isConnected || !wideLayout.matches || event.button !== 0) return;
    if (event.target === document.body || event.target === root || event.target === sidebar) {
      changeCollapsed(true);
    }
  }

  function pageSection(title, home = false) {
    const section = element("section", "mlch-panel");
    const header = element("header", "mlch-header");
    const leading = home ? symbol("cards") :
      action("mlch-symbol mlch-header-action", "back", "返回预测助手", () => openPanel("home"), true);
    const heading = element("h2", "", title);
    heading.tabIndex = -1;
    header.append(leading, heading);
    const content = element("div", "mlch-panel-body");
    section.append(header, content);
    return { section, content };
  }

  function createPanel() {
    const { section: home, content: homeContent } = pageSection("预测助手", true);
    const descriptions = [
      ["bolt", "一键填入", "自动读取官网对阵并填入选手最高倍率卡片"],
      ["swap", "长按换位", "长按已选卡片可以更换顺位"],
      ["filter", "卡片筛选", "预测卡库仅显示本场参赛选手的可用卡片"]
    ];
    for (const [shape, title, description] of descriptions) {
      const feature = element("div", "mlch-feature");
      const text = element("div", "mlch-feature-text");
      text.append(element("h3", "", title), element("p", "", description));
      feature.append(symbol(shape), text);
      homeContent.append(feature);
    }
    const fillButton = action("mlch-fill", "bolt", "预测尚未开始", startFill);
    fillButton.disabled = true;
    const { section: settings, content: settingsContent } = pageSection("设置");
    const { section: share, content: shareContent } = pageSection("分享预测");
    const settingsButton = action("mlch-symbol mlch-settings-button", "settings", "设置",
      () => openPanel("settings"), true);

    const coverage = element("label", "mlch-coverage");
    const overwrite = element("input", "mlch-overwrite");
    overwrite.type = "checkbox";
    overwrite.checked = preferences.overwrite;
    overwrite.addEventListener("change", () => setPreference("overwrite", overwrite.checked));
    coverage.append(element("span", "", "覆盖原有卡片"), overwrite);
    const orders = element("fieldset", "mlch-orders");
    orders.append(element("legend", "", "默认排序策略"));
    for (const [key, label] of strategies) {
      const option = element("label", "mlch-order");
      const input = element("input", "mlch-strategy");
      input.type = "radio";
      input.name = "mlch-strategy";
      input.value = key;
      input.checked = key === preferences.strategy;
      input.addEventListener("change", () => { if (input.checked) setPreference("strategy", key); });
      option.append(input, element("span", "", label));
      orders.append(option);
    }
    settingsContent.append(coverage, orders);

    const author = element("div", "mlch-author");
    const avatar = element("span", "mlch-avatar");
    avatar.setAttribute("aria-hidden", "true");
    author.append(avatar, element("span", "mlch-author-name", "豬頭神龍"));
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
    const homeMeta = element("div", "mlch-home-meta");
    homeMeta.append(author, settingsButton);
    const homeFooter = element("footer", "mlch-home-footer");
    homeFooter.append(fillButton, homeMeta);
    home.append(homeFooter);

    const settingsFooter = element("footer", "mlch-settings-footer");
    settingsFooter.append(element("span", "mlch-version-label", "当前版本"));
    if (version) settingsFooter.append(element("span", "mlch-version", "v" + version));
    settings.append(settingsFooter);

    const preview = element("img", "mlch-share-preview");
    preview.alt = "着顺预测分享图";
    preview.hidden = true;
    const message = element("p", "mlch-share-message", "还没有可分享的预测");
    message.setAttribute("role", "status");
    shareContent.append(preview, message);
    const shareActions = element("div", "mlch-actions mlch-share-actions");
    const save = action("mlch-secondary mlch-save", "download", "另存图片", savePrediction);
    const copy = action("mlch-secondary mlch-copy", "copy", "复制图片", copyPrediction);
    copy.disabled = save.disabled = true;
    const status = element("p", "mlch-share-status");
    status.setAttribute("role", "status");
    shareActions.append(save, copy);
    share.append(shareActions, status);
    const toggle = action("mlch-reopen", null, "预测助手", () => changeCollapsed(false));
    toggle.setAttribute("aria-expanded", "false");
    const stack = element("div", "mlch-panel-stack");
    stack.append(home, settings);
    sidebar.append(toggle, stack, share);
    return { pages: { home, settings, share }, stack, fillButton, settingsButton, toggle, preview, message, save, copy, status };
  }

  function predictionForShare(view) {
    const classes = classesOf(view.page);
    const matches = [];
    for (const table of view.tables) {
      const { gamble, value } = table.props;
      if (!Array.isArray(value)) continue;
      const date = new Date(gamble.date);
      if (!Number.isFinite(date.getTime())) continue;
      const lineup = officialTable(table)?.lineup ?? [];
      const { rarityBonusRatios, calcTotalBonusValue } = table.setupState;
      const slots = kinds.map(kind => {
        const card = value.find(slot => slot.gambleTarget?.target === kind)?.cardUser?.card;
        if (!card?.id) return null;
        const person = cardPerson(classes, card);
        const name = person?.name ?? "";
        const team = lineup.find(player => nameKey(player.name) === nameKey(name))?.team ??
          person?.units?.[0]?.name ?? "";
        const rate = typeof calcTotalBonusValue === "function" && rarityBonusRatios
          ? Number(calcTotalBonusValue(gamble, card, rarityBonusRatios)) : null;
        return {
          name: name || card.name || "",
          team,
          rate: Number.isFinite(rate) && rate > 0 ? rate : null,
          image: card.frontimage || "",
          thumbnail: card.frontimageThumbnail || ""
        };
      });
      if (slots.some(Boolean)) matches.push({ desk: deskOf(table), date: japanDate.format(date), slots });
    }
    return matches.sort((a, b) => a.desk - b.desk);
  }

  function closeShareImage() {
    if (shareImageUrl) window.URL.revokeObjectURL(shareImageUrl);
    shareImageUrl = "";
    shareBlob = undefined;
    panel.preview.hidden = true;
    panel.preview.removeAttribute("src");
    panel.save.disabled = panel.copy.disabled = true;
  }

  function clearShare() {
    if (!shareKey) return;
    shareKey = "";
    shareRender = undefined;
    closeShareImage();
  }

  function showShareMessage(text) {
    if (panel.message.textContent !== text) panel.message.textContent = text;
    panel.message.hidden = !text;
  }

  function refreshShare(view) {
    const matches = predictionForShare(view);
    const key = JSON.stringify(matches);
    if (key === shareKey) return;
    shareKey = key;
    const render = shareRender = {};
    closeShareImage();
    panel.status.textContent = "";
    if (!matches.length) {
      showShareMessage("还没有可分享的预测");
      return;
    }
    showShareMessage("正在生成分享图…");
    renderShareImage(matches).then(blob => {
      if (shareRender !== render) return;
      shareImageUrl = window.URL.createObjectURL(blob);
      shareBlob = blob;
      panel.preview.src = shareImageUrl;
      panel.preview.hidden = false;
      panel.save.disabled = false;
      panel.copy.disabled = !window.navigator.clipboard?.write || !window.ClipboardItem;
      showShareMessage("");
    }).catch(() => {
      if (shareRender === render) showShareMessage("分享图生成失败，请重新打开分享页");
    });
  }

  function loadArtwork(url) {
    const src = new window.URL(url, location.href);
    if (src.protocol !== "https:" && src.origin !== location.origin) {
      return Promise.reject(new Error("未知的卡面地址"));
    }
    const isVideo = /\.(?:mp4|webm)$/i.test(src.pathname);
    const media = document.createElement(isVideo ? "video" : "img");
    media.crossOrigin = "anonymous";
    if (isVideo) {
      media.preload = "auto";
      media.muted = true;
      media.playsInline = true;
    }
    return new Promise((resolve, reject) => {
      const release = () => {
        if (!isVideo) return;
        media.removeAttribute("src");
        media.load();
      };
      const finish = ok => {
        clearTimeout(timer);
        if (ok) {
          resolve({
            media, release,
            width: isVideo ? media.videoWidth : media.naturalWidth,
            height: isVideo ? media.videoHeight : media.naturalHeight
          });
        } else {
          media.removeAttribute("src");
          if (isVideo) media.load();
          reject(new Error("卡面加载失败"));
        }
      };
      const timer = setTimeout(() => finish(false), 8000);
      media.addEventListener(isVideo ? "loadeddata" : "load", () => finish(true), { once: true });
      media.addEventListener("error", () => finish(false), { once: true });
      media.src = src.href;
    });
  }

  async function cardArtwork(slot) {
    if (!slot) return null;
    for (const url of new Set([slot.image, slot.thumbnail])) {
      if (!url) continue;
      try {
        const asset = await loadArtwork(url);
        if (asset.width && asset.height) return asset;
        asset.release();
      } catch {
        // Try ORICAL's thumbnail when the original cannot be loaded.
      }
    }
    return null;
  }

  async function renderShareImage(matches) {
    await document.fonts?.ready;
    const rows = await Promise.all(matches.map(match => Promise.all(match.slots.map(cardArtwork))));
    const canvas = document.createElement("canvas");
    canvas.width = 1600;
    canvas.height = 240 + matches.length * 752;
    const ctx = canvas.getContext("2d");
    const font = 'system-ui, "Noto Sans CJK JP", "Microsoft YaHei", sans-serif';
    const text = (value, x, y, size, color, weight = 500, maxWidth = 1480) => {
      ctx.font = weight + " " + size + "px " + font;
      ctx.fillStyle = color;
      ctx.fillText(value, x, y, maxWidth);
    };
    const rectangle = (x, y, width, height, color) => {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, width, height);
    };
    try {
      rectangle(0, 0, canvas.width, canvas.height, "#122017");
      rectangle(0, 0, canvas.width, 10, "#00883d");
      text("M.LEAGUE", 60, 69, 25, "#91caa3", 650);
      text("我的着顺预测", 60, 128, 51, "#f5fbf6", 700);
      ctx.textAlign = "right";
      text(matches[0].date, 1540, 75, 30, "#ceded1");
      ctx.textAlign = "left";
      for (const [row, match] of matches.entries()) {
        const top = 158 + row * 752;
        rectangle(60, top, 1480, 2, "#3c5746");
        text(match.desk ? "B 桌" : "A 桌", 60, top + 49, 37, "#f5fbf6", 700);
        if (match.date !== matches[0].date) {
          ctx.textAlign = "right";
          text(match.date, 1540, top + 48, 28, "#ceded1");
          ctx.textAlign = "left";
        }
        match.slots.forEach((slot, index) => {
          const x = 60 + index * 376;
          const y = top + 108;
          text(index + 1 + " 位", x, y - 15, 28, "#f5fbf6", 650);
          const asset = rows[row][index];
          if (asset) {
            const scale = Math.min(352 / asset.width, 515 / asset.height);
            const width = asset.width * scale;
            const height = asset.height * scale;
            ctx.drawImage(asset.media, x + (352 - width) / 2, y + (515 - height) / 2, width, height);
          } else {
            rectangle(x, y, 352, 515, "#21342a");
            text(slot ? "卡面暂不可用" : "未选卡", x + 24, y + 270, 28, "#b7c8bd");
          }
          if (!slot) return;
          text(slot.name, x, y + 554, 32, "#f5fbf6", 700, 352);
          text(slot.team, x, y + 589, 23, "#c2d0c5", 500, 352);
          if (slot.rate) text(slot.rate.toFixed(2) + " 倍", x, y + 621, 27, "#f4dc84", 650);
        });
      }
      rectangle(60, canvas.height - 75, 1480, 2, "#3c5746");
      ctx.textAlign = "right";
      text("MLCardHelper", 1540, canvas.height - 33, 25, "#b7c8bd", 550);
      return await new Promise((resolve, reject) => {
        canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("分享图生成失败")), "image/png");
      });
    } finally {
      for (const row of rows) for (const asset of row) asset?.release();
    }
  }

  function savePrediction() {
    if (!shareImageUrl) return;
    const link = document.createElement("a");
    link.href = shareImageUrl;
    link.download = "MLCardHelper-" + japanDate.format(new Date()) + ".png";
    link.click();
  }

  async function copyPrediction() {
    if (!shareBlob || panel.copy.disabled) return;
    const blob = shareBlob;
    try {
      await window.navigator.clipboard.write([new window.ClipboardItem({ "image/png": blob })]);
      if (shareBlob === blob) panel.status.textContent = "已复制图片";
    } catch {
      if (shareBlob === blob) panel.status.textContent = "复制失败，可另存图片";
    }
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
          const name = cardName(classes, props.card);
          if (!name && cardUser?.amount) loadRoster(classes);
          if (!lineup.has(name) || !cardUser?.amount ||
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
    navigating = false;
    clearShare();
    sidebar.remove();
    for (const card of hiddenCards) card.removeAttribute("data-mlch-hidden");
    hiddenCards.clear();
  }

  function renderFillButton({ ready, canStart, missingLineup } = {}) {
    const busy = Boolean(activeFill || queuedFillUntil);
    const { fillButton } = panel;
    fillButton.disabled = busy || !canStart;
    const unavailable = missingLineup ? "对阵尚未更新" : "预测尚未开始";
    const label = busy ? "处理中" : ready ? "一键填入" : unavailable;
    if (fillButton.lastElementChild.textContent !== label) fillButton.lastElementChild.textContent = label;
  }

  function refresh() {
    const predictionPage = route.test(location.pathname);
    if (!predictionPage) {
      if (panelPage === "share") panelPage = "home";
      if (!navigating) queuedFillUntil = 0;
      cancelGesture();
      activeFill?.abort();
    } else {
      navigating = false;
      if (swapMode && !currentSwap()) endSwap();
    }
    if (!cardLayout.matches) {
      disableHelper();
      return;
    }

    const now = Date.now();
    const today = japanDate.format(now);
    if (match && match.date !== today) match = null;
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
    if (queuedFillUntil && queuedFillUntil <= now) {
      queuedFillUntil = 0;
      navigating = false;
    }
    if (predictionPage && queuedFillUntil && !activeFill) {
      const tables = readyTables(view);
      if (tables.length) {
        queuedFillUntil = 0;
        fillTables(tables);
      }
    }
    if (!predictionPage && wideLayout.matches) checkOutsideSchedule(today);
    if (predictionPage || hiddenCards.size) filterModal(view);

    renderFillButton(fillAvailability(view, today));
    if (wideLayout.matches && document.body) {
      renderPanel();
      if (!sidebar.isConnected) document.body.append(sidebar);
    } else {
      sidebar.remove();
    }
    if (wideLayout.matches && panelPage === "share" && !collapsed) {
      refreshShare(view);
    } else {
      clearShare();
    }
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
  document.addEventListener("click", collapseOnBlankClick, true);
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
  new MutationObserver(records => {
    if (panelPage === "share" || records.some(record => record.type === "childList")) queueRefresh();
  }).observe(root, { childList: true, subtree: true, characterData: true, attributeFilter: ["src", "srcset"] });
  cardLayout.addEventListener("change", event => {
    if (event.matches) queueRefresh();
    else disableHelper();
  });
  wideLayout.addEventListener("change", queueRefresh);
  window.addEventListener("popstate", queueRefresh);
  document.addEventListener("visibilitychange", queueRefresh);
  setInterval(() => { if (!document.hidden) queueRefresh(); }, 15000);
  queueRefresh();
}
