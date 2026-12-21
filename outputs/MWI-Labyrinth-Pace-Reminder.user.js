// ==UserScript==
// @name         MWI 迷宫时间进度提醒
// @name:en      MWI Labyrinth Pace Reminder
// @namespace    local.codex.mwi.labyrinth-pace-reminder
// @version      20261221.0.10.12
// @description  迷宫以时间与进度为主、血量为辅，兼容移动端页面上下文，从常驻游戏状态实时读取。
// @match        https://www.milkywayidle.com/*
// @match        https://test.milkywayidle.com/*
// @match        https://www.milkywayidlecn.com/*
// @match        https://test.milkywayidlecn.com/*
// @run-at       document-idle
// @grant        none
// @sandbox      raw
// @inject-into  page
// @noframes
// @updateURL    https://raw.githubusercontent.com/yangjd0607/milkywayidle_plugins/master/outputs/MWI-Labyrinth-Pace-Reminder.user.js
// @downloadURL  https://raw.githubusercontent.com/yangjd0607/milkywayidle_plugins/master/outputs/MWI-Labyrinth-Pace-Reminder.user.js
// @license      MIT
// ==/UserScript==

// Some mobile managers run @grant none scripts in an isolated content world
// despite the page-context metadata. DOM is shared, but React expandos are not.
// Launch the same implementation in the page itself; acknowledge execution via
// a DOM attribute, not a cross-world JS property. No game data is transferred.
((start) => {
    'use strict';
    const launcher = document.createElement('script');
    const launcherId = `mwi-labyrinth-pace-launch-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    launcher.id = launcherId;
    const nonce = document.querySelector('script[nonce]')?.nonce;
    if (nonce) launcher.nonce = nonce;
    launcher.textContent = `;(${start.toString()})(${JSON.stringify(launcherId)});`;
    let started = false;
    try {
        (document.head || document.documentElement).appendChild(launcher);
        started = launcher.getAttribute('data-started') === 'true';
    } catch {
        // Keep the manager's direct execution available if injection is denied.
    } finally {
        launcher.remove();
    }
    // A manager already running in the page may still read React directly when
    // inline scripts are blocked. Never create a second observer after an ack.
    if (!started) start(null);
})(function start(launcherId) {
    'use strict';

    if (launcherId) document.getElementById(launcherId)?.setAttribute('data-started', 'true');
    const PREFIX = 'mwi-labyrinth-pace';
    const VERSION = '20261221.0.10.12';
    const executionSource = launcherId ? '页面上下文启动已确认' : '脚本管理器直接执行（页面启动未确认）';
    const STATE_ATTRIBUTE = `data-${PREFIX}`;
    const TOTAL_SECONDS = 120;
    const START_GRACE_SECONDS = 10;
    const START_GRACE_PROGRESS_PERCENT = 20;
    const PACE_TOLERANCE_SECONDS = 5;
    const ENHANCING_WARNING_REMAINING_SECONDS = 70;
    const ENHANCING_WARNING_PROGRESS_PERCENT = 60;
    const selector = (component, name) => `[class*="${component}_${name}__"]`;
    const CURRENT_ACTION = selector('Header', 'currentAction');
    const BAR = selector('ProgressBar', 'progressBar');
    const FILL = selector('ProgressBar', 'innerBar');
    const TEXT = selector('ProgressBar', 'text');
    const marked = new Map();
    let pendingFrame = null;
    let ownerRoot = null;
    let ownerPath = null;
    let stateSource = '';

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

    function isGameState(state) {
        return state && Object.hasOwn(state, 'characterLabyrinth') &&
            Object.hasOwn(state, 'labyrinthRoomProgress') && Object.hasOwn(state, 'battlePlayers');
    }

    function reactProperty(node, prefixes) {
        const host = node?.wrappedJSObject || node;
        if (!host) return null;
        const key = Object.getOwnPropertyNames(host).find(name => prefixes.some(prefix => name.startsWith(prefix)));
        return key ? host[key] : null;
    }

    function currentReactRoot() {
        const element = document.getElementById('root');
        const host = element?.wrappedJSObject || element;
        if (!host) return null;
        const legacy = host._reactRootContainer;
        const root = legacy?._internalRoot || legacy;
        if (root?.current) return root;
        const container = reactProperty(host, ['__reactContainer$']);
        if (container?.stateNode?.current) return container.stateNode;
        return container?.current ? container : null;
    }

    function readRootGameState() {
        const root = currentReactRoot();
        if (!root?.current) {
            ownerRoot = null;
            ownerPath = null;
            return null;
        }
        if (ownerRoot !== root) {
            ownerRoot = root;
            ownerPath = null;
        }
        // Cache only the route to the persistent component, never its state or
        // HP. Follow root.current anew and read instance.state on every refresh.
        if (ownerPath !== null) {
            let fiber = root.current;
            for (const index of ownerPath) {
                fiber = fiber?.child;
                for (let i = 0; fiber && i < index; i++) fiber = fiber.sibling;
            }
            const state = fiber?.stateNode?.state;
            if (isGameState(state)) return state;
            ownerPath = null;
        }
        const queue = [{ fiber: root.current, path: [] }];
        for (let i = 0; i < queue.length && i < 5000; i++) {
            const { fiber, path } = queue[i];
            const state = fiber.stateNode?.state;
            if (isGameState(state)) {
                ownerPath = path;
                return state;
            }
            let index = 0;
            for (let child = fiber.child; child && queue.length < 5000; child = child.sibling) {
                queue.push({ fiber: child, path: [...path, index++] });
            }
        }
        return null;
    }

    function readGameState(bar) {
        const rootState = readRootGameState();
        if (rootState) {
            stateSource = '游戏当前根树的常驻状态（与迷宫／房间tab无关）';
            return rootState;
        }
        // The always-mounted Header is a secondary live source. Neither this
        // fallback nor the root reader consults tab-specific DOM or saved HP.
        let fiber = reactProperty(bar, ['__reactFiber$', '__reactInternalInstance$']);
        let headerContext = null;
        for (let depth = 0; fiber && depth < 80; depth++, fiber = fiber.return) {
            const instance = fiber.stateNode;
            const state = instance?.state;
            if (isGameState(state)) {
                stateSource = '常驻游戏组件当前状态';
                return state;
            }
            const props = instance?.props;
            if (props?.character && Object.hasOwn(props, 'characterLabyrinth') &&
                Object.hasOwn(props, 'labyrinthRoomProgress') && Object.hasOwn(props, 'labyrinthBattleMonsters')) {
                headerContext = props;
            }
        }
        stateSource = headerContext ? '常驻顶栏组件当前数据' : '游戏实时状态尚未就绪';
        return headerContext;
    }

    function readHeaderSkillingRoom(bar) {
        const name = bar.closest(CURRENT_ACTION)?.querySelector(selector('Header', 'displayName'))?.textContent || '';
        // Exact native skill names, never a percentage or success-rate label.
        const skills = 'Milking|Foraging|Woodcutting|Cheesesmithing|Crafting|Tailoring|Cooking|Brewing|Alchemy|Enhancing|' +
            '挤奶|擠奶|采摘|採摘|伐木|奶酪锻造|奶酪鍛造|锻造|鍛造|制作|製作|缝纫|縫紉|烹饪|烹飪|冲泡|沖泡|炼金|煉金|强化|強化';
        const pattern = new RegExp(`^\\s*(?:迷宫|迷宮|Labyrinth)\\s*[-–—]\\s*(${skills})\\s+Lv\\.?\\s*\\d+`, 'i');
        const match = pattern.exec(name);
        return match ? {
            kind: 'skilling', source: 'native-title',
            skillHrid: /^(?:Enhancing|强化|強化)$/i.test(match[1]) ? '/skills/enhancing' : null
        } : null;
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
        if (state.labyrinthRoomProgress) return { kind: 'skilling', skillHrid: room?.skillHrid };
        if (Array.isArray(state.labyrinthBattleMonsters) && state.labyrinthBattleMonsters.length) {
            return { kind: 'combat' };
        }
        if (!room || room.isCleared) return null;
        const kind = room.roomType === '/labyrinth_room_types/skilling' ? 'skilling'
            : room.roomType === '/labyrinth_room_types/combat' ? 'combat' : null;
        if (!kind) return null;
        return { kind, skillHrid: room.skillHrid };
    }

    function paceVerdict(percent, elapsed) {
        const delta = TOTAL_SECONDS * percent / 100 - elapsed;
        const state = delta > PACE_TOLERANCE_SECONDS ? 'ahead'
            : delta < -PACE_TOLERANCE_SECONDS ? 'behind' : 'even';
        const reason = state === 'ahead' ? '进度领先' : state === 'behind' ? '进度落后' : '进度接近时间基准';
        return {
            state, reason,
            detail: `相对时间基准${delta < 0 ? '落后' : '领先'} ${Math.abs(delta).toFixed(1)} 秒；` +
                `领先超过${PACE_TOLERANCE_SECONDS}秒为绿，落后超过${PACE_TOLERANCE_SECONDS}秒为红，其余为黄。`
        };
    }

    function readHealth(unit) {
        const current = unit?.currentHitpoints ?? unit?.combatDetails?.currentHitpoints;
        const maximum = unit?.maxHitpoints ?? unit?.combatDetails?.maxHitpoints;
        if (!finiteNumber(current) || !positiveNumber(maximum)) return null;
        return { current: Math.max(0, Math.min(maximum, current)), maximum };
    }

    function readStateCombatHealth(state) {
        const enemies = state?.labyrinthBattleMonsters;
        const player = state?.battlePlayers?.find(unit => unit?.character?.id === state.character?.id) ||
            (state?.combatUnitInBattle?.character?.id === state?.character?.id ? state?.combatUnitInBattle : null) ||
            (state?.combatUnit?.character?.id === state?.character?.id ? state?.combatUnit : null);
        const own = readHealth(player);
        if (!own || !Array.isArray(enemies) || !enemies.length) return null;
        const enemy = { current: 0, maximum: 0 };
        for (const unit of enemies) {
            const health = readHealth(unit);
            if (!health) return null;
            // Include defeated enemies' maximum HP, matching the native header.
            enemy.current += health.current;
            enemy.maximum += health.maximum;
        }
        return { own, enemy, leftCombat: !!player.leftCombat, source: stateSource };
    }

    function combatVerdict(snapshot, pace, percent) {
        // Time consumed versus actual progress is the primary signal. HP can
        // qualify an advantage, but cannot cancel a confirmed pace deficit.
        if (pace.state === 'behind') {
            return { state: 'behind', reason: '战斗房 · 进度落后时间基准', detail: pace.detail };
        }
        if (!snapshot) return { state: 'even', reason: '战斗房 · 游戏实时血量尚未就绪，不依赖当前tab' };
        const { own, enemy } = snapshot;
        if (Math.abs((1 - enemy.current / enemy.maximum) * 100 - percent) > 1) {
            return { state: 'even', reason: '战斗房 · 等待进度条与敌方血量同步' };
        }
        const ownRatio = own.current / own.maximum;
        const enemyRatio = enemy.current / enemy.maximum;
        const detail = `我方血量 ${own.current.toFixed(0)}/${own.maximum.toFixed(0)}（${(ownRatio * 100).toFixed(1)}%）；` +
            `敌方总血量 ${enemy.current.toFixed(0)}/${enemy.maximum.toFixed(0)}（${(enemyRatio * 100).toFixed(1)}%）。\n` +
            `${pace.detail}\n数据来源：${snapshot.source}。`;
        const result = (state, reason) => ({ state, reason: `战斗房 · ${reason}`, detail });
        if (pace.state === 'ahead') {
            return ownRatio < enemyRatio
                ? result('even', '时间进度领先，但我方血量比例偏低')
                : result('ahead', '时间进度领先，血量未落后');
        }
        if (ownRatio < enemyRatio) return result('behind', '时间进度接近基准，且我方血量比例落后');
        return result('even', '进度接近时间基准');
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
        const headerRoom = readHeaderSkillingRoom(bar);
        const room = readRoom(state) || headerRoom;
        const combatHealth = room?.kind === 'combat' ? readStateCombatHealth(state) : null;
        const pace = paceVerdict(percent, elapsed);
        let verdict;
        if (room) {
            if (room.kind === 'skilling') {
                const skillHrid = room.skillHrid || headerRoom?.skillHrid;
                if (skillHrid === '/skills/enhancing' &&
                    remaining < ENHANCING_WARNING_REMAINING_SECONDS && percent < ENHANCING_WARNING_PROGRESS_PERCENT) {
                    verdict = {
                        state: 'behind', reason: '强化房 · 剩余不足1分10秒且进度低于60%',
                        detail: '强化专用优先规则：剩余时间<70秒且完成度<60%时直接标红。'
                    };
                } else {
                    verdict = { ...pace, reason: `生活房 · ${pace.reason}` };
                }
            } else {
                // Finished combat only releases our styles; it has no verdict.
                if (percent >= 100 || combatHealth?.own.current === 0 ||
                    combatHealth?.enemy.current === 0 || combatHealth?.leftCombat) return null;
                verdict = combatVerdict(combatHealth, pace, percent);
            }
        } else {
            verdict = { state: 'even', reason: '游戏实时房间状态尚未就绪' };
        }
        const isGracePeriod = elapsed < START_GRACE_SECONDS && percent < START_GRACE_PROGRESS_PERCENT;
        const color = isGracePeriod ? 'even' : verdict.state;
        const conclusion = isGracePeriod ? '黄色 · 前10秒且进度低于20%的宽容期'
            : `${color === 'ahead' ? '绿色' : color === 'behind' ? '红色' : '黄色'} · ${verdict.reason}`;
        const expected = elapsed / TOTAL_SECONDS * 100;
        const description = `${conclusion}\n` +
            `插件版本：${VERSION}。\n` +
            `运行入口：${executionSource}；状态来源：${stateSource}。\n` +
            `实际进度 ${percent.toFixed(1)}%，时间基准 ${expected.toFixed(1)}%；剩余 ${remaining} 秒。\n` +
            (verdict.detail ? `${verdict.detail}\n` : '') +
            '总时长 120 秒；25% 对应剩余 1分30秒，50% 对应剩余 1分钟。\n' +
            '前10秒且进度低于20%时黄色；时间与完成进度为主，战斗血量为辅，不按固定剩余秒数判红。结束后清理提示。';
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
});
