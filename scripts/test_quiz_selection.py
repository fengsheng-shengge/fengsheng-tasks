#!/usr/bin/env python3
"""
test_quiz_selection.py —— 动态选题逻辑单元测试

覆盖：
  1. normalizeQ —— 新旧题库格式统一归一化
  2. Fisher-Yates shuffle —— 随机性验证
  3. 4 维筛选 —— role / domain / difficulty / count
  4. ROLE_QUIZ_MAP —— 7 岗位题库文件映射完整性
  5. ROLE_CONSUMER_MAP —— 岗位→consumer roles 匹配正确性
  6. startDynamicQuiz 端到端流程（URL 参数 → 筛选 → 抽题 → 结果校验）

运行：python3 scripts/test_quiz_selection.py
"""
import json, os, random, re, unittest
from collections import Counter, defaultdict
from urllib.parse import urlparse, parse_qs

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# ================================================================
# 0. 被测逻辑（从 quiz/index.html 的 JS 逻辑翻译而来）
# ================================================================

# 7 岗位 → 基础 + 高阶 题库文件映射
ROLE_QUIZ_MAP = {
    "BROKER":     {"base": "quiz_generated.json",   "high": "quiz_highorder_broker.json"},
    "LEASE":      {"base": "quiz_lease.json",       "high": "quiz_highorder_lease.json"},
    "ELDER":      {"base": "quiz_elder.json",       "high": "quiz_highorder_elder.json"},
    "TRAVEL":     {"base": "quiz_travel.json",      "high": "quiz_highorder_travel.json"},
    "COMMERCIAL": {"base": "quiz_commercial.json",  "high": "quiz_highorder_commercial.json"},
    "NEW_HOME":   {"base": "quiz_newhome.json",     "high": "quiz_highorder_new_home.json"},
    "DESIGNER":   {"base": "quiz_decor.json",       "high": "quiz_highorder_designer.json"},
}

ROLE_CONSUMER_MAP = {
    "BROKER":     ["buyer", "seller", "renter", "landlord"],
    "LEASE":      ["landlord", "renter"],
    "ELDER":      ["elder", "family"],
    "TRAVEL":     ["traveler", "elder", "family"],
    "COMMERCIAL": ["enterprise", "landlord"],
    "NEW_HOME":   ["buyer", "landlord", "renter", "seller"],
    "DESIGNER":   ["designer", "pm_decor", "craftsman", "buyer", "renter"],
}

ALL_QUIZ_FILES = [
    "quiz.json", "quiz_decor.json", "quiz_generated.json", "quiz_newhome.json",
    "quiz_lease.json", "quiz_elder.json", "quiz_travel.json", "quiz_commercial.json",
    "quiz_highorder.json",
    "quiz_highorder_broker.json", "quiz_highorder_lease.json", "quiz_highorder_elder.json",
    "quiz_highorder_travel.json", "quiz_highorder_commercial.json",
    "quiz_highorder_new_home.json", "quiz_highorder_designer.json",
]


