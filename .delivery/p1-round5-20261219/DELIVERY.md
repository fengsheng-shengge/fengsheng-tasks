# 第五轮线上巡检 P1 三项修复 · PENDING_REVIEW 交付

- 日期：2026-12-19
- 基线：main `c4f73eb`（chore(dashboard): 看板v7.107）
- 本地分支：`trae/agent-b8235a9a7de39b58`
- 提交：`5d203ac8370fff98a7720d3eaf1189b0b0081946`
- 补丁：`p1-round5-5d203ac.patch`
- 补丁 SHA-256：`16cbab999ee7dbfcc3f24274c2dc436d844222384af04405f66602905fc1f09c`
- 状态：**已本地提交，未 push、未 deploy**；无 D1/KV 迁移、无 Worker 路由变更。

## 一、修复内容

### 1）`/scene/` 切换「卖家」列表不刷新

原因：`renderCurrentLayer()` 在 `allEntries.length === 0` 时直接 `return`，旧的买方 DOM 未被清空；`groups=[]` 时也没有走空态分支。

修复（`scene/index.html`）：
- 每次加载先 `clearLayerPanels()` 清空四层，再按新响应重渲染；当前层在新数据中无条目时自动落到第一个有数据的层。
- `groups` 为空时给明确空态，并区分两种情况：
  - `total=0`：「该场景暂无匹配词条」
  - `total>0` 但无 layer 分组：「该场景暂无分层词条（接口返回 N 条词条，但都未归入道/法/术/器分层）」
- 切换客户类型/阶段时重置 `currentEntryType/currentSeverity`，不沿用上一次筛选。
- 筛选 chip 事件改为 `initFilterBar()` 一次性绑定，避免每次渲染叠加监听。

新增回归：`tests/p1-round5.test.js`「有结果 → 切到空结果 → 切回恢复」。

### 2）`/wotu/` 证据链接失效

判定：**id 写错，不是词条缺失**。全库 6427 条中不存在任何 `PROC-*` 命名空间（`PROC` 只是 entryType，id 前缀为 BUY/PRE/SNG/OWN/CAR 等）。`data/v3/packs.json` 引用了 11 个从未存在的 `PROC-BJ-*` / `PROC-LV-*` id。

处理：不编造 11 条新词条，改为映射到语义匹配的真实词条，13 条 `evidence_refs` 全部可打开：

| 岗位 | 岗位包 | 原 id | 新 id | 词条名 |
| :--- | :--- | :--- | :--- | :--- |
| broker | 认知包 | PROC-BJ-B1-001 | PRE-NEED-047 | 怎么查小区真实成交价 |
| broker | 认知包 | ABIL-BJ-001 | ABIL-BJ-001（不变） | 需求解码与匹配能力 |
| broker | 技能包 | PROC-BJ-B2-001 | P0-DEC-006 | 需求挖掘七问法 |
| broker | 技能包 | PROC-BJ-B3-001 | P0-SEE-005 | 带看三段式SOP |
| broker | 技能包 | PROC-BJ-B4-001 | CAR-SKILL-004 | 议价谈判核心技巧 |
| broker | 实战包 | PROC-BJ-B5-001 | SNG-CONT-018 | 签合同前要核查哪些信息 |
| broker | 实战包 | PROC-BJ-B6-001 | OWN-SEL-001 | 卖房挂牌价怎么定才合理 |
| lease | 技能包 | PROC-LV-B3-001 | PRE-RNT-011 | 租金怎么谈才能谈到合理价 |
| lease | 技能包 | PROC-LV-B4-001 | RENT-005 | 租房合同里哪些条款必须写清楚 |
| lease | 实战包 | PROC-LV-B5-001 | OWN-REN-041 | 出租房维修谁负责 |
| lease | 实战包 | PROC-LV-B6-001 | P1-A4-011 | 续约谈判怎么谈不涨租或少涨 |

防回退：`check_data_contract.py` 新增 `validate_evidence_refs()`，任何 `evidence_refs` 解析不到词条即失败。

### 3）`tags.layer` 词表统一

全量审计结果与巡检一致：226 条中文标签 + 26 条 `shi` + 8 条字符串 `qi` = 260 条需归一。

| 原值 | 规范值 | 条数 | 依据 |
| :--- | :--- | :--- | :--- |
| 道 | `["dao"]` | 40（含 5 条同时含术） | `data/dictionaries/layers.v1.json` legacy_aliases |
| 法 | `["fa"]` | 82 | 同上 |
| 术 | `["shu"]` | 109（含 5 条同时含道） | 同上 |
| 器 | `["qi"]` | 0 | 同上 |
| shi | `["qi"]` | 26 | 26 条全部为 `entryType=DATA` 市场数据（校准卡/评估卡）；字典定义 qi = 工具、模板、表单、**数据**与外部资源 |
| "qi"（字符串） | `["qi"]` | 8 | 类型归一为数组 |

脚本：`scripts/normalize_layer_vocab.py`（`--check` / `--write`，未知值直接失败，不猜测）。
数据：已运行 `--write` + `python3 scripts/rebuild_all.py`，同步 `data/domains/*`、`data/v3/split/*`、manifest。
待定：`P0-DEC-012`、`P0-DEC-049` 原值即为 `layer: []`，保留待定并在闸门显式登记，不瞎猜。

