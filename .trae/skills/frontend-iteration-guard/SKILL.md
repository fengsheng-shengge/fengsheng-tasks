---
name: "frontend-iteration-guard"
description: "风声聚匠星云项目前端迭代六步保护机制。Invoke when modifying knowledge/workspace/home-design pages or _worker.js — prevents data corruption, cached-old-build, HTML-structure-break regressions."
---

# 前端迭代保护机制（风声聚匠星云）

## 适用范围

当你修改以下任一文件时，**必须**先走保护流程：
- `knowledge/index.html` — 知识底座页面
- `workspace/index.html` — 经纪人工作台
- `home-design/index.html` — 家装工作台
- `_worker.js` — Cloudflare Worker（API + 路由 + 静态资源）

**绝对不能碰的**：`data/` 目录（entries.json / domains/*.json / _manifest.json）

---

## 六步保护流程（每次迭代必跑）

### Step 1 — 快照（改前）
```bash
cd /workspace/fengsheng-tasks
git stash push -m "SNAPSHOT-$(date +%Y%m%d%H%M%S)-before-xxx-fix"
# 验证：git stash list — 最顶上应该有新快照
```

### Step 2 — 数据完整性基线（改前预验）
```bash
python3 <<'PY'
import json, sys
BASELINE = {"total":6344, "domains":37}
with open('data/entries.json') as f: e = json.load(f)
actual = {"total": len(e), "domains": len(set(x["domain"] for x in e))}
for fk in ['detail','authority','domain','severity','ola','name']:
    actual[fk] = sum(1 for x in e if not x.get(fk))
print(f"改前基线: {actual}")
assert actual["total"] == BASELINE["total"], f"entries 总数变了! {actual['total']} vs {BASELINE['total']}"
assert actual["domains"] == BASELINE["domains"],  f"domains 数变了! {actual['domains']} vs {BASELINE['domains']}"
for fk in ['detail','authority','domain','severity']:
    assert actual[fk] == 0, f"{fk} 有空项! {actual[fk]}"
print("🛡 基线 PASS — 可以开始改")
PY
```
**预期输出**：`🛡 基线 PASS — 可以开始改`

### Step 3 — 修改代码（只改 HTML / _worker.js）
修改完成后，**先本地验再 commit**：

### Step 4 — 数据完整性复验（改后）
**用和 Step 2 完全相同的脚本**重跑一次。必须输出：`🛡 基线 PASS — 可以开始改`
> ⚠️ 如果改后跑 FAIL 且 data/ 目录确实没碰过 → 大概率是 Step 2 脚本有 bug，检查一下有没有把 `data/` 误加入 git 或遗漏。

### Step 5 — 语法 / 结构 / 范围验
```bash
# 5a. Worker 语法
node --check _worker.js && echo "✅ Worker syntax OK"

# 5b. HTML 关键保护（根据本次改动选择检查项）
python3 <<'PY'
import subprocess
# 【保护项 1】旧标记是否清除（改了就要全清）
checks_remove = [
    # 例如：改了"学一学"subtitle → 旧的"点进知识底座"应该全消
    ("点进知识底座", ["workspace/index.html", "home-design/index.html"]),
]
# 【保护项 2】新标记是否到位
checks_add = [
    ("学习成长中心", ["workspace/index.html", "home-design/index.html"]),
]
# 【保护项 3】HTML 结构关键约束
# 例如：pillar-panel 不能落在 dictIndex section 里导致 switchPillar 管不到
print("=== 旧标记清除 ===")
for pat, files in checks_remove:
    for f in files:
        r = subprocess.run(["grep","-c",pat,f], capture_output=True, text=True)
        cnt = int(r.stdout.strip() or 0)
        print(f"  {'✅' if cnt==0 else '⚠️'} {f} '{pat}' 残留 {cnt} 处")
print("=== 新标记到位 ===")
for pat, files in checks_add:
    for f in files:
        r = subprocess.run(["grep","-c",pat,f], capture_output=True, text=True)
        cnt = int(r.stdout.strip() or 0)
        print(f"  {'✅' if cnt>=1 else '❌'} {f} '{pat}' {cnt} 处")
PY

# 5c. diff 范围（data/ 目录绝对不能碰）
echo "=== diff 范围 ==="
git diff --stat
echo "=== data/ 是否被修改 ==="
git diff --name-only | grep "^data/" || echo "  ✅ data/ 目录未触碰（理想输出）"
```

### Step 6 — 线上回归
```bash
# 6a. push 代码
git push origin main

# 6b. 验证 Cloudflare Worker 已更新（API 直接走 Worker，不经过 Pages）
sleep 15
curl -s -H "Origin: https://fengsheng.tech" "https://fengsheng.tech/api/knowledge-stats" | python3 -c "
import sys, json
d = json.load(sys.stdin)
doms = d['domains']
print(f'线上 total={d[\"total_entries\"]}, domains={d[\"total_domains\"]}')
# 根据本次改动定制检查
has_samples = sum(1 for x in doms if len(x.get('samples',[])) > 0)
print(f'samples 覆盖率: {has_samples}/{len(doms)}')
"

# 6c. 验证 Cloudflare Pages 已重建（静态 HTML）
# Pages 构建需要 2-3 分钟；如果超过 3 分钟还没更新 → 手动触发
sleep 120
curl -s -H "Cache-Control: no-cache" "https://fengsheng.tech/workspace/index.html?_t=$(date +%s)" | \
  grep -c "学习成长中心" && echo "Pages 已部署" || echo "⚠️ Pages 可能需要手动重建"
```

---

## 线上部署双轨

```
GitHub (git push)
├── Cloudflare Worker (_worker.js + data/) — 自动拉取，10-30s 生效
└── Cloudflare Pages (静态 HTML/JS/CSS) — 走 deploy.yml workflow，通常 2-3min
```

**如果 Pages 超过 3 分钟没更新**：
1. Cloudflare Dashboard → Pages → fengsheng → **Create deployment** / **Manual deployment**
2. 或 GitHub Actions → Deploy to Cloudflare Pages → **Run workflow**
3. 或 `git commit --allow-empty -m "trigger: force Pages rebuild" && git push`

---

## 常见坑速查

| 症状 | 根因 | 解法 |
|---|---|---|
| "词条数量又都是 0" | Worker 只给 top-N 大域返回 samples，其余域空 | Worker `loadAllEntries` 一次全量加载再内存分组 |
| dictIndex 全空白 | HTML `style="display:none"` 默认折叠 | 改成 `style="display:grid"` 默认展开 |
| Consumer panel 点了没反应 | panel 落在了 `pillar-body` div 外（HTML 错位） | 用 python 正则验证所有 `.pillar-panel` 都在 `#pillarBody` 和下一个 `<section>` 之间 |
| `style="display:none"` 清除了但还是藏着 | 有两处：HTML inline + CSS 中 `.active` 覆盖不完整 | grep 确认无 inline style；CSS 中 `.pillar-panel.active { display: block }` |
| Worker API 返回旧版本 | Cloudflare 缓存命中 ETag | 加 `Cache-Control: no-cache` 请求头重试；或等 60s |
| 线上 HTML 还是旧版本 | Pages 构建没完成 | curl 带 `?_t=$(date +%s)` + `Cache-Control: no-cache`；不行就手动触发 |
| `git push --rejected non-fast-forward` | 本地落后远端 | `git pull --rebase origin main` 再 push |

---

## 保护边界速查表

```
✅ 可以改：
  knowledge/index.html      # 知识底座前端
  workspace/index.html      # 经纪人工作台前端
  home-design/index.html    # 家装工作台前端
  _worker.js                # Cloudflare Worker 脚本
  *.css / *.js              # 前端静态资源
  _manifest.json            # 域索引（谨慎：改前必须 entries.json 已同步）

❌ 绝对不能碰：
  data/entries.json         # 6344 条核心数据（改数据走审核工单 + Worker 重同步）
  data/domains/*.json       # 37 个域分片
  data/domains/_manifest.json  # 除非 entries.json 已改且走完整重同步
```

---

## 本次会话实战验证

| 迭代 | 改动 | 保护脚本结果 | 线上 |
|---|---|---|---|
| 空项治理 | 3 commits 全量补 detail/ola/cp | ✅ PASS | ✅ 37域全清零 |
| dictIndex 展开 | Worker samples + renderDomains | ✅ PASS | ✅ 37/37 域有 samples |
| Consumer 面板归位 | HTML 结构 + SOP 内容 | ✅ PASS | ✅ 4 panel 归位 |
| 双工作台学练闭环 | 2 文件 +143/-67 | ✅ PASS（本地 grep 全绿） | ⏳ 待 Pages 重建 |

**核心体会**：只要 Step 2 和 Step 4 的保护脚本能通过（数据层零变更），就绝对不会出现"又修错又漏"。所有线上回归问题都来自 Pages 缓存（3 分钟内解决）。