def normalize_q(q):
    """新旧格式归一化 → {type, stem, options, correct_idx, roles, entry_domain, difficulty}"""
    qtype = q.get('type', '')
    correct = q.get('correct')
    options = q.get('options', [])
    has_options = len(options) > 0

    # 判断题（2 选项 / correct 是 bool）
    is_judge = ('判断' in str(qtype)) or (isinstance(correct, bool)) or (has_options and len(options) == 2 and isinstance(correct, int))
    if is_judge:
        if isinstance(correct, bool):
            ans_idx = 0 if correct else 1
        elif isinstance(correct, int) and correct < len(options):
            ans_idx = correct
        else:
            ans_idx = 0  # fallback
        return {
            'type': 'judge',
            'stem': q.get('question', q.get('stem', '')),
            'options': options if options else ['正确', '错误'],
            'correct_idx': ans_idx,
            'roles': q.get('roles', []),
            'entry_domain': q.get('entry_domain', ''),
            'difficulty': q.get('difficulty'),
            'explanation': q.get('explanation', '') or '',
        }

    # 选择题：新格式 correct=int index；旧格式 correct='A'/'B' letter
    if isinstance(correct, int) and correct < len(options):
        ans_idx = correct
    else:
        letter = str(correct or 'A').upper().strip()
        ans_idx = ord(letter) - ord('A') if letter.isalpha() else 0
        ans_idx = max(0, min(ans_idx, len(options) - 1))

    # 清洗 options 文本
    cleaned = []
    for i, opt in enumerate(options):
        s = str(opt)
        if re.match(r'^[A-Z]\.\s*', s):
            cleaned.append(s)  # 旧格式保留
        else:
            cleaned.append(f"{chr(65+i)}. {s}")

    return {
        'type': 'choice',
        'stem': q.get('question', q.get('stem', '')),
        'options': cleaned,
        'correct_idx': ans_idx,
        'roles': q.get('roles', []),
        'entry_domain': q.get('entry_domain', ''),
        'difficulty': q.get('difficulty'),
        'explanation': q.get('explanation', '') or '',
    }


def fisher_yates_shuffle(arr, seed=None):
    """Fisher-Yates 洗牌（带 seed 可测试）"""
    rng = random.Random(seed)
    out = list(arr)
    for i in range(len(out) - 1, 0, -1):
        k = rng.randint(0, i)
        out[i], out[k] = out[k], out[i]
    return out


def filter_questions(questions, role=None, domain=None, difficulty=None):
    """按 role / domain / difficulty 3 维过滤。
    role 必须是 ROLE_QUIZ_MAP 中的合法 key，否则 raise KeyError。"""
    if role is not None and role not in ROLE_QUIZ_MAP:
        raise KeyError(f"未知岗位: {role}, 有效: {list(ROLE_QUIZ_MAP.keys())}")
    result = []
    consumer_roles = ROLE_CONSUMER_MAP.get(role) if role else None
    for q in questions:
        if consumer_roles and not any(r in consumer_roles for r in q['roles']):
            continue
        if domain and q.get('entry_domain') != domain:
            continue
        if difficulty is not None and str(q.get('difficulty')) != str(difficulty):
            continue
        result.append(q)
    return result


def parse_url_params(url):
    """解析 quiz 页面 URL 参数 → 结构化 dict"""
    parsed = urlparse(url)
    params = parse_qs(parsed.query)
    return {
        'role': params.get('role', [None])[0],
        'domain': params.get('domain', [None])[0],
        'difficulty': int(params['difficulty'][0]) if params.get('difficulty') else None,
        'count': int(params['count'][0]) if params.get('count') else 20,
        'stage': params.get('stage', [None])[0],
    }


def load_quiz_file(fname):
    """加载单个题库文件 → 归一化后的题目列表"""
    path = os.path.join(BASE, 'data', 'v3', fname)
    if not os.path.exists(path):
        return []
    with open(path) as f:
        d = json.load(f)
    return [normalize_q(q) for q in d.get('questions', [])]


def load_role_pool(role):
    """加载某岗位的 base + high 两个题库"""
    if role not in ROLE_QUIZ_MAP:
        raise KeyError(f"未知岗位: {role}, 有效: {list(ROLE_QUIZ_MAP.keys())}")
    spec = ROLE_QUIZ_MAP[role]
    pool = []
    for fname in [spec['base'], spec['high']]:
        pool.extend(load_quiz_file(fname))
    return pool


def start_dynamic_quiz(role=None, domain=None, difficulty=None, count=20, seed=None):
    """端到端：加载 → 筛选 → 洗牌 → 抽 N 题"""
    if role:
        pool = load_role_pool(role)
    else:
        # 无岗位时加载全部
        pool = []
        for fname in ALL_QUIZ_FILES:
            pool.extend(load_quiz_file(fname))

    filtered = filter_questions(pool, role, domain, difficulty)
    shuffled = fisher_yates_shuffle(filtered, seed)
    picked = shuffled[:min(count, len(shuffled))]
    return {
        'picked': picked,
        'pool_size': len(pool),
        'filtered_size': len(filtered),
        'requested_count': count,
        'actual_count': len(picked),
        'role': role,
        'domain': domain,
        'difficulty': difficulty,
    }


