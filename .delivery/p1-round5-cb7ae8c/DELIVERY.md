# 第五轮巡检 P1 包 · cb7ae8c 重定基交付（PENDING_REVIEW）

- 基线：main `cb7ae8ceddfbfe8c9d3ecc80871eaec3d8ba13ac`
- 工作区分支：`p1-round5-cb7ae8c`
- 工作区提交：`acec7acdb7e63f3f749eb9d65e9c89ca474cfccc`（补丁即由该提交导出）
- 补丁：`p1-round5-cb7ae8c.patch`
- 补丁大小：`165,220` 字节
- 补丁 SHA-256：`b1ca7e0dfd5555a42f2ec00af3c46682ac898fae41320d78c45ecb8325f3fe3c`
- 文件数：28（14 个 domain + entries + packs + 2 manifest + 5 shard + 2 页面 + 2 脚本 + 1 测试）
- 状态：**只此一套补丁**；旧的 `p1-round5-5d203ac.patch` 已作废。未 push、未 deploy、无 D1/KV 迁移。
- `data/truth.json` 未改，`entries.total` 保持 **6427**。

## 一、重定基与冲突处理

原补丁在 `cb7ae8c` 上实测有两个 manifest 冲突（不止一个）：

| 文件 | 冲突位置 | 原因 | 处理 |
| :--- | :--- | :--- | :--- |
| `data/v3/split/_manifest.json` | 第 24 行（DATA.md5） | 新基线 DATA 分片 md5 与旧基线不同 | 不手工改；重建派生文件 |
| `data/v3/split/manifest.json` | 第 2 行（updated_at/计数） | 新基线 manifest 自身已更新 | 不手工改；重建派生文件 |

重放做法：应用补丁时排除这两个派生 manifest（`--exclude`），其余 26 个文件按原 hunk 应用；随后执行 `rebuild_all.py` 从新基线 `entries.json` 重新生成 domains/shard/manifest，避免把旧基线 md5 带进来。

## 二、干净基线逐步 apply rc

在 `cb7ae8c` 新建干净 worktree 后按顺序执行：

```bash
git apply --check p1-round5-cb7ae8c.patch   # rc=0
git apply p1-round5-cb7ae8c.patch           # rc=0，改后 28 个文件
git add -A && git write-tree                # 1dfec0bf6c68d90652d1229ea0fa9ba4872d2aa7
git rev-parse acec7ac^{tree}                # 1dfec0bf6c68d90652d1229ea0fa9ba4872d2aa7
```

即：`--check rc=0`、`apply rc=0`，落地树与重放提交完全一致。

## 三、改后条数与受影响 id 摘要

`data/entries.json` 共 6427 条，`tags.layer` 变更 **260 条**，与旧包语义完全一致：

| 映射 | 条数 | 代表 id |
| :--- | ---: | :--- |
| 道 → `["dao"]` | 40（含 5 条同时含术） | `OWN-SLR-001`、`OWN-SLR-008`、`OWN-SLR-011` |
| 法 → `["fa"]` | 82 | `OWN-LND-008`、`OWN-LND-009`、`OWN-LND-010` |
| 术 → `["shu"]` | 109（含 5 条同时含道） | `OWN-LND-001`、`OWN-LND-002`、`OWN-LND-003` |
| 道+术 → `["dao","shu"]` | 5 | `P3-A1-028`、`P3-A1-037`、`P3-A1-038`、`P3-A1-043`、`P3-A1-044` |
| `shi` → `["qi"]` | 26 | `DATA-MKT-001`…`DATA-MKT-026`（全部 `entryType=DATA` 市场数据） |
| 字符串 `"qi"` → `["qi"]` | 8 | `BK-SERVICE-001/002`、`LV-AFTER-001/002`、`SS-INVITE-001/002` 等 |

