// ==UserScript==
// @name         MWI 市场最优档与限价提示
// @name:en      MWI Market Tier & Price Limit Highlighter
// @namespace    local.codex.mwi.market-tier-highlighter
// @version      20261201.0.10.6
// @description  直接显示低于卖一一档的建议卖价及与买一的关系；新出售挂牌自动预填，保留市场档位和限价提示。
// @match        https://www.milkywayidle.com/*
// @match        https://test.milkywayidle.com/*
// @match        https://www.milkywayidlecn.com/*
// @match        https://test.milkywayidlecn.com/*
// @run-at       document-idle
// @grant        none
// @noframes
// @updateURL    https://raw.githubusercontent.com/yangjd0607/milkywayidle_plugins/master/outputs/MWI-Market-Tier-Highlighter.user.js
// @downloadURL  https://raw.githubusercontent.com/yangjd0607/milkywayidle_plugins/master/outputs/MWI-Market-Tier-Highlighter.user.js
// @license      MIT
// ==/UserScript==

(() => {
    'use strict';

    const PREFIX = 'mwi-market-tier';
    if (document.getElementById(`${PREFIX}-style`)) return;
    const selector = name => `[class*="MarketplacePanel_${name}__"]`;
    const marked = new Set();
    const originalTitles = new WeakMap();
    let timer = null;
    let observer;
    let pendingSale = null;
    let activeSalePanel = null;
    const saleNotices = new WeakMap();

    const style = document.createElement('style');
    style.id = `${PREFIX}-style`;
    style.textContent = `
        [data-mwi-market-tier="best"] {
            outline: 2px solid #4ade80 !important;
            outline-offset: 2px !important;
            box-shadow: 0 0 0 1px #10251b !important;
        }
        [data-mwi-market-tier="other"], [data-mwi-market-tier="outside"] {
            outline: 2px solid #fb7185 !important;
            outline-offset: 2px !important;
            box-shadow: 0 0 0 1px #35151d !important;
        }
        [data-mwi-market-tier="outside"] { outline-style: dashed !important; }
        .${PREFIX}-badge {
            display: inline-block; margin: 2px 0 2px 6px; padding: 1px 4px;
            border: 1px solid currentColor; border-radius: 4px; font: 600 10px/1.4 sans-serif;
            color: #86efac; background: #10251b; vertical-align: middle;
            white-space: nowrap; pointer-events: none; text-shadow: none;
        }
        .${PREFIX}-badge[data-kind="limit"] { color: #fcd34d; background: #33280e; }
        .${PREFIX}-badge[data-kind="outside"] { color: #fda4af; background: #35151d; }
        .${PREFIX}-legend {
            margin: 7px 0 9px; padding: 6px 8px; border: 1px solid #454758;
            border-radius: 5px; color: #d9dce8; background: #191c29;
            font-size: 11px; line-height: 1.6; text-align: center;
        }
        .${PREFIX}-legend [data-tone="best"] { color: #86efac; }
        .${PREFIX}-legend [data-tone="other"] { color: #fda4af; }
        .${PREFIX}-legend [data-tone="limit"] { color: #fcd34d; }
        [data-mwi-market-tier="limit"] {
            outline: 2px solid #fcd34d !important; outline-offset: 2px !important;
        }
        .${PREFIX}-sell-preview {
            margin: 8px 0; padding: 8px 10px; border: 1px solid #4ade80;
            border-radius: 5px; background: #17251f; color: #e5e7eb;
            font-size: 12px; line-height: 1.7; text-align: left;
        }
        .${PREFIX}-sell-preview[data-tone="other"] { border-color: #fb7185; background: #2c1b24; }
        .${PREFIX}-sell-preview[data-tone="limit"] { border-color: #fcd34d; background: #2c271b; }
        .${PREFIX}-sell-preview strong { color: #86efac; font-size: 14px; }
        .${PREFIX}-sell-preview[data-tone="other"] strong { color: #fda4af; }
        .${PREFIX}-sell-preview[data-tone="limit"] strong { color: #fcd34d; }
        .${PREFIX}-sell-preview small { display: block; color: #c4c9d4; }
    `;
    document.head.appendChild(style);

    const english = () => /^en\b/i.test(document.documentElement.lang) &&
        !/出售|收购|购买/.test(document.querySelector(selector('orderBookTable'))?.textContent || '');
    const tr = (zh, en) => english() ? en : zh;
    const priceText = value => value.toLocaleString('en-US', { maximumFractionDigits: 0 });
    const validPrice = value => Number.isSafeInteger(value) && value > 0;
    const hasClass = (element, name) => element.matches(selector(name));

    // React is read-only. Prefilling uses the native DOM input/change/blur flow,
    // never setState, private trading handlers, or automatic submission.
    function marketState(element) {
        const key = Object.keys(element).find(key =>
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
        const value = Number(match[1]) * unit;
        return Number.isFinite(value) && value > 0 ? { value, exact: false, text: text.trim() } : null;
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
        return side ? { side, priceColumn, header } : null;
    }

    function actionButton(row, side) {
        const cell = row.cells[row.cells.length - 1];
        if (!cell) return null;
        const color = side === 'asks' ? 'buy' : 'sell';
        const native = cell.querySelector(`[class*="Button_${color}__"]`);
        if (native) return native;
        const label = side === 'asks' ? /^(购买|買入|購買|买入|buy)(?:\s|[↑↗]|$)/i : /^(出售|卖出|賣出|sell)(?:\s|[↑↗]|$)/i;
        // Buttons may be native divs, real buttons, or wrappers from market UI plugins.
        const clickable = [...cell.querySelectorAll('button, [role="button"], [class*="Button_button"], a')]
            .find(element => label.test(pageText(element)));
        if (clickable) return clickable;
        return [...cell.querySelectorAll('div')]
            .filter(element => label.test(pageText(element)))
            .sort((a, b) => a.querySelectorAll('*').length - b.querySelectorAll('*').length)[0] || null;
    }

    function boundsFor(panel, source) {
        const range = panel.querySelector(selector('tradableRange'));
        // The native range tooltip contains exact, unshortened prices.
        function parseRange(text) {
            const match = (text || '').match(/(?:^|[^\d.A-Za-z])([\d][\d,\s\u00a0\u202f]*)\s*[–—−~～-]\s*([\d][\d,\s\u00a0\u202f]*)\s*$/);
            if (!match) return null;
            const min = exactNumber(match[1]);
            const max = exactNumber(match[2]);
            return min !== null && max !== null && min <= max ? { min, max } : null;
        }
        for (const text of [range?.getAttribute('title'), pageText(range)]) {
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
            if (validPrice(min) && validPrice(max) && min <= max) return { min, max };
        }
        return null;
    }

    function clearMark(button) {
        delete button.dataset.mwiMarketTier;
        const saved = originalTitles.get(button);
        if (saved && button.getAttribute('title') === saved.owned) {
            if (saved.original === null) button.removeAttribute('title');
            else button.setAttribute('title', saved.original);
        }
        originalTitles.delete(button);
        marked.delete(button);
    }

    function mark(button, kind, title, touched) {
        let saved = originalTitles.get(button);
        if (!saved) {
            saved = { original: button.getAttribute('title'), owned: '' };
            originalTitles.set(button, saved);
        } else if (button.getAttribute('title') !== saved.owned) {
            saved.original = button.getAttribute('title');
        }
        const tooltip = saved.original ? `${saved.original}\n${title}` : title;
        if (button.dataset.mwiMarketTier !== kind) button.dataset.mwiMarketTier = kind;
        if (button.getAttribute('title') !== tooltip) button.setAttribute('title', tooltip);
        saved.owned = tooltip;
        marked.add(button);
        touched.add(button);
    }

    function badge(cell, label, kind, touchedBadges) {
        if (!label) return;
        if (!cell) return;
        let element = cell.querySelector(`.${PREFIX}-badge`);
        if (!element) {
            element = document.createElement('span');
            element.className = `${PREFIX}-badge`;
            cell.appendChild(element);
        }
        if (element.textContent !== label) element.textContent = label;
        if (element.dataset.kind !== kind) element.dataset.kind = kind;
        touchedBadges.add(element);
    }

    function readTable(table, info, source) {
        const { side, priceColumn, header } = info;
        const rows = [...table.rows].filter(row =>
            row !== header && !row.querySelector('th') && row.cells.length > priceColumn + 1 &&
            row.cells[priceColumn].colSpan === 1 &&
            !hasClass(row, 'hiddenListingsSeparator') &&
            !hasClass(row, 'outsideRangeSeparator') && !hasClass(row, 'hiddenListing'));
        const orders = source?.book.orderBooks?.[source.level]?.[side];
        // The native table renders one row per book entry, including own listings.
        // If a game update or another plugin changes that structure, don't bind by index.
        const useBook = Array.isArray(orders) && orders.length === rows.length;
        const quotes = rows.map((row, index) => {
            const dom = domPrice(row.cells[priceColumn]);
            const raw = useBook ? orders[index]?.price : null;
            return !dom?.exact && validPrice(raw) ? { value: raw, exact: true, text: priceText(raw) } : dom;
        });
        return { rows, quotes };
    }

    function updateTable(table, info, source, bounds, touched, touchedBadges) {
        const { side, priceColumn } = info;
        const { rows, quotes } = readTable(table, info, source);
        // Native books are sorted: the first sell row is the lowest ask, the first
        // buy row is the highest bid. A missing later quote never blocks this row.
        const complete = rows.length > 0 && quotes.every(quote => quote?.exact);
        const best = complete ? quotes.reduce((a, b) =>
            (side === 'asks' ? b.value < a.value : b.value > a.value) ? b : a) : quotes[0];
        let decorated = 0;
        rows.forEach((row, index) => {
            const button = actionButton(row, side);
            // Leave native Cancel buttons alone; there is no own-order classification.
            if (!button) return;
            const quote = quotes[index];
            const price = quote?.value;
            const outside = (bounds && quote?.exact && (price < bounds.min || price > bounds.max)) || hasClass(row, 'outsideRange');
            const isBest = complete ? price === best.value : index === 0 ||
                (quote?.exact && best?.exact && price === best.value);
            // Different shortened prices still establish rank; identical rounded
            // text does not prove a tie. Leave only those ambiguous rows uncolored.
            if (!outside && !isBest && (!quote || !best || price === best.value)) return;
            const kind = outside ? 'outside' : isBest ? 'best' : 'other';
            const atMin = bounds && quote?.exact && price === bounds.min;
            const atMax = bounds && quote?.exact && price === bounds.max;
            const limit = atMin && atMax ? tr('上下限', 'MIN/MAX') : atMin ? tr('下限', 'MIN') : atMax ? tr('上限', 'MAX') : '';
            const tier = side === 'asks' ? tr('最低卖价', 'Lowest ask') : tr('最高买价', 'Highest bid');
            const description = outside ? tr('区间外仍可挂单；受区间边界限制，按此价格成交可能需要等待', 'Outside-range listings are allowed; band limits may delay execution at this price') :
                isBest ? tr('市场最优档（同价均标绿；成交顺序仍按游戏队列）', 'Best market tier (all ties green; native queue order still applies)') :
                    tr('非市场最优档', 'Not the best market tier');
            const lines = [description, `${tr('本档价格', 'Price')}: ${quote?.exact ? priceText(price) : quote?.text || tr('未读取到价格文字', 'Price text unavailable')}`];
            if (best) lines.push(`${tier}: ${best.exact ? priceText(best.value) : best.text}`);
            if (!quote?.exact) lines.push(tr('按页面原生排序识别档位；缩写价格不用于确认并列或限价。', 'Tier follows native table order; abbreviated prices do not confirm ties or price limits.'));
            lines.push(bounds ? `${tr('可交易区间', 'Tradable range')}: ${priceText(bounds.min)} – ${priceText(bounds.max)}` :
                tr('交易上下限未能读取，不推测限价', 'Price limits unavailable; no inferred limits'));
            if (limit) lines.push(`${tr('已达到游戏价格', 'At game price limit')}: ${limit}`);
            mark(button, kind, lines.join('\n'), touched);
            const label = outside ? tr('越界', 'OUT') : limit || (isBest ? (side === 'asks' ? tr('卖一', 'ASK 1') : tr('买一', 'BID 1')) : '');
            badge(row.cells[priceColumn], label, outside ? 'outside' : limit ? 'limit' : 'best', touchedBadges);
            decorated++;
        });
        return decorated;
    }

    const NORMAL_PRICE_TIERS = [
        [1200, 4], [1500, 5], [1800, 6], [2400, 8], [3000, 10],
        [3600, 12], [4800, 16], [6000, 20], [7500, 25], [9000, 30], [12000, 40]
    ];

    // Half-open ranges: [2,400) -> 1; [400,800) -> 2; [800,1200) -> 4.
    // From 1200 onward the pattern repeats every 10x in both price and gap.
    function normalBinGap(price) {
        if (price < 400) return 1;
        if (price < 800) return 2;
        let scale = 1;
        while (price >= 12000 * scale) scale *= 10;
        return NORMAL_PRICE_TIERS.find(([ceiling]) => price < ceiling * scale)[1] * scale;
    }

    function binGap(price, level) {
        if (!(level > 0)) return normalBinGap(price);
        // Enhanced items have their own low-price tiers, then 5x the normal gap.
        if (price < 100) return 1;
        if (price < 200) return 2;
        if (price < 400) return 5;
        return normalBinGap(price) * 5;
    }

    function binPrice(price, level, up = false) {
        const value = Math.max(2, Math.min(1e12, Math.floor(price)));
        const gap = binGap(value, level);
        return (up ? Math.ceil(value / gap) : Math.floor(value / gap)) * gap;
    }

    function selectedLevel(panel, source) {
        if (source) return source.level;
        const item = panel.querySelector(selector('currentItem'));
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

    function saleContext(panel, tables, source, bounds) {
        function topQuote(side) {
            const entry = tables.find(entry => entry.info.side === side);
            if (!entry) return null;
            const { quotes } = readTable(entry.table, entry.info, source);
            if (quotes.length && quotes.every(quote => quote?.exact)) {
                return quotes.reduce((a, b) => (side === 'asks' ? b.value < a.value : b.value > a.value) ? b : a);
            }
            // Reading the native first quote does not require a 1:1 DOM row
            // count (other plugins can add rows or separators).
            const raw = source?.book.orderBooks?.[source.level]?.[side]?.[0]?.price;
            if (validPrice(raw)) return { value: raw, exact: true, text: priceText(raw) };
            return quotes[0] || null;
        }
        const level = selectedLevel(panel, source);
        const ask = topQuote('asks');
        const bid = topQuote('bids');
        const item = panel.querySelector(selector('currentItem'));
        const icon = item?.querySelector('use, img');
        const identity = source?.book.itemHrid || icon?.getAttribute('href') || icon?.getAttribute('xlink:href') ||
            icon?.getAttribute('src') || item?.getAttribute('title') || pageText(item);
        const key = identity ? `${identity}:${level}` : null;
        let price = null;
        let previous = null;
        let reason = '';
        if (!ask) reason = tr('未读取到卖一数值', 'Lowest ask number could not be read');
        else if (!ask.exact) reason = tr('卖一为显示缩写，尚未读取精确数值', 'Lowest ask is abbreviated; exact value unavailable');
        else if (level === null && ask.value >= 100) reason = tr('未识别强化等级，暂不推测档距', 'Enhancement level unavailable; tick size is unknown');
        else {
            // Use the lower side of a tier boundary: 400 -> 399, 800 -> 798,
            // 1200 -> 1196, 1500 -> 1495, 1800 -> 1794, 2400 -> 2392.
            previous = binPrice(ask.value - 1, level || 0);
            price = previous;
            if (bounds) {
                const min = binPrice(bounds.min, level || 0, true);
                const max = binPrice(bounds.max, level || 0);
                if (min <= max) price = Math.min(max, Math.max(min, previous));
                else { price = null; reason = tr('区间内没有可确认的价格档位', 'No confirmed price tier within this range'); }
            } else reason = tr('未读取到成交区间：已算出低一档参考价，暂不自动填价', 'Tradable range unavailable: previous tier shown as reference; automatic prefill paused');
        }
        return { panel, key, itemHrid: source?.book.itemHrid, level, ask, bid, bounds, price, previous, reason };
    }

    function priceRelation(price, bid, bounds) {
        if (!validPrice(price)) return { tone: 'limit', text: tr('未读取到当前填写价格', 'Current price not readable') };
        if (!bounds) return { tone: 'limit', text: tr('成交区间未读取，暂不判断成交方式', 'Tradable range unavailable; execution status not assessed') };
        if (bounds && (price < bounds.min || price > bounds.max)) return { tone: 'other', text:
            tr('区间外可挂单，但会受边界限制或等待区间移动', 'Outside-range listing; band limits or delayed execution apply') };
        if (bid?.exact && price <= bid.value && (!bounds || bid.value >= bounds.min && bid.value <= bounds.max)) {
            return { tone: 'other', text: price === bid.value ? tr('等于右一（买一），可能直接成交', 'Equals the highest bid; may execute immediately') :
                tr('低于右一（买一），可能直接成交', 'Below the highest bid; may execute immediately') };
        }
        if (bounds && price === bounds.min) return { tone: 'limit', text: tr('已到成交下限，不能再有效压低一档', 'At the tradable minimum; cannot undercut effectively') };
        if (bounds && price === bounds.max) return { tone: 'limit', text: tr('已到成交上限', 'At the tradable maximum') };
        if (!bid?.exact) return { tone: 'limit', text: tr('缺少精确右一价，无法确认是否会直接成交', 'Exact highest bid unavailable; execution status unknown') };
        if (bounds && (bid.value < bounds.min || bid.value > bounds.max)) return { tone: 'limit', text:
            tr('右一在成交区间外，不能仅按报价判断即时成交', 'Highest bid is outside the tradable range; execution is uncertain') };
        return { tone: 'best', text: tr('高于右一（买一），按卖单排队', 'Above the highest bid; queues as an ask') };
    }

    function saleModal() {
        return [...document.querySelectorAll(selector('modalContent'))].find(modal =>
            modal.getClientRects().length && /出售|卖出|賣出|sell/i.test(modal.querySelector(selector('header'))?.textContent || '') &&
            !/立即|sell\s*now/i.test(modal.querySelector(selector('header'))?.textContent || '')) || null;
    }

    function modalPrice(modal) {
        const controls = modal.querySelector(selector('priceInputs'));
        const input = controls?.querySelector('input');
        const typed = input && quoteFromText(input.value);
        if (typed) return typed;
        const displayed = domPrice(controls?.querySelector(selector('priceDisplay')) || controls?.querySelector(selector('input')));
        if (displayed) return displayed;
        const source = marketState(modal);
        if (source?.state.isSell === true) {
            const value = source.state.isPriceEditing ? source.state.priceInputDraft : source.state.priceInput;
            return typeof value === 'number' ? (validPrice(value) ? { value, exact: true, text: priceText(value) } : null) : quoteFromText(value);
        }
        return null;
    }

    function modalContext(context, modal) {
        const source = marketState(modal);
        const level = parseLevel(source?.state.enhancementLevelInput);
        if (!source || level === null || level === context.level) return context;
        const quote = side => {
            const value = source.book.orderBooks?.[level]?.[side]?.[0]?.price;
            return validPrice(value) ? { value, exact: true, text: priceText(value) } : null;
        };
        const min = source.book.priceBandMins?.[level];
        const max = source.book.priceBandMaxs?.[level];
        return { ...context, level, key: `${source.book.itemHrid}:${level}`, ask: quote('asks'), bid: quote('bids'),
            bounds: validPrice(min) && validPrice(max) && min <= max ? { min, max } : null,
            price: null, previous: null, reason: '' };
    }

    function preview(host, placement, context, quote, modal, touchedPreviews) {
        const location = modal ? 'modal' : 'market';
        let element = host.querySelector(`.${PREFIX}-sell-preview[data-location="${location}"]`);
        if (!element) {
            element = document.createElement('div');
            element.className = `${PREFIX}-sell-preview`;
            element.dataset.location = location;
            const main = document.createElement('div');
            main.append(document.createElement('strong'));
            element.append(main, document.createElement('small'));
            placement.before(element);
        }
        const price = quote?.exact ? quote.value : null;
        const relation = !modal && !quote ? { tone: 'limit', text: context.reason || tr('未读取到卖一数值', 'Lowest ask number not readable') } :
            priceRelation(price, context.bid, context.bounds);
        const label = quote ? (quote.exact ? priceText(quote.value) : quote.text) : '—';
        const ask = context.ask ? (context.ask.exact ? priceText(context.ask.value) : context.ask.text) : '—';
        const bid = context.bid ? (context.bid.exact ? priceText(context.bid.value) : context.bid.text) : '—';
        const heading = modal ? `${tr('当前卖价', 'Current sell price')} ${label} · ${relation.text}` : quote ?
            `${tr('卖一', 'Lowest ask')} ${ask} → ${tr('建议卖价', 'Suggested sell price')} ${label} · ${relation.text}` :
            `${tr('卖一', 'Lowest ask')} ${ask} · ${relation.text}`;
        const notice = saleNotices.get(context.panel);
        const detail = [
            `${tr('右一 / 买一', 'Highest bid')} ${bid}`,
            context.bounds ? `${tr('成交区间', 'Tradable range')} ${priceText(context.bounds.min)}–${priceText(context.bounds.max)}` : '',
            !modal && context.previous !== null ?
                `${context.level > 0 ? tr('强化 +', 'Enhanced +') + context.level : tr('普通档距', 'Normal tiers')} · ${tr('低一档原价', 'Previous tier before limits')} ${priceText(context.previous)}${context.previous < context.ask.value ? `（${tr('档差', 'Gap')} ${priceText(context.ask.value - context.previous)}）` : ''}` : '',
            !modal && context.price !== null && context.ask?.exact && context.price < context.ask.value ?
                `${tr('比卖一低', 'Below lowest ask by')} ${priceText(context.ask.value - context.price)}` : '',
            !modal && context.previous !== null && context.price !== context.previous ? tr('建议价已停在成交区间边界', 'Suggestion stops at the tradable boundary') : '',
            !modal ? context.reason : '',
            notice?.key === context.key ? notice.text : '',
            modal ? tr('可手动改价，确认出售仍由你操作', 'Edit freely; submit the listing yourself') :
                context.price !== null && context.bounds ? tr('点击“新出售挂牌”后仅预填一次', 'Prefills once when you open New Sell Listing') : ''
        ].filter(Boolean).join(' · ');
        if (element.dataset.tone !== relation.tone) element.dataset.tone = relation.tone;
        if (element.querySelector('strong').textContent !== heading) element.querySelector('strong').textContent = heading;
        if (element.querySelector('small').textContent !== detail) element.querySelector('small').textContent = detail;
        touchedPreviews.add(element);
        return relation;
    }

    function newSellButton(panel) {
        const container = panel.querySelector(selector('newListingButtonsContainer'));
        return container && [...container.querySelectorAll('button, [role="button"], [class*="Button_button"]')]
            .find(button => /新出售|新卖出|新增出售|new\s*sell\s*listing/i.test(pageText(button)));
    }

    function finishSale(text) {
        if (!pendingSale) return;
        saleNotices.set(pendingSale.context.panel, { key: pendingSale.context.key, text });
        pendingSale = null;
        schedule();
    }

    function advanceSale() {
        if (!pendingSale) return;
        const { context } = pendingSale;
        if (!context.panel.isConnected) { pendingSale = null; return; }
        if (Date.now() > pendingSale.expires) {
            finishSale(tr('未能确认原生调价控件，保留当前价格，请手动确认', 'Native price controls not confirmed; check the price manually'));
            return;
        }
        const modal = saleModal();
        if (!modal) return;
        const source = marketState(modal);
        if (source && (source.state.isSell !== true || source.state.isPostNewListing !== true || source.state.isInstantOrder === true ||
            context.level !== null && Number(source.state.enhancementLevelInput) !== context.level ||
            context.itemHrid && source.book.itemHrid !== context.itemHrid)) {
            finishSale(tr('物品或挂牌类型已变化，未继续自动调价', 'Item or listing type changed; automatic adjustment stopped'));
            return;
        }
        const controls = modal.querySelector(selector('priceInputs'));
        if (!controls) return;
        const buttons = [...controls.querySelectorAll('button, [role="button"], [class*="Button_button"]')];
        if (pendingSale.stage === 'open') {
            const best = modal.querySelector(selector('bestPrice'));
            if (!best || exactNumber(pageText(best)) !== context.ask.value) {
                finishSale(tr('卖一价已变或无法确认，请按最新盘口手动调整', 'Lowest ask changed or cannot be confirmed; review current prices'));
                return;
            }
            pendingSale.stage = 'step';
            best.click(); // Native UI only: sets the price, never posts an order.
        } else if (pendingSale.stage === 'step') {
            if (modalPrice(modal)?.value !== context.ask.value) return;
            let button;
            if (context.price === context.ask.value) {
                pendingSale.stage = 'verify';
                return;
            } else if (context.price !== context.previous) {
                const minimum = context.price > context.previous;
                button = buttons.find(button => (minimum ? /最低|最小|下限|^min/i : /最高|最大|上限|^max/i).test(pageText(button)));
            } else button = buttons.find(button => /^[-−–]$/.test(pageText(button)));
            if (!button) {
                finishSale(tr('未找到减一档/边界按钮，已保留卖一价，请手动调整', 'Tick/boundary control unavailable; lowest ask retained, please adjust manually'));
                return;
            }
            pendingSale.stage = 'verify';
            button.click();
        } else {
            const applied = modalPrice(modal);
            if (!applied?.exact) return;
            finishSale(applied.value === context.price ?
                `${tr('已默认填入', 'Prefilled')} ${priceText(applied.value)}` :
                `${tr('游戏采用价格', 'Game applied price')} ${priceText(applied.value)}${tr('，请手动确认', '; please review')}`);
        }
    }

    function update() {
        const touched = new Set();
        const touchedBadges = new Set();
        const touchedLegends = new Set();
        const touchedPreviews = new Set();
        document.querySelectorAll(selector('marketListings')).forEach(panel => {
            const tables = [...panel.querySelectorAll('table')].map(table => ({ table, info: tableInfo(table) }))
                .filter(entry => entry.info);
            if (!tables.length) return;
            const source = marketState(tables[0].table);
            const bounds = boundsFor(panel, source);
            let decorated = 0;
            tables.forEach(({ table, info }) => {
                decorated += updateTable(table, info, source, bounds, touched, touchedBadges);
            });
            const container = panel.querySelector(selector('orderBooksContainer')) || tables[0].table.parentElement;
            if (!container) return;
            const context = saleContext(panel, tables, source, bounds);
            const button = newSellButton(panel);
            if (button) {
                const quote = context.price === null ? null : { value: context.price, exact: true };
                const relation = preview(panel, container, context, quote, false, touchedPreviews);
                mark(button, relation.tone, context.price === null ? context.reason :
                    `${tr('默认建议卖价', 'Default suggested sell price')}: ${priceText(context.price)}\n${relation.text}`, touched);
            }
            const modal = activeSalePanel === panel ? saleModal() : null;
            if (modal) {
                const controls = modal.querySelector(selector('priceInputs'));
                if (controls) {
                    const relation = preview(modal, controls, modalContext(context, modal), modalPrice(modal), true, touchedPreviews);
                    const input = controls.querySelector('input') || controls.querySelector(selector('priceDisplay'));
                    if (input) mark(input, relation.tone, relation.text, touched);
                }
            }
            let legend = panel.querySelector(`.${PREFIX}-legend`);
            if (!legend) {
                legend = document.createElement('div');
                legend.className = `${PREFIX}-legend`;
                container.before(legend);
            }
            const text = decorated ?
                `<span data-tone="best">${tr('绿框：最低卖价 / 最高买价（含并列）', 'Green: lowest ask / highest bid (including ties)')}</span> · ` +
                `<span data-tone="other">${tr('红框：其他档；虚线：越界', 'Red: other tiers; dashed: outside range')}</span> · ` +
                `<span data-tone="limit">${tr('金标：游戏价格上下限', 'Gold badge: game price limits')}</span>` :
                tr('未找到可标记的购买/出售按钮；取消按钮不着色。', 'No Buy/Sell actions to mark; Cancel buttons are unchanged.');
            if (legend.innerHTML !== text) legend.innerHTML = text;
            touchedLegends.add(legend);
        });
        for (const button of marked) if (!touched.has(button)) clearMark(button);
        document.querySelectorAll(`.${PREFIX}-badge`).forEach(element => {
            if (!touchedBadges.has(element)) element.remove();
        });
        document.querySelectorAll(`.${PREFIX}-legend`).forEach(element => {
            if (!touchedLegends.has(element)) element.remove();
        });
        document.querySelectorAll(`.${PREFIX}-sell-preview`).forEach(element => {
            if (!touchedPreviews.has(element)) element.remove();
        });
        advanceSale();
    }

    function refresh() {
        timer = null;
        // Mutations here belong to this plugin and must not trigger another pass.
        observer.disconnect();
        try {
            update();
        } catch (error) {
            for (const button of marked) clearMark(button);
            pendingSale = null;
            document.querySelectorAll(`.${PREFIX}-badge, .${PREFIX}-legend, .${PREFIX}-sell-preview`).forEach(element => element.remove());
            console.warn('[MWI Market Tier] Unable to read the market layout:', error);
        } finally {
            observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true,
                attributeFilter: ['class', 'title', 'value'] });
            if (pendingSale) schedule();
        }
    }

    function schedule() {
        if (timer === null) timer = window.setTimeout(refresh, 100);
    }

    // Only the explicit New Sell Listing action arms a single default-price pass.
    document.addEventListener('click', event => {
        if (!event.isTrusted || !(event.target instanceof Element)) return;
        const panel = event.target.closest(selector('marketListings'));
        if (!panel) return;
        const button = newSellButton(panel);
        if (!button?.contains(event.target) || button.disabled || button.getAttribute('aria-disabled') === 'true' ||
            button.matches('[class*="Button_disabled"]')) return;
        activeSalePanel = panel;
        pendingSale = null;
        const tables = [...panel.querySelectorAll('table')].map(table => ({ table, info: tableInfo(table) })).filter(entry => entry.info);
        if (!tables.length) return;
        const source = marketState(tables[0].table);
        const context = saleContext(panel, tables, source, boundsFor(panel, source));
        saleNotices.delete(panel);
        if (context.key && context.price !== null && context.bounds) {
            pendingSale = { context, stage: 'open', expires: Date.now() + 2500 };
        }
        schedule();
    }, true);

    for (const type of ['pointerdown', 'keydown', 'input']) {
        document.addEventListener(type, event => {
            if (event.isTrusted && pendingSale) finishSale(tr('已保留手动操作，不再自动改价', 'Manual input retained; automatic adjustment stopped'));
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
})();
