// ==UserScript==
// @name         市场伴侣
// @namespace    https://github.com/yangjd0607/milkywayidle_plugins/battle-loot-sale
// @version      20270103.0.10.41
// @author       NoTimeee
// @description  战利品智能出售、批量开箱与仓库出售、市场价格提示、库存房屋标签、任务满额时间、饮品库存预警及卷轴到期时间。
// @license      MIT
// @match        https://www.milkywayidlecn.com/game*
// @match        https://www.milkywayidle.com/game*
// @match        https://test.milkywayidle.com/game*
// @match        https://test.milkywayidlecn.com/game*
// @run-at       document-idle
// @grant        none
// @sandbox      raw
// @inject-into  page
// @noframes
// @downloadURL  https://raw.githubusercontent.com/yangjd0607/milkywayidle_plugins/master/outputs/MWI-Battle-Loot-Sale-Queue.user.js
// @updateURL    https://raw.githubusercontent.com/yangjd0607/milkywayidle_plugins/master/outputs/MWI-Battle-Loot-Sale-Queue.user.js
// ==/UserScript==

/*
 * Inventory selection, opening and batch-market workflow inspired by SHIIN's MIT-licensed
 * "[MWI]批量开箱、挂单、出售" v2.0.1. The integration below is rewritten
 * for this script, using native handlers on the existing connection.
 *
 * MIT License
 * Copyright (c) 2026 NoTimeee
 * Copyright (c) SHIIN (original batch-market reference)
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

((start) => {
  "use strict";
  // Mobile managers can share the DOM while isolating React and game globals.
  // Confirm execution in the page world through a DOM acknowledgement.
  const launcher = document.createElement("script");
  const launcherId = `mwi-loot-sale-launch-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  launcher.id = launcherId;
  const nonce = document.querySelector("script[nonce]")?.nonce;
  if (nonce) launcher.nonce = nonce;
  launcher.textContent = `;(${start.toString()})(${JSON.stringify(launcherId)});`;
  let started = false;
  try {
    (document.head || document.documentElement).appendChild(launcher);
    started = launcher.getAttribute("data-started") === "true";
  } catch (_) {
    // Keep managers that already execute in the page world working under CSP.
  } finally { launcher.remove(); }
  if (!started) start(null);
})(function start(launcherId) {
  "use strict";

  if (launcherId) document.getElementById(launcherId)?.setAttribute("data-started", "true");
  const VERSION = "20270103.0.10.41";
  const INSTANCE_ATTRIBUTE = "data-mwi-battle-loot-smart-sale";
  if (document.documentElement.hasAttribute(INSTANCE_ATTRIBUTE)) return;
  document.documentElement.setAttribute(INSTANCE_ATTRIBUTE, VERSION);
  const pageWindow = window.wrappedJSObject || window;
  const executionSource = launcherId ? "页面启动已确认" : "管理器执行，页面启动未确认";

  const ROOT_ID = "mwi-battle-loot-smart-sale";
  const STYLE_ID = `${ROOT_ID}-style`;
  const ADD_BUTTON_ID = `${ROOT_ID}-collect`;
  const MARKET_NAV_ID = `${ROOT_ID}-market-nav`;
  const BATCH_PANEL_ID = `${ROOT_ID}-batch-inline`;
  const TOGGLE_SIZE = 30;
  const INVENTORY_TOOLS_CLASS = "mwi-sale-inventory-tools";
  const INVENTORY_DIALOG_ID = `${ROOT_ID}-inventory-dialog`;
  const INVENTORY_NOTICE_ID = `${ROOT_ID}-inventory-notice`;
  const STORE_PREFIX = "mwi-battle-loot-sale-queue:v1:";
  const ITEM_CONTAINER_SELECTOR = '[class*="Item_itemContainer"]';
  const ITEM_SELECTOR = '[class*="Item_item__"]';
  const LEVEL_SELECTOR = '[class*="Item_enhancementLevel"]';
  const COUNT_SELECTOR = '[class*="Item_count"]';
  const NAME_SELECTOR = '[class*="Item_name"]';

  const state = {
    characterKey: "default",
    queue: [],
    defaultOrder: [],
    current: 0,
    busy: false,
    message: "",
    messageTimer: 0,
    expanded: false,
    position: { x: 0, y: 0 },
    suppressClickUntil: 0,
    pendingTrade: null,
    selectedKeys: new Set(),
    selectionSeen: new Set(),
    keepKeys: new Set(),
    settings: { ratioPercent: 80, autoCollect: true, marketHints: true, drinkWarningThreshold: 500 },
    lootScope: "",
    lootSeen: {},
    lootLogSeen: {},
    lootLogMigrated: false,
    deferredLoot: [],
    collectionError: "",
  };
  const batch = {
    phase: "idle", mode: "listing", rows: [], stopped: false,
    source: "queue",
    core: null, connection: null, characterKey: "", cancelRead: null,
    summary: "", createdAt: 0, clearRequested: false,
  };
  const inventoryTools = { selecting: false, selected: new Map(), host: null, currentKey: "", message: "", dialogOpen: false, notice: null, noticeTimer: 0 };
  const inventorySelectionPanels = new WeakSet();
  const inventoryTilePositions = new WeakMap();
  const openResultReceipts = [];
  const closedOpenResults = new WeakMap();
  let coreRoot = null;
  let corePath = null;
  let coreReadSource = "等待游戏状态";
  let lastItemSourceSearch = 0;
  let cachedInventorySource = null;
  let cachedInventoryCounts = null;
  let cachedInventoryAt = 0;
  let marketData = null;
  let marketHints = null;
  let drinkWarning = null;
  let scrollExpiry = null;
  let marketVisibilityObserver = null;
  let observedMarketContainers = [];
  let saleMarketSession = false;
  let saleMarketSessionStartedAt = 0;
  let saleMarketModalSeen = false;
  let collectionConnection = null;
  let collectionBindings = null;
  const LOOT_LOG_INTERVAL = 30000;
  const collection = { pending: null, nextReadAt: 0, lastReadAt: 0, lastRequestAt: 0, generation: 0 };
  let queueRenderTimer = 0;
  let initCache = null;
  let initCacheSource = null;
  let inventoryVisibility = "";

  function getInitData() {
    const raw = localStorage.getItem("initClientData");
    if (raw && raw === initCacheSource && initCache) return initCache;
    const data = pageWindow.localStorageUtil?.getInitClientData?.();
    if (data?.itemDetailMap) { initCache = data; initCacheSource = raw; }
    return data;
  }

  function isCombatAction(action) {
    const detail = getInitData()?.actionDetailMap?.[action?.actionHrid];
    return detail?.function === "/action_functions/combat";
  }

  const text = (node) => String(node?.innerText || node?.textContent || "")
    .replace(/\s+/g, " ")
    .trim();

  const visible = (node) => {
    if (!node || !(node instanceof Element)) return false;
    const style = getComputedStyle(node);
    return style.display !== "none" && style.visibility !== "hidden" && node.getClientRects().length > 0;
  };

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const waitBetweenBatchItems = () => sleep(2000 + 1 + Math.floor(Math.random() * 300));

  function getCharacterKey() {
    try {
      return new URL(location.href).searchParams.get("characterId")
        || String(findTradeCore()?.state?.character?.id || "default");
    } catch (_) {
      return "default";
    }
  }

  function storageKey() {
    return STORE_PREFIX + state.characterKey;
  }

  function itemKey(item) {
    return `${item.itemHrid}:${Number(item.enhancementLevel) || 0}`;
  }

  function syncDefaultOrder() {
    const keys = new Set(state.queue.map(itemKey));
    state.defaultOrder = [
      ...state.defaultOrder.filter((key) => keys.has(key)),
      ...state.queue.map(itemKey).filter((key) => !state.defaultOrder.includes(key)),
    ];
    state.selectedKeys = new Set([...state.selectedKeys].filter((key) => keys.has(key)));
    state.selectionSeen = new Set([...state.selectionSeen].filter((key) => keys.has(key)));
  }

  function syncDefaultQueueSelection(inventory) {
    if (state.busy) return false;
    const core = findTradeCore();
    if (!core || String(core.state?.character?.id) !== state.characterKey) return false;
    let changed = false;
    for (const item of state.queue) {
      const key = itemKey(item);
      if (!hasVisibleStock(item, inventory)) { state.selectionSeen.delete(key); continue; }
      if (state.selectionSeen.has(key) || tradeItemProblem(core, item)) continue;
      state.selectionSeen.add(key);
      if (!state.selectedKeys.has(key)) { state.selectedKeys.add(key); changed = true; }
    }
    return changed;
  }

  function selectedQueueItems() {
    const inventory = getInventoryCounts();
    return state.queue.filter((item) => hasVisibleStock(item, inventory)
      && state.selectedKeys.has(itemKey(item)) && !state.keepKeys.has(itemKey(item)));
  }

  function syncListingAction() {
    const count = selectedQueueItems().length;
    const blocked = (state.busy && (batch.source !== "queue" || batch.phase !== "preview")) || !!state.pendingTrade || !!collection.pending;
    for (const button of document.querySelectorAll(`#${ROOT_ID} [data-action="list"], #${ROOT_ID} [data-batch="list"]`)) {
      button.disabled = !count || blocked;
      const label = `上架（${count}）`;
      if (button.textContent !== label) button.textContent = label;
    }
  }

  function startListing() {
    if (state.busy && batch.source !== "queue") return;
    if ((state.busy && batch.phase !== "preview") || state.pendingTrade || collection.pending) return;
    if (!selectedQueueItems().length) { setMessage("请先勾选要上架的物品。", 3000); return; }
    if (batch.phase !== "idle") closeBatch();
    prepareBatch();
  }

  function canSelectQueueItem(item) {
    if (!hasVisibleStock(item, getInventoryCounts())) return false;
    if (!state.busy) return true;
    if (batch.source !== "queue") return false;
    return batch.phase === "preview" && batch.rows.some((row) => itemKey(row) === itemKey(item) && row.status === "ready");
  }

  function setQueueItemSelected(item, selected) {
    if (!item || !canSelectQueueItem(item) || state.keepKeys.has(itemKey(item))) return;
    const key = itemKey(item);
    state.selectionSeen.add(key);
    if (selected) state.selectedKeys.add(key); else state.selectedKeys.delete(key);
    if (batch.phase === "preview") {
      const row = batch.rows.find((candidate) => itemKey(candidate) === key && candidate.status === "ready");
      if (row) row.selected = selected;
    }
  }

  function changeQueueSelection(action) {
    if (state.busy && batch.source !== "queue") return;
    if (state.busy && batch.phase !== "preview") return;
    const items = batch.phase === "preview" ? batch.rows.filter((row) => row.status === "ready") : state.queue;
    for (const item of items) {
      setQueueItemSelected(item, action === "all" || (action === "invert" && !state.selectedKeys.has(itemKey(item))));
    }
    render();
  }

  function selectQueueTile(index) {
    const item = state.queue[index];
    if (!item || !canSelectQueueItem(item)) return;
    setQueueItemSelected(item, !state.selectedKeys.has(itemKey(item)));
    state.current = index;
    saveState();
    render();
    document.getElementById(ROOT_ID)?.querySelector(`[data-action="select"][data-index="${index}"]`)?.focus({ preventScroll: true });
  }

  function loadState() {
    state.characterKey = getCharacterKey();
    state.queue = [];
    state.selectedKeys = new Set();
    state.selectionSeen = new Set();
    state.keepKeys = new Set();
    state.settings = { ratioPercent: 80, autoCollect: true, marketHints: true, drinkWarningThreshold: 500 };
    state.lootScope = "";
    state.lootSeen = {};
    state.lootLogSeen = {};
    state.lootLogMigrated = false;
    state.deferredLoot = [];
    state.collectionError = "";
    state.pendingTrade = null;
    state.position = { x: Math.max(8, window.innerWidth - 64), y: Math.max(8, window.innerHeight - 170) };
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey()) || "null");
      state.queue = Array.isArray(saved?.queue) ? saved.queue.filter((item) => item?.itemHrid) : [];
      state.defaultOrder = Array.isArray(saved?.defaultOrder) ? saved.defaultOrder.filter(Boolean) : [];
      syncDefaultOrder();
      state.pendingTrade = saved?.pendingTrade?.itemHrid ? saved.pendingTrade : null;
      state.keepKeys = new Set(Array.isArray(saved?.keepKeys) ? saved.keepKeys : []);
      const ratio = Number(saved?.settings?.ratioPercent);
      if (Number.isFinite(ratio) && ratio >= 0) state.settings.ratioPercent = ratio;
      state.settings.autoCollect = saved?.settings?.autoCollect !== false;
      state.settings.marketHints = saved?.settings?.marketHints !== false;
      const drinkThreshold = saved?.settings?.drinkWarningThreshold;
      if (Number.isSafeInteger(drinkThreshold) && drinkThreshold >= 0) state.settings.drinkWarningThreshold = drinkThreshold;
      state.lootScope = typeof saved?.lootScope === "string" ? saved.lootScope : "";
      state.lootSeen = saved?.lootSeen && typeof saved.lootSeen === "object" ? saved.lootSeen : {};
      state.lootLogSeen = saved?.lootLogSeen && typeof saved.lootLogSeen === "object" ? saved.lootLogSeen : {};
      state.lootLogMigrated = saved?.lootLogMigrated === true;
      state.deferredLoot = Array.isArray(saved?.deferredLoot) ? saved.deferredLoot : [];
      state.current = Math.min(
        Math.max(0, Number(saved?.current) || 0),
        Math.max(0, state.queue.length - 1),
      );
      if (Number.isFinite(saved?.position?.x) && Number.isFinite(saved?.position?.y)) {
        state.position = saved.position;
      }
    } catch (_) {
      state.queue = [];
      state.defaultOrder = [];
      state.current = 0;
    }
    // Character-local historical quotes are for ordering/estimation only.
    // Every actual listing still requests a fresh book and requires confirmation.
    try {
      const cached = JSON.parse(localStorage.getItem(`${storageKey()}:valuations`) || "null");
      marketData = cached && typeof cached === "object" && !Array.isArray(cached) ? cached : null;
    } catch (_) { marketData = null; }
    marketHints?.refresh();
    drinkWarning?.refresh();
  }

  function saveState() {
    localStorage.setItem(storageKey(), JSON.stringify({
      queue: state.queue,
      defaultOrder: state.defaultOrder,
      current: state.current,
      position: state.position,
      pendingTrade: state.pendingTrade,
      keepKeys: [...state.keepKeys],
      settings: state.settings,
      lootScope: state.lootScope,
      lootSeen: state.lootSeen,
      lootLogSeen: state.lootLogSeen,
      lootLogMigrated: state.lootLogMigrated,
      deferredLoot: state.deferredLoot,
    }));
  }

  function getShoppingApi() {
    return pageWindow.MWITools?.shopping || null;
  }

  function normalizeHrid(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    if (raw.startsWith("/items/")) return raw;
    const api = getShoppingApi();
    if (typeof api?.normalizeItemId === "function") {
      const id = String(api.normalizeItemId(raw) || "").trim();
      if (id) return id.startsWith("/items/") ? id : `/items/${id}`;
    }
    return `/items/${raw.replace(/^\/+/, "")}`;
  }

  function parseCompactNumber(value) {
    const raw = String(value || "").replace(/,/g, "").trim();
    if (!raw) return 0;
    const match = raw.match(/^([0-9]+(?:\.[0-9]+)?)\s*([KMBT\u4e07\u4ebf])?$/i);
    if (!match) return Number(raw) || 0;
    const multiplier = {
      k: 1e3,
      m: 1e6,
      b: 1e9,
      t: 1e12,
      "\u4e07": 1e4,
      "\u4ebf": 1e8,
    }[String(match[2] || "").toLowerCase()] || 1;
    return Math.max(0, Math.ceil(Number(match[1]) * multiplier));
  }

  function findReactFiber(node) {
    node = node?.wrappedJSObject || node;
    if (!node) return null;
    const key = Object.getOwnPropertyNames(node).find((name) =>
      name.startsWith("__reactFiber") ||
      name.startsWith("__reactInternalInstance"));
    return key ? node[key] : null;
  }

  function nativeInventoryPanels() {
    // The native filter and items sections exist even with an empty inventory.
    // Profit tabs copy Inventory CSS classes but do not have this filter bar.
    // DOM recognition must not depend on access to React's private properties.
    return [...document.querySelectorAll('[class*="Inventory_inventory__"]')]
      .filter((panel) => {
        const children = [...panel.children];
        const filter = children.find((child) => child.matches('[class*="Inventory_itemFilter__"]'));
        return !!filter?.querySelector('[class*="Inventory_itemFilterContainer__"] [class*="Inventory_filterInput__"]')
          && children.some((child) => child.matches('[class*="Inventory_items__"]'));
      });
  }

  function liveItemSource() {
    return findTradeCore()?.state?.characterItemMap || null;
  }

  function inventoryCountsFromCards() {
    const root = nativeInventoryPanels().map((panel) => panel.querySelector('[class*="Inventory_items"]')).find(Boolean);
    if (!root) return null;
    const counts = new Map();
    counts.complete = false;
    counts.approximateKeys = new Set();
    for (const card of root.querySelectorAll(ITEM_CONTAINER_SELECTOR)) {
      const hrid = itemHridFromIcon(card);
      if (!hrid) continue;
      const level = Number.parseInt((card.querySelector(LEVEL_SELECTOR)?.textContent || "").replace(/\D/g, ""), 10) || 0;
      let exact = null;
      for (let fiber = findReactFiber(card), depth = 0; fiber && depth < 20; depth += 1, fiber = fiber.return) {
        const props = fiber.memoizedProps;
        if (props?.itemHrid === hrid && props.count != null && Number.isFinite(Number(props.count))) {
          exact = Math.max(0, Number(props.count));
          break;
        }
      }
      const raw = (card.querySelector(COUNT_SELECTOR)?.textContent || "").trim();
      const count = exact ?? (raw ? parseCompactNumber(raw) : 1);
      const key = itemKey({ itemHrid: hrid, enhancementLevel: level });
      // Favorites can duplicate the same item on the All tab.
      if (!counts.has(key) || count > counts.get(key)) {
        counts.set(key, count);
        if (exact == null && /[KMBT\u4e07\u4ebf]/i.test(raw)) counts.approximateKeys.add(key);
        else counts.approximateKeys.delete(key);
      }
    }
    return counts.size ? counts : null;
  }

  function getInventoryCounts() {
    const source = liveItemSource();
    if (source === cachedInventorySource && Date.now() - cachedInventoryAt < 1000) {
      return cachedInventoryCounts;
    }
    if (!source) {
      const fallback = inventoryCountsFromCards();
      cachedInventorySource = null;
      cachedInventoryCounts = fallback;
      cachedInventoryAt = Date.now();
      return fallback;
    }
    const counts = new Map();
    counts.complete = true;
    counts.approximateKeys = new Set();
    const values = Array.isArray(source) ? source
      : typeof source.values === "function" ? source.values() : Object.values(source);
    for (const item of values) {
      if (!item?.itemHrid || item.itemLocationHrid !== "/item_locations/inventory") continue;
      const count = Math.max(0, Number(item.count) || 0);
      const key = itemKey(item);
      counts.set(key, (counts.get(key) || 0) + count);
    }
    cachedInventorySource = source;
    cachedInventoryCounts = counts;
    cachedInventoryAt = Date.now();
    return counts;
  }

  function inventoryQuantity(item, counts) {
    if (!counts) return null;
    const key = itemKey(item);
    return counts.has(key) ? counts.get(key) : counts.complete ? 0 : null;
  }

  function hasVisibleStock(item, inventory) {
    if (!item) return false;
    const count = inventoryQuantity(item, inventory);
    return Number.isFinite(count) && count > 0;
  }

  function visibleQueueEntries(inventory = getInventoryCounts()) {
    return state.queue.map((item, index) => ({ item, index }))
      .filter(({ item }) => hasVisibleStock(item, inventory));
  }

  function inventoryVisibilityKey(inventory) {
    return JSON.stringify([visibleQueueEntries(inventory).map(({ item }) => itemKey(item)),
      batch.phase === "idle" ? [] : batch.rows.filter((row) => hasVisibleStock(row, inventory)).map(itemKey)]);
  }

  function clearHiddenSelections(inventory) {
    for (const item of state.queue) {
      if (!hasVisibleStock(item, inventory)) state.selectedKeys.delete(itemKey(item));
    }
    for (const row of batch.rows) {
      if (!hasVisibleStock(row, inventory)) row.selected = false;
    }
  }

  function inventoryText(item, counts) {
    const quantity = inventoryQuantity(item, counts);
    if (quantity == null) return "—";
    return `${counts.approximateKeys?.has(itemKey(item)) ? "≈" : ""}${quantity.toLocaleString("zh-CN")}`;
  }

  function inventoryShortText(item, counts) {
    const quantity = inventoryQuantity(item, counts);
    if (quantity == null) return "—";
    const prefix = counts.approximateKeys?.has(itemKey(item)) ? "≈" : "";
    if (quantity >= 1e6) return `${prefix}${(quantity / 1e6).toFixed(1)}M`;
    if (quantity >= 1e4) return `${prefix}${(quantity / 1e4).toFixed(1)}万`;
    return `${prefix}${quantity}`;
  }

  // Batch trading uses the game's already-connected socket and normal handlers.
  // Read requests are cancellable; a submitted trade must finish or remain
  // durably marked as uncertain. There is deliberately no submission retry.
  function findTradeCore() {
    const usable = (host) => typeof host?.handlePostMarketOrder === "function"
      && typeof host?.handleGetMarketItemOrderBooks === "function"
      && host.state && Object.prototype.hasOwnProperty.call(host.state, "characterItemMap");
    const node = document.getElementById("root");
    const host = node?.wrappedJSObject || node;
    const legacy = host?._reactRootContainer;
    let root = legacy?._internalRoot || legacy;
    if (!root?.current && host) {
      const key = Object.getOwnPropertyNames(host).find((name) => name.startsWith("__reactContainer$"));
      const container = key ? host[key] : null;
      root = container?.stateNode?.current ? container.stateNode : container;
    }
    if (!root?.current) {
      // Derive the current root from an attached node; never reuse its old props.
      for (const target of [node, document.querySelector('[class*="GamePage_gamePage"]')]) {
        let fiber = findReactFiber(target);
        for (let depth = 0; fiber && depth < 250; depth += 1, fiber = fiber.return) {
          if (fiber.stateNode?.current) { root = fiber.stateNode; break; }
        }
        if (root?.current) break;
      }
    }
    if (root !== coreRoot) { coreRoot = root; corePath = null; lastItemSourceSearch = 0; }
    if (!root?.current) { coreReadSource = "未读取到页面游戏状态"; return null; }
    // Cache only a route. React swaps current trees and may replace GamePage.
    if (corePath !== null) {
      let fiber = root.current;
      for (const index of corePath) {
        fiber = fiber?.child;
        for (let i = 0; fiber && i < index; i += 1) fiber = fiber.sibling;
      }
      if (usable(fiber?.stateNode)) { coreReadSource = "常驻游戏当前状态"; return fiber.stateNode; }
      corePath = null;
      lastItemSourceSearch = 0;
    }
    if (Date.now() - lastItemSourceSearch < 1000) return null;
    lastItemSourceSearch = Date.now();
    const queue = [{ fiber: root.current, path: [] }];
    for (let i = 0; i < queue.length && i < 5000; i += 1) {
      const { fiber, path } = queue[i];
      if (usable(fiber.stateNode)) {
        corePath = path;
        coreReadSource = "常驻游戏当前状态";
        return fiber.stateNode;
      }
      let index = 0;
      for (let child = fiber.child; child && queue.length < 5000; child = child.sibling) {
        queue.push({ fiber: child, path: [...path, index++] });
      }
    }
    coreReadSource = "等待常驻游戏组件";
    return null;
  }

  function assertGameSession(core = batch.core, connection = batch.connection) {
    if (!core || core !== findTradeCore() || !connection || connection.readyState !== 1
      || core.state?.gameConn !== connection || core.state.isLoading
      || core.state.isConnecting || core.state.isFullDisconnected) {
      throw new Error("游戏连接未就绪或已变化，请刷新后重新预览。");
    }
    if (getCharacterKey() !== batch.characterKey
      || String(core.state.character?.id) !== batch.characterKey) {
      throw new Error("角色已切换，批量操作已停止。");
    }
  }

  function assertTradeSession(core = batch.core, connection = batch.connection) {
    assertGameSession(core, connection);
    if (!core.state.characterSetting?.hasAcceptedTradingRules) {
      throw new Error("请先在游戏市场中阅读并接受交易规则。");
    }
  }

  function exactTradeStock(core, item) {
    const source = core.state?.characterItemMap;
    if (!source || typeof source !== "object") return null;
    const values = typeof source.values === "function" ? [...source.values()] : Object.values(source);
    let total = 0;
    for (const owned of values) {
      if (owned?.itemLocationHrid !== "/item_locations/inventory" || itemKey(owned) !== itemKey(item)) continue;
      const count = Number(owned.count);
      if (!Number.isSafeInteger(count) || count < 0) return null;
      total += count;
    }
    return Number.isSafeInteger(total) ? total : null;
  }

  function tradeItemProblem(core, item) {
    if (Number(item.enhancementLevel || 0) !== 0) return "仅处理普通（+0）物品";
    const init = getInitData();
    const details = core.state?.itemDetailDict || init?.itemDetailMap;
    if (!details?.[item.itemHrid]?.isTradable || item.itemHrid === "/items/coin") return "不可交易或物品资料未读取";
    const lockProblem = itemLockProblem(core, item);
    if (lockProblem) return lockProblem;
    const mode = init?.gameModeDetailMap?.[core.state?.character?.gameMode];
    if (!mode) return "无法确认角色市场限制";
    if (mode.marketRestricted && item.itemHrid !== "/items/bag_of_10_cowbells") return "当前角色模式禁止交易该物品";
    if (item.itemHrid === "/items/bag_of_10_cowbells") {
      if (!core.state.userInfo) return "无法确认牛铃交易限制";
      const expires = core.state.userInfo.cowbellMarketRestrictionExpireTime;
      if (expires && !Number.isFinite(new Date(expires).getTime())) return "牛铃交易限制资料无法识别";
      if (expires && new Date(expires).getTime() > Date.now()) return "牛铃交易仍处于限制期";
    }
    return "";
  }

  function itemLockProblem(core, item) {
    if (state.keepKeys.has(itemKey(item))) return "已锁定，请先手动解锁";
    const level = Number(item.enhancementLevel || 0);
    if (!Number.isSafeInteger(level) || level < 0 || level > 20) return "强化等级无效";
    const marks = core.state?.characterItemMarkDict;
    if (!marks || typeof marks !== "object") return "无法确认物品锁定状态";
    const ranges = marks[item.itemHrid]?.lock || [];
    if (!Array.isArray(ranges)) return "物品锁定资料格式未知";
    if (ranges.some((range) => !Number.isSafeInteger(Number(range.min))
      || !Number.isSafeInteger(Number(range.max)) || Number(range.min) > Number(range.max))) return "物品锁定范围无法识别";
    if (ranges.some((range) => level >= Number(range.min) && level <= Number(range.max))) return "物品已锁定";
    return "";
  }

  function freeListingSlots(core) {
    const cap = Number(core?.state?.characterInfo?.marketListingCap);
    const map = core?.state?.myMarketListingMap;
    if (!Number.isSafeInteger(cap) || cap < 0 || !map || !Number.isSafeInteger(map.size)) return null;
    return Math.max(0, cap - map.size);
  }

  function tradeLimits() {
    const limits = getInitData()?.marketplaceLimits || {};
    const positive = (value, fallback) => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : fallback;
    return {
      maxQuantity: positive(limits.maxQuantity, 1e10),
      maxPrice: positive(limits.maxPrice, 1e12),
      maxNotional: positive(limits.maxNotional, 9e15),
    };
  }

  // Shared price math for batch sales and the integrated read-only market UI.
  // Batch operations remain ordinary-item sales; market hints also support buys
  // and enhanced-item ticks without invoking game transaction handlers.
  const NORMAL_PRICE_TIERS = [
    [1200, 4], [1500, 5], [1800, 6], [2400, 8], [3000, 10],
    [3600, 12], [4800, 16], [6000, 20], [7500, 25], [9000, 30], [12000, 40],
  ];

  function normalBinGap(price) {
    if (price < 400) return 1;
    if (price < 800) return 2;
    let scale = 1;
    while (price >= 12000 * scale) scale *= 10;
    return NORMAL_PRICE_TIERS.find(([ceiling]) => price < ceiling * scale)[1] * scale;
  }

  function marketBinGap(price, level = 0) {
    if (!(level > 0)) return normalBinGap(price);
    if (price < 100) return 1;
    if (price < 200) return 2;
    if (price < 400) return 5;
    return normalBinGap(price) * 5;
  }

  function marketBinPrice(price, level = 0, up = false) {
    const value = Math.max(2, Math.min(1e12, Math.floor(price)));
    const gap = marketBinGap(value, level);
    return (up ? Math.ceil(value / gap) : Math.floor(value / gap)) * gap;
  }

  function marketPriceBounds(min, max) {
    min = Number(min);
    max = Number(max);
    return Number.isSafeInteger(min) && min >= 2 && Number.isSafeInteger(max) && max >= min ? { min, max } : null;
  }

  function suggestedMarketPrice(basePrice, level, isSell, bounds) {
    const stepPrice = marketBinPrice(basePrice + (isSell ? -1 : 1), level, !isSell);
    if (!bounds) return { price: stepPrice, stepPrice, noLegalTier: false };
    const lower = marketBinPrice(bounds.min, level, true);
    const upper = marketBinPrice(bounds.max, level);
    return { price: lower <= upper ? Math.min(upper, Math.max(lower, stepPrice)) : null,
      stepPrice, noLegalTier: lower > upper };
  }

  function firstPriceGroup(orders, isSell) {
    if (!Array.isArray(orders)) throw new Error(isSell ? "卖单数据未确认" : "买单数据未确认");
    if (!orders.length) return { price: null, quantity: 0, depthLimited: false };
    const rows = orders.map((offer) => {
      const price = Number(offer.workingPrice || offer.price);
      const quantity = Number(offer.quantity);
      if (!Number.isSafeInteger(price) || price < 2 || !Number.isSafeInteger(quantity) || quantity <= 0) {
        throw new Error("订单簿存在无法确认的价格或数量");
      }
      return { price, quantity, listingId: offer.listingId };
    });
    const price = rows.reduce((best, row) => isSell ? Math.min(best, row.price) : Math.max(best, row.price), rows[0].price);
    const group = rows.filter((row) => row.price === price);
    const quantity = group.reduce((sum, row) => sum + row.quantity, 0);
    if (!Number.isSafeInteger(quantity)) throw new Error("价格档总数量超出准确计算范围");
    // Sum the currently displayed same-price orders, including a full-depth book.
    return { price, quantity, rows: group, depthLimited: orders.length >= 20, orderCount: orders.length };
  }

  function quoteTrade(item, books, quantity) {
    if (books?.itemHrid !== item.itemHrid) throw new Error("市场行情与物品不匹配");
    if (Number(item.enhancementLevel || 0) !== 0) throw new Error("仅处理普通（+0）物品");
    if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new Error("数量无效");
    const bounds = marketPriceBounds(books.priceBandMins?.[0], books.priceBandMaxs?.[0]);
    const min = bounds?.min ?? null, max = bounds?.max ?? null;
    const book = books.orderBooks?.[0];
    const ask = firstPriceGroup(book?.asks, true);
    const bid = firstPriceGroup(book?.bids, false);
    if (ask.price == null) throw new Error("没有卖一参考，请手动定价");
    const advice = suggestedMarketPrice(ask.price, 0, true, bounds);
    if (advice.noLegalTier) throw new Error("成交区间内没有合法价格档位");
    const { stepPrice, price: optimalPrice } = advice;
    let price = optimalPrice;
    let decision = "optimal";
    let decisionReason = price === ask.price ? "左一同价排队" : "最优价挂单，优于卖一";
    if (bid.price != null && price < bid.price) throw new Error("最优价低于右一，暂不自动处理交叉盘口");
    if (bid.price != null && price === bid.price) {
      if (bounds && (bid.price < min || bid.price > max)) throw new Error("右一在成交区间外，不能确认成交方式");
      const ratioHit = ask.quantity / bid.quantity >= state.settings.ratioPercent / 100;
      if (ratioHit) {
        decision = "bid";
        decisionReason = `当前显示左一数量达到右一的 ${state.settings.ratioPercent}%，按右一出售，余量原价挂单`;
      } else {
        price = ask.price;
        decision = "queue";
        decisionReason = "排队比例未达到，原左一同价排队";
        if (price <= bid.price) throw new Error("原左一无法避开直接成交，请手动处理");
      }
      decisionReason += `；按当前显示同价档数量判断：左一 ${ask.quantity.toLocaleString("zh-CN")}，右一 ${bid.quantity.toLocaleString("zh-CN")}，比例阈值 ${state.settings.ratioPercent}%`;
    } else if (bid.price == null) decisionReason += "；当前确认无买单";
    const depthSides = [ask.depthLimited ? `卖盘已显示 ${ask.orderCount} 笔` : "", bid.depthLimited ? `买盘已显示 ${bid.orderCount} 笔` : ""].filter(Boolean);
    if (depthSides.length) decisionReason += `；提醒：${depthSides.join("、")}，可能还有未显示订单；比例按当前显示同价档数量计算`;
    if (bounds && (price < min || price > max)) throw new Error("最终价格在成交区间外，请手动处理");
    if (!bounds) decisionReason += "；无有效成交区间，按盘口档位定价";
    const rate = taxRate(item);
    const estimatedNet = Math.floor(price * (1 - rate)) * quantity;
    const limits = tradeLimits();
    if (quantity > limits.maxQuantity || price > limits.maxPrice || quantity > Math.floor(limits.maxNotional / price)) {
      throw new Error("数量、单价或挂单总额超出游戏限制");
    }
    if (!Number.isSafeInteger(estimatedNet)) throw new Error("税后估值超出准确计算范围");
    return { price, estimatedNet, minimumNet: estimatedNet, min, max, stepPrice, optimalPrice,
      askPrice: ask.price, bidPrice: bid.price, askQuantity: ask.quantity, bidQuantity: bid.quantity,
      decision, decisionReason,
      estimatedFilled: decision === "bid" ? Math.min(quantity, bid.quantity) : 0 };
  }

  function readableServerError(core, data) {
    const variables = messageVariables(data);
    try { return core.props?.t?.(data.message, variables) || data.message || "服务器返回错误"; }
    catch (_) { return data.message || "服务器返回错误"; }
  }

  function messageVariables(data) {
    const result = {};
    for (const [index, variable] of (data.variables || []).entries()) result[variable.name || index] = variable.data;
    return result;
  }

  function notificationMatches(data, row) {
    const vars = messageVariables(data);
    if (vars.itemHrid !== row.itemHrid || Number(vars.count) !== row.quantity) return false;
    const rawLevel = vars.enhancementLevel ?? vars.enhancement ?? "";
    const match = String(rawLevel).match(/\d+/);
    return (match ? Number(match[0]) : 0) === Number(row.enhancementLevel || 0);
  }

  function requestTradeBook(core, connection, item, timeoutMs = 8000) {
    assertTradeSession(core, connection);
    return new Promise((resolve, reject) => {
      let timer;
      const cancel = (error = new Error("操作已停止")) => finish(error);
      const finish = (error, result) => {
        clearTimeout(timer);
        connection.removeEventListener("message", onMessage);
        connection.removeEventListener("close", onClose);
        connection.removeEventListener("error", onClose);
        if (batch.cancelRead === cancel) batch.cancelRead = null;
        if (error) reject(error); else resolve(result);
      };
      const onClose = () => finish(new Error("读取行情时游戏连接断开"));
      const onMessage = (event) => {
        let data;
        try { data = JSON.parse(event.data); } catch (_) { return; }
        if (data.type === "market_item_order_books_updated" && data.marketItemOrderBooks?.itemHrid === item.itemHrid) {
          finish(null, data.marketItemOrderBooks);
        } else if (data.type === "error") finish(new Error(readableServerError(core, data)));
      };
      connection.addEventListener("message", onMessage);
      connection.addEventListener("close", onClose);
      connection.addEventListener("error", onClose);
      batch.cancelRead = cancel;
      timer = setTimeout(() => finish(new Error("读取市场行情超时")), timeoutMs);
      try { core.handleGetMarketItemOrderBooks(item.itemHrid); } catch (error) { finish(error); }
    });
  }

  function submitTradeRow(core, connection, row, mode, timeoutMs = 15000) {
    assertTradeSession(core, connection);
    // Persist before the irreversible call. If storage fails, do not submit.
    if (state.pendingTrade) throw new Error("有一笔未核对的操作，禁止再次提交");
    state.pendingTrade = {
      itemHrid: row.itemHrid, enhancementLevel: row.enhancementLevel, name: row.name,
      quantity: row.quantity, price: row.price, mode, submittedAt: Date.now(),
      source: batch.source,
    };
    try { saveState(); } catch (error) { state.pendingTrade = null; throw new Error("无法保存交易保护记录，未提交操作"); }
    const knownIds = new Set([...(core.state.myMarketListingMap?.keys?.() || [])].map(String));
    return new Promise((resolve) => {
      let finished = false;
      let ownCall = false;
      let sent = false;
      let timer;
      const originalSend = connection.send;
      const finish = (status, reason = "", coins = null) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        connection.removeEventListener("message", onMessage);
        connection.removeEventListener("close", onClose);
        connection.removeEventListener("error", onClose);
        if (connection.send === observedSend) connection.send = originalSend;
        resolve({ status, reason, coins });
      };
      // Forward every packet unchanged. Only detect another script's concurrent
      // order, which makes acknowledgements ambiguous; never suppress it.
      const observedSend = function (packet) {
        let conflict = false;
        try {
          const data = JSON.parse(packet);
          if (!finished && data.type === "post_market_order") {
            const order = data.postMarketOrderData;
            const matches = ownCall && !sent && order?.isSell === true && order.itemHrid === row.itemHrid
              && Number(order.enhancementLevel) === Number(row.enhancementLevel || 0)
              && Number(order.quantity) === row.quantity && Number(order.price) === row.price
              && order.isInstantOrder === (mode === "instant");
            if (matches) sent = true; else conflict = true;
          }
        } catch (_) { /* The game may send other non-JSON packets. */ }
        if (conflict) finish("uncertain", "检测到其他并发交易，请核对游戏记录；未自动重试");
        return originalSend.apply(this, arguments);
      };
      const onClose = () => finish("uncertain", "提交后连接断开，请核对游戏记录；未自动重试");
      const onMessage = (event) => {
        if (!sent || finished) return;
        let data;
        try { data = JSON.parse(event.data); } catch (_) { return; }
        if (data.type === "error") {
          const vars = messageVariables(data);
          if (vars.itemHrid && vars.itemHrid !== row.itemHrid) return;
          finish("uncertain", `服务器提示：${readableServerError(core, data)}。请先核对该项`);
        } else if (data.type === "info"
          && data.message === "infoNotification.sellOrderCompleted" && notificationMatches(data, row)) {
          const coins = Number(messageVariables(data).coins);
          finish("success", "已确认出售", Number.isSafeInteger(coins) && coins >= 0 ? coins : null);
        } else if (mode === "listing" && data.type === "market_listings_updated") {
          const confirmed = (data.endMarketListings || []).find((listing) => listing.id != null
            && !knownIds.has(String(listing.id)) && listing.isSell === true && listing.itemHrid === row.itemHrid
            && Number(listing.enhancementLevel || 0) === Number(row.enhancementLevel || 0)
            && Number(listing.orderQuantity) === row.quantity && Number(listing.price) === row.price);
          if (confirmed) {
            const filled = Number(confirmed.filledQuantity);
            const active = confirmed.status === "/market_listing_status/active";
            const full = confirmed.status === "/market_listing_status/filled";
            if (!Number.isSafeInteger(filled) || filled < 0 || filled > row.quantity || (!active && !full)
              || (full && filled !== row.quantity)) {
              finish("uncertain", "收到新卖单，但成交状态无法确认，请核对游戏记录");
            } else finish("success", filled === row.quantity ? "已确认全部成交"
              : filled > 0 ? `已成交 ${filled.toLocaleString("zh-CN")}，余量 ${(row.quantity - filled).toLocaleString("zh-CN")} 挂单`
                : "已确认挂单，等待成交");
          }
        }
      };
      connection.addEventListener("message", onMessage);
      connection.addEventListener("close", onClose);
      connection.addEventListener("error", onClose);
      timer = setTimeout(() => finish("uncertain", "提交结果超时未知，请核对我的挂单/成交记录；未自动重试"), timeoutMs);
      try {
        connection.send = observedSend;
        ownCall = true;
        core.handlePostMarketOrder(true, row.itemHrid, 0, row.quantity, row.price, false);
        ownCall = false;
        if (!sent) finish("uncertain", "未能确认请求发送路径，请核对游戏记录后再操作");
      } catch (error) {
        ownCall = false;
        finish("uncertain", `提交调用异常：${error.message}。请核对游戏记录`);
      }
    });
  }

  function completeTradeRow(row) {
    const selectedKey = getCurrent() ? itemKey(getCurrent()) : "";
    state.queue = state.queue.filter((item) => itemKey(item) !== itemKey(row));
    syncDefaultOrder();
    state.current = Math.max(0, state.queue.findIndex((item) => itemKey(item) === selectedKey));
    const pending = state.pendingTrade;
    state.pendingTrade = null;
    try { saveState(); } catch (error) { state.pendingTrade = pending; throw new Error("操作已成功，但本地记录保存失败，已停止后续交易"); }
    inventoryTools.selected.delete(itemKey(row));
  }

  async function prepareBatch(mode = "listing", inventoryItems = null) {
    if (state.busy || state.pendingTrade || mode !== "listing") return;
    if (collection.pending) { setMessage("正在获取累计战利品，请稍候。", 3000); return; }
    const inventory = getInventoryCounts();
    clearHiddenSelections(inventory);
    const items = inventoryItems || selectedQueueItems();
    if (!items.length) { setMessage("请先勾选要上架的物品。", 3000); return; }
    const core = findTradeCore();
    Object.assign(batch, { phase: "preparing", mode, source: inventoryItems ? "inventory" : "queue", rows: items.map((item) => ({
      ...item, quantity: 0, selected: true, status: "waiting", reason: "等待读取",
    })), stopped: false, core, connection: core?.state?.gameConn,
    characterKey: state.characterKey, summary: "正在逐项读取真实库存与市场订单簿，不会提交交易。", createdAt: Date.now() });
    state.busy = true;
    if (batch.source === "queue") {
      state.expanded = true;
      state.current = Math.max(0, state.queue.findIndex((item) => itemKey(item) === itemKey(items[0])));
    }
    render();
    try {
      assertTradeSession();
      if (mode === "listing" && freeListingSlots(core) == null) throw new Error("无法读取剩余挂单槽位，请先打开游戏市场");
      for (const row of batch.rows) {
        if (batch.stopped) break;
        assertTradeSession();
        try {
          row.stock = exactTradeStock(core, row);
          row.quantity = row.stock ?? 0;
          row.reason = tradeItemProblem(core, row);
          if (row.reason) throw new Error(row.reason);
          if (row.stock == null) throw new Error("无法读取准确库存，不使用缩写估算数量");
          if (!row.quantity) throw new Error("当前库存为零");
          row.status = "reading";
          row.reason = "正在读取订单簿";
          renderBatchPanel();
          const books = await requestTradeBook(core, batch.connection, row);
          assertTradeSession();
          if (batch.stopped) break;
          row.books = books;
          Object.assign(row, quoteTrade(row, books, row.quantity, mode));
          rememberMarketQuote(row, row);
          const vendor = Number((core.state.itemDetailDict || getItemDetailMap())?.[row.itemHrid]?.sellPrice) || 0;
          if (row.price < vendor) throw new Error("参考价格低于商店最低售价");
          row.status = "ready";
          row.selected = batch.source === "inventory" ? inventoryTools.selected.has(itemKey(row)) : state.selectedKeys.has(itemKey(row));
          row.reason = row.decisionReason;
        } catch (error) {
          row.status = "skipped";
          row.selected = false;
          row.reason = error.message;
          if (batch.source === "queue") state.selectedKeys.delete(itemKey(row));
        }
        renderBatchPanel();
        if (!batch.stopped) await sleep(150);
      }
      batch.phase = batch.stopped ? "done" : "preview";
      batch.summary = batch.stopped ? "读取已停止，未提交任何交易。"
        : `核对物品、本次数量和单价；默认全部准确库存，确认前不会提交。${batch.source === "inventory" ? "仓库物品不加入战利品队列。" : "成功的项目将从待售队列移除。"}`;
      const unavailable = batch.rows.filter((row) => row.status === "skipped");
      if (!batch.stopped && unavailable.length) {
        batch.summary = `${batch.rows.filter((row) => row.status === "ready").length} 项可上架，${unavailable.length} 项已跳过。${batch.rows.length === 1 ? `${unavailable[0].name}：${unavailable[0].reason}。` : "点击图标查看具体原因。"}`;
      }
    } catch (error) {
      batch.phase = "done";
      batch.summary = error.message;
    }
    if (batch.phase === "done") state.busy = false;
    if (batch.clearRequested) { finishClearQueue(); return; }
    if (batch.source === "inventory" && batch.phase === "done") {
      const message = batch.summary;
      Object.assign(batch, { phase: "idle", source: "queue", mode: "listing", rows: [], stopped: false, summary: "" });
      setInventoryMessage(message);
    }
    render();
  }

  async function executeBatch() {
    if (batch.mode === "open") { await executeOpenBatch(); return; }
    if (batch.phase !== "preview" || batch.stopped || state.pendingTrade) return;
    const inventory = getInventoryCounts();
    clearHiddenSelections(inventory);
    const rows = batch.rows.filter((row) => row.selected && row.status === "ready" && hasVisibleStock(row, inventory));
    if (!rows.length) return;
    if (rows.some((row) => row.quantityError)) { batch.summary = "请先修正本次出售数量"; renderBatchPanel(); return; }
    try {
      assertTradeSession();
      if (batch.mode === "listing" && (freeListingSlots(batch.core) ?? -1) < rows.length) {
        throw new Error("挂单槽位不足，请减少勾选数量；不会自动领取或取消已有挂单。");
      }
    } catch (error) { batch.summary = error.message; renderBatchPanel(); return; }
    if (batch.source === "inventory") for (const row of rows) row.executing = true;
    batch.phase = "running";
    batch.summary = "正在执行；请勿同时手动交易或运行其他自动交易脚本。停止只会阻止后续项，不会撤销已提交项。";
    render();
    try {
      for (let index = 0; index < rows.length && !batch.stopped; index += 1) {
        const row = rows[index];
        try {
          if (!hasVisibleStock(row, getInventoryCounts())) throw new Error("当前库存为零或数量未确认，未提交");
          assertTradeSession();
          const problem = tradeItemProblem(batch.core, row);
          if (problem) throw new Error(problem);
          const stock = exactTradeStock(batch.core, row);
          if (stock == null || stock < row.quantity) throw new Error("库存已减少，重新预览后再处理");
          if (batch.mode === "listing" && !(freeListingSlots(batch.core) > 0)) throw new Error("没有剩余挂单槽位");
          row.status = "reading";
          row.reason = "提交前再次核对行情";
          renderBatchPanel();
          const books = await requestTradeBook(batch.core, batch.connection, row);
          assertTradeSession();
          if (batch.stopped) { row.status = "ready"; row.reason = "已停止，未提交"; break; }
          const quote = quoteTrade(row, books, row.quantity, batch.mode);
          rememberMarketQuote(row, quote);
          if (quote.price !== row.price || quote.decision !== row.decision) {
            throw new Error("最终价格或出售策略已变化，未提交，请刷新报价后重新确认");
          }
          // No await between this last inventory/lock/session check and submission.
          assertTradeSession();
          const lastProblem = tradeItemProblem(batch.core, row);
          if (lastProblem) throw new Error(lastProblem);
          const lastStock = exactTradeStock(batch.core, row);
          if (lastStock == null || lastStock < row.quantity) throw new Error("库存已减少，未提交");
          row.status = "submitting";
          row.reason = "已提交，等待确认";
          renderBatchPanel();
          const result = await submitTradeRow(batch.core, batch.connection, row, "listing");
          row.status = result.status;
          row.reason = result.reason;
          row.actualCoins = result.coins;
          if (result.status !== "success") { batch.stopped = true; break; }
          completeTradeRow(row);
          render();
        } catch (error) {
          if (row.status !== "success") row.status = state.pendingTrade ? "uncertain" : "skipped";
          row.reason = error.message;
          if (state.pendingTrade) { batch.stopped = true; break; }
          try { assertTradeSession(); } catch (_) { batch.stopped = true; break; }
        }
        renderBatchPanel();
        if (!batch.stopped && index < rows.length - 1) await waitBetweenBatchItems();
      }
    } finally {
      if (batch.source === "inventory") {
        finishInventoryOperation("出售仓库", rows);
      } else {
        batch.phase = "done";
        state.busy = false;
        const successes = rows.filter((row) => row.status === "success").length;
        const skipped = rows.filter((row) => row.status === "skipped").length;
        batch.summary = `${batch.mode === "listing" ? "批量挂单" : "批量出售"}${batch.stopped ? "已停止" : "结束"}：成功 ${successes} 项，跳过 ${skipped} 项。${state.pendingTrade ? "有一项结果待核对，已禁止继续提交；请检查我的挂单/成交记录。" : "未处理的项目仍保留在待售队列。"}`;
        try { flushDeferredLoot(); } catch (error) { state.collectionError = `新掉落保存失败：${error.message}`; }
        render();
      }
    }
  }

  function stopBatch() {
    if (!["preparing", "preview", "running"].includes(batch.phase)) return;
    batch.stopped = true;
    batch.cancelRead?.();
    if (batch.phase === "preview") { closeBatch(); return; }
    batch.summary = batch.phase === "running" ? "停止已请求；等待当前已提交项的结果，再停止后续项。" : "正在停止读取，不会提交交易。";
    renderBatchPanel();
  }

  function closeBatch() {
    if (["preparing", "running"].includes(batch.phase)) { stopBatch(); return; }
    batch.phase = "idle";
    batch.rows = [];
    batch.source = "queue";
    batch.mode = "listing";
    state.busy = false;
    flushDeferredLoot();
    render();
  }

  function acknowledgePendingTrade() {
    if (state.busy || !state.pendingTrade) return;
    const pending = state.pendingTrade;
    const description = pending.mode === "open" ? `请先核对背包数量、钥匙消耗和原生开箱结果：\n${pending.name} × ${pending.quantity}\n操作：开箱` : `请先核对游戏“我的挂单”和成交记录：\n${pending.name} × ${pending.quantity}，单价 ${pending.price}\n操作：卖单挂单`;
    if (!window.confirm(`${description}\n\n已人工核对？确认将解除保护并移除该项的选择，避免重复提交。不会撤销任何游戏操作。`)) return;
    try { completeTradeRow(pending); setMessage("已解除保护并移除该项；如需再次处理，请核对剩余库存后重新添加。", 6000); }
    catch (error) { setMessage(error.message, 6000); }
  }

  function ownedInventoryItem(core, item) {
    const source = core?.state?.characterItemMap;
    const hash = `${core?.state?.character?.id}::/item_locations/inventory::${item.itemHrid}::${Number(item.enhancementLevel || 0)}`;
    const direct = typeof source?.get === "function" ? source.get(hash) : null;
    if (direct?.itemLocationHrid === "/item_locations/inventory" && itemKey(direct) === itemKey(item)) return direct;
    const values = source?.values ? [...source.values()] : Object.values(source || {});
    return values.find((owned) => owned.itemLocationHrid === "/item_locations/inventory" && itemKey(owned) === itemKey(item)) || null;
  }

  function openItemProblem(core, item) {
    if (Number(item.enhancementLevel || 0) !== 0) return "仅处理普通（+0）箱子";
    const detail = (core?.state?.itemDetailDict || getItemDetailMap())?.[item.itemHrid];
    if (detail?.isOpenable !== true) return "该物品不是可开启的箱子";
    const problem = itemLockProblem(core, item);
    if (problem) return problem;
    if (detail.openKeyItemHrid) {
      const keyProblem = itemLockProblem(core, { itemHrid: detail.openKeyItemHrid, enhancementLevel: 0 });
      if (keyProblem) return `所需钥匙：${keyProblem}`;
    }
    if (typeof core.handleOpenLoot !== "function") return "原生开箱入口尚未就绪";
    return "";
  }

  function openQuantityReason(row) {
    return row.keyHrid ? `消耗钥匙 ${row.quantity.toLocaleString("zh-CN")} 把${row.quantity < row.stock ? `；剩余 ${(row.stock - row.quantity).toLocaleString("zh-CN")} 个箱子保留` : ""}` : "无需钥匙；只开箱，不自动出售产出";
  }

  function prepareOpenBatch(items) {
    if (state.busy || state.pendingTrade || !items.length) return;
    const core = findTradeCore();
    Object.assign(batch, { source: "inventory", phase: "preview", mode: "open", stopped: false,
      rows: [], core, connection: core?.state?.gameConn, characterKey: state.characterKey,
      summary: "核对箱子、本次数量与钥匙消耗；确认前不会开箱。", createdAt: Date.now() });
    state.busy = true;
    const reservedKeys = new Map();
    try {
      assertGameSession();
      for (const item of items) {
        const row = { ...item, selected: true, status: "ready", quantity: 0, stock: exactTradeStock(core, item) };
        batch.rows.push(row);
        try {
          const problem = openItemProblem(core, row);
          if (problem) throw new Error(problem);
          if (!(row.stock > 0)) throw new Error("没有可确认的正库存");
          row.quantity = row.stock;
          row.keyHrid = (core.state.itemDetailDict || getItemDetailMap())[row.itemHrid].openKeyItemHrid || "";
          if (row.keyHrid) {
            const available = exactTradeStock(core, { itemHrid: row.keyHrid, enhancementLevel: 0 });
            if (available == null) throw new Error("无法读取准确钥匙数量");
            row.quantity = Math.min(row.stock, Math.max(0, available - (reservedKeys.get(row.keyHrid) || 0)));
            if (!row.quantity) throw new Error("钥匙不足，已优先分配给前面的箱子");
            reservedKeys.set(row.keyHrid, (reservedKeys.get(row.keyHrid) || 0) + row.quantity);
          }
          row.reason = openQuantityReason(row);
          row.maxQuantity = row.quantity;
        } catch (error) { row.status = "skipped"; row.selected = false; row.reason = error.message; }
      }
    } catch (error) {
      state.busy = false;
      Object.assign(batch, { phase: "idle", source: "queue", mode: "listing", rows: [], summary: "" });
      render();
      setInventoryMessage(error.message);
      return;
    }
    render();
  }

  function submitOpenRow(core, connection, row) {
    assertGameSession(core, connection);
    if (state.pendingTrade) throw new Error("有一项操作待核对，禁止再次提交");
    const owned = ownedInventoryItem(core, row);
    const expectedHash = `${batch.characterKey}::/item_locations/inventory::${row.itemHrid}::0`;
    if (owned?.hash !== expectedHash) throw new Error("未读取到当前角色准确的库存物品标识，未开箱");
    const stock = exactTradeStock(core, row);
    const keyStock = row.keyHrid ? exactTradeStock(core, { itemHrid: row.keyHrid, enhancementLevel: 0 }) : null;
    const previousNativeResult = core.state.openedLootOverrideData;
    if (stock == null || stock < row.quantity || (row.keyHrid && (keyStock == null || keyStock < row.quantity))) throw new Error("箱子或钥匙库存已减少，未开箱");
    state.pendingTrade = { itemHrid: row.itemHrid, enhancementLevel: 0, name: row.name, quantity: row.quantity,
      mode: "open", source: "inventory", submittedAt: Date.now() };
    try { saveState(); } catch (_) { state.pendingTrade = null; throw new Error("无法保存开箱保护记录，未执行"); }
    return new Promise((resolve) => {
      let finished = false, sent = false, ownCall = false, acknowledged = false, openedResult = null;
      let timeout, poll;
      const originalSend = connection.send;
      const finish = (status, reason) => {
        if (finished) return;
        finished = true;
        clearTimeout(timeout);
        clearInterval(poll);
        connection.removeEventListener("message", onMessage);
        connection.removeEventListener("close", onClose);
        connection.removeEventListener("error", onClose);
        if (connection.send === observedSend) connection.send = originalSend;
        resolve({ status, reason, gainedItems: status === "success" ? openedResult?.gainedItems || [] : [],
          grantedBuffs: status === "success" ? openedResult?.grantedBuffs || [] : [] });
      };
      const verifyInventory = () => {
        if (!acknowledged || finished) return;
        try { assertGameSession(core, connection); } catch (error) { finish("uncertain", error.message); return; }
        const remaining = exactTradeStock(core, row);
        const keys = row.keyHrid ? exactTradeStock(core, { itemHrid: row.keyHrid, enhancementLevel: 0 }) : 0;
        if (remaining != null && remaining <= stock - row.quantity
          && (!row.keyHrid || (keys != null && keys <= keyStock - row.quantity))) finish("success", `已确认开启 ${row.quantity.toLocaleString("zh-CN")} 个`);
      };
      const observedSend = function (packet) {
        try {
          const data = JSON.parse(packet);
          if (["open_loot", "post_market_order"].includes(data.type)) {
            const own = ownCall && !sent && data.type === "open_loot"
              && data.openLootData?.itemHash === expectedHash && Number(data.openLootData.count) === row.quantity;
            if (own) sent = true;
            else finish("uncertain", "检测到其他并发开箱或交易，请核对库存；未自动重试");
          }
        } catch (_) { /* Forward every packet unchanged. */ }
        return originalSend.apply(this, arguments);
      };
      const onClose = () => finish("uncertain", "开箱后连接中断，请核对箱子、钥匙及原生结果；未自动重试");
      const onMessage = (event) => {
        if (!sent || finished) return;
        let data;
        try { data = JSON.parse(event.data); } catch (_) { return; }
        if (data.type === "error") finish("uncertain", `服务器提示：${readableServerError(core, data)}；请先核对库存`);
        if (data.type !== "loot_opened") return;
        const opened = data.openedItem;
        if (opened?.itemHrid !== row.itemHrid || Number(opened.enhancementLevel || 0) !== 0 || Number(opened.count) !== row.quantity
          || (opened.hash && opened.hash !== expectedHash)) {
          finish("uncertain", "开箱回报与本次请求不一致，请核对原生结果"); return;
        }
        openedResult = data;
        openResultReceipts.push({ itemHrid: row.itemHrid, quantity: row.quantity, characterKey: batch.characterKey,
          previous: previousNativeResult, nativeData: null, expiresAt: Date.now() + 5000 });
        requestAnimationFrame(dismissOwnedOpenResults);
        acknowledged = true;
        verifyInventory();
      };
      connection.addEventListener("message", onMessage);
      connection.addEventListener("close", onClose);
      connection.addEventListener("error", onClose);
      timeout = setTimeout(() => finish("uncertain", "开箱回报或库存更新未确认，已停止；请核对后再解除保护"), 15000);
      poll = setInterval(verifyInventory, 100);
      try {
        connection.send = observedSend;
        ownCall = true;
        core.handleOpenLoot(expectedHash, row.quantity);
        ownCall = false;
        if (!sent) finish("uncertain", "无法确认开箱请求的发送路径，请核对库存");
      } catch (error) { ownCall = false; finish("uncertain", `开箱调用异常：${error.message}，请核对库存`); }
    });
  }

  async function executeOpenBatch() {
    if (batch.phase !== "preview" || batch.stopped || state.pendingTrade) return;
    const rows = batch.rows.filter((row) => row.selected && row.status === "ready");
    if (!rows.length) return;
    for (const row of rows) row.executing = true;
    batch.phase = "running";
    batch.summary = "正在逐项开箱；请勿同时手动开箱、出售或使用其他批量脚本。";
    render();
    try {
      for (const [index, row] of rows.entries()) {
        if (batch.stopped) break;
        try {
          assertGameSession();
          const problem = openItemProblem(batch.core, row);
          if (problem) throw new Error(problem);
          row.status = "submitting";
          row.reason = "等待原生开箱回报和库存更新";
          renderBatchPanel();
          const result = await submitOpenRow(batch.core, batch.connection, row);
          row.status = result.status;
          row.reason = result.reason;
          if (result.status !== "success") { batch.stopped = true; break; }
          completeTradeRow(row);
        } catch (error) {
          row.status = state.pendingTrade ? "uncertain" : "skipped";
          row.reason = error.message;
          if (state.pendingTrade) { batch.stopped = true; break; }
          try { assertGameSession(); } catch (_) { batch.stopped = true; break; }
        }
        renderBatchPanel();
        if (!batch.stopped && index < rows.length - 1) await waitBetweenBatchItems();
      }
    } finally {
      finishInventoryOperation("开箱", rows);
    }
  }

  function dismissOwnedOpenResults() {
    const now = Date.now();
    for (let i = openResultReceipts.length - 1; i >= 0; i -= 1) {
      if (openResultReceipts[i].expiresAt < now || openResultReceipts[i].characterKey !== state.characterKey) openResultReceipts.splice(i, 1);
    }
    if (!openResultReceipts.length) return;
    const core = findTradeCore();
    if (String(core?.state?.character?.id) !== state.characterKey) return;
    const nativeData = core.state.openedLootOverrideData;
    if (!nativeData) return;
    const opened = nativeData.openedItem;
    const receipt = openResultReceipts.find((entry) => entry.nativeData === nativeData
      || (!entry.nativeData && nativeData !== entry.previous && opened?.itemHrid === entry.itemHrid
        && Number(opened.enhancementLevel || 0) === 0 && Number(opened.count) === entry.quantity));
    if (!receipt) return;
    receipt.nativeData = nativeData;
    for (const panel of nativeInventoryPanels()) {
      try {
        for (let fiber = findReactFiber(panel), depth = 0; fiber && depth < 64; fiber = fiber.return, depth += 1) {
          const host = fiber.stateNode;
          if (typeof host?.closeOpenedLootModal !== "function" || host.state?.openedLootOverrideData !== nativeData) continue;
          if (closedOpenResults.get(host) !== nativeData) {
            // Use the native display-close handler only for this exact receipt.
            // Manual openings and all game/socket handlers remain untouched.
            host.closeOpenedLootModal();
            closedOpenResults.set(host, nativeData);
          }
          break;
        }
      } catch (_) { /* Closing a result view must never affect operation acknowledgement. */ }
    }
  }

  function finishInventoryOperation(label, rows) {
    const success = rows.filter((row) => row.status === "success").length;
    const failed = rows.filter((row) => row.status === "skipped").length;
    const uncertain = rows.filter((row) => row.status === "uncertain").length;
    const untouched = rows.length - success - failed - uncertain;
    const stopped = batch.stopped;
    state.busy = false;
    inventoryTools.selecting = false;
    inventoryTools.selected.clear();
    inventoryTools.dialogOpen = false;
    inventoryTools.message = "";
    Object.assign(batch, { phase: "idle", source: "queue", mode: "listing", rows: [], summary: "", stopped: false });
    const result = [`成功 ${success} 项`, `失败 ${failed} 项`, uncertain ? `待核对 ${uncertain} 项` : "", untouched ? `未执行 ${untouched} 项` : ""].filter(Boolean).join("，");
    showInventoryNotice(`${label === "开箱" ? "开箱" : "出售挂牌"}${stopped ? "已停止" : "完成"}`, result, { warning: !!(failed || uncertain || untouched), pending: !!state.pendingTrade });
    try { flushDeferredLoot(); } catch (error) { state.collectionError = error.message; }
    render();
  }

  function rememberMarketQuote(item, quote) {
    if (!marketData) marketData = {};
    if (!marketData[item.itemHrid]) marketData[item.itemHrid] = {};
    marketData[item.itemHrid][String(item.enhancementLevel || 0)] = { b: quote.bidPrice, a: quote.askPrice };
    try { localStorage.setItem(`${storageKey()}:valuations`, JSON.stringify(marketData)); }
    catch (_) { /* An optional estimate cache must not affect trade acknowledgement. */ }
  }

  function bestBidLabel(item) {
    if (!marketData?.[item.itemHrid]?.[String(item.enhancementLevel || 0)]) return "未查价";
    const price = bestBid(item);
    return price == null ? "无买单" : formatCoins(price);
  }

  function bestBid(item) {
    const record = marketData?.[item.itemHrid]?.[String(item.enhancementLevel || 0)];
    const price = Number(record?.b);
    return Number.isFinite(price) && price > 0 ? price : null;
  }

  function taxRate(item) {
    return item.itemHrid === "/items/bag_of_10_cowbells" ? 0.18 : 0.04;
  }

  function netUnitPrice(item) {
    const price = bestBid(item);
    return price == null ? null : Math.floor(price * (1 - taxRate(item)));
  }

  function queueValuation(inventory = getInventoryCounts()) {
    if (!marketData) return null;
    let dropTotal = 0;
    let stockTotal = 0;
    let priced = 0;
    let unknownStock = 0;
    let approximateStock = 0;
    const items = state.queue.filter((item) => hasVisibleStock(item, inventory));
    for (const item of items) {
      const net = netUnitPrice(item);
      if (net == null) continue;
      dropTotal += net * Math.max(0, Number(item.count) || 0);
      const owned = inventoryQuantity(item, inventory);
      if (owned == null) unknownStock += 1;
      else {
        stockTotal += net * owned;
        if (inventory?.approximateKeys?.has(itemKey(item))) approximateStock += 1;
      }
      priced += 1;
    }
    return {
      dropTotal,
      stockTotal,
      priced,
      unpriced: items.length - priced,
      unknownStock,
      approximateStock,
    };
  }

  function formatCoins(value) {
    if (!Number.isFinite(value)) return "—";
    const scale = value >= 1e9 ? [1e9, "B"] : value >= 1e6 ? [1e6, "M"] : value >= 1e3 ? [1e3, "K"] : [1, ""];
    return `${new Intl.NumberFormat("en", { maximumFractionDigits: 2 }).format(value / scale[0])}${scale[1]}`;
  }

  // The game does not put itemHrid in a data-* attribute. It is available on
  // the React props of the rendered Item component, so read only that value.
  function readItemProps(node) {
    let fiber = findReactFiber(node);
    const seen = new Set();
    let itemHrid = "";
    let enhancementLevel = 0;
    let tradable = null;
    let count = null;

    for (let depth = 0; fiber && depth < 64 && !seen.has(fiber); depth += 1) {
      seen.add(fiber);
      const props = fiber.memoizedProps || fiber.pendingProps || {};
      if (!itemHrid && typeof props.itemHrid === "string") itemHrid = normalizeHrid(props.itemHrid);
      if (count == null && typeof props.itemHrid === "string" && itemHrid
        && normalizeHrid(props.itemHrid) === itemHrid && props.count != null
        && Number.isSafeInteger(Number(props.count)) && Number(props.count) >= 0) count = Number(props.count);
      if (props.enhancementLevel != null && Number.isFinite(Number(props.enhancementLevel))) {
        enhancementLevel = Number(props.enhancementLevel) || 0;
      }
      if (Object.prototype.hasOwnProperty.call(props, "goToMarketplaceHandler")) {
        tradable = typeof props.goToMarketplaceHandler === "function";
      }
      fiber = fiber.return;
    }
    return { itemHrid, enhancementLevel, tradable, count };
  }

  function itemHridFromIcon(container) {
    for (const use of container.querySelectorAll("svg use")) {
      const href = use.getAttribute("href") || use.getAttribute("xlink:href") || "";
      const [sprite, fragment] = href.split("#");
      if (sprite.includes("items_sprite") && /^[a-z0-9_]+$/i.test(fragment || "")) {
        return `/items/${fragment}`;
      }
    }
    return "";
  }

  function safeItemIconHref(href, itemHrid) {
    const fragment = String(itemHrid || "").split("/").pop();
    if (!/^[a-z0-9_]+$/i.test(fragment || "")) return "";
    try {
      const sprite = String(href || "").split("#")[0];
      const url = new URL(sprite, location.href);
      if (url.origin !== location.origin || !/\/items_sprite(?:\.[^/]+)?\.svg$/i.test(url.pathname)) return "";
      return `${url.href}#${fragment}`;
    } catch (_) {
      return "";
    }
  }

  function iconHrefFor(item, container = null) {
    const local = container?.querySelector('svg use[href*="items_sprite"]')?.getAttribute("href");
    const sprite = local || item.iconHref || document.querySelector('svg use[href*="items_sprite"]')?.getAttribute("href");
    return safeItemIconHref(sprite, item.itemHrid);
  }

  function getItemDetailMap() {
    try {
      const map = getInitData()?.itemDetailMap;
      return map && typeof map === "object" ? map : null;
    } catch (error) {
      console.warn("[市场伴侣] 读取游戏物品资料失败", error);
      return null;
    }
  }

  function findBattleLootRoot() {
    const battle = [...document.querySelectorAll('[class*="BattlePanel_lootedItems"]')].find(visible);
    if (battle) return battle;
    const lootLog = [...document.querySelectorAll('[class*="LootLogPanel_itemDrops"]')].find(visible);
    if (lootLog) return lootLog;

    const candidates = [
      ...document.querySelectorAll('[role="dialog"], [class*="modal"], [class*="panel"]'),
    ].filter(visible);
    return candidates.find((candidate) => {
      const label = text(candidate).slice(0, 600);
      return /\u6218\u6597\u6389\u843d|\u6218\u6597\u6218\u5229\u54c1|looted|loot/i.test(label) && candidate.querySelector(ITEM_CONTAINER_SELECTOR);
    }) || null;
  }

  function readBattleLootItems() {
    const root = findBattleLootRoot();
    if (!root) return { root: null, items: [] };
    const itemDetails = getItemDetailMap();
    if (!itemDetails) return { root, items: [], missingDetails: true };
    const items = [];
    let untradable = 0;
    let unresolved = 0;
    for (const container of [...root.querySelectorAll(ITEM_CONTAINER_SELECTOR)]) {
      const itemNode = container.querySelector(ITEM_SELECTOR) || container;
      const props = readItemProps(itemNode);
      const itemHrid = itemHridFromIcon(container) || props.itemHrid;
      if (!itemHrid || !itemDetails[itemHrid]) {
        unresolved += 1;
        continue;
      }
      if (itemHrid === "/items/coin" || itemDetails[itemHrid].isTradable !== true) {
        untradable += 1;
        continue;
      }
      const nameNode = container.querySelector(NAME_SELECTOR);
      const iconName = container.querySelector('svg[role="img"][aria-label]')?.getAttribute("aria-label");
      const countNode = [...container.querySelectorAll(COUNT_SELECTOR)].find(visible);
      const levelNode = container.querySelector(LEVEL_SELECTOR);
      const name = text(nameNode) || iconName || getShoppingApi()?.resolveItemName?.(itemHrid) || itemDetails[itemHrid].name || itemHrid;
      const rawCount = countNode ? text(countNode) : "";
      const count = props.itemHrid === itemHrid && props.count != null ? props.count
        : countNode ? parseCompactNumber(rawCount) : 1;
      const countIsExact = (props.itemHrid === itemHrid && props.count != null)
        || (!/[KMBT\u4e07\u4ebf]/i.test(rawCount) && Number.isSafeInteger(count));
      const levelText = text(levelNode).replace("+", "");
      const enhancementLevel = levelText ? Number(levelText) || props.enhancementLevel || 0 : props.enhancementLevel || 0;
      if (count <= 0) continue;
      items.push({ itemHrid, enhancementLevel, count, countIsExact, name, iconHref: iconHrefFor({ itemHrid }, container) });
    }
    const unique = new Map();
    for (const item of items) unique.set(itemKey(item), item);
    return { root, items: [...unique.values()], untradable, unresolved };
  }

  function readLootItems() {
    return readBattleLootItems();
  }

  function setMessage(message, timeout = 3200) {
    state.message = message;
    render();
    clearTimeout(state.messageTimer);
    if (timeout > 0) {
      state.messageTimer = setTimeout(() => {
        state.message = "";
        render();
      }, timeout);
    }
  }

  function getCurrent() {
    const inventory = getInventoryCounts();
    if (!hasVisibleStock(state.queue[state.current], inventory)) {
      const index = state.queue.findIndex((item) => hasVisibleStock(item, inventory));
      if (index < 0) return null;
      state.current = index;
    }
    return state.queue[state.current] || null;
  }

  function escapeHtml(value) {
    return String(value || "").replace(/[&<>\"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[char]));
  }

  function iconMarkup(item, className = "mwi-sale-icon") {
    const href = iconHrefFor(item);
    return href
      ? `<span class="${className}"><svg viewBox="0 0 32 32" aria-hidden="true"><use href="${escapeHtml(href)}"></use></svg></span>`
      : `<span class="${className} mwi-sale-icon-fallback" aria-hidden="true">◈</span>`;
  }

  async function waitForShoppingApi(timeout = 12000) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      const api = getShoppingApi();
      if (api && typeof api.openMarketplace === "function") return api;
      await sleep(200);
    }
    return null;
  }

  function findBattleLootCard(item) {
    const root = findBattleLootRoot();
    if (!root) return null;
    return [...root.querySelectorAll(ITEM_CONTAINER_SELECTOR)].find((container) => {
      const props = readItemProps(container.querySelector(ITEM_SELECTOR) || container);
      const hrid = itemHridFromIcon(container) || props.itemHrid;
      return hrid === item.itemHrid && Number(props.enhancementLevel || 0) === Number(item.enhancementLevel || 0);
    }) || null;
  }

  function clickText(root, patterns) {
    const candidates = [...(root || document).querySelectorAll("button,[role=button],a,div")].filter(visible);
    for (const candidate of candidates) {
      const value = text(candidate);
      if (patterns.some((pattern) => pattern.test(value))) {
        candidate.click();
        return true;
      }
    }
    return false;
  }

  async function fallbackOpenMarketplace(item) {
    const card = findBattleLootCard(item);
    if (!card) return false;
    const target = card.querySelector(ITEM_SELECTOR) || card;
    target.click();
    await sleep(80);
    const opened = clickText(card, [/^查看市场$/, /^View Marketplace$/i]);
    if (opened) return true;
    // Some versions render the action menu in a portal outside the inventory.
    return clickText(document, [/^查看市场$/, /^View Marketplace$/i]);
  }

  async function openMarketplace(item) {
    const core = findTradeCore();
    if (typeof core?.handleGoToMarketplace === "function" && String(core.state?.character?.id) === state.characterKey) {
      try {
        core.handleGoToMarketplace(item.itemHrid, Number(item.enhancementLevel) || 0);
        return true;
      } catch (error) { console.warn("[市场伴侣] 原生市场导航失败", error); }
    }
    const api = await waitForShoppingApi(2500);
    if (api) {
      try {
        if (api.openMarketplace(item.itemHrid, item.enhancementLevel || 0)) return true;
      } catch (error) {
        console.warn("[市场伴侣] marketplace API failed", error);
      }
    }
    return fallbackOpenMarketplace(item);
  }

  function mergeCollectedItems(items) {
    for (const item of items) {
      const key = itemKey(item);
      const old = state.queue.find((candidate) => itemKey(candidate) === key);
      if (old) {
        old.count += item.count;
        old.updatedAt = Date.now();
      } else {
        state.queue.push({ ...item, updatedAt: Date.now() });
      }
    }
    syncDefaultOrder();
  }

  function collectLootLog(log, core, baselineOnly = false) {
    if (!Array.isArray(log)) throw new Error("累计掉落日志格式未确认");
    const init = getInitData();
    if (!init?.itemDetailMap || !init?.actionDetailMap) throw new Error("游戏物品或动作定义尚未就绪");
    const checkpoints = { ...state.lootLogSeen };
    const fresh = new Map();
    let records = 0;
    for (const entry of log) {
      if (!isCombatAction(entry)) continue;
      const start = new Date(entry.startTime).getTime();
      if (entry.startTime == null || !Number.isFinite(start) || !entry.drops || typeof entry.drops !== "object" || Array.isArray(entry.drops)) {
        throw new Error("战斗掉落日志缺少准确开始时间或累计数量");
      }
      // Native LootLogPanel reads drops as { '/items/...::level': count }.
      // Mutable endTime/actionCount must never form part of the identity.
      const recordKey = JSON.stringify([entry.actionHrid, start, entry.difficultyTier ?? 0,
        entry.partyId ?? 0, entry.primaryItemHash ?? "", entry.secondaryItemHash ?? ""]);
      const previous = checkpoints[recordKey] || {};
      const next = { ...previous };
      records += 1;
      for (const [hash, rawCount] of Object.entries(entry.drops)) {
        const [itemHrid, rawLevel] = hash.split("::");
        if (rawLevel !== "0" || itemHrid === "/items/coin" || !init.itemDetailMap[itemHrid]?.isTradable) continue;
        const count = Number(rawCount);
        if (!Number.isSafeInteger(count) || count < 0) throw new Error("累计战斗掉落数量无法准确读取");
        const item = { itemHrid, enhancementLevel: 0 };
        const key = itemKey(item);
        const oldCount = Number(previous[key]) || 0;
        next[key] = Math.max(oldCount, count);
        const delta = count - oldCount;
        if (delta <= 0 || baselineOnly) continue;
        const stock = exactTradeStock(core, item);
        if (stock == null) throw new Error("准确库存尚未就绪，稍后重新获取累计掉落");
        // Retained history may include loot that was already sold or consumed.
        // Checkpoint it, but do not create a sellable item with no inventory.
        if (stock <= 0) continue;
        const existing = fresh.get(key);
        if (existing) {
          existing.count += delta;
          if (!Number.isSafeInteger(existing.count)) throw new Error("累计掉落数量超出准确计算范围");
        } else {
          const translated = core.props?.t?.(`itemNames.${itemHrid}`);
          fresh.set(key, { ...item, count: delta, countIsExact: true,
            name: translated || init.itemDetailMap[itemHrid].name || itemHrid, iconHref: iconHrefFor(item) });
        }
      }
      checkpoints[recordKey] = next;
    }
    if (!state.lootLogMigrated && !baselineOnly) {
      // One-time migration from .4: online drops already in the queue or in
      // the current action checkpoint must not be added a second time.
      const pendingCounts = new Map();
      for (const item of [...state.queue, ...state.deferredLoot]) {
        const key = itemKey(item);
        pendingCounts.set(key, (pendingCounts.get(key) || 0) + Number(item.count || 0));
      }
      const action = core.state.characterActions?.[0];
      const sameAction = action?.id != null && state.lootScope === `action:${action.id}`;
      for (const [key, item] of fresh) {
        const credit = Math.max(pendingCounts.get(key) || 0, sameAction ? Number(state.lootSeen[key]) || 0 : 0);
        item.count = Math.max(0, item.count - credit);
        if (!item.count) fresh.delete(key);
      }
    }
    const items = [...fresh.values()];
    const saved = { lootLogSeen: state.lootLogSeen, lootLogMigrated: state.lootLogMigrated,
      queue: state.queue, deferredLoot: state.deferredLoot, selectedKeys: state.selectedKeys, selectionSeen: state.selectionSeen, defaultOrder: state.defaultOrder };
    try {
      state.lootLogSeen = checkpoints;
      state.lootLogMigrated = true;
      if (state.busy) state.deferredLoot = [...state.deferredLoot, ...items];
      else {
        state.queue = state.queue.map((item) => ({ ...item }));
        state.selectedKeys = new Set(state.selectedKeys);
        mergeCollectedItems(items);
      }
      saveState();
    } catch (error) { Object.assign(state, saved); throw error; }
    return { added: items.length, records, baselineOnly };
  }

  function flushDeferredLoot() {
    if (state.busy || !state.deferredLoot.length) return;
    mergeCollectedItems(state.deferredLoot);
    state.deferredLoot = [];
    saveState();
  }

  function collectionStatusText() {
    if (collection.pending) return "正在从服务器读取累计战斗掉落（包含离线记录）…";
    if (!state.settings.autoCollect) return "自动获取已关闭，可点“刷新掉落”手动读取累计战利品。";
    if (state.collectionError) return state.collectionError;
    if (state.deferredLoot.length) {
      const count = new Set(state.deferredLoot.map(itemKey)).size;
      return `已自动获取 ${count} 类新增掉落，点“刷新掉落”合入，再点上架查价。`;
    }
    return collection.lastReadAt ? `累计战利品已同步 ${new Date(collection.lastReadAt).toLocaleTimeString("zh-CN")}；每30秒自动更新。`
      : "等待游戏连接，随后自动获取服务器保存的累计战利品。";
  }

  function updateCollectionStatus() {
    const value = collectionStatusText();
    for (const node of document.querySelectorAll(`#${ROOT_ID} [data-collection-status]`)) {
      if (node.textContent !== value) node.textContent = value;
    }
    const runtime = document.querySelector(`#${ROOT_ID} [data-runtime-status]`);
    const source = `v${VERSION} · ${executionSource} · ${coreReadSource} · 累计来源 ${location.hostname} 原生游戏连接 · 卷轴时间：${scrollExpiry?.status() || "初始化中"}`;
    if (runtime && runtime.textContent !== source) runtime.textContent = source;
    syncBattleAddButton();
    syncListingAction();
  }

  function settleLootRead(request, error, result) {
    if (collection.pending !== request) return;
    clearTimeout(request.timer);
    clearInterval(request.poll);
    collection.pending = null;
    collection.nextReadAt = Date.now() + (error ? 15000 : LOOT_LOG_INTERVAL);
    if (error) {
      state.collectionError = `累计战利品获取失败：${error.message}`;
      request.reject(error);
    } else {
      collection.lastReadAt = Date.now();
      state.collectionError = "";
      request.resolve(result);
    }
    updateCollectionStatus();
  }

  function collectionSocket(core) {
    const socket = core?.state?.gameConn;
    return socket?.wrappedJSObject || socket;
  }

  function acceptLootLog(log, core, request) {
    if (!state.settings.autoCollect && !request?.manual) {
      if (request) settleLootRead(request, null, { added: 0, records: 0 });
      return;
    }
    try {
      const baselineOnly = !!request && request.generation !== collection.generation;
      const result = collectLootLog(log, core, baselineOnly);
      if (request) settleLootRead(request, null, result);
      else { collection.lastReadAt = Date.now(); state.collectionError = ""; updateCollectionStatus(); }
      if (!baselineOnly && (result.added || (state.expanded && batch.phase === "idle"))) scheduleQueueRender();
    } catch (error) {
      if (request) settleLootRead(request, error);
      else { state.collectionError = `累计战利品读取失败：${error.message}`; updateCollectionStatus(); }
    }
  }

  function collectionMessage(event, connection) {
    let data;
    try { data = typeof event.data === "string" ? JSON.parse(event.data) : event.data; } catch (_) { return; }
    if (connection === collectionConnection) {
      drinkWarning?.onMessage(data, connection);
      scrollExpiry?.onMessage(data);
    }
    if (data?.type !== "loot_log_updated") return;
    const core = findTradeCore();
    // The listener owns its connection. Event.currentTarget may be wrapped by
    // script managers; do not use that wrapper's identity as a response gate.
    if (connection !== collectionConnection || collectionSocket(core) !== connection
      || getCharacterKey() !== state.characterKey || String(core?.state?.character?.id) !== state.characterKey) return;
    acceptLootLog(data.lootLog, core, collection.pending);
  }

  function readFreshLootState(request) {
    if (collection.pending !== request) return false;
    try {
      const core = findTradeCore();
      if (core !== request.core || collectionSocket(core) !== request.connection
        || collectionConnection !== request.connection || request.connection.readyState !== 1
        || core.state.isLoading || core.state.isConnecting || core.state.isFullDisconnected
        || state.characterKey !== request.characterKey || getCharacterKey() !== request.characterKey
        || String(core.state.character?.id) !== request.characterKey) return false;
      const log = core.state.lootLog;
      // Native handleMessageLootLogUpdated installs a new array. An unchanged
      // array (including the initial []) is not proof that this read completed.
      if (!Array.isArray(log) || log === request.previousLog) return false;
      acceptLootLog(log, core, request);
      return collection.pending !== request;
    } catch (error) {
      settleLootRead(request, error);
      return true;
    }
  }

  function collectionClosed(connection) {
    if (connection !== collectionConnection) return;
    if (collection.pending) settleLootRead(collection.pending, new Error("游戏连接中断，重连后将重新获取"));
  }

  function disconnectCollection() {
    if (collection.pending) settleLootRead(collection.pending, new Error("角色或连接已变化"));
    if (collectionBindings) {
      const { connection, message, closed } = collectionBindings;
      connection.removeEventListener("message", message);
      connection.removeEventListener("close", closed);
      connection.removeEventListener("error", closed);
    }
    collectionBindings = null;
    collectionConnection = null;
    collection.nextReadAt = 0;
    collection.lastReadAt = 0;
    collection.lastRequestAt = 0;
  }

  function syncCollectionConnection() {
    const core = findTradeCore();
    const connection = collectionSocket(core);
    if (!core || core.state?.isLoading || core.state?.isConnecting || core.state?.isFullDisconnected
      || String(core.state?.character?.id) !== state.characterKey || !core.state.characterItemMap
      || !connection || connection.readyState !== 1) return null;
    if (connection !== collectionConnection) {
      disconnectCollection();
      collectionConnection = connection;
      const message = (event) => collectionMessage(event, connection);
      const closed = () => collectionClosed(connection);
      collectionBindings = { connection, message, closed };
      connection.addEventListener("message", message);
      connection.addEventListener("close", closed);
      connection.addEventListener("error", closed);
    }
    return core;
  }

  function requestLootLog(manual = false) {
    if (collection.pending) {
      if (manual) collection.pending.manual = true;
      return collection.pending.promise;
    }
    const core = syncCollectionConnection();
    if (!core) return Promise.reject(new Error("游戏连接尚未就绪"));
    if (typeof core.handleGetLootLog !== "function") return Promise.reject(new Error("未找到原生累计掉落读取入口"));
    if (["preparing", "running"].includes(batch.phase)) return Promise.reject(new Error("请等待当前报价读取或交易结束"));
    if (Date.now() - collection.lastRequestAt < 5000) return Promise.reject(new Error("请间隔5秒后再刷新累计掉落"));
    let resolve, reject;
    const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
    const request = { promise, resolve, reject, manual, generation: collection.generation,
      characterKey: state.characterKey, connection: collectionConnection, core, previousLog: core.state.lootLog, timer: 0, poll: 0 };
    collection.pending = request;
    collection.lastRequestAt = Date.now();
    collection.nextReadAt = Date.now() + LOOT_LOG_INTERVAL;
    request.poll = setInterval(() => readFreshLootState(request), 250);
    request.timer = setTimeout(() => {
      if (readFreshLootState(request)) return;
      settleLootRead(request, new Error(`当前页面 ${location.hostname} 的累计掉落读取超时；未确认到新回包或新日志，稍后自动重试`));
    }, 10000);
    updateCollectionStatus();
    // This is the native Loot & XP Log read request. Unlike view_battle_unit,
    // its normal response does not open a battle-unit popup or change tabs.
    try { core.handleGetLootLog(); } catch (error) { settleLootRead(request, error); }
    return promise;
  }

  function scheduleQueueRender() {
    clearTimeout(queueRenderTimer);
    queueRenderTimer = setTimeout(() => {
      if (state.busy) return;
      if (collection.pending) { render(); return; }
      batch.phase = "idle";
      batch.rows = [];
      render();
    }, 180);
  }

  async function addLootToQueue() {
    if (state.busy && batch.source !== "queue") return;
    if (["preparing", "running"].includes(batch.phase) || (state.busy && batch.phase !== "preview")) return;
    if (batch.phase === "preview") closeBatch();
    state.expanded = true;
    const characterKey = state.characterKey;
    render();
    try {
      const result = await requestLootLog(true);
      if (state.characterKey !== characterKey) return;
      setMessage(result.added ? `已补充 ${result.added} 类累计战利品` : "累计战利品已同步，旧记录未重复加入", 4000);
      scheduleQueueRender();
    } catch (error) {
      if (state.characterKey === characterKey) setMessage(`获取累计战利品失败：${error.message}`, 5000);
    }
  }

  async function openCurrent() {
    if (state.busy) return;
    const item = getCurrent();
    if (!item) {
      setMessage("待售队列为空。", 3000);
      return;
    }
    saleMarketSession = true;
    saleMarketSessionStartedAt = Date.now();
    saleMarketModalSeen = false;
    state.busy = true;
    render();
    const ok = await openMarketplace(item);
    if (!ok) saleMarketSession = false;
    state.busy = false;
    setMessage(ok ? `已打开：${item.name}` : `无法打开：${item.name}，请先手动进入市场。`, 3500);
    render();
  }

  async function moveCurrent(delta) {
    if (state.busy) return;
    const entries = visibleQueueEntries();
    if (!entries.length) return;
    const position = Math.max(0, entries.findIndex(({ index }) => index === state.current));
    state.current = entries[(position + delta + entries.length) % entries.length].index;
    saveState();
    render();
    if ([...document.querySelectorAll('[class*="MarketplacePanel_marketplacePanel"]')].some(visible)) {
      await openCurrent();
    }
  }

  async function selectAndOpenMarket(index) {
    if (state.busy || !state.queue.length) return;
    if (!hasVisibleStock(state.queue[index], getInventoryCounts())) return;
    state.current = (index + state.queue.length) % state.queue.length;
    saveState();
    render();
    await openCurrent();
  }

  function applyStockValueOrder(inventory) {
    if (["preparing", "running"].includes(batch.phase)) return false;
    const score = (item) => {
      const unit = netUnitPrice(item), stock = inventoryQuantity(item, inventory);
      return unit == null || stock == null ? null : unit * stock;
    };
    const order = (items) => items.map((item, index) => ({ item, index, value: score(item) }))
      .sort((a, b) => a.value == null ? b.value == null ? a.index - b.index : 1
        : b.value == null ? -1 : b.value - a.value || a.index - b.index)
      .map(({ item }) => item);
    const currentKey = state.queue[state.current] && itemKey(state.queue[state.current]);
    const sorted = order(state.queue);
    const changed = sorted.some((item, index) => item !== state.queue[index]);
    if (changed) {
      state.queue = sorted;
      state.current = Math.max(0, state.queue.findIndex((item) => itemKey(item) === currentKey));
    }
    if (batch.source === "queue" && batch.phase === "preview") batch.rows = order(batch.rows);
    return changed;
  }

  function removeCurrent() {
    if (state.busy || !getCurrent()) return;
    const removed = state.queue.splice(state.current, 1)[0];
    state.selectedKeys.delete(itemKey(removed));
    state.defaultOrder = state.defaultOrder.filter((key) => key !== itemKey(removed));
    if (state.current >= state.queue.length) state.current = Math.max(0, state.queue.length - 1);
    saveState();
    setMessage(`已删除：${removed?.name || "当前物品"}`, 3000);
  }

  function clearQueue() {
    if (state.busy && batch.source !== "queue") return;
    if (batch.phase === "running" || (state.busy && !["preparing", "preview"].includes(batch.phase))) return;
    if (!state.queue.length && !state.deferredLoot.length) return;
    if (!window.confirm("清空全部待售战利品？")) return;
    clearTimeout(queueRenderTimer);
    if (batch.phase === "preparing") {
      batch.clearRequested = true;
      stopBatch();
      return;
    }
    finishClearQueue();
  }

  function finishClearQueue() {
    collection.generation += 1;
    state.queue = [];
    state.deferredLoot = [];
    state.selectedKeys.clear();
    state.selectionSeen.clear();
    state.defaultOrder = [];
    state.current = 0;
    state.busy = false;
    Object.assign(batch, { phase: "idle", source: "queue", mode: "listing", rows: [], stopped: false, clearRequested: false, cancelRead: null });
    // Keep cumulative loot checkpoints and any uncertain-trade protection.
    // Clearing the UI must not re-import old loot or permit a duplicate trade.
    saveState();
    setMessage("待售队列已清空。", 3000);
  }

  function inventoryItemFromTile(tile, core) {
    if (!core?.state?.characterItemMap) return null;
    const iconHrid = itemHridFromIcon(tile);
    let props = null;
    try {
      let fiber = findReactFiber(tile);
      for (let depth = 0; fiber && depth < 64; depth += 1, fiber = fiber.return) {
        const candidate = fiber.memoizedProps;
        if (candidate?.itemHrid) {
          // Tooltip wrappers may omit itemLocationHrid. Ownership comes from the
          // current inventory map, not an optional prop on a particular wrapper.
          if (iconHrid && candidate.itemHrid !== iconHrid) return null;
          if (!props) props = candidate;
          if (candidate.itemLocationHrid || candidate.hash) { props = candidate; break; }
        }
      }
    } catch (_) { props = null; /* Native icon identity still works without per-tile React access. */ }
    if (props?.itemLocationHrid && props.itemLocationHrid !== "/item_locations/inventory") return null;
    const hrid = iconHrid || props?.itemHrid;
    if (!hrid) return null;
    const levelMarker = tile.querySelector(LEVEL_SELECTOR);
    if (levelMarker && !/^\+?0$/.test(text(levelMarker))) return null;
    if (props?.enhancementLevel != null && Number(props.enhancementLevel) !== 0) return null;
    const detail = (core.state.itemDetailDict || getItemDetailMap())?.[hrid];
    if (!detail || detail.categoryHrid === "/item_categories/currency" || (!detail.isTradable && !detail.isOpenable)) return null;
    const item = { itemHrid: hrid, enhancementLevel: 0 };
    const owned = ownedInventoryItem(core, item);
    if (!owned || !Number.isSafeInteger(Number(owned.count)) || Number(owned.count) <= 0
      || (props?.hash && props.hash !== owned.hash) || itemLockProblem(core, item)) return null;
    const iconName = tile.querySelector('svg[aria-label]')?.getAttribute("aria-label");
    return { ...item, name: iconName || detail.name || hrid,
      iconHref: iconHrefFor(item, tile), count: 0, inventoryOnly: true };
  }

  function bindInventorySelection(panel) {
    if (inventorySelectionPanels.has(panel)) return;
    inventorySelectionPanels.add(panel);
    const handle = (event) => {
      if (!inventoryTools.selecting) return;
      if (event.type === "keydown" && ![" ", "Enter"].includes(event.key)) return;
      const tile = event.target instanceof Element ? event.target.closest(ITEM_SELECTOR) : null;
      if (!tile || !panel.contains(tile)) return;
      // Capture before React's native item/menu handlers. A single click path
      // handles touch-generated clicks and mouse clicks without double toggles;
      // leave touchstart/pointerdown alone so scrolling still works normally.
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type === "contextmenu" || event.repeat || state.busy) return;
      const item = inventoryItemFromTile(tile, findTradeCore());
      if (!item) { setInventoryMessage("该物品暂不可选：仅支持库存已读取、未锁定且未保留的普通物品。"); return; }
      const key = itemKey(item);
      if (inventoryTools.selected.has(key)) inventoryTools.selected.delete(key);
      else inventoryTools.selected.set(key, item);
      inventoryTools.message = "";
      syncInventoryTools();
    };
    panel.addEventListener("click", handle, true);
    panel.addEventListener("keydown", handle, true);
    panel.addEventListener("contextmenu", handle, true);
  }

  function inventoryCandidates(panel, core) {
    if (!core) return [];
    return [...panel.querySelectorAll(ITEM_SELECTOR)].filter(visible)
      .map((tile) => ({ tile, item: inventoryItemFromTile(tile, core) })).filter(({ item }) => item);
  }

  function syncInventoryCategorySelection(panel, candidates) {
    const gridSelector = '[class*="Inventory_itemGrid__"]';
    for (const grid of panel.querySelectorAll(gridSelector)) {
      const label = [...grid.children].find((node) => node.matches('[class*="Inventory_label__"]'));
      if (!label) continue;
      const members = new Map(candidates.filter(({ tile }) => tile.closest(gridSelector) === grid)
        .map(({ item }) => [itemKey(item), item]));
      let checkbox = label.querySelector(".mwi-inventory-category-select");
      if (!members.size) { checkbox?.remove(); continue; }
      const title = label.querySelector('[class*="Inventory_categoryButton"]')
        || [...label.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
      const category = title ? text(title) : "当前分类";
      if (!checkbox) {
        checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.className = "mwi-inventory-category-select";
        // Insert a single inline control after the native title. No wrapper,
        // title replacement, row sizing or category/icon style changes.
        checkbox.style.cssText = "all:initial;appearance:auto;-webkit-appearance:checkbox;display:inline-block;vertical-align:-1px;box-sizing:border-box;width:12px;height:12px;min-width:0;min-height:0;max-width:12px;max-height:12px;margin:0 0 0 4px;padding:0;accent-color:#5e8bd9;cursor:pointer";
        checkbox.addEventListener("click", (event) => event.stopPropagation());
        checkbox.addEventListener("change", (event) => {
          event.stopPropagation();
          if (!inventoryTools.selecting || state.busy) return;
          const current = inventoryCandidates(panel, findTradeCore());
          for (const { tile, item } of current) {
            if (tile.closest(gridSelector) !== grid) continue;
            const key = itemKey(item);
            if (checkbox.checked) inventoryTools.selected.set(key, item);
            else inventoryTools.selected.delete(key);
          }
          inventoryTools.message = "";
          syncInventoryTools();
        });
        if (title) title.after(checkbox); else label.appendChild(checkbox);
      }
      const count = [...members.keys()].filter((key) => inventoryTools.selected.has(key)).length;
      checkbox.checked = count === members.size;
      checkbox.indeterminate = count > 0 && count < members.size;
      checkbox.disabled = state.busy;
      checkbox.setAttribute("aria-label", `全选或取消 ${category} 分类的物品`);
      checkbox.title = `只选择或取消“${category}”下面的物品`;
      checkbox.style.opacity = state.busy ? ".45" : "1";
    }
  }

  function setInventoryMessage(message) {
    inventoryTools.message = message;
    if (batch.source === "inventory" && batch.phase === "preview") renderInventoryOperation();
    else showInventoryNotice(state.pendingTrade ? "结果待核对" : "提示", message, { warning: true, pending: !!state.pendingTrade });
  }

  function startInventoryAction(mode, host) {
    inventoryTools.host = host;
    if (state.busy || state.pendingTrade) { setInventoryMessage("请先完成当前批量操作，或核对并解除上次操作的保护。"); return; }
    if (collection.pending && mode === "listing") { setInventoryMessage("正在读取累计掉落，请稍后再点出售仓库。"); return; }
    const counts = getInventoryCounts();
    const items = [...inventoryTools.selected.values()].filter((item) => hasVisibleStock(item, counts));
    if (!items.length) { setInventoryMessage("先点“批量选择”，再勾选物品或使用标题后的分类全选框。"); return; }
    if (batch.phase !== "idle") closeBatch();
    inventoryTools.message = "";
    inventoryTools.dialogOpen = true;
    clearInventoryNotice();
    inventoryTools.currentKey = itemKey(items[0]);
    if (mode === "open") prepareOpenBatch(items); else prepareBatch("listing", items);
  }

  function editInventoryQuantity() {
    if (batch.source !== "inventory" || batch.phase !== "preview") return;
    const row = batch.rows.find((item) => itemKey(item) === inventoryTools.currentKey);
    if (row?.status !== "ready") return;
    const maximum = batch.mode === "open" ? row.maxQuantity : row.stock;
    const input = window.prompt(`${row.name}：本次数量（最多 ${maximum.toLocaleString("zh-CN")}）`, String(row.quantity));
    if (input == null) return;
    try {
      const value = Number(input.trim());
      if (!/^\d+$/.test(input.trim()) || !Number.isSafeInteger(value) || value < 1 || value > maximum) throw new Error("请输入不超过可用数量的正整数");
      if (batch.mode === "listing") Object.assign(row, quoteTrade(row, row.books, value));
      row.quantity = value;
      row.reason = batch.mode === "open" ? openQuantityReason(row) : row.decisionReason;
      row.quantityError = "";
      inventoryTools.message = "";
      renderInventoryOperation();
    } catch (error) { setInventoryMessage(error.message); }
  }

  function clearInventoryNotice() {
    clearTimeout(inventoryTools.noticeTimer);
    inventoryTools.notice = null;
    document.getElementById(INVENTORY_NOTICE_ID)?.remove();
  }

  function showInventoryNotice(title, text, options = {}) {
    clearTimeout(inventoryTools.noticeTimer);
    const notice = { title, text, working: !!options.working, warning: !!options.warning, pending: !!options.pending };
    inventoryTools.notice = notice;
    renderInventoryNotice();
    if (!notice.working && !notice.pending) inventoryTools.noticeTimer = setTimeout(() => {
      if (inventoryTools.notice === notice) clearInventoryNotice();
    }, notice.warning ? 15000 : 10000);
  }

  function renderInventoryNotice() {
    const notice = inventoryTools.notice;
    let panel = document.getElementById(INVENTORY_NOTICE_ID);
    if (!notice) { panel?.remove(); return; }
    if (!panel) {
      panel = document.createElement("div");
      panel.id = INVENTORY_NOTICE_ID;
      panel.setAttribute("aria-live", "polite");
      document.body.appendChild(panel);
    }
    panel.setAttribute("role", notice.warning ? "alert" : "status");
    panel.dataset.warning = String(notice.warning);
    const signature = JSON.stringify([notice, batch.stopped, !!state.pendingTrade]);
    if (panel.dataset.signature === signature) return;
    panel.dataset.signature = signature;
    panel.innerHTML = `<strong>${escapeHtml(notice.title)}</strong><div>${escapeHtml(notice.text)}</div>
      <button type="button" class="mwi-inventory-notice-close" data-notice-action="${notice.working ? "stop" : "close"}" aria-label="${notice.working ? "停止后续操作" : "关闭消息"}" ${notice.working && batch.stopped ? "disabled" : ""}>${notice.working ? batch.stopped ? "停止中" : "停止" : "×"}</button>
      ${notice.pending && state.pendingTrade ? '<button type="button" data-notice-action="acknowledge">核对上次结果</button>' : ""}`;
    panel.querySelectorAll("[data-notice-action]").forEach((button) => button.addEventListener("click", () => {
      if (button.dataset.noticeAction === "stop") stopBatch();
      if (button.dataset.noticeAction === "close") clearInventoryNotice();
      if (button.dataset.noticeAction === "acknowledge") {
        acknowledgePendingTrade();
        if (!state.pendingTrade) clearInventoryNotice();
      }
    }));
  }

  function closeInventoryDialog() {
    if (batch.source === "inventory" && ["preparing", "running"].includes(batch.phase)) {
      stopBatch();
      return;
    }
    inventoryTools.dialogOpen = false;
    inventoryTools.message = "";
    const dialog = document.getElementById(INVENTORY_DIALOG_ID);
    if (dialog) {
      if (dialog.open && typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }
    if (batch.source === "inventory" && batch.phase !== "idle") closeBatch();
  }

  function renderInventoryOperation() {
    let dialog = document.getElementById(INVENTORY_DIALOG_ID);
    const active = batch.source === "inventory" && batch.phase !== "idle";
    const preview = active && batch.phase === "preview";
    if (!preview) {
      inventoryTools.dialogOpen = false;
      if (dialog) {
        if (dialog.open && typeof dialog.close === "function") dialog.close();
        else dialog.removeAttribute("open");
      }
      if (active && ["preparing", "running"].includes(batch.phase)) {
        const running = batch.phase === "running";
        const rows = running ? batch.rows.filter((row) => row.executing) : batch.rows;
        const done = rows.filter((row) => running ? ["success", "skipped", "uncertain"].includes(row.status) : !["waiting", "reading"].includes(row.status)).length;
        const current = rows.find((row) => ["reading", "submitting"].includes(row.status)) || rows.find((row) => ["waiting", "ready"].includes(row.status));
        const operation = batch.mode === "open" ? "开箱" : running ? "出售挂牌" : "出售查价";
        showInventoryNotice(batch.stopped ? `${operation}：正在停止` : `${operation}${current ? `：${current.name}` : ""}`, `进度：${done}/${rows.length}`, { working: true });
      } else renderInventoryNotice();
      return;
    }
    inventoryTools.dialogOpen = true;
    if (inventoryTools.notice?.working) clearInventoryNotice();
    if (!dialog) {
      dialog = document.createElement("dialog");
      dialog.id = INVENTORY_DIALOG_ID;
      dialog.setAttribute("aria-labelledby", `${INVENTORY_DIALOG_ID}-title`);
      dialog.setAttribute("aria-modal", "true");
      dialog.innerHTML = `<header><h2 id="${INVENTORY_DIALOG_ID}-title"></h2><button type="button" data-inventory-dialog-close aria-label="关闭预览">×</button></header><div class="mwi-inventory-dialog-body"></div>`;
      dialog.addEventListener("cancel", (event) => { event.preventDefault(); closeInventoryDialog(); });
      dialog.querySelector("[data-inventory-dialog-close]").addEventListener("click", closeInventoryDialog);
      document.body.appendChild(dialog);
    }
    const rows = batch.rows;
    const current = rows.find((row) => itemKey(row) === inventoryTools.currentKey) || rows[0];
    if (current) inventoryTools.currentKey = itemKey(current);
    const opening = batch.mode === "open";
    const selected = rows.filter((row) => row.selected && row.status === "ready");
    const slots = opening ? null : freeListingSlots(batch.core);
    const capacityProblem = !opening && (slots == null || selected.length > slots);
    const title = `${opening ? "一键开箱" : "一键出售仓库"} · 预览确认`;
    const heading = dialog.querySelector("h2");
    if (heading.textContent !== title) heading.textContent = title;
    const signature = JSON.stringify([batch.summary, inventoryTools.message, inventoryTools.currentKey, slots, !!state.pendingTrade,
      rows.map((row) => [itemKey(row), row.status, row.reason, row.quantity, row.price, row.selected, row.estimatedNet, row.quantityError])]);
    const panel = dialog.querySelector(".mwi-inventory-dialog-body");
    if (panel.dataset.signature !== signature) {
      const scroll = panel.scrollTop;
      const focusedAction = dialog.contains(document.activeElement) ? document.activeElement?.dataset?.inventoryBatch : null;
      const focusedRow = dialog.contains(document.activeElement) ? document.activeElement?.dataset?.inventoryRow : null;
      panel.dataset.signature = signature;
      const total = selected.reduce((sum, row) => sum + BigInt(opening ? row.quantity || 0 : row.estimatedNet || 0), 0n);
      panel.innerHTML = `${inventoryTools.message ? `<p role="alert">${escapeHtml(inventoryTools.message)}</p>` : ""}
        <p class="mwi-inventory-summary">确认前不会执行；已选 ${selected.length} 项 · ${opening ? "本次开启" : "全部成交后预计税后"} ${total.toLocaleString("zh-CN")}${opening ? " 个" : ` · 剩余槽位 ${slots ?? "未知"}`}${capacityProblem ? "；槽位不足，请减少选择" : ""}</p>
        <div class="mwi-inventory-grid">${rows.map((row, index) => `<button type="button" class="mwi-inventory-tile" data-inventory-row="${index}" data-current="${row === current}" aria-label="${escapeHtml(row.name)}" aria-pressed="${!!row.selected}" title="${escapeHtml(row.reason || "")}">${iconMarkup(row)}<span class="mwi-inventory-check">${row.selected ? "✓" : ""}</span><span class="mwi-inventory-count">${itemQuantityText(row.quantity)}</span></button>`).join("")}</div>
        ${current ? `<div class="mwi-inventory-detail"><strong>${escapeHtml(current.name)}</strong> × ${current.quantity || 0}${!opening && current.price ? ` · 单价 ${current.price.toLocaleString("zh-CN")} · 预计税后 ${current.estimatedNet?.toLocaleString("zh-CN") || "—"}` : ""}<div>${escapeHtml(current.reason || "")}</div>${current.quantityError ? `<div role="alert">${escapeHtml(current.quantityError)}</div>` : ""}</div>` : ""}
        <p role="status">${escapeHtml(batch.summary)}</p>
        <div class="mwi-inventory-actions"><button type="button" data-inventory-batch="close">取消</button><button type="button" data-inventory-batch="quantity" ${current?.status === "ready" ? "" : "disabled"}>修改数量</button><button type="button" class="mwi-inventory-confirm" data-inventory-batch="confirm" ${!selected.length || capacityProblem || state.pendingTrade || selected.some((row) => row.quantityError) ? "disabled" : ""}>确认${opening ? "开箱" : "上架"} ${selected.length} 项</button></div>`;
      panel.scrollTop = scroll;
      panel.querySelectorAll("[data-inventory-row]").forEach((button) => button.addEventListener("click", () => {
        const row = batch.rows[Number(button.dataset.inventoryRow)];
        inventoryTools.currentKey = itemKey(row);
        if (row.status === "ready") {
          row.selected = !row.selected;
          if (row.selected) inventoryTools.selected.set(itemKey(row), { itemHrid: row.itemHrid, enhancementLevel: 0, name: row.name, iconHref: row.iconHref, count: 0 });
          else inventoryTools.selected.delete(itemKey(row));
        }
        renderInventoryOperation();
      }));
      panel.querySelectorAll("[data-inventory-batch]").forEach((button) => button.addEventListener("click", () => {
        if (button.dataset.inventoryBatch === "confirm") executeBatch();
        if (button.dataset.inventoryBatch === "quantity") editInventoryQuantity();
        if (button.dataset.inventoryBatch === "close") closeInventoryDialog();
      }));
      if (focusedAction) panel.querySelector(`[data-inventory-batch="${focusedAction}"]`)?.focus({ preventScroll: true });
      else if (focusedRow != null) panel.querySelector(`[data-inventory-row="${focusedRow}"]`)?.focus({ preventScroll: true });
    }
    if (!dialog.hasAttribute("open")) {
      try {
        if (typeof dialog.showModal === "function") dialog.showModal();
        else dialog.setAttribute("open", "");
      } catch (_) { dialog.setAttribute("open", ""); }
    }
  }

  function syncInventoryTools() {
    const core = findTradeCore();
    const counts = getInventoryCounts();
    for (const [key, item] of inventoryTools.selected) {
      if (!hasVisibleStock(item, counts)) inventoryTools.selected.delete(key);
    }
    const panels = nativeInventoryPanels();
    for (const host of document.querySelectorAll(`.${INVENTORY_TOOLS_CLASS}`)) {
      if (!panels.includes(host.parentElement)) host.remove();
    }
    for (const panel of panels) {
      bindInventorySelection(panel);
      let host = [...panel.children].find((child) => child.classList.contains(INVENTORY_TOOLS_CLASS));
      if (!host) {
        host = document.createElement("div");
        host.className = INVENTORY_TOOLS_CLASS;
        host.innerHTML = `<div class="mwi-inventory-toolbar"><button type="button" data-inventory-action="select">批量选择</button><button type="button" data-inventory-action="open" title="预览已勾选箱子的数量及钥匙消耗，确认后开启">一键开箱</button><button type="button" data-inventory-action="sell" title="只查询已勾选库存物品，按智能卖价生成预览，确认后上架">一键出售仓库</button></div>`;
        // Essential presentation also lives on our own nodes: some mobile
        // managers/themes leave injected style rules unapplied.
        host.style.cssText = "display:block;box-sizing:border-box;width:100%;padding:0 4px;margin:3px 0;color:inherit;font:inherit";
        host.querySelector(".mwi-inventory-toolbar").style.cssText = "display:flex;align-items:stretch;gap:4px;width:100%;min-width:0";
        panel.prepend(host);
        host.querySelectorAll("[data-inventory-action]").forEach((button) => button.addEventListener("click", () => {
          const action = button.dataset.inventoryAction;
          if (action === "open" || action === "sell") { startInventoryAction(action === "open" ? "open" : "listing", host); return; }
          if (state.busy) return;
          if (action === "select") {
            inventoryTools.selecting = !inventoryTools.selecting;
            inventoryTools.selected.clear();
          }
          inventoryTools.message = "";
          syncInventoryTools();
        }));
      }
      for (const button of host.querySelectorAll("[data-inventory-action]")) {
        const action = button.dataset.inventoryAction;
        button.disabled = state.busy;
        const background = action === "open" ? "#965116" : action === "sell" ? "#276c63" : inventoryTools.selecting ? "#455a90" : "#303950";
        const buttonStyle = `all:unset;box-sizing:border-box;display:flex;align-items:center;justify-content:center;flex:1;min-width:0;min-height:28px;padding:4px 6px;border:1px solid #657393;border-radius:5px;background:${background};color:#eef2ff;font:500 12px/1.2 system-ui,-apple-system,sans-serif;white-space:nowrap;touch-action:manipulation;cursor:${button.disabled ? "default" : "pointer"};opacity:${button.disabled ? ".45" : "1"}`;
        if (button.style.cssText !== buttonStyle) button.style.cssText = buttonStyle;
        if (action === "select") {
          const label = inventoryTools.selecting ? "退出选择" : "批量选择";
          if (button.textContent !== label) button.textContent = label;
          button.setAttribute("aria-pressed", String(inventoryTools.selecting));
          button.setAttribute("aria-label", `${label}，当前已选 ${inventoryTools.selected.size} 项`);
        }
      }
      const candidates = visible(panel) ? inventoryCandidates(panel, core) : [];
      syncInventoryCategorySelection(panel, inventoryTools.selecting ? candidates : []);
      const tileCandidates = inventoryTools.selecting ? candidates : [];
      const eligible = new Set(tileCandidates.map(({ tile }) => tile));
      for (const marked of panel.querySelectorAll("[data-mwi-sale-inventory-tile]")) {
        if (!eligible.has(marked)) {
          marked.querySelector(".mwi-inventory-pick")?.remove();
          marked.removeAttribute("data-mwi-sale-inventory-tile");
          const saved = inventoryTilePositions.get(marked);
          if (saved && marked.style.position === "relative" && !marked.style.getPropertyPriority("position")) {
            if (saved.value) marked.style.setProperty("position", saved.value, saved.priority);
            else marked.style.removeProperty("position");
          }
          inventoryTilePositions.delete(marked);
        }
      }
      for (const { tile, item } of tileCandidates) {
        const key = itemKey(item);
        let checkbox = tile.querySelector(".mwi-inventory-pick");
        if (!checkbox) {
          checkbox = document.createElement("span");
          checkbox.className = "mwi-inventory-pick";
          checkbox.setAttribute("role", "checkbox");
          checkbox.innerHTML = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" style="display:block;pointer-events:none"><path d="M3 8l3 3 7-7" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
          tile.appendChild(checkbox);
        }
        // Position against the native item, without altering its icon/count.
        if (getComputedStyle(tile).position === "static" && !inventoryTilePositions.has(tile)) {
          inventoryTilePositions.set(tile, { value: tile.style.position, priority: tile.style.getPropertyPriority("position") });
          tile.style.position = "relative";
        }
        tile.setAttribute("data-mwi-sale-inventory-tile", "true");
        const selected = inventoryTools.selected.has(key);
        checkbox.style.cssText = `position:absolute;top:2px;left:2px;right:auto;bottom:auto;z-index:9;display:grid;place-items:center;box-sizing:border-box;width:16px;height:16px;min-width:0;margin:0;padding:0;border:1px solid ${selected ? "#b9d4ff" : "#8b9bbb"};border-radius:4px;background:${selected ? "#356bba" : "#18233d"};color:#fff;pointer-events:none`;
        checkbox.tabIndex = state.busy ? -1 : 0;
        checkbox.setAttribute("aria-disabled", String(state.busy));
        checkbox.setAttribute("aria-label", `选择 ${item.name}`);
        checkbox.setAttribute("aria-checked", String(selected));
        checkbox.firstChild.style.visibility = selected ? "visible" : "hidden";
      }
    }
    renderInventoryOperation();
    dismissOwnedOpenResults();
  }

  function installStyle() {
    const installed = document.getElementById(STYLE_ID);
    if (installed?.getAttribute("data-mwi-sale-version") === VERSION) return;
    const style = installed || document.createElement("style");
    style.id = STYLE_ID;
    style.setAttribute("data-mwi-sale-version", VERSION);
    const nonce = document.querySelector("script[nonce],style[nonce]")?.nonce;
    if (nonce) style.nonce = nonce;
    style.textContent = `
      #${ROOT_ID}{position:fixed;z-index:2147483646;width:${TOGGLE_SIZE}px;height:${TOGGLE_SIZE}px;color:#eef4ff;font:13px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;pointer-events:none}
      #${ROOT_ID} .mwi-sale-toggle{position:relative;box-sizing:border-box;display:grid;place-items:center;width:${TOGGLE_SIZE}px;height:${TOGGLE_SIZE}px;min-width:${TOGGLE_SIZE}px;min-height:${TOGGLE_SIZE}px;max-width:${TOGGLE_SIZE}px;max-height:${TOGGLE_SIZE}px;padding:2px;border:1px solid #9abaff;border-radius:6px;background:rgba(36,58,112,.96);color:#fff;box-shadow:0 5px 18px rgba(0,0,0,.4);cursor:grab;touch-action:none;user-select:none;pointer-events:auto}
      #${ROOT_ID} .mwi-sale-toggle:active{cursor:grabbing}
      #${ROOT_ID} .mwi-sale-toggle[data-open="true"]{border-color:#ffd98a}
      #${ROOT_ID} .mwi-sale-badge{position:absolute;top:-4px;right:-4px;min-width:14px;padding:0 3px;border-radius:9px;background:#d14f66;color:white;font-size:10px;line-height:14px;text-align:center}
      #${ROOT_ID} .mwi-sale-card{position:fixed;box-sizing:border-box;width:min(400px,calc(100vw - 16px));max-height:70vh;overflow:auto;background:rgba(22,29,55,.97);border:1px solid rgba(126,158,255,.65);border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.4);padding:10px;pointer-events:auto;backdrop-filter:blur(5px)}
      #${ROOT_ID} .mwi-sale-title{display:flex;justify-content:space-between;align-items:center;font-weight:700;margin-bottom:6px}
      #${ROOT_ID} .mwi-sale-close{border:0;border-radius:4px;background:#26385f;color:#fff;min-width:28px;min-height:28px;font-size:20px;line-height:1;cursor:pointer}
      #${ROOT_ID} .mwi-sale-card{width:min(530px,calc(100vw - 16px));max-height:82vh}
      #${ROOT_ID} .mwi-sale-policy{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px}
      #${ROOT_ID} .mwi-sale-policy label{display:flex;align-items:center;gap:4px}
      #${ROOT_ID} .mwi-sale-policy input[type="number"]{width:70px}
      #${ROOT_ID} input[type="number"]{box-sizing:border-box;min-height:30px;border:1px solid #667aa8;border-radius:4px;background:#15213c;color:#fff;padding:4px;font:inherit}
      #${ROOT_ID} input[type="checkbox"]{accent-color:#87b5ff;min-width:16px;min-height:16px}
      #${ROOT_ID} .mwi-sale-idle-list{max-height:42vh;overflow:auto}
      #${ROOT_ID} .mwi-sale-idle-item{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 0;border-bottom:1px solid #35425f}
      #${ROOT_ID} .mwi-sale-idle-item>label:first-child,#${BATCH_PANEL_ID} .mwi-batch-item>label:first-child{display:flex;align-items:center;gap:6px;min-width:0;overflow-wrap:anywhere}
      #${ROOT_ID} .mwi-sale-idle-item small{display:block;color:#bacbea}
      #${ROOT_ID} .mwi-sale-keep{display:flex;align-items:center;gap:3px;flex:none;font-size:11px;color:#bdcbea}
      #${ROOT_ID} .mwi-sale-more{margin-top:10px;font-size:11px;color:#bdcbea}
      #${ROOT_ID} .mwi-sale-more summary{cursor:pointer;padding:5px 0}
      #${ROOT_ID} .mwi-sale-quantity{width:125px;max-width:40vw}
      #${ROOT_ID} .mwi-sale-quantity-error{color:#ffa8a8}
      #${BATCH_PANEL_ID} .mwi-batch-item{justify-content:space-between}
      #${BATCH_PANEL_ID} .mwi-batch-scroll{max-height:43vh}
      #${ROOT_ID} .mwi-sale-sub{display:flex;align-items:center;gap:7px;color:#afbddc;font-size:12px;min-height:35px;margin-bottom:8px}
      #${ROOT_ID} .mwi-sale-current-detail{min-width:0;display:flex;flex-direction:column}
      #${ROOT_ID} .mwi-sale-current-name{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
      #${ROOT_ID} .mwi-sale-current-detail small{color:#d8e1f8;font-size:11px;white-space:nowrap}
      #${ROOT_ID} .mwi-sale-icon,#${ROOT_ID} .mwi-sale-bubble-icon{display:grid;place-items:center;width:24px;height:24px;flex:none}
      #${ROOT_ID} .mwi-sale-bubble-icon{width:18px;height:18px;font-size:16px;line-height:1}
      #${ROOT_ID} .mwi-sale-icon svg,#${ROOT_ID} .mwi-sale-bubble-icon svg{width:100%;height:100%}
      #${ROOT_ID} .mwi-sale-bubble-icon svg{display:block}
      #${ROOT_ID} .mwi-sale-icon-fallback{color:#e5d5a4;font-size:24px}
      #${ROOT_ID} .mwi-sale-items{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:5px;max-height:154px;overflow-y:auto;margin:6px 0 10px;padding:2px}
      #${ROOT_ID} .mwi-sale-items .mwi-sale-tile{position:relative;display:grid;place-items:center;box-sizing:border-box;min-width:0;min-height:0;width:100%;height:auto;aspect-ratio:1/1;padding:2px;border:1px solid #54678e;border-radius:5px;background:#202c4d}
      #${ROOT_ID} .mwi-sale-items .mwi-sale-tile[data-selected="true"]{border-color:#ffd98a;background:#4b5c80}
      #${ROOT_ID} .mwi-sale-items .mwi-sale-tile:hover{background:#405587}
      #${ROOT_ID} .mwi-sale-check{position:absolute;left:1px;top:1px;display:grid;place-items:center;width:13px;height:13px;border:1px solid #a7b8de;border-radius:3px;background:#18233d;color:#fff;font-size:10px;line-height:1;pointer-events:none}
      #${ROOT_ID} .mwi-sale-tile[data-selected="true"] .mwi-sale-check{background:#356bba;border-color:#bad3ff}
      #${ROOT_ID} .mwi-sale-select-row{display:flex;gap:4px;align-items:center;flex-wrap:wrap;margin:6px 0;font-size:11px}
      #${ROOT_ID} .mwi-sale-select-row button{border:1px solid #667aa8;border-radius:4px;background:#26385f;color:#e8efff;padding:4px 7px;cursor:pointer;font:inherit}
      #${ROOT_ID} .mwi-sale-select-row button[aria-pressed="true"]{background:#3b65a0;border-color:#b4cdff}
      #${ROOT_ID} .mwi-sale-selection-count{margin-left:auto;color:#ffdc92}
      #${ROOT_ID} .mwi-sale-work-badge{position:absolute;left:0;bottom:-8px;width:100%;border-radius:4px;background:#735228;color:#ffebbc;font-size:10px;line-height:14px;pointer-events:none}
      #${ROOT_ID} .mwi-sale-stock-badge,#${MARKET_NAV_ID} .mwi-sale-stock-badge{position:absolute;right:0;bottom:0;max-width:100%;padding:0 2px;border-radius:4px;background:rgba(12,20,39,.91);color:#f1e4ae;font-size:9px;line-height:12px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
      #${ROOT_ID} .mwi-sale-price{margin:6px 0 10px;padding:7px;border:1px solid #455878;border-radius:6px;background:#1c2947;font-size:11px}
      #${ROOT_ID} .mwi-sale-price-line{display:flex;justify-content:space-between;gap:6px;margin:2px 0}
      #${ROOT_ID} .mwi-sale-price-line b{color:#f3d98b;white-space:nowrap}
      #${ROOT_ID} .mwi-sale-price-note{color:#a9b7d6;line-height:1.35;margin-top:5px}
      #${ROOT_ID} .mwi-sale-price-refresh{margin-top:5px;border:0;background:transparent;color:#9fc4ff;cursor:pointer;font:inherit;padding:0;text-decoration:underline}
      #${ROOT_ID} .mwi-sale-sort-row{display:flex;gap:5px;margin:5px 0 7px}
      #${ROOT_ID} .mwi-sale-sort-row button{flex:1;padding:5px 4px;border:1px solid #667aa8;border-radius:5px;background:#26385f;color:#e8efff;cursor:pointer;font:11px/1.2 inherit}
      #${ROOT_ID} .mwi-sale-sort-row button:hover{background:#3a5285}
      #${ROOT_ID} .mwi-sale-row{display:flex;gap:6px;margin-top:6px}
      #${ROOT_ID} .mwi-sale-row button{border:1px solid rgba(144,170,255,.55);background:#2d3d70;color:#fff;border-radius:6px;padding:5px 8px;cursor:pointer;font:inherit;flex:1}
      #${ROOT_ID} .mwi-sale-row button:hover{background:#3d56a0}
      #${ROOT_ID} button:disabled{opacity:.45;cursor:not-allowed}
      #${ROOT_ID} .mwi-sale-primary{background:#3b65c7;border-color:#86a8ff}
      #${ROOT_ID} .mwi-sale-danger{background:#633c55;border-color:#c68aaa}
      #${ROOT_ID} .mwi-sale-msg{color:#ffd98a;font-size:12px;margin-top:7px;min-height:18px}
      #${ROOT_ID} .mwi-sale-batch-note{margin-top:6px;color:#c7d2ed;font-size:11px}
      #${ROOT_ID} .mwi-sale-pending{margin-top:8px;padding:7px;border:1px solid #cb8d70;border-radius:5px;color:#ffcf9b}
      #${ROOT_ID} .mwi-sale-pending button{display:block;margin-top:5px;background:#663f39;border:1px solid #cb8d70;border-radius:4px;color:white;padding:5px;cursor:pointer}
      #${BATCH_PANEL_ID}{margin:8px 0;padding:8px;border:1px solid #718bb5;border-radius:6px;background:#17243f;font-size:11px}
      #${BATCH_PANEL_ID} h3{margin:0 0 6px;font-size:13px;color:#ffdc92}
      #${BATCH_PANEL_ID} .mwi-batch-note{margin:5px 0;color:#bdcbea;overflow-wrap:anywhere}
      #${BATCH_PANEL_ID} .mwi-batch-warn{color:#ffca98}
      #${BATCH_PANEL_ID} .mwi-batch-scroll{overflow:auto;max-height:220px;margin:7px 0}
      #${BATCH_PANEL_ID} .mwi-batch-row{padding:6px 1px;border-bottom:1px solid #35425f}
      #${BATCH_PANEL_ID} .mwi-batch-item{display:flex;align-items:center;gap:5px;cursor:pointer;color:#eef4ff}
      #${BATCH_PANEL_ID} .mwi-batch-item span:last-child{min-width:0;overflow-wrap:anywhere}
      #${BATCH_PANEL_ID} input[type="checkbox"]{margin:0;flex:none;accent-color:#87b5ff}
      #${BATCH_PANEL_ID} .mwi-batch-details{margin-top:2px;color:#bacbea;overflow-wrap:anywhere}
      #${BATCH_PANEL_ID} .mwi-batch-details b{color:#f3d98b}
      #${BATCH_PANEL_ID} .mwi-batch-status{margin-top:2px;color:#e9c989;overflow-wrap:anywhere}
      #${BATCH_PANEL_ID} [data-status="success"] .mwi-batch-status{color:#96dfb4}
      #${BATCH_PANEL_ID} [data-status="uncertain"] .mwi-batch-status{color:#ffa8a8}
      #${BATCH_PANEL_ID} .mwi-batch-actions{display:flex;flex-wrap:wrap;gap:5px;margin-top:7px}
      #${BATCH_PANEL_ID} button{padding:5px 7px;color:#fff;border:1px solid #879bc7;border-radius:5px;background:#344a79;cursor:pointer;font:inherit}
      #${BATCH_PANEL_ID} button.mwi-batch-execute{flex:1;background:#346444;border-color:#80bf91}
      #${BATCH_PANEL_ID} button.mwi-batch-instant{background:#934333;border-color:#df9a78}
      #${ADD_BUTTON_ID}{display:block;width:100%;box-sizing:border-box;margin:10px 0 12px;padding:8px 10px;background:#315da9;border:1px solid #9abaff;border-radius:8px;color:#fff;font:600 13px system-ui,-apple-system,"Segoe UI",sans-serif;cursor:pointer}
      #${ADD_BUTTON_ID}:hover{background:#467bd1}
      #${ADD_BUTTON_ID}:disabled{opacity:.55;cursor:not-allowed}
      #${MARKET_NAV_ID}{position:fixed;z-index:2147482002;display:flex;box-sizing:border-box;align-items:center;gap:7px;min-height:40px;padding:5px 8px;border:1px solid var(--color-midnight-400,#505776);border-radius:0 0 5px 5px;background:var(--color-midnight-900,#151927);color:var(--color-neutral-100,#eee);box-shadow:0 7px 18px rgba(0,0,0,.38);font:inherit;font-size:calc(.6875rem * var(--mwi-ui-font-scale,1))}
      #${MARKET_NAV_ID} .mwi-sale-market-progress{flex:none;max-width:min(40vw,260px);overflow:hidden;text-overflow:ellipsis;color:var(--color-space-300,#9da9d0);white-space:nowrap}
      #${MARKET_NAV_ID} .mwi-sale-market-items{display:flex;min-width:0;flex:1;gap:4px;overflow-x:auto;padding:1px}
      #${MARKET_NAV_ID} .mwi-sale-market-item{position:relative;display:grid;flex:0 0 34px;place-items:center;width:34px;height:32px;padding:2px;border:1px solid var(--color-midnight-400,#505776);border-radius:4px;background:var(--color-midnight-700,#272d43);color:inherit;cursor:pointer}
      #${MARKET_NAV_ID} .mwi-sale-market-item[data-current="true"]{border-color:#e0bd70;background:#574b3a}
      #${MARKET_NAV_ID} .mwi-sale-market-item:hover{background:#495675}
      #${MARKET_NAV_ID} .mwi-sale-icon{display:grid;place-items:center;width:24px;height:24px;color:#e5d5a4;font-size:24px}
      #${MARKET_NAV_ID} .mwi-sale-icon svg{width:24px;height:24px}
      #${MARKET_NAV_ID} .mwi-sale-market-remove,#${MARKET_NAV_ID} .mwi-sale-market-next{flex:none;min-height:28px;padding:3px 9px;border:0;border-radius:4px;background:var(--color-space-600,#52649a);color:#fff;cursor:pointer;white-space:nowrap}
      #${MARKET_NAV_ID} button:disabled{opacity:.5;cursor:not-allowed}
      #${ROOT_ID}{--mwi-sale-tile-size:48px}
      #${ROOT_ID} .mwi-sale-icon-grid{display:grid;grid-template-columns:repeat(auto-fill,var(--mwi-sale-tile-size));gap:5px;max-height:43vh;overflow:auto;margin:8px 0;padding:3px;touch-action:pan-y;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}
      #${ROOT_ID} .mwi-sale-loot-lists{max-height:43vh;overflow:auto;margin:8px 0;touch-action:pan-y;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}
      #${ROOT_ID} .mwi-sale-loot-section h3{margin:2px 0;font-size:12px;line-height:1.4;font-weight:600;color:#c7d4ea}
      #${ROOT_ID} .mwi-sale-loot-section+.mwi-sale-loot-section{margin-top:8px;padding-top:6px;border-top:1px solid #42516b}
      #${ROOT_ID} .mwi-sale-loot-section .mwi-sale-icon-grid{max-height:none;overflow:visible;margin:4px 0}
      #${ROOT_ID} .mwi-sale-icon-tile{position:relative;box-sizing:border-box;min-width:0;width:var(--mwi-sale-tile-size);height:var(--mwi-sale-tile-size);border:1px solid #54678e;border-radius:6px;background:#202c4d}
      #${ROOT_ID} .mwi-sale-icon-tile[data-selected="true"]{border-color:#ffd98a;background:#35496d}
      #${ROOT_ID} .mwi-sale-icon-tile[data-status="success"]{border-color:#80bf91;background:#243d32}
      #${ROOT_ID} .mwi-sale-icon-tile[data-status="uncertain"]{border-color:#ff8e8e;background:#4d2935}
      #${ROOT_ID} .mwi-sale-icon-tile[data-status="skipped"]{border-color:#737d91;background:#292e3c}
      #${ROOT_ID} .mwi-sale-icon-tile[data-current="true"]{box-shadow:inset 0 0 0 1px #c1d6ff}
      #${ROOT_ID} .mwi-sale-icon-tile:focus-within{outline:2px solid #b3ceff;outline-offset:1px}
      #${ROOT_ID} .mwi-sale-tile-hit{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;margin:0}
      #${ROOT_ID} .mwi-sale-tile-hit .mwi-sale-icon{width:28px;height:28px;pointer-events:none}
      #${ROOT_ID} .mwi-sale-tile-hit input[type="checkbox"]{position:absolute;inset:0;box-sizing:border-box;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
      #${ROOT_ID} .mwi-sale-tile-hit input:disabled{cursor:default;pointer-events:none}
      #${ROOT_ID} .mwi-sale-tile-check{position:absolute;left:2px;top:2px;display:grid;place-items:center;width:12px;height:12px;border:1px solid #a7b8de;border-radius:3px;background:#18233d;color:white;font-size:11px;line-height:1;pointer-events:none}
      #${ROOT_ID} .mwi-sale-corner-count{position:absolute;bottom:0;right:0;z-index:1;max-width:100%;box-sizing:border-box;padding:0 3px;border-radius:4px 0 5px 0;background:rgba(12,20,39,.94);color:#ffe7aa;font-size:10px;line-height:12px;font-variant-numeric:tabular-nums;white-space:nowrap;text-align:right;pointer-events:none}
      #${ROOT_ID} .mwi-sale-icon-tile[data-locked="true"]{border-color:#d4b26c;background:#303245}
      #${ROOT_ID} .mwi-sale-tile-unlock{position:absolute;left:0;bottom:0;z-index:2;display:grid;place-items:center;box-sizing:border-box;width:20px;height:20px;min-width:0;min-height:0;margin:0;padding:2px;border:0;border-radius:4px;background:#253047;color:#ffd98a;cursor:pointer;touch-action:manipulation}
      #${ROOT_ID} .mwi-sale-tile-unlock:focus-visible{outline:2px solid #b3ceff;outline-offset:1px}
      #${MARKET_NAV_ID} .mwi-sale-stock-badge{bottom:0;right:0;top:auto}
      #${ROOT_ID} .mwi-sale-mobile-current{display:none;margin:4px 0;color:#bdcbea;font-size:11px;overflow-wrap:anywhere}
      #${ROOT_ID} .mwi-sale-mobile-current.mwi-sale-quote-current{display:block}
      #${ROOT_ID} .mwi-sale-mobile-current strong{display:block;color:#ffe0a5;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      #${ROOT_ID} .mwi-sale-mobile-current span{display:block}
      #${ROOT_ID} .mwi-sale-msg:empty{display:none}
      @media(max-width:580px){
        #${ROOT_ID}{--mwi-sale-tile-size:44px}
        #${ROOT_ID} .mwi-sale-card{padding:8px;padding-bottom:max(8px,env(safe-area-inset-bottom));font-size:12px}
        #${ROOT_ID} .mwi-sale-title{margin-bottom:3px}
        #${ROOT_ID} .mwi-sale-select-row{gap:4px;margin:4px 0}
        #${ROOT_ID} .mwi-sale-select-row button{min-height:30px;padding:3px 6px;touch-action:manipulation}
        #${ROOT_ID} .mwi-sale-icon-grid{gap:4px;margin:5px 0}
        #${ROOT_ID} .mwi-sale-more{margin-top:4px}
        #${BATCH_PANEL_ID}{padding:5px;margin:5px 0}
        #${BATCH_PANEL_ID} h3{margin-bottom:3px;font-size:12px}
        #${ROOT_ID} .mwi-sale-grid-help{display:none}
        #${ROOT_ID} .mwi-sale-row,#${BATCH_PANEL_ID} .mwi-batch-actions{position:sticky;bottom:0;background:#17243f;padding:4px 0;z-index:2}
      }
      @media(max-width:580px),(pointer:coarse){
        #${ROOT_ID} .mwi-sale-mobile-current{display:block;margin:4px 0;color:#bdcbea;font-size:11px;overflow-wrap:anywhere}
        #${ROOT_ID} .mwi-sale-mobile-current strong{display:block;color:#ffe0a5;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        #${ROOT_ID} .mwi-sale-mobile-current span{display:block}
      }
      @media(max-width:580px){#${MARKET_NAV_ID} .mwi-sale-market-remove{display:none}#${MARKET_NAV_ID} .mwi-sale-market-progress{font-size:11px}}
      .${INVENTORY_TOOLS_CLASS}{box-sizing:border-box;width:100%;padding:0 .5rem;margin:2px 0;color:inherit;font:inherit;font-size:12px;--mwi-inventory-size:48px}
      .${INVENTORY_TOOLS_CLASS} button{box-sizing:border-box;border:1px solid #738ab3;border-radius:4px;background:#344a79;color:#fff;font:inherit;cursor:pointer;min-height:28px;padding:3px 6px;touch-action:manipulation}
      .${INVENTORY_TOOLS_CLASS} button:disabled{opacity:.45;cursor:default}
      .mwi-inventory-toolbar{display:flex;gap:4px;align-items:center;min-width:0}
      .mwi-inventory-toolbar button{flex:1;min-width:0;font-size:12px;white-space:nowrap}
      .mwi-inventory-toolbar [data-inventory-action="open"]{background:#965116}
      .mwi-inventory-toolbar [data-inventory-action="sell"]{background:#276c63}
      .mwi-inventory-message,.mwi-inventory-detail{font-size:11px;color:#e8ca8f;overflow-wrap:anywhere;margin:4px 0}
      .mwi-inventory-message:empty{display:none}
      .${INVENTORY_TOOLS_CLASS} section{background:#17243f;color:#e5edff;border:1px solid #718bb5;border-radius:5px;padding:6px;margin:5px 0;font-size:11px;overflow-wrap:anywhere}
      .mwi-inventory-grid{display:grid;grid-template-columns:repeat(auto-fill,var(--mwi-inventory-size));gap:5px;margin:6px 0;padding:3px;max-height:36vh;overflow:auto;touch-action:pan-y;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}
      .${INVENTORY_TOOLS_CLASS} .mwi-inventory-tile{position:relative;display:grid;place-items:center;width:var(--mwi-inventory-size);height:var(--mwi-inventory-size);padding:0;background:#202c4d}
      .mwi-inventory-tile[aria-pressed="true"]{border-color:#ffd98a;background:#35496d}
      .mwi-inventory-tile[data-current="true"]{box-shadow:inset 0 0 0 1px #c1d6ff}
      .${INVENTORY_TOOLS_CLASS} .mwi-sale-icon{display:grid;place-items:center;width:28px;height:28px;flex:none}
      .${INVENTORY_TOOLS_CLASS} .mwi-sale-icon svg{width:100%;height:100%}
      .mwi-inventory-check{position:absolute;top:1px;left:1px;display:grid;place-items:center;width:12px;height:12px;border:1px solid #a7b8de;border-radius:3px;background:#18233d;font-size:10px;line-height:1}
      .mwi-inventory-count{position:absolute;bottom:0;right:0;max-width:100%;box-sizing:border-box;padding:0 2px;border-radius:4px;background:#10182c;color:#ffe7aa;font-size:10px;line-height:12px;font-variant-numeric:tabular-nums;white-space:nowrap;text-align:right}
      .mwi-inventory-actions{display:flex;gap:4px;flex-wrap:wrap;margin-top:5px}
      .${INVENTORY_TOOLS_CLASS} .mwi-inventory-confirm{flex:1;background:#346444;border-color:#80bf91}
      [data-mwi-sale-inventory-tile]{position:relative!important}
      [data-mwi-sale-inventory-tile]>.mwi-inventory-pick{position:absolute;top:2px;left:2px;z-index:9;display:grid;place-items:center;box-sizing:border-box;width:16px;height:16px;border:1px solid #8b9bbb;border-radius:4px;background:#18233d;pointer-events:none}
      .mwi-inventory-pick[aria-checked="true"]{border-color:#b9d4ff;background:#356bba}
      .mwi-inventory-pick:focus-visible{outline:2px solid #b3ceff;outline-offset:1px}
      @media(max-width:580px){.${INVENTORY_TOOLS_CLASS}{--mwi-inventory-size:44px;padding:0 3px}.mwi-inventory-grid{gap:4px;max-height:32vh}.mwi-inventory-toolbar button{padding:3px 2px;font-size:11px;min-height:30px}}
      #${INVENTORY_DIALOG_ID}{box-sizing:border-box;position:fixed;inset:0;margin:auto;width:min(740px,calc(100vw - 20px));max-height:88vh;max-height:calc(100dvh - 24px);padding:0;border:1px solid #8199cc;border-radius:10px;background:#17243f;color:#eef2ff;box-shadow:0 10px 40px #0009;font:13px/1.5 system-ui,-apple-system,sans-serif;--mwi-inventory-size:48px;z-index:2147483647}
      #${INVENTORY_DIALOG_ID}:not([open]){display:none}
      #${INVENTORY_DIALOG_ID}[open]{display:flex;flex-direction:column}
      #${INVENTORY_DIALOG_ID}::backdrop{background:rgba(0,0,0,.62)}
      #${INVENTORY_DIALOG_ID}>header{display:flex;align-items:center;justify-content:space-between;gap:10px;flex:none;padding:10px 12px;border-bottom:1px solid #536488}
      #${INVENTORY_DIALOG_ID} h2{font-size:16px;margin:0}
      #${INVENTORY_DIALOG_ID} button{box-sizing:border-box;min-height:30px;padding:4px 8px;border:1px solid #738ab3;border-radius:5px;background:#344a79;color:#fff;font:inherit;cursor:pointer;touch-action:manipulation}
      #${INVENTORY_DIALOG_ID} button:disabled{opacity:.45;cursor:default}
      #${INVENTORY_DIALOG_ID} [data-inventory-dialog-close]{flex:none;min-width:32px;font-size:20px;line-height:1}
      #${INVENTORY_DIALOG_ID} .mwi-inventory-dialog-body{min-height:0;overflow:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;padding:10px 12px;padding-bottom:max(10px,env(safe-area-inset-bottom));overflow-wrap:anywhere}
      #${INVENTORY_DIALOG_ID} .mwi-inventory-grid{max-height:24vh}
      #${INVENTORY_DIALOG_ID} .mwi-inventory-tile{position:relative;display:grid;place-items:center;width:var(--mwi-inventory-size);height:var(--mwi-inventory-size);padding:0;background:#202c4d}
      #${INVENTORY_DIALOG_ID} .mwi-sale-icon{display:grid;place-items:center;width:28px;height:28px;flex:none}
      #${INVENTORY_DIALOG_ID} .mwi-sale-icon svg{width:100%;height:100%}
      #${INVENTORY_DIALOG_ID} .mwi-inventory-summary{margin:0 0 8px;color:#e8ca8f}
      #${INVENTORY_DIALOG_ID} .mwi-inventory-actions{position:sticky;bottom:-10px;z-index:3;background:#17243f;padding:8px 0 3px}
      #${INVENTORY_DIALOG_ID} .mwi-inventory-confirm{flex:1;background:#346444;border-color:#80bf91}
      @media(max-width:580px){#${INVENTORY_DIALOG_ID}{--mwi-inventory-size:44px;font-size:12px}#${INVENTORY_DIALOG_ID} .mwi-inventory-dialog-body{padding:8px}#${INVENTORY_DIALOG_ID}>header{padding:8px}#${INVENTORY_DIALOG_ID} h2{font-size:14px}}
      #${INVENTORY_NOTICE_ID}{position:fixed;top:calc(env(safe-area-inset-top,0px) + 12px);left:50%;transform:translateX(-50%);z-index:2147483647;box-sizing:border-box;width:min(340px,calc(100vw - 24px));padding:7px 44px 7px 10px;border:1px solid #a5b6e9;border-radius:3px;background:rgba(54,73,131,.97);box-shadow:inset 0 0 0 2px #ffffff13,0 3px 12px #0006;color:#f3f5ff;text-align:center;font:13px/1.45 system-ui,-apple-system,sans-serif;overflow-wrap:anywhere}
      #${INVENTORY_NOTICE_ID} strong{display:block;font-weight:600}
      #${INVENTORY_NOTICE_ID}[data-warning="true"]{border-color:#e2b781}
      #${INVENTORY_NOTICE_ID} button{font:inherit;cursor:pointer;touch-action:manipulation;border:1px solid #9badde;border-radius:3px;background:#344a79;color:#fff;padding:2px 4px}
      #${INVENTORY_NOTICE_ID} .mwi-inventory-notice-close{position:absolute;right:4px;top:4px;min-width:30px;min-height:28px;padding:2px}
      #${INVENTORY_NOTICE_ID} button:disabled{opacity:.55;cursor:default}
    `;
    if (!style.isConnected) document.head.appendChild(style);
  }

  function placeWidget(root) {
    if (!root) return;
    const viewport = window.visualViewport;
    const x = viewport?.offsetLeft || 0, y = viewport?.offsetTop || 0;
    const viewWidth = viewport?.width || window.innerWidth;
    const viewHeight = viewport?.height || window.innerHeight;
    const toggleSize = TOGGLE_SIZE;
    root.style.width = `${toggleSize}px`;
    root.style.height = `${toggleSize}px`;
    state.position.x = Math.max(x + 8, Math.min(x + viewWidth - toggleSize - 8, state.position.x));
    state.position.y = Math.max(y + 8, Math.min(y + viewHeight - toggleSize - 8, state.position.y));
    root.style.left = `${state.position.x}px`;
    root.style.top = `${state.position.y}px`;
    const panel = root.querySelector(".mwi-sale-card");
    if (!panel) return;
    const available = Math.max(48, viewHeight - 16);
    const cardHeight = viewWidth <= 580 ? available : Math.min(available, viewHeight * .82);
    panel.style.width = `${Math.max(48, Math.min(530, viewWidth - 16))}px`;
    panel.style.maxHeight = `${cardHeight}px`;
    const grid = panel.querySelector(".mwi-sale-loot-lists") || panel.querySelector(".mwi-sale-icon-grid");
    if (grid) {
      // Allocate actual remaining height after controls/status, including when
      // settings open or the on-screen keyboard changes the visual viewport.
      const scrollTop = grid.scrollTop;
      grid.style.maxHeight = "none";
      const chromeHeight = panel.scrollHeight - grid.getBoundingClientRect().height;
      const minimum = (viewWidth <= 580 ? 36 : 40) + 6;
      const limit = viewWidth <= 580 ? cardHeight : Math.min(cardHeight, viewHeight * .43);
      grid.style.maxHeight = `${Math.max(minimum, Math.min(limit, cardHeight - chromeHeight - 2))}px`;
      grid.scrollTop = scrollTop;
    }
    const { width, height } = panel.getBoundingClientRect();
    const left = Math.max(x + 8, Math.min(x + viewWidth - width - 8, state.position.x + toggleSize - width));
    const top = state.position.y >= y + height + 16
      ? state.position.y - height - 8
      : Math.min(y + viewHeight - height - 8, state.position.y + toggleSize + 8);
    panel.style.left = `${left}px`;
    panel.style.top = `${Math.max(y + 8, top)}px`;
  }

  function bindToggleDrag(root) {
    const toggle = root.querySelector(".mwi-sale-toggle");
    let drag = null;
    toggle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      drag = {
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: state.position.x,
        originY: state.position.y,
        moved: false,
      };
      try { toggle.setPointerCapture?.(event.pointerId); } catch (_) { /* Older mobile WebViews. */ }
    });
    toggle.addEventListener("pointermove", (event) => {
      if (!drag || drag.id !== event.pointerId) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) < 5) return;
      drag.moved = true;
      state.position.x = drag.originX + dx;
      state.position.y = drag.originY + dy;
      placeWidget(root);
    });
    const finish = (event) => {
      if (!drag || drag.id !== event.pointerId) return;
      if (drag.moved) {
        state.suppressClickUntil = Date.now() + 350;
        saveState();
      }
      drag = null;
    };
    toggle.addEventListener("pointerup", finish);
    toggle.addEventListener("pointercancel", finish);
    toggle.addEventListener("click", () => {
      if (Date.now() < state.suppressClickUntil) return;
      state.expanded = !state.expanded;
      render();
    });
  }

  function updateBatchTotals() {
    if (batch.source === "inventory") { renderInventoryOperation(); return; }
    const panel = document.getElementById(BATCH_PANEL_ID);
    if (!panel || batch.phase !== "preview") return;
    const inventory = getInventoryCounts();
    clearHiddenSelections(inventory);
    const selected = batch.rows.filter((row) => row.selected && row.status === "ready" && hasVisibleStock(row, inventory));
    const slots = freeListingSlots(batch.core);
    const capacityProblem = slots == null || selected.length > slots;
    const invalid = selected.some((row) => row.quantityError);
    const total = selected.reduce((sum, row) => sum + BigInt(row.estimatedNet), 0n);
    const summary = panel.querySelector("[data-batch-total]");
    if (summary) summary.textContent = `已选 ${selected.length} 项 · 全部成交后预计税后 ${total.toLocaleString("zh-CN")} · 剩余槽位 ${slots ?? "未知"}${capacityProblem ? "；槽位不足，请减少勾选" : ""}${invalid ? "；请修正数量" : ""}`;
    const confirm = panel.querySelector('[data-batch="confirm"]');
    if (confirm) {
      confirm.disabled = !selected.length || capacityProblem || invalid || !!state.pendingTrade;
      confirm.textContent = `确认上架 ${selected.length} 项`;
    }
  }

  function itemQuantityText(value) {
    if (value == null || !Number.isFinite(Number(value))) return "—";
    const count = Number(value);
    for (const [scale, suffix] of [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]]) {
      if (count >= scale) return `${Math.floor(count / scale)}${suffix}`;
    }
    return String(count);
  }

  function iconTileMarkup(item, index, inventory, row = null) {
    if (!hasVisibleStock(item, inventory)) return "";
    const key = itemKey(item);
    const locked = state.keepKeys.has(key);
    const selected = !locked && (row ? row.selected : state.selectedKeys.has(key));
    const selectable = !locked && (row ? batch.phase === "preview" && row.status === "ready" : !state.busy);
    const hasPlannedQuantity = row && !row.quantityError && Number.isFinite(row.quantity) && row.quantity > 0;
    const count = hasPlannedQuantity ? row.quantity : inventoryQuantity(item, inventory);
    const approximate = !hasPlannedQuantity && inventory?.approximateKeys?.has(key);
    const title = [item.name, `库存 ${inventoryText(item, inventory)}`,
      row ? `本次数量 ${row.quantity ? row.quantity.toLocaleString("zh-CN") : "—"} · 单价 ${row.price ? row.price.toLocaleString("zh-CN") : "—"}` : `待售掉落 ${item.count}`,
      row?.actualCoins != null ? `实收 ${row.actualCoins.toLocaleString("zh-CN")}`
        : row?.estimatedNet != null ? `全部成交后预计税后 ${row.estimatedNet.toLocaleString("zh-CN")}` : "",
      row?.askPrice != null ? `当前显示：左一 ${row.askPrice.toLocaleString("zh-CN")} × ${row.askQuantity.toLocaleString("zh-CN")}；右一 ${row.bidPrice == null ? "无买单" : `${row.bidPrice.toLocaleString("zh-CN")} × ${row.bidQuantity.toLocaleString("zh-CN")}`}` : "",
      row?.reason || (state.keepKeys.has(key) ? "已锁定" : "点击勾选；右键查看市场；点击上架后读取报价")].join("\n");
    return `<div class="mwi-sale-icon-tile" role="group" tabindex="${selectable ? -1 : 0}" aria-label="${escapeHtml(item.name)}" data-tile-key="${escapeHtml(key)}" data-tile-index="${index}" data-selected="${!!selected}" data-locked="${locked}" data-status="${row?.status || "idle"}" data-current="${getCurrent() && itemKey(getCurrent()) === key}" title="${escapeHtml(title)}">
      <label class="mwi-sale-tile-hit">${iconMarkup(item)}<input type="checkbox" ${row ? `data-row="${index}"` : `data-select-key="${escapeHtml(key)}"`} aria-label="选择 ${escapeHtml(item.name)}" ${selected ? "checked" : ""} ${selectable ? "" : "disabled"}>
      <span class="mwi-sale-tile-check" aria-hidden="true">${selected ? "✓" : ""}</span></label>
      <span class="mwi-sale-corner-count" aria-label="${row ? "本次数量" : "库存数量"} ${count == null ? "未确认" : count}">${approximate ? "≈" : ""}${itemQuantityText(count)}</span>
      ${locked ? `<button type="button" class="mwi-sale-tile-unlock" data-unlock-key="${escapeHtml(key)}" aria-label="解锁 ${escapeHtml(item.name)}" title="已锁定；点击手动解锁 ${escapeHtml(item.name)}" ${(state.busy && (batch.source !== "queue" || batch.phase !== "preview")) ? "disabled" : ""}><svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.5" fill="currentColor"/><path d="M5 7V5a3 3 0 016 0v2" fill="none" stroke="currentColor" stroke-width="1.7"/></svg></button>` : ""}
      </div>`;
  }

  function bindIconInputs(root, inBatch = false) {
    root.querySelectorAll("[data-unlock-key]").forEach((button) => button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      setQueueLock([button.dataset.unlockKey], false);
    }));
    root.querySelectorAll(".mwi-sale-icon-tile").forEach((tile) => {
      const chooseCurrent = () => {
        const index = state.queue.findIndex((item) => itemKey(item) === tile.dataset.tileKey);
        if (index >= 0) state.current = index;
        syncCurrentItemActions();
      };
      tile.addEventListener("click", chooseCurrent);
      tile.addEventListener("focusin", chooseCurrent);
      if (!inBatch && tile.dataset.locked !== "true") {
        tile.addEventListener("contextmenu", async event => {
          if (state.busy) return;
          const key = tile.dataset.tileKey;
          const item = state.queue.find(candidate => itemKey(candidate) === key);
          if (!item || state.keepKeys.has(key) || !hasVisibleStock(item, getInventoryCounts())) return;
          event.preventDefault();
          event.stopPropagation();
          const characterKey = state.characterKey;
          try {
            // Navigate only; do not toggle selection or start a sale session.
            const opened = await openMarketplace(item);
            if (!opened && state.characterKey === characterKey) setMessage(`无法打开：${item.name}，请先手动进入市场。`, 3500);
          } catch (error) {
            if (state.characterKey === characterKey) setMessage(`打开市场失败：${error.message}`, 3500);
          }
        });
      }
    });
    root.querySelectorAll(inBatch ? "input[data-row]" : "input[data-select-key]").forEach((input) => input.addEventListener("change", () => {
      const item = inBatch ? batch.rows[Number(input.dataset.row)] : state.queue.find((candidate) => itemKey(candidate) === input.dataset.selectKey);
      if (!item || (inBatch && batch.phase !== "preview")) return;
      setQueueItemSelected(item, input.checked);
      const tile = input.closest(".mwi-sale-icon-tile");
      tile.dataset.selected = String(input.checked);
      tile.querySelector(".mwi-sale-tile-check").textContent = input.checked ? "✓" : "";
      const current = state.queue.findIndex((candidate) => itemKey(candidate) === itemKey(item));
      if (current >= 0) state.current = current;
      syncCurrentItemActions();
      if (inBatch) updateBatchTotals();
    }));
  }

  function syncCurrentItemActions() {
    const root = document.getElementById(ROOT_ID);
    const item = getCurrent();
    const key = item ? itemKey(item) : "";
    const row = batch.source === "queue" ? batch.rows.find((candidate) => itemKey(candidate) === key) : null;
    const quantityButton = root?.querySelector('[data-action="edit-quantity"]');
    const lockButton = root?.querySelector('[data-action="lock-selected"]');
    if (quantityButton) {
      quantityButton.disabled = batch.source !== "queue" || batch.phase !== "preview" || row?.status !== "ready";
      quantityButton.title = item ? `修改 ${item.name} 的本次出售数量` : "请先选择物品";
    }
    if (lockButton) lockButton.disabled = !selectedQueueItems().length || (state.busy && (batch.source !== "queue" || batch.phase !== "preview"));
    for (const tile of root?.querySelectorAll(".mwi-sale-icon-tile") || []) {
      const current = String(tile.dataset.tileKey === key);
      if (tile.dataset.current !== current) tile.dataset.current = current;
    }
    const caption = root?.querySelector("[data-mobile-current]");
    if (caption) {
      const inventory = getInventoryCounts();
      const amount = row?.quantity > 0 ? `本次 ${row.quantity.toLocaleString("zh-CN")}` : item ? `库存 ${inventoryText(item, inventory)}` : "";
      const values = item ? [
        `${item.name} · ${amount}`,
        row?.price > 0 ? `单价 ${row.price.toLocaleString("zh-CN")} · 预计税后 ${row.estimatedNet?.toLocaleString("zh-CN") ?? "—"}`
          : row ? "暂未生成可提交报价，原因见下方" : "点击上架后查价，默认出售全部准确库存",
        row?.status === "skipped" ? `无法自动上架：${row.reason}` : row?.reason || (state.keepKeys.has(key) ? "已锁定" : ""),
      ] : ["请选择物品", "", ""];
      let changed = false;
      [...caption.children].forEach((node, index) => {
        if (node.textContent !== values[index]) { node.textContent = values[index]; changed = true; }
      });
      if (changed) placeWidget(root);
    }
    syncListingAction();
  }

  function editCurrentQuantity() {
    if (batch.phase !== "preview") return;
    const item = getCurrent();
    const row = item && batch.rows.find((candidate) => itemKey(candidate) === itemKey(item));
    if (!row || row.status !== "ready") return;
    const input = window.prompt(`${row.name}：本次出售数量（准确库存 ${row.stock.toLocaleString("zh-CN")}）`, String(row.quantity));
    if (input == null) return;
    const value = Number(input.trim());
    try {
      if (!/^\d+$/.test(input.trim()) || !Number.isSafeInteger(value) || value <= 0 || value > row.stock) throw new Error("请输入不超过准确库存的正整数");
      Object.assign(row, quoteTrade(row, row.books, value));
      row.quantity = value;
      row.quantityError = "";
      renderBatchPanel();
    } catch (error) { setMessage(error.message, 4000); }
  }

  function setQueueLock(keys, locked) {
    if ((state.busy && batch.source !== "queue") || (state.busy && batch.phase !== "preview")) return;
    const targets = [...new Set(keys)];
    if (!targets.length) return;
    const previous = { keep: new Set(state.keepKeys), selected: new Set(state.selectedKeys), seen: new Set(state.selectionSeen), inventory: new Map(inventoryTools.selected) };
    for (const key of targets) {
      if (locked) {
        state.keepKeys.add(key);
        state.selectedKeys.delete(key);
        state.selectionSeen.add(key);
        inventoryTools.selected.delete(key);
      } else {
        state.keepKeys.delete(key);
        state.selectionSeen.delete(key);
      }
    }
    try { saveState(); }
    catch (_) {
      state.keepKeys = previous.keep;
      state.selectedKeys = previous.selected;
      state.selectionSeen = previous.seen;
      inventoryTools.selected = previous.inventory;
      setMessage("锁定设置保存失败，请重试。", 5000);
      return;
    }
    if (batch.phase === "preview") closeBatch();
    setMessage(locked ? `已锁定 ${targets.length} 项，点物品左下锁标可手动解锁。` : "已解锁，合格物品恢复可选。", 4000);
  }

  function idleIconGridMarkup(inventory) {
    const groups = [
      { title: "未锁定战利品", entries: [] },
      { title: "锁定战利品", entries: [] },
    ];
    for (const entry of visibleQueueEntries(inventory)) {
      groups[state.keepKeys.has(itemKey(entry.item)) ? 1 : 0].entries.push(entry);
    }
    return `<div class="mwi-sale-loot-lists">${groups.map(({ title, entries }) =>
      `<section class="mwi-sale-loot-section" aria-label="${title}"><h3>${title}（${entries.length}）</h3>${entries.length
        ? `<div class="mwi-sale-icon-grid">${entries.map(({ item, index }) => iconTileMarkup(item, index, inventory)).join("")}</div>`
        : '<div class="mwi-sale-batch-note">暂无物品</div>'}</section>`
    ).join("")}</div>`;
  }

  function renderBatchPanel() {
    if (batch.source === "inventory") { syncInventoryTools(); return; }
    const panel = document.getElementById(BATCH_PANEL_ID);
    if (!panel) return;
    if (batch.phase === "idle") { panel.innerHTML = ""; return; }
    const oldScrollTop = panel.querySelector(".mwi-batch-scroll")?.scrollTop || 0;
    const preview = batch.phase === "preview";
    const working = ["preparing", "running"].includes(batch.phase);
    const inventory = getInventoryCounts();
    applyStockValueOrder(inventory);
    panel.innerHTML = `<section aria-label="智能出售图标">
      <h3>${preview ? "核对后一次确认" : batch.phase === "preparing" ? "读取报价中" : batch.phase === "running" ? "正在处理" : "处理结果"}</h3>
      <div class="mwi-batch-note mwi-sale-grid-help">默认全选合格物品，点图标可取消；左上角显示勾选，右下角为本次数量。数量默认全部准确库存，可用预览中的“修改数量”按钮调整。</div>
      <div class="mwi-batch-scroll mwi-sale-icon-grid">${batch.rows.map((row, index) => iconTileMarkup(row, index, inventory, row)).join("")}</div>
      <div class="mwi-sale-mobile-current mwi-sale-quote-current" data-mobile-current aria-live="polite"><strong></strong><span></span><span></span></div>
      ${preview ? '<div class="mwi-batch-note" data-batch-total></div>' : ""}
      <div class="mwi-batch-note mwi-batch-warn" role="status">${escapeHtml(batch.summary)}</div>
      <div class="mwi-batch-actions">
        ${working ? `<button type="button" data-batch="stop" ${batch.stopped ? "disabled" : ""}>${batch.stopped ? "正在停止…" : "停止后续操作"}</button>` : '<button type="button" data-batch="back">返回选择</button><button type="button" data-batch="list" title="点击后读取所选物品的当前价格">上架</button>'}
        ${preview ? '<button type="button" data-action="edit-quantity">修改数量</button><button type="button" class="mwi-batch-execute" data-batch="confirm">确认上架</button>' : ""}
      </div></section>`;
    bindIconInputs(panel, true);
    panel.querySelector('[data-action="edit-quantity"]')?.addEventListener("click", editCurrentQuantity);
    panel.querySelectorAll("[data-batch]").forEach((button) => button.addEventListener("click", () => {
      if (button.dataset.batch === "confirm") executeBatch();
      if (button.dataset.batch === "stop") stopBatch();
      if (button.dataset.batch === "back") closeBatch();
      if (button.dataset.batch === "list") startListing();
    }));
    panel.querySelector(".mwi-batch-scroll").scrollTop = oldScrollTop;
    updateBatchTotals();
    syncCurrentItemActions();
    placeWidget(document.getElementById(ROOT_ID));
  }

  function render() {
    installStyle();
    let root = document.getElementById(ROOT_ID);
    if (!root) { root = document.createElement("div"); root.id = ROOT_ID; document.body.appendChild(root); }
    const oldScroll = root.querySelector(".mwi-sale-card")?.scrollTop || 0;
    const oldBatchScroll = root.querySelector(".mwi-batch-scroll")?.scrollTop || 0;
    const oldLootScroll = root.querySelector(".mwi-sale-loot-lists")?.scrollTop || 0;
    const moreOpen = !!root.querySelector(".mwi-sale-more")?.open;
    const inventory = getInventoryCounts();
    applyStockValueOrder(inventory);
    const current = getCurrent();
    const working = ["preparing", "running"].includes(batch.phase) || (batch.source === "inventory" && state.busy);
    const hasBatch = batch.source === "queue" && batch.phase !== "idle";
    syncDefaultQueueSelection(inventory);
    clearHiddenSelections(inventory);
    const visibleCount = visibleQueueEntries(inventory).length;
    inventoryVisibility = inventoryVisibilityKey(inventory);
    const valuation = queueValuation(inventory);
    root.innerHTML = `<button class="mwi-sale-toggle" type="button" aria-label="市场伴侣，点击展开或收起，拖动移动" aria-expanded="${state.expanded}" data-open="${state.expanded}">
      ${current ? iconMarkup(current, "mwi-sale-bubble-icon") : '<span class="mwi-sale-bubble-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6l-1 7 4 4v2H6v-2l4-4-1-7Z"/><path d="M12 16v5"/></svg></span>'}
      ${visibleCount ? `<span class="mwi-sale-badge">${visibleCount}</span>` : ""}
      ${batch.source === "queue" && (working || batch.phase === "preview") ? `<span class="mwi-sale-work-badge">${batch.phase === "preview" ? "待确认" : batch.phase === "running" ? "处理中" : "读报价"}</span>` : ""}
      </button>
      ${state.expanded ? `<div class="mwi-sale-card"><div class="mwi-sale-title"><span>市场伴侣 · ${visibleCount} 项</span><button class="mwi-sale-close" type="button" data-action="collapse" aria-label="收起市场伴侣">×</button></div>
      <div class="mwi-sale-batch-note" data-collection-status role="status">${escapeHtml(collectionStatusText())}</div>
      <div class="mwi-sale-select-row"><button type="button" data-action="select-all" ${working ? "disabled" : ""}>全选</button><button type="button" data-action="select-invert" ${working ? "disabled" : ""}>反选</button><button type="button" data-action="select-none" aria-label="取消全选" ${working ? "disabled" : ""}>取消</button><button type="button" data-action="lock-selected" title="锁定已勾选物品，持续累计；手动解锁前不参与上架">锁定所选</button><button type="button" data-action="collect" aria-label="刷新累计战斗掉落" ${working || collection.pending ? "disabled" : ""}>刷新</button><button type="button" data-action="clear" aria-label="清空待售队列" ${batch.phase === "running" || (state.busy && batch.source !== "queue") || (state.busy && !["preparing", "preview"].includes(batch.phase)) || (!state.queue.length && !state.deferredLoot.length) ? "disabled" : ""}>清空</button></div>
      ${hasBatch ? `<div id="${BATCH_PANEL_ID}"></div>` : `${visibleCount ? idleIconGridMarkup(inventory) : '<div class="mwi-sale-batch-note">当前没有数量已确认且库存大于零的战利品。自动获取不会自动交易。</div>'}${visibleCount ? `<div class="mwi-sale-row"><button data-action="list" title="勾选物品后点击上架，才读取当前价格">上架</button></div>` : ""}`}
      ${state.pendingTrade ? `<div class="mwi-sale-pending">${escapeHtml(state.pendingTrade.name)} 的上次操作待核对。${state.pendingTrade.mode === "open" ? "请检查箱子、钥匙库存和原生开箱结果。" : "请检查我的挂单和成交记录。"}<button type="button" data-action="acknowledge-trade" ${state.busy ? "disabled" : ""}>已核对：解除保护并移除该项</button></div>` : ""}
      <details class="mwi-sale-more" ${moreOpen ? "open" : ""}><summary>设置与更多</summary>
      <div class="mwi-sale-policy"><label>排队比例 <input type="number" data-setting="ratioPercent" min="0" step="0.1" value="${state.settings.ratioPercent}" ${working ? "disabled" : ""}> %</label>
      <label><input type="checkbox" data-setting="autoCollect" ${state.settings.autoCollect ? "checked" : ""} ${working ? "disabled" : ""}>自动收集</label>
      <label><input type="checkbox" data-setting="marketHints" ${state.settings.marketHints ? "checked" : ""} ${working ? "disabled" : ""}>市场价格提示</label>
      <label title="已配置饮品库存低于此值时，技能名称和等级标红；0为关闭">饮品预警 <input type="number" data-setting="drinkWarningThreshold" min="0" step="1" value="${state.settings.drinkWarningThreshold}" ${working ? "disabled" : ""}></label></div>
      <div class="mwi-sale-batch-note">成交区间自动识别：有有效上下限时使用，没有时按盘口判断。${document.getElementById("mwi-market-tier-style") ? "检测到旧市场提示脚本：请停用旧脚本并刷新，再使用内置提示。" : ""}</div>
      <div class="mwi-sale-batch-note">最优价高于右一直接挂单；等于右一时，左一总量≥右一总量×${state.settings.ratioPercent}% 才挂右一，否则左一排队。</div>
      <div class="mwi-sale-batch-note" data-runtime-status>${escapeHtml(`v${VERSION} · ${executionSource} · ${coreReadSource} · 卷轴时间：${scrollExpiry?.status() || "初始化中"}`)}</div>
      <div class="mwi-sale-batch-note">${valuation ? `按已查价物品的买一估算库存税后 ${formatCoins(valuation.stockTotal)}；${valuation.unpriced} 项未计价，${valuation.unknownStock} 项库存未读。` : "点击上架查价后显示参考估值。"} 默认按已查价物品库存估值降序排列，未查价项置后；提交前会重新核对订单簿。</div></details>
      <div class="mwi-sale-msg" role="status">${escapeHtml(state.message || state.collectionError)}</div></div>` : ""}`;
    root.querySelectorAll("[data-action]").forEach((button) => button.addEventListener("click", () => {
      const action = button.dataset.action;
      if (action === "collapse") { state.expanded = false; render(); }
      if (action === "lock-selected") setQueueLock(selectedQueueItems().map(itemKey), true);
      if (action === "collect") addLootToQueue();
      if (action === "list") startListing();
      if (action === "select-all") changeQueueSelection("all");
      if (action === "select-invert") changeQueueSelection("invert");
      if (action === "select-none") changeQueueSelection("none");
      if (action === "clear") clearQueue();
      if (action === "acknowledge-trade") acknowledgePendingTrade();
    }));
    root.querySelector(".mwi-sale-more")?.addEventListener("toggle", () => placeWidget(root));
    if (!hasBatch) bindIconInputs(root);
    root.querySelectorAll("[data-setting]").forEach((input) => input.addEventListener("change", () => {
      if (working) return;
      const key = input.dataset.setting;
      const booleanSetting = ["autoCollect", "marketHints"].includes(key);
      const value = booleanSetting ? input.checked : Number(input.value);
      if (!booleanSetting && (!input.value.trim() || !Number.isFinite(value) || value < 0 ||
          (key === "drinkWarningThreshold" && !Number.isSafeInteger(value)))) {
        input.value = state.settings[key]; return;
      }
      state.settings[key] = value;
      if (key === "autoCollect" && value) collection.nextReadAt = 0;
      saveState();
      marketHints?.refresh();
      if (key === "drinkWarningThreshold") drinkWarning?.refresh();
      if (batch.phase === "preview") closeBatch();
      scheduleQueueRender();
    }));
    bindToggleDrag(root);
    placeWidget(root);
    syncBattleAddButton();
    syncMarketSaleNav();
    renderBatchPanel();
    syncCurrentItemActions();
    const card = root.querySelector(".mwi-sale-card");
    if (card) card.scrollTop = oldScroll;
    const lootLists = root.querySelector(".mwi-sale-loot-lists");
    if (lootLists) lootLists.scrollTop = oldLootScroll;
    const scroll = root.querySelector(".mwi-batch-scroll");
    if (scroll) scroll.scrollTop = oldBatchScroll;
    syncInventoryTools();
  }

  function syncBattleAddButton() {
    const anchor = [...document.querySelectorAll('[class*="BattlePanel_lootedItems"]')].find(visible);
    let button = document.getElementById(ADD_BUTTON_ID);
    if (!anchor) {
      button?.remove();
      return;
    }
    if (!button) {
      button = document.createElement("button");
      button.id = ADD_BUTTON_ID;
      button.type = "button";
      button.addEventListener("click", addLootToQueue);
    }
    const blocked = ["preparing", "running"].includes(batch.phase) || (state.busy && batch.source !== "queue") || !!collection.pending;
    if (button.disabled !== blocked) button.disabled = blocked;
    const label = collection.pending ? "正在获取累计战利品…" : blocked ? "战利品处理中…" : "⚔️ 战后处理 · 获取累计战利品";
    if (button.textContent !== label) button.textContent = label;
    if (anchor.nextElementSibling !== button) anchor.insertAdjacentElement("afterend", button);
  }

  function marketContainerFor(panel) {
    return panel?.closest('[class*="MainPanel_marketplaceModalContainer"], [class*="MainPanel_subPanelContainer"]') || null;
  }

  function watchMarketVisibility(panels) {
    const containers = [...new Set(panels.map(marketContainerFor).filter(Boolean))];
    if (containers.length === observedMarketContainers.length
      && containers.every((container) => observedMarketContainers.includes(container))) return;
    marketVisibilityObserver?.disconnect();
    if (!marketVisibilityObserver) {
      marketVisibilityObserver = new MutationObserver(() => syncMarketSaleNav());
    }
    for (const container of containers) {
      marketVisibilityObserver.observe(container, {
        attributes: true,
        attributeFilter: ["class", "style", "hidden", "aria-hidden"],
      });
    }
    observedMarketContainers = containers;
  }

  function isMarketPanelOpen(panel) {
    const container = marketContainerFor(panel);
    if (!container || container.closest('[class*="MainPanel_hidden"]')) return false;
    const style = getComputedStyle(container);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
    const rect = container.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0
      && rect.right > 0 && rect.bottom > 0
      && rect.left < window.innerWidth && rect.top < window.innerHeight
      && visible(panel);
  }

  function syncMarketSaleNav(inventory = getInventoryCounts()) {
    const allPanels = [...document.querySelectorAll('[class*="MarketplacePanel_marketplacePanel"]')];
    watchMarketVisibility(allPanels);
    const panel = allPanels.find((candidate) =>
      candidate.closest('[class*="MainPanel_marketplaceModal__"]') && isMarketPanelOpen(candidate));
    let nav = document.getElementById(MARKET_NAV_ID);
    const entries = visibleQueueEntries(inventory);
    if (!saleMarketSession || !entries.length) {
      nav?.remove();
      return;
    }
    if (!panel) {
      nav?.remove();
      const graceMs = saleMarketModalSeen ? 600 : 3000;
      if (Date.now() - saleMarketSessionStartedAt > graceMs) {
        saleMarketSession = false;
        saleMarketModalSeen = false;
      }
      return;
    }
    saleMarketModalSeen = true;

    if (!nav) {
      nav = document.createElement("div");
      nav.id = MARKET_NAV_ID;
      document.body.appendChild(nav);
    }
    const valuation = queueValuation(inventory);
    const signature = JSON.stringify({
      current: state.current,
      busy: state.busy,
      queue: entries.map(({ item: { itemHrid, enhancementLevel, name, count, iconHref }, index }) =>
        [index, itemHrid, enhancementLevel, name, count, iconHref,
          inventoryText({ itemHrid, enhancementLevel }, inventory),
          bestBid({ itemHrid, enhancementLevel })]),
    });
    if (nav.dataset.signature !== signature) {
      nav.innerHTML = `
        <span class="mwi-sale-market-progress" title="${valuation ? `掉落税后 ${valuation.dropTotal.toLocaleString("zh-CN")}；库存税后 ${valuation.stockTotal.toLocaleString("zh-CN")} 金币${valuation.unknownStock ? `（${valuation.unknownStock} 件库存未知，仅已知部分）` : ""}；${valuation.unpriced} 件未计价` : "尚未上架查价"}">待售 ${entries.length}${valuation ? ` · 掉落 ${formatCoins(valuation.dropTotal)} / 库存 ${valuation.unknownStock ? "已知 " : ""}${valuation.approximateStock ? "≈" : ""}${formatCoins(valuation.stockTotal)}` : ""}</span>
        <div class="mwi-sale-market-items">${entries.map(({ item, index }) =>
          `<button class="mwi-sale-market-item" type="button" data-index="${index}" data-current="${index === state.current}" title="${escapeHtml(item.name)} · 掉落 ${item.count} · 库存 ${inventoryText(item, inventory)} · 右卖 ${bestBidLabel(item)} · 掉落税后 ${netUnitPrice(item) == null ? "—" : formatCoins(netUnitPrice(item) * item.count)} · 库存税后 ${netUnitPrice(item) == null || inventoryQuantity(item, inventory) == null ? "—" : `${inventory?.approximateKeys?.has(itemKey(item)) ? "≈" : ""}${formatCoins(netUnitPrice(item) * inventoryQuantity(item, inventory))}`}" ${state.busy ? "disabled" : ""}>${iconMarkup(item)}<span class="mwi-sale-stock-badge">${inventoryShortText(item, inventory)}</span></button>`
        ).join("")}</div>
        <button class="mwi-sale-market-remove" type="button" ${state.busy ? "disabled" : ""}>删除当前</button>
        <button class="mwi-sale-market-next" type="button" ${state.busy || entries.length < 2 ? "disabled" : ""}>下一项 ›</button>
      `;
      nav.querySelectorAll(".mwi-sale-market-item").forEach((button) => {
        button.addEventListener("click", () => selectAndOpenMarket(Number(button.dataset.index) || 0));
      });
      nav.querySelector(".mwi-sale-market-remove").addEventListener("click", removeCurrent);
      nav.querySelector(".mwi-sale-market-next").addEventListener("click", () => moveCurrent(1));
      nav.dataset.signature = signature;
    }

    const marketRect = (panel.closest('[class*="MainPanel_marketplaceModal__"]')
      || panel.closest('[class*="Modal_modalContainer"]') || panel).getBoundingClientRect();
    const purchaseNav = document.getElementById("mwitools-procurement-market-nav");
    const purchaseRect = purchaseNav && visible(purchaseNav) ? purchaseNav.getBoundingClientRect() : null;
    const reference = purchaseRect && Math.abs(purchaseRect.left - marketRect.left) < 80
      ? purchaseRect : null;
    const width = reference?.width || marketRect.width;
    const left = reference?.left ?? marketRect.left;
    nav.style.left = `${Math.max(0, left)}px`;
    nav.style.width = `${Math.min(width, window.innerWidth - Math.max(0, left))}px`;
    const height = nav.offsetHeight || 40;
    const desiredTop = reference?.bottom ?? marketRect.bottom;
    nav.style.top = `${window.innerHeight - desiredTop >= height
      ? desiredTop
      : reference
        ? Math.max(0, reference.top - height)
        : Math.max(0, marketRect.bottom - height)}px`;
  }

  function refreshInventoryDisplay() {
    const inventory = getInventoryCounts();
    const selectionChanged = syncDefaultQueueSelection(inventory);
    const orderChanged = applyStockValueOrder(inventory);
    clearHiddenSelections(inventory);
    if (selectionChanged || orderChanged || inventoryVisibilityKey(inventory) !== inventoryVisibility) { render(); return; }
    const current = getCurrent();
    const root = document.getElementById(ROOT_ID);
    if (batch.phase === "idle") {
      for (const tile of root?.querySelectorAll(".mwi-sale-icon-tile") || []) {
        const item = state.queue.find((candidate) => itemKey(candidate) === tile.dataset.tileKey);
        if (!item) continue;
        const badge = tile.querySelector(".mwi-sale-corner-count");
        const count = inventoryQuantity(item, inventory);
        const label = `${inventory?.approximateKeys?.has(itemKey(item)) ? "≈" : ""}${itemQuantityText(count)}`;
        if (badge && badge.textContent !== label) {
          badge.textContent = label;
          badge.setAttribute("aria-label", `库存数量 ${count == null ? "未确认" : count}`);
        }
      }
    }
    const currentStock = root?.querySelector(".mwi-sale-current-stock");
    if (current && currentStock) {
      const value = inventoryText(current, inventory);
      if (currentStock.textContent !== value) currentStock.textContent = value;
    }
    for (const tile of root?.querySelectorAll(".mwi-sale-tile") || []) {
      const item = state.queue[Number(tile.dataset.index)];
      if (!item) continue;
      const badge = tile.querySelector(".mwi-sale-stock-badge");
      const short = inventoryShortText(item, inventory);
      if (badge && badge.textContent !== short) badge.textContent = short;
      const title = `${item.name} · 战斗掉落 ${item.count} · 库存 ${inventoryText(item, inventory)}`;
      if (tile.title !== title) tile.title = title;
    }
    syncMarketSaleNav(inventory);
    syncCurrentItemActions();
  }

  function serviceQueue() {
    try {
      if (getCharacterKey() !== state.characterKey) {
        if (state.busy) { stopBatch(); return; }
        clearTimeout(queueRenderTimer);
        clearTimeout(state.messageTimer);
        disconnectCollection();
        corePath = null;
        lastItemSourceSearch = 0;
        cachedInventorySource = null;
        cachedInventoryCounts = null;
        saleMarketSession = false;
        marketData = null;
        state.message = "";
        Object.assign(batch, { phase: "idle", source: "queue", mode: "listing", rows: [], core: null, connection: null, stopped: false, cancelRead: null });
        inventoryTools.selected.clear();
        inventoryTools.selecting = false;
        inventoryTools.message = "";
        inventoryTools.currentKey = "";
        inventoryTools.dialogOpen = false;
        clearInventoryNotice();
        loadState();
        render();
      }
      const core = syncCollectionConnection();
      drinkWarning?.sync(core);
      scrollExpiry?.sync(core);
      let changed = false;
      if (core && state.settings.autoCollect && !collection.pending
        && Date.now() >= Math.max(collection.nextReadAt, collection.lastRequestAt + 5000)
        && !["preparing", "running"].includes(batch.phase)) {
        const characterKey = state.characterKey;
        requestLootLog().catch((error) => {
          if (state.characterKey !== characterKey) return;
          collection.nextReadAt = Date.now() + 15000;
          state.collectionError = `累计战利品获取失败：${error.message}`;
          updateCollectionStatus();
        });
      }
      if (!state.busy && state.deferredLoot.length) { flushDeferredLoot(); changed = true; }
      if (changed) scheduleQueueRender();
      refreshInventoryDisplay();
      updateCollectionStatus();
      syncInventoryTools();
    } catch (error) {
      state.collectionError = `战利品读取未完成：${error.message}`;
      const message = document.getElementById(ROOT_ID)?.querySelector(".mwi-sale-msg");
      if (message && message.textContent !== state.collectionError) message.textContent = state.collectionError;
    }
  }

  function installDrinkStockWarning() {
    const ATTRIBUTE = "data-mwi-companion-low-drink";
    const skills = new Set(["milking", "foraging", "woodcutting", "cheesesmithing", "crafting",
      "tailoring", "cooking", "brewing", "alchemy", "enhancing"]);
    const marked = new Set();
    let warned = false;
    const style = document.createElement("style");
    style.id = `${ROOT_ID}-drink-warning-style`;
    const nonce = document.querySelector("script[nonce]")?.nonce;
    if (nonce) style.nonce = nonce;
    style.textContent = `[${ATTRIBUTE}], [${ATTRIBUTE}] * { color: #ff5252 !important; }`;
    (document.head || document.documentElement).appendChild(style);

    function apply(next) {
      for (const node of marked) {
        if (!next.has(node)) { node.removeAttribute(ATTRIBUTE); marked.delete(node); }
      }
      for (const node of next) {
        if (!node.hasAttribute(ATTRIBUTE)) node.setAttribute(ATTRIBUTE, "");
        marked.add(node);
      }
    }

    function actionForNav(nav) {
      if (nav.querySelector('[aria-label="navigationBar.combat"], [alt="navigationBar.combat"]')) return "/action_types/combat";
      for (const icon of nav.querySelectorAll("svg use")) {
        const href = icon.getAttribute("href") || icon.getAttribute("xlink:href") || "";
        if (!href.includes("skills_sprite.")) continue;
        const skill = href.split("#")[1];
        if (skills.has(skill)) return `/action_types/${skill}`;
      }
      return null;
    }

    const CHECK_INTERVAL = 120000;
    const actions = [...skills].map(skill => `/action_types/${skill}`).concat("/action_types/combat");
    let source = null;
    let connection = null;
    let characterKey = "";
    let config = "";
    let slotCount = 0;
    let tracked = new Set();
    let stocks = new Map();
    let lowActions = new Set();
    let scheduled = false;
    let needsCalculation = false;

    function ready(core) {
      const game = core?.state;
      return !!game && String(game.character?.id) === state.characterKey && !game.isLoading &&
        !game.isConnecting && !game.isFullDisconnected && !!game.actionTypeDrinkSlotsDict &&
        !!game.characterItemMap && Number.isSafeInteger(game.drinkSlotCount) && game.drinkSlotCount >= 0;
    }

    function configuration(slots, count) {
      return JSON.stringify([count, actions.map(action => Array.isArray(slots?.[action])
        ? slots[action].slice(0, Math.min(3, count)).map(slot => slot?.itemHrid || null) : [])]);
    }

    function paint() {
      const next = new Set();
      if (lowActions.size && source && characterKey === state.characterKey && ready(source)) {
        for (const nav of document.querySelectorAll('[class*="NavigationBar_nav__"]')) {
          if (!lowActions.has(actionForNav(nav))) continue;
          for (const label of nav.querySelectorAll('[class*="NavigationBar_label__"], [class*="NavigationBar_level__"]')) next.add(label);
        }
      }
      apply(next);
    }

    function calculate(core) {
      source = ready(core) ? core : null;
      connection = source ? collectionSocket(source) : null;
      characterKey = state.characterKey;
      tracked = new Set();
      stocks = new Map();
      lowActions = new Set();
      config = "";
      if (!source) { paint(); return; }
      const game = source.state;
      slotCount = game.drinkSlotCount;
      config = configuration(game.actionTypeDrinkSlotsDict, slotCount);
      const threshold = state.settings.drinkWarningThreshold;
      if (!Number.isSafeInteger(threshold) || threshold <= 0) { paint(); return; }
      const configured = new Map();
      for (const action of actions) {
        const slots = game.actionTypeDrinkSlotsDict[action];
        if (!Array.isArray(slots)) continue;
        const drinks = slots.slice(0, Math.min(3, slotCount)).map(slot => slot?.itemHrid)
          .filter(hrid => typeof hrid === "string" && hrid.startsWith("/items/"));
        configured.set(action, drinks);
        for (const hrid of drinks) tracked.add(hrid);
      }
      // Scan the native inventory only on a relevant data change or the
      // two-minute fallback. Ordinary DOM updates only repaint cached results.
      const inventory = game.characterItemMap;
      const items = Array.isArray(inventory) ? inventory : typeof inventory.values === "function" ? inventory.values() : Object.values(inventory);
      for (const item of items) {
        if (!tracked.has(item?.itemHrid) || item.itemLocationHrid !== "/item_locations/inventory" ||
            Number(item.enhancementLevel || 0) !== 0) continue;
        const count = Number(item.count);
        const total = (stocks.has(item.itemHrid) ? stocks.get(item.itemHrid) : 0) + count;
        stocks.set(item.itemHrid, Number.isSafeInteger(count) && count >= 0 && Number.isSafeInteger(total) ? total : NaN);
      }
      for (const hrid of tracked) if (!stocks.has(hrid)) stocks.set(hrid, 0);
      for (const [action, drinks] of configured) {
        if (drinks.some(hrid => Number.isSafeInteger(stocks.get(hrid)) && stocks.get(hrid) < threshold)) lowActions.add(action);
      }
      paint();
    }

    function schedule(recalculate) {
      needsCalculation ||= !!recalculate;
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        const recalculate = needsCalculation;
        needsCalculation = false;
        try {
          if (recalculate) calculate(findTradeCore());
          else paint();
        } catch (error) {
          lowActions.clear();
          apply(new Set());
          if (!warned) console.warn("[市场伴侣] 饮品预警暂未读取", error);
          warned = true;
        }
      });
    }

    function sync(core) {
      // The existing connection maintenance calls this; it checks identity and
      // readiness only. It never polls inventory quantities or configurations.
      if (!ready(core)) {
        source = null;
        connection = null;
        lowActions.clear();
        apply(new Set());
      } else if (core !== source || collectionSocket(core) !== connection || characterKey !== state.characterKey) schedule(true);
    }

    function onMessage(data, sender) {
      if (!source || sender !== connection || characterKey !== state.characterKey) return;
      if (data?.type === "init_character_data") { schedule(true); return; }
      if (data?.actionTypeDrinkSlotsMap && configuration(data.actionTypeDrinkSlotsMap, slotCount) !== config) schedule(true);
      if (data?.type === "character_stats_updated") {
        const nextCount = 1 + (data.combatUnit?.combatDetails?.combatStats?.drinkSlots || 0);
        if (Number.isSafeInteger(nextCount) && nextCount !== slotCount) schedule(true);
      }
      if (!tracked.size || !Array.isArray(data?.endCharacterItems)) return;
      const updates = new Map();
      for (const item of data.endCharacterItems) {
        if (!tracked.has(item?.itemHrid) || item.itemLocationHrid !== "/item_locations/inventory" ||
            Number(item.enhancementLevel || 0) !== 0 ||
            (item.characterId != null && String(item.characterId) !== characterKey)) continue;
        updates.set(item.itemHrid, Number(item.count));
      }
      // Native endCharacterItems contains absolute post-update quantities.
      // Repeated snapshots, other items and unchanged amounts do not recalculate.
      if ([...updates].some(([hrid, count]) => !Object.is(count, stocks.get(hrid)))) schedule(true);
    }

    const navStructure = '[class*="NavigationBar_navigationBar__"], [class*="NavigationBar_nav__"], [class*="NavigationBar_label__"], [class*="NavigationBar_level__"]';
    const observer = new MutationObserver(records => {
      if (records.some(record => {
        const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
        return target?.closest('[class*="NavigationBar_nav__"]') || [...record.addedNodes, ...record.removedNodes]
          .some(node => node.nodeType === 1 && (node.matches(navStructure) || node.querySelector(navStructure)));
      })) schedule(false);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    setInterval(() => schedule(true), CHECK_INTERVAL);
    schedule(true);
    return { refresh: () => schedule(true), sync, onMessage };
  }

  function installScrollExpiry() {
    const LINE_CLASS = "mwi-companion-scroll-expiry";
    const SCROLL_MS = 30 * 60 * 1000;
    const patchedBuffs = new WeakSet();
    const patchedItems = new WeakSet();
    const menuRefs = new WeakMap();
    const openMenus = new Map();
    let source = null;
    let connection = null;
    let character = null;
    let buffReady = false;
    let lastError = "";
    let scheduled = false;
    let needsDiscovery = false;
    let clock = 0;
    let retries = 0;

    function timestamp(value) {
      return value == null || value === "" ? NaN : new Date(value).getTime();
    }

    function dateText(value) {
      const date = new Date(value);
      const pad = n => String(n).padStart(2, "0");
      return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    }

    function line(template, message, expiry, ref = null) {
      // Clone the native React element format (including its renderer symbol).
      // Only this private display node is added; native controls stay intact.
      return { ...template, type: "div", key: LINE_CLASS, ref,
        props: { className: LINE_CLASS,
          style: { fontSize: ".85em", lineHeight: 1.4, marginTop: 4, maxWidth: "100%", overflowWrap: "anywhere", color: "inherit" },
          title: Number.isFinite(expiry) ? new Date(expiry).toLocaleString("zh-CN", { hour12: false }) : "",
          children: message } };
    }

    function findExpiry(tree) {
      const queue = [tree];
      for (let i = 0; i < queue.length && i < 160; i++) {
        const element = queue[i];
        if (Array.isArray(element)) { queue.push(...element); continue; }
        if (!element?.props) continue;
        const value = timestamp(element.props.expireTime);
        if (Number.isFinite(value)) return value;
        queue.push(element.props.children);
      }
      return NaN;
    }

    function withBuffTimes(element) {
      if (Array.isArray(element)) return element.map(withBuffTimes);
      if (!element?.props) return element;
      const children = element.props.children;
      if (String(element.props.className || "").includes("PersonalBuffs_buffItem__")) {
        const expiry = findExpiry(children);
        if (!Number.isFinite(expiry)) return element;
        return { ...element, props: { ...element.props,
          children: [children, line(element, `到期时间：${dateText(expiry)}`, expiry)] } };
      }
      return children == null ? element : { ...element, props: { ...element.props, children: withBuffTimes(children) } };
    }

    function preview(item) {
      const core = findTradeCore();
      const detail = (core?.state?.itemDetailDict || getInitData()?.itemDetailMap)?.[item.props.itemHrid];
      const hrid = detail?.scrollDetail?.personalBuffTypeHrid;
      if (!hrid) return null;
      const quantity = Number(item.state.actionAmount);
      if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > Number(item.props.count)) {
        return { message: "预计到期时间：请选择有效数量" };
      }
      const buffs = core?.state?.characterBuffs;
      if (core?.state?.isLoading || !Array.isArray(buffs)) return { message: "预计到期时间：等待增益数据" };
      let base = Date.now();
      for (const buff of buffs) {
        if (buff?.hrid !== hrid) continue;
        const expiry = timestamp(buff.expiresAt);
        if (!Number.isFinite(expiry)) return { message: "预计到期时间：当前增益到期时间未确认" };
        base = Math.max(base, expiry);
      }
      const expiry = base + quantity * SCROLL_MS;
      return Number.isFinite(new Date(expiry).getTime())
        ? { message: `预计到期时间：${dateText(expiry)}`, expiry }
        : { message: "预计到期时间：数量过大" };
    }

    function updateClock() {
      clearTimeout(clock);
      clock = 0;
      if (openMenus.size && document.visibilityState === "visible") {
        clock = setTimeout(() => schedule(false), 60000 - Date.now() % 60000 + 20);
      }
    }

    function refFor(item) {
      if (!menuRefs.has(item)) menuRefs.set(item, node => {
        if (node) openMenus.set(item, node);
        else openMenus.delete(item);
        updateClock();
      });
      return menuRefs.get(item);
    }

    function report(error) {
      const message = String(error?.message || error);
      if (message !== lastError) console.warn("[MWI Companion Scroll]", error);
      lastError = message;
    }

    function isBuffInstance(instance) {
      return typeof instance?.renderTooltipContent === "function" && Array.isArray(instance.props?.characterBuffs);
    }

    function isItemInstance(instance) {
      return typeof instance?.renderActionMenu === "function" && typeof instance.props?.itemHrid === "string" &&
        instance.state && Object.prototype.hasOwnProperty.call(instance.state, "actionAmount");
    }

    function patchBuff(instance) {
      buffReady = true;
      if (patchedBuffs.has(instance)) return;
      const original = instance.renderTooltipContent;
      instance.renderTooltipContent = function (...args) {
        const tree = original.apply(this, args);
        try { return withBuffTimes(tree); }
        catch (error) { report(error); return tree; }
      };
      patchedBuffs.add(instance);
      // Refresh the callback passed to the native tooltip before it is opened.
      instance.forceUpdate();
    }

    function patchItem(instance) {
      if (patchedItems.has(instance)) return;
      const original = instance.renderActionMenu;
      instance.renderActionMenu = function (...args) {
        const tree = original.apply(this, args);
        if (!tree?.props) return tree;
        try {
          const result = preview(this);
          if (!result) return tree;
          const children = Array.isArray(tree.props.children) ? [...tree.props.children] : [tree.props.children];
          const index = children.findIndex(child => String(child?.props?.className || "").includes("Item_amountInputContainer__"));
          children.splice(index >= 0 ? index : 1, 0, line(tree, result.message, result.expiry, refFor(this)));
          return { ...tree, props: { ...tree.props, children } };
        } catch (error) { report(error); return tree; }
      };
      patchedItems.add(instance);
      if (instance.state.isActionMenuOpen) instance.forceUpdate();
    }

    function instanceAt(node, accepts) {
      for (let fiber = findReactFiber(node), depth = 0; fiber && depth < 80; fiber = fiber.return, depth++) {
        if (accepts(fiber.stateNode)) return fiber.stateNode;
      }
      return null;
    }

    function discover() {
      findTradeCore(); // Refresh the existing current-root route, without a request.
      const queue = coreRoot?.current ? [coreRoot.current] : [];
      for (let i = 0; i < queue.length && i < 5000; i++) {
        const fiber = queue[i];
        const instance = fiber.stateNode;
        if (isBuffInstance(instance)) patchBuff(instance);
        if (isItemInstance(instance) && instance.state.isActionMenuOpen) patchItem(instance);
        for (let child = fiber.child; child && queue.length < 5000; child = child.sibling) queue.push(child);
      }
      if (!buffReady && retries++ < 5) setTimeout(() => schedule(true), 1000);
    }

    function schedule(discovery) {
      needsDiscovery ||= discovery;
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        const discoverNow = needsDiscovery;
        needsDiscovery = false;
        try {
          if (discoverNow) discover();
          for (const [item, node] of openMenus) {
            if (!node.isConnected || !item.state.isActionMenuOpen) openMenus.delete(item);
            else item.forceUpdate();
          }
          updateClock();
        } catch (error) { report(error); }
      });
    }

    for (const type of ["pointerdown", "click", "contextmenu", "touchstart", "pointerover", "focusin"]) {
      document.addEventListener(type, event => {
        if (!(event.target instanceof Element)) return;
        const node = event.target.closest(ITEM_SELECTOR);
        if (node) {
          const item = instanceAt(node, isItemInstance);
          if (item) patchItem(item);
          else schedule(true);
        }
        if (!buffReady && event.target.closest('[class*="PersonalBuffs_personalBuffs__"]')) schedule(true);
      }, true);
    }
    const structure = '[class*="GamePage_gamePage__"], [class*="Header_header__"], [class*="PersonalBuffs_personalBuffs__"], [class*="PersonalBuffs_personalBuffsTooltip__"], [class*="Item_actionMenu__"]';
    const observer = new MutationObserver(records => {
      if (records.some(record => [...record.addedNodes].some(node => node.nodeType === 1 &&
        (node.matches(structure) || node.querySelector(structure))))) schedule(true);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("visibilitychange", () => schedule(false));
    schedule(true);
    return {
      sync(core) {
        if (source === core && connection === core?.state?.gameConn && character === core?.state?.character?.id) return;
        source = core;
        connection = core?.state?.gameConn;
        character = core?.state?.character?.id;
        buffReady = false;
        retries = 0;
        schedule(true);
      },
      onMessage(data) {
        if (data?.type === "init_character_data") schedule(true);
        else if (openMenus.size && (data?.type === "personal_buffs_updated" || data?.type === "items_updated" || data?.endCharacterItems)) schedule(false);
      },
      status: () => lastError ? `读取失败：${lastError}` : buffReady ? "已接入原生增益" : "等待增益组件",
    };
  }


  function installTaskCapacityTime() {
    const PANEL_SELECTOR = '[class*="TasksPanel_tasksPanel__"]';
    const TABS_SELECTOR = '[class*="TasksPanel_tabsComponentContainer__"]';
    const TIME_CLASS = "mwi-market-companion-task-time";
    let scheduled = false;

    function taskData(panel) {
      for (let fiber = findReactFiber(panel), depth = 0; fiber && depth < 70; fiber = fiber.return, depth++) {
        const props = fiber.stateNode?.props;
        if (props?.characterInfo && typeof props.characterQuestMap?.forEach === "function") return props;
      }
      return findTradeCore()?.state;
    }

    function estimate(data, now) {
      const info = data?.characterInfo;
      const quests = data?.characterQuestMap;
      if (!info || typeof quests?.forEach !== "function") return null;
      const capacity = info.taskSlotCap;
      const cooldownHours = info.taskCooldownHours;
      let count = info.unreadTaskCount;
      if (!Number.isSafeInteger(capacity) || capacity < 1 || !Number.isSafeInteger(count) || count < 0 ||
          !Number.isFinite(cooldownHours) || cooldownHours <= 0 || info.lastTaskTimestamp == null) return null;
      // Match the native task-slot counter: unread tasks plus all random tasks,
      // including completed tasks whose rewards have not yet been claimed.
      quests.forEach(quest => { if (quest?.category === "/quest_category/random_task") count++; });
      const lastTaskAt = new Date(info.lastTaskTimestamp).getTime();
      if (!Number.isFinite(lastTaskAt)) return null;
      const cooldownMs = cooldownHours * 3600000;
      const nextTaskAt = lastTaskAt + cooldownMs;
      const remainingMs = Math.max(0, nextTaskAt - now);
      // The current countdown grants the first task. Count that arrival
      // before calculating the intervals up to capacity + one task.
      // At capacity, the next arrival itself is the requested final time.
      const cycles = Math.max(0, capacity - count);
      const deadline = now + remainingMs + cycles * cooldownMs;
      if (!Number.isFinite(deadline) || !Number.isFinite(new Date(deadline).getTime())) return null;
      return { count, capacity, cooldownHours, nextTaskAt, cycles, deadline };
    }

    function shortDate(timestamp) {
      const date = new Date(timestamp);
      const pad = value => String(value).padStart(2, "0");
      return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    }

    function refresh() {
      scheduled = false;
      const now = Date.now();
      for (const panel of document.querySelectorAll(PANEL_SELECTOR)) {
        const data = taskData(panel);
        const bar = panel.querySelector(`${TABS_SELECTOR} .MuiTabs-flexContainer`);
        let label = panel.querySelector(`.${TIME_CLASS}`);
        if (!bar || data?.characterInfo?.isTutorialCompleted === false) { label?.remove(); continue; }
        if (!label) {
          label = document.createElement("time");
          label.className = TIME_CLASS;
          label.style.cssText = "color:#fff;align-self:center;flex:0 1 auto;min-width:0;margin-left:12px;font-size:13px;line-height:1.4;overflow-wrap:anywhere;font-variant-numeric:tabular-nums;";
        }
        if (label.parentElement !== bar) bar.appendChild(label);
        const result = estimate(data, now);
        if (!result) {
          if (label.textContent !== "满额时间：待任务数据") label.textContent = "满额时间：待任务数据";
          label.removeAttribute("datetime");
          label.title = "任务槽数、冷却或下一次任务时间尚未就绪";
          continue;
        }
        const text = `满额时间：${shortDate(result.deadline)}`;
        if (label.textContent !== text) label.textContent = text;
        const datetime = new Date(result.deadline).toISOString();
        if (label.dateTime !== datetime) label.dateTime = datetime;
        label.title = `当前任务 ${result.count}/${result.capacity}，每 ${result.cooldownHours} 小时一次\n` +
          `下一次任务：${new Date(result.nextTaskAt).toLocaleString()}\n` +
          `先计入下一次到账，再算至满槽后下一次：当前时间＋下一次剩余时间＋max(总槽数－当前任务数,0)×冷却时长\n` +
          `下一次到账后再计 ${result.cycles} 个完整周期，预计 ${new Date(result.deadline).toLocaleString()}`;
      }
    }

    function schedule() {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(refresh);
    }

    const observer = new MutationObserver(records => {
      if (records.some(record => {
        const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
        if (target?.closest(`.${TIME_CLASS}`)) return false;
        const changed = [...record.addedNodes, ...record.removedNodes];
        if (changed.length && changed.every(node => node.nodeType === 1 && node.classList.contains(TIME_CLASS))) return false;
        return target?.closest(PANEL_SELECTOR) || changed.some(node => node.nodeType === 1 &&
          (node.matches(PANEL_SELECTOR) || node.querySelector(PANEL_SELECTOR)));
      })) schedule();
    });
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") schedule(); });
    window.addEventListener("pageshow", schedule);
    schedule();
  }

  function installHouseInventoryTab() {
    const TAB_KEY = "mwi-sale-house";
    const NAV_ATTRIBUTE = "data-mwi-sale-house-nav";
    const TAB_ATTRIBUTE = "data-mwi-sale-house-tab";
    const LABEL_ATTRIBUTE = "data-mwi-sale-house-label";
    const CHARACTER_SELECTOR = '[class*="CharacterManagement_characterManagement__"]';
    const MAIN_SELECTOR = '[class*="MainPanel_mainPanel__"]';
    const NAV_SELECTOR = '[class*="NavigationBar_navigationLink__"]';
    const structure = `${CHARACTER_SELECTOR}, ${MAIN_SELECTOR}, ${NAV_SELECTOR}, .MuiTabs-flexContainer, .MuiTab-root`;
    const patchedLayouts = new WeakSet();
    let source = null;
    let houseTemplate = null;
    let core = null;
    let liveInstances = [];
    let houseInputs = [];
    let scheduled = false;
    let startupRetries = 0;
    let warned = false;

    function report(error) {
      if (!warned) console.warn("[MWI Loot House] Keeping native navigation:", error);
      warned = true;
    }

    function instanceAt(node, accepts) {
      for (let fiber = findReactFiber(node), depth = 0; fiber && depth < 70; fiber = fiber.return, depth++) {
        if (accepts(fiber.stateNode)) return fiber.stateNode;
      }
      return null;
    }

    function findHouseElement(tree) {
      const queue = [tree];
      for (let index = 0; index < queue.length && index < 250; index++) {
        const element = queue[index];
        if (Array.isArray(element)) { queue.push(...element); continue; }
        if (!element?.props) continue;
        if (typeof element.props.buyHouseRoomHandler === "function" &&
            element.props.characterHouseRoomDict && !element.props.navTarget) return element;
        queue.push(element.props.children);
      }
      return null;
    }

    function currentHouseElement(selected) {
      if (!selected) return { ...houseTemplate, type: "div", key: TAB_KEY, ref: null, props: {} };
      const props = {};
      // These are the native HousePanel's own props and handlers. Refresh their
      // live values without copying game state or implementing construction.
      for (const key of Object.keys(houseTemplate.props)) {
        props[key] = Object.prototype.hasOwnProperty.call(core.state, key) ? core.state[key] : source.props[key];
      }
      return { ...houseTemplate, key: TAB_KEY, props };
    }

    function patchLayout(instance) {
      if (patchedLayouts.has(instance) || typeof instance.render !== "function") return false;
      const original = instance.render;
      instance.render = function (...args) {
        const layout = original.apply(this, args);
        if (!houseTemplate || !core?.state?.character || !source) return layout;
        const appendHouse = element => {
          if (Array.isArray(element)) {
            const children = element.map(appendHouse);
            return children.some((child, index) => child !== element[index]) ? children : element;
          }
          if (!element?.props) return element;
          const data = element.props.tabsData;
          const children = element.props.children;
          // Find the inventory's own TabsComponent, independent of optional
          // wrapper divs or the name/binding of renderTabbedLayout.
          if (Array.isArray(data) && Array.isArray(children) && data.length === children.length &&
              data.some(tab => tab.key === "inventory") && data.some(tab => tab.key === "equipment")) {
            if (data.some(tab => tab.key === "house" || tab.key === TAB_KEY)) return element;
            const text = typeof this.props.t === "function" ? this.props.t("housePanel.house") : "房屋";
            // MUI maps/clones its tab children and normalizes React keys. Use a
            // private DOM label marker as the mount receipt, not a fiber key.
            const label = { ...houseTemplate, type: "span", key: null, ref: null,
              props: { [LABEL_ATTRIBUTE]: "", children: text } };
            return { ...element, props: { ...element.props,
              tabsData: [...data, { key: TAB_KEY, label }],
              children: [...children, currentHouseElement(this.state.tabKey === TAB_KEY)] } };
          }
          const next = appendHouse(children);
          return next === children ? element : { ...element, props: { ...element.props, children: next } };
        };
        try { return appendHouse(layout); }
        catch (error) { report(error); return layout; }
      };
      patchedLayouts.add(instance);
      return true;
    }

    function currentComponents() {
      let main = null;
      const characters = new Set();
      // Use the current root, rather than a DOM node's old alternate fiber.
      // Optional CharacterManagement props can be omitted by client versions.
      const queue = coreRoot?.current ? [coreRoot.current] : [];
      for (let index = 0; index < queue.length && index < 5000; index++) {
        const fiber = queue[index];
        const instance = fiber.stateNode;
        if (typeof instance?.render === "function") {
          if (typeof instance.props?.buyHouseRoomHandler === "function" && typeof instance.props.navTarget === "string") main = instance;
          if (typeof instance.handleTabChanged === "function" && typeof instance.renderTab === "function" &&
              typeof instance.props?.openLootHandler === "function") characters.add(instance);
        }
        for (let child = fiber.child; child && queue.length < 5000; child = child.sibling) queue.push(child);
      }
      main ||= instanceAt(document.querySelector(MAIN_SELECTOR), instance =>
        typeof instance?.render === "function" && typeof instance.props?.buyHouseRoomHandler === "function" &&
        typeof instance.props.navTarget === "string");
      for (const node of document.querySelectorAll(CHARACTER_SELECTOR)) {
        const instance = instanceAt(node, candidate => typeof candidate?.render === "function" &&
          typeof candidate.renderTab === "function" && typeof candidate.handleTabChanged === "function");
        if (instance) characters.add(instance);
      }
      return { main, characters: [...characters] };
    }

    function watchHouseUpdates(nextCore) {
      if (core === nextCore) return;
      core = nextCore;
      houseInputs = [core.state.character, core.state.characterHouseRoomDict, core.state.houseActionTypeBuffsDict, core.state.isLoading];
      const original = core.componentDidUpdate;
      core.componentDidUpdate = function (...args) {
        const result = original?.apply(this, args);
        try {
          if (this !== core) return result;
          const inputs = [this.state.character, this.state.characterHouseRoomDict, this.state.houseActionTypeBuffsDict, this.state.isLoading];
          if (inputs.some((value, index) => value !== houseInputs[index])) {
            houseInputs = inputs;
            // House data is no longer a CharacterManagement prop in the new
            // client. Refresh only selected house tabs after a native update.
            for (const instance of liveInstances) {
              if (instance.state.tabKey === TAB_KEY) instance.forceUpdate();
            }
            refresh();
          }
        } catch (error) { report(error); }
        return result;
      };
    }

    function sync() {
      scheduled = false;
      try {
        const nextCore = findTradeCore();
        if (nextCore) watchHouseUpdates(nextCore);
        const components = currentComponents();
        const nextSource = components.main;
        if (!nextCore || !nextSource) {
          document.querySelectorAll(`[${NAV_ATTRIBUTE}]`).forEach(node => node.removeAttribute(NAV_ATTRIBUTE));
          if (startupRetries++ < 5) setTimeout(refresh, 1000);
          return;
        }
        if (source !== nextSource || !houseTemplate) {
          source = nextSource;
          // An unsuccessful early read is never cached. Data-ready lifecycle
          // updates and native navigation retry even on the same MainPanel.
          houseTemplate = null;
          const view = Object.create(source);
          Object.defineProperty(view, "props", { value: { ...source.props, navTarget: "house" } });
          houseTemplate = findHouseElement(source.render.call(view));
        }
        if (!houseTemplate) {
          document.querySelectorAll(`[${NAV_ATTRIBUTE}]`).forEach(node => node.removeAttribute(NAV_ATTRIBUTE));
          if (startupRetries++ < 5) setTimeout(refresh, 1000);
          return;
        }
        liveInstances = components.characters;
        for (const instance of liveInstances) {
          if (patchLayout(instance)) instance.forceUpdate();
        }
        const buttons = [...new Set([...document.querySelectorAll(`${CHARACTER_SELECTOR} [${LABEL_ATTRIBUTE}]`)]
          .map(label => label.closest(".MuiTab-root")).filter(Boolean))];
        for (const button of buttons) button.setAttribute(TAB_ATTRIBUTE, "");
        for (const link of document.querySelectorAll(NAV_SELECTOR)) {
          if (link.querySelector('[aria-label="navigationBar.house"], [alt="navigationBar.house"]')) {
            if (buttons.length) link.setAttribute(NAV_ATTRIBUTE, "");
            else link.removeAttribute(NAV_ATTRIBUTE);
          }
        }
        if (buttons.length && core.state.navTarget === "house" && typeof core.handleChangeNavTarget === "function") {
          for (const instance of liveInstances) instance.handleTabChanged(TAB_KEY);
          core.handleChangeNavTarget("my stuff");
        }
      } catch (error) {
        document.querySelectorAll(`[${NAV_ATTRIBUTE}]`).forEach(node => node.removeAttribute(NAV_ATTRIBUTE));
        report(error);
      }
    }

    function refresh() {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(sync);
    }

    const style = document.createElement("style");
    const nonce = document.querySelector("script[nonce]")?.nonce;
    if (nonce) style.nonce = nonce;
    style.textContent = `[${NAV_ATTRIBUTE}] { display: none !important; }`;
    (document.head || document.documentElement).appendChild(style);
    const observer = new MutationObserver(records => {
      if (records.some(record => [...record.addedNodes, ...record.removedNodes].some(node =>
        node.nodeType === 1 && (node.matches(structure) || node.querySelector(structure))))) refresh();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("click", event => {
      if (event.target instanceof Element && event.target.closest(`${NAV_SELECTOR}, ${CHARACTER_SELECTOR} .MuiTab-root`)) refresh();
    });
    window.addEventListener("pageshow", refresh);
    window.addEventListener("resize", refresh);
    refresh();
  }

  // Integrated from the MIT-licensed market highlighter 20261211.0.10.23.
  // DOM readers and rendering stay isolated; tick and suggestion math are shared.
  function installMarketHints({ binPrice, suggestedPrice, priceBounds, isEnabled }) {
    const PREFIX = 'mwi-loot-market-tier';
    const QUANTITY_COLOR_PROPERTY = '--mwi-loot-market-tier-quantity-color';
    const QUANTITY_GROUP_COLORS = [
        '#86efac', '#93c5fd', '#fcd34d', '#c4b5fd',
        '#fda4af', '#67e8f9', '#fdba74', '#f9a8d4',
        '#60a5fa', '#fb923c', '#a78bfa', '#f472b6',
        '#22d3ee', '#facc15', '#fb7185', '#d9f99d'
    ];
    if (document.getElementById(`${PREFIX}-style`)) return;
    const selector = name => `[class*="MarketplacePanel_${name}__"]`;
    const marked = new Set();
    const originalTitles = new WeakMap();
    let timer = null;
    let observer;
    let activeListing = null;
    let previewDetailId = 0;

    const compactBarStyle = `
        .${PREFIX}-preview-bar { gap: 6px; }
        .${PREFIX}-preview-bar > .${PREFIX}-sell-preview { padding: 5px 6px; }
        .${PREFIX}-preview-bar .${PREFIX}-preview-heading { gap: 3px; }
        .${PREFIX}-preview-bar strong { font-size: 12px; }
        .${PREFIX}-preview-bar .${PREFIX}-summary-full {
            position: absolute; width: 1px; height: 1px; overflow: hidden;
            clip-path: inset(50%); white-space: nowrap;
        }
        .${PREFIX}-preview-bar .${PREFIX}-summary-compact { display: inline; white-space: nowrap; }
        .${PREFIX}-preview-bar .${PREFIX}-info-toggle { width: 28px; height: 28px; line-height: 28px; }
    `;

    const style = document.createElement('style');
    style.id = `${PREFIX}-style`;
    style.textContent = `
        [data-mwi-loot-market-tier="best"] {
            outline: 2px solid #4ade80 !important;
            outline-offset: 2px !important;
            box-shadow: 0 0 0 1px #10251b !important;
        }
        [data-mwi-loot-market-tier="other"] {
            outline: 2px solid #fb7185 !important;
            outline-offset: 2px !important;
            box-shadow: 0 0 0 1px #35151d !important;
        }
        [data-mwi-loot-market-tier="outside"] {
            outline: 2px solid #ef4444 !important; outline-offset: 2px !important;
            box-shadow: 0 0 0 1px #451317 !important;
        }
        [data-mwi-loot-market-tier="uncompetitive"] {
            outline: 2px solid #ffb020 !important; outline-offset: 2px !important;
        }
        [data-mwi-loot-market-tier="limit"] {
            outline: 2px solid #fcd34d !important; outline-offset: 2px !important;
        }
        .${PREFIX}-sell-preview {
            margin: 8px 0; padding: 8px 10px; border: 1px solid #4ade80;
            border-radius: 5px; background: #17251f; color: #e5e7eb;
            font-size: 12px; line-height: 1.7; text-align: left;
        }
        .${PREFIX}-sell-preview[data-tone="other"] { border-color: #fb7185; background: #2c1b24; }
        .${PREFIX}-sell-preview[data-tone="outside"] { border-color: #ef4444; background: #351719; }
        .${PREFIX}-sell-preview[data-tone="uncompetitive"] { border-color: #ffb020; background: #302317; }
        .${PREFIX}-sell-preview[data-tone="limit"] { border-color: #fcd34d; background: #2c271b; }
        .${PREFIX}-sell-preview strong { color: #86efac; font-size: 14px; }
        .${PREFIX}-sell-preview[data-tone="other"] strong { color: #fda4af; }
        .${PREFIX}-sell-preview[data-tone="outside"] strong { color: #ff5252; }
        .${PREFIX}-sell-preview[data-tone="uncompetitive"] strong { color: #ffb020; }
        .${PREFIX}-sell-preview[data-tone="limit"] strong { color: #fcd34d; }
        .${PREFIX}-preview-bar {
            display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start;
            gap: 8px; margin: 8px 0; width: 100%; min-width: 0; max-width: 100%; box-sizing: border-box;
            container-type: inline-size; container-name: ${PREFIX}-bar;
        }
        .${PREFIX}-preview-bar > .${PREFIX}-sell-preview { margin: 0; padding: 6px 8px; min-width: 0; box-sizing: border-box; }
        .${PREFIX}-preview-bar > .${PREFIX}-sell-preview:only-child { grid-column: 1 / -1; }
        .${PREFIX}-preview-bar .${PREFIX}-preview-heading strong { position: relative; min-width: 0; overflow-wrap: anywhere; }
        .${PREFIX}-preview-bar .${PREFIX}-sell-preview[data-range-reference="true"] .${PREFIX}-summary-compact {
            white-space: normal; overflow-wrap: anywhere;
        }
        .${PREFIX}-summary-compact { display: none; }
        .${PREFIX}-preview-heading { display: flex; align-items: center; gap: 8px; }
        .${PREFIX}-preview-heading strong { flex: 1 1 auto; min-width: 0; }
        .${PREFIX}-info-toggle {
            flex: 0 0 auto; width: 22px; height: 22px; padding: 0; border: 0;
            display: inline-flex; align-items: center; justify-content: center;
            background: transparent; color: #cbd5e1;
            cursor: pointer; border-radius: 50%; margin-inline-start: auto;
        }
        .${PREFIX}-info-toggle[aria-expanded="true"] { transform: rotate(90deg); }
        .${PREFIX}-info-toggle svg { display: block; width: 18px; height: 18px; pointer-events: none; }
        .${PREFIX}-info-toggle:hover { color: #fff; background: #ffffff18; }
        .${PREFIX}-info-toggle:focus-visible { outline: 2px solid #93c5fd; outline-offset: 2px; }
        .${PREFIX}-info-body {
            margin-top: 6px; padding-top: 6px; border-top: 1px solid #ffffff24;
            color: #c4c9d4; font-size: 11px; line-height: 1.6;
            white-space: pre-line; overflow-wrap: anywhere;
        }
        .${PREFIX}-sell-preview[data-location^="modal-"] { margin: 6px 0; padding: 5px 8px; line-height: 1.5; }
        .${PREFIX}-sell-preview[data-location^="modal-"] strong { font-size: 13px; }
        [data-mwi-loot-market-tier^="quantity"] {
            color: var(${QUANTITY_COLOR_PROPERTY}) !important; font-weight: 600;
        }
        [data-mwi-loot-market-tier="quantity-best"] { font-weight: 700; }
        [data-mwi-loot-market-tier^="quantity"] :is(span, b, strong) { color: inherit !important; }
        @container ${PREFIX}-bar (max-width: 640px) { ${compactBarStyle} }
        @media (max-width: 640px) { ${compactBarStyle} }
    `;
    const nonce = document.querySelector('script[nonce]')?.nonce;
    if (nonce) style.nonce = nonce;
    document.head.appendChild(style);

    const english = () => /^en\b/i.test(document.documentElement.lang) &&
        !/出售|收购|购买/.test(document.querySelector(selector('orderBookTable'))?.textContent || '');
    const tr = (zh, en) => english() ? en : zh;
    const priceText = value => value.toLocaleString('en-US', { maximumFractionDigits: 0 });
    const validPrice = value => Number.isSafeInteger(value) && value > 0;
    const hasClass = (element, name) => element.matches(selector(name));

    // React and native form values are read-only. This script only renders hints
    // and styles; it never invokes game handlers or edits price/quantity inputs.
    function marketState(element) {
        const key = Object.getOwnPropertyNames(element).find(key =>
            key.startsWith('__reactFiber$') || key.startsWith('__reactInternalInstance$'));
        let fiber = key && element[key];
        for (let depth = 0; fiber && depth < 60; depth++, fiber = fiber.return) {
            const instance = fiber.stateNode;
            const state = instance?.state;
            if (state?.itemHrid && state.marketItemOrderBooks) {
                const book = state.marketItemOrderBooks;
                if (!book || book.itemHrid !== state.itemHrid) return null;
                const level = parseLevel(state.enhancementLevel);
                if (level === null) return null;
                return { book, level, state };
            }
        }
        return null;
    }

    // Plain DOM text is sufficient for ordinary prices. React is optional and is
    // used only to supplement shortened prices, never as a prerequisite to color.
    function exactNumber(text) {
        const normalized = (text || '').replace(/[,\s\u00a0\u202f]/g, '');
        if (!/^\d+$/.test(normalized)) return null;
        const value = Number(normalized);
        return validPrice(value) ? value : null;
    }

    function pageText(element) {
        if (!element) return '';
        const copy = element.cloneNode(true);
        copy.querySelectorAll(`.${PREFIX}-badge, .${PREFIX}-sell-preview, img, svg, sup, [role="tooltip"]`).forEach(node => node.remove());
        return copy.textContent.trim();
    }

    function quoteFromText(text) {
        const normalized = (text || '').trim().replace(/[,\s\u00a0\u202f]/g, '');
        const exact = exactNumber(normalized);
        if (exact !== null) return { value: exact, exact: true, text: text.trim() };
        const match = normalized.match(/^(\d+(?:\.\d+)?)([KMBT])$/i);
        if (!match) return null;
        const unit = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 }[match[2].toUpperCase()];
        const value = Number(`${match[1]}e${Math.log10(unit)}`);
        return Number.isFinite(value) && value > 0 ? {
            value, exact: false, text: text.trim(), unit,
            normalized: `${Number(match[1])}${match[2].toUpperCase()}`
        } : null;
    }

    // The native marketplace truncates to 2/1/0 decimal places according to
    // the scaled value (<100 / <1000 / >=1000). K starts at 100,000, M at
    // 10,000,000, B at 10,000,000,000. This is not a generic compact formatter.
    function nativePriceFormat(value) {
        if (value < 100000) return { label: String(Math.floor(value)), quantum: 1 };
        const [unit, suffix] = value < 1e7 ? [1e3, 'K'] : value < 1e10 ? [1e6, 'M'] :
            value < 1e13 ? [1e9, 'B'] : [1e12, 'T'];
        const scaled = value / unit;
        const decimals = scaled < 100 ? 2 : scaled < 1000 ? 1 : 0;
        const quantum = unit / 10 ** decimals;
        return { label: `${Math.floor(value / quantum) * quantum / unit}${suffix}`, quantum };
    }

    function resolveQuote(quote, level) {
        if (!quote || quote.exact || level === null || !validPrice(quote.value) || quote.value > 1e12) return quote;
        const format = nativePriceFormat(quote.value);
        if (format.label !== quote.normalized) return quote;
        // A native 256K price is in [256000,256100). At this price the ordinary
        // tick is 1000, so the only legal tier is 256000. Confirm uniqueness;
        // never treat an arbitrary rounded number as an exact order-book price.
        const first = binPrice(quote.value, level, true);
        const upper = quote.value + format.quantum;
        const next = first >= 1e12 ? Infinity : binPrice(first + 1, level, true);
        if (first < quote.value || first >= upper || next < upper || nativePriceFormat(first).label !== quote.normalized) return quote;
        return { ...quote, value: first, exact: true, recovered: true };
    }

    function domPrice(cell) {
        if (!cell) return null;
        // Full-price native tooltips/data attributes can disambiguate K/M/B/T.
        for (const element of [cell, ...cell.querySelectorAll('[title], [data-price], [aria-label]')]) {
            if (element.closest(`.${PREFIX}-badge`)) continue;
            for (const attribute of ['data-price', 'title', 'aria-label']) {
                const value = exactNumber(element.getAttribute(attribute));
                if (value !== null) return { value, exact: true, text: priceText(value) };
            }
        }
        const container = cell.querySelector(selector('price')) || cell;
        // Some UI plugins append status/labels beside the number. The native
        // colored price span remains readable even when whole-cell text is not.
        const candidates = [container, ...container.querySelectorAll('span[style*="color"]'), cell];
        for (const element of candidates) {
            const quote = quoteFromText(pageText(element));
            if (quote) return quote;
        }
        return null;
    }

    function tableInfo(table) {
        const header = table.tHead?.rows[0] || [...table.rows].find(row => row.querySelector('th'));
        if (!header) return null;
        const labels = [...header.cells].map(cell => pageText(cell));
        // The enhancement overview has both price columns; it is not a ladder.
        if (labels.some(label => /ask\s*price|最低卖价|出售价/i.test(label)) &&
            labels.some(label => /bid\s*price|最高买价|收购价/i.test(label))) return null;
        let priceColumn = labels.findIndex(label => /出售价|出售价格|卖出价|卖价|ask\s*price|sell\s*price/i.test(label));
        let side = 'asks';
        if (priceColumn < 0) {
            priceColumn = labels.findIndex(label => /收购价|收购价格|收单价|买入价|买价|bid\s*price|buy\s*price/i.test(label));
            side = 'bids';
        }
        if (priceColumn < 0) {
            side = hasClass(header, 'asks') ? 'asks' : hasClass(header, 'bids') ? 'bids' : null;
            priceColumn = 1;
        }
        const quantityColumn = labels.findIndex(label => /^(数量|數量|quantity)$/i.test(label.trim()));
        return side ? { side, priceColumn, quantityColumn: quantityColumn >= 0 ? quantityColumn : 0, header } : null;
    }

    function boundsFor(panel, source) {
        const range = panel.querySelector(selector('tradableRange'));
        // The native range tooltip contains exact, unshortened prices.
        function parseRange(text) {
            const match = (text || '').match(/(?:^|[^\d.A-Za-z])([\d][\d,\s\u00a0\u202f]*)\s*[–—−~～-]\s*([\d][\d,\s\u00a0\u202f]*)\s*$/);
            if (!match) return null;
            const min = exactNumber(match[1]);
            const max = exactNumber(match[2]);
            return priceBounds(min, max);
        }
        const rangeTexts = range ? [range, ...range.querySelectorAll('[title], [aria-label]')]
            .flatMap(element => [element.getAttribute('title'), element.getAttribute('aria-label')]) : [];
        for (const text of [...rangeTexts, pageText(range)]) {
            const bounds = parseRange(text);
            if (bounds) return bounds;
        }
        const candidates = [];
        // Also work when a UI plugin replaces the native range container/class.
        const metadata = panel.querySelector(selector('infoContainer')) || panel;
        metadata.querySelectorAll('div, span, p').forEach(element => {
            if (element.textContent.length < 180 && /可交易区间|可交易範圍|tradable\s*range/i.test(element.textContent)) {
                candidates.push(element.getAttribute('title'), pageText(element));
            }
        });
        for (const text of candidates) {
            const bounds = parseRange(text);
            if (bounds) return bounds;
        }
        if (source) {
            const min = source.book.priceBandMins?.[source.level];
            const max = source.book.priceBandMaxs?.[source.level];
            const bounds = priceBounds(min, max);
            if (bounds) return bounds;
        }
        return null;
    }

    function clearMark(button) {
        delete button.dataset.mwiLootMarketTier;
        const saved = originalTitles.get(button);
        if (saved && button.getAttribute('title') === saved.owned) {
            if (saved.original === null) button.removeAttribute('title');
            else button.setAttribute('title', saved.original);
        }
        if (saved?.quantityStyle && button.style.getPropertyValue(QUANTITY_COLOR_PROPERTY) === saved.quantityColor) {
            if (saved.quantityStyle.value) button.style.setProperty(QUANTITY_COLOR_PROPERTY, saved.quantityStyle.value, saved.quantityStyle.priority);
            else button.style.removeProperty(QUANTITY_COLOR_PROPERTY);
        }
        originalTitles.delete(button);
        marked.delete(button);
    }

    function mark(button, kind, title, touched, quantityColor = null) {
        let saved = originalTitles.get(button);
        if (!saved) {
            saved = { original: button.getAttribute('title'), owned: '' };
            originalTitles.set(button, saved);
        } else if (button.getAttribute('title') !== saved.owned) {
            saved.original = button.getAttribute('title');
        }
        if (quantityColor) {
            if (!saved.quantityStyle) saved.quantityStyle = {
                value: button.style.getPropertyValue(QUANTITY_COLOR_PROPERTY),
                priority: button.style.getPropertyPriority(QUANTITY_COLOR_PROPERTY)
            };
            if (button.style.getPropertyValue(QUANTITY_COLOR_PROPERTY) !== quantityColor) button.style.setProperty(QUANTITY_COLOR_PROPERTY, quantityColor);
            saved.quantityColor = button.style.getPropertyValue(QUANTITY_COLOR_PROPERTY);
        }
        const tooltip = saved.original ? `${saved.original}\n${title}` : title;
        if (button.dataset.mwiLootMarketTier !== kind) button.dataset.mwiLootMarketTier = kind;
        if (button.getAttribute('title') !== tooltip) button.setAttribute('title', tooltip);
        saved.owned = tooltip;
        marked.add(button);
        touched.add(button);
    }

    function readTable(table, info, source) {
        const { side, priceColumn, header } = info;
        const bodyRows = [...table.rows].filter(row => row !== header && !row.querySelector('th'));
        const rows = bodyRows.filter(row =>
            row.cells.length > priceColumn + 1 &&
            row.cells[priceColumn].colSpan === 1 &&
            !hasClass(row, 'hiddenListingsSeparator') &&
            !hasClass(row, 'outsideRangeSeparator') && !hasClass(row, 'hiddenListing'));
        const orders = source?.book.orderBooks?.[source.level]?.[side];
        // The native table renders one row per book entry, including own listings.
        // If a game update or another plugin changes that structure, don't bind by index.
        const useBook = Array.isArray(orders) && orders.length === rows.length;
        const level = source?.level ?? selectedLevel(table.closest(selector('marketListings')), null);
        const quotes = rows.map((row, index) => {
            const dom = domPrice(row.cells[priceColumn]);
            const raw = useBook ? orders[index]?.price : null;
            return !dom?.exact && validPrice(raw) ? { value: raw, exact: true, text: priceText(raw) } : resolveQuote(dom, level);
        });
        // A rendered header with no meaningful body rows is a loaded empty side.
        // Empty native books need not retain a tbody; plugins may move the header
        // into it or insert whitespace-only layout rows.
        // Hidden/separator/unreadable rows and a conflicting nonempty book are
        // not evidence of emptiness. Never reuse its stale first quote.
        const blank = bodyRows.every(row => !pageText(row) &&
            !row.querySelector('button, [role="button"], input, img, [class*="Button_button"]') &&
            !hasClass(row, 'hiddenListing') && !hasClass(row, 'hiddenListingsSeparator') && !hasClass(row, 'outsideRangeSeparator'));
        const empty = blank && (!orders || Array.isArray(orders) && orders.length === 0);
        return { rows, quotes, empty, blank };
    }

    function updateTable(table, info, source, bounds, touched) {
        const { side, quantityColumn } = info;
        const { rows, quotes } = readTable(table, info, source);
        const groupKey = quote => !quote ? null : quote.exact ? `price:${quote.value}` : `display:${quote.normalized || quote.text}`;
        const groups = new Map();
        quotes.forEach((quote, index) => {
            const key = groupKey(quote);
            if (!key) return;
            if (!groups.has(key)) groups.set(key, { quote, outside: false });
            groups.get(key).outside ||= !!(bounds && (quote.exact && (quote.value < bounds.min || quote.value > bounds.max) || hasClass(rows[index], 'outsideRange')));
        });
        // Buy and sell books each start with their best price. All equal-price
        // rows share one group color, independent of quantity or account ownership.
        const ranked = [...groups.entries()].sort((a, b) => side === 'asks' ?
            a[1].quote.value - b[1].quote.value : b[1].quote.value - a[1].quote.value);
        const bestKnown = quotes.every(quote => quote?.exact) || groupKey(quotes[0]) === ranked[0]?.[0];
        const palette = QUANTITY_GROUP_COLORS;
        ranked.forEach(([, group], index) => {
            group.rank = index;
            group.best = index === 0 && bestKnown && group.quote.exact && !group.outside;
            group.color = index === 0 && !group.best ? '#b4bdcf' : palette[index] ||
                `hsl(${((index - palette.length) * 137.508 + 15) % 360} 80% 76%)`;
        });
        rows.forEach((row, index) => {
            const quantity = row.cells[quantityColumn];
            const quote = quotes[index];
            const group = groups.get(groupKey(quote));
            if (!quantity || !group) return;
            const isBest = group.best;
            const tier = side === 'asks' ? tr('最低卖价', 'Lowest ask') : tr('最高买价', 'Highest bid');
            const description = isBest ? `${tier} · ${tr('最优价格组', 'Best price group')}` :
                `${tr('价格组', 'Price group')} ${group.rank + 1}`;
            const lines = [description, `${tr('本档价格', 'Price')}: ${quote.exact ? priceText(quote.value) : quote.text}`,
                tr('同价数量同色；成交顺序仍按游戏队列', 'Equal-price quantities share a color; native queue order still applies')];
            if (!quote.exact) lines.push(tr('仅按页面显示价格分组，精确值尚未确认', 'Grouped by displayed price; exact value not confirmed'));
            if (group.outside) lines.push(tr('成交区间外，可能受边界限制或延迟成交', 'Outside range; band limits or delayed execution may apply'));
            lines.push(bounds ? `${tr('可交易区间', 'Tradable range')}: ${priceText(bounds.min)} – ${priceText(bounds.max)}` :
                tr('无有效成交区间，按盘口档位判断', 'No valid band; using book tiers'));
            mark(quantity, isBest ? 'quantity-best' : 'quantity', lines.join('\n'), touched, group.color);
        });
    }

    function selectedLevel(panel, source) {
        if (source) return source.level;
        const item = panel?.querySelector(selector('currentItem'));
        if (!item) return null;
        // Materials may render only the icon/container, without an Item_item
        // wrapper. Absence of a native +level badge means ordinary price tiers.
        const nativeItem = item.querySelector('[class*="Item_item__"]') || item;
        const badge = nativeItem.querySelector('[class*="Item_enhancementLevel__"]');
        // Other plugins can add +1/+4 shortcut buttons beside the item. Their
        // text is unrelated to enhancement and must never select the 5x gap.
        const text = pageText(badge);
        if (!text) return 0;
        const match = text.match(/^\+\s*(\d{1,2})$/);
        return match ? parseLevel(match[1]) : null;
    }

    function parseLevel(value) {
        if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d{1,2}$/.test(value))) return null;
        const level = Number(value);
        return Number.isInteger(level) && level >= 0 && level <= 20 ? level : null;
    }

    function marketContext(panel, tables, source, bounds) {
        function topQuote(side) {
            const entry = tables.find(entry => entry.info.side === side);
            const orders = source?.book.orderBooks?.[source.level]?.[side];
            if (!entry) {
                const value = orders?.[0]?.price;
                return { quote: validPrice(value) ? { value, exact: true, text: priceText(value) } : null,
                    empty: Array.isArray(orders) && orders.length === 0 };
            }
            const { quotes, empty, blank } = readTable(entry.table, entry.info, source);
            if (empty || blank) return { quote: null, empty };
            if (quotes.length && quotes.every(quote => quote?.exact)) {
                return { quote: quotes.reduce((a, b) => (side === 'asks' ? b.value < a.value : b.value > a.value) ? b : a), empty: false };
            }
            // Reading the native first quote does not require a 1:1 DOM row
            // count (other plugins can add rows or separators).
            const raw = orders?.[0]?.price;
            if (validPrice(raw)) return { quote: { value: raw, exact: true, text: priceText(raw) }, empty: false };
            return { quote: quotes[0] || null, empty: false };
        }
        const level = selectedLevel(panel, source);
        const ask = topQuote('asks');
        const bid = topQuote('bids');
        return { level, ask: ask.quote, bid: bid.quote, askEmpty: ask.empty, bidEmpty: bid.empty, bounds };
    }

    function adviceContext(context, isSell) {
        const { level, ask, bid, bounds } = context;
        const base = isSell ? ask : bid;
        let price = null;
        let stepPrice = null;
        let reason = '';
        if (isSell ? context.askEmpty : context.bidEmpty) reason = isSell ?
            tr('当前无卖单，不推测建议卖价', 'No asks; no suggested sell price') :
            tr('当前无买单，不推测建议买价', 'No bids; no suggested buy price');
        else if (!base) reason = isSell ? tr('未读取到卖一数值', 'Lowest ask number could not be read') : tr('未读取到买一数值', 'Highest bid number could not be read');
        else if (!base.exact) reason = tr('盘口缩写无法唯一还原到合法档位', 'Book abbreviation does not identify one legal price tier');
        else if (level === null && base.value >= 100) reason = tr('未识别强化等级，暂不推测档距', 'Enhancement level unavailable; tick size is unknown');
        else {
            const advice = suggestedPrice(base.value, level || 0, isSell, bounds);
            price = advice.price;
            stepPrice = advice.stepPrice;
            if (advice.noLegalTier) reason = tr('区间内没有可确认的价格档位', 'No confirmed price tier within this range');
            else if (!bounds) reason = tr('无有效成交区间，按盘口档位判断', 'No valid band; using book tiers');
        }
        return { ...context, price, stepPrice, reason };
    }

    function priceRelation(price, context, isSell = true) {
        const { ask, bid, askEmpty, bidEmpty, bounds } = context;
        if (!validPrice(price)) return { tone: 'limit', brief: tr('价格未读取', 'Price unavailable'), text: tr('未读取到当前填写价格', 'Current price not readable') };
        if (bounds && (price < bounds.min || price > bounds.max)) return { tone: 'outside', brief: tr('成交区间外', 'Outside range'), text:
            tr('区间外可挂单，但会受边界限制或等待区间移动', 'Outside-range listing; band limits or delayed execution apply') };

        // Both sides use the same priority: band, execution risk, then queue rank.
        // A confirmed empty side is different from an unreadable or absent quote.
        const opposite = isSell ? bid : ask;
        const oppositeEmpty = isSell ? bidEmpty : askEmpty;
        const own = isSell ? ask : bid;
        const ownEmpty = isSell ? askEmpty : bidEmpty;
        if (opposite?.exact) {
            const crosses = isSell ? price <= opposite.value : price >= opposite.value;
            if (crosses) {
                if (bounds && (opposite.value < bounds.min || opposite.value > bounds.max)) return {
                    tone: 'limit', brief: isSell ? tr('买一在区间外', 'Bid outside range') : tr('卖一在区间外', 'Ask outside range'),
                    text: tr('价格已跨及区间外的对侧报价，不能仅按报价判断即时成交', 'Price crosses an outside-range counterquote; immediate execution is uncertain') };
                return { tone: 'other', brief: tr('可能直接成交', 'May execute immediately'), text: isSell ?
                    tr('卖价等于或低于右一（买一），可能直接成交', 'Sell price equals or falls below the highest bid; may execute immediately') :
                    tr('买价等于或高于左一（卖一），可能直接成交', 'Buy price equals or exceeds the lowest ask; may execute immediately') };
            }
        } else if (!oppositeEmpty) return { tone: 'limit',
            brief: isSell ? tr('买一未确认', 'Bid unavailable') : tr('卖一未确认', 'Ask unavailable'), text: isSell ?
                tr('买一未读取或精确值未确认，不能当作无买单', 'Highest bid unreadable or inexact; cannot assume no bids') :
                tr('卖一未读取或精确值未确认，不能当作无卖单', 'Lowest ask unreadable or inexact; cannot assume no asks') };

        const safety = oppositeEmpty ? (isSell ? tr('当前无买单', 'No bids currently') : tr('当前无卖单', 'No asks currently')) :
            (isSell ? tr('高于右一（买一）', 'Above the highest bid') : tr('低于左一（卖一）', 'Below the lowest ask'));
        if (own?.exact) {
            if (price === own.value) return { tone: 'limit', brief: tr('同价排队', 'Same-price queue'), text:
                `${isSell ? tr('等于左一（卖一）', 'Equals the lowest ask') : tr('等于右一（买一）', 'Equals the highest bid')}；${safety}` };
            const better = isSell ? price < own.value : price > own.value;
            return { tone: better ? 'best' : 'uncompetitive', brief: isSell ?
                (better ? tr('优于卖一', 'Better than lowest ask') : tr('高于卖一', 'Above lowest ask')) :
                (better ? tr('优于买一', 'Better than highest bid') : tr('低于买一', 'Below highest bid')),
                text: `${isSell ? (better ? tr('低于左一（卖一）', 'Below the lowest ask') : tr('高于左一（卖一），价格不占优', 'Above the lowest ask; less competitive')) :
                    (better ? tr('高于右一（买一）', 'Above the highest bid') : tr('低于右一（买一），价格不占优', 'Below the highest bid; less competitive'))}；${safety}` };
        }
        if (ownEmpty) return { tone: 'best', brief: isSell ? tr('首个卖单', 'First ask') : tr('首个买单', 'First bid'), text:
            `${isSell ? tr('当前无卖单，此价将成为首个卖价', 'No asks; this would be the first ask') : tr('当前无买单，此价将成为首个买价', 'No bids; this would be the first bid')}；${safety}` };
        return { tone: 'limit', brief: isSell ? tr('卖一未确认', 'Ask unavailable') : tr('买一未确认', 'Bid unavailable'), text: isSell ?
            tr('卖一未读取或精确值未确认，无法比较卖单优先级', 'Lowest ask unreadable or inexact; sell priority unknown') :
            tr('买一未读取或精确值未确认，无法比较买单优先级', 'Highest bid unreadable or inexact; buy priority unknown') };
    }

    function listingModal(isSell) {
        const label = isSell ? /出售|卖出|賣出|sell/i : /购买|买入|買入|購買|收购|收購|buy/i;
        return [...document.querySelectorAll(selector('modalContent'))].find(modal =>
            modal.getClientRects().length && label.test(modal.querySelector(selector('header'))?.textContent || '') &&
            !/立即|(?:sell|buy)\s*now/i.test(modal.querySelector(selector('header'))?.textContent || '')) || null;
    }

    function modalPrice(modal) {
        const controls = modal.querySelector(selector('priceInputs'));
        const input = controls?.querySelector('input');
        const typed = input && quoteFromText(input.value);
        // A literal typed value is an explicit amount, not a truncated label.
        if (typed && validPrice(typed.value)) return { ...typed, exact: true };
        const source = marketState(modal);
        const displayed = domPrice(controls?.querySelector(selector('priceDisplay')) || controls?.querySelector(selector('input')));
        if (displayed) return resolveQuote(displayed, parseLevel(source?.state.enhancementLevelInput) ??
            selectedLevel(modal.closest(selector('marketListings')), null));
        if (typeof source?.state.isSell === 'boolean') {
            const value = source.state.isPriceEditing ? source.state.priceInputDraft : source.state.priceInput;
            return typeof value === 'number' ? (validPrice(value) ? { value, exact: true, text: priceText(value) } : null) : quoteFromText(value);
        }
        return null;
    }

    function modalContext(context, modal, isSell) {
        const source = marketState(modal);
        const level = parseLevel(source?.state.enhancementLevelInput);
        const fullBest = exactNumber(pageText(modal.querySelector(selector('bestPrice'))));
        const side = isSell ? 'ask' : 'bid';
        if (!source || level === null || level === context.level) return fullBest === null ? context :
            { ...context, [side]: { value: fullBest, exact: true, text: priceText(fullBest) }, [`${side}Empty`]: false };
        const quote = side => {
            const value = source.book.orderBooks?.[level]?.[side]?.[0]?.price;
            return validPrice(value) ? { value, exact: true, text: priceText(value) } : null;
        };
        const min = source.book.priceBandMins?.[level];
        const max = source.book.priceBandMaxs?.[level];
        return { ...context, level, ask: quote('asks'), bid: quote('bids'),
            askEmpty: Array.isArray(source.book.orderBooks?.[level]?.asks) && source.book.orderBooks[level].asks.length === 0,
            bidEmpty: Array.isArray(source.book.orderBooks?.[level]?.bids) && source.book.orderBooks[level].bids.length === 0,
            ...(fullBest === null ? {} : { [side]: { value: fullBest, exact: true, text: priceText(fullBest) }, [`${side}Empty`]: false }),
            bounds: priceBounds(min, max),
            price: null, stepPrice: null, reason: '' };
    }

    function preview(host, placement, context, quote, modal, touchedPreviews, isSell) {
        const location = `${modal ? 'modal' : 'market'}-${isSell ? 'sell' : 'buy'}`;
        let element = host.querySelector(`.${PREFIX}-sell-preview[data-location="${location}"]`);
        if (!element) {
            element = document.createElement('div');
            element.className = `${PREFIX}-sell-preview`;
            element.dataset.location = location;
            const main = document.createElement('div');
            main.className = `${PREFIX}-preview-heading`;
            const info = document.createElement('button');
            info.type = 'button';
            info.className = `${PREFIX}-info-toggle`;
            const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            icon.setAttribute('viewBox', '0 0 24 24');
            icon.setAttribute('aria-hidden', 'true');
            icon.setAttribute('focusable', 'false');
            icon.setAttribute('fill', 'none');
            icon.setAttribute('stroke', 'currentColor');
            icon.setAttribute('stroke-width', '2');
            icon.setAttribute('stroke-linecap', 'round');
            icon.setAttribute('stroke-linejoin', 'round');
            const chevron = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
            chevron.setAttribute('points', '9 5 16 12 9 19');
            icon.appendChild(chevron);
            info.appendChild(icon);
            info.setAttribute('aria-label', tr('价格详情', 'Price details'));
            info.setAttribute('aria-expanded', 'false');
            info.title = tr('点击查看详情', 'Click to show details');
            const body = document.createElement('div');
            body.className = `${PREFIX}-info-body`;
            body.id = `${PREFIX}-details-${++previewDetailId}`;
            body.hidden = true;
            info.setAttribute('aria-controls', body.id);
            info.addEventListener('click', event => {
                event.stopPropagation();
                body.hidden = !body.hidden;
                info.setAttribute('aria-expanded', String(!body.hidden));
                info.title = body.hidden ? tr('点击查看详情', 'Click to show details') : tr('点击收起详情', 'Click to hide details');
            });
            const summary = document.createElement('strong');
            const full = document.createElement('span');
            full.className = `${PREFIX}-summary-full`;
            const compact = document.createElement('span');
            compact.className = `${PREFIX}-summary-compact`;
            compact.setAttribute('aria-hidden', 'true');
            summary.append(full, compact);
            main.append(summary, info);
            element.append(main, body);
            if (placement) placement.before(element);
            else if (isSell) host.prepend(element);
            else host.appendChild(element);
        }
        const price = quote?.exact ? quote.value : null;
        const relation = !modal && !quote ? { tone: 'limit', brief: (isSell ? context.askEmpty : context.bidEmpty) ?
            (isSell ? tr('无卖单参考', 'No ask reference') : tr('无买单参考', 'No bid reference')) : tr('暂无法计算', 'Unavailable'),
            text: context.reason || (isSell ? tr('未读取到卖一数值', 'Lowest ask number not readable') : tr('未读取到买一数值', 'Highest bid number not readable')) } :
            priceRelation(price, context, isSell);
        // A confirmed band is useful even without a same-side quote. Label it
        // as a range, never as a synthetic bid/ask or an executable suggestion.
        const rangeReference = !modal && !quote && !!context.bounds;
        if (element.dataset.rangeReference !== String(rangeReference)) element.dataset.rangeReference = String(rangeReference);
        const label = quote ? (quote.exact ? priceText(quote.value) : quote.text) : rangeReference ?
            `${priceText(context.bounds.min)}–${priceText(context.bounds.max)}` : '—';
        const ask = context.ask ? (context.ask.exact ? priceText(context.ask.value) : context.ask.text) :
            (context.askEmpty ? tr('无卖单', 'No asks') : tr('未确认', 'Unconfirmed'));
        const bid = context.bid ? (context.bid.exact ? priceText(context.bid.value) : context.bid.text) :
            (context.bidEmpty ? tr('无买单', 'No bids') : tr('未确认', 'Unconfirmed'));
        const labelName = rangeReference ? (isSell ? tr('卖价范围', 'Sell range') : tr('买价范围', 'Buy range')) :
            modal ? (isSell ? tr('卖价', 'Sell price') : tr('买价', 'Buy price')) :
            (isSell ? tr('建议卖价', 'Suggested sell price') : tr('建议买价', 'Suggested buy price'));
        const base = isSell ? context.ask : context.bid;
        const heading = `${labelName} ${label} · ${relation.brief || relation.text}`;
        const compactPrice = rangeReference ? `${nativePriceFormat(context.bounds.min).label}–${nativePriceFormat(context.bounds.max).label}` :
            quote?.exact && quote.value >= 100000 ? nativePriceFormat(quote.value).label : label;
        const compactHeading = `${rangeReference ? (isSell ? tr('卖价范围', 'Sell range') : tr('买价范围', 'Buy range')) :
            (isSell ? tr('卖', 'Sell') : tr('买', 'Buy'))} ${compactPrice}`;
        const detail = [
            `${labelName} ${label}`,
            relation.text,
            `${tr('左一 / 卖一', 'Lowest ask')} ${ask}`,
            `${tr('右一 / 买一', 'Highest bid')} ${bid}`,
            !modal && base?.recovered ? `${isSell ? tr('页面卖价', 'Displayed ask') : tr('页面买价', 'Displayed bid')} ${base.text} = ${priceText(base.value)}` : '',
            context.bounds ? `${tr('成交区间', 'Tradable range')} ${priceText(context.bounds.min)}–${priceText(context.bounds.max)}` :
                tr('无有效成交区间，按盘口档位判断', 'No valid band; using book tiers'),
            !modal && context.stepPrice !== null ?
                `${context.level > 0 ? tr('强化 +', 'Enhanced +') + context.level : tr('普通档距', 'Normal tiers')} · ${isSell ? tr('低一档原价', 'Previous tier before limits') : tr('高一档原价', 'Next tier before limits')} ${priceText(context.stepPrice)}（${tr('档差', 'Gap')} ${priceText(Math.abs(base.value - context.stepPrice))}）` : '',
            !modal && context.price !== null && base?.exact && (isSell ? context.price < base.value : context.price > base.value) ?
                `${isSell ? tr('比卖一低', 'Below lowest ask by') : tr('比买一高', 'Above highest bid by')} ${priceText(Math.abs(base.value - context.price))}` : '',
            !modal && context.stepPrice !== null && context.price !== context.stepPrice ? tr('建议价已停在成交区间边界', 'Suggestion stops at the tradable boundary') : '',
            !modal ? context.reason : '',
            tr('仅作价格参考', 'Price guidance only')
        ].filter(Boolean).join('\n');
        if (element.dataset.tone !== relation.tone) element.dataset.tone = relation.tone;
        const full = element.querySelector(`.${PREFIX}-summary-full`);
        const compact = element.querySelector(`.${PREFIX}-summary-compact`);
        if (full.textContent !== heading) full.textContent = heading;
        if (compact.textContent !== compactHeading) compact.textContent = compactHeading;
        const body = element.querySelector(`.${PREFIX}-info-body`);
        if (body.textContent !== detail) body.textContent = detail;
        touchedPreviews.add(element);
        return relation;
    }

    function newListingButton(panel, isSell) {
        const container = panel.querySelector(selector('newListingButtonsContainer'));
        const label = isSell ? /新出售|新卖出|新增出售|new\s*sell\s*listing/i : /新购买|新买入|新收购|新購買|新買入|新收購|new\s*buy\s*listing/i;
        return container && [...container.querySelectorAll('button, [role="button"], [class*="Button_button"]')]
            .find(button => label.test(pageText(button)));
    }

    function clearHints() {
        for (const element of marked) clearMark(element);
        document.querySelectorAll(`.${PREFIX}-badge, .${PREFIX}-legend, .${PREFIX}-sell-preview, .${PREFIX}-preview-bar`).forEach(element => element.remove());
        activeListing = null;
    }

    function update() {
        if (!isEnabled()) { clearHints(); return; }
        const touched = new Set();
        const touchedPreviews = new Set();
        const visibleModal = activeListing?.panel.isConnected ? listingModal(activeListing.isSell) : null;
        document.querySelectorAll(selector('marketListings')).forEach(panel => {
            const tables = [...panel.querySelectorAll('table')].map(table => ({ table, info: tableInfo(table) }))
                .filter(entry => entry.info);
            if (!tables.length) return;
            const source = marketState(tables[0].table);
            const bounds = boundsFor(panel, source);
            tables.forEach(({ table, info }) => {
                updateTable(table, info, source, bounds, touched);
            });
            const container = panel.querySelector(selector('orderBooksContainer')) || tables[0].table.parentElement;
            if (!container) return;
            let bar = panel.querySelector(`.${PREFIX}-preview-bar`);
            if (!bar) {
                bar = document.createElement('div');
                bar.className = `${PREFIX}-preview-bar`;
                bar.setAttribute('role', 'group');
                bar.setAttribute('aria-label', tr('买卖价格参考', 'Sell and buy price guidance'));
                container.before(bar);
            }
            const context = marketContext(panel, tables, source, bounds);
            for (const isSell of [true, false]) {
                const button = newListingButton(panel, isSell);
                if (!button) continue;
                const advice = adviceContext(context, isSell);
                const quote = advice.price === null ? null : { value: advice.price, exact: true };
                const relation = preview(bar, null, advice, quote, false, touchedPreviews, isSell);
                mark(button, relation.tone, advice.price === null ? [advice.reason,
                    advice.bounds ? `${tr('成交区间', 'Tradable range')} ${priceText(advice.bounds.min)}–${priceText(advice.bounds.max)}` : ''].filter(Boolean).join('\n') :
                    `${isSell ? tr('建议卖价', 'Suggested sell price') : tr('建议买价', 'Suggested buy price')}: ${priceText(advice.price)}\n${relation.text}`, touched);
            }
            const modal = activeListing?.panel === panel ? visibleModal : null;
            if (modal) {
                const controls = modal.querySelector(selector('priceInputs'));
                if (controls) {
                    const relation = preview(modal, controls, modalContext(context, modal, activeListing.isSell), modalPrice(modal), true, touchedPreviews, activeListing.isSell);
                    const input = controls.querySelector('input') || controls.querySelector(selector('priceDisplay'));
                    if (input) mark(input, relation.tone, relation.text, touched);
                }
            }
        });
        for (const button of marked) if (!touched.has(button)) clearMark(button);
        document.querySelectorAll(`.${PREFIX}-badge, .${PREFIX}-legend`).forEach(element => element.remove());
        document.querySelectorAll(`.${PREFIX}-sell-preview`).forEach(element => {
            if (!touchedPreviews.has(element)) element.remove();
        });
        document.querySelectorAll(`.${PREFIX}-preview-bar`).forEach(bar => {
            if (!bar.querySelector(`.${PREFIX}-sell-preview`)) bar.remove();
        });
    }

    function refresh() {
        timer = null;
        // Mutations here belong to this plugin and must not trigger another pass.
        observer.disconnect();
        try {
            update();
        } catch (error) {
            for (const button of marked) clearMark(button);
            document.querySelectorAll(`.${PREFIX}-badge, .${PREFIX}-legend, .${PREFIX}-sell-preview, .${PREFIX}-preview-bar`).forEach(element => element.remove());
            console.warn('[MWI Loot Market] Unable to read the market layout:', error);
        } finally {
            observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true,
                attributeFilter: ['class', 'title', 'value'] });
        }
    }

    function schedule() {
        if (timer === null) timer = window.setTimeout(refresh, 100);
    }

    // Observe the user's native action only to attach a read-only hint.
    document.addEventListener('click', event => {
        if (!event.isTrusted || !(event.target instanceof Element)) return;
        const panel = event.target.closest(selector('marketListings'));
        if (!panel) return;
        for (const isSell of [true, false]) {
            const button = newListingButton(panel, isSell);
            if (!button?.contains(event.target) || button.disabled || button.getAttribute('aria-disabled') === 'true' ||
                button.matches('[class*="Button_disabled"]')) continue;
            activeListing = { panel, isSell };
            schedule();
            break;
        }
    }, true);

    for (const type of ['pointerdown', 'keydown', 'input']) {
        document.addEventListener(type, event => {
            if (event.target instanceof Element && event.target.closest(selector('modalContent'))) schedule();
        }, true);
    }

    observer = new MutationObserver(records => {
        const relevant = records.some(record => {
            const element = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
            const scope = `${selector('marketListings')}, ${selector('modalContent')}`;
            if (element?.closest(scope)) return true;
            return [...record.addedNodes, ...record.removedNodes].some(node =>
                node.nodeType === Node.ELEMENT_NODE &&
                (node.matches(scope) || node.querySelector(scope)));
        });
        if (relevant) schedule();
    });
    refresh();
    return { refresh: schedule };
  }

  loadState();
  drinkWarning = installDrinkStockWarning();
  scrollExpiry = installScrollExpiry();
  installTaskCapacityTime();
  installHouseInventoryTab();
  marketHints = installMarketHints({
    binPrice: marketBinPrice,
    suggestedPrice: suggestedMarketPrice,
    isEnabled: () => state.settings.marketHints && !document.getElementById("mwi-market-tier-style"),
    priceBounds: marketPriceBounds,
  });
  render();
  serviceQueue();

  // The game replaces large parts of the page when switching panels or characters.
  // Keep the small queue UI alive without touching the game's React tree.
  let scheduled = false;
  const observer = new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      if (!document.getElementById(ROOT_ID)) render();
      else {
        syncBattleAddButton();
        refreshInventoryDisplay();
        syncInventoryTools();
      }
    });
  });
  observer.observe(document.body, { childList: true, characterData: true, subtree: true });
  setInterval(serviceQueue, 1500);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    collection.nextReadAt = 0;
    serviceQueue();
  });
  const reposition = () => {
    const root = document.getElementById(ROOT_ID);
    if (root) placeWidget(root);
    syncMarketSaleNav();
  };
  window.addEventListener("resize", reposition);
  window.visualViewport?.addEventListener("resize", reposition);
  window.visualViewport?.addEventListener("scroll", reposition);
  window.addEventListener("pageshow", () => { collection.nextReadAt = 0; serviceQueue(); });
  window.addEventListener("keydown", (event) => {
    if (document.getElementById(INVENTORY_DIALOG_ID)?.open) return;
    if (event.key !== "Escape" || batch.phase === "idle" || (batch.source === "queue" && !state.expanded)) return;
    const root = batch.source === "inventory" ? inventoryTools.host : document.getElementById(ROOT_ID);
    // This is an inline view, not a modal: leave the game's shortcuts alone
    // unless the user's focus/pointer is inside our widget.
    if (!root || (!root.contains(event.target) && !root.matches(":hover"))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (["preparing", "running"].includes(batch.phase)) stopBatch(); else closeBatch();
  }, true);
});
