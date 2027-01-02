# 内部运维知识库（internal-ops-kb）

面向内部员工与 Agent 的工程运维/流程方法论条目，**不进消费底座 `data/entries.json`**。

## 为什么不进消费底座

2026-12-24 实测三条门禁全部拦截，且拦截是对的：

1. **域字典已冻结**：`data/dictionaries/domains.v1.json` 状态为 `frozen-v1`（2026-12-10 冻结），37 个域全是消费/行业域，没有工程运维位。新增域不在本批次权限内。
2. **消费者字段禁填岗位**：`consumer_types.v1.json` 明确「服务者岗位不等于消费者类型，不得把 BROKER/DESIGNER 等岗位编码直接写入此字段」，而内部运维知识的读者是员工/Agent，没有合法消费者角色可填。
3. **必填约束反噬**：该字典对 `SOP`/`KNOWLEDGE` 等类型要求 `consumer_tags` 非空。硬填唯一结果就是伪造消费者标签，污染客户侧召回。

实测结果：把 10 条塞进 `entries.json` 后，`check_data_contract.py` 能过，但 `test_intake_dictionaries` 直接报 `unknown_value_count 10 != 0` 两处失败。门禁没错，是位置错了。

## 目录与字段

- 每条一个文件：`ENG-OPS-001.json` … `ENG-OPS-010.json`
- `index.json`：清单与总数（供检索脚本快速加载 id 列表）
- 字段**沿用 `entries.json` 词表**（`id` / `name` / `alias` / `ola` / `oneLineAnswer` / `detail` / `tags` / `source` / `source_url` / `dataRef` / `caseRef` / `legalRef` / `lastVerified` 等），只加一个内部标记 `kb_scope: "internal-ops"`。这样将来若域字典解冻、底座要收这批，可机械迁移，不用重写。
- `consumer_tags` 一律留空数组（见上第 2 条）。
- `trust_level` 为置信度承载（0.6–0.8），`source_note` 里写明是否单源。

## 检索约定

- 先用 `index.json` 拿 id 列表，再按 id 读文件；
- 命中字段优先级沿用 Worker 权重：`name` > `alias` > `consumerQ/ownerQ` > `oneLineAnswer` > `detail`；
- 仓库内查用 `grep -r "<关键词>" data/internal/kb/` 即可，不依赖任何服务。

## 与消费底座的隔离

- 不在 `data/domains/_manifest.json` 中登记，因此不参与分片比对、不会被 Worker 按域取数、也不随底座上线；
- `check_data_contract.py` 只扫 `data/domains/*.json`，本目录不进入校验范围，不会造成闸门噪音。

## 迁移到 entries.json 的前置条件（三项齐备才动）

1. `domains.v1.json` 解冻并新增「工程运维」域（需生哥拍板，属口径变更）；
2. `consumer_types.v1.json` 定义内部读者角色，或允许此类条目留空且不被必填校验拦；
3. 产品侧确认 Worker 可按新域读取，且 `dataRef` 是否需要从字符串升级为 `{value, unit, asOf, source}` 对象（当前全库 0 条对象形态）。
