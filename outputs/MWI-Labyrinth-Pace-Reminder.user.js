// ==UserScript==
// @name         MWI 迷宫时间进度提醒
// @name:en      MWI Labyrinth Pace Reminder
// @namespace    local.codex.mwi.labyrinth-pace-reminder
// @version      20261211.0.10.2
// @description  按两分钟总时长比较迷宫实际进度与时间进度，以红黄绿提示落后、持平或领先，不使用胜率。
// @match        https://www.milkywayidle.com/*
// @match        https://test.milkywayidle.com/*
// @match        https://www.milkywayidlecn.com/*
// @match        https://test.milkywayidlecn.com/*
// @run-at       document-idle
// @grant        none
// @noframes
// @updateURL    https://raw.githubusercontent.com/yangjd0607/milkywayidle_plugins/master/outputs/MWI-Labyrinth-Pace-Reminder.user.js
// @downloadURL  https://raw.githubusercontent.com/yangjd0607/milkywayidle_plugins/master/outputs/MWI-Labyrinth-Pace-Reminder.user.js
// @license      MIT
// ==/UserScript==

(() => {
    'use strict';

    const PREFIX = 'mwi-labyrinth-pace';
    const STATE_ATTRIBUTE = `data-${PREFIX}`;
    const TOTAL_SECONDS = 120;
    const START_GRACE_SECONDS = 10;
    // The native percentage and countdown are rounded independently.
    const EVEN_TOLERANCE_SECONDS = 2;
    const selector = (component, name) => `[class*="${component}_${name}__"]`;
    const CURRENT_ACTION = selector('Header', 'currentAction');
    const BAR = selector('ProgressBar', 'progressBar');
    const FILL = selector('ProgressBar', 'innerBar');
    const TEXT = selector('ProgressBar', 'text');
    const marked = new Map();
    let pendingFrame = null;

    if (document.getElementById(`${PREFIX}-style`)) return;
    const style = document.createElement('style');
    style.id = `${PREFIX}-style`;
    style.textContent = `
        [${STATE_ATTRIBUTE}="ahead"] { --${PREFIX}-color: #22c55e; }
        [${STATE_ATTRIBUTE}="even"] { --${PREFIX}-color: #facc15; }
        [${STATE_ATTRIBUTE}="behind"] { --${PREFIX}-color: #ef4444; }
        [${STATE_ATTRIBUTE}] {
            outline: 2px solid var(--${PREFIX}-color) !important;
            outline-offset: 1px;
        }
        [${STATE_ATTRIBUTE}] ${FILL} {
            background: var(--${PREFIX}-color) !important;
        }
    `;
    document.head.appendChild(style);

    function parseRemainingSeconds(text) {
        const value = text.replace(/\u00a0|\u202f/g, ' ').trim();
        const clock = /^(\d{1,2}):(\d{2})$/.exec(value);
        if (clock) return Number(clock[2]) < 60 ? Number(clock[1]) * 60 + Number(clock[2]) : null;
        const units = /^(?:(\d+)\s*(?:m|min|分钟|分鐘|分)\s*)?(?:(\d+)\s*(?:s|sec|秒)\s*)?$/i.exec(value);
        if (!units || (units[1] === undefined && units[2] === undefined)) return null;
        return Number(units[1] || 0) * 60 + Number(units[2] || 0);
    }

    function readPace(bar) {
        // Only read the native progress-bar text, never the action title / success rate.
        const text = bar.querySelector(TEXT)?.textContent || '';
        const match = /^\s*(\d+(?:[.,]\d+)?)\s*%\s*[-–—]\s*(.*?)\s*$/.exec(text);
        if (!match) return null; // Traveling, paused without a timer, or missing data.
        const remaining = parseRemainingSeconds(match[2]);
        const displayedPercent = Number(match[1].replace(',', '.'));
        if (remaining === null || remaining < 0 || remaining > TOTAL_SECONDS ||
            displayedPercent < 0 || displayedPercent > 100) return null;

        // Native static width is currentProgress * 100, retaining more precision
        // than the rounded label. Use it only when it agrees with that label.
        const width = bar.querySelector(FILL)?.style.width || '';
        const widthMatch = /^(\d+(?:\.\d+)?)%$/.exec(width);
        const precisePercent = widthMatch ? Number(widthMatch[1]) : NaN;
        const percent = Number.isFinite(precisePercent) && precisePercent >= 0 &&
            precisePercent <= 100 && Math.abs(precisePercent - displayedPercent) <= 0.51
            ? precisePercent : displayedPercent;
        const elapsed = TOTAL_SECONDS - remaining;
        const delta = TOTAL_SECONDS * percent / 100 - elapsed;
        const isGracePeriod = elapsed < START_GRACE_SECONDS;
        const state = isGracePeriod ? 'even' : delta > EVEN_TOLERANCE_SECONDS ? 'ahead'
            : delta < -EVEN_TOLERANCE_SECONDS ? 'behind' : 'even';
        const conclusion = isGracePeriod ? '黄色 · 前10秒宽容期'
            : state === 'ahead' ? '绿色 · 进度领先'
            : state === 'behind' ? '红色 · 进度落后' : '黄色 · 进度接近基准';
        const difference = `${delta < 0 ? '落后' : '领先'} ${Math.abs(delta).toFixed(1)} 秒`;
        const expected = elapsed / TOTAL_SECONDS * 100;
        const description = `${conclusion}（${difference}）\n` +
            `实际进度 ${percent.toFixed(1)}%，时间基准 ${expected.toFixed(1)}%；剩余 ${remaining} 秒。\n` +
            '总时长 120 秒；25% 对应剩余 1分30秒，50% 对应剩余 1分钟。\n' +
            '已用时不足 10 秒固定为黄；满 10 秒后领先超过 2 秒为绿，落后超过 2 秒为红，其余为黄。不使用胜率，不预测最终结果。';
        return { state, description };
    }

    function restore(bar, saved) {
        bar.removeAttribute(STATE_ATTRIBUTE);
        for (const attribute of ['title', 'aria-description']) {
            // Do not undo another plugin's subsequent changes.
            if (bar.getAttribute(attribute) !== saved.lastDescription) continue;
            if (saved[attribute] === null) bar.removeAttribute(attribute);
            else bar.setAttribute(attribute, saved[attribute]);
        }
        marked.delete(bar);
    }

    function refresh() {
        pendingFrame = null;
        const active = new Set();
        for (const action of document.querySelectorAll(CURRENT_ACTION)) {
            const name = action.querySelector(selector('Header', 'displayName'))?.textContent || '';
            if (!/^\s*(?:迷宫|迷宮|Labyrinth)\b/i.test(name) && !/^\s*(?:迷宫|迷宮)/.test(name)) continue;
            for (const bar of action.querySelectorAll(`${selector('Header', 'progressBarContainer')} ${BAR}`)) {
                const pace = readPace(bar);
                if (!pace) continue;
                active.add(bar);
                let saved = marked.get(bar);
                if (!saved) {
                    saved = { title: bar.getAttribute('title'), 'aria-description': bar.getAttribute('aria-description') };
                    marked.set(bar, saved);
                }
                if (bar.getAttribute(STATE_ATTRIBUTE) !== pace.state) bar.setAttribute(STATE_ATTRIBUTE, pace.state);
                for (const attribute of ['title', 'aria-description']) {
                    const current = bar.getAttribute(attribute);
                    if (saved.lastDescription !== undefined && current !== saved.lastDescription) saved[attribute] = current;
                    if (current !== pace.description) bar.setAttribute(attribute, pace.description);
                }
                saved.lastDescription = pace.description;
            }
        }
        for (const [bar, saved] of marked) {
            if (!active.has(bar)) restore(bar, saved);
        }
    }

    function scheduleRefresh() {
        if (pendingFrame === null) pendingFrame = requestAnimationFrame(refresh);
    }

    const observer = new MutationObserver(scheduleRefresh);
    observer.observe(document.body, {
        childList: true,
        characterData: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style']
    });
    document.addEventListener('visibilitychange', scheduleRefresh);
    refresh();
})();
