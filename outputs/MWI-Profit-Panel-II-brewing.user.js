// ==UserScript==
// @name           MWI Profit Panel II - 收益2（多步冲泡）
// @name:en        MWI Profit Panel II - Profit 2 (Multi-step Brewing)
// @namespace      http://tampermonkey.net/mwi-profit-panel-2
// @version        20270102.0.10.123
// @description    milkywayidle游戏利润插件，在右面板添加了根据当前市场数据计算出来的收益详情，掉落记录展示了掉落详情
// @description:en The milkywayidle game profit plugin adds profit details calculated based on current market data to the right panel, and the drop log displays drop details.
// @author       MengLan、Q7
// @match        https://www.milkywayidle.com/*
// @match        https://test.milkywayidle.com/*
// @match        https://www.milkywayidlecn.com/*
// @match        https://test.milkywayidlecn.com/*
// @icon         https://www.milkywayidle.com/favicon.svg
// @grant        GM_addStyle
// @grant        GM_getResourceText
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @connect      milkywayidle.com
// @connect      milkywayidlecn.com
// @connect      q7.nainai.eu.org
// @require      https://cdnjs.cloudflare.com/ajax/libs/lz-string/1.5.0/lz-string.min.js
// @resource     bootstrapCSS  https://cdnjs.cloudflare.com/ajax/libs/bootstrap/5.3.3/css/bootstrap.min.css
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/yangjd0607/milkywayidle_plugins/master/outputs/MWI-Profit-Panel-II-brewing.user.js
// @updateURL    https://raw.githubusercontent.com/yangjd0607/milkywayidle_plugins/master/outputs/MWI-Profit-Panel-II-brewing.user.js
// ==/UserScript==
(function () {
    'use strict';

    function getProfit2ElementById(id) {
      return document.getElementById(id.startsWith('mwi-profit2-') ? id : `mwi-profit2-${id}`);
    }

    // 左下角步数恢复最初的亮黄色，保留无文字阴影。
    const BREWING_ACCENT_STYLE = 'color: #ffeb3b; text-shadow: none;';

    // Native dialogs avoid registering another global Bootstrap data API.
    class Profit2Modal {
      static instances = new WeakMap();
      constructor(element) {
        this.element = element;
        Profit2Modal.instances.set(element, this);
        element.addEventListener('cancel', event => {
          event.preventDefault();
          this.hide();
        });
        element.addEventListener('click', event => {
          const dismiss = event.target.closest('[data-mwi-profit2-dismiss="modal"]');
          if (event.target === element || dismiss) {
            this.hide();
            return;
          }
          const toggle = event.target.closest('[data-mwi-profit2-toggle="collapse"]');
          if (toggle) {
            event.preventDefault();
            const target = element.querySelector(toggle.dataset.mwiProfit2Target);
            if (target) {
              const expanded = target.classList.toggle('show');
              toggle.setAttribute('aria-expanded', String(expanded));
            }
          }
        });
        element.addEventListener('close', () => {
          element.classList.remove('show');
          Profit2Modal.instances.delete(element);
          element.dispatchEvent(new Event('mwi-profit2-modal-hidden'));
        });
      }
      static getInstance(element) {
        return Profit2Modal.instances.get(element);
      }
      show() {
        if (this.element.open) return;
        this.element.classList.add('show');
        this.element.showModal();
      }
      hide() {
        if (this.element.open) this.element.close();
      }
    }

    // 全局状态管理器
    class GlobalState {
      constructor() {
        this._state = {
          initClientData_itemDetailMap: {},
          initClientData_actionDetailMap: {},
          initClientData_openableLootDropMap: {},
          initClientData_personalBuffTypeDetailMap: {},
          initClientData_talismanModifierDetailMap: {},
          initClientData_talismanTypeDetailMap: {},
          initClientData_talismanInfo: {},
          levelExperienceTable: null,
          enhancementLevelTotalBonusMultiplierTable: null,
          initCharacterData_characterSkills: [],
          initCharacterData_actionTypeDrinkSlotsMap: {},
          initCharacterData_characterHouseRoomMap: {},
          initCharacterData_characterItems: [],
          initCharacterData_characterTalismanMap: new Map(),
          initCharacterData_talismanSlots: 0,
          initCharacterData_talismanPower: 0,
          initCharacterData_equipmentTaskActionBuffs: [],
          initCharacterData_noncombatStats: {},
          initCharacterData_communityActionTypeBuffsMap: {},
          initCharacterData_consumableActionTypeBuffsMap: {},
          initCharacterData_houseActionTypeBuffsMap: {},
          initCharacterData_equipmentActionTypeBuffsMap: {},
          initCharacterData_achievementActionTypeBuffsMap: {},
          initCharacterData_personalActionTypeBuffsMap: {},
          initCharacterData_mooPassActionTypeBuffsMap: {},
          initCharacterData_guildActionTypeBuffsMap: {},
          characterLoadoutMap: {},
          characterQuestMap: new Map(),
          activeTaskActionHrids: new Set(),
          characterId: null,
          characterName: '',
          hasMarketItemUpdate: false,
          isZHInGameSetting: false,
          freshnessMarketJson: {},
          medianMarketJson: {},
          processingMap: {},
          en2ZhMap: {},
          lootLog: [],
          profitSettings: {},
          officialMarketValues: null,
          itemEnhanceLevelToBuffBonusMap: {
            0: 0,
            1: 2,
            2: 4.2,
            3: 6.6,
            4: 9.2,
            5: 12,
            6: 15,
            7: 18.2,
            8: 21.6,
            9: 25.2,
            10: 29,
            11: 33.4,
            12: 38.4,
            13: 44,
            14: 50.2,
            15: 57,
            16: 64.4,
            17: 72.4,
            18: 81,
            19: 90.2,
            20: 100
          }
        };
        this._listeners = new Set();
        return new Proxy(this, {
          get(target, prop) {
            if (prop in target._state) {
              return target._state[prop];
            }
            return target[prop];
          },
          set(target, prop, value) {
            if (prop in target._state) {
              target._state[prop] = value;
              target._notifyListeners(prop, value);
              return true;
            }
            target[prop] = value;
            return true;
          }
        });
      }
      _notifyListeners(prop, value) {
        this._listeners.forEach(cb => cb(prop, value));
      }
      subscribe(callback) {
        this._listeners.add(callback);
        return () => this._listeners.delete(callback);
      }
    }
    var globals = new GlobalState();
    // Session-only observations follow received quote updates. A new API quote
    // supersedes an old market visit; an unchanged DOM repaint is not new data.
    const knownProfitBooks = new Map();
    const profitMarketViews = new Map();
    function rememberProfitBook(identity, refreshNative = true) {
      if (!globals.characterId || identity?.enhancementLevel !== 0 || !identity.itemHrid || !identity.orderBookState) return;
      const source = identity.orderBookState;
      const book = { ask: source.ask ?? null, bid: source.bid ?? null, quotes: {} };
      for (const side of ['ask', 'bid']) {
        const value = source.quotes?.[side];
        book.quotes[side] = book[side] === true && Number.isFinite(value) && value > 0 ? value : null;
      }
      if (JSON.stringify(knownProfitBooks.get(identity.itemHrid)) === JSON.stringify(book)) return;
      knownProfitBooks.set(identity.itemHrid, book);
      nativeItemProfitCache.clear();
      debounceRefreshProfitPanel();
      if (refreshNative) scheduleNativeItemProfitRefresh();
    }
    function rememberApiProfitBook(itemHrid, ask, bid, partial = false) {
      const previous = knownProfitBooks.get(itemHrid);
      if (!previous) return;
      const orderBookState = { ...previous, quotes: { ...previous.quotes } };
      let changedSide = false;
      for (const [side, value] of [['ask', ask], ['bid', bid]]) {
        if (!Number.isFinite(value) && partial) continue;
        orderBookState[side] = Number.isFinite(value) ? value > 0 : null;
        orderBookState.quotes[side] = value > 0 && Number.isFinite(value) ? value : null;
        changedSide = true;
      }
      if (changedSide) rememberProfitBook({ itemHrid, enhancementLevel: 0, orderBookState });
    }
    function isProfitMarketVisible(host) {
      return host.isConnected && host.getClientRects().length > 0 && !host.closest('[hidden], [aria-hidden="true"]');
    }
    function rememberRenderedProfitBook(host, identity) {
      let view = profitMarketViews.get(host);
      if (!isProfitMarketVisible(host)) {
        if (view) view.active = false;
        return;
      }
      const key = `${identity.itemHrid}:${identity.enhancementLevel}`;
      if (!view?.active || view.key !== key) {
        view = { active: true, key, signature: null };
        profitMarketViews.set(host, view);
      }
      const signature = JSON.stringify(identity.orderBookState);
      if (signature === view.signature) return;
      view.signature = signature;
      // This snapshot is already being rendered in the current refresh pass.
      rememberProfitBook(identity, false);
    }
    function rememberProfitBookPayload(payload) {
      if (!payload?.itemHrid || !payload.orderBooks?.[0]) return;
      const level = payload.orderBooks[0];
      const orderBookState = { ask: null, bid: null, quotes: {} };
      for (const [side, field] of [['ask', 'asks'], ['bid', 'bids']]) {
        const orders = level[field];
        if (!Array.isArray(orders)) continue;
        if (!orders.length) orderBookState[side] = false;
        else if (Number.isFinite(orders[0]?.price) && orders[0].price > 0) {
          orderBookState[side] = true;
          orderBookState.quotes[side] = orders[0].price;
        }
      }
      rememberProfitBook({ itemHrid: payload.itemHrid, enhancementLevel: 0, orderBookState });
    }
    function clearKnownProfitBooks() {
      profitMarketViews.clear();
      if (!knownProfitBooks.size) return;
      knownProfitBooks.clear();
      nativeItemProfitCache.clear();
      debounceRefreshProfitPanel();
    }
    function createProfitMarketSnapshot(source, itemHrid = null, book = null) {
      const books = new Map(knownProfitBooks);
      if (itemHrid && book) books.set(itemHrid, book);
      return books.size ? { market: source.market, profit2Books: books } : source;
    }
    function applyProfitBookAvailability(result, action, marketJson, priceModes = {}) {
      delete result.marketUnavailableReason;
      delete result.marketUnavailableLabel;
      const books = marketJson?.profit2Books;
      if (!books?.size) return result;
      const buyMode = priceModes.buyMode || result.buyMode || globals.profitSettings.materialPriceMode || 'bid';
      const sellMode = priceModes.sellMode || result.sellMode || globals.profitSettings.productPriceMode || 'ask';
      const problem = (hrid, side, purchasing = false) => {
        const book = books.get(hrid);
        if (!book) return null;
        const item = globals.initClientData_itemDetailMap[hrid];
        if (!item?.isTradable || hrid === '/items/coin') return null;
        const customPrice = globals.profitSettings.customPrices?.[item.name]?.[side];
        if (purchasing && Number.isFinite(customPrice) && customPrice >= 0) return null;
        if (book[side] === true && book.quotes?.[side] > 0) return null;
        const label = book[side] === false ? side === 'bid' ? t('无买单', 'No bids') : t('无卖单', 'No asks')
          : book[side] === true ? t('待报价', 'No quote') : t('待盘口', 'Pending');
        return { label, reason: `${getItemName(hrid)}：${label}${t('，无法估算日利', '; daily profit unavailable')}` };
      };
      const primary = action.outputItems?.[0]?.itemHrid || (action.dropTable?.length === 1 ? action.dropTable[0].itemHrid : null);
      let unavailable = problem(primary, sellMode);
      for (const output of result.outputItems || []) {
        if (!unavailable && output.itemHrid && output.count > 0 && !output.isNonTax) unavailable = problem(output.itemHrid, sellMode);
      }
      for (const input of result.inputItems || []) {
        if (!unavailable && input.itemHrid && input.count > 0) unavailable = problem(input.itemHrid, buyMode, true);
      }
      if (unavailable) {
        result.marketUnavailableReason = unavailable.reason;
        result.marketUnavailableLabel = unavailable.label;
        result.isBestBrewingPlan = false;
        delete result.brewingPlanComparison;
      }
      return result;
    }
    function profit2CardMargin(result) {
      return result.marketUnavailableReason ? '—' : `${result.ProfitMargin.toFixed(0)}%`;
    }
    function formatUnavailableProfitTooltip(data) {
      const rows = (items, heading) => !items?.length ? '' : `<div class="ItemTooltipText_name__2JAHA">${heading}</div><table style="width:100%;"><tbody>${items.map(item => `<tr><td>${escapeHtml(item.name || getItemName(item.itemHrid))}</td><td style="text-align:right;">${formatNumber(item.countPerHour || 0)}</td></tr>`).join('')}</tbody></table>`;
      return `<div class="ItemTooltipText_name__2JAHA">${escapeHtml(data.actionNames || '')}</div><div style="color:#b26a00; margin:4px 0;">${escapeHtml(data.marketUnavailableReason)}</div><div>${t('每小时经验值：', 'Experience/h: ')}${formatNumber(data.expPerHour || 0)}</div>${rows(data.inputItems, t('原料 · 每小时数量', 'Inputs · count/h'))}${rows(data.outputItems, t('产出 · 每小时数量', 'Outputs · count/h'))}`;
    }


    /**
     * 新增：国际化辅助函数
     * 根据当前游戏语言设置返回对应文本
     */
    function t(zh, en) {
      return globals.isZHInGameSetting ? zh : en;
    }
    function getItemName(itemHrid) {
      if (globals.isZHInGameSetting) {
        if (!_translationsSynced) syncGameTranslations();
        return ZHitemNames[itemHrid] || globals.initClientData_itemDetailMap[itemHrid]?.name || itemHrid;
      }
      // 增加容错：如果找不到 Hrid 对应的 name，返回 Hrid 本身
      else return globals.initClientData_itemDetailMap[itemHrid]?.name || itemHrid;
    }
    function getActionName(actionHrid) {
      if (!actionHrid) return '';
      const cleanHrid = actionHrid.split('#')[0].split('?')[0];
      if (cleanHrid.startsWith('/actions/alchemy/')) {
        if (cleanHrid.startsWith('/actions/alchemy/coinify/')) {
          const itemHrid = cleanHrid.replace('/actions/alchemy/coinify', '');
          return `${t('点金', 'Coinify')}: ${getItemName(itemHrid)}`;
        }
        if (cleanHrid.startsWith('/actions/alchemy/decompose/')) {
          const itemHrid = cleanHrid.replace('/actions/alchemy/decompose', '');
          return `${t('分解', 'Decompose')}: ${getItemName(itemHrid)}`;
        }
        if (cleanHrid.startsWith('/actions/alchemy/transmute/')) {
          const itemHrid = cleanHrid.replace('/actions/alchemy/transmute', '');
          return `${t('转化', 'Transmute')}: ${getItemName(itemHrid)}`;
        }
      }
      if (globals.isZHInGameSetting) {
        if (!_translationsSynced) syncGameTranslations();
        return ZHActionNames[cleanHrid] || globals.initClientData_actionDetailMap[cleanHrid]?.name || cleanHrid;
      } else return globals.initClientData_actionDetailMap[cleanHrid]?.name || cleanHrid;
    }

    // O(1) 物品名称 -> HRID 反查缓存（随 itemDetailMap 引用变更自动失效）
    let _cachedItemMapRef = null;
    let _itemNameToHridMap = null;
    function getItemNameToHridMap() {
      const itemMap = globals.initClientData_itemDetailMap;
      if (!itemMap) return null;
      if (_cachedItemMapRef !== itemMap || !_itemNameToHridMap) {
        const map = new Map();
        for (const hrid in itemMap) {
          const name = itemMap[hrid]?.name;
          if (name) map.set(name, hrid);
        }
        _itemNameToHridMap = map;
        _cachedItemMapRef = itemMap;
      }
      return _itemNameToHridMap;
    }
    function getOfficialItemValue(hridOrName) {
      if (!hridOrName || !globals.officialMarketValues) return null;
      const {
        valuesByHrid,
        valuesByName
      } = globals.officialMarketValues;
      if (valuesByHrid) {
        if (valuesByHrid[hridOrName] !== undefined) return valuesByHrid[hridOrName];
        if (hridOrName.startsWith('/items/')) {
          const cleanKey = hridOrName.slice(7);
          if (valuesByHrid[cleanKey] !== undefined) return valuesByHrid[cleanKey];
          return null; // 已经是完整 HRID 且不在官方定价表中，直接返回，避免无意义扫描
        }
        if (valuesByHrid[`/items/${hridOrName}`] !== undefined) return valuesByHrid[`/items/${hridOrName}`];
      }
      if (valuesByName && valuesByName[hridOrName] !== undefined) {
        return valuesByName[hridOrName];
      }
      if (valuesByHrid) {
        const nameMap = getItemNameToHridMap();
        const hrid = nameMap?.get(hridOrName);
        if (hrid) {
          if (valuesByHrid[hrid] !== undefined) return valuesByHrid[hrid];
          const clean = hrid.startsWith('/items/') ? hrid.slice(7) : hrid;
          if (valuesByHrid[clean] !== undefined) return valuesByHrid[clean];
        }
      }
      return null;
    }

    // 单次渲染周期估价缓存（避免同一种原料/饮品/精华在一次 GenerateDom 中被重复计算数百次）
    let _valuationCacheActive = false;
    let _valuationCacheMarketRef = null;
    const _valuationCache = new Map();
    function beginValuationCache(marketJson) {
      _valuationCache.clear();
      _valuationCacheMarketRef = marketJson;
      _valuationCacheActive = true;
    }
    function endValuationCache() {
      _valuationCacheActive = false;
      _valuationCacheMarketRef = null;
      _valuationCache.clear();
    }
    function getItemValuation(hrid, marketJson) {
      if (_valuationCacheActive && marketJson === _valuationCacheMarketRef) {
        const cached = _valuationCache.get(hrid);
        if (cached !== undefined) return cached;
      }
      const result = _computeItemValuation(hrid, marketJson);
      if (_valuationCacheActive && marketJson === _valuationCacheMarketRef) {
        _valuationCache.set(hrid, result);
      }
      return result;
    }
    function _computeItemValuation(hrid, marketJson) {
      const item = globals.initClientData_itemDetailMap[hrid];
      if (!item) {
        return {
          bid: 0,
          ask: 0
        };
      }
      if (item?.isTradable) {
        const currentMarket = marketJson?.market || marketJson;
        const marketItem = currentMarket?.[item.name];
        const officialVal = getOfficialItemValue(hrid) ?? getOfficialItemValue(item.name);
        const fallbackPrice = officialVal !== null && officialVal !== undefined && officialVal > 0 ? officialVal : item.sellPrice || 0;

        // 自定义价格拥有最高优先级
        const customPrices = globals.profitSettings?.customPrices;
        const customPrice = customPrices?.[item.name];
        if (customPrice && typeof customPrice === 'object') {
          const cAsk = typeof customPrice.ask === 'number' ? customPrice.ask : fallbackPrice;
          const cBid = typeof customPrice.bid === 'number' ? customPrice.bid : fallbackPrice;
          return {
            ask: cAsk,
            bid: cBid,
            medianAsk: cAsk,
            medianBid: cBid
          };
        }

        const liveBook = marketJson?.profit2Books?.get(hrid);
        if (liveBook) {
          const quote = side => liveBook[side] === true && liveBook.quotes?.[side] > 0 ? liveBook.quotes[side] : 0;
          return { ask: quote('ask'), bid: quote('bid'), medianAsk: quote('ask'), medianBid: quote('bid') };
        }

        // 检查市场数据：如果是 'Init' 状态，说明没有从市场API获取到任何有效挂单（仅存了初始的 NPC 售出底价），应采用官方定价
        let ask = -1;
        let bid = -1;
        if (marketItem && marketItem.src !== 'Init') {
          if (typeof marketItem.ask === 'number' && marketItem.ask > 0) {
            ask = marketItem.ask;
          }
          if (typeof marketItem.bid === 'number' && marketItem.bid > 0) {
            bid = marketItem.bid;
          }
        }
        if (ask === -1 && bid === -1) {
          ask = bid = fallbackPrice > 0 ? fallbackPrice : 1e9;
        } else if (ask === -1) {
          ask = fallbackPrice > 0 ? fallbackPrice : bid;
        } else if (bid === -1) {
          bid = fallbackPrice > 0 ? fallbackPrice : ask;
        }
        const ret = {
          ask,
          bid
        };
        const medianMarket = globals.medianMarketJson?.market;
        if (medianMarket) {
          const median = medianMarket[item.name];
          ret.medianAsk = median && median.src !== 'Init' && typeof median.ask === 'number' && median.ask > 0 ? median.ask : ret.ask;
          ret.medianBid = median && median.src !== 'Init' && typeof median.bid === 'number' && median.bid > 0 ? median.bid : ret.bid;
        }
        return ret;
      } else if (item?.isOpenable) {
        const openedItems = globals.initClientData_openableLootDropMap?.[hrid];
        if (Array.isArray(openedItems) && openedItems.length > 0) {
          const valuation = {
            bid: 0,
            ask: 0,
            medianAsk: 0,
            medianBid: 0
          };
          for (const openedItem of openedItems) {
            if (!openedItem?.itemHrid) continue;
            const openedValuation = getItemValuation(openedItem.itemHrid, marketJson);
            const dropRate = openedItem.dropRate ?? 1;
            const avgCount = ((openedItem.minCount || 0) + (openedItem.maxCount || 1)) / 2;
            valuation.bid += dropRate * avgCount * (openedValuation?.bid || 0);
            valuation.ask += dropRate * avgCount * (openedValuation?.ask || 0);
            valuation.medianBid += dropRate * avgCount * (openedValuation?.medianBid ?? 0);
            valuation.medianAsk += dropRate * avgCount * (openedValuation?.medianAsk ?? 0);
          }
          return valuation;
        }
        return {
          ask: item.sellPrice || 0,
          bid: item.sellPrice || 0,
          medianAsk: item.sellPrice || 0,
          medianBid: item.sellPrice || 0
        };
      } else if (hrid === "/items/coin") return {
        ask: 1,
        bid: 1,
        medianAsk: 1,
        medianBid: 1
      };else if (hrid === "/items/cowbell") {
        const pack = getItemValuation("/items/bag_of_10_cowbells", marketJson);
        return {
          ask: (pack?.ask || 0) / 10,
          bid: (pack?.bid || 0) / 10,
          medianAsk: (pack?.medianAsk ?? 0) / 10,
          medianBid: (pack?.medianBid ?? 0) / 10
        };
      } else return {
        ask: item.sellPrice || 0,
        bid: item.sellPrice || 0,
        medianAsk: item.sellPrice || 0,
        medianBid: item.sellPrice || 0
      };
    }
    function getDropTableInfomation(dropTable, marketJson, teaBuffs = {
      processing: 0
    }, personalBuffs = {
      processing: 0
    }, abundanceRate = 0) {
      const valuationResult = {
        ask: 0,
        bid: 0
      };
      const dropItems = [];
      if (!Array.isArray(dropTable)) return {
        ask: 0,
        bid: 0,
        dropItems
      };
      let totalProcessingRate = 0;
      let totalGatheringRate = 0;
      if (typeof teaBuffs === 'number') {
        totalProcessingRate = teaBuffs;
        totalGatheringRate = typeof personalBuffs === 'number' ? personalBuffs : personalBuffs?.gathering || 0;
      } else {
        totalProcessingRate = (teaBuffs?.processing || 0) + (personalBuffs?.processing || 0);
        totalGatheringRate = (teaBuffs?.gathering || 0) + (personalBuffs?.gathering || 0);
      }
      const procRatio = Math.min(1, Math.max(0, totalProcessingRate / 100));
      const gatheringMultiplier = 1 + totalGatheringRate / 100; // 采集加成 (Gathering Quantity) 为乘法倍率加成: base * (1 + Gathering% / 100)
      // 丰饶 (Abundance) 特殊词条：有 p% 几率使一次行动采集到的资源变为三倍，期望倍率 = (1 - p) * 1 + p * 3 = 1 + 2p
      const abundanceMultiplier = 1 + 2 * Math.max(0, abundanceRate || 0) / 100;
      for (const drop of dropTable) {
        const valuation = getItemValuation(drop.itemHrid, marketJson);
        const rawBaseCount = (drop.minCount + drop.maxCount) / 2 * drop.dropRate;
        const baseCount = rawBaseCount * gatheringMultiplier * abundanceMultiplier;
        const processingAction = globals.processingMap ? globals.processingMap[drop.itemHrid] : null;
        if (processingAction && procRatio > 0) {
          const inputCount = processingAction.inputItems?.[0]?.count || 1;
          const outputItemHrid = processingAction.outputItems?.[0]?.itemHrid;

          // 转化为成品的数量 = (基础掉落量 * 加工比例) / 配方投入原材料数
          const productCount = baseCount * procRatio / inputCount;
          if (outputItemHrid && productCount > 0) {
            const outValuation = getItemValuation(outputItemHrid, marketJson);
            valuationResult.ask += outValuation.ask * productCount;
            valuationResult.bid += outValuation.bid * productCount;
            dropItems.push({
              itemHrid: outputItemHrid,
              name: getItemName(outputItemHrid),
              ...outValuation,
              count: productCount
            });
          }

          // 剩余未加工原材料数量 = 基础掉落量 * (1 - 加工比例)
          const remainingRawCount = baseCount * (1 - procRatio);
          if (remainingRawCount > 0) {
            valuationResult.ask += valuation.ask * remainingRawCount;
            valuationResult.bid += valuation.bid * remainingRawCount;
            dropItems.push({
              itemHrid: drop.itemHrid,
              name: getItemName(drop.itemHrid),
              ...valuation,
              count: remainingRawCount
            });
          }
        } else {
          valuationResult.ask += valuation.ask * baseCount;
          valuationResult.bid += valuation.bid * baseCount;
          dropItems.push({
            itemHrid: drop.itemHrid,
            name: getItemName(drop.itemHrid),
            ...valuation,
            count: baseCount
          });
        }
      }
      return {
        ...valuationResult,
        dropItems
      };
    }
    const _spriteUrlCache = new Map();
    const _usedFallbackUrls = new Set();
    const _spriteFallbacks = {
      'misc_sprite': '/static/media/misc_sprite.f194f31e.svg',
      'items_sprite': '/static/media/items_sprite.98a5518f.svg',
      'actions_sprite': '/static/media/actions_sprite.cfc3a843.svg'
    };

    // 游戏官方动作 -> 物品图标特例映射（与游戏原生 SkillAction 的 Vc 表一致，运行时也会自动从游戏源码合并新条目）
    const ACTION_ICON_ITEM_OVERRIDES = {
      '/actions/foraging/ethereal_radiant_fiber': '/items/ethereal_fiber'
    };
    let _assetsSynced = false;
    let _lastAssetsSyncAttempt = 0;
    function isSpritesSynced() {
      return Boolean(_spriteUrlCache.get('actions_sprite')?.resolved && _spriteUrlCache.get('items_sprite')?.resolved);
    }
    function applyGameAssets(assets) {
      if (!assets || typeof assets !== 'object') return false;
      let updated = false;
      const now = Date.now();
      if (assets.sprites && typeof assets.sprites === 'object') {
        for (const [name, url] of Object.entries(assets.sprites)) {
          if (typeof url === 'string' && url.includes(name)) {
            const prev = _spriteUrlCache.get(name);
            if (!prev || !prev.resolved || prev.url !== url) {
              _spriteUrlCache.set(name, {
                url,
                resolved: true,
                checkedAt: now
              });
              updated = true;
            }
          }
        }
      }
      if (assets.actionIconOverrides && typeof assets.actionIconOverrides === 'object') {
        for (const [actionHrid, itemHrid] of Object.entries(assets.actionIconOverrides)) {
          if (typeof actionHrid === 'string' && typeof itemHrid === 'string' && actionHrid.startsWith('/actions/') && itemHrid.startsWith('/items/')) {
            if (ACTION_ICON_ITEM_OVERRIDES[actionHrid] !== itemHrid) {
              ACTION_ICON_ITEM_OVERRIDES[actionHrid] = itemHrid;
              updated = true;
            }
          }
        }
      }
      if (isSpritesSynced()) {
        _assetsSynced = true;
      }
      return updated;
    }
    function syncGameAssets(force = false) {
      if (!force && _assetsSynced) return false;
      const now = Date.now();
      if (!force && now - _lastAssetsSyncAttempt < 1000) return false;
      _lastAssetsSyncAttempt = now;
      ensurePageBridge();
      const rootEl = typeof document !== 'undefined' ? document.documentElement : null;

      // 1. 优先读取桥接初始化时直接写入 dataset 的真实游戏资源表（跨隔离世界零额外开销）
      if (rootEl?.dataset?.mwiProfit2Assets) {
        try {
          const parsed = JSON.parse(rootEl.dataset.mwiProfit2Assets);
          const changed = applyGameAssets(parsed);
          if (_assetsSynced) return changed;
        } catch (e) {}
      }

      // 2. 直接通过 unsafeWindow / window 主世界桥接读取
      const bridges = [];
      try {
        if (typeof unsafeWindow !== 'undefined' && unsafeWindow?.__MWIProfitPanel2_BridgeV3) {
          bridges.push(unsafeWindow.__MWIProfitPanel2_BridgeV3);
        }
      } catch (e) {}
      try {
        if (typeof window !== 'undefined' && window?.__MWIProfitPanel2_BridgeV3) {
          bridges.push(window.__MWIProfitPanel2_BridgeV3);
        }
      } catch (e) {}
      for (const bridge of bridges) {
        if (typeof bridge?.getGameAssets === 'function') {
          try {
            const assets = bridge.getGameAssets();
            const changed = applyGameAssets(assets);
            if (_assetsSynced) return changed;
          } catch (e) {}
        }
      }

      // 3. 跨隔离世界：通过事件或一次性同步 <script> 触发主世界提取并写回 dataset
      if (rootEl && rootEl.dataset) {
        let ack = '';
        const targetDoc = (() => {
          try {
            if (typeof unsafeWindow !== 'undefined' && unsafeWindow?.document && typeof unsafeWindow.document.dispatchEvent === 'function') {
              return unsafeWindow.document;
            }
          } catch (e) {}
          return typeof document !== 'undefined' ? document : null;
        })();
        const EventCtor = (() => {
          try {
            if (typeof unsafeWindow !== 'undefined' && typeof unsafeWindow?.Event === 'function') {
              return unsafeWindow.Event;
            }
          } catch (e) {}
          return typeof Event === 'function' ? Event : null;
        })();
        if (targetDoc && EventCtor && typeof targetDoc.dispatchEvent === 'function') {
          try {
            rootEl.dataset.mwiProfit2AssetsAck = '';
            targetDoc.dispatchEvent(new EventCtor(PAGE_BRIDGE_ASSETS_EVENT, {
              bubbles: true
            }));
            ack = rootEl.dataset.mwiProfit2AssetsAck || '';
            delete rootEl.dataset.mwiProfit2AssetsAck;
            if (ack === 'ok' && rootEl.dataset.mwiProfit2Assets) {
              return applyGameAssets(JSON.parse(rootEl.dataset.mwiProfit2Assets));
            }
          } catch (e) {}
        }
        if (!ack && typeof document.createElement === 'function') {
          const host = document.head || document.documentElement;
          if (host) {
            try {
              rootEl.dataset.mwiProfit2AssetsAck = '';
              const runner = document.createElement('script');
              runner.textContent = PAGE_BRIDGE_ASSETS_RUNNER_SOURCE;
              host.appendChild(runner);
              runner.remove();
              ack = rootEl.dataset.mwiProfit2AssetsAck || '';
              delete rootEl.dataset.mwiProfit2AssetsAck;
              if (ack === 'ok' && rootEl.dataset.mwiProfit2Assets) {
                return applyGameAssets(JSON.parse(rootEl.dataset.mwiProfit2Assets));
              }
            } catch (e) {}
          }
        }
      }
      return false;
    }
    const PLUGIN_ICON_CONTAINER_SELECTOR = '.Profit-pannel, .profit-pannel, .income-panel, .MWIProfit2-item, .mwi-profit2-content, .mwi-profit2-panel, .mwi-profit2-catalyst-badge, #mwi-profit2-settings-modal, [class*="HousePanel_guideTooltipContainer__"]';
    function isPluginOwnedUseNode(use) {
      if (!use) return false;
      if (use.dataset?.mwiProfit2Icon === '1') return true;
      try {
        if (typeof use.getAttribute === 'function' && use.getAttribute('data-mwi-profit2-icon') === '1') {
          return true;
        }
        if (typeof use.closest === 'function' && use.closest(PLUGIN_ICON_CONTAINER_SELECTOR)) {
          return true;
        }
      } catch (e) {}
      return false;
    }
    function getSpriteUrl(spriteName, iconId) {
      let cached = _spriteUrlCache.get(spriteName);
      const now = Date.now();
      // 已成功解析真实路径时永久复用缓存
      if (cached && cached.resolved) {
        return iconId ? `${cached.url}#${iconId}` : cached.url;
      }

      // 未解析时先尝试从主世界 Webpack 包直接同步游戏当前版本真实 sprite 路径（带节流，不阻塞）
      if (!_assetsSynced) {
        syncGameAssets();
        cached = _spriteUrlCache.get(spriteName);
        if (cached && cached.resolved) {
          return iconId ? `${cached.url}#${iconId}` : cached.url;
        }
      }

      // 兜底态在 3 秒内不再重复扫描 DOM
      if (cached && now - cached.checkedAt < 3000) {
        return iconId ? `${cached.url}#${iconId}` : cached.url;
      }
      let spriteUrl = null;

      // 1. 仅扫描游戏原生 DOM 的 <use> 节点（严格排除插件自身渲染的图标，防止旧兜底 URL 自我投毒锁死缓存）
      if (typeof document !== 'undefined') {
        const useElements = document.querySelectorAll('use');
        for (const use of useElements) {
          if (isPluginOwnedUseNode(use)) continue;
          const href = use.href && use.href.baseVal || use.getAttribute('href') || use.getAttribute('xlink:href') || '';
          if (href.includes(spriteName)) {
            spriteUrl = href.split('#')[0];
            break;
          }
        }
      }

      // 2. 若 DOM 中未能捕获，尝试从 Performance API 资源列表中寻找游戏真实请求的 SVG 路径（排除插件曾用过的旧兜底路径）
      if (!spriteUrl && typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') {
        try {
          const resources = performance.getEntriesByType('resource');
          for (let i = resources.length - 1; i >= 0; i--) {
            const res = resources[i];
            if (res.name && res.name.includes(spriteName)) {
              const url = new URL(res.name);
              if (_usedFallbackUrls.has(url.pathname)) continue;
              spriteUrl = url.pathname;
              break;
            }
          }
        } catch (e) {}
      }

      // 3. 兜底路径（统一保证带 /static/media/ 完整路径）
      if (spriteUrl) {
        _spriteUrlCache.set(spriteName, {
          url: spriteUrl,
          resolved: true,
          checkedAt: now
        });
      } else {
        spriteUrl = _spriteFallbacks[spriteName] || `/static/media/${spriteName}.svg`;
        _usedFallbackUrls.add(spriteUrl);
        _spriteUrlCache.set(spriteName, {
          url: spriteUrl,
          resolved: false,
          checkedAt: now
        });
      }
      return iconId ? `${spriteUrl}#${iconId}` : spriteUrl;
    }
    function getMiscSpriteUrl(iconId = 'settings') {
      return getSpriteUrl('misc_sprite', iconId);
    }
    function getSvg(iconId) {
      if (globals.initClientData_itemDetailMap?.[`/items/${iconId}`]) return getSpriteUrl('items_sprite', iconId);
      return getSpriteUrl('actions_sprite', iconId);
    }

    /**
     * 与游戏原生 SkillAction (Qc.render) 保持完全一致的动作图标解析逻辑：
     * - 炼金动作（含 targetItemHrid）-> items_sprite
     * - 挤奶 / 伐木 -> actions_sprite
     * - 官方特例映射表（如 /actions/foraging/ethereal_radiant_fiber -> /items/ethereal_fiber）-> items_sprite
     * - 单掉落采集动作 -> dropTable[0].itemHrid 对应 items_sprite
     * - 单产出制造动作 -> outputItems[0].itemHrid 对应 items_sprite
     * - 其余多掉落采摘区域（如农场/小行星带等）-> actions_sprite
     */
    function getActionIconSvg(action) {
      if (!action) return getSpriteUrl('actions_sprite', '');
      if (action.targetItemHrid) {
        const itemKey = action.targetItemHrid.startsWith('/items/') ? action.targetItemHrid.slice(7) : action.targetItemHrid;
        return getSpriteUrl('items_sprite', itemKey);
      }
      const cleanHrid = (action.hrid || '').split('#')[0].split('?')[0];
      const actionKey = cleanHrid.split('/').pop() || '';
      const actionType = action.type || action.actionTypeHrid || '';
      if (actionType === '/action_types/milking' || actionType === '/action_types/woodcutting') {
        return getSpriteUrl('actions_sprite', actionKey);
      }
      const overrideItemHrid = ACTION_ICON_ITEM_OVERRIDES[cleanHrid];
      if (overrideItemHrid) {
        const itemKey = overrideItemHrid.startsWith('/items/') ? overrideItemHrid.slice(7) : overrideItemHrid;
        return getSpriteUrl('items_sprite', itemKey);
      }
      if (Array.isArray(action.dropTable) && action.dropTable.length === 1 && action.dropTable[0]?.itemHrid) {
        const itemHrid = action.dropTable[0].itemHrid;
        const itemKey = itemHrid.startsWith('/items/') ? itemHrid.slice(7) : itemHrid;
        return getSpriteUrl('items_sprite', itemKey);
      }
      if (Array.isArray(action.outputItems) && action.outputItems.length === 1 && action.outputItems[0]?.itemHrid) {
        const itemHrid = action.outputItems[0].itemHrid;
        const itemKey = itemHrid.startsWith('/items/') ? itemHrid.slice(7) : itemHrid;
        return getSpriteUrl('items_sprite', itemKey);
      }
      return getSvg(actionKey);
    }
    function formatNumber(val) {
      let number = Number(val);
      const abs = Math.abs(number);
      if (abs < 10) return Number(Math.trunc(number * 1000) / 1000);else if (abs < 1000) return Number(Math.trunc(number * 10) / 10);else if (abs < 1e5) return Math.trunc(number);else if (abs < 1e6) return `${Number(Math.trunc(number / 100) / 10)}k`;else if (abs < 1e9) return `${Number(Math.trunc(number / 1e4) / 100)}M`;else if (abs < 1e12) return `${Number(Math.trunc(number / 1e7) / 100)}B`;else return `${Math.trunc(number / 1e12)}T`;
    }
    function getSign(val) {
      if (val > 0) return '↑';else if (val < 0) return '↓';
      return '';
    }
    function getDuration(date) {
      return formatDuration(Date.now() - date.getTime());
    }
    function formatDuration(diffMs) {
      const diffSeconds = Math.floor(diffMs / 1000);
      if (diffSeconds < 60) return t(`${diffSeconds}秒前`, `${diffSeconds}s ago`);
      const diffMinutes = Math.floor(diffSeconds / 60);
      if (diffMinutes < 60) return t(`${diffMinutes}分钟前`, `${diffMinutes}m ago`);
      const diffHours = Math.floor(diffMinutes / 60);
      return t(`${diffHours}小时 ${diffMinutes - diffHours * 60}分钟前`, `${diffHours}h ${diffMinutes - diffHours * 60}m ago`);
    }
    let _cachedGamePageInstance = null;
    let _pageBridgeInjected = false;
    const PAGE_BRIDGE_VERSION = '11';
    const PAGE_BRIDGE_EVENT = 'mwi-profit2:go-to-action-v3';
    const PAGE_BRIDGE_I18N_EVENT = 'mwi-profit2:get-i18n-v4';
    const PAGE_BRIDGE_ASSETS_EVENT = 'mwi-profit2:get-assets-v5';
    const PAGE_BRIDGE_SOURCE = `(function(){
var rootEl=document.documentElement;
if(window.__MWIProfitPanel2_BridgeV3&&window.__MWIProfitPanel2_BridgeV3.version>=11){
  if(rootEl){rootEl.dataset.mwiProfit2BridgeReady='1';rootEl.dataset.mwiProfit2BridgeVer='11';}
  return;
}
if(rootEl){rootEl.dataset.mwiProfit2BridgeReady='1';rootEl.dataset.mwiProfit2BridgeVer='11';}
function isLiveGame(g,market){
  if(!g||typeof g[market?'handleGoToMarketplace':'handleGoToAction']!=='function')return false;
  if(g._isMounted===false)return false;
  try{
    if(g.updater&&typeof g.updater.isMounted==='function'&&g.updater.isMounted(g)===false)return false;
  }catch(e){}
  return true;
}
function getOwnKeys(el){
  if(!el)return[];
  var out=[],seen={};
  try{
    var ks=Object.keys(el);
    for(var i=0;i<ks.length;i++){if(!seen[ks[i]]){seen[ks[i]]=1;out.push(ks[i]);}}
  }catch(e){}
  try{
    if(typeof Object.getOwnPropertyNames==='function'){
      var ns=Object.getOwnPropertyNames(el);
      for(var j=0;j<ns.length;j++){if(!seen[ns[j]]){seen[ns[j]]=1;out.push(ns[j]);}}
    }
  }catch(e){}
  return out;
}
function extractElementHandles(el,market){
  var res={fiber:null,propsHandler:null};
  if(!el)return res;
  var keys=getOwnKeys(el);
  for(var k=0;k<keys.length;k++){
    var key=keys[k];
    if(!res.fiber&&(key.indexOf('__reactFiber$')===0||key.indexOf('__reactInternalInstance$')===0||key.indexOf('__reactContainer$')===0)){
      try{res.fiber=el[key];}catch(e){}
    }else if(!res.propsHandler&&key.indexOf('__reactProps$')===0){
      try{
        var p=el[key];
        if(p&&typeof p[market?'goToMarketplaceHandler':'goToActionHandler']==='function')res.propsHandler=p[market?'goToMarketplaceHandler':'goToActionHandler'];
      }catch(e){}
    }
  }
  if(!res.fiber){
    try{
      var rc=el._reactRootContainer;
      if(rc){
        if(rc.current)res.fiber=rc.current;
        else if(rc._internalRoot&&rc._internalRoot.current)res.fiber=rc._internalRoot.current;
      }
    }catch(e){}
  }
  return res;
}
function checkFiberNode(f,market){
  if(!f)return null;
  var pair=[f,f.alternate],propRunner=null;
  for(var i=0;i<pair.length;i++){
    var node=pair[i];
    if(!node)continue;
    var sn=node.stateNode;
    if(isLiveGame(sn,market)){
      return{game:sn,fn:function(g){return function(h,c){return g[market?'handleGoToMarketplace':'handleGoToAction'](h,c);};}(sn),via:'stateNode'};
    }
    if(!propRunner){
      var mp=node.memoizedProps;
      if(mp&&typeof mp[market?'goToMarketplaceHandler':'goToActionHandler']==='function'){
        propRunner={game:null,fn:mp[market?'goToMarketplaceHandler':'goToActionHandler'],via:'memoizedProps'};
      }else{
        var pp=node.pendingProps;
        if(pp&&typeof pp[market?'goToMarketplaceHandler':'goToActionHandler']==='function'){
          propRunner={game:null,fn:pp[market?'goToMarketplaceHandler':'goToActionHandler'],via:'pendingProps'};
        }
      }
    }
  }
  return propRunner;
}
function findRunnerFromFiber(start,market){
  if(!start)return null;
  var propFallback=null;
  var cur=start,up=0;
  while(cur&&up<300){
    var hit=checkFiberNode(cur,market);
    if(hit){
      if(hit.game)return hit;
      if(!propFallback)propFallback=hit;
    }
    cur=cur.return;up++;
  }
  if(propFallback)return propFallback;
  var q=[start],qi=0,visited=0;
  var seenSet=typeof Set==='function'?new Set():null;
  while(qi<q.length&&visited<6000){
    var n=q[qi++];
    if(!n)continue;
    if(seenSet){if(seenSet.has(n))continue;seenSet.add(n);}
    visited++;
    var hit2=checkFiberNode(n,market);
    if(hit2){
      if(hit2.game)return hit2;
      if(!propFallback)propFallback=hit2;
    }
    if(n.child)q.push(n.child);
    if(n.sibling)q.push(n.sibling);
  }
  return propFallback;
}
function inspectElement(el,market){
  if(!el)return null;
  var h=extractElementHandles(el,market);
  var r=findRunnerFromFiber(h.fiber,market);
  if(r)return r;
  if(h.propsHandler)return{game:null,fn:h.propsHandler,via:'reactProps'};
  return null;
}
function findActionRunner(market){
  if(window.mwi&&isLiveGame(window.mwi.game,market)){
    var mg=window.mwi.game;
    return{game:mg,fn:function(h,c){return mg[market?'handleGoToMarketplace':'handleGoToAction'](h,c);},via:'window.mwi'};
  }
  if(isLiveGame(window.__MWIProfitPanel2_Game,market)){
    var cg=window.__MWIProfitPanel2_Game;
    return{game:cg,fn:function(h,c){return cg[market?'handleGoToMarketplace':'handleGoToAction'](h,c);},via:'cachedGame'};
  }
  var propFallback=null;
  var selectors=[
    '[class*="GamePage_gamePage__"]',
    '[class*="GamePage_headerPanel__"]',
    '[class*="GamePage_gamePanel__"]',
    '[class*="GamePage_mainPanel__"]',
    '[class*="GamePage_middlePanel__"]',
    '[class*="GamePage_navPanel__"]',
    '[class*="GamePage_characterManagementPanel__"]',
    '[class*="CharacterManagement_tabsComponentContainer__"]',
    '#root > div',
    '#root'
  ];
  for(var s=0;s<selectors.length;s++){
    var el=null;
    try{el=document.querySelector(selectors[s]);}catch(e){}
    var r=inspectElement(el,market);
    if(r){
      if(r.game){window.__MWIProfitPanel2_Game=r.game;return r;}
      if(!propFallback)propFallback=r;
    }
  }
  try{
    var pEl=document.querySelector('.MWIProfit2-item');
    var steps=0;
    while(pEl&&steps<18){
      var rp=inspectElement(pEl,market);
      if(rp){
        if(rp.game){window.__MWIProfitPanel2_Game=rp.game;return rp;}
        if(!propFallback)propFallback=rp;
      }
      pEl=pEl.parentElement;steps++;
    }
  }catch(e){}
  try{
    var divs=document.querySelectorAll('#root div');
    for(var i=0;i<divs.length&&i<60;i++){
      var rd=inspectElement(divs[i],market);
      if(rd){
        if(rd.game){window.__MWIProfitPanel2_Game=rd.game;return rd;}
        if(!propFallback)propFallback=rd;
      }
    }
  }catch(e){}
  if(!propFallback&&document.body){
    var ch=document.body.children;
    for(var b=0;b<ch.length&&b<10;b++){
      var rb=inspectElement(ch[b],market);
      if(rb){
        if(rb.game){window.__MWIProfitPanel2_Game=rb.game;return rb;}
        if(!propFallback)propFallback=rb;
      }
    }
  }
  return propFallback;
}
function collectDiag(){
  try{
    var gp=document.querySelector('[class*="GamePage_gamePage__"]');
    var root=document.getElementById('root');
    var gpKeys=getOwnKeys(gp).filter(function(k){return k.indexOf('react')!==-1||k.indexOf('__')===0;}).slice(0,5);
    var rootKeys=getOwnKeys(root).filter(function(k){return k.indexOf('react')!==-1||k.indexOf('__')===0;}).slice(0,5);
    var chain=[];
    var h=extractElementHandles(gp||root);
    var f=h.fiber,step=0;
    while(f&&step<8){
      var t=f.type;
      var tName=typeof t==='string'?t:(typeof t==='function'?(t.displayName||t.name||'fn'):(t&&typeof t==='object'?(t.displayName||'obj'):String(t)));
      var sn=f.stateNode;
      var hasH=sn&&typeof sn.handleGoToAction==='function'?1:0;
      chain.push(tName+(hasH?'*':''));
      f=f.return;step++;
    }
    var mwiState=!window.mwi?'none':(!window.mwi.game?'obj':(typeof window.mwi.game.handleGoToAction==='function'?'fn':'game'));
    var info={
      gp:gp?1:0,
      gpKeys:gpKeys,
      root:root?1:0,
      rootKeys:rootKeys,
      rc:root&&root._reactRootContainer?1:0,
      divs:document.querySelectorAll('#root div').length,
      mwi:mwiState,
      chain:chain
    };
    return JSON.stringify(info).slice(0,380);
  }catch(e){
    return 'diag_err:'+String(e&&e.message||e);
  }
}
function navigateTo(actionHrid,actionCount,market){
  if(!actionHrid)return{ok:false,reason:'empty_hrid',diag:''};
  try{
    var runner=findActionRunner(market);
    if(runner&&typeof runner.fn==='function'){
      runner.fn(actionHrid,actionCount);
      return{ok:true,via:runner.via};
    }
    return{ok:false,reason:'no_game',diag:collectDiag()};
  }catch(err){
    return{ok:false,reason:'err:'+String(err&&err.message||err),diag:collectDiag()};
  }
}
function runFromDataset(){
  var el=document.documentElement;
  if(!el)return false;
  var actionHrid=el.dataset.mwiProfit2Action;
  var market=el.dataset.mwiProfit2Destination==='market';
  delete el.dataset.mwiProfit2Action;
  delete el.dataset.mwiProfit2Destination;
  if(!actionHrid)return false;
  var res=navigateTo(actionHrid,market?0:undefined,market);
  el.dataset.mwiProfit2Ack=res.ok?('ok:'+res.via):res.reason;
  el.dataset.mwiProfit2Diag=res.diag||'';
  if(!res.ok){
    console.warn('[MWI Profit Panel] PageBridge v3 failed:',res.reason,actionHrid,res.diag);
  }
  return res.ok;
}
function findI18nInstance(){
  if(window.__MWIProfitPanel2_I18n&&(typeof window.__MWIProfitPanel2_I18n.getResourceBundle==='function'||(window.__MWIProfitPanel2_I18n.store&&window.__MWIProfitPanel2_I18n.store.data))){
    return window.__MWIProfitPanel2_I18n;
  }
  try{
    var r=findActionRunner();
    if(r&&r.game&&r.game.props&&r.game.props.i18n){
      window.__MWIProfitPanel2_I18n=r.game.props.i18n;
      return r.game.props.i18n;
    }
  }catch(e){}
  var roots=['#root','[class*="GamePage_gamePage__"]','#root > div'];
  for(var s=0;s<roots.length;s++){
    var el=null;
    try{el=document.querySelector(roots[s]);}catch(e){}
    if(!el)continue;
    var h=extractElementHandles(el);
    var start=h.fiber;
    if(!start)continue;
    var cur=start,up=0;
    while(cur&&up<120){
      var mp=cur.memoizedProps;
      if(mp&&mp.i18n&&(typeof mp.i18n.getResourceBundle==='function'||(mp.i18n.store&&mp.i18n.store.data))){
        window.__MWIProfitPanel2_I18n=mp.i18n;
        return mp.i18n;
      }
      if(cur.stateNode&&cur.stateNode.props&&cur.stateNode.props.i18n){
        window.__MWIProfitPanel2_I18n=cur.stateNode.props.i18n;
        return cur.stateNode.props.i18n;
      }
      cur=cur.return;up++;
    }
    var q=[start],qi=0,visited=0;
    var seen=typeof Set==='function'?new Set():null;
    while(qi<q.length&&visited<600){
      var n=q[qi++];
      if(!n)continue;
      if(seen){if(seen.has(n))continue;seen.add(n);}
      visited++;
      var mp2=n.memoizedProps;
      if(mp2&&mp2.i18n&&(typeof mp2.i18n.getResourceBundle==='function'||(mp2.i18n.store&&mp2.i18n.store.data))){
        window.__MWIProfitPanel2_I18n=mp2.i18n;
        return mp2.i18n;
      }
      if(n.stateNode&&n.stateNode.props&&n.stateNode.props.i18n){
        window.__MWIProfitPanel2_I18n=n.stateNode.props.i18n;
        return n.stateNode.props.i18n;
      }
      if(n.child)q.push(n.child);
      if(n.sibling)q.push(n.sibling);
    }
  }
  return null;
}
function extractFromI18n(){
  var i18n=findI18nInstance();
  if(!i18n)return null;
  var lngs=[];
  function addLng(l){
    if(l&&typeof l==='string'&&l.toLowerCase().indexOf('zh')===0&&lngs.indexOf(l)===-1){
      lngs.push(l);
      if(l.indexOf('-')!==-1){
        var base=l.split('-')[0];
        if(lngs.indexOf(base)===-1)lngs.push(base);
      }
    }
  }
  addLng(i18n.resolvedLanguage);
  addLng(i18n.language);
  try{addLng(localStorage.getItem('i18nextLng'));}catch(e){}
  addLng('zh');
  addLng('zh-TW');
  for(var i=0;i<lngs.length;i++){
    var lng=lngs[i];
    var bundle=null;
    try{
      if(typeof i18n.getResourceBundle==='function')bundle=i18n.getResourceBundle(lng,'translation');
    }catch(e){}
    if(!bundle){
      try{bundle=i18n.store&&i18n.store.data&&i18n.store.data[lng]&&i18n.store.data[lng].translation;}catch(e){}
    }
    if(bundle&&bundle.itemNames&&bundle.actionNames&&Object.keys(bundle.itemNames).length>0){
      return{
        lang:lng,
        source:'i18next',
        itemNames:bundle.itemNames,
        actionNames:bundle.actionNames,
        actionCategoryNames:bundle.actionCategoryNames||{}
      };
    }
  }
  return null;
}
function extractFromWebpackChunks(){
  try{
    var chunks=window.webpackJsonprpg_web;
    if(!Array.isArray(chunks))return null;
    for(var i=chunks.length-1;i>=0;i--){
      var chunk=chunks[i];
      if(!Array.isArray(chunk)||!chunk[1]||typeof chunk[1]!=='object')continue;
      var mods=chunk[1];
      var modIds=Object.keys(mods);
      if(modIds.length===0||modIds.length>5)continue;
      for(var m=0;m<modIds.length;m++){
        var fn=mods[modIds[m]];
        if(typeof fn!=='function')continue;
        var src='';
        try{src=Function.prototype.toString.call(fn);}catch(e){}
        if(src.indexOf('itemNames')===-1||src.indexOf('actionNames')===-1)continue;
        var modObj={exports:{}};
        try{
          fn(modObj,modObj.exports,{
            r:function(){},
            d:function(e,k,g){Object.defineProperty(e,k,{enumerable:true,get:g});}
          });
        }catch(e){continue;}
        var exp=modObj.exports&&(modObj.exports.default||modObj.exports);
        if(exp&&exp.itemNames&&exp.actionNames&&/[\\u4e00-\\u9fff]/.test(exp.itemNames['/items/coin']||'')){
          return{
            lang:'zh',
            source:'webpack',
            itemNames:exp.itemNames,
            actionNames:exp.actionNames,
            actionCategoryNames:exp.actionCategoryNames||{}
          };
        }
      }
    }
  }catch(e){}
  return null;
}
function getTranslations(){
  if(window.__MWIProfitPanel2_I18nBundle&&window.__MWIProfitPanel2_I18nBundle.itemNames){
    return window.__MWIProfitPanel2_I18nBundle;
  }
  var res=extractFromI18n()||extractFromWebpackChunks();
  if(res)window.__MWIProfitPanel2_I18nBundle=res;
  return res;
}
function exportTranslationsToDom(){
  var el=document.documentElement;
  if(!el)return false;
  try{
    var res=getTranslations();
    if(res&&res.itemNames){
      var old=document.getElementById('mwi-profit2-i18n-transfer');
      if(old&&old.remove)old.remove();
      var holder=document.createElement('script');
      holder.type='application/json';
      holder.id='mwi-profit2-i18n-transfer';
      holder.textContent=JSON.stringify(res);
      (document.head||el).appendChild(holder);
      el.dataset.mwiProfit2I18nAck='ok:'+res.source;
      return true;
    }
    el.dataset.mwiProfit2I18nAck='not_ready';
  }catch(e){
    el.dataset.mwiProfit2I18nAck='err:'+String(e&&e.message||e);
  }
  return false;
}
function extractGameAssets(){
  var cached=window.__MWIProfitPanel2_Assets;
  if(cached&&cached.sprites&&cached.sprites.actions_sprite&&cached.sprites.items_sprite){
    return cached;
  }
  var sprites={};
  var overrides={};
  try{
    var chunks=window.webpackJsonprpg_web;
    if(Array.isArray(chunks)){
      var spriteRe=/static\\/media\\/([a-z0-9_]+_sprite)\\.[a-f0-9]+\\.svg/g;
      var overrideRe=/\\{(?:"\\/actions\\/[^"]+":"\\/items\\/[^"]+",?)+\\}/g;
      for(var i=chunks.length-1;i>=0;i--){
        var chunk=chunks[i];
        if(!Array.isArray(chunk)||!chunk[1]||typeof chunk[1]!=='object')continue;
        var mods=chunk[1];
        var modIds=Object.keys(mods);
        for(var m=0;m<modIds.length;m++){
          var fn=mods[modIds[m]];
          if(typeof fn!=='function')continue;
          var src='';
          try{src=Function.prototype.toString.call(fn);}catch(e){}
          if(src.indexOf('actions_sprite.')===-1&&src.indexOf('items_sprite.')===-1)continue;
          spriteRe.lastIndex=0;
          var sm;
          while((sm=spriteRe.exec(src))!==null){
            sprites[sm[1]]='/'+sm[0];
          }
          overrideRe.lastIndex=0;
          var om;
          while((om=overrideRe.exec(src))!==null){
            try{
              var parsed=JSON.parse(om[0]);
              var pKeys=Object.keys(parsed);
              for(var p=0;p<pKeys.length;p++){overrides[pKeys[p]]=parsed[pKeys[p]];}
            }catch(e){}
          }
          if(sprites.actions_sprite&&sprites.items_sprite)break;
        }
        if(sprites.actions_sprite&&sprites.items_sprite)break;
      }
    }
  }catch(e){}
  if(Object.keys(sprites).length>0){
    var res={sprites:sprites,actionIconOverrides:overrides};
    window.__MWIProfitPanel2_Assets=res;
    if(document.documentElement){
      try{
        var compact={
          sprites:{
            actions_sprite:sprites.actions_sprite||'',
            items_sprite:sprites.items_sprite||'',
            misc_sprite:sprites.misc_sprite||''
          },
          actionIconOverrides:overrides
        };
        document.documentElement.dataset.mwiProfit2Assets=JSON.stringify(compact);
      }catch(e){}
    }
    return res;
  }
  return null;
}
function exportAssetsToDom(){
  var el=document.documentElement;
  if(!el)return false;
  try{
    var res=extractGameAssets();
    if(res&&res.sprites&&(res.sprites.actions_sprite||res.sprites.items_sprite)){
      el.dataset.mwiProfit2AssetsAck='ok';
      return true;
    }
    el.dataset.mwiProfit2AssetsAck='not_ready';
  }catch(e){
    el.dataset.mwiProfit2AssetsAck='err:'+String(e&&e.message||e);
  }
  return false;
}
function exportItemTooltipsToDom(){
  var tips=document.querySelectorAll('[class*="ItemTooltipText_itemTooltipText__"]');
  for(var i=0;i<tips.length;i++){
    var el=tips[i];
    if(el.closest('[id*="profit-tooltip"],.income-panel,.mwi-profit2-panel'))continue;
    var fiber=extractElementHandles(el).fiber;
    var identity=null;
    for(var depth=0;fiber&&depth<60;depth++,fiber=fiber.return){
      var props=fiber.stateNode&&fiber.stateNode.props;
      if(!props||typeof props.itemHrid!=='string')props=fiber.memoizedProps;
      if(props&&typeof props.itemHrid==='string'&&props.itemHrid.indexOf('/items/')===0){
        identity={itemHrid:props.itemHrid,enhancementLevel:Number(props.enhancementLevel||0)};
        break;
      }
    }
    if(identity)el.dataset.mwiProfit2TooltipItem=JSON.stringify(identity);
    else delete el.dataset.mwiProfit2TooltipItem;
  }
  var marketItems=document.querySelectorAll('[class*="MarketplacePanel_currentItem__"]');
  for(var m=0;m<marketItems.length;m++){
    var host=marketItems[m];
    var handle=extractElementHandles(host).fiber;
    var children=handle&&handle.memoizedProps&&handle.memoizedProps.children;
    var queue=Array.isArray(children)?children.slice():[children];
    var selected=null;
    // A class instance's live state stays current across React alternates.
    // Prefer it to a host fiber's potentially previous-render child props.
    for(var parent=handle,depth=0;parent&&depth<60;parent=parent.return,depth++){
      var state=parent.stateNode&&parent.stateNode.state;
      if(state&&Object.prototype.hasOwnProperty.call(state,'marketListingsView')&&
          Object.prototype.hasOwnProperty.call(state,'marketItemOrderBooks')&&typeof state.itemHrid==='string'){
        selected={itemHrid:state.itemHrid,enhancementLevel:Number(state.enhancementLevel||0),orderBookState:{ask:null,bid:null},orderBookQuotes:{ask:null,bid:null}};
        var books=state.marketItemOrderBooks;
        var book=books&&books.itemHrid===selected.itemHrid&&books.orderBooks&&books.orderBooks[selected.enhancementLevel];
        if(book){
          var sides=['ask','bid'];
          for(var sideIndex=0;sideIndex<sides.length;sideIndex++){
            var side=sides[sideIndex],orders=book[side==='ask'?'asks':'bids'];
            if(Array.isArray(orders)){
              if(orders.length===0)selected.orderBookState[side]=false;
              else if(orders[0]&&Number.isFinite(orders[0].price)&&orders[0].price>0){
                selected.orderBookState[side]=true;
                selected.orderBookQuotes[side]=orders[0].price;
              }
            }
          }
        }
        break;
      }
    }
    for(var q=0;!selected&&q<queue.length&&q<40;q++){
      var props=queue[q]&&queue[q].props;
      if(!props)continue;
      if(typeof props.itemHrid==='string'&&props.itemHrid.indexOf('/items/')===0){
        selected={itemHrid:props.itemHrid,enhancementLevel:Number(props.enhancementLevel||0)};
        break;
      }
      if(Array.isArray(props.children))queue.push.apply(queue,props.children);
      else if(props.children)queue.push(props.children);
    }
    if(selected)host.dataset.mwiProfit2MarketItem=JSON.stringify(selected);
    else delete host.dataset.mwiProfit2MarketItem;
  }
  if(document.documentElement)document.documentElement.dataset.mwiProfit2ItemTooltipsAck='ok';
}
// Popper listens to viewport/scroll events, but does not observe content added
// by userscripts. Reuse its existing instance rather than writing coordinates
// or changing React state. Only market-anchored item tooltips are affected.
var marketTooltipPositioners=new Map(),marketTooltipPositionFrame=null;
function removeMarketTooltipPositioner(tip,entry){
  if(entry.observer)entry.observer.disconnect();
  entry.surface.classList.remove('mwi-profit2-market-tooltip');
  marketTooltipPositioners.delete(tip);
}
function scheduleMarketTooltipPosition(){
  if(marketTooltipPositionFrame!==null)return;
  marketTooltipPositionFrame=requestAnimationFrame(function(){
    marketTooltipPositionFrame=null;
    marketTooltipPositioners.forEach(function(entry,tip){
      if(!tip.isConnected||!entry.reference.isConnected||
          !tip.querySelector('.mwi-profit2-native-item-profit')||
          !entry.reference.closest('[class*="MarketplacePanel_marketplacePanel__"]')){
        removeMarketTooltipPositioner(tip,entry);
        return;
      }
      entry.instance.update();
    });
  });
}
function refreshMarketItemTooltipPositions(){
  marketTooltipPositioners.forEach(function(entry,tip){
    if(!tip.isConnected||!tip.querySelector('.mwi-profit2-native-item-profit'))removeMarketTooltipPositioner(tip,entry);
  });
  var tips=document.querySelectorAll('[class*="ItemTooltipText_itemTooltipText__"]');
  for(var i=0;i<tips.length;i++){
    var tip=tips[i];
    if(!tip.querySelector('.mwi-profit2-native-item-profit'))continue;
    var popper=tip.closest('[data-popper-placement][role="tooltip"]');
    if(!popper)continue;
    var instance=null;
    for(var fiber=extractElementHandles(popper).fiber,depth=0;fiber&&depth<40&&!instance;fiber=fiber.return,depth++){
      for(var hook=fiber.memoizedState,count=0;hook&&count<80;hook=hook.next,count++){
        var candidate=hook.memoizedState&&hook.memoizedState.current;
        if(candidate&&typeof candidate.update==='function'&&candidate.state&&
            candidate.state.elements&&candidate.state.elements.popper===popper){instance=candidate;break;}
      }
    }
    var anchor=instance&&instance.state.elements.reference;
    var reference=anchor&&(anchor.contextElement||anchor);
    if(!reference||typeof reference.closest!=='function'||!reference.closest('[class*="MarketplacePanel_marketplacePanel__"]')){
      var old=marketTooltipPositioners.get(tip);
      if(old)removeMarketTooltipPositioner(tip,old);
      continue;
    }
    var entry=marketTooltipPositioners.get(tip);
    if(entry&&entry.instance===instance&&entry.reference===reference)continue;
    if(entry)removeMarketTooltipPositioner(tip,entry);
    var surface=tip.closest('.MuiTooltip-tooltip')||tip;
    entry={instance:instance,reference:reference,surface:surface,observer:null};
    surface.classList.add('mwi-profit2-market-tooltip');
    if(typeof ResizeObserver==='function'){
      entry.observer=new ResizeObserver(scheduleMarketTooltipPosition);
      entry.observer.observe(surface);
      entry.observer.observe(reference);
    }
    marketTooltipPositioners.set(tip,entry);
  }
  if(marketTooltipPositioners.size)scheduleMarketTooltipPosition();
}
window.__MWIProfitPanel2_BridgeV3={
  version:11,
  findGame:function(){var r=findActionRunner();return r&&r.game?r.game:null;},
  goToAction:function(h,c){return navigateTo(h,c,false);},
  goToMarketplace:function(h){return navigateTo(h,0,true);},
  runFromDataset:runFromDataset,
  getTranslations:getTranslations,
  exportTranslationsToDom:exportTranslationsToDom,
  getGameAssets:extractGameAssets,
  exportAssetsToDom:exportAssetsToDom,
  exportItemTooltipsToDom:exportItemTooltipsToDom,
  refreshMarketItemTooltipPositions:refreshMarketItemTooltipPositions,
  diagnose:collectDiag
};
document.addEventListener('mwi-profit2:go-to-action-v3',runFromDataset);
document.addEventListener('mwi-profit2:get-i18n-v4',exportTranslationsToDom);
document.addEventListener('mwi-profit2:get-assets-v5',exportAssetsToDom);
document.addEventListener('mwi-profit2:get-item-tooltips-v7',exportItemTooltipsToDom);
document.addEventListener('mwi-profit2:position-market-tooltips-v11',refreshMarketItemTooltipPositions);
extractGameAssets();
setTimeout(function(){findActionRunner();extractGameAssets();},1000);
setTimeout(function(){findActionRunner();extractGameAssets();},3500);
})();`;
    const PAGE_BRIDGE_RUNNER_SOURCE = `(function(){try{if(window.__MWIProfitPanel2_BridgeV3&&window.__MWIProfitPanel2_BridgeV3.runFromDataset){window.__MWIProfitPanel2_BridgeV3.runFromDataset();}else if(document.documentElement){document.documentElement.dataset.mwiProfit2Ack='no_bridge';}}catch(e){if(document.documentElement){document.documentElement.dataset.mwiProfit2Ack='runner_err:'+String(e&&e.message||e);}}})();`;
    const PAGE_BRIDGE_I18N_RUNNER_SOURCE = `(function(){try{if(window.__MWIProfitPanel2_BridgeV3&&window.__MWIProfitPanel2_BridgeV3.exportTranslationsToDom){window.__MWIProfitPanel2_BridgeV3.exportTranslationsToDom();}else if(document.documentElement){document.documentElement.dataset.mwiProfit2I18nAck='no_bridge';}}catch(e){if(document.documentElement){document.documentElement.dataset.mwiProfit2I18nAck='runner_err:'+String(e&&e.message||e);}}})();`;
    const PAGE_BRIDGE_ASSETS_RUNNER_SOURCE = `(function(){try{if(window.__MWIProfitPanel2_BridgeV3&&window.__MWIProfitPanel2_BridgeV3.exportAssetsToDom){window.__MWIProfitPanel2_BridgeV3.exportAssetsToDom();}else if(document.documentElement){document.documentElement.dataset.mwiProfit2AssetsAck='no_bridge';}}catch(e){if(document.documentElement){document.documentElement.dataset.mwiProfit2AssetsAck='runner_err:'+String(e&&e.message||e);}}})();`;
    function ensurePageBridge() {
      if (typeof document === 'undefined') return;
      if (_pageBridgeInjected && document.documentElement?.dataset?.mwiProfit2BridgeVer === PAGE_BRIDGE_VERSION) return;
      const root = document.head || document.documentElement;
      if (!root || typeof document.createElement !== 'function') return;
      try {
        const script = document.createElement('script');
        script.textContent = PAGE_BRIDGE_SOURCE;
        root.appendChild(script);
        script.remove();
        _pageBridgeInjected = true;
      } catch (e) {
        _pageBridgeInjected = false;
      }
    }
    function goToGameAction(actionHrid) {
      return navigateInGame(actionHrid, 'action');
    }
    function goToGameMarketplace(itemHrid) {
      return navigateInGame(itemHrid, 'market');
    }
    function navigateInGame(actionHrid, destination) {
      const isMarket = destination === 'market';
      const bridgeMethod = isMarket ? 'goToMarketplace' : 'goToAction';
      const gameMethod = isMarket ? 'handleGoToMarketplace' : 'handleGoToAction';
      if (!actionHrid) return false;
      ensurePageBridge();
      let lastVia = '';
      let lastAck = '';
      let lastDiag = '';

      // 1. 优先直接调用主世界桥接对象（同上下文/unsafeWindow 可见时零事件开销、同步返回）
      const bridgeCandidates = [];
      try {
        if (typeof unsafeWindow !== 'undefined' && unsafeWindow?.__MWIProfitPanel2_BridgeV3) {
          bridgeCandidates.push(['unsafeWindow', unsafeWindow.__MWIProfitPanel2_BridgeV3]);
        }
      } catch (e) {}
      try {
        if (typeof window !== 'undefined' && window?.__MWIProfitPanel2_BridgeV3) {
          bridgeCandidates.push(['window', window.__MWIProfitPanel2_BridgeV3]);
        }
      } catch (e) {}
      for (const [src, bridge] of bridgeCandidates) {
        if (typeof bridge?.[bridgeMethod] === 'function') {
          try {
            const res = bridge[bridgeMethod](actionHrid);
            if (res?.ok) return true;
            lastVia = src;
            lastAck = res?.reason || 'bridge_false';
            lastDiag = res?.diag || '';
            break;
          } catch (e) {
            lastVia = src;
            lastAck = 'bridge_throw:' + (e?.message || e);
          }
        }
      }
      const rootEl = typeof document !== 'undefined' ? document.documentElement : null;

      // 2. 跨隔离世界：通过 DOM dataset + 版本化原生 Event 通知主世界桥接执行
      const hasMainWorldResult = lastAck && !lastAck.startsWith('bridge_throw:');
      if (!hasMainWorldResult && rootEl && rootEl.dataset) {
        const targetDoc = (() => {
          try {
            if (typeof unsafeWindow !== 'undefined' && unsafeWindow?.document && typeof unsafeWindow.document.dispatchEvent === 'function') {
              return unsafeWindow.document;
            }
          } catch (e) {}
          return typeof document !== 'undefined' ? document : null;
        })();
        const EventCtor = (() => {
          try {
            if (typeof unsafeWindow !== 'undefined' && typeof unsafeWindow?.Event === 'function') {
              return unsafeWindow.Event;
            }
          } catch (e) {}
          return typeof Event === 'function' ? Event : null;
        })();
        if (targetDoc && EventCtor && typeof targetDoc.dispatchEvent === 'function') {
          try {
            rootEl.dataset.mwiProfit2Action = actionHrid;
            rootEl.dataset.mwiProfit2Destination = destination;
            rootEl.dataset.mwiProfit2Ack = '';
            rootEl.dataset.mwiProfit2Diag = '';
            targetDoc.dispatchEvent(new EventCtor(PAGE_BRIDGE_EVENT, {
              bubbles: true
            }));
            const ack = rootEl.dataset.mwiProfit2Ack || '';
            const diag = rootEl.dataset.mwiProfit2Diag || '';
            delete rootEl.dataset.mwiProfit2Ack;
            delete rootEl.dataset.mwiProfit2Action;
            delete rootEl.dataset.mwiProfit2Destination;
            delete rootEl.dataset.mwiProfit2Diag;
            if (ack === 'ok' || ack.startsWith('ok:')) return true;
            if (ack) {
              lastVia = 'event';
              lastAck = ack;
              lastDiag = diag;
            }
          } catch (e) {
            lastVia = 'event';
            lastAck = 'event_throw:' + (e?.message || e);
          }
        }
      }

      // 3. 若跨世界 Event 未触达主世界监听器，直接注入一次性同步 <script> 触发主世界桥接执行
      const stillUnreached = !lastAck || lastAck.startsWith('bridge_throw:') || lastAck.startsWith('event_throw:');
      if (stillUnreached && rootEl && rootEl.dataset && typeof document !== 'undefined' && typeof document.createElement === 'function') {
        const host = document.head || document.documentElement;
        if (host) {
          try {
            rootEl.dataset.mwiProfit2Action = actionHrid;
            rootEl.dataset.mwiProfit2Destination = destination;
            rootEl.dataset.mwiProfit2Ack = '';
            rootEl.dataset.mwiProfit2Diag = '';
            const runner = document.createElement('script');
            runner.textContent = PAGE_BRIDGE_RUNNER_SOURCE;
            host.appendChild(runner);
            runner.remove();
            const ack = rootEl.dataset.mwiProfit2Ack || '';
            const diag = rootEl.dataset.mwiProfit2Diag || '';
            delete rootEl.dataset.mwiProfit2Ack;
            delete rootEl.dataset.mwiProfit2Action;
            delete rootEl.dataset.mwiProfit2Destination;
            delete rootEl.dataset.mwiProfit2Diag;
            if (ack === 'ok' || ack.startsWith('ok:')) return true;
            if (ack) {
              lastVia = 'inline_script';
              lastAck = ack;
              lastDiag = diag;
            }
          } catch (e) {
            lastVia = 'inline_script';
            lastAck = 'script_throw:' + (e?.message || e);
          }
        }
      }

      // 4. 最终回退：调用当前作用域/unsafeWindow 中的游戏原生导航
      try {
        const gameObj = getMwiObj()?.game;
        if (typeof gameObj?.[gameMethod] === 'function') {
          gameObj[gameMethod](actionHrid, isMarket ? 0 : undefined);
          return true;
        }
      } catch (e) {
        console.error('[MWI Profit Panel 2] native navigation error:', e);
      }
      const bridgeVer = rootEl?.dataset?.mwiProfit2BridgeVer || rootEl?.dataset?.mwiProfit2BridgeReady || '0';
      console.warn(`[MWI Profit Panel] 点击跳转未能找到游戏 GamePage 实例 (bridgeVer=${bridgeVer}, via=${lastVia || 'none'}, ack=${lastAck || 'empty'}${lastDiag ? `, diag=${lastDiag}` : ''}):`, actionHrid);
      return false;
    }
    function findGamePageInstance() {
      if (_cachedGamePageInstance && typeof _cachedGamePageInstance.handleGoToAction === 'function') {
        try {
          if (_cachedGamePageInstance._isMounted !== false) {
            const isMounted = _cachedGamePageInstance.updater?.isMounted?.(_cachedGamePageInstance);
            if (isMounted !== false) {
              return _cachedGamePageInstance;
            }
          }
        } catch (e) {
          return _cachedGamePageInstance;
        }
        _cachedGamePageInstance = null;
      }
      try {
        if (typeof unsafeWindow !== 'undefined') {
          if (typeof unsafeWindow?.__MWIProfitPanel2_BridgeV3?.findGame === 'function') {
            const g = unsafeWindow.__MWIProfitPanel2_BridgeV3.findGame();
            if (typeof g?.handleGoToAction === 'function') {
              _cachedGamePageInstance = g;
              return g;
            }
          }
          if (typeof unsafeWindow?.__MWIProfitPanel2_Game?.handleGoToAction === 'function') {
            _cachedGamePageInstance = unsafeWindow.__MWIProfitPanel2_Game;
            return _cachedGamePageInstance;
          }
        }
        if (typeof window !== 'undefined') {
          if (typeof window?.__MWIProfitPanel2_BridgeV3?.findGame === 'function') {
            const g = window.__MWIProfitPanel2_BridgeV3.findGame();
            if (typeof g?.handleGoToAction === 'function') {
              _cachedGamePageInstance = g;
              return g;
            }
          }
          if (typeof window?.__MWIProfitPanel2_Game?.handleGoToAction === 'function') {
            _cachedGamePageInstance = window.__MWIProfitPanel2_Game;
            return _cachedGamePageInstance;
          }
        }
      } catch (e) {}
      const docs = [];
      try {
        if (typeof unsafeWindow !== 'undefined' && unsafeWindow?.document) {
          docs.push(unsafeWindow.document);
        }
      } catch (e) {}
      if (typeof document !== 'undefined' && !docs.includes(document)) {
        docs.push(document);
      }
      const selectors = ['[class*="GamePage_gamePage__"]', '[class*="GamePage_headerPanel__"]', '[class*="GamePage_mainPanel__"]', '[class*="GamePage_middlePanel__"]', '[class*="CharacterManagement_tabsComponentContainer__"]', '#root > div', '#root'];
      for (const doc of docs) {
        for (const sel of selectors) {
          let el = null;
          try {
            el = doc.querySelector(sel);
          } catch (e) {}
          if (!el) continue;
          const rawEl = el.wrappedJSObject || el;
          let startFiber = null;
          try {
            const allKeys = [...Object.keys(rawEl), ...(typeof Object.getOwnPropertyNames === 'function' ? Object.getOwnPropertyNames(rawEl) : [])];
            const fiberKey = allKeys.find(k => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$') || k.startsWith('__reactContainer$'));
            if (fiberKey) {
              startFiber = rawEl[fiberKey];
            } else if (rawEl._reactRootContainer?.current) {
              startFiber = rawEl._reactRootContainer.current;
            } else if (rawEl._reactRootContainer?._internalRoot?.current) {
              startFiber = rawEl._reactRootContainer._internalRoot.current;
            }
          } catch (e) {}
          if (!startFiber) continue;

          // 1. 向上沿 React Fiber .return 查找拥有 handleGoToAction 的 GamePage 实例
          let cur = startFiber;
          let upSteps = 0;
          while (cur && upSteps < 200) {
            const sn = cur.stateNode || cur.alternate?.stateNode;
            if (sn && typeof sn.handleGoToAction === 'function') {
              _cachedGamePageInstance = sn;
              return sn;
            }
            cur = cur.return;
            upSteps++;
          }

          // 2. 若命中 #root 根节点，则向下做有界广度优先查找
          const queue = [startFiber];
          let qi = 0;
          let visited = 0;
          while (qi < queue.length && visited < 1500) {
            const node = queue[qi++];
            visited++;
            const sn = node?.stateNode || node?.alternate?.stateNode;
            if (sn && typeof sn.handleGoToAction === 'function') {
              _cachedGamePageInstance = sn;
              return sn;
            }
            if (node?.child) queue.push(node.child);
            if (node?.sibling) queue.push(node.sibling);
          }
        }
      }
      return null;
    }
    function getMwiObj() {
      try {
        const candidates = [];
        if (typeof mwi !== "undefined" && mwi) candidates.push(mwi);
        if (typeof window !== "undefined" && window.mwi) candidates.push(window.mwi);
        if (typeof unsafeWindow !== "undefined" && unsafeWindow?.mwi) candidates.push(unsafeWindow.mwi);

        // 优先返回具备完整 handleGoToAction 的 Mooket 对象
        for (const c of candidates) {
          if (typeof c?.game?.handleGoToAction === 'function') return c;
        }

        // 无 Mooket 或 Mooket 未正确挂接 GamePage 时，通过 React Fiber / 页面桥接直连原生 GamePage
        const gameInstance = findGamePageInstance();
        if (gameInstance) {
          return {
            game: gameInstance
          };
        }

        // 最后兜底：若存在仅含 state 的 mwi.game 也返回
        for (const c of candidates) {
          if (c?.game) return c;
        }
        return null;
      } catch (e) {
        return null;
      }
    }

    // 运行时从游戏内置 i18next / webpack 语言包同步的中文翻译表（免维护静态字典）
    const ZHitemNames = {};
    const ZHActionNames = {};
    const ZHActionCategoryNames = {};
    let _translationsSynced = false;
    let _lastTranslationSyncAttempt = 0;
    function isTranslationsSynced() {
      return _translationsSynced;
    }
    function rebuildEn2ZhMap(itemDetailMap = globals.initClientData_itemDetailMap) {
      if (!itemDetailMap || typeof itemDetailMap !== 'object') return;
      const en2ZhMap = {};
      for (const [hrid, item] of Object.entries(itemDetailMap)) {
        const en = item?.name;
        if (en) {
          en2ZhMap[en] = ZHitemNames[hrid];
        }
      }
      globals.en2ZhMap = en2ZhMap;
    }
    function applyGameTranslations(bundle) {
      if (!bundle || !bundle.itemNames || typeof bundle.itemNames !== 'object') return false;
      if (Object.keys(bundle.itemNames).length === 0) return false;
      Object.assign(ZHitemNames, bundle.itemNames);
      if (bundle.actionNames && typeof bundle.actionNames === 'object') {
        Object.assign(ZHActionNames, bundle.actionNames);
      }
      if (bundle.actionCategoryNames && typeof bundle.actionCategoryNames === 'object') {
        Object.assign(ZHActionCategoryNames, bundle.actionCategoryNames);
      }
      _translationsSynced = true;
      rebuildEn2ZhMap();
      return true;
    }
    function syncGameTranslations(force = false) {
      if (!force && !globals.isZHInGameSetting) return false;
      if (!force && _translationsSynced) return true;
      const now = Date.now();
      if (!force && now - _lastTranslationSyncAttempt < 1000) return false;
      _lastTranslationSyncAttempt = now;
      ensurePageBridge();

      // 1. 优先直接通过 unsafeWindow / window 上的主世界桥接读取（零序列化）
      const bridges = [];
      try {
        if (typeof unsafeWindow !== 'undefined' && unsafeWindow?.__MWIProfitPanel2_BridgeV3) {
          bridges.push(unsafeWindow.__MWIProfitPanel2_BridgeV3);
        }
      } catch (e) {}
      try {
        if (typeof window !== 'undefined' && window?.__MWIProfitPanel2_BridgeV3) {
          bridges.push(window.__MWIProfitPanel2_BridgeV3);
        }
      } catch (e) {}
      for (const bridge of bridges) {
        if (typeof bridge?.getTranslations === 'function') {
          try {
            const bundle = bridge.getTranslations();
            if (applyGameTranslations(bundle)) return true;
          } catch (e) {}
        }
      }

      // 2. 跨隔离世界：通过版本化事件 / 一次性同步 <script> 将游戏翻译表经临时 JSON 节点传回
      const rootEl = typeof document !== 'undefined' ? document.documentElement : null;
      const readTransferNode = () => {
        try {
          const node = getProfit2ElementById('mwi-profit2-i18n-transfer');
          if (!node) return null;
          const raw = node.textContent;
          if (typeof node.remove === 'function') node.remove();
          return raw ? JSON.parse(raw) : null;
        } catch (e) {
          return null;
        }
      };
      if (rootEl && rootEl.dataset) {
        let ack = '';
        const targetDoc = (() => {
          try {
            if (typeof unsafeWindow !== 'undefined' && unsafeWindow?.document && typeof unsafeWindow.document.dispatchEvent === 'function') {
              return unsafeWindow.document;
            }
          } catch (e) {}
          return typeof document !== 'undefined' ? document : null;
        })();
        const EventCtor = (() => {
          try {
            if (typeof unsafeWindow !== 'undefined' && typeof unsafeWindow?.Event === 'function') {
              return unsafeWindow.Event;
            }
          } catch (e) {}
          return typeof Event === 'function' ? Event : null;
        })();
        if (targetDoc && EventCtor && typeof targetDoc.dispatchEvent === 'function') {
          try {
            rootEl.dataset.mwiProfit2I18nAck = '';
            targetDoc.dispatchEvent(new EventCtor(PAGE_BRIDGE_I18N_EVENT, {
              bubbles: true
            }));
            ack = rootEl.dataset.mwiProfit2I18nAck || '';
            delete rootEl.dataset.mwiProfit2I18nAck;
            if (ack.startsWith('ok')) {
              const parsed = readTransferNode();
              if (applyGameTranslations(parsed)) return true;
            }
          } catch (e) {}
        }
        if (!ack && typeof document.createElement === 'function') {
          const host = document.head || document.documentElement;
          if (host) {
            try {
              rootEl.dataset.mwiProfit2I18nAck = '';
              const runner = document.createElement('script');
              runner.textContent = PAGE_BRIDGE_I18N_RUNNER_SOURCE;
              host.appendChild(runner);
              runner.remove();
              ack = rootEl.dataset.mwiProfit2I18nAck || '';
              delete rootEl.dataset.mwiProfit2I18nAck;
              if (ack.startsWith('ok')) {
                const parsed = readTransferNode();
                if (applyGameTranslations(parsed)) return true;
              }
            } catch (e) {}
          }
        }
      }

      // 3. 本地兜底：直接读取当前作用域已挂载的 GamePage props.i18n
      try {
        const i18n = getMwiObj()?.game?.props?.i18n;
        if (i18n) {
          const lng = i18n.resolvedLanguage || i18n.language || 'zh';
          const bundle = typeof i18n.getResourceBundle === 'function' && i18n.getResourceBundle(lng, 'translation') || i18n.store?.data?.[lng]?.translation || i18n.store?.data?.zh?.translation;
          if (applyGameTranslations(bundle)) return true;
        }
      } catch (e) {}
      return false;
    }
    const processingCategory = {
      "/action_types/cheesesmithing": ["/action_categories/cheesesmithing/material", "/action_categories/cheesesmithing/labyrinth"],
      "/action_types/crafting": ["/action_categories/crafting/lumber", "/action_categories/crafting/special", "/action_categories/crafting/labyrinth", "/action_categories/crafting/dungeon_keys"],
      "/action_types/tailoring": ["/action_categories/tailoring/material", "/action_categories/tailoring/labyrinth"],
      "/action_types/alchemy": ["/action_categories/alchemy/alchemy"]
    };
    const SPECIAL_EXCLUDED_ALCHEMY_REGEX = /(?:^|[\/_])(task_badge|badge|cape|cloak|quiver)(?:$|[\/_])/i;
    function isSpecialExcludedAlchemyItem(itemHrid) {
      if (!itemHrid) return false;
      const hrid = itemHrid.toLowerCase();
      if (hrid.startsWith('/items/task')) return true;
      // 使用下划线/分词边界严格匹配（如 _cape_ 或 _cape 结尾），防止误伤包含子串的非装备物品
      return SPECIAL_EXCLUDED_ALCHEMY_REGEX.test(hrid);
    }
    function isEquipmentItem(item, itemHrid = '') {
      const hrid = (item?.hrid || itemHrid || '').toLowerCase();
      if (!item && !hrid) return false;

      // 1. 检查游戏数据中的装备特征
      if (item?.categoryHrid === '/item_categories/equipment' || !!item?.equipmentDetail) return true;

      // 2. 检查 Hrid 关键字分词边界特征（披风、斗篷、箭袋、任务徽章等）
      if (isSpecialExcludedAlchemyItem(hrid)) {
        return true;
      }
      return false;
    }
    function isCharmItem(item, itemHrid = '') {
      const hrid = (item?.hrid || itemHrid || '').toLowerCase();
      if (!item && !hrid) return false;
      const eqType = item?.equipmentDetail?.type?.split('/').pop() || item?.equipmentDetail?.type;
      return eqType === 'charm' || item?.categoryHrid === '/item_categories/charm' || hrid.includes('charm');
    }

    /**
     * 获取装备的实际等级
     * 优先读取 equipmentDetail.levelRequirements 中各项技能需求等级的最大值
     * 若不存在需求等级，则降级读取 itemLevel
     * @param {object} item 物品详情对象
     * @returns {number} 装备实际等级
     */
    function getItemEquipmentLevel(item) {
      if (!item) return 0;
      const reqs = item.equipmentDetail?.levelRequirements;
      if (Array.isArray(reqs) && reqs.length > 0) {
        const levels = reqs.map(r => r?.level).filter(lvl => typeof lvl === 'number' && !isNaN(lvl));
        if (levels.length > 0) {
          return Math.max(...levels);
        }
      }
      if (typeof item.itemLevel === 'number' && !isNaN(item.itemLevel)) {
        return item.itemLevel;
      }
      return 0;
    }

    /**
     * 解析装备等级区间字符串，如 "10-50"、"10~50"、"50" 等
     * @param {string} rangeStr 用户输入的区间字符串
     * @returns {{ min: number, max: number } | null} 解析成功返回区间对象，解析失败返回 null
     */
    function parseLevelRange(rangeStr) {
      if (!rangeStr || typeof rangeStr !== 'string') return null;
      const str = rangeStr.trim();
      if (!str) return null;

      // 支持 10-50, 10~50, 10－50, 10 - 50
      const parts = str.split(/[-~－]/).map(s => s.trim()).filter(s => s.length > 0);
      if (parts.length === 1) {
        const val = parseInt(parts[0], 10);
        if (isNaN(val)) return null;
        if (str.endsWith('-') || str.endsWith('~') || str.endsWith('－') || str.endsWith('+')) {
          return {
            min: val,
            max: Infinity
          };
        }
        if (str.startsWith('-') || str.startsWith('~') || str.startsWith('－')) {
          return {
            min: 0,
            max: val
          };
        }
        return {
          min: val,
          max: val
        };
      } else if (parts.length >= 2) {
        const v1 = parseInt(parts[0], 10);
        const v2 = parseInt(parts[1], 10);
        if (isNaN(v1) && isNaN(v2)) return null;
        const min = !isNaN(v1) && !isNaN(v2) ? Math.min(v1, v2) : !isNaN(v1) ? v1 : 0;
        const max = !isNaN(v1) && !isNaN(v2) ? Math.max(v1, v2) : !isNaN(v2) ? v2 : Infinity;
        return {
          min,
          max
        };
      }
      return null;
    }

    /**
     * 核心逻辑修改：ZHActionTypeNames 现在通过函数动态生成
     * 以支持根据 globals.isZHInGameSetting 实时切换
     */
    const getActionTypeDisplayName = type => {
      const names = {
        multi_step: t("多步生产", "Multi-Step"),
        milking: t("挤奶", "Milking"),
        foraging: t("采摘", "Foraging"),
        woodcutting: t("伐木", "Woodcutting"),
        cheesesmithing: t("奶酪锻造", "Cheesesmithing"),
        crafting: t("制作", "Crafting"),
        tailoring: t("缝纫", "Tailoring"),
        cooking: t("烹饪", "Cooking"),
        brewing: t("冲泡", "Brewing"),
        alchemy: t("炼金", "Alchemy"),
        alchemy_coinify: t("点金", "Coinify"),
        alchemy_decompose: t("分解", "Decompose"),
        alchemy_transmute: t("转化", "Transmute")
      };
      return names[type] || type;
    };

    // 为了向下兼容原有代码中的 ZHActionTypeNames[type] 调用
    const ZHActionTypeNames = new Proxy({}, {
      get: (target, prop) => getActionTypeDisplayName(prop)
    });
    const OneSecond = 1000;
    const OneMinute = 60 * OneSecond;
    const OneHour = 60 * OneMinute;
    const TimeSpan = {
      TEN_SECONDS: 10 * OneSecond,
      FIVE_MINUTES: 5 * OneMinute,
      HALF_HOURS: 30 * OneMinute,
      ONE_HOURS: OneHour,
      FOUR_HOURS: 4 * OneHour
    };

    /**
     * 官方市场价格档位阶梯定义
     */
    const PRICES = (() => {
      const MAX_PRICE = 1e12;
      const BIN_GAP_UNIT_TIERS = [[12, 4], [15, 5], [18, 6], [24, 8], [30, 10], [36, 12], [48, 16], [60, 20], [75, 25], [90, 30]];
      const tightBinGapUnit = d => {
        for (const [t, a] of BIN_GAP_UNIT_TIERS) if (d < t) return a;
        return 40;
      };
      const binGap = (price, enhanced = false) => {
        const s = String(price),
          len = s.length;
        if (len <= 2) return 1;
        if (len === 3) {
          const first = s[0];
          if (enhanced) return first === "1" ? 2 : first <= "3" ? 5 : first <= "7" ? 10 : 20;
          return first <= "3" ? 1 : first <= "7" ? 2 : 4;
        }
        const gap = tightBinGapUnit(parseInt(s.slice(0, 2), 10)) * Math.pow(10, len - 4);
        return enhanced ? 5 * gap : gap;
      };
      const pushRange = (arr, start, end, gap) => {
        for (let p = Math.ceil(start / gap) * gap; p <= end; p += gap) arr.push(p);
      };
      const build = enhanced => {
        const prices = [];
        pushRange(prices, 2, 99, 1);
        const len3 = enhanced ? [[100, 199, 2], [200, 399, 5], [400, 799, 10], [800, 999, 20]] : [[100, 399, 1], [400, 799, 2], [800, 999, 4]];
        for (const [s, e, g] of len3) pushRange(prices, s, e, g);
        for (let len = 4; len <= 13; len++) {
          const unit = Math.pow(10, len - 4);
          const band = Math.pow(10, len - 2);
          for (let d = 10; d <= 99; d++) {
            const start = d * band;
            if (start > MAX_PRICE) break;
            const end = Math.min((d + 1) * band - 1, MAX_PRICE);
            pushRange(prices, start, end, tightBinGapUnit(d) * unit * (enhanced ? 5 : 1));
          }
        }
        return prices;
      };
      let _normalPrices = null;
      let _enhancedPrices = null;
      return {
        get false() {
          if (!_normalPrices) _normalPrices = build(false);
          return _normalPrices;
        },
        get true() {
          if (!_enhancedPrices) _enhancedPrices = build(true);
          return _enhancedPrices;
        },
        binGap
      };
    })();

    /**
     * 根据官方价格阶梯获取下一个有效档位价格
     * @param {number|string} price 当前价格
     * @param {boolean} increment true 为递增，false 为递减
     * @param {boolean} enhanced 是否为强化物品
     * @returns {number} 目标价格
     */
    const getNextPrice = (price, increment = true, enhanced = false) => {
      const list = PRICES[Boolean(enhanced)];
      let current = Math.floor(Number(price));
      if (isNaN(current) || current < 0) current = 0;
      const minVal = list[0];
      const maxVal = list[list.length - 1];
      if (current <= 0) {
        return increment ? minVal : 0;
      }
      if (current > maxVal) {
        return maxVal;
      }
      if (current === maxVal) {
        return increment ? maxVal : list[list.length - 2];
      }
      let low = 0;
      let high = list.length - 1;
      while (low <= high) {
        const mid = low + high >> 1;
        const midVal = list[mid];
        if (midVal === current) {
          if (increment) {
            return mid + 1 < list.length ? list[mid + 1] : list[mid];
          } else {
            return mid > 0 ? list[mid - 1] : 0;
          }
        } else if (midVal < current) {
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }
      return increment ? list[low] : high >= 0 ? list[high] : 0;
    };

    const officialConfig = {
      cacheKey: "officialMarketDataCache",
      targetUrls: ["https://www.milkywayidle.com/game_data/marketplace.json", "https://www.milkywayidlecn.com/game_data/marketplace.json", "https://q7.nainai.eu.org/game_data/marketplace.json"],
      dataTransfer: data => {
        if (data.marketData && !data.market) {
          data.market = data.marketData;
          delete data.marketData;
        }
        if (data.timestamp && !data.time) {
          data.time = data.timestamp;
          delete data.timestamp;
        }
      },
      dataRefreshInterval: TimeSpan.ONE_HOURS
    };
    const officialValuesConfig = {
      cacheKey: "officialMarketValuesCache",
      targetUrls: ["https://www.milkywayidle.com/game_data/market_values.json", "https://www.milkywayidlecn.com/game_data/market_values.json", "https://q7.nainai.eu.org/game_data/market_values.json"],
      dataTransfer: data => {
        if (data.marketValuesVersion && !data.time) {
          data.time = Math.floor(data.marketValuesVersion / 1000);
        }
      },
      dataValidator: data => !!(data?.marketItemValues || data?.market),
      dataRefreshInterval: TimeSpan.ONE_HOURS
    };
    function parseOfficialMarketValues(data) {
      if (!data?.marketItemValues) return null;
      const valuesByHrid = {};
      const valuesByName = {};
      const itemDetailMap = globals.initClientData_itemDetailMap || {};
      for (const [key, val] of Object.entries(data.marketItemValues)) {
        const cleanKey = key.replace(/^\/items\//, '');
        const price = Array.isArray(val) ? val[0] || 0 : typeof val === 'number' ? val : 0;
        if (price <= 0) continue;
        valuesByHrid[cleanKey] = price;
        valuesByHrid[`/items/${cleanKey}`] = price;
        const hrid = `/items/${cleanKey}`;
        const item = itemDetailMap[hrid];
        if (item?.name) {
          valuesByName[item.name] = price;
        }
      }
      return {
        version: data.marketValuesVersion,
        raw: data,
        time: data.time || Math.floor((data.marketValuesVersion || 0) / 1000),
        valuesByHrid,
        valuesByName
      };
    }
    class MWIApiMarketJson {
      constructor(config) {
        this.dataRefreshInterval = config.dataRefreshInterval || TimeSpan.ONE_HOURS;
        this.cacheMaxAge = TimeSpan.FIVE_MINUTES;
        this.retryInterval = TimeSpan.TEN_SECONDS;
        this.refreshTimer = null;
        this.data = null;
        this.cacheKey = config.cacheKey;
        this.targetUrls = config.targetUrls;
        this.dataTransfer = config.dataTransfer;
        this.dataValidator = config.dataValidator || (data => !!data?.market);
        this.fetchMarketJson();
        return new Proxy(this, {
          get(target, prop) {
            if (target.data) return target.data[prop];
            return null;
          },
          set(target, prop, value) {
            // Cant be set outside
            return true;
          }
        });
      }
      clearRefreshTimer() {
        if (this.refreshTimer) {
          clearTimeout(this.refreshTimer);
          this.refreshTimer = null;
        }
      }
      schedualNextRefresh({
        data,
        timestamp
      }) {
        if (data) {
          this.data = data;
          dispatchEvent(new CustomEvent(this.cacheKey, {
            detail: data
          }));
          globals.hasMarketItemUpdate = true; // 主动刷新数据
        }
        const now = Date.now();
        const cacheAge = now - timestamp;
        const dataAge = data?.time ? now - new Date(data.time * 1000).getTime() : this.dataRefreshInterval;
        const nextRefreshTime = data ? Math.max(this.dataRefreshInterval - dataAge, this.cacheMaxAge - cacheAge, this.retryInterval) : this.retryInterval;
        this.clearRefreshTimer();
        this.refreshTimer = setTimeout(async () => {
          this.clearRefreshTimer();
          await this.fetchMarketJson();
        }, nextRefreshTime);
      }
      fetchMarketJson() {
        // 检查缓存
        const cachedData = localStorage.getItem(this.cacheKey);
        if (cachedData) {
          try {
            const {
              data,
              timestamp
            } = JSON.parse(cachedData);
            const now = Date.now();
            const cacheAge = now - timestamp;
            const dataAge = data?.time ? now - new Date(data.time * 1000).getTime() : this.dataRefreshInterval;

            // 如果数据未过期（1小时内）或 缓存足够新（5分钟内）
            if (dataAge < this.dataRefreshInterval || cacheAge < this.cacheMaxAge) {
              this.schedualNextRefresh({
                data,
                timestamp
              });
              return data;
            }
          } catch (e) {
            console.error('Failed to parse cache:', e);
          }
        }
        return new Promise(resolve => {
          const urls = this.targetUrls;
          let currentIndex = 0;
          const tryNextUrl = () => {
            if (currentIndex >= urls.length) {
              // 所有URL尝试失败，返回缓存或null
              if (cachedData) {
                try {
                  const {
                    data
                  } = JSON.parse(cachedData);
                  resolve(data);
                } catch (e) {
                  resolve(null);
                }
              } else {
                resolve(null);
              }
              return;
            }
            try {
              GM_xmlhttpRequest({
                method: "GET",
                url: urls[currentIndex],
                onload: response => {
                  try {
                    let data = JSON.parse(response.responseText);
                    if (this.dataTransfer) this.dataTransfer(data);
                    if (!this.dataValidator(data)) {
                      throw new Error('Invalid market data structure');
                    }

                    // 更新缓存
                    localStorage.setItem(this.cacheKey, JSON.stringify({
                      data,
                      timestamp: Date.now()
                    }));
                    resolve(data);
                  } catch (e) {
                    console.error('Failed to parse market data:', e);
                    currentIndex++;
                    tryNextUrl();
                  }
                },
                onerror: function (error) {
                  console.error(`Failed to fetch market data from ${urls[currentIndex]}:`, error);
                  currentIndex++;
                  tryNextUrl();
                }
              });
            } catch (error) {
              console.error('Request setup failed:', error);
              currentIndex++;
              tryNextUrl();
            }
          };
          tryNextUrl();
        }).then(data => {
          this.schedualNextRefresh({
            data,
            timestamp: Date.now()
          });
          return data;
        });
      }
    }
    class MooketMarketRealtime {
      constructor(updateCallback) {
        this.mwi = getMwiObj();
        this.updateCallback = updateCallback;
        addEventListener('MWICoreItemPriceUpdated', e => {
          const price = this.parseRealtimePrice(e.detail);
          if (price) {
            this.updateCallback(price);
          }
        });
      }
      parseRealtimePrice({
        priceObj,
        itemHridLevel
      } = {}) {
        if (!itemHridLevel || !priceObj) return;
        const [itemHrid, level] = itemHridLevel.split(":");
        if (level !== "0") return;
        const item = globals.initClientData_itemDetailMap?.[itemHrid];
        if (!item) return;
        return {
          name: item.name,
          ask: priceObj.ask,
          bid: priceObj.bid,
          time: priceObj.time
        };
      }
    }
    const DataSourceKey = {
      Official: "Official",
      OfficialValue: "OfficialValue",
      Mooket: "Mooket",
      User: "User",
      Init: "Init",
      Custom: "Custom"
    };

    // MedianMarketCache - 管理历史市场数据快照
    class MedianMarketCache {
      constructor() {
        this.cacheKey = "mwiProfit2MedianMarketSnapshotCache";
        this.data = null;
        this.loadFromCache();
        return new Proxy(this, {
          get(target, prop) {
            // 优先返回目标对象自身的方法和属性
            if (prop in target && typeof target[prop] === 'function') {
              return target[prop].bind(target);
            }
            if (prop === 'market') {
              return target.data || {};
            }
            if (target.data && prop in target.data) {
              return target.data[prop];
            }
            return target[prop];
          },
          set(target, prop, value) {
            // 不允许外部直接设置
            return true;
          }
        });
      }
      loadFromCache() {
        try {
          const cached = localStorage.getItem(this.cacheKey);
          if (cached) {
            this.data = JSON.parse(cached);
            console.log('[MedianMarketCache] 从缓存加载历史数据');
          }
        } catch (e) {
          console.error('[MedianMarketCache] 加载缓存失败:', e);
        }
      }
      update(currentMarketData) {
        try {
          // 深拷贝当前市场数据作为新的历史快照
          this.data = JSON.parse(JSON.stringify(currentMarketData));
          // 持久化到 localStorage
          localStorage.setItem(this.cacheKey, JSON.stringify(this.data));
          console.log('[MedianMarketCache] 更新历史数据快照');
        } catch (e) {
          console.error('[MedianMarketCache] 更新快照失败:', e);
        }
      }
      setDefault(defaultMarketData) {
        // 仅在首次初始化且没有缓存数据时使用
        if (!this.data && defaultMarketData) {
          this.data = JSON.parse(JSON.stringify(defaultMarketData));
          localStorage.setItem(this.cacheKey, JSON.stringify(this.data));
          console.log('[MedianMarketCache] 设置默认历史数据');
        }
      }
    }
    class UnifyMarketData {
      constructor(itemDetailMap) {
        this._market = {};
        this._cachedCustomMarket = null;
        this._cachedCustomPricesRef = null;
        this._isMarketDirty = true;
        this._isStatDirty = true;
        this._dumpTimer = null;
        this._hasPendingDump = false;
        this.name2Hrid = {};
        this.statMap = {
          src: {},
          oldestItem: {},
          newestItem: {}
        };
        this.time = Date.now() / 1000;
        this.initMarketData(itemDetailMap);
        if (typeof addEventListener === 'function') {
          addEventListener('beforeunload', () => {
            if (this._hasPendingDump) {
              this.dumpToCache();
            }
          });
        }
        addEventListener(officialValuesConfig.cacheKey, e => this.updateDataFromOfficialValues(e.detail));
        this.officialValuesJson = new MWIApiMarketJson(officialValuesConfig);
        if (globals.profitSettings.dataSourceKeys.includes(DataSourceKey.Official)) {
          addEventListener(officialConfig.cacheKey, e => this.updateDataFromOfficialStyle(e.detail, DataSourceKey.Official));
          this.officialMarketJson = new MWIApiMarketJson(officialConfig);
        }
        if (globals.profitSettings.dataSourceKeys.includes(DataSourceKey.Mooket)) {
          this.mooketRealtime = new MooketMarketRealtime(item => this.updateRealtimePrice(item));
        }
      }
      get market() {
        const customPrices = globals.profitSettings?.customPrices || {};
        const customPriceEntries = Object.entries(customPrices);
        if (customPriceEntries.length === 0) {
          this._cachedCustomMarket = null;
          this._cachedCustomPricesRef = null;
          return this._market;
        }
        if (this._cachedCustomMarket && !this._isMarketDirty && this._cachedCustomPricesRef === customPrices) {
          return this._cachedCustomMarket;
        }
        const result = {
          ...this._market
        };
        const nowSec = Date.now() / 1000;
        for (const [name, price] of customPriceEntries) {
          if (price && typeof price === 'object') {
            const baseItem = this._market[name] || {};
            result[name] = {
              ...baseItem,
              ask: typeof price.ask === 'number' ? price.ask : baseItem.ask || 0,
              bid: typeof price.bid === 'number' ? price.bid : baseItem.bid || 0,
              src: DataSourceKey.Custom,
              time: nowSec
            };
          }
        }
        this._cachedCustomMarket = result;
        this._cachedCustomPricesRef = customPrices;
        this._isMarketDirty = false;
        return result;
      }
      invalidateCustomPrices() {
        this._cachedCustomMarket = null;
        this._cachedCustomPricesRef = null;
        this._isMarketDirty = true;
      }
      initMarketData(itemDetailMap) {
        for (const [hrid, item] of Object.entries(itemDetailMap)) {
          if (item?.isTradable) {
            const officialVal = getOfficialItemValue(hrid) ?? getOfficialItemValue(item.name);
            const hasOfficialVal = officialVal !== null && officialVal !== undefined && officialVal > 0;
            this._market[item.name] = {
              ask: hasOfficialVal ? officialVal : item.sellPrice || 0,
              bid: hasOfficialVal ? officialVal : item.sellPrice || 0,
              time: 0,
              src: hasOfficialVal ? DataSourceKey.OfficialValue : DataSourceKey.Init
            };
            this.name2Hrid[item.name] = hrid;
          }
        }
        this.mergeFromCache();
        this.postUpdate();
      }
      updateDataFromOfficialValues(valuesData) {
        if (!valuesData) return;
        globals.officialMarketValues = parseOfficialMarketValues(valuesData);
        for (const [name, item] of Object.entries(this._market)) {
          const hrid = this.name2Hrid[name];
          const officialVal = getOfficialItemValue(hrid) ?? getOfficialItemValue(name);
          if (!officialVal || officialVal <= 0) continue;
          const baseItem = globals.initClientData_itemDetailMap[hrid];
          const sellPrice = baseItem?.sellPrice || 0;
          if (item.src === DataSourceKey.Init || item.src === DataSourceKey.OfficialValue || item.ask <= 0 || item.bid <= 0 || item.ask === sellPrice || item.bid === sellPrice) {
            item.ask = officialVal;
            item.bid = officialVal;
            item.src = DataSourceKey.OfficialValue;
          }
        }
        this.postUpdate();
      }
      updateDataFromOfficialStyle(marketJson, src) {
        if (!marketJson?.market) return;
        // 在更新新数据前，先保存当前数据作为历史快照
        if (globals.medianMarketJson?.update) {
          globals.medianMarketJson.update(this._market);
        }
        const time = marketJson.time;
        for (const [name, item] of Object.entries(this._market)) {
          const hrid = this.name2Hrid[name];
          const newPrice = marketJson?.market?.[hrid];
          const level0 = newPrice ? newPrice["0"] : null;
          // Keep the upstream timestamp policy for its global cache, but let
          // the newly received API quote replace our private visit snapshot.
          rememberApiProfitBook(hrid, level0?.a, level0?.b);
          if (item.time > time) continue;
          const officialVal = getOfficialItemValue(hrid) ?? getOfficialItemValue(name);
          const defaultFallback = globals.initClientData_itemDetailMap[hrid]?.sellPrice || 0;
          const officialFallback = officialVal !== null && officialVal !== undefined && officialVal > 0 ? officialVal : null;

          // 如果该物品在市场数据中完全没有 +0 档位的挂单（例如只有高强化档位挂单，或未在市场上架）
          if (!level0) {
            const fallbackPrice = officialFallback ?? defaultFallback;
            Object.assign(item, {
              ask: fallbackPrice,
              bid: fallbackPrice,
              src: officialFallback ? DataSourceKey.OfficialValue : DataSourceKey.Init,
              time
            });
            continue;
          }
          let ask = level0.a;
          let bid = level0.b;

          // 买卖单均无挂单（如 a: -1, b: -1）
          if (ask <= 0 && bid <= 0) {
            ask = bid = officialFallback ?? defaultFallback;
          } else if (ask <= 0) {
            ask = officialFallback ?? bid;
          } else if (bid <= 0) {
            bid = officialFallback ?? ask;
          }
          const hasActiveOrder = level0.a > 0 || level0.b > 0;
          Object.assign(item, {
            ask,
            bid,
            src: hasActiveOrder ? src : officialFallback ? DataSourceKey.OfficialValue : DataSourceKey.Init,
            time
          });
        }
        this.postUpdate();
      }
      updateRealtimePrice(item) {
        const targetItem = this._market[item.name];
        if (targetItem) rememberApiProfitBook(this.name2Hrid[item.name], item.ask, item.bid, true);
        if (targetItem?.time < item?.time) {
          Object.assign(targetItem, {
            ask: item.ask,
            bid: item.bid,
            src: DataSourceKey.Mooket,
            time: item.time
          });
          this.postUpdate();
        }
      }
      updateDataFromMarket(marketItemOrderBooks) {
        const itemHrid = marketItemOrderBooks?.itemHrid;
        if (itemHrid) {
          const item = globals.initClientData_itemDetailMap?.[itemHrid];
          if (!item) return;
          const targetItem = this._market[item.name];
          if (!targetItem) return;
          const orderBook = marketItemOrderBooks?.orderBooks?.[0];
          const officialVal = getOfficialItemValue(itemHrid) ?? getOfficialItemValue(item.name);
          const fallback = officialVal !== null && officialVal !== undefined && officialVal > 0 ? officialVal : item.sellPrice || 0;
          const ask = orderBook?.asks?.length > 0 ? orderBook.asks[0].price : fallback;
          const bid = orderBook?.bids?.length > 0 ? orderBook.bids[0].price : fallback;
          Object.assign(targetItem, {
            ask,
            bid,
            src: orderBook?.asks?.length > 0 || orderBook?.bids?.length > 0 ? DataSourceKey.User : officialVal > 0 ? DataSourceKey.OfficialValue : DataSourceKey.Init,
            time: Date.now() / 1000
          });
          this.postUpdate();
        }
      }
      _recomputeStats() {
        const newStas = {};
        let oldestItem = {
          name: "",
          time: Date.now() / 1000
        };
        let newestItem = {
          name: "",
          time: 0
        };
        let total = 0;
        for (const [name, item] of Object.entries(this._market)) {
          if (!newStas[item.src]) newStas[item.src] = 0;
          newStas[item.src]++;
          if (item.time < oldestItem.time) oldestItem = {
            name,
            time: item.time
          };
          if (item.time > newestItem.time) newestItem = {
            name,
            time: item.time
          };
          ++total;
        }
        this.time = oldestItem.time;
        Object.assign(this.statMap, {
          src: {
            ...newStas,
            total
          },
          oldestItem,
          newestItem
        });
        this._isStatDirty = false;
      }
      postUpdate() {
        this._isMarketDirty = true;
        this._cachedCustomMarket = null;
        this._isStatDirty = true;
        this.scheduleDumpToCache();
        globals.hasMarketItemUpdate = true;
      }
      mergeFromCache() {
        const cacheMarket = JSON.parse(GM_getValue('UnifyMarketData', '{}'));
        for (const [name, item] of Object.entries(this._market)) if (cacheMarket[name]) {
          const {
            ask,
            bid,
            src,
            time
          } = cacheMarket[name];
          if (DataSourceKey[src]) {
            const hrid = this.name2Hrid[name];
            const officialVal = getOfficialItemValue(hrid) ?? getOfficialItemValue(name);
            if (src === DataSourceKey.Init && officialVal && officialVal > 0) {
              item.ask = officialVal;
              item.bid = officialVal;
              item.src = DataSourceKey.OfficialValue;
              item.time = time;
            } else {
              Object.assign(item, {
                ask,
                bid,
                src,
                time
              });
            }
          }
        }
      }
      scheduleDumpToCache() {
        this._hasPendingDump = true;
        if (this._dumpTimer) return;
        this._dumpTimer = setTimeout(() => {
          this._dumpTimer = null;
          if (this._hasPendingDump) {
            this.dumpToCache();
          }
        }, 3000);
      }
      dumpToCache() {
        this._hasPendingDump = false;
        if (this._dumpTimer) {
          clearTimeout(this._dumpTimer);
          this._dumpTimer = null;
        }
        try {
          GM_setValue('UnifyMarketData', JSON.stringify(this._market));
        } catch (e) {
          console.error('[UnifyMarketData] 写入缓存失败:', e);
        }
      }

      // --- 国际化修改内容 ---
      stat() {
        if (this._isStatDirty) {
          this._recomputeStats();
        }
        const dataSrcArr = [];
        for (const [k, val] of Object.entries(DataSourceKey)) {
          if (this.statMap.src[val]) {
            dataSrcArr.push(`${val} (${formatNumber(this.statMap.src[val] * 100 / this.statMap.src.total)}%)`);
          }
        }
        const oldestName = globals.isZHInGameSetting ? globals.en2ZhMap[this.statMap.oldestItem.name] || this.statMap.oldestItem.name : this.statMap.oldestItem.name;
        const oldestStr = `${oldestName}(${getDuration(new Date(this.statMap.oldestItem.time * 1000))})`;

        // 使用 t 函数处理静态标签
        return `${t('最旧', 'Oldest')}：${oldestStr} ${t('数据来源', 'Data Source')}：[${dataSrcArr.join(',')}]`;
      }
    }
    async function preFetchData() {
      // 提前尝试从缓存加载官方定价数据
      try {
        const cachedValues = localStorage.getItem(officialValuesConfig.cacheKey);
        if (cachedValues) {
          const {
            data
          } = JSON.parse(cachedValues);
          if (data?.marketItemValues) {
            globals.officialMarketValues = parseOfficialMarketValues(data);
          }
        }
      } catch (e) {
        console.error('[preFetchData] 加载官方定价缓存失败:', e);
      }

      // 初始化历史数据缓存
      globals.medianMarketJson = new MedianMarketCache();

      // 初始化统一市场数据
      globals.freshnessMarketJson = new UnifyMarketData(globals.initClientData_itemDetailMap);

      // 如果是第一次运行（没有历史缓存），使用初始市场数据作为默认值
      if (globals.medianMarketJson?.setDefault) {
        globals.medianMarketJson.setDefault(globals.freshnessMarketJson.market);
      }
    }

    // 测试服符石特殊词条生效动作白名单：确保特殊词条严格只生效于指定动作类型
    const SPECIAL_MODIFIER_ACTION_TYPES = {
      abundance: new Set(['/action_types/milking', '/action_types/foraging', '/action_types/woodcutting']),
      prosperity: new Set(['/action_types/cheesesmithing', '/action_types/crafting', '/action_types/tailoring']),
      invigoration: new Set(['/action_types/cooking', '/action_types/brewing']),
      conservation: new Set(['/action_types/alchemy', '/action_types/enhancing']),
      epiphany: new Set(['/action_types/milking', '/action_types/foraging', '/action_types/woodcutting', '/action_types/cheesesmithing', '/action_types/crafting', '/action_types/tailoring', '/action_types/cooking', '/action_types/brewing', '/action_types/alchemy', '/action_types/enhancing'])
    };
    function isSpecialModifierActiveForAction(modifierKey, actionTypeHrid) {
      const allowed = SPECIAL_MODIFIER_ACTION_TYPES[modifierKey];
      if (!allowed || !actionTypeHrid) return false;
      const clean = actionTypeHrid.replace('/action_types/', '').replace('/actions/', '').split('/')[0];
      return allowed.has(`/action_types/${clean}`);
    }
    class Buff {
      constructor() {
        this.artisan = 0; // "Reduces required materials during production"
        this.action_speed = 0; // "Decreases time cost for the action"
        this.alchemy_success = 0; // "Multiplicative bonus to success rate while alchemizing"
        this.blessed = 0; // "Chance to gain +2 instead of +1 on enhancing success"
        this.combat_drop_quantity = 0; // "Increases quantity of combat loot",
        this.efficiency = 0; // "Chance of repeating the action instantly"
        this.essence_find = 0; // "Increases drop rate of essences"
        this.enhancing_success = 0; // "Multiplicative bonus to success rate while enhancing",
        this.gathering = 0; // "Increases gathering quantity"
        this.wisdom = 0; // "Increases experience gained"
        this.action_experience = 0; // "Multiplicative bonus to experience gained from the action" (行动经验，与智慧乘算)
        this.processing = 0; // "Chance to instantly convert gathered resource into processed material"
        this.rare_find = 0; // "Increases rare item drop rate"
        // 测试服符石词条新增 Buff
        this.abundance = 0; // 丰饶: 采集资源三倍几率 (仅挤奶/采摘/伐木)
        this.prosperity = 0; // 招财: 额外获得产物商人价格等值金币几率 (仅奶酪锻造/制作/缝纫)
        this.invigoration = 0; // 振奋: 生效饮料效果翻倍几率 (仅烹饪/冲泡)
        this.conservation = 0; // 节用: 保留本应消耗的催化剂/保护物几率 (仅炼金/强化)
        this.epiphany = 0; // 顿悟: 生活行动双倍经验几率 (全部生活行动)
        this.task_action_speed = 0; // 任务行动速度
      }
      static fromBuffs(buffs) {
        const buff = new Buff();
        if (!buffs) return buff;
        for (const buffItem of buffs) {
          if (!buffItem) continue;
          const {
            typeHrid
          } = buffItem;
          if (!typeHrid) continue;
          const boostVal = (buffItem.flatBoost || 0) + (buffItem.ratioBoost || 0);
          switch (typeHrid) {
            case "/buff_types/artisan":
              buff.artisan += boostVal * 100;
              break;
            case "/buff_types/action_level":
              buff.efficiency -= boostVal;
              break;
            case "/buff_types/action_speed":
              buff.action_speed += boostVal * 100;
              break;
            case "/buff_types/task_action_speed":
              buff.task_action_speed += boostVal * 100;
              break;
            case "/buff_types/alchemy_success":
              buff.alchemy_success += boostVal * 100;
              break;
            case "/buff_types/blessed":
              buff.blessed += boostVal * 100;
              break;
            case "/buff_types/combat_drop_quantity":
              buff.combat_drop_quantity += boostVal * 100;
              break;
            case "/buff_types/essence_find":
              buff.essence_find += boostVal * 100;
              break;
            case "/buff_types/efficiency":
              buff.efficiency += boostVal * 100;
              break;
            case "/buff_types/enhancing_success":
              buff.enhancing_success += boostVal * 100;
              break;
            case "/buff_types/gathering":
            case "/buff_types/gourmet":
              buff.gathering += boostVal * 100;
              break;
            case "/buff_types/wisdom":
            case "/buff_types/skilling_experience":
              buff.wisdom += boostVal * 100;
              break;
            case "/buff_types/action_experience":
              buff.action_experience += boostVal * 100;
              break;
            case "/buff_types/processing":
              buff.processing += boostVal * 100;
              break;
            case "/buff_types/rare_find":
              buff.rare_find += boostVal * 100;
              break;
            case "/buff_types/abundance":
              buff.abundance = Math.max(buff.abundance, boostVal * 100);
              break;
            case "/buff_types/prosperity":
              buff.prosperity = Math.max(buff.prosperity, boostVal * 100);
              break;
            case "/buff_types/invigoration":
              buff.invigoration = Math.max(buff.invigoration, boostVal * 100);
              break;
            case "/buff_types/conservation":
              buff.conservation = Math.max(buff.conservation, boostVal * 100);
              break;
            case "/buff_types/epiphany":
              buff.epiphany = Math.max(buff.epiphany, boostVal * 100);
              break;
            case "/buff_types/success_rate":
            case "/buff_types/labyrinth_double_progress":
            case "/buff_types/combat_experience":
            case "/buff_types/combat_drop_rate":
            case "/buff_types/expose":
              break;
            default:
              if (typeHrid.endsWith("_level")) buff.efficiency += boostVal;else console.error(`unhandled buff type - ${typeHrid}`);
              break;
          }
        }
        for (const key in buff) {
          if (typeof buff[key] === 'number') {
            buff[key] = Math.round((buff[key] + Number.EPSILON) * 10000) / 10000;
          }
        }
        return buff;
      }
    }
    class BuffsProvider {
      constructor() {
        // 缓存所有buff数据
        this.buffCache = {
          community: new Map(),
          tea: new Map(),
          equipment: new Map(),
          house: new Map(),
          achievement: new Map(),
          // 新增：成就缓存
          personal: new Map(),
          // 新增：个人 Buff 缓存
          mooPass: new Map(),
          // 新增：Moo Pass 缓存
          guild: new Map() // 新增：公会 Buff 缓存
        };

        // 订阅全局数据变化
        globals.subscribe((key, value) => {
          if (key === 'initCharacterData_communityActionTypeBuffsMap') this.updateBuffCache('community', value);else if (key === 'initCharacterData_consumableActionTypeBuffsMap') this.updateBuffCache('tea', value);else if (key === 'initCharacterData_equipmentActionTypeBuffsMap') this.updateBuffCache('equipment', value);else if (key === 'initCharacterData_houseActionTypeBuffsMap') this.updateBuffCache('house', value);else if (key === 'initCharacterData_achievementActionTypeBuffsMap') this.updateBuffCache('achievement', value); // 新增订阅
          else if (key === 'initCharacterData_personalActionTypeBuffsMap') this.updateBuffCache('personal', value); // 新增订阅
          else if (key === 'initCharacterData_mooPassActionTypeBuffsMap') this.updateBuffCache('mooPass', value); // 新增订阅
          else if (key === 'initCharacterData_guildActionTypeBuffsMap') this.updateBuffCache('guild', value); // 新增订阅
        });
        this.updateBuffCache('community', globals.initCharacterData_communityActionTypeBuffsMap);
        this.updateBuffCache('tea', globals.initCharacterData_consumableActionTypeBuffsMap);
        this.updateBuffCache('equipment', globals.initCharacterData_equipmentActionTypeBuffsMap);
        this.updateBuffCache('house', globals.initCharacterData_houseActionTypeBuffsMap);
        this.updateBuffCache('achievement', globals.initCharacterData_achievementActionTypeBuffsMap); // 新增初始调用
        this.updateBuffCache('personal', globals.initCharacterData_personalActionTypeBuffsMap); // 新增初始调用
        this.updateBuffCache('mooPass', globals.initCharacterData_mooPassActionTypeBuffsMap); // 新增初始调用
        this.updateBuffCache('guild', globals.initCharacterData_guildActionTypeBuffsMap); // 新增初始调用
      }
      updateBuffCache(type, data) {
        this.clearCache(type);
        if (!data) return;
        let entries = [];
        if (data instanceof Map) {
          entries = [...data.entries()];
        } else if (typeof data === 'object') {
          entries = Object.entries(data);
        }
        for (const [actionType, buffs] of entries) {
          const buffObj = Buff.fromBuffs(buffs);
          this.buffCache[type].set(actionType, buffObj);
          const cleanKey = actionType.replace('/action_types/', '').replace('/actions/', '').split('/')[0];
          this.buffCache[type].set(cleanKey, buffObj);
          this.buffCache[type].set(`/action_types/${cleanKey}`, buffObj);
          this.buffCache[type].set(`/actions/${cleanKey}`, buffObj);
        }
      }
      clearCache(type) {
        if (this.buffCache[type]) {
          this.buffCache[type].clear();
        }
      }
      _getBuffFromCache(type, actionTypeHrid) {
        if (!actionTypeHrid) return new Buff();
        const cleanKey = actionTypeHrid.replace('/action_types/', '').replace('/actions/', '').split('/')[0];
        return this.buffCache[type]?.get(actionTypeHrid) || this.buffCache[type]?.get(`/action_types/${cleanKey}`) || this.buffCache[type]?.get(`/actions/${cleanKey}`) || this.buffCache[type]?.get(cleanKey) || new Buff();
      }
      getCommunityBuff(actionTypeHrid) {
        return this._getBuffFromCache('community', actionTypeHrid);
      }
      getTeaBuffs(actionTypeHrid) {
        return this._getBuffFromCache('tea', actionTypeHrid);
      }
      getHouseBuff(actionTypeHrid) {
        return this._getBuffFromCache('house', actionTypeHrid);
      }
      getEquipmentBuff(actionTypeHrid) {
        return this._getBuffFromCache('equipment', actionTypeHrid);
      }
      getAchievementBuff(actionTypeHrid) {
        return this._getBuffFromCache('achievement', actionTypeHrid);
      }
      getPersonalBuff(actionTypeHrid) {
        return this._getBuffFromCache('personal', actionTypeHrid);
      }
      getMooPassBuff(actionTypeHrid) {
        return this._getBuffFromCache('mooPass', actionTypeHrid);
      }
      getGuildBuff(actionTypeHrid) {
        return this._getBuffFromCache('guild', actionTypeHrid);
      }
      getCharacterTalismanMap() {
        const gMap = globals.initCharacterData_characterTalismanMap;
        if (gMap instanceof Map && gMap.size > 0) return gMap;
        try {
          const mwiObj = typeof getMwiObj === 'function' ? getMwiObj() : window.getMwiObj?.();
          const memMap = mwiObj?.game?.state?.characterTalismanMap;
          if (memMap instanceof Map && memMap.size > 0) return memMap;
        } catch (e) {}
        return gMap instanceof Map ? gMap : new Map();
      }
      getEnhanceBonusMultiplier(level) {
        const lvl = level || 0;
        if (globals.enhancementLevelTotalBonusMultiplierTable && globals.enhancementLevelTotalBonusMultiplierTable[lvl] !== undefined) {
          return globals.enhancementLevelTotalBonusMultiplierTable[lvl];
        }
        if (globals.itemEnhanceLevelToBuffBonusMap && globals.itemEnhanceLevelToBuffBonusMap[lvl] !== undefined) {
          return globals.itemEnhanceLevelToBuffBonusMap[lvl] / 2;
        }
        return lvl;
      }

      /**
       * 获取当前角色已穿戴腰带的符石槽位数与符石威力
       */
      getCurrentTalismanSlotAndPower() {
        let talismanSlots = globals.initCharacterData_talismanSlots || 0;
        let talismanPower = globals.initCharacterData_talismanPower || 0;
        if (!talismanSlots) {
          try {
            const mwiObj = typeof getMwiObj === 'function' ? getMwiObj() : window.getMwiObj?.();
            const cs = mwiObj?.game?.state?.combatUnit?.combatDetails?.combatStats;
            if (cs) {
              talismanSlots = cs.talismanSlots || 0;
              talismanPower = cs.talismanPower || 0;
            }
          } catch (e) {}
        }

        // 若 combatUnit 尚未下发，兜底从当前已装备在腰带槽位的物品读取
        if (!talismanSlots && Array.isArray(globals.initCharacterData_characterItems)) {
          const beltItem = globals.initCharacterData_characterItems.find(it => it && it.itemLocationHrid === '/item_locations/belt' && (it.count === undefined || it.count > 0));
          if (beltItem?.itemHrid) {
            const detail = globals.initClientData_itemDetailMap?.[beltItem.itemHrid]?.equipmentDetail;
            if (detail) {
              const lvl = beltItem.enhancementLevel || 0;
              const enhMult = this.getEnhanceBonusMultiplier(lvl);
              talismanSlots = (detail.combatStats?.talismanSlots || 0) + (detail.noncombatStats?.talismanSlots || 0);
              talismanPower = (detail.combatStats?.talismanPower || 0) + (detail.combatEnhancementBonuses?.talismanPower || 0) * enhMult + (detail.noncombatStats?.talismanPower || 0) + (detail.noncombatEnhancementBonuses?.talismanPower || 0) * enhMult;
            }
          }
        }
        return {
          talismanSlots,
          talismanPower
        };
      }

      /**
       * 计算当前已镶嵌符石在指定动作类型下的独立 Buff（用于 Tooltip 拆分「符石」行展示）
       * @param {string} actionTypeHrid 例如 "/action_types/milking"
       */
      getCurrentSlottedTalismanBuff(actionTypeHrid) {
        const buff = new Buff();
        if (!actionTypeHrid) return buff;
        const {
          talismanSlots,
          talismanPower
        } = this.getCurrentTalismanSlotAndPower();
        if (talismanSlots <= 0) return buff;
        const talismanMap = this.getCharacterTalismanMap();
        const modDetailMap = globals.initClientData_talismanModifierDetailMap || {};
        if (!talismanMap || talismanMap.size === 0 || Object.keys(modDetailMap).length === 0) {
          return buff;
        }
        const skillKey = actionTypeHrid.replace('/action_types/', '').replace('/actions/', '').split('/')[0];
        const lSkill = (skillKey || '').toLowerCase();
        const normalizedActionType = lSkill ? `/action_types/${lSkill}` : actionTypeHrid;
        const isGatheringSkill = lSkill === 'milking' || lSkill === 'foraging' || lSkill === 'woodcutting';
        const isGourmetSkill = lSkill === 'cooking' || lSkill === 'brewing';
        const ctx = {
          buff,
          lSkill,
          actionTypeHrid: normalizedActionType,
          isGatheringSkill,
          isGourmetSkill,
          totalSpeed: 0,
          totalDrinkConcentration: 0,
          totalTaskSpeed: 0
        };
        const powerMultiplier = 1 + talismanPower;
        for (const talisman of talismanMap.values()) {
          if (!talisman || !(talisman.slotIndex >= 1 && talisman.slotIndex <= talismanSlots) || !Array.isArray(talisman.modifiers)) {
            continue;
          }
          for (const mod of talisman.modifiers) {
            if (!mod || !mod.hrid) continue;
            const detail = modDetailMap[mod.hrid];
            if (!detail || !Array.isArray(detail.gradeValues)) continue;
            if (detail.targetHrid && detail.targetHrid !== '/talisman_modifier_targets/noncombat_stat') continue;
            const gradeVal = mod.grade >= 1 && mod.grade <= detail.gradeValues.length ? detail.gradeValues[mod.grade - 1] : 0;
            if (!gradeVal) continue;
            const scaledVal = gradeVal * powerMultiplier;
            for (const rawKey of detail.keys || []) {
              this._applyNoncombatStat(rawKey, scaledVal, ctx);
            }
          }
        }
        buff.action_speed += ctx.totalSpeed * 100;
        for (const key in buff) {
          if (typeof buff[key] === 'number') {
            buff[key] = Math.round((buff[key] + Number.EPSILON) * 10000) / 10000;
          }
        }
        return buff;
      }

      /**
       * 获取当前已装备状态下的特殊词条兜底值（严格按指定动作类型过滤，防止串动作）
       * 优先读取服务器同步的 noncombatStats（已含腰带符石威力加成），不存在时回退读取已镶嵌符石
       */
      getFallbackSpecialModifier(modifierKey, actionTypeHrid) {
        if (!isSpecialModifierActiveForAction(modifierKey, actionTypeHrid)) {
          return 0;
        }
        const ncStats = globals.initCharacterData_noncombatStats;
        if (ncStats && typeof ncStats[modifierKey] === 'number') {
          return Math.round((ncStats[modifierKey] * 100 + Number.EPSILON) * 10000) / 10000;
        }
        const talismanBuff = this.getCurrentSlottedTalismanBuff(actionTypeHrid);
        return talismanBuff[modifierKey] || 0;
      }

      /**
       * 将单条非战斗属性（来自装备或符石词条）累加到目标上下文中
       * 特殊词条严格受 isSpecialModifierActiveForAction 约束，仅对指定动作类型生效
       */
      _applyNoncombatStat(key, statVal, ctx) {
        if (!statVal || !key) return;
        const {
          buff,
          lSkill,
          actionTypeHrid,
          isGatheringSkill,
          isGourmetSkill
        } = ctx;
        const lkey = String(key).toLowerCase();

        // 1. 暴饮加成
        if (lkey === 'drinkconcentration') {
          ctx.totalDrinkConcentration += statVal;
        }
        // 1b. 任务速度
        else if (lkey === 'taskspeed') {
          ctx.totalTaskSpeed += statVal;
        }
        // 1c. 符石特殊词条（唯一词条：不叠加，同名只取最高值，且严格按指定动作类型生效！）
        else if (lkey === 'abundance') {
          if (isSpecialModifierActiveForAction('abundance', actionTypeHrid)) {
            buff.abundance = Math.max(buff.abundance, statVal * 100);
          }
        } else if (lkey === 'prosperity') {
          if (isSpecialModifierActiveForAction('prosperity', actionTypeHrid)) {
            buff.prosperity = Math.max(buff.prosperity, statVal * 100);
          }
        } else if (lkey === 'invigoration') {
          if (isSpecialModifierActiveForAction('invigoration', actionTypeHrid)) {
            buff.invigoration = Math.max(buff.invigoration, statVal * 100);
          }
        } else if (lkey === 'conservation') {
          if (isSpecialModifierActiveForAction('conservation', actionTypeHrid)) {
            buff.conservation = Math.max(buff.conservation, statVal * 100);
          }
        } else if (lkey === 'epiphany') {
          if (isSpecialModifierActiveForAction('epiphany', actionTypeHrid)) {
            buff.epiphany = Math.max(buff.epiphany, statVal * 100);
          }
        }
        // 2. 动作速度 (严格排除任务速度、战斗攻速/施法速度和其它技能速度)
        else if (lkey === `${lSkill}speed` || lkey === 'skillingspeed' || lkey === 'actionspeed') {
          ctx.totalSpeed += statVal;
        }
        // 3. 效率
        else if (lkey === `${lSkill}efficiency` || lkey === 'skillingefficiency' || lkey === 'actionefficiency' || lkey === 'efficiency') {
          buff.efficiency += statVal * 100;
        }
        // 4a. 单技能行动经验 (护符/披风/下装/星辰工具/单技能符石词条 -> 独立 Action Experience，与智慧乘算)
        else if (lkey === `${lSkill}wisdom` || lkey === `${lSkill}experience` || lkey === `${lSkill}exp` || lkey === 'actionwisdom' || lkey === 'actionexperience') {
          buff.action_experience += statVal * 100;
        }
        // 4b. 全局智慧/专业经验 (智慧项链/贤者项链/全局专业经验词条 -> 加法智慧池，严格排除 combatExperience)
        else if (lkey === 'skillingwisdom' || lkey === 'skillingexperience' || lkey === 'wisdom' || lkey === 'experience') {
          buff.wisdom += statVal * 100;
        }
        // 5. 采集 (限定只有挤奶、采摘、伐木) 与 美食 (限定只有烹饪、冲泡)
        else if (isGatheringSkill && (lkey === `${lSkill}gathering` || lkey === `${lSkill}gather` || lkey === `${lSkill}quantity` || lkey === 'gatheringquantity' || lkey === 'skillinggathering' || lkey === 'actiongathering' || lkey === 'gathering' || lkey === 'skillinggather' || lkey === 'gather' || lkey.includes('gathering')) || isGourmetSkill && (lkey === `${lSkill}gourmet` || lkey === 'skillinggourmet' || lkey === 'actiongourmet' || lkey === 'gourmet' || lkey.includes('gourmet'))) {
          buff.gathering += statVal * 100;
        }
        // 6. 加工
        else if (lkey === `${lSkill}processing` || lkey === 'skillingprocessing' || lkey === 'actionprocessing' || lkey === 'processing') {
          buff.processing += statVal * 100;
        }
        // 7. 工匠节约
        else if (lkey === `${lSkill}artisan` || lkey === 'skillingartisan' || lkey === 'actionartisan' || lkey === 'artisan') {
          buff.artisan += statVal * 100;
        }
        // 8. 稀有发现
        else if (lkey === `${lSkill}rarefind` || lkey === 'skillingrarefind' || lkey === 'actionrarefind' || lkey === 'rarefind') {
          buff.rare_find += statVal * 100;
        }
        // 9. 精华发现
        else if (lkey === `${lSkill}essencefind` || lkey === 'skillingessencefind' || lkey === 'actionessencefind' || lkey === 'essencefind') {
          buff.essence_find += statVal * 100;
        }
        // 10. 炼金成功率
        else if (lkey === 'alchemysuccess' || lkey === 'alchemysuccessrate' || lkey === `${lSkill}success` || lkey === `${lSkill}successrate` || lkey === `${lSkill}alchemysuccess`) {
          buff.alchemy_success += statVal * 100;
        }
        // 11. 强化成功率
        else if (lkey === 'enhancingsuccess' || lkey === `${lSkill}success`) {
          buff.enhancing_success += statVal * 100;
        }
      }

      /**
       * 从指定装配的 wearableMap（及测试服 talismanIdMap）中解析装备与符石词条 Buff 加成
       * @param {Object} wearableMap
       * @param {string} actionTypeHrid 例如 "/action_types/woodcutting"
       * @param {Object|null} talismanIdMap 例如 { "1": 101, "2": 102 }
       */
      parseLoadoutEquipment(wearableMap, actionTypeHrid, talismanIdMap = null) {
        let skillKey = '';
        if (actionTypeHrid) {
          skillKey = actionTypeHrid.replace('/action_types/', '').replace('/actions/', '').split('/')[0];
        }
        const pureEquipmentBuff = new Buff();
        const talismanBuff = new Buff();
        const lSkill = (skillKey || '').toLowerCase();
        const normalizedActionType = lSkill ? `/action_types/${lSkill}` : actionTypeHrid;
        const isGatheringSkill = lSkill === 'milking' || lSkill === 'foraging' || lSkill === 'woodcutting';
        const isGourmetSkill = lSkill === 'cooking' || lSkill === 'brewing';
        const eqCtx = {
          buff: pureEquipmentBuff,
          lSkill,
          actionTypeHrid: normalizedActionType,
          isGatheringSkill,
          isGourmetSkill,
          totalSpeed: 0,
          totalDrinkConcentration: 0,
          totalTaskSpeed: 0
        };
        const talismanCtx = {
          buff: talismanBuff,
          lSkill,
          actionTypeHrid: normalizedActionType,
          isGatheringSkill,
          isGourmetSkill,
          totalSpeed: 0,
          totalDrinkConcentration: 0,
          totalTaskSpeed: 0
        };
        if (!wearableMap || typeof wearableMap !== 'object') {
          return {
            buff: new Buff(),
            pureEquipmentBuff,
            talismanBuff,
            totalSpeed: 0,
            totalDrinkConcentration: 0,
            totalTaskSpeed: 0,
            totalTalismanPower: 0
          };
        }
        let entries = [];
        if (wearableMap instanceof Map) {
          entries = [...wearableMap.entries()];
        } else if (typeof wearableMap === 'object') {
          entries = Object.entries(wearableMap);
        }

        // 预先一次性构建 物品 -> 最高强化等级 映射，避免对每个装备槽位重复全量扫描背包
        const inventoryMaxEnhanceMap = new Map();
        const recordInventoryItem = cItem => {
          if (!cItem || !cItem.itemHrid || cItem.count !== undefined && cItem.count <= 0) return;
          const lvl = typeof cItem.enhancementLevel === 'number' ? cItem.enhancementLevel : parseInt(cItem.enhancementLevel, 10) || 0;
          const prev = inventoryMaxEnhanceMap.get(cItem.itemHrid);
          if (prev === undefined || lvl > prev) {
            inventoryMaxEnhanceMap.set(cItem.itemHrid, lvl);
          }
        };
        const charItems = globals.initCharacterData_characterItems;
        if (Array.isArray(charItems)) {
          for (const cItem of charItems) recordInventoryItem(cItem);
        }
        try {
          const mwiObj = typeof getMwiObj === 'function' ? getMwiObj() : window.getMwiObj?.();
          const memItems = mwiObj?.game?.state?.characterItems || mwiObj?.game?.state?.characterItemMap;
          if (memItems) {
            if (memItems instanceof Map) {
              for (const cItem of memItems.values()) recordInventoryItem(cItem);
            } else if (Array.isArray(memItems)) {
              for (const cItem of memItems) recordInventoryItem(cItem);
            } else if (typeof memItems === 'object') {
              for (const k in memItems) recordInventoryItem(memItems[k]);
            }
          }
        } catch (e) {}
        let talismanSlots = 0;
        let totalTalismanPower = 0;
        for (const [locKey, rawVal] of entries) {
          if (!rawVal) continue;

          // 如果是工具槽位且不是当前技能的工具（例如伐木时跳过挤奶工具槽），直接跳过
          if (typeof locKey === 'string' && locKey.endsWith('_tool')) {
            if (locKey !== `/item_locations/${lSkill}_tool` && locKey !== `${lSkill}_tool`) {
              continue;
            }
          }
          let itemHrid = '';
          let enhanceLevel = 0;
          if (typeof rawVal === 'string') {
            if (rawVal.includes('::')) {
              const parts = rawVal.split('::');
              for (const part of parts) {
                if (part.startsWith('/items/')) {
                  itemHrid = part;
                }
              }
              const lastPart = parts[parts.length - 1];
              if (/^\d+$/.test(lastPart)) {
                enhanceLevel = parseInt(lastPart, 10) || 0;
              }
            } else if (rawVal.startsWith('/items/')) {
              itemHrid = rawVal;
            }
          } else if (typeof rawVal === 'object' && rawVal !== null) {
            itemHrid = rawVal.itemHrid || rawVal.hrid || '';
            enhanceLevel = rawVal.enhancementLevel || rawVal.enhanceLevel || 0;
          }
          if (!itemHrid) continue;

          // O(1) 查找角色背包/物品库中该装备的最高强化等级 (支持动态强化未更新装配的情况)
          const maxInvLvl = inventoryMaxEnhanceMap.get(itemHrid);
          if (maxInvLvl !== undefined && maxInvLvl > enhanceLevel) {
            enhanceLevel = maxInvLvl;
          }
          const item = globals.initClientData_itemDetailMap?.[itemHrid];
          if (!item?.equipmentDetail) continue;
          const baseStats = item.equipmentDetail.noncombatStats || item.equipmentDetail.nonCombatStats || {};
          const bonusStats = item.equipmentDetail.noncombatEnhancementBonuses || item.equipmentDetail.nonCombatEnhancementBonuses || {};
          const combatStats = item.equipmentDetail.combatStats || {};
          const combatBonusStats = item.equipmentDetail.combatEnhancementBonuses || {};
          const enhanceMultiplier = this.getEnhanceBonusMultiplier(enhanceLevel);

          // 读取腰带等装备提供的符石槽位数与符石威力 (talismanSlots / talismanPower)
          const slotAdd = (combatStats.talismanSlots || 0) + (baseStats.talismanSlots || 0);
          if (slotAdd > 0) talismanSlots += slotAdd;
          const powerAdd = (combatStats.talismanPower || 0) + (combatBonusStats.talismanPower || 0) * enhanceMultiplier + (baseStats.talismanPower || 0) + (bonusStats.talismanPower || 0) * enhanceMultiplier;
          if (powerAdd) totalTalismanPower += powerAdd;
          const allKeys = new Set([...Object.keys(baseStats), ...Object.keys(bonusStats)]);

          // 若装备仅在 combatStats 中携带暴饮加成 (drinkConcentration)，补读一次防止漏算
          if (!allKeys.has('drinkConcentration') && (combatStats.drinkConcentration || combatBonusStats.drinkConcentration)) {
            eqCtx.totalDrinkConcentration += (combatStats.drinkConcentration || 0) + (combatBonusStats.drinkConcentration || 0) * enhanceMultiplier;
          }
          for (const key of allKeys) {
            const statVal = (baseStats[key] || 0) + (bonusStats[key] || 0) * enhanceMultiplier;
            if (!statVal) continue;
            this._applyNoncombatStat(key, statVal, eqCtx);
          }

          // 解析装备附带的特殊/非战斗 Buff
          const specialBuffs = item.equipmentDetail.specialBuffs || item.equipmentDetail.noncombatBuffs || item.equipmentDetail.buffs;
          if (Array.isArray(specialBuffs) && specialBuffs.length > 0) {
            const bonusBuff = Buff.fromBuffs(specialBuffs);
            for (const k in bonusBuff) {
              if (typeof bonusBuff[k] === 'number' && bonusBuff[k] !== 0) {
                if (k === 'gathering') {
                  if (isGatheringSkill || isGourmetSkill) {
                    pureEquipmentBuff[k] = (pureEquipmentBuff[k] || 0) + bonusBuff[k];
                  }
                } else if (k in SPECIAL_MODIFIER_ACTION_TYPES) {
                  if (isSpecialModifierActiveForAction(k, normalizedActionType)) {
                    pureEquipmentBuff[k] = Math.max(pureEquipmentBuff[k] || 0, bonusBuff[k]);
                  }
                } else {
                  pureEquipmentBuff[k] = (pureEquipmentBuff[k] || 0) + bonusBuff[k];
                }
              }
            }
          }
        }

        // 解析装配中镶嵌的符石词条（仅在腰带提供有效槽位时生效，并乘以符石威力 1 + totalTalismanPower）
        if (talismanSlots > 0 && talismanIdMap && typeof talismanIdMap === 'object') {
          const talismanMap = this.getCharacterTalismanMap();
          const modDetailMap = globals.initClientData_talismanModifierDetailMap || {};
          const powerMultiplier = 1 + totalTalismanPower;
          for (let slotIdx = 1; slotIdx <= talismanSlots; slotIdx++) {
            const rawTid = talismanIdMap instanceof Map ? talismanIdMap.get(slotIdx) || talismanIdMap.get(String(slotIdx)) : talismanIdMap[slotIdx] || talismanIdMap[String(slotIdx)];
            if (!rawTid) continue;
            const talisman = talismanMap.get(rawTid) || talismanMap.get(Number(rawTid)) || talismanMap.get(String(rawTid));
            if (!talisman || !Array.isArray(talisman.modifiers)) continue;
            for (const mod of talisman.modifiers) {
              if (!mod || !mod.hrid) continue;
              const detail = modDetailMap[mod.hrid];
              if (!detail || !Array.isArray(detail.gradeValues)) continue;
              if (detail.targetHrid && detail.targetHrid !== '/talisman_modifier_targets/noncombat_stat') continue;
              const gradeVal = mod.grade >= 1 && mod.grade <= detail.gradeValues.length ? detail.gradeValues[mod.grade - 1] : 0;
              if (!gradeVal) continue;
              const scaledVal = gradeVal * powerMultiplier;
              for (const rawKey of detail.keys || []) {
                this._applyNoncombatStat(rawKey, scaledVal, talismanCtx);
              }
            }
          }
        }

        // 分别计算纯装备 Buff、纯符石 Buff 与合并总 Buff（特殊词条不叠加，只取最高值）
        const combinedBuff = new Buff();
        for (const key in combinedBuff) {
          if (typeof combinedBuff[key] === 'number') {
            const mergedVal = key in SPECIAL_MODIFIER_ACTION_TYPES ? Math.max(pureEquipmentBuff[key] || 0, talismanBuff[key] || 0) : (pureEquipmentBuff[key] || 0) + (talismanBuff[key] || 0);
            combinedBuff[key] = Math.round((mergedVal + Number.EPSILON) * 10000) / 10000;
          }
        }
        pureEquipmentBuff.action_speed = Math.round((eqCtx.totalSpeed * 100 + (pureEquipmentBuff.action_speed || 0) + Number.EPSILON) * 10000) / 10000;
        talismanBuff.action_speed = Math.round((talismanCtx.totalSpeed * 100 + (talismanBuff.action_speed || 0) + Number.EPSILON) * 10000) / 10000;
        for (const key in pureEquipmentBuff) {
          if (typeof pureEquipmentBuff[key] === 'number') {
            pureEquipmentBuff[key] = Math.round((pureEquipmentBuff[key] + Number.EPSILON) * 10000) / 10000;
          }
        }
        for (const key in talismanBuff) {
          if (typeof talismanBuff[key] === 'number') {
            talismanBuff[key] = Math.round((talismanBuff[key] + Number.EPSILON) * 10000) / 10000;
          }
        }
        return {
          buff: combinedBuff,
          pureEquipmentBuff,
          talismanBuff,
          totalSpeed: eqCtx.totalSpeed + talismanCtx.totalSpeed,
          totalDrinkConcentration: eqCtx.totalDrinkConcentration + talismanCtx.totalDrinkConcentration,
          totalTaskSpeed: eqCtx.totalTaskSpeed + talismanCtx.totalTaskSpeed,
          totalTalismanPower
        };
      }

      /**
       * 从指定装配的 drinkItemHrids 中解析茶水 Buff 与有效饮品列表
       * @param {Array<string>|Set|Object} drinkItemHrids 
       * @param {string} actionTypeHrid 例如 "/action_types/woodcutting"
       * @param {number} drinkConcentrationRate 暴饮加成率 (例如 0.12 表示 +12%)
       */
      parseLoadoutDrinks(drinkItemHrids, actionTypeHrid, drinkConcentrationRate = 0) {
        const rawBuffs = [];
        const validDrinks = [];
        const concentrationMultiplier = 1 + (drinkConcentrationRate || 0);
        let drinksArr = [];
        if (Array.isArray(drinkItemHrids)) {
          drinksArr = drinkItemHrids;
        } else if (drinkItemHrids instanceof Set) {
          drinksArr = [...drinkItemHrids];
        } else if (drinkItemHrids instanceof Map) {
          drinksArr = [...drinkItemHrids.values()];
        } else if (drinkItemHrids && typeof drinkItemHrids === 'object') {
          drinksArr = Object.values(drinkItemHrids);
        }
        for (const rawDrink of drinksArr) {
          const drinkHrid = typeof rawDrink === 'string' ? rawDrink : rawDrink?.itemHrid || rawDrink?.drinkHrid || rawDrink?.drinkItemHrid || rawDrink?.hrid;
          if (!drinkHrid || typeof drinkHrid !== 'string') continue;
          const item = globals.initClientData_itemDetailMap?.[drinkHrid];
          if (!item?.consumableDetail) continue;

          // 校验该动作类型是否允许饮用 (多候选键安全匹配)
          if (item.consumableDetail.usableInActionTypeMap && actionTypeHrid) {
            const uMap = item.consumableDetail.usableInActionTypeMap;
            const clean = actionTypeHrid.replace('/action_types/', '').replace('/actions/', '').split('/')[0];
            const isAllowed = uMap[actionTypeHrid] || uMap[`/action_types/${clean}`] || uMap[`/actions/${clean}`] || uMap[clean];
            if (!isAllowed) {
              continue;
            }
          }
          validDrinks.push({
            itemHrid: drinkHrid
          });
          if (Array.isArray(item.consumableDetail.buffs)) {
            for (const b of item.consumableDetail.buffs) {
              rawBuffs.push({
                ...b,
                flatBoost: (b.flatBoost || 0) * concentrationMultiplier,
                ratioBoost: (b.ratioBoost || 0) * concentrationMultiplier
              });
            }
          }
        }
        const buff = Buff.fromBuffs(rawBuffs);
        return {
          buff,
          drinksList: validDrinks
        };
      }
    }

    // "community_buffs_updated" === e.type ? this.handleMessageCommunityBuffsUpdated(e)
    var buffs = new BuffsProvider();

    function getCurrentDrinkSlots(actionType) {
      const cleanKey = (actionType || '').replace('/action_types/', '').replace('/actions/', '').split('/')[0];
      const candidateKeys = [actionType, `/action_types/${cleanKey}`, `/actions/${cleanKey}`, cleanKey];
      const getFromMap = map => {
        if (!map) return [];
        for (const k of candidateKeys) {
          if (!k) continue;
          let val = null;
          if (map instanceof Map && map.has(k)) {
            val = map.get(k);
          } else if (typeof map === 'object' && map[k]) {
            val = map[k];
          }
          if (val) {
            return Array.isArray(val) ? val : Object.values(val);
          }
        }
        return [];
      };
      let list = getFromMap(globals.initCharacterData_actionTypeDrinkSlotsMap);
      if (!list || list.length === 0) {
        try {
          const mwiObj = typeof getMwiObj === 'function' ? getMwiObj() : window.getMwiObj?.();
          list = getFromMap(mwiObj?.game?.state?.actionTypeDrinkSlotsDict || mwiObj?.game?.state?.actionTypeDrinkSlotsMap);
        } catch (e) {}
      }
      return list || [];
    }
    const baseBuffCache = new Map();
    let _cachedSkillsRef = null;
    let _skillLevelMap = null;
    function getSkillLevelMap() {
      const skills = globals.initCharacterData_characterSkills;
      if (!skills) return null;
      if (_cachedSkillsRef !== skills || !_skillLevelMap) {
        const map = new Map();
        for (const skill of skills) {
          if (skill?.skillHrid) map.set(skill.skillHrid, skill.level);
        }
        _skillLevelMap = map;
        _cachedSkillsRef = skills;
      }
      return _skillLevelMap;
    }
    function clearProfitCalculationCache() {
      baseBuffCache.clear();
      _skillLevelMap = null;
      _cachedSkillsRef = null;
    }
    const SCROLL_SIMULATIONS = [
      { key: 'gourmet', field: 'gathering', zh: '美食', en: 'Gourmet', type: '/buff_types/gourmet' },
      { key: 'efficiency', field: 'efficiency', zh: '效率', en: 'Efficiency', type: '/buff_types/efficiency' },
      { key: 'action_speed', field: 'action_speed', zh: '行动速度', en: 'Action Speed', type: '/buff_types/action_speed' }
    ];
    let scrollMemoryCharacter = null;
    let scrollEffectMemory = {};
    let observedScrollSource = null;
    let observedScrollEffects = null;
    let hasMissingScrollResults = false;

    function getScrollMode(key) {
      const mode = globals.profitSettings?.scrollSimulationModes?.[key];
      return ['on', 'off'].includes(mode) ? mode : 'default';
    }

    // Same item → scroll type → buff definition lookup as the native tooltip.
    function getScrollDefinition(scroll) {
      const item = globals.initClientData_itemDetailMap?.[`/items/seal_of_${scroll.key}`];
      const typeHrid = item?.scrollDetail?.personalBuffTypeHrid;
      return globals.initClientData_personalBuffTypeDetailMap?.[typeHrid] || null;
    }

    function scrollAppliesToAction(scroll, actionType) {
      const definition = getScrollDefinition(scroll);
      if (definition?.usableInActionTypeMap) return !!definition.usableInActionTypeMap[actionType];
      if (scroll.key === 'gourmet') return ['/action_types/cooking', '/action_types/brewing'].includes(actionType);
      return ['/action_types/milking', '/action_types/foraging', '/action_types/woodcutting',
        '/action_types/cheesesmithing', '/action_types/crafting', '/action_types/tailoring',
        '/action_types/cooking', '/action_types/brewing', '/action_types/alchemy'].includes(actionType);
    }

    // Read exact buff types, so removing Gourmet never removes a Gathering scroll.
    function readScrollEffects() {
      const characterKey = String(globals.characterId || 'pending');
      const storageKey = `profit2_scroll_effects_${characterKey}`;
      if (scrollMemoryCharacter !== characterKey) {
        scrollMemoryCharacter = characterKey;
        observedScrollSource = null;
        observedScrollEffects = null;
        try {
          const stored = GM_getValue(storageKey, '{}');
          scrollEffectMemory = typeof stored === 'string' ? JSON.parse(stored) : stored;
          if (!scrollEffectMemory || typeof scrollEffectMemory !== 'object' || Array.isArray(scrollEffectMemory)) scrollEffectMemory = {};
        } catch (_) { scrollEffectMemory = {}; }
      }
      const source = globals.initCharacterData_personalActionTypeBuffsMap;
      if (observedScrollEffects && observedScrollSource === source) return observedScrollEffects;
      const entries = source instanceof Map ? [...source.entries()] : Object.entries(source || {});
      const active = new Map();
      let changed = false;
      for (const [rawType, rawBuffs] of entries) {
        if (!Array.isArray(rawBuffs)) continue;
        const actionType = `/action_types/${rawType.replace('/action_types/', '').replace('/actions/', '').split('/')[0]}`;
        const values = {};
        for (const scroll of SCROLL_SIMULATIONS) {
          if (!scrollAppliesToAction(scroll, actionType)) continue;
          const value = Buff.fromBuffs(rawBuffs.filter(buff => buff?.typeHrid === scroll.type))[scroll.field];
          values[scroll.key] = value;
          if (Number.isFinite(value) && value > 0) {
            if (!scrollEffectMemory[scroll.key] || typeof scrollEffectMemory[scroll.key] !== 'object') scrollEffectMemory[scroll.key] = {};
            if (scrollEffectMemory[scroll.key][actionType] !== value) {
              scrollEffectMemory[scroll.key][actionType] = value;
              changed = true;
            }
          }
        }
        active.set(actionType, values);
      }
      observedScrollSource = source;
      observedScrollEffects = active;
      if (changed && globals.characterId) {
        try { GM_setValue(storageKey, JSON.stringify(scrollEffectMemory)); } catch (_) {}
      }
      return active;
    }

    function applyScrollSimulation(actualBuff, actionType) {
      const active = readScrollEffects().get(actionType) || {};
      const buff = Object.assign(new Buff(), actualBuff);
      const missing = [];
      for (const scroll of SCROLL_SIMULATIONS) {
        const mode = getScrollMode(scroll.key);
        if (mode === 'default' || !scrollAppliesToAction(scroll, actionType)) continue;
        const current = active[scroll.key] || 0;
        const remembered = scrollEffectMemory[scroll.key]?.[actionType];
        const definition = getScrollDefinition(scroll);
        const definedValue = definition?.buff ? Buff.fromBuffs([definition.buff])[scroll.field] : 0;
        const target = mode === 'off' ? 0 : definedValue > 0 ? definedValue : current > 0 ? current : remembered;
        if (mode === 'on' && !(Number.isFinite(target) && target > 0)) {
          missing.push(t(scroll.zh, scroll.en));
          continue;
        }
        buff[scroll.field] += target - current;
      }
      return { buff, missing };
    }

    function generateScrollSimulationControls() {
      return `<div class="mwi-profit2-scroll-controls" style="display:flex; align-items:center; flex-wrap:wrap; gap:6px; margin:0 10px 8px; font-size:12px;">
        ${SCROLL_SIMULATIONS.map(scroll => `<button type="button" role="checkbox" aria-checked="mixed" data-mwi-profit2-scroll="${scroll.key}" style="background:#22283a; color:#ffd54f; border:1px solid #6b7280; border-radius:4px; padding:3px 6px; cursor:pointer;"></button>`).join('')}
        <label style="display:inline-flex; align-items:center; gap:4px; color:#ffd54f; cursor:pointer;" title="${t('对在任务列表的动作计算任务速度加成', 'Calculate task speed for actions in task list')}">
          <input type="checkbox" data-mwi-profit2-task-speed ${globals.profitSettings?.enableTaskSpeed !== false ? 'checked' : ''} style="accent-color:#e67e22; margin:0;">
          <span>${t('任务速度加成', 'Task Speed Bonus')}</span>
        </label>
        <span class="mwi-profit2-scroll-notice" style="color:#ffd54f;"></span>
      </div>`;
    }

    function syncScrollSimulationControls(panel) {
      const taskSpeedEnabled = globals.profitSettings?.enableTaskSpeed !== false;
      panel.querySelectorAll('input[data-mwi-profit2-task-speed]').forEach(input => {
        if (input.checked !== taskSpeedEnabled) input.checked = taskSpeedEnabled;
      });
      for (const scroll of SCROLL_SIMULATIONS) {
        const button = panel.querySelector(`[data-mwi-profit2-scroll="${scroll.key}"]`);
        if (!button) continue;
        const mode = getScrollMode(scroll.key);
        const state = mode === 'on' ? t('勾选', 'On') : mode === 'off' ? t('未勾选', 'Off') : t('默认', 'Current');
        const text = `${mode === 'on' ? '☑' : mode === 'off' ? '☐' : '▣'} ${t(scroll.zh, scroll.en)}：${state}`;
        if (button.textContent !== text) button.textContent = text;
        button.setAttribute('aria-checked', mode === 'default' ? 'mixed' : String(mode === 'on'));
        button.title = t('点击切换：默认（当前状态）→勾选→未勾选。仅模拟收益，卷轴不计成本。', 'Cycle: current state → on → off. Profit simulation only; scrolls have no cost.');
        button.style.color = mode === 'on' ? '#75e39a' : mode === 'off' ? '#c2c5ce' : '#ffd54f';
      }
      const notice = panel.querySelector('.mwi-profit2-scroll-notice');
      if (notice) {
        const text = hasMissingScrollResults ? t('部分卷轴数据未就绪，暂按当前状态', 'Some scroll data unavailable; using current state') : '';
        if (notice.textContent !== text) notice.textContent = text;
      }
    }

    function ProfitCaculation(action, marketJson, simulateScrolls = false, priceModes = {}) {
      const isProduction = action.inputItems?.length > 0;
      const actionHrid = action.hrid;
      const actionType = action.actionTypeHrid || action.type || (action.hrid ? `/action_types/${action.hrid.split('/')[2]}` : '');
      const buyMode = priceModes.buyMode || globals.profitSettings.materialPriceMode || 'bid';
      const sellMode = priceModes.sellMode || globals.profitSettings.productPriceMode || 'ask';

      // 检查当前动作分类是否配置了指定装配模拟 (Loadout Simulation)
      let selectedLoadout = null;
      const selectedLoadoutId = globals.profitSettings?.actionTypeLoadoutMap?.[actionType];
      if (selectedLoadoutId) {
        try {
          const mwiObj = typeof getMwiObj === 'function' ? getMwiObj() : window.getMwiObj?.();
          const memMap = mwiObj?.game?.state?.characterLoadoutDict || mwiObj?.game?.state?.characterLoadoutMap || mwiObj?.game?.state?.actionPresetsMap;
          if (memMap) {
            if (memMap instanceof Map) {
              selectedLoadout = memMap.get(selectedLoadoutId) || memMap.get(Number(selectedLoadoutId)) || memMap.get(String(selectedLoadoutId));
            } else if (typeof memMap === 'object') {
              selectedLoadout = memMap[selectedLoadoutId] || memMap[Number(selectedLoadoutId)] || memMap[String(selectedLoadoutId)];
            }
          }
        } catch (e) {}
        if (!selectedLoadout && globals.characterLoadoutMap) {
          const map = globals.characterLoadoutMap;
          if (map instanceof Map) {
            selectedLoadout = map.get(selectedLoadoutId) || map.get(Number(selectedLoadoutId)) || map.get(String(selectedLoadoutId));
          } else if (typeof map === 'object') {
            selectedLoadout = map[selectedLoadoutId] || map[Number(selectedLoadoutId)] || map[String(selectedLoadoutId)];
          }
        }
      }
      const baseCacheKey = `${actionType}_${selectedLoadoutId || 'current'}`;
      let baseCtx = baseBuffCache.get(baseCacheKey);
      if (!baseCtx) {
        let drinkConcentrationRate = globals.initCharacterData_noncombatStats?.drinkConcentration || 0;
        let equipmentBuff = buffs.getEquipmentBuff(actionType);
        let displayEquipmentBuff = equipmentBuff;
        let displayTalismanBuff = new Buff();
        let teaBuffs = Object.assign(new Buff(), buffs.getTeaBuffs(actionType));
        let drinksList = getCurrentDrinkSlots(actionType);
        let loadoutTaskSpeed = null;
        if (selectedLoadout) {
          // 1. 从指定装配中解析装备与符石词条 Buff（含腰带符石槽位与符石威力，同时保留纯装备与纯符石拆分结果）
          const parsedEq = buffs.parseLoadoutEquipment(selectedLoadout.wearableMap, actionType, selectedLoadout.talismanIdMap);
          equipmentBuff = parsedEq.buff;
          equipmentBuff.action_speed = parsedEq.totalSpeed * 100 + (parsedEq.buff.action_speed || 0);
          displayEquipmentBuff = parsedEq.pureEquipmentBuff || equipmentBuff;
          displayTalismanBuff = parsedEq.talismanBuff || new Buff();
          if (parsedEq.totalDrinkConcentration > 0) {
            drinkConcentrationRate = parsedEq.totalDrinkConcentration;
          }
          loadoutTaskSpeed = parsedEq.totalTaskSpeed || 0;

          // 2. 从指定装配中解析茶水 Buff (若装配中茶水为空，则自动回退至当前行动配置的茶水)
          const hasLoadoutDrinks = Array.isArray(selectedLoadout.drinkItemHrids) && selectedLoadout.drinkItemHrids.some(h => !!h);
          if (hasLoadoutDrinks) {
            const parsedDrinks = buffs.parseLoadoutDrinks(selectedLoadout.drinkItemHrids, actionType, drinkConcentrationRate);
            teaBuffs = parsedDrinks.buff;
            drinksList = parsedDrinks.drinksList;
          }
        } else {
          // 当前穿戴模式：服务端 equipmentActionTypeBuffsMap 已合并装备与符石；按当前已镶嵌符石拆分为「装备」和「符石」两行展示，保证两者之和严格等于服务端总值
          const rawTalismanBuff = buffs.getCurrentSlottedTalismanBuff(actionType);
          const pureEq = new Buff();
          const splitTalisman = new Buff();
          for (const key in equipmentBuff) {
            if (typeof equipmentBuff[key] !== 'number') continue;
            const combinedVal = equipmentBuff[key] || 0;
            const talVal = rawTalismanBuff[key] || 0;
            if (talVal > 0 && combinedVal > 0) {
              const clampedTal = Math.min(talVal, combinedVal);
              splitTalisman[key] = Math.round((clampedTal + Number.EPSILON) * 10000) / 10000;
              pureEq[key] = Math.round((combinedVal - clampedTal + Number.EPSILON) * 10000) / 10000;
            } else {
              splitTalisman[key] = 0;
              pureEq[key] = combinedVal;
            }
          }
          displayEquipmentBuff = pureEq;
          displayTalismanBuff = splitTalisman;
          if (drinksList.length > 0) {
            // 未指定装配时，从当前动作槽位配置的茶水中解析完整 Buff（确保催化茶/智慧茶/效率茶及暴饮加成 100% 同步）
            const drinkHrids = drinksList.map(d => typeof d === 'string' ? d : d?.itemHrid || d?.drinkHrid || d?.drinkItemHrid || d?.hrid).filter(Boolean);
            if (drinkHrids.length > 0) {
              const parsedDrinks = buffs.parseLoadoutDrinks(drinkHrids, actionType, drinkConcentrationRate);
              for (const key in parsedDrinks.buff) {
                if (typeof parsedDrinks.buff[key] === 'number' && parsedDrinks.buff[key] > 0) {
                  teaBuffs[key] = Math.max(teaBuffs[key] || 0, parsedDrinks.buff[key]);
                }
              }
              drinksList = parsedDrinks.drinksList;
            }
          }
        }

        // 茶(饮品)效率和支出计算（振奋不增加茶水消耗量，仅倍增茶水效果）
        teaBuffs.concentration = 1 + drinkConcentrationRate;
        const drinksConsumedHourAskPrice = {
          ask: 0,
          bid: 0
        };
        const drinkItems = [];
        for (const drink of drinksList) {
          const drinkHrid = typeof drink === 'string' ? drink : drink?.itemHrid || drink?.drinkHrid || drink?.drinkItemHrid || drink?.hrid;
          if (!drinkHrid) continue;
          const valuation = getItemValuation(drinkHrid, marketJson);
          drinksConsumedHourAskPrice.ask += (valuation?.ask ?? 0) * 12 * teaBuffs.concentration;
          drinksConsumedHourAskPrice.bid += (valuation?.bid ?? 0) * 12 * teaBuffs.concentration;
          drinkItems.push({
            ...valuation,
            name: getItemName(drinkHrid),
            itemHrid: drinkHrid,
            countPerHour: 12 * teaBuffs.concentration
          });
        }
        const communityBuff = buffs.getCommunityBuff(actionType);
        const achievementBuff = buffs.getAchievementBuff(actionType); // 获取成就加成
        const personalBuff = buffs.getPersonalBuff(actionType); // 获取个人 Buff
        const mooPassBuff = buffs.getMooPassBuff(actionType); // 获取 Moo Pass Buff
        const guildBuff = buffs.getGuildBuff(actionType); // 获取公会 Buff
        const houseBuff = buffs.getHouseBuff(actionType); // 房子效率

        // --- 测试服符石特殊词条汇总（唯一词条：不叠加，同名只取最高值；严格按指定动作类型过滤，非指定动作强制为 0） ---
        const resolveSpecialModifier = modKey => {
          if (!isSpecialModifierActiveForAction(modKey, actionType)) return 0;
          const maxVal = Math.max(equipmentBuff[modKey] || 0, teaBuffs[modKey] || 0, communityBuff[modKey] || 0, houseBuff[modKey] || 0, achievementBuff[modKey] || 0, personalBuff[modKey] || 0, mooPassBuff[modKey] || 0, guildBuff[modKey] || 0);
          if (!selectedLoadout) {
            const fallback = buffs.getFallbackSpecialModifier(modKey, actionType);
            return Math.max(maxVal, fallback);
          }
          return maxVal;
        };
        const effectiveAbundance = resolveSpecialModifier('abundance'); // 丰饶：仅挤奶/采摘/伐木
        const effectiveProsperity = resolveSpecialModifier('prosperity'); // 招财：仅奶酪锻造/制作/缝纫
        const effectiveInvigoration = resolveSpecialModifier('invigoration'); // 振奋：仅烹饪/冲泡
        const actionTypeConservation = resolveSpecialModifier('conservation'); // 节用：仅炼金/强化（需在动作层再校验催化剂）
        const effectiveEpiphany = resolveSpecialModifier('epiphany'); // 顿悟：全部生活行动

        // 振奋 (Invigoration)：烹饪或冲泡时，有 p% 几率使该次行动生效饮料效果翻倍 -> 期望效果倍率 (1 + p/100)，不增加消耗量
        let effectiveTeaBuffs = teaBuffs;
        if (effectiveInvigoration > 0) {
          const invMult = 1 + effectiveInvigoration / 100;
          const scaled = Object.assign(new Buff(), teaBuffs);
          const skipScaleKeys = new Set(['concentration', 'abundance', 'prosperity', 'invigoration', 'conservation', 'epiphany']);
          for (const k in scaled) {
            if (!skipScaleKeys.has(k) && typeof scaled[k] === 'number' && scaled[k] !== 0) {
              scaled[k] = Math.round((scaled[k] * invMult + Number.EPSILON) * 10000) / 10000;
            }
          }
          scaled.concentration = teaBuffs.concentration;
          effectiveTeaBuffs = scaled;
        }
        baseCtx = {
          equipmentBuff,
          displayEquipmentBuff,
          displayTalismanBuff,
          teaBuffs: effectiveTeaBuffs,
          drinksList,
          drinkItems,
          drinksConsumedHourAskPrice,
          communityBuff,
          achievementBuff,
          personalBuff,
          mooPassBuff,
          guildBuff,
          houseBuff,
          drinkConcentrationRate,
          loadoutTaskSpeed,
          effectiveAbundance,
          effectiveProsperity,
          effectiveInvigoration,
          actionTypeConservation,
          effectiveEpiphany
        };
        baseBuffCache.set(baseCacheKey, baseCtx);
      }
      const {
        equipmentBuff,
        displayEquipmentBuff,
        displayTalismanBuff,
        teaBuffs,
        drinksList,
        drinkItems,
        drinksConsumedHourAskPrice,
        communityBuff,
        achievementBuff,
        personalBuff: actualPersonalBuff,
        mooPassBuff,
        guildBuff,
        houseBuff,
        drinkConcentrationRate,
        loadoutTaskSpeed,
        effectiveAbundance,
        effectiveProsperity,
        effectiveInvigoration,
        actionTypeConservation,
        effectiveEpiphany
      } = baseCtx;
      const scrollSimulation = simulateScrolls
        ? applyScrollSimulation(actualPersonalBuff, actionType)
        : { buff: actualPersonalBuff, missing: [] };
      const personalBuff = scrollSimulation.buff;

      // 等级碾压提高效率（人物等级不及最低要求等级时，按最低要求等级计算）
      const requiredLevel = action.levelRequirement?.level || 1;
      const reqSkillHrid = action.levelRequirement?.skillHrid;
      const skillMap = reqSkillHrid ? getSkillLevelMap() : null;
      const currentLevel = skillMap && skillMap.has(reqSkillHrid) ? skillMap.get(reqSkillHrid) : requiredLevel;
      const levelEffBuff = Math.max(currentLevel - requiredLevel, 0);

      // --- 炼金（Alchemy）专属成功率与催化剂期望计算 ---
      const isAlchemy = actionType === '/action_types/alchemy' || actionHrid?.includes('/actions/alchemy/');
      let alchemySuccessRate = 1.0;
      let catalystMode = action.catalystMode || 'none';
      let catalystIcon = action.catalystIcon || null;
      let catalystName = '';
      let catalystBonusText = '';
      let catalystBonus = 0;
      let catalystHrid = null;
      let sameItemOffsetRatio = 0;
      if (isAlchemy) {
        // 1. 基础成功率 (点金 70%, 分解 60%, 转化 50%~80%)
        let baseSuccessRate = 0.60;
        if (actionHrid?.includes('/coinify')) {
          baseSuccessRate = 0.70;
        } else if (actionHrid?.includes('/decompose')) {
          baseSuccessRate = 0.60;
        } else if (actionHrid?.includes('/transmute')) {
          baseSuccessRate = action.baseSuccessRate || 0.60;
        } else if (typeof action.baseSuccessRate === 'number') {
          baseSuccessRate = action.baseSuccessRate;
        }

        // 2. 催化剂模式选择 (优先使用 action 携带的催化剂变体)
        if (catalystMode === 'specific') {
          catalystBonus = 0.15;
          if (action.subType === 'coinify' || actionHrid?.includes('/coinify')) {
            catalystHrid = '/items/catalyst_of_coinification';
            catalystIcon = 'catalyst_of_coinification';
          } else if (action.subType === 'decompose' || actionHrid?.includes('/decompose')) {
            catalystHrid = '/items/catalyst_of_decomposition';
            catalystIcon = 'catalyst_of_decomposition';
          } else if (action.subType === 'transmute' || actionHrid?.includes('/transmute')) {
            catalystHrid = '/items/catalyst_of_transmutation';
            catalystIcon = 'catalyst_of_transmutation';
          }
          if (catalystHrid) {
            catalystName = getItemName(catalystHrid);
          }
          catalystBonusText = '+15%';
        } else if (catalystMode === 'prime') {
          catalystBonus = 0.25;
          catalystHrid = '/items/prime_catalyst';
          catalystIcon = 'prime_catalyst';
          catalystName = getItemName(catalystHrid);
          catalystBonusText = '+25%';
        }

        // 3. 专属成功率加成 (茶水例如催化茶 +5%、装备、房屋、社区、公会等)
        const totalAlchemySuccessBuff = (teaBuffs.alchemy_success || 0) + (equipmentBuff.alchemy_success || 0) + (communityBuff.alchemy_success || 0) + (houseBuff.alchemy_success || 0) + (achievementBuff.alchemy_success || 0) + (personalBuff.alchemy_success || 0) + (guildBuff.alchemy_success || 0);

        // 4. 成功率计算 (根据 Wiki 权威公式：基础成功率 × (1 + 等级调整 + 催化剂加成 + 增益Buff))
        const itemLevel = action.levelRequirement?.level || 1;
        const levelRatio = currentLevel >= itemLevel ? 0 : 0.9 / itemLevel * (currentLevel - itemLevel);
        const catalystMultiplier = 1 + levelRatio + catalystBonus + totalAlchemySuccessBuff / 100;
        alchemySuccessRate = baseSuccessRate * catalystMultiplier;
        alchemySuccessRate = Math.min(1.0, Math.max(0.01, alchemySuccessRate));

        // 5. 转化产物抵扣自身原料比例 (Same Item Counter)
        if (action.subType === 'transmute' && action.targetItemHrid) {
          const selfDrop = action.outputItems?.find(o => o.itemHrid === action.targetItemHrid);
          if (selfDrop) {
            sameItemOffsetRatio = Math.min(1, (selfDrop.count || 0) * alchemySuccessRate / (action.bulkMultiplier || 1));
          }
        }
      }

      // 原料支出计算
      let inputItems = [];
      const totalResourcesPricePerAction = {
        ask: 0,
        bid: 0
      };
      const effectiveConservation = isAlchemy && catalystHrid ? actionTypeConservation : 0;
      if (isProduction) {
        inputItems = (action.inputItems || []).map(item => ({
          ...item
        }));
        for (const item of inputItems) {
          item.name = getItemName(item.itemHrid);
          Object.assign(item, getItemValuation(item.itemHrid, marketJson));
          // 制造业（非炼金）茶减少原料消耗
          if (!isAlchemy) {
            item.count *= 1 - (teaBuffs.artisan || 0) / 100;
          } else if (action.subType === 'transmute' && item.itemHrid === action.targetItemHrid && sameItemOffsetRatio > 0) {
            // 转化掉落包含原料自身时抵扣消耗
            item.count *= Math.max(0, 1 - sameItemOffsetRatio);
          }
          totalResourcesPricePerAction.ask += (item.ask || 0) * item.count;
          totalResourcesPricePerAction.bid += (item.bid || 0) * item.count;
        }

        // 上级物品作为原料
        if (action.upgradeItemHrid) {
          const valuation = getItemValuation(action.upgradeItemHrid, marketJson);
          totalResourcesPricePerAction.ask += valuation?.ask || 0;
          totalResourcesPricePerAction.bid += valuation?.bid || 0;
          const upgradedItem = {
            name: getItemName(action.upgradeItemHrid),
            ...(valuation || {}),
            count: 1
          };
          inputItems.push(upgradedItem);
        }

        // 催化剂期望成本 (催化剂仅在动作成功时被消耗；节用 Conservation 特殊词条有几率保留本应消耗的催化剂)
        if (isAlchemy && catalystHrid) {
          const catValuation = getItemValuation(catalystHrid, marketJson);
          const catalystConsumeRate = alchemySuccessRate * Math.max(0, 1 - effectiveConservation / 100);
          totalResourcesPricePerAction.ask += (catValuation?.ask || 0) * catalystConsumeRate;
          totalResourcesPricePerAction.bid += (catValuation?.bid || 0) * catalystConsumeRate;
          inputItems.push({
            name: catalystName,
            itemHrid: catalystHrid,
            count: catalystConsumeRate,
            ask: catValuation?.ask || 0,
            bid: catValuation?.bid || 0
          });
        }
      }

      // 总效率，影响动作数 (加法堆叠)
      const totalEffBuff = levelEffBuff + houseBuff.efficiency + teaBuffs.efficiency + equipmentBuff.efficiency + communityBuff.efficiency + achievementBuff.efficiency + personalBuff.efficiency + guildBuff.efficiency;

      // 计算常规总速度加成 (装备、个人、公会、茶、房屋、社区、成就等)
      const totalSpeedBuff = (equipmentBuff.action_speed || 0) + (personalBuff.action_speed || 0) + (guildBuff.action_speed || 0) + (teaBuffs.action_speed || 0) + (houseBuff.action_speed || 0) + (communityBuff.action_speed || 0) + (achievementBuff.action_speed || 0);

      // 检查动作是否在活跃任务列表中（且必须在开启任务加成设置时生效）
      const rawInTaskList = globals.activeTaskActionHrids?.has(action.hrid) ?? false;
      const enableTaskSpeed = globals.profitSettings?.enableTaskSpeed !== false;
      const isInTaskList = rawInTaskList && enableTaskSpeed;
      let taskSpeedPercent = 0;
      let taskSpeedMultiplier = 1;
      if (isInTaskList && enableTaskSpeed) {
        let taskSpeedVal = selectedLoadout ? loadoutTaskSpeed || 0 : globals.initCharacterData_noncombatStats?.taskSpeed || 0;
        if (!selectedLoadout && !taskSpeedVal && Array.isArray(globals.initCharacterData_equipmentTaskActionBuffs)) {
          for (const b of globals.initCharacterData_equipmentTaskActionBuffs) {
            if (b?.typeHrid === '/buff_types/task_action_speed') {
              taskSpeedVal += (b.flatBoost || 0) + (b.ratioBoost || 0);
            }
          }
        }
        if (taskSpeedVal > 0) {
          if (taskSpeedVal < 1) {
            taskSpeedPercent = taskSpeedVal * 100;
            taskSpeedMultiplier = 1 + taskSpeedVal;
          } else if (taskSpeedVal > 1 && taskSpeedVal < 3) {
            taskSpeedMultiplier = taskSpeedVal;
            taskSpeedPercent = (taskSpeedVal - 1) * 100;
          } else if (taskSpeedVal >= 3 && taskSpeedVal <= 100) {
            taskSpeedPercent = taskSpeedVal;
            taskSpeedMultiplier = 1 + taskSpeedVal / 100;
          } else {
            taskSpeedMultiplier = taskSpeedVal;
            taskSpeedPercent = (taskSpeedVal - 1) * 100;
          }
        }
      }

      // 每小时动作数（包含工具缩减动作时间）
      const baseTimePerActionSec = action.baseTimeCost / 1000000000;

      // 计算缩减后的时间：(基础时间 / (1 + 总速度加成)) / 任务速度加成
      let calculatedTime = baseTimePerActionSec / (1 + totalSpeedBuff / 100) / taskSpeedMultiplier;

      // 新增：设置最低动作为 3 秒 (3s Cap)
      const actualTimePerActionSec = Math.max(3, calculatedTime);

      // 计算每小时动作数：(3600 / 实际单次秒数) * (1 + 效率加成)
      const actionPerHour = 3600 / actualTimePerActionSec * (1 + totalEffBuff / 100);

      // 每小时支出
      const expendPerHour = totalResourcesPricePerAction[buyMode] * actionPerHour + drinksConsumedHourAskPrice[buyMode];

      // --- 新增：每小时经验值计算 ---
      // 1. 获取基础经验值
      const baseExpGain = action.experienceGain?.value ?? 0;
      // 2. 计算总 Wisdom 加成 (加法堆叠) 与独立 Action Experience 加成 (与 Wisdom 乘算)
      const totalWisdomBuff = (teaBuffs.wisdom || 0) + (communityBuff.wisdom || 0) + (equipmentBuff.wisdom || 0) + (houseBuff.wisdom || 0) + (achievementBuff.wisdom || 0) + (personalBuff.wisdom || 0) + (mooPassBuff.wisdom || 0) + (guildBuff.wisdom || 0);
      const totalActionExpBuff = (teaBuffs.action_experience || 0) + (communityBuff.action_experience || 0) + (equipmentBuff.action_experience || 0) + (houseBuff.action_experience || 0) + (achievementBuff.action_experience || 0) + (personalBuff.action_experience || 0) + (mooPassBuff.action_experience || 0) + (guildBuff.action_experience || 0);

      // 3. 计算单次动作经验值：官方公式 (1 + Wisdom) * (1 + ActionExperience)；炼金失败获得 10% 经验；顿悟 Epiphany 再乘以 (1 + p/100)
      const expMultiplier = (1 + totalWisdomBuff / 100) * (1 + totalActionExpBuff / 100);
      const epiphanyMultiplier = 1 + effectiveEpiphany / 100;
      const rawExpPerAction = isAlchemy ? (alchemySuccessRate * baseExpGain + (1 - alchemySuccessRate) * 0.1 * baseExpGain) * expMultiplier : baseExpGain * expMultiplier;
      const baseExpPerAction = Math.round(rawExpPerAction * 10) / 10;
      const expPerAction = Math.round(rawExpPerAction * epiphanyMultiplier * 10) / 10;
      // 4. 计算每小时经验值
      const expPerHour = expPerAction * actionPerHour;
      const outputItems = [];
      // 基础产出
      let basicOutputValuationPerAction = {
        ask: 0,
        bid: 0,
        nonTaxAsk: 0,
        nonTaxBid: 0
      };
      let productionQuantityBuf = 1.0;
      let prosperityCoinsPerAction = 0;
      if (isProduction) {
        // 烹饪和冲泡技能支持美食(Gourmet)额外免费产出，炼金应用成功率期望产出，其他制造业产出固定为 100%
        const isGourmetSkill = actionType === '/action_types/cooking' || actionType === '/action_types/brewing';
        productionQuantityBuf = isGourmetSkill ? (100 + teaBuffs.gathering + (equipmentBuff.gathering || 0) + communityBuff.gathering + achievementBuff.gathering + personalBuff.gathering + guildBuff.gathering) / 100 : isAlchemy ? alchemySuccessRate : 1.0;
        let vendorValuePerAction = 0;
        for (const output of action.outputItems) {
          // 如果是转化动作且该产物是原料自身，则该产物已被用于抵扣原料消耗，产物列表中扣除抵扣部分以避免重复计算
          let effectiveCount = output.count;
          if (isAlchemy && action.subType === 'transmute' && output.itemHrid === action.targetItemHrid && sameItemOffsetRatio > 0) {
            effectiveCount = Math.max(0, output.count - (action.bulkMultiplier || 1) * sameItemOffsetRatio / (alchemySuccessRate || 1));
            if (effectiveCount <= 0) continue;
          }
          const valuation = getItemValuation(output.itemHrid, marketJson);
          const countWithMultiplier = effectiveCount * productionQuantityBuf;
          if (output.itemHrid === '/items/coin') {
            basicOutputValuationPerAction.nonTaxAsk += (valuation?.ask || 1) * countWithMultiplier;
            basicOutputValuationPerAction.nonTaxBid += (valuation?.bid || 1) * countWithMultiplier;
          } else {
            basicOutputValuationPerAction.ask += valuation.ask * countWithMultiplier;
            basicOutputValuationPerAction.bid += valuation.bid * countWithMultiplier;
          }
          outputItems.push({
            name: getItemName(output.itemHrid),
            ...valuation,
            count: countWithMultiplier
          });
          if (effectiveProsperity > 0) {
            const sellPrice = globals.initClientData_itemDetailMap?.[output.itemHrid]?.sellPrice || 0;
            vendorValuePerAction += countWithMultiplier * sellPrice;
          }
        }

        // 招财 (Prosperity) 特殊词条：仅奶酪锻造/制作/缝纫，有 p% 几率额外获得与产出物品商人价格等值的免税金币
        if (effectiveProsperity > 0 && vendorValuePerAction > 0) {
          prosperityCoinsPerAction = vendorValuePerAction * (effectiveProsperity / 100);
          basicOutputValuationPerAction.nonTaxAsk += prosperityCoinsPerAction;
          basicOutputValuationPerAction.nonTaxBid += prosperityCoinsPerAction;
          outputItems.push({
            itemHrid: '/items/coin',
            name: `${getItemName('/items/coin')} (${t('招财', 'Prosperity')})`,
            ask: 1,
            bid: 1,
            medianAsk: 1,
            medianBid: 1,
            count: prosperityCoinsPerAction,
            isNonTax: true,
            isProsperityCoin: true
          });
        }
      } else {
        const totalProcessingBuff = (teaBuffs.processing || 0) + (equipmentBuff.processing || 0) + (guildBuff.processing || 0) + (communityBuff.processing || 0) + (houseBuff.processing || 0) + (achievementBuff.processing || 0) + (personalBuff.processing || 0);
        const totalGatheringBuff = (teaBuffs.gathering || 0) + (equipmentBuff.gathering || 0) + (communityBuff.gathering || 0) + (achievementBuff.gathering || 0) + (personalBuff.gathering || 0) + (houseBuff.gathering || 0) + (guildBuff.gathering || 0);
        // 丰饶 (Abundance) 特殊词条：仅采集动作（挤奶/采摘/伐木），有 p% 几率使采集资源变为三倍
        const dropInfo = getDropTableInfomation(action.dropTable, marketJson, totalProcessingBuff, totalGatheringBuff, effectiveAbundance);
        basicOutputValuationPerAction.ask = dropInfo.ask || 0;
        basicOutputValuationPerAction.bid = dropInfo.bid || 0;
        outputItems.push(...(dropInfo.dropItems || []));
      }

      // --- 单件自用成本计算 (不计税率) ---
      // 基础制造技能产出固定为 100%，烹饪/冲泡技能享受美食家(Gourmet)额外免费产出加成
      const baseOutputCount = isProduction && action.outputItems?.[0]?.count ? action.outputItems[0].count : 1;
      const outputCountPerAction = isProduction ? baseOutputCount * (productionQuantityBuf || 1.0) : 1;
      const materialCostPerItem = totalResourcesPricePerAction[buyMode] / (outputCountPerAction || 1);
      const drinkCostPerItem = (actionPerHour > 0 ? drinksConsumedHourAskPrice[buyMode] / actionPerHour : 0) / (outputCountPerAction || 1);
      const costPerItem = materialCostPerItem + drinkCostPerItem;

      // 精华掉落 (Essence Find: 包含装备与公会加成)
      const sideOutputItems = [];
      if (prosperityCoinsPerAction > 0) {
        sideOutputItems.push({
          itemHrid: '/items/coin',
          name: `${getItemName('/items/coin')} (${t('招财', 'Prosperity')})`,
          ask: 1,
          bid: 1,
          medianAsk: 1,
          medianBid: 1,
          count: prosperityCoinsPerAction,
          isNonTax: true
        });
      }
      const essenceOutputValuationPerAction = Array.isArray(action?.essenceDropTable) ? getDropTableInfomation(action.essenceDropTable, marketJson) : {
        ask: 0,
        bid: 0
      };
      if (essenceOutputValuationPerAction.dropItems) {
        const quantityBuf = (100 + equipmentBuff.essence_find + guildBuff.essence_find) / 100;
        essenceOutputValuationPerAction.ask *= quantityBuf;
        essenceOutputValuationPerAction.bid *= quantityBuf;
        essenceOutputValuationPerAction.dropItems.forEach(item => {
          item.count *= quantityBuf;
          sideOutputItems.push({
            ...item,
            isNonTax: false
          });
        });
        outputItems.push(...essenceOutputValuationPerAction.dropItems);
      }

      // 稀有掉落 (Rare Find)
      const rareOutputValuationPerAction = Array.isArray(action?.rareDropTable) ? getDropTableInfomation(action.rareDropTable, marketJson) : {
        ask: 0,
        bid: 0
      };
      if (rareOutputValuationPerAction.dropItems) {
        const quantityBuf = (100 + houseBuff.rare_find + equipmentBuff.rare_find + achievementBuff.rare_find + personalBuff.rare_find + guildBuff.rare_find) / 100;
        rareOutputValuationPerAction.ask *= quantityBuf;
        rareOutputValuationPerAction.bid *= quantityBuf;
        rareOutputValuationPerAction.dropItems.forEach(item => {
          item.count *= quantityBuf;
          sideOutputItems.push({
            ...item,
            isNonTax: false
          });
        });
        outputItems.push(...rareOutputValuationPerAction.dropItems);
      }

      // 每小时产出 (非金币产出扣除 4% 市场税，直接金币产出 0% 税)
      const askTaxed = basicOutputValuationPerAction.ask + essenceOutputValuationPerAction.ask + rareOutputValuationPerAction.ask;
      const bidTaxed = basicOutputValuationPerAction.bid + essenceOutputValuationPerAction.bid + rareOutputValuationPerAction.bid;
      const outputPerHour = {
        ask: (askTaxed * 0.96 + basicOutputValuationPerAction.nonTaxAsk) * actionPerHour,
        bid: (bidTaxed * 0.96 + basicOutputValuationPerAction.nonTaxBid) * actionPerHour
      };

      // 更新各物品每小时的具体数量（独立克隆饮品条目，避免同一技能多个动作共享 baseCtx.drinkItems 发生 count 互相覆盖）
      inputItems.forEach(item => item.countPerHour = item.count * actionPerHour);
      const actionDrinkItems = drinkItems.map(item => ({
        ...item,
        count: actionPerHour > 0 ? item.countPerHour / actionPerHour : 0
      }));
      inputItems.push(...actionDrinkItems);
      outputItems.forEach(item => item.countPerHour = item.count * actionPerHour);

      // 每小时利润
      const profitPerHour = outputPerHour[sellMode] - expendPerHour;
      const profitPerDay = profitPerHour * 24;
      return applyProfitBookAvailability({
        actionNames: getActionName(action.hrid),
        scrollSimulationMissing: scrollSimulation.missing,
        actionHrid,
        skillHrid: action.levelRequirement?.skillHrid,
        // 新增：用于匹配经验条
        inputItems,
        outputItems,
        actionPerHour,
        expendPerHour,
        outputPerHour,
        profitPerHour,
        expPerHour,
        // 每小时经验
        expPerAction,
        // 单次动作经验（含顿悟期望）
        baseExpPerAction,
        // 单次常规经验（不含顿悟，与游戏面板一致）
        costPerItem,
        // 单件自用成本 (不计税率)
        materialCostPerItem,
        // 单件原料成本
        drinkCostPerItem,
        // 单件茶水成本
        primaryOutputCountPerAction: outputCountPerAction,
        productionQuantityBuf,
        artisanRate: teaBuffs.artisan || 0,
        drinksConsumedHourAskPrice: {
          ...drinksConsumedHourAskPrice
        },
        drinkItems: actionDrinkItems,
        sideOutputItems,
        baseTimePerActionSec,
        totalEffBuff,
        // 导出总效率用于后续阶梯计算
        totalWisdomBuff,
        totalActionExpBuff,
        levelEffBuff,
        teaBuffs,
        communityBuff,
        houseBuff,
        equipmentBuff: displayEquipmentBuff,
        talismanBuff: displayTalismanBuff,
        achievementBuff,
        personalBuff,
        mooPassBuff,
        guildBuff,
        profitPerDay,
        ProfitMargin: 100 * profitPerHour / (expendPerHour || 1),
        isInTaskList,
        taskSpeedPercent,
        isAlchemy,
        isCoinify: isAlchemy && action.subType === 'coinify',
        alchemySuccessRate,
        catalystMode,
        catalystName,
        catalystIcon,
        catalystBonusText,
        specialModifiers: {
          abundance: effectiveAbundance,
          prosperity: effectiveProsperity,
          invigoration: effectiveInvigoration,
          conservation: effectiveConservation,
          epiphany: effectiveEpiphany,
          prosperityCoinsPerAction
        }
      }, action, marketJson, { buyMode, sellMode });
    }

    // Automatic brewing cards use the upstream steady-state evaluator.
    // Only upgradeItemHrid is expanded; ordinary ingredients stay market inputs.
    function getBrewingProfitEntries(actions, marketJson, priceModes = {}, targetItemHrid = null) {
      const byItem = new Map();
      const results = new Map();
      for (const action of actions) {
        const output = action.outputItems?.[0];
        if (output?.itemHrid && output.count > 0) byItem.set(output.itemHrid, action);
      }
      const getStepResult = action => {
        if (!results.has(action.hrid)) results.set(action.hrid, ProfitCaculation(action, marketJson, true, priceModes));
        return results.get(action.hrid);
      };
      const entries = [];
      for (const action of actions) {
        if (targetItemHrid && action.outputItems?.[0]?.itemHrid !== targetItemHrid) continue;
        const single = getStepResult(action);
        entries.push({ action, chain: [action], result: single });
        const chain = [action];
        while (chain.length < 3) {
          const producer = byItem.get(chain[0].upgradeItemHrid);
          if (!producer || chain.some(step => step.hrid === producer.hrid)) break;
          chain.unshift(producer);
          const steps = chain.length;
          const plan = evaluateMultiStepPlan(action, {
            configId: `auto-brewing:${action.hrid}:${steps}`,
            configuredSteps: steps,
            effectiveMaxSteps: steps,
            maxPossibleSteps: getMaxStepsForAction(action.hrid, 'upgrade_only'),
            scope: 'upgrade_only',
            buySet: new Set(),
            buyMode: priceModes.buyMode || globals.profitSettings.materialPriceMode || 'bid',
            sellMode: priceModes.sellMode || globals.profitSettings.productPriceMode || 'ask',
            prodByItem: byItem,
            getStepResult,
            singleStepRes: single
          }, marketJson);
          if (!plan || plan.actualStepCount !== steps) continue;
          // Native plans are per final item. Keep the familiar tooltip unit of
          // one final-stage action, including its expected Gourmet output.
          const unitsPerCycle = single.primaryOutputCountPerAction;
          if (!(unitsPerCycle > 0)) continue;
          const actionPerHour = plan.unitsPerHour / unitsPerCycle;
          const scaleItems = items => items.map(item => ({ ...item, count: item.count * unitsPerCycle }));
          const baseExpPerCycle = plan.steps.reduce((sum, step) =>
            sum + getStepResult(globals.initClientData_actionDetailMap[step.actionHrid]).baseExpPerAction * step.actionsPerUnit * unitsPerCycle, 0);
          const result = {
            ...single,
            ...plan,
            isMultiStep: false,
            isAutomaticBrewing: true,
            stepCount: steps,
            actionNames: chain.map(step => getActionName(step.hrid)).join(' → '),
            actionPerHour,
            expPerAction: plan.expPerHour / actionPerHour,
            baseExpPerAction: baseExpPerCycle,
            inputItems: scaleItems(plan.inputItems),
            outputItems: scaleItems(plan.outputItems)
          };
          entries.push({ action, chain: [...chain], result });
        }
      }
      for (const entry of entries) applyProfitBookAvailability(entry.result, entry.action, marketJson, priceModes);
      markBestBrewingPlans(entries);
      return entries;
    }

    function getTaskHighlightStyle(result) {
      if (!result.isInTaskList) return '';
      // Use only actions actually executed by this plan, not the recipe's
      // possible ancestors. Depth 1 is the final action, 2 its input, etc.
      const taskSteps = Array.isArray(result.steps) ? result.steps.filter(step => step.isInTaskList) : null;
      if (taskSteps && !taskSteps.length) return '';
      const depth = taskSteps ? Math.min(...taskSteps.map(step => step.depth)) : 1;
      if (!Number.isFinite(depth) || depth < 1) return '';
      const alpha = Math.pow(0.65, depth - 1);
      return `outline: 2px solid rgba(255, 202, 40, ${alpha}); outline-offset: -2px; box-shadow: 0 0 6px rgba(255, 202, 40, ${0.7 * alpha});`;
    }

    function markBestBrewingPlans(entries) {
      const groups = new Map();
      for (const entry of entries) {
        const itemHrid = entry.action.outputItems?.[0]?.itemHrid;
        if (!itemHrid) continue;
        if (!groups.has(itemHrid)) groups.set(itemHrid, []);
        groups.get(itemHrid).push(entry.result);
      }
      for (const group of groups.values()) {
        // A lone recipe has no alternative to compare. Unknown simulated buffs
        // must not produce a misleading recommendation.
        if (group.length < 2 || group.some(result => result.marketUnavailableReason || result.scrollSimulationMissing?.length || !Number.isFinite(result.profitPerDay))) continue;
        const bestProfit = Math.max(...group.map(result => result.profitPerDay));
        const tolerance = Math.max(1e-6, Math.abs(bestProfit) * Number.EPSILON * 16);
        const comparison = group.map(result => ({
          steps: result.stepCount || 1,
          profitPerDay: result.profitPerDay,
          isBest: Math.abs(result.profitPerDay - bestProfit) <= tolerance
        })).sort((a, b) => a.steps - b.steps);
        for (const result of group) {
          result.brewingPlanComparison = comparison;
          result.isBestBrewingPlan = Math.abs(result.profitPerDay - bestProfit) <= tolerance;
        }
      }
    }

    const SUPPORTED_PRODUCTION_TYPES = new Set(['/action_types/cheesesmithing', '/action_types/crafting', '/action_types/tailoring', '/action_types/cooking', '/action_types/brewing']);
    let _cachedActionMapRef = null;
    let _productionByItemMap = null;

    /**
     * 构建 产出物品 HRID -> 唯一生产动作 的 O(1) 映射表（随 actionDetailMap 引用自动失效）
     */
    function getProductionActionByItemMap() {
      const actionMap = globals.initClientData_actionDetailMap;
      if (!actionMap || typeof actionMap !== 'object') return new Map();
      if (_cachedActionMapRef === actionMap && _productionByItemMap) {
        return _productionByItemMap;
      }
      const map = new Map();
      for (const action of Object.values(actionMap)) {
        if (!action || !action.hrid) continue;
        const isProd = action.function === '/action_functions/production' || SUPPORTED_PRODUCTION_TYPES.has(action.type) && Array.isArray(action.inputItems) && action.inputItems.length > 0;
        if (!isProd || !SUPPORTED_PRODUCTION_TYPES.has(action.type)) continue;
        const primaryOut = action.outputItems?.[0]?.itemHrid;
        if (primaryOut && !map.has(primaryOut)) {
          map.set(primaryOut, action);
        }
      }
      _productionByItemMap = map;
      _cachedActionMapRef = actionMap;
      return map;
    }
    function getSkillKeyFromActionType(actionTypeOrSkillHrid) {
      if (!actionTypeOrSkillHrid) return '';
      return String(actionTypeOrSkillHrid).replace('/action_types/', '').replace('/skills/', '').replace('/actions/', '').split('/')[0];
    }

    /**
     * 获取动作在指定展开范围下的所有可制造直接子项（去重，保留关系标记）
     */
    function getCraftableDirectChildren(action, scope, prodByItem) {
      const children = [];
      const seen = new Map();
      if (action.upgradeItemHrid && prodByItem.has(action.upgradeItemHrid)) {
        const entry = {
          itemHrid: action.upgradeItemHrid,
          action: prodByItem.get(action.upgradeItemHrid),
          relation: 'upgrade'
        };
        seen.set(action.upgradeItemHrid, entry);
        children.push(entry);
      }
      if (scope === 'with_materials' && Array.isArray(action.inputItems)) {
        for (const inp of action.inputItems) {
          if (!inp?.itemHrid || !prodByItem.has(inp.itemHrid)) continue;
          if (seen.has(inp.itemHrid)) {
            seen.get(inp.itemHrid).relation = 'upgrade+input';
          } else {
            const entry = {
              itemHrid: inp.itemHrid,
              action: prodByItem.get(inp.itemHrid),
              relation: 'input'
            };
            seen.set(inp.itemHrid, entry);
            children.push(entry);
          }
        }
      }
      return children;
    }

    /**
     * 计算某生产动作在指定范围下的最大可展开层数（深度 1 = 仅最终动作本身）
     */
    function getMaxStepsForAction(actionHrid, scope = 'upgrade_only') {
      const action = globals.initClientData_actionDetailMap?.[actionHrid];
      if (!action) return 1;
      const prodByItem = getProductionActionByItemMap();
      const targetItemHrid = action.outputItems?.[0]?.itemHrid;
      const dfs = (act, visited) => {
        const children = getCraftableDirectChildren(act, scope, prodByItem);
        let maxChildDepth = 0;
        for (const child of children) {
          if (visited.has(child.itemHrid)) continue;
          const nextVisited = new Set(visited);
          nextVisited.add(child.itemHrid);
          const d = dfs(child.action, nextVisited);
          if (d > maxChildDepth) maxChildDepth = d;
        }
        return 1 + maxChildDepth;
      };
      const initialVisited = new Set();
      if (targetItemHrid) initialVisited.add(targetItemHrid);
      return dfs(action, initialVisited);
    }

    /**
     * 为指定动作智能推荐默认展开范围：
     * - 若存在升级链（upgradeItemHrid 可制造，如工具/装备/护符/超级&究极茶咖啡）-> 默认 'upgrade_only'
     * - 否则（如咖啡箱/奶酪装备/腰带等）-> 默认 'with_materials'
     */
    function getDefaultScopeForAction(actionHrid) {
      return getMaxStepsForAction(actionHrid, 'upgrade_only') >= 2 ? 'upgrade_only' : 'with_materials';
    }

    /**
     * 获取全部具备多步前置的生产动作列表（用于设置页自动补全搜索）
     */
    function getMultiStepEligibleActions() {
      const prodByItem = getProductionActionByItemMap();
      const eligible = [];
      for (const action of prodByItem.values()) {
        const maxWithMat = getMaxStepsForAction(action.hrid, 'with_materials');
        if (maxWithMat >= 2) {
          eligible.push(action);
        }
      }
      return eligible;
    }

    /**
     * 生成步数预览摘要（用于设置页下拉选项与已选方案卡片）
     */
    function getStepChainPreview(actionHrid, steps, scope = 'upgrade_only') {
      const action = globals.initClientData_actionDetailMap?.[actionHrid];
      if (!action) return '';
      const prodByItem = getProductionActionByItemMap();
      const maxSteps = getMaxStepsForAction(actionHrid, scope);
      const effectiveSteps = !steps || steps <= 0 ? maxSteps : Math.min(maxSteps, Math.max(1, steps));
      const rootOutHrid = action.outputItems?.[0]?.itemHrid;
      const rootName = rootOutHrid ? getItemName(rootOutHrid) : getActionName(actionHrid);
      if (effectiveSteps <= 1) {
        return t(`仅单步 (${rootName})`, `Single step (${rootName})`);
      }

      // 仅升级链：清晰展示线性升级起点与终点
      if (scope === 'upgrade_only') {
        const chainNames = [rootName];
        let curAction = action;
        const visited = new Set(rootOutHrid ? [rootOutHrid] : []);
        let buyStartName = null;
        for (let depth = 1; depth < effectiveSteps; depth++) {
          const upHrid = curAction.upgradeItemHrid;
          if (!upHrid || !prodByItem.has(upHrid) || visited.has(upHrid)) break;
          visited.add(upHrid);
          chainNames.push(getItemName(upHrid));
          curAction = prodByItem.get(upHrid);
        }

        // 检查链路最上游是否还有未展开的升级底材需要从市场买
        if (curAction.upgradeItemHrid && prodByItem.has(curAction.upgradeItemHrid)) {
          buyStartName = getItemName(curAction.upgradeItemHrid);
        }
        const ordered = chainNames.reverse();
        const chainSummary = ordered.length <= 3 ? ordered.join(' → ') : `${ordered[0]} → … → ${ordered[ordered.length - 1]}`;
        if (buyStartName) {
          return `${t('买', 'Buy')} ${buyStartName} → ${chainSummary}`;
        }
        return `${t('从底材', 'From base')}: ${chainSummary}`;
      }

      // 含材料展开：找出在第 effectiveSteps 层截断处需要市场购买的中间品
      const cutoffBuyItems = new Set();
      const visited = new Set(rootOutHrid ? [rootOutHrid] : []);
      const walk = (act, depth) => {
        const children = getCraftableDirectChildren(act, 'with_materials', prodByItem);
        for (const child of children) {
          if (visited.has(child.itemHrid)) continue;
          if (depth >= effectiveSteps) {
            cutoffBuyItems.add(child.itemHrid);
          } else {
            const nextVisited = new Set(visited);
            nextVisited.add(child.itemHrid);
            walk(child.action, depth + 1);
          }
        }
      };
      walk(action, 1);
      if (cutoffBuyItems.size === 0) {
        return t(`从底层原料全链路 → ${rootName}`, `Full chain from raw → ${rootName}`);
      }
      const buyNames = [...cutoffBuyItems].map(h => getItemName(h));
      const headName = buyNames[0];
      const buyDesc = buyNames.length > 1 ? t(`买 ${headName} 等${buyNames.length}种`, `Buy ${headName} +${buyNames.length - 1}`) : `${t('买', 'Buy')} ${headName}`;
      return `${buyDesc} → … → ${rootName}`;
    }

    /**
     * 构建当前 steps 与 scope 覆盖的依赖树（供设置页节点微调复选框渲染）
     */
    function buildMultiStepRecipeTree(actionHrid, options = {}) {
      const action = globals.initClientData_actionDetailMap?.[actionHrid];
      const scope = options.scope === 'with_materials' ? 'with_materials' : 'upgrade_only';
      const maxSteps = getMaxStepsForAction(actionHrid, scope);
      const rawSteps = options.steps;
      const effectiveSteps = rawSteps === 0 || rawSteps === 'all' ? maxSteps : Math.min(maxSteps, Math.max(1, parseInt(rawSteps, 10) || 2));
      const buySet = new Set(Array.isArray(options.buyFromMarket) ? options.buyFromMarket : []);
      if (!action) {
        return {
          rootActionHrid: actionHrid,
          rootItemHrid: '',
          maxSteps: 1,
          effectiveSteps: 1,
          scope,
          children: []
        };
      }
      const prodByItem = getProductionActionByItemMap();
      const rootItemHrid = action.outputItems?.[0]?.itemHrid || '';
      const buildChildren = (parentAction, currentDepth, visited, ancestorBlocked) => {
        if (currentDepth >= effectiveSteps) return [];
        const direct = getCraftableDirectChildren(parentAction, scope, prodByItem);
        const nodes = [];
        for (const child of direct) {
          if (visited.has(child.itemHrid)) continue;
          const nextVisited = new Set(visited);
          nextVisited.add(child.itemHrid);
          const isBuyFromMarket = buySet.has(child.itemHrid);
          const isBlockedByAncestor = ancestorBlocked;
          const childSkillKey = getSkillKeyFromActionType(child.action.type);
          nodes.push({
            itemHrid: child.itemHrid,
            actionHrid: child.action.hrid,
            name: getItemName(child.itemHrid),
            skillKey: childSkillKey,
            skillName: getActionTypeDisplayName(childSkillKey),
            depth: currentDepth + 1,
            relation: child.relation,
            isBuyFromMarket,
            isBlockedByAncestor,
            children: buildChildren(child.action, currentDepth + 1, nextVisited, ancestorBlocked || isBuyFromMarket)
          });
        }
        return nodes;
      };
      const visited = new Set(rootItemHrid ? [rootItemHrid] : []);
      return {
        rootActionHrid: actionHrid,
        rootItemHrid,
        maxSteps,
        effectiveSteps,
        scope,
        children: buildChildren(action, 1, visited, false)
      };
    }
    function computeStepSideRevenuePerAction(stepRes, act, sellMode, marketJson) {
      let taxed = 0;
      let nonTax = 0;
      if (Array.isArray(stepRes.sideOutputItems)) {
        for (const side of stepRes.sideOutputItems) {
          const qty = side?.count || 0;
          if (!(qty > 0)) continue;
          const isNonTax = side.isNonTax === true || side.itemHrid === '/items/coin';
          if (isNonTax) nonTax += (side[sellMode] || side.ask || 1) * qty;else taxed += (side[sellMode] || 0) * qty;
        }
      }
      if (Array.isArray(act.outputItems) && act.outputItems.length > 1) {
        const qtyBuf = stepRes.productionQuantityBuf || 1;
        for (let i = 1; i < act.outputItems.length; i++) {
          const extraOut = act.outputItems[i];
          if (!extraOut?.itemHrid) continue;
          const val = getItemValuation(extraOut.itemHrid, marketJson) || {
            ask: 0,
            bid: 0
          };
          const qty = (extraOut.count || 1) * qtyBuf;
          if (extraOut.itemHrid === '/items/coin') nonTax += (val[sellMode] || 1) * qty;else taxed += (val[sellMode] || 0) * qty;
        }
      }
      return taxed * 0.96 + nonTax;
    }
    function canBuyIntermediateFromMarket(itemHrid, buyMode, marketJson) {
      if (!itemHrid) return false;
      const detail = globals.initClientData_itemDetailMap?.[itemHrid];
      if (detail && detail.isTradable === false) return false;
      const val = getItemValuation(itemHrid, marketJson);
      return Boolean(val && (val[buyMode] || 0) > 0);
    }

    /**
     * 内部评估核心：给定固定的 buySet 与 effectiveMaxSteps，计算稳态多步收益
     */
    function evaluateMultiStepPlan(rootAction, opts, marketJson) {
      const {
        configId,
        configuredSteps,
        effectiveMaxSteps,
        maxPossibleSteps,
        scope,
        buySet,
        buyMode,
        sellMode,
        prodByItem,
        getStepResult,
        singleStepRes
      } = opts;
      const targetItemHrid = rootAction.outputItems?.[0]?.itemHrid;
      if (!targetItemHrid) return null;

      // 汇总容器（均以“生产 1 个最终目标成品”为单位）
      const stepsMap = new Map(); // actionHrid -> step aggregate
      const rawMaterialsMap = new Map(); // itemHrid -> raw market input aggregate
      const drinksMap = new Map(); // itemHrid -> drink aggregate
      const sideOutputsMap = new Map(); // key -> side output aggregate (rare/essence/prosperity)
      const expBySkillMap = new Map(); // skillHrid -> exp aggregate

      let totalTimeHoursPerUnit = 0;
      let rawMaterialCostPerUnit = {
        ask: 0,
        bid: 0
      };
      let drinkCostPerUnit = {
        ask: 0,
        bid: 0
      };
      let sideTaxedOutputPerUnit = {
        ask: 0,
        bid: 0
      };
      let sideNonTaxOutputPerUnit = {
        ask: 0,
        bid: 0
      };
      let totalExpPerUnit = 0;
      let totalBaseExpPerUnit = 0;
      const addExternalRaw = (itemHrid, qty) => {
        if (!itemHrid || !(qty > 0)) return;
        const val = getItemValuation(itemHrid, marketJson) || {
          ask: 0,
          bid: 0,
          medianAsk: 0,
          medianBid: 0
        };
        rawMaterialCostPerUnit.ask += (val.ask || 0) * qty;
        rawMaterialCostPerUnit.bid += (val.bid || 0) * qty;
        let entry = rawMaterialsMap.get(itemHrid);
        if (!entry) {
          entry = {
            itemHrid,
            name: getItemName(itemHrid),
            ask: val.ask || 0,
            bid: val.bid || 0,
            medianAsk: val.medianAsk ?? 0,
            medianBid: val.medianBid ?? 0,
            count: 0,
            isDrink: false
          };
          rawMaterialsMap.set(itemHrid, entry);
        }
        entry.count += qty;
      };
      const addDrink = (drinkItem, qty) => {
        if (!drinkItem?.itemHrid || !(qty > 0)) return;
        let entry = drinksMap.get(drinkItem.itemHrid);
        if (!entry) {
          entry = {
            itemHrid: drinkItem.itemHrid,
            name: drinkItem.name || getItemName(drinkItem.itemHrid),
            ask: drinkItem.ask || 0,
            bid: drinkItem.bid || 0,
            medianAsk: drinkItem.medianAsk ?? 0,
            medianBid: drinkItem.medianBid ?? 0,
            count: 0,
            isDrink: true
          };
          drinksMap.set(drinkItem.itemHrid, entry);
        }
        entry.count += qty;
      };
      const addSideOutput = (sideItem, qty) => {
        if (!sideItem || !(qty > 0)) return;
        const isNonTax = sideItem.isNonTax === true || sideItem.itemHrid === '/items/coin';
        const key = `${sideItem.itemHrid || sideItem.name}|${isNonTax ? 'nontax' : 'tax'}`;
        if (isNonTax) {
          sideNonTaxOutputPerUnit.ask += (sideItem.ask || 1) * qty;
          sideNonTaxOutputPerUnit.bid += (sideItem.bid || 1) * qty;
        } else {
          sideTaxedOutputPerUnit.ask += (sideItem.ask || 0) * qty;
          sideTaxedOutputPerUnit.bid += (sideItem.bid || 0) * qty;
        }
        let entry = sideOutputsMap.get(key);
        if (!entry) {
          entry = {
            itemHrid: sideItem.itemHrid,
            name: sideItem.name || getItemName(sideItem.itemHrid),
            ask: sideItem.ask || 0,
            bid: sideItem.bid || 0,
            medianAsk: sideItem.medianAsk ?? 0,
            medianBid: sideItem.medianBid ?? 0,
            count: 0,
            isNonTax
          };
          sideOutputsMap.set(key, entry);
        }
        entry.count += qty;
      };
      const expandAction = (act, requiredOutputUnits, depth, visited) => {
        if (!(requiredOutputUnits > 0)) return;
        const stepRes = getStepResult(act);
        const primaryOutPerAct = stepRes.primaryOutputCountPerAction || act.outputItems?.[0]?.count || 1;
        const actionsNeeded = requiredOutputUnits / (primaryOutPerAct || 1);
        const stepActionPerHour = stepRes.actionPerHour || 0;
        const timeHours = stepActionPerHour > 0 ? actionsNeeded / stepActionPerHour : 0;
        totalTimeHoursPerUnit += timeHours;

        // 累加本步茶水成本与消耗量
        const stepDrinkCostAsk = (stepRes.drinksConsumedHourAskPrice?.ask || 0) * timeHours;
        const stepDrinkCostBid = (stepRes.drinksConsumedHourAskPrice?.bid || 0) * timeHours;
        drinkCostPerUnit.ask += stepDrinkCostAsk;
        drinkCostPerUnit.bid += stepDrinkCostBid;
        if (Array.isArray(stepRes.drinkItems)) {
          for (const d of stepRes.drinkItems) {
            addDrink(d, (d.countPerHour || 0) * timeHours);
          }
        }

        // 累加本步副产物（精华、稀有、招财金币）及可能存在的额外主产物
        if (Array.isArray(stepRes.sideOutputItems)) {
          for (const side of stepRes.sideOutputItems) {
            addSideOutput(side, (side.count || 0) * actionsNeeded);
          }
        }
        if (Array.isArray(act.outputItems) && act.outputItems.length > 1) {
          const qtyBuf = stepRes.productionQuantityBuf || 1;
          for (let i = 1; i < act.outputItems.length; i++) {
            const extraOut = act.outputItems[i];
            if (!extraOut?.itemHrid) continue;
            const val = getItemValuation(extraOut.itemHrid, marketJson) || {
              ask: 0,
              bid: 0,
              medianAsk: 0,
              medianBid: 0
            };
            addSideOutput({
              itemHrid: extraOut.itemHrid,
              name: getItemName(extraOut.itemHrid),
              ...val,
              isNonTax: extraOut.itemHrid === '/items/coin'
            }, (extraOut.count || 1) * qtyBuf * actionsNeeded);
          }
        }

        // 累加本步经验（按技能分类）
        const stepExp = (stepRes.expPerAction || 0) * actionsNeeded;
        const stepBaseExp = (stepRes.baseExpPerAction ?? stepRes.expPerAction ?? 0) * actionsNeeded;
        totalExpPerUnit += stepExp;
        totalBaseExpPerUnit += stepBaseExp;
        const skillHrid = act.experienceGain?.skillHrid || act.levelRequirement?.skillHrid || '';
        const skillKey = getSkillKeyFromActionType(act.type || skillHrid);
        const skillName = getActionTypeDisplayName(skillKey);
        if (skillHrid) {
          let expEntry = expBySkillMap.get(skillHrid);
          if (!expEntry) {
            expEntry = {
              skillHrid,
              skillKey,
              skillName,
              expPerUnit: 0,
              baseExpPerUnit: 0
            };
            expBySkillMap.set(skillHrid, expEntry);
          }
          expEntry.expPerUnit += stepExp;
          expEntry.baseExpPerUnit += stepBaseExp;
        }

        // 记录步骤聚合信息（同一动作在 DAG 中可能被多条分支共用，累加次数与耗时，保留最大深度便于拓扑排序）
        let stepEntry = stepsMap.get(act.hrid);
        if (!stepEntry) {
          stepEntry = {
            actionHrid: act.hrid,
            itemHrid: act.outputItems?.[0]?.itemHrid || '',
            name: getActionName(act.hrid),
            skillHrid: act.levelRequirement?.skillHrid || skillHrid,
            requiredLevel: act.levelRequirement?.level || 1,
            skillKey,
            skillName,
            depth,
            actionsPerUnit: 0,
            timeHoursPerUnit: 0,
            actionPerHour: stepActionPerHour,
            singleStepProfitPerDay: stepRes.profitPerDay || 0,
            hasLoadout: Boolean(globals.profitSettings?.actionTypeLoadoutMap?.[act.type]),
            isInTaskList: stepRes.isInTaskList,
            taskSpeedPercent: stepRes.taskSpeedPercent
          };
          stepsMap.set(act.hrid, stepEntry);
        }
        stepEntry.actionsPerUnit += actionsNeeded;
        stepEntry.timeHoursPerUnit += timeHours;
        if (depth > stepEntry.depth) stepEntry.depth = depth;

        // 递归处理依赖输入：
        // 1. upgradeItemHrid（固定 1 个，不受工匠茶影响）
        if (act.upgradeItemHrid) {
          const upHrid = act.upgradeItemHrid;
          const upQty = 1 * actionsNeeded;
          const canExpandUpgrade = depth < effectiveMaxSteps && prodByItem.has(upHrid) && !buySet.has(upHrid) && !visited.has(upHrid);
          if (canExpandUpgrade) {
            const nextVisited = new Set(visited);
            nextVisited.add(upHrid);
            expandAction(prodByItem.get(upHrid), upQty, depth + 1, nextVisited);
          } else {
            addExternalRaw(upHrid, upQty);
          }
        }

        // 2. inputItems（受工匠茶 artisan 节约影响）
        const artisanFactor = Math.max(0, 1 - (stepRes.artisanRate || 0) / 100);
        if (Array.isArray(act.inputItems)) {
          for (const inp of act.inputItems) {
            if (!inp?.itemHrid) continue;
            const inpQty = (inp.count || 0) * artisanFactor * actionsNeeded;
            if (!(inpQty > 0)) continue;
            const canExpandInput = scope === 'with_materials' && depth < effectiveMaxSteps && prodByItem.has(inp.itemHrid) && !buySet.has(inp.itemHrid) && !visited.has(inp.itemHrid);
            if (canExpandInput) {
              const nextVisited = new Set(visited);
              nextVisited.add(inp.itemHrid);
              expandAction(prodByItem.get(inp.itemHrid), inpQty, depth + 1, nextVisited);
            } else {
              addExternalRaw(inp.itemHrid, inpQty);
            }
          }
        }
      };
      const initialVisited = new Set([targetItemHrid]);
      expandAction(rootAction, 1, 1, initialVisited);
      if (!(totalTimeHoursPerUnit > 0)) return null;
      const unitsPerHour = 1 / totalTimeHoursPerUnit;
      const targetVal = getItemValuation(targetItemHrid, marketJson) || {
        ask: 0,
        bid: 0,
        medianAsk: 0,
        medianBid: 0
      };
      const isTargetCoin = targetItemHrid === '/items/coin';
      const targetTaxedAsk = isTargetCoin ? 0 : targetVal.ask || 0;
      const targetTaxedBid = isTargetCoin ? 0 : targetVal.bid || 0;
      const targetNonTaxAsk = isTargetCoin ? targetVal.ask || 1 : 0;
      const targetNonTaxBid = isTargetCoin ? targetVal.bid || 1 : 0;
      const materialCostPerItem = rawMaterialCostPerUnit[buyMode];
      const drinkCostPerItem = drinkCostPerUnit[buyMode];
      const costPerItem = materialCostPerItem + drinkCostPerItem;
      const expendPerHour = costPerItem * unitsPerHour;
      const outputPerHour = {
        ask: ((targetTaxedAsk + sideTaxedOutputPerUnit.ask) * 0.96 + targetNonTaxAsk + sideNonTaxOutputPerUnit.ask) * unitsPerHour,
        bid: ((targetTaxedBid + sideTaxedOutputPerUnit.bid) * 0.96 + targetNonTaxBid + sideNonTaxOutputPerUnit.bid) * unitsPerHour
      };
      const incomePerHour = outputPerHour[sellMode];
      const profitPerHour = incomePerHour - expendPerHour;
      const profitPerDay = profitPerHour * 24;
      const ProfitMargin = 100 * profitPerHour / (expendPerHour || 1);
      const expPerHour = totalExpPerUnit * unitsPerHour;
      const expBySkill = [...expBySkillMap.values()].map(s => ({
        ...s,
        expPerHour: s.expPerUnit * unitsPerHour,
        baseExpPerHour: s.baseExpPerUnit * unitsPerHour
      })).sort((a, b) => b.expPerHour - a.expPerHour);
      const steps = [...stepsMap.values()].sort((a, b) => b.depth - a.depth || b.timeHoursPerUnit - a.timeHoursPerUnit).map(s => ({
        ...s,
        actionsPerHour: s.actionsPerUnit * unitsPerHour,
        timeSharePercent: s.timeHoursPerUnit / totalTimeHoursPerUnit * 100
      }));
      const inputItems = [...[...rawMaterialsMap.values()].map(item => ({
        ...item,
        countPerHour: item.count * unitsPerHour
      })), ...[...drinksMap.values()].map(item => ({
        ...item,
        countPerHour: item.count * unitsPerHour
      }))];
      const outputItems = [{
        itemHrid: targetItemHrid,
        name: getItemName(targetItemHrid),
        ask: targetVal.ask || 0,
        bid: targetVal.bid || 0,
        medianAsk: targetVal.medianAsk ?? 0,
        medianBid: targetVal.medianBid ?? 0,
        count: 1,
        countPerHour: unitsPerHour,
        isPrimaryTarget: true
      }, ...[...sideOutputsMap.values()].map(item => ({
        ...item,
        countPerHour: item.count * unitsPerHour
      }))];
      const skillLevelMap = new Map();
      for (const s of globals.initCharacterData_characterSkills || []) {
        if (s?.skillHrid) skillLevelMap.set(s.skillHrid, s.level || 0);
      }
      const allLevelsMet = steps.every(s => !s.skillHrid || (skillLevelMap.get(s.skillHrid) || 0) >= (s.requiredLevel || 1));
      const singleStepProfitPerHour = singleStepRes?.profitPerHour || 0;
      const singleStepProfitPerDay = singleStepRes?.profitPerDay || 0;
      const profitDiffPerDay = profitPerDay - singleStepProfitPerDay;
      const singleStepCostPerItem = singleStepRes?.costPerItem || 0;
      return applyProfitBookAvailability({
        isMultiStep: true,
        configId,
        actionHrid: rootAction.hrid,
        targetItemHrid,
        actionNames: getActionName(rootAction.hrid),
        targetItemName: getItemName(targetItemHrid),
        skillHrid: rootAction.levelRequirement?.skillHrid,
        allLevelsMet,
        configuredSteps,
        effectiveSteps: effectiveMaxSteps,
        maxPossibleSteps,
        actualStepCount: steps.length,
        isInTaskList: steps.some(step => step.isInTaskList),
        scrollSimulationMissing: [...new Set(steps.flatMap(step => getStepResult(globals.initClientData_actionDetailMap[step.actionHrid]).scrollSimulationMissing || []))],
        scope,
        buyFromMarket: [...buySet],
        chainPreview: getStepChainPreview(rootAction.hrid, configuredSteps, scope),
        steps,
        inputItems,
        outputItems,
        unitsPerHour,
        totalTimeSecPerUnit: totalTimeHoursPerUnit * 3600,
        actionPerHour: unitsPerHour,
        expendPerHour,
        outputPerHour,
        incomePerHour,
        sellMode,
        buyMode,
        profitPerHour,
        profitPerDay,
        ProfitMargin,
        singleStepProfitPerHour,
        singleStepProfitPerDay,
        profitDiffPerDay,
        singleStepCostPerItem,
        costDiffPerItem: costPerItem - singleStepCostPerItem,
        expPerHour,
        expPerAction: Math.round(totalExpPerUnit * 10) / 10,
        baseExpPerAction: Math.round(totalBaseExpPerUnit * 10) / 10,
        expBySkill,
        costPerItem,
        materialCostPerItem,
        drinkCostPerItem,
        autoOptimize: false
      }, rootAction, marketJson, { buyMode, sellMode });
    }

    /**
     * 稳态多步生产收益核心计算（支持 autoOptimize 自动全局寻优推荐）
     * @param {object} config { id, actionHrid, steps, scope, buyFromMarket, autoOptimize }
     * @param {object} marketJson 市场行情对象
     */
    function calculateMultiStepProfit(config, marketJson, priceModes = {}) {
      if (!config?.actionHrid || !marketJson?.market) return null;
      const actionMap = globals.initClientData_actionDetailMap;
      const rootAction = actionMap?.[config.actionHrid];
      if (!rootAction) return null;
      const targetItemHrid = rootAction.outputItems?.[0]?.itemHrid;
      if (!targetItemHrid) return null;
      const buyMode = priceModes.buyMode || globals.profitSettings?.materialPriceMode || 'bid';
      const sellMode = priceModes.sellMode || globals.profitSettings?.productPriceMode || 'ask';
      const scope = config.scope === 'with_materials' ? 'with_materials' : 'upgrade_only';
      const maxPossibleSteps = getMaxStepsForAction(rootAction.hrid, scope);
      const configuredSteps = config.steps === 0 || config.steps === 'all' ? 0 : Math.max(1, parseInt(config.steps, 10) || 2);
      const effectiveMaxSteps = configuredSteps === 0 ? maxPossibleSteps : Math.min(maxPossibleSteps, configuredSteps);
      const prodByItem = getProductionActionByItemMap();
      const configId = config.id || `${rootAction.hrid}::${scope}::${configuredSteps}`;
      const stepCalcCache = new Map();
      const getStepResult = act => {
        let res = stepCalcCache.get(act.hrid);
        if (!res) {
          res = ProfitCaculation(act, marketJson, true, priceModes);
          stepCalcCache.set(act.hrid, res);
        }
        return res;
      };
      const singleStepRes = getStepResult(rootAction);
      const baseOpts = {
        configId,
        configuredSteps,
        effectiveMaxSteps,
        maxPossibleSteps,
        scope,
        buyMode,
        sellMode,
        prodByItem,
        getStepResult,
        singleStepRes
      };

      // 手动模式：严格按用户设置的 steps / scope / buyFromMarket 计算
      if (!config.autoOptimize) {
        const buySet = new Set(Array.isArray(config.buyFromMarket) ? config.buyFromMarket : []);
        return evaluateMultiStepPlan(rootAction, {
          ...baseOpts,
          buySet
        }, marketJson);
      }

      // --- 自动最优推荐模式（Dinkelbach 分数规划 + 树 DP + DAG 1-flip 坐标上升精修） ---
      const fullCraftPlan = evaluateMultiStepPlan(rootAction, {
        ...baseOpts,
        buySet: new Set()
      }, marketJson);
      if (!fullCraftPlan) return null;
      const singleStepPlan = evaluateMultiStepPlan(rootAction, {
        ...baseOpts,
        effectiveMaxSteps: 1,
        buySet: new Set()
      }, marketJson);

      // 收集当前步数与范围内所有可制造、且可在市场买到的中间品候选
      const reachableBuyableItems = new Set();
      const collectReachable = (act, depth, visited) => {
        if (depth >= effectiveMaxSteps) return;
        const children = getCraftableDirectChildren(act, scope, prodByItem);
        for (const child of children) {
          if (visited.has(child.itemHrid)) continue;
          if (canBuyIntermediateFromMarket(child.itemHrid, buyMode, marketJson)) {
            reachableBuyableItems.add(child.itemHrid);
          }
          const nextVisited = new Set(visited);
          nextVisited.add(child.itemHrid);
          collectReachable(child.action, depth + 1, nextVisited);
        }
      };
      collectReachable(rootAction, 1, new Set([targetItemHrid]));

      // 仅当目标所有直接前置均可市场购买时，singleStepPlan 才是合法候选（不可交易中间品必须自产）
      const directChildren = getCraftableDirectChildren(rootAction, scope, prodByItem);
      const canBuyAllDirect = directChildren.every(c => canBuyIntermediateFromMarket(c.itemHrid, buyMode, marketJson));
      let bestPlan = fullCraftPlan;
      if (canBuyAllDirect && singleStepPlan && singleStepPlan.profitPerHour > bestPlan.profitPerHour + 1e-6) {
        bestPlan = singleStepPlan;
      }
      if (effectiveMaxSteps >= 2 && reachableBuyableItems.size > 0) {
        // Dinkelbach 迭代：在给定时间机会成本 lambda（金币/小时）下，自底向上决策每个中间品“买”还是“自产”
        const solveSubtreeDP = (itemHrid, depth, visited, lambda) => {
          const buyVal = getItemValuation(itemHrid, marketJson)?.[buyMode] || 0;
          const buyable = canBuyIntermediateFromMarket(itemHrid, buyMode, marketJson);
          if (depth > effectiveMaxSteps || !prodByItem.has(itemHrid) || visited.has(itemHrid)) {
            return {
              effCost: buyVal,
              buyNodes: new Set()
            };
          }
          const act = prodByItem.get(itemHrid);
          const stepRes = getStepResult(act);
          const primaryOutPerAct = stepRes.primaryOutputCountPerAction || act.outputItems?.[0]?.count || 1;
          const timePerAct = stepRes.actionPerHour > 0 ? 1 / stepRes.actionPerHour : 0;
          const drinkPerAct = (stepRes.drinksConsumedHourAskPrice?.[buyMode] || 0) * timePerAct;
          const sideRevPerAct = computeStepSideRevenuePerAction(stepRes, act, sellMode, marketJson);
          const nextVisited = new Set(visited);
          nextVisited.add(itemHrid);
          let childrenEffCost = 0;
          const childBuyNodes = new Set();
          if (act.upgradeItemHrid) {
            const sub = solveSubtreeDP(act.upgradeItemHrid, depth + 1, nextVisited, lambda);
            childrenEffCost += sub.effCost;
            for (const b of sub.buyNodes) childBuyNodes.add(b);
          }
          const artisanFactor = Math.max(0, 1 - (stepRes.artisanRate || 0) / 100);
          if (Array.isArray(act.inputItems)) {
            for (const inp of act.inputItems) {
              if (!inp?.itemHrid) continue;
              const qty = (inp.count || 0) * artisanFactor;
              if (!(qty > 0)) continue;
              if (scope === 'with_materials' && depth < effectiveMaxSteps && prodByItem.has(inp.itemHrid) && !nextVisited.has(inp.itemHrid)) {
                const sub = solveSubtreeDP(inp.itemHrid, depth + 1, nextVisited, lambda);
                childrenEffCost += qty * sub.effCost;
                for (const b of sub.buyNodes) childBuyNodes.add(b);
              } else {
                const rawVal = getItemValuation(inp.itemHrid, marketJson)?.[buyMode] || 0;
                childrenEffCost += qty * rawVal;
              }
            }
          }
          const craftEffCost = (drinkPerAct + lambda * timePerAct - sideRevPerAct + childrenEffCost) / (primaryOutPerAct || 1);
          if (buyable && buyVal <= craftEffCost + 1e-9) {
            return {
              effCost: buyVal,
              buyNodes: new Set([itemHrid])
            };
          }
          return {
            effCost: craftEffCost,
            buyNodes: childBuyNodes
          };
        };
        let lambda = bestPlan.profitPerHour;
        const visitedSigs = new Set();
        for (let iter = 0; iter < 15; iter++) {
          const candidateBuySet = new Set();
          const rootVisited = new Set([targetItemHrid]);
          if (rootAction.upgradeItemHrid && prodByItem.has(rootAction.upgradeItemHrid)) {
            const sub = solveSubtreeDP(rootAction.upgradeItemHrid, 2, rootVisited, lambda);
            for (const b of sub.buyNodes) candidateBuySet.add(b);
          }
          if (scope === 'with_materials' && Array.isArray(rootAction.inputItems)) {
            for (const inp of rootAction.inputItems) {
              if (!inp?.itemHrid || !prodByItem.has(inp.itemHrid)) continue;
              const sub = solveSubtreeDP(inp.itemHrid, 2, rootVisited, lambda);
              for (const b of sub.buyNodes) candidateBuySet.add(b);
            }
          }
          const sig = [...candidateBuySet].sort().join('|');
          const candPlan = evaluateMultiStepPlan(rootAction, {
            ...baseOpts,
            buySet: candidateBuySet
          }, marketJson);
          if (candPlan && candPlan.profitPerHour > bestPlan.profitPerHour + 1e-6) {
            bestPlan = candPlan;
          }
          if (!candPlan || visitedSigs.has(sig) || Math.abs(candPlan.profitPerHour - lambda) < 1e-5) {
            break;
          }
          visitedSigs.add(sig);
          lambda = candPlan.profitPerHour;
        }

        // DAG 精修：对共享跨深度节点的极少数场景做最多 2 轮 1-flip 局部验证，确保全局最优
        const buyableList = [...reachableBuyableItems];
        if (buyableList.length <= 40) {
          let currentBuySet = new Set(bestPlan.actualStepCount === 1 ? directChildren.filter(c => canBuyIntermediateFromMarket(c.itemHrid, buyMode, marketJson)).map(c => c.itemHrid) : bestPlan.buyFromMarket);
          for (let pass = 0; pass < 2; pass++) {
            let improved = false;
            for (const hrid of buyableList) {
              const trial = new Set(currentBuySet);
              if (trial.has(hrid)) trial.delete(hrid);else trial.add(hrid);
              const trialPlan = evaluateMultiStepPlan(rootAction, {
                ...baseOpts,
                buySet: trial
              }, marketJson);
              if (trialPlan && trialPlan.profitPerHour > bestPlan.profitPerHour + 1e-4) {
                bestPlan = trialPlan;
                currentBuySet = trial;
                improved = true;
              }
            }
            if (!improved) break;
          }
        }
      }

      // 提炼真正生效的“建议市场购买中间品”清单（仅保留在最优方案外部原料中且属于当前范围可制造的中间品）
      const activeBuyItems = [];
      const seenBuy = new Set();
      for (const inp of bestPlan.inputItems || []) {
        if (inp.isDrink || !inp.itemHrid || seenBuy.has(inp.itemHrid)) continue;
        if (!reachableBuyableItems.has(inp.itemHrid)) continue;
        const prodAct = prodByItem.get(inp.itemHrid);
        if (!prodAct) continue;
        seenBuy.add(inp.itemHrid);
        const subStepRes = getStepResult(prodAct);
        activeBuyItems.push({
          itemHrid: inp.itemHrid,
          name: getItemName(inp.itemHrid),
          skillName: getActionTypeDisplayName(getSkillKeyFromActionType(prodAct.type)),
          buyPrice: inp[buyMode] || 0,
          singleStepProfitPerDay: subStepRes?.profitPerDay || 0
        });
      }
      let recommendationType = 'hybrid';
      if (bestPlan.actualStepCount <= 1) {
        recommendationType = 'single_step';
      } else if (activeBuyItems.length === 0 && bestPlan.actualStepCount >= fullCraftPlan.actualStepCount) {
        recommendationType = 'full_craft';
      }
      return {
        ...bestPlan,
        effectiveSteps: effectiveMaxSteps,
        buyFromMarket: activeBuyItems.map(x => x.itemHrid),
        autoOptimize: true,
        recommendationType,
        recommendedBuyItems: activeBuyItems,
        fullCraftProfitPerDay: fullCraftPlan.profitPerDay,
        fullCraftStepCount: fullCraftPlan.actualStepCount,
        profitVsFullCraftPerDay: bestPlan.profitPerDay - fullCraftPlan.profitPerDay,
        profitVsSingleStepPerDay: bestPlan.profitPerDay - (singleStepPlan?.profitPerDay ?? singleStepRes.profitPerDay)
      };
    }

    function getAlchemyRareDropTable(itemLevel, baseTimeCost = 20000000000) {
      const i = baseTimeCost / (8 * 3600 * 1000000000);
      let dropHrid = "/items/small_artisans_crate";
      let s = 0;
      if (itemLevel < 35) {
        dropHrid = "/items/small_artisans_crate";
        s = (itemLevel + 100) / 100;
      } else if (itemLevel < 70) {
        dropHrid = "/items/medium_artisans_crate";
        s = (itemLevel - 35 + 100) / 150;
      } else {
        dropHrid = "/items/large_artisans_crate";
        s = (itemLevel - 70 + 100) / 200;
      }
      return [{
        itemHrid: dropHrid,
        dropRate: i * s,
        minCount: 1,
        maxCount: 1
      }];
    }
    function getAlchemyEssenceDropTable(itemLevel, baseTimeCost = 20000000000) {
      return [{
        itemHrid: "/items/alchemy_essence",
        dropRate: baseTimeCost / (6 * 60 * 1000000000) * ((itemLevel + 100) / 100),
        minCount: 1,
        maxCount: 1
      }];
    }
    const cachedAlchemyActions = new Map();
    let cachedAlchemyItemMapRef = null;

    // 按动作类型缓存普通动作列表（随 actionDetailMap 引用变化自动刷新）
    let cachedActionsByType = null;
    let cachedActionDetailMapRef = null;
    function getActionsByType(actionType) {
      const actionDetailMap = globals.initClientData_actionDetailMap;
      if (!actionDetailMap) return [];
      if (cachedActionDetailMapRef !== actionDetailMap || !cachedActionsByType) {
        const grouped = new Map();
        for (const key in actionDetailMap) {
          // key 格式如 /actions/milking/cow -> 取出第 2 段作为 actionType
          if (key.startsWith('/actions/')) {
            const secondSlash = key.indexOf('/', 9);
            const typeName = secondSlash !== -1 ? key.slice(9, secondSlash) : key.slice(9);
            if (typeName) {
              let list = grouped.get(typeName);
              if (!list) {
                list = [];
                grouped.set(typeName, list);
              }
              list.push(actionDetailMap[key]);
            }
          }
        }
        cachedActionsByType = grouped;
        cachedActionDetailMapRef = actionDetailMap;
      }
      return cachedActionsByType.get(actionType) || [];
    }

    // 内存中保存收益计算结果对象，避免将数 MB 的 JSON 序列化塞入 DOM data-tooltip 属性中
    let actionResultStore = new Map();
    function getProfitResultByKey(key) {
      return key ? actionResultStore.get(key) || null : null;
    }
    const escapeHtml = str => {
      if (typeof str !== 'string') return '';
      return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
    };

    /**
     * 炼金子方案专属过滤判断（排除任务物品、护符、装备以及装备/护符等级筛选）
     */
    function shouldIncludeItemInAlchemySubtype(item, itemHrid, subSettings) {
      if (!item && !itemHrid) return false;
      const hrid = itemHrid || item?.hrid;
      // 默认排除任务专属物品、任务徽章、披风/斗篷、箭袋
      if (isSpecialExcludedAlchemyItem(hrid)) return false;
      const isCharm = isCharmItem(item, hrid);
      const isEquip = isEquipmentItem(item, hrid);
      if (isCharm || isEquip) {
        const levelFilter = subSettings ? subSettings.equipLevelFilter === true : false;
        const range = levelFilter ? parseLevelRange(subSettings?.equipLevelRange) : null;

        // 1. 护符处理（各类生产/战斗护符）
        if (isCharm) {
          // 等级筛选开启且区间有效时，同步对护符生效
          if (levelFilter && range) {
            const lvl = getItemEquipmentLevel(item);
            if (lvl < range.min || lvl > range.max) return false;
            return true;
          }
          // 未开启等级筛选时，遵循【排除护符】设置
          const banCharm = subSettings ? subSettings.banCharm !== false : globals.profitSettings?.alchemyBanCharm !== false;
          if (banCharm) return false;
          return true;
        }

        // 2. 装备处理（武器/防具/工具等）
        if (isEquip) {
          // 等级筛选开启且区间有效时，按等级区间过滤
          if (levelFilter && range) {
            const lvl = getItemEquipmentLevel(item);
            if (lvl < range.min || lvl > range.max) return false;
            return true;
          }
          // 未开启等级筛选时，遵循【排除装备】设置
          const banEq = subSettings ? subSettings.banEquipment !== false : globals.profitSettings?.alchemyBanEquipment !== false;
          if (banEq) return false;
          return true;
        }
      }
      return true;
    }
    function getAlchemyActions(subtype) {
      const coinifySettings = globals.profitSettings?.alchemyCoinify || {};
      const decomposeSettings = globals.profitSettings?.alchemyDecompose || {};
      const transmuteSettings = globals.profitSettings?.alchemyTransmute || {};
      const coinifyModes = Array.isArray(coinifySettings.catalysts) ? coinifySettings.catalysts : globals.profitSettings?.alchemyCoinifyCatalysts || ['none', 'specific', 'prime'];
      const decomposeModes = Array.isArray(decomposeSettings.catalysts) ? decomposeSettings.catalysts : globals.profitSettings?.alchemyDecomposeCatalysts || ['none', 'specific', 'prime'];
      const transmuteModes = Array.isArray(transmuteSettings.catalysts) ? transmuteSettings.catalysts : globals.profitSettings?.alchemyTransmuteCatalysts || ['none', 'specific', 'prime'];
      const coinifyKey = `${coinifySettings.banEquipment}_${coinifySettings.equipLevelFilter}_${coinifySettings.equipLevelRange}_${coinifySettings.banCharm}`;
      const decomposeKey = `${decomposeSettings.banEquipment}_${decomposeSettings.equipLevelFilter}_${decomposeSettings.equipLevelRange}_${decomposeSettings.banCharm}`;
      const transmuteKey = `${transmuteSettings.banEquipment}_${transmuteSettings.equipLevelFilter}_${transmuteSettings.equipLevelRange}_${transmuteSettings.banCharm}`;
      const itemDetailMap = globals.initClientData_itemDetailMap || {};
      if (cachedAlchemyItemMapRef !== itemDetailMap) {
        cachedAlchemyActions.clear();
        cachedAlchemyItemMapRef = itemDetailMap;
      }
      const cacheKey = `${subtype || 'all'}_${coinifyModes.join(',')}_${decomposeModes.join(',')}_${transmuteModes.join(',')}_${coinifyKey}_${decomposeKey}_${transmuteKey}`;
      if (cachedAlchemyActions.has(cacheKey)) {
        return cachedAlchemyActions.get(cacheKey);
      }
      if (cachedAlchemyActions.size > 16) {
        cachedAlchemyActions.clear();
      }
      const actions = [];
      for (const itemHrid in itemDetailMap) {
        const item = itemDetailMap[itemHrid];
        if (!item || !item.alchemyDetail) continue;
        const ad = item.alchemyDetail;
        const bulk = ad.bulkMultiplier || 1;
        const itemLevel = item.itemLevel || 1;
        const rareDrops = getAlchemyRareDropTable(itemLevel, 20000000000);
        const essenceDrops = getAlchemyEssenceDropTable(itemLevel, 20000000000);

        // 1. 点金 (Coinify)
        if (ad.isCoinifiable && (!subtype || subtype === 'coinify')) {
          if (shouldIncludeItemInAlchemySubtype(item, itemHrid, coinifySettings)) {
            for (const mode of coinifyModes) {
              const catalystIcon = mode === 'specific' ? 'catalyst_of_coinification' : mode === 'prime' ? 'prime_catalyst' : null;
              actions.push({
                hrid: `/actions/alchemy/coinify${itemHrid}#${mode}`,
                targetItemHrid: itemHrid,
                type: '/action_types/alchemy',
                actionTypeHrid: '/action_types/alchemy',
                category: '/action_categories/alchemy/coinify',
                subType: 'coinify',
                catalystMode: mode,
                catalystIcon: catalystIcon,
                bulkMultiplier: bulk,
                baseTimeCost: 20000000000,
                baseSuccessRate: 0.70,
                levelRequirement: {
                  skillHrid: '/skills/alchemy',
                  level: itemLevel
                },
                experienceGain: {
                  value: Math.round(1.0 * (10 + itemLevel))
                },
                inputItems: [{
                  itemHrid: itemHrid,
                  count: bulk
                }],
                outputItems: [{
                  itemHrid: '/items/coin',
                  count: (item.sellPrice || 0) * 5 * bulk
                }],
                rareDropTable: rareDrops,
                essenceDropTable: essenceDrops
              });
            }
          }
        }

        // 2. 分解 (Decompose)
        if (Array.isArray(ad.decomposeItems) && ad.decomposeItems.length > 0 && (!subtype || subtype === 'decompose')) {
          if (shouldIncludeItemInAlchemySubtype(item, itemHrid, decomposeSettings)) {
            const feeCoin = 50 + 5 * itemLevel;
            for (const mode of decomposeModes) {
              const catalystIcon = mode === 'specific' ? 'catalyst_of_decomposition' : mode === 'prime' ? 'prime_catalyst' : null;
              actions.push({
                hrid: `/actions/alchemy/decompose${itemHrid}#${mode}`,
                targetItemHrid: itemHrid,
                type: '/action_types/alchemy',
                actionTypeHrid: '/action_types/alchemy',
                category: '/action_categories/alchemy/decompose',
                subType: 'decompose',
                catalystMode: mode,
                catalystIcon: catalystIcon,
                bulkMultiplier: bulk,
                baseTimeCost: 20000000000,
                baseSuccessRate: 0.60,
                levelRequirement: {
                  skillHrid: '/skills/alchemy',
                  level: itemLevel
                },
                experienceGain: {
                  value: Math.round(1.4 * (10 + itemLevel))
                },
                inputItems: [{
                  itemHrid: itemHrid,
                  count: bulk
                }, ...(feeCoin > 0 ? [{
                  itemHrid: '/items/coin',
                  count: feeCoin * bulk
                }] : [])],
                outputItems: ad.decomposeItems.map(d => ({
                  itemHrid: d.itemHrid,
                  count: (d.count || 1) * bulk
                })),
                rareDropTable: rareDrops,
                essenceDropTable: essenceDrops
              });
            }
          }
        }

        // 3. 转化 (Transmute)
        if (Array.isArray(ad.transmuteDropTable) && ad.transmuteDropTable.length > 0 && (!subtype || subtype === 'transmute')) {
          if (shouldIncludeItemInAlchemySubtype(item, itemHrid, transmuteSettings)) {
            const feeCoin = Math.max(Math.floor((item.sellPrice || 0) / 5), 50);
            for (const mode of transmuteModes) {
              const catalystIcon = mode === 'specific' ? 'catalyst_of_transmutation' : mode === 'prime' ? 'prime_catalyst' : null;
              actions.push({
                hrid: `/actions/alchemy/transmute${itemHrid}#${mode}`,
                targetItemHrid: itemHrid,
                type: '/action_types/alchemy',
                actionTypeHrid: '/action_types/alchemy',
                category: '/action_categories/alchemy/transmute',
                subType: 'transmute',
                catalystMode: mode,
                catalystIcon: catalystIcon,
                bulkMultiplier: bulk,
                baseTimeCost: 20000000000,
                baseSuccessRate: ad.transmuteSuccessRate || 0.60,
                levelRequirement: {
                  skillHrid: '/skills/alchemy',
                  level: itemLevel
                },
                experienceGain: {
                  value: Math.round(1.6 * (10 + itemLevel))
                },
                inputItems: [{
                  itemHrid: itemHrid,
                  count: bulk
                }, ...(feeCoin > 0 ? [{
                  itemHrid: '/items/coin',
                  count: feeCoin * bulk
                }] : [])],
                outputItems: ad.transmuteDropTable.map(d => ({
                  itemHrid: d.itemHrid,
                  count: (d.maxCount || 1) * bulk * (d.dropRate || 1)
                })),
                rareDropTable: rareDrops,
                essenceDropTable: essenceDrops
              });
            }
          }
        }
      }
      cachedAlchemyActions.set(cacheKey, actions);
      return actions;
    }
    function GenerateDom(marketJson) {
      if (!marketJson?.market) throw new Error("Market data unavailable");
      marketJson = createProfitMarketSnapshot(marketJson);
      clearProfitCalculationCache();
      const rawActionTypes = Array.isArray(globals.profitSettings?.actionCategories) ? globals.profitSettings.actionCategories.filter(Boolean) : [];
      if (rawActionTypes.length === 0) {
        actionResultStore = new Map();
        hasMissingScrollResults = false;
        return '<div class="p-3 text-center" style="color: #ffd54f; font-size: 0.9em;">📂 未开启任何动作分类，请在“收益设置”中勾选需要显示的分类</div>';
      }
      // 将「多步生产」分组置顶，方便第一时间查看自定义链路收益
      const actionTypes = rawActionTypes.includes('multi_step') ? ['multi_step', ...rawActionTypes.filter(cat => cat !== 'multi_step')] : rawActionTypes;
      const displayMode = globals.profitSettings?.displayMode || 'profit';
      const textColor = globals.profitSettings?.textColor || '#00ff00';
      const subCats = globals.profitSettings?.subCategories || [];

      // 预构建技能等级 Map，消除循环内 O(S) 的 Array.some 遍历
      const skillLevelMap = new Map();
      const charSkills = globals.initCharacterData_characterSkills;
      if (Array.isArray(charSkills)) {
        for (const s of charSkills) {
          if (s?.skillHrid) skillLevelMap.set(s.skillHrid, s.level || 0);
        }
      }

      // 预构建各制造大类允许的子分类 Set，消除循环内数组拼接和 indexOf
      const allowedCategoriesCache = new Map();
      const getAllowedCategorySet = type => {
        let set = allowedCategoriesCache.get(type);
        if (!set) {
          set = new Set(processingCategory[type]);
          for (const sc of subCats) set.add(sc);
          allowedCategoriesCache.set(type, set);
        }
        return set;
      };
      const nextResultStore = new Map();
      const actionTypesHtml = [];
      beginValuationCache(marketJson);
      try {
        for (const actionType of actionTypes) {
          if (actionType === 'multi_step') {
            const multiStepConfigs = Array.isArray(globals.profitSettings?.multiStepItems) ? globals.profitSettings.multiStepItems : [];
            if (multiStepConfigs.length === 0) continue;
            const msCards = [];
            for (const cfg of multiStepConfigs) {
              const result = calculateMultiStepProfit(cfg, marketJson);
              if (!result) continue;
              const rootAction = globals.initClientData_actionDetailMap?.[result.actionHrid];
              if (!rootAction) continue;
              const resultKey = `multi_step|${result.configId}`;
              nextResultStore.set(resultKey, result);
              const safeKey = escapeHtml(resultKey);
              const actionIconHref = getActionIconSvg(rootAction);
              let mainDisplayText = '';
              if (displayMode === 'exp') {
                const exp = result.expPerHour || 0;
                if (exp < 1000) mainDisplayText = Math.floor(exp).toString();else if (exp < 1000000) mainDisplayText = Math.floor(exp / 1000) + 'K';else if (exp < 1000000000) mainDisplayText = Math.floor(exp / 1000000) + 'M';else mainDisplayText = Math.floor(exp / 1000000000) + 'B';
              } else {
                mainDisplayText = result.marketUnavailableLabel || formatNumber(result.profitPerDay);
              }
              const isAuto = result.autoOptimize === true && !result.marketUnavailableReason;
              const stepBadgeText = isAuto ? result.recommendationType === 'single_step' ? globals.isZHInGameSetting ? '优·买' : 'Opt·1S' : `${globals.isZHInGameSetting ? '优' : '★'}·${result.actualStepCount}${globals.isZHInGameSetting ? '步' : 'S'}` : `${result.actualStepCount}${globals.isZHInGameSetting ? '步' : 'S'}`;
              const badgeBg = isAuto ? result.recommendationType === 'single_step' ? 'rgba(211, 84, 0, 0.92)' : 'rgba(27, 127, 58, 0.92)' : 'rgba(0, 123, 167, 0.9)';
              const outlineColor = isAuto ? 'rgba(85, 239, 196, 0.7)' : 'rgba(129, 236, 236, 0.55)';
              const taskBorderStyle = getTaskHighlightStyle(result);
              const stepBadgeHtml = `<div class="mwi-profit2-multistep-badge" style="position: absolute; bottom: 2px; left: 2px; padding: 0 3px; border-radius: 3px; background: ${badgeBg}; color: #e0f7fa; font-size: 9px; font-weight: bold; line-height: 13px; z-index: 3; pointer-events: none; text-shadow: none; box-shadow: 0 0 2px rgba(0,0,0,0.8);">${stepBadgeText}</div>`;
              const actionHtml = `<div class="Item_itemContainer__x7kH1" style="position: relative;"><div><div class="Item_item__2De2O Item_clickable__3viV6 MWIProfit2-item" style="${result.allLevelsMet ? "" : "background-color: var(--color-midnight-800);"} ${taskBorderStyle || `outline: 1px solid ${outlineColor}; outline-offset: -1px;`}" data-mwi-profit2-key="${safeKey}"><div class="Item_iconContainer__5z7j4"><svg role="img" aria-label="${escapeHtml(result.actionNames)}" class="Icon_icon__2LtL_" width="100%" height="100%"><use data-mwi-profit2-icon="1" href="${actionIconHref}"></use></svg></div>${stepBadgeHtml}<div class="mwi-profit2-text" style="z-index: 2; position: absolute; top: 2px; left: 2px; text-align: left; color: ${result.marketUnavailableReason && displayMode === 'profit' ? '#b0b7c3' : textColor}; text-shadow: 1px 1px 2px black, 0 0 1em black;">${mainDisplayText}</div><div class="Item_count__1HVvv">${profit2CardMargin(result)}</div></div></div></div>`;
              msCards.push({
                profitPerHour: result.marketUnavailableReason ? -Infinity : result.profitPerHour,
                expPerHour: result.expPerHour || 0,
                actionHtml
              });
            }
            if (msCards.length > 0) {
              if (displayMode === 'exp') msCards.sort((l, r) => r.expPerHour - l.expPerHour);else msCards.sort((l, r) => r.profitPerHour - l.profitPerHour);
              const actionTypeHtml = `<div><div class="Inventory_itemGrid__20YAH"><div class="Inventory_label__XEOAx"><span class="Inventory_categoryButton__35s1x">${ZHActionTypeNames[actionType]}</span></div>${msCards.map(v => v.actionHtml).join('')}</div></div>`;
              actionTypesHtml.push(actionTypeHtml);
            }
            continue;
          }
          let actions = [];
          let curSubSettings = null;
          const isAlchemyType = actionType.startsWith('alchemy');
          if (actionType === 'alchemy') {
            actions = getAlchemyActions(null);
          } else if (actionType === 'alchemy_coinify') {
            actions = getAlchemyActions('coinify');
            curSubSettings = globals.profitSettings?.alchemyCoinify;
          } else if (actionType === 'alchemy_decompose') {
            actions = getAlchemyActions('decompose');
            curSubSettings = globals.profitSettings?.alchemyDecompose;
          } else if (actionType === 'alchemy_transmute') {
            actions = getAlchemyActions('transmute');
            curSubSettings = globals.profitSettings?.alchemyTransmute;
          } else {
            actions = getActionsByType(actionType);
          }
          const alchemyHideNegativeProfit = curSubSettings ? curSubSettings.hideNegativeProfit !== false : globals.profitSettings?.alchemyHideNegativeProfit !== false;
          const alchemyMinProfitFilter = curSubSettings ? curSubSettings.minProfitFilter !== false : globals.profitSettings?.alchemyMinProfitFilter !== false;
          const alchemyMinProfitThreshold = ((curSubSettings ? curSubSettings.minProfitValue : globals.profitSettings?.alchemyMinProfitValue) ?? 10) * 1000000;
          const actionsHtmlResult = [];
          const actionPrefix = `/actions/${actionType}/`;
          const entries = actionType === 'brewing'
            ? getBrewingProfitEntries(actions, marketJson)
            : actions.map(action => ({ action }));
          for (const entry of entries) {
            const { action } = entry;
            if (!isAlchemyType && processingCategory[action.type]) {
              const allowedSet = getAllowedCategorySet(action.type);
              if (action?.category && !allowedSet.has(action.category)) continue;
            }
            const levelEngouth = (entry.chain || [action]).every(step => {
              const req = step.levelRequirement;
              return !req || (skillLevelMap.get(req.skillHrid) || 0) >= (req.level || 1);
            });
            const actionIconHref = getActionIconSvg(action);
            const result = entry.result || ProfitCaculation(action, marketJson, true);

            // 炼金动作：隐藏利润为负（亏损）的动作
            if (isAlchemyType && !result.marketUnavailableReason && alchemyHideNegativeProfit && (result.profitPerHour < 0 || result.profitPerDay < 0)) {
              continue;
            }

            // 炼金动作：排除日利润低于设定阈值（默认 10M）的动作
            if (isAlchemyType && !result.marketUnavailableReason && alchemyMinProfitFilter && result.profitPerDay < alchemyMinProfitThreshold) {
              continue;
            }

            // 将完整收益对象存入内存 Map，DOM 上仅保留极简 key，彻底消除海量 JSON 序列化与 DOM 膨胀
            const chainKey = result.stepCount > 1 ? `|${entry.chain.map(step => step.hrid).join('>')}` : '';
            const resultKey = `${actionType}|${action.hrid}${chainKey}`;
            nextResultStore.set(resultKey, result);
            const safeKey = escapeHtml(resultKey);
            let mainDisplayText = '';
            if (displayMode === 'exp') {
              const exp = result.expPerHour || 0;
              if (exp < 1000) {
                mainDisplayText = Math.floor(exp).toString();
              } else if (exp < 1000000) {
                mainDisplayText = Math.floor(exp / 1000) + 'K';
              } else if (exp < 1000000000) {
                mainDisplayText = Math.floor(exp / 1000000) + 'M';
              } else {
                mainDisplayText = Math.floor(exp / 1000000000) + 'B';
              }
            } else {
              mainDisplayText = result.marketUnavailableLabel || formatNumber(result.profitPerDay);
            }
            const taskBorderStyle = getTaskHighlightStyle(result);
            const autoBrewingBadge = result.stepCount > 1 ? `<div class="mwi-profit2-brewing-step-badge" style="position:absolute; bottom:2px; left:2px; z-index:3; ${BREWING_ACCENT_STYLE} font-size:14px; line-height:16px; font-weight:bold; pointer-events:none;">${result.stepCount}</div>` : '';
            const profitMarginStyle = result.isBestBrewingPlan ? ' style="color: #ffd700;"' : '';
            const catalystIcon = result.catalystIcon || action.catalystIcon;
            const catalystBadgeHtml = catalystIcon ? `<div class="mwi-profit2-catalyst-badge" style="position: absolute; bottom: 2px; left: 2px; width: 16px; height: 16px; z-index: 3; pointer-events: none; filter: drop-shadow(0 0 2px rgba(0,0,0,0.85));"><svg class="Icon_icon__2LtL_" width="100%" height="100%" viewBox="0 0 32 32"><use data-mwi-profit2-icon="1" href="${getSvg(catalystIcon)}"></use></svg></div>` : '';
            const actionHtml = `<div class="Item_itemContainer__x7kH1" style="position: relative;"><div><div class="Item_item__2De2O Item_clickable__3viV6 MWIProfit2-item" style="${levelEngouth ? "" : "background-color: var(--color-midnight-800);"} ${taskBorderStyle}" data-mwi-profit2-key="${safeKey}"><div class="Item_iconContainer__5z7j4"><svg role="img" aria-label="${escapeHtml(result.actionNames)}" class="Icon_icon__2LtL_" width="100%" height="100%"><use data-mwi-profit2-icon="1" href="${actionIconHref}"></use></svg></div>${catalystBadgeHtml}${autoBrewingBadge}<div class="mwi-profit2-text" style="z-index: 2; position: absolute; top: 2px; left: 2px; text-align: left; color: ${result.marketUnavailableReason && displayMode === 'profit' ? '#b0b7c3' : textColor}; text-shadow: 1px 1px 2px black, 0 0 1em black;">${mainDisplayText}</div><div class="Item_count__1HVvv"${profitMarginStyle}>${profit2CardMargin(result)}</div></div></div></div>`;
            actionsHtmlResult.push({
              profitPerHour: result.marketUnavailableReason ? -Infinity : result.profitPerHour,
              expPerHour: result.expPerHour || 0,
              actionHtml
            });
          }
          if (actionsHtmlResult.length === 0) continue;
          if (displayMode === 'exp') {
            actionsHtmlResult.sort((l, r) => r.expPerHour - l.expPerHour);
          } else {
            actionsHtmlResult.sort((l, r) => r.profitPerHour - l.profitPerHour);
          }
          const actionHtml = actionsHtmlResult.map(v => v.actionHtml);

          // 修改点：ZHActionTypeNames[actionType] 在 utils.js 中已通过 Proxy 自动处理国际化
          const actionTypeHtml = `<div><div class="Inventory_itemGrid__20YAH"><div class="Inventory_label__XEOAx"><span class="Inventory_categoryButton__35s1x">${ZHActionTypeNames[actionType]}</span></div>${actionHtml.join('')}</div></div>`;
          actionTypesHtml.push(actionTypeHtml);
        }

        // 渲染全部成功后原子替换内存结果表
        actionResultStore = nextResultStore;
        hasMissingScrollResults = [...nextResultStore.values()].some(result => result.scrollSimulationMissing?.length);
      } finally {
        endValuationCache();
      }
      return actionTypesHtml.join('');
    }

    const NATIVE_ITEM_TOOLTIP_SELECTOR = '[class*="ItemTooltipText_itemTooltipText__"]';
    const ITEM_PROFIT_BLOCK_CLASS = 'mwi-profit2-native-item-profit';
    const MARKET_CURRENT_ITEM_SELECTOR = '[class*="MarketplacePanel_currentItem__"]';
    const MARKET_PANEL_SELECTOR = '[class*="MarketplacePanel_marketplacePanel__"]';
    const MARKET_INFO_SELECTOR = '[class*="MarketplacePanel_infoContainer__"]';
    const MARKET_ITEM_PROFIT_CLASS = 'mwi-profit2-market-item-profit';
    const marketItemProfitHosts = new Map();
    let marketItemProfitResizeObserver = null;
    const nativeItemProfitCache = new Map();
    let nativeItemProfitRefresh = null;

    function isNativeItemTooltip(el) {
      return el?.matches?.(NATIVE_ITEM_TOOLTIP_SELECTOR) &&
        !el.closest('[id*="profit-tooltip"], .income-panel, .mwi-profit2-panel');
    }
    function getHoverActionItemHrid(action) {
      if (action.targetItemHrid) return action.targetItemHrid;
      if (action.outputItems?.length) return action.outputItems[0].itemHrid;
      if (ACTION_ICON_ITEM_OVERRIDES[action.hrid]) return ACTION_ICON_ITEM_OVERRIDES[action.hrid];
      if (action.dropTable?.length === 1) return action.dropTable[0].itemHrid;
      return null;
    }
    function getNativeItemProfitCandidates(itemHrid, marketJson) {
      const settings = globals.profitSettings;
      const candidates = [];
      const seen = new Set();
      for (const category of settings.actionCategories || []) {
        if (category === 'multi_step') {
          for (const config of settings.multiStepItems || []) {
            const action = globals.initClientData_actionDetailMap[config.actionHrid];
            if (action?.outputItems?.[0]?.itemHrid === itemHrid) candidates.push({ action, config });
          }
          continue;
        }
        const isAlchemy = category.startsWith('alchemy');
        const subtype = category.startsWith('alchemy_') ? category.slice(8) : null;
        const actions = isAlchemy ? getAlchemyActions(subtype) : getActionsByType(category);
        for (const action of actions) {
          if (getHoverActionItemHrid(action) !== itemHrid || seen.has(action.hrid)) continue;
          if (!isAlchemy && processingCategory[action.type] && action.category &&
              ![...processingCategory[action.type], ...(settings.subCategories || [])].includes(action.category)) continue;
          if (isAlchemy) {
            const subSettings = subtype ? settings[`alchemy${subtype[0].toUpperCase()}${subtype.slice(1)}`] : null;
            const filter = subSettings || {
              hideNegativeProfit: settings.alchemyHideNegativeProfit,
              minProfitFilter: settings.alchemyMinProfitFilter,
              minProfitValue: settings.alchemyMinProfitValue
            };
            // Match card visibility using the panel's current mode. The two
            // quoted scenarios below never alter that mode or its settings.
            const current = ProfitCaculation(action, marketJson, true);
            if (!current.marketUnavailableReason && filter.hideNegativeProfit !== false && current.profitPerDay < 0) continue;
            if (!current.marketUnavailableReason && filter.minProfitFilter !== false && current.profitPerDay < (filter.minProfitValue ?? 10) * 1000000) continue;
          }
          seen.add(action.hrid);
          if (category === 'brewing' && candidates.some(candidate => candidate.brewingActions === actions)) continue;
          candidates.push({ action, brewingActions: category === 'brewing' ? actions : null, isAlchemy });
        }
      }
      return candidates;
    }
    function formatNativeItemProfit(itemHrid, orderBookState = null) {
      orderBookState = orderBookState || knownProfitBooks.get(itemHrid) || null;
      const item = globals.initClientData_itemDetailMap[itemHrid];
      if (!item || item.equipmentDetail || ['/item_categories/equipment', '/item_categories/charm'].includes(item.categoryHrid)) return '';
      const cachedMarketJson = globals.freshnessMarketJson;
      if (!cachedMarketJson?.market || !globals.characterId || !globals.initCharacterData_characterSkills?.length) return '';
      // Keep live empty/loading books separate from the general valuation cache.
      const cacheKey = JSON.stringify([itemHrid, orderBookState]);
      if (nativeItemProfitCache.has(cacheKey)) return nativeItemProfitCache.get(cacheKey);
      // Overlay only the currently viewed item, on a private market object.
      // Ingredient valuations and explicit custom prices keep their usual rules.
      const marketJson = createProfitMarketSnapshot(cachedMarketJson, itemHrid, orderBookState);
      clearProfitCalculationCache();
      beginValuationCache(marketJson);
      let html = '';
      try {
        const candidates = getNativeItemProfitCandidates(itemHrid, marketJson);
        if (!candidates.length) {
          if (nativeItemProfitCache.size >= 80) nativeItemProfitCache.clear();
          nativeItemProfitCache.set(cacheKey, '');
          return '';
        }
        const groups = [
          { sellMode: 'ask', label: t('高买高卖', 'Buy Ask / Sell Ask') },
          { sellMode: 'bid', label: t('高买低卖', 'Buy Ask / Sell Bid') }
        ];
        const missing = new Set();
        const columns = groups.map(group => {
          // Snapshot valuation may substitute a vendor/official value for a
          // missing quote. It cannot stand in for orders in the current book.
          if (orderBookState && orderBookState[group.sellMode] !== true) {
            const notice = orderBookState[group.sellMode] === false
              ? group.sellMode === 'bid' ? t('无买单，无法估算', 'No buy orders; unavailable') : t('无卖单，无法估算', 'No sell orders; unavailable')
              : t('盘口未就绪，暂不估算', 'Order book pending; unavailable');
            return `<div class="mwi-profit2-native-profit-column"><div class="mwi-profit2-native-profit-heading">${group.label}</div><div class="mwi-profit2-native-profit-row">${notice}</div></div>`;
          }
          if (orderBookState && !(orderBookState.quotes?.[group.sellMode] > 0)) {
            return `<div class="mwi-profit2-native-profit-column"><div class="mwi-profit2-native-profit-heading">${group.label}</div><div class="mwi-profit2-native-profit-row">${t('当前报价未确认，暂不估算', 'Current quote unconfirmed; unavailable')}</div></div>`;
          }
          const priceModes = { buyMode: 'ask', sellMode: group.sellMode };
          const rows = [];
          for (const candidate of candidates) {
            const { action, config, brewingActions, isAlchemy } = candidate;
            const results = config ? [calculateMultiStepProfit(config, marketJson, priceModes)] : brewingActions
              ? getBrewingProfitEntries(brewingActions, marketJson, priceModes, itemHrid).map(entry => entry.result)
              : [ProfitCaculation(action, marketJson, true, priceModes)];
            for (const result of results) {
              if (!result || !Number.isFinite(result.profitPerDay)) continue;
              for (const notice of result.scrollSimulationMissing || []) missing.add(notice);
              const steps = result.actualStepCount || result.stepCount || 1;
              const alchemyLabel = isAlchemy ? ({ coinify: t('点金', 'Coinify'), decompose: t('分解', 'Decompose'), transmute: t('转化', 'Transmute') })[action.subType] : '';
              const label = isAlchemy ? `${alchemyLabel} · ${result.catalystName || t('无催化剂', 'No catalyst')}`
                : config ? t('自选', 'Custom') : '';
              const missingInputQuote = result.marketUnavailableReason;
              rows.push({ label, steps, title: result.actionNames, profit: missingInputQuote ? null : result.profitPerDay,
                unavailable: missingInputQuote,
                missing: result.scrollSimulationMissing?.length > 0 });
            }
          }
          rows.sort((a, b) => (b.profit ?? -Infinity) - (a.profit ?? -Infinity));
          if (!rows.length) return '';
          const best = rows[0].profit;
          const complete = rows.every(row => !row.missing && !row.unavailable);
          const showStepBadges = rows.some(row => row.steps > 1);
          const tolerance = Math.max(1e-6, Math.abs(best) * Number.EPSILON * 16);
          return `<div class="mwi-profit2-native-profit-column"><div class="mwi-profit2-native-profit-heading">${group.label}</div>${rows.map(row => {
            const optimal = complete && Math.abs(row.profit - best) <= tolerance;
            const title = escapeHtml(row.unavailable ? row.title : `${row.title} · ${Math.round(row.profit).toLocaleString()}/${t('天', 'day')}`);
            const stepTitle = escapeHtml(`${row.steps}${t('步', '-step')}`);
            const badge = showStepBadges ? `<span class="mwi-profit2-native-profit-step" role="img" aria-label="${stepTitle}" title="${stepTitle}">${row.steps}</span>` : '';
            return `<div class="mwi-profit2-native-profit-row${optimal ? ' mwi-profit2-native-profit-best' : ''}" title="${title}">${row.label ? `<span class="mwi-profit2-native-profit-label">${escapeHtml(row.label)}</span>` : ''}<span class="mwi-profit2-native-profit-value">${badge}<span>${row.unavailable ? escapeHtml(row.unavailable) : formatNumber(row.profit)}</span></span></div>`;
          }).join('')}</div>`;
        }).filter(Boolean);
        if (columns.length) html = `<div class="mwi-profit2-native-profit-heading">${t('日利 · 收益2', 'Profit/day · Profit 2')}</div><div class="mwi-profit2-native-profit-grid">${columns.join('')}</div>${missing.size ? `<div style="margin-top:4px; color:#ffd54f;">${t('部分卷轴数据未就绪，暂按当前状态', 'Some scroll data unavailable; using current state')}</div>` : ''}`;
      } finally {
        endValuationCache();
      }
      if (nativeItemProfitCache.size >= 80) nativeItemProfitCache.clear();
      nativeItemProfitCache.set(cacheKey, html);
      return html;
    }
    function syncNativeItemTooltipIdentities(tips, marketItems = []) {
      for (const tip of tips) delete tip.dataset.mwiProfit2TooltipItem;
      for (const host of marketItems) delete host.dataset.mwiProfit2MarketItem;
      ensurePageBridge();
      const root = document.documentElement;
      delete root.dataset.mwiProfit2ItemTooltipsAck;
      try {
        const page = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
        if (typeof page.__MWIProfitPanel2_BridgeV3?.exportItemTooltipsToDom === 'function') {
          page.__MWIProfitPanel2_BridgeV3.exportItemTooltipsToDom();
          return;
        }
        page.document.dispatchEvent(new page.Event('mwi-profit2:get-item-tooltips-v7'));
      } catch (_) {}
      if (root.dataset.mwiProfit2ItemTooltipsAck !== 'ok') {
        const runner = document.createElement('script');
        runner.textContent = 'window.__MWIProfitPanel2_BridgeV3?.exportItemTooltipsToDom?.();';
        (document.head || root).appendChild(runner);
        runner.remove();
      }
    }
    function readNativeItemTooltipIdentity(tip) {
      try {
        const identity = JSON.parse(tip.dataset.mwiProfit2TooltipItem || 'null');
        if (identity?.itemHrid && Number.isFinite(identity.enhancementLevel)) return identity;
      } catch (_) {}
      // If the page bridge is unavailable, require an exact, unique native
      // title match. Never infer HRIDs from a partial name or a hovered icon.
      const title = tip.querySelector('[class*="ItemTooltipText_name__"]');
      const name = title?.firstElementChild?.textContent?.trim();
      if (!name) return null;
      const matches = Object.keys(globals.initClientData_itemDetailMap).filter(hrid => getItemName(hrid) === name);
      if (matches.length !== 1) return null;
      const levelText = title.children[1]?.textContent?.trim();
      if (levelText && !/^\+\d+$/.test(levelText)) return null;
      return { itemHrid: matches[0], enhancementLevel: levelText ? Number(levelText.slice(1)) : 0 };
    }
    function formatProfitBookPrice(price) {
      if (price < 1e5) return { label: String(Math.floor(price)), quantum: 1 };
      const [unit, suffix] = price < 1e7 ? [1e3, 'K'] : price < 1e10 ? [1e6, 'M'] : price < 1e13 ? [1e9, 'B'] : [1e12, 'T'];
      const scaled = price / unit;
      const quantum = unit / 10 ** (scaled < 100 ? 2 : scaled < 1000 ? 1 : 0);
      return { label: `${Math.floor(price / quantum) * quantum / unit}${suffix}`, quantum };
    }
    function profitBookShortPriceRange(label) {
      const clean = String(label || '').replace(/[,\s\u00a0\u202f]/g, '').toUpperCase();
      const short = clean.match(/^(\d+(?:\.\d+)?)([KMBT])$/);
      if (!short) return null;
      const exponent = { K: 3, M: 6, B: 9, T: 12 }[short[2]];
      const low = Number(`${short[1]}e${exponent}`);
      if (!Number.isSafeInteger(low) || low < 2 || low > 1e12) return null;
      const format = formatProfitBookPrice(low);
      // Match the native truncation precision, including suppressed trailing
      // zeroes: 150K means [150000,150100), not [150000,151000).
      if (format.label !== clean) return null;
      return { low, upper: low + format.quantum, label: clean };
    }
    function resolveProfitBookShortPrice(label, enhancementLevel) {
      // Daily-profit models cover ordinary items only. Never infer their
      // prices using an unknown or enhanced item's tick schedule.
      if (enhancementLevel !== 0) return null;
      const range = profitBookShortPriceRange(label);
      if (!range) return null;
      const gap = PRICES.binGap(range.low, false);
      const first = Math.ceil(range.low / gap) * gap;
      const nextGap = PRICES.binGap(first + 1, false);
      const next = Math.ceil((first + 1) / nextGap) * nextGap;
      if (first < range.low || first >= range.upper || first > 1e12 || next < range.upper ||
          formatProfitBookPrice(first).label !== range.label) return null;
      return first;
    }
    function readProfitBookPrice(cell, enhancementLevel) {
      const nodes = cell ? [cell, ...cell.querySelectorAll('[title], [aria-label], [data-price]')] : [];
      const values = nodes.flatMap(node => [node.getAttribute('title'), node.getAttribute('aria-label'), node.getAttribute('data-price')]);
      const price = cell?.querySelector('[class*="MarketplacePanel_price__"]') || cell;
      const labels = [price?.textContent, cell?.textContent];
      values.push(...labels);
      for (const value of values) {
        const clean = String(value || '').replace(/[,\s\u00a0\u202f]/g, '');
        if (/^\d+$/.test(clean) && Number.isSafeInteger(Number(clean)) && Number(clean) > 0) return Number(clean);
      }
      for (const label of labels) {
        const recovered = resolveProfitBookShortPrice(label, enhancementLevel);
        if (recovered !== null) return recovered;
      }
      return null;
    }
    function profitBookPriceMatchesLabel(price, label) {
      if (!(Number.isFinite(price) && price > 0) || !label) return false;
      const clean = label.replace(/[,\s\u00a0\u202f]/g, '');
      if (/^\d+(?:\.\d+)?$/.test(clean)) return Number(clean) === price;
      const range = profitBookShortPriceRange(clean);
      return !!range && price >= range.low && price < range.upper && formatProfitBookPrice(price).label === range.label;
    }
    function readRenderedMarketBookState(host, enhancementLevel) {
      const panel = host.closest('[class*="MarketplacePanel_marketListings__"]') || host.closest(MARKET_PANEL_SELECTOR);
      // undefined means this side has no rendered ladder. null means a ladder
      // exists but its rows are not confirmed; neither one means an empty book.
      const state = { ask: undefined, bid: undefined, quotes: { ask: null, bid: null }, labels: { ask: null, bid: null } };
      if (!panel) return state;
      const hasNativeClass = (el, key) => [...(el?.classList || [])].some(name => name.startsWith(`MarketplacePanel_${key}__`));
      const text = el => (el?.textContent || '').replace(/[\s\u00a0\u202f]+/g, ' ').trim();
      for (const table of panel.querySelectorAll('table')) {
        if (table.closest('[class*="MarketplacePanel_marketListings__"]') !== host.closest('[class*="MarketplacePanel_marketListings__"]')) continue;
        const header = table.tHead?.rows[0] || [...table.rows].find(row => row.querySelector('th'));
        if (!header) continue;
        const labels = [...header.cells].map(text);
        const askColumn = labels.findIndex(label => /出售价|出售價|出售价格|出售價格|卖出价|賣出價|卖价|賣價|ask\s*price|sell\s*price/i.test(label));
        const bidColumn = labels.findIndex(label => /收购价|收購價|收购价格|收購價格|收单价|收單價|买入价|買入價|买价|買價|bid\s*price|buy\s*price/i.test(label));
        // Enhancement summaries contain both prices and are not order books.
        if (askColumn >= 0 && bidColumn >= 0) continue;
        const side = askColumn >= 0 ? 'ask' : bidColumn >= 0 ? 'bid'
          : hasNativeClass(header, 'asks') ? 'ask' : hasNativeClass(header, 'bids') ? 'bid' : null;
        if (!side) continue;
        const priceColumn = askColumn >= 0 ? askColumn : bidColumn >= 0 ? bidColumn : 1;
        const quantityColumn = Math.max(0, labels.findIndex(label => /^(数量|數量|quantity)$/i.test(label)));
        const bodyRows = [...table.rows].filter(row => row !== header && !row.querySelector('th'));
        const specialRow = row => ['hiddenListing', 'hiddenListingsSeparator', 'outsideRangeSeparator'].some(key => hasNativeClass(row, key));
        const blank = bodyRows.every(row => !text(row) && !specialRow(row) &&
          !row.querySelector('button, [role="button"], input, img, svg, [class*="Button_button"]'));
        const orderRows = bodyRows.filter(row => {
          if (specialRow(row) || row.cells.length <= Math.max(priceColumn, quantityColumn) ||
              row.cells[priceColumn].colSpan !== 1 || row.cells[quantityColumn].colSpan !== 1) return false;
          const price = text(row.cells[priceColumn]).replace(/\s/g, '');
          return /^\d[\d,.]*[kmbt]?$/i.test(price) && Number.parseFloat(price.replace(/,/g, '')) > 0 &&
            /\d/.test(text(row.cells[quantityColumn])) &&
            !!row.querySelector('button, [role="button"], [class*="Button_button"]');
        });
        const value = orderRows.length ? true : blank ? false : null;
        const firstBodyRow = bodyRows.find(row => !specialRow(row) && text(row));
        const firstOrder = orderRows[0] === firstBodyRow ? orderRows[0] : null;
        const priceCell = firstOrder?.cells[priceColumn];
        const quote = readProfitBookPrice(priceCell, enhancementLevel);
        const label = text(priceCell);
        // Conflicting duplicate ladders are unknown, never an invented quote.
        const duplicate = state[side] !== undefined;
        state.quotes[side] = !duplicate || state.quotes[side] === quote ? quote : null;
        state.labels[side] = !duplicate || state.labels[side] === label ? label : null;
        state[side] = state[side] === undefined || state[side] === value ? value : null;
      }
      return state;
    }
    function readMarketItemProfitIdentity(host) {
      let bridgeIdentity = null;
      try {
        const identity = JSON.parse(host.dataset.mwiProfit2MarketItem || 'null');
        if (identity?.itemHrid && Number.isFinite(identity.enhancementLevel)) bridgeIdentity = identity;
      } catch (_) {}
      // Read only native item icons. If plugin controls introduce multiple
      // possible items, wait for the exact page bridge identity instead.
      const icons = [...host.querySelectorAll('[class*="Item_iconContainer__"] svg use')]
        .filter(icon => !icon.closest(`.${ITEM_PROFIT_BLOCK_CLASS}`));
      const items = new Map();
      for (const icon of icons) {
        const href = icon.getAttribute('href') || icon.getAttribute('xlink:href') || '';
        if (!href.includes('items_sprite.')) continue;
        const itemHrid = `/items/${href.split('#')[1] || ''}`;
        if (!globals.initClientData_itemDetailMap[itemHrid]) continue;
        const nativeItem = icon.closest('[class*="Item_item__"]');
        const level = nativeItem?.querySelector('[class*="Item_enhancementLevel__"]')?.textContent?.trim();
        if (level && !/^\+\s*\d+$/.test(level)) return null;
        const identity = { itemHrid, enhancementLevel: level ? Number(level.replace('+', '').trim()) : 0 };
        items.set(`${itemHrid}:${identity.enhancementLevel}`, identity);
      }
      // Bind rendered ladders to the item actually shown. A class instance can
      // already hold the next selection while React still displays the old one.
      const identity = items.size === 1 ? items.values().next().value : bridgeIdentity;
      if (!identity) return null;
      const sameBridgeItem = bridgeIdentity?.itemHrid === identity.itemHrid && bridgeIdentity?.enhancementLevel === identity.enhancementLevel;
      const orderBookState = { ask: null, bid: null, ...(sameBridgeItem ? bridgeIdentity.orderBookState : {}) };
      const bridgeQuotes = sameBridgeItem ? bridgeIdentity.orderBookQuotes || {} : {};
      orderBookState.quotes = { ask: null, bid: null };
      const rendered = readRenderedMarketBookState(host, identity.enhancementLevel);
      for (const side of ['ask', 'bid']) {
        // A rendered header plus empty body is a loaded empty side, even when
        // an old snapshot or inaccessible React state disagrees or is missing.
        if (rendered[side] !== undefined) orderBookState[side] = rendered[side];
        if (orderBookState[side] !== true) continue;
        if (rendered.quotes[side] > 0) orderBookState.quotes[side] = rendered.quotes[side];
        else if (rendered[side] === undefined || profitBookPriceMatchesLabel(bridgeQuotes[side], rendered.labels[side])) {
          if (Number.isFinite(bridgeQuotes[side]) && bridgeQuotes[side] > 0) orderBookState.quotes[side] = bridgeQuotes[side];
        }
      }
      const resolved = { ...identity, orderBookState };
      rememberRenderedProfitBook(host, resolved);
      return { ...resolved, orderBookState: knownProfitBooks.get(identity.itemHrid) || orderBookState };
    }
    function updateMarketItemProfitLayout(host, section) {
      const info = section.parentElement;
      if (!info?.matches(MARKET_INFO_SELECTOR)) return;
      const compact = info.getBoundingClientRect().width <= 640;
      const state = String(compact);
      if (info.dataset.mwiProfit2MarketCompact !== state) info.dataset.mwiProfit2MarketCompact = state;
    }
    function removeMarketItemProfit(host, section) {
      const info = section.parentElement;
      if (info?.matches(MARKET_INFO_SELECTOR)) {
        marketItemProfitResizeObserver?.unobserve(info);
        info.classList.remove('mwi-profit2-market-info');
        delete info.dataset.mwiProfit2MarketCompact;
      }
      section.remove();
      marketItemProfitHosts.delete(host);
    }
    function refreshMarketItemProfits(marketIdentities) {
      const currentHosts = new Set(marketIdentities.keys());
      for (const [host, section] of marketItemProfitHosts) {
        if (!currentHosts.has(host) || !host.isConnected || section.parentElement !== host.parentElement) removeMarketItemProfit(host, section);
      }
      for (const [host, identity] of marketIdentities) {
        const info = host.parentElement;
        if (!info?.matches(MARKET_INFO_SELECTOR)) continue;
        let html = '';
        try {
          if (identity?.enhancementLevel === 0) html = formatNativeItemProfit(identity.itemHrid, identity.orderBookState || {});
        } catch (err) {
          console.warn('[MWI Profit Panel 2] Market item profit unavailable:', err);
        }
        let section = marketItemProfitHosts.get(host);
        if (!html) {
          if (section) removeMarketItemProfit(host, section);
          continue;
        }
        if (!section) {
          section = document.createElement('div');
          section.className = `${ITEM_PROFIT_BLOCK_CLASS} ${MARKET_ITEM_PROFIT_CLASS}`;
          info.classList.add('mwi-profit2-market-info');
          info.appendChild(section);
          marketItemProfitHosts.set(host, section);
          marketItemProfitResizeObserver?.observe(info);
        }
        if (section.innerHTML !== html) section.innerHTML = html;
        updateMarketItemProfitLayout(host, section);
      }
    }
    let profitMarketDialogWasOpen = false;
    function syncMarketItemTooltipPositions() {
      try {
        const page = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
        const bridge = page.__MWIProfitPanel2_BridgeV3;
        if (typeof bridge?.refreshMarketItemTooltipPositions === 'function') bridge.refreshMarketItemTooltipPositions();
        else page.document.dispatchEvent(new page.Event('mwi-profit2:position-market-tooltips-v11'));
      } catch (_) {}
    }
    function isBlockingProfitMarketDialogOpen() {
      return [...document.querySelectorAll(MARKET_PANEL_SELECTOR)].some(market =>
        market.closest('[class*="Modal_modalContainer__"], [role="dialog"]') && isProfitMarketVisible(market));
    }
    function refreshNativeItemProfitTooltips() {
      nativeItemProfitRefresh = null;
      const marketDialogOpen = isBlockingProfitMarketDialogOpen();
      if (profitMarketDialogWasOpen && !marketDialogOpen) debounceRefreshProfitPanel();
      profitMarketDialogWasOpen = marketDialogOpen;
      const tips = [...document.querySelectorAll(NATIVE_ITEM_TOOLTIP_SELECTOR)].filter(isNativeItemTooltip);
      const marketItems = [...document.querySelectorAll(MARKET_CURRENT_ITEM_SELECTOR)];
      for (const [host, view] of profitMarketViews) {
        if (!host.isConnected) profitMarketViews.delete(host);
        else if (!marketItems.includes(host) || !isProfitMarketVisible(host)) view.active = false;
      }
      if (!tips.length && !marketItems.length && !marketItemProfitHosts.size) {
        syncMarketItemTooltipPositions();
        return;
      }
      syncNativeItemTooltipIdentities(tips, marketItems);
      const marketIdentities = new Map(marketItems.map(host => [host, readMarketItemProfitIdentity(host)]));
      for (const tip of tips) {
        const block = [...tip.children].find(child => child.classList.contains(ITEM_PROFIT_BLOCK_CLASS));
        const identity = readNativeItemTooltipIdentity(tip);
        let html = '';
        try {
          if (identity?.enhancementLevel === 0) {
            const currentMarket = [...marketIdentities.values()].find(current => current?.itemHrid === identity.itemHrid && current.enhancementLevel === 0);
            html = formatNativeItemProfit(identity.itemHrid, currentMarket ? currentMarket.orderBookState || {} : null);
          }
        } catch (err) {
          console.warn('[MWI Profit Panel 2] Item profit tooltip unavailable:', err);
        }
        if (!html) {
          block?.remove();
          continue;
        }
        const section = block || document.createElement('div');
        if (section.innerHTML !== html) section.innerHTML = html;
        if (!block) {
          section.className = ITEM_PROFIT_BLOCK_CLASS;
          tip.appendChild(section);
        }
      }
      refreshMarketItemProfits(marketIdentities);
      // Both appended tooltip content and the market header can resize after
      // native placement. Re-measure only the tooltip's market anchor.
      syncMarketItemTooltipPositions();
    }
    function scheduleNativeItemProfitRefresh() {
      if (nativeItemProfitRefresh !== null) return;
      // Let the native market paint first. Coalesce updates without a long
      // artificial delay or a request for another order book.
      nativeItemProfitRefresh = requestAnimationFrame(() => {
        nativeItemProfitRefresh = setTimeout(refreshNativeItemProfitTooltips, 0);
      });
    }
    function setupNativeItemProfitTooltips() {
      const start = () => {
        const style = document.createElement('style');
        style.id = 'mwi-profit2-native-profit-style';
        style.textContent = `
          .mwi-profit2-market-tooltip {
            max-height: calc(100vh - 16px) !important;
            max-height: calc(100dvh - 16px) !important;
            overflow-y: auto;
          }
          .${ITEM_PROFIT_BLOCK_CLASS} {
            border-top: 1px solid #7776; margin-top: 8px; padding-top: 6px;
            width: 100%; min-width: 0; max-width: 100%; box-sizing: border-box;
            overflow-wrap: anywhere; font-size: 12px; line-height: 1.5;
          }
          .${ITEM_PROFIT_BLOCK_CLASS} * { box-sizing: border-box; }
          .${ITEM_PROFIT_BLOCK_CLASS} .mwi-profit2-native-profit-grid {
            display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 8rem), 1fr)); gap: 8px;
          }
          .${ITEM_PROFIT_BLOCK_CLASS} .mwi-profit2-native-profit-column { min-width: 0; }
          .${ITEM_PROFIT_BLOCK_CLASS} .mwi-profit2-native-profit-heading { font-weight: 600; margin-bottom: 4px; }
          .${ITEM_PROFIT_BLOCK_CLASS} .mwi-profit2-native-profit-row {
            display: flex; flex-wrap: wrap; align-items: center; gap: 3px 6px;
            min-width: 0; max-width: 100%; padding: 2px 4px; margin-bottom: 3px; border-radius: 4px;
          }
          .${ITEM_PROFIT_BLOCK_CLASS} .mwi-profit2-native-profit-label { min-width: 0; flex: 1 1 auto; }
          .${ITEM_PROFIT_BLOCK_CLASS} .mwi-profit2-native-profit-value {
            display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px; min-width: 0; max-width: 100%;
          }
          .${ITEM_PROFIT_BLOCK_CLASS} .mwi-profit2-native-profit-best {
            color: #166534; background: #dcfce7; font-weight: 700; text-shadow: none;
          }
          .${ITEM_PROFIT_BLOCK_CLASS} .mwi-profit2-native-profit-step {
            display: inline-flex; align-items: center; justify-content: center;
            width: 1.6em; height: 1.6em; flex: 0 0 auto; border: 1px solid currentColor;
            border-radius: 50%; font-size: 10px; line-height: 1; font-weight: 600;
          }
          .mwi-profit2-market-info > .${MARKET_ITEM_PROFIT_CLASS} {
            grid-column: 3; grid-row: 2; align-self: start; justify-self: end; width: 100%; max-width: 26rem;
            margin: 0; padding: 4px 6px; border: 0; text-align: left;
          }
          .mwi-profit2-market-info[data-mwi-profit2-market-compact="true"] > [class*="MarketplacePanel_currentItem__"] {
            margin-bottom: 0 !important;
          }
          .mwi-profit2-market-info[data-mwi-profit2-market-compact="true"] > .${MARKET_ITEM_PROFIT_CLASS} {
            grid-column: 1 / -1; grid-row: 3; max-width: 100%; margin-top: 8px;
          }
        `;
        (document.head || document.documentElement).appendChild(style);
        if (typeof ResizeObserver === 'function') {
          marketItemProfitResizeObserver = new ResizeObserver(() => {
            for (const [host, section] of marketItemProfitHosts) {
              if (host.isConnected && section.parentElement === host.parentElement) updateMarketItemProfitLayout(host, section);
            }
          });
        }
        addEventListener('resize', () => {
          for (const [host, section] of marketItemProfitHosts) updateMarketItemProfitLayout(host, section);
        });
        const observer = new MutationObserver(records => {
          for (const record of records) {
            const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
            if (target?.closest(`.${ITEM_PROFIT_BLOCK_CLASS}`)) continue;
            if (record.type === 'attributes') {
              // Order-book color, hover, queue-marker and button-style updates
              // are cosmetic. Only item identity or view visibility matters.
              const identityChange = ['href', 'xlink:href'].includes(record.attributeName) && target?.closest(MARKET_CURRENT_ITEM_SELECTOR);
              const visibilityChange = target?.matches(MARKET_CURRENT_ITEM_SELECTOR) || target?.querySelector(MARKET_CURRENT_ITEM_SELECTOR);
              if (identityChange || visibilityChange) {
                scheduleNativeItemProfitRefresh();
                return;
              }
              continue;
            }
            // Ignore our own inserted section, avoiding an observer/render loop.
            const changed = [...record.addedNodes, ...record.removedNodes];
            if (changed.length && changed.every(node => node.nodeType === 1 && node.classList.contains(ITEM_PROFIT_BLOCK_CLASS))) continue;
            const marketTableChange = target?.closest(MARKET_PANEL_SELECTOR) &&
              (target.closest('table') || changed.some(node => node.nodeType === 1 && (node.matches('table') || node.querySelector('table'))));
            if (isNativeItemTooltip(target?.closest(NATIVE_ITEM_TOOLTIP_SELECTOR)) || target?.closest(MARKET_CURRENT_ITEM_SELECTOR) || marketTableChange || changed.some(node =>
              node.nodeType === 1 && (isNativeItemTooltip(node) || [...node.querySelectorAll(NATIVE_ITEM_TOOLTIP_SELECTOR)].some(isNativeItemTooltip) ||
                node.matches(MARKET_CURRENT_ITEM_SELECTOR) || node.querySelector(MARKET_CURRENT_ITEM_SELECTOR)))) {
              scheduleNativeItemProfitRefresh();
              return;
            }
          }
        });
        observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['href', 'xlink:href', 'class', 'style', 'hidden', 'aria-hidden'] });
        scheduleNativeItemProfitRefresh();
      };
      if (document.body) start();
      else document.addEventListener('DOMContentLoaded', start, { once: true });
      const invalidate = () => {
        nativeItemProfitCache.clear();
        if (document.querySelector(MARKET_CURRENT_ITEM_SELECTOR) || [...document.querySelectorAll(NATIVE_ITEM_TOOLTIP_SELECTOR)].some(isNativeItemTooltip)) scheduleNativeItemProfitRefresh();
      };
      const skillLevels = skills => (skills || []).map(skill => `${skill.skillHrid}:${skill.level}`).sort().join('|');
      let lastSkillLevels = skillLevels(globals.initCharacterData_characterSkills);
      globals.subscribe((key, value) => {
        if (key === 'characterId') clearKnownProfitBooks();
        if (key === 'initCharacterData_characterSkills') {
          const nextLevels = skillLevels(value);
          if (nextLevels === lastSkillLevels) return;
          lastSkillLevels = nextLevels;
        }
        if (key.startsWith('initCharacterData_') || key.startsWith('initClientData_') ||
            ['profitSettings', 'characterId', 'characterLoadoutMap', 'activeTaskActionHrids',
              'freshnessMarketJson', 'officialMarketValues', 'isZHInGameSetting'].includes(key) ||
            key === 'hasMarketItemUpdate' && value) invalidate();
      });
      addEventListener('officialMarketDataCache', invalidate);
      addEventListener('officialMarketValuesCache', invalidate);
    }

    /**
     * 创建 Tooltip 并注入全局清理样式
     */
    function createTooltip() {
      // 1. 增强型样式注入
      if (!getProfit2ElementById('mwi-profit2-cleaner')) {
        const styleElement = document.createElement('style');
        styleElement.id = 'mwi-profit2-cleaner';
        styleElement.innerHTML = `
            /* 强力屏蔽任何外部插件插入收益面板的评分、资产汇总和脚本元素 */
            .MWIProfit2-item > .script_key,
            .mwi-profit2-content .script_key,
            .mwi-profit2-content .script_itemLevel,
            .MWIProfit2-item .script_stack_price_placeholder,
            .mwi-profit2-content #script_inventory_summary,
            .mwi-profit2-panel #script_inventory_summary,
            .mwi-profit2-content .mwi-inventory-summary-grid,
            .mwi-profit2-panel .mwi-inventory-summary-grid,
            .mwi-profit2-content .mwi-summary-card,
            .mwi-profit2-content .mwi-inventory-category-value,
            .mwi-profit2-panel .mwi-inventory-category-value,
            .mwi-profit2-content [id*="script_inventory"],
            .mwi-profit2-content [class*="mwi-inventory-summary"],
            .mwi-profit2-content [class*="category-value"] {
                display: none !important;
                visibility: hidden !important;
                height: 0 !important;
                margin: 0 !important;
                padding: 0 !important;
                border: none !important;
                overflow: hidden !important;
            }

            /* 收益面板显隐控制与防穿透保护 */
            .mwi-profit2-panel.TabPanel_hidden__26UM3,
            .mwi-profit2-panel[hidden] {
                display: none !important;
                visibility: hidden !important;
            }

            /* 交互输入框样式优化 */
            .mwi-profit2-lvl-input {
                width: 70px !important; 
                background: #2b1a0a !important;
                color: #f1e4d3 !important;
                border: 1px solid #804600 !important;
                border-radius: 3px !important;
                padding: 2px 4px !important;
                margin: 0 4px !important;
                font-family: inherit !important;
                font-size: 12px !important;
                outline: none !important;
                cursor: text !important;
            }

            /* 确保数字微调按钮（上下箭头）显示且易于点击 */
            .mwi-profit2-lvl-input::-webkit-inner-spin-button, 
            .mwi-profit2-lvl-input::-webkit-outer-spin-button { 
                opacity: 1 !important;
                height: 18px !important;
                cursor: pointer !important;
            }

            dialog.mwi-profit2-dialog {
                margin: 0;
                padding: 0;
                border: 0;
                width: 100%;
                height: 100%;
                max-width: none;
                max-height: none;
                background: transparent;
                color: inherit;
            }
            dialog.mwi-profit2-dialog[open] { display: block; }
            dialog.mwi-profit2-dialog::backdrop { background: rgba(0, 0, 0, 0.5); }

            /* 模态框深色滚动条与表单控件样式 */
            #mwi-profit2-profitSettingsModal ::-webkit-scrollbar,
            #mwi-profit2-profitDonateModal ::-webkit-scrollbar {
                width: 6px;
                height: 6px;
            }
            #mwi-profit2-profitSettingsModal ::-webkit-scrollbar-track,
            #mwi-profit2-profitDonateModal ::-webkit-scrollbar-track {
                background: #1a120c;
            }
            #mwi-profit2-profitSettingsModal ::-webkit-scrollbar-thumb,
            #mwi-profit2-profitDonateModal ::-webkit-scrollbar-thumb {
                background: #804600;
                border-radius: 3px;
            }
            #mwi-profit2-profitSettingsModal ::-webkit-scrollbar-thumb:hover,
            #mwi-profit2-profitDonateModal ::-webkit-scrollbar-thumb:hover {
                background: #e67e22;
            }
            #mwi-profit2-profitSettingsModal .form-select:focus,
            #mwi-profit2-profitSettingsModal .form-control:focus {
                border-color: #e67e22 !important;
                box-shadow: 0 0 0 2px rgba(230, 126, 34, 0.4) !important;
                outline: none !important;
            }
            #mwi-profit2-profitSettingsModal .form-check-input:checked {
                background-color: #e67e22 !important;
                border-color: #d35400 !important;
            }

            /* Tooltip 自适应宽度与 Buff 表格防换行优化 */
            #mwi-profit2-profit-tooltip .MuiTooltip-tooltip {
                min-width: min(360px, 96vw) !important;
                max-width: min(560px, 96vw) !important;
                max-height: 88vh !important;
                overflow-y: auto !important;
                width: max-content !important;
                box-sizing: border-box !important;
            }
            #mwi-profit2-profit-tooltip .mwi-profit2-buff-wrap {
                overflow-x: auto;
                max-width: 100%;
            }
            #mwi-profit2-profit-tooltip .mwi-profit2-buff-table {
                width: 100%;
                border-collapse: collapse;
                font-variant-numeric: tabular-nums;
            }
            #mwi-profit2-profit-tooltip .mwi-profit2-buff-table th,
            #mwi-profit2-profit-tooltip .mwi-profit2-buff-table td {
                white-space: nowrap;
                padding: 1px 4px;
                line-height: 1.35;
                text-align: right;
            }
            #mwi-profit2-profit-tooltip .mwi-profit2-buff-table th:first-child,
            #mwi-profit2-profit-tooltip .mwi-profit2-buff-table td:first-child {
                padding-left: 0;
            }
            #mwi-profit2-profit-tooltip .mwi-profit2-buff-table th:last-child,
            #mwi-profit2-profit-tooltip .mwi-profit2-buff-table td:last-child {
                padding-right: 0;
            }
            @media (max-width: 480px) {
                #mwi-profit2-profit-tooltip .mwi-profit2-buff-wrap {
                    font-size: 9px !important;
                }
                #mwi-profit2-profit-tooltip .mwi-profit2-buff-table th,
                #mwi-profit2-profit-tooltip .mwi-profit2-buff-table td {
                    padding: 1px 2px;
                }
            }
        `;
        document.head.appendChild(styleElement);
      }

      // 2. 创建 Tooltip 容器元素
      const tooltip = document.createElement('div');
      tooltip.id = 'mwi-profit2-profit-tooltip';
      tooltip.setAttribute('role', 'tooltip');
      tooltip.className = 'MuiPopper-root MuiTooltip-popper css-55b9xc';

      // 设置基础样式
      Object.assign(tooltip.style, {
        position: 'absolute',
        zIndex: '10000',
        display: 'none',
        pointerEvents: 'none',
        margin: '0px',
        inset: '0px auto auto 0px'
      });
      const tooltipInner = document.createElement('div');
      tooltipInner.className = 'MuiTooltip-tooltip MuiTooltip-tooltipPlacementTop css-1spb1s5';
      tooltipInner.style.pointerEvents = 'none';
      const tooltipContent = document.createElement('div');
      tooltipContent.className = 'ItemTooltipText_itemTooltipText__zFq3A';
      tooltipContent.style.pointerEvents = 'none';

      // 层级组装
      tooltipInner.appendChild(tooltipContent);
      tooltip.appendChild(tooltipInner);
      document.body.appendChild(tooltip);

      // 3. 绑定鼠标事件
      setupTooltipEvents(tooltip, tooltipContent);
      return {
        container: tooltip,
        content: tooltipContent
      };
    }
    function generateDiffInfo(item, type) {
      const medianType = type == "ask" ? "medianAsk" : "medianBid";
      if (!item[type] || !item[medianType]) {
        return "";
      }
      const diff = item[type] - item[medianType];
      if (diff == 0) return "(-)";
      const sign = diff > 0 ? "↑" : "↓";
      const num = formatNumber(Math.abs(diff));
      return ` (${sign}${num})`;
    }

    // 辅助函数：格式化可读时间
    function timeReadable(seconds) {
      if (isNaN(seconds) || seconds === Infinity || seconds <= 0) return "-";
      const days = Math.floor(seconds / 86400);
      const hrs = Math.floor(seconds % 86400 / 3600);
      const mins = Math.floor(seconds % 3600 / 60);
      const dStr = t('天', 'd');
      const hStr = t('时', 'h');
      const mStr = t('分', 'm');
      return days > 0 ? `${days}${dStr} ${hrs}${hStr}` : `${hrs}${hStr} ${mins}${mStr}`;
    }

    // 核心计算逻辑
    function calculateNeedToLevelSimple(data, targetLvl) {
      let expTable = window.MWIProfitPanel2_Globals?.levelExperienceTable;
      if (!expTable) {
        try {
          const initCD = localStorage.getItem("initClientData");
          if (initCD) {
            const decomCD = JSON.parse(LZString.decompressFromUTF16(initCD));
            expTable = decomCD?.levelExperienceTable;
            if (expTable && window.MWIProfitPanel2_Globals) {
              window.MWIProfitPanel2_Globals.levelExperienceTable = expTable;
            }
          }
        } catch (e) {}
      }
      if (!expTable) return null;
      const skill = (window.MWIProfitPanel2_Globals?.initCharacterData_characterSkills || []).find(s => s.skillHrid === data.skillHrid);
      if (!skill || !data.expPerHour || data.expPerHour <= 0) return null;
      const currentExp = skill.experience;
      const targetTotalExp = expTable[targetLvl];
      if (!targetTotalExp || targetTotalExp <= currentExp) return null;
      const remainingExpTotal = targetTotalExp - currentExp;
      const totalTimeSec = remainingExpTotal / data.expPerHour * 3600;
      const totalActions = Math.ceil(remainingExpTotal / data.expPerAction);
      return {
        numOfActions: totalActions,
        timeSec: totalTimeSec
      };
    }
    function setupTooltipEvents(tooltip, tooltipContent) {
      let tooltipTimer = null;
      let isTooltipVisible = false;
      let lastHoveredEl = null;
      const scheduleHide = () => {
        if (!isTooltipVisible || tooltipTimer) return;
        tooltipTimer = setTimeout(() => {
          tooltip.style.display = 'none';
          isTooltipVisible = false;
          lastHoveredEl = null;
          tooltipTimer = null;
        }, 150);
      };
      document.addEventListener('mouseover', e => {
        const target = e.target;
        if (!target || typeof target.closest !== 'function') {
          scheduleHide();
          return;
        }
        const itemContainer = target.closest('.Item_item__2De2O.MWIProfit2-item');
        if (!itemContainer) {
          scheduleHide();
          return;
        }
        if (tooltipTimer) {
          clearTimeout(tooltipTimer);
          tooltipTimer = null;
        }

        // 鼠标在同一动作图标内部子元素间移动时，跳过重复渲染与强制回流
        if (isTooltipVisible && lastHoveredEl === itemContainer) {
          return;
        }
        let data = null;
        const profitKey = itemContainer.dataset.mwiProfit2Key;
        if (profitKey) {
          data = getProfitResultByKey(profitKey);
        } else if (itemContainer.dataset.tooltip) {
          try {
            data = JSON.parse(itemContainer.dataset.tooltip);
          } catch (err) {
            console.error('Failed to parse tooltip:', err);
          }
        }
        if (!data) return;
        try {
          tooltipContent.innerHTML = formatTooltipContent(data);
          tooltip.style.display = 'block';
          isTooltipVisible = true;
          lastHoveredEl = itemContainer;
          const rect = itemContainer.getBoundingClientRect();
          const maxX = Math.max(0, window.innerWidth - tooltip.offsetWidth);
          const xPos = Math.max(0, Math.min(rect.left - tooltip.offsetWidth, maxX));
          const maxY = Math.max(4, window.innerHeight - tooltip.offsetHeight - 4);
          const yPos = Math.max(4, Math.min(rect.bottom - tooltip.offsetHeight, maxY));
          tooltip.style.transform = `translate(${xPos}px, ${yPos}px)`;
          tooltip.setAttribute('data-popper-placement', 'left');
        } catch (err) {
          console.error('Failed to update tooltip:', err);
        }
      });
      document.addEventListener('mouseout', e => {
        if (!isTooltipVisible) return;
        const target = e.target;
        const itemContainer = target && typeof target.closest === 'function' ? target.closest('.Item_item__2De2O.MWIProfit2-item') : null;
        if (itemContainer && e.relatedTarget && itemContainer.contains(e.relatedTarget)) {
          return;
        }
        scheduleHide();
      });
    }
    function formatPercent(percent) {
      const val = parseFloat(percent);
      if (!percent || isNaN(val) || Math.abs(val) < 0.0001) {
        return "-";
      }
      const formatted = val.toFixed(2);
      return val > 0 ? `+${formatted}%` : `${formatted}%`;
    }
    function formatUnitTimeReadable(sec) {
      if (!isFinite(sec) || sec <= 0) return '0s';
      if (sec < 60) return `${sec.toFixed(1)}s`;
      if (sec < 3600) {
        const m = Math.floor(sec / 60);
        const s = Math.round(sec % 60);
        return `${m}${t('分', 'm')}${s > 0 ? `${s}${t('秒', 's')}` : ''}`;
      }
      const h = Math.floor(sec / 3600);
      const m = Math.floor(sec % 3600 / 60);
      return `${h}${t('时', 'h')}${m > 0 ? `${m}${t('分', 'm')}` : ''}`;
    }
    function formatMultiStepTooltipContent(data) {
      let totalInputAsk = 0,
        totalInputBid = 0;
      let totalInputMedianAsk = 0,
        totalInputMedianBid = 0;
      const inputTableHtmls = [];
      for (const input of data.inputItems || []) {
        totalInputAsk += (input.ask || 0) * input.count;
        totalInputBid += (input.bid || 0) * input.count;
        totalInputMedianAsk += (input.medianAsk ?? 0) * input.count;
        totalInputMedianBid += (input.medianBid ?? 0) * input.count;
        inputTableHtmls.push(`
            <tr>
                <td style="text-align: left;">${input.name}</td>
                <td style="text-align: right;">${formatNumber(input.count)}</td>
                <td style="text-align: right;">${formatNumber(input.ask)}</td>
                <td style="text-align: left;">${generateDiffInfo(input, "ask")}</td>
                <td style="text-align: right;">${formatNumber(input.bid)}</td>
                <td style="text-align: left;">${generateDiffInfo(input, "bid")}</td>
                <td style="text-align: right;">${formatNumber(input.countPerHour)}</td>
            </tr>
        `);
      }
      let totalOutputAsk = 0,
        totalOutputBid = 0;
      let totalOutputMedianAsk = 0,
        totalOutputMedianBid = 0;
      const outputTableHtmls = [];
      for (const output of data.outputItems || []) {
        totalOutputAsk += (output.ask || 0) * output.count;
        totalOutputBid += (output.bid || 0) * output.count;
        totalOutputMedianAsk += (output.medianAsk ?? 0) * output.count;
        totalOutputMedianBid += (output.medianBid ?? 0) * output.count;
        outputTableHtmls.push(`
            <tr>
                <td style="text-align: left;">${output.name}</td>
                <td style="text-align: right;">${formatNumber(output.count)}</td>
                <td style="text-align: right;">${formatNumber(output.ask)}</td>
                <td style="text-align: left;">${generateDiffInfo(output, "ask")}</td>
                <td style="text-align: right;">${formatNumber(output.bid)}</td>
                <td style="text-align: left;">${generateDiffInfo(output, "bid")}</td>
                <td style="text-align: right;">${formatNumber(output.countPerHour)}</td>
            </tr>
        `);
      }
      const scopeLabel = data.scope === 'with_materials' ? t('含材料', 'With Materials') : t('仅升级链', 'Upgrade Only');
      const diffDay = data.profitDiffPerDay || 0;
      const diffColor = diffDay >= 0 ? '#1b7f3a' : '#c62828';
      const diffSign = diffDay > 0 ? '+' : '';
      const diffText = `${diffSign}${formatNumber(diffDay)}/${t('天', 'd')}`;
      const stepRowsHtml = (data.steps || []).map((s, idx) => `
        <tr style="border-bottom: 1px solid rgba(128, 70, 0, 0.35);">
            <td style="text-align: left; white-space: nowrap;">${idx + 1}. ${s.name}${s.hasLoadout ? ' 🥋' : ''}</td>
            <td style="text-align: center; white-space: nowrap;">${s.skillName}</td>
            <td style="text-align: right;">${formatNumber(s.actionsPerUnit)}</td>
            <td style="text-align: right;">${formatNumber(s.actionsPerHour)}</td>
            <td style="text-align: right; font-weight: bold;">${s.timeSharePercent.toFixed(1)}%</td>
            <td style="text-align: right; color: ${(s.singleStepProfitPerDay || 0) >= 0 ? '#2e7d32' : '#c62828'};">${formatNumber(s.singleStepProfitPerDay || 0)}</td>
        </tr>
    `).join('');
      let autoOptHtml = '';
      if (data.autoOptimize) {
        let verdictTitle = '';
        if (data.recommendationType === 'single_step') {
          verdictTitle = t('建议：直接市场买前置（单步利润更高）', 'Best: Buy intermediates (1-Step is highest)');
        } else if (data.recommendationType === 'full_craft') {
          verdictTitle = t(`建议：所选 ${data.actualStepCount} 步全部自产最优`, `Best: Full ${data.actualStepCount}-step self-craft`);
        } else {
          verdictTitle = t(`建议：混合生产（自产 ${data.actualStepCount} 步 + 部分市场买）`, `Best: Hybrid (${data.actualStepCount} steps + buy selected)`);
        }
        const vsSingleSign = (data.profitVsSingleStepPerDay || 0) > 0 ? '+' : '';
        const vsFullSign = (data.profitVsFullCraftPerDay || 0) > 0 ? '+' : '';
        const buyListHtml = data.recommendedBuyItems && data.recommendedBuyItems.length > 0 ? `<div style="margin-top: 3px; color: #b71c1c;">🛒 <strong>${t('建议市场购买:', 'Buy from Market:')}</strong> ${data.recommendedBuyItems.map(item => `${item.name} <span style="color:#6d4c41;">(${t('单步', '1S')} ${formatNumber(item.singleStepProfitPerDay)}/${t('天', 'd')})</span>`).join('、')}</div>` : '';
        autoOptHtml = `
            <div style="background: rgba(27, 127, 58, 0.12); border: 1px solid rgba(27, 127, 58, 0.5); border-radius: 4px; padding: 6px 8px; margin: 6px 0; font-size: 11px; color: #1b5e20;">
                <div style="font-weight: bold;">🤖 ${verdictTitle}</div>
                <div style="margin-top: 2px; font-size: 10px; color: #3e2723;">
                    ${t('最优日利润', 'Optimal')}: <b>${formatNumber(data.profitPerDay)}</b>
                    | ${t('单步直购', '1-Step')}: ${formatNumber(data.singleStepProfitPerDay)} (${vsSingleSign}${formatNumber(data.profitVsSingleStepPerDay || 0)})
                    | ${t(`全${data.fullCraftStepCount}步自产`, `Full ${data.fullCraftStepCount}S`)}: ${formatNumber(data.fullCraftProfitPerDay)} (${vsFullSign}${formatNumber(data.profitVsFullCraftPerDay || 0)})
                </div>
                ${buyListHtml}
            </div>
        `;
      }
      const skillExpHtml = data.expBySkill && data.expBySkill.length > 1 ? `<div style="font-size: 0.88em; color: #5d4037; margin-left: 6px;">${data.expBySkill.map(s => `${s.skillName}: ${formatNumber(s.expPerHour)}/h`).join(' | ')}</div>` : '';
      const costDiffHtml = data.singleStepCostPerItem > 0 ? ` | ${t('单步直购成本', '1-Step Cost')}: ${formatNumber(data.singleStepCostPerItem)} (${data.costDiffPerItem <= 0 ? '' : '+'}${formatNumber(data.costDiffPerItem)})` : '';
      return `
        <div class="ItemTooltipText_name__2JAHA">
            <span>[${data.autoOptimize ? t('自动最优', 'Auto-Opt') : t('多步', 'Multi')} · ${data.actualStepCount}${t('步', 'S')} · ${scopeLabel}] ${data.actionNames}</span>
        </div>

        ${autoOptHtml}

        <div style="background: rgba(0, 123, 167, 0.1); border: 1px solid rgba(0, 123, 167, 0.4); border-radius: 4px; padding: 6px 8px; margin: 6px 0; font-size: 11px; color: #3e2723;">
            <div style="display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap;">
                <span><strong>${t('当前日利润:', 'Plan Profit/d:')}</strong> <b style="color: #1b5e20;">${formatNumber(data.profitPerDay)}</b></span>
                <span><strong>${t('单步直购:', '1-Step/d:')}</strong> ${formatNumber(data.singleStepProfitPerDay)}</span>
                <span><strong>${t('差额:', 'Diff:')}</strong> <b style="color: ${diffColor};">${diffText}</b></span>
            </div>
            <div style="margin-top: 3px; font-size: 10px; color: #5d4037;">
                ${t('每小时成品:', 'Units/h:')} <b>${formatNumber(data.unitsPerHour)}</b> | ${t('单件总耗时:', 'Time/Unit:')} <b>${formatUnitTimeReadable(data.totalTimeSecPerUnit)}</b>
                ${!data.autoOptimize && data.buyFromMarket?.length > 0 ? ` | ${t(`已指定 ${data.buyFromMarket.length} 项市场买`, `${data.buyFromMarket.length} bought`)}` : ''}
            </div>
        </div>

        <div class="mwi-profit2-buff-wrap" style="color: #804600; font-size: 10px; margin-bottom: 6px;">
            <div style="font-weight: bold; margin-bottom: 2px;">${t('生产链路明细（各步自动应用对应技能配装/茶水/符石）', 'Production Chain (Uses each skill\'s gear/loadout/drinks)')}</div>
            <table class="mwi-profit2-buff-table">
                <tbody>
                    <tr style="border-bottom: 1px solid #804600;">
                        <th style="text-align: left;">${t('步骤', 'Step')}</th>
                        <th style="text-align: center;">${t('技能', 'Skill')}</th>
                        <th style="text-align: right;">${t('单件需次', 'Acts/Unit')}</th>
                        <th style="text-align: right;">${t('次/小时', 'Acts/h')}</th>
                        <th style="text-align: right;">${t('耗时占比', 'Time %')}</th>
                        <th style="text-align: right;">${t('单步日利', '1S/d')}</th>
                    </tr>
                    ${stepRowsHtml}
                </tbody>
            </table>
        </div>

        <div style="color: #804600; font-size: 10px;">
            <table style="width:100%; border-collapse: collapse;">
                <tbody>
                    <tr style="border-bottom: 1px solid #804600;">
                        <th style="text-align: left;">${t('外部原料 / 茶水', 'External Mat / Drink')}</th>
                        <th style="text-align: center;">${t('单件数量', 'Qty/Unit')}</th>
                        <th style="text-align: right;">${t('出售价', 'Ask')}</th>
                        <th style="text-align: left;"></th>
                        <th style="text-align: right;">${t('收购价', 'Bid')}</th>
                        <th style="text-align: left;"></th>
                        <th style="text-align: right;">${t('数量/小时', 'Qty/h')}</th>
                    </tr>
                    <tr style="border-bottom: 1px solid #804600;">
                        <td style="text-align: left;"><b>${t('合计', 'Total')}</b></td>
                        <td style="text-align: right;"><b>/</b></td>
                        <td style="text-align: right;"><b>${formatNumber(totalInputAsk)}</b></td>
                        <th style="text-align: left;">${generateDiffInfo({
    ask: totalInputAsk,
    medianAsk: totalInputMedianAsk
  }, "ask")}</th>
                        <td style="text-align: right;"><b>${formatNumber(totalInputBid)}</b></td>
                        <th style="text-align: left;">${generateDiffInfo({
    bid: totalInputBid,
    medianBid: totalInputMedianBid
  }, "bid")}</th>
                        <td style="text-align: right;"><b>/</b></td>
                    </tr>
                    ${inputTableHtmls.join('\n')}
                </tbody>
            </table>
        </div>
        <div><strong>${t('每小时总支出:', 'Total Expenditure/h:')}</strong> ${formatNumber(data.expendPerHour)}</div>

        <div style="color: #804600; font-size: 10px; margin-top: 4px;">
            <table style="width:100%; border-collapse: collapse;">
                <tbody>
                    <tr style="border-bottom: 1px solid #804600;">
                        <th style="text-align: left;">${t('最终成品 / 副产', 'Final / Side Output')}</th>
                        <th style="text-align: center;">${t('单件产出', 'Qty/Unit')}</th>
                        <th style="text-align: right;">${t('出售价', 'Ask')}</th>
                        <th style="text-align: left;"></th>
                        <th style="text-align: right;">${t('收购价', 'Bid')}</th>
                        <th style="text-align: left;"></th>
                        <th style="text-align: right;">${t('数量/小时', 'Qty/h')}</th>
                    </tr>
                    <tr style="border-bottom: 1px solid #804600;">
                        <td style="text-align: left;"><b>${t('合计', 'Total')}</b></td>
                        <td style="text-align: right;"><b>/</b></td>
                        <td style="text-align: right;"><b>${formatNumber(totalOutputAsk)}</b></td>
                        <th style="text-align: left;">${generateDiffInfo({
    ask: totalOutputAsk,
    medianAsk: totalOutputMedianAsk
  }, "ask")}</th>
                        <td style="text-align: right;"><b>${formatNumber(totalOutputBid)}</b></td>
                        <th style="text-align: left;">${generateDiffInfo({
    bid: totalOutputBid,
    medianBid: totalOutputMedianBid
  }, "bid")}</th>
                        <td style="text-align: right;"><b>/</b></td>
                    </tr>
                    ${outputTableHtmls.join('\n')}
                </tbody>
            </table>
        </div>
        <div><strong>${t('每小时总收入(税后4%):', 'Total Income/h (Taxed 4%):')}</strong> ${formatNumber(data.incomePerHour)}</div>
        <div><strong>${t('每小时利润(税后4%):', 'Profit/h (Taxed 4%):')}</strong> ${formatNumber(data.profitPerHour)} (${data.ProfitMargin.toFixed(1)}%)</div>
        <div><strong>${t('每小时总经验:', 'Total Exp/h:')}</strong> ${formatNumber(data.expPerHour)}</div>
        ${skillExpHtml}
        <div style="border-top: 1px dashed rgba(128, 70, 0, 0.35); margin-top: 5px; padding-top: 4px; color: #b26a00;">
            <div><strong>${t('多步单件自用成本(不计税):', 'Multi-Step Cost/Item (No Tax):')}</strong> ${formatNumber(data.costPerItem)}</div>
            <div style="font-size: 0.85em; margin-left: 6px;">
                ${t('外部原料:', 'Raw Mat:')} ${formatNumber(data.materialCostPerItem)} | ${t('全链路茶水:', 'Drinks:')} ${formatNumber(data.drinkCostPerItem)}${costDiffHtml}
            </div>
        </div>
    `;
    }
    function formatTooltipContent(data) {
      if (data.marketUnavailableReason) return formatUnavailableProfitTooltip(data);
      const missingNotice = data.scrollSimulationMissing?.length
        ? `<div style="color:#804600;">${t('卷轴数据未就绪，以下卷轴暂按当前状态计算：', 'Scroll data unavailable; using current state for: ')}${escapeHtml(data.scrollSimulationMissing.join('、'))}</div>` : '';
      if (data?.isMultiStep) {
        return missingNotice + formatMultiStepTooltipContent(data);
      }
      const comparisonHtml = data.brewingPlanComparison?.length ? `<div class="mwi-profit2-brewing-comparison" style="font-size:11px; margin:4px 0; color:#804600;">${t('同成品日利：', 'Same product/day: ')}${data.brewingPlanComparison.map(plan => `<span style="white-space:nowrap;${plan.isBest ? ' color:#15803d; font-weight:bold;' : ''}">${plan.steps}${t('步', '-step')} ${formatNumber(plan.profitPerDay)}</span>`).join(' · ')}</div>` : '';
      let totalInputAsk = 0,
        totalInputBid = 0;
      let totalInputMedianAsk = 0,
        totalInputMedianBid = 0;
      const inputTableHtmls = [];
      for (const input of data.inputItems) {
        totalInputAsk += (input.ask || 0) * input.count;
        totalInputBid += (input.bid || 0) * input.count;
        totalInputMedianAsk += (input.medianAsk ?? 0) * input.count;
        totalInputMedianBid += (input.medianBid ?? 0) * input.count;
        const tableHtml = `
                    <tr>
                        <td style="text-align: left;">${input.name}</td>
                        <td style="text-align: right;">${formatNumber(input.count)}</td>
                        <td style="text-align: right;">${formatNumber(input.ask)}</td>
                        <td style="text-align: left;">${generateDiffInfo(input, "ask")}</td>
                        <td style="text-align: right;">${formatNumber(input.bid)}</td>
                        <td style="text-align: left;">${generateDiffInfo(input, "bid")}</td>
                        <td style="text-align: right;">${formatNumber(input.countPerHour)}</td>
                    </tr>
                `;
        inputTableHtmls.push(tableHtml);
      }
      let totalOuputAsk = 0,
        totalOuputBid = 0;
      let totalOutputMedianAsk = 0,
        totalOutputMedianBid = 0;
      const onputTableHtmls = [];
      for (const output of data.outputItems) {
        totalOuputAsk += (output.ask || 0) * output.count;
        totalOuputBid += (output.bid || 0) * output.count;
        totalOutputMedianAsk += (output.medianAsk ?? 0) * output.count;
        totalOutputMedianBid += (output.medianBid ?? 0) * output.count;
        const tableHtml = `
                    <tr>
                        <td style="text-align: left;">${output.name}</td>
                        <td style="text-align: right;">${formatNumber(output.count)}</td>
                        <td style="text-align: right;">${formatNumber(output.ask)}</td>
                        <td style="text-align: left;">${generateDiffInfo(output, "ask")}</td>
                        <td style="text-align: right;">${formatNumber(output.bid)}</td>
                        <td style="text-align: left;">${generateDiffInfo(output, "bid")}</td>
                        <td style="text-align: right;">${formatNumber(output.countPerHour)}</td>
                    </tr>
                `;
        onputTableHtmls.push(tableHtml);
      }
      const skill = (window.MWIProfitPanel2_Globals?.initCharacterData_characterSkills || []).find(s => s.skillHrid === data.skillHrid);
      const currentLevel = skill?.level || 0;
      const estimateLines = [];
      for (let offset = 1; offset <= 3; offset++) {
        const targetLvl = currentLevel + offset;
        const need = calculateNeedToLevelSimple(data, targetLvl);
        if (need) {
          estimateLines.push(`
                <div style="margin-bottom: 2px;">
                    <strong>${t(`升到 ${targetLvl} 级:`, `Level ${targetLvl}:`)}</strong>
                    ${t('还需', 'Need')} <b>${formatNumber(need.numOfActions)}</b> ${data.stepCount > 1 ? t('轮', 'cycles') : t('次', 'Action')} [${timeReadable(need.timeSec)}]
                </div>
            `);
        }
      }
      const estimateHtml = estimateLines.length > 0 ? `
        <div style="background: rgba(128, 70, 0, 0.05); border: 1px solid rgba(128, 70, 0, 0.2); border-radius: 4px; padding: 6px; margin: 8px 0; font-size: 11px; color: #804600; pointer-events: none;">
            ${estimateLines.join('')}
        </div>
    ` : '';
      const content = `
        <div class="ItemTooltipText_name__2JAHA"><span>${data.actionNames}</span></div>
            ${comparisonHtml}
            ${missingNotice}
            
            ${estimateHtml}

            <div style="color: #804600; font-size: 10px;">
                <table style="width:100%; border-collapse: collapse;">
                    <tbody>
                        <tr style="border-bottom: 1px solid #804600;">
                            <th style="text-align: left;">${t('原料', 'Material')}</th>
                            <th style="text-align: center;">${t('数量', 'Qty')}</th>
                            <th style="text-align: right;">${t('出售价', 'Ask')}</th>
                            <th style="text-align: left;"></th>
                            <th style="text-align: right;">${t('收购价', 'Bid')}</th>
                            <th style="text-align: left;"></th>
                            <th style="text-align: right;">${t('数量/小时', 'Qty/h')}</th>
                        </tr>
                        <tr style="border-bottom: 1px solid #804600;">
                            <td style="text-align: left;"><b>${t('合计', 'Total')}</b></td>
                            <td style="text-align: right;"><b>/</b></td>
                            <td style="text-align: right;"><b>${formatNumber(totalInputAsk)}</b></td>
                            <th style="text-align: left;">${generateDiffInfo({
    ask: totalInputAsk,
    medianAsk: totalInputMedianAsk
  }, "ask")}</th>
                            <td style="text-align: right;"><b>${formatNumber(totalInputBid)}</b></td>
                            <th style="text-align: left;">${generateDiffInfo({
    bid: totalInputBid,
    medianBid: totalInputMedianBid
  }, "bid")}</th>
                            <td style="text-align: right;"><b>/</b></td>
                        </tr>
                        ${inputTableHtmls.join('\n')}
                    </tbody>
                </table>
            </div>
            <div><strong>${t('每小时支出:', 'Expenditure/h:')}</strong> ${formatNumber(data.expendPerHour)}</div>
            <div style="color: #804600; font-size: 10px;">
                <table style="width:100%; border-collapse: collapse;">
                    <tbody>
                        <tr style="border-bottom: 1px solid #804600;">
                            <th style="text-align: left;">${t('产出', 'Output')}</th>
                            <th style="text-align: center;">${t('数量', 'Qty')}</th>
                            <th style="text-align: right;">${t('出售价', 'Ask')}</th>
                            <th style="text-align: left;"></th>
                            <th style="text-align: right;">${t('收购价', 'Bid')}</th>
                            <th style="text-align: left;"></th>
                            <th style="text-align: right;">${t('数量/小时', 'Qty/h')}</th>
                        </tr>
                        <tr style="border-bottom: 1px solid #804600;">
                            <td style="text-align: left;"><b>${t('合计', 'Total')}</b></td>
                            <td style="text-align: right;"><b>/</b></td>
                            <td style="text-align: right;"><b>${formatNumber(totalOuputAsk)}</b></td>
                            <th style="text-align: left;">${generateDiffInfo({
    ask: totalOuputAsk,
    medianAsk: totalOutputMedianAsk
  }, "ask")}</th>
                            <td style="text-align: right;"><b>${formatNumber(totalOuputBid)}</b></td>
                            <th style="text-align: left;">${generateDiffInfo({
    bid: totalOuputBid,
    medianBid: totalOutputMedianBid
  }, "bid")}</th>
                            <td style="text-align: right;"><b>/</b></td>
                        </tr>
                        ${onputTableHtmls.join('\n')}
                    </tbody>
                </table>
            </div>
            <div><strong>${data.isCoinify || data.actionHrid && data.actionHrid.includes('/actions/alchemy/coinify') ? t('每小时收入:', 'Income/h:') : t('每小时收入(税后4%):', 'Income/h (Taxed 4%):')}</strong> ${formatNumber(data.outputPerHour.bid)}</div>
            ${(() => {
    const actionHrid = data.actionHrid || '';
    const skillHrid = data.skillHrid || '';
    const isGathering = actionHrid.includes('/milking/') || actionHrid.includes('/foraging/') || actionHrid.includes('/woodcutting/') || skillHrid === '/skills/milking' || skillHrid === '/skills/foraging' || skillHrid === '/skills/woodcutting';
    const isGourmet = actionHrid.includes('/cooking/') || actionHrid.includes('/brewing/') || skillHrid === '/skills/cooking' || skillHrid === '/skills/brewing';
    const buffRows = [{
      label: t('社区', 'Comm'),
      b: data.communityBuff,
      showEssence: false
    }, {
      label: t('茶', 'Tea'),
      b: data.teaBuffs,
      showEssence: false
    }, {
      label: t('装备', 'Equip'),
      b: data.equipmentBuff,
      showEssence: true
    }, {
      label: t('符石', 'Talisman'),
      b: data.talismanBuff,
      showEssence: true
    }, {
      label: t('等级', 'Level'),
      b: {
        efficiency: data.levelEffBuff
      },
      showEssence: false
    }, {
      label: t('房子', 'House'),
      b: data.houseBuff,
      showEssence: false
    }, {
      label: t('成就', 'Achiev'),
      b: data.achievementBuff,
      showEssence: false
    }, {
      label: t('卷轴', 'Scroll'),
      b: data.personalBuff,
      showEssence: false
    }, {
      label: t('公会', 'Guild'),
      b: data.guildBuff,
      showEssence: true
    }];
    const hasAnyVal = field => buffRows.some(r => Math.abs(parseFloat(r.b?.[field]) || 0) >= 0.0001);
    const showProcessing = isGathering || hasAnyVal('processing');
    const showGathering = isGathering || isGourmet || hasAnyVal('gathering');
    const gatheringLabel = isGourmet ? t('美食', 'Gmt.') : isGathering ? t('采集', 'Gath.') : t('采集/美食', 'Gath./Gmt.');
    const headerCells = [`<th>${t('类型', 'Type')}</th>`, `<th>${t('速度', 'Speed')}</th>`, `<th>${t('效率', 'Eff.')}</th>`, ...(showProcessing ? [`<th>${t('加工', 'Proc')}</th>`] : []), ...(showGathering ? [`<th>${gatheringLabel}</th>`] : []), `<th>${t('稀有', 'Rare')}</th>`, `<th>${t('精华', 'Ess.')}</th>`, `<th>${t('经验', 'Exp')}</th>`].join('');
    const rowsHtml = buffRows.map(({
      label,
      b,
      showEssence
    }) => {
      const rowExp = (b?.wisdom || 0) + (b?.action_experience || 0);
      const cells = [`<td><b>${label}</b></td>`, `<td><b>${formatPercent(b?.action_speed)}</b></td>`, `<td><b>${formatPercent(b?.efficiency)}</b></td>`, ...(showProcessing ? [`<td><b>${formatPercent(b?.processing)}</b></td>`] : []), ...(showGathering ? [`<td><b>${formatPercent(b?.gathering)}</b></td>`] : []), `<td><b>${formatPercent(b?.rare_find)}</b></td>`, `<td><b>${showEssence ? formatPercent(b?.essence_find) : '-'}</b></td>`, `<td><b>${formatPercent(rowExp)}</b></td>`].join('');
      return `<tr style="border-bottom: 1px solid #804600;">${cells}</tr>`;
    }).join('');
    return `
                    <div class="mwi-profit2-buff-wrap" style="color: #804600; font-size: 10px;">
                        <table class="mwi-profit2-buff-table">
                            <tbody>
                                <tr style="border-bottom: 1px solid #804600;">${headerCells}</tr>
                                ${rowsHtml}
                            </tbody>
                        </table>
                    </div>
                `;
  })()}
            ${(() => {
    const sm = data.specialModifiers;
    if (!sm) return '';
    const lines = [];
    if (sm.abundance > 0) {
      const mult = (1 + 2 * sm.abundance / 100).toFixed(3);
      lines.push(`<div>${t('丰饶', 'Abundance')}: <b>${formatPercent(sm.abundance)}</b> (${t('采集期望', 'Gather')} ×${mult})</div>`);
    }
    if (sm.prosperity > 0) {
      const coinsTxt = sm.prosperityCoinsPerAction > 0 ? ` (+${formatNumber(sm.prosperityCoinsPerAction)} ${t('免税金币/次', 'Coins/Act')})` : '';
      lines.push(`<div>${t('招财', 'Prosperity')}: <b>${formatPercent(sm.prosperity)}</b>${coinsTxt}</div>`);
    }
    if (sm.invigoration > 0) {
      const mult = (1 + sm.invigoration / 100).toFixed(3);
      lines.push(`<div>${t('振奋', 'Invigoration')}: <b>${formatPercent(sm.invigoration)}</b> (${t('饮料效果', 'Drink Effect')} ×${mult})</div>`);
    }
    if (sm.conservation > 0) {
      const mult = Math.max(0, 1 - sm.conservation / 100).toFixed(3);
      lines.push(`<div>${t('节用', 'Conservation')}: <b>${formatPercent(sm.conservation)}</b> (${t('催化剂消耗', 'Catalyst Cost')} ×${mult})</div>`);
    }
    if (sm.epiphany > 0) {
      const mult = (1 + sm.epiphany / 100).toFixed(3);
      lines.push(`<div>${t('顿悟', 'Epiphany')}: <b>${formatPercent(sm.epiphany)}</b> (${t('经验期望', 'Exp')} ×${mult})</div>`);
    }
    if (lines.length === 0) return '';
    return `
                <div style="background: rgba(255, 193, 7, 0.08); border: 1px solid rgba(255, 193, 7, 0.35); border-radius: 4px; padding: 4px 6px; margin: 5px 0; font-size: 11px; color: #b26a00;">
                    <div style="font-weight: 600; margin-bottom: 2px;">${t('符石特殊词条 (仅生效于当前动作)', 'Talisman Special Modifiers')}</div>
                    ${lines.join('')}
                </div>
            `;
  })()}
            ${(() => {
    if (data.isInTaskList && !(data.stepCount > 1)) {
      const speedVal = data.taskSpeedPercent && data.taskSpeedPercent > 0 ? formatPercent(data.taskSpeedPercent) : t('未装备任务徽章', 'Task Badge Not Equipped');
      return `<div>${t('任务速度加成', 'Task Speed Buff')}: ${speedVal}</div>`;
    }
    return '';
  })()}
            ${(() => {
    const wisdomValue = data.mooPassBuff?.wisdom;
    if (wisdomValue && wisdomValue > 0) {
      return `<div>MooPass ${t('经验加成', 'Exp Buff')}: ${formatPercent(wisdomValue)}</div>`;
    }
    return '';
  })()}
            <div>${data.stepCount > 1 ? t('每小时完整流程:', 'Cycles/h:') : t('每小时动作:', 'Actions/h:')} ${data.actionPerHour.toFixed(2)}</div>
            ${data.teaBuffs.artisan > 0 ? `<div>${t('茶减少消耗:', 'Artisan Buff:')} ${data.teaBuffs.artisan.toFixed(2)}%</div>` : ''}
            <div><strong>${data.isCoinify || data.actionHrid && data.actionHrid.includes('/actions/alchemy/coinify') ? t('每小时利润:', 'Profit/h:') : t('每小时利润(税后4%):', 'Profit/h (Taxed 4%):')}</strong> ${formatNumber(data.profitPerHour)}</div>
            <div><strong>${data.stepCount > 1 ? t('每轮经验值:', 'Exp/Cycle:') : t('单次经验值:', 'Exp/Action:')}</strong> ${formatNumber(data.expPerAction)}${data.specialModifiers?.epiphany > 0 && typeof data.baseExpPerAction === 'number' ? ` (${t('不含顿悟', 'No Epiphany')} ${Math.abs(data.baseExpPerAction) < 1e5 ? Number(data.baseExpPerAction.toFixed(1)) : formatNumber(data.baseExpPerAction)})` : ''}</div>
            <div><strong>${t('每小时经验值:', 'Exp/h:')}</strong> ${formatNumber(data.expPerHour)}</div>
            ${(() => {
    if (data.isAlchemy && typeof data.alchemySuccessRate === 'number') {
      const catInfo = data.catalystName ? `${data.catalystName} (${data.catalystBonusText})` : t('无催化剂', 'No Catalyst');
      const teaBonus = data.teaBuffs?.alchemy_success && data.teaBuffs.alchemy_success > 0 ? ` + ${t('催化茶', 'Catalytic Tea')} (+${data.teaBuffs.alchemy_success.toFixed(2)}%)` : '';
      return `
                        <div style="border-top: 1px dashed rgba(255,255,255,0.3); margin-top: 6px; padding-top: 4px; color: #81ecec;">
                            <div><strong>${t('炼金成功率:', 'Alchemy Success Rate:')}</strong> ${(data.alchemySuccessRate * 100).toFixed(2)}%</div>
                            <div style="font-size: 0.85em; opacity: 0.85; margin-left: 6px;">${t('催化剂/茶水:', 'Catalyst/Tea:')} ${catInfo}${teaBonus}</div>
                        </div>
                    `;
    }
    return '';
  })()}
            ${(() => {
    const isSelfUseSkill = data.actionHrid && (data.actionHrid.includes('/cheesesmithing/') || data.actionHrid.includes('/crafting/') || data.actionHrid.includes('/tailoring/') || data.actionHrid.includes('/cooking/') || data.actionHrid.includes('/brewing/')) || data.skillHrid && (data.skillHrid === '/skills/cheesesmithing' || data.skillHrid === '/skills/crafting' || data.skillHrid === '/skills/tailoring' || data.skillHrid === '/skills/cooking' || data.skillHrid === '/skills/brewing');
    if (globals.profitSettings?.enableSelfUseCost && isSelfUseSkill && typeof data.costPerItem === 'number') {
      return `
                        <div style="border-top: 1px dashed rgba(255,255,255,0.3); margin-top: 6px; padding-top: 4px; color: #ffeb3b;">
                            <div><strong>${t('单件自用成本(不计税):', 'Cost/Item (No Tax):')}</strong> ${formatNumber(data.costPerItem)}</div>
                            <div style="font-size: 0.85em; opacity: 0.85; margin-left: 6px;">
                                ${t('原料:', 'Mat:')} ${formatNumber(data.materialCostPerItem)} | ${t('茶水:', 'Drink:')} ${formatNumber(data.drinkCostPerItem)}
                            </div>
                        </div>
                    `;
    }
    return '';
  })()}
        `;
      return content;
    }

    /**
     * 校验并补齐收益设置对象
     * @param {object} settings 待校验设置
     */
    function validateProfitSettings(settings) {
      if (!settings || typeof settings !== 'object') {
        settings = {};
      }
      const validCategories = ['multi_step', 'milking', 'foraging', 'woodcutting', 'cheesesmithing', 'crafting', 'tailoring', 'cooking', 'brewing', 'alchemy', 'alchemy_coinify', 'alchemy_decompose', 'alchemy_transmute'];
      const validDataSources = ['Official', 'Mooket'];

      const savedScrollModes = settings.scrollSimulationModes;
      settings.scrollSimulationModes = {};
      for (const scroll of SCROLL_SIMULATIONS) {
        const mode = savedScrollModes?.[scroll.key];
        settings.scrollSimulationModes[scroll.key] = ['on', 'off'].includes(mode) ? mode : 'default';
      }

      // 验证 price modes
      if (!['ask', 'bid'].includes(settings.materialPriceMode)) {
        settings.materialPriceMode = 'ask';
      }
      if (!['ask', 'bid'].includes(settings.productPriceMode)) {
        settings.productPriceMode = 'bid';
      }

      // 验证 display mode
      if (!['profit', 'exp'].includes(settings.displayMode)) {
        settings.displayMode = 'profit';
      }

      // 验证 textColor
      // Restore the factory color after the v1 white-default migration once.
      // Later explicit color choices (including white) remain unchanged.
      if (settings.profitTextColorVersion !== 2) {
        if (settings.profitTextColorVersion === 1 && String(settings.textColor).toLowerCase() === '#ffffff') settings.textColor = '#00ff00';
        settings.profitTextColorVersion = 2;
      }
      if (!settings.textColor) {
        settings.textColor = '#00ff00';
      }

      // 验证炼金子方案专属选项 (独立支持点金/分解/转化，并自动兼容旧版全局配置)
      const validCatalystModes = ['none', 'specific', 'prime'];
      const validateAlchemySubtype = (subSetting, legacyDefaults = {}) => {
        const res = typeof subSetting === 'object' && subSetting !== null ? {
          ...subSetting
        } : {};
        if (!Array.isArray(res.catalysts)) {
          res.catalysts = Array.isArray(legacyDefaults.catalysts) ? [...legacyDefaults.catalysts] : [...validCatalystModes];
        } else {
          res.catalysts = res.catalysts.filter(m => validCatalystModes.includes(m));
          if (res.catalysts.length === 0) res.catalysts = [...validCatalystModes];
        }
        if (typeof res.hideNegativeProfit !== 'boolean') {
          res.hideNegativeProfit = typeof legacyDefaults.hideNegativeProfit === 'boolean' ? legacyDefaults.hideNegativeProfit : true;
        }
        if (typeof res.minProfitFilter !== 'boolean') {
          res.minProfitFilter = typeof legacyDefaults.minProfitFilter === 'boolean' ? legacyDefaults.minProfitFilter : true;
        }
        if (typeof res.minProfitValue !== 'number' || isNaN(res.minProfitValue) || res.minProfitValue < 0) {
          res.minProfitValue = typeof legacyDefaults.minProfitValue === 'number' ? legacyDefaults.minProfitValue : 10;
        }
        if (typeof res.banEquipment !== 'boolean') {
          res.banEquipment = typeof legacyDefaults.banEquipment === 'boolean' ? legacyDefaults.banEquipment : true;
        }
        if (typeof res.equipLevelFilter !== 'boolean') {
          res.equipLevelFilter = typeof legacyDefaults.equipLevelFilter === 'boolean' ? legacyDefaults.equipLevelFilter : false;
        }
        if (typeof res.equipLevelRange !== 'string') {
          res.equipLevelRange = typeof legacyDefaults.equipLevelRange === 'string' ? legacyDefaults.equipLevelRange : '';
        }
        if (typeof res.banCharm !== 'boolean') {
          res.banCharm = typeof legacyDefaults.banCharm === 'boolean' ? legacyDefaults.banCharm : true;
        }

        // 开启装备/护符等级筛选时，自动确保排除装备与排除护符为 false
        if (res.equipLevelFilter === true) {
          res.banEquipment = false;
          res.banCharm = false;
        }
        return res;
      };
      const legacyAlchemyDefaults = {
        hideNegativeProfit: settings.alchemyHideNegativeProfit,
        minProfitFilter: settings.alchemyMinProfitFilter,
        minProfitValue: settings.alchemyMinProfitValue,
        banEquipment: settings.alchemyBanEquipment,
        banCharm: settings.alchemyBanCharm
      };
      settings.alchemyCoinify = validateAlchemySubtype(settings.alchemyCoinify, {
        ...legacyAlchemyDefaults,
        catalysts: settings.alchemyCoinifyCatalysts
      });
      settings.alchemyDecompose = validateAlchemySubtype(settings.alchemyDecompose, {
        ...legacyAlchemyDefaults,
        catalysts: settings.alchemyDecomposeCatalysts
      });
      settings.alchemyTransmute = validateAlchemySubtype(settings.alchemyTransmute, {
        ...legacyAlchemyDefaults,
        catalysts: settings.alchemyTransmuteCatalysts
      });

      // 验证 dataSourceKeys
      if (!Array.isArray(settings.dataSourceKeys)) {
        settings.dataSourceKeys = validDataSources;
      } else {
        settings.dataSourceKeys = settings.dataSourceKeys.filter(src => validDataSources.includes(src));
        if (settings.dataSourceKeys.length === 0) {
          settings.dataSourceKeys = validDataSources;
        }
      }

      // 验证 actionCategories
      const defaultActionCategories = ['milking', 'foraging', 'woodcutting', 'cheesesmithing', 'crafting', 'tailoring', 'cooking', 'brewing'];
      if (!Array.isArray(settings.actionCategories)) {
        settings.actionCategories = [...defaultActionCategories];
      } else {
        let cats = [...settings.actionCategories];
        if (cats.includes('alchemy')) {
          cats = cats.filter(c => c !== 'alchemy');
          if (!cats.includes('alchemy_coinify')) cats.push('alchemy_coinify');
          if (!cats.includes('alchemy_decompose')) cats.push('alchemy_decompose');
          if (!cats.includes('alchemy_transmute')) cats.push('alchemy_transmute');
        }
        settings.actionCategories = cats.filter(cat => validCategories.includes(cat));
        if (settings.actionCategories.length === 0) {
          settings.actionCategories = [...defaultActionCategories];
        }
      }

      // 验证 customPrices
      if (typeof settings.customPrices !== 'object' || settings.customPrices === null) {
        settings.customPrices = {};
      }

      // 验证 subCategories
      if (!Array.isArray(settings.subCategories)) {
        settings.subCategories = [];
      }

      // 验证 enableClickAction (默认为 true)
      if (typeof settings.enableClickAction !== 'boolean') {
        settings.enableClickAction = true;
      }

      // 验证 enableTaskSpeed (默认为 true)
      if (typeof settings.enableTaskSpeed !== 'boolean') {
        settings.enableTaskSpeed = true;
      }

      // 验证 enableSelfUseCost (默认为 false)
      if (typeof settings.enableSelfUseCost !== 'boolean') {
        settings.enableSelfUseCost = false;
      }

      // 验证 3 种独立催化剂 (默认为 none)
      const fallbackCat = ['none', 'specific', 'prime'].includes(settings.alchemyCatalystMode) ? settings.alchemyCatalystMode : 'none';
      if (!['none', 'specific', 'prime'].includes(settings.alchemyCoinifyCatalyst)) {
        settings.alchemyCoinifyCatalyst = fallbackCat;
      }
      if (!['none', 'specific', 'prime'].includes(settings.alchemyDecomposeCatalyst)) {
        settings.alchemyDecomposeCatalyst = fallbackCat;
      }
      if (!['none', 'specific', 'prime'].includes(settings.alchemyTransmuteCatalyst)) {
        settings.alchemyTransmuteCatalyst = fallbackCat;
      }

      // 验证 actionTypeLoadoutMap (装配模拟配置)
      if (typeof settings.actionTypeLoadoutMap !== 'object' || settings.actionTypeLoadoutMap === null) {
        settings.actionTypeLoadoutMap = {};
      }

      // 验证 multiStepItems (多步生产计算配置列表)
      if (!Array.isArray(settings.multiStepItems)) {
        settings.multiStepItems = [];
      } else {
        const seenIds = new Set();
        const cleaned = [];
        settings.multiStepItems.forEach((raw, idx) => {
          if (!raw || typeof raw !== 'object') return;
          const actionHrid = typeof raw.actionHrid === 'string' ? raw.actionHrid.trim() : '';
          if (!actionHrid.startsWith('/actions/')) return;
          const scope = raw.scope === 'with_materials' ? 'with_materials' : 'upgrade_only';
          const parsedSteps = parseInt(raw.steps, 10);
          const steps = raw.steps === 0 || raw.steps === 'all' ? 0 : !isNaN(parsedSteps) && parsedSteps >= 1 ? parsedSteps : 2;
          const buyFromMarket = Array.isArray(raw.buyFromMarket) ? [...new Set(raw.buyFromMarket.filter(h => typeof h === 'string' && h.startsWith('/items/')))] : [];
          const autoOptimize = raw.autoOptimize === true;
          let id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `ms_${idx}_${actionHrid}_${scope}_${steps}`;
          while (seenIds.has(id)) {
            id = `${id}_${cleaned.length}`;
          }
          seenIds.add(id);
          cleaned.push({
            id,
            actionHrid,
            scope,
            steps,
            buyFromMarket,
            autoOptimize
          });
        });
        settings.multiStepItems = cleaned;
      }
      return settings;
    }

    /**
     * 获取默认收益设置对象
     */
    function getDefaultProfitSettings() {
      const defaultAlchemySubtype = {
        catalysts: ['none', 'specific', 'prime'],
        hideNegativeProfit: true,
        minProfitFilter: true,
        minProfitValue: 10,
        banEquipment: true,
        equipLevelFilter: false,
        equipLevelRange: '',
        banCharm: true
      };
      return {
        materialPriceMode: 'ask',
        productPriceMode: 'bid',
        displayMode: 'profit',
        textColor: '#00ff00',
        profitTextColorVersion: 2,
        enableClickAction: true,
        enableTaskSpeed: true,
        enableSelfUseCost: false,
        scrollSimulationModes: { gourmet: 'default', efficiency: 'default', action_speed: 'default' },
        alchemyCoinify: {
          ...defaultAlchemySubtype
        },
        alchemyDecompose: {
          ...defaultAlchemySubtype
        },
        alchemyTransmute: {
          ...defaultAlchemySubtype
        },
        dataSourceKeys: ['Official', 'Mooket'],
        actionCategories: ['milking', 'foraging', 'woodcutting', 'cheesesmithing', 'crafting', 'tailoring', 'cooking', 'brewing'],
        customPrices: {},
        subCategories: [],
        actionTypeLoadoutMap: {},
        multiStepItems: []
      };
    }

    /**
     * 获取指定角色的存储 Key
     * @param {string|number|null} characterId 角色唯一 ID
     */
    function getCharacterSettingsKey(characterId) {
      if (characterId) {
        return `profitSettings2_char_${characterId}`;
      }
      return 'profitSettings2';
    }

    /**
     * 为指定角色加载专属设置（支持老版本全局设置平滑迁移）
     * @param {string|number|null} characterId 角色唯一 ID
     */
    function loadSettingsForCharacter(characterId) {
      const key = getCharacterSettingsKey(characterId);
      let raw = null;
      try {
        raw = typeof GM_getValue === 'function' ? GM_getValue(key, null) : null;
      } catch (e) {
        console.error('GM_getValue error for key', key, e);
      }
      if (raw) {
        try {
          const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
          if (parsed && typeof parsed === 'object') {
            return validateProfitSettings(parsed);
          }
        } catch (e) {
          console.error('Failed to parse settings for key', key, e);
        }
      }

      // 平滑数据迁移：如果该角色无专属配置，检查是否存在旧版全局配置
      if (characterId) {
        let legacyRaw = null;
        try {
          legacyRaw = typeof GM_getValue === 'function' ? GM_getValue('profitSettings2', null) : null;
        } catch (e) {}
        if (legacyRaw) {
          try {
            const legacyParsed = typeof legacyRaw === 'string' ? JSON.parse(legacyRaw) : legacyRaw;
            if (legacyParsed && typeof legacyParsed === 'object') {
              const migrated = validateProfitSettings(legacyParsed);
              if (typeof GM_setValue === 'function') {
                GM_setValue(key, JSON.stringify(migrated));
              }
              return migrated;
            }
          } catch (e) {}
        }
      }
      return validateProfitSettings(getDefaultProfitSettings());
    }

    /**
     * 保存当前角色设置
     * @param {object} settings 设置对象
     * @param {string|number|null} characterId 角色唯一 ID
     */
    function saveSettingsForCharacter(settings, characterId) {
      const targetCharId = characterId || globals.characterId;
      const validated = validateProfitSettings(settings);
      const key = getCharacterSettingsKey(targetCharId);
      try {
        if (typeof GM_setValue === 'function') {
          GM_setValue(key, JSON.stringify(validated));
          if (targetCharId) {
            GM_setValue('profitSettings2_last_char', String(targetCharId));
          }
        }
      } catch (e) {
        console.error('GM_setValue error in saveSettingsForCharacter:', e);
      }
      return validated;
    }

    /**
     * 切换到指定角色并热重载设置
     * @param {string|number} characterId 角色唯一 ID
     * @param {string} characterName 角色名称
     */
    function switchCharacterSettings(characterId, characterName) {
      if (!characterId) return;
      const isDifferent = String(globals.characterId) !== String(characterId);
      if (isDifferent) cancelProfit2CardClick();
      globals.characterId = characterId;
      if (characterName) {
        globals.characterName = characterName;
      }
      if (isDifferent) {
        globals.initCharacterData_personalActionTypeBuffsMap = {};
        const charSettings = loadSettingsForCharacter(characterId);
        globals.profitSettings = charSettings;
      }
    }

    /**
     * 重置当前角色设置
     * @param {string|number|null} characterId 角色唯一 ID
     */
    function resetSettingsForCharacter(characterId) {
      const targetCharId = characterId || globals.characterId;
      const key = getCharacterSettingsKey(targetCharId);
      try {
        if (typeof GM_deleteValue === 'function') {
          GM_deleteValue(key);
        } else if (typeof GM_setValue === 'function') {
          GM_setValue(key, '');
        }
      } catch (e) {}
    }

    const subCategoryOptions = {
      cheesesmithing: [{
        value: "/action_categories/cheesesmithing/tool",
        en: "Tool"
      }, {
        value: "/action_categories/cheesesmithing/main_hand",
        en: "Main Hand"
      }, {
        value: "/action_categories/cheesesmithing/two_hand",
        en: "Two Hand"
      }, {
        value: "/action_categories/cheesesmithing/off_hand",
        en: "Off Hand"
      }, {
        value: "/action_categories/cheesesmithing/feet",
        en: "Feet"
      }, {
        value: "/action_categories/cheesesmithing/hands",
        en: "Hands"
      }, {
        value: "/action_categories/cheesesmithing/head",
        en: "Head"
      }, {
        value: "/action_categories/cheesesmithing/legs",
        en: "Legs"
      }, {
        value: "/action_categories/cheesesmithing/body",
        en: "Body"
      }],
      crafting: [{
        value: "/action_categories/crafting/crossbow",
        en: "Crossbow"
      }, {
        value: "/action_categories/crafting/bow",
        en: "Bow"
      }, {
        value: "/action_categories/crafting/staff",
        en: "Staff"
      }, {
        value: "/action_categories/crafting/off_hand",
        en: "Off Hand"
      }, {
        value: "/action_categories/crafting/ring",
        en: "Ring"
      }, {
        value: "/action_categories/crafting/earrings",
        en: "Earrings"
      }, {
        value: "/action_categories/crafting/neck",
        en: "Neck"
      }, {
        value: "/action_categories/crafting/charm",
        en: "Charm"
      }, {
        value: "/action_categories/crafting/trinket",
        en: "Trinket"
      }, {
        value: "/action_categories/crafting/talisman",
        en: "Talisman"
      }],
      tailoring: [{
        value: "/action_categories/tailoring/feet",
        en: "Feet"
      }, {
        value: "/action_categories/tailoring/hands",
        en: "Hands"
      }, {
        value: "/action_categories/tailoring/head",
        en: "Head"
      }, {
        value: "/action_categories/tailoring/legs",
        en: "Legs"
      }, {
        value: "/action_categories/tailoring/body",
        en: "Body"
      }, {
        value: "/action_categories/tailoring/pouch",
        en: "Pouch"
      }, {
        value: "/action_categories/tailoring/belt",
        en: "Belt"
      }, {
        value: "/action_categories/tailoring/back",
        en: "Back"
      }]
    };
    function getCatName(val, en) {
      if (globals.isZHInGameSetting) {
        syncGameTranslations();
        if (ZHActionCategoryNames[val]) {
          return ZHActionCategoryNames[val];
        }
      }
      const zhMap = {
        "Tool": "工具",
        "Main Hand": "主手",
        "Two Hand": "双手",
        "Off Hand": "副手",
        "Feet": "脚部",
        "Hands": "手部",
        "Head": "头部",
        "Legs": "腿部",
        "Body": "身体",
        "Crossbow": "十字弓",
        "Bow": "弓",
        "Staff": "法杖",
        "Ring": "戒指",
        "Earrings": "耳环",
        "Neck": "项链",
        "Charm": "护符",
        "Trinket": "饰品",
        "Talisman": "符石",
        "Pouch": "袋子",
        "Belt": "腰带",
        "Back": "背部"
      };
      return globals.isZHInGameSetting ? zhMap[en] || en : en;
    }
    const getSubCategoriesHTML = type => {
      if (!subCategoryOptions[type]) return '';
      return `
        <div class="ms-3 mt-1 mb-2 p-2 rounded" style="font-size: 0.82em; display: flex; flex-wrap: wrap; gap: 6px; background: rgba(32, 20, 10, 0.7); border: 1px solid rgba(128, 70, 0, 0.3);">
            ${subCategoryOptions[type].map(opt => `
                <div class="form-check form-check-inline m-0 me-2 d-flex align-items-center gap-1">
                    <input class="form-check-input mwi-profit2-sub-category-check" type="checkbox" id="mwi-profit2-sub_${opt.value.replace(/\//g, '_')}" value="${opt.value}" style="accent-color: #e67e22; margin-top: 0;">
                    <label class="form-check-label" style="white-space: nowrap; color: #f1e4d3; cursor: pointer;" for="mwi-profit2-sub_${opt.value.replace(/\//g, '_')}">${getCatName(opt.value, opt.en)}</label>
                </div>
            `).join('')}
        </div>
    `;
    };
    const skillCategoryActionTypes = [{
      type: "/action_types/milking",
      zh: "挤奶",
      en: "Milking"
    }, {
      type: "/action_types/foraging",
      zh: "采摘",
      en: "Foraging"
    }, {
      type: "/action_types/woodcutting",
      zh: "伐木",
      en: "Woodcutting"
    }, {
      type: "/action_types/cheesesmithing",
      zh: "奶酪锻造",
      en: "Cheesesmithing"
    }, {
      type: "/action_types/crafting",
      zh: "制作",
      en: "Crafting"
    }, {
      type: "/action_types/tailoring",
      zh: "缝纫",
      en: "Tailoring"
    }, {
      type: "/action_types/cooking",
      zh: "烹饪",
      en: "Cooking"
    }, {
      type: "/action_types/brewing",
      zh: "冲泡",
      en: "Brewing"
    }, {
      type: "/action_types/alchemy",
      zh: "炼金",
      en: "Alchemy"
    }, {
      type: "/action_types/enhancing",
      zh: "强化",
      en: "Enhancing"
    }];
    const getLoadoutsHTML = () => {
      let loadouts = [];
      try {
        const mwiObj = typeof getMwiObj === 'function' ? getMwiObj() : window.getMwiObj?.();
        const memMap = mwiObj?.game?.state?.characterLoadoutMap || mwiObj?.game?.state?.actionPresetsMap;
        if (memMap) {
          const entries = memMap instanceof Map ? [...memMap.values()] : Object.values(memMap);
          if (entries.length > 0) {
            loadouts = entries;
          }
        }
      } catch (e) {}
      if (loadouts.length === 0 && globals.characterLoadoutMap) {
        const map = globals.characterLoadoutMap;
        loadouts = map instanceof Map ? [...map.values()] : Object.values(map);
      }
      const availableLoadouts = loadouts.filter(l => l && l.actionTypeHrid !== '/action_types/combat');
      return `
        <div class="p-3 mb-3 rounded" style="background: #20140a; border: 1px solid #804600;">
            <label class="form-label d-flex justify-content-between align-items-center w-100 mb-0" data-mwi-profit2-toggle="collapse" data-mwi-profit2-target="#mwi-profit2-loadoutSimulationCollapse" aria-expanded="false" aria-controls="mwi-profit2-loadoutSimulationCollapse" style="cursor: pointer; color: #ffb74d; font-weight: bold; font-size: 0.95em;">
                <span>🥋 ${t('技能装配模拟', 'Loadout Simulation')}</span>
                <span style="font-size: 0.8em; color: #ffd54f;">▼</span>
            </label>
            <div class="collapse mt-2" id="mwi-profit2-loadoutSimulationCollapse">
                <div style="font-size: 0.82em; color: #c4b5a5; margin-bottom: 10px; border-top: 1px dashed rgba(128, 70, 0, 0.4); padding-top: 6px;">
                    ${t('为各技能分类指定计算收益时使用的预设装配（含装备与茶水），未指定则使用当前穿戴：', 'Assign preset loadouts to simulate profits per skill category. Default uses current gear:')}
                </div>
                <div class="row g-2">
                    ${skillCategoryActionTypes.map(cat => {
    const selectId = `loadout_select_${cat.type.replace(/\//g, '_')}`;
    return `
                            <div class="col-12 col-md-6 d-flex align-items-center justify-content-between p-1 rounded" style="font-size: 0.85em; background: rgba(43, 26, 10, 0.5);">
                                <label class="form-label mb-0 me-2 text-truncate" style="white-space: nowrap; color: #ffca28; font-weight: 500;">${t(cat.zh, cat.en)}:</label>
                                <select class="form-select form-select-sm mwi-profit2-action-loadout-select" id="mwi-profit2-${selectId}" data-action-type="${cat.type}" style="max-width: 170px; background-color: #2b1a0a; color: #f1e4d3; border: 1px solid #804600;">
                                    <option value="">${t('默认 (当前配置)', 'Default (Current)')}</option>
                                    ${availableLoadouts.map(l => `
                                        <option value="${l.id}">${l.name || `${t('装配', 'Loadout')} #${l.id}`}</option>
                                    `).join('')}
                                </select>
                            </div>
                        `;
  }).join('')}
                </div>
            </div>
        </div>
    `;
    };

    /**
     * 动态生成炼金子方案（点金/分解/转化）独立卡片 HTML
     */
    const getAlchemySubtypeCardHTML = (subtypeKey, icon, titleZh, titleEn) => {
      return `
    <div class="mb-2 p-2 rounded" style="background-color: rgba(43, 26, 10, 0.6); border: 1px solid #603813;">
        <div class="fw-bold mb-2 d-flex justify-content-between align-items-center" style="color: #ffca28; font-size: 0.88em; border-bottom: 1px dashed rgba(128, 70, 0, 0.4); padding-bottom: 3px;">
            <span>${icon} ${t(titleZh, titleEn)}</span>
        </div>
        
        <!-- 催化剂模拟 -->
        <div class="mb-2">
            <div style="font-size: 0.8em; color: #ffb74d; margin-bottom: 3px; font-weight: 500;">🧪 ${t('催化剂模拟方案', 'Catalyst Options')}</div>
            <div class="d-flex flex-wrap gap-2" style="font-size: 0.85em;">
                <div class="form-check form-check-inline mb-0">
                    <input class="form-check-input" type="checkbox" id="mwi-profit2-${subtypeKey}_none" value="none" style="accent-color: #e67e22;">
                    <label class="form-check-label" for="mwi-profit2-${subtypeKey}_none" style="color: #f1e4d3;">${t('无催化剂', 'None')}</label>
                </div>
                <div class="form-check form-check-inline mb-0">
                    <input class="form-check-input" type="checkbox" id="mwi-profit2-${subtypeKey}_specific" value="specific" style="accent-color: #e67e22;">
                    <label class="form-check-label" for="mwi-profit2-${subtypeKey}_specific" style="color: #f1e4d3;">${t('专用 (+15%)', 'Specific (+15%)')}</label>
                </div>
                <div class="form-check form-check-inline mb-0">
                    <input class="form-check-input" type="checkbox" id="mwi-profit2-${subtypeKey}_prime" value="prime" style="accent-color: #e67e22;">
                    <label class="form-check-label" for="mwi-profit2-${subtypeKey}_prime" style="color: #f1e4d3;">${t('通用 (+25%)', 'Prime (+25%)')}</label>
                </div>
            </div>
        </div>

        <!-- 专属过滤选项 -->
        <div class="pt-2" style="border-top: 1px dashed rgba(128, 70, 0, 0.3);">
            <div style="font-size: 0.8em; color: #ffb74d; margin-bottom: 3px; font-weight: 500;">🛡️ ${t('专属过滤选项', 'Filter Options')}</div>
            <div class="form-check mb-1">
                <input class="form-check-input" type="checkbox" id="mwi-profit2-${subtypeKey}_hideNegative" style="accent-color: #e67e22;">
                <label class="form-check-label" for="mwi-profit2-${subtypeKey}_hideNegative" style="font-size: 0.85em; color: #f1e4d3;">${t('隐藏亏损动作（利润为负）', 'Hide Negative Profit Actions')}</label>
            </div>
            <div class="form-check mb-1" style="line-height: 1.8;">
                <input class="form-check-input" type="checkbox" id="mwi-profit2-${subtypeKey}_minProfitCheck" style="accent-color: #e67e22;">
                <label class="form-check-label d-inline" for="mwi-profit2-${subtypeKey}_minProfitCheck" style="font-size: 0.85em; color: #f1e4d3; vertical-align: middle;">${t('隐藏日利润低于：', 'Hide Daily Profit Below:')}</label>
                <input type="number" step="1" min="0" class="form-control form-control-sm text-center d-inline-block px-1" id="mwi-profit2-${subtypeKey}_minProfitInput" style="width: 55px; height: 20px; line-height: 18px; vertical-align: middle; margin: 0 3px; background: #2b1a0a; color: #ffd54f; border: 1px solid #804600; font-weight: bold; font-size: 11px; padding: 0;">
                <span style="color: #ffca28; font-size: 0.82em; font-weight: bold; vertical-align: middle;">M</span>
            </div>
            <div class="form-check mb-1">
                <input class="form-check-input" type="checkbox" id="mwi-profit2-${subtypeKey}_banEquipment" style="accent-color: #e67e22;">
                <label class="form-check-label" for="mwi-profit2-${subtypeKey}_banEquipment" style="font-size: 0.85em; color: #f1e4d3;">${t('排除装备（武器/防具/工具等）', 'Exclude Equipment')}</label>
            </div>
            <div class="form-check mb-1">
                <input class="form-check-input" type="checkbox" id="mwi-profit2-${subtypeKey}_banCharm" style="accent-color: #e67e22;">
                <label class="form-check-label" for="mwi-profit2-${subtypeKey}_banCharm" style="font-size: 0.85em; color: #f1e4d3;">${t('排除护符（各类生产/战斗护符）', 'Exclude Charms')}</label>
            </div>
            <div class="form-check" style="line-height: 1.8;">
                <input class="form-check-input" type="checkbox" id="mwi-profit2-${subtypeKey}_equipLevelCheck" style="accent-color: #e67e22;">
                <label class="form-check-label d-inline" for="mwi-profit2-${subtypeKey}_equipLevelCheck" style="font-size: 0.85em; color: #f1e4d3; vertical-align: middle;">${t('筛选装备/护符等级：', 'Filter Equip/Charm Level:')}</label>
                <input type="text" class="form-control form-control-sm text-center d-inline-block px-1" id="mwi-profit2-${subtypeKey}_equipLevelInput" placeholder="10-50" style="width: 65px; height: 20px; line-height: 18px; vertical-align: middle; margin: 0 3px; background: #2b1a0a; color: #ffd54f; border: 1px solid #804600; font-weight: bold; font-size: 11px; padding: 0;">
                <span style="color: #ffca28; font-size: 0.82em; font-weight: bold; vertical-align: middle;">${t('级', 'Lvl')}</span>
            </div>
        </div>
    </div>
    `;
    };

    /**
     * 动态生成模态框 HTML
     * 确保每次打开设置时都能根据当前语言渲染文本，且与赞助面板视觉完全统一
     */
    const getModalHTML = () => `
    <dialog class="modal mwi-profit2-dialog" id="mwi-profit2-profitSettingsModal" tabindex="-1" style="z-index: 100000;">
        <div class="modal-dialog modal-dialog-centered modal-lg">
            <div class="modal-content" style="color: #f1e4d3; background-color: #1a120c; border: 1px solid #804600; box-shadow: 0 10px 30px rgba(0,0,0,0.8); border-radius: 8px; overflow: hidden;">
                <div class="modal-header" style="background: #23160e; border-bottom: 1px solid #804600; padding: 12px 18px;">
                    <h5 class="modal-title" style="color: #ffb74d; font-weight: bold; font-size: 1.15rem; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                        <span>⚙️</span> ${t('收益2设置', 'Profit 2 Settings')}
                        ${globals.characterName ? `<span class="badge" style="font-size: 0.72em; background: #804600; color: #f1e4d3; font-weight: normal; border: 1px solid #d35400; border-radius: 4px; padding: 2px 6px;">👤 ${globals.characterName}</span>` : ''}
                    </h5>
                    <button type="button" class="btn-close btn-close-white" data-mwi-profit2-dismiss="modal" aria-label="Close"></button>
                </div>
                <div class="modal-body" style="padding: 16px 18px; max-height: 75vh; overflow-y: auto; background: #1a120c;">
                    <!-- 1. 基础与显示设置 -->
                    <div class="p-3 mb-3 rounded" style="background: #20140a; border: 1px solid #804600;">
                        <div class="fw-bold mb-2 pb-1" style="color: #ffb74d; border-bottom: 1px dashed rgba(128, 70, 0, 0.4); font-size: 0.95em;">
                            📊 ${t('基础计算与显示', 'General & Display')}
                        </div>
                        
                        <div class="row g-2 mb-2">
                            <div class="col-6">
                                <label class="form-label mb-1" style="font-size: 0.85em; color: #ffca28;">${t('原料进货方式', 'Material Buy Mode')}</label>
                                <select class="form-select form-select-sm" id="mwi-profit2-materialPriceMode" style="background: #2b1a0a; color: #f1e4d3; border: 1px solid #804600;">
                                    <option value="ask">${t('高买 (Ask)', 'Ask (High)')}</option>
                                    <option value="bid">${t('低买 (Bid)', 'Bid (Low)')}</option>
                                </select>
                            </div>
                            <div class="col-6">
                                <label class="form-label mb-1" style="font-size: 0.85em; color: #ffca28;">${t('产品出货方式', 'Product Sell Mode')}</label>
                                <select class="form-select form-select-sm" id="mwi-profit2-productPriceMode" style="background: #2b1a0a; color: #f1e4d3; border: 1px solid #804600;">
                                    <option value="ask">${t('高卖 (Ask)', 'Ask (High)')}</option>
                                    <option value="bid">${t('低卖 (Bid)', 'Bid (Low)')}</option>
                                </select>
                            </div>
                        </div>

                        <div class="row g-2 mb-2 align-items-center">
                            <div class="col-7">
                                <label class="form-label mb-1" style="font-size: 0.85em; color: #ffca28;">${t('面板显示信息', 'Panel Display Info')}</label>
                                <select class="form-select form-select-sm" id="mwi-profit2-panelDisplayMode" style="background: #2b1a0a; color: #f1e4d3; border: 1px solid #804600;">
                                    <option value="profit">${t('日利润', 'Profit per Day')}</option>
                                    <option value="exp">${t('每小时经验', 'Exp per Hour')}</option>
                                </select>
                            </div>
                            <div class="col-5">
                                <label class="form-label mb-1" style="font-size: 0.85em; color: #ffca28;">${t('文字颜色', 'Text Color')}</label>
                                <div class="d-flex align-items-center gap-2">
                                    <input type="color" class="form-control form-control-color p-0" id="mwi-profit2-panelTextColor" style="width: 38px; height: 31px; border: 1px solid #804600; background: #2b1a0a; border-radius: 4px; cursor: pointer;">
                                    <span style="font-size: 0.8em; color: #aaa;">${t('标签文字', 'Label')}</span>
                                </div>
                            </div>
                        </div>

                        <div class="mt-2 pt-2" style="border-top: 1px dashed rgba(128, 70, 0, 0.3);">
                            <div class="form-check mb-1">
                                <input class="form-check-input" type="checkbox" id="mwi-profit2-enableClickActionCheck" style="accent-color: #e67e22;">
                                <label class="form-check-label" for="mwi-profit2-enableClickActionCheck" style="font-size: 0.88em; color: #f1e4d3;">${t('单击图标跳转行动（双击打开市场）', 'Single click for action (double click for market)')}</label>
                            </div>
                            <div class="form-check mb-1">
                                <input class="form-check-input" type="checkbox" id="mwi-profit2-enableTaskSpeedCheck" style="accent-color: #e67e22;">
                                <label class="form-check-label" for="mwi-profit2-enableTaskSpeedCheck" style="font-size: 0.88em; color: #f1e4d3;">${t('对在任务列表的动作计算任务速度加成', 'Calculate task speed for actions in task list')}</label>
                            </div>
                            <div class="form-check">
                                <input class="form-check-input" type="checkbox" id="mwi-profit2-enableSelfUseCostCheck" style="accent-color: #e67e22;">
                                <label class="form-check-label" for="mwi-profit2-enableSelfUseCostCheck" style="font-size: 0.88em; color: #f1e4d3;">${t('自用成本模式（锻造/制作/缝纫/烹饪/冲泡）（不计税率）', 'Self-Use Cost Mode (Crafting/Tailoring/Cheesesmithing/Cooking/Brewing) (No Tax)')}</label>
                            </div>
                        </div>
                    </div>

                    <!-- 2. 装配模拟 -->
                    ${getLoadoutsHTML()}

                    <!-- 3. 动作分类显示 -->
                    <div class="p-3 mb-3 rounded" style="background: #20140a; border: 1px solid #804600;">
                        <label class="form-label d-flex justify-content-between align-items-center w-100 mb-0" data-mwi-profit2-toggle="collapse" data-mwi-profit2-target="#mwi-profit2-actionCategoriesCollapse" aria-expanded="false" aria-controls="mwi-profit2-actionCategoriesCollapse" style="cursor: pointer; color: #ffb74d; font-weight: bold; font-size: 0.95em;">
                            <span>📂 ${t('显示的动作分类', 'Action Categories')}</span>
                            <span style="font-size: 0.8em; color: #ffd54f;">▼</span>
                        </label>
                        <div class="collapse mt-2" id="mwi-profit2-actionCategoriesCollapse">
                            <div style="border-top: 1px dashed rgba(128, 70, 0, 0.4); padding-top: 8px;">
                                <div class="mb-2 p-2 rounded d-flex align-items-center gap-1" style="background: rgba(128, 70, 0, 0.2); border: 1px dashed rgba(230, 126, 34, 0.6); color: #ffca28; font-size: 0.82em; font-weight: 500;">
                                    <span>⚠️</span>
                                    <span>${t('不建议同时开启所有分类，可能会导致卡顿！', 'Warning: Enabling all categories simultaneously may cause stuttering!')}</span>
                                </div>
                                <div class="row g-2 mb-2">
                                    <div class="col-4">
                                        <div class="form-check">
                                            <input class="form-check-input" type="checkbox" id="mwi-profit2-milkingCheck" value="milking" style="accent-color: #e67e22;">
                                            <label class="form-check-label" for="mwi-profit2-milkingCheck" style="color: #f1e4d3;">${t('挤奶', 'Milking')}</label>
                                        </div>
                                    </div>
                                    <div class="col-4">
                                        <div class="form-check">
                                            <input class="form-check-input" type="checkbox" id="mwi-profit2-foragingCheck" value="foraging" style="accent-color: #e67e22;">
                                            <label class="form-check-label" for="mwi-profit2-foragingCheck" style="color: #f1e4d3;">${t('采摘', 'Foraging')}</label>
                                        </div>
                                    </div>
                                    <div class="col-4">
                                        <div class="form-check">
                                            <input class="form-check-input" type="checkbox" id="mwi-profit2-woodcuttingCheck" value="woodcutting" style="accent-color: #e67e22;">
                                            <label class="form-check-label" for="mwi-profit2-woodcuttingCheck" style="color: #f1e4d3;">${t('伐木', 'Woodcutting')}</label>
                                        </div>
                                    </div>
                                    <div class="col-6">
                                        <div class="form-check">
                                            <input class="form-check-input" type="checkbox" id="mwi-profit2-cookingCheck" value="cooking" style="accent-color: #e67e22;">
                                            <label class="form-check-label" for="mwi-profit2-cookingCheck" style="color: #f1e4d3;">${t('烹饪', 'Cooking')}</label>
                                        </div>
                                    </div>
                                    <div class="col-6">
                                        <div class="form-check">
                                            <input class="form-check-input" type="checkbox" id="mwi-profit2-brewingCheck" value="brewing" style="accent-color: #e67e22;">
                                            <label class="form-check-label" for="mwi-profit2-brewingCheck" style="color: #f1e4d3;">${t('冲泡', 'Brewing')}</label>
                                        </div>
                                    </div>
                                </div>

                                <div class="p-2 mb-2 rounded" style="background: rgba(43, 26, 10, 0.5); border: 1px solid rgba(128, 70, 0, 0.3);">
                                    <div style="color: #ffca28; font-size: 0.8em; margin-bottom: 6px;">
                                        ⚠️ ${t('制造装备时请确保材料价格为实时价格', 'Ensure equipment prices are real-time')}
                                    </div>
                                    <div class="form-check mb-1">
                                        <input class="form-check-input" type="checkbox" id="mwi-profit2-cheesesmithingCheck" value="cheesesmithing" style="accent-color: #e67e22;">
                                        <label class="form-check-label fw-bold" for="mwi-profit2-cheesesmithingCheck" style="color: #ffca28;">${t('奶酪锻造', 'Cheesesmithing')}</label>
                                    </div>
                                    ${getSubCategoriesHTML('cheesesmithing')}

                                    <div class="form-check mb-1">
                                        <input class="form-check-input" type="checkbox" id="mwi-profit2-craftingCheck" value="crafting" style="accent-color: #e67e22;">
                                        <label class="form-check-label fw-bold" for="mwi-profit2-craftingCheck" style="color: #ffca28;">${t('制作', 'Crafting')}</label>
                                    </div>
                                    ${getSubCategoriesHTML('crafting')}

                                    <div class="form-check mb-1">
                                        <input class="form-check-input" type="checkbox" id="mwi-profit2-tailoringCheck" value="tailoring" style="accent-color: #e67e22;">
                                        <label class="form-check-label fw-bold" for="mwi-profit2-tailoringCheck" style="color: #ffca28;">${t('缝纫', 'Tailoring')}</label>
                                    </div>
                                    ${getSubCategoriesHTML('tailoring')}
                                </div>

                                <div class="row g-2">
                                    <div class="col-4">
                                        <div class="form-check">
                                            <input class="form-check-input" type="checkbox" id="mwi-profit2-alchemy_coinifyCheck" value="alchemy_coinify" style="accent-color: #e67e22;">
                                            <label class="form-check-label" for="mwi-profit2-alchemy_coinifyCheck" style="color: #f1e4d3;">${t('炼金: 点金', 'Alchemy: Coinify')}</label>
                                        </div>
                                    </div>
                                    <div class="col-4">
                                        <div class="form-check">
                                            <input class="form-check-input" type="checkbox" id="mwi-profit2-alchemy_decomposeCheck" value="alchemy_decompose" style="accent-color: #e67e22;">
                                            <label class="form-check-label" for="mwi-profit2-alchemy_decomposeCheck" style="color: #f1e4d3;">${t('炼金: 分解', 'Alchemy: Decompose')}</label>
                                        </div>
                                    </div>
                                    <div class="col-4">
                                        <div class="form-check">
                                            <input class="form-check-input" type="checkbox" id="mwi-profit2-alchemy_transmuteCheck" value="alchemy_transmute" style="accent-color: #e67e22;">
                                            <label class="form-check-label" for="mwi-profit2-alchemy_transmuteCheck" style="color: #f1e4d3;">${t('炼金: 转化', 'Alchemy: Transmute')}</label>
                                        </div>
                                    </div>
                                    <div class="col-12 mt-1 pt-1" style="border-top: 1px dashed rgba(128, 70, 0, 0.3);">
                                        <div class="form-check">
                                            <input class="form-check-input" type="checkbox" id="mwi-profit2-multi_stepCheck" value="multi_step" style="accent-color: #e67e22;">
                                            <label class="form-check-label fw-bold" for="mwi-profit2-multi_stepCheck" style="color: #81ecec;">🔗 ${t('多步生产（显示在面板顶部）', 'Multi-Step Production (Pinned at Top)')}</label>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- 4. 炼金专属设置 -->
                    <div class="p-3 mb-3 rounded" style="background: #20140a; border: 1px solid #804600;">
                        <label class="form-label d-flex justify-content-between align-items-center w-100 mb-0" data-mwi-profit2-toggle="collapse" data-mwi-profit2-target="#mwi-profit2-alchemyCatalystsCollapse" aria-expanded="false" aria-controls="mwi-profit2-alchemyCatalystsCollapse" style="cursor: pointer; color: #ffb74d; font-weight: bold; font-size: 0.95em;">
                            <span>⚗️ ${t('炼金专属设置（催化剂与过滤）', 'Alchemy Settings')}</span>
                            <span style="font-size: 0.8em; color: #ffd54f;">▼</span>
                        </label>
                        <div class="collapse mt-2" id="mwi-profit2-alchemyCatalystsCollapse">
                            ${getAlchemySubtypeCardHTML('alchemyCoinify', '💰', '点金方案设置', 'Coinify Options')}
                            ${getAlchemySubtypeCardHTML('alchemyDecompose', '🔨', '分解方案设置', 'Decompose Options')}
                            ${getAlchemySubtypeCardHTML('alchemyTransmute', '🔄', '转化方案设置', 'Transmute Options')}
                        </div>
                    </div>

                    <!-- 5. 多步生产计算 -->
                    <div class="p-3 mb-3 rounded" style="background: #20140a; border: 1px solid #804600;">
                        <label class="form-label d-flex justify-content-between align-items-center w-100 mb-0" data-mwi-profit2-toggle="collapse" data-mwi-profit2-target="#mwi-profit2-multiStepCollapse" aria-expanded="false" aria-controls="mwi-profit2-multiStepCollapse" style="cursor: pointer; color: #ffb74d; font-weight: bold; font-size: 0.95em;">
                            <span>🔗 ${t('多步生产计算（免中间税费 / 自选步数）', 'Multi-Step Production (Tax-Free Intermediates)')} <span id="mwi-profit2-multiStepCountBadge" class="badge ms-1" style="background: #804600; color: #ffd54f; font-size: 0.78em;">0</span></span>
                            <span style="font-size: 0.8em; color: #ffd54f;">▼</span>
                        </label>
                        <div class="collapse mt-2" id="mwi-profit2-multiStepCollapse">
                            <div style="font-size: 0.8em; color: #c4b5a5; margin-bottom: 8px; border-top: 1px dashed rgba(128, 70, 0, 0.4); padding-top: 6px;">
                                ${t('选择指定物品并设定要自行生产的步数（默认 2 步，支持同物品添加不同步数对比），各步骤自动应用对应技能的当前配装或装配模拟：', 'Pick items and choose how many steps to self-craft (default 2 steps; same item can be added with different step counts to compare). Each step uses its own skill loadout/buffs:')}
                            </div>
                            <div style="display: flex; gap: 6px; align-items: flex-end; flex-wrap: wrap; margin-bottom: 6px;">
                                <div style="flex: 2; min-width: 150px; position: relative;">
                                    <div style="font-size: 0.8em; color: #ffca28; margin-bottom: 2px;">${t('目标物品', 'Target Item')}</div>
                                    <div class="input-group input-group-sm">
                                        <input type="text" class="form-control form-control-sm" id="mwi-profit2-multiStepItemInput" placeholder="${t('输入关键词即时搜索（如：究极 咖啡）...', 'Type to search (e.g. Ultra Coffee)...')}" autocomplete="off" style="background: #2b1a0a; color: #f1e4d3; border: 1px solid #804600;">
                                        <button class="btn btn-outline-secondary" type="button" id="mwi-profit2-clearMultiStepItemBtn" title="${t('清空', 'Clear')}" style="padding: 0 8px; border-color: #804600; color: #ffca28;">&times;</button>
                                    </div>
                                    <div id="mwi-profit2-multiStepDropdown" style="display: none; position: absolute; top: calc(100% + 2px); left: 0; right: 0; z-index: 1060; max-height: 220px; overflow-y: auto; background: #1e130b; border: 1px solid #e67e22; border-radius: 4px; box-shadow: 0 6px 18px rgba(0, 0, 0, 0.85);"></div>
                                </div>
                                <div style="flex: 1.1; min-width: 115px;">
                                    <div style="font-size: 0.8em; color: #ffca28; margin-bottom: 2px;">${t('展开范围', 'Scope')}</div>
                                    <select class="form-select form-select-sm" id="mwi-profit2-multiStepScopeSelect" style="background: #2b1a0a; color: #f1e4d3; border: 1px solid #804600;">
                                        <option value="upgrade_only">${t('仅升级链', 'Upgrade Only')}</option>
                                        <option value="with_materials">${t('含可制造材料', 'With Materials')}</option>
                                    </select>
                                </div>
                                <div style="flex: 1; min-width: 95px;">
                                    <div style="font-size: 0.8em; color: #ffca28; margin-bottom: 2px;">${t('生产步数', 'Steps')}</div>
                                    <select class="form-select form-select-sm" id="mwi-profit2-multiStepStepsSelect" style="background: #2b1a0a; color: #f1e4d3; border: 1px solid #804600;">
                                        <option value="2">2 ${t('步', 'Steps')}</option>
                                    </select>
                                </div>
                                <div>
                                    <button class="btn btn-sm" type="button" id="mwi-profit2-addMultiStepBtn" style="background: linear-gradient(135deg, #e67e22, #d35400); color: #fff; font-weight: bold; border: none; height: 31px; padding: 0 12px; border-radius: 4px;">${t('添加', 'Add')}</button>
                                </div>
                            </div>
                            <div class="form-check mb-1" style="font-size: 0.8em;">
                                <input class="form-check-input" type="checkbox" id="mwi-profit2-multiStepAutoOptCheck" style="accent-color: #e67e22;">
                                <label class="form-check-label" for="mwi-profit2-multiStepAutoOptCheck" style="color: #81ecec; cursor: pointer;">🤖 ${t('自动最优推荐（在所选步数内自动对比：全自产 / 直接市场买 / 某步市场买，推荐日利润最高方案）', 'Auto-Recommend Optimal Plan (auto-compare self-craft vs market buy per step for max daily profit)')}</label>
                            </div>
                            <div id="mwi-profit2-multiStepAddPreview" style="font-size: 0.78em; color: #81ecec; margin-bottom: 8px; min-height: 16px;"></div>
                            <div id="mwi-profit2-multiStepItemsList" style="max-height: 220px; overflow-y: auto; background: #27180d; border: 1px solid #804600; border-radius: 4px; padding: 6px;">
                            </div>
                        </div>
                    </div>

                    <!-- 6. 自定义价格 -->
                    <div class="p-3 rounded" style="background: #20140a; border: 1px solid #804600;">
                        <div class="fw-bold mb-2 pb-1" style="color: #ffb74d; border-bottom: 1px dashed rgba(128, 70, 0, 0.4); font-size: 0.95em;">
                            🏷️ ${t('自定义价格', 'Custom Prices')}
                        </div>
                        <div id="mwi-profit2-customPricesList" style="max-height: 140px; overflow-y: auto; margin-bottom: 10px; background: #27180d; border: 1px solid #804600; border-radius: 4px; padding: 6px;">
                        </div>
                        <div style="display: flex; gap: 6px; align-items: flex-end; flex-wrap: wrap;">
                            <div style="flex: 2; min-width: 130px;">
                                <div style="font-size: 0.8em; color: #ffca28; margin-bottom: 2px;">${t('物品名称', 'Item Name')}</div>
                                <div class="input-group input-group-sm">
                                    <input type="text" class="form-control form-control-sm" id="mwi-profit2-customPriceName" list="mwi-profit2-itemNamesList" placeholder="${t('搜索物品...', 'Search...')}" autocomplete="off" style="background: #2b1a0a; color: #f1e4d3; border: 1px solid #804600;">
                                    <button class="btn btn-outline-secondary" type="button" id="mwi-profit2-clearCustomPriceNameBtn" title="${t('清空', 'Clear')}" style="padding: 0 8px; border-color: #804600; color: #ffca28;">&times;</button>
                                </div>
                                <datalist id="mwi-profit2-itemNamesList"></datalist>
                            </div>
                            <div style="flex: 1; min-width: 75px;">
                                <div style="font-size: 0.8em; color: #ffca28; margin-bottom: 2px;">${t('高卖(Ask)', 'Ask')}</div>
                                <input type="number" class="form-control form-control-sm px-1" id="mwi-profit2-customPriceAsk" style="background: #2b1a0a; color: #f1e4d3; border: 1px solid #804600;">
                            </div>
                            <div style="flex: 1; min-width: 75px;">
                                <div style="font-size: 0.8em; color: #ffca28; margin-bottom: 2px;">${t('低买(Bid)', 'Bid')}</div>
                                <input type="number" class="form-control form-control-sm px-1" id="mwi-profit2-customPriceBid" style="background: #2b1a0a; color: #f1e4d3; border: 1px solid #804600;">
                            </div>
                            <div>
                                <button class="btn btn-sm" type="button" id="mwi-profit2-addCustomPriceBtn" style="background: linear-gradient(135deg, #e67e22, #d35400); color: #fff; font-weight: bold; border: none; height: 31px; padding: 0 12px; border-radius: 4px;">${t('添加', 'Add')}</button>
                            </div>
                        </div>
                    </div>
                </div>
                <div class="modal-footer" style="background: #23160e; border-top: 1px solid #804600; padding: 12px 18px; flex-direction: column; gap: 6px; align-items: center;">
                    <div style="display: flex; gap: 12px; justify-content: space-between; width: 100%; align-items: center;">
                        <button type="button" class="btn btn-outline-danger btn-sm" id="mwi-profit2-resetSettingsBtn" style="border-color: #8b0000; color: #ff8a80; padding: 5px 12px; font-size: 0.85em;">🔄 ${t('恢复默认', 'Reset')}</button>
                        <div style="display: flex; gap: 10px;">
                            <button type="button" class="btn btn-secondary btn-sm" data-mwi-profit2-dismiss="modal" style="background: #3e2723; border: 1px solid #5d4037; color: #d7ccc8; padding: 6px 16px;">${t('取消', 'Cancel')}</button>
                            <button type="button" class="btn btn-sm" id="mwi-profit2-saveSettingsBtn" style="background: linear-gradient(135deg, #e67e22, #d35400); border: none; color: #fff; font-weight: bold; padding: 6px 20px; box-shadow: 0 2px 6px rgba(0,0,0,0.3);">${t('保存设置', 'Save Settings')}</button>
                        </div>
                    </div>
                    <div style="font-size: 0.78em; color: #ffb74d; opacity: 0.8; text-align: center;">
                        ${t('插件问题反馈在GreasyFork评论或游戏内私聊：Q7', 'Plugin Feedback: GreasyFork comments or In-Game Whisper Q7')}
                    </div>
                </div>
            </div>
        </div>
    </dialog>
`;
    function initSettingsPanel() {
      // 设置按钮点击事件
      document.addEventListener('click', e => {
        if (e.target.closest('#mwi-profit2-profitSettingsBtn')) {
          // 每次点击时生成最新的 HTML 确保翻译正确
          document.body.insertAdjacentHTML('beforeend', getModalHTML());
          const modal = new Profit2Modal(getProfit2ElementById('profitSettingsModal'));
          const displayModeSelect = getProfit2ElementById('panelDisplayMode');
          if (displayModeSelect) displayModeSelect.value = globals.profitSettings.displayMode || 'profit';
          const textColorInput = getProfit2ElementById('panelTextColor');
          if (textColorInput) textColorInput.value = globals.profitSettings.textColor || '#00ff00';
          let tempCustomPrices = {
            ...(globals.profitSettings.customPrices || {})
          };
          const renderCustomPrices = () => {
            const list = getProfit2ElementById('customPricesList');
            if (!list) return;
            const entries = Object.entries(tempCustomPrices);
            if (entries.length === 0) {
              list.innerHTML = `<div style="text-align: center; color: #888; padding: 12px; font-size: 0.85em;">${t('暂无自定义价格', 'No custom prices')}</div>`;
              return;
            }
            list.innerHTML = `
                    <div style="display: flex; flex-direction: column; gap: 4px;">
                        ${entries.map(([name, price], idx) => `
                            <div class="d-flex justify-content-between align-items-center p-2 rounded" style="font-size: 0.85em; background: ${idx % 2 === 0 ? '#27180d' : '#20140a'}; border: 1px solid rgba(128, 70, 0, 0.3);">
                                <span class="mwi-profit2-edit-custom-price-span" data-name="${name}" style="cursor: pointer; flex-grow: 1; color: #ffd54f; text-decoration: underline; text-underline-offset: 2px;" title="${t('点击编辑', 'Click to edit')}">
                                    ${globals.isZHInGameSetting ? globals.en2ZhMap[name] || name : name}
                                    <span style="color: #bbb; margin-left: 6px; font-size: 0.9em;">(${t('高卖', 'Ask')}: <span style="color: #ffca28; font-weight: bold;">${price.ask}</span>, ${t('低买', 'Bid')}: <span style="color: #81ecec; font-weight: bold;">${price.bid}</span>)</span>
                                </span>
                                <button type="button" class="btn btn-sm mwi-profit2-remove-custom-price-btn" data-name="${name}" style="background: rgba(192, 57, 43, 0.2); border: 1px solid #c0392b; color: #ff7675; font-size: 11px; padding: 1px 6px; border-radius: 3px;">${t('删除', 'Delete')}</button>
                            </div>
                        `).join('')}
                    </div>
                `;
            list.querySelectorAll('.mwi-profit2-remove-custom-price-btn').forEach(btn => {
              btn.addEventListener('click', e => {
                const name = e.currentTarget.dataset.name;
                delete tempCustomPrices[name];
                renderCustomPrices();
              });
            });
            list.querySelectorAll('.mwi-profit2-edit-custom-price-span').forEach(span => {
              span.addEventListener('click', e => {
                const name = e.currentTarget.dataset.name;
                const price = tempCustomPrices[name];
                if (price) {
                  const nameInput = getProfit2ElementById('customPriceName');
                  const askInput = getProfit2ElementById('customPriceAsk');
                  const bidInput = getProfit2ElementById('customPriceBid');
                  if (nameInput) {
                    nameInput.value = globals.isZHInGameSetting ? globals.en2ZhMap[name] || name : name;
                  }
                  if (askInput) {
                    askInput.value = price.ask;
                    askInput.dispatchEvent(new Event('input'));
                  }
                  if (bidInput) {
                    bidInput.value = price.bid;
                    bidInput.dispatchEvent(new Event('input'));
                  }
                }
              });
            });
          };
          renderCustomPrices();
          if (globals.isZHInGameSetting) {
            syncGameTranslations();
          }

          // --- 多步生产计算配置逻辑 ---
          let tempMultiStepItems = (globals.profitSettings.multiStepItems || []).map(item => ({
            ...item,
            buyFromMarket: Array.isArray(item.buyFromMarket) ? [...item.buyFromMarket] : []
          }));
          const expandedMultiStepNodePanels = new Set();
          const eligibleActions = getMultiStepEligibleActions();
          const multiStepDisplayToAction = new Map();
          const multiStepCatalog = [];
          for (const act of eligibleActions) {
            const outHrid = act.outputItems?.[0]?.itemHrid;
            const itemName = outHrid ? getItemName(outHrid) : getActionName(act.hrid);
            const enItemName = outHrid ? globals.initClientData_itemDetailMap?.[outHrid]?.name || '' : act.name || '';
            const skillName = getActionTypeDisplayName(getSkillKeyFromActionType(act.type));
            const label = `${itemName} (${skillName})`;
            multiStepDisplayToAction.set(label, act.hrid);
            if (itemName && !multiStepDisplayToAction.has(itemName)) multiStepDisplayToAction.set(itemName, act.hrid);
            if (enItemName && !multiStepDisplayToAction.has(enItemName)) multiStepDisplayToAction.set(enItemName, act.hrid);
            multiStepCatalog.push({
              actionHrid: act.hrid,
              itemName,
              enItemName,
              skillName,
              label,
              lowerName: itemName.toLowerCase(),
              lowerEn: enItemName.toLowerCase(),
              searchText: `${itemName} ${enItemName} ${skillName}`.toLowerCase()
            });
          }
          const escapeDropdownHtml = str => String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
          const highlightTokens = (text, tokens) => {
            const safe = escapeDropdownHtml(text);
            if (!tokens || tokens.length === 0) return safe;
            const escapedTokens = tokens.filter(Boolean).map(tk => escapeDropdownHtml(tk).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
            if (escapedTokens.length === 0) return safe;
            const re = new RegExp(`(${escapedTokens.join('|')})`, 'gi');
            return safe.replace(re, '<mark style="background: rgba(230, 126, 34, 0.35); color: #ffd54f; padding: 0;">$1</mark>');
          };
          const resolveMultiStepInputActionHrid = rawVal => {
            const val = (rawVal || '').trim();
            if (!val) return null;
            if (multiStepDisplayToAction.has(val)) return multiStepDisplayToAction.get(val);
            const lower = val.toLowerCase();
            for (const [k, hrid] of multiStepDisplayToAction.entries()) {
              if (k.toLowerCase() === lower) return hrid;
            }
            return null;
          };
          const buildStepOptionsHtml = (actionHrid, scope, selectedSteps) => {
            const maxSteps = Math.max(1, getMaxStepsForAction(actionHrid, scope));
            if (maxSteps < 2) {
              return `<option value="1" selected>1 ${t('步 (当前范围无上游)', 'Step (No upstream)')}</option>`;
            }
            const targetVal = selectedSteps === 0 || selectedSteps > maxSteps ? maxSteps : Math.max(2, selectedSteps || 2);
            const opts = [];
            for (let s = 2; s <= maxSteps; s++) {
              const isAll = s === maxSteps;
              const suffix = isAll ? ` (${t('全部', 'All')})` : '';
              const isSel = selectedSteps === 0 && isAll || selectedSteps !== 0 && s === targetVal;
              opts.push(`<option value="${isAll && selectedSteps === 0 ? 0 : s}"${isSel ? ' selected' : ''}>${s} ${t('步', 'Steps')}${suffix}</option>`);
            }
            return opts.join('');
          };
          let lastMultiStepAddActionHrid = null;
          const refreshAddBarOptions = (autoPickDefaultScope = false) => {
            const itemInput = getProfit2ElementById('multiStepItemInput');
            const scopeSel = getProfit2ElementById('multiStepScopeSelect');
            const stepsSel = getProfit2ElementById('multiStepStepsSelect');
            const previewEl = getProfit2ElementById('multiStepAddPreview');
            if (!itemInput || !scopeSel || !stepsSel || !previewEl) return;
            const actionHrid = resolveMultiStepInputActionHrid(itemInput.value);
            if (!actionHrid) {
              lastMultiStepAddActionHrid = null;
              stepsSel.innerHTML = `<option value="2">2 ${t('步', 'Steps')}</option>`;
              previewEl.textContent = '';
              return;
            }
            const actionChanged = actionHrid !== lastMultiStepAddActionHrid;
            lastMultiStepAddActionHrid = actionHrid;
            const shouldResetDefaults = autoPickDefaultScope && actionChanged;
            const maxUpgrade = getMaxStepsForAction(actionHrid, 'upgrade_only');
            if (shouldResetDefaults) {
              scopeSel.value = getDefaultScopeForAction(actionHrid);
            } else if (scopeSel.value === 'upgrade_only' && maxUpgrade < 2) {
              scopeSel.value = 'with_materials';
            }
            const upgradeOpt = scopeSel.querySelector('option[value="upgrade_only"]');
            if (upgradeOpt) upgradeOpt.disabled = maxUpgrade < 2;
            const scope = scopeSel.value;
            const prevSteps = parseInt(stepsSel.value, 10);
            const desiredSteps = shouldResetDefaults ? 2 : isNaN(prevSteps) ? 2 : prevSteps;
            stepsSel.innerHTML = buildStepOptionsHtml(actionHrid, scope, desiredSteps);
            const chosenSteps = parseInt(stepsSel.value, 10) || 2;
            previewEl.textContent = `📌 ${getStepChainPreview(actionHrid, chosenSteps, scope)}`;
          };
          const renderNodeTreeHtml = (nodes, configId, level = 0) => {
            if (!Array.isArray(nodes) || nodes.length === 0) {
              return `<div style="color: #888; font-size: 0.78em; padding: 4px 6px;">${t('当前步数下无额外中间品节点', 'No intermediate nodes under current steps')}</div>`;
            }
            return nodes.map(node => {
              const checked = !node.isBuyFromMarket && !node.isBlockedByAncestor;
              const relTag = node.relation === 'upgrade' ? `<span style="color: #ffd54f;">[${t('升级', 'Upg')}]</span>` : node.relation === 'upgrade+input' ? `<span style="color: #ffd54f;">[${t('升级+料', 'Upg+Mat')}]</span>` : `<span style="color: #a29bfe;">[${t('原料', 'Mat')}]</span>`;
              const statusTxt = node.isBlockedByAncestor ? `<span style="color: #888;">(${t('上游已买', 'Parent bought')})</span>` : node.isBuyFromMarket ? `<span style="color: #ff7675;">(${t('市场购买', 'Buy')})</span>` : `<span style="color: #55efc4;">(${t('自产', 'Craft')})</span>`;
              const indent = level * 14;
              return `
                        <div style="margin-left: ${indent}px; padding: 2px 0; font-size: 0.8em; opacity: ${node.isBlockedByAncestor ? '0.5' : '1'};">
                            <label style="display: flex; align-items: center; gap: 5px; cursor: ${node.isBlockedByAncestor ? 'default' : 'pointer'}; margin: 0;">
                                <input type="checkbox" class="form-check-input ms-node-toggle" data-config-id="${configId}" data-item-hrid="${node.itemHrid}" ${checked ? 'checked' : ''} ${node.isBlockedByAncestor ? 'disabled' : ''} style="accent-color: #e67e22; margin-top: 0;">
                                ${relTag}
                                <span style="color: #f1e4d3;">${node.name}</span>
                                <span style="color: #aaa; font-size: 0.9em;">(${node.skillName} · ${t(`第${node.depth}步`, `S${node.depth}`)})</span>
                                ${statusTxt}
                            </label>
                        </div>
                        ${node.children && node.children.length > 0 ? renderNodeTreeHtml(node.children, configId, level + 1) : ''}
                    `;
            }).join('');
          };
          const renderMultiStepItems = () => {
            const listEl = getProfit2ElementById('multiStepItemsList');
            const badgeEl = getProfit2ElementById('multiStepCountBadge');
            if (badgeEl) badgeEl.textContent = String(tempMultiStepItems.length);
            if (!listEl) return;
            if (tempMultiStepItems.length === 0) {
              listEl.innerHTML = `<div style="text-align: center; color: #888; padding: 10px; font-size: 0.84em;">${t('暂未添加多步生产物品，请在上方搜索并选择步数添加', 'No multi-step items added yet. Search and add above.')}</div>`;
              return;
            }
            listEl.innerHTML = `<div style="display: flex; flex-direction: column; gap: 6px;">` + tempMultiStepItems.map(cfg => {
              const act = globals.initClientData_actionDetailMap?.[cfg.actionHrid];
              const outHrid = act?.outputItems?.[0]?.itemHrid;
              const itemName = outHrid ? getItemName(outHrid) : getActionName(cfg.actionHrid);
              const skillName = act ? getActionTypeDisplayName(getSkillKeyFromActionType(act.type)) : '';
              const maxUpgrade = getMaxStepsForAction(cfg.actionHrid, 'upgrade_only');
              const preview = getStepChainPreview(cfg.actionHrid, cfg.steps, cfg.scope);
              const buyCount = cfg.buyFromMarket?.length || 0;
              const isAuto = cfg.autoOptimize === true;
              const isExpanded = !isAuto && expandedMultiStepNodePanels.has(cfg.id);
              const tree = isExpanded ? buildMultiStepRecipeTree(cfg.actionHrid, cfg) : null;
              let autoSummaryHtml = '';
              if (isAuto && globals.freshnessMarketJson?.market) {
                try {
                  const optRes = calculateMultiStepProfit(cfg, globals.freshnessMarketJson);
                  if (optRes) {
                    if (optRes.recommendationType === 'single_step') {
                      const gain = optRes.profitVsFullCraftPerDay;
                      autoSummaryHtml = `<div style="font-size: 0.8em; color: #55efc4; margin-top: 2px;">🤖 ${t('推荐：直接市场买前置（单步最优）', 'Optimal: Buy intermediates (1-Step)')}${gain > 0 ? ` (${t('比全自产', 'vs Full')} +${formatNumber(gain)}/${t('天', 'd')})` : ''}</div>`;
                    } else if (optRes.recommendationType === 'full_craft') {
                      const gain = optRes.profitVsSingleStepPerDay;
                      autoSummaryHtml = `<div style="font-size: 0.8em; color: #55efc4; margin-top: 2px;">🤖 ${t(`推荐：全部 ${optRes.actualStepCount} 步自产最优`, `Optimal: Full ${optRes.actualStepCount}-step craft`)}${gain > 0 ? ` (${t('比单步', 'vs 1-Step')} +${formatNumber(gain)}/${t('天', 'd')})` : ''}</div>`;
                    } else {
                      const buyNames = (optRes.recommendedBuyItems || []).map(x => x.name).slice(0, 3).join('、');
                      const moreTxt = (optRes.recommendedBuyItems?.length || 0) > 3 ? t(` 等${optRes.recommendedBuyItems.length}项`, ` +${optRes.recommendedBuyItems.length - 3}`) : '';
                      autoSummaryHtml = `<div style="font-size: 0.8em; color: #55efc4; margin-top: 2px;">🤖 ${t(`推荐：混合最优（自产 ${optRes.actualStepCount} 步，市场买: ${buyNames}${moreTxt}）`, `Optimal: Hybrid (${optRes.actualStepCount} steps, buy: ${buyNames}${moreTxt})`)}</div>`;
                    }
                  }
                } catch (e) {}
              }
              return `
                        <div class="p-2 rounded" style="background: #20140a; border: 1px solid ${isAuto ? 'rgba(85, 239, 196, 0.55)' : 'rgba(128, 70, 0, 0.45)'}; font-size: 0.84em;">
                            <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap;">
                                <div style="display: flex; align-items: center; gap: 6px; flex: 1; min-width: 120px;">
                                    <span style="color: #ffd54f; font-weight: bold;">${itemName}</span>
                                    ${skillName ? `<span class="badge" style="background: #4e2f12; color: #f1e4d3; font-weight: normal; font-size: 0.78em;">${skillName}</span>` : ''}
                                </div>
                                <div style="display: flex; align-items: center; gap: 5px; flex-wrap: wrap;">
                                    <label style="display: inline-flex; align-items: center; gap: 3px; margin: 0; cursor: pointer; font-size: 0.82em; color: ${isAuto ? '#55efc4' : '#bbb'};" title="${t('勾选后自动在当前步数范围内寻找日利润最高的自产/市场购买组合', 'Auto-find highest profit/day mix of craft vs buy within selected steps')}">
                                        <input type="checkbox" class="form-check-input ms-item-auto-opt" data-config-id="${cfg.id}" ${isAuto ? 'checked' : ''} style="accent-color: #00b894; margin-top: 0;">
                                        <span>🤖 ${t('自动推荐', 'Auto')}</span>
                                    </label>
                                    <select class="form-select form-select-sm ms-item-scope" data-config-id="${cfg.id}" style="width: auto; font-size: 0.82em; padding: 1px 22px 1px 6px; background: #2b1a0a; color: #f1e4d3; border: 1px solid #804600;">
                                        <option value="upgrade_only"${cfg.scope === 'upgrade_only' ? ' selected' : ''}${maxUpgrade < 2 ? ' disabled' : ''}>${t('仅升级链', 'Upgrade')}</option>
                                        <option value="with_materials"${cfg.scope === 'with_materials' ? ' selected' : ''}>${t('含材料', 'Materials')}</option>
                                    </select>
                                    <select class="form-select form-select-sm ms-item-steps" data-config-id="${cfg.id}" style="width: auto; font-size: 0.82em; padding: 1px 22px 1px 6px; background: #2b1a0a; color: #81ecec; border: 1px solid #804600; font-weight: bold;">
                                        ${buildStepOptionsHtml(cfg.actionHrid, cfg.scope, cfg.steps)}
                                    </select>
                                    ${!isAuto ? `
                                        <button type="button" class="btn btn-sm ms-toggle-nodes-btn" data-config-id="${cfg.id}" style="background: rgba(129, 236, 236, 0.12); border: 1px solid #487eb0; color: #81ecec; font-size: 11px; padding: 1px 6px; border-radius: 3px;">
                                            ${t('节点', 'Nodes')}${buyCount > 0 ? `(${buyCount})` : ''} ${isExpanded ? '▲' : '▼'}
                                        </button>
                                    ` : ''}
                                    <button type="button" class="btn btn-sm ms-remove-item-btn" data-config-id="${cfg.id}" style="background: rgba(192, 57, 43, 0.2); border: 1px solid #c0392b; color: #ff7675; font-size: 11px; padding: 1px 6px; border-radius: 3px;">${t('删除', 'Del')}</button>
                                </div>
                            </div>
                            <div style="font-size: 0.82em; color: #c4b5a5; margin-top: 3px;">
                                ${preview}${!isAuto && buyCount > 0 ? ` <span style="color: #ff7675;">| ${t(`已设 ${buyCount} 项市场买`, `${buyCount} bought`)}</span>` : ''}
                            </div>
                            ${autoSummaryHtml}
                            ${isExpanded ? `<div class="mt-2 pt-1" style="border-top: 1px dashed rgba(128, 70, 0, 0.4);">${renderNodeTreeHtml(tree?.children || [], cfg.id)}</div>` : ''}
                        </div>
                    `;
            }).join('') + `</div>`;
            listEl.querySelectorAll('.ms-item-auto-opt').forEach(chk => {
              chk.addEventListener('change', ev => {
                const id = ev.currentTarget.dataset.configId;
                const item = tempMultiStepItems.find(x => x.id === id);
                if (!item) return;
                item.autoOptimize = ev.currentTarget.checked;
                if (item.autoOptimize) expandedMultiStepNodePanels.delete(id);
                renderMultiStepItems();
              });
            });
            listEl.querySelectorAll('.ms-item-scope').forEach(sel => {
              sel.addEventListener('change', ev => {
                const id = ev.currentTarget.dataset.configId;
                const item = tempMultiStepItems.find(x => x.id === id);
                if (!item) return;
                item.scope = ev.currentTarget.value;
                const maxS = getMaxStepsForAction(item.actionHrid, item.scope);
                if (item.steps > maxS) item.steps = Math.max(2, maxS);
                item.buyFromMarket = [];
                renderMultiStepItems();
              });
            });
            listEl.querySelectorAll('.ms-item-steps').forEach(sel => {
              sel.addEventListener('change', ev => {
                const id = ev.currentTarget.dataset.configId;
                const item = tempMultiStepItems.find(x => x.id === id);
                if (!item) return;
                const val = parseInt(ev.currentTarget.value, 10);
                item.steps = isNaN(val) ? 2 : val;
                item.buyFromMarket = [];
                renderMultiStepItems();
              });
            });
            listEl.querySelectorAll('.ms-toggle-nodes-btn').forEach(btn => {
              btn.addEventListener('click', ev => {
                const id = ev.currentTarget.dataset.configId;
                if (expandedMultiStepNodePanels.has(id)) expandedMultiStepNodePanels.delete(id);else expandedMultiStepNodePanels.add(id);
                renderMultiStepItems();
              });
            });
            listEl.querySelectorAll('.ms-remove-item-btn').forEach(btn => {
              btn.addEventListener('click', ev => {
                const id = ev.currentTarget.dataset.configId;
                tempMultiStepItems = tempMultiStepItems.filter(x => x.id !== id);
                expandedMultiStepNodePanels.delete(id);
                renderMultiStepItems();
              });
            });
            listEl.querySelectorAll('.ms-node-toggle').forEach(chk => {
              chk.addEventListener('change', ev => {
                const id = ev.currentTarget.dataset.configId;
                const itemHrid = ev.currentTarget.dataset.itemHrid;
                const item = tempMultiStepItems.find(x => x.id === id);
                if (!item || !itemHrid) return;
                const set = new Set(item.buyFromMarket || []);
                if (ev.currentTarget.checked) set.delete(itemHrid);else set.add(itemHrid);
                item.buyFromMarket = [...set];
                renderMultiStepItems();
              });
            });
          };
          const msItemInput = getProfit2ElementById('multiStepItemInput');
          const msDropdownEl = getProfit2ElementById('multiStepDropdown');
          const msScopeSelect = getProfit2ElementById('multiStepScopeSelect');
          const msStepsSelect = getProfit2ElementById('multiStepStepsSelect');
          let msDropdownMatches = [];
          let msActiveIdx = -1;
          const hideMultiStepDropdown = () => {
            if (msDropdownEl) msDropdownEl.style.display = 'none';
            msActiveIdx = -1;
          };
          const selectMultiStepCatalogItem = entry => {
            if (!entry || !msItemInput) return;
            msItemInput.value = entry.label;
            hideMultiStepDropdown();
            refreshAddBarOptions(true);
          };
          const updateDropdownActiveStyle = () => {
            if (!msDropdownEl) return;
            const rows = msDropdownEl.querySelectorAll('.ms-dd-item');
            rows.forEach((row, idx) => {
              const active = idx === msActiveIdx;
              row.style.background = active ? '#4e2f12' : 'transparent';
              if (active && typeof row.scrollIntoView === 'function') {
                row.scrollIntoView({
                  block: 'nearest'
                });
              }
            });
          };
          const renderMultiStepDropdown = queryStr => {
            if (!msDropdownEl) return;
            const raw = (queryStr || '').trim();
            const tokens = raw ? raw.toLowerCase().split(/\s+/).filter(Boolean) : [];
            let matches;
            if (tokens.length === 0) {
              matches = multiStepCatalog.slice(0, 40);
            } else {
              const startsWithMatches = [];
              const containsMatches = [];
              for (const entry of multiStepCatalog) {
                if (!tokens.every(tk => entry.searchText.includes(tk))) continue;
                if (entry.lowerName.startsWith(tokens[0]) || entry.lowerEn.startsWith(tokens[0])) {
                  startsWithMatches.push(entry);
                } else {
                  containsMatches.push(entry);
                }
              }
              matches = [...startsWithMatches, ...containsMatches].slice(0, 50);
            }
            msDropdownMatches = matches;
            msActiveIdx = matches.length > 0 ? 0 : -1;
            if (matches.length === 0) {
              msDropdownEl.innerHTML = `<div style="padding: 8px 10px; color: #999; font-size: 0.8em; text-align: center;">${t('未找到匹配的可多步生产物品', 'No matching multi-step items')}</div>`;
            } else {
              const hintRow = tokens.length === 0 ? `<div style="padding: 4px 8px; color: #aaa; font-size: 0.74em; border-bottom: 1px dashed rgba(128, 70, 0, 0.4);">${t('输入关键词实时筛选（支持空格分词，如“究极 咖啡”）', 'Type keywords to filter (space-separated supported)')}</div>` : '';
              msDropdownEl.innerHTML = hintRow + matches.map((entry, idx) => `
                        <div class="ms-dd-item" data-idx="${idx}" style="padding: 5px 8px; cursor: pointer; display: flex; justify-content: space-between; align-items: center; gap: 6px; font-size: 0.82em; border-bottom: 1px solid rgba(128, 70, 0, 0.22); background: ${idx === 0 ? '#4e2f12' : 'transparent'};">
                            <span style="color: #f1e4d3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${highlightTokens(entry.itemName, tokens)}</span>
                            <span style="color: #ffb74d; font-size: 0.86em; white-space: nowrap; flex-shrink: 0;">${highlightTokens(entry.skillName, tokens)}</span>
                        </div>
                    `).join('');
              msDropdownEl.querySelectorAll('.ms-dd-item').forEach(row => {
                row.addEventListener('mouseenter', ev => {
                  msActiveIdx = parseInt(ev.currentTarget.dataset.idx, 10);
                  updateDropdownActiveStyle();
                });
                row.addEventListener('mousedown', ev => {
                  ev.preventDefault();
                  const idx = parseInt(ev.currentTarget.dataset.idx, 10);
                  if (msDropdownMatches[idx]) {
                    selectMultiStepCatalogItem(msDropdownMatches[idx]);
                  }
                });
              });
            }
            msDropdownEl.style.display = 'block';
          };
          msItemInput?.addEventListener('focus', () => {
            renderMultiStepDropdown(msItemInput.value);
          });
          msItemInput?.addEventListener('click', () => {
            renderMultiStepDropdown(msItemInput.value);
          });
          msItemInput?.addEventListener('input', () => {
            renderMultiStepDropdown(msItemInput.value);
            refreshAddBarOptions(true);
          });
          msItemInput?.addEventListener('compositionend', () => {
            renderMultiStepDropdown(msItemInput.value);
            refreshAddBarOptions(true);
          });
          msItemInput?.addEventListener('keydown', ev => {
            if (!msDropdownEl || msDropdownEl.style.display === 'none') {
              if (ev.key === 'ArrowDown') {
                ev.preventDefault();
                renderMultiStepDropdown(msItemInput.value);
              }
              return;
            }
            if (ev.key === 'ArrowDown') {
              ev.preventDefault();
              if (msDropdownMatches.length > 0) {
                msActiveIdx = (msActiveIdx + 1) % msDropdownMatches.length;
                updateDropdownActiveStyle();
              }
            } else if (ev.key === 'ArrowUp') {
              ev.preventDefault();
              if (msDropdownMatches.length > 0) {
                msActiveIdx = (msActiveIdx - 1 + msDropdownMatches.length) % msDropdownMatches.length;
                updateDropdownActiveStyle();
              }
            } else if (ev.key === 'Enter') {
              if (msDropdownMatches.length > 0) {
                ev.preventDefault();
                const pickIdx = msActiveIdx >= 0 ? msActiveIdx : 0;
                selectMultiStepCatalogItem(msDropdownMatches[pickIdx]);
              }
            } else if (ev.key === 'Escape') {
              ev.preventDefault();
              hideMultiStepDropdown();
            }
          });
          msItemInput?.addEventListener('blur', () => {
            setTimeout(hideMultiStepDropdown, 120);
          });
          msScopeSelect?.addEventListener('change', () => refreshAddBarOptions(false));
          msStepsSelect?.addEventListener('change', () => {
            const actionHrid = resolveMultiStepInputActionHrid(msItemInput?.value);
            const previewEl = getProfit2ElementById('multiStepAddPreview');
            if (actionHrid && previewEl) {
              const s = parseInt(msStepsSelect.value, 10) || 2;
              previewEl.textContent = `📌 ${getStepChainPreview(actionHrid, s, msScopeSelect?.value || 'upgrade_only')}`;
            }
          });
          getProfit2ElementById('clearMultiStepItemBtn')?.addEventListener('click', () => {
            if (msItemInput) {
              msItemInput.value = '';
              msItemInput.focus();
              renderMultiStepDropdown('');
            }
            refreshAddBarOptions(true);
          });
          getProfit2ElementById('addMultiStepBtn')?.addEventListener('click', () => {
            const actionHrid = resolveMultiStepInputActionHrid(msItemInput?.value);
            if (!actionHrid) {
              alert(t('请从下拉列表中选择有效的可多步生产物品', 'Please select a valid multi-step producible item'));
              return;
            }
            const scope = msScopeSelect?.value === 'with_materials' ? 'with_materials' : 'upgrade_only';
            const steps = parseInt(msStepsSelect?.value, 10);
            const finalSteps = isNaN(steps) ? 2 : steps;
            const autoOptimize = getProfit2ElementById('multiStepAutoOptCheck')?.checked === true;
            const isDup = tempMultiStepItems.some(x => x.actionHrid === actionHrid && x.scope === scope && x.steps === finalSteps && Boolean(x.autoOptimize) === autoOptimize && (x.buyFromMarket?.length || 0) === 0);
            if (isDup) {
              alert(t('已存在相同的物品与步数方案，可更改步数、范围或自动推荐选项后再添加对比', 'Same item and plan already exists. Change steps, scope, or auto-recommend to compare.'));
              return;
            }
            tempMultiStepItems.push({
              id: `ms_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              actionHrid,
              scope,
              steps: finalSteps,
              buyFromMarket: [],
              autoOptimize
            });

            // 首次添加时自动勾选「多步生产」面板分组显示
            const msCatCheck = getProfit2ElementById('multi_stepCheck');
            if (msCatCheck && !msCatCheck.checked) {
              msCatCheck.checked = true;
            }
            if (msItemInput) msItemInput.value = '';
            refreshAddBarOptions(true);
            renderMultiStepItems();
          });
          renderMultiStepItems();
          const itemNamesList = getProfit2ElementById('itemNamesList');
          if (itemNamesList && globals.initClientData_itemDetailMap) {
            const options = [];
            for (const item of Object.values(globals.initClientData_itemDetailMap)) {
              if (item.isTradable) {
                const enName = item.name;
                const zhName = globals.en2ZhMap?.[enName];
                const displayName = globals.isZHInGameSetting && zhName ? zhName : enName;
                options.push(`<option value="${displayName}">`);
              }
            }
            itemNamesList.innerHTML = options.join('');
          }
          const checkIsEnhanced = () => {
            const nameVal = getProfit2ElementById('customPriceName')?.value?.trim() || '';
            const match = nameVal.match(/\+\s*(\d+)$/);
            return match ? parseInt(match[1], 10) > 0 : false;
          };
          const refreshPriceSteps = () => {
            const askInput = getProfit2ElementById('customPriceAsk');
            const bidInput = getProfit2ElementById('customPriceBid');
            if (askInput) askInput.dispatchEvent(new Event('input'));
            if (bidInput) bidInput.dispatchEvent(new Event('input'));
          };
          const bindDynamicStep = inputId => {
            const input = getProfit2ElementById(inputId);
            if (input) {
              const updateStep = () => {
                let val = parseFloat(input.value);
                if (isNaN(val) || val < 0) val = 0;
                const enhanced = checkIsEnhanced();
                input.step = Math.max(1, PRICES.binGap(val, enhanced));
              };
              input.addEventListener('input', updateStep);
              input.addEventListener('focus', updateStep);
              input.addEventListener('keydown', e => {
                if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                  e.preventDefault();
                  let val = parseFloat(input.value);
                  if (isNaN(val)) val = 0;
                  const enhanced = checkIsEnhanced();
                  input.value = getNextPrice(val, e.key === 'ArrowUp', enhanced);
                  updateStep();
                  input.dispatchEvent(new Event('input'));
                }
              });
              input.addEventListener('wheel', e => {
                if (document.activeElement === input) {
                  e.preventDefault();
                  let val = parseFloat(input.value);
                  if (isNaN(val)) val = 0;
                  const enhanced = checkIsEnhanced();
                  input.value = getNextPrice(val, e.deltaY < 0, enhanced);
                  updateStep();
                  input.dispatchEvent(new Event('input'));
                }
              }, {
                passive: false
              });
            }
          };
          bindDynamicStep('customPriceAsk');
          bindDynamicStep('customPriceBid');
          const nameInput = getProfit2ElementById('customPriceName');
          if (nameInput) {
            nameInput.addEventListener('input', refreshPriceSteps);
            nameInput.addEventListener('change', e => {
              refreshPriceSteps();
              const val = e.target.value.trim();
              if (!val) return;
              let foundEnName = null;
              for (const [key, item] of Object.entries(globals.initClientData_itemDetailMap || {})) {
                const enName = item.name;
                const zhName = globals.en2ZhMap?.[enName];
                if (val === enName || val === zhName) {
                  foundEnName = enName;
                  break;
                }
              }
              if (!foundEnName) {
                const enhMatch = val.match(/^(.*?)\s*(\+\s*\d+)$/);
                if (enhMatch) {
                  const base = enhMatch[1].trim();
                  const suffix = enhMatch[2].replace(/\s+/g, '');
                  for (const [key, item] of Object.entries(globals.initClientData_itemDetailMap || {})) {
                    const enName = item.name;
                    const zhName = globals.en2ZhMap?.[enName];
                    if (base === enName || base === zhName) {
                      foundEnName = `${enName} ${suffix}`;
                      break;
                    }
                  }
                }
              }
              if (foundEnName) {
                const marketItem = globals.freshnessMarketJson?.market?.[foundEnName];
                const officialVal = getOfficialItemValue(foundEnName);
                const fallbackPrice = officialVal && officialVal > 0 ? officialVal : marketItem?.ask || marketItem?.bid || 0;
                const askInput = getProfit2ElementById('customPriceAsk');
                const bidInput = getProfit2ElementById('customPriceBid');
                if (askInput) {
                  askInput.value = marketItem && typeof marketItem.ask === 'number' && marketItem.ask > 0 ? marketItem.ask : fallbackPrice;
                  askInput.dispatchEvent(new Event('input'));
                }
                if (bidInput) {
                  bidInput.value = marketItem && typeof marketItem.bid === 'number' && marketItem.bid > 0 ? marketItem.bid : fallbackPrice;
                  bidInput.dispatchEvent(new Event('input'));
                }
              }
            });
          }
          getProfit2ElementById('clearCustomPriceNameBtn').addEventListener('click', () => {
            const nameInput = getProfit2ElementById('customPriceName');
            const askInput = getProfit2ElementById('customPriceAsk');
            const bidInput = getProfit2ElementById('customPriceBid');
            if (nameInput) nameInput.value = '';
            if (askInput) {
              askInput.value = '';
              askInput.dispatchEvent(new Event('input'));
            }
            if (bidInput) {
              bidInput.value = '';
              bidInput.dispatchEvent(new Event('input'));
            }
          });
          getProfit2ElementById('addCustomPriceBtn').addEventListener('click', () => {
            const nameInput = getProfit2ElementById('customPriceName');
            const askInput = getProfit2ElementById('customPriceAsk');
            const bidInput = getProfit2ElementById('customPriceBid');
            let name = nameInput.value.trim();
            if (globals.isZHInGameSetting) {
              const enName = Object.keys(globals.en2ZhMap || {}).find(key => globals.en2ZhMap[key] === name);
              if (enName) {
                name = enName;
              } else {
                const enhMatch = name.match(/^(.*?)\s*(\+\s*\d+)$/);
                if (enhMatch) {
                  const baseZh = enhMatch[1].trim();
                  const enhSuffix = enhMatch[2].replace(/\s+/g, '');
                  const baseEn = Object.keys(globals.en2ZhMap || {}).find(key => globals.en2ZhMap[key] === baseZh);
                  if (baseEn) {
                    name = `${baseEn} ${enhSuffix}`;
                  }
                }
              }
            }
            const ask = parseFloat(askInput.value);
            const bid = parseFloat(bidInput.value);
            if (name && !isNaN(ask) && !isNaN(bid)) {
              tempCustomPrices[name] = {
                ask,
                bid
              };
              nameInput.value = '';
              askInput.value = '';
              bidInput.value = '';
              renderCustomPrices();
            } else {
              alert(t('请输入有效的物品名称和价格', 'Please enter valid item name and prices'));
            }
          });

          // 设置模态框隐藏时的清理事件
          getProfit2ElementById('profitSettingsModal').addEventListener('mwi-profit2-modal-hidden', () => {
            const modalEl = getProfit2ElementById('profitSettingsModal');
            if (modalEl) {
              modalEl.remove();
            }
          });

          // 保存设置事件
          getProfit2ElementById('saveSettingsBtn').addEventListener('click', () => {
            const actionCategories = Array.from(document.querySelectorAll('#mwi-profit2-actionCategoriesCollapse input[type="checkbox"][value]:not(.mwi-profit2-sub-category-check):checked')).map(checkbox => checkbox.value);
            const subCategories = Array.from(document.querySelectorAll('#mwi-profit2-profitSettingsModal .modal-body .mwi-profit2-sub-category-check:checked')).map(checkbox => checkbox.value);
            const actionTypeLoadoutMap = {};
            document.querySelectorAll('#mwi-profit2-profitSettingsModal .mwi-profit2-action-loadout-select').forEach(sel => {
              const actionType = sel.dataset.actionType;
              const val = sel.value;
              if (val) {
                actionTypeLoadoutMap[actionType] = parseInt(val, 10) || val;
              }
            });
            const getCheckedCatalysts = prefix => {
              const modes = [];
              ['none', 'specific', 'prime'].forEach(m => {
                if (getProfit2ElementById(`${prefix}_${m}`)?.checked) modes.push(m);
              });
              return modes.length > 0 ? modes : ['none', 'specific', 'prime'];
            };
            const getSubtypeSettingsFromDOM = prefix => {
              return {
                catalysts: getCheckedCatalysts(prefix),
                hideNegativeProfit: getProfit2ElementById(`${prefix}_hideNegative`)?.checked ?? true,
                minProfitFilter: getProfit2ElementById(`${prefix}_minProfitCheck`)?.checked ?? true,
                minProfitValue: parseFloat(getProfit2ElementById(`${prefix}_minProfitInput`)?.value) || 10,
                banEquipment: getProfit2ElementById(`${prefix}_banEquipment`)?.checked ?? true,
                equipLevelFilter: getProfit2ElementById(`${prefix}_equipLevelCheck`)?.checked ?? false,
                equipLevelRange: getProfit2ElementById(`${prefix}_equipLevelInput`)?.value?.trim() || '',
                banCharm: getProfit2ElementById(`${prefix}_banCharm`)?.checked ?? true
              };
            };
            const settings = {
              materialPriceMode: getProfit2ElementById('materialPriceMode').value,
              productPriceMode: getProfit2ElementById('productPriceMode').value,
              displayMode: getProfit2ElementById('panelDisplayMode').value,
              textColor: getProfit2ElementById('panelTextColor').value,
              profitTextColorVersion: 2,
              enableClickAction: getProfit2ElementById('enableClickActionCheck')?.checked ?? true,
              enableTaskSpeed: getProfit2ElementById('enableTaskSpeedCheck')?.checked ?? true,
              enableSelfUseCost: getProfit2ElementById('enableSelfUseCostCheck')?.checked ?? false,
              scrollSimulationModes: { ...globals.profitSettings.scrollSimulationModes },
              alchemyCoinify: getSubtypeSettingsFromDOM('alchemyCoinify'),
              alchemyDecompose: getSubtypeSettingsFromDOM('alchemyDecompose'),
              alchemyTransmute: getSubtypeSettingsFromDOM('alchemyTransmute'),
              dataSourceKeys: ['Official', 'Mooket'],
              actionCategories: actionCategories,
              customPrices: tempCustomPrices,
              subCategories: subCategories,
              actionTypeLoadoutMap: actionTypeLoadoutMap,
              multiStepItems: tempMultiStepItems
            };
            globals.profitSettings = saveSettingsForCharacter(settings, globals.characterId);
            if (globals.freshnessMarketJson?.invalidateCustomPrices) {
              globals.freshnessMarketJson.invalidateCustomPrices();
            }
            refreshProfitPanel(true);
            if (document.activeElement) {
              document.activeElement.blur();
            }
            Profit2Modal.getInstance(getProfit2ElementById('profitSettingsModal')).hide();
          });

          // 恢复默认设置事件
          getProfit2ElementById('resetSettingsBtn')?.addEventListener('click', () => {
            const charLabel = globals.characterName ? ` [${globals.characterName}]` : '';
            const confirmMsg = t(`确定要将当前角色${charLabel}的所有收益设置恢复为默认值吗？\n（这会重置分类选择、催化剂与过滤选项，并刷新页面）`, `Are you sure you want to reset all profit settings for${charLabel} to defaults? (This will reset category selections, catalysts, and filters, and reload the page)`);
            if (confirm(confirmMsg)) {
              resetSettingsForCharacter(globals.characterId);
              const modalEl = getProfit2ElementById('profitSettingsModal');
              if (modalEl) {
                const modalInstance = Profit2Modal.getInstance(modalEl);
                if (modalInstance) modalInstance.hide();
              }
              location.reload();
            }
          });

          // 炼金高负载选项取消勾选时的防卡顿警告弹窗
          const bindAlchemyWarning = (el, optionName) => {
            if (!el) return;
            el.addEventListener('change', () => {
              if (!el.checked) {
                const confirmMsg = t(`⚠️ 【性能警示】\n取消【${optionName}】将会增加数以百计的炼金动作计算！\n特别是在同时开启【点金 / 分解 / 转化】的情况下，可能会导致游戏产生严重卡顿甚至无响应。\n\n强烈建议保持开启！确定仍要取消勾选吗？`, `⚠️ [Performance Warning]\nDisabling [${optionName}] will add hundreds of additional alchemy calculations!\nEspecially when Coinify, Decompose, and Transmute are enabled simultaneously, this may cause severe lag or freezing.\n\nIt is strongly recommended to keep this enabled! Are you sure you want to disable it?`);
                if (!window.confirm(confirmMsg)) {
                  el.checked = true;
                }
              }
            });
          };
          const setCheckedCatalysts = (prefix, list) => {
            const arr = Array.isArray(list) ? list : ['none', 'specific', 'prime'];
            ['none', 'specific', 'prime'].forEach(m => {
              const el = getProfit2ElementById(`${prefix}_${m}`);
              if (el) el.checked = arr.includes(m);
            });
          };
          const loadSubtypeSettingsToDOM = (prefix, subSettings, subTitle) => {
            setCheckedCatalysts(prefix, subSettings?.catalysts);
            const hideNeg = getProfit2ElementById(`${prefix}_hideNegative`);
            if (hideNeg) hideNeg.checked = subSettings?.hideNegativeProfit !== false;
            const minProfCheck = getProfit2ElementById(`${prefix}_minProfitCheck`);
            if (minProfCheck) minProfCheck.checked = subSettings?.minProfitFilter !== false;
            const minProfInput = getProfit2ElementById(`${prefix}_minProfitInput`);
            if (minProfInput) minProfInput.value = subSettings?.minProfitValue ?? 10;
            const banEq = getProfit2ElementById(`${prefix}_banEquipment`);
            if (banEq) banEq.checked = subSettings?.banEquipment !== false;
            const equipLvlCheck = getProfit2ElementById(`${prefix}_equipLevelCheck`);
            if (equipLvlCheck) equipLvlCheck.checked = subSettings?.equipLevelFilter === true;
            const equipLvlInput = getProfit2ElementById(`${prefix}_equipLevelInput`);
            if (equipLvlInput) equipLvlInput.value = subSettings?.equipLevelRange || '';
            const banCh = getProfit2ElementById(`${prefix}_banCharm`);
            if (banCh) banCh.checked = subSettings?.banCharm !== false;

            // 交互联动：勾选筛选装备/护符等级时，自动取消【排除装备】与【排除护符】
            if (equipLvlCheck) {
              equipLvlCheck.addEventListener('change', () => {
                if (equipLvlCheck.checked) {
                  if (banEq && banEq.checked) banEq.checked = false;
                  if (banCh && banCh.checked) banCh.checked = false;
                }
              });
            }
            if (banEq) {
              banEq.addEventListener('change', () => {
                if (banEq.checked && banCh && banCh.checked && equipLvlCheck && equipLvlCheck.checked) {
                  equipLvlCheck.checked = false;
                }
              });
            }
            if (banCh) {
              banCh.addEventListener('change', () => {
                if (banCh.checked && banEq && banEq.checked && equipLvlCheck && equipLvlCheck.checked) {
                  equipLvlCheck.checked = false;
                }
              });
            }
            bindAlchemyWarning(hideNeg, `${subTitle} - ${t('隐藏亏损动作', 'Hide Negative Profit')}`);
            bindAlchemyWarning(banEq, `${subTitle} - ${t('排除装备', 'Exclude Equipment')}`);
            bindAlchemyWarning(banCh, `${subTitle} - ${t('排除护符', 'Exclude Charms')}`);
          };

          // 加载当前设置
          const settings = globals.profitSettings;
          getProfit2ElementById('materialPriceMode').value = settings.materialPriceMode;
          getProfit2ElementById('productPriceMode').value = settings.productPriceMode;

          // 基础功能开关
          const enableClickActionCheck = getProfit2ElementById('enableClickActionCheck');
          if (enableClickActionCheck) enableClickActionCheck.checked = settings.enableClickAction !== false;
          const enableTaskSpeedCheck = getProfit2ElementById('enableTaskSpeedCheck');
          if (enableTaskSpeedCheck) enableTaskSpeedCheck.checked = settings.enableTaskSpeed !== false;
          const enableSelfUseCostCheck = getProfit2ElementById('enableSelfUseCostCheck');
          if (enableSelfUseCostCheck) enableSelfUseCostCheck.checked = settings.enableSelfUseCost === true;

          // 炼金三大方案独立加载
          loadSubtypeSettingsToDOM('alchemyCoinify', settings.alchemyCoinify, t('点金', 'Coinify'));
          loadSubtypeSettingsToDOM('alchemyDecompose', settings.alchemyDecompose, t('分解', 'Decompose'));
          loadSubtypeSettingsToDOM('alchemyTransmute', settings.alchemyTransmute, t('转化', 'Transmute'));

          // 加载技能分类绑定装配选项
          const savedLoadouts = settings.actionTypeLoadoutMap || {};
          document.querySelectorAll('#mwi-profit2-profitSettingsModal .mwi-profit2-action-loadout-select').forEach(sel => {
            const actionType = sel.dataset.actionType;
            if (savedLoadouts[actionType]) {
              sel.value = String(savedLoadouts[actionType]);
            } else {
              sel.value = "";
            }
          });

          // 设置分类选项
          const categoryCheckboxes = document.querySelectorAll('#mwi-profit2-actionCategoriesCollapse input[type="checkbox"][value]:not(.mwi-profit2-sub-category-check)');
          if (Array.isArray(settings.actionCategories)) {
            categoryCheckboxes.forEach(checkbox => {
              const isChecked = settings.actionCategories.includes(checkbox.value) || checkbox.value.startsWith('alchemy_') && settings.actionCategories.includes('alchemy');
              checkbox.checked = isChecked;
            });
          } else {
            categoryCheckboxes.forEach(checkbox => {
              checkbox.checked = !checkbox.value.startsWith('alchemy_');
            });
          }

          // 设置默认子分类选项
          const subCheckboxes = document.querySelectorAll('#mwi-profit2-profitSettingsModal .modal-body .mwi-profit2-sub-category-check');
          if (settings.subCategories) {
            subCheckboxes.forEach(checkbox => {
              checkbox.checked = settings.subCategories.includes(checkbox.value);
            });
          } else {
            subCheckboxes.forEach(checkbox => {
              checkbox.checked = false;
            });
          }
          modal.show();
        }
      });
      globals.subscribe((key, value) => {
        if (key === "profitSettings") {
          refreshProfitPanel(true);
          saveSettingsForCharacter(value, globals.characterId);
        }
      });
    }

    /**
     * 动态生成赞助模态框 HTML
     */
    function getDonateModalHTML() {
      const donateUrl = globals.isZHInGameSetting ? 'https://q7.nainai.eu.org/donate?lang=zh&currency=cny' : 'https://q7.nainai.eu.org/donate?lang=en&currency=usd';
      return `
        <dialog class="modal mwi-profit2-dialog" id="mwi-profit2-profitDonateModal" tabindex="-1" style="z-index: 100000;">
            <div class="modal-dialog">
                <div class="modal-content" style="color: orange; background-color: #1a120c; border: 1px solid #804600;">
                    <div class="modal-header" style="border-bottom: 1px solid #804600;">
                        <h5 class="modal-title">${t('赞助支持', 'Support & Donate')}</h5>
                        <button type="button" class="btn-close btn-close-white" data-mwi-profit2-dismiss="modal" aria-label="Close"></button>
                    </div>
                    <div class="modal-body">
                        <a href="${donateUrl}" target="_blank" class="btn btn-warning w-100 mb-3" style="font-weight: bold; background: linear-gradient(135deg, #e67e22, #d35400); border: none; color: #fff; padding: 10px; font-size: 15px; display: flex; align-items: center; justify-content: center; gap: 8px; box-shadow: 0 2px 6px rgba(0,0,0,0.3); text-decoration: none;">
                            <span>❤️ ${t('前往赞助支付页面', 'Go to Donation Page')}</span>
                        </a>

                        <div style="font-size: 0.85em; color: #ccc; margin-bottom: 12px; text-align: center;">
                            ${t('感谢所有支持与赞助本插件开发与维护的朋友们！', 'Thank you to all who support the development and maintenance of this plugin!')}
                        </div>

                        <div class="mb-2" style="border-top: 1px solid #444; padding-top: 10px;">
                            <div class="d-flex align-items-center justify-content-between mb-2">
                                <label class="form-label mb-0" style="font-weight: bold; color: orange;">${t('赞助鸣谢列表', 'Sponsor List')}</label>
                                <span style="font-size: 0.78em; color: #aaa;">${t('（按ID首字母排序）', '(Sorted alphabetically by ID)')}</span>
                            </div>
                            <div id="mwi-profit2-donateListContainer" style="max-height: 260px; overflow-y: auto; background: #20140a; border: 1px solid #804600; border-radius: 4px; padding: 0;">
                                <div style="text-align: center; color: #aaa; padding: 16px;">${t('加载中...', 'Loading...')}</div>
                            </div>
                        </div>
                    </div>
                    <div class="modal-footer" style="border-top: 1px solid #804600; justify-content: flex-end;">
                        <button type="button" class="btn btn-secondary" data-mwi-profit2-dismiss="modal">${t('关闭', 'Close')}</button>
                    </div>
                </div>
            </div>
        </dialog>
    `;
    }

    /**
     * 获取并渲染赞助数据
     */
    function fetchAndRenderDonateList() {
      const container = getProfit2ElementById('donateListContainer');
      if (!container) return;
      const handleData = list => {
        if (!Array.isArray(list) || list.length === 0) {
          container.innerHTML = `<div style="text-align: center; color: #aaa; padding: 16px;">${t('暂无赞助数据', 'No donation data')}</div>`;
          return;
        }

        // 按 id 首字母排序 (不区分大小写)，空值排在最后
        const sorted = [...list].sort((a, b) => {
          const nameA = (a.id || '').trim();
          const nameB = (b.id || '').trim();
          if (!nameA && !nameB) return 0;
          if (!nameA) return 1;
          if (!nameB) return -1;
          return nameA.localeCompare(nameB, undefined, {
            sensitivity: 'base'
          });
        });
        container.innerHTML = `
            <table class="table table-sm table-dark" style="background: transparent; color: #f1e4d3; font-size: 13px; margin-bottom: 0;">
                <thead>
                    <tr style="background: #2d1b0e; border-bottom: 1px solid #804600; color: #ffb74d;">
                        <th style="padding: 6px 10px;">${t('游戏ID', 'Game ID')}</th>
                        <th style="padding: 6px 10px; text-align: right;">${t('赞助金额', 'Amount')}</th>
                    </tr>
                </thead>
                <tbody>
                    ${sorted.map((item, idx) => `
                        <tr style="background: ${idx % 2 === 0 ? '#20140a' : '#27180d'}; border-bottom: 1px solid rgba(128, 70, 0, 0.2);">
                            <td style="padding: 6px 10px;">${item.id ? item.id : `<span style="color: #888;">${t('未知', 'Unknown')}</span>`}</td>
                            <td style="padding: 6px 10px; text-align: right; color: #ffd54f; font-weight: bold;">${item.amount} ${item.currency || 'CNY'}</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        `;
      };
      const url = 'https://q7.nainai.eu.org/donate/static/list.json';
      try {
        if (typeof GM_xmlhttpRequest === 'function') {
          GM_xmlhttpRequest({
            method: 'GET',
            url: url,
            onload: res => {
              try {
                const data = JSON.parse(res.responseText);
                handleData(data);
              } catch (e) {
                container.innerHTML = `<div style="text-align: center; color: #ff6b6b; padding: 12px;">${t('数据解析失败', 'Failed to parse data')}</div>`;
              }
            },
            onerror: () => {
              fallbackFetch();
            }
          });
        } else {
          fallbackFetch();
        }
      } catch (e) {
        fallbackFetch();
      }
      function fallbackFetch() {
        fetch(url).then(res => res.json()).then(data => handleData(data)).catch(() => {
          container.innerHTML = `<div style="text-align: center; color: #ff6b6b; padding: 12px;">${t('加载赞助数据失败', 'Failed to load sponsor data')}</div>`;
        });
      }
    }

    /**
     * 初始化赞助面板事件监听
     */
    function initDonatePanel() {
      document.addEventListener('click', e => {
        if (e.target.closest('#mwi-profit2-profitDonateBtn')) {
          const oldModal = getProfit2ElementById('profitDonateModal');
          if (oldModal) oldModal.remove();
          document.body.insertAdjacentHTML('beforeend', getDonateModalHTML());
          const modalEl = getProfit2ElementById('profitDonateModal');
          const modal = new Profit2Modal(modalEl);
          modalEl.addEventListener('mwi-profit2-modal-hidden', () => {
            if (document.activeElement) {
              document.activeElement.blur();
            }
            modalEl.remove();
          });
          modal.show();
          fetchAndRenderDonateList();
        }
      });
    }

    let profit2RuntimeInitialized = false;
    let profitPanelMountTimer = null;
    const PROFIT2_CHARACTER_TABS_SELECTOR = '[class*="CharacterManagement_tabsComponentContainer__"]';
    const PROFIT2_TABS_COMPONENT_SELECTOR = '[class*="TabsComponent_tabsComponent__"]';
    function initializeProfit2Runtime() {
      if (profit2RuntimeInitialized) return;
      ensurePageBridge();
      createTooltip();
      setupClickActions();
      initSettingsPanel();
      initDonatePanel();
      setInterval(() => refreshProfitPanel(), 1000);
      profit2RuntimeInitialized = true;
    }
    function getProfit2TabParts(container) {
      // The tab bar and panel list are siblings owned by one TabsComponent.
      // Never pair a character tab bar with a nested equipment/skill tab list.
      const owned = selector => [...container.querySelectorAll(selector)]
        .find(node => node.closest(PROFIT2_TABS_COMPONENT_SELECTOR) === container);
      return {
        tabs: owned('.MuiTabs-flexContainer'),
        panels: owned('[class*="TabsComponent_tabPanelsContainer__"]')
      };
    }
    function scheduleProfitPanelMount() {
      if (profitPanelMountTimer !== null || !document.body) return;
      profitPanelMountTimer = setTimeout(() => {
        profitPanelMountTimer = null;
        mountProfit2Panels();
      }, 0);
    }
    function setupProfit2PanelMounting() {
      const start = () => {
        initializeProfit2Runtime();
        const structure = `${PROFIT2_CHARACTER_TABS_SELECTOR}, ${PROFIT2_TABS_COMPONENT_SELECTOR}, .MuiTabs-flexContainer, [class*="TabsComponent_tabPanelsContainer__"], .MuiTab-root:not(.mwi-profit2-tab)`;
        const containsStructure = node => node.nodeType === 1 && (node.matches(structure) || node.querySelector(structure));
        const observer = new MutationObserver(records => {
          for (const record of records) {
            if ([...record.removedNodes].some(node => node.nodeType === 1 &&
                (node.matches('.mwi-profit2-tab, .mwi-profit2-panel') || containsStructure(node))) ||
                [...record.addedNodes].some(containsStructure)) {
              scheduleProfitPanelMount();
              return;
            }
          }
        });
        observer.observe(document.body, { childList: true, subtree: true });
        scheduleProfitPanelMount();
      };
      if (document.body) start();
      else document.addEventListener('DOMContentLoaded', start, { once: true });
      globals.subscribe(key => {
        if (key === 'freshnessMarketJson' || key === 'characterId') scheduleProfitPanelMount();
      });
    }

    // 获取当前交易模式的标识
    function getCurrentTradingMode() {
      const settings = globals.profitSettings;
      return `${settings.materialPriceMode}-${settings.productPriceMode}`;
    }

    // 设置交易模式
    function setTradingMode(materialMode, productMode) {
      const settings = globals.profitSettings;
      globals.profitSettings = {
        ...settings,
        materialPriceMode: materialMode,
        productPriceMode: productMode
      };
    }

    // 生成交易模式按钮组HTML
    function generateTradingModeButtons() {
      const currentMode = getCurrentTradingMode();
      const modes = [{
        key: 'ask-bid',
        label: t('高买低卖', 'Buy at Ask, Sell at Bid'),
        material: 'ask',
        product: 'bid'
      }, {
        key: 'ask-ask',
        label: t('高买高卖', 'Buy at Ask, Sell at Ask'),
        material: 'ask',
        product: 'ask'
      }, {
        key: 'bid-ask',
        label: t('低买高卖', 'Buy at Bid, Sell at Ask'),
        material: 'bid',
        product: 'ask'
      }, {
        key: 'bid-bid',
        label: t('低买低卖', 'Buy at Bid, Sell at Bid'),
        material: 'bid',
        product: 'bid'
      }];
      return modes.map(mode => `
        <label class="mwi-profit2-trading-mode-option" style="
            display: flex; 
            align-items: center; 
            margin-right: 6px; 
            padding: 3px 6px; 
            cursor: pointer; 
            font-size: 0.72em;
            border-radius: 3px;
            background: ${currentMode === mode.key ? '#007bff' : '#f8f9fa'};
            color: ${currentMode === mode.key ? 'white' : '#333'};
            border: 1px solid ${currentMode === mode.key ? '#007bff' : '#dee2e6'};
            transition: all 0.2s ease;
        ">
            <input type="radio" name="mwi-profit2-tradingMode" value="${mode.key}" ${currentMode === mode.key ? 'checked' : ''} 
                   style="display: none;" data-material="${mode.material}" data-product="${mode.product}">
            <span style="white-space: nowrap;">${mode.label}</span>
        </label>
    `).join('');
    }
    function mountProfit2Panels() {
      const targetNodes = [...document.querySelectorAll(PROFIT2_CHARACTER_TABS_SELECTOR)]
        .map(wrapper => wrapper.querySelector(PROFIT2_TABS_COMPONENT_SELECTOR)).filter(Boolean);
      preferOriginalLootStats();
      targetNodes.forEach(container => {
        const { tabs: tabsContainer, panels: tabPanelsContainer } = getProfit2TabParts(container);
        if (!tabsContainer || !tabPanelsContainer) return;
        const oldTab = [...tabsContainer.children].find(node => node.classList.contains('mwi-profit2-tab'));
        const oldPanel = [...tabPanelsContainer.children].find(node => node.classList.contains('mwi-profit2-panel'));
        if (oldTab && oldPanel) return;
        // React may replace only one sibling. Repair the pair, not just a tab.
        if (oldTab || oldPanel) {
          cancelProfit2CardClick();
          releaseProfit2PanelDisplayLocks();
          oldTab?.remove();
          oldPanel?.remove();
        }
        const newTabButton = document.createElement('button');
        newTabButton.className = 'MuiButtonBase-root MuiTab-root MuiTab-textColorPrimary css-1q2h7u5 mwi-profit2-tab';
        // 修改点：使用 t 函数转换“收益”
        newTabButton.innerHTML = `<span class="MuiBadge-root TabsComponent_badge__1Du26 css-1rzb3uu">${t('收益2', 'Profit 2')}<span class="MuiBadge-badge MuiBadge-standard MuiBadge-invisible MuiBadge-anchorOriginTopRight MuiBadge-anchorOriginTopRightRectangular MuiBadge-overlapRectangular MuiBadge-colorWarning css-dpce5z"></span></span><span class="MuiTouchRipple-root css-w0pj6f"></span>`;
        tabsContainer.appendChild(newTabButton);

        // 创建收益面板（默认隐藏，首屏懒渲染：不立即执行耗时的 GenerateDom，等玩家点击“收益”标签时按需渲染）
        const newPanel = document.createElement('div');
        newPanel.className = 'TabPanel_tabPanel__tXMJF TabPanel_hidden__26UM3 mwi-profit2-panel';
        newPanel.style.display = 'none';
        newPanel.setAttribute('hidden', 'true');
        newPanel.innerHTML = `
            <div class="Inventory_inventory__17CH2 mwi-profit2-content" data-dirty="true">
            <h1 class="HousePanel_title__172VL" style="position: relative; width: fit-content; margin: 4px auto 8px; font-size: 18px; font-weight: 600;">
                <div>${t('收益2 · 生产收益详情', 'Profit 2 · Production Profit Details')}</div>
                <div class="HousePanel_guideTooltipContainer__Ermky" style="position: absolute; left: 100%; top: 0; margin-top: 1px; margin-left: 12px; display: flex; align-items: center;">
                    <div class="GuideTooltip_guideTooltip__1tVq-" id="mwi-profit2-profitSettingsBtn" style="cursor: pointer" title="${t('收益2设置', 'Profit 2 Settings')}">
                        <svg role="img" aria-label="Guide" class="Icon_icon__2LtL_" width="100%" height="100%">
                            <use data-mwi-profit2-icon="1" href="${getMiscSpriteUrl('settings')}"></use>
                        </svg>
                    </div>
                    <div class="GuideTooltip_guideTooltip__1tVq-" id="mwi-profit2-profitDonateBtn" style="cursor: pointer; margin-left: 6px; display: flex; align-items: center;" title="${t('赞助支持', 'Donate & Support')}">
                        <svg role="img" aria-label="Donate" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ff7675" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
                        </svg>
                    </div>
                    <span class="mwi-profit2-custom-prices-warning" style="color: red; font-size: 12px; margin-left: 6px; white-space: nowrap; ${Object.keys(globals.profitSettings?.customPrices || {}).length > 0 ? '' : 'display: none;'}">${t('自定义价格已开启', 'Custom Prices Enabled')}</span>
                </div>
            </h1>
                ${generateScrollSimulationControls()}
                <div style="display: flex; align-items: center; justify-content: space-between; margin: 0 10px 8px; flex-wrap: wrap;">
                    <span class="mwi-profit2-market-stat-time" style="color: green; font-size: 0.8em; margin-bottom: 4px;">${t('数据更新于', 'Updated')}: ${formatDuration(Date.now() - (globals.freshnessMarketJson.time || (globals.freshnessMarketJson.timestamp ? globals.freshnessMarketJson.timestamp / 1000 : Date.now() / 1000)) * 1000)}</span>
                    <div id="mwi-profit2-tradingModeContainer" style="display: flex; gap: 6px; align-items: center; flex-wrap: wrap;">
                        ${generateTradingModeButtons()}
                    </div>
                </div>
                <div class="Inventory_items__6SXv0 script_buildScore_added script_invSort_added">
                    <div style="color: #aaa; padding: 20px; text-align: center;">${t('点击收益2标签加载数据...', 'Loading Profit 2 data...')}</div>
                </div>
            </div>
        `;
        tabPanelsContainer.appendChild(newPanel);
        setupTabSwitching(newTabButton, newPanel, tabPanelsContainer, container);
      });
    }
    const profit2PanelDisplayLocks = new Map();
    function releaseProfit2PanelDisplayLocks() {
      for (const [panel, previousDisplay] of profit2PanelDisplayLocks) {
        if (panel.style.display === 'none') panel.style.display = previousDisplay;
      }
      profit2PanelDisplayLocks.clear();
    }

    function setupTabSwitching(newTabButton, newPanel, tabPanelsContainer, container) {
      // 1. 点击收益 Tab 时：激活收益面板，通知其他插件收起，并平滑隐藏原生面板
      newTabButton.addEventListener('click', e => {
        e.stopPropagation();

        // 广播协同事件，通知其它插件（如公会信用点）关闭其面板
        try {
          document.dispatchEvent(new CustomEvent('mwi:sidebar-plugin-activated', {
            detail: 'mwi-profit-panel-2'
          }));
        } catch (_) {}

        // 取消其他所有 Tab 的高亮选中态
        container.querySelectorAll('.MuiTab-root').forEach(btn => {
          if (btn !== newTabButton) {
            btn.classList.remove('Mui-selected');
            btn.setAttribute('aria-selected', 'false');
          }
        });
        newTabButton.classList.add('Mui-selected');
        newTabButton.setAttribute('aria-selected', 'true');

        // 切换布局时先释放本实例之前的锁，再隐藏当前容器的其他面板。
        releaseProfit2PanelDisplayLocks();
        Array.from(tabPanelsContainer.children).forEach(panel => {
          if (panel !== newPanel && !panel.id?.includes('mwi-credit') && !panel.dataset?.mwiCreditTab) {
            profit2PanelDisplayLocks.set(panel, panel.style.display);
            panel.style.display = 'none';
          }
        });
        newPanel.classList.remove('TabPanel_hidden__26UM3');
        newPanel.removeAttribute('hidden');
        newPanel.style.display = '';
        refreshProfitPanel(true);
      });

      // 2. 监听容器内的所有非收益 Tab 点击（包含原生 Tab 与第三方插件 Tab）
      const tabsContainer = getProfit2TabParts(container).tabs;
      if (tabsContainer && tabsContainer.dataset.mwiProfit2TabListener !== "true") {
        tabsContainer.dataset.mwiProfit2TabListener = "true";
        tabsContainer.addEventListener('click', e => {
          const clickedTab = e.target.closest('.MuiTab-root');
          if (clickedTab && !clickedTab.classList.contains('mwi-profit2-tab')) {
            // 用户点击了非收益 Tab，平滑收起收益面板
            deactivateProfitPanels();

            // 若点击的是原生标签，确保其对应的原生面板清除 TabPanel_hidden__26UM3 与 display 锁定
            const nativeTabs = Array.from(tabsContainer.children).filter(el => !el.classList.contains('mwi-profit2-tab') && !el.classList.contains('income-tab') && !el.id?.includes('mwi-credit') && !el.dataset?.mwiCreditTab);
            const activeIndex = nativeTabs.indexOf(clickedTab);
            if (activeIndex !== -1) {
              const currentPanelsContainer = getProfit2TabParts(container).panels;
              if (!currentPanelsContainer) return;
              const nativePanels = Array.from(currentPanelsContainer.children).filter(el => !el.classList.contains('mwi-profit2-panel') && !el.classList.contains('income-panel') && !el.id?.includes('mwi-credit') && !el.dataset?.mwiCreditTab);
              if (nativePanels[activeIndex]) {
                nativePanels[activeIndex].classList.remove('TabPanel_hidden__26UM3');
                nativePanels[activeIndex].style.display = '';
              }
            }
          }
        });
      }

      // 3. 监听第三方插件广播的全局激活事件（如公会信用点插件 mwi:sidebar-plugin-activated）
      if (!window.__mwiProfit2SidebarCoordinated) {
        window.__mwiProfit2SidebarCoordinated = true;
        document.addEventListener('mwi:sidebar-plugin-activated', e => {
          if (e.detail && e.detail !== 'mwi-profit-panel-2') {
            deactivateProfitPanels();
          }
        });
      }
    }

    // 统一收起收益面板并释放原生面板的 inline display 锁定
    function deactivateProfitPanels() {
      cancelProfit2CardClick();
      document.querySelectorAll('.mwi-profit2-panel').forEach(panel => {
        panel.classList.add('TabPanel_hidden__26UM3');
        panel.setAttribute('hidden', 'true');
        panel.style.display = 'none';

      });
      releaseProfit2PanelDisplayLocks();
      document.querySelectorAll('.mwi-profit2-tab').forEach(tab => {
        tab.classList.remove('Mui-selected');
        tab.setAttribute('aria-selected', 'false');
      });
    }
    const PROFIT2_SINGLE_CLICK_DELAY_MS = 500;
    let pendingProfit2CardClick = null;
    function cancelProfit2CardClick() {
      if (pendingProfit2CardClick) clearTimeout(pendingProfit2CardClick.timer);
      pendingProfit2CardClick = null;
    }
    function getProfit2CardData(card) {
      const profitKey = card.dataset.mwiProfit2Key;
      if (profitKey) return getProfitResultByKey(profitKey);
      if (card.dataset.tooltip) {
        try {
          return JSON.parse(card.dataset.tooltip);
        } catch (err) {
          console.error('Click action parse error:', err);
        }
      }
      return null;
    }
    function getProfit2MarketItemHrid(data) {
      const actionHrid = (data.actionHrid || '').split('#')[0].split('?')[0];
      const alchemyItem = actionHrid.match(/^\/actions\/alchemy\/(?:coinify|decompose|transmute|unrefine)(\/items\/[^/]+)$/)?.[1];
      if (alchemyItem) return alchemyItem;
      if (data.targetItemHrid) return data.targetItemHrid;
      const action = globals.initClientData_actionDetailMap[actionHrid];
      if (action?.outputItems?.length) return action.outputItems[0].itemHrid;
      if (ACTION_ICON_ITEM_OVERRIDES[actionHrid]) return ACTION_ICON_ITEM_OVERRIDES[actionHrid];
      if (action?.dropTable?.length === 1) return action.dropTable[0].itemHrid;
      return null;
    }
    function openProfit2CardMarket(data) {
      const itemHrid = getProfit2MarketItemHrid(data);
      if (!itemHrid || globals.initClientData_itemDetailMap[itemHrid]?.isTradable === false) return;
      if (goToGameMarketplace(itemHrid)) {
        const tooltip = getProfit2ElementById('profit-tooltip');
        if (tooltip) tooltip.style.display = 'none';
      }
    }
    function openProfit2CardAction(data) {
      const characterId = globals.characterId;
      try {
        if (data?.actionHrid) {
          let cleanHrid = data.actionHrid.split('#')[0].split('?')[0];
          let targetItemHrid = null;
          if (cleanHrid.startsWith('/actions/alchemy/')) {
            targetItemHrid = cleanHrid.replace('/actions/alchemy/coinify', '').replace('/actions/alchemy/decompose', '').replace('/actions/alchemy/transmute', '').replace('/actions/alchemy/unrefine', '');
            if (cleanHrid.includes('/coinify')) {
              cleanHrid = '/actions/alchemy/coinify';
            } else if (cleanHrid.includes('/decompose')) {
              cleanHrid = '/actions/alchemy/decompose';
            } else if (cleanHrid.includes('/transmute')) {
              cleanHrid = '/actions/alchemy/transmute';
            } else if (cleanHrid.includes('/unrefine')) {
              cleanHrid = '/actions/alchemy/unrefine';
            }
          }
          const jumped = goToGameAction(cleanHrid);
          if (jumped) {
            const tooltipEl = getProfit2ElementById('profit-tooltip');
            if (tooltipEl) tooltipEl.style.display = 'none';
          }
          if (jumped && targetItemHrid) {
            setTimeout(() => {
              try {
                if (globals.characterId !== characterId) return;
                const itemKey = targetItemHrid.replace('/items/', '');
                const selector = `.Item_item__2De2O svg use[*|href*="${itemKey}"], [data-item-hrid="${targetItemHrid}"], [data-hrid="${targetItemHrid}"]`;
                const itemEl = document.querySelector(selector)?.closest('.Item_item__2De2O, button, [role="button"]');
                if (itemEl && !itemEl.classList.contains('MWIProfit2-item')) {
                  itemEl.click();
                }
              } catch (err) {}
            }, 100);
          }
        }
      } catch (e) {
        console.error('Click action error:', e);
      }
    }
    function setupClickActions() {
      document.addEventListener('change', e => {
        const input = e.target;
        if (!input.matches?.('input[data-mwi-profit2-task-speed]') || !input.closest('.mwi-profit2-content')) return;
        const enabled = input.checked;
        const settingsInput = getProfit2ElementById('enableTaskSpeedCheck');
        if (settingsInput) settingsInput.checked = enabled;
        globals.profitSettings = { ...globals.profitSettings, enableTaskSpeed: enabled };
      });
      document.addEventListener('click', e => {
        if (!e.target || typeof e.target.closest !== 'function') return;
        if (!e.target.closest('.MWIProfit2-item')) cancelProfit2CardClick();
        const scrollButton = e.target.closest('[data-mwi-profit2-scroll]');
        if (scrollButton?.closest('.mwi-profit2-content')) {
          const key = scrollButton.dataset.mwiProfit2Scroll;
          if (!SCROLL_SIMULATIONS.some(scroll => scroll.key === key)) return;
          const modes = ['default', 'on', 'off'];
          globals.profitSettings = {
            ...globals.profitSettings,
            scrollSimulationModes: {
              ...globals.profitSettings.scrollSimulationModes,
              [key]: modes[(modes.indexOf(getScrollMode(key)) + 1) % modes.length]
            }
          };
          return;
        }
        // 处理交易模式按钮点击 (包括label和radio)
        const tradingModeLabel = e.target.closest('.mwi-profit2-trading-mode-option');
        if (tradingModeLabel) {
          const radio = tradingModeLabel.querySelector('input[type="radio"]');
          if (radio) {
            const materialMode = radio.dataset.material;
            const productMode = radio.dataset.product;
            setTradingMode(materialMode, productMode);
            refreshProfitPanel(true);

            // 更新所有按钮的样式
            document.querySelectorAll('.mwi-profit2-trading-mode-option').forEach(label => {
              const labelRadio = label.querySelector('input[type="radio"]');
              const isSelected = labelRadio === radio;
              label.style.background = isSelected ? '#007bff' : '#f8f9fa';
              label.style.color = isSelected ? 'white' : '#333';
              label.style.borderColor = isSelected ? '#007bff' : '#dee2e6';
              labelRadio.checked = isSelected;
            });
          }
          return;
        }
        const itemContainer = e.target.closest('.Item_item__2De2O.MWIProfit2-item');
        if (!itemContainer) return;
        const data = getProfit2CardData(itemContainer);
        if (!data) return;
        const key = itemContainer.dataset.mwiProfit2Key || data.actionHrid;
        const repeatedCard = pendingProfit2CardClick?.key === key;
        cancelProfit2CardClick();
        // Native double clicks are handled by dblclick below. If a refresh
        // replaced the card between clicks, the stable result key still works.
        if (e.detail >= 2) return;
        if (repeatedCard) {
          openProfit2CardMarket(data);
          return;
        }
        const panel = itemContainer.closest('.mwi-profit2-content');
        const characterId = globals.characterId;
        pendingProfit2CardClick = {
          key,
          timer: setTimeout(() => {
            pendingProfit2CardClick = null;
            if (globals.characterId !== characterId || globals.profitSettings?.enableClickAction === false ||
                !panel?.isConnected || !isProfitPanelVisible(panel)) return;
            openProfit2CardAction(data);
          }, PROFIT2_SINGLE_CLICK_DELAY_MS)
        };
      });
      document.addEventListener('dblclick', e => {
        const card = e.target?.closest?.('.MWIProfit2-item');
        if (!card) return;
        cancelProfit2CardClick();
        e.preventDefault();
        e.stopPropagation();
        const data = getProfit2CardData(card);
        if (data) openProfit2CardMarket(data);
      });
    }
    let debounceRefreshTimer = null;
    let debounceMaxWaitTimer = null;
    function debounceRefreshProfitPanel() {
      if (debounceRefreshTimer) {
        clearTimeout(debounceRefreshTimer);
      }
      const flush = () => {
        if (debounceRefreshTimer) {
          clearTimeout(debounceRefreshTimer);
          debounceRefreshTimer = null;
        }
        if (debounceMaxWaitTimer) {
          clearTimeout(debounceMaxWaitTimer);
          debounceMaxWaitTimer = null;
        }
        refreshProfitPanel(true);
      };
      debounceRefreshTimer = setTimeout(flush, 350);
      if (!debounceMaxWaitTimer) {
        debounceMaxWaitTimer = setTimeout(flush, 1200);
      }
    }
    function isProfitPanelVisible(panel) {
      const wrapper = panel.closest('.mwi-profit2-panel') || panel;
      if (wrapper.closest('[aria-hidden="true"]') || isBlockingProfitMarketDialogOpen()) return false;
      if (wrapper.classList.contains('TabPanel_hidden__26UM3') || wrapper.style.display === 'none' || wrapper.hasAttribute('hidden') || panel.classList.contains('TabPanel_hidden__26UM3') || panel.style.display === 'none' || panel.hasAttribute('hidden')) {
        return false;
      }
      // 兜底检查祖先是否被隐藏（例如电脑宽屏下隐藏了移动端左面板，或手机窄屏下隐藏了右面板）
      if (wrapper.offsetParent === null) {
        try {
          if (getComputedStyle(wrapper).position !== 'fixed') {
            return false;
          }
        } catch (e) {
          return false;
        }
      }
      return true;
    }
    function refreshProfitPanel(force = false) {
      if (!globals.freshnessMarketJson?.market) return;
      const inventoryPanels = document.querySelectorAll('.Inventory_inventory__17CH2.mwi-profit2-content');
      if (inventoryPanels.length === 0) return;
      if (isBlockingProfitMarketDialogOpen()) {
        inventoryPanels.forEach(panel => { panel.dataset.dirty = 'true'; });
        return;
      }
      if (!isSpritesSynced()) {
        if (syncGameAssets()) {
          force = true;
        }
      }
      if (globals.isZHInGameSetting && !isTranslationsSynced()) {
        if (syncGameTranslations()) {
          clearProfitCalculationCache();
          force = true;
        }
      }
      const hasMarketUpdate = globals.hasMarketItemUpdate;
      let renderedHtml = null; // 同一轮刷新若存在多个可见面板，共享一次 GenerateDom 计算结果
      let consumedMarketUpdate = false;
      inventoryPanels.forEach(panel => {
        // 先判断外层容器与自身是否真正可见：不可见时仅标记 dirty，跳过所有 DOM 查询和耗时计算！
        if (!isProfitPanelVisible(panel)) {
          if (force || hasMarketUpdate) {
            panel.dataset.dirty = "true";
          }
          return;
        }
        const timeSpan = panel.querySelector('.mwi-profit2-market-stat-time');
        if (timeSpan) {
          const newStat = globals.freshnessMarketJson.stat();
          if (timeSpan.textContent !== newStat) {
            timeSpan.textContent = newStat;
          }
        }
        const warningSpan = panel.querySelector('.mwi-profit2-custom-prices-warning');
        if (warningSpan) {
          const hasCustomPrices = Object.keys(globals.profitSettings?.customPrices || {}).length > 0;
          const targetDisplay = hasCustomPrices ? 'inline' : 'none';
          if (warningSpan.style.display !== targetDisplay) {
            warningSpan.style.display = targetDisplay;
          }
        }

        // 更新交易模式按钮状态 (增加脏检查，避免无变动时频繁修改 DOM 导致 F12 闪烁)
        const tradingModeContainer = panel.querySelector('#mwi-profit2-tradingModeContainer');
        if (tradingModeContainer) {
          const currentMode = getCurrentTradingMode();
          const labels = tradingModeContainer.querySelectorAll('.mwi-profit2-trading-mode-option');
          labels.forEach(label => {
            const radio = label.querySelector('input[type="radio"]');
            const isSelected = radio.value === currentMode;
            if (radio.checked !== isSelected) {
              radio.checked = isSelected;
              label.style.background = isSelected ? '#007bff' : '#f8f9fa';
              label.style.color = isSelected ? 'white' : '#333';
              label.style.borderColor = isSelected ? '#007bff' : '#dee2e6';
            }
          });
        }
        if (force || hasMarketUpdate || panel.dataset.dirty === "true") {
          panel.dataset.dirty = "false";
          const itemsContainer = panel.querySelector('.Inventory_items__6SXv0');
          if (itemsContainer) {
            const prevScrollTop = itemsContainer.scrollTop;
            const prevPanelScrollTop = panel.scrollTop;
            const prevParentScrollTop = panel.parentElement?.scrollTop || 0;
            try {
              if (renderedHtml === null) {
                renderedHtml = GenerateDom(globals.freshnessMarketJson);
              }
              itemsContainer.innerHTML = renderedHtml;
            } catch (e) {
              console.error('GenerateDom error in refreshProfitPanel:', e);
            }
            itemsContainer.scrollTop = prevScrollTop;
            if (prevPanelScrollTop) panel.scrollTop = prevPanelScrollTop;
            if (prevParentScrollTop && panel.parentElement) panel.parentElement.scrollTop = prevParentScrollTop;
            consumedMarketUpdate = true;
          }
        }
        syncScrollSimulationControls(panel);
      });

      // 所有隐藏面板均已被标为 dirty="true"，可见面板已完成刷新，安全清除全局标记
      if (hasMarketUpdate && (consumedMarketUpdate || inventoryPanels.length > 0)) {
        globals.hasMarketItemUpdate = false;
      }
    }

    const supportActionType = new Set(["/action_types/milking", "/action_types/foraging", "/action_types/woodcutting", "/action_types/cheesesmithing", "/action_types/crafting", "/action_types/tailoring", "/action_types/cooking", "/action_types/brewing"]);
    let estimateTimer = null;
    function preferOriginalLootStats() {
      if (!document.querySelector('.income-tab')) return false;
      document.querySelectorAll('.mwi-profit2-log-stats, .mwi-profit2-summary-stats').forEach(element => element.remove());
      return true;
    }
    function LostTrackerExpectEstimate() {
      if (estimateTimer) clearTimeout(estimateTimer);
      estimateTimer = setTimeout(() => {
        estimateTimer = null;
        if (preferOriginalLootStats()) return;
        const lootLogList = document.querySelectorAll('.LootLogPanel_actionLoots__3oTid .LootLogPanel_actionLoot__32gl_');
        if (!lootLogList.length || !Array.isArray(globals.lootLog)) return;
        let totalDuration = 0,
          totalProfit = 0,
          totalExcessProfit = 0,
          totalExpectedProfit = 0;
        const lootLogData = [...globals.lootLog].reverse();
        const expectedCache = new Map();
        beginValuationCache(globals.medianMarketJson);
        try {
          lootLogList.forEach((lootElem, idx) => {
            const logData = lootLogData[idx];
            if (!logData) return;

            // 获取action数据
            const action = globals.initClientData_actionDetailMap[logData.actionHrid];
            if (!action) return;
            if (!supportActionType.has(action.type)) return;

            // 计算预期收益（同动作复用缓存）
            let expected = expectedCache.get(logData.actionHrid);
            if (!expected) {
              expected = ProfitCaculation(action, globals.medianMarketJson);
              expectedCache.set(logData.actionHrid, expected);
            }

            // 计算实际收益
            let actualIncome = 0;
            Object.entries(logData.drops).forEach(([itemHash, count]) => {
              const itemHrid = itemHash.split("::")[0];
              const valuation = getItemValuation(itemHrid, globals.medianMarketJson);
              actualIncome += (valuation?.bid || 0) * count;
            });
            actualIncome *= 0.96;

            // 计算持续时间（小时）
            const startTime = new Date(logData.startTime);
            const endTime = new Date(logData.endTime);
            const durationHours = (endTime - startTime) / (1000 * 60 * 60);

            // 计算收益逻辑
            const expectedIncome = expected.outputPerHour.bid * durationHours;
            const outcome = expected.expendPerHour * durationHours;
            const profit = actualIncome - outcome;
            const expectedProfit = expectedIncome - outcome;
            const excessProfit = actualIncome - expectedIncome;
            const excessPercent = (excessProfit / expectedProfit * 100).toFixed(2);
            totalDuration += endTime - startTime;
            totalProfit += profit;
            totalExcessProfit += excessProfit;
            totalExpectedProfit += expectedProfit;

            // --- 国际化修改内容 ---
            const sign = getSign(excessProfit);
            const content = `${t('支出', 'Expenses')}: ${formatNumber(outcome)} ` + `${t('收入', 'Revenue')}: ${formatNumber(actualIncome)} ` + `${t('预期盈利', 'Expected profit')}: ${formatNumber(expectedProfit)} ` + `${t('实现盈利', 'Actual profit')}: ${formatNumber(profit)} ` + `(${sign}${Math.abs(excessPercent)}%)`;
            const colorIntensity = Math.min(Math.abs(excessPercent) / 20, 1) * 0.3 + 0.7;
            const color = excessProfit >= 0 ? `rgb(${Math.floor(255 * colorIntensity)}, 0, 0)` // 高于预期显示红/绿（取决于游戏习惯，此处保留原逻辑）
            : `rgb(0, ${Math.floor(255 * colorIntensity)}, 0)`;
            const span = document.createElement('span');
            span.style.marginLeft = '8px';
            span.style.color = color;
            span.textContent = content;
            const actionNameSpan = lootElem.querySelector('span:not(.loot-log-index)');
            if (actionNameSpan) {
              // 清除可能存在的旧统计，避免重复添加
              const oldStats = actionNameSpan.querySelector('.mwi-profit2-log-stats');
              if (oldStats) oldStats.remove();
              span.classList.add('mwi-profit2-log-stats');
              actionNameSpan.appendChild(span);
            }
          });
        } finally {
          endValuationCache();
        }

        // --- 顶部汇总统计国际化 ---
        totalDuration /= 24 * 60 * 60 * 1000; // 转换为天
        const totalExcessPercent = (totalExcessProfit / totalExpectedProfit * 100).toFixed(2);
        const summaryContent = `${t('统计时长', 'Duration')}: ${totalDuration.toFixed(2)}${t('天', 'd')} ` + `${t('净利润', 'Net Profit')}: ${formatNumber(totalProfit)} ` + `(${formatNumber(totalProfit / totalDuration)}/${t('天', 'd')}) ` + `${t('较预期', 'vs Expected')}: ${formatNumber(totalExcessProfit / totalDuration)}/${t('天', 'd')} ` + `(${totalExcessPercent}%)`;
        const colorIntensity = Math.min(Math.abs(totalExcessPercent) / 20, 1) * 0.2 + 0.8;
        const color = totalExcessProfit >= 0 ? `rgb(${Math.floor(255 * colorIntensity)}, 0, 0)` : `rgb(0, ${Math.floor(255 * colorIntensity)}, 0)`;
        const summarySpan = document.createElement('span');
        summarySpan.style.marginLeft = '8px';
        summarySpan.style.color = color;
        summarySpan.textContent = summaryContent;
        summarySpan.classList.add('mwi-profit2-summary-stats');
        const buttonContainer = document.querySelector('.LootLogPanel_lootLogPanel__2013X div');
        if (buttonContainer) {
          // 清除旧汇总
          const oldSummary = buttonContainer.querySelector('.mwi-profit2-summary-stats');
          if (oldSummary) oldSummary.remove();
          buttonContainer.appendChild(summarySpan);
        }
      }, 200);
    }

    function hookWS() {
      const dataProperty = Object.getOwnPropertyDescriptor(MessageEvent.prototype, "data");
      const oriGet = dataProperty.get;

      // 预计算当前站点的 WS 匹配地址，避免每条消息重复读取 location.hostname
      const hostname = window.location.hostname;
      const isMirror = hostname.includes("milkywayidlecn.com");
      const wsUrl = isMirror ? "api.milkywayidlecn.com/ws" : "api.milkywayidle.com/ws";
      const testWsUrl = isMirror ? "api-test.milkywayidlecn.com/ws" : "api-test.milkywayidle.com/ws";
      dataProperty.get = hookedGet;
      Object.defineProperty(MessageEvent.prototype, "data", dataProperty);
      function hookedGet() {
        const socket = this.currentTarget;
        if (!(socket instanceof WebSocket)) {
          return oriGet.call(this);
        }

        // 检查当前 socket 是否属于对应的 API
        if (socket.url.indexOf(wsUrl) === -1 && socket.url.indexOf(testWsUrl) === -1) {
          return oriGet.call(this);
        }
        const message = oriGet.call(this);
        Object.defineProperty(this, "data", {
          value: message
        }); // Anti-loop

        return handleMessage(message);
      }
    }
    const WS_TYPE_REGEX = /^\s*\{\s*"type"\s*:\s*"([^"]+)"/;
    const IGNORED_WS_TYPES = new Set(['pong', 'ping', 'chat_message_received', 'battle_updated', 'new_battle', 'battle_ended', 'combat_unit_updated', 'info', 'error', 'warning', 'online_count', 'party_updated', 'find_party_updated', 'guild_chat_message_received', 'whisper_message_received', 'actions_updated']);
    const HANDLED_WS_TYPES = new Set(['init_character_data', 'init_client_data', 'market_item_order_books_updated', 'loot_log_updated', 'skills_updated', 'community_buffs_updated', 'consumable_buffs_updated', 'action_type_drink_slots_updated', 'action_type_consumable_slots_updated', 'drink_slots_updated', 'equipment_buffs_updated', 'talismans_updated', 'loadouts_updated', 'house_rooms_updated', 'achievement_buffs_updated', 'personal_buffs_updated', 'moo_pass_buffs_updated', 'guild_buffs_updated', 'character_stats_updated', 'quests_updated', 'action_completed']);

    // 在执行耗时的 JSON.parse 前，极速过滤聊天、战斗心跳等高频无关 WS 大包
    function shouldParseWsMessage(message) {
      if (typeof message !== 'string' || message.length < 10) return false;
      const head = message.slice(0, 128);
      const match = WS_TYPE_REGEX.exec(head);
      if (match) {
        const msgType = match[1];
        if (IGNORED_WS_TYPES.has(msgType)) return false;
        if (HANDLED_WS_TYPES.has(msgType)) return true;
        if (msgType.includes('loadout') || msgType.includes('preset') || msgType.includes('talisman') || msgType.includes('item') || msgType.includes('inventory') || msgType.includes('enhance') || msgType.includes('equipment') || msgType.includes('buff') || msgType.includes('drink') || msgType.includes('consumable') || msgType.includes('quest')) {
          return true;
        }
        return false;
      }
      return message.includes('characterLoadout') || message.includes('actionPresetsMap') || message.includes('characterTalismans') || message.includes('endCharacterTalismans') || message.includes('talismanModifierDetailMap') || message.includes('consumableActionTypeBuffsMap') || message.includes('actionTypeDrinkSlotsMap') || message.includes('endCharacterItems');
    }
    function initCharacterTalismans(talismans) {
      const map = new Map();
      if (Array.isArray(talismans)) {
        for (const t of talismans) {
          if (t && t.id !== undefined) {
            map.set(t.id, t);
          }
        }
      } else if (talismans instanceof Map) {
        for (const [k, v] of talismans.entries()) {
          if (v && v.id !== undefined) map.set(v.id, v);else if (v) map.set(k, v);
        }
      } else if (talismans && typeof talismans === 'object') {
        for (const v of Object.values(talismans)) {
          if (v && v.id !== undefined) map.set(v.id, v);
        }
      }
      globals.initCharacterData_characterTalismanMap = map;
    }
    function updateCharacterTalismans(endTalismans, deletedTalismanIds) {
      const prev = globals.initCharacterData_characterTalismanMap;
      const next = new Map(prev instanceof Map ? prev : []);
      if (Array.isArray(deletedTalismanIds)) {
        for (const id of deletedTalismanIds) {
          next.delete(id);
          next.delete(Number(id));
          next.delete(String(id));
        }
      }
      if (Array.isArray(endTalismans)) {
        for (const t of endTalismans) {
          if (t && t.id !== undefined) {
            next.set(t.id, t);
          }
        }
      }
      globals.initCharacterData_characterTalismanMap = next;
    }
    function syncCharacterLoadouts(obj) {
      if (!obj) return;
      if (obj.characterLoadoutMap) {
        if (obj.type === 'loadouts_updated' || obj.type === 'init_character_data') {
          globals.characterLoadoutMap = {
            ...obj.characterLoadoutMap
          };
        } else {
          globals.characterLoadoutMap = {
            ...(globals.characterLoadoutMap || {}),
            ...obj.characterLoadoutMap
          };
        }
      }
      if (obj.actionPresetsMap) {
        globals.characterLoadoutMap = {
          ...(globals.characterLoadoutMap || {}),
          ...obj.actionPresetsMap
        };
      }
      if (obj.characterLoadout && obj.characterLoadout.id) {
        globals.characterLoadoutMap = globals.characterLoadoutMap || {};
        globals.characterLoadoutMap[obj.characterLoadout.id] = obj.characterLoadout;
      }
      if (obj.characterLoadouts && typeof obj.characterLoadouts === 'object') {
        globals.characterLoadoutMap = {
          ...(globals.characterLoadoutMap || {}),
          ...obj.characterLoadouts
        };
      }
      const loadoutId = obj.loadoutId || obj.characterLoadoutId || obj.presetId;
      if (loadoutId && globals.characterLoadoutMap?.[loadoutId]) {
        const targetLoadout = globals.characterLoadoutMap[loadoutId];
        const slotKey = obj.slotKey || obj.itemLocationHrid || obj.locationHrid;
        const slotValue = obj.slotValue ?? obj.itemHrid ?? "";
        if (obj.slotType === "wearableMap" || slotKey?.startsWith('/item_locations/')) {
          targetLoadout.wearableMap = targetLoadout.wearableMap || {};
          targetLoadout.wearableMap[slotKey] = slotValue;
        } else if (obj.slotType === "talisman") {
          targetLoadout.talismanIdMap = targetLoadout.talismanIdMap || {};
          const parsedId = slotValue ? Number(slotValue) : 0;
          if (parsedId) {
            targetLoadout.talismanIdMap[slotKey] = parsedId;
          } else {
            delete targetLoadout.talismanIdMap[slotKey];
          }
        } else if (obj.slotType === "drinkItemHrids" || obj.slotType === "drinks" || obj.slotType === "consumables") {
          if (Array.isArray(slotValue)) {
            targetLoadout.drinkItemHrids = slotValue;
          } else if (typeof obj.index === 'number') {
            targetLoadout.drinkItemHrids = targetLoadout.drinkItemHrids || [];
            targetLoadout.drinkItemHrids[obj.index] = slotValue;
          }
        }
      }
      try {
        const mwiObj = typeof getMwiObj === 'function' ? getMwiObj() : window.getMwiObj?.();
        const memMap = mwiObj?.game?.state?.characterLoadoutDict || mwiObj?.game?.state?.characterLoadoutMap || mwiObj?.game?.state?.actionPresetsMap;
        if (memMap) {
          const parsed = memMap instanceof Map ? Object.fromEntries(memMap) : memMap;
          if (parsed && Object.keys(parsed).length > 0) {
            globals.characterLoadoutMap = {
              ...(globals.characterLoadoutMap || {}),
              ...parsed
            };
          }
        }
      } catch (e) {}
    }

    // 增量维护角色物品 Map，避免每次动作完成都全量重建 Map 并复制整个背包数组
    const characterItemByKeyMap = new Map();
    function resetCharacterItemsCache(items) {
      characterItemByKeyMap.clear();
      if (Array.isArray(items)) {
        for (const item of items) {
          if (item) {
            const k = item.id ?? item.hash;
            if (k !== undefined) characterItemByKeyMap.set(k, item);
          }
        }
        globals.initCharacterData_characterItems = items;
      } else {
        globals.initCharacterData_characterItems = [];
      }
    }
    function syncCharacterItems(obj) {
      if (!obj) return false;
      const rawItems = obj.characterItems || obj.endCharacterItems || obj.items;
      let itemsList = null;
      if (Array.isArray(rawItems)) {
        itemsList = rawItems;
      } else if (rawItems && typeof rawItems === 'object') {
        itemsList = rawItems instanceof Map ? [...rawItems.values()] : Object.values(rawItems);
      }
      if (!itemsList || itemsList.length === 0) return false;
      if (characterItemByKeyMap.size === 0 && Array.isArray(globals.initCharacterData_characterItems) && globals.initCharacterData_characterItems.length > 0) {
        for (const item of globals.initCharacterData_characterItems) {
          if (item) {
            const k = item.id ?? item.hash;
            if (k !== undefined) characterItemByKeyMap.set(k, item);
          }
        }
      }
      const itemDetailMap = globals.initClientData_itemDetailMap || {};
      let equipmentChanged = false;
      for (const item of itemsList) {
        if (!item) continue;
        const k = item.id ?? item.hash;
        if (k === undefined) continue;
        const prev = characterItemByKeyMap.get(k);
        const hrid = item.itemHrid || prev?.itemHrid;
        const isEquip = hrid ? !!itemDetailMap[hrid]?.equipmentDetail : false;
        if (isEquip) {
          const prevLvl = prev?.enhancementLevel || 0;
          const nextLvl = item.enhancementLevel || 0;
          const prevHas = prev ? prev.count === undefined || prev.count > 0 : false;
          const nextHas = item.count === undefined || item.count > 0;
          const prevLoc = prev?.itemLocationHrid;
          const nextLoc = item.itemLocationHrid;
          if (prevLvl !== nextLvl || prevHas !== nextHas || prevLoc !== nextLoc) {
            equipmentChanged = true;
          }
        }
        if (item.count !== undefined && item.count <= 0) {
          characterItemByKeyMap.delete(k);
        } else {
          characterItemByKeyMap.set(k, item);
        }
      }

      // 仅在装备/强化变更或全局数组为空时才重新生成数组引用，避免普通材料每次 +1 产生大量 GC
      if (equipmentChanged || !globals.initCharacterData_characterItems?.length) {
        globals.initCharacterData_characterItems = [...characterItemByKeyMap.values()];
      }
      return equipmentChanged;
    }
    let skillsUpdateTimer = null;
    function handleSkillsUpdated(obj) {
      if (skillsUpdateTimer) clearTimeout(skillsUpdateTimer);
      skillsUpdateTimer = setTimeout(() => {
        skillsUpdateTimer = null;
        const prevSkills = globals.initCharacterData_characterSkills || [];
        const prevLevelMap = new Map();
        for (const s of prevSkills) {
          if (s?.skillHrid) prevLevelMap.set(s.skillHrid, s.level);
        }
        let nextSkills = null;
        let tasksChanged = false;
        const mwiObj = typeof getMwiObj === 'function' ? getMwiObj() : window.getMwiObj?.();
        if (mwiObj?.game?.state?.characterSkillMap) {
          nextSkills = [...mwiObj.game.state.characterSkillMap.values()];
          if (mwiObj?.game?.state?.characterQuestMap) {
            tasksChanged = updateQuestsFromPayload(mwiObj.game.state.characterQuestMap);
          }
        } else if (Array.isArray(obj?.endCharacterSkills) && obj.endCharacterSkills.length > 0) {
          const skillMap = new Map(prevSkills.map(s => [s.skillHrid, s]));
          for (const s of obj.endCharacterSkills) {
            if (s?.skillHrid) skillMap.set(s.skillHrid, s);
          }
          nextSkills = [...skillMap.values()];
        }
        if (nextSkills) {
          globals.initCharacterData_characterSkills = nextSkills;
          let levelChanged = false;
          for (const s of nextSkills) {
            if (s?.skillHrid && prevLevelMap.get(s.skillHrid) !== s.level) {
              levelChanged = true;
              break;
            }
          }
          // 普通经验增长已写入 globals（Tooltip 会实时计算升级所需时间），仅在真正升级或任务变动时重绘整个面板
          if (levelChanged || tasksChanged) {
            debounceRefreshProfitPanel();
          }
        }
      }, 100);
    }
    function handleMessage(message) {
      if (!shouldParseWsMessage(message)) {
        return message;
      }
      try {
        let obj = JSON.parse(message);
        if (obj) {
          if (obj.type === "init_character_data") {
            clearKnownProfitBooks();
            const charId = obj.character?.id || obj.characterId;
            const charName = obj.character?.name || obj.characterName || '';
            if (charId) {
              switchCharacterSettings(charId, charName);
            }
            globals.initCharacterData_characterSkills = obj.characterSkills;
            globals.initCharacterData_actionTypeDrinkSlotsMap = obj.actionTypeDrinkSlotsMap;
            globals.initCharacterData_characterHouseRoomMap = obj.characterHouseRoomMap;
            resetCharacterItemsCache(obj.characterItems);
            globals.initCharacterData_communityActionTypeBuffsMap = obj.communityActionTypeBuffsMap;
            globals.initCharacterData_consumableActionTypeBuffsMap = obj.consumableActionTypeBuffsMap;
            globals.initCharacterData_houseActionTypeBuffsMap = obj.houseActionTypeBuffsMap;
            globals.initCharacterData_equipmentActionTypeBuffsMap = obj.equipmentActionTypeBuffsMap;
            globals.initCharacterData_achievementActionTypeBuffsMap = obj.achievementActionTypeBuffsMap;
            globals.initCharacterData_personalActionTypeBuffsMap = obj.personalActionTypeBuffsMap;
            globals.initCharacterData_mooPassActionTypeBuffsMap = obj.mooPassActionTypeBuffsMap;
            globals.initCharacterData_guildActionTypeBuffsMap = obj.guildActionTypeBuffsMap;
            globals.initCharacterData_noncombatStats = obj.noncombatStats;
            globals.initCharacterData_equipmentTaskActionBuffs = obj.equipmentTaskActionBuffs || [];
            const initCombatStats = obj.combatUnit?.combatDetails?.combatStats;
            if (initCombatStats) {
              globals.initCharacterData_talismanSlots = initCombatStats.talismanSlots || 0;
              globals.initCharacterData_talismanPower = initCombatStats.talismanPower || 0;
            }
            if (obj.characterTalismans) {
              initCharacterTalismans(obj.characterTalismans);
            }
            syncCharacterLoadouts(obj);
            if (obj.characterQuests) {
              updateQuestsFromPayload(obj.characterQuests);
            }
            scheduleProfitPanelMount();
          } else if (obj.type === "init_client_data") {
            globals.initClientData_actionDetailMap = obj.actionDetailMap;
            globals.initClientData_itemDetailMap = obj.itemDetailMap;
            globals.initClientData_openableLootDropMap = obj.openableLootDropMap;
            globals.initClientData_personalBuffTypeDetailMap = obj.personalBuffTypeDetailMap || {};
            debounceRefreshProfitPanel();
            globals.initClientData_talismanModifierDetailMap = obj.talismanModifierDetailMap || {};
            globals.initClientData_talismanTypeDetailMap = obj.talismanTypeDetailMap || {};
            globals.initClientData_talismanInfo = obj.talismanInfo || {};
            globals.levelExperienceTable = obj.levelExperienceTable;
            if (obj.enhancementLevelTotalBonusMultiplierTable) {
              globals.enhancementLevelTotalBonusMultiplierTable = obj.enhancementLevelTotalBonusMultiplierTable;
            }
          } else if (obj.type === "market_item_order_books_updated") {
            globals.hasMarketItemUpdate = true;
            globals.freshnessMarketJson.updateDataFromMarket(obj?.marketItemOrderBooks);
            rememberProfitBookPayload(obj?.marketItemOrderBooks);
          } else if (obj.type === "loot_log_updated") {
            globals.lootLog = obj.lootLog;
            LostTrackerExpectEstimate();
          } else if (obj.type === "skills_updated") {
            handleSkillsUpdated(obj);
          } else if (obj.type === "action_completed") {
            let needRefresh = false;
            if (obj.endCharacterItems || obj.characterItems) {
              if (syncCharacterItems(obj)) needRefresh = true;
            }
            if (obj.endCharacterQuests) {
              if (updateQuestsFromPayload(obj.endCharacterQuests)) needRefresh = true;
            }
            if (needRefresh) {
              debounceRefreshProfitPanel();
            }
          } else if (obj.type === "community_buffs_updated") {
            globals.initCharacterData_communityActionTypeBuffsMap = obj.communityActionTypeBuffsMap;
            debounceRefreshProfitPanel();
          } else if (obj.type === "consumable_buffs_updated" || obj.consumableActionTypeBuffsMap) {
            globals.initCharacterData_consumableActionTypeBuffsMap = obj.consumableActionTypeBuffsMap;
            debounceRefreshProfitPanel();
          } else if (obj.type === "action_type_consumable_slots_updated" || obj.type === "action_type_drink_slots_updated" || obj.type === "drink_slots_updated" || obj.actionTypeDrinkSlotsMap) {
            globals.initCharacterData_actionTypeDrinkSlotsMap = obj.actionTypeDrinkSlotsMap || obj.drinkSlotsMap;
            debounceRefreshProfitPanel();
          } else if (obj.type === "equipment_buffs_updated") {
            globals.initCharacterData_equipmentActionTypeBuffsMap = obj.equipmentActionTypeBuffsMap;
            if (obj.equipmentTaskActionBuffs !== undefined) {
              globals.initCharacterData_equipmentTaskActionBuffs = obj.equipmentTaskActionBuffs || [];
            }
            debounceRefreshProfitPanel();
          } else if (obj.type === "talismans_updated") {
            updateCharacterTalismans(obj.endCharacterTalismans, obj.deletedTalismanIds);
            debounceRefreshProfitPanel();
          } else if (obj.type === "house_rooms_updated") {
            globals.initCharacterData_houseActionTypeBuffsMap = obj.houseActionTypeBuffsMap;
            debounceRefreshProfitPanel();
          } else if (obj.type === "achievement_buffs_updated") {
            if (obj.achievementActionTypeBuffsMap) {
              globals.initCharacterData_achievementActionTypeBuffsMap = obj.achievementActionTypeBuffsMap;
              debounceRefreshProfitPanel();
            }
          } else if (obj.type === "personal_buffs_updated") {
            globals.initCharacterData_personalActionTypeBuffsMap = obj.personalActionTypeBuffsMap;
            debounceRefreshProfitPanel();
          } else if (obj.type === "moo_pass_buffs_updated") {
            globals.initCharacterData_mooPassActionTypeBuffsMap = obj.mooPassActionTypeBuffsMap;
            debounceRefreshProfitPanel();
          } else if (obj.type === "guild_buffs_updated") {
            globals.initCharacterData_guildActionTypeBuffsMap = obj.guildActionTypeBuffsMap;
            debounceRefreshProfitPanel();
          } else if (obj.type === "character_stats_updated") {
            let statsChanged = false;
            if (obj.noncombatStats) {
              globals.initCharacterData_noncombatStats = obj.noncombatStats;
              statsChanged = true;
            }
            const combatStats = obj.combatUnit?.combatDetails?.combatStats;
            if (combatStats) {
              const nextSlots = combatStats.talismanSlots || 0;
              const nextPower = combatStats.talismanPower || 0;
              if (globals.initCharacterData_talismanSlots !== nextSlots || globals.initCharacterData_talismanPower !== nextPower) {
                globals.initCharacterData_talismanSlots = nextSlots;
                globals.initCharacterData_talismanPower = nextPower;
                statsChanged = true;
              }
            }
            if (statsChanged) {
              debounceRefreshProfitPanel();
            }
          } else if (obj.type === "quests_updated") {
            let tasksChanged = false;
            if (obj.endCharacterQuests) {
              tasksChanged = updateQuestsFromPayload(obj.endCharacterQuests);
            } else if (obj.characterQuests) {
              tasksChanged = updateQuestsFromPayload(obj.characterQuests);
            }
            if (tasksChanged) {
              debounceRefreshProfitPanel();
            }
          } else if (obj.characterLoadoutMap || obj.actionPresetsMap || obj.characterLoadout || obj.characterLoadouts || obj.type && (obj.type.includes('loadout') || obj.type.includes('preset'))) {
            syncCharacterLoadouts(obj);
            debounceRefreshProfitPanel();
          } else if (obj.characterItems || obj.endCharacterItems || obj.type && (obj.type.includes('item') || obj.type.includes('inventory') || obj.type.includes('enhance') || obj.type.includes('equipment'))) {
            const equipChanged = syncCharacterItems(obj);
            const isExplicitEquipMsg = obj.type && (obj.type.includes('enhance') || obj.type.includes('equipment'));
            if (obj.type !== 'init_character_data' && (equipChanged || isExplicitEquipMsg)) {
              debounceRefreshProfitPanel();
            }
          }
        }
      } catch (err) {
        console.error(err);
      }
      return message;
    }
    function updateQuestsFromPayload(questsData) {
      if (!questsData) return false;
      const questMap = globals.characterQuestMap || new Map();
      const processQuest = quest => {
        if (!quest) return;
        let questObj = null;
        if (typeof quest === 'object') {
          if (quest.id !== undefined && quest.actionHrid) {
            questObj = quest;
          } else if (Array.isArray(quest) && quest[1] && typeof quest[1] === 'object' && quest[1].id !== undefined) {
            questObj = quest[1];
          }
        }
        if (questObj && questObj.id !== undefined) {
          questMap.set(questObj.id, questObj);
        }
      };
      if (questsData instanceof Map) {
        questsData.forEach(quest => processQuest(quest));
      } else if (Array.isArray(questsData)) {
        questsData.forEach(quest => processQuest(quest));
      } else if (typeof questsData === 'object') {
        Object.values(questsData).forEach(quest => processQuest(quest));
      }
      globals.characterQuestMap = questMap;
      const activeTaskHrids = new Set();
      for (const quest of questMap.values()) {
        if (quest && quest.status && quest.status.includes("in_progress") && quest.actionHrid) {
          activeTaskHrids.add(quest.actionHrid);
        }
      }
      const prevActive = globals.activeTaskActionHrids;
      let changed = !prevActive || prevActive.size !== activeTaskHrids.size;
      if (!changed) {
        for (const hrid of activeTaskHrids) {
          if (!prevActive.has(hrid)) {
            changed = true;
            break;
          }
        }
      }
      if (changed) globals.activeTaskActionHrids = activeTaskHrids;
      return changed;
    }
    const rebuildProcessingMap = () => {
      const actionDetailMap = globals.initClientData_actionDetailMap;
      if (!actionDetailMap) return;
      const processingMap = {};
      const subCats = globals.profitSettings?.subCategories || [];
      for (const [actionHrid, actionDetail] of Object.entries(actionDetailMap)) {
        const defaultCategorys = processingCategory[actionDetail.type];
        if (defaultCategorys) {
          const categorys = [...defaultCategorys, ...subCats];
          if (categorys.indexOf(actionDetail.category) !== -1) {
            const inputHrid = actionDetail.inputItems?.[0]?.itemHrid;
            if (inputHrid) {
              processingMap[inputHrid] = actionDetail;
            }
          }
        }
      }
      globals.processingMap = processingMap;
    };
    globals.subscribe((key, value) => {
      if (key === 'initCharacterData_personalActionTypeBuffsMap') readScrollEffects();
      if (key === 'initClientData_personalBuffTypeDetailMap' || key === 'initClientData_itemDetailMap') {
        observedScrollSource = null;
        observedScrollEffects = null;
      }
      if (key === "initClientData_actionDetailMap" || key === "profitSettings") {
        rebuildProcessingMap();
      }
      if (key === "initClientData_itemDetailMap") {
        syncGameTranslations();
        rebuildEn2ZhMap(value);
        if (globals.officialMarketValues?.raw) {
          globals.officialMarketValues = parseOfficialMarketValues(globals.officialMarketValues.raw);
        }
      }
    });
    const lastCharId = typeof GM_getValue === 'function' ? GM_getValue('profitSettings2_last_char', null) : null;
    globals.profitSettings = loadSettingsForCharacter(lastCharId);

    // 注册油猴扩展快捷重置命令（卡死或异常时一键恢复）
    if (typeof GM_registerMenuCommand === 'function') {
      GM_registerMenuCommand('🔄 重置当前角色收益2设置 (Reset Profit 2 Settings)', () => {
        const isZH = localStorage.getItem("i18nextLng")?.toLowerCase()?.startsWith("zh");
        const charLabel = globals.characterName ? ` [${globals.characterName}]` : '';
        const confirmMsg = isZH ? `确定要将当前角色${charLabel}的收益设置恢复为默认值吗？\n（这可以解决因误开启过多项目导致的卡顿问题）` : `Are you sure you want to reset Profit Panel settings for${charLabel} to default?`;
        if (confirm(confirmMsg)) {
          resetSettingsForCharacter(globals.characterId);
          location.reload();
        }
      });
    }
    globals.isZHInGameSetting = localStorage.getItem("i18nextLng")?.toLowerCase()?.startsWith("zh"); // 获取游戏内设置语言

    const initCD = localStorage.getItem("initClientData");
    if (initCD) {
      const decomCD = LZString.decompressFromUTF16(initCD);
      const obj = JSON.parse(decomCD);
      globals.initClientData_actionDetailMap = obj.actionDetailMap;
      globals.initClientData_itemDetailMap = obj.itemDetailMap;
      globals.initClientData_openableLootDropMap = obj.openableLootDropMap;
      globals.initClientData_personalBuffTypeDetailMap = obj.personalBuffTypeDetailMap || {};
      globals.initClientData_talismanModifierDetailMap = obj.talismanModifierDetailMap || {};
      globals.initClientData_talismanTypeDetailMap = obj.talismanTypeDetailMap || {};
      globals.initClientData_talismanInfo = obj.talismanInfo || {};
      globals.levelExperienceTable = obj.levelExperienceTable;
      if (obj.enhancementLevelTotalBonusMultiplierTable) {
        globals.enhancementLevelTotalBonusMultiplierTable = obj.enhancementLevelTotalBonusMultiplierTable;
      }
    }
    setupNativeItemProfitTooltips();
    hookWS();
    preFetchData();
    setupProfit2PanelMounting();
    GM_addStyle(GM_getResourceText("bootstrapCSS"));
    addEventListener("officialMarketDataCache", () => debounceRefreshProfitPanel());
    addEventListener("officialMarketValuesCache", () => debounceRefreshProfitPanel());
    window["MWIProfitPanel2_Globals"] = globals;

})();
