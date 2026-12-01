// ==UserScript==
// @name         MWI 市场最优档与限价提示
// @name:en      MWI Market Tier & Price Limit Highlighter
// @namespace    local.codex.mwi.market-tier-highlighter
// @version      20261201.0.10.10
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
    const QUANTITY_COLOR_PROPERTY = '--mwi-market-tier-quantity-color';
    if (document.getElementById(`${PREFIX}-style`)) return;
    const selector = name => `[class*="MarketplacePanel_${name}__"]`;
    const marked = new Set();
    const originalTitles = new WeakMap();
    let timer = null;
    let observer;
    let pendingSale = null;
    let activeSalePanel = null;
    const MODAL_HINT_DELAY_MS = 300;
    let modalHint = null;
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
        .${PREFIX}-sell-preview[data-location="modal"] { margin: 6px 0; padding: 5px 8px; line-height: 1.5; }
        .${PREFIX}-sell-preview[data-location="modal"] strong { font-size: 13px; }
        [data-mwi-market-tier^="quantity"] {
            color: var(${QUANTITY_COLOR_PROPERTY}) !important; font-weight: 600;
        }
        [data-mwi-market-tier="quantity-best"] { font-weight: 700; }
        [data-mwi-market-tier^="quantity"] :is(span, b, strong) { color: inherit !important; }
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
        if (button.dataset.mwiMarketTier !== kind) button.dataset.mwiMarketTier = kind;
        if (button.getAttribute('title') !== tooltip) button.setAttribute('title', tooltip);
        saved.owned = tooltip;
        marked.add(button);
        touched.add(button);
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
        const level = source?.level ?? selectedLevel(table.closest(selector('marketListings')), null);
        const quotes = rows.map((row, index) => {
            const dom = domPrice(row.cells[priceColumn]);
            const raw = useBook ? orders[index]?.price : null;
            return !dom?.exact && validPrice(raw) ? { value: raw, exact: true, text: priceText(raw) } : resolveQuote(dom, level);
        });
        return { rows, quotes };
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
            groups.get(key).outside ||= !!(bounds && quote.exact && (quote.value < bounds.min || quote.value > bounds.max)) || hasClass(rows[index], 'outsideRange');
        });
        // Buy and sell books each start with their best price. All equal-price
        // rows share one group color, independent of quantity or account ownership.
        const ranked = [...groups.entries()].sort((a, b) => side === 'asks' ?
            a[1].quote.value - b[1].quote.value : b[1].quote.value - a[1].quote.value);
        const bestKnown = quotes.every(quote => quote?.exact) || groupKey(quotes[0]) === ranked[0]?.[0];
        const palette = ['#86efac', '#93c5fd', '#fcd34d', '#c4b5fd', '#fda4af', '#67e8f9', '#fdba74', '#f9a8d4'];
        ranked.forEach(([, group], index) => {
            group.rank = index;
            group.best = index === 0 && bestKnown && !group.outside;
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
                tr('交易上下限未能读取，不推测限价', 'Price limits unavailable; no inferred limits'));
            mark(quantity, isBest ? 'quantity-best' : 'quantity', lines.join('\n'), touched, group.color);
        });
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
        else if (!ask.exact) reason = tr('卖一缩写无法唯一还原到合法档位', 'Lowest ask abbreviation does not identify one legal price tier');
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

    function priceRelation(price, ask, bid, bounds) {
        if (!validPrice(price)) return { tone: 'limit', brief: tr('价格未读取', 'Price unavailable'), text: tr('未读取到当前填写价格', 'Current price not readable') };
        if (!bounds) return { tone: 'limit', brief: tr('区间未读取', 'Range unavailable'), text: tr('成交区间未读取，暂不判断成交方式', 'Tradable range unavailable; execution status not assessed') };
        if (bounds && (price < bounds.min || price > bounds.max)) return { tone: 'other', brief: tr('成交区间外', 'Outside range'), text:
            tr('区间外可挂单，但会受边界限制或等待区间移动', 'Outside-range listing; band limits or delayed execution apply') };
        if (bid?.exact && price <= bid.value && (!bounds || bid.value >= bounds.min && bid.value <= bounds.max)) {
            return { tone: 'other', brief: tr('可能直接成交', 'May execute immediately'), text: price === bid.value ? tr('等于右一（买一），可能直接成交', 'Equals the highest bid; may execute immediately') :
                tr('低于右一（买一），可能直接成交', 'Below the highest bid; may execute immediately') };
        }
        if (!bid?.exact) return { tone: 'limit', brief: tr('买一未确认', 'Bid unavailable'), text: tr('缺少精确右一价，无法确认是否会直接成交', 'Exact highest bid unavailable; execution status unknown') };
        if (bounds && (bid.value < bounds.min || bid.value > bounds.max)) return { tone: 'limit', brief: tr('买一在区间外', 'Bid outside range'), text:
            tr('右一在成交区间外，不能仅按报价判断即时成交', 'Highest bid is outside the tradable range; execution is uncertain') };
        if (!ask?.exact) return { tone: 'limit', brief: tr('卖一未确认', 'Ask unavailable'), text: tr('缺少精确左一价，无法确认卖价是否更优', 'Exact lowest ask unavailable; sell-price competitiveness unknown') };
        if (price < ask.value) return { tone: 'best', brief: tr('优于卖一', 'Better than lowest ask'), text:
            tr('低于左一（卖一），高于右一（买一）', 'Below the lowest ask and above the highest bid') };
        if (price === ask.value) return { tone: 'limit', brief: tr('同价排队', 'Same-price queue'), text:
            tr('等于左一（卖一），高于右一（买一），同价排队', 'Equals the lowest ask and exceeds the highest bid; queues at the same price') };
        return { tone: 'limit', brief: tr('高于卖一', 'Above lowest ask'), text: tr('高于左一（卖一），卖价不占优', 'Above the lowest ask; less competitive sell price') };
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
        // A literal typed value is an explicit amount, not a truncated label.
        if (typed && validPrice(typed.value)) return { ...typed, exact: true };
        const source = marketState(modal);
        const displayed = domPrice(controls?.querySelector(selector('priceDisplay')) || controls?.querySelector(selector('input')));
        if (displayed) return resolveQuote(displayed, parseLevel(source?.state.enhancementLevelInput) ??
            selectedLevel(modal.closest(selector('marketListings')), null));
        if (source?.state.isSell === true) {
            const value = source.state.isPriceEditing ? source.state.priceInputDraft : source.state.priceInput;
            return typeof value === 'number' ? (validPrice(value) ? { value, exact: true, text: priceText(value) } : null) : quoteFromText(value);
        }
        return null;
    }

    function modalContext(context, modal) {
        const source = marketState(modal);
        const level = parseLevel(source?.state.enhancementLevelInput);
        const fullAsk = exactNumber(pageText(modal.querySelector(selector('bestPrice'))));
        if (!source || level === null || level === context.level) return fullAsk === null ? context :
            { ...context, ask: { value: fullAsk, exact: true, text: priceText(fullAsk) } };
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

    function syncModalHint(modal) {
        if (modalHint?.modal === modal) return;
        if (modalHint?.timer !== null && modalHint?.timer !== undefined) window.clearTimeout(modalHint.timer);
        modalHint = null;
        if (!modal) return;
        const state = { modal, ready: false, timer: null };
        modalHint = state;
        state.timer = window.setTimeout(() => {
            state.timer = null;
            if (modalHint !== state || !modal.isConnected) return;
            state.ready = true;
            schedule();
        }, MODAL_HINT_DELAY_MS);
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
            element.append(main);
            if (!modal) element.append(document.createElement('small'));
            placement.before(element);
        }
        const price = quote?.exact ? quote.value : null;
        const relation = !modal && !quote ? { tone: 'limit', text: context.reason || tr('未读取到卖一数值', 'Lowest ask number not readable') } :
            priceRelation(price, context.ask, context.bid, context.bounds);
        const label = quote ? (quote.exact ? priceText(quote.value) : quote.text) : '—';
        const ask = context.ask ? (context.ask.exact ? priceText(context.ask.value) : context.ask.text) : '—';
        const bid = context.bid ? (context.bid.exact ? priceText(context.bid.value) : context.bid.text) : '—';
        const heading = modal ? `${tr('卖价', 'Sell price')} ${label} · ${relation.brief || relation.text}` : quote ?
            `${tr('卖一', 'Lowest ask')} ${ask} → ${tr('建议卖价', 'Suggested sell price')} ${label} · ${relation.text}` :
            `${tr('卖一', 'Lowest ask')} ${ask} · ${relation.text}`;
        const notice = saleNotices.get(context.panel);
        const detail = [
            `${tr('右一 / 买一', 'Highest bid')} ${bid}`,
            !modal && context.ask?.recovered ? `${tr('页面卖价', 'Displayed ask')} ${context.ask.text} = ${priceText(context.ask.value)}` : '',
            context.bounds ? `${tr('成交区间', 'Tradable range')} ${priceText(context.bounds.min)}–${priceText(context.bounds.max)}` : '',
            !modal && context.previous !== null ?
                `${context.level > 0 ? tr('强化 +', 'Enhanced +') + context.level : tr('普通档距', 'Normal tiers')} · ${tr('低一档原价', 'Previous tier before limits')} ${priceText(context.previous)}${context.previous < context.ask.value ? `（${tr('档差', 'Gap')} ${priceText(context.ask.value - context.previous)}）` : ''}` : '',
            !modal && context.price !== null && context.ask?.exact && context.price < context.ask.value ?
                `${tr('比卖一低', 'Below lowest ask by')} ${priceText(context.ask.value - context.price)}` : '',
            !modal && context.previous !== null && context.price !== context.previous ? tr('建议价已停在成交区间边界', 'Suggestion stops at the tradable boundary') : '',
            !modal ? context.reason : '',
            notice?.key === context.key && (!modal || notice.price == null || notice.price === price) ? notice.text : '',
            modal ? tr('可手动改价，确认出售仍由你操作', 'Edit freely; submit the listing yourself') :
                context.price !== null && context.bounds ? tr('点击“新出售挂牌”后仅预填一次', 'Prefills once when you open New Sell Listing') : ''
        ].filter(Boolean).join(' · ');
        if (element.dataset.tone !== relation.tone) element.dataset.tone = relation.tone;
        if (element.querySelector('strong').textContent !== heading) element.querySelector('strong').textContent = heading;
        if (modal) {
            const tooltip = `${relation.text}\n${detail}`;
            if (element.title !== tooltip) element.title = tooltip;
        } else if (element.querySelector('small').textContent !== detail) element.querySelector('small').textContent = detail;
        touchedPreviews.add(element);
        return relation;
    }

    function newSellButton(panel) {
        const container = panel.querySelector(selector('newListingButtonsContainer'));
        return container && [...container.querySelectorAll('button, [role="button"], [class*="Button_button"]')]
            .find(button => /新出售|新卖出|新增出售|new\s*sell\s*listing/i.test(pageText(button)));
    }

    function finishSale(text, price = null) {
        if (!pendingSale) return;
        saleNotices.set(pendingSale.context.panel, { key: pendingSale.context.key, text, price });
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
                `${tr('游戏采用价格', 'Game applied price')} ${priceText(applied.value)}${tr('，请手动确认', '; please review')}`, applied.value);
        }
    }

    function update() {
        const touched = new Set();
        const touchedPreviews = new Set();
        const visibleModal = activeSalePanel?.isConnected ? saleModal() : null;
        syncModalHint(visibleModal);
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
            const context = saleContext(panel, tables, source, bounds);
            const button = newSellButton(panel);
            if (button) {
                const quote = context.price === null ? null : { value: context.price, exact: true };
                const relation = preview(panel, container, context, quote, false, touchedPreviews);
                mark(button, relation.tone, context.price === null ? context.reason :
                    `${tr('默认建议卖价', 'Default suggested sell price')}: ${priceText(context.price)}\n${relation.text}`, touched);
            }
            const modal = activeSalePanel === panel ? visibleModal : null;
            if (modal && modalHint?.ready && pendingSale?.context.panel !== panel) {
                const controls = modal.querySelector(selector('priceInputs'));
                if (controls) {
                    const relation = preview(modal, controls, modalContext(context, modal), modalPrice(modal), true, touchedPreviews);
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
            syncModalHint(null);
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
        syncModalHint(null);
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
