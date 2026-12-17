# LS11-106 补丁 v2 复验（delta 报告）

- 复验人：测试工程师
- 复验时间：2026-12-17
- 方式：只读。未合并、未推送、未部署
- 基线：`fengsheng-tasks` @ `c48dc27`（**从基线全新 `git apply`，未复用 v1 已应用状态**）
- v2 补丁：`/trae/shared/…/w1-106/ls11-106-canonical-description-v2.patch`
- 独立副本：`/tmp/ls11-106-v2`（v2 应用）、`/tmp/ls11-106-v1`（v1 对照，用于逐文件比对）；验证完毕后均已移除

## 结论

**「v2 相对 v1 只差这一处」成立。**

两版应用后的工作树逐文件比对（`diff -rq` + md5 全量），**唯一差异文件是 `scene/index.html`，且该文件内唯一差异行是 `meta name="description"`**；13 页 canonical 内容、首页 description、13 条测试断言、其余 12 个 HTML 全部逐字节相同。

| 项 | 内容 | 结论 |
|---|---|---|
| 1 | 字节数 11,153 + sha256 `a97cc9a5…7e6d` + `git apply --check` | PASS |
| 2 | 与 v1 差异仅在 `scene/index.html` 的 meta description | PASS（14 文件 md5 全同） |
| 3 | scene description 无阿拉伯数字、无「数字+条」、无 6,413 / 6,427 | PASS |
| 4 | canonical 13/13、sitemap 38/38、首页 description 唯一且无数字 | PASS |
| 5 | seo 42/42、arch 72/72、report-drafts 30/30 | PASS |
| 6 | `_worker.js` / `data/` / `migrations/` 零改动 | PASS |

---

## 1. 完整性与应用（PASS）

```
$ wc -c …/ls11-106-canonical-description-v2.patch
11153 …/ls11-106-canonical-description-v2.patch

$ sha256sum …/ls11-106-canonical-description-v2.patch
a97cc9a556e71d555011232ecd8620e84c6b0a1347ccabf37cd0f2942a017e6d  …/ls11-106-canonical-description-v2.patch
```

声明 11,153 字节 / `a97cc9a5…7e6d` —— 一致。`git apply --check -v` 对 15 个文件逐个检查通过，随后 `git apply` 成功：

```
$ git diff --stat
 ... 15 files changed, 29 insertions(+), 1 deletion(-)
 scene/index.html                      |  3 ++-
 tests/seo-canonical-sitemap.test.js   | 14 ++++++++++++++
 (其余 13 个 HTML 各 1 insertion)
```

`+29 −1` 与 v2 声明一致（v1 为 `15 files changed, 28 insertions(+)`）。

---

## 2. v1 → v2 差异定位（PASS）

### 2.1 补丁文本 diff（`diff -u v1.patch v2.patch`）

仅出现一个 hunk 区域，落在 `scene/index.html`：

```
@@ -119,17 +119,19 @@
 diff --git a/scene/index.html b/scene/index.html
-index e2b7cb6..7c5fe91 100644
+index e2b7cb6..9964074 100644
-@@ -4,6 +4,7 @@
+@@ -4,7 +4,8 @@
+-<meta name="description" content="风声场景导航 · … · 6,413条知识底座">
 +<link rel="canonical" href="https://fengsheng.tech/scene/">
- <meta name="description" content="风声场景导航 · … · 6,413条知识底座">
++<meta name="description" content="风声场景导航 · … · 覆盖居住服务全流程的专业词条库">
```

### 2.2 应用结果树 diff（更硬的证据）

```
$ diff -rq --exclude=.git /tmp/ls11-106-v1 /tmp/ls11-106-v2
Files /tmp/ls11-106-v1/scene/index.html and /tmp/ls11-106-v2/scene/index.html differ

$ diff -u v1/scene/index.html v2/scene/index.html
@@ -5,7 +5,7 @@
 <title>风声聚匠星云 · 场景导航</title>
 <link rel="canonical" href="https://fengsheng.tech/scene/">
-<meta name="description" content="风声场景导航 · 买方/租户/卖家/业主/房东 全生命周期场景 · 道法术器四层词条 · 6,413条知识底座">
+<meta name="description" content="风声场景导航 · 买方/租户/卖家/业主/房东 全生命周期场景 · 道法术器四层词条 · 覆盖居住服务全流程的专业词条库">
 <style>
```

即：canonical 行位置与内容不变，仅 description 文本替换（原地一行）。

### 2.3 逐文件 md5（15 个文件全量）

| 文件 | v1 md5 | v2 md5 | 结果 |
|---|---|---|---|
| academy/core-courses/learn/index.html | b9671194… | b9671194… | 相同 |
| academy/ext-courses/index.html | c90ad033… | c90ad033… | 相同 |
| academy/match/index.html | 9ac64acb… | 9ac64acb… | 相同 |
| agent-academy/index.html | 55bc7fbb… | 55bc7fbb… | 相同 |
| ai-advisor/index.html | 532cbae7… | 532cbae7… | 相同 |
| evidence/index.html | 20953bb3… | 20953bb3… | 相同 |
| index.html | d4751351… | d4751351… | 相同 |
| ip-design/index.html | 814c3a7b… | 814c3a7b… | 相同 |
| purchase/index.html | 3b4f3eba… | 3b4f3eba… | 相同 |
| sales-champion/index.html | e246538d… | e246538d… | 相同 |
| **scene/index.html** | **ff4839fb…** | **9dc64ac5…** | **不同（唯一）** |
| shuowenjiedao/index.html | 39524fd2… | 39524fd2… | 相同 |
| tests/seo-canonical-sitemap.test.js | 87f4a688… | 87f4a688… | 相同 |
| toolkit/methodology/index.html | 89f4e303… | 89f4e303… | 相同 |
| trust-package/index.html | bec5f95e… | bec5f95e… | 相同 |