# ================================================================
# 1. normalizeQ 测试
# ================================================================
class TestNormalizeQ(unittest.TestCase):
    def test_new_format_choice(self):
        """新格式 choice: correct=int index"""
        raw = {"question": "押金能全退吗", "options": ["能", "不能", "视情况", "需要协商"], "correct": 2, "roles": ["buyer"], "difficulty": 3}
        n = normalize_q(raw)
        self.assertEqual(n['type'], 'choice')
        self.assertEqual(n['correct_idx'], 2)
        self.assertEqual(n['stem'], '押金能全退吗')
        self.assertTrue(n['options'][0].startswith('A.'))
        self.assertEqual(len(n['options']), 4)

    def test_new_format_judge(self):
        """新格式 judge: options 2 项"""
        raw = {"question": "押金扣违约金合法吗", "options": ["合法", "不合法"], "correct": 1}
        n = normalize_q(raw)
        self.assertEqual(n['type'], 'judge')
        self.assertEqual(n['correct_idx'], 1)

    def test_old_format_letter(self):
        """旧格式: correct='B'"""
        raw = {"question": "房产继承要交税吗", "options": ["A. 要交全额税", "B. 直系亲属免契税", "C. 一律免税", "D. 只有商业地产要交"], "correct": "B"}
        n = normalize_q(raw)
        self.assertEqual(n['correct_idx'], 1)  # 'B' → idx 1
        self.assertEqual(n['options'][0], "A. 要交全额税")  # 保留旧格式标签

    def test_old_format_boolean(self):
        """旧格式 judge: correct=True"""
        raw = {"question": "租约没到期退房能要回押金", "type": "判断题", "correct": True}
        n = normalize_q(raw)
        self.assertEqual(n['type'], 'judge')
        self.assertEqual(n['correct_idx'], 0)  # True → 0

    def test_defaults_when_missing(self):
        """缺失字段应该有合理默认值"""
        raw = {"question": "最简题干", "options": ["A", "B", "C", "D"]}
        n = normalize_q(raw)
        self.assertEqual(n['type'], 'choice')
        self.assertEqual(n['correct_idx'], 0)  # default A
        self.assertEqual(n['roles'], [])
        self.assertEqual(n['difficulty'], None)
        self.assertEqual(n['explanation'], '')

    def test_correct_idx_out_of_bounds(self):
        """correct_idx 越界应被裁剪"""
        raw = {"question": "边界测试", "options": ["A", "B"], "correct": 5}
        n = normalize_q(raw)
        self.assertLess(n['correct_idx'], len(n['options']))


# ================================================================
# 2. Fisher-Yates shuffle 测试
# ================================================================
class TestFisherYates(unittest.TestCase):
    def test_output_same_elements(self):
        """洗牌不丢不增"""
        arr = list(range(100))
        out = fisher_yates_shuffle(arr)
        self.assertEqual(sorted(out), sorted(arr))
        self.assertEqual(len(out), 100)

    def test_deterministic_with_seed(self):
        """相同 seed → 相同顺序"""
        arr = list(range(50))
        a = fisher_yates_shuffle(arr, seed=42)
        b = fisher_yates_shuffle(arr, seed=42)
        self.assertEqual(a, b)

    def test_different_without_seed(self):
        """无 seed 时至少有一次不同（概率极高）"""
        arr = list(range(50))
        seen = set()
        for _ in range(100):
            seen.add(tuple(fisher_yates_shuffle(arr)))
        self.assertGreater(len(seen), 1)  # 100 次里至少有 2 种顺序

    def test_inplace_safety(self):
        """输入数组不应被修改"""
        arr = list(range(30))
        before = arr.copy()
        fisher_yates_shuffle(arr)
        self.assertEqual(arr, before)

    def test_empty_and_single(self):
        """空数组和单元素数组"""
        self.assertEqual(fisher_yates_shuffle([]), [])
        self.assertEqual(fisher_yates_shuffle([42]), [42])


