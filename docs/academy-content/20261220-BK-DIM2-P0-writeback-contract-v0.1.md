# BK·DIM-2 P0 成绩回写契约 v0.1

日期：2026-12-21 · 小迪子 · 给端侧接入（#559）补「考 → 评」的写回。

目标：考完不丢、刷新还在、只写 DIM-2、未测维度不补 0。以现有台账 `js/academy-ledger.js` 为准，不另造一套存储。

## 写入（三层都通过后）

```js
AcademyLedger.record({
  domain: "TRANSACTION",
  dim: "DIM-2",
  pct: <知识层 score, 0-100>,
  score: <知识层 score>,
  total: 100,
  mode: "PK-BK-DIM2",
  positionId: "BK",
  id: <本次作答唯一 id>,
  ts: new Date().toISOString()
});
```

- 只有 `evaluatePack(...).passed === true`（知识≥80 + 行为≥80 无 0 档 + 素养 3 题全对）才调 `AcademyLedger.record`。未通过：保留本地「本次未过」展示即可，不写 `best`。
- `pct` / `score` 用知识层得分；`mode: "PK-BK-DIM2"` 区分普通考试；不要直接写 `fs_care_profile` 或自己造 `fs_*` 键。
- 重复提交要换 `id`；`AcademyLedger.record` 会写 `fs_academy_ledger_v1` 的 `exams.TRANSACTION.DIM-2.best / last / attempts`。
- 日志里不要把其他维度写 0。缺测/未测 =「—」，不写 0。

## 读取（评）

- 评：读取 `AcademyLedger.snapshot({domain:"TRANSACTION"}).exams["DIM-2"]` → 展示 `best` / `last` / `lastTs`。
- 若没有 DIM-2 记录：显示「未测」，不要显示 0 分。
- 「下一步」：指向本学习包的重练 / 再到 DIM-4 带看（待批）。

## 验收（对应 P0 验收单）

- [ ] 考完 `AcademyLedger.record` 被调用且 `pct` 是知识层分数
- [ ] 刷新页面后 `best/last` 仍在
- [ ] 未通过不写 best（attempts 只在本地展示）
- [ ] 没有 DIM-2 记录时显示「未测」而不是 0
- [ ] 未写其他维度、未改 data/