按 domain 分布：法规政策 92、学区教育 60、业主出售 49、房东出租 25、市场数据-二手房 8、市场数据-租赁 6、市场数据-头部企业 4、场景剧本 4、市场数据-房贷 3、带看服务 2、市场数据-宏观 2、市场数据-新兴赛道 2、家装服务 2、市场数据-物业 1。

保留待定（未改，白名单登记）：`P0-DEC-012`、`P0-DEC-049`（`layer: []`，不猜测）。

证据链 13 条全部可解析（11 个 `PROC-*` 死链已替换）：

| 原 id | 新 id |
| :--- | :--- |
| PROC-BJ-B1-001 | PRE-NEED-047 |
| PROC-BJ-B2-001 / B3 / B4 | P0-DEC-006 / P0-SEE-005 / CAR-SKILL-004 |
| PROC-BJ-B5-001 / B6 | SNG-CONT-018 / OWN-SEL-001 |
| PROC-LV-B3-001 / B4 | PRE-RNT-011 / RENT-005 |
| PROC-LV-B5-001 / B6 | OWN-REN-041 / P1-A4-011 |
| ABIL-BJ-001、CAR-COMP-001、CAR-COMP-006 | 不变 |

## 四、验收结果（均在 cb7ae8c 干净重放树上）

| 检查 | rc | 结果 |
| :--- | ---: | :--- |
| `git apply --check` | 0 | 通过 |
| `git apply` | 0 | 28 文件，tree 一致 |
| `python3 scripts/normalize_layer_vocab.py --check` | 0 | 需归一 0；6427 条；2 条待定 |
| `python3 scripts/rebuild_all.py --check` | 0 | 四链完全对齐（entries/domains/shards 均 6427） |
| `python3 scripts/check_data_contract.py` | 0 | layer 覆盖 5945/5947=99.966%；evidence_refs 13 条全解析 |
| `node scripts/smoke_test_worker.mjs` | 0 | 全部通过 |
| `node --test tests/p1-round5.test.js` | 0 | 3/3 通过 |

P1 三条本地实测（真实 `_worker.js` + jsdom）：

| 验收 | 实测 |
| :--- | :--- |
| `/scene/` 卖家切换 | 买方首条「一房多卖怎么防范」→ 卖家首条「什么时候卖房最好」；分层计数 `7 / 19 / 23 / 0 条`；console 0 错误 |
| `/wotu/?job=broker` 证据 | 页面 7 条链接逐条 `/api/entry` 均 HTTP 200；全包 13 条均 200；console 0 错误 |
| `/entry/?id=OWN-SLR-001` | 层级导轨高亮「道」，徽标 `道 / dao`；console 0 错误 |

空态回归：卖家切「房源评估」→ 列表 0 条、统计 0、显示「该场景暂无匹配词条」，无残留；`tests/p1-round5.test.js` 覆盖「有结果→空结果→恢复」。

## 五、文件清单（28）

- 页面：`scene/index.html`、`entry/index.html`
- 脚本：`scripts/check_data_contract.py`、`scripts/normalize_layer_vocab.py`（新）
- 测试：`tests/p1-round5.test.js`（新）
- 配置：`data/v3/packs.json`
- 主库：`data/entries.json`
- 分片：`data/v3/split/_manifest.json`、`data/v3/split/manifest.json`、5 个 shard（DATA/KNOWLEDGE/LAW/POL/PROC）
- domain（14）：业主出售、场景剧本、学区教育、家装服务、带看服务、房东出租、法规政策、市场数据-二手房 / 头部企业 / 宏观 / 房贷 / 新兴赛道 / 物业 / 租赁

## 六、回滚

1. 未推送（推荐）：`git reset --hard cb7ae8c`（分支 `p1-round5-cb7ae8c`），或直接删除该分支。
2. 已合并：`git revert acec7ac`（代码与 data 同批回滚，无迁移）。
3. 补丁级：`git apply -R p1-round5-cb7ae8c.patch`。
4. 仅回滚数据：`git checkout cb7ae8c -- data/entries.json data/domains data/v3`；此时新增的 layer 覆盖率断言会按预期报错。