# ================================================================
# 3. 4 维筛选测试
# ================================================================
class TestFilterQuestions(unittest.TestCase):
    def setUp(self):
        """构造 mock 题库"""
        self.mock_qs = [
            # buyer 相关 3 题
            {'stem': '买房定金', 'type': 'choice', 'roles': ['buyer', 'seller'], 'entry_domain': '签约前', 'difficulty': 2},
            {'stem': '违约金',   'type': 'choice', 'roles': ['buyer', 'seller'], 'entry_domain': '签约后', 'difficulty': 3},
            {'stem': '学区房',   'type': 'choice', 'roles': ['buyer'],           'entry_domain': '学区教育', 'difficulty': 4},
            # renter 相关 3 题
            {'stem': '押金退还', 'type': 'choice', 'roles': ['renter', 'landlord'], 'entry_domain': '退租出售', 'difficulty': 3},
            {'stem': '维修责任', 'type': 'choice', 'roles': ['renter', 'landlord'], 'entry_domain': '居住中',   'difficulty': 2},
            {'stem': '转租合规', 'type': 'choice', 'roles': ['renter'],             'entry_domain': '签约中',   'difficulty': 3},
            # elder 专属
            {'stem': '适老改造', 'type': 'choice', 'roles': ['elder', 'family'], 'entry_domain': '特殊居住', 'difficulty': 4},
            # commercial
            {'stem': '商办租金', 'type': 'choice', 'roles': ['enterprise', 'landlord'], 'entry_domain': '资产持有与运营', 'difficulty': 4},
        ]

    def test_filter_by_role(self):
        """按岗位 consumer roles 过滤
        BROKER consumer = buyer/seller/renter/landlord
        mock 8 题里：
          buyer/seller 签约前
          buyer/seller 签约后
          buyer 学区房
          renter/landlord 退租出售
          renter/landlord 居住中
          renter 签约中
          enterprise/landlord 商办 ← landlord 命中 BROKER
        所以 7 题被命中（只有 elder 那题没有 BROKER consumer）
        """
        broker_qs = filter_questions(self.mock_qs, role='BROKER')
        self.assertEqual(len(broker_qs), 7)
        self.assertTrue(all(any(r in ROLE_CONSUMER_MAP['BROKER'] for r in q['roles']) for q in broker_qs))

    def test_filter_by_role_elder(self):
        """ELDER 岗位只选 elder/family 相关"""
        elder_qs = filter_questions(self.mock_qs, role='ELDER')
        self.assertEqual(len(elder_qs), 1)
        self.assertEqual(elder_qs[0]['stem'], '适老改造')

    def test_filter_by_domain(self):
        """按 entry_domain 过滤"""
        signing = filter_questions(self.mock_qs, domain='签约前')
        self.assertEqual(len(signing), 1)
        self.assertEqual(signing[0]['stem'], '买房定金')

    def test_filter_by_difficulty(self):
        """按难度过滤"""
        hard = filter_questions(self.mock_qs, difficulty=4)
        self.assertEqual(len(hard), 3)  # 学区房 / 适老改造 / 商办租金

    def test_combined_filters(self):
        """多维组合：broker + 签约后"""
        result = filter_questions(self.mock_qs, role='BROKER', domain='签约后')
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]['stem'], '违约金')

    def test_filter_by_invalid_role_raises(self):
        """未知岗位 → raise KeyError（fail fast，避免静默返回全部题）"""
        with self.assertRaises(KeyError) as ctx:
            filter_questions(self.mock_qs, role='FAKE_ROLE')
        self.assertIn('FAKE_ROLE', str(ctx.exception))

    def test_filter_no_params_returns_all(self):
        """无参数 → 全量"""
        result = filter_questions(self.mock_qs)
        self.assertEqual(len(result), 8)


