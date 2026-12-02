# Milky Way Idle 插件

## 收益2：多步冲泡利润

当前版本：**20261201.0.10.100**。

**[点击安装 / 订阅自动更新](https://raw.githubusercontent.com/yangjd0607/milkywayidle_plugins/master/outputs/MWI-Profit-Panel-II-brewing.user.js)**

安装 Tampermonkey 后打开上述链接，将“收益2”作为独立脚本安装或更新，保留原版收益插件，停用旧的自定义副本。旧版禁用了自动更新，需手动安装本版一次；之后由脚本管理器按设置检查并下载本仓库的新版本，两边设置独立保存。

- 保留原版利润面板功能，使用独立的“收益2”tab，可与原版“收益”并存。
- 冲泡保留一步方案，新增仅沿配方“升级自”关系连接的两步、三步方案；普通配料按市场价计入成本，不连接茶叶箱等材料合成流程。
- 合并计算各步耗时、饮品、成本、经验和额外掉落，中间升级产物自用，不重复计入买卖。
- 任务加成只作用于命中任务的具体步骤，再汇总完整流程。
- 左下角恢复最初的亮黄色 `2`、`3`，无文字阴影；悬浮框去掉额外新增的多步说明区，保留流程标题和原有数据表。

已通过 JavaScript 语法检查，尚未完成所有游戏内功能及双插件并存验证。最小确认：刷新后切换“收益”和“收益2”，分别打开设置；茶叶箱只有一步方案，升级饮品存在对应两步/三步方案，左下角为亮黄色且悬浮框无额外说明区。任务加成仍只计入对应步骤。检查时无需启动游戏动作。

原版由 MengLan、Q7 开发，原脚本采用 MIT 许可证。本仓库保留原作者署名及[原版基线](outputs/upstream/MWI-Profit-Panel-II-20261119.0.10.93.user.js)，后续上游更新按[维护规则](AGENTS.md)比对合并，再发布自定义版。

## 市场最优档与限价提示

当前版本：**20261202.0.10.14**。

**[点击安装 / 订阅自动更新](https://raw.githubusercontent.com/yangjd0607/milkywayidle_plugins/master/outputs/MWI-Market-Tier-Highlighter.user.js)**

镜像下载：[jsDelivr 镜像](https://cdn.jsdelivr.net/gh/yangjd0607/milkywayidle_plugins@master/outputs/MWI-Market-Tier-Highlighter.user.js) · [Fastly 备用镜像](https://fastly.jsdelivr.net/gh/yangjd0607/milkywayidle_plugins@master/outputs/MWI-Market-Tier-Highlighter.user.js)。CDN 可能有缓存延迟；从镜像安装后，自动更新仍读取脚本内的 GitHub Raw 地址。每次发布会同时提供原地址和两个镜像地址，并核对各自版本。

安装 Tampermonkey 后打开上述链接，确认安装或更新同名脚本，再刷新游戏。旧版禁用了自动更新，需要手动安装本版一次；之后按脚本管理器设置检查更新。停用重复副本。

- 主行显示建议卖价和简短结论，点击 ⓘ 展开左右一、成交区间与计算详情，再点收起；刷新保留展开状态。
- 材料按普通档距处理；成交区间暂缺时仍显示数值参考价，数据缺失直接说明具体原因。
- 支持原生 K/M/B/T 缩写，在显示范围内存在唯一合法档位时恢复完整数值：256K→256000→低一档255000；15.66M→15660000→低一档15600000。弹窗完整报价用于只读比较。
- 按用户最新要求取消自动设价：只读显示建议与风险，不自动填价、改价、点击调价按钮或提交订单，保留游戏或其他已有功能的填写结果。
- 按普通/强化物品的真实价格分段计算档距，处理跨段价格及成交边界。
- 出售价格严格处于右一与左一之间时标绿；等于左一且高于右一时标黄提示同价排队；等于、低于区间内买一时标红提示可能直接成交。
- 出售弹窗同样只显示单行卖价和结论，详情点击 ⓘ 查看；没有额外300ms延迟，读取当前填写价后随正常刷新显示并更新提示。
- 订单簿数量按价格分组着色：预设16种配色，最优价组绿色，其余价组用蓝/黄/紫/粉/橙/青等颜色区分，超过16组继续生成补充颜色。同价数量同色，操作按钮不加边框或文字标记。

支持国际服、国服及其测试服，可与原版收益插件及“收益2”并存。读取当前页面数据，不需要额外市场接口。

[详细使用说明、价格分段与最小手动确认](outputs/MWI-Market-Tier-Highlighter-使用说明.md)

## 发布新版本

收益2：修改 `outputs/MWI-Profit-Panel-II-brewing.user.js` 后自动递增 `@version`，同步本文件及 `AGENTS.md`，运行 `node --check outputs/MWI-Profit-Panel-II-brewing.user.js` 后提交并推送 `master`。保持脚本名称、namespace 和固定 Raw 更新地址不变；上游原插件更新需先合并，不能直接覆盖。

独立市场插件：

1. 修改 `outputs/MWI-Market-Tier-Highlighter.user.js`，递增头部 `@version`，并同步本文件和使用说明的版本号。
2. 保持 `@name`、`@namespace`、`@updateURL` 和 `@downloadURL` 稳定。
3. 运行 `node --check outputs/MWI-Market-Tier-Highlighter.user.js`。
4. 提交并推送至 `master`。可创建对应的 `v版本号` Git 标签用于留档。

油猴从固定 Raw 地址检查 `@version` 并下载完整脚本，检查频率遵循用户的脚本管理器设置；也可手动检查更新。仅创建标签不会改变自动更新版本。

## 验证状态

已通过 JavaScript 语法检查，当前未连接登录后游戏实测。更新并刷新后，打开新出售挂牌，确认已有功能填写的价格不会被本插件再次改动；手动改价后提示应跟随变化，数量按价格分组配色仍在。确认后关闭弹窗即可，无需实际提交订单。

可交易区间是成交限制：区间外仍允许挂单，但可能受边界限制或延迟成交。建议价默认停在成交区间内，玩家仍可手动输入其他价格。

许可证：[MIT](LICENSE)。
