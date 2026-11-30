function mlchStartCardHelper(window, requestMatchData) {
  const { document, location, Element, HTMLElement } = window;
  const root = document.documentElement;
  if (root.hasAttribute("data-mlch-helper")) return;
  root.setAttribute("data-mlch-helper", "");

  const partnerId = 17;
  const kinds = ["mleague_1st", "mleague_2nd", "mleague_3rd", "mleague_4th"];
  const route = /^\/mvp\/mleague\/?$/;
  const slotSelector = ".e2e--mvp-mleague-slot";
  const holdMs = 500;
  const moveTolerance = 10;
  const japanDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit"
  });
  const nameKey = name => typeof name === "string"
    ? name.normalize("NFKC").replace(/\s/gu, "").replace(/髙/gu, "高")
    : "";
  const panels = new Map();
  const checkboxPreferences = new Map();
  const wideLayout = window.matchMedia("(min-width: 650px)");
  const sidebar = element("aside", "mlch-sidebar");
  sidebar.setAttribute("aria-label", "选卡助手");
  let hiddenCards = new Set();
  let match = null;
  let lastRequest = 0;
  let waiting = false;
  let scheduled = false;
  let activeFill;
  let routeNotice;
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
    const date = new Date(table.props.gamble.date);
    return match && Number.isFinite(date.getTime()) && japanDate.format(date) === match.date
      ? match.tables?.[deskOf(table)]
      : null;
  }

  function classesOf(page) {
    return page?.appContext.config.globalProperties.$Classes ??
      page?.appContext.config.globalProperties.$nuxt?.$Classes;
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
    const classes = classesOf(view.page);
    const draft = table.props.value;
    const slots = table.setupState.filteredSlots;
    const nodes = Array.from(table.vnode.el.querySelectorAll(slotSelector));
    if (!classes?.Person?.store?.queryById || !Array.isArray(draft) || !Array.isArray(slots) ||
      nodes.length !== kinds.length || slots.length !== kinds.length ||
      !kinds.every(kind => slots.filter(slot => slot.gambleTarget?.target === kind).length === 1) ||
      !slots.every(slot => draft.includes(slot))) return null;
    const source = nodes.indexOf(node);
    if (source < 0 || !slots[source].cardUser?.id) return null;
    const season = classes.Partner?.store?.queryById(partnerId)?.currentSeasonId;
    const initialIds = new Set([...table.props.initialSlots, ...slots].map(slot => slot.cardUser?.id));
    return { table, draft, slots, nodes, source, classes, season, initialIds };
  }

  function canSwap(state, target) {
    const from = state.slots[state.source];
    const to = state.slots[target];
    const allows = (card, slot) => eligible(state.classes, card, slot.gambleTarget, state.season, state.initialIds);
    return target !== state.source && allows(from.cardUser, to) &&
      (!to.cardUser?.id || allows(to.cardUser, from));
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
        slot.setAttribute("data-mlch-swap", index === state.source ? "source" : canSwap(state, index) ? "target" : "blocked");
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
    if (!canSwap(state, target)) return;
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

  async function fill(table, overwrite, panel) {
    if (!wideLayout.matches || activeFill || table.props.isReadonly || !officialTable(table)?.rankingReady) return;
    const view = predictionView();
    if (view.modal) {
      panel.result.textContent = "请先关闭原卡库弹窗。";
      return;
    }
    const gamble = table.props.gamble;
    const original = table.props.value;
    const positions = kinds.map(kind => original.find(slot => slot.gambleTarget?.target === kind));
    const classes = classesOf(view.page);
    const partnerUser = view.page?.setupState.partnerUser;
    const seasonId = classes?.Partner?.store.queryById(partnerId)?.currentSeasonId;
    const ratios = table.setupState.rarityBonusRatios;
    const bonus = table.setupState.calcTotalBonusValue;
    if (!classes?.CardUser?.request.getCardUsers || !classes.Person?.store?.queryById ||
      !partnerUser?.screenName || !seasonId ||
      !ratios || typeof bonus !== "function" || positions.some(slot => !slot)) {
      panel.result.textContent = "ORICAL 卡库仍在加载，或页面结构已变化。";
      return;
    }

    const job = new AbortController();
    activeFill = job;
    panel.result.textContent = "正在读取四位选手的可用卡…";
    refresh();
    try {
      const league = [...officialTable(table).lineup].sort((a, b) => b.pt - a.pt);
      const roster = classes.Person.store.queryAll?.(() => true);
      const people = Array.isArray(roster) ? roster : [];
      const reserved = new Set(positions.filter(slot => slot.cardUser && !overwrite)
        .map(slot => cardName(classes, slot.cardUser.card)));
      const ranked = league.filter(player => !reserved.has(nameKey(player.name)));
      const readCards = personId => ownedCards(classes, partnerUser.screenName, seasonId, job.signal, personId);
      let collection;
      const candidates = await Promise.all(ranked.map(async player => {
        const key = nameKey(player.name);
        const personIds = new Set(people.filter(person => person?.id && nameKey(person.name) === key)
          .map(person => person.id));
        if (personIds.size) {
          const cards = (await Promise.all([...personIds].map(readCards))).flat();
          return { ...player, key, cards };
        }
        // A card can identify its player even when the prediction page's roster is missing that record.
        collection ??= readCards();
        const cards = (await collection).filter(userCard => cardName(classes, userCard.card) === key);
        return { ...player, key, cards, unmapped: !cards.length };
      }));
      if (job.signal.aborted || !wideLayout.matches) return;
      if (!route.test(location.pathname) || table.isUnmounted || table.props.isReadonly ||
        table.props.gamble.id !== gamble.id || table.props.value !== original || predictionView().modal ||
        !officialTable(table)?.rankingReady) {
        throw new Error("预测页状态已变化，请重试");
      }

      const initialIds = new Set([...table.props.initialSlots, ...positions].map(slot => slot.cardUser?.id));
      const replacements = new Map();
      const movedNames = new Set();
      const movedPersonIds = new Set();
      const messages = [];
      for (const slot of positions) {
        if (!overwrite && slot.cardUser) continue;
        const player = candidates.shift();
        if (!player) break;
        const best = player.cards.filter(card => eligible(classes, card, slot.gambleTarget, seasonId, initialIds))
          .map(card => ({ card, rate: Number(bonus(gamble, card.card, ratios)) }))
          .filter(candidate => Number.isFinite(candidate.rate) && candidate.rate > 0)
          .sort((a, b) => b.rate - a.rate || a.card.card.id - b.card.card.id)[0];
        if (best) {
          replacements.set(slot, best.card);
          movedNames.add(player.key);
          movedPersonIds.add(best.card.card.personId);
        } else {
          messages.push(player.name + (player.unmapped ? "未匹配到 ORICAL 选手" : "没有可用卡"));
        }
      }
      if (replacements.size) {
        const updated = original.map(slot => {
          if (replacements.has(slot)) return { ...slot, cardUser: replacements.get(slot), personId: undefined };
          const card = slot.cardUser?.card;
          if (overwrite && positions.includes(slot) &&
            (movedPersonIds.has(card?.personId) || movedNames.has(cardName(classes, card)))) {
            return { ...slot, cardUser: undefined, personId: undefined };
          }
          return slot;
        });
        // This is the same draft event the site's card selector emits.
        table.emit("update:value", updated);
      }
      panel.result.textContent = [replacements.size ? "已填入 " + replacements.size + " 个顺位" : "未填入卡牌",
        ...messages].join("。") + "。";
    } catch (error) {
      if (!job.signal.aborted) {
        panel.result.textContent = error instanceof Error ? error.message + "。" : "读取 ORICAL 卡库失败。";
      }
    } finally {
      if (activeFill === job) {
        activeFill = undefined;
        refresh();
      }
    }
  }

  function element(tag, className, label) {
    const value = document.createElement(tag);
    value.className = className;
    value.textContent = label ?? "";
    return value;
  }

  function checkbox(label, desk, option) {
    const wrapper = element("label", "mlch-check");
    const input = document.createElement("input");
    input.type = "checkbox";
    const key = `mlcardhelper:${desk}:${option}`;
    input.checked = checkboxPreferences.get(key) ?? true;
    try {
      if (!checkboxPreferences.has(key)) input.checked = window.localStorage.getItem(key) !== "false";
    } catch {
      // Use the default if site storage is unavailable.
    }
    input.addEventListener("change", () => {
      checkboxPreferences.set(key, input.checked);
      try {
        window.localStorage.setItem(key, String(input.checked));
      } catch {
        // The current page still remembers the choice without site storage.
      }
      queueRefresh();
    });
    wrapper.append(input, document.createTextNode(label));
    return { wrapper, input };
  }

  function createPanel(table) {
    const root = element("section", "mlch-panel");
    const desk = deskOf(table);
    const heading = element("h2", "mlch-desk", desk === 0 ? "A 桌" : "B 桌");
    const button = element("button", "mlch-fill", "一键填入");
    button.type = "button";
    const overwrite = checkbox("覆盖已有选择", desk, "overwrite");
    const filter = checkbox("只显示有效卡片", desk, "filter");
    const filterBlock = element("div", "mlch-filter");
    const filterStatus = element("div", "mlch-status");
    filterBlock.append(filter.wrapper, filterStatus);
    const status = element("div", "mlch-status");
    const result = element("div", "mlch-result");
    const panel = {
      root, button, overwrite: overwrite.input, filter: filter.input, filterStatus, status, result
    };
    result.setAttribute("role", "status");
    button.addEventListener("click", () => fill(table, overwrite.input.checked, panel));
    root.append(heading, button, overwrite.wrapper, filterBlock, status, result);
    return panel;
  }

  function sourceStatus(data, editing) {
    if (!match && waiting) return "正在读取 M.LEAGUE 官网…";
    const parts = [];
    if (!data?.lineup?.length) parts.push("阵容读取失败");
    if (!match?.statsReady || data?.lineup?.length && !data.rankingReady) parts.push("个人积分读取失败");
    if (!editing && data?.lineup?.length) parts.push("ORICAL 当前未开放填写");
    return parts.join("。");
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
    for (const [candidate, panel] of panels) {
      const active = candidate === table && modalRoot;
      const hasLineup = officialTable(candidate)?.lineup?.length === 4;
      panel.filter.disabled = !hasLineup || Boolean(active && !modalReady);
      setText(panel.filterStatus, active && hasLineup && !modalReady ? "ORICAL 卡库仍在加载。" : "");
    }
    const filter = panels.get(table)?.filter;
    if (modalReady && modalRoot && filter?.checked && !filter.disabled) {
      const lineup = new Set(officialTable(table).lineup.map(player => nameKey(player.name)));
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
    for (const card of hiddenCards) if (!nextHidden.has(card)) card.removeAttribute("data-mlch-hidden");
    for (const card of nextHidden) card.setAttribute("data-mlch-hidden", "");
    hiddenCards = nextHidden;
  }

  function placeControls(node) {
    if (node.parentNode !== sidebar) sidebar.append(node);
  }

  function setText(element, value) {
    if (element.textContent !== value) element.textContent = value;
  }

  function disableHelper() {
    activeFill?.abort();
    activeFill = undefined;
    for (const panel of panels.values()) panel.root.remove();
    panels.clear();
    routeNotice?.remove();
    sidebar.remove();
    for (const card of hiddenCards) card.removeAttribute("data-mlch-hidden");
    hiddenCards.clear();
  }

  function refresh() {
    const predictionPage = route.test(location.pathname);
    if (!predictionPage) cancelGesture();
    else if (swapMode && !currentSwap()) endSwap();
    if (!wideLayout.matches || !predictionPage) {
      disableHelper();
      return;
    }
    const now = Date.now();
    if (!waiting && now - lastRequest >= 60000) {
      waiting = true;
      lastRequest = now;
      if (match && match.date !== japanDate.format(now)) match = null;
      if (requestMatchData) {
        Promise.resolve().then(requestMatchData).then(receiveMatch, () => receiveMatch(null));
      } else {
        document.dispatchEvent(new Event("mlch-request-match-data"));
      }
    }

    const view = predictionView();
    for (const [table, panel] of panels) {
      if (view.tables.includes(table) && table.vnode.el?.isConnected) continue;
      panel.root.remove();
      panels.delete(table);
    }
    for (const table of view.tables) {
      const anchor = table.vnode.el;
      if (!(anchor instanceof HTMLElement) || !anchor.isConnected) continue;
      const panel = panels.get(table) ?? createPanel(table);
      placeControls(panel.root);
      panels.set(table, panel);
      const data = officialTable(table);
      panel.button.disabled = Boolean(activeFill) || table.props.isReadonly || !data?.rankingReady;
      panel.overwrite.disabled = panel.button.disabled;
      setText(panel.status, sourceStatus(data, !table.props.isReadonly));
    }
    const message = document.querySelector(".e2e--mvp-prediction-message");
    if (!view.tables.length && message) {
      routeNotice ??= element("div", "mlch-panel mlch-status");
      placeControls(routeNotice);
      if (match?.tables?.some(table => table.lineup.length)) {
        setText(routeNotice, "等待 ORICAL 显示预测桌。");
      } else {
        setText(routeNotice, sourceStatus(null, false));
      }
    } else routeNotice?.remove();
    filterModal(view);
    if (!sidebar.firstElementChild) sidebar.remove();
    else if (!sidebar.isConnected) document.body.append(sidebar);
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
