// ==UserScript==
// @name         MWI 迷宫时间进度提醒
// @name:en      MWI Labyrinth Pace Reminder
// @namespace    local.codex.mwi.labyrinth-pace-reminder
// @version      20261211.0.10.5
// @description  迷宫生活房按实际动作时间提醒，战斗房结合敌我血量；前10秒仅进度不超过20%时宽容，不使用胜率。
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
    const VERSION = '20261211.0.10.5';
    const STATE_ATTRIBUTE = `data-${PREFIX}`;
    const TOTAL_SECONDS = 120;
    const START_GRACE_SECONDS = 10;
    const START_GRACE_PROGRESS_PERCENT = 20;
    const SKILL_MAX_WAIT_SECONDS = 10;
    const PROGRESS_DISPLAY_MARGIN_PERCENT = 1;
    const COMBAT_HEALTH_MARGIN = 0.05;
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
    const nativeUnitIds = new WeakMap();
    let nextNativeUnitId = 0;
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
        let headerContext = null;
        for (let depth = 0; fiber && depth < 80; depth++, fiber = fiber.return) {
            const instance = fiber.stateNode;
            const state = instance?.state;
            if (state && Object.hasOwn(state, 'characterLabyrinth') &&
                Object.hasOwn(state, 'labyrinthRoomProgress') && Object.hasOwn(state, 'battlePlayers')) return state;
            const props = instance?.props;
            if (props?.character && Object.hasOwn(props, 'characterLabyrinth') &&
                Object.hasOwn(props, 'labyrinthRoomProgress') && Object.hasOwn(props, 'labyrinthBattleMonsters')) {
                headerContext = props;
            }
        }
        // The native Header already receives the current room and own combat
        // unit. It remains useful if the higher game component cannot be read.
        return headerContext;
    }

    function readHeaderSkillingRoom(bar) {
        const name = bar.closest(CURRENT_ACTION)?.querySelector(selector('Header', 'displayName'))?.textContent || '';
        // Exact native skill names, never a percentage or success-rate label.
        const skills = 'Milking|Foraging|Woodcutting|Cheesesmithing|Crafting|Tailoring|Cooking|Brewing|Alchemy|Enhancing|' +
            '挤奶|擠奶|采摘|採摘|伐木|奶酪锻造|奶酪鍛造|锻造|鍛造|制作|製作|缝纫|縫紉|烹饪|烹飪|冲泡|沖泡|炼金|煉金|强化|強化';
        const pattern = new RegExp(`^\\s*(?:迷宫|迷宮|Labyrinth)\\s*[-–—]\\s*(?:${skills})\\s+Lv\\.?\\s*\\d+`, 'i');
        return pattern.test(name) ? { kind: 'skilling', source: 'native-title' } : null;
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
            history = { key: room.key, lastElapsed: elapsed, samples: [] };
            histories.set(bar, history);
        }
        history.lastElapsed = elapsed;
        return history;
    }

    function skillingVerdict(progress, percent, elapsed, remaining) {
        const synchronized = finiteNumber(progress?.currentProgress) &&
            Math.abs(progress.currentProgress * 100 - percent) <= 1;
        const actionSeconds = synchronized && positiveNumber(progress.actionTimeMs) ? progress.actionTimeMs / 1000 : null;
        // A waiting cycle can justify temporary lag, never a hypothetical future
        // progress jump. Missing optional action data must not mask a visible stall.
        const lagTolerance = Math.min(SKILL_MAX_WAIT_SECONDS, Math.max(1, actionSeconds ?? SKILL_MAX_WAIT_SECONDS));
        const delta = TOTAL_SECONDS * percent / 100 - elapsed;
        const expected = elapsed / TOTAL_SECONDS * 100;
        let color = delta < -lagTolerance ? 'behind'
            : percent > expected + PROGRESS_DISPLAY_MARGIN_PERCENT ? 'ahead' : 'even';
        let reason = color === 'ahead' ? '生活房 · 进度领先'
            : color === 'behind' ? '生活房 · 进度落后' : '生活房 · 接近基准或仍在一轮动作等待范围内';
        if (percent === 0 && elapsed >= START_GRACE_SECONDS) {
            color = 'behind';
            reason = '生活房 · 开局宽容已结束，进度仍为0%';
        }
        if (remaining === 0 && percent < 100) {
            color = 'behind';
            reason = '生活房 · 时限已到，进度尚未完成';
        }
        if (percent >= 100) {
            color = 'ahead';
            reason = '生活房 · 进度已完成，等待结算';
        }
        return {
            state: color, reason,
            detail: (actionSeconds === null ? '实际动作耗时未确认，暂用10秒提醒容差（不是游戏耗时）。'
                : `实际动作耗时 ${actionSeconds.toFixed(2)} 秒。`) + '\n' +
                `仅落后时宽容一轮动作，最多 ${lagTolerance.toFixed(1)} 秒；领先超过1个百分点即可为绿。\n` +
                `相对线性时间基准${delta < 0 ? '落后' : '领先'} ${Math.abs(delta).toFixed(1)} 秒。\n` +
                '不按可能的双倍工作量或历史最大跳变扩大容差；开局满10秒仍为0%时直接标红。'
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
        return { own, enemy, leftCombat: !!player.leftCombat, source: '游戏当前React数据' };
    }

    function nativeUnitId(node) {
        if (!nativeUnitIds.has(node)) nativeUnitIds.set(node, ++nextNativeUnitId);
        return nativeUnitIds.get(node);
    }

    function readNativeHealth(unit) {
        // HP and MP have separate native components. Never parse all unit text.
        const label = unit.querySelector(`${selector('HitpointsBar', 'hitpointsBar')} ${selector('HitpointsBar', 'hpValue')}`);
        const match = /^\s*(\d[\d,，\s\u00a0\u202f]*(?:\.\d+)?)\s*\/\s*(\d[\d,，\s\u00a0\u202f]*(?:\.\d+)?)\s*$/.exec(label?.textContent || '');
        if (!match) return null; // Abbreviations or unreadable HP are unknown.
        const current = Number(match[1].replace(/[,，\s\u00a0\u202f]/g, ''));
        const maximum = Number(match[2].replace(/[,，\s\u00a0\u202f]/g, ''));
        if (!finiteNumber(current) || !positiveNumber(maximum) || current < 0 || current > maximum) return null;
        return { current, maximum };
    }

    function readNativeCombat(bar, percent, remaining, gameState) {
        const title = bar.closest(CURRENT_ACTION)?.querySelector(selector('Header', 'displayName'))?.textContent || '';
        const heading = /^\s*(?:迷宫|迷宮|Labyrinth)\s*[-–—]\s*(.*?)\s+Lv\.?\s*\d+/i.exec(title);
        if (!heading) return null;
        const enemyName = heading[1].trim();
        const panels = document.querySelectorAll(`${selector('LabyrinthPanel', 'combatRoomContent')} ${selector('BattlePanel', 'battlePanel')}`);
        const candidates = [];
        for (const panel of panels) {
            if (!panel.getClientRects().length || getComputedStyle(panel).visibility === 'hidden') continue;
            const time = panel.querySelector(selector('BattlePanel', 'timeRemaining'))?.textContent || '';
            const panelRemaining = parseRemainingSeconds(time.replace(/^[^\d]*/, ''));
            if (panelRemaining === null || Math.abs(panelRemaining - remaining) > 1) continue;
            const players = [...panel.querySelectorAll(`${selector('BattlePanel', 'playersArea')} ${selector('CombatUnit', 'combatUnit')}`)];
            const enemies = [...panel.querySelectorAll(`${selector('BattlePanel', 'monstersArea')} ${selector('CombatUnit', 'combatUnit')}`)];
            // Labyrinth rooms are solo. Refuse ambiguous party/player selection.
            if (players.length !== 1 || !enemies.length) continue;
            const playerName = players[0].querySelector(selector('CombatUnit', 'name'))?.textContent?.trim();
            if (!playerName || (gameState?.character?.name && gameState.character.name !== playerName)) continue;
            const names = enemies.map(unit => unit.querySelector(selector('CombatUnit', 'name'))?.textContent?.trim());
            if (!names.includes(enemyName)) continue;
            const own = readNativeHealth(players[0]);
            const healths = enemies.map(readNativeHealth);
            if (!own || healths.some(health => !health)) continue;
            const enemy = healths.reduce((total, health) => ({
                current: total.current + health.current, maximum: total.maximum + health.maximum
            }), { current: 0, maximum: 0 });
            if (Math.abs((1 - enemy.current / enemy.maximum) * 100 - percent) > 1) continue;
            candidates.push({
                room: { kind: 'combat', key: `native/${playerName}/${enemyName}/${enemies.map(nativeUnitId).join(',')}` },
                health: { own, enemy, leftCombat: false, source: '原生迷宫房间生命值数字（已核对敌人、进度和倒计时）' }
            });
        }
        return candidates.length === 1 ? candidates[0] : null;
    }

    function combatVerdict(snapshot, history, percent, elapsed, remaining) {
        if (!snapshot) return { state: 'even', reason: '战斗房 · 未读到敌我血量；可打开“房间”页显示原生血条' };
        const { own, enemy } = snapshot;
        if (Math.abs((1 - enemy.current / enemy.maximum) * 100 - percent) > 1) {
            return { state: 'even', reason: '战斗房 · 等待进度条与敌方血量同步' };
        }
        const healthDetail = `我方血量 ${own.current.toFixed(0)}/${own.maximum.toFixed(0)}` +
            `（${(own.current / own.maximum * 100).toFixed(1)}%）；` +
            `敌方总血量 ${enemy.current.toFixed(0)}/${enemy.maximum.toFixed(0)}` +
            `（${(enemy.current / enemy.maximum * 100).toFixed(1)}%）。\n数据来源：${snapshot.source}。`;
        const result = (color, reason, extra = '') => ({
            state: color, reason: `战斗房 · ${reason}`, detail: healthDetail + (extra ? `\n${extra}` : '')
        });
        if (enemy.current === 0 && own.current === 0) return result('even', '双方血量已清空，等待游戏结算');
        if (enemy.current === 0) return result('ahead', '敌方血量已清空，等待房间结算');
        if (own.current === 0 || snapshot.leftCombat) return result('behind', '我方已无可用战斗血量');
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
            const expected = elapsed / TOTAL_SECONDS * 100;
            if (percent > START_GRACE_PROGRESS_PERCENT && percent > expected + PROGRESS_DISPLAY_MARGIN_PERCENT &&
                own.current / own.maximum > enemy.current / enemy.maximum + COMBAT_HEALTH_MARGIN) {
                return result('ahead', '当前血量与进度占优，趋势仍在观察',
                    '我方剩余血量比例高于敌方超过5个百分点，且进度领先时间基准；尚未估算击杀或生存秒数。');
            }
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
        let room = readRoom(state) || readHeaderSkillingRoom(bar);
        let combatHealth = room?.kind === 'combat' ? readStateCombatHealth(state) : null;
        if (room?.kind !== 'skilling' && (!combatHealth ||
            Math.abs((1 - combatHealth.enemy.current / combatHealth.enemy.maximum) * 100 - percent) > 1)) {
            const nativeCombat = readNativeCombat(bar, percent, remaining, state);
            if (nativeCombat) {
                room = nativeCombat.room;
                combatHealth = nativeCombat.health;
            }
        }
        let verdict;
        if (room) {
            if (room.kind === 'skilling') {
                histories.delete(bar);
                verdict = skillingVerdict(state?.labyrinthRoomProgress, percent, elapsed, remaining);
            } else {
                verdict = combatVerdict(combatHealth, getHistory(bar, room, elapsed), percent, elapsed, remaining);
            }
        } else {
            histories.delete(bar);
            verdict = { state: 'even', reason: '未确认房间数据；战斗可打开“房间”页显示原生血条' };
        }
        const isGracePeriod = elapsed < START_GRACE_SECONDS && percent <= START_GRACE_PROGRESS_PERCENT;
        const color = isGracePeriod ? 'even' : verdict.state;
        const conclusion = isGracePeriod ? '黄色 · 前10秒且进度不超过20%的宽容期'
            : `${color === 'ahead' ? '绿色' : color === 'behind' ? '红色' : '黄色'} · ${verdict.reason}`;
        const expected = elapsed / TOTAL_SECONDS * 100;
        const description = `${conclusion}\n` +
            `插件版本：${VERSION}。\n` +
            `实际进度 ${percent.toFixed(1)}%，时间基准 ${expected.toFixed(1)}%；剩余 ${remaining} 秒。\n` +
            (verdict.detail ? `${verdict.detail}\n` : '') +
            '总时长 120 秒；25% 对应剩余 1分30秒，50% 对应剩余 1分钟。\n' +
            '前10秒仅进度不超过20%时宽容；生活按实际动作等待，战斗结合敌我血量。不使用胜率；颜色仅为提醒，不保证最终结果。';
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