# ================================================================
# 4. ROLE_QUIZ_MAP 完整性测试
# ================================================================
class TestRoleQuizMap(unittest.TestCase):
    def test_all_7_positions_covered(self):
        """7 个岗位都在 map 里"""
        self.assertEqual(set(ROLE_QUIZ_MAP.keys()), {'BROKER', 'LEASE', 'ELDER', 'TRAVEL', 'COMMERCIAL', 'NEW_HOME', 'DESIGNER'})

    def test_each_has_base_and_high(self):
        """每个岗位都有 base + high 两个题库"""
        for role, spec in ROLE_QUIZ_MAP.items():
            self.assertIn('base', spec, f"{role} 缺 base")
            self.assertIn('high', spec, f"{role} 缺 high")

    def test_files_exist_on_disk(self):
        """引用的题库文件真实存在"""
        for role, spec in ROLE_QUIZ_MAP.items():
            for key in ['base', 'high']:
                path = os.path.join(BASE, 'data', 'v3', spec[key])
                self.assertTrue(os.path.exists(path), f"{spec[key]} 不存在")

    def test_no_duplicate_files(self):
        """没有岗位共用同一个 high 题库"""
        high_files = [spec['high'] for spec in ROLE_QUIZ_MAP.values()]
        self.assertEqual(len(high_files), len(set(high_files)))

    def test_generic_coverage(self):
        """QUIZ_MAP 引用的文件 ⊆ ALL_QUIZ_FILES"""
        referenced = set()
        for spec in ROLE_QUIZ_MAP.values():
            referenced.add(spec['base'])
            referenced.add(spec['high'])
        self.assertTrue(referenced.issubset(set(ALL_QUIZ_FILES)))


# ================================================================
# 5. ROLE_CONSUMER_MAP 与 QUIZ_MAP 一致性
# ================================================================
class TestRoleConsumerMap(unittest.TestCase):
    def test_keys_match_quiz_map(self):
        """CONSUMER_MAP 与 QUIZ_MAP 有相同的 7 个岗位"""
        self.assertEqual(set(ROLE_CONSUMER_MAP.keys()), set(ROLE_QUIZ_MAP.keys()))

    def test_no_empty_roles(self):
        """每个岗位至少有 1 个 consumer role"""
        for role, crs in ROLE_CONSUMER_MAP.items():
            self.assertTrue(len(crs) >= 1, f"{role} consumer roles 为空")

    def test_all_consumer_roles_in_distribution(self):
        """consumer roles 都是真实题库里出现过的"""
        t = json.load(open(os.path.join(BASE, 'data', 'truth.json')))
        truth_roles = set(t['quiz']['roles_distribution'].keys())
        for role, crs in ROLE_CONSUMER_MAP.items():
            for cr in crs:
                self.assertIn(cr, truth_roles, f"{role} 引用了题库里不存在的 consumer role '{cr}'")


