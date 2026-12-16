#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""知识底座单城市样板入口的展示开关回归测试。"""

import json
import os
import re
import unittest

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAGE = os.path.join(BASE, 'knowledge', 'atlas', 'index.html')
HOME = os.path.join(BASE, 'knowledge', 'index.html')


class TestKnowledgeCityVisibility(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = open(PAGE, encoding='utf-8').read()

    def test_switch_defaults_off_for_national_scope(self):
        self.assertRegex(self.html, r'const\s+SHOW_CITY_SAMPLE\s*=\s*false\s*;')

    def test_all_city_sample_surfaces_are_marked_hidden(self):
        # 顶部城市选择器、北京政策快捷词、城市知识体系整区
        for marker in ('class="fs-top-city" data-city-sample hidden',
                       'data-city-sample hidden style=',
                       'id="city-arch" data-city-sample hidden'):
            self.assertIn(marker, self.html)
        self.assertNotIn('id="city-arch">\n', self.html)

    def test_hidden_attribute_cannot_be_overridden_by_display_css(self):
        self.assertIn('[data-city-sample][hidden]{display:none!important}', self.html)

    def test_city_api_is_not_requested_when_switch_off(self):
        self.assertRegex(
            self.html,
            r'async function loadCityArch\(\)\s*\{\s*if\s*\(\s*!SHOW_CITY_SAMPLE\s*\)\s*return\s*;')

    def test_content_is_preserved_for_future_multi_city_restore(self):
        # 只隐藏，不删除城市专题内容/渲染逻辑/数据入口
        self.assertIn('底座调用北京知识体系', self.html)
        self.assertIn('async function loadCityArch()', self.html)
        self.assertIn("domain:'城市数据'", self.html)

    def test_initial_counts_match_current_truth(self):
        truth_path = os.path.join(BASE, 'data', 'truth.json')
        with open(truth_path, encoding='utf-8') as handle:
            summary = json.load(handle)['summary']
        total = summary['entries_total']

        # 全库计数改由 truth-loader 注入，页面源码里不得再写死这两个变量
        for legacy_var in ('totalEntries', 'totalDomains'):
            self.assertNotRegex(
                self.html,
                rf'\b(?:let|var|const)\s+{legacy_var}\b',
                f'{legacy_var} 应已删除，全库计数只从 data-truth 取',
            )

        # 四个口径入口统一绑定 data-truth，文本容忍占位/已渲染两种状态
        for element_id in ('heroEntryCount', 'dictStatNum', 'kbMetricEntries', 'guideEntryCount'):
            tag = re.search(rf'<[^>]*\bid="{element_id}"[^>]*>', self.html)
            self.assertIsNotNone(tag, element_id)
            self.assertIn('data-truth="summary.entries_total"', tag.group(0), element_id)

            text = re.search(rf'\bid="{element_id}"[^>]*>([^<]+)<', self.html)
            self.assertIsNotNone(text, element_id)
            self.assertIn(text.group(1).strip(), ('—', f'{total:,}'), element_id)

    def test_block_count_loading_state_is_not_false_zero(self):
        self.assertNotIn("(block.total||0)+' 条'", self.html)
        self.assertIn("block.total == null ? '加载中…'", self.html)

    def test_every_current_domain_is_grouped_exactly_once(self):
        truth_path = os.path.join(BASE, 'data', 'truth.json')
        with open(truth_path, encoding='utf-8') as handle:
            counts = json.load(handle)['summary']['domain_counts']

        block_sources = re.findall(
            r"const\s+BLOCK_[A-Z]+\s*=\s*\{.*?domains:\s*\{(.*?)\}\s*\};",
            self.html,
            re.S,
        )
        self.assertEqual(len(block_sources), 6)
        grouped = []
        for source in block_sources:
            grouped.extend(re.findall(r"'([^']+)'\s*:\s*\{", source))

        self.assertEqual(len(grouped), len(set(grouped)), '同一域不得重复分组')
        missing = set(counts) - set(grouped)
        self.assertEqual(missing, set(), f'当前真实域未分组: {sorted(missing)}')
        # 页面可保留无当前词条的历史占位域；它们不会生成数据卡，也不影响全库计数。
        self.assertEqual(sum(counts.get(name, 0) for name in grouped), sum(counts.values()))


class TestSceneHomeNationalScope(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = open(HOME, encoding='utf-8').read()
        cls.js = open(os.path.join(BASE, 'assets', 'knowledge-home.js'), encoding='utf-8').read()

    def test_new_home_does_not_load_city_sample_api(self):
        self.assertNotIn('/api/city-arch', self.html + self.js)
        self.assertNotIn('loadCityArch', self.js)

    def test_new_home_keeps_atlas_and_all_domains_reachable(self):
        self.assertIn('/knowledge/atlas/', self.html)
        self.assertIn('/dictionary/', self.html)
        self.assertIn('data/knowledge-scenes.generated.json', self.js)


if __name__ == '__main__':
    unittest.main(verbosity=2)
