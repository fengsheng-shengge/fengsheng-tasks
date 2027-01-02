# PR 标题

```
fix(ci): 内容入库闸门拆两级判定，小程序 KB 改同源校验（解 #739 误判）
```

# PR 正文

## 背景

#739（`refactor/mini-kb-subpackages-20261231`，知识库正文拆入 9 个数据分包，主包 11.4MB→1.2MB）当前 open、`数据契约 + 接口冒烟（部署前闸门）` 红灯，失败点是「PR 实际新增/业务变更条目硬校验」这一步：

```
::error::派生产物发生变化但主库未变化；请从同一主库重建并同批提交
```

这是**闸门误判**，不是 #739 的数据有问题。#739 的改动性质是「分包搬迁 + manifest 重打包」，`data/entries.json` 没动、KB 与主库仍同源；但老闸门只看路径——`fs-mini-program/src/data/kb/` 下有文件变化 + 主库没变 → 直接硬失败，把「重构搬文件」等同于「手改派生产物」。

## 改动（2 文件，+29/−9）

1. `fs-mini-program/tools/kb_sync/kb_sync.js`
   - `--check` 不同源时 `process.exit(1)`（原恒 exit 0）。退出码即同源结论：0=与主库同源，1=主库已变而 KB 未同步。
   - `--check` 仍保持只读：不产出、不写 `baseline.json` 与 `sync.log`，可安全用于 CI。

2. `.github/workflows/content-intake.yml`「PR 实际新增/业务变更条目硬校验」拆两级
   - **一级·硬失败（维持现状）**：`data/domains/`、`data/v3/split/`、`data/truth.json` 变了而主库没变 → 仍直接 `exit 1`。
   - **二级·同源即放行（新增）**：`fs-mini-program/src/data/kb/`、`fs-mini-program/src/package-kb[0-9]+/data/` 变了 → 跑 `node fs-mini-program/tools/kb_sync/kb_sync.js --check`，只有**不同源**才失败，并提示重跑 `--sync`；同源放行，允许分包搬迁/重构类改动。
   - 同一处附带两件小事：
     - `CHANGED_FILES` 取 diff 时加 `-c core.quotepath=false`。`data/domains/` 38 个文件名全是中文，Git 默认转义成 `"\344\270\232..."`，导致一级硬失败的正则 `^data/domains/` 永远匹配不上、硬失败形同虚设（本地实测发现；`review-gate` 步骤早就是同一写法，此处对齐）。
     - 判定改用 here-string（`grep -qE ... <<< "$CHANGED_FILES"`），不再 `git diff | grep -q`：grep 提前退出会让上游吃 SIGPIPE，叠加 `set -o pipefail` 后判定会假性转绿。
     - `Setup Node` 步骤上移到硬校验之前，供二级判定调用 Node 20。

不碰 `data/`、不碰 `migrations/`。

## 本地实测（三种场景全覆盖）

在工作树外建临时仓库复刻该步骤的 shell（脚本直接从 YAML 抽取，跑的就是 CI 会跑的那段），逐场景断言退出码：

| 场景 | 期望 | 实测 |
|---|---|---|
| S1 同源放行（KB 分片搬进 `package-kb0/data/` + manifest 重打包，主库不动） | 0 | 0 ✅ |
| S2 不同源拦截（KB 变了但主库相对基线已漂移） | 1 | 1 ✅（提示重跑 `--sync`） |
| S3a `data/domains/业主.json` 变更、主库未变 | 1 | 1 ✅ |
| S3b `data/v3/split/shards/RULE.json` 变更、主库未变 | 1 | 1 ✅ |
| S3c `data/truth.json` 变更、主库未变 | 1 | 1 ✅ |
| S4 无关变更（README） | 0 | 0 ✅ |

同一场景喂**旧版步骤**（main 现状）：S1 判为 `exit 1`，完整复现 #739 的误判。

## #739 怎么因此解围

拿 #739 真实内容（`9e8422a5`）跑新旧两版这段 shell（base=main `f6e9f51`）：

- 旧版：`exit 1` —— `::error::派生产物发生变化但主库未变化`
- 新版：`exit 0` —— `kb_sync --check` 输出 `changed: false`（`source_md5 = baseline_md5 = bc1256ee`，count 6427，`last_sync 2026-12-31 02:42:55`），判定「小程序 KB 与主库同源，放行」

即**本 PR 合并后，#739 只需 update-branch 复跑，`数据契约 + 接口冒烟` 即转绿**，无需改 #739 一个字节。合入顺序上两者不冲突：#739 未触及 `kb_sync.js` 的 `check()` 与命令行分发那几行，先合本 PR 再 update-branch，#739 会自动带上新的退出码语义。

**注意**：#739 自带 12-31 的新基线。当前 main 的 `baseline.json` 仍停在 `61f5207a`（2026-12-24），而主库 `entries.json` 已是 `bc1256ee` —— main 自身跑 `--check` 就是红灯（漂移）。所以：

- 任何「KB 有改动、基线又没跟上主库」的 PR 会被要求重跑 `--sync`（这正是这条闸门该干的事）；
- #739 合并后漂移即消除，main 与基线重新对齐。

## 审核说明

- 本 PR 含 `.github/workflows/` 变更，按规范属需生哥点头的范围；**未加 `review-approved`、未合并**，等生哥裁决。
- 当前 `content-intake` 的「审核状态闸门」会因为缺 `review-approved` 而红，属预期（#518 起全量强制）。
- 回滚成本极低：整体 `git revert` 一个 commit；若只想收回中文路径那处修正，删掉 `-c core.quotepath=false` 即可。