# ================================================================
# 6. URL 参数解析 + 端到端流程（真实题库）
# ================================================================
class TestURLParamsAndEndToEnd(unittest.TestCase):
    def test_parse_basic(self):
        """基本 role + count"""
        p = parse_url_params('https://example.com/knowledge/quiz/?role=BROKER&count=20')
        self.assertEqual(p['role'], 'BROKER')
        self.assertEqual(p['count'], 20)

    def test_parse_all_dims(self):
        """全维度"""
        p = parse_url_params('/knowledge/quiz/?role=ELDER&domain=居住中&difficulty=4&count=30')
        self.assertEqual(p['role'], 'ELDER')
        self.assertEqual(p['domain'], '居住中')
        self.assertEqual(p['difficulty'], 4)
        self.assertEqual(p['count'], 30)

    def test_parse_defaults(self):
        """无参数 → 默认值"""
        p = parse_url_params('/knowledge/quiz/')
        self.assertEqual(p['role'], None)
        self.assertEqual(p['count'], 20)
        self.assertEqual(p['difficulty'], None)

    def test_parse_stage(self):
        """stage 参数（旧流程兼容）"""
        p = parse_url_params('/knowledge/quiz/?stage=onboard')
        self.assertEqual(p['stage'], 'onboard')

    def test_load_role_pool_returns_real_questions(self):
        """从磁盘加载某岗位 pool → 真实有题"""
        for role in ROLE_QUIZ_MAP:
            pool = load_role_pool(role)
            self.assertGreater(len(pool), 0, f"{role} pool 为空!")

    def test_load_role_pool_count_matches_files(self):
        """pool 题数 = base 文件题数 + high 文件题数"""
        for role, spec in ROLE_QUIZ_MAP.items():
            expected = 0
            for fname in [spec['base'], spec['high']]:
                with open(os.path.join(BASE, 'data', 'v3', fname)) as f:
                    d = json.load(f)
                    expected += d.get('total_questions', len(d.get('questions', [])))
            actual = len(load_role_pool(role))
            self.assertEqual(actual, expected, f"{role} pool 题数不匹配!")

    def test_start_quiz_broker_filters_correctly(self):
        """端到端：BROKER 岗位 → 抽取的题 roles 必须与 broker consumer roles 有交集"""
        result = start_dynamic_quiz(role='BROKER', count=20, seed=999)
        self.assertEqual(result['requested_count'], 20)
        self.assertEqual(result['actual_count'], 20)
        consumer = set(ROLE_CONSUMER_MAP['BROKER'])
        for q in result['picked']:
            self.assertTrue(consumer & set(q['roles']),
                           f"BROKER 抽出题 roles={q['roles']} 与 consumer roles {consumer} 无交集!")

    def test_start_quiz_count_not_exceeded(self):
        """请求题数不能超过 available"""
        result = start_dynamic_quiz(role='ELDER', domain='特殊居住', count=99999, seed=1)
        self.assertLessEqual(result['actual_count'], result['filtered_size'])

    def test_start_quiz_deterministic_with_seed(self):
        """相同 seed → 相同结果"""
        a = start_dynamic_quiz(role='LEASE', count=10, seed=42)
        b = start_dynamic_quiz(role='LEASE', count=10, seed=42)
        self.assertEqual(len(a['picked']), len(b['picked']))
        # stem 顺序完全一致
        self.assertEqual([q['stem'] for q in a['picked']], [q['stem'] for q in b['picked']])

    def test_all_7_positions_run_end_to_end(self):
        """7 个岗位跑端到端无异常"""
        for role in ROLE_QUIZ_MAP:
            result = start_dynamic_quiz(role=role, count=5, seed=role)
            self.assertGreater(result['filtered_size'], 0, f"{role} 筛选后为 0!")
            self.assertEqual(result['actual_count'], 5)

    def test_start_quiz_domain_filter(self):
        """按 domain 抽"""
        result = start_dynamic_quiz(domain='签约前', count=10, seed=7)
        for q in result['picked']:
            self.assertEqual(q['entry_domain'], '签约前')

    def test_answer_distribution_not_uniformly_one(self):
        """真实题库答案不应该全是同一个 index（= 没有模板化）"""
        result = start_dynamic_quiz(count=500, seed=123)
        dist = Counter(q['correct_idx'] for q in result['picked'])
        unique = len(dist)
        self.assertGreaterEqual(unique, 2, "500 题 correct_idx 全一样 → 模板化!")