防回退：`check_data_contract.py` 新增 `validate_layer_vocabulary()`：
- `tags.layer` 必须是数组、值只能是 `dao/fa/shu/qi`、不得重复；
- 空数组只允许白名单 2 条，新增空值即失败；
- 合规覆盖率基线 99.9%，当前 5945/5947 = 99.966%。

页面修复：`entry/index.html` 徽标按数组逐项渲染，修复多层级时 class/文案变成 `dao,fa` 的问题。

## 二、验收结果（本地）

| 检查 | 结果 |
| :--- | :--- |
| `python3 scripts/check_data_contract.py` | ✅ 通过；layer 覆盖 5945/5947=99.966%；evidence_refs 13 条全解析 |
| `node scripts/smoke_test_worker.mjs` | ✅ 全部通过（含 layerPath PRE-FINA-082 / CAR-SKILL-015） |
| `node --test tests/p1-round5.test.js` | ✅ 3/3 |
| `node --test tests/wotu-prebroker.test.js` | ✅ 3/3 |
| `node --test scripts/test_evidence_api.mjs` | ✅ 2/2 |
| `node --test tests/fabe-dedup.test.js` | ✅ 5/5 |
| `node --test tests/arch-validation.test.js` | ✅ 1/1 |
| `node scripts/check-truth.mjs` | ✅ 四口径一致 |
| `python3 scripts/build_quiz_shards.py --check` | ✅ 一致 |
| `python3 scripts/test_data_contract_drift.py` | ✅ 通过 |
| `python3 scripts/test_rebuild_all_idempotent.py` | ✅ 二次重建零 diff |
| 契约负向自测（改回「道」+ 写死链） | ✅ 两条断言均按预期失败 |

本地真实 Worker + jsdom 实测：
- `/scene/`：买方首条「一房多卖怎么防范」→ 切卖家后首条「什么时候卖房最好」，分层计数 `7 / 19 / 23 / 0 条`；再切「房源评估」得到空态「该场景暂无匹配词条」，列表 0 条、统计 0；console 错误 0。
- `/wotu/?job=broker`：7 条证据链接逐条请求 `/api/entry` 均 HTTP 200；console 错误 0。
- `/entry/?id=OWN-SLR-001`：层级导轨高亮「道」，徽标 `道/dao`；console 错误 0。
- `/evidence/?id=`：PRE-NEED-047、ABIL-BJ-001、P0-DEC-006、P0-SEE-005、CAR-SKILL-004 均正常渲染，无「未找到该依据」。

## 三、文件清单（28 个）

代码/脚本/测试（6）：
- `scene/index.html`
- `entry/index.html`
- `scripts/check_data_contract.py`（新增两项校验）
- `scripts/normalize_layer_vocab.py`（新增）
- `tests/p1-round5.test.js`（新增）
- `data/v3/packs.json`（evidence_refs 映射）

数据主库/分片（22）：
- `data/entries.json`
- `data/domains/业主出售.json`、`场景剧本.json`、`学区教育.json`、`家装服务.json`
- `data/domains/市场数据-二手房.json`、`市场数据-头部企业.json`、`市场数据-宏观.json`、`市场数据-房贷.json`、`市场数据-新兴赛道.json`、`市场数据-物业.json`、`市场数据-租赁.json`
- `data/domains/带看服务.json`、`房东出租.json`、`法规政策.json`
- `data/v3/split/_manifest.json`、`data/v3/split/manifest.json`
- `data/v3/split/shards/DATA.json`、`KNOWLEDGE.json`、`LAW.json`、`POL.json`、`PROC.json`

说明：`data/truth.json` **未改**。本次只改 `tags.layer`，不改变任何计数；`rebuild_all.py` 自动刷新 truth 的差异已回退，避免把历史口径漂移混进本补丁。

## 四、回滚说明

补丁未推送，按以下任一方式回滚：

1. 未推送场景（推荐）：
   ```bash
   git reset --hard c4f73eb
   ```
   或删除分支：`git branch -D trae/agent-b8235a9a7de39b58`
2. 已推送/已合并：
   ```bash
   git revert 5d203ac
   ```
   代码与 `data/`（含分片）同一提交回滚，无 D1/KV 迁移需要处理。
3. 只回滚补丁内容：
   ```bash
   git apply -R p1-round5-5d203ac.patch
   ```
4. 只回滚数据（保留页面/闸门改动）：
   ```bash
   git checkout c4f73eb -- data/entries.json data/domains data/v3
   python3 scripts/check_data_contract.py
   ```
   注意：此方式会让新增的 layer 覆盖率断言重新报错，属预期。

## 五、需要评审确认的点

1. `shi → qi`：依据是 26 条全部为 DATA 市场数据（校准卡/评估卡），且字典 qi 定义包含“数据与外部资源”。若产品认为应另立“势/市”语义，请把 `scripts/normalize_layer_vocab.py` 的 `SHI_TARGET` 改为待定并同步白名单。
2. 证据 id 采用“改到真实词条”，未新增 PROC 词条。若要求保留 `PROC-BJ-*` 编号，需要另开数据生产任务补 11 条真实内容。
3. `P0-DEC-012`、`P0-DEC-049` 仍为 `layer: []`，层级导轨对这两条仍四步全灰；已显式登记为待定，等产品定性。
