// ==UserScript==
// @name           MWI Profit Panel II - 收益2（多步冲泡）
// @name:en        MWI Profit Panel II - Profit 2 (Multi-step Brewing)
// @namespace      http://tampermonkey.net/mwi-profit-panel-2
// @version        20261202.0.10.103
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

    // All script-owned IDs have a private prefix; game IDs remain untouched.
    function getProfit2ElementById(id) {
      return document.getElementById(`mwi-profit2-${id}`);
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
          levelExperienceTable: null,
          initCharacterData_characterSkills: [],
          initCharacterData_actionTypeDrinkSlotsMap: {},
          initCharacterData_characterHouseRoomMap: {},
          initCharacterData_characterItems: [],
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

    var zhTranslation = {
      "itemNames": {
        "/items/coin": "金币",
        "/items/task_token": "任务代币",
        "/items/labyrinth_token": "迷宫代币",
        "/items/chimerical_token": "奇幻代币",
        "/items/sinister_token": "阴森代币",
        "/items/enchanted_token": "秘法代币",
        "/items/pirate_token": "海盗代币",
        "/items/cowbell": "牛铃",
        "/items/bag_of_10_cowbells": "牛铃袋 (10个)",
        "/items/purples_gift": "小紫牛的礼物",
        "/items/small_meteorite_cache": "小陨石舱",
        "/items/medium_meteorite_cache": "中陨石舱",
        "/items/large_meteorite_cache": "大陨石舱",
        "/items/small_artisans_crate": "小工匠匣",
        "/items/medium_artisans_crate": "中工匠匣",
        "/items/large_artisans_crate": "大工匠匣",
        "/items/small_treasure_chest": "小宝箱",
        "/items/medium_treasure_chest": "中宝箱",
        "/items/large_treasure_chest": "大宝箱",
        "/items/chimerical_chest": "奇幻宝箱",
        "/items/chimerical_refinement_chest": "奇幻精炼宝箱",
        "/items/sinister_chest": "阴森宝箱",
        "/items/sinister_refinement_chest": "阴森精炼宝箱",
        "/items/enchanted_chest": "秘法宝箱",
        "/items/enchanted_refinement_chest": "秘法精炼宝箱",
        "/items/pirate_chest": "海盗宝箱",
        "/items/pirate_refinement_chest": "海盗精炼宝箱",
        "/items/purdoras_box_skilling": "紫多拉之盒（生活）",
        "/items/purdoras_box_combat": "紫多拉之盒（战斗）",
        "/items/labyrinth_refinement_chest": "迷宫精炼宝箱",
        "/items/seal_of_gathering": "采集卷轴",
        "/items/seal_of_gourmet": "美食卷轴",
        "/items/seal_of_processing": "加工卷轴",
        "/items/seal_of_efficiency": "效率卷轴",
        "/items/seal_of_action_speed": "行动速度卷轴",
        "/items/seal_of_combat_drop": "战斗掉落卷轴",
        "/items/seal_of_attack_speed": "攻击速度卷轴",
        "/items/seal_of_cast_speed": "施法速度卷轴",
        "/items/seal_of_damage": "伤害卷轴",
        "/items/seal_of_critical_rate": "暴击率卷轴",
        "/items/seal_of_wisdom": "经验卷轴",
        "/items/seal_of_rare_find": "稀有发现卷轴",
        "/items/blue_key_fragment": "蓝色钥匙碎片",
        "/items/green_key_fragment": "绿色钥匙碎片",
        "/items/purple_key_fragment": "紫色钥匙碎片",
        "/items/white_key_fragment": "白色钥匙碎片",
        "/items/orange_key_fragment": "橙色钥匙碎片",
        "/items/brown_key_fragment": "棕色钥匙碎片",
        "/items/stone_key_fragment": "石头钥匙碎片",
        "/items/dark_key_fragment": "黑暗钥匙碎片",
        "/items/burning_key_fragment": "燃烧钥匙碎片",
        "/items/chimerical_entry_key": "奇幻钥匙",
        "/items/chimerical_chest_key": "奇幻宝箱钥匙",
        "/items/sinister_entry_key": "阴森钥匙",
        "/items/sinister_chest_key": "阴森宝箱钥匙",
        "/items/enchanted_entry_key": "秘法钥匙",
        "/items/enchanted_chest_key": "秘法宝箱钥匙",
        "/items/pirate_entry_key": "海盗钥匙",
        "/items/pirate_chest_key": "海盗宝箱钥匙",
        "/items/donut": "甜甜圈",
        "/items/blueberry_donut": "蓝莓甜甜圈",
        "/items/blackberry_donut": "黑莓甜甜圈",
        "/items/strawberry_donut": "草莓甜甜圈",
        "/items/mooberry_donut": "哞莓甜甜圈",
        "/items/marsberry_donut": "火星莓甜甜圈",
        "/items/spaceberry_donut": "太空莓甜甜圈",
        "/items/cupcake": "纸杯蛋糕",
        "/items/blueberry_cake": "蓝莓蛋糕",
        "/items/blackberry_cake": "黑莓蛋糕",
        "/items/strawberry_cake": "草莓蛋糕",
        "/items/mooberry_cake": "哞莓蛋糕",
        "/items/marsberry_cake": "火星莓蛋糕",
        "/items/spaceberry_cake": "太空莓蛋糕",
        "/items/gummy": "软糖",
        "/items/apple_gummy": "苹果软糖",
        "/items/orange_gummy": "橙子软糖",
        "/items/plum_gummy": "李子软糖",
        "/items/peach_gummy": "桃子软糖",
        "/items/dragon_fruit_gummy": "火龙果软糖",
        "/items/star_fruit_gummy": "杨桃软糖",
        "/items/yogurt": "酸奶",
        "/items/apple_yogurt": "苹果酸奶",
        "/items/orange_yogurt": "橙子酸奶",
        "/items/plum_yogurt": "李子酸奶",
        "/items/peach_yogurt": "桃子酸奶",
        "/items/dragon_fruit_yogurt": "火龙果酸奶",
        "/items/star_fruit_yogurt": "杨桃酸奶",
        "/items/milking_tea": "挤奶茶",
        "/items/foraging_tea": "采摘茶",
        "/items/woodcutting_tea": "伐木茶",
        "/items/cooking_tea": "烹饪茶",
        "/items/brewing_tea": "冲泡茶",
        "/items/alchemy_tea": "炼金茶",
        "/items/enhancing_tea": "强化茶",
        "/items/cheesesmithing_tea": "奶酪锻造茶",
        "/items/crafting_tea": "制作茶",
        "/items/tailoring_tea": "缝纫茶",
        "/items/super_milking_tea": "超级挤奶茶",
        "/items/super_foraging_tea": "超级采摘茶",
        "/items/super_woodcutting_tea": "超级伐木茶",
        "/items/super_cooking_tea": "超级烹饪茶",
        "/items/super_brewing_tea": "超级冲泡茶",
        "/items/super_alchemy_tea": "超级炼金茶",
        "/items/super_enhancing_tea": "超级强化茶",
        "/items/super_cheesesmithing_tea": "超级奶酪锻造茶",
        "/items/super_crafting_tea": "超级制作茶",
        "/items/super_tailoring_tea": "超级缝纫茶",
        "/items/ultra_milking_tea": "究极挤奶茶",
        "/items/ultra_foraging_tea": "究极采摘茶",
        "/items/ultra_woodcutting_tea": "究极伐木茶",
        "/items/ultra_cooking_tea": "究极烹饪茶",
        "/items/ultra_brewing_tea": "究极冲泡茶",
        "/items/ultra_alchemy_tea": "究极炼金茶",
        "/items/ultra_enhancing_tea": "究极强化茶",
        "/items/ultra_cheesesmithing_tea": "究极奶酪锻造茶",
        "/items/ultra_crafting_tea": "究极制作茶",
        "/items/ultra_tailoring_tea": "究极缝纫茶",
        "/items/gathering_tea": "采集茶",
        "/items/gourmet_tea": "美食茶",
        "/items/wisdom_tea": "经验茶",
        "/items/processing_tea": "加工茶",
        "/items/efficiency_tea": "效率茶",
        "/items/artisan_tea": "工匠茶",
        "/items/catalytic_tea": "催化茶",
        "/items/blessed_tea": "福气茶",
        "/items/stamina_coffee": "耐力咖啡",
        "/items/intelligence_coffee": "智力咖啡",
        "/items/defense_coffee": "防御咖啡",
        "/items/attack_coffee": "攻击咖啡",
        "/items/melee_coffee": "近战咖啡",
        "/items/ranged_coffee": "远程咖啡",
        "/items/magic_coffee": "魔法咖啡",
        "/items/super_stamina_coffee": "超级耐力咖啡",
        "/items/super_intelligence_coffee": "超级智力咖啡",
        "/items/super_defense_coffee": "超级防御咖啡",
        "/items/super_attack_coffee": "超级攻击咖啡",
        "/items/super_melee_coffee": "超级近战咖啡",
        "/items/super_ranged_coffee": "超级远程咖啡",
        "/items/super_magic_coffee": "超级魔法咖啡",
        "/items/ultra_stamina_coffee": "究极耐力咖啡",
        "/items/ultra_intelligence_coffee": "究极智力咖啡",
        "/items/ultra_defense_coffee": "究极防御咖啡",
        "/items/ultra_attack_coffee": "究极攻击咖啡",
        "/items/ultra_melee_coffee": "究极近战咖啡",
        "/items/ultra_ranged_coffee": "究极远程咖啡",
        "/items/ultra_magic_coffee": "究极魔法咖啡",
        "/items/wisdom_coffee": "经验咖啡",
        "/items/lucky_coffee": "幸运咖啡",
        "/items/swiftness_coffee": "迅捷咖啡",
        "/items/channeling_coffee": "吟唱咖啡",
        "/items/critical_coffee": "暴击咖啡",
        "/items/poke": "破胆之刺",
        "/items/impale": "透骨之刺",
        "/items/puncture": "破甲之刺",
        "/items/penetrating_strike": "贯心之刺",
        "/items/scratch": "爪影斩",
        "/items/cleave": "分裂斩",
        "/items/maim": "血刃斩",
        "/items/crippling_slash": "致残斩",
        "/items/smack": "重碾",
        "/items/sweep": "重扫",
        "/items/stunning_blow": "重锤",
        "/items/fracturing_impact": "碎裂冲击",
        "/items/shield_bash": "盾击",
        "/items/quick_shot": "快速射击",
        "/items/aqua_arrow": "流水箭",
        "/items/flame_arrow": "烈焰箭",
        "/items/rain_of_arrows": "箭雨",
        "/items/silencing_shot": "沉默之箭",
        "/items/steady_shot": "稳定射击",
        "/items/pestilent_shot": "疫病射击",
        "/items/penetrating_shot": "贯穿射击",
        "/items/water_strike": "流水冲击",
        "/items/ice_spear": "冰枪术",
        "/items/frost_surge": "冰霜爆裂",
        "/items/mana_spring": "法力喷泉",
        "/items/entangle": "缠绕",
        "/items/toxic_pollen": "剧毒粉尘",
        "/items/natures_veil": "自然菌幕",
        "/items/life_drain": "生命吸取",
        "/items/fireball": "火球",
        "/items/flame_blast": "熔岩爆裂",
        "/items/firestorm": "火焰风暴",
        "/items/smoke_burst": "烟爆灭影",
        "/items/minor_heal": "初级自愈术",
        "/items/heal": "自愈术",
        "/items/quick_aid": "快速治疗术",
        "/items/rejuvenate": "群体治疗术",
        "/items/taunt": "嘲讽",
        "/items/provoke": "挑衅",
        "/items/toughness": "坚韧",
        "/items/elusiveness": "闪避",
        "/items/precision": "精确",
        "/items/berserk": "狂暴",
        "/items/elemental_affinity": "元素增幅",
        "/items/frenzy": "狂速",
        "/items/spike_shell": "尖刺防护",
        "/items/retribution": "惩戒",
        "/items/vampirism": "吸血",
        "/items/revive": "复活",
        "/items/insanity": "疯狂",
        "/items/invincible": "无敌",
        "/items/speed_aura": "速度光环",
        "/items/guardian_aura": "守护光环",
        "/items/fierce_aura": "物理光环",
        "/items/critical_aura": "暴击光环",
        "/items/mystic_aura": "元素光环",
        "/items/gobo_stabber": "哥布林长剑",
        "/items/gobo_slasher": "哥布林关刀",
        "/items/gobo_smasher": "哥布林狼牙棒",
        "/items/spiked_bulwark": "尖刺重盾",
        "/items/werewolf_slasher": "狼人关刀",
        "/items/griffin_bulwark": "狮鹫重盾",
        "/items/griffin_bulwark_refined": "狮鹫重盾 ★",
        "/items/gobo_shooter": "哥布林弹弓",
        "/items/vampiric_bow": "吸血弓",
        "/items/cursed_bow": "咒怨之弓",
        "/items/cursed_bow_refined": "咒怨之弓 ★",
        "/items/gobo_boomstick": "哥布林火棍",
        "/items/cheese_bulwark": "奶酪重盾",
        "/items/verdant_bulwark": "翠绿重盾",
        "/items/azure_bulwark": "蔚蓝重盾",
        "/items/burble_bulwark": "深紫重盾",
        "/items/crimson_bulwark": "绛红重盾",
        "/items/rainbow_bulwark": "彩虹重盾",
        "/items/holy_bulwark": "神圣重盾",
        "/items/wooden_bow": "木弓",
        "/items/birch_bow": "桦木弓",
        "/items/cedar_bow": "雪松弓",
        "/items/purpleheart_bow": "紫心弓",
        "/items/ginkgo_bow": "银杏弓",
        "/items/redwood_bow": "红杉弓",
        "/items/arcane_bow": "神秘弓",
        "/items/stalactite_spear": "石钟长枪",
        "/items/granite_bludgeon": "花岗岩大棒",
        "/items/furious_spear": "狂怒长枪",
        "/items/furious_spear_refined": "狂怒长枪 ★",
        "/items/regal_sword": "君王之剑",
        "/items/regal_sword_refined": "君王之剑 ★",
        "/items/chaotic_flail": "混沌连枷",
        "/items/chaotic_flail_refined": "混沌连枷 ★",
        "/items/soul_hunter_crossbow": "灵魂猎手弩",
        "/items/sundering_crossbow": "裂空之弩",
        "/items/sundering_crossbow_refined": "裂空之弩 ★",
        "/items/frost_staff": "冰霜法杖",
        "/items/infernal_battlestaff": "炼狱法杖",
        "/items/jackalope_staff": "鹿角兔之杖",
        "/items/rippling_trident": "涟漪三叉戟",
        "/items/rippling_trident_refined": "涟漪三叉戟 ★",
        "/items/blooming_trident": "绽放三叉戟",
        "/items/blooming_trident_refined": "绽放三叉戟 ★",
        "/items/blazing_trident": "炽焰三叉戟",
        "/items/blazing_trident_refined": "炽焰三叉戟 ★",
        "/items/cheese_sword": "奶酪剑",
        "/items/verdant_sword": "翠绿剑",
        "/items/azure_sword": "蔚蓝剑",
        "/items/burble_sword": "深紫剑",
        "/items/crimson_sword": "绛红剑",
        "/items/rainbow_sword": "彩虹剑",
        "/items/holy_sword": "神圣剑",
        "/items/cheese_spear": "奶酪长枪",
        "/items/verdant_spear": "翠绿长枪",
        "/items/azure_spear": "蔚蓝长枪",
        "/items/burble_spear": "深紫长枪",
        "/items/crimson_spear": "绛红长枪",
        "/items/rainbow_spear": "彩虹长枪",
        "/items/holy_spear": "神圣长枪",
        "/items/cheese_mace": "奶酪钉头锤",
        "/items/verdant_mace": "翠绿钉头锤",
        "/items/azure_mace": "蔚蓝钉头锤",
        "/items/burble_mace": "深紫钉头锤",
        "/items/crimson_mace": "绛红钉头锤",
        "/items/rainbow_mace": "彩虹钉头锤",
        "/items/holy_mace": "神圣钉头锤",
        "/items/wooden_crossbow": "木弩",
        "/items/birch_crossbow": "桦木弩",
        "/items/cedar_crossbow": "雪松弩",
        "/items/purpleheart_crossbow": "紫心弩",
        "/items/ginkgo_crossbow": "银杏弩",
        "/items/redwood_crossbow": "红杉弩",
        "/items/arcane_crossbow": "神秘弩",
        "/items/wooden_water_staff": "木制水法杖",
        "/items/birch_water_staff": "桦木水法杖",
        "/items/cedar_water_staff": "雪松水法杖",
        "/items/purpleheart_water_staff": "紫心水法杖",
        "/items/ginkgo_water_staff": "银杏水法杖",
        "/items/redwood_water_staff": "红杉水法杖",
        "/items/arcane_water_staff": "神秘水法杖",
        "/items/wooden_nature_staff": "木制自然法杖",
        "/items/birch_nature_staff": "桦木自然法杖",
        "/items/cedar_nature_staff": "雪松自然法杖",
        "/items/purpleheart_nature_staff": "紫心自然法杖",
        "/items/ginkgo_nature_staff": "银杏自然法杖",
        "/items/redwood_nature_staff": "红杉自然法杖",
        "/items/arcane_nature_staff": "神秘自然法杖",
        "/items/wooden_fire_staff": "木制火法杖",
        "/items/birch_fire_staff": "桦木火法杖",
        "/items/cedar_fire_staff": "雪松火法杖",
        "/items/purpleheart_fire_staff": "紫心火法杖",
        "/items/ginkgo_fire_staff": "银杏火法杖",
        "/items/redwood_fire_staff": "红杉火法杖",
        "/items/arcane_fire_staff": "神秘火法杖",
        "/items/eye_watch": "掌上监工",
        "/items/snake_fang_dirk": "蛇牙短剑",
        "/items/vision_shield": "视觉盾",
        "/items/gobo_defender": "哥布林防御者",
        "/items/vampire_fang_dirk": "吸血鬼短剑",
        "/items/knights_aegis": "骑士盾",
        "/items/knights_aegis_refined": "骑士盾 ★",
        "/items/treant_shield": "树人盾",
        "/items/manticore_shield": "蝎狮盾",
        "/items/tome_of_healing": "治疗之书",
        "/items/tome_of_the_elements": "元素之书",
        "/items/watchful_relic": "警戒遗物",
        "/items/bishops_codex": "主教法典",
        "/items/bishops_codex_refined": "主教法典 ★",
        "/items/cheese_buckler": "奶酪圆盾",
        "/items/verdant_buckler": "翠绿圆盾",
        "/items/azure_buckler": "蔚蓝圆盾",
        "/items/burble_buckler": "深紫圆盾",
        "/items/crimson_buckler": "绛红圆盾",
        "/items/rainbow_buckler": "彩虹圆盾",
        "/items/holy_buckler": "神圣圆盾",
        "/items/wooden_shield": "木盾",
        "/items/birch_shield": "桦木盾",
        "/items/cedar_shield": "雪松盾",
        "/items/purpleheart_shield": "紫心盾",
        "/items/ginkgo_shield": "银杏盾",
        "/items/redwood_shield": "红杉盾",
        "/items/arcane_shield": "神秘盾",
        "/items/gatherer_cape": "采集者披风",
        "/items/gatherer_cape_refined": "采集者披风 ★",
        "/items/artificer_cape": "工匠披风",
        "/items/artificer_cape_refined": "工匠披风 ★",
        "/items/culinary_cape": "厨师披风",
        "/items/culinary_cape_refined": "厨师披风 ★",
        "/items/chance_cape": "机缘披风",
        "/items/chance_cape_refined": "机缘披风 ★",
        "/items/sinister_cape": "阴森披风",
        "/items/sinister_cape_refined": "阴森披风 ★",
        "/items/chimerical_quiver": "奇幻箭袋",
        "/items/chimerical_quiver_refined": "奇幻箭袋 ★",
        "/items/enchanted_cloak": "秘法披风",
        "/items/enchanted_cloak_refined": "秘法披风 ★",
        "/items/red_culinary_hat": "红色厨师帽",
        "/items/snail_shell_helmet": "蜗牛壳头盔",
        "/items/vision_helmet": "视觉头盔",
        "/items/fluffy_red_hat": "蓬松红帽子",
        "/items/corsair_helmet": "掠夺者头盔",
        "/items/corsair_helmet_refined": "掠夺者头盔 ★",
        "/items/acrobatic_hood": "杂技师兜帽",
        "/items/acrobatic_hood_refined": "杂技师兜帽 ★",
        "/items/magicians_hat": "魔术师帽",
        "/items/magicians_hat_refined": "魔术师帽 ★",
        "/items/cheese_helmet": "奶酪头盔",
        "/items/verdant_helmet": "翠绿头盔",
        "/items/azure_helmet": "蔚蓝头盔",
        "/items/burble_helmet": "深紫头盔",
        "/items/crimson_helmet": "绛红头盔",
        "/items/rainbow_helmet": "彩虹头盔",
        "/items/holy_helmet": "神圣头盔",
        "/items/rough_hood": "粗糙兜帽",
        "/items/reptile_hood": "爬行动物兜帽",
        "/items/gobo_hood": "哥布林兜帽",
        "/items/beast_hood": "野兽兜帽",
        "/items/umbral_hood": "暗影兜帽",
        "/items/cotton_hat": "棉帽",
        "/items/linen_hat": "亚麻帽",
        "/items/bamboo_hat": "竹帽",
        "/items/silk_hat": "丝帽",
        "/items/radiant_hat": "光辉帽",
        "/items/dairyhands_top": "挤奶工上衣",
        "/items/foragers_top": "采摘者上衣",
        "/items/lumberjacks_top": "伐木工上衣",
        "/items/cheesemakers_top": "奶酪师上衣",
        "/items/crafters_top": "工匠上衣",
        "/items/tailors_top": "裁缝上衣",
        "/items/chefs_top": "厨师上衣",
        "/items/brewers_top": "饮品师上衣",
        "/items/alchemists_top": "炼金师上衣",
        "/items/enhancers_top": "强化师上衣",
        "/items/gator_vest": "鳄鱼马甲",
        "/items/turtle_shell_body": "龟壳胸甲",
        "/items/colossus_plate_body": "巨像胸甲",
        "/items/demonic_plate_body": "恶魔胸甲",
        "/items/anchorbound_plate_body": "锚定胸甲",
        "/items/anchorbound_plate_body_refined": "锚定胸甲 ★",
        "/items/maelstrom_plate_body": "怒涛胸甲",
        "/items/maelstrom_plate_body_refined": "怒涛胸甲 ★",
        "/items/marine_tunic": "海洋皮衣",
        "/items/revenant_tunic": "亡灵皮衣",
        "/items/griffin_tunic": "狮鹫皮衣",
        "/items/kraken_tunic": "克拉肯皮衣",
        "/items/kraken_tunic_refined": "克拉肯皮衣 ★",
        "/items/icy_robe_top": "冰霜袍服",
        "/items/flaming_robe_top": "烈焰袍服",
        "/items/luna_robe_top": "月神袍服",
        "/items/royal_water_robe_top": "皇家水系袍服",
        "/items/royal_water_robe_top_refined": "皇家水系袍服 ★",
        "/items/royal_nature_robe_top": "皇家自然系袍服",
        "/items/royal_nature_robe_top_refined": "皇家自然系袍服 ★",
        "/items/royal_fire_robe_top": "皇家火系袍服",
        "/items/royal_fire_robe_top_refined": "皇家火系袍服 ★",
        "/items/cheese_plate_body": "奶酪胸甲",
        "/items/verdant_plate_body": "翠绿胸甲",
        "/items/azure_plate_body": "蔚蓝胸甲",
        "/items/burble_plate_body": "深紫胸甲",
        "/items/crimson_plate_body": "绛红胸甲",
        "/items/rainbow_plate_body": "彩虹胸甲",
        "/items/holy_plate_body": "神圣胸甲",
        "/items/rough_tunic": "粗糙皮衣",
        "/items/reptile_tunic": "爬行动物皮衣",
        "/items/gobo_tunic": "哥布林皮衣",
        "/items/beast_tunic": "野兽皮衣",
        "/items/umbral_tunic": "暗影皮衣",
        "/items/cotton_robe_top": "棉袍服",
        "/items/linen_robe_top": "亚麻袍服",
        "/items/bamboo_robe_top": "竹袍服",
        "/items/silk_robe_top": "丝绸袍服",
        "/items/radiant_robe_top": "光辉袍服",
        "/items/dairyhands_bottoms": "挤奶工下装",
        "/items/foragers_bottoms": "采摘者下装",
        "/items/lumberjacks_bottoms": "伐木工下装",
        "/items/cheesemakers_bottoms": "奶酪师下装",
        "/items/crafters_bottoms": "工匠下装",
        "/items/tailors_bottoms": "裁缝下装",
        "/items/chefs_bottoms": "厨师下装",
        "/items/brewers_bottoms": "饮品师下装",
        "/items/alchemists_bottoms": "炼金师下装",
        "/items/enhancers_bottoms": "强化师下装",
        "/items/turtle_shell_legs": "龟壳腿甲",
        "/items/colossus_plate_legs": "巨像腿甲",
        "/items/demonic_plate_legs": "恶魔腿甲",
        "/items/anchorbound_plate_legs": "锚定腿甲",
        "/items/anchorbound_plate_legs_refined": "锚定腿甲 ★",
        "/items/maelstrom_plate_legs": "怒涛腿甲",
        "/items/maelstrom_plate_legs_refined": "怒涛腿甲 ★",
        "/items/marine_chaps": "航海皮裤",
        "/items/revenant_chaps": "亡灵皮裤",
        "/items/griffin_chaps": "狮鹫皮裤",
        "/items/kraken_chaps": "克拉肯皮裤",
        "/items/kraken_chaps_refined": "克拉肯皮裤 ★",
        "/items/icy_robe_bottoms": "冰霜袍裙",
        "/items/flaming_robe_bottoms": "烈焰袍裙",
        "/items/luna_robe_bottoms": "月神袍裙",
        "/items/royal_water_robe_bottoms": "皇家水系袍裙",
        "/items/royal_water_robe_bottoms_refined": "皇家水系袍裙 ★",
        "/items/royal_nature_robe_bottoms": "皇家自然系袍裙",
        "/items/royal_nature_robe_bottoms_refined": "皇家自然系袍裙 ★",
        "/items/royal_fire_robe_bottoms": "皇家火系袍裙",
        "/items/royal_fire_robe_bottoms_refined": "皇家火系袍裙 ★",
        "/items/cheese_plate_legs": "奶酪腿甲",
        "/items/verdant_plate_legs": "翠绿腿甲",
        "/items/azure_plate_legs": "蔚蓝腿甲",
        "/items/burble_plate_legs": "深紫腿甲",
        "/items/crimson_plate_legs": "绛红腿甲",
        "/items/rainbow_plate_legs": "彩虹腿甲",
        "/items/holy_plate_legs": "神圣腿甲",
        "/items/rough_chaps": "粗糙皮裤",
        "/items/reptile_chaps": "爬行动物皮裤",
        "/items/gobo_chaps": "哥布林皮裤",
        "/items/beast_chaps": "野兽皮裤",
        "/items/umbral_chaps": "暗影皮裤",
        "/items/cotton_robe_bottoms": "棉袍裙",
        "/items/linen_robe_bottoms": "亚麻袍裙",
        "/items/bamboo_robe_bottoms": "竹袍裙",
        "/items/silk_robe_bottoms": "丝绸袍裙",
        "/items/radiant_robe_bottoms": "光辉袍裙",
        "/items/enchanted_gloves": "附魔手套",
        "/items/pincer_gloves": "蟹钳手套",
        "/items/panda_gloves": "熊猫手套",
        "/items/magnetic_gloves": "磁力手套",
        "/items/dodocamel_gauntlets": "渡渡驼护手",
        "/items/dodocamel_gauntlets_refined": "渡渡驼护手 ★",
        "/items/sighted_bracers": "瞄准护腕",
        "/items/marksman_bracers": "神射护腕",
        "/items/marksman_bracers_refined": "神射护腕 ★",
        "/items/chrono_gloves": "时空手套",
        "/items/cheese_gauntlets": "奶酪护手",
        "/items/verdant_gauntlets": "翠绿护手",
        "/items/azure_gauntlets": "蔚蓝护手",
        "/items/burble_gauntlets": "深紫护手",
        "/items/crimson_gauntlets": "绛红护手",
        "/items/rainbow_gauntlets": "彩虹护手",
        "/items/holy_gauntlets": "神圣护手",
        "/items/rough_bracers": "粗糙护腕",
        "/items/reptile_bracers": "爬行动物护腕",
        "/items/gobo_bracers": "哥布林护腕",
        "/items/beast_bracers": "野兽护腕",
        "/items/umbral_bracers": "暗影护腕",
        "/items/cotton_gloves": "棉手套",
        "/items/linen_gloves": "亚麻手套",
        "/items/bamboo_gloves": "竹手套",
        "/items/silk_gloves": "丝手套",
        "/items/radiant_gloves": "光辉手套",
        "/items/collectors_boots": "收藏家靴",
        "/items/shoebill_shoes": "鲸头鹳鞋",
        "/items/black_bear_shoes": "黑熊鞋",
        "/items/grizzly_bear_shoes": "棕熊鞋",
        "/items/polar_bear_shoes": "北极熊鞋",
        "/items/pathbreaker_boots": "开路者靴",
        "/items/pathbreaker_boots_refined": "开路者靴 ★",
        "/items/centaur_boots": "半人马靴",
        "/items/pathfinder_boots": "探路者靴",
        "/items/pathfinder_boots_refined": "探路者靴 ★",
        "/items/sorcerer_boots": "巫师靴",
        "/items/pathseeker_boots": "寻路者靴",
        "/items/pathseeker_boots_refined": "寻路者靴 ★",
        "/items/cheese_boots": "奶酪靴",
        "/items/verdant_boots": "翠绿靴",
        "/items/azure_boots": "蔚蓝靴",
        "/items/burble_boots": "深紫靴",
        "/items/crimson_boots": "绛红靴",
        "/items/rainbow_boots": "彩虹靴",
        "/items/holy_boots": "神圣靴",
        "/items/rough_boots": "粗糙靴",
        "/items/reptile_boots": "爬行动物靴",
        "/items/gobo_boots": "哥布林靴",
        "/items/beast_boots": "野兽靴",
        "/items/umbral_boots": "暗影靴",
        "/items/cotton_boots": "棉靴",
        "/items/linen_boots": "亚麻靴",
        "/items/bamboo_boots": "竹靴",
        "/items/silk_boots": "丝靴",
        "/items/radiant_boots": "光辉靴",
        "/items/small_pouch": "小袋子",
        "/items/medium_pouch": "中袋子",
        "/items/large_pouch": "大袋子",
        "/items/giant_pouch": "巨大袋子",
        "/items/gluttonous_pouch": "贪食之袋",
        "/items/guzzling_pouch": "暴饮之囊",
        "/items/necklace_of_efficiency": "效率项链",
        "/items/fighter_necklace": "战士项链",
        "/items/ranger_necklace": "射手项链",
        "/items/wizard_necklace": "巫师项链",
        "/items/necklace_of_wisdom": "经验项链",
        "/items/necklace_of_speed": "速度项链",
        "/items/philosophers_necklace": "贤者项链",
        "/items/earrings_of_gathering": "采集耳环",
        "/items/earrings_of_essence_find": "精华发现耳环",
        "/items/earrings_of_armor": "护甲耳环",
        "/items/earrings_of_regeneration": "恢复耳环",
        "/items/earrings_of_resistance": "抗性耳环",
        "/items/earrings_of_rare_find": "稀有发现耳环",
        "/items/earrings_of_critical_strike": "暴击耳环",
        "/items/philosophers_earrings": "贤者耳环",
        "/items/ring_of_gathering": "采集戒指",
        "/items/ring_of_essence_find": "精华发现戒指",
        "/items/ring_of_armor": "护甲戒指",
        "/items/ring_of_regeneration": "恢复戒指",
        "/items/ring_of_resistance": "抗性戒指",
        "/items/ring_of_rare_find": "稀有发现戒指",
        "/items/ring_of_critical_strike": "暴击戒指",
        "/items/philosophers_ring": "贤者戒指",
        "/items/trainee_milking_charm": "实习挤奶护符",
        "/items/basic_milking_charm": "基础挤奶护符",
        "/items/advanced_milking_charm": "高级挤奶护符",
        "/items/expert_milking_charm": "专家挤奶护符",
        "/items/master_milking_charm": "大师挤奶护符",
        "/items/grandmaster_milking_charm": "宗师挤奶护符",
        "/items/trainee_foraging_charm": "实习采摘护符",
        "/items/basic_foraging_charm": "基础采摘护符",
        "/items/advanced_foraging_charm": "高级采摘护符",
        "/items/expert_foraging_charm": "专家采摘护符",
        "/items/master_foraging_charm": "大师采摘护符",
        "/items/grandmaster_foraging_charm": "宗师采摘护符",
        "/items/trainee_woodcutting_charm": "实习伐木护符",
        "/items/basic_woodcutting_charm": "基础伐木护符",
        "/items/advanced_woodcutting_charm": "高级伐木护符",
        "/items/expert_woodcutting_charm": "专家伐木护符",
        "/items/master_woodcutting_charm": "大师伐木护符",
        "/items/grandmaster_woodcutting_charm": "宗师伐木护符",
        "/items/trainee_cheesesmithing_charm": "实习奶酪锻造护符",
        "/items/basic_cheesesmithing_charm": "基础奶酪锻造护符",
        "/items/advanced_cheesesmithing_charm": "高级奶酪锻造护符",
        "/items/expert_cheesesmithing_charm": "专家奶酪锻造护符",
        "/items/master_cheesesmithing_charm": "大师奶酪锻造护符",
        "/items/grandmaster_cheesesmithing_charm": "宗师奶酪锻造护符",
        "/items/trainee_crafting_charm": "实习制作护符",
        "/items/basic_crafting_charm": "基础制作护符",
        "/items/advanced_crafting_charm": "高级制作护符",
        "/items/expert_crafting_charm": "专家制作护符",
        "/items/master_crafting_charm": "大师制作护符",
        "/items/grandmaster_crafting_charm": "宗师制作护符",
        "/items/trainee_tailoring_charm": "实习缝纫护符",
        "/items/basic_tailoring_charm": "基础缝纫护符",
        "/items/advanced_tailoring_charm": "高级缝纫护符",
        "/items/expert_tailoring_charm": "专家缝纫护符",
        "/items/master_tailoring_charm": "大师缝纫护符",
        "/items/grandmaster_tailoring_charm": "宗师缝纫护符",
        "/items/trainee_cooking_charm": "实习烹饪护符",
        "/items/basic_cooking_charm": "基础烹饪护符",
        "/items/advanced_cooking_charm": "高级烹饪护符",
        "/items/expert_cooking_charm": "专家烹饪护符",
        "/items/master_cooking_charm": "大师烹饪护符",
        "/items/grandmaster_cooking_charm": "宗师烹饪护符",
        "/items/trainee_brewing_charm": "实习冲泡护符",
        "/items/basic_brewing_charm": "基础冲泡护符",
        "/items/advanced_brewing_charm": "高级冲泡护符",
        "/items/expert_brewing_charm": "专家冲泡护符",
        "/items/master_brewing_charm": "大师冲泡护符",
        "/items/grandmaster_brewing_charm": "宗师冲泡护符",
        "/items/trainee_alchemy_charm": "实习炼金护符",
        "/items/basic_alchemy_charm": "基础炼金护符",
        "/items/advanced_alchemy_charm": "高级炼金护符",
        "/items/expert_alchemy_charm": "专家炼金护符",
        "/items/master_alchemy_charm": "大师炼金护符",
        "/items/grandmaster_alchemy_charm": "宗师炼金护符",
        "/items/trainee_enhancing_charm": "实习强化护符",
        "/items/basic_enhancing_charm": "基础强化护符",
        "/items/advanced_enhancing_charm": "高级强化护符",
        "/items/expert_enhancing_charm": "专家强化护符",
        "/items/master_enhancing_charm": "大师强化护符",
        "/items/grandmaster_enhancing_charm": "宗师强化护符",
        "/items/trainee_stamina_charm": "实习耐力护符",
        "/items/basic_stamina_charm": "基础耐力护符",
        "/items/advanced_stamina_charm": "高级耐力护符",
        "/items/expert_stamina_charm": "专家耐力护符",
        "/items/master_stamina_charm": "大师耐力护符",
        "/items/grandmaster_stamina_charm": "宗师耐力护符",
        "/items/trainee_intelligence_charm": "实习智力护符",
        "/items/basic_intelligence_charm": "基础智力护符",
        "/items/advanced_intelligence_charm": "高级智力护符",
        "/items/expert_intelligence_charm": "专家智力护符",
        "/items/master_intelligence_charm": "大师智力护符",
        "/items/grandmaster_intelligence_charm": "宗师智力护符",
        "/items/trainee_attack_charm": "实习攻击护符",
        "/items/basic_attack_charm": "基础攻击护符",
        "/items/advanced_attack_charm": "高级攻击护符",
        "/items/expert_attack_charm": "专家攻击护符",
        "/items/master_attack_charm": "大师攻击护符",
        "/items/grandmaster_attack_charm": "宗师攻击护符",
        "/items/trainee_defense_charm": "实习防御护符",
        "/items/basic_defense_charm": "基础防御护符",
        "/items/advanced_defense_charm": "高级防御护符",
        "/items/expert_defense_charm": "专家防御护符",
        "/items/master_defense_charm": "大师防御护符",
        "/items/grandmaster_defense_charm": "宗师防御护符",
        "/items/trainee_melee_charm": "实习近战护符",
        "/items/basic_melee_charm": "基础近战护符",
        "/items/advanced_melee_charm": "高级近战护符",
        "/items/expert_melee_charm": "专家近战护符",
        "/items/master_melee_charm": "大师近战护符",
        "/items/grandmaster_melee_charm": "宗师近战护符",
        "/items/trainee_ranged_charm": "实习远程护符",
        "/items/basic_ranged_charm": "基础远程护符",
        "/items/advanced_ranged_charm": "高级远程护符",
        "/items/expert_ranged_charm": "专家远程护符",
        "/items/master_ranged_charm": "大师远程护符",
        "/items/grandmaster_ranged_charm": "宗师远程护符",
        "/items/trainee_magic_charm": "实习魔法护符",
        "/items/basic_magic_charm": "基础魔法护符",
        "/items/advanced_magic_charm": "高级魔法护符",
        "/items/expert_magic_charm": "专家魔法护符",
        "/items/master_magic_charm": "大师魔法护符",
        "/items/grandmaster_magic_charm": "宗师魔法护符",
        "/items/basic_task_badge": "基础任务徽章",
        "/items/advanced_task_badge": "高级任务徽章",
        "/items/expert_task_badge": "专家任务徽章",
        "/items/celestial_brush": "星空刷子",
        "/items/cheese_brush": "奶酪刷子",
        "/items/verdant_brush": "翠绿刷子",
        "/items/azure_brush": "蔚蓝刷子",
        "/items/burble_brush": "深紫刷子",
        "/items/crimson_brush": "绛红刷子",
        "/items/rainbow_brush": "彩虹刷子",
        "/items/holy_brush": "神圣刷子",
        "/items/celestial_shears": "星空剪刀",
        "/items/cheese_shears": "奶酪剪刀",
        "/items/verdant_shears": "翠绿剪刀",
        "/items/azure_shears": "蔚蓝剪刀",
        "/items/burble_shears": "深紫剪刀",
        "/items/crimson_shears": "绛红剪刀",
        "/items/rainbow_shears": "彩虹剪刀",
        "/items/holy_shears": "神圣剪刀",
        "/items/celestial_hatchet": "星空斧头",
        "/items/cheese_hatchet": "奶酪斧头",
        "/items/verdant_hatchet": "翠绿斧头",
        "/items/azure_hatchet": "蔚蓝斧头",
        "/items/burble_hatchet": "深紫斧头",
        "/items/crimson_hatchet": "绛红斧头",
        "/items/rainbow_hatchet": "彩虹斧头",
        "/items/holy_hatchet": "神圣斧头",
        "/items/celestial_hammer": "星空锤子",
        "/items/cheese_hammer": "奶酪锤子",
        "/items/verdant_hammer": "翠绿锤子",
        "/items/azure_hammer": "蔚蓝锤子",
        "/items/burble_hammer": "深紫锤子",
        "/items/crimson_hammer": "绛红锤子",
        "/items/rainbow_hammer": "彩虹锤子",
        "/items/holy_hammer": "神圣锤子",
        "/items/celestial_chisel": "星空凿子",
        "/items/cheese_chisel": "奶酪凿子",
        "/items/verdant_chisel": "翠绿凿子",
        "/items/azure_chisel": "蔚蓝凿子",
        "/items/burble_chisel": "深紫凿子",
        "/items/crimson_chisel": "绛红凿子",
        "/items/rainbow_chisel": "彩虹凿子",
        "/items/holy_chisel": "神圣凿子",
        "/items/celestial_needle": "星空针",
        "/items/cheese_needle": "奶酪针",
        "/items/verdant_needle": "翠绿针",
        "/items/azure_needle": "蔚蓝针",
        "/items/burble_needle": "深紫针",
        "/items/crimson_needle": "绛红针",
        "/items/rainbow_needle": "彩虹针",
        "/items/holy_needle": "神圣针",
        "/items/celestial_spatula": "星空锅铲",
        "/items/cheese_spatula": "奶酪锅铲",
        "/items/verdant_spatula": "翠绿锅铲",
        "/items/azure_spatula": "蔚蓝锅铲",
        "/items/burble_spatula": "深紫锅铲",
        "/items/crimson_spatula": "绛红锅铲",
        "/items/rainbow_spatula": "彩虹锅铲",
        "/items/holy_spatula": "神圣锅铲",
        "/items/celestial_pot": "星空壶",
        "/items/cheese_pot": "奶酪壶",
        "/items/verdant_pot": "翠绿壶",
        "/items/azure_pot": "蔚蓝壶",
        "/items/burble_pot": "深紫壶",
        "/items/crimson_pot": "绛红壶",
        "/items/rainbow_pot": "彩虹壶",
        "/items/holy_pot": "神圣壶",
        "/items/celestial_alembic": "星空蒸馏器",
        "/items/cheese_alembic": "奶酪蒸馏器",
        "/items/verdant_alembic": "翠绿蒸馏器",
        "/items/azure_alembic": "蔚蓝蒸馏器",
        "/items/burble_alembic": "深紫蒸馏器",
        "/items/crimson_alembic": "绛红蒸馏器",
        "/items/rainbow_alembic": "彩虹蒸馏器",
        "/items/holy_alembic": "神圣蒸馏器",
        "/items/celestial_enhancer": "星空强化器",
        "/items/cheese_enhancer": "奶酪强化器",
        "/items/verdant_enhancer": "翠绿强化器",
        "/items/azure_enhancer": "蔚蓝强化器",
        "/items/burble_enhancer": "深紫强化器",
        "/items/crimson_enhancer": "绛红强化器",
        "/items/rainbow_enhancer": "彩虹强化器",
        "/items/holy_enhancer": "神圣强化器",
        "/items/milk": "牛奶",
        "/items/verdant_milk": "翠绿牛奶",
        "/items/azure_milk": "蔚蓝牛奶",
        "/items/burble_milk": "深紫牛奶",
        "/items/crimson_milk": "绛红牛奶",
        "/items/rainbow_milk": "彩虹牛奶",
        "/items/holy_milk": "神圣牛奶",
        "/items/cheese": "奶酪",
        "/items/verdant_cheese": "翠绿奶酪",
        "/items/azure_cheese": "蔚蓝奶酪",
        "/items/burble_cheese": "深紫奶酪",
        "/items/crimson_cheese": "绛红奶酪",
        "/items/rainbow_cheese": "彩虹奶酪",
        "/items/holy_cheese": "神圣奶酪",
        "/items/log": "原木",
        "/items/birch_log": "白桦原木",
        "/items/cedar_log": "雪松原木",
        "/items/purpleheart_log": "紫心原木",
        "/items/ginkgo_log": "银杏原木",
        "/items/redwood_log": "红杉原木",
        "/items/arcane_log": "神秘原木",
        "/items/lumber": "木板",
        "/items/birch_lumber": "白桦木板",
        "/items/cedar_lumber": "雪松木板",
        "/items/purpleheart_lumber": "紫心木板",
        "/items/ginkgo_lumber": "银杏木板",
        "/items/redwood_lumber": "红杉木板",
        "/items/arcane_lumber": "神秘木板",
        "/items/rough_hide": "粗糙兽皮",
        "/items/reptile_hide": "爬行动物皮",
        "/items/gobo_hide": "哥布林皮",
        "/items/beast_hide": "野兽皮",
        "/items/umbral_hide": "暗影皮",
        "/items/rough_leather": "粗糙皮革",
        "/items/reptile_leather": "爬行动物皮革",
        "/items/gobo_leather": "哥布林皮革",
        "/items/beast_leather": "野兽皮革",
        "/items/umbral_leather": "暗影皮革",
        "/items/cotton": "棉花",
        "/items/flax": "亚麻",
        "/items/bamboo_branch": "竹子",
        "/items/cocoon": "蚕茧",
        "/items/radiant_fiber": "光辉纤维",
        "/items/cotton_fabric": "棉花布料",
        "/items/linen_fabric": "亚麻布料",
        "/items/bamboo_fabric": "竹子布料",
        "/items/silk_fabric": "丝绸",
        "/items/radiant_fabric": "光辉布料",
        "/items/egg": "鸡蛋",
        "/items/wheat": "小麦",
        "/items/sugar": "糖",
        "/items/blueberry": "蓝莓",
        "/items/blackberry": "黑莓",
        "/items/strawberry": "草莓",
        "/items/mooberry": "哞莓",
        "/items/marsberry": "火星莓",
        "/items/spaceberry": "太空莓",
        "/items/apple": "苹果",
        "/items/orange": "橙子",
        "/items/plum": "李子",
        "/items/peach": "桃子",
        "/items/dragon_fruit": "火龙果",
        "/items/star_fruit": "杨桃",
        "/items/arabica_coffee_bean": "低级咖啡豆",
        "/items/robusta_coffee_bean": "中级咖啡豆",
        "/items/liberica_coffee_bean": "高级咖啡豆",
        "/items/excelsa_coffee_bean": "特级咖啡豆",
        "/items/fieriosa_coffee_bean": "火山咖啡豆",
        "/items/spacia_coffee_bean": "太空咖啡豆",
        "/items/green_tea_leaf": "绿茶叶",
        "/items/black_tea_leaf": "黑茶叶",
        "/items/burble_tea_leaf": "紫茶叶",
        "/items/moolong_tea_leaf": "哞龙茶叶",
        "/items/red_tea_leaf": "红茶叶",
        "/items/emp_tea_leaf": "虚空茶叶",
        "/items/catalyst_of_coinification": "点金催化剂",
        "/items/catalyst_of_decomposition": "分解催化剂",
        "/items/catalyst_of_transmutation": "转化催化剂",
        "/items/prime_catalyst": "至高催化剂",
        "/items/snake_fang": "蛇牙",
        "/items/shoebill_feather": "鲸头鹳羽毛",
        "/items/snail_shell": "蜗牛壳",
        "/items/crab_pincer": "蟹钳",
        "/items/turtle_shell": "乌龟壳",
        "/items/marine_scale": "海洋鳞片",
        "/items/treant_bark": "树皮",
        "/items/centaur_hoof": "半人马蹄",
        "/items/luna_wing": "月神翼",
        "/items/gobo_rag": "哥布林抹布",
        "/items/goggles": "护目镜",
        "/items/magnifying_glass": "放大镜",
        "/items/eye_of_the_watcher": "观察者之眼",
        "/items/icy_cloth": "冰霜织物",
        "/items/flaming_cloth": "烈焰织物",
        "/items/sorcerers_sole": "魔法师鞋底",
        "/items/chrono_sphere": "时空球",
        "/items/frost_sphere": "冰霜球",
        "/items/panda_fluff": "熊猫绒",
        "/items/black_bear_fluff": "黑熊绒",
        "/items/grizzly_bear_fluff": "棕熊绒",
        "/items/polar_bear_fluff": "北极熊绒",
        "/items/red_panda_fluff": "小熊猫绒",
        "/items/magnet": "磁铁",
        "/items/stalactite_shard": "钟乳石碎片",
        "/items/living_granite": "花岗岩",
        "/items/colossus_core": "巨像核心",
        "/items/vampire_fang": "吸血鬼之牙",
        "/items/werewolf_claw": "狼人之爪",
        "/items/revenant_anima": "亡者之魂",
        "/items/soul_fragment": "灵魂碎片",
        "/items/infernal_ember": "地狱余烬",
        "/items/demonic_core": "恶魔核心",
        "/items/griffin_leather": "狮鹫之皮",
        "/items/manticore_sting": "蝎狮之刺",
        "/items/jackalope_antler": "鹿角兔之角",
        "/items/dodocamel_plume": "渡渡驼之翎",
        "/items/griffin_talon": "狮鹫之爪",
        "/items/chimerical_refinement_shard": "奇幻精炼碎片",
        "/items/acrobats_ribbon": "杂技师彩带",
        "/items/magicians_cloth": "魔术师织物",
        "/items/chaotic_chain": "混沌锁链",
        "/items/cursed_ball": "诅咒之球",
        "/items/sinister_refinement_shard": "阴森精炼碎片",
        "/items/royal_cloth": "皇家织物",
        "/items/knights_ingot": "骑士之锭",
        "/items/bishops_scroll": "主教卷轴",
        "/items/regal_jewel": "君王宝石",
        "/items/sundering_jewel": "裂空宝石",
        "/items/enchanted_refinement_shard": "秘法精炼碎片",
        "/items/marksman_brooch": "神射胸针",
        "/items/corsair_crest": "掠夺者徽章",
        "/items/damaged_anchor": "破损船锚",
        "/items/maelstrom_plating": "怒涛甲片",
        "/items/kraken_leather": "克拉肯皮革",
        "/items/kraken_fang": "克拉肯之牙",
        "/items/pirate_refinement_shard": "海盗精炼碎片",
        "/items/pathbreaker_lodestone": "开路者磁石",
        "/items/pathfinder_lodestone": "探路者磁石",
        "/items/pathseeker_lodestone": "寻路者磁石",
        "/items/labyrinth_refinement_shard": "迷宫精炼碎片",
        "/items/butter_of_proficiency": "精通之油",
        "/items/thread_of_expertise": "专精之线",
        "/items/branch_of_insight": "洞察之枝",
        "/items/gluttonous_energy": "贪食能量",
        "/items/guzzling_energy": "暴饮能量",
        "/items/milking_essence": "挤奶精华",
        "/items/foraging_essence": "采摘精华",
        "/items/woodcutting_essence": "伐木精华",
        "/items/cheesesmithing_essence": "奶酪锻造精华",
        "/items/crafting_essence": "制作精华",
        "/items/tailoring_essence": "缝纫精华",
        "/items/cooking_essence": "烹饪精华",
        "/items/brewing_essence": "冲泡精华",
        "/items/alchemy_essence": "炼金精华",
        "/items/enhancing_essence": "强化精华",
        "/items/swamp_essence": "沼泽精华",
        "/items/aqua_essence": "海洋精华",
        "/items/jungle_essence": "丛林精华",
        "/items/gobo_essence": "哥布林精华",
        "/items/eyessence": "眼精华",
        "/items/sorcerer_essence": "法师精华",
        "/items/bear_essence": "熊熊精华",
        "/items/golem_essence": "魔像精华",
        "/items/twilight_essence": "暮光精华",
        "/items/abyssal_essence": "地狱精华",
        "/items/chimerical_essence": "奇幻精华",
        "/items/sinister_essence": "阴森精华",
        "/items/enchanted_essence": "秘法精华",
        "/items/pirate_essence": "海盗精华",
        "/items/labyrinth_essence": "迷宫精华",
        "/items/task_crystal": "任务水晶",
        "/items/star_fragment": "星光碎片",
        "/items/pearl": "珍珠",
        "/items/amber": "琥珀",
        "/items/garnet": "石榴石",
        "/items/jade": "翡翠",
        "/items/amethyst": "紫水晶",
        "/items/moonstone": "月亮石",
        "/items/sunstone": "太阳石",
        "/items/philosophers_stone": "贤者之石",
        "/items/crushed_pearl": "珍珠碎片",
        "/items/crushed_amber": "琥珀碎片",
        "/items/crushed_garnet": "石榴石碎片",
        "/items/crushed_jade": "翡翠碎片",
        "/items/crushed_amethyst": "紫水晶碎片",
        "/items/crushed_moonstone": "月亮石碎片",
        "/items/crushed_sunstone": "太阳石碎片",
        "/items/crushed_philosophers_stone": "贤者之石碎片",
        "/items/shard_of_protection": "保护碎片",
        "/items/mirror_of_protection": "保护之镜",
        "/items/philosophers_mirror": "贤者之镜",
        "/items/basic_torch": "基础火把",
        "/items/advanced_torch": "进阶火把",
        "/items/expert_torch": "专家火把",
        "/items/basic_shroud": "基础斗篷",
        "/items/advanced_shroud": "进阶斗篷",
        "/items/expert_shroud": "专家斗篷",
        "/items/basic_beacon": "基础探照灯",
        "/items/advanced_beacon": "进阶探照灯",
        "/items/expert_beacon": "专家探照灯",
        "/items/basic_food_crate": "基础食物箱",
        "/items/advanced_food_crate": "进阶食物箱",
        "/items/expert_food_crate": "专家食物箱",
        "/items/basic_tea_crate": "基础茶叶箱",
        "/items/advanced_tea_crate": "进阶茶叶箱",
        "/items/expert_tea_crate": "专家茶叶箱",
        "/items/basic_coffee_crate": "基础咖啡箱",
        "/items/advanced_coffee_crate": "进阶咖啡箱",
        "/items/expert_coffee_crate": "专家咖啡箱"
      },
      "actionNames": {
        "/actions/milking/cow": "奶牛",
        "/actions/milking/verdant_cow": "翠绿奶牛",
        "/actions/milking/azure_cow": "蔚蓝奶牛",
        "/actions/milking/burble_cow": "深紫奶牛",
        "/actions/milking/crimson_cow": "绛红奶牛",
        "/actions/milking/unicow": "彩虹奶牛",
        "/actions/milking/holy_cow": "神圣奶牛",
        "/actions/foraging/egg": "鸡蛋",
        "/actions/foraging/wheat": "小麦",
        "/actions/foraging/sugar": "糖",
        "/actions/foraging/cotton": "棉花",
        "/actions/foraging/farmland": "翠野农场",
        "/actions/foraging/blueberry": "蓝莓",
        "/actions/foraging/apple": "苹果",
        "/actions/foraging/arabica_coffee_bean": "低级咖啡豆",
        "/actions/foraging/flax": "亚麻",
        "/actions/foraging/shimmering_lake": "波光湖泊",
        "/actions/foraging/blackberry": "黑莓",
        "/actions/foraging/orange": "橙子",
        "/actions/foraging/robusta_coffee_bean": "中级咖啡豆",
        "/actions/foraging/misty_forest": "迷雾森林",
        "/actions/foraging/strawberry": "草莓",
        "/actions/foraging/plum": "李子",
        "/actions/foraging/liberica_coffee_bean": "高级咖啡豆",
        "/actions/foraging/bamboo_branch": "竹子",
        "/actions/foraging/burble_beach": "深紫沙滩",
        "/actions/foraging/mooberry": "哞莓",
        "/actions/foraging/peach": "桃子",
        "/actions/foraging/excelsa_coffee_bean": "特级咖啡豆",
        "/actions/foraging/cocoon": "蚕茧",
        "/actions/foraging/silly_cow_valley": "傻牛山谷",
        "/actions/foraging/marsberry": "火星莓",
        "/actions/foraging/dragon_fruit": "火龙果",
        "/actions/foraging/fieriosa_coffee_bean": "火山咖啡豆",
        "/actions/foraging/olympus_mons": "奥林匹斯山",
        "/actions/foraging/spaceberry": "太空莓",
        "/actions/foraging/star_fruit": "杨桃",
        "/actions/foraging/spacia_coffee_bean": "太空咖啡豆",
        "/actions/foraging/radiant_fiber": "光辉纤维",
        "/actions/foraging/asteroid_belt": "小行星带",
        "/actions/woodcutting/tree": "树",
        "/actions/woodcutting/birch_tree": "桦树",
        "/actions/woodcutting/cedar_tree": "雪松树",
        "/actions/woodcutting/purpleheart_tree": "紫心树",
        "/actions/woodcutting/ginkgo_tree": "银杏树",
        "/actions/woodcutting/redwood_tree": "红杉树",
        "/actions/woodcutting/arcane_tree": "奥秘树",
        "/actions/cheesesmithing/cheese": "奶酪",
        "/actions/cheesesmithing/cheese_boots": "奶酪靴",
        "/actions/cheesesmithing/cheese_gauntlets": "奶酪护手",
        "/actions/cheesesmithing/cheese_sword": "奶酪剑",
        "/actions/cheesesmithing/cheese_brush": "奶酪刷子",
        "/actions/cheesesmithing/cheese_shears": "奶酪剪刀",
        "/actions/cheesesmithing/cheese_hatchet": "奶酪斧头",
        "/actions/cheesesmithing/cheese_spear": "奶酪长枪",
        "/actions/cheesesmithing/cheese_hammer": "奶酪锤子",
        "/actions/cheesesmithing/cheese_chisel": "奶酪凿子",
        "/actions/cheesesmithing/cheese_needle": "奶酪针",
        "/actions/cheesesmithing/cheese_spatula": "奶酪锅铲",
        "/actions/cheesesmithing/cheese_pot": "奶酪壶",
        "/actions/cheesesmithing/cheese_mace": "奶酪钉头锤",
        "/actions/cheesesmithing/cheese_alembic": "奶酪蒸馏器",
        "/actions/cheesesmithing/cheese_enhancer": "奶酪强化器",
        "/actions/cheesesmithing/cheese_helmet": "奶酪头盔",
        "/actions/cheesesmithing/cheese_buckler": "奶酪圆盾",
        "/actions/cheesesmithing/cheese_bulwark": "奶酪重盾",
        "/actions/cheesesmithing/cheese_plate_legs": "奶酪腿甲",
        "/actions/cheesesmithing/cheese_plate_body": "奶酪胸甲",
        "/actions/cheesesmithing/verdant_cheese": "翠绿奶酪",
        "/actions/cheesesmithing/verdant_boots": "翠绿靴",
        "/actions/cheesesmithing/verdant_gauntlets": "翠绿护手",
        "/actions/cheesesmithing/verdant_sword": "翠绿剑",
        "/actions/cheesesmithing/verdant_brush": "翠绿刷子",
        "/actions/cheesesmithing/verdant_shears": "翠绿剪刀",
        "/actions/cheesesmithing/verdant_hatchet": "翠绿斧头",
        "/actions/cheesesmithing/verdant_spear": "翠绿长枪",
        "/actions/cheesesmithing/verdant_hammer": "翠绿锤子",
        "/actions/cheesesmithing/verdant_chisel": "翠绿凿子",
        "/actions/cheesesmithing/verdant_needle": "翠绿针",
        "/actions/cheesesmithing/verdant_spatula": "翠绿锅铲",
        "/actions/cheesesmithing/verdant_pot": "翠绿壶",
        "/actions/cheesesmithing/verdant_mace": "翠绿钉头锤",
        "/actions/cheesesmithing/snake_fang_dirk": "蛇牙短剑",
        "/actions/cheesesmithing/verdant_alembic": "翠绿蒸馏器",
        "/actions/cheesesmithing/verdant_enhancer": "翠绿强化器",
        "/actions/cheesesmithing/verdant_helmet": "翠绿头盔",
        "/actions/cheesesmithing/verdant_buckler": "翠绿圆盾",
        "/actions/cheesesmithing/verdant_bulwark": "翠绿重盾",
        "/actions/cheesesmithing/verdant_plate_legs": "翠绿腿甲",
        "/actions/cheesesmithing/verdant_plate_body": "翠绿胸甲",
        "/actions/cheesesmithing/azure_cheese": "蔚蓝奶酪",
        "/actions/cheesesmithing/azure_boots": "蔚蓝靴",
        "/actions/cheesesmithing/basic_beacon": "基础探照灯",
        "/actions/cheesesmithing/azure_gauntlets": "蔚蓝护手",
        "/actions/cheesesmithing/azure_sword": "蔚蓝剑",
        "/actions/cheesesmithing/azure_brush": "蔚蓝刷子",
        "/actions/cheesesmithing/azure_shears": "蔚蓝剪刀",
        "/actions/cheesesmithing/azure_hatchet": "蔚蓝斧头",
        "/actions/cheesesmithing/azure_spear": "蔚蓝长枪",
        "/actions/cheesesmithing/azure_hammer": "蔚蓝锤子",
        "/actions/cheesesmithing/azure_chisel": "蔚蓝凿子",
        "/actions/cheesesmithing/azure_needle": "蔚蓝针",
        "/actions/cheesesmithing/azure_spatula": "蔚蓝锅铲",
        "/actions/cheesesmithing/azure_pot": "蔚蓝壶",
        "/actions/cheesesmithing/azure_mace": "蔚蓝钉头锤",
        "/actions/cheesesmithing/pincer_gloves": "蟹钳手套",
        "/actions/cheesesmithing/azure_alembic": "蔚蓝蒸馏器",
        "/actions/cheesesmithing/azure_enhancer": "蔚蓝强化器",
        "/actions/cheesesmithing/azure_helmet": "蔚蓝头盔",
        "/actions/cheesesmithing/azure_buckler": "蔚蓝圆盾",
        "/actions/cheesesmithing/azure_bulwark": "蔚蓝重盾",
        "/actions/cheesesmithing/azure_plate_legs": "蔚蓝腿甲",
        "/actions/cheesesmithing/snail_shell_helmet": "蜗牛壳头盔",
        "/actions/cheesesmithing/azure_plate_body": "蔚蓝胸甲",
        "/actions/cheesesmithing/turtle_shell_legs": "龟壳腿甲",
        "/actions/cheesesmithing/turtle_shell_body": "龟壳胸甲",
        "/actions/cheesesmithing/burble_cheese": "深紫奶酪",
        "/actions/cheesesmithing/burble_boots": "深紫靴",
        "/actions/cheesesmithing/burble_gauntlets": "深紫护手",
        "/actions/cheesesmithing/burble_sword": "深紫剑",
        "/actions/cheesesmithing/burble_brush": "深紫刷子",
        "/actions/cheesesmithing/burble_shears": "深紫剪刀",
        "/actions/cheesesmithing/burble_hatchet": "深紫斧头",
        "/actions/cheesesmithing/burble_spear": "深紫长枪",
        "/actions/cheesesmithing/burble_hammer": "深紫锤子",
        "/actions/cheesesmithing/burble_chisel": "深紫凿子",
        "/actions/cheesesmithing/burble_needle": "深紫针",
        "/actions/cheesesmithing/burble_spatula": "深紫锅铲",
        "/actions/cheesesmithing/burble_pot": "深紫壶",
        "/actions/cheesesmithing/burble_mace": "深紫钉头锤",
        "/actions/cheesesmithing/burble_alembic": "深紫蒸馏器",
        "/actions/cheesesmithing/burble_enhancer": "深紫强化器",
        "/actions/cheesesmithing/burble_helmet": "深紫头盔",
        "/actions/cheesesmithing/burble_buckler": "深紫圆盾",
        "/actions/cheesesmithing/burble_bulwark": "深紫重盾",
        "/actions/cheesesmithing/burble_plate_legs": "深紫腿甲",
        "/actions/cheesesmithing/burble_plate_body": "深紫胸甲",
        "/actions/cheesesmithing/crimson_cheese": "绛红奶酪",
        "/actions/cheesesmithing/crimson_boots": "绛红靴",
        "/actions/cheesesmithing/advanced_beacon": "进阶探照灯",
        "/actions/cheesesmithing/crimson_gauntlets": "绛红护手",
        "/actions/cheesesmithing/crimson_sword": "绛红剑",
        "/actions/cheesesmithing/crimson_brush": "绛红刷子",
        "/actions/cheesesmithing/crimson_shears": "绛红剪刀",
        "/actions/cheesesmithing/crimson_hatchet": "绛红斧头",
        "/actions/cheesesmithing/crimson_spear": "绛红长枪",
        "/actions/cheesesmithing/crimson_hammer": "绛红锤子",
        "/actions/cheesesmithing/crimson_chisel": "绛红凿子",
        "/actions/cheesesmithing/crimson_needle": "绛红针",
        "/actions/cheesesmithing/crimson_spatula": "绛红锅铲",
        "/actions/cheesesmithing/crimson_pot": "绛红壶",
        "/actions/cheesesmithing/crimson_mace": "绛红钉头锤",
        "/actions/cheesesmithing/crimson_alembic": "绛红蒸馏器",
        "/actions/cheesesmithing/crimson_enhancer": "绛红强化器",
        "/actions/cheesesmithing/crimson_helmet": "绛红头盔",
        "/actions/cheesesmithing/crimson_buckler": "绛红圆盾",
        "/actions/cheesesmithing/crimson_bulwark": "绛红重盾",
        "/actions/cheesesmithing/crimson_plate_legs": "绛红腿甲",
        "/actions/cheesesmithing/vision_helmet": "视觉头盔",
        "/actions/cheesesmithing/vision_shield": "视觉盾",
        "/actions/cheesesmithing/crimson_plate_body": "绛红胸甲",
        "/actions/cheesesmithing/rainbow_cheese": "彩虹奶酪",
        "/actions/cheesesmithing/rainbow_boots": "彩虹靴",
        "/actions/cheesesmithing/black_bear_shoes": "黑熊鞋",
        "/actions/cheesesmithing/grizzly_bear_shoes": "棕熊鞋",
        "/actions/cheesesmithing/polar_bear_shoes": "北极熊鞋",
        "/actions/cheesesmithing/rainbow_gauntlets": "彩虹护手",
        "/actions/cheesesmithing/rainbow_sword": "彩虹剑",
        "/actions/cheesesmithing/panda_gloves": "熊猫手套",
        "/actions/cheesesmithing/rainbow_brush": "彩虹刷子",
        "/actions/cheesesmithing/rainbow_shears": "彩虹剪刀",
        "/actions/cheesesmithing/rainbow_hatchet": "彩虹斧头",
        "/actions/cheesesmithing/rainbow_spear": "彩虹长枪",
        "/actions/cheesesmithing/rainbow_hammer": "彩虹锤子",
        "/actions/cheesesmithing/rainbow_chisel": "彩虹凿子",
        "/actions/cheesesmithing/rainbow_needle": "彩虹针",
        "/actions/cheesesmithing/rainbow_spatula": "彩虹锅铲",
        "/actions/cheesesmithing/rainbow_pot": "彩虹壶",
        "/actions/cheesesmithing/rainbow_mace": "彩虹钉头锤",
        "/actions/cheesesmithing/rainbow_alembic": "彩虹蒸馏器",
        "/actions/cheesesmithing/rainbow_enhancer": "彩虹强化器",
        "/actions/cheesesmithing/rainbow_helmet": "彩虹头盔",
        "/actions/cheesesmithing/rainbow_buckler": "彩虹圆盾",
        "/actions/cheesesmithing/rainbow_bulwark": "彩虹重盾",
        "/actions/cheesesmithing/rainbow_plate_legs": "彩虹腿甲",
        "/actions/cheesesmithing/rainbow_plate_body": "彩虹胸甲",
        "/actions/cheesesmithing/holy_cheese": "神圣奶酪",
        "/actions/cheesesmithing/holy_boots": "神圣靴",
        "/actions/cheesesmithing/expert_beacon": "专家探照灯",
        "/actions/cheesesmithing/holy_gauntlets": "神圣护手",
        "/actions/cheesesmithing/holy_sword": "神圣剑",
        "/actions/cheesesmithing/holy_brush": "神圣刷子",
        "/actions/cheesesmithing/holy_shears": "神圣剪刀",
        "/actions/cheesesmithing/holy_hatchet": "神圣斧头",
        "/actions/cheesesmithing/holy_spear": "神圣长枪",
        "/actions/cheesesmithing/holy_hammer": "神圣锤子",
        "/actions/cheesesmithing/holy_chisel": "神圣凿子",
        "/actions/cheesesmithing/holy_needle": "神圣针",
        "/actions/cheesesmithing/holy_spatula": "神圣锅铲",
        "/actions/cheesesmithing/holy_pot": "神圣壶",
        "/actions/cheesesmithing/holy_mace": "神圣钉头锤",
        "/actions/cheesesmithing/magnetic_gloves": "磁力手套",
        "/actions/cheesesmithing/stalactite_spear": "石钟长枪",
        "/actions/cheesesmithing/granite_bludgeon": "花岗岩大棒",
        "/actions/cheesesmithing/vampire_fang_dirk": "吸血鬼短剑",
        "/actions/cheesesmithing/werewolf_slasher": "狼人关刀",
        "/actions/cheesesmithing/holy_alembic": "神圣蒸馏器",
        "/actions/cheesesmithing/holy_enhancer": "神圣强化器",
        "/actions/cheesesmithing/holy_helmet": "神圣头盔",
        "/actions/cheesesmithing/holy_buckler": "神圣圆盾",
        "/actions/cheesesmithing/holy_bulwark": "神圣重盾",
        "/actions/cheesesmithing/holy_plate_legs": "神圣腿甲",
        "/actions/cheesesmithing/holy_plate_body": "神圣胸甲",
        "/actions/cheesesmithing/celestial_brush": "星空刷子",
        "/actions/cheesesmithing/celestial_shears": "星空剪刀",
        "/actions/cheesesmithing/celestial_hatchet": "星空斧头",
        "/actions/cheesesmithing/celestial_hammer": "星空锤子",
        "/actions/cheesesmithing/celestial_chisel": "星空凿子",
        "/actions/cheesesmithing/celestial_needle": "星空针",
        "/actions/cheesesmithing/celestial_spatula": "星空锅铲",
        "/actions/cheesesmithing/celestial_pot": "星空壶",
        "/actions/cheesesmithing/celestial_alembic": "星空蒸馏器",
        "/actions/cheesesmithing/celestial_enhancer": "星空强化器",
        "/actions/cheesesmithing/colossus_plate_body": "巨像胸甲",
        "/actions/cheesesmithing/colossus_plate_legs": "巨像腿甲",
        "/actions/cheesesmithing/demonic_plate_body": "恶魔胸甲",
        "/actions/cheesesmithing/demonic_plate_legs": "恶魔腿甲",
        "/actions/cheesesmithing/spiked_bulwark": "尖刺重盾",
        "/actions/cheesesmithing/pathbreaker_boots": "开路者靴",
        "/actions/cheesesmithing/dodocamel_gauntlets": "渡渡驼护手",
        "/actions/cheesesmithing/corsair_helmet": "掠夺者头盔",
        "/actions/cheesesmithing/knights_aegis": "骑士盾",
        "/actions/cheesesmithing/anchorbound_plate_legs": "锚定腿甲",
        "/actions/cheesesmithing/maelstrom_plate_legs": "怒涛腿甲",
        "/actions/cheesesmithing/griffin_bulwark": "狮鹫重盾",
        "/actions/cheesesmithing/furious_spear": "狂怒长枪",
        "/actions/cheesesmithing/chaotic_flail": "混沌连枷",
        "/actions/cheesesmithing/regal_sword": "君王之剑",
        "/actions/cheesesmithing/anchorbound_plate_body": "锚定胸甲",
        "/actions/cheesesmithing/maelstrom_plate_body": "怒涛胸甲",
        "/actions/cheesesmithing/pathbreaker_boots_refined": "开路者靴 ★",
        "/actions/cheesesmithing/dodocamel_gauntlets_refined": "渡渡驼护手 ★",
        "/actions/cheesesmithing/corsair_helmet_refined": "掠夺者头盔 ★",
        "/actions/cheesesmithing/knights_aegis_refined": "骑士盾 ★",
        "/actions/cheesesmithing/anchorbound_plate_legs_refined": "锚定腿甲 ★",
        "/actions/cheesesmithing/maelstrom_plate_legs_refined": "怒涛腿甲 ★",
        "/actions/cheesesmithing/griffin_bulwark_refined": "狮鹫重盾 ★",
        "/actions/cheesesmithing/furious_spear_refined": "狂怒长枪 ★",
        "/actions/cheesesmithing/chaotic_flail_refined": "混沌连枷 ★",
        "/actions/cheesesmithing/regal_sword_refined": "君王之剑 ★",
        "/actions/cheesesmithing/anchorbound_plate_body_refined": "锚定胸甲 ★",
        "/actions/cheesesmithing/maelstrom_plate_body_refined": "怒涛胸甲 ★",
        "/actions/crafting/lumber": "木板",
        "/actions/crafting/wooden_crossbow": "木弩",
        "/actions/crafting/wooden_water_staff": "木制水法杖",
        "/actions/crafting/basic_task_badge": "基础任务徽章",
        "/actions/crafting/advanced_task_badge": "高级任务徽章",
        "/actions/crafting/expert_task_badge": "专家任务徽章",
        "/actions/crafting/wooden_shield": "木盾",
        "/actions/crafting/wooden_nature_staff": "木制自然法杖",
        "/actions/crafting/wooden_bow": "木弓",
        "/actions/crafting/wooden_fire_staff": "木制火法杖",
        "/actions/crafting/birch_lumber": "白桦木板",
        "/actions/crafting/birch_crossbow": "桦木弩",
        "/actions/crafting/birch_water_staff": "桦木水法杖",
        "/actions/crafting/crushed_pearl": "珍珠碎片",
        "/actions/crafting/birch_shield": "桦木盾",
        "/actions/crafting/birch_nature_staff": "桦木自然法杖",
        "/actions/crafting/birch_bow": "桦木弓",
        "/actions/crafting/ring_of_gathering": "采集戒指",
        "/actions/crafting/birch_fire_staff": "桦木火法杖",
        "/actions/crafting/earrings_of_gathering": "采集耳环",
        "/actions/crafting/cedar_lumber": "雪松木板",
        "/actions/crafting/cedar_crossbow": "雪松弩",
        "/actions/crafting/cedar_water_staff": "雪松水法杖",
        "/actions/crafting/basic_milking_charm": "基础挤奶护符",
        "/actions/crafting/basic_foraging_charm": "基础采摘护符",
        "/actions/crafting/basic_woodcutting_charm": "基础伐木护符",
        "/actions/crafting/basic_cheesesmithing_charm": "基础奶酪锻造护符",
        "/actions/crafting/basic_crafting_charm": "基础制作护符",
        "/actions/crafting/basic_tailoring_charm": "基础缝纫护符",
        "/actions/crafting/basic_cooking_charm": "基础烹饪护符",
        "/actions/crafting/basic_brewing_charm": "基础冲泡护符",
        "/actions/crafting/basic_alchemy_charm": "基础炼金护符",
        "/actions/crafting/basic_enhancing_charm": "基础强化护符",
        "/actions/crafting/basic_torch": "基础火把",
        "/actions/crafting/cedar_shield": "雪松盾",
        "/actions/crafting/cedar_nature_staff": "雪松自然法杖",
        "/actions/crafting/cedar_bow": "雪松弓",
        "/actions/crafting/crushed_amber": "琥珀碎片",
        "/actions/crafting/cedar_fire_staff": "雪松火法杖",
        "/actions/crafting/ring_of_essence_find": "精华发现戒指",
        "/actions/crafting/earrings_of_essence_find": "精华发现耳环",
        "/actions/crafting/necklace_of_efficiency": "效率项链",
        "/actions/crafting/purpleheart_lumber": "紫心木板",
        "/actions/crafting/purpleheart_crossbow": "紫心弩",
        "/actions/crafting/purpleheart_water_staff": "紫心水法杖",
        "/actions/crafting/purpleheart_shield": "紫心盾",
        "/actions/crafting/purpleheart_nature_staff": "紫心自然法杖",
        "/actions/crafting/purpleheart_bow": "紫心弓",
        "/actions/crafting/advanced_milking_charm": "高级挤奶护符",
        "/actions/crafting/advanced_foraging_charm": "高级采摘护符",
        "/actions/crafting/advanced_woodcutting_charm": "高级伐木护符",
        "/actions/crafting/advanced_cheesesmithing_charm": "高级奶酪锻造护符",
        "/actions/crafting/advanced_crafting_charm": "高级制作护符",
        "/actions/crafting/advanced_tailoring_charm": "高级缝纫护符",
        "/actions/crafting/advanced_cooking_charm": "高级烹饪护符",
        "/actions/crafting/advanced_brewing_charm": "高级冲泡护符",
        "/actions/crafting/advanced_alchemy_charm": "高级炼金护符",
        "/actions/crafting/advanced_enhancing_charm": "高级强化护符",
        "/actions/crafting/advanced_stamina_charm": "高级耐力护符",
        "/actions/crafting/advanced_intelligence_charm": "高级智力护符",
        "/actions/crafting/advanced_attack_charm": "高级攻击护符",
        "/actions/crafting/advanced_defense_charm": "高级防御护符",
        "/actions/crafting/advanced_melee_charm": "高级近战护符",
        "/actions/crafting/advanced_ranged_charm": "高级远程护符",
        "/actions/crafting/advanced_magic_charm": "高级魔法护符",
        "/actions/crafting/crushed_garnet": "石榴石碎片",
        "/actions/crafting/crushed_jade": "翡翠碎片",
        "/actions/crafting/crushed_amethyst": "紫水晶碎片",
        "/actions/crafting/catalyst_of_coinification": "点金催化剂",
        "/actions/crafting/treant_shield": "树人盾",
        "/actions/crafting/purpleheart_fire_staff": "紫心火法杖",
        "/actions/crafting/ring_of_regeneration": "恢复戒指",
        "/actions/crafting/earrings_of_regeneration": "恢复耳环",
        "/actions/crafting/fighter_necklace": "战士项链",
        "/actions/crafting/ginkgo_lumber": "银杏木板",
        "/actions/crafting/ginkgo_crossbow": "银杏弩",
        "/actions/crafting/ginkgo_water_staff": "银杏水法杖",
        "/actions/crafting/ring_of_armor": "护甲戒指",
        "/actions/crafting/catalyst_of_decomposition": "分解催化剂",
        "/actions/crafting/advanced_torch": "进阶火把",
        "/actions/crafting/ginkgo_shield": "银杏盾",
        "/actions/crafting/earrings_of_armor": "护甲耳环",
        "/actions/crafting/ginkgo_nature_staff": "银杏自然法杖",
        "/actions/crafting/ranger_necklace": "射手项链",
        "/actions/crafting/ginkgo_bow": "银杏弓",
        "/actions/crafting/ring_of_resistance": "抗性戒指",
        "/actions/crafting/crushed_moonstone": "月亮石碎片",
        "/actions/crafting/ginkgo_fire_staff": "银杏火法杖",
        "/actions/crafting/earrings_of_resistance": "抗性耳环",
        "/actions/crafting/wizard_necklace": "巫师项链",
        "/actions/crafting/ring_of_rare_find": "稀有发现戒指",
        "/actions/crafting/expert_milking_charm": "专家挤奶护符",
        "/actions/crafting/expert_foraging_charm": "专家采摘护符",
        "/actions/crafting/expert_woodcutting_charm": "专家伐木护符",
        "/actions/crafting/expert_cheesesmithing_charm": "专家奶酪锻造护符",
        "/actions/crafting/expert_crafting_charm": "专家制作护符",
        "/actions/crafting/expert_tailoring_charm": "专家缝纫护符",
        "/actions/crafting/expert_cooking_charm": "专家烹饪护符",
        "/actions/crafting/expert_brewing_charm": "专家冲泡护符",
        "/actions/crafting/expert_alchemy_charm": "专家炼金护符",
        "/actions/crafting/expert_enhancing_charm": "专家强化护符",
        "/actions/crafting/expert_stamina_charm": "专家耐力护符",
        "/actions/crafting/expert_intelligence_charm": "专家智力护符",
        "/actions/crafting/expert_attack_charm": "专家攻击护符",
        "/actions/crafting/expert_defense_charm": "专家防御护符",
        "/actions/crafting/expert_melee_charm": "专家近战护符",
        "/actions/crafting/expert_ranged_charm": "专家远程护符",
        "/actions/crafting/expert_magic_charm": "专家魔法护符",
        "/actions/crafting/catalyst_of_transmutation": "转化催化剂",
        "/actions/crafting/earrings_of_rare_find": "稀有发现耳环",
        "/actions/crafting/necklace_of_wisdom": "经验项链",
        "/actions/crafting/redwood_lumber": "红杉木板",
        "/actions/crafting/redwood_crossbow": "红杉弩",
        "/actions/crafting/redwood_water_staff": "红杉水法杖",
        "/actions/crafting/redwood_shield": "红杉盾",
        "/actions/crafting/redwood_nature_staff": "红杉自然法杖",
        "/actions/crafting/redwood_bow": "红杉弓",
        "/actions/crafting/crushed_sunstone": "太阳石碎片",
        "/actions/crafting/chimerical_entry_key": "奇幻钥匙",
        "/actions/crafting/chimerical_chest_key": "奇幻宝箱钥匙",
        "/actions/crafting/eye_watch": "掌上监工",
        "/actions/crafting/watchful_relic": "警戒遗物",
        "/actions/crafting/redwood_fire_staff": "红杉火法杖",
        "/actions/crafting/ring_of_critical_strike": "暴击戒指",
        "/actions/crafting/mirror_of_protection": "保护之镜",
        "/actions/crafting/earrings_of_critical_strike": "暴击耳环",
        "/actions/crafting/necklace_of_speed": "速度项链",
        "/actions/crafting/arcane_lumber": "神秘木板",
        "/actions/crafting/arcane_crossbow": "神秘弩",
        "/actions/crafting/arcane_water_staff": "神秘水法杖",
        "/actions/crafting/master_milking_charm": "大师挤奶护符",
        "/actions/crafting/master_foraging_charm": "大师采摘护符",
        "/actions/crafting/master_woodcutting_charm": "大师伐木护符",
        "/actions/crafting/master_cheesesmithing_charm": "大师奶酪锻造护符",
        "/actions/crafting/master_crafting_charm": "大师制作护符",
        "/actions/crafting/master_tailoring_charm": "大师缝纫护符",
        "/actions/crafting/master_cooking_charm": "大师烹饪护符",
        "/actions/crafting/master_brewing_charm": "大师冲泡护符",
        "/actions/crafting/master_alchemy_charm": "大师炼金护符",
        "/actions/crafting/master_enhancing_charm": "大师强化护符",
        "/actions/crafting/master_stamina_charm": "大师耐力护符",
        "/actions/crafting/master_intelligence_charm": "大师智力护符",
        "/actions/crafting/master_attack_charm": "大师攻击护符",
        "/actions/crafting/master_defense_charm": "大师防御护符",
        "/actions/crafting/master_melee_charm": "大师近战护符",
        "/actions/crafting/master_ranged_charm": "大师远程护符",
        "/actions/crafting/master_magic_charm": "大师魔法护符",
        "/actions/crafting/sinister_entry_key": "阴森钥匙",
        "/actions/crafting/sinister_chest_key": "阴森宝箱钥匙",
        "/actions/crafting/expert_torch": "专家火把",
        "/actions/crafting/arcane_shield": "神秘盾",
        "/actions/crafting/arcane_nature_staff": "神秘自然法杖",
        "/actions/crafting/manticore_shield": "蝎狮盾",
        "/actions/crafting/arcane_bow": "神秘弓",
        "/actions/crafting/enchanted_entry_key": "秘法钥匙",
        "/actions/crafting/enchanted_chest_key": "秘法宝箱钥匙",
        "/actions/crafting/pirate_entry_key": "海盗钥匙",
        "/actions/crafting/pirate_chest_key": "海盗宝箱钥匙",
        "/actions/crafting/arcane_fire_staff": "神秘火法杖",
        "/actions/crafting/vampiric_bow": "吸血弓",
        "/actions/crafting/soul_hunter_crossbow": "灵魂猎手弩",
        "/actions/crafting/frost_staff": "冰霜法杖",
        "/actions/crafting/infernal_battlestaff": "炼狱法杖",
        "/actions/crafting/jackalope_staff": "鹿角兔之杖",
        "/actions/crafting/philosophers_ring": "贤者戒指",
        "/actions/crafting/crushed_philosophers_stone": "贤者之石碎片",
        "/actions/crafting/philosophers_earrings": "贤者耳环",
        "/actions/crafting/philosophers_necklace": "贤者项链",
        "/actions/crafting/bishops_codex": "主教法典",
        "/actions/crafting/cursed_bow": "咒怨之弓",
        "/actions/crafting/sundering_crossbow": "裂空之弩",
        "/actions/crafting/rippling_trident": "涟漪三叉戟",
        "/actions/crafting/blooming_trident": "绽放三叉戟",
        "/actions/crafting/blazing_trident": "炽焰三叉戟",
        "/actions/crafting/grandmaster_milking_charm": "宗师挤奶护符",
        "/actions/crafting/grandmaster_foraging_charm": "宗师采摘护符",
        "/actions/crafting/grandmaster_woodcutting_charm": "宗师伐木护符",
        "/actions/crafting/grandmaster_cheesesmithing_charm": "宗师奶酪锻造护符",
        "/actions/crafting/grandmaster_crafting_charm": "宗师制作护符",
        "/actions/crafting/grandmaster_tailoring_charm": "宗师缝纫护符",
        "/actions/crafting/grandmaster_cooking_charm": "宗师烹饪护符",
        "/actions/crafting/grandmaster_brewing_charm": "宗师冲泡护符",
        "/actions/crafting/grandmaster_alchemy_charm": "宗师炼金护符",
        "/actions/crafting/grandmaster_enhancing_charm": "宗师强化护符",
        "/actions/crafting/grandmaster_stamina_charm": "宗师耐力护符",
        "/actions/crafting/grandmaster_intelligence_charm": "宗师智力护符",
        "/actions/crafting/grandmaster_attack_charm": "宗师攻击护符",
        "/actions/crafting/grandmaster_defense_charm": "宗师防御护符",
        "/actions/crafting/grandmaster_melee_charm": "宗师近战护符",
        "/actions/crafting/grandmaster_ranged_charm": "宗师远程护符",
        "/actions/crafting/grandmaster_magic_charm": "宗师魔法护符",
        "/actions/crafting/philosophers_mirror": "贤者之镜",
        "/actions/crafting/bishops_codex_refined": "主教法典 ★",
        "/actions/crafting/cursed_bow_refined": "咒怨之弓 ★",
        "/actions/crafting/sundering_crossbow_refined": "裂空之弩 ★",
        "/actions/crafting/rippling_trident_refined": "涟漪三叉戟 ★",
        "/actions/crafting/blooming_trident_refined": "绽放三叉戟 ★",
        "/actions/crafting/blazing_trident_refined": "炽焰三叉戟 ★",
        "/actions/tailoring/rough_leather": "粗糙皮革",
        "/actions/tailoring/cotton_fabric": "棉花布料",
        "/actions/tailoring/rough_boots": "粗糙靴",
        "/actions/tailoring/cotton_boots": "棉靴",
        "/actions/tailoring/rough_bracers": "粗糙护腕",
        "/actions/tailoring/cotton_gloves": "棉手套",
        "/actions/tailoring/small_pouch": "小袋子",
        "/actions/tailoring/rough_hood": "粗糙兜帽",
        "/actions/tailoring/cotton_hat": "棉帽",
        "/actions/tailoring/rough_chaps": "粗糙皮裤",
        "/actions/tailoring/cotton_robe_bottoms": "棉袍裙",
        "/actions/tailoring/rough_tunic": "粗糙皮衣",
        "/actions/tailoring/cotton_robe_top": "棉袍服",
        "/actions/tailoring/reptile_leather": "爬行动物皮革",
        "/actions/tailoring/linen_fabric": "亚麻布料",
        "/actions/tailoring/reptile_boots": "爬行动物靴",
        "/actions/tailoring/linen_boots": "亚麻靴",
        "/actions/tailoring/reptile_bracers": "爬行动物护腕",
        "/actions/tailoring/linen_gloves": "亚麻手套",
        "/actions/tailoring/basic_shroud": "基础斗篷",
        "/actions/tailoring/reptile_hood": "爬行动物兜帽",
        "/actions/tailoring/linen_hat": "亚麻帽",
        "/actions/tailoring/reptile_chaps": "爬行动物皮裤",
        "/actions/tailoring/linen_robe_bottoms": "亚麻袍裙",
        "/actions/tailoring/medium_pouch": "中袋子",
        "/actions/tailoring/reptile_tunic": "爬行动物皮衣",
        "/actions/tailoring/linen_robe_top": "亚麻袍服",
        "/actions/tailoring/shoebill_shoes": "鲸头鹳鞋",
        "/actions/tailoring/gobo_leather": "哥布林皮革",
        "/actions/tailoring/bamboo_fabric": "竹子布料",
        "/actions/tailoring/gobo_boots": "哥布林靴",
        "/actions/tailoring/bamboo_boots": "竹靴",
        "/actions/tailoring/gobo_bracers": "哥布林护腕",
        "/actions/tailoring/bamboo_gloves": "竹手套",
        "/actions/tailoring/gobo_hood": "哥布林兜帽",
        "/actions/tailoring/bamboo_hat": "竹帽",
        "/actions/tailoring/gobo_chaps": "哥布林皮裤",
        "/actions/tailoring/bamboo_robe_bottoms": "竹袍裙",
        "/actions/tailoring/large_pouch": "大袋子",
        "/actions/tailoring/gobo_tunic": "哥布林皮衣",
        "/actions/tailoring/bamboo_robe_top": "竹袍服",
        "/actions/tailoring/marine_tunic": "海洋皮衣",
        "/actions/tailoring/marine_chaps": "航海皮裤",
        "/actions/tailoring/icy_robe_top": "冰霜袍服",
        "/actions/tailoring/icy_robe_bottoms": "冰霜袍裙",
        "/actions/tailoring/flaming_robe_top": "烈焰袍服",
        "/actions/tailoring/flaming_robe_bottoms": "烈焰袍裙",
        "/actions/tailoring/advanced_shroud": "进阶斗篷",
        "/actions/tailoring/beast_leather": "野兽皮革",
        "/actions/tailoring/silk_fabric": "丝绸",
        "/actions/tailoring/beast_boots": "野兽靴",
        "/actions/tailoring/silk_boots": "丝靴",
        "/actions/tailoring/beast_bracers": "野兽护腕",
        "/actions/tailoring/silk_gloves": "丝手套",
        "/actions/tailoring/collectors_boots": "收藏家靴",
        "/actions/tailoring/sighted_bracers": "瞄准护腕",
        "/actions/tailoring/beast_hood": "野兽兜帽",
        "/actions/tailoring/silk_hat": "丝帽",
        "/actions/tailoring/beast_chaps": "野兽皮裤",
        "/actions/tailoring/silk_robe_bottoms": "丝绸袍裙",
        "/actions/tailoring/centaur_boots": "半人马靴",
        "/actions/tailoring/sorcerer_boots": "巫师靴",
        "/actions/tailoring/giant_pouch": "巨大袋子",
        "/actions/tailoring/beast_tunic": "野兽皮衣",
        "/actions/tailoring/silk_robe_top": "丝绸袍服",
        "/actions/tailoring/red_culinary_hat": "红色厨师帽",
        "/actions/tailoring/luna_robe_top": "月神袍服",
        "/actions/tailoring/luna_robe_bottoms": "月神袍裙",
        "/actions/tailoring/umbral_leather": "暗影皮革",
        "/actions/tailoring/radiant_fabric": "光辉布料",
        "/actions/tailoring/umbral_boots": "暗影靴",
        "/actions/tailoring/radiant_boots": "光辉靴",
        "/actions/tailoring/umbral_bracers": "暗影护腕",
        "/actions/tailoring/radiant_gloves": "光辉手套",
        "/actions/tailoring/enchanted_gloves": "附魔手套",
        "/actions/tailoring/fluffy_red_hat": "蓬松红帽子",
        "/actions/tailoring/chrono_gloves": "时空手套",
        "/actions/tailoring/expert_shroud": "专家斗篷",
        "/actions/tailoring/umbral_hood": "暗影兜帽",
        "/actions/tailoring/radiant_hat": "光辉帽",
        "/actions/tailoring/umbral_chaps": "暗影皮裤",
        "/actions/tailoring/radiant_robe_bottoms": "光辉袍裙",
        "/actions/tailoring/umbral_tunic": "暗影皮衣",
        "/actions/tailoring/radiant_robe_top": "光辉袍服",
        "/actions/tailoring/revenant_chaps": "亡灵皮裤",
        "/actions/tailoring/griffin_chaps": "狮鹫皮裤",
        "/actions/tailoring/dairyhands_top": "挤奶工上衣",
        "/actions/tailoring/dairyhands_bottoms": "挤奶工下装",
        "/actions/tailoring/foragers_top": "采摘者上衣",
        "/actions/tailoring/foragers_bottoms": "采摘者下装",
        "/actions/tailoring/lumberjacks_top": "伐木工上衣",
        "/actions/tailoring/lumberjacks_bottoms": "伐木工下装",
        "/actions/tailoring/cheesemakers_top": "奶酪师上衣",
        "/actions/tailoring/cheesemakers_bottoms": "奶酪师下装",
        "/actions/tailoring/crafters_top": "工匠上衣",
        "/actions/tailoring/crafters_bottoms": "工匠下装",
        "/actions/tailoring/tailors_top": "裁缝上衣",
        "/actions/tailoring/tailors_bottoms": "裁缝下装",
        "/actions/tailoring/chefs_top": "厨师上衣",
        "/actions/tailoring/chefs_bottoms": "厨师下装",
        "/actions/tailoring/brewers_top": "饮品师上衣",
        "/actions/tailoring/brewers_bottoms": "饮品师下装",
        "/actions/tailoring/alchemists_top": "炼金师上衣",
        "/actions/tailoring/alchemists_bottoms": "炼金师下装",
        "/actions/tailoring/enhancers_top": "强化师上衣",
        "/actions/tailoring/enhancers_bottoms": "强化师下装",
        "/actions/tailoring/revenant_tunic": "亡灵皮衣",
        "/actions/tailoring/griffin_tunic": "狮鹫皮衣",
        "/actions/tailoring/gluttonous_pouch": "贪食之袋",
        "/actions/tailoring/guzzling_pouch": "暴饮之囊",
        "/actions/tailoring/pathfinder_boots": "探路者靴",
        "/actions/tailoring/pathseeker_boots": "寻路者靴",
        "/actions/tailoring/marksman_bracers": "神射护腕",
        "/actions/tailoring/acrobatic_hood": "杂技师兜帽",
        "/actions/tailoring/magicians_hat": "魔术师帽",
        "/actions/tailoring/kraken_chaps": "克拉肯皮裤",
        "/actions/tailoring/royal_water_robe_bottoms": "皇家水系袍裙",
        "/actions/tailoring/royal_nature_robe_bottoms": "皇家自然系袍裙",
        "/actions/tailoring/royal_fire_robe_bottoms": "皇家火系袍裙",
        "/actions/tailoring/kraken_tunic": "克拉肯皮衣",
        "/actions/tailoring/royal_water_robe_top": "皇家水系袍服",
        "/actions/tailoring/royal_nature_robe_top": "皇家自然系袍服",
        "/actions/tailoring/royal_fire_robe_top": "皇家火系袍服",
        "/actions/tailoring/gatherer_cape_refined": "采集者披风 ★",
        "/actions/tailoring/artificer_cape_refined": "工匠披风 ★",
        "/actions/tailoring/culinary_cape_refined": "厨师披风 ★",
        "/actions/tailoring/chance_cape_refined": "机缘披风 ★",
        "/actions/tailoring/chimerical_quiver_refined": "奇幻箭袋 ★",
        "/actions/tailoring/sinister_cape_refined": "阴森披风 ★",
        "/actions/tailoring/enchanted_cloak_refined": "秘法披风 ★",
        "/actions/tailoring/pathfinder_boots_refined": "探路者靴 ★",
        "/actions/tailoring/pathseeker_boots_refined": "寻路者靴 ★",
        "/actions/tailoring/marksman_bracers_refined": "神射护腕 ★",
        "/actions/tailoring/acrobatic_hood_refined": "杂技师兜帽 ★",
        "/actions/tailoring/magicians_hat_refined": "魔术师帽 ★",
        "/actions/tailoring/kraken_chaps_refined": "克拉肯皮裤 ★",
        "/actions/tailoring/royal_water_robe_bottoms_refined": "皇家水系袍裙 ★",
        "/actions/tailoring/royal_nature_robe_bottoms_refined": "皇家自然系袍裙 ★",
        "/actions/tailoring/royal_fire_robe_bottoms_refined": "皇家火系袍裙 ★",
        "/actions/tailoring/kraken_tunic_refined": "克拉肯皮衣 ★",
        "/actions/tailoring/royal_water_robe_top_refined": "皇家水系袍服 ★",
        "/actions/tailoring/royal_nature_robe_top_refined": "皇家自然系袍服 ★",
        "/actions/tailoring/royal_fire_robe_top_refined": "皇家火系袍服 ★",
        "/actions/cooking/donut": "甜甜圈",
        "/actions/cooking/cupcake": "纸杯蛋糕",
        "/actions/cooking/gummy": "软糖",
        "/actions/cooking/yogurt": "酸奶",
        "/actions/cooking/blueberry_donut": "蓝莓甜甜圈",
        "/actions/cooking/blueberry_cake": "蓝莓蛋糕",
        "/actions/cooking/apple_gummy": "苹果软糖",
        "/actions/cooking/apple_yogurt": "苹果酸奶",
        "/actions/cooking/blackberry_donut": "黑莓甜甜圈",
        "/actions/cooking/blackberry_cake": "黑莓蛋糕",
        "/actions/cooking/orange_gummy": "橙子软糖",
        "/actions/cooking/orange_yogurt": "橙子酸奶",
        "/actions/cooking/basic_food_crate": "基础食物箱",
        "/actions/cooking/strawberry_donut": "草莓甜甜圈",
        "/actions/cooking/strawberry_cake": "草莓蛋糕",
        "/actions/cooking/plum_gummy": "李子软糖",
        "/actions/cooking/plum_yogurt": "李子酸奶",
        "/actions/cooking/mooberry_donut": "哞莓甜甜圈",
        "/actions/cooking/mooberry_cake": "哞莓蛋糕",
        "/actions/cooking/peach_gummy": "桃子软糖",
        "/actions/cooking/peach_yogurt": "桃子酸奶",
        "/actions/cooking/advanced_food_crate": "进阶食物箱",
        "/actions/cooking/marsberry_donut": "火星莓甜甜圈",
        "/actions/cooking/marsberry_cake": "火星莓蛋糕",
        "/actions/cooking/dragon_fruit_gummy": "火龙果软糖",
        "/actions/cooking/dragon_fruit_yogurt": "火龙果酸奶",
        "/actions/cooking/spaceberry_donut": "太空莓甜甜圈",
        "/actions/cooking/spaceberry_cake": "太空莓蛋糕",
        "/actions/cooking/star_fruit_gummy": "杨桃软糖",
        "/actions/cooking/star_fruit_yogurt": "杨桃酸奶",
        "/actions/cooking/expert_food_crate": "专家食物箱",
        "/actions/brewing/milking_tea": "挤奶茶",
        "/actions/brewing/stamina_coffee": "耐力咖啡",
        "/actions/brewing/foraging_tea": "采摘茶",
        "/actions/brewing/intelligence_coffee": "智力咖啡",
        "/actions/brewing/gathering_tea": "采集茶",
        "/actions/brewing/woodcutting_tea": "伐木茶",
        "/actions/brewing/cooking_tea": "烹饪茶",
        "/actions/brewing/defense_coffee": "防御咖啡",
        "/actions/brewing/brewing_tea": "冲泡茶",
        "/actions/brewing/attack_coffee": "攻击咖啡",
        "/actions/brewing/gourmet_tea": "美食茶",
        "/actions/brewing/alchemy_tea": "炼金茶",
        "/actions/brewing/enhancing_tea": "强化茶",
        "/actions/brewing/cheesesmithing_tea": "奶酪锻造茶",
        "/actions/brewing/melee_coffee": "近战咖啡",
        "/actions/brewing/basic_tea_crate": "基础茶叶箱",
        "/actions/brewing/basic_coffee_crate": "基础咖啡箱",
        "/actions/brewing/crafting_tea": "制作茶",
        "/actions/brewing/ranged_coffee": "远程咖啡",
        "/actions/brewing/wisdom_tea": "经验茶",
        "/actions/brewing/wisdom_coffee": "经验咖啡",
        "/actions/brewing/tailoring_tea": "缝纫茶",
        "/actions/brewing/magic_coffee": "魔法咖啡",
        "/actions/brewing/super_milking_tea": "超级挤奶茶",
        "/actions/brewing/super_stamina_coffee": "超级耐力咖啡",
        "/actions/brewing/super_foraging_tea": "超级采摘茶",
        "/actions/brewing/super_intelligence_coffee": "超级智力咖啡",
        "/actions/brewing/processing_tea": "加工茶",
        "/actions/brewing/lucky_coffee": "幸运咖啡",
        "/actions/brewing/super_woodcutting_tea": "超级伐木茶",
        "/actions/brewing/super_cooking_tea": "超级烹饪茶",
        "/actions/brewing/super_defense_coffee": "超级防御咖啡",
        "/actions/brewing/advanced_tea_crate": "进阶茶叶箱",
        "/actions/brewing/advanced_coffee_crate": "进阶咖啡箱",
        "/actions/brewing/super_brewing_tea": "超级冲泡茶",
        "/actions/brewing/ultra_milking_tea": "究极挤奶茶",
        "/actions/brewing/super_attack_coffee": "超级攻击咖啡",
        "/actions/brewing/ultra_stamina_coffee": "究极耐力咖啡",
        "/actions/brewing/efficiency_tea": "效率茶",
        "/actions/brewing/swiftness_coffee": "迅捷咖啡",
        "/actions/brewing/super_alchemy_tea": "超级炼金茶",
        "/actions/brewing/super_enhancing_tea": "超级强化茶",
        "/actions/brewing/ultra_foraging_tea": "究极采摘茶",
        "/actions/brewing/ultra_intelligence_coffee": "究极智力咖啡",
        "/actions/brewing/channeling_coffee": "吟唱咖啡",
        "/actions/brewing/super_cheesesmithing_tea": "超级奶酪锻造茶",
        "/actions/brewing/ultra_woodcutting_tea": "究极伐木茶",
        "/actions/brewing/super_melee_coffee": "超级近战咖啡",
        "/actions/brewing/artisan_tea": "工匠茶",
        "/actions/brewing/super_crafting_tea": "超级制作茶",
        "/actions/brewing/ultra_cooking_tea": "究极烹饪茶",
        "/actions/brewing/super_ranged_coffee": "超级远程咖啡",
        "/actions/brewing/ultra_defense_coffee": "究极防御咖啡",
        "/actions/brewing/catalytic_tea": "催化茶",
        "/actions/brewing/critical_coffee": "暴击咖啡",
        "/actions/brewing/super_tailoring_tea": "超级缝纫茶",
        "/actions/brewing/ultra_brewing_tea": "究极冲泡茶",
        "/actions/brewing/super_magic_coffee": "超级魔法咖啡",
        "/actions/brewing/ultra_attack_coffee": "究极攻击咖啡",
        "/actions/brewing/blessed_tea": "福气茶",
        "/actions/brewing/ultra_alchemy_tea": "究极炼金茶",
        "/actions/brewing/ultra_enhancing_tea": "究极强化茶",
        "/actions/brewing/expert_tea_crate": "专家茶叶箱",
        "/actions/brewing/expert_coffee_crate": "专家咖啡箱",
        "/actions/brewing/ultra_cheesesmithing_tea": "究极奶酪锻造茶",
        "/actions/brewing/ultra_melee_coffee": "究极近战咖啡",
        "/actions/brewing/ultra_crafting_tea": "究极制作茶",
        "/actions/brewing/ultra_ranged_coffee": "究极远程咖啡",
        "/actions/brewing/ultra_tailoring_tea": "究极缝纫茶",
        "/actions/brewing/ultra_magic_coffee": "究极魔法咖啡",
        "/actions/alchemy/coinify": "点金",
        "/actions/alchemy/transmute": "转化",
        "/actions/alchemy/decompose": "分解",
        "/actions/alchemy/unrefine": "解精炼",
        "/actions/enhancing/enhance": "强化",
        "/actions/combat/fly": "苍蝇",
        "/actions/combat/rat": "杰瑞",
        "/actions/combat/skunk": "臭鼬",
        "/actions/combat/porcupine": "豪猪",
        "/actions/combat/slimy": "史莱姆",
        "/actions/combat/smelly_planet": "臭臭星球",
        "/actions/combat/frog": "青蛙",
        "/actions/combat/snake": "蛇",
        "/actions/combat/swampy": "沼泽虫",
        "/actions/combat/alligator": "夏洛克",
        "/actions/combat/swamp_planet": "沼泽星球",
        "/actions/combat/sea_snail": "蜗牛",
        "/actions/combat/crab": "螃蟹",
        "/actions/combat/aquahorse": "水马",
        "/actions/combat/nom_nom": "咬咬鱼",
        "/actions/combat/turtle": "忍者龟",
        "/actions/combat/aqua_planet": "海洋星球",
        "/actions/combat/jungle_sprite": "丛林精灵",
        "/actions/combat/myconid": "蘑菇人",
        "/actions/combat/treant": "树人",
        "/actions/combat/centaur_archer": "半人马弓箭手",
        "/actions/combat/jungle_planet": "丛林星球",
        "/actions/combat/gobo_stabby": "刺刺",
        "/actions/combat/gobo_slashy": "砍砍",
        "/actions/combat/gobo_smashy": "锤锤",
        "/actions/combat/gobo_shooty": "咻咻",
        "/actions/combat/gobo_boomy": "轰轰",
        "/actions/combat/gobo_planet": "哥布林星球",
        "/actions/combat/eye": "独眼",
        "/actions/combat/eyes": "叠眼",
        "/actions/combat/veyes": "复眼",
        "/actions/combat/planet_of_the_eyes": "眼球星球",
        "/actions/combat/novice_sorcerer": "新手巫师",
        "/actions/combat/ice_sorcerer": "冰霜巫师",
        "/actions/combat/flame_sorcerer": "火焰巫师",
        "/actions/combat/elementalist": "元素法师",
        "/actions/combat/sorcerers_tower": "巫师之塔",
        "/actions/combat/gummy_bear": "软糖熊",
        "/actions/combat/panda": "熊猫",
        "/actions/combat/black_bear": "黑熊",
        "/actions/combat/grizzly_bear": "棕熊",
        "/actions/combat/polar_bear": "北极熊",
        "/actions/combat/bear_with_it": "熊熊星球",
        "/actions/combat/magnetic_golem": "磁力魔像",
        "/actions/combat/stalactite_golem": "钟乳石魔像",
        "/actions/combat/granite_golem": "花岗岩魔像",
        "/actions/combat/golem_cave": "魔像洞穴",
        "/actions/combat/zombie": "僵尸",
        "/actions/combat/vampire": "吸血鬼",
        "/actions/combat/werewolf": "狼人",
        "/actions/combat/twilight_zone": "暮光之地",
        "/actions/combat/abyssal_imp": "深渊小鬼",
        "/actions/combat/soul_hunter": "灵魂猎手",
        "/actions/combat/infernal_warlock": "地狱术士",
        "/actions/combat/infernal_abyss": "地狱深渊",
        "/actions/combat/chimerical_den": "奇幻洞穴",
        "/actions/combat/sinister_circus": "阴森马戏团",
        "/actions/combat/enchanted_fortress": "秘法要塞",
        "/actions/combat/pirate_cove": "海盗基地",
        "/actions/labyrinth/explore": "探索迷宫",
        "/actions/special/party_ready": "队伍准备就绪"
      },
      "actionCategoryNames": {
        "/action_categories/milking/cows": "奶牛",
        "/action_categories/foraging/farmland": "翠野农场",
        "/action_categories/foraging/shimmering_lake": "波光湖泊",
        "/action_categories/foraging/misty_forest": "迷雾森林",
        "/action_categories/foraging/burble_beach": "深紫沙滩",
        "/action_categories/foraging/silly_cow_valley": "傻牛山谷",
        "/action_categories/foraging/olympus_mons": "奥林匹斯山",
        "/action_categories/foraging/asteroid_belt": "小行星带",
        "/action_categories/woodcutting/trees": "树",
        "/action_categories/cheesesmithing/material": "材料",
        "/action_categories/cheesesmithing/tool": "工具",
        "/action_categories/cheesesmithing/main_hand": "主手",
        "/action_categories/cheesesmithing/two_hand": "双手",
        "/action_categories/cheesesmithing/off_hand": "副手",
        "/action_categories/cheesesmithing/feet": "脚部",
        "/action_categories/cheesesmithing/hands": "手部",
        "/action_categories/cheesesmithing/head": "头部",
        "/action_categories/cheesesmithing/legs": "腿部",
        "/action_categories/cheesesmithing/body": "身体",
        "/action_categories/cheesesmithing/labyrinth": "迷宫",
        "/action_categories/crafting/lumber": "木板",
        "/action_categories/crafting/crossbow": "弩",
        "/action_categories/crafting/bow": "弓",
        "/action_categories/crafting/staff": "法杖",
        "/action_categories/crafting/off_hand": "副手",
        "/action_categories/crafting/ring": "戒指",
        "/action_categories/crafting/earrings": "耳环",
        "/action_categories/crafting/neck": "项链",
        "/action_categories/crafting/charm": "护符",
        "/action_categories/crafting/trinket": "饰品",
        "/action_categories/crafting/special": "特殊",
        "/action_categories/crafting/labyrinth": "迷宫",
        "/action_categories/crafting/dungeon_keys": "地下城钥匙",
        "/action_categories/tailoring/material": "材料",
        "/action_categories/tailoring/feet": "脚部",
        "/action_categories/tailoring/hands": "手部",
        "/action_categories/tailoring/head": "头部",
        "/action_categories/tailoring/legs": "腿部",
        "/action_categories/tailoring/body": "身体",
        "/action_categories/tailoring/pouch": "袋子",
        "/action_categories/tailoring/back": "背部",
        "/action_categories/tailoring/labyrinth": "迷宫",
        "/action_categories/cooking/instant_heal": "即时回血",
        "/action_categories/cooking/heal_over_time": "持续回血",
        "/action_categories/cooking/instant_mana": "即时回蓝",
        "/action_categories/cooking/mana_over_time": "持续回蓝",
        "/action_categories/cooking/labyrinth": "迷宫",
        "/action_categories/brewing/tea": "茶",
        "/action_categories/brewing/coffee": "咖啡",
        "/action_categories/brewing/labyrinth": "迷宫",
        "/action_categories/alchemy/alchemy": "炼金",
        "/action_categories/enhancing/enhance": "强化",
        "/action_categories/combat/smelly_planet": "臭臭星球",
        "/action_categories/combat/swamp_planet": "沼泽星球",
        "/action_categories/combat/aqua_planet": "海洋星球",
        "/action_categories/combat/jungle_planet": "丛林星球",
        "/action_categories/combat/gobo_planet": "哥布林星球",
        "/action_categories/combat/planet_of_the_eyes": "眼球星球",
        "/action_categories/combat/sorcerers_tower": "巫师之塔",
        "/action_categories/combat/bear_with_it": "熊熊星球",
        "/action_categories/combat/golem_cave": "魔像洞穴",
        "/action_categories/combat/twilight_zone": "暮光之地",
        "/action_categories/combat/infernal_abyss": "地狱深渊",
        "/action_categories/combat/dungeons": "地下城",
        "/action_categories/labyrinth/explore": "迷宫"
      }
    };

    /**
     * 新增：国际化辅助函数
     * 根据当前游戏语言设置返回对应文本
     */
    function t(zh, en) {
      return globals.isZHInGameSetting ? zh : en;
    }
    function getItemName(itemHrid) {
      if (globals.isZHInGameSetting) return ZHitemNames[itemHrid];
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
      if (globals.isZHInGameSetting) return ZHActionNames[cleanHrid] || globals.initClientData_actionDetailMap[cleanHrid]?.name || cleanHrid;else return globals.initClientData_actionDetailMap[cleanHrid]?.name || cleanHrid;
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
    }) {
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

      for (const drop of dropTable) {
        const valuation = getItemValuation(drop.itemHrid, marketJson);
        const rawBaseCount = (drop.minCount + drop.maxCount) / 2 * drop.dropRate;
        const baseCount = rawBaseCount * gatheringMultiplier;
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
    const _spriteFallbacks = {
      'misc_sprite': '/static/media/misc_sprite.6b3198dc.svg',
      'items_sprite': '/static/media/items_sprite.9c39e2ec.svg',
      'actions_sprite': '/static/media/actions_sprite.e6388cbc.svg'
    };
    function getSpriteUrl(spriteName, iconId) {
      const cached = _spriteUrlCache.get(spriteName);
      const now = Date.now();
      // 已成功解析真实路径时永久复用缓存；未解析（兜底态）在 3 秒内不再重复扫描 DOM
      if (cached && (cached.resolved || now - cached.checkedAt < 3000)) {
        return iconId ? `${cached.url}#${iconId}` : cached.url;
      }
      let spriteUrl = null;

      // 1. 遍历 DOM 中的所有 <use> 节点，兼容 SVGAnimatedString (use.href.baseVal) 和常规属性
      if (typeof document !== 'undefined') {
        const useElements = document.querySelectorAll('use');
        for (const use of useElements) {
          const href = use.href && use.href.baseVal || use.getAttribute('href') || use.getAttribute('xlink:href') || '';
          if (href.includes(spriteName)) {
            spriteUrl = href.split('#')[0];
            break;
          }
        }
      }

      // 2. 若 DOM 中未能捕获，尝试从 Performance API 资源列表中寻找对应的 SVG 请求路径
      if (!spriteUrl && typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') {
        try {
          const resources = performance.getEntriesByType('resource');
          for (const res of resources) {
            if (res.name && res.name.includes(spriteName)) {
              const url = new URL(res.name);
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
      if (globals.initClientData_itemDetailMap[`/items/${iconId}`]) return getSpriteUrl('items_sprite', iconId);
      return getSpriteUrl('actions_sprite', iconId);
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
    function getMwiObj() {
      try {
        if (typeof mwi !== "undefined") return mwi;
        return null;
      } catch (e) {
        return null;
      }
    }

    // 完整的物品名称翻译
    const ZHitemNames = zhTranslation.itemNames;

    // 完整的动作名称翻译
    const ZHActionNames = zhTranslation.actionNames;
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
        // 在更新新数据前，先保存当前数据作为历史快照
        if (globals.medianMarketJson?.update) {
          globals.medianMarketJson.update(this._market);
        }
        const time = marketJson.time;
        for (const [name, item] of Object.entries(this._market)) {
          if (item.time > time) continue;
          const hrid = this.name2Hrid[name];
          const newPrice = marketJson?.market?.[hrid];
          const level0 = newPrice ? newPrice["0"] : null;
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
        this.processing = 0; // "Chance to instantly convert gathered resource into processed material"
        this.rare_find = 0; // "Increases rare item drop rate"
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
              buff.wisdom += boostVal * 100;
              break;
            case "/buff_types/processing":
              buff.processing += boostVal * 100;
              break;
            case "/buff_types/rare_find":
              buff.rare_find += boostVal * 100;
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

      /**
       * 从指定装配的 wearableMap 中解析装备属性与 Buff 加成
       * @param {Object} wearableMap 
       * @param {string} actionTypeHrid 例如 "/action_types/woodcutting"
       */
      parseLoadoutEquipment(wearableMap, actionTypeHrid) {
        let skillKey = '';
        if (actionTypeHrid) {
          skillKey = actionTypeHrid.replace('/action_types/', '').replace('/actions/', '').split('/')[0];
        }
        const buff = new Buff();
        let totalSpeed = 0;
        let totalDrinkConcentration = 0;
        if (!wearableMap || typeof wearableMap !== 'object') {
          return {
            buff,
            totalSpeed,
            totalDrinkConcentration
          };
        }
        let entries = [];
        if (wearableMap instanceof Map) {
          entries = [...wearableMap.entries()];
        } else if (typeof wearableMap === 'object') {
          entries = Object.entries(wearableMap);
        }
        const lSkill = (skillKey || '').toLowerCase();
        const isGatheringSkill = lSkill === 'milking' || lSkill === 'foraging' || lSkill === 'woodcutting';
        const isGourmetSkill = lSkill === 'cooking' || lSkill === 'brewing';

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
          const enhanceMultiplier = globals.itemEnhanceLevelToBuffBonusMap && globals.itemEnhanceLevelToBuffBonusMap[enhanceLevel] !== undefined ? globals.itemEnhanceLevelToBuffBonusMap[enhanceLevel] / 2 : enhanceLevel;
          const allKeys = new Set([...Object.keys(baseStats), ...Object.keys(bonusStats)]);
          for (const key of allKeys) {
            const statVal = (baseStats[key] || 0) + (bonusStats[key] || 0) * enhanceMultiplier;
            if (!statVal) continue;
            const lkey = key.toLowerCase();

            // 1. 暴饮加成
            if (lkey === 'drinkconcentration') {
              totalDrinkConcentration += statVal;
            }
            // 2. 动作速度 (严格排除任务速度、战斗攻速/施法速度和其它技能速度)
            else if (lkey === `${lSkill}speed` || lkey === 'skillingspeed' || lkey === 'actionspeed') {
              totalSpeed += statVal;
            }
            // 3. 效率
            else if (lkey === `${lSkill}efficiency` || lkey === 'skillingefficiency' || lkey === 'actionefficiency' || lkey === 'efficiency') {
              buff.efficiency += statVal * 100;
            }
            // 4. 经验/智慧 (严格排除战斗经验 combatExperience)
            else if (lkey === `${lSkill}wisdom` || lkey === `${lSkill}experience` || lkey === `${lSkill}exp` || lkey === 'skillingwisdom' || lkey === 'skillingexperience' || lkey === 'actionwisdom' || lkey === 'actionexperience' || lkey === 'wisdom' || lkey === 'experience') {
              buff.wisdom += statVal * 100;
            }
            // 5. 采集 (限定只有挤奶、采摘、伐木) 与 美食 (限定只有烹饪、冲泡)
            else if (isGatheringSkill && (lkey === `${lSkill}gathering` || lkey === `${lSkill}gather` || lkey === `${lSkill}quantity` || lkey === 'skillinggathering' || lkey === 'actiongathering' || lkey === 'gathering' || lkey === 'skillinggather' || lkey === 'gather' || lkey.includes('gathering')) || isGourmetSkill && (lkey === `${lSkill}gourmet` || lkey === 'skillinggourmet' || lkey === 'actiongourmet' || lkey === 'gourmet' || lkey.includes('gourmet'))) {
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

          // 解析装备附带的特殊/非战斗 Buff
          const specialBuffs = item.equipmentDetail.specialBuffs || item.equipmentDetail.noncombatBuffs || item.equipmentDetail.buffs;
          if (Array.isArray(specialBuffs) && specialBuffs.length > 0) {
            const bonusBuff = Buff.fromBuffs(specialBuffs);
            for (const k in bonusBuff) {
              if (typeof bonusBuff[k] === 'number') {
                if (k === 'gathering') {
                  if (isGatheringSkill || isGourmetSkill) {
                    buff[k] = (buff[k] || 0) + bonusBuff[k];
                  }
                } else {
                  buff[k] = (buff[k] || 0) + bonusBuff[k];
                }
              }
            }
          }
        }
        for (const key in buff) {
          if (typeof buff[key] === 'number') {
            buff[key] = Math.round((buff[key] + Number.EPSILON) * 100) / 100;
          }
        }
        return {
          buff,
          totalSpeed,
          totalDrinkConcentration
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
          list = getFromMap(mwiObj?.game?.state?.actionTypeDrinkSlotsMap);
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

    function ProfitCaculation(action, marketJson, simulateScrolls = false) {
      const isProduction = action.inputItems?.length > 0;
      const actionHrid = action.hrid;
      const actionType = action.actionTypeHrid || action.type || (action.hrid ? `/action_types/${action.hrid.split('/')[2]}` : '');
      const buyMode = globals.profitSettings.materialPriceMode || 'bid';
      const sellMode = globals.profitSettings.productPriceMode || 'ask';

      // 检查当前动作分类是否配置了指定装配模拟 (Loadout Simulation)
      let selectedLoadout = null;
      const selectedLoadoutId = globals.profitSettings?.actionTypeLoadoutMap?.[actionType];
      if (selectedLoadoutId) {
        try {
          const mwiObj = typeof getMwiObj === 'function' ? getMwiObj() : window.getMwiObj?.();
          const memMap = mwiObj?.game?.state?.characterLoadoutMap || mwiObj?.game?.state?.actionPresetsMap;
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
        let teaBuffs = Object.assign(new Buff(), buffs.getTeaBuffs(actionType));
        let drinksList = getCurrentDrinkSlots(actionType);
        if (selectedLoadout) {
          // 1. 从指定装配中解析装备属性与 Buff
          const parsedEq = buffs.parseLoadoutEquipment(selectedLoadout.wearableMap, actionType);
          equipmentBuff = parsedEq.buff;
          equipmentBuff.action_speed = parsedEq.totalSpeed * 100 + (parsedEq.buff.action_speed || 0);
          if (parsedEq.totalDrinkConcentration > 0) {
            drinkConcentrationRate = parsedEq.totalDrinkConcentration;
          }

          // 2. 从指定装配中解析茶水 Buff (若装配中茶水为空，则自动回退至当前行动配置的茶水)
          const hasLoadoutDrinks = Array.isArray(selectedLoadout.drinkItemHrids) && selectedLoadout.drinkItemHrids.some(h => !!h);
          if (hasLoadoutDrinks) {
            const parsedDrinks = buffs.parseLoadoutDrinks(selectedLoadout.drinkItemHrids, actionType, drinkConcentrationRate);
            teaBuffs = parsedDrinks.buff;
            drinksList = parsedDrinks.drinksList;
          }
        } else if (drinksList.length > 0) {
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

        // 茶(饮品)效率和支出计算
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

        baseCtx = {
          equipmentBuff,
          teaBuffs,
          drinksList,
          drinkItems,
          drinksConsumedHourAskPrice,
          communityBuff,
          achievementBuff,
          personalBuff,
          mooPassBuff,
          guildBuff,
          houseBuff,
          drinkConcentrationRate
        };
        baseBuffCache.set(baseCacheKey, baseCtx);
      }
      const {
        equipmentBuff,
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
        drinkConcentrationRate
      } = baseCtx;
      const scrollSimulation = simulateScrolls ? applyScrollSimulation(actualPersonalBuff, actionType) : { buff: actualPersonalBuff, missing: [] };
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
            itemHrid: action.upgradeItemHrid,
            name: getItemName(action.upgradeItemHrid),
            ...(valuation || {}),
            count: 1
          };
          inputItems.push(upgradedItem);
        }

        // 催化剂期望成本 (催化剂仅在动作成功时被消耗)
        if (isAlchemy && catalystHrid) {
          const catValuation = getItemValuation(catalystHrid, marketJson);
          totalResourcesPricePerAction.ask += (catValuation?.ask || 0) * alchemySuccessRate;
          totalResourcesPricePerAction.bid += (catValuation?.bid || 0) * alchemySuccessRate;
          inputItems.push({
            name: catalystName,
            itemHrid: catalystHrid,
            count: alchemySuccessRate,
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
        const taskSpeedVal = globals.initCharacterData_noncombatStats?.taskSpeed || 0;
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
      // 2. 计算总 Wisdom 加成 (加法堆叠)
      const totalWisdomBuff = (teaBuffs.wisdom || 0) + (communityBuff.wisdom || 0) + (equipmentBuff.wisdom || 0) + (houseBuff.wisdom || 0) + (achievementBuff.wisdom || 0) + (personalBuff.wisdom || 0) + (mooPassBuff.wisdom || 0) + (guildBuff.wisdom || 0);

      // 3. 计算单次动作经验值 (炼金失败获得 10% 经验)
      const expPerAction = isAlchemy ? Math.round((alchemySuccessRate * baseExpGain + (1 - alchemySuccessRate) * 0.1 * baseExpGain) * (1 + totalWisdomBuff / 100) * 10) / 10 : Math.round((1 + totalWisdomBuff / 100) * baseExpGain * 10) / 10;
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
      if (isProduction) {
        // 烹饪和冲泡技能支持美食(Gourmet)额外免费产出，炼金应用成功率期望产出，其他制造业产出固定为 100%
        const isGourmetSkill = actionType === '/action_types/cooking' || actionType === '/action_types/brewing';
        productionQuantityBuf = isGourmetSkill ? (100 + teaBuffs.gathering + (equipmentBuff.gathering || 0) + communityBuff.gathering + achievementBuff.gathering + personalBuff.gathering + guildBuff.gathering) / 100 : isAlchemy ? alchemySuccessRate : 1.0;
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
            itemHrid: output.itemHrid,
            name: getItemName(output.itemHrid),
            ...valuation,
            count: countWithMultiplier
          });
        }
      } else {
        const totalProcessingBuff = (teaBuffs.processing || 0) + (equipmentBuff.processing || 0) + (guildBuff.processing || 0) + (communityBuff.processing || 0) + (houseBuff.processing || 0) + (achievementBuff.processing || 0) + (personalBuff.processing || 0);
        const totalGatheringBuff = (teaBuffs.gathering || 0) + (equipmentBuff.gathering || 0) + (communityBuff.gathering || 0) + (achievementBuff.gathering || 0) + (personalBuff.gathering || 0) + (houseBuff.gathering || 0) + (guildBuff.gathering || 0);
        const dropInfo = getDropTableInfomation(action.dropTable, marketJson, totalProcessingBuff, totalGatheringBuff);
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
      const essenceOutputValuationPerAction = Array.isArray(action?.essenceDropTable) ? getDropTableInfomation(action.essenceDropTable, marketJson) : {
        ask: 0,
        bid: 0
      };
      if (essenceOutputValuationPerAction.dropItems) {
        const quantityBuf = (100 + equipmentBuff.essence_find + guildBuff.essence_find) / 100;
        essenceOutputValuationPerAction.ask *= quantityBuf;
        essenceOutputValuationPerAction.bid *= quantityBuf;
        essenceOutputValuationPerAction.dropItems.forEach(item => item.count *= quantityBuf);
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
        rareOutputValuationPerAction.dropItems.forEach(item => item.count *= quantityBuf);
        outputItems.push(...rareOutputValuationPerAction.dropItems);
      }

      // 每小时产出 (非金币产出扣除 4% 市场税，直接金币产出 0% 税)
      const askTaxed = basicOutputValuationPerAction.ask + essenceOutputValuationPerAction.ask + rareOutputValuationPerAction.ask;
      const bidTaxed = basicOutputValuationPerAction.bid + essenceOutputValuationPerAction.bid + rareOutputValuationPerAction.bid;
      const outputPerHour = {
        ask: (askTaxed * 0.96 + basicOutputValuationPerAction.nonTaxAsk) * actionPerHour,
        bid: (bidTaxed * 0.96 + basicOutputValuationPerAction.nonTaxBid) * actionPerHour
      };

      // 更新各物品每小时的具体数量
      inputItems.forEach(item => item.countPerHour = item.count * actionPerHour);
      const materialInputItems = inputItems.slice();
      const consumedDrinkItems = drinkItems.map(item => ({
        ...item,
        count: item.countPerHour / actionPerHour
      }));
      inputItems.push(...consumedDrinkItems);
      outputItems.forEach(item => item.countPerHour = item.count * actionPerHour);

      // 每小时利润
      const profitPerHour = outputPerHour[sellMode] - expendPerHour;
      const profitPerDay = profitPerHour * 24;
      return {
        actionNames: getActionName(action.hrid),
        scrollSimulationMissing: scrollSimulation.missing,
        actionHrid,
        skillHrid: action.levelRequirement?.skillHrid,
        // 新增：用于匹配经验条
        inputItems,
        materialInputItems,
        consumedDrinkItems,
        outputItems,
        actionPerHour,
        expendPerHour,
        outputPerHour,
        profitPerHour,
        expPerHour,
        // 每小时经验
        expPerAction,
        // 单次动作经验
        costPerItem,
        // 单件自用成本 (不计税率)
        materialCostPerItem,
        // 单件原料成本
        drinkCostPerItem,
        // 单件茶水成本

        baseTimePerActionSec,
        totalEffBuff,
        // 导出总效率用于后续阶梯计算
        levelEffBuff,
        teaBuffs,
        communityBuff,
        houseBuff,
        equipmentBuff,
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
        catalystBonusText
      };
    }

    // 冲泡连做：只沿“升级自”连接，普通配料按市场价购入；最多三步，一步方案始终保留。
    function getBrewingProfitEntries(actions, marketJson) {
      const producers = new Map();
      const results = new Map();
      for (const action of actions) {
        results.set(action.hrid, ProfitCaculation(action, marketJson, true));
        const primary = action.outputItems?.[0];
        if (!primary?.itemHrid || !(primary.count > 0)) continue;
        if (!producers.has(primary.itemHrid)) producers.set(primary.itemHrid, []);
        producers.get(primary.itemHrid).push(action);
      }
      const entries = [];
      const seen = new Set();
      function addChain(chain) {
        const key = chain.map(action => action.hrid).join('>');
        if (seen.has(key)) return;
        seen.add(key);
        const action = chain[chain.length - 1];
        const result = chain.length === 1 ? results.get(action.hrid) : calculateBrewingChain(chain, results);
        if (result) entries.push({ action, chain, result });
        if (chain.length >= 3) return;
        const upgradeItemHrid = chain[0].upgradeItemHrid;
        if (!upgradeItemHrid) return;
        for (const producer of producers.get(upgradeItemHrid) || []) {
          // 防止循环升级把同一工序重复连接。
          if (chain.some(step => step.hrid === producer.hrid)) continue;
          addChain([producer, ...chain]);
        }
      }
      for (const action of actions) addChain([action]);
      return entries;
    }

    function calculateBrewingChain(chain, results) {
      const finalAction = chain[chain.length - 1];
      const finalResult = results.get(finalAction.hrid);
      const materials = new Map();
      const drinks = new Map();
      const outputs = new Map();
      const chainSteps = [];
      let totalHours = 0;
      let totalExp = 0;
      let materialCost = 0;
      let drinkCost = 0;
      const buyMode = globals.profitSettings.materialPriceMode || 'bid';
      const sellMode = globals.profitSettings.productPriceMode || 'ask';

      function addItem(map, item, multiplier) {
        const count = item.count * multiplier;
        if (!(count > 0)) return;
        const key = item.itemHrid;
        if (!key) throw new Error('Brewing chain item HRID unavailable');
        const existing = map.get(key);
        if (existing) existing.count += count;
        else map.set(key, { ...item, count });
      }

      // 以末步一次动作为一轮，倒推上游动作次数；中间产物全部自用。
      for (let index = chain.length - 1; index >= 0; index--) {
        const action = chain[index];
        const result = results.get(action.hrid);
        if (!(result.actionPerHour > 0) || !Number.isFinite(result.actionPerHour)) return null;
        let actionsPerCycle = 1;
        let intermediateHrid = null;
        if (index < chain.length - 1) {
          intermediateHrid = chain[index + 1].upgradeItemHrid;
          if (!intermediateHrid || action.outputItems[0].itemHrid !== intermediateHrid) return null;
          const required = materials.get(intermediateHrid);
          const produced = result.outputItems[0];
          // “升级自”每个动作消耗一个，仅自制这部分；同名普通配料仍按购入计价。
          const requiredCount = chainSteps[0].actionsPerCycle;
          if (!(required?.count >= requiredCount) || !(produced?.count > 0) || produced.itemHrid !== intermediateHrid) return null;
          actionsPerCycle = requiredCount / produced.count;
          required.count -= requiredCount;
          if (!(required.count > 0)) materials.delete(intermediateHrid);
        }
        const hours = actionsPerCycle / result.actionPerHour;
        totalHours += hours;
        totalExp += result.expPerAction * actionsPerCycle;
        chainSteps.unshift({
          actionHrid: action.hrid,
          actionNames: result.actionNames,
          actionsPerCycle,
          hoursPerCycle: hours,
          actionPerHour: result.actionPerHour,
          totalEffBuff: result.totalEffBuff,
          isInTaskList: result.isInTaskList,
          taskSpeedPercent: result.taskSpeedPercent
        });
        for (const item of result.materialInputItems) addItem(materials, item, actionsPerCycle);
        for (const item of result.consumedDrinkItems) addItem(drinks, item, actionsPerCycle);
        for (let outputIndex = 0; outputIndex < result.outputItems.length; outputIndex++) {
          // 只扣除配方主产物；相同物品的额外掉落仍单独计入收入。
          if (intermediateHrid && outputIndex === 0) continue;
          addItem(outputs, result.outputItems[outputIndex], actionsPerCycle);
        }
      }
      if (!(totalHours > 0) || !Number.isFinite(totalHours)) return null;
      const actionPerHour = 1 / totalHours; // 此处表示完整流程的轮数/小时。
      const materialInputItems = [...materials.values()];
      const consumedDrinkItems = [...drinks.values()];
      const inputItems = [...materialInputItems, ...consumedDrinkItems];
      const outputItems = [...outputs.values()];
      for (const item of materialInputItems) materialCost += (item[buyMode] || 0) * item.count;
      for (const item of consumedDrinkItems) drinkCost += (item[buyMode] || 0) * item.count;
      const expendPerHour = (materialCost + drinkCost) * actionPerHour;
      const outputPerHour = { ask: 0, bid: 0 };
      for (const item of inputItems) item.countPerHour = item.count * actionPerHour;
      for (const item of outputItems) {
        item.countPerHour = item.count * actionPerHour;
        const taxRate = item.itemHrid === '/items/coin' ? 1 : 0.96;
        outputPerHour.ask += (item.ask || 0) * item.countPerHour * taxRate;
        outputPerHour.bid += (item.bid || 0) * item.countPerHour * taxRate;
      }
      const finalOutputCount = finalResult.outputItems[0]?.count || 1;
      const profitPerHour = outputPerHour[sellMode] - expendPerHour;
      return {
        ...finalResult,
        actionNames: chainSteps.map(step => step.actionNames).join(' → '),
        chainSteps,
        stepCount: chain.length,
        scrollSimulationMissing: [...new Set(chain.flatMap(step => results.get(step.hrid).scrollSimulationMissing || []))],
        inputItems,
        materialInputItems,
        consumedDrinkItems,
        outputItems,
        actionPerHour,
        expendPerHour,
        outputPerHour,
        profitPerHour,
        profitPerDay: profitPerHour * 24,
        ProfitMargin: 100 * profitPerHour / (expendPerHour || 1),
        expPerAction: totalExp,
        expPerHour: totalExp * actionPerHour,
        materialCostPerItem: materialCost / finalOutputCount,
        drinkCostPerItem: drinkCost / finalOutputCount,
        costPerItem: (materialCost + drinkCost) / finalOutputCount,
        isInTaskList: chainSteps.some(step => step.isInTaskList)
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
      clearProfitCalculationCache();
      const actionTypes = Array.isArray(globals.profitSettings?.actionCategories) ? globals.profitSettings.actionCategories.filter(Boolean) : [];
      if (actionTypes.length === 0) {
        actionResultStore = new Map();
        hasMissingScrollResults = false;
        return '<div class="p-3 text-center" style="color: #ffd54f; font-size: 0.9em;">📂 未开启任何动作分类，请在“收益设置”中勾选需要显示的分类</div>';
      }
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
          const actionEntries = actionType === 'brewing'
            ? getBrewingProfitEntries(actions, marketJson)
            : actions.map(action => ({ action }));
          for (const entry of actionEntries) {
            const { action } = entry;
            if (!isAlchemyType && processingCategory[action.type]) {
              const allowedSet = getAllowedCategorySet(action.type);
              if (action?.category && !allowedSet.has(action.category)) continue;
            }
            const levelEngouth = (entry.chain || [action]).every(step => {
              const req = step.levelRequirement;
              return !req || (skillLevelMap.get(req.skillHrid) || 0) >= (req.level || 1);
            });
            const iconId = action.targetItemHrid ? action.targetItemHrid.startsWith('/items/') ? action.targetItemHrid.slice(7) : action.targetItemHrid : action.hrid.replace(actionPrefix, '').split('#')[0].split('?')[0];
            const result = entry.result || ProfitCaculation(action, marketJson, true);

            // 炼金动作：隐藏利润为负（亏损）的动作
            if (isAlchemyType && alchemyHideNegativeProfit && (result.profitPerHour < 0 || result.profitPerDay < 0)) {
              continue;
            }

            // 炼金动作：排除日利润低于设定阈值（默认 10M）的动作
            if (isAlchemyType && alchemyMinProfitFilter && result.profitPerDay < alchemyMinProfitThreshold) {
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
              mainDisplayText = formatNumber(result.profitPerDay);
            }
            const taskBorderStyle = result.isInTaskList ? "outline: 2px solid #ffca28; outline-offset: -2px; box-shadow: 0 0 6px rgba(255, 202, 40, 0.7);" : "";
            const stepBadgeHtml = result.stepCount > 1 ? `<div class="mwi-profit2-brewing-step-badge" style="position: absolute; bottom: 2px; left: 2px; z-index: 3; ${BREWING_ACCENT_STYLE} font-size: 14px; line-height: 16px; font-weight: bold; pointer-events: none;">${result.stepCount}</div>` : '';
            const catalystIcon = result.catalystIcon || action.catalystIcon;
            const catalystBadgeHtml = catalystIcon ? `<div class="mwi-profit2-catalyst-badge" style="position: absolute; bottom: 2px; left: 2px; width: 16px; height: 16px; z-index: 3; pointer-events: none; filter: drop-shadow(0 0 2px rgba(0,0,0,0.85));"><svg class="Icon_icon__2LtL_" width="100%" height="100%" viewBox="0 0 32 32"><use href="${getSvg(catalystIcon)}"></use></svg></div>` : '';
            const actionHtml = `<div class="Item_itemContainer__x7kH1" style="position: relative;"><div><div class="Item_item__2De2O Item_clickable__3viV6 MWIProfit2-item" style="${levelEngouth ? "" : "background-color: var(--color-midnight-800);"} ${taskBorderStyle}" data-mwi-profit2-key="${safeKey}"><div class="Item_iconContainer__5z7j4"><svg role="img" aria-label="${escapeHtml(result.actionNames)}" class="Icon_icon__2LtL_" width="100%" height="100%"><use href="${getSvg(iconId)}"></use></svg></div>${catalystBadgeHtml}${stepBadgeHtml}<div class="mwi-profit2-text" style="z-index: 2; position: absolute; top: 2px; left: 2px; text-align: left; color: ${textColor}; text-shadow: 1px 1px 2px black, 0 0 1em black;">${mainDisplayText}</div><div class="Item_count__1HVvv">${result.ProfitMargin.toFixed(0)}%</div></div></div></div>`;
            actionsHtmlResult.push({
              profitPerHour: result.profitPerHour,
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

    /**
     * 创建 Tooltip 并注入全局清理样式
     */
    function createTooltip() {
      // 1. 增强型样式注入
      if (!getProfit2ElementById('mwi-profit-cleaner')) {
        const styleElement = document.createElement('style');
        styleElement.id = 'mwi-profit2-mwi-profit-cleaner';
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
      tooltipInner.style.minWidth = "360px";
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
          const xPos = Math.max(0, rect.left - tooltip.offsetWidth);
          const yPos = Math.max(0, rect.bottom - tooltip.offsetHeight);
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
    function formatTooltipContent(data) {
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
            ${data.scrollSimulationMissing?.length ? `<div style="color:#804600;">${t('卷轴数据未就绪，以下卷轴暂按当前状态计算：', 'Scroll data unavailable; using current state for: ')}${escapeHtml(data.scrollSimulationMissing.join('、'))}</div>` : ''}
            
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
            <div style="color: #804600; font-size: 10px;">
                <table style="width:100%; border-collapse: collapse;">
                    <tbody>
                        <tr style="border-bottom: 1px solid #804600;">
                            <th style="text-align: right;">${t('类型', 'Buff Type')}</th>
                            <th style="text-align: right;">${t('速度', 'Speed')}</th>
                            <th style="text-align: right;">${t('效率', 'Eff.')}</th>
                            <th style="text-align: right;">${t('加工', 'Proc')}</th>
                            <th style="text-align: right;">${t('采集/美食', 'Gath./Gmt.')}</th>
                            <th style="text-align: right;">${t('稀有', 'Rare')}</th>
                            <th style="text-align: right;">${t('精华', 'Essence')}</th>
                            <th style="text-align: right;">${t('经验', 'Exp')}</th>
                        </tr>
                        <tr style="border-bottom: 1px solid #804600;">
                            <td style="text-align: right;"><b>${t('社区', 'Comm')}</b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.communityBuff.action_speed)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.communityBuff.efficiency)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.communityBuff.processing)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.communityBuff.gathering)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.communityBuff.rare_find)} </b></td>
                            <td style="text-align: right;"><b> - </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.communityBuff.wisdom)} </b></td>
                        </tr>
                        <tr style="border-bottom: 1px solid #804600;">
                            <td style="text-align: right;"><b>${t('茶', 'Tea')}</b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.teaBuffs.action_speed)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.teaBuffs.efficiency)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.teaBuffs.processing)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.teaBuffs.gathering)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.teaBuffs.rare_find)} </b></td>
                            <td style="text-align: right;"><b> - </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.teaBuffs.wisdom)} </b></td>
                        </tr>
                        <tr style="border-bottom: 1px solid #804600;">
                            <td style="text-align: right;"><b>${t('装备', 'Equip')}</b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.equipmentBuff.action_speed)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.equipmentBuff.efficiency)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.equipmentBuff.processing)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.equipmentBuff.gathering)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.equipmentBuff.rare_find)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.equipmentBuff.essence_find)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.equipmentBuff.wisdom)} </b></td>
                        </tr>
                        <tr style="border-bottom: 1px solid #804600;">
                            <td style="text-align: right;"><b>${t('等级', 'Level')}</b></td>
                            <td style="text-align: right;"><b> - </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.levelEffBuff)} </b></td>
                            <td style="text-align: right;"><b> - </b></td>
                            <td style="text-align: right;"><b> - </b></td>
                            <td style="text-align: right;"><b> - </b></td>
                            <td style="text-align: right;"><b> - </b></td>
                            <td style="text-align: right;"><b> - </b></td>
                        </tr>
                        <tr style="border-bottom: 1px solid #804600;">
                            <td style="text-align: right;"><b>${t('房子', 'House')}</b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.houseBuff.action_speed)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.houseBuff.efficiency)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.houseBuff.processing)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.houseBuff.gathering)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.houseBuff.rare_find)} </b></td>
                            <td style="text-align: right;"><b> - </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.houseBuff.wisdom)} </b></td>
                        </tr>
                        <tr style="border-bottom: 1px solid #804600;">
                            <td style="text-align: right;"><b>${t('成就', 'Achiev')}</b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.achievementBuff.action_speed)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.achievementBuff.efficiency)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.achievementBuff.processing)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.achievementBuff.gathering)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.achievementBuff.rare_find)} </b></td>
                            <td style="text-align: right;"><b> - </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.achievementBuff.wisdom)} </b></td>
                        </tr>
                        <tr style="border-bottom: 1px solid #804600;">
                            <td style="text-align: right;"><b>${t('卷轴', 'Scroll')}</b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.personalBuff.action_speed)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.personalBuff.efficiency)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.personalBuff.processing)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.personalBuff.gathering)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.personalBuff.rare_find)} </b></td>
                            <td style="text-align: right;"><b> - </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.personalBuff.wisdom)} </b></td>
                        </tr>
                        <tr style="border-bottom: 1px solid #804600;">
                            <td style="text-align: right;"><b>${t('公会', 'Guild')}</b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.guildBuff.action_speed)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.guildBuff.efficiency)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.guildBuff.processing)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.guildBuff.gathering)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.guildBuff.rare_find)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.guildBuff.essence_find)} </b></td>
                            <td style="text-align: right;"><b> ${formatPercent(data.guildBuff.wisdom)} </b></td>
                        </tr>
                    </tbody>
                </table>
            </div>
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
            <div><strong>${data.stepCount > 1 ? t('每轮经验值:', 'Exp/Cycle:') : t('单次经验值:', 'Exp/Action:')}</strong> ${formatNumber(data.expPerAction)}</div>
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
      const validCategories = ['milking', 'foraging', 'woodcutting', 'cheesesmithing', 'crafting', 'tailoring', 'cooking', 'brewing', 'alchemy', 'alchemy_coinify', 'alchemy_decompose', 'alchemy_transmute'];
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
        actionTypeLoadoutMap: {}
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
      globals.characterId = characterId;
      if (characterName) {
        globals.characterName = characterName;
      }
      if (isDifferent) {
        // Do not learn the previous character's still-cached buffs under the new ID.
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
        value: "/action_categories/tailoring/back",
        en: "Back"
      }]
    };
    function getCatName(val, en) {
      if (globals.isZHInGameSetting && zhTranslation.actionCategoryNames?.[val]) {
        return zhTranslation.actionCategoryNames[val];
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
        "Pouch": "袋子",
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
                                <label class="form-check-label" for="mwi-profit2-enableClickActionCheck" style="font-size: 0.88em; color: #f1e4d3;">${t('点击图标直接跳转/进行行动', 'Click icon to start action directly')}</label>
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

                    <!-- 5. 自定义价格 -->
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
              actionTypeLoadoutMap: actionTypeLoadoutMap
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

    let initialized = false;
    let waitForPanelsTimer = null;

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
    async function waitForPannels() {
      if (waitForPanelsTimer) {
        clearTimeout(waitForPanelsTimer);
        waitForPanelsTimer = null;
      }
      if (!globals.freshnessMarketJson?.market) {
        waitForPanelsTimer = setTimeout(waitForPannels, 1000);
        return;
      }
      const rightPanelContainers = document.querySelectorAll("div.CharacterManagement_tabsComponentContainer__3oI5G");
      const leftPanelContainers = document.querySelectorAll("div.GamePage_middlePanel__ubts7 .MuiTabs-root");
      const targetNodes = [...rightPanelContainers, ...leftPanelContainers];
      preferOriginalLootStats();
      let injectedAny = false;
      targetNodes.forEach(container => {
        if (container.querySelector('.mwi-profit2-tab')) return;

        // 添加标签按钮和面板容器
        const tabsContainer = container.querySelector('div.MuiTabs-flexContainer');
        const tabPanelsContainer = container.querySelector('div.TabsComponent_tabPanelsContainer__26mzo') || container.querySelector('div.MuiTabPanel-root');
        if (!tabsContainer || !tabPanelsContainer) return;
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
            <h1 class="HousePanel_title__2fQ1U" style="position: relative; width: fit-content; margin: 4px auto 8px; font-size: 18px; font-weight: 600;">
                <div>${t('收益2 · 生产收益详情', 'Profit 2 · Production Profit Details')}</div>
                <div class="HousePanel_guideTooltipContainer__1lAt1" style="position: absolute; left: 100%; top: 0; margin-top: 1px; margin-left: 12px; display: flex; align-items: center;">
                    <div class="GuideTooltip_guideTooltip__1tVq-" id="mwi-profit2-profitSettingsBtn" style="cursor: pointer" title="${t('收益2设置', 'Profit 2 Settings')}">
                        <svg role="img" aria-label="Guide" class="Icon_icon__2LtL_" width="100%" height="100%">
                            <use href="${getMiscSpriteUrl('settings')}"></use>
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
        container.dataset.mwiProfit2Processed = "true";
        injectedAny = true;
        setupTabSwitching(newTabButton, newPanel, tabPanelsContainer, container);
        if (!initialized) {
          createTooltip();
          setupClickActions();
          initSettingsPanel();
          initDonatePanel();
          setInterval(() => refreshProfitPanel(), 1000);
          initialized = true;
        }
      });

      // 面板已存在时降频至 3000ms 做 React 重绘兜底检测，未发现容器时 1000ms 重试
      const nextInterval = targetNodes.length > 0 && !injectedAny ? 3000 : 1000;
      waitForPanelsTimer = setTimeout(waitForPannels, nextInterval);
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
      const tabsContainer = container.querySelector('div.MuiTabs-flexContainer') || container;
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
              const nativePanels = Array.from(tabPanelsContainer.children).filter(el => !el.classList.contains('mwi-profit2-panel') && !el.classList.contains('income-panel') && !el.id?.includes('mwi-credit') && !el.dataset?.mwiCreditTab);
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
        if (globals.profitSettings?.enableClickAction === false) return;
        let data = null;
        const profitKey = itemContainer.dataset.mwiProfit2Key;
        if (profitKey) {
          data = getProfitResultByKey(profitKey);
        } else if (itemContainer.dataset.tooltip) {
          try {
            data = JSON.parse(itemContainer.dataset.tooltip);
          } catch (err) {
            console.error('Click action parse error:', err);
          }
        }
        if (!data) return;
        try {
          if (data?.actionHrid && getMwiObj()?.game?.handleGoToAction) {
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
            getMwiObj().game.handleGoToAction(cleanHrid);
            if (targetItemHrid) {
              setTimeout(() => {
                try {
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
    const HANDLED_WS_TYPES = new Set(['init_character_data', 'init_client_data', 'market_item_order_books_updated', 'loot_log_updated', 'skills_updated', 'community_buffs_updated', 'consumable_buffs_updated', 'action_type_drink_slots_updated', 'drink_slots_updated', 'equipment_buffs_updated', 'house_rooms_updated', 'achievements_updated', 'personal_buffs_updated', 'moo_pass_buffs_updated', 'guild_buffs_updated', 'character_stats_updated', 'quests_updated', 'action_completed']);

    // 在执行耗时的 JSON.parse 前，极速过滤聊天、战斗心跳等高频无关 WS 大包
    function shouldParseWsMessage(message) {
      if (typeof message !== 'string' || message.length < 10) return false;
      const head = message.slice(0, 128);
      const match = WS_TYPE_REGEX.exec(head);
      if (match) {
        const msgType = match[1];
        if (IGNORED_WS_TYPES.has(msgType)) return false;
        if (HANDLED_WS_TYPES.has(msgType)) return true;
        if (msgType.includes('loadout') || msgType.includes('preset') || msgType.includes('item') || msgType.includes('inventory') || msgType.includes('enhance') || msgType.includes('equipment') || msgType.includes('buff') || msgType.includes('drink') || msgType.includes('consumable') || msgType.includes('quest')) {
          return true;
        }
        return false;
      }
      return message.includes('characterLoadout') || message.includes('actionPresetsMap') || message.includes('consumableActionTypeBuffsMap') || message.includes('actionTypeDrinkSlotsMap') || message.includes('endCharacterItems');
    }
    function syncCharacterLoadouts(obj) {
      if (!obj) return;
      if (obj.characterLoadoutMap) {
        globals.characterLoadoutMap = {
          ...(globals.characterLoadoutMap || {}),
          ...obj.characterLoadoutMap
        };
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
        const memMap = mwiObj?.game?.state?.characterLoadoutMap || mwiObj?.game?.state?.actionPresetsMap;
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
            syncCharacterLoadouts(obj);
            if (obj.characterQuests) {
              updateQuestsFromPayload(obj.characterQuests);
            }
            waitForPannels();
          } else if (obj.type === "init_client_data") {
            globals.initClientData_actionDetailMap = obj.actionDetailMap;
            globals.initClientData_itemDetailMap = obj.itemDetailMap;
            globals.initClientData_openableLootDropMap = obj.openableLootDropMap;
            globals.initClientData_personalBuffTypeDetailMap = obj.personalBuffTypeDetailMap || {};
            debounceRefreshProfitPanel();
            globals.levelExperienceTable = obj.levelExperienceTable;
          } else if (obj.type === "market_item_order_books_updated") {
            globals.hasMarketItemUpdate = true;
            globals.freshnessMarketJson.updateDataFromMarket(obj?.marketItemOrderBooks);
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
          } else if (obj.type === "action_type_drink_slots_updated" || obj.type === "drink_slots_updated" || obj.actionTypeDrinkSlotsMap) {
            globals.initCharacterData_actionTypeDrinkSlotsMap = obj.actionTypeDrinkSlotsMap || obj.drinkSlotsMap;
            debounceRefreshProfitPanel();
          } else if (obj.type === "equipment_buffs_updated") {
            globals.initCharacterData_equipmentActionTypeBuffsMap = obj.equipmentActionTypeBuffsMap;
            debounceRefreshProfitPanel();
          } else if (obj.type === "house_rooms_updated") {
            globals.initCharacterData_houseActionTypeBuffsMap = obj.houseActionTypeBuffsMap;
            debounceRefreshProfitPanel();
          } else if (obj.type === "achievements_updated") {
            globals.initCharacterData_achievementActionTypeBuffsMap = obj.achievementActionTypeBuffsMap;
            debounceRefreshProfitPanel();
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
            if (obj.noncombatStats) {
              globals.initCharacterData_noncombatStats = obj.noncombatStats;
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
      globals.activeTaskActionHrids = activeTaskHrids;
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
        const en2ZhMap = {};
        for (const [hrid, item] of Object.entries(value)) {
          const en = item.name;
          const zh = ZHitemNames[hrid];
          en2ZhMap[en] = zh;
        }
        globals.en2ZhMap = en2ZhMap;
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
      globals.levelExperienceTable = obj.levelExperienceTable;
    }
    hookWS();
    preFetchData();
    GM_addStyle(GM_getResourceText("bootstrapCSS"));
    addEventListener("officialMarketDataCache", () => debounceRefreshProfitPanel());
    addEventListener("officialMarketValuesCache", () => debounceRefreshProfitPanel());
    window["MWIProfitPanel2_Globals"] = globals;

})();
