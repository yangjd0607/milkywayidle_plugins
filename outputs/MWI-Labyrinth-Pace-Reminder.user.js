// ==UserScript==
// @name         MWI 迷宫时间进度提醒
// @name:en      MWI Labyrinth Pace Reminder
// @namespace    local.codex.mwi.labyrinth-pace-reminder
// @version      20261211.0.10.3
// @description  迷宫生活房按实际动作和进度跳变提示，战斗房结合敌我血量趋势与剩余时间提示，前10秒黄色，不使用胜率。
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
    const COMBAT_WINDOW_SECONDS = 15;
    const COMBAT_MIN_OBSERVATION_SECONDS = 5;
    const COMBAT_MARGIN_SECONDS = 2;
    const selector = (component, name) => `[class*="${component}_${name}__"]`;
    const CURRENT_ACTION = selector('Header', 'currentAction');
    const BAR = selector('ProgressBar', 'progressBar');
    const FILL = selector('ProgressBar', 'innerBar');
    const TEXT = selector('ProgressBar', 'text');
    const marked = new Map();
    const histories = new WeakMap();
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

    const finiteNumber = value => typeof value === 'number' && Number.isFinite(value);
    const positiveNumber = value => finiteNumber(value) && value > 0;

    function readGameState(bar) {
        // Read the owning game component's current state. Do not read a stale
        // alternate fiber's memoizedProps, mutate state, or invoke game handlers.
        const key = Object.keys(bar).find(name =>
            name.startsWith('__reactFiber$') || name.startsWith('__reactInternalInstance$'));
        let fiber = key ? bar[key] : null;
        for (let depth = 0; fiber && depth < 80; depth++, fiber = fiber.return) {
            const state = fiber.stateNode?.state;
            if (state && Object.hasOwn(state, 'characterLabyrinth') &&
                Object.hasOwn(state, 'labyrinthRoomProgress') && Object.hasOwn(state, 'battlePlayers')) return state;
        }
        return null;
    }

    function parseData(value) {
        if (typeof value !== 'string') return value;
        try { return JSON.parse(value); } catch { return null; }
    }

    function readRoom(state) {
        const labyrinth = state?.characterLabyrinth;
        if (!labyrinth?.isActive) return null;
        const path = parseData(labyrinth.pathData);
        const position = Array.isArray(path) ? path[0] : null;
        const rooms = parseData(labyrinth.roomData);
        const room = position ? rooms?.[position.y]?.[position.x] : null;
        if (!room || room.isCleared) return null;
        const kind = room.roomType === '/labyrinth_room_types/skilling' ? 'skilling'
            : room.roomType === '/labyrinth_room_types/combat' ? 'combat' : null;
        if (!kind) return null;
        const attempt = kind === 'skilling' ? state.labyrinthRoomProgress?.timeoutAt
            : `${state.battleId ?? ''}/${state.combatStartTime ?? ''}`;
        return {
            kind, skillHrid: room.skillHrid,
            key: JSON.stringify([state.character?.id, state.characterActions?.[0]?.id,
                labyrinth.currentFloor, position.x, position.y, kind, attempt])
        };
    }

    function getHistory(bar, room, elapsed) {
        let history = histories.get(bar);
        if (!history || history.key !== room.key || elapsed < history.lastElapsed) {
            history = { key: room.key, lastElapsed: elapsed, samples: [], jumps: [], lastAction: null };
            histories.set(bar, history);
        }
        history.lastElapsed = elapsed;
        return history;
    }

    function skillingVerdict(progress, room, history, percent, elapsed, remaining) {
        if (!progress || !finiteNumber(progress.currentProgress) ||
            Math.abs(progress.currentProgress * 100 - percent) > 1) {
            return { state: 'even', reason: '生活房 · 等待当前房间进度数据同步' };
        }
        const actionSeconds = positiveNumber(progress.actionTimeMs) ? progress.actionTimeMs / 1000 : null;
        if (!actionSeconds) return { state: 'even', reason: '生活房 · 动作耗时未确认，暂不判断领先或落后' };

        // Only a single resolved attempt can establish an observed one-action
        // jump. Multiple missed updates must not be treated as one large step.
        const previous = history.lastAction;
        if (previous && finiteNumber(progress.actionCounter) &&
            progress.actionCounter === previous.counter + 1 && progress.currentProgress > previous.progress) {
            history.jumps.push({ elapsed, fraction: progress.currentProgress - previous.progress });
        }
        history.lastAction = { counter: progress.actionCounter, progress: progress.currentProgress };
        history.jumps = history.jumps.filter(jump => elapsed - jump.elapsed <= 30);

        const isEnhancing = room.skillHrid === '/skills/enhancing';
        const workRatio = positiveNumber(progress.targetWorkValue) && finiteNumber(progress.currentWorkValue)
            ? progress.currentWorkValue / progress.targetWorkValue : null;
        const workConfirmed = !isEnhancing && workRatio !== null &&
            Math.abs(workRatio - progress.currentProgress) <= 0.01 && positiveNumber(progress.progressPerAction);
        const baseStep = workConfirmed ? progress.progressPerAction / progress.targetWorkValue : 0;
        // Double progress is a separate server field, not the header success rate.
        const maxWorkStep = baseStep * (positiveNumber(progress.doubleProgressChance) ? 2 : 1);
        const observedStep = history.jumps.reduce((largest, jump) => Math.max(largest, jump.fraction), 0);
        const step = Math.min(1, Math.max(maxWorkStep, observedStep));
        const tolerance = Math.min(TOTAL_SECONDS, Math.max(actionSeconds, TOTAL_SECONDS * step));
        const delta = TOTAL_SECONDS * percent / 100 - elapsed;
        let state = delta > tolerance ? 'ahead' : delta < -tolerance ? 'behind' : 'even';
        if (remaining === 0 && percent < 100) state = 'behind';
        const reason = state === 'ahead' ? '生活房 · 进度领先'
            : state === 'behind' ? '生活房 · 进度落后' : '生活房 · 在单轮动作／进度跳变宽容范围内';
        const stepDetail = workConfirmed
            ? `单次工作量／目标工作量折合 ${(baseStep * 100).toFixed(1)}%` +
                (positiveNumber(progress.doubleProgressChance) ? '，另有双倍进度' : '')
            : isEnhancing ? '强化房不套用普通工作量比例，仅参考动作耗时及已观察的单轮正向跳变'
                : '单次工作量比例未确认，仅参考动作耗时及已观察的单轮正向跳变';
        return {
            state, reason,
            detail: `实际动作耗时 ${actionSeconds.toFixed(2)} 秒；动态宽容 ±${tolerance.toFixed(1)} 秒。\n` +
                `${stepDetail}；已观察单轮最大正向跳变 ${(observedStep * 100).toFixed(1)}%。\n` +
                `相对线性时间基准${delta < 0 ? '落后' : '领先'} ${Math.abs(delta).toFixed(1)} 秒。\n` +
                '宽容值取动作耗时与单轮进度折合秒数的较大者，不固定为2秒，不假设固定6秒或固定进度增量。'
        };
    }

    function readHealth(unit) {
        const current = unit?.currentHitpoints ?? unit?.combatDetails?.currentHitpoints;
        const maximum = unit?.maxHitpoints ?? unit?.combatDetails?.maxHitpoints;
        if (!finiteNumber(current) || !positiveNumber(maximum)) return null;
        return { current: Math.max(0, Math.min(maximum, current)), maximum };
    }

    function combatVerdict(state, history, percent, elapsed, remaining) {
        const enemies = state.labyrinthBattleMonsters;
        const player = state.battlePlayers?.find(unit => unit?.character?.id === state.character?.id);
        const own = readHealth(player);
        if (!own || !Array.isArray(enemies) || !enemies.length) {
            return { state: 'even', reason: '战斗房 · 敌我血量数据未齐，暂不判断安全' };
        }
        const enemy = { current: 0, maximum: 0 };
        for (const unit of enemies) {
            const health = readHealth(unit);
            if (!health) return { state: 'even', reason: '战斗房 · 部分敌人血量未确认' };
            // Include defeated enemies' maximum HP, matching the native header.
            enemy.current += health.current;
            enemy.maximum += health.maximum;
        }
        if (Math.abs((1 - enemy.current / enemy.maximum) * 100 - percent) > 1) {
            return { state: 'even', reason: '战斗房 · 等待进度条与敌方血量同步' };
        }
        const healthDetail = `我方血量 ${own.current.toFixed(0)}/${own.maximum.toFixed(0)}` +
            `（${(own.current / own.maximum * 100).toFixed(1)}%）；` +
            `敌方总血量 ${enemy.current.toFixed(0)}/${enemy.maximum.toFixed(0)}` +
            `（${(enemy.current / enemy.maximum * 100).toFixed(1)}%）。`;
        const result = (color, reason, extra = '') => ({
            state: color, reason: `战斗房 · ${reason}`, detail: healthDetail + (extra ? `\n${extra}` : '')
        });
        if (enemy.current === 0 && own.current === 0) return result('even', '双方血量已清空，等待游戏结算');
        if (enemy.current === 0) return result('ahead', '敌方血量已清空，等待房间结算');
        if (own.current === 0 || player.leftCombat) return result('behind', '我方已无可用战斗血量');
        if (remaining === 0) return result('behind', '时间已到，敌方仍有剩余血量');

        const latest = history.samples[history.samples.length - 1];
        if (latest && (latest.ownMax !== own.maximum || latest.enemyMax !== enemy.maximum)) history.samples = [];
        const sample = { elapsed, own: own.current, ownMax: own.maximum, enemy: enemy.current, enemyMax: enemy.maximum };
        if (history.samples.length && history.samples[history.samples.length - 1].elapsed === elapsed) {
            history.samples[history.samples.length - 1] = sample;
        } else history.samples.push(sample);
        history.samples = history.samples.filter(point => elapsed - point.elapsed <= COMBAT_WINDOW_SECONDS);
        const first = history.samples[0];
        const span = elapsed - first.elapsed;
        if (span < COMBAT_MIN_OBSERVATION_SECONDS) {
            return result('even', `正在积累敌我血量趋势（${span.toFixed(0)}/${COMBAT_MIN_OBSERVATION_SECONDS}秒）`);
        }

        const enemyLossRate = (first.enemy - enemy.current) / span;
        const ownLossRate = (first.own - own.current) / span;
        if (enemyLossRate <= 0) {
            return result('even', '观察窗口内敌方未净失血，暂无法估算击杀时间',
                `近 ${span.toFixed(0)} 秒包含治疗和回复后的净血量变化；不将缺少输出趋势判为安全。`);
        }
        const killSeconds = enemy.current / enemyLossRate;
        const survivalSeconds = ownLossRate > 0 ? own.current / ownLossRate : Infinity;
        const trendDetail = `近 ${span.toFixed(0)} 秒：敌方净失血 ${enemyLossRate.toFixed(1)}/秒，` +
            `我方${ownLossRate > 0 ? '净失血' : '净回复'} ${Math.abs(ownLossRate).toFixed(1)}/秒。\n` +
            `按当前趋势还需约 ${killSeconds.toFixed(1)} 秒击杀；` +
            (Number.isFinite(survivalSeconds) ? `我方约可支撑 ${survivalSeconds.toFixed(1)} 秒。`
                : '当前观察窗口我方未净失血，不代表后续不会死亡。');
        if (survivalSeconds + COMBAT_MARGIN_SECONDS < killSeconds) {
            return result('behind', '按当前掉血趋势，我方可能先倒下', trendDetail);
        }
        if (killSeconds > remaining + COMBAT_MARGIN_SECONDS) {
            return result('behind', '按当前输出趋势，可能无法在时限内击杀', trendDetail);
        }
        if (killSeconds < remaining - COMBAT_MARGIN_SECONDS &&
            survivalSeconds > killSeconds + COMBAT_MARGIN_SECONDS) {
            return result('ahead', '当前趋势下时间和我方血量有余量', trendDetail);
        }
        return result('even', '预计击杀接近时限或我方生存边界', trendDetail);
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
        const state = readGameState(bar);
        const room = readRoom(state);
        let verdict;
        if (room) {
            const history = getHistory(bar, room, elapsed);
            verdict = room.kind === 'skilling'
                ? skillingVerdict(state.labyrinthRoomProgress, room, history, percent, elapsed, remaining)
                : combatVerdict(state, history, percent, elapsed, remaining);
        } else {
            histories.delete(bar);
            verdict = { state: 'even', reason: '房间类型或实时数据未确认，暂不判断领先或安全' };
        }
        const isGracePeriod = elapsed < START_GRACE_SECONDS;
        const color = isGracePeriod ? 'even' : verdict.state;
        const conclusion = isGracePeriod ? '黄色 · 前10秒宽容期'
            : `${color === 'ahead' ? '绿色' : color === 'behind' ? '红色' : '黄色'} · ${verdict.reason}`;
        const expected = elapsed / TOTAL_SECONDS * 100;
        const description = `${conclusion}\n` +
            `实际进度 ${percent.toFixed(1)}%，时间基准 ${expected.toFixed(1)}%；剩余 ${remaining} 秒。\n` +
            (verdict.detail ? `${verdict.detail}\n` : '') +
            '总时长 120 秒；25% 对应剩余 1分30秒，50% 对应剩余 1分钟。\n' +
            '前10秒固定黄色；生活按动作／进度跳变宽容，战斗按敌我净血量趋势判断。不使用胜率；颜色仅为提醒，不保证最终结果。';
        return { state: color, description };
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
        histories.delete(bar);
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