---

## 3. scene meta description 内容检查（PASS）

现文（`scene/index.html` L8，`<head>` 内）：

```html
<meta name="description" content="风声场景导航 · 买方/租户/卖家/业主/房东 全生命周期场景 · 道法术器四层词条 · 覆盖居住服务全流程的专业词条库">
```

| 检查点 | 实测 |
|---|---|
| 标签数 | 1（无重复） |
| 长度 | 60 字符 / 155 UTF-8 字节 |
| 阿拉伯数字（含全角 `０-９`） | `[]` — 零处 |
| 「数字+条」组合 `/\d[\d,，.]*\s*条/` | `[]` |
| 含 6,413 / 6，413 / 6,427 | false / false / false |
| 中文数字 | 仅「四」（出自「四层词条」，非阿拉伯数字，不在禁止项） |
| 基线原文（对照） | `… · 6,413条知识底座` → 已被替换，旧数字未残留 |

---

## 4. 其余验收点复核（PASS）

- **canonical 13/13**：每页整文件 1 条、均在 head 内 L7、值与目标 URL 逐字相等、不带 `?`/`#`；逐条明细与 v1 报告完全一致（含 `scene`）。
- **sitemap**：`条目 38；对齐 38；不一致 0；无 canonical 0；缺文件 0`。
- **首页 description**：`head 内 1 条 / 全文件 1 条`，91 字符 / 273 字节，数字匹配 `[]`，原文与 v1 相同（md5 相同佐证）。

---

## 5. 测试执行（PASS）

环境：Node **v22.23.4**（CI 为 Node 20，环境差异事实）；仓库无 `node_modules`。

| 命令 | 结果 |
|---|---|
| `node --test tests/seo-canonical-sitemap.test.js` | `# tests 42 / # pass 42 / # fail 0` |
| `node tests/arch-validation.test.js` | `✅ 通过: 72 / ❌ 失败: 0 / 总计 72` |
| `NODE_PATH=/tmp/ls11-106-deps2/node_modules node scripts/test_report_drafts.js` | `结果：30/30 项测试全部通过。` |

report-drafts 依赖 `jsdom`，仓库未随附，已把 `jsdom@29.1.1` 装在临时目录 `/tmp/ls11-106-deps2`（不写入任何仓库/工作副本）后实跑。测试文件本身与 v1 逐字节相同（md5 `87f4a688…`），13 条新增断言未变。

---

## 6. 禁区与回归（PASS）

```
$ git diff --name-only | grep -E '(^|/)_worker\.js|^data/|^migrations/'
零命中：无 _worker.js / data/ / migrations

$ git diff --name-status        # 15 行，全部 M，无 A/D
$ git status --porcelain --untracked-files=all | wc -l
15
$ git diff --check              # 无空白/CRLF 告警
```

主仓库 `/workspace/fengsheng-tasks-ckyfw7xe` 的验证副本全部以 `c48dc27` 为基线（`git worktree add --detach … c48dc27`），本轮复验未在工作区就地改动、未合并、未推送。

需同步一个事实：复验期间主仓库分支 `trae/agent-11a8a971db1fab09` 的 HEAD 由 `c48dc27` 前进到 **`c84d8e8 feat: update workspace`**，该提交**只新增了上一轮 v1 复验报告一个文件（+227 行）**，未包含任何补丁代码；工作区 `git status` 除本轮未跟踪的 delta 报告外无其它改动。该提交非本次复验所为，来源为外部进程/上游操作，仅作事实登记。

---

## 7. 观察项（事实陈述，不影响本次判定）

1. 共享目录下另存在 **`ls11-106-canonical-description-v3.patch`（15,398 字节，16:54，晚于 v2）**，未在本轮要求范围内，**未复验**。若 v3 才是待发布版本，需另行复验。
2. v2 的 scene description 仍保留中文数字「四」（四层词条），符合「不含阿拉伯数字」的要求；若后续要求文案彻底无数字，需再改。
3. 页面 description 与词条总数的关系（实测）：
   - sitemap 38 页的 meta description 中，**已无任何页面出现「6,413」**（全仓 HTML 用 `name="description"…6,413` 检索也是零命中）；scene 是最后一处，本轮已清。
   - 仍有 1 页 description 命中「数字+条」：`academy/core-courses/` 的 `…另附 16 条经数据验证的站外优质自媒体学习资源…`——这是站外资源条数，不是词条总数口径，与本次整改目标不冲突，仅作事实登记。
   - 长度：首页 273 字节、scene 155 字节；首页超常见 SERP 截断区（约 160 字节）为既有事实，非本次改动引入。
