#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""知识底座单城市样板入口的展示开关回归测试。"""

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
