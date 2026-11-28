(() => {
  const partnerId = 17;
  const kinds = ["mleague_1st", "mleague_2nd", "mleague_3rd", "mleague_4th"];
  const route = /^\/mvp\/mleague\/?$/;
  const japanDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit"
  });
  const nameKey = name => typeof name === "string"
    ? name.normalize("NFKC").replace(/\s/gu, "").replace(/髙/gu, "高")
    : "";
  const panels = new Map();
  const filterByDesk = [false, false];
  const wideLayout = window.matchMedia("(min-width: 650px)");
  const sidebar = element("aside", "mlch-sidebar");
  sidebar.setAttribute("aria-label", "选卡助手");
  let hiddenCards = new Set();
  let match = null;
  let lastRequest = 0;
  let waiting = false;
  let scheduled = false;
  let busy = false;
  let routeNotice;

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

  async function ownedByPlayer(classes, screenName, seasonId, personId) {
    const cards = new Map();
    // The site's collection endpoint is paginated. An empty page marks the end.
    for (let page = 1; page <= 100; page += 1) {
      const rows = await classes.CardUser.request.getCardUsers({
        partnerId, screenName, personId, seasonId, cardType: "all", page, per: 50
      });
      if (!Array.isArray(rows)) throw new Error("卡库返回格式有变");
      if (!rows.length) return [...cards.values()];
      const previousSize = cards.size;
      for (const row of rows) {
        if (row?.card?.personId === personId && row.id) cards.set(row.id, row);
      }
      if (cards.size === previousSize) throw new Error("无法确认卡库分页已读完");
    }
    throw new Error("无法确认卡库分页已读完");
  }

  async function fill(table, overwrite, panel) {
    if (busy || table.props.isReadonly || !officialTable(table)?.rankingReady) return;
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
    if (!classes?.CardUser?.request.getCardUsers || !partnerUser?.screenName || !seasonId ||
      !ratios || typeof bonus !== "function" || positions.some(slot => !slot)) {
      panel.result.textContent = "ORICAL 卡库仍在加载，或页面结构已变化。";
      return;
    }

    busy = true;
    panel.result.textContent = "正在读取四位选手的可用卡…";
    refresh();
    try {
      const league = [...officialTable(table).lineup].sort((a, b) => b.pt - a.pt);
      const roster = classes.Person.store.queryAll(() => true);
      if (!Array.isArray(roster) || !roster.length) throw new Error("ORICAL 选手资料仍在加载");
      const reserved = new Set(positions.filter(slot => slot.cardUser && !overwrite)
        .map(slot => cardName(classes, slot.cardUser.card)));
      const ranked = league.filter(player => !reserved.has(nameKey(player.name)));
      const candidates = await Promise.all(ranked.map(async player => {
        const found = roster.filter(person => nameKey(person.name) === nameKey(player.name));
        if (found.length !== 1) return { ...player, cards: [], unmapped: true };
        const cards = await ownedByPlayer(classes, partnerUser.screenName, seasonId, found[0].id);
        return { ...player, cards };
      }));
      if (!route.test(location.pathname) || table.isUnmounted || table.props.isReadonly ||
        table.props.gamble.id !== gamble.id || table.props.value !== original || predictionView().modal ||
        !officialTable(table)?.rankingReady) {
        throw new Error("预测页状态已变化，请重试");
      }

      const initialIds = new Set([...table.props.initialSlots, ...positions].map(slot => slot.cardUser?.id));
      const replacements = new Map();
      const messages = [];
      for (const slot of positions) {
        if (!overwrite && slot.cardUser) continue;
        const player = candidates.shift();
        if (!player) break;
        const best = player.cards.filter(card => eligible(classes, card, slot.gambleTarget, seasonId, initialIds))
          .map(card => ({ card, rate: Number(bonus(gamble, card.card, ratios)) }))
          .filter(candidate => Number.isFinite(candidate.rate) && candidate.rate > 0)
          .sort((a, b) => b.rate - a.rate || a.card.card.id - b.card.card.id)[0];
        if (best) replacements.set(slot, best.card);
        else messages.push(player.name + (player.unmapped ? "未匹配到 ORICAL 选手" : "没有可用卡"));
      }
      const moved = new Set([...replacements.values()].map(userCard => userCard.card.personId));
      if (replacements.size) {
        const updated = original.map(slot => {
          if (replacements.has(slot)) return { ...slot, cardUser: replacements.get(slot), personId: undefined };
          if (overwrite && positions.includes(slot) && moved.has(slot.cardUser?.card?.personId)) {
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
      panel.result.textContent = error instanceof Error ? error.message + "。" : "读取 ORICAL 卡库失败。";
    } finally {
      busy = false;
      refresh();
    }
  }

  function element(tag, className, label) {
    const value = document.createElement(tag);
    value.className = className;
    value.textContent = label ?? "";
    return value;
  }

  function checkbox(label) {
    const wrapper = element("label", "mlch-check");
    const input = document.createElement("input");
    input.type = "checkbox";
    wrapper.append(input, document.createTextNode(label));
    return { wrapper, input };
  }

  function createPanel(table) {
    const root = element("section", "mlch-panel");
    const desk = deskOf(table);
    const heading = element("h2", "mlch-desk", desk === 0 ? "A 桌" : "B 桌");
    const button = element("button", "mlch-fill", "按积分一键填入");
    button.type = "button";
    const overwrite = checkbox("覆盖已有选择");
    const filter = checkbox("只显示参赛选手的可用卡");
    const filterSlot = element("div", "mlch-filter-slot");
    const filterBlock = element("div", "mlch-filter");
    const filterStatus = element("div", "mlch-status");
    filterBlock.append(filter.wrapper, filterStatus);
    filterSlot.append(filterBlock);
    const status = element("div", "mlch-status");
    const result = element("div", "mlch-result");
    const panel = {
      root, button, overwrite: overwrite.input, filter: filter.input, filterSlot, filterBlock, filterStatus, status, result
    };
    result.setAttribute("role", "status");
    button.addEventListener("click", () => fill(table, overwrite.input.checked, panel));
    filter.input.addEventListener("change", () => {
      filterByDesk[desk] = filter.input.checked;
      queueRefresh();
    });
    root.append(heading, button, overwrite.wrapper, filterSlot, status, result);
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
      const inline = active && !wideLayout.matches;
      const parent = inline ? modalRoot : panel.filterSlot;
      if (panel.filterBlock.parentNode !== parent) parent.prepend(panel.filterBlock);
      const hasLineup = officialTable(candidate)?.lineup?.length === 4;
      panel.filter.disabled = !hasLineup || Boolean(active && !modalReady);
      panel.filter.checked = hasLineup && filterByDesk[deskOf(candidate)];
      let message = "";
      if (inline && !hasLineup) message = waiting && !match ? "正在读取 M.LEAGUE 官网…" : "阵容读取失败";
      else if (active && hasLineup && !modalReady) message = "ORICAL 卡库仍在加载。";
      setText(panel.filterStatus, message);
    }
    if (modalReady && modalRoot && panels.get(table)?.filter.checked) {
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

  function removePanel(panel) {
    panel.filterBlock.remove();
    panel.root.remove();
  }

  function placeControls(node, anchor) {
    if (wideLayout.matches) {
      if (!sidebar.isConnected) document.body.append(sidebar);
      if (node.parentNode !== sidebar) sidebar.append(node);
    } else if (anchor.nextElementSibling !== node) {
      anchor.after(node);
    }
  }

  function setText(element, value) {
    if (element.textContent !== value) element.textContent = value;
  }

  function refresh() {
    if (!route.test(location.pathname)) {
      for (const panel of panels.values()) removePanel(panel);
      panels.clear();
      routeNotice?.remove();
      sidebar.remove();
      filterModal({ modal: null });
      return;
    }
    const now = Date.now();
    if (!waiting && now - lastRequest >= 60000) {
      waiting = true;
      lastRequest = now;
      if (match && match.date !== japanDate.format(now)) match = null;
      document.dispatchEvent(new Event("mlch-request-match-data"));
    }

    const view = predictionView();
    for (const [table, panel] of panels) {
      if (view.tables.includes(table) && table.vnode.el?.isConnected) continue;
      removePanel(panel);
      panels.delete(table);
    }
    for (const table of view.tables) {
      const anchor = table.vnode.el;
      if (!(anchor instanceof HTMLElement) || !anchor.isConnected) continue;
      const panel = panels.get(table) ?? createPanel(table);
      placeControls(panel.root, anchor);
      panels.set(table, panel);
      const data = officialTable(table);
      panel.button.disabled = busy || table.props.isReadonly || !data?.rankingReady;
      panel.overwrite.disabled = panel.button.disabled;
      setText(panel.status, sourceStatus(data, !table.props.isReadonly));
    }
    const message = document.querySelector(".e2e--mvp-prediction-message");
    if (!view.tables.length && message) {
      if (!routeNotice?.isConnected) {
        routeNotice = element("div", "mlch-panel mlch-status");
      }
      placeControls(routeNotice, message);
      if (match?.tables?.some(table => table.lineup.length)) {
        setText(routeNotice, "等待 ORICAL 显示预测桌。");
      } else {
        setText(routeNotice, sourceStatus(null, false));
      }
    } else routeNotice?.remove();
    filterModal(view);
    if (!sidebar.firstElementChild) sidebar.remove();
  }

  function queueRefresh() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      refresh();
    });
  }

  document.addEventListener("mlch-match-data", event => {
    try {
      match = JSON.parse(event.detail);
    } catch {
      match = null;
    }
    waiting = false;
    queueRefresh();
  });
  new MutationObserver(queueRefresh).observe(document.documentElement, { childList: true, subtree: true });
  wideLayout.addEventListener("change", queueRefresh);
  window.addEventListener("popstate", queueRefresh);
  document.addEventListener("visibilitychange", queueRefresh);
  setInterval(() => { if (!document.hidden) queueRefresh(); }, 15000);
  queueRefresh();
})();
