#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把交接区里已审核的批次整理成可开 PR 的数据变更。

安全默认：不加 --apply 时只做预演，不写任何文件。
加 --apply 后，先做完整自检（字段保留、ID 唯一、计数一致），全部通过才写：
  - data/entries.json
  - data/domains/<domain>.json（只重写受影响域）
  - data/domains/_manifest.json
  - 被选中的交接区批次文件（从 --source-ref 复制到当前工作区）

用法：
  python3 scripts/publish_pr.py --source-ref main
  python3 scripts/publish_pr.py --source-ref origin/collector/xxx --batch 旅居A2 --apply
"""
import argparse
import datetime
import json
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
INTAKE_DIR = "小马丫交接区"
ENTRIES_PATH = ROOT / "data/entries.json"
MANIFEST_PATH = ROOT / "data/domains/_manifest.json"
DOMAINS_DIR = ROOT / "data/domains"

APPROVED_MARKERS = ("approved", "已通过", "审核通过", "审核已通过")
PENDING_MARKERS = ("待审", "未通过", "rejected", "驳回")
REQUIRED_ENTRY_FIELDS = ("id", "name", "domain", "entryType", "cq", "ola", "cp", "detail")

# 修订类批次（SPEECH-RISK-20261218-01 那类话术/合规修订）：不是新词条入库批次，
# 不做 REQUIRED_ENTRY_FIELDS 校验，不当作新词条入 entries.json，只归档留痕。
# 判定全部基于批次自身可核查字段，不写死文件名或批次 ID：
#   1) 条目带非空 change 字段（修订记录形态：{id, name, reviewStatus, change}）；
#   2) 批次 type 字段声明为修订类（revision / 修订 / compliance_revision 等）；
#   3) source_file 指向已有数据文件（data/ 下 .json），说明产物已在原库生效、本次只是留痕。
REVISION_TYPE_MARKERS = ("revision", "修订", "compliance_revision", "speech_compliance")


def is_revision_batch(batch):
    """判定是否为修订类批次（非新词条入库）。任一命中即返回 True。"""
    if not isinstance(batch, dict):
        return False
    entries = batch.get("entries")
    if isinstance(entries, list) and any(
        isinstance(e, dict) and str(e.get("change") or "").strip() for e in entries
    ):
        return True
    batch_type = str(batch.get("type") or "").strip().lower()
    if batch_type and any(m in batch_type for m in REVISION_TYPE_MARKERS):
        return True
    source_file = str(batch.get("source_file") or "").strip()
    if source_file.startswith("data/") and source_file.endswith(".json"):
        return True
    return False


def git(*args, check=True):
    return subprocess.run(
        ["git", "-c", "core.quotepath=false", *args],
        cwd=ROOT,
        check=check,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )


def list_intake_files(ref):
    out = subprocess.check_output(
        ["git", "-c", "core.quotepath=false", "ls-tree", "-r", "-z", "--name-only", ref, "--", INTAKE_DIR],
        cwd=ROOT,
    )
    return [p.decode("utf-8") for p in out.split(b"\0") if p]


def read_ref_file(ref, path):
    return subprocess.check_output(
        ["git", "-c", "core.quotepath=false", "show", f"{ref}:{path}"],
        cwd=ROOT,
    ).decode("utf-8")


def load_batch(text):
    """只接受带 entries 数组的批次对象；JSONL/裸数组不是发布批次。"""
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        return None
    if not isinstance(data, dict) or not isinstance(data.get("entries"), list):
        return None
    return data


def norm(value):
    return str(value or "").strip().lower()


def is_approved(status):
    s = norm(status)
    if not s or any(m in s for m in PENDING_MARKERS):
        return False
    return any(m in s for m in APPROVED_MARKERS)


def is_pending_item(item):
    if not isinstance(item, dict):
        return False
    s = norm(item.get("reviewStatus") or item.get("review_status"))
    return bool(s) and any(m in s for m in PENDING_MARKERS)


def normalize_entry(raw, batch):
    if not isinstance(raw, dict):
        raise ValueError("条目不是对象")
    entry = dict(raw)
    entry_id = str(entry.get("id") or "").strip()
    if not entry_id:
        raise ValueError("条目缺少 id")
    entry["id"] = entry_id

    domain = str(entry.get("domain") or batch.get("domain") or "").strip()
    if domain:
        entry["domain"] = domain
    sub_scene = str(entry.get("subScene") or batch.get("subScene") or "").strip()
    if sub_scene:
        entry["subScene"] = sub_scene

    missing = [k for k in REQUIRED_ENTRY_FIELDS if not str(entry.get(k) or "").strip()]
    if missing:
        raise ValueError(f"{entry_id} 缺字段: {', '.join(missing)}")

    entry.setdefault("sceneDomain", f"{domain}/{sub_scene}" if sub_scene else domain)
    entry.setdefault("alias", [])
    entry.setdefault("module_tags", [])
    entry.setdefault("stage_tags", [])
    entry.setdefault("consumer_tags", [])
    entry.setdefault("dim", "专业方案")
    entry.setdefault("oneLineAnswer", entry.get("ola", ""))
    entry.setdefault("tags", {"stage": [], "layer": []})
    return entry


def safe_filename(domain):
    return domain.replace("/", "_").replace("\\", "_")


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def set_output(key, value):
    path = os.environ.get("GITHUB_OUTPUT")
    if path:
        with open(path, "a", encoding="utf-8") as f:
            f.write(f"{key}={value}\n")


def validate_final(old_entries, new_entries, added, updated):
    """落盘前自检：不丢旧字段、不重复 ID、每条都有 domain/name。"""
    old_by_id = {e["id"]: e for e in old_entries if isinstance(e, dict) and e.get("id")}
    new_by_id = {e["id"]: e for e in new_entries if isinstance(e, dict) and e.get("id")}
    if len(new_by_id) != len(new_entries):
        raise SystemExit("❌ 自检失败：最终数据存在空 id 或重复 id")
    if len(new_entries) < len(old_entries):
        raise SystemExit("❌ 自检失败：最终条目数少于原主库，拒绝删除数据")

    for entry_id, old in old_by_id.items():
        new = new_by_id.get(entry_id)
        if new is None:
            raise SystemExit(f"❌ 自检失败：原条目丢失 {entry_id}")
        lost = set(old) - set(new)
        if lost:
            raise SystemExit(f"❌ 自检失败：{entry_id} 丢失字段 {', '.join(sorted(lost))}")
        if not new.get("domain") or not new.get("name"):
            raise SystemExit(f"❌ 自检失败：{entry_id} 缺 domain/name")

    for entry in new_entries:
        if not isinstance(entry, dict) or not entry.get("id") or not entry.get("domain") or not entry.get("name"):
            raise SystemExit("❌ 自检失败：存在无 id/domain/name 的条目")

    missing_ids = (set(added) | set(updated)) - set(new_by_id)
    if missing_ids:
        raise SystemExit(f"❌ 自检失败：变更 ID 未落库 {', '.join(sorted(missing_ids))}")


def build_body(source_ref, batches, added, updated, unchanged, domains, before, after):
    lines = [
        "## 自动发布：已审核批次",
        "",
        f"- 来源：`{source_ref}`",
        f"- 批次：{', '.join(b['label'] for b in batches)}",
        f"- 新增 **{len(added)}** 条，更新 **{len(updated)}** 条，未变化 {len(unchanged)} 条",
        f"- 条目总数：{before} → **{after}**",
        f"- 涉及域：{', '.join(sorted(domains)) or '无'}",
        "",
        "### 变更 ID",
    ]
    changed_ids = added + updated
    if changed_ids:
        shown = changed_ids[:80]
        lines.append(", ".join(f"`{i}`" for i in shown))
        if len(changed_ids) > len(shown):
            lines.append("")
            lines.append(f"<details><summary>其余 {len(changed_ids) - len(shown)} 条</summary>")
            lines.append("")
            lines.append(", ".join(f"`{i}`" for i in changed_ids[len(shown):]))
            lines.append("")
            lines.append("</details>")
    else:
        lines.append("无")
    lines += [
        "",
        "### 审核与检查",
        "",
        "- [ ] 审核人确认内容后添加 `review-approved` 标签",
        "- [ ] `数据契约 + 接口冒烟（部署前闸门）` 通过",
        "- [ ] `审核状态闸门` 通过",
        "",
        "> 本 PR 由 GitHub Actions 自动生成；合并前必须完成审核标签与两项检查。",
        "",
    ]
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source-ref", default="main", help="从哪个 ref 读取交接区批次")
    parser.add_argument("--batch", default="", help="只处理路径包含该字符串的批次")
    parser.add_argument("--apply", action="store_true", help="真正写入文件；默认只预演")
    parser.add_argument("--body-out", default="pr_body.md")
    args = parser.parse_args()

    ref = args.source_ref
    git("rev-parse", "--verify", ref)

    old_entries = json.loads(ENTRIES_PATH.read_text(encoding="utf-8"))
    if not isinstance(old_entries, list):
        print("❌ data/entries.json 顶层必须是数组", file=sys.stderr)
        return 1
    before_total = len(old_entries)
    entries = [dict(e) for e in old_entries if isinstance(e, dict)]

    index = {e["id"]: i for i, e in enumerate(entries) if e.get("id")}
    batches = []
    archived_batches = []
    added, updated, unchanged = [], [], []
    touched_domains = set()
    selected_batch_files = []
    seen_incoming = {}

    for path in list_intake_files(ref):
        if not path.endswith(".json"):
            continue
        if args.batch and args.batch not in path:
            continue
        try:
            batch = load_batch(read_ref_file(ref, path))
        except Exception as exc:
            print(f"⚠ 跳过无法读取的批次 {path}: {exc}")
            continue
        if not batch or not is_approved(batch.get("status")):
            continue

        # 修订类批次（话术/合规修订留痕）：不当新词条入库，跳过必填字段校验，
        # 只在 PR body 里归档留痕。仍检查待审条目，防止把未审修订当已审。
        if is_revision_batch(batch):
            pending = [e.get("id", "?") for e in batch["entries"] if is_pending_item(e)]
            if pending:
                print(
                    f"❌ 修订批次 {path} 状态为已通过，但仍有待审条目: {', '.join(map(str, pending[:10]))}",
                    file=sys.stderr,
                )
                return 2
            label = str(batch.get("batch") or batch.get("batch_id") or pathlib.Path(path).name)
            archived_batches.append({"label": label, "path": path, "entries": batch["entries"]})
            selected_batch_files.append(path)
            n = len(batch["entries"])
            print(f"📦 修订/留痕批次归档（不入库）: {path}" + (f"（{n} 条修订留痕）" if n else "（无条目，纯留痕）"))
            continue

        pending = [e.get("id", "?") for e in batch["entries"] if is_pending_item(e)]
        if pending:
            print(
                f"❌ 批次 {path} 状态为已通过，但仍有待审条目: {', '.join(map(str, pending[:10]))}",
                file=sys.stderr,
            )
            return 2

        label = str(batch.get("batch") or batch.get("theme") or pathlib.Path(path).parent.name)
        batch_changed = False
        for raw in batch["entries"]:
            try:
                entry = normalize_entry(raw, batch)
            except ValueError as exc:
                print(f"❌ {path}: {exc}", file=sys.stderr)
                return 2
            entry_id = entry["id"]

            if entry_id in seen_incoming and seen_incoming[entry_id] != entry:
                print(f"❌ 同一 id 在多个已审核批次中内容冲突: {entry_id}", file=sys.stderr)
                return 2
            seen_incoming[entry_id] = entry

            if entry_id in index:
                old = entries[index[entry_id]]
                merged = {**old, **entry}
                if merged != old:
                    entries[index[entry_id]] = merged
                    updated.append(entry_id)
                    touched_domains.add(merged["domain"])
                    if old.get("domain") and old["domain"] != merged["domain"]:
                        touched_domains.add(old["domain"])
                    batch_changed = True
                else:
                    unchanged.append(entry_id)
            else:
                index[entry_id] = len(entries)
                entries.append(entry)
                added.append(entry_id)
                touched_domains.add(entry["domain"])
                batch_changed = True

        if batch_changed:
            batches.append({"label": label, "path": path})
            selected_batch_files.append(path)

    if not added and not updated:
        if archived_batches:
            lines = ["## 自动发布：修订批次归档留痕（不入库）", ""]
            lines.append("以下为话术/合规修订类批次，产物已在原数据文件生效，本次仅归档留痕：")
            lines.append("")
            for b in archived_batches:
                lines.append(f"### {b['label']}")
                lines.append(f"- 来源：`{b['path']}`")
                for e in b["entries"]:
                    eid = e.get("id", "?")
                    name = e.get("name", "")
                    change = str(e.get("change") or "").strip()
                    lines.append(f"- `{eid}` {name}：{change or '（修订留痕）'}")
                lines.append("")
            body = "\n".join(lines)
            pathlib.Path(args.body_out).write_text(body, encoding="utf-8")
            set_output("changed", "false")
            set_output("title", "data: 修订批次归档留痕")
            print(f"修订批次归档 {len(archived_batches)} 个（不入库、不建 PR）")
            return 0
        body = "## 自动发布：没有新的已审核数据\n\n本次扫描未发现可发布的 approved 批次或条目。\n"
        pathlib.Path(args.body_out).write_text(body, encoding="utf-8")
        set_output("changed", "false")
        set_output("title", "data: 无新增已审核数据")
        print("没有可发布的已审核数据")
        return 0

    validate_final(old_entries, entries, added, updated)

    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    old_files = manifest.get("files") or {}
    groups = {}
    for entry in entries:
        groups.setdefault(entry["domain"], []).append(entry)

    counts = {domain: len(items) for domain, items in groups.items()}
    files = {domain: old_files.get(domain) or f"{safe_filename(domain)}.json" for domain in groups}
    if sum(counts.values()) != len(entries):
        print("❌ 自检失败：manifest counts 合计与条目数不一致", file=sys.stderr)
        return 2

    new_manifest = {
        "version": manifest.get("version", 2.0),
        "updated_at": datetime.date.today().isoformat(),
        "total": len(entries),
        "domains": len(groups),
        "counts": counts,
        "files": files,
    }

    body = build_body(ref, batches, added, updated, unchanged, touched_domains, before_total, len(entries))
    if archived_batches:
        body += "\n### 修订批次归档（不入库）\n\n"
        for b in archived_batches:
            body += f"- `{b['path']}`：{b['label']}（{len(b['entries'])} 条修订留痕，产物已在原数据文件生效）\n"
    pathlib.Path(args.body_out).write_text(body, encoding="utf-8")
    title = f"data: 自动发布已审核批次（+{len(added)}/-{len(updated)}）"
    set_output("changed", "true")
    set_output("title", title)

    print(f"批次: {', '.join(b['label'] for b in batches)}")
    print(f"新增 {len(added)} 条，更新 {len(updated)} 条，未变化 {len(unchanged)} 条")
    print(f"总数 {before_total} → {len(entries)}；涉及域: {', '.join(sorted(touched_domains))}")

    if not args.apply:
        print("预演模式：未写入任何文件（加 --apply 才会落盘）")
        return 0

    write_json(ENTRIES_PATH, entries)
    for domain in sorted(touched_domains):
        if domain in groups:
            write_json(DOMAINS_DIR / files[domain], groups[domain])
    write_json(MANIFEST_PATH, new_manifest)

    for path in selected_batch_files:
        dest = ROOT / path
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(read_ref_file(ref, path), encoding="utf-8")

    print(f"已写入 entries/domains/manifest 与 {len(selected_batch_files)} 个批次文件")
    return 0


if __name__ == "__main__":
    sys.exit(main())
