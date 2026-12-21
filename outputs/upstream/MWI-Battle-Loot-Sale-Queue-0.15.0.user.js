// ==UserScript==
// @name         MWI 战利品待售队列
// @namespace    https://www.milkywayidlecn.com/
// @version      0.15.0
// @author       NoTimeee
// @description  一键收集可交易战斗掉落，显示库存及税后估值；支持浮动面板内多选、预览并批量左侧挂单或右侧立即出售，无额外交易弹窗，默认按所选物品的实际库存数量处理。
// @license      MIT
// @match        https://www.milkywayidlecn.com/game*
// @match        https://www.milkywayidle.com/game*
// @run-at       document-idle
// @grant        none
// @downloadURL https://update.greasyfork.org/scripts/599197/MWI%20%E6%88%98%E5%88%A9%E5%93%81%E5%BE%85%E5%94%AE%E9%98%9F%E5%88%97.user.js
// @updateURL https://update.greasyfork.org/scripts/599197/MWI%20%E6%88%98%E5%88%A9%E5%93%81%E5%BE%85%E5%94%AE%E9%98%9F%E5%88%97.meta.js
// ==/UserScript==

/*
 * Batch-market workflow inspired by SHIIN's MIT-licensed
 * "[MWI]批量开箱、挂单、出售" v2.0.1. The integration below is rewritten
 * for this queue, using the existing connection rather than replacing WebSocket.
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

(function () {
  "use strict";

  const STYLE_ID = "mwi-battle-loot-sale-queue-style";
  const ROOT_ID = "mwi-battle-loot-sale-queue";
  const ADD_BUTTON_ID = "mwi-battle-loot-sale-add";
  const MARKET_NAV_ID = "mwi-battle-loot-sale-market-nav";
  const BATCH_PANEL_ID = "mwi-battle-loot-sale-batch-inline";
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
    sortMode: "default",
    current: 0,
    busy: false,
    message: "",
    messageTimer: 0,
    expanded: false,
    position: { x: 0, y: 0 },
    suppressClickUntil: 0,
    pendingTrade: null,
    multiSelect: false,
    selectedKeys: new Set(),
  };
  const batch = {
    phase: "idle", mode: "listing", rows: [], stopped: false,
    core: null, connection: null, characterKey: "", cancelRead: null,
    summary: "", createdAt: 0,
  };
  let liveItemHost = null;
  let lastItemSourceSearch = 0;
  let cachedInventorySource = null;
  let cachedInventoryCounts = null;
  let cachedInventoryAt = 0;
  let marketData = null;
  let marketTimestamp = 0;
  let marketSource = "";
  let marketLoading = false;
  let marketError = "";
  let marketVisibilityObserver = null;
  let observedMarketContainers = [];
  let saleMarketSession = false;
  let saleMarketSessionStartedAt = 0;
  let saleMarketModalSeen = false;

  const text = (node) => String(node?.innerText || node?.textContent || "")
    .replace(/\s+/g, " ")
    .trim();

  const visible = (node) => {
    if (!node || !(node instanceof Element)) return false;
    const style = getComputedStyle(node);
    return style.display !== "none" && style.visibility !== "hidden" && node.getClientRects().length > 0;
  };

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function getCharacterKey() {
    try {
      return new URL(location.href).searchParams.get("characterId") || "default";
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
  }

  function selectedQueueItems() {
    return state.multiSelect ? state.queue.filter((item) => state.selectedKeys.has(itemKey(item))) : [];
  }

  function canSelectQueueItem(item) {
    if (!state.busy) return true;
    return batch.phase === "preview" && batch.rows.some((row) => itemKey(row) === itemKey(item) && row.status === "ready");
  }

  function setQueueItemSelected(item, selected) {
    if (!state.multiSelect || !item || !canSelectQueueItem(item)) return;
    const key = itemKey(item);
    if (selected) state.selectedKeys.add(key); else state.selectedKeys.delete(key);
    if (batch.phase === "preview") {
      const row = batch.rows.find((candidate) => itemKey(candidate) === key && candidate.status === "ready");
      if (row) row.selected = selected;
    }
  }

  function changeQueueSelection(action) {
    if (!state.multiSelect || (state.busy && batch.phase !== "preview")) return;
    const items = batch.phase === "preview" ? batch.rows.filter((row) => row.status === "ready") : state.queue;
    for (const item of items) {
      setQueueItemSelected(item, action === "all" || (action === "invert" && !state.selectedKeys.has(itemKey(item))));
    }
    render();
  }

  function toggleMultiSelect() {
    if (state.busy) return;
    state.multiSelect = !state.multiSelect;
    state.selectedKeys.clear();
    render();
  }

  function selectQueueTile(index) {
    const item = state.queue[index];
    if (!item || !canSelectQueueItem(item)) return;
    if (state.multiSelect) setQueueItemSelected(item, !state.selectedKeys.has(itemKey(item)));
    state.current = index;
    saveState();
    render();
    document.getElementById(ROOT_ID)?.querySelector(`[data-action="select"][data-index="${index}"]`)?.focus({ preventScroll: true });
  }

  function loadState() {
    state.characterKey = getCharacterKey();
    state.position = { x: Math.max(8, window.innerWidth - 64), y: Math.max(8, window.innerHeight - 170) };
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey()) || "null");
      state.queue = Array.isArray(saved?.queue) ? saved.queue.filter((item) => item?.itemHrid) : [];
      state.defaultOrder = Array.isArray(saved?.defaultOrder) ? saved.defaultOrder.filter(Boolean) : [];
      syncDefaultOrder();
      state.sortMode = ["default", "drop", "stock"].includes(saved?.sortMode) ? saved.sortMode : "default";
      state.pendingTrade = saved?.pendingTrade?.itemHrid ? saved.pendingTrade : null;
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
      state.sortMode = "default";
      state.current = 0;
    }
  }

  function saveState() {
    localStorage.setItem(storageKey(), JSON.stringify({
      queue: state.queue,
      defaultOrder: state.defaultOrder,
      sortMode: state.sortMode,
      current: state.current,
      position: state.position,
      pendingTrade: state.pendingTrade,
    }));
  }

  function getShoppingApi() {
    return window.MWITools?.shopping || null;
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
    if (!node) return null;
    const key = Object.getOwnPropertyNames(node).find((name) =>
      name.startsWith("__reactFiber") ||
      name.startsWith("__reactInternalInstance"));
    return key ? node[key] : null;
  }

  function liveItemSource() {
    if (liveItemHost?.state?.characterItemMap) {
      return liveItemHost.state.characterItemMap;
    }
    if (Date.now() - lastItemSourceSearch < 5000) return null;
    lastItemSourceSearch = Date.now();
    const targets = [
      document.querySelector('[class*="Inventory_inventory"]'),
      document.querySelector('[class*="MarketplacePanel_marketplacePanel"]'),
      document.getElementById("root"),
    ];
    for (const target of targets) {
      let fiber = findReactFiber(target);
      let fallback = null;
      for (let depth = 0; fiber && depth < 250; depth += 1, fiber = fiber.return) {
        const host = fiber.stateNode;
        if (host?.state?.characterItemMap) {
          liveItemHost = host;
          return host.state.characterItemMap;
        }
        const props = fiber.memoizedProps;
        if (!fallback && props?.characterItemMap) {
          fallback = props.characterItemMap;
        }
      }
      if (fallback) return fallback;
    }
    // The inventory can be rendered through a portal; search the game root too.
    const root = document.getElementById("root");
    const fibers = [];
    const push = (value) => {
      const fiber = value?.current || value;
      if (fiber && typeof fiber === "object") fibers.push(fiber);
    };
    push(root?._reactRootContainer?.current);
    push(root?._reactRootContainer?._internalRoot?.current);
    for (const node of [root, document.body]) {
      for (const key of Object.getOwnPropertyNames(node || {})) {
        if (/^__react(?:Container|Fiber|InternalInstance)/.test(key)) push(node[key]);
      }
    }
    const seen = new Set();
    while (fibers.length && seen.size < 50000) {
      const fiber = fibers.pop();
      if (!fiber || seen.has(fiber)) continue;
      seen.add(fiber);
      const host = fiber.stateNode;
      if (host?.state?.characterItemMap) {
        liveItemHost = host;
        return host.state.characterItemMap;
      }
      push(fiber.child);
      push(fiber.sibling);
    }
    return null;
  }

  function inventoryCountsFromCards() {
    const root = document.querySelector('[class*="Inventory_inventory"] [class*="Inventory_items"]');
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
      && typeof host?.handleGetMarketItemOrderBooks === "function";
    if (usable(liveItemHost)) return liveItemHost;
    liveItemSource();
    if (usable(liveItemHost)) return liveItemHost;
    for (const node of [document.querySelector('[class*="GamePage_gamePage"]'),
      document.querySelector('[class*="Inventory_inventory"]')]) {
      for (let fiber = findReactFiber(node), depth = 0; fiber && depth < 250; fiber = fiber.return, depth += 1) {
        if (usable(fiber.stateNode)) return fiber.stateNode;
      }
    }
    return null;
  }

  function assertTradeSession(core = batch.core, connection = batch.connection) {
    if (!core || !connection || connection.readyState !== 1
      || core.state?.gameConn !== connection || core.state.isLoading
      || core.state.isConnecting || core.state.isFullDisconnected) {
      throw new Error("游戏连接未就绪或已变化，请刷新后重新预览。");
    }
    if (getCharacterKey() !== batch.characterKey
      || String(core.state.character?.id) !== batch.characterKey) {
      throw new Error("角色已切换，批量操作已停止。");
    }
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
    const init = window.localStorageUtil?.getInitClientData?.();
    const details = core.state?.itemDetailDict || init?.itemDetailMap;
    if (!details?.[item.itemHrid]?.isTradable || item.itemHrid === "/items/coin") return "不可交易或物品资料未读取";
    const level = Number(item.enhancementLevel || 0);
    if (!Number.isSafeInteger(level) || level < 0 || level > 20) return "强化等级无效";
    const marks = core.state?.characterItemMarkDict;
    if (!marks || typeof marks !== "object") return "无法确认物品锁定状态";
    const ranges = marks[item.itemHrid]?.lock || [];
    if (!Array.isArray(ranges)) return "物品锁定资料格式未知";
    if (ranges.some((range) => !Number.isSafeInteger(Number(range.min))
      || !Number.isSafeInteger(Number(range.max)) || Number(range.min) > Number(range.max))) return "物品锁定范围无法识别";
    if (ranges.some((range) => level >= Number(range.min) && level <= Number(range.max))) return "物品已锁定";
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

  function freeListingSlots(core) {
    const cap = Number(core.state?.characterInfo?.marketListingCap);
    const map = core.state?.myMarketListingMap;
    if (!Number.isSafeInteger(cap) || cap < 0 || !map || !Number.isSafeInteger(map.size)) return null;
    return Math.max(0, cap - map.size);
  }

  function tradeLimits() {
    const limits = window.localStorageUtil?.getInitClientData?.()?.marketplaceLimits || {};
    const positive = (value, fallback) => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : fallback;
    return {
      maxQuantity: positive(limits.maxQuantity, 1e10),
      maxPrice: positive(limits.maxPrice, 1e12),
      maxNotional: positive(limits.maxNotional, 9e15),
    };
  }

  function quoteTrade(item, books, quantity, mode) {
    if (books?.itemHrid !== item.itemHrid) throw new Error("市场行情与物品不匹配");
    if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new Error("数量无效");
    const book = books.orderBooks?.[Number(item.enhancementLevel) || 0];
    const offerPrice = (offer) => Number(offer.workingPrice || offer.price);
    const valid = (offer) => Number.isSafeInteger(offerPrice(offer)) && offerPrice(offer) > 0
      && Number.isSafeInteger(Number(offer.quantity)) && Number(offer.quantity) > 0;
    let price;
    let estimatedNet = 0;
    const rate = taxRate(item);
    if (mode === "listing") {
      const asks = (book?.asks || []).filter(valid).sort((a, b) => offerPrice(a) - offerPrice(b));
      if (!asks.length) throw new Error("没有可参考的卖单价格，请手动定价");
      price = offerPrice(asks[0]);
      estimatedNet = Math.floor(price * (1 - rate)) * quantity;
    } else {
      const bids = (book?.bids || []).filter(valid).sort((a, b) => offerPrice(b) - offerPrice(a));
      let remaining = quantity;
      for (const bid of bids) {
        const take = Math.min(remaining, Number(bid.quantity));
        price = offerPrice(bid);
        estimatedNet += Math.floor(price * (1 - rate)) * take;
        remaining -= take;
        if (!remaining) break;
      }
      if (remaining) throw new Error(`可见买单深度不足（缺 ${remaining.toLocaleString("zh-CN")} 件），不执行部分出售`);
    }
    const min = Number(books.priceBandMins?.[Number(item.enhancementLevel) || 0]) || 0;
    const max = Number(books.priceBandMaxs?.[Number(item.enhancementLevel) || 0]) || 0;
    if (max > 0 && (price < min || price > max)) throw new Error("参考价格超出交易价格区间，请手动处理");
    const limits = tradeLimits();
    if (quantity > limits.maxQuantity || price > limits.maxPrice || quantity > Math.floor(limits.maxNotional / price)) {
      throw new Error("数量、单价或挂单总额超出游戏限制");
    }
    return { price, estimatedNet, minimumNet: Math.floor(price * (1 - rate)) * quantity, min, max };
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
        } else if (mode === "instant" && data.type === "info"
          && data.message === "infoNotification.sellOrderCompleted" && notificationMatches(data, row)) {
          const coins = Number(messageVariables(data).coins);
          finish("success", "已确认出售", Number.isSafeInteger(coins) && coins >= 0 ? coins : null);
        } else if (mode === "listing" && data.type === "market_listings_updated") {
          const confirmed = (data.endMarketListings || []).some((listing) => listing.id != null
            && !knownIds.has(String(listing.id)) && listing.isSell === true && listing.itemHrid === row.itemHrid
            && Number(listing.enhancementLevel || 0) === Number(row.enhancementLevel || 0)
            && Number(listing.orderQuantity) === row.quantity && Number(listing.price) === row.price);
          if (confirmed) finish("success", "已确认新卖单");
        }
      };
      connection.addEventListener("message", onMessage);
      connection.addEventListener("close", onClose);
      connection.addEventListener("error", onClose);
      timer = setTimeout(() => finish("uncertain", "提交结果超时未知，请核对我的挂单/成交记录；未自动重试"), timeoutMs);
      try {
        connection.send = observedSend;
        ownCall = true;
        core.handlePostMarketOrder(true, row.itemHrid, row.enhancementLevel || 0, row.quantity, row.price, mode === "instant");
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
  }

  async function prepareBatch(mode) {
    if (state.busy || state.pendingTrade || !state.queue.length || !["listing", "instant"].includes(mode)) return;
    const items = selectedQueueItems();
    if (!items.length) { setMessage("请先点击“多选”，勾选要处理的物品。", 4000); return; }
    const core = findTradeCore();
    Object.assign(batch, { phase: "preparing", mode, rows: items.map((item) => ({
      ...item, quantity: 0, selected: false, status: "waiting", reason: "等待读取",
    })), stopped: false, core, connection: core?.state?.gameConn,
    characterKey: state.characterKey, summary: "正在逐项读取真实库存与市场订单簿，不会提交交易。", createdAt: Date.now() });
    state.busy = true;
    state.expanded = true;
    render();
    try {
      assertTradeSession();
      if (mode === "listing" && freeListingSlots(core) == null) throw new Error("无法读取剩余挂单槽位，请先打开游戏市场");
      for (const row of batch.rows) {
        if (batch.stopped) break;
        assertTradeSession();
        try {
          row.reason = tradeItemProblem(core, row);
          if (row.reason) throw new Error(row.reason);
          row.stock = exactTradeStock(core, row);
          if (row.stock == null) throw new Error("无法读取准确库存，不使用缩写估算数量");
          row.quantity = row.stock;
          if (!row.quantity) throw new Error("当前库存为零");
          row.status = "reading";
          row.reason = "正在读取订单簿";
          renderBatchPanel();
          const books = await requestTradeBook(core, batch.connection, row);
          assertTradeSession();
          if (batch.stopped) break;
          Object.assign(row, quoteTrade(row, books, row.quantity, mode));
          const vendor = Number((core.state.itemDetailDict || getItemDetailMap())?.[row.itemHrid]?.sellPrice) || 0;
          if (row.price < vendor) throw new Error("参考价格低于商店最低售价");
          row.status = "ready";
          row.selected = true;
          row.reason = "按实际库存数量，待确认";
        } catch (error) {
          row.status = "skipped";
          row.reason = error.message;
          state.selectedKeys.delete(itemKey(row));
        }
        renderBatchPanel();
        if (!batch.stopped) await sleep(150);
      }
      batch.phase = batch.stopped ? "done" : "preview";
      batch.summary = batch.stopped ? "读取已停止，未提交任何交易。"
        : "核对并勾选要处理的物品；确认前不会提交。成功的项目将从待售队列移除。";
    } catch (error) {
      batch.phase = "done";
      batch.summary = error.message;
    }
    if (batch.phase === "done") state.busy = false;
    render();
  }

  function currentDepthCovers(books, row) {
    const bids = books.orderBooks?.[Number(row.enhancementLevel) || 0]?.bids || [];
    let available = 0;
    for (const bid of bids) {
      const price = Number(bid.workingPrice || bid.price);
      const quantity = Number(bid.quantity);
      if (Number.isSafeInteger(price) && price >= row.price && Number.isSafeInteger(quantity) && quantity > 0) available += quantity;
    }
    return available >= row.quantity;
  }

  async function executeBatch() {
    if (batch.phase !== "preview" || batch.stopped || state.pendingTrade) return;
    const rows = batch.rows.filter((row) => row.selected && row.status === "ready");
    if (!rows.length) return;
    try {
      assertTradeSession();
      if (batch.mode === "listing" && (freeListingSlots(batch.core) ?? -1) < rows.length) {
        throw new Error("挂单槽位不足，请减少勾选数量；不会自动领取或取消已有挂单。");
      }
    } catch (error) { batch.summary = error.message; renderBatchPanel(); return; }
    batch.phase = "running";
    batch.summary = "正在执行；请勿同时手动交易或运行其他自动交易脚本。停止只会阻止后续项，不会撤销已提交项。";
    render();
    try {
      for (let index = 0; index < rows.length && !batch.stopped; index += 1) {
        const row = rows[index];
        try {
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
          if (batch.mode === "listing" && quote.price !== row.price) throw new Error("最低卖单价已变化，重新预览后再挂单");
          if (batch.mode === "instant" && (quote.price < row.price || !currentDepthCovers(books, row))) {
            throw new Error("买单价格或深度已变差，未出售；请重新预览");
          }
          if (books.priceBandMaxs?.[row.enhancementLevel || 0] > 0
            && row.price < Number(books.priceBandMins?.[row.enhancementLevel || 0])) throw new Error("确认价格已低于新的价格区间，未提交");
          // No await between this last inventory/lock/session check and submission.
          assertTradeSession();
          const lastProblem = tradeItemProblem(batch.core, row);
          if (lastProblem) throw new Error(lastProblem);
          const lastStock = exactTradeStock(batch.core, row);
          if (lastStock == null || lastStock < row.quantity) throw new Error("库存已减少，未提交");
          row.status = "submitting";
          row.reason = "已提交，等待确认";
          renderBatchPanel();
          const result = await submitTradeRow(batch.core, batch.connection, row, batch.mode);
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
        if (!batch.stopped && index < rows.length - 1) await sleep(2000);
      }
    } finally {
      batch.phase = "done";
      state.busy = false;
      const successes = rows.filter((row) => row.status === "success").length;
      const skipped = rows.filter((row) => row.status === "skipped").length;
      batch.summary = `${batch.mode === "listing" ? "批量挂单" : "批量出售"}${batch.stopped ? "已停止" : "结束"}：成功 ${successes} 项，跳过 ${skipped} 项。${state.pendingTrade ? "有一项结果待核对，已禁止继续提交；请检查我的挂单/成交记录。" : "未处理的项目仍保留在待售队列。"}`;
      render();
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
    state.busy = false;
    render();
  }

  function acknowledgePendingTrade() {
    if (state.busy || !state.pendingTrade) return;
    const pending = state.pendingTrade;
    if (!window.confirm(`请先核对游戏“我的挂单”和成交记录：\n${pending.name} × ${pending.quantity}，单价 ${pending.price}\n操作：${pending.mode === "instant" ? "立即出售" : "卖单挂单"}\n\n已人工核对？确认将解除保护并从待售队列移除该项，避免重复提交。不会撤销任何游戏交易。`)) return;
    try { completeTradeRow(pending); setMessage("已解除保护并移除该项；如需再次处理，请核对剩余库存后重新添加。", 6000); }
    catch (error) { setMessage(error.message, 6000); }
  }

  function marketEndpoint() {
    return location.hostname.endsWith("milkywayidlecn.com")
      ? "https://milkywayidlecn.com/game_data/marketplace.json"
      : "https://www.milkywayidle.com/game_data/marketplace.json";
  }

  function acceptMarketData(value, source) {
    if (!value?.marketData || !Number.isFinite(Number(value.timestamp))) return false;
    marketData = value.marketData;
    marketTimestamp = Number(value.timestamp);
    marketSource = source;
    marketError = "";
    return true;
  }

  function loadCachedMarketData() {
    try {
      const raw = localStorage.getItem("MWITools_marketAPI_json");
      if (raw) acceptMarketData(JSON.parse(raw), "缓存");
    } catch (_) {
      // A missing or obsolete cache is harmless; the public API is fetched below.
    }
  }

  async function refreshMarketData() {
    if (marketLoading) return;
    marketLoading = true;
    try {
      const response = await fetch(marketEndpoint(), { cache: "no-cache" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if (!acceptMarketData(await response.json(), "实时行情")) throw new Error("行情格式不正确");
    } catch (error) {
      marketError = "行情更新失败";
      console.warn("[MWI 战利品待售队列] 行情读取失败", error);
    } finally {
      marketLoading = false;
      render();
    }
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
    for (const item of state.queue) {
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
      missingBid: state.queue.length - priced,
      unknownStock,
      approximateStock,
    };
  }

  function formatCoins(value) {
    if (!Number.isFinite(value)) return "—";
    const scale = value >= 1e9 ? [1e9, "B"] : value >= 1e6 ? [1e6, "M"] : value >= 1e3 ? [1e3, "K"] : [1, ""];
    return `${new Intl.NumberFormat("en", { maximumFractionDigits: 2 }).format(value / scale[0])}${scale[1]}`;
  }

  function marketTimeLabel() {
    if (!marketTimestamp) return "";
    const ms = marketTimestamp < 1e12 ? marketTimestamp * 1000 : marketTimestamp;
    return new Date(ms).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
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
      const map = window.localStorageUtil?.getInitClientData?.()?.itemDetailMap;
      return map && typeof map === "object" ? map : null;
    } catch (error) {
      console.warn("[MWI 战利品待售队列] 读取游戏物品资料失败", error);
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
    const api = await waitForShoppingApi(2500);
    if (api) {
      try {
        if (api.openMarketplace(item.itemHrid, item.enhancementLevel || 0)) return true;
      } catch (error) {
        console.warn("[MWI 战利品待售队列] marketplace API failed", error);
      }
    }
    return fallbackOpenMarketplace(item);
  }

  async function addLootToQueue() {
    if (state.busy) return;
    state.busy = true;
    render();
    try {
      const result = readLootItems();
      if (!result.root) {
        setMessage("\u8bf7\u5148\u6253\u5f00\u5f53\u524d\u6218\u6597\u6389\u843d\u7a97\u53e3\u3002", 5000);
        return;
      }
      if (result.missingDetails) {
        setMessage("游戏物品资料尚未加载，刷新游戏后重试。", 5000);
        return;
      }
      if (!result.items.length) {
        setMessage(`没有可交易掉落；不可交易 ${result.untradable} 件，未识别 ${result.unresolved} 件。`, 5000);
        return;
      }

      const existing = new Map(state.queue.map((item) => [itemKey(item), item]));
      let added = 0;
      let updated = 0;
      for (const item of result.items) {
        const key = itemKey(item);
        const old = existing.get(key);
        const next = {
          itemHrid: item.itemHrid,
          enhancementLevel: item.enhancementLevel || 0,
          count: item.count,
          countIsExact: item.countIsExact === true,
          name: item.name,
          iconHref: item.iconHref,
          updatedAt: Date.now(),
        };
        if (old) {
          Object.assign(old, next);
          updated += 1;
        } else {
          state.queue.push(next);
          if (!state.defaultOrder.includes(key)) state.defaultOrder.push(key);
          existing.set(key, next);
          added += 1;
        }
      }
      if (state.current >= state.queue.length) state.current = Math.max(0, state.queue.length - 1);
      saveState();
      setMessage(`加入 ${added} 件，更新 ${updated} 件；跳过不可交易 ${result.untradable} 件、未识别 ${result.unresolved} 件。`, 5000);
    } finally {
      state.busy = false;
      render();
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
    if (state.busy || !state.queue.length) return;
    state.current = (state.current + delta + state.queue.length) % state.queue.length;
    saveState();
    render();
    if ([...document.querySelectorAll('[class*="MarketplacePanel_marketplacePanel"]')].some(visible)) {
      await openCurrent();
    }
  }

  async function selectAndOpenMarket(index) {
    if (state.busy || !state.queue.length) return;
    state.current = (index + state.queue.length) % state.queue.length;
    saveState();
    render();
    await openCurrent();
  }

  function sortQueueBy(mode) {
    if (state.busy || state.queue.length < 2) return;
    const inventory = getInventoryCounts();
    const currentKey = getCurrent() ? itemKey(getCurrent()) : "";
    const targetMode = state.sortMode === mode ? "default" : mode;
    if (targetMode === "default") {
      const rank = new Map(state.defaultOrder.map((key, index) => [key, index]));
      state.queue.sort((left, right) => (rank.get(itemKey(left)) ?? Number.MAX_SAFE_INTEGER)
        - (rank.get(itemKey(right)) ?? Number.MAX_SAFE_INTEGER));
      state.sortMode = "default";
      state.current = Math.max(0, state.queue.findIndex((item) => itemKey(item) === currentKey));
      if (state.current < 0) state.current = 0;
      saveState();
      setMessage("已恢复默认队列排序。", 3000);
      return;
    }
    const score = (item) => {
      const unit = netUnitPrice(item);
      if (unit == null) return null;
      if (mode === "stock") {
        const quantity = inventoryQuantity(item, inventory);
        return quantity == null ? null : unit * quantity;
      }
      return unit * Math.max(0, Number(item.count) || 0);
    };
    state.queue = state.queue
      .map((item, index) => ({ item, index, value: score(item) }))
      .sort((left, right) => {
        if (left.value == null && right.value == null) return left.index - right.index;
        if (left.value == null) return 1;
        if (right.value == null) return -1;
        return right.value - left.value || left.index - right.index;
      })
      .map(({ item }) => item);
    state.sortMode = targetMode;
    const nextIndex = state.queue.findIndex((item) => itemKey(item) === currentKey);
    state.current = nextIndex >= 0 ? nextIndex : 0;
    saveState();
    setMessage(mode === "stock" ? "已按待售库存税后价格从高到低排序。" : "已按掉落数量税后价格从高到低排序。", 3500);
  }

  function removeCurrent() {
    if (state.busy || !state.queue.length) return;
    const removed = state.queue.splice(state.current, 1)[0];
    state.selectedKeys.delete(itemKey(removed));
    state.defaultOrder = state.defaultOrder.filter((key) => key !== itemKey(removed));
    if (state.current >= state.queue.length) state.current = Math.max(0, state.queue.length - 1);
    saveState();
    setMessage(`已删除：${removed?.name || "当前物品"}`, 3000);
  }

  function clearQueue() {
    if (state.busy || !state.queue.length) return;
    if (!window.confirm("清空全部待售战利品？")) return;
    state.queue = [];
    state.selectedKeys.clear();
    state.defaultOrder = [];
    state.sortMode = "default";
    state.current = 0;
    saveState();
    setMessage("待售队列已清空。", 3000);
  }

  function installStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      #${ROOT_ID}{position:fixed;z-index:2147483646;width:48px;height:48px;color:#eef4ff;font:13px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;pointer-events:none}
      #${ROOT_ID} .mwi-sale-toggle{position:relative;display:grid;place-items:center;width:48px;height:48px;padding:5px;border:1px solid #9abaff;border-radius:14px;background:rgba(36,58,112,.96);color:#fff;box-shadow:0 5px 18px rgba(0,0,0,.4);cursor:grab;touch-action:none;user-select:none;pointer-events:auto}
      #${ROOT_ID} .mwi-sale-toggle:active{cursor:grabbing}
      #${ROOT_ID} .mwi-sale-toggle[data-open="true"]{border-color:#ffd98a}
      #${ROOT_ID} .mwi-sale-badge{position:absolute;top:-6px;right:-7px;min-width:16px;padding:1px 4px;border-radius:10px;background:#d14f66;color:white;font-size:11px;line-height:16px;text-align:center}
      #${ROOT_ID} .mwi-sale-card{position:fixed;box-sizing:border-box;width:min(400px,calc(100vw - 16px));max-height:70vh;overflow:auto;background:rgba(22,29,55,.97);border:1px solid rgba(126,158,255,.65);border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.4);padding:10px;pointer-events:auto;backdrop-filter:blur(5px)}
      #${ROOT_ID} .mwi-sale-title{display:flex;justify-content:space-between;align-items:center;font-weight:700;margin-bottom:6px}
      #${ROOT_ID} .mwi-sale-sub{display:flex;align-items:center;gap:7px;color:#afbddc;font-size:12px;min-height:35px;margin-bottom:8px}
      #${ROOT_ID} .mwi-sale-current-detail{min-width:0;display:flex;flex-direction:column}
      #${ROOT_ID} .mwi-sale-current-name{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
      #${ROOT_ID} .mwi-sale-current-detail small{color:#d8e1f8;font-size:11px;white-space:nowrap}
      #${ROOT_ID} .mwi-sale-icon,#${ROOT_ID} .mwi-sale-bubble-icon{display:grid;place-items:center;width:28px;height:28px;flex:none}
      #${ROOT_ID} .mwi-sale-bubble-icon{width:34px;height:34px;font-size:22px}
      #${ROOT_ID} .mwi-sale-icon svg,#${ROOT_ID} .mwi-sale-bubble-icon svg{width:100%;height:100%}
      #${ROOT_ID} .mwi-sale-icon-fallback{color:#e5d5a4;font-size:22px}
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
      #${ROOT_ID} .mwi-sale-work-badge{position:absolute;left:0;bottom:-8px;width:48px;border-radius:4px;background:#735228;color:#ffebbc;font-size:10px;line-height:14px;pointer-events:none}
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
      #${MARKET_NAV_ID} .mwi-sale-icon{display:grid;place-items:center;width:27px;height:27px;color:#e5d5a4;font-size:20px}
      #${MARKET_NAV_ID} .mwi-sale-icon svg{width:27px;height:27px}
      #${MARKET_NAV_ID} .mwi-sale-market-remove,#${MARKET_NAV_ID} .mwi-sale-market-next{flex:none;min-height:28px;padding:3px 9px;border:0;border-radius:4px;background:var(--color-space-600,#52649a);color:#fff;cursor:pointer;white-space:nowrap}
      #${MARKET_NAV_ID} button:disabled{opacity:.5;cursor:not-allowed}
      @media(max-width:580px){#${MARKET_NAV_ID} .mwi-sale-market-remove{display:none}#${MARKET_NAV_ID} .mwi-sale-market-progress{font-size:11px}}
    `;
    document.head.appendChild(style);
  }

  function placeWidget(root) {
    state.position.x = Math.max(8, Math.min(window.innerWidth - 56, state.position.x));
    state.position.y = Math.max(8, Math.min(window.innerHeight - 56, state.position.y));
    root.style.left = `${state.position.x}px`;
    root.style.top = `${state.position.y}px`;
    const panel = root.querySelector(".mwi-sale-card");
    if (!panel) return;
    const { width, height } = panel.getBoundingClientRect();
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, state.position.x + 48 - width));
    const top = state.position.y >= height + 16
      ? state.position.y - height - 8
      : Math.min(window.innerHeight - height - 8, state.position.y + 56);
    panel.style.left = `${Math.max(8, left)}px`;
    panel.style.top = `${Math.max(8, top)}px`;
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
      toggle.setPointerCapture(event.pointerId);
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

  function renderBatchPanel() {
    if (!state.expanded) return;
    const root = document.getElementById(ROOT_ID);
    const panel = root?.querySelector(`#${BATCH_PANEL_ID}`);
    // Collapsing the widget only hides the view; it must not restart a batch.
    if (!panel) return;
    if (batch.phase === "idle") { panel.innerHTML = ""; return; }
    const oldScrollTop = panel.querySelector(".mwi-batch-scroll")?.scrollTop || 0;
    const instant = batch.mode === "instant";
    const title = instant ? "批量右侧立即出售" : "批量左侧挂单";
    const preview = batch.phase === "preview";
    const working = ["preparing", "running"].includes(batch.phase);
    const selected = batch.rows.filter((row) => row.selected && row.status === "ready");
    const slots = instant ? null : freeListingSlots(batch.core);
    const capacityProblem = !instant && (slots == null || selected.length > slots);
    const minimumNet = selected.reduce((sum, row) => sum + row.minimumNet, 0);
    panel.innerHTML = `<section class="mwi-batch-card" aria-labelledby="mwi-batch-title">
      <h3 id="mwi-batch-title">${title}${preview ? " · 面板内确认" : batch.phase === "preparing" ? " · 读取中" : batch.phase === "running" ? " · 执行中" : " · 结果"}</h3>
      <div class="mwi-batch-note">默认数量为所选物品的全部实际库存；提交时使用本次预览确认的数量。</div>
      <div class="mwi-batch-note mwi-batch-warn">${instant ? "按买单深度估算；单价为最低成交限价。价格变差或深度不足时跳过，不做部分出售。" : "按最低有效卖单价同价挂单；税后金额为全部成交后的估算。价格变化时跳过，不自动改价。"}</div>
      <div class="mwi-batch-scroll">${batch.rows.map((row, index) => `<div class="mwi-batch-row" data-status="${row.status}">
        <label class="mwi-batch-item"><input type="checkbox" data-row="${index}" aria-label="${escapeHtml(row.name)}" ${row.selected ? "checked" : ""} ${preview && row.status === "ready" ? "" : "disabled"}>${iconMarkup(row)}<span>${escapeHtml(row.name)}${row.enhancementLevel ? ` +${row.enhancementLevel}` : ""}</span></label>
        <div class="mwi-batch-details">掉落 ${Number(row.count).toLocaleString("zh-CN")} · 库存 ${row.stock == null ? "—" : row.stock.toLocaleString("zh-CN")} · <b>本次数量 ${row.quantity ? row.quantity.toLocaleString("zh-CN") : "—"}</b></div>
        <div class="mwi-batch-details">${instant ? "最低成交单价" : "挂单单价"} ${row.price ? row.price.toLocaleString("zh-CN") : "—"} · ${row.actualCoins != null ? `实收 ${row.actualCoins.toLocaleString("zh-CN")}` : `预计税后 ${row.estimatedNet != null ? row.estimatedNet.toLocaleString("zh-CN") : "—"}`}</div>
        <div class="mwi-batch-status">${escapeHtml(row.reason)}</div></div>`).join("")}</div>
      ${preview ? `<div class="mwi-batch-note">已勾选 ${selected.length} 项 · ${instant ? "最低税后合计" : "预计成交后税后合计"} ${minimumNet.toLocaleString("zh-CN")} 金币${instant ? "" : ` · 剩余挂单槽位 ${slots ?? "未知"}`}${capacityProblem ? "；槽位不足，请减少勾选" : ""}</div>` : ""}
      <div class="mwi-batch-note mwi-batch-warn" role="status">${escapeHtml(batch.summary)}</div>
      <div class="mwi-batch-actions">
        ${preview ? `<button type="button" data-batch="all">全选可处理项</button><button type="button" data-batch="none">取消全选</button>` : ""}
        ${working ? `<button type="button" data-batch="stop" ${batch.stopped ? "disabled" : ""}>${batch.stopped ? "正在停止…" : "停止后续操作"}</button>` : `<button type="button" data-batch="close">${preview ? "取消预览" : "收起结果"}</button>`}
        ${preview ? `<button type="button" class="mwi-batch-execute ${instant ? "mwi-batch-instant" : ""}" data-batch="confirm" ${!selected.length || capacityProblem || state.pendingTrade ? "disabled" : ""}>${instant ? "确认立即出售" : "确认批量挂单"} ${selected.length} 项</button>` : ""}
      </div></section>`;
    panel.querySelectorAll("input[data-row]").forEach((checkbox) => checkbox.addEventListener("change", () => {
      if (batch.phase !== "preview") return;
      const index = Number(checkbox.dataset.row);
      setQueueItemSelected(batch.rows[index], checkbox.checked);
      render();
      document.getElementById(ROOT_ID)?.querySelector(`#${BATCH_PANEL_ID} input[data-row="${index}"]`)?.focus({ preventScroll: true });
    }));
    panel.querySelectorAll("[data-batch]").forEach((button) => button.addEventListener("click", () => {
      const action = button.dataset.batch;
      if (action === "confirm") executeBatch();
      if (action === "close") closeBatch();
      if (action === "stop") stopBatch();
      if (batch.phase === "preview" && ["all", "none"].includes(action)) {
        changeQueueSelection(action);
      }
    }));
    const scroll = panel.querySelector(".mwi-batch-scroll");
    if (scroll) scroll.scrollTop = oldScrollTop;
    placeWidget(root);
  }

  function render() {
    installStyle();
    let root = document.getElementById(ROOT_ID);
    if (!root) {
      root = document.createElement("div");
      root.id = ROOT_ID;
      document.body.appendChild(root);
    }
    const scrollPositions = [".mwi-sale-card", ".mwi-sale-items", ".mwi-batch-scroll"].map((selector) =>
      [selector, root.querySelector(selector)?.scrollTop || 0]);
    const item = getCurrent();
    const hasItems = state.queue.length > 0;
    const selectedCount = selectedQueueItems().length;
    const canChangeSelection = !state.busy || batch.phase === "preview";
    const canPrepareBatch = selectedCount > 0 && !state.busy && !state.pendingTrade;
    const hasBatchView = batch.phase !== "idle";
    const inventory = getInventoryCounts();
    const bid = item ? bestBid(item) : null;
    const net = item ? netUnitPrice(item) : null;
    const valuation = queueValuation(inventory);
    const itemTotal = net == null ? null : net * Math.max(0, Number(item.count) || 0);
    const currentStock = item ? inventoryQuantity(item, inventory) : null;
    const stockItemTotal = net == null || currentStock == null ? null : net * currentStock;
    const currentStockIsApproximate = item && inventory?.approximateKeys?.has(itemKey(item));
    const stockTotalLabel = !valuation ? "—" : `${valuation.unknownStock ? "已知 " : ""}${valuation.approximateStock ? "≈" : ""}${formatCoins(valuation.stockTotal)}`;
    const missingNote = valuation ? [
      valuation.missingBid ? `${valuation.missingBid} 件无买单未计价` : "",
      valuation.unknownStock ? `${valuation.unknownStock} 件库存未读，库存总价仅为已知部分` : "",
      valuation.approximateStock ? `${valuation.approximateStock} 件库存由缩写数估算` : "",
    ].filter(Boolean).join("；") : "";
    const priceStatus = marketData ? `${marketSource} ${marketTimeLabel()}${marketError ? " · 更新失败" : ""}`
      : marketLoading ? "行情加载中" : "行情暂不可用";
    root.innerHTML = `
      <button class="mwi-sale-toggle" type="button" title="${escapeHtml(state.message || (hasBatchView ? batch.summary : "待售战利品：点击展开/收起，拖动可移动"))}" aria-label="待售战利品：点击展开或收起，拖动可移动" aria-expanded="${state.expanded}" data-open="${state.expanded}">
        ${item ? iconMarkup(item, "mwi-sale-bubble-icon") : '<span class="mwi-sale-bubble-icon">📌</span>'}
        ${hasItems ? `<span class="mwi-sale-badge">${state.queue.length}</span>` : ""}
        ${["preparing", "preview", "running"].includes(batch.phase) ? `<span class="mwi-sale-work-badge">${batch.phase === "running" ? "处理中" : batch.phase === "preview" ? "待确认" : "读取报价"}</span>` : ""}
      </button>
      ${state.expanded ? `<div class="mwi-sale-card" data-wide="${state.multiSelect || hasBatchView}">
        <div class="mwi-sale-title"><span>待售战利品</span><span>${hasItems ? `${state.current + 1} / ${state.queue.length}` : "0"}</span></div>
        <div class="mwi-sale-select-row">
          <button type="button" data-action="toggle-multi" aria-pressed="${state.multiSelect}" ${state.busy ? "disabled" : ""}>${state.multiSelect ? "退出多选" : "多选"}</button>
          ${state.multiSelect ? `<button type="button" data-action="select-all" ${hasItems && canChangeSelection ? "" : "disabled"}>全选</button><button type="button" data-action="select-invert" ${hasItems && canChangeSelection ? "" : "disabled"}>反选</button><button type="button" data-action="select-none" ${selectedCount && canChangeSelection ? "" : "disabled"}>取消全选</button><span class="mwi-sale-selection-count">已选 ${selectedCount} 项</span>` : '<span>单击图标查看；多选后可批量交易</span>'}
        </div>
        <div class="mwi-sale-sub">${item ? `${iconMarkup(item)}<div class="mwi-sale-current-detail"><span class="mwi-sale-current-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</span><small>战斗掉落 ${item.count} · 库存 <b class="mwi-sale-current-stock">${inventoryText(item, inventory)}</b></small></div>` : "在战斗掉落窗口中添加战利品"}</div>
        ${hasItems ? `<div class="mwi-sale-items" data-multi="${state.multiSelect}">${state.queue.map((queued, index) => {
          const selected = state.multiSelect ? state.selectedKeys.has(itemKey(queued)) : index === state.current;
          return `<button class="mwi-sale-tile" type="button" data-action="select" data-index="${index}" data-selected="${selected}" aria-pressed="${selected}" aria-label="${state.multiSelect ? selected ? "取消选择" : "选择" : "查看"} ${escapeHtml(queued.name)}" ${canSelectQueueItem(queued) ? "" : "disabled"} title="${escapeHtml(queued.name)} · 战斗掉落 ${queued.count} · 库存 ${inventoryText(queued, inventory)}">${iconMarkup(queued)}${state.multiSelect ? `<span class="mwi-sale-check" aria-hidden="true">${selected ? "✓" : ""}</span>` : ""}<span class="mwi-sale-stock-badge">${inventoryShortText(queued, inventory)}</span></button>`;
        }).join("")}</div>` : ""}
        <div class="mwi-sale-row">
          <button data-action="batch-listing" ${canPrepareBatch ? "" : "disabled"}>左侧挂单${state.multiSelect ? ` (${selectedCount})` : ""}</button>
          <button class="mwi-sale-danger" data-action="batch-instant" ${canPrepareBatch ? "" : "disabled"}>右侧立即出售${state.multiSelect ? ` (${selectedCount})` : ""}</button>
        </div>
        <div class="mwi-sale-batch-note">先点“多选”勾选物品，再在本面板核对价格并确认。默认挂单或出售所选物品的全部实际库存，结果不明时停止且不自动重试。</div>
        ${hasBatchView ? `<div id="${BATCH_PANEL_ID}"></div>` : ""}
        ${hasItems ? `<div class="mwi-sale-price">
          <div class="mwi-sale-price-line"><span>右侧卖价 / 税后每件</span><b>${bid == null ? "无买单" : `${formatCoins(bid)} / ${formatCoins(net)}`}</b></div>
          <div class="mwi-sale-price-line"><span>当前掉落税后价</span><b title="${itemTotal == null ? "无收购价" : `${itemTotal.toLocaleString("zh-CN")} 金币`}">${itemTotal == null ? "—" : formatCoins(itemTotal)}</b></div>
          <div class="mwi-sale-price-line"><span>当前库存税后价</span><b title="${stockItemTotal == null ? "库存或收购价未读取" : `${stockItemTotal.toLocaleString("zh-CN")} 金币`}">${stockItemTotal == null ? "—" : `${currentStockIsApproximate ? "≈" : ""}${formatCoins(stockItemTotal)}`}</b></div>
          <div class="mwi-sale-price-line"><span>掉落数量总价（${valuation ? valuation.priced : "—"}/${state.queue.length}）</span><b title="${valuation ? `${valuation.dropTotal.toLocaleString("zh-CN")} 金币` : "行情未就绪"}">${valuation ? formatCoins(valuation.dropTotal) : "—"}</b></div>
          <div class="mwi-sale-price-line"><span>待售库存总价（${valuation ? valuation.priced : "—"}/${state.queue.length}）</span><b title="${valuation ? `${valuation.stockTotal.toLocaleString("zh-CN")} 金币${valuation.unknownStock ? "，仅已知库存" : ""}` : "行情未就绪"}">${stockTotalLabel}</b></div>
          <div class="mwi-sale-price-note">${priceStatus} · 普通物品扣 4% 税；按最高收购价估算，批量成交可能更低。${missingNote ? `<br>${missingNote}` : ""}</div>
          <div class="mwi-sale-sort-row">
            <button type="button" data-action="sort-drop" ${state.busy || state.queue.length < 2 ? "disabled" : ""}>按掉落价格排序</button>
            <button type="button" data-action="sort-stock" ${state.busy || state.queue.length < 2 ? "disabled" : ""}>按待售库存价格排序</button>
          </div>
          <button class="mwi-sale-price-refresh" data-action="refresh-price" type="button" ${marketLoading ? "disabled" : ""}>${marketLoading ? "更新中…" : "刷新行情"}</button>
        </div>` : ""}
        ${state.pendingTrade ? `<div class="mwi-sale-pending">${escapeHtml(state.pendingTrade.name)} 的上次操作结果待核对。请先检查游戏“我的挂单”和成交记录。<button type="button" data-action="acknowledge-trade" ${state.busy ? "disabled" : ""}>已人工核对：解除保护并移除该项</button></div>` : ""}
        <div class="mwi-sale-row">
          <button class="mwi-sale-primary" data-action="open" ${hasItems && !state.busy ? "" : "disabled"}>进入市场</button>
          <button data-action="remove" ${hasItems && !state.busy ? "" : "disabled"}>删除当前</button>
        </div>
        <div class="mwi-sale-row">
          <button data-action="prev" ${hasItems && !state.busy ? "" : "disabled"}>‹ 上一项</button>
          <button data-action="next" ${hasItems && !state.busy ? "" : "disabled"}>下一项 ›</button>
          <button class="mwi-sale-danger" data-action="clear" ${hasItems && !state.busy ? "" : "disabled"}>清空</button>
        </div>
        <div class="mwi-sale-msg">${escapeHtml(state.message)}</div>
      </div>` : ""}
    `;
    root.querySelectorAll("[data-action]").forEach((button) => {
      button.addEventListener("click", () => {
        const action = button.dataset.action;
        if (action === "open") openCurrent();
        if (action === "remove") removeCurrent();
        if (action === "prev") moveCurrent(-1);
        if (action === "next") moveCurrent(1);
        if (action === "clear") clearQueue();
        if (action === "refresh-price") refreshMarketData();
        if (action === "sort-drop") sortQueueBy("drop");
        if (action === "sort-stock") sortQueueBy("stock");
        if (action === "batch-listing") prepareBatch("listing");
        if (action === "batch-instant") prepareBatch("instant");
        if (action === "toggle-multi") toggleMultiSelect();
        if (action === "select-all") changeQueueSelection("all");
        if (action === "select-invert") changeQueueSelection("invert");
        if (action === "select-none") changeQueueSelection("none");
        if (action === "acknowledge-trade") acknowledgePendingTrade();
        if (action === "select") {
          selectQueueTile(Number(button.dataset.index) || 0);
        }
      });
    });
    bindToggleDrag(root);
    placeWidget(root);
    syncBattleAddButton();
    syncMarketSaleNav();
    renderBatchPanel();
    for (const [selector, scrollTop] of scrollPositions) {
      const scroll = root.querySelector(selector);
      if (scroll) scroll.scrollTop = scrollTop;
    }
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
    if (button.disabled !== state.busy) button.disabled = state.busy;
    const label = state.busy ? "读取中…" : "⚔️ 将战斗战利品加入待售列表";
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
    if (!saleMarketSession || !state.queue.length) {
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
      queue: state.queue.map(({ itemHrid, enhancementLevel, name, count, iconHref }) =>
        [itemHrid, enhancementLevel, name, count, iconHref,
          inventoryText({ itemHrid, enhancementLevel }, inventory),
          bestBid({ itemHrid, enhancementLevel })]),
    });
    if (nav.dataset.signature !== signature) {
      nav.innerHTML = `
        <span class="mwi-sale-market-progress" title="${valuation ? `掉落税后 ${valuation.dropTotal.toLocaleString("zh-CN")}；库存税后 ${valuation.stockTotal.toLocaleString("zh-CN")} 金币${valuation.unknownStock ? `（${valuation.unknownStock} 件库存未知，仅已知部分）` : ""}；${valuation.missingBid} 件无买单` : "行情加载中"}">待售 ${state.queue.length}${valuation ? ` · 掉落 ${formatCoins(valuation.dropTotal)} / 库存 ${valuation.unknownStock ? "已知 " : ""}${valuation.approximateStock ? "≈" : ""}${formatCoins(valuation.stockTotal)}` : ""}</span>
        <div class="mwi-sale-market-items">${state.queue.map((item, index) =>
          `<button class="mwi-sale-market-item" type="button" data-index="${index}" data-current="${index === state.current}" title="${escapeHtml(item.name)} · 掉落 ${item.count} · 库存 ${inventoryText(item, inventory)} · 右卖 ${bestBid(item) == null ? "无买单" : formatCoins(bestBid(item))} · 掉落税后 ${netUnitPrice(item) == null ? "—" : formatCoins(netUnitPrice(item) * item.count)} · 库存税后 ${netUnitPrice(item) == null || inventoryQuantity(item, inventory) == null ? "—" : `${inventory?.approximateKeys?.has(itemKey(item)) ? "≈" : ""}${formatCoins(netUnitPrice(item) * inventoryQuantity(item, inventory))}`}" ${state.busy ? "disabled" : ""}>${iconMarkup(item)}<span class="mwi-sale-stock-badge">${inventoryShortText(item, inventory)}</span></button>`
        ).join("")}</div>
        <button class="mwi-sale-market-remove" type="button" ${state.busy ? "disabled" : ""}>删除当前</button>
        <button class="mwi-sale-market-next" type="button" ${state.busy || state.queue.length < 2 ? "disabled" : ""}>下一项 ›</button>
      `;
      nav.querySelectorAll(".mwi-sale-market-item").forEach((button) => {
        button.addEventListener("click", () => selectAndOpenMarket(Number(button.dataset.index) || 0));
      });
      nav.querySelector(".mwi-sale-market-remove").addEventListener("click", removeCurrent);
      nav.querySelector(".mwi-sale-market-next").addEventListener("click", () => selectAndOpenMarket(state.current + 1));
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
    const current = getCurrent();
    const root = document.getElementById(ROOT_ID);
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
  }

  loadState();
  loadCachedMarketData();
  render();
  refreshMarketData();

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
      }
    });
  });
  observer.observe(document.body, { childList: true, characterData: true, subtree: true });
  setInterval(refreshInventoryDisplay, 2000);
  setInterval(refreshMarketData, 300000);
  window.addEventListener("resize", () => {
    const root = document.getElementById(ROOT_ID);
    if (root) placeWidget(root);
    syncMarketSaleNav();
  });
  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || batch.phase === "idle" || !state.expanded) return;
    const root = document.getElementById(ROOT_ID);
    // This is an inline view, not a modal: leave the game's shortcuts alone
    // unless the user's focus/pointer is inside our widget.
    if (!root || (!root.contains(event.target) && !root.matches(":hover"))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (["preparing", "running"].includes(batch.phase)) stopBatch(); else closeBatch();
  }, true);
})();
