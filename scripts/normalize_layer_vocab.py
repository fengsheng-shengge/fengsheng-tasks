#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 tags.layer 旧词表统一成道法术器规范值（数组）。

背景（第五轮线上巡检 P1-3）：
  - 226 条中文标签（业主出售 49 / 法规政策 92 / 学区教育 60 / 房东出租 25）
  - 26 条非法值 shi（全部是 DATA 市场数据词条）
  - 8 条字符串类型 qi（值合法但类型不是数组）
  以上条目在 /entry/ 层级导轨四步全灰，/scene/ 的 layer 分组也会漏掉它们。

映射表：
  道 -> dao      法 -> fa      术 -> shu      器 -> qi
  shi -> qi      仅当 entryType=DATA（26 条均为市场数据/校准卡/评估卡，
                 字典 layers.v1.json 定义 qi = 工具、模板、表单、数据与外部资源）
  "qi" -> ["qi"] 字符串归一为数组

用法:
  python3 scripts/normalize_layer_vocab.py --check   # 只检查，有旧值则退出码 1
  python3 scripts/normalize_layer_vocab.py --write   # 写回 data/entries.json
写回后必须执行:
  python3 scripts/rebuild_all.py
  python3 scripts/check_data_contract.py
"""
import argparse
import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ENTRIES_PATH = ROOT / 'data' / 'entries.json'

LAYER_ORDER = ['dao', 'fa', 'shu', 'qi']
LEGACY_LAYER_MAP = {'道': 'dao', '法': 'fa', '术': 'shu', '器': 'qi'}
SHI_VALUE = 'shi'
SHI_TARGET = 'qi'
SHI_ALLOWED_ENTRY_TYPES = {'DATA'}


def normalize_entry(entry):
    """返回 (status, reason, new_layer)。status: skip/noop/change/badtype/unknown/empty"""
    tags = entry.get('tags')
    if not isinstance(tags, dict) or 'layer' not in tags:
        return 'skip', None, None

    raw = tags['layer']
    if isinstance(raw, str):
        values = [raw]
    elif isinstance(raw, list):
        values = raw
    else:
        return 'badtype', type(raw).__name__, None

    if not values:
        # 空数组 = 尚未分层，按“待定”保留，不猜测
        return 'empty', repr(raw), None

    mapped = []
    reasons = set()
    for value in values:
        if value in LAYER_ORDER:
            target = value
        elif value in LEGACY_LAYER_MAP:
            target = LEGACY_LAYER_MAP[value]
            reasons.add(f'{value}->{target}')
        elif value == SHI_VALUE and entry.get('entryType') in SHI_ALLOWED_ENTRY_TYPES:
            target = SHI_TARGET
            reasons.add(f'shi->{target}')
        else:
            return 'unknown', repr(value), None
        if target in mapped:
            reasons.add('dedup')
            continue
        mapped.append(target)

    if isinstance(raw, str):
        reasons.add('str->list')
    if not reasons and raw == mapped:
        return 'noop', None, None
    return 'change', ','.join(sorted(reasons)), mapped


def main():
    parser = argparse.ArgumentParser(description='归一化 tags.layer 词表')
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--check', action='store_true', help='只检查，存在旧值/非法值则退出码 1')
    group.add_argument('--write', action='store_true', help='把规范值写回 data/entries.json')
    args = parser.parse_args()

    entries = json.loads(ENTRIES_PATH.read_text(encoding='utf-8'))
    if not isinstance(entries, list):
        print('❌ data/entries.json 顶层必须是数组')
        return 1

    reason_counter = Counter()
    changes = []
    problems = []
    empty_pending = []
    with_layer = 0
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        if isinstance(entry.get('tags'), dict) and 'layer' in entry['tags']:
            with_layer += 1
        status, reason, new_layer = normalize_entry(entry)
        if status == 'change':
            reason_counter[reason] += 1
            changes.append((entry, new_layer))
        elif status == 'empty':
            empty_pending.append(entry.get('id'))
        elif status in ('badtype', 'unknown'):
            problems.append((entry.get('id'), status, reason))

    print(f'条目总数: {len(entries)}；带 tags.layer: {with_layer}；需归一: {len(changes)}')
    for reason, count in reason_counter.most_common():
        print(f'  - {reason}: {count}')
    if empty_pending:
        print(f'  - 保留待定（layer=[]，不猜测）: {len(empty_pending)} 条 {empty_pending[:10]}')

    if problems:
        print(f'\n❌ 存在无法按映射表归一的 layer 值 {len(problems)} 条（不做猜测）:')
        for entry_id, status, reason in problems[:20]:
            print(f'  - id={entry_id} status={status} value={reason}')
        return 1

    if args.check:
        if changes:
            print('\n❌ tags.layer 仍存在旧词表/非数组值，请运行 --write 后重建分片')
            return 1
        print('✅ tags.layer 全部为道法术器规范数组')
        return 0

    if not changes:
        print('✅ 无需改写')
        return 0

    for entry, new_layer in changes:
        entry['tags']['layer'] = new_layer
    text = json.dumps(entries, ensure_ascii=False, indent=2) + '\n'
    ENTRIES_PATH.write_text(text, encoding='utf-8')
    print(f'\n✅ 已写回 {ENTRIES_PATH.relative_to(ROOT)}，共 {len(changes)} 条')
    print('下一步: python3 scripts/rebuild_all.py && python3 scripts/check_data_contract.py')
    return 0


if __name__ == '__main__':
    sys.exit(main())
