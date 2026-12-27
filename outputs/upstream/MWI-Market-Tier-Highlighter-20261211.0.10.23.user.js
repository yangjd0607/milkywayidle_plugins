// ==UserScript==
// @name         MWI 市场最优档与限价提示
// @name:en      MWI Market Tier & Price Limit Highlighter
// @namespace    local.codex.mwi.market-tier-highlighter
// @version      20261211.0.10.23
// @description  只读显示买卖建议价、成交风险和数量价格分组配色，不自动填价或交易。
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
        [data-mwi-market-tier="best"] {
            outline: 2px solid #4ade80 !important;
            outline-offset: 2px !important;
            box-shadow: 0 0 0 1px #10251b !important;
        }
        [data-mwi-market-tier="other"] {
            outline: 2px solid #fb7185 !important;
            outline-offset: 2px !important;
            box-shadow: 0 0 0 1px #35151d !important;
        }
        [data-mwi-market-tier="outside"] {
            outline: 2px solid #ef4444 !important; outline-offset: 2px !important;
            box-shadow: 0 0 0 1px #451317 !important;
        }
        [data-mwi-market-tier="uncompetitive"] {
            outline: 2px solid #ffb020 !important; outline-offset: 2px !important;
        }
        [data-mwi-market-tier="limit"] {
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
        [data-mwi-market-tier^="quantity"] {
            color: var(${QUANTITY_COLOR_PROPERTY}) !important; font-weight: 600;
        }
        [data-mwi-market-tier="quantity-best"] { font-weight: 700; }
        [data-mwi-market-tier^="quantity"] :is(span, b, strong) { color: inherit !important; }
        @container ${PREFIX}-bar (max-width: 640px) { ${compactBarStyle} }
        @media (max-width: 640px) { ${compactBarStyle} }
    `;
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
            return min !== null && max !== null && min <= max ? { min, max } : null;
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
            groups.get(key).outside ||= !!(bounds && quote.exact && (quote.value < bounds.min || quote.value > bounds.max)) || hasClass(rows[index], 'outsideRange');
        });
        // Buy and sell books each start with their best price. All equal-price
        // rows share one group color, independent of quantity or account ownership.
        const ranked = [...groups.entries()].sort((a, b) => side === 'asks' ?
            a[1].quote.value - b[1].quote.value : b[1].quote.value - a[1].quote.value);
        const bestKnown = quotes.every(quote => quote?.exact) || groupKey(quotes[0]) === ranked[0]?.[0];
        const palette = QUANTITY_GROUP_COLORS;
        ranked.forEach(([, group], index) => {
            group.rank = index;
            group.best = index === 0 && bestKnown && !!bounds && group.quote.exact && !group.outside;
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
            // Sell: previous legal tick below ask. Buy: next legal tick above bid.
            stepPrice = binPrice(base.value + (isSell ? -1 : 1), level || 0, !isSell);
            price = stepPrice;
            if (bounds) {
                const min = binPrice(bounds.min, level || 0, true);
                const max = binPrice(bounds.max, level || 0);
                if (min <= max) price = Math.min(max, Math.max(min, stepPrice));
                else { price = null; reason = tr('区间内没有可确认的价格档位', 'No confirmed price tier within this range'); }
            } else reason = tr('未读取到成交区间：以下仅为档位参考价', 'Tradable range unavailable: tier shown as reference');
        }
        return { ...context, price, stepPrice, reason };
    }

    function priceRelation(price, context, isSell = true) {
        const { ask, bid, askEmpty, bidEmpty, bounds } = context;
        if (!validPrice(price)) return { tone: 'limit', brief: tr('价格未读取', 'Price unavailable'), text: tr('未读取到当前填写价格', 'Current price not readable') };
        if (!bounds) return { tone: 'limit', brief: tr('区间未读取', 'Range unavailable'), text: tr('成交区间未读取，暂不判断成交方式', 'Tradable range unavailable; execution status not assessed') };
        if (price < bounds.min || price > bounds.max) return { tone: 'outside', brief: tr('成交区间外', 'Outside range'), text:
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
                if (opposite.value < bounds.min || opposite.value > bounds.max) return {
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
            bounds: validPrice(min) && validPrice(max) && min <= max ? { min, max } : null,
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
            context.bounds ? `${tr('成交区间', 'Tradable range')} ${priceText(context.bounds.min)}–${priceText(context.bounds.max)}` : '',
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

    function update() {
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
            console.warn('[MWI Market Tier] Unable to read the market layout:', error);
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
})();
