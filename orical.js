(() => {
  const partnerId = 17;
  const kinds = ["mleague_1st", "mleague_2nd", "mleague_3rd", "mleague_4th"];
  const route = /^\/mvp\/mleague\/?$/;
  const japanDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit"
  });
  const nameKey = name => typeof name === "string"
    ? name.normalize("NFKC").replace(/\s/gu, "").replace(/�{/gu, "��")
    : "";
  const panels = new Map();
  const filterByDesk = [false, false];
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
      if (!Array.isArray(rows)) throw new Error("���ⷵ�ظ�ʽ�б�");
      if (!rows.length) return [...cards.values()];
      const previousSize = cards.size;
      for (const row of rows) {
        if (row?.card?.personId === personId && row.id) cards.set(row.id, row);
      }
      if (cards.size === previousSize) throw new Error("�޷�ȷ�Ͽ����ҳ�Ѷ���");
    }
    throw new Error("�޷�ȷ�Ͽ����ҳ�Ѷ���");
  }

  async function fill(table, overwrite, panel) {
    if (busy || table.props.isReadonly || !officialTable(table)?.rankingReady) return;
    const view = predictionView();
    if (view.modal) {
      panel.result.textContent = "���ȹر�ԭ���ⵯ����";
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
      panel.result.textContent = "ORICAL �������ڼ��أ���ҳ��ṹ�ѱ仯��";
      return;
    }

    busy = true;
    panel.result.textContent = "���ڶ�ȡ��λѡ�ֵĿ��ÿ���";
    refresh();
    try {
      const league = [...officialTable(table).lineup].sort((a, b) => b.pt - a.pt);
      const roster = classes.Person.store.queryAll(() => true);
      if (!Array.isArray(roster) || !roster.length) throw new Error("ORICAL ѡ���������ڼ���");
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
        throw new Error("Ԥ��ҳ״̬�ѱ仯��������");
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
        else messages.push(player.name + (player.unmapped ? "δƥ�䵽 ORICAL ѡ��" : "û�п��ÿ�"));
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
      panel.result.textContent = [replacements.size ? "������ " + replacements.size + " ��˳λ" : "δ���뿨��",
        ...messages].join("��") + "��";
    } catch (error) {
      panel.result.textContent = error instanceof Error ? error.message + "��" : "��ȡ ORICAL ����ʧ�ܡ�";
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

  function createPanel(table, anchor) {
    const root = element("section", "mlch-panel");
    const button = element("button", "mlch-fill", "������һ������");
    button.type = "button";
    const overwrite = checkbox("��������ѡ��");
    const status = element("div", "mlch-status");
    const result = element("div", "mlch-result");
    const panel = { root, button, overwrite: overwrite.input, status, result };
    result.setAttribute("role", "status");
    button.addEventListener("click", () => fill(table, overwrite.input.checked, panel));
    root.append(button, overwrite.wrapper, status, result);
    anchor.after(root);
    return panel;
  }

  function sourceStatus(data, editing) {
    if (!match && waiting) return "���ڶ�ȡ M.LEAGUE ������";
    const parts = [];
    if (!data?.lineup?.length) parts.push("���ݶ�ȡʧ��");
    if (!match?.statsReady || data?.lineup?.length && !data.rankingReady) parts.push("���˻��ֶ�ȡʧ��");
    if (!editing && data?.lineup?.length) parts.push("ORICAL ��ǰδ������д");
    return parts.join("��");
  }

  function filterModal(view) {
    const modal = view.modal;
    const info = modal?.props.informationCommon;
    const modalRoot = document.querySelector(".e2e--mvp-select-modal");
    const table = info && view.tables.find(item => item.props.gamble.id === info.gamble?.id);
    const nextHidden = new Set();
    if (table && modalRoot) {
      const desk = deskOf(table);
      const data = officialTable(table);
      let bar = modalRoot.querySelector(":scope > .mlch-filter");
      if (!bar) {
        bar = element("div", "mlch-filter");
        const option = checkbox("ֻ��ʾ����ѡ�ֵĿ��ÿ�");
        option.input.addEventListener("change", () => {
          filterByDesk[desk] = option.input.checked;
          queueRefresh();
        });
        bar.append(option.wrapper, element("div", "mlch-filter-status"));
        modalRoot.prepend(bar);
      }
      const option = bar.querySelector("input");
      const classes = classesOf(view.page);
      const lineup = new Set(data?.lineup?.map(player => nameKey(player.name)));
      const nativeEligibility = modal.setupState.isUnselectable;
      const canFilter = lineup.size === 4 && Boolean(classes?.Person?.store) &&
        typeof nativeEligibility === "function";
      option.disabled = !canFilter;
      option.checked = canFilter && filterByDesk[desk];
      const filterStatus = !data?.lineup?.length
        ? (waiting && !match ? "���ڶ�ȡ M.LEAGUE ������" : "���ݶ�ȡʧ��")
        : canFilter ? "" : "ORICAL �������ڼ��ء�";
      setText(bar.querySelector(".mlch-filter-status"), filterStatus);
      if (option.checked) {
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

  function setText(element, value) {
    if (element.textContent !== value) element.textContent = value;
  }

  function refresh() {
    if (!route.test(location.pathname)) {
      for (const panel of panels.values()) panel.root.remove();
      panels.clear();
      routeNotice?.remove();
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
      if (view.tables.includes(table) && panel.root.isConnected) continue;
      panel.root.remove();
      panels.delete(table);
    }
    for (const table of view.tables) {
      const anchor = table.vnode.el;
      if (!(anchor instanceof HTMLElement) || !anchor.isConnected) continue;
      const panel = panels.get(table) ?? createPanel(table, anchor);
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
        message.after(routeNotice);
      }
      if (match?.tables?.some(table => table.lineup.length)) {
        setText(routeNotice, "�ȴ� ORICAL ��ʾԤ������");
      } else {
        setText(routeNotice, sourceStatus(null, false));
      }
    } else routeNotice?.remove();
    filterModal(view);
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
  window.addEventListener("popstate", queueRefresh);
  document.addEventListener("visibilitychange", queueRefresh);
  setInterval(() => { if (!document.hidden) queueRefresh(); }, 15000);
  queueRefresh();
})();