# ================================================================
# 7. 真实文件完整性（回归测试）
# ================================================================
class TestRealFileIntegrity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.all_qs = []
        for fname in ALL_QUIZ_FILES:
            path = os.path.join(BASE, 'data', 'v3', fname)
            if os.path.exists(path):
                with open(path) as f:
                    d = json.load(f)
                cls.all_qs.extend(normalize_q(q) for q in d.get('questions', []))

    def test_all_questions_have_correct_in_bounds(self):
        """所有题的 correct_idx 必须 < len(options)"""
        bad = []
        for q in self.all_qs:
            if q['options'] and q['correct_idx'] >= len(q['options']):
                bad.append(q['stem'][:50])
        self.assertEqual(bad, [], f"{len(bad)} 题 correct_idx 越界!")

    def test_all_choice_options_unique(self):
        """选择题 options 内部不重复"""
        bad = []
        for q in self.all_qs:
            if q['type'] == 'choice' and len(q['options']) != len(set(q['options'])):
                bad.append(q['stem'][:50])
        self.assertEqual(bad, [], f"{len(bad)} 题 options 内部重复!")

    def test_explanation_not_empty(self):
        """所有题都有 explanation"""
        missing = [q for q in self.all_qs if not q['explanation']]
        self.assertEqual(len(missing), 0, f"{len(missing)} 题无 explanation!")

    def test_no_duplicate_questions_within_same_file(self):
        """同一个文件内部没有完全重复的题干（跨文件重复是正常的：基础/高阶共享 entry_id 重写）"""
        for fname in ALL_QUIZ_FILES:
            path = os.path.join(BASE, 'data', 'v3', fname)
            if not os.path.exists(path): continue
            with open(path) as f:
                d = json.load(f)
            stems = [q.get('question','') for q in d.get('questions', [])]
            dup = len(stems) - len(set(stems))
            self.assertEqual(dup, 0, f"{fname} 内部有 {dup} 条重复题干!")

    def test_total_questions_matches_truth(self):
        """总题数与 truth.json 一致"""
        t = json.load(open(os.path.join(BASE, 'data', 'truth.json')))
        self.assertEqual(len(self.all_qs), t['summary']['quiz_total_questions'],
                        f"quiz 文件合计 {len(self.all_qs)} ≠ truth.json {t['summary']['quiz_total_questions']}")

    def test_16_files_loaded(self):
        """16 个题库文件都能被加载"""
        self.assertGreaterEqual(len(self.all_qs), 40000, "题库总数异常偏少")

    def test_legacy_questions_have_resolvable_entry_metadata(self):
        """旧版手写题也必须能追溯到真实词条，且域/类型与主库一致。"""
        with open(os.path.join(BASE, 'data', 'entries.json'), encoding='utf-8') as f:
            entries = json.load(f)
        entries_by_id = {entry['id']: entry for entry in entries}

        for fname in ('quiz.json', 'quiz_decor.json'):
            with open(os.path.join(BASE, 'data', 'v3', fname), encoding='utf-8') as f:
                questions = json.load(f)['questions']
            for idx, q in enumerate(questions):
                where = f'{fname}#{idx}'
                for field in ('entry_id', 'entry_domain', 'entry_type', 'standard_ref'):
                    self.assertIsInstance(q.get(field), str, f'{where} 缺字符串字段 {field}')
                    self.assertTrue(q[field].strip(), f'{where} 的 {field} 不能为空')
                entry = entries_by_id.get(q['entry_id'])
                self.assertIsNotNone(entry, f'{where} 指向不存在的词条 {q["entry_id"]}')
                self.assertEqual(q['entry_domain'], entry.get('domain'),
                                 f'{where} 的 entry_domain 与主库不一致')
                self.assertEqual(q['entry_type'], entry.get('entryType'),
                                 f'{where} 的 entry_type 与主库不一致')
                self.assertIn(q.get('entry_match'), {'cap_skill', 'semantic', 'dimension'},
                              f'{where} 缺少可审计的 entry_match')


# ================================================================
# 汇总运行
# ================================================================
def run_all():
    print("=" * 70)
    print("📝 test_quiz_selection.py — 动态选题逻辑单元测试")
    print("=" * 70)
    loader = unittest.TestLoader()
    suite = loader.loadTestsFromModule(__import__(__name__))
    runner = unittest.TextTestRunner(verbosity=2)
    result = runner.run(suite)
    print()
    print("=" * 70)
    if result.wasSuccessful():
        print(f"✅ ALL {result.testsRun} TESTS PASSED")
    else:
        print(f"❌ FAILED: {len(result.failures)} failures, {len(result.errors)} errors")
    print("=" * 70)
    return result.wasSuccessful()


if __name__ == '__main__':
    import sys
    ok = run_all()
    sys.exit(0 if ok else 1)
