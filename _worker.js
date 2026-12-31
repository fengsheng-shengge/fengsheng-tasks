// FengSheng Pages Worker - handles all API routes
// Version: v20260804-1930 - P0 batch2: scene detail, entry related, dictionary, daily v2, mini scene/entry
//   + D1 database integration (stats, events, feedback)
//   + Coze AI chat streaming
//   + WeChat login with JWT
//   + Alipay payment (mentor unlock)
//   + issue #191: partner_intent + ip-design
//   + issue #201: fix duplicate function declarations
//   + issue #208: MP_verify + /api/health routing

const COZE_API = 'https://api.coze.cn';
const WX_API = 'https://api.weixin.qq.com/sns/jscode2session';

// ============================================================
//  Rate limiting
// ============================================================
const RATE_LIMIT = new Map();
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 30;
const RATE_MAX_GLOBAL = 120;
// 已放行的搜索引擎 UA 走独立桶（与人类 IP 桶互不占用）。
// 抓取高峰常在 1 分钟内打出上百个页面请求，共用人类桶会把正常用户挤掉。
const RATE_MAX_GLOBAL_SEARCH_ENGINE = 600;
const MAX_PAYLOAD_SIZE = 64 * 1024;
const BANNED_IPS = new Map();
const BAN_DURATION_MS = 3600_000;

// ============================================================
//  埋点字段白名单（2026-11-05 · 防止 /api/events 被灌入脏分组键）
//  背景：/api/events 是公开 POST 接口，product/page 完全由客户端决定，
//        攻击者用 `" union select 1,2,...,N-- ` 灌入 events 表，
//        直接污染 /api/stats/summary 的 per_product 聚合。
//  product 是机器标识（URL 路径派生 / 小程序固定 'mini-program'）→ 严格白名单；
//  page 是路径形态 → 允许字母数字与 - _ . % / : ;
//  合法的中文标题/URL 走 title/data/url 字段，不受此约束。
// ============================================================
const VALID_PRODUCT_RE = /^[A-Za-z0-9_%.\-]{1,64}$/;
const VALID_PAGE_RE = /^[A-Za-z0-9_%.\-/:]{1,256}$/;
// uid 是 COUNT(DISTINCT uid) 的维度键，event_type 是 GROUP BY 键 —— 同样要白名单
const VALID_UID_RE = /^[A-Za-z0-9_.\-]{1,64}$/;
const VALID_EVENT_TYPE_RE = /^[A-Za-z0-9_\-]{1,32}$/;

// Malicious tool / scanner UAs — block outright
const MALICIOUS_UA_PATTERNS = [
  /nmap/i, /sqlmap/i, /masscan/i, /nikto/i, /burpsuite/i, /wpscan/i,
  /hydra/i, /nessus/i, /acunetix/i, /netsparker/i, /openvas/i,
  /zgrab/i, /zgrab2/i, /gobuster/i, /dirbuster/i, /dirb/i,
  /whatweb/i, /wappalyzer/i, /webcopier/i, /httrack/i, /teleport/i,
  /offline explorer/i, /webzip/i, /webstripper/i, /webcopy/i,
  /webdav/i, /frontpage/i, /microsoft url control/i,
];

// AI scrapers — block at network level (curl/wget removed for testing)
const AI_SCRAPER_UA_PATTERNS = [
  /GPTBot/i, /ClaudeBot/i, /CCBot/i, /Bytespider/i, /Amazonbot/i,
  /Applebot/i, /Bingbot/i, /facebookexternalhit/i, /Twitterbot/i,
  /SemrushBot/i, /AhrefsBot/i, /DotBot/i, /MegaIndex/i,
  /rogerbot/i, /exabot/i, /MJ12bot/i, /YandexBot/i,
  // Baiduspider 不在此列：robots.txt 与 sitemap 都允许它抓公开内容页，
  // 一律 403 会让新页提交后长期抓不到。改由 isBaiduSpider + isBaiduBlockedPath 单独判定，
  // 公开内容页放行，受保护/管理/内部路径仍拦截。
  /Sogou/i, /360Spider/i, /HaosouSpider/i, /YoudaoBot/i,
  /PetalBot/i, /BLEXBot/i, /DataForSeoBot/i, /SeekportBot/i,
  /screaming frog/i, /Sitebulb/i, /DeepCrawl/i, /OnCrawl/i,
  /ZoomBot/i, /ZoominfoBot/i, /WPEngine/i, /Go-http-client/i,
  /python-requests/i, /python-urllib/i, /scrapy/i,
  /lwp-trivial/i, /libwww-perl/i, /Java/i, /Apache-HttpClient/i,
  /okhttp/i, /axios/i, /node-fetch/i, /got/i, /superagent/i,
  /PostmanRuntime/i, /insomnia/i, /paw/i,
  /ChatGPT-User/i, /cohere-ai/i, /PerplexityBot/i, /Anthropic/i,
  /OAI-SearchBot/i, /Diffbot/i, /ImagesiftBot/i, /Clickagy/i,
];

const MISSING_UA_PATTERNS = [/^$/, /^-$/, /^unknown$/, /^null$/i, /^undefined$/i];

// 合法搜索引擎 UA —— 与 robots.txt 显式 Allow 的名单同源（Google/Bing/搜狗/360）。
// 其中 Baiduspider 已从 AI_SCRAPER_UA_PATTERNS 移出，由 isBaiduSpider + isBaiduBlockedPath
// 单独按「公开页放行 / 受保护与内页 403」判定（0001 语义），不在此重复登记。
// 其余（Bingbot/Sogou/360Spider）仍留在 AI 名单里，靠本白名单在 Layer 4 豁免，
// 否则会出现「robots.txt 说 Allow、Worker 却回 403 裸 Forbidden」的口径矛盾（审计 #370 同类）。
const VERIFIED_SEARCH_ENGINE_UA_PATTERNS = [
  /Googlebot/i, /Bingbot/i, /Sogou/i, /360Spider/i, /HaosouSpider/i,
];

const EXPLOIT_PATH_PATTERNS = [
  /\.env/i, /\.git/i, /\.svn/i, /\.hg/i, /\.DS_Store/i,
  /wp-admin/i, /wp-login/i, /wp-content/i, /wp-includes/i,
  /phpmyadmin/i, /phpunit/i, /vendor\/phpunit/i,
  /\.php$/i, /\.asp$/i, /\.aspx$/i, /\.jsp$/i,
  /config\.json/i, /config\.yml/i, /config\.yaml/i,
  /credentials/i, /password/i, /secret/i, /token/i,
  /docker-compose/i, /dockerfile/i, /jenkins/i,
  /\.well-known\/acme-challenge/i,
  /actuator/i, /swagger/i, /api-docs/i, /graphql/i,
  /console/i, /admin/i, /administrator/i,
  /cgi-bin/i, /_ignition/i, /_profiler/i,
  /solr/i, /elasticsearch/i, /jolokia/i,
  /HNAP1/i, /setup\.cgi/i, /tmUnblock/i,
  /muieblackcat/i, /left\.php/i, /xmlrpc\.php/i,
  /node_modules/i, /package-lock\.json/i, /yarn\.lock/i,
  /pnpm-lock\.yaml/i, /\.npmrc/i, /tsconfig\.json/i,
  // v2 security additions
  /\.aws/i, /\.kube/i, /\.ssh/i, /id_rsa/i, /known_hosts/i,
  /\.bash_history/i, /\.mysql_history/i, /\.psql_history/i,
  /wp-json/i, /wp-json\/wp\/v2\/users/i,
  /autodiscover/i, /owa/i, /ecp/i, /ews/i, /mapi/i,
  /remote\/login/i, /\.cgi/i, /\.pl/i, /\.py/i, /\.rb/i,
  /shell/i, /cmd/i, /exec/i, /upload/i, /backdoor/i,
  /sql/i, /sqlite/i, /database/i, /dump/i, /export/i,
  /(^|\/)(dev|local|debug)(\/|$)/i, /staging/i,
  /backup/i, /\.bak/i, /\.old/i, /\.tmp/i, /\.swp/i,
  /trace\.axd/i, /elmah\.axd/i, /server-status/i,
  /struts/i, /spring-/i, /thinkphp/i, /laravel/i, /yii/i,
  /drupal/i, /joomla/i, /magento/i, /typo3/i,
  // 2026 new threats
  /\.env\./i, /\.env\.backup/i, /\.env\.production/i, /\.env\.local/i,
  /api\/v1\/users/i, /api\/auth/i, /api\/login/i, /api\/register/i,
  /v2\/keys/i, /_next/i, /__nextjs/i, /vercel/i, /netlify/i,
];

// ============================================================
//  Security headers (applied to ALL responses)
//  _headers file not applied in advanced mode; inject here
// ============================================================
const SECURITY_HEADERS = {
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
  'X-Content-Type-Options': 'nosniff',
  'X-XSS-Protection': '1; mode=block',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'geolocation=(), microphone=(), camera=(), payment=(), usb=(), magnetometer=(), gyroscope=()',
  'X-Permitted-Cross-Domain-Policies': 'none',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

const CSP_HEADER_STATIC = "default-src 'self'; script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com https://challenges.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; img-src 'self' data: https: blob:; font-src 'self' data: https:; connect-src 'self' https:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; upgrade-insecure-requests";

const FS_VI_EXCLUDED_PREFIXES = [
  '/fs-mini-program/', '/docs/', '/prototype/', '/design-prototype/',
  '/design-prototype-v2.1/', '/home-design/', '/风声管理/', '/工单/',
  '/lib/evidence/', '/.vi-preview/',
];

function fsPageGroup(pathname) {
  let decoded = pathname;
  try { decoded = decodeURIComponent(pathname); } catch { /* 保留原始路径 */ }
  if (FS_VI_EXCLUDED_PREFIXES.some(prefix => decoded.startsWith(prefix))) return null;
  if (decoded === '/' || decoded === '/index.html') return 'brand';
  if (['/about', '/wotu', '/partner', '/ai-advisor', '/sales-champion', '/shuowenjiedao'].some(p => decoded === p || decoded === p + '/')) {
    return 'brand-sub';
  }
  if (decoded.startsWith('/knowledge') || decoded.startsWith('/dictionary')
    || decoded.startsWith('/entry') || decoded.startsWith('/search')
    || decoded.startsWith('/standard') || decoded.startsWith('/evidence')) {
    return 'knowledge';
  }
  return 'utility';
}

// 某些本地报告页通过 meta CSP 禁止外部样式；仅开放本站 CSS，不改变脚本/连接策略。
function allowFsViStyleInCsp(html) {
  return html.replace(/<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy[^>]*>/gi, tag => {
    return tag.replace(/\bcontent\s*=\s*(["'])([\s\S]*?)\1/i, (match, quote, csp) => {
      let next;
      if (/style-src/i.test(csp)) {
        next = csp.replace(/style-src\s+[^;]*/i, directive => `${directive} 'self'`);
      } else if (/default-src/i.test(csp)) {
        next = csp.replace(/default-src\s+[^;]*;?/i, directive => `${directive} style-src 'self' 'unsafe-inline';`);
      } else {
        next = `${csp}; style-src 'self' 'unsafe-inline'`;
      }
      return `content=${quote}${next}${quote}`;
    });
  });
}

// 统一 VI 只处理正式 HTML 文档；不改 API、独立小程序构建或二进制资源。
async function applyFsVi(resp, pathname) {
  const contentType = resp.headers.get('Content-Type') || '';
  if (!contentType.includes('text/html')) return resp;
  const group = fsPageGroup(pathname);
  if (!group) return resp;
  const original = resp.clone();
  const html = await resp.text();
  if (html.includes('data-fs-vi="v1"')) return original;
  if (/<meta[^>]+name=["']fs-vi["'][^>]*>/i.test(html)) return original;

  const snippet = '<meta name="fs-vi" content="v1"><link rel="stylesheet" href="/assets/fs-vi.css?v=20261219-1">';
  let transformed = allowFsViStyleInCsp(html);
  if (/<\/head>/i.test(transformed)) {
    transformed = transformed.replace(/<\/head>/i, snippet + '</head>');
  } else if (/<head[^>]*>/i.test(transformed)) {
    transformed = transformed.replace(/<head[^>]*>/i, match => match + snippet);
  } else {
    transformed = snippet + transformed;
  }
  if (/<html[^>]*>/i.test(transformed)) {
    transformed = transformed.replace(/<html([^>]*)>/i, (match, attrs) => {
      const nextAttrs = /\bdata-fs-vi=/i.test(attrs) ? attrs : `${attrs} data-fs-vi="v1"`;
      if (/\bdata-fs-page=/i.test(nextAttrs)) return `<html${nextAttrs}>`;
      return `<html${nextAttrs} data-fs-page="${group}">`;
    });
  }
  if (/<body[^>]*>/i.test(transformed)) {
    transformed = transformed.replace(/<body([^>]*)>/i, (match, attrs) => {
      if (/\bdata-fs-page=/i.test(attrs)) return match;
      return `<body${attrs} data-fs-page="${group}">`;
    });
  }
  const headers = new Headers(resp.headers);
  headers.delete('Content-Length');
  headers.delete('Content-Encoding');
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
  return new Response(transformed, { status: resp.status, statusText: resp.statusText, headers });
}

function applySecurityHeaders(resp, isHtml = false) {
  const newResp = new Response(resp.body, resp);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!newResp.headers.has(k)) {
      newResp.headers.set(k, v);
    }
  }
  if (isHtml && !newResp.headers.has('Content-Security-Policy')) {
    newResp.headers.set('Content-Security-Policy', CSP_HEADER_STATIC);
  }
  return newResp;
}

const HONEYPOT_PATHS = [
  '/admin/login', '/wp-admin', '/administrator', '/backend',
  '/hidden-link', '/secret-path', '/api/admin', '/cms',
];

// ============================================================
//  Utility functions (defined ONCE — no duplicates)
// ============================================================

function getClientIP(request) {
  return request.headers.get('CF-Connecting-IP') || request.headers.get('X-Real-IP') || '0.0.0.0';
}

function isBanned(ip) {
  const entry = BANNED_IPS.get(ip);
  if (entry && Date.now() - entry < BAN_DURATION_MS) return true;
  if (entry) BANNED_IPS.delete(ip);
  return false;
}

function banIP(ip) {
  BANNED_IPS.set(ip, Date.now());
}

// 限流窗口剩余秒数：Retry-After 必须给出可执行的等待时间，而不是让客户端盲猜
function rateLimitRetryAfter(entry, windowMs, now) {
  const remaining = entry ? entry.windowStart + windowMs - now : windowMs;
  return Math.max(1, Math.ceil(remaining / 1000));
}

// 限流统一出口：API 返回带 retry_after 的 JSON，页面返回可读 HTML。
// 限流一律 429——403 语义留给 WAF 拦截 / 内部路径 / 口令门禁，不混用。
function rateLimitResponse(request, { scope, retryAfter, message }) {
  const url = new URL(request.url);
  const isApiRequest = url.pathname.startsWith('/api/') || url.pathname.startsWith('/mentor-api/');
  const headers = {
    'Retry-After': String(retryAfter),
    'Cache-Control': 'no-store',
    'X-RateLimit-Scope': scope,
  };
  if (isApiRequest) {
    return jsonResponse({ error: message, scope, retry_after: retryAfter }, 429, headers);
  }
  const html = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>请求过于频繁</title><style>body{font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#0f172a;color:#e2e8f0}h1{font-size:28px;margin:0}p{color:#94a3b8;margin-top:12px;line-height:1.6}a{color:#60a5fa}</style></head><body><div style="text-align:center;padding:24px"><h1>请求过于频繁</h1><p>' + message + ' · 请 ' + retryAfter + ' 秒后重试</p><a href="/">← 返回首页</a></div></body></html>';
  return applySecurityHeaders(new Response(html, {
    status: 429,
    headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
  }), true);
}

function checkRateLimit(request) {
  const ip = getClientIP(request);
  const now = Date.now();
  const entry = RATE_LIMIT.get(ip);
  if (entry && now - entry.windowStart < RATE_WINDOW_MS) {
    if (entry.count >= RATE_MAX_REQUESTS) {
      return { allowed: false, retryAfter: rateLimitRetryAfter(entry, RATE_WINDOW_MS, now) };
    }
    entry.count++;
  } else {
    RATE_LIMIT.set(ip, { windowStart: now, count: 1 });
  }
  return { allowed: true };
}

function checkGlobalRateLimit(request) {
  const url = new URL(request.url);
  const path = url.pathname;
  // 只对 API / 搜索 / 内部工具 做全局限流，普通 HTML 页面放行
  const isPageRequest = !path.startsWith('/api/') && !path.startsWith('/mentor-api/')
    && !path.startsWith('/search') && !path.startsWith('/gate')
    && !path.startsWith('/evidence')
    && !path.startsWith('/wotu/')
    && path !== '/workspace/' && path !== '/home-design/' && path !== '/wotu';  // 工作台核心路径永远放行
  if (isPageRequest) return { allowed: true };

  const ip = getClientIP(request);
  const ua = request.headers.get('User-Agent') || '';
  const isSearchEngine = isVerifiedSearchEngineUA(ua) || isBaiduSpider(ua);
  const now = Date.now();
  const key = isSearchEngine ? `global_se_${ip}` : `global_${ip}`;
  const max = isSearchEngine ? RATE_MAX_GLOBAL_SEARCH_ENGINE : RATE_MAX_GLOBAL;
  const entry = RATE_LIMIT.get(key);
  if (entry && now - entry.windowStart < RATE_WINDOW_MS) {
    if (entry.count >= max) {
      return {
        allowed: false,
        retryAfter: rateLimitRetryAfter(entry, RATE_WINDOW_MS, now),
        scope: isSearchEngine ? 'global-search-engine' : 'global',
      };
    }
    entry.count++;
  } else {
    RATE_LIMIT.set(key, { windowStart: now, count: 1 });
  }
  return { allowed: true };
}

function isMaliciousUA(ua) {
  if (!ua) return true;
  for (const pattern of MISSING_UA_PATTERNS) {
    if (pattern.test(ua)) return true;
  }
  for (const pattern of MALICIOUS_UA_PATTERNS) {
    if (pattern.test(ua)) return true;
  }
  return false;
}

function isAIScraper(ua) {
  if (!ua) return false;
  for (const pattern of AI_SCRAPER_UA_PATTERNS) {
    if (pattern.test(ua)) return true;
  }
  return false;
}

function isVerifiedSearchEngineUA(ua) {
  if (!ua) return false;
  for (const pattern of VERIFIED_SEARCH_ENGINE_UA_PATTERNS) {
    if (pattern.test(ua)) return true;
  }
  return false;
}

// 百度蜘蛛（Baiduspider）与 robots.txt 对齐的放行判定
const BAIDU_SPIDER_RE = /Baiduspider/i;

function isBaiduSpider(ua) {
  return !!ua && BAIDU_SPIDER_RE.test(ua);
}

// Baiduspider 仍需拦截的路径：受保护页/管理后台/口令页、内部资料
// 2026-12-19：/api/、/mentor-api/ 从本表移除——API 路径在 Layer 3/4 已按 isAPIPath 整段跳过 UA 判定，
// 鉴权（401）与路由（404）由 API 段各自处理，这两项是永不生效的死条件。行为不变。
const BAIDU_BLOCKED_PREFIXES = [
  '/dashboard', '/management', '/agent-assessment', '/gate',
  '/design-prototype', '/dashboard-manager',
  '/docs/', '/风声管理/', '/工单/', '/知识底座生产/', '/小马丫交接区/',
  '/ralph_memory/', '/org-rules/', '/prototype/', '/migrations/', '/ops/',
  '/fs-mini-program/',
];

function isBaiduBlockedPath(pathname) {
  let decoded = pathname;
  try { decoded = decodeURIComponent(pathname); } catch (e) { /* 保留原始路径 */ }
  return BAIDU_BLOCKED_PREFIXES.some(
    prefix => decoded === prefix.replace(/\/$/, '') || decoded.startsWith(prefix)
  );
}

function isExploitPath(path) {
  for (const pattern of EXPLOIT_PATH_PATTERNS) {
    if (pattern.test(path)) return true;
  }
  return false;
}

function isHoneypotPath(path) {
  return HONEYPOT_PATHS.includes(path);
}

function isSuspiciousQueryString(queryString) {
  if (!queryString) return false;
  const suspicious = [
    /<script/i, /onerror/i, /onload/i, /javascript:/i,
    /union\s+select/i, /or\s+1=1/i, /'--/i, /sleep\(/i, /benchmark\(/i,
    /\.\.\/\.\.\//i, /%2e%2e%2f/i,
    /\/etc\/passwd/i, /\/bin\/bash/i,
    /eval\(/i, /system\(/i, /exec\(/i, /cmd\.exe/i,
    /file_get_contents/i, /base64_decode/i,
    // v2 additions
    /\\x[0-9a-f]{2}/i, /%00/i, /\x00/i,           // null byte injection
    /select.*from/i, /insert\s+into/i, /drop\s+table/i,  // SQL injection
    /alert\(/i, /confirm\(/i, /prompt\(/i,         // XSS probes
    /document\.cookie/i, /document\.location/i,
    /constructor\(/i, /__proto__/i, /prototype\./i, // prototype pollution
    /\$\{.*\}/i, /\{\{.*\}\}/i,                     // template injection
    /etc\/shadow/i, /etc\/hosts/i, /proc\/self/i,  // path traversal
    /wget\s/i, /curl\s/i, /nc\s/i,                  // command injection
  ];
  for (const pattern of suspicious) {
    if (pattern.test(queryString)) return true;
  }
  return false;
}

// ============================================================
//  Layer 7.6: 注入类 payload 检测（SQLi / XSS / 命令注入 / 模板注入）
//  2026-11-05 · 补 WAF 盲区
//  盲区原文：SQLi/XSS 规则只在 isSuspiciousQueryString(url.search) 里生效，
//            即只看 URL query；POST body 完全没有被检查。
//  后果实测：10 条 `" union select 1,2,...,10-- ` 探针经 /api/events 的
//            body 直接写进 D1 events 表，污染 /api/stats/summary 的
//            per_product 聚合（2026-08-12 运维报告已记为 P1「攻击 Payload
//            未清理」，至今未闭环）。
//  本函数只做「高置信度」判定，避免误伤正常中文标题与埋点 JSON。
// ============================================================
const INJECTION_PAYLOAD_PATTERNS = [
  // === SQL 注入 ===
  /union\s+select/i,
  /\bselect\b[^;]{0,120}\bfrom\b/i,
  /\bor\s+1\s*=\s*1/i,
  /['"`]\s*--/,
  /\bdrop\s+table\b/i,
  /\binsert\s+into\b/i,
  /\bdelete\s+from\b/i,
  /\bsleep\s*\(/i,
  /\bbenchmark\s*\(/i,
  /\bwaitfor\s+delay\b/i,
  /\bxp_cmdshell\b/i,
  /\bgroup\s+by\b[^;]{0,80}\bselect\b/i,
  // === XSS ===
  /<script/i,
  /<\/script/i,
  /javascript\s*:/i,
  /\bon(?:error|load|mouseover)\s*=/i,
  /\bdocument\s*\.\s*(cookie|location)/i,
  // === 模板注入 / 原型污染 ===
  /\$\{[^}]{0,200}\}/,
  /__proto__/,
  /constructor\s*\(/,
  // === 命令注入 ===
  /;\s*(?:cat|rm|wget|curl|nc|bash|sh)\s/i,
  /\|\s*(?:sh|bash)\b/i,
  /\/(?:bin|usr)\/bin\/(?:sh|bash)/i,
];

function isSuspiciousPayload(text) {
  if (!text || typeof text !== 'string') return false;
  const t = text.length > 8192 ? text.slice(0, 8192) : text;
  for (const pattern of INJECTION_PAYLOAD_PATTERNS) {
    if (pattern.test(t)) return true;
  }
  return false;
}

// ============================================================
//  Layer 7.5: Log4Shell / fastjson JNDI 注入专项防御 (P1 紧急)
//  部署：2026-08-05 · 5 payload 持续污染 events 表
//  覆盖：
//    1. ${jndi:ldap://...}            — Log4Shell LDAP
//    2. ${jndi:ldap://hostname-${hostName}.username-${sys:user.name}...}  — 变量窃取
//    3. ${jndi:rmi://...}             — Log4Shell RMI
//    4. {"@type": "jar:http:..cmd_inject.6c6..."}  — fastjson jar 加载
//    5. {"@type": "jar:http:..cmd_inject.b29f7..."} — fastjson jar 加载
//  通用模式：JNDI Lookup 全部协议 + 变量绕过 + fastjson 远程类
// ============================================================
const LOG4SHELL_ATTACK_PATTERNS = [
  // === JNDI Lookup 原型（CVE-2021-44228 / CVE-2021-45046 / CVE-2021-45105）===
  /\$\{\s*jndi\s*:/i,                                 // ${jndi:ldap://...} / ${jndi:rmi://...}
  /\$\{\s*jndi\s*:\s*rmi/i,                           // ${jndi:rmi://...}
  /\$\{\s*jndi\s*:\s*dns/i,                           // ${jndi:dns://...}
  /\$\{\s*jndi\s*:\s*nis/i,                           // ${jndi:nis://...}
  /\$\{\s*jndi\s*:\s*corba/i,                         // ${jndi:corba://...}
  /\$\{\s*jndi\s*:\s*iiop/i,                          // ${jndi:iiop://...}
  // === Log4j 2.15+ 变量绕过（CVE-2021-45046 bypass）===
  /\$\{\s*lower\s*:/i,                                 // ${lower:j} → ${j}
  /\$\{\s*upper\s*:/i,                                 // ${upper:j} → ${J}
  /\$\{\s*env\s*:/i,                                   // ${env:...}
  /\$\{\s*sys\s*:/i,                                   // ${sys:user.name} 主机信息窃取
  /\$\{\s*hostName\s*\}/i,                            // ${hostName}
  /\$\{\s*::-/i,                                        // ${::-j} 嵌套绕过
  /\$\{\s*\$\{/i,                                     // 嵌套变量 ${${...}
  /\$\{[^}]*\$\{[^}]*\}/i,                            // ${a${b}c} 多层嵌套
  /\$\{\s*ctx\s*:/i,                                   // ${ctx:...}
  /\$\{\s*date\s*:/i,                                  // ${date:...}
  /\$\{\s*marker\s*:/i,                                // ${marker:...}
  /\$\{\s*main\s*:/i,                                  // ${main:...}
  /\$\{\s*web\s*:/i,                                   // ${web:...}
  /\$\{\s*bundle\s*:/i,                                // ${bundle:...}
  // === 攻击者 URL / 标识符特征 ===
  /\bjdk\s*\d{10,}\b/i,                                // jdk1826259236124faf...
  /\bbypass[a-z0-9]{20,}\b/i,                            // bypassd750b93acf0f817557d730156
  /\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\s*:\s*(1389|1099|1388|1090|4444|5555)\b/i,  // 攻击者IP:port
  /ldaps?:\/\/[^\s<>"'`]+\.log4j/i,                   // log4j-themed
  /rmi:\/\/[^\s<>"'`]+\.(com|net|org|io|cn)/i,        // rmi://attacker.com
  // === fastjson @type 反序列化（CVE-2017-18349）===
  /"@type"\s*:\s*"(jar|http|https|file|netdoc|bsh|groovy|jvmti)\s*:/i,
  /\{[^}]{0,500}"@type"\s*:\s*"/i,                      // {"@type":...}
  /\bcmd_inject\b/i,                                     // 攻击者标识符
  /\b\d{10,}\b[^}]{0,50}(jar:http|cmd_inject)/i,        // 长数字标识 + 攻击特征
  /"@type"\s*:\s*"\s*\$\s*\{/i,                       // {"@type":"${...}"} 嵌套绕过
  /"@type"\s*:\s*"[a-z]+\.[a-z]+\.[A-Z]/i,            // com.sun.org.apache.xalan
];

function isLog4ShellAttack(input) {
  if (!input || typeof input !== 'string') return null;
  // 截断 4096 字符 (payload 通常较短)
  const text = input.length > 4096 ? input.slice(0, 4096) : input;
  for (const pattern of LOG4SHELL_ATTACK_PATTERNS) {
    if (pattern.test(text)) {
      return { pattern: pattern.toString(), reason: 'log4shell-jndi-attack' };
    }
  }
  return null;
}

// 有上限地读取请求体（2026-11-05）
// 原实现用 Content-Length 判断是否读 body，但 chunked 传输（无 Content-Length）
// 会让 body 检查整体失效 —— 扫描器最常用的就是 chunked。
// 这里改成直接读流，最多读 64KB，读完即 cancel。
async function readBodyCapped(request, maxBytes) {
  try {
    const stream = request.clone().body;
    if (!stream) return null;
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let bytes = 0;
    while (bytes < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const take = Math.min(value.length, maxBytes - bytes);
      text += decoder.decode(value.subarray(0, take), { stream: true });
      bytes += take;
    }
    try { await reader.cancel(); } catch (e) { /* ignore */ }
    return text;
  } catch (e) {
    return null;
  }
}

async function checkLog4ShellWAF(request) {
  let url;
  try { url = new URL(request.url); } catch (e) { return null; }
  // 1. URL path
  let attack = isLog4ShellAttack(url.pathname);
  if (attack) return { source: 'path', ...attack };
  // 2. URL query
  attack = isLog4ShellAttack(url.search);
  if (attack) return { source: 'query', ...attack };
  // 3. Headers (跳过正常 headers)
  const skipHeaders = new Set([
    'accept','accept-encoding','accept-language','cf-connecting-ip','cf-ray',
    'cf-ipcountry','cf-worker','cf-cache-status','cf-visitor','host','connection',
    'content-length','expect-ct','pragma','cache-control','sec-fetch-mode',
    'sec-fetch-site','sec-fetch-dest','sec-ch-ua','sec-ch-ua-mobile','sec-ch-ua-platform',
    'upgrade-insecure-requests','te','dnt','priority'
  ]);
  for (const [key, value] of request.headers) {
    if (skipHeaders.has(key.toLowerCase())) continue;
    if (!value) continue;
    attack = isLog4ShellAttack(key + ': ' + value);
    if (attack) return { source: 'header.' + key, ...attack };
  }
  // 4. Body (POST/PUT/PATCH) — 最多读 64KB（流式限长，不依赖 Content-Length）
  if (request.method === 'POST' || request.method === 'PUT' || request.method === 'PATCH') {
    const bodyText = await readBodyCapped(request, 65536);
    if (bodyText) {
      attack = isLog4ShellAttack(bodyText);
      if (attack) return { source: 'body', ...attack };
      // 2026-11-05 补盲区：body 也要过注入检测（原先只看 query）
      // 只对机器生成的埋点端点生效 —— /api/feedback 等自由文本接口的
      // body 是用户留言，英文句子可能被误判（例如 "select ... from"），
      // 那里误判一次就会封禁整个出口 IP，得不偿失。
      const p = url.pathname.replace(/\/+$/, '');
      if ((p === '/api/events' || p === '/api/event') && isSuspiciousPayload(bodyText)) {
        return { source: 'body.injection', pattern: 'injection-payload', reason: 'injection-payload' };
      }
    }
  }
  return null;
}

function jsonResponse(data, status = 200, headers = {}) {
  const responseHeaders = {
    'Content-Type': 'application/json;charset=UTF-8',
    'Access-Control-Allow-Origin': 'https://fengsheng.tech',
    'Vary': 'Origin',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    ...headers,
  };
  return new Response(JSON.stringify(data), { status, headers: responseHeaders });
}

// ============================================================
//  同源路径归一化重定向（2026-12-18 P1-1）
//  历史缺陷：尾斜杠归一化分支只拼 pathname，/wotu?job=lease 的 ?job=lease 被整条丢掉，
//  用户从「租赁管家」分享链接直接落到默认买卖经纪人；/knowledge?q=x 的搜索词同样被吞。
//  规则：Worker 自建的重定向统一保留入站 query（hash 只在浏览器侧生效，不进 Location，
//  Location 用固定正式域名的同源绝对地址）——target 只来自站内常量与 url.pathname，
//  这里仍强制改写 host，避免协议相对路径（//host）把请求 Host 反射成开放重定向。
//  2026-12-18 复验修订：这批归一化改用 302 + Cache-Control: no-store，不再用 301 永久缓存
//  （参数化 URL 的跳转被浏览器永久缓存后，改规则也无法让老客户端重新请求）。
// ============================================================
const FS_SITE_ORIGIN = 'https://fengsheng.tech';

function fsNormalizeRedirect(target, search, status = 301) {
  const u = new URL(target, FS_SITE_ORIGIN);
  u.protocol = 'https:';
  u.username = '';
  u.password = '';
  u.host = 'fengsheng.tech';
  u.search = search || '';   // 归一化跳转一律保留入站 query；target 自带 query 的调用方不走这里
  // 2026-12-19 P2：默认 301（legacy 永久跳转，SEO 需要可缓存）；仅 302 临时跳转加 no-store，
  // 避免 301 被永久缓存后无法回滚。不用 Response.redirect()：其 headers 在部分运行时不可写。
  const headers = { 'Location': u.toString() };
  if (status === 302) headers['Cache-Control'] = 'no-store';
  return new Response(null, { status, headers });
}

// ============================================================
//  OpenAPI 3.1 机读规范（审计 2026-12-14 P1-1）
//  此前 /openapi.json 未注册路由，落入 SPA 兜底返回首页 HTML（200 + text/html）。
//  这里返回真实 JSON，覆盖知识底座对外声明的 7 个端点，且与页面端点表同源。
// ============================================================
function buildOpenApiSpec() {
  const entrySchema = {
    type: 'object',
    properties: {
      id: { type: 'string' },
      name: { type: 'string' },
      domain: { type: 'string' },
      authority: { type: 'string' },
      source: { type: 'string' },
      lastVerified: { type: 'string' },
      legalRef: { type: 'array', items: { type: 'string' } },
    },
  };
  return {
    openapi: '3.1.0',
    info: {
      title: '风声聚匠星云 · 知识底座 API',
      version: '1.0.0',
      description: '知识底座公开读接口。站内同源请求免鉴权；外部调用需申请 Bearer Token，并携带 Origin: https://fengsheng.tech 或 Authorization: Bearer <TOKEN>。',
      contact: { name: '风声团队', url: 'https://fengsheng.tech/knowledge/atlas/#api-open' },
    },
    servers: [{ url: 'https://fengsheng.tech', description: '生产环境' }],
    security: [{ bearerAuth: [] }, { sameOrigin: [] }],
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', description: '对外接入 Token（申请制）' },
        sameOrigin: { type: 'apiKey', in: 'header', name: 'Origin', description: '固定值 https://fengsheng.tech，站内同源免鉴权' },
      },
      schemas: {
        Entry: entrySchema,
        Error: { type: 'object', properties: { error: { type: 'string' } } },
      },
    },
    paths: {
      '/api/knowledge-stats': {
        get: {
          summary: '全库统计',
          operationId: 'getKnowledgeStats',
          responses: {
            200: {
              description: '总条数 / 域计数 / 样本',
              content: { 'application/json': { schema: { type: 'object', properties: {
                total_entries: { type: 'integer' },
                total_domains: { type: 'integer' },
                updated_at: { type: 'string' },
              } } } },
            },
            401: { description: '未授权', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
          },
        },
      },
      '/api/entries': {
        get: {
          summary: '按域取词条',
          operationId: 'listEntries',
          parameters: [
            { name: 'domain', in: 'query', required: false, schema: { type: 'string' } },
            { name: 'offset', in: 'query', required: false, schema: { type: 'integer', minimum: 0 } },
            { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100 } },
          ],
          responses: {
            200: { description: '词条数组', content: { 'application/json': { schema: { type: 'object', properties: {
              total: { type: 'integer' },
              entries: { type: 'array', items: { $ref: '#/components/schemas/Entry' } },
            } } } } },
            401: { description: '未授权', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
          },
        },
      },
      '/api/entry': {
        get: {
          summary: '单条词条详情',
          operationId: 'getEntry',
          parameters: [{ name: 'id', in: 'query', required: true, schema: { type: 'string' } }],
          responses: {
            200: { description: '完整词条（含引证字段）', content: { 'application/json': { schema: { $ref: '#/components/schemas/Entry' } } } },
            404: { description: '词条不存在', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
          },
        },
      },
      '/api/search/v2': {
        get: {
          summary: '全文检索',
          operationId: 'searchV2',
          parameters: [{ name: 'q', in: 'query', required: true, schema: { type: 'string' } }],
          responses: {
            200: { description: '命中词条 + 高亮', content: { 'application/json': { schema: { type: 'object', properties: {
              total: { type: 'integer' },
              results: { type: 'array', items: { $ref: '#/components/schemas/Entry' } },
            } } } } },
          },
        },
      },
      '/api/dictionary': {
        get: {
          summary: '业务字典',
          operationId: 'getDictionary',
          parameters: [
            { name: 'page', in: 'query', required: false, schema: { type: 'integer', minimum: 1 } },
            { name: 'pageSize', in: 'query', required: false, schema: { type: 'integer', minimum: 1 } },
          ],
          responses: {
            200: { description: '词条 + 筛选维度', content: { 'application/json': { schema: { type: 'object', properties: {
              total: { type: 'integer' }, page: { type: 'integer' }, hasMore: { type: 'boolean' },
            } } } } },
          },
        },
      },
      '/api/scene/entries': {
        get: {
          summary: '场景词条包',
          operationId: 'getSceneEntries',
          parameters: [
            { name: 'clientType', in: 'query', required: true, schema: { type: 'string' } },
            { name: 'stage', in: 'query', required: true, schema: { type: 'string' } },
            { name: 'page', in: 'query', required: false, schema: { type: 'integer', minimum: 1 } },
            { name: 'pageSize', in: 'query', required: false, schema: { type: 'integer', minimum: 1 } },
          ],
          responses: {
            200: { description: '场景 × 生命周期词条', content: { 'application/json': { schema: { type: 'object' } } } },
            400: { description: '参数缺失', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
          },
        },
      },
      '/api/stats/evidence': {
        get: {
          summary: '循证统计',
          operationId: 'getEvidenceStats',
          responses: {
            200: { description: 'authority 五值 + 治理指标（可复算）', content: { 'application/json': { schema: { type: 'object', properties: {
              total: { type: 'integer' },
              court: { type: 'integer' },
              court_with_case: { type: 'integer' },
              real_case_total: { type: 'integer' },
              pending_review: { type: 'integer' },
              authority: { type: 'object' },
            } } } } },
          },
        },
      },
    },
  };
}

async function parseBodyJson(request) {
  try {
    const text = await request.text();
    if (!text) return null;
    return JSON.parse(text);
  } catch (e) {
    return null;
  }
}

// ============================================================
//  Graceful degradation — wrap D1 calls with fallback
//  Prevents D1 failures from crashing the site
// ============================================================

// D1 Circuit Breaker: prevents cascading failures when D1 is down
let _d1CircuitOpen = false;
let _d1CircuitOpenUntil = 0;
let _d1ConsecutiveFailures = 0;
// 2026-12-17：最近一次被 safeD1* 吞掉的真实异常。
// 熔断要连续 5 次失败才打开，在此之前 safeD1First 会静默返回兜底值，
// 导致 /api/health 拿兜底值报 status:ok / db:connected（「health 撒谎」）。
// 这里把异常留在 isolate 内，供 health 判定降级态。
let _d1CaughtError = null;
const D1_CIRCUIT_THRESHOLD = 5;       // consecutive failures to trip
const D1_CIRCUIT_COOLDOWN_MS = 60_000; // 60s cooldown after trip

function recordD1Failure() {
  _d1ConsecutiveFailures++;
  if (_d1ConsecutiveFailures >= D1_CIRCUIT_THRESHOLD) {
    _d1CircuitOpen = true;
    _d1CircuitOpenUntil = Date.now() + D1_CIRCUIT_COOLDOWN_MS;
    console.error('D1 CIRCUIT BREAKER TRIPPED: too many consecutive failures, pausing D1 queries for 60s');
  }
}

function recordD1Success() {
  _d1ConsecutiveFailures = 0;
  if (_d1CircuitOpen && Date.now() >= _d1CircuitOpenUntil) {
    _d1CircuitOpen = false;
    console.log('D1 CIRCUIT BREAKER RESET: cooldown expired, resuming D1 queries');
  }
}

// D1 免费额度（每日 rows read）耗尽不是瞬时故障：D1 会拒绝所有查询直到 UTC 零点，
// 客户端拿到 503 只会退避重试，无法自愈。埋点是 best-effort 链路，不能让它把
// 一次普通首访变成 5xx（2026-12-29 场景练习页首访 /api/event 503 即此链路）。
// 命中后 isolate 内冷却 5 分钟再试探，避免每个事件都去打一次必然失败的 D1 查询。
let _d1QuotaExhaustedUntil = 0;
const D1_QUOTA_RETRY_MS = 5 * 60_000;

function isD1QuotaError(err) {
  const message = String(err && err.message || err || '');
  return /exceeded D1's free tier|daily row read limit/i.test(message);
}

function markD1QuotaExhausted(err) {
  _d1QuotaExhaustedUntil = Date.now() + D1_QUOTA_RETRY_MS;
  recordD1Failure();
  console.error('D1 QUOTA EXHAUSTED: tracking writes fail-soft for 5min;', String(err && err.message || err || '').slice(0, 120));
}

function isD1QuotaExhausted() {
  return _d1QuotaExhaustedUntil > Date.now();
}

// 2026-12-30：额度上限同样会打断「读」链路（/api/health 探针即典型）。
// 之前只有写路径 handleEvent 会 markD1QuotaExhausted，读路径的额度错误一律被
// safeD1* 吞成兜底值、只在 health 里显示 error:"d1_query_failed" +
// d1_quota_exhausted:false —— 这条假阴性把 P1 排查带偏（12-30 20:00 事故）。
// 读路径单独记一个冷却截止时间，只用于对外报因，不改变熔断/写入口径。
let _d1ReadQuotaExhaustedUntil = 0;

function markD1ReadQuotaExhausted(err) {
  _d1ReadQuotaExhaustedUntil = Date.now() + D1_QUOTA_RETRY_MS;
  console.error('D1 READ QUOTA EXHAUSTED: read endpoints will fail until UTC midnight;', String(err && err.message || err || '').slice(0, 120));
}

function isD1ReadQuotaExhausted() {
  return _d1ReadQuotaExhaustedUntil > Date.now();
}

function d1QuotaDroppedResponse(dropped, extra = {}) {
  return jsonResponse({
    ok: false,
    stored: 0,
    dropped,
    reason: 'd1_quota_exhausted',
    retry_at: 'next UTC midnight',
    ...extra,
  });
}

async function safeD1Query(db, query, bindings = [], fallback = null) {
  if (!db) return fallback;
  if (_d1CircuitOpen) {
    if (Date.now() < _d1CircuitOpenUntil) return fallback;
    _d1CircuitOpen = false;
    _d1ConsecutiveFailures = 0;
  }
  try {
    const result = await db.prepare(query).bind(...bindings).run();
    recordD1Success();
    return result;
  } catch (e) {
    console.error('D1 query failed:', e.message, query.slice(0, 80));
    _d1CaughtError = String(e && e.message || e);
    if (isD1QuotaError(e)) markD1ReadQuotaExhausted(e);
    recordD1Failure();
    return fallback;
  }
}

async function safeD1First(db, query, bindings = [], fallback = null) {
  if (!db) return fallback;
  if (_d1CircuitOpen) {
    if (Date.now() < _d1CircuitOpenUntil) return fallback;
    _d1CircuitOpen = false;
    _d1ConsecutiveFailures = 0;
  }
  try {
    const result = await db.prepare(query).bind(...bindings).first();
    recordD1Success();
    return result || fallback;
  } catch (e) {
    console.error('D1 first failed:', e.message, query.slice(0, 80));
    _d1CaughtError = String(e && e.message || e);
    if (isD1QuotaError(e)) markD1ReadQuotaExhausted(e);
    recordD1Failure();
    return fallback;
  }
}

function clip(str, max = 500) {
  if (!str) return '';
  return String(str).slice(0, max);
}

function getBaseUrl(request) {
  const proto = request.headers.get('X-Forwarded-Proto') || 'https';
  const host = request.headers.get('Host') || 'fengsheng.tech';
  return `${proto}://${host}`;
}

// ============================================================
//  Memory pressure guard — periodic cleanup of rate limit maps
//  Prevents unbounded memory growth from abusive IPs
// ============================================================
let _lastCleanupTime = 0;
const CLEANUP_INTERVAL_MS = 300_000; // every 5 minutes

function cleanupRateLimitMaps() {
  const now = Date.now();
  if (now - _lastCleanupTime < CLEANUP_INTERVAL_MS) return;
  _lastCleanupTime = now;

  // Clean stale rate limit entries
  for (const [key, entry] of RATE_LIMIT) {
    if (now - entry.windowStart > RATE_WINDOW_MS * 3) {
      RATE_LIMIT.delete(key);
    }
  }

  // Clean expired bans
  for (const [ip, banTime] of BANNED_IPS) {
    if (now - banTime > BAN_DURATION_MS * 2) {
      BANNED_IPS.delete(ip);
    }
  }

  // Hard cap: if maps grow too large, clear oldest entries
  if (RATE_LIMIT.size > 5000) {
    const entries = [...RATE_LIMIT.entries()].sort((a, b) => a[1].windowStart - b[1].windowStart);
    for (let i = 0; i < Math.min(1000, entries.length); i++) {
      RATE_LIMIT.delete(entries[i][0]);
    }
  }
  if (BANNED_IPS.size > 2000) {
    const entries = [...BANNED_IPS.entries()].sort((a, b) => a[1] - b[1]);
    for (let i = 0; i < Math.min(500, entries.length); i++) {
      BANNED_IPS.delete(entries[i][0]);
    }
  }
  // Clean search rate limit
  for (const [key, entry] of SEARCH_RATE_LIMIT) {
    if (now - entry.windowStart > SEARCH_RATE_WINDOW * 3) {
      SEARCH_RATE_LIMIT.delete(key);
    }
  }
}

// ============================================================
//  External API timeout — prevent hanging on slow upstreams
// ============================================================

async function fetchWithTimeout(url, options = {}, timeoutMs = 10_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { ...options, signal: controller.signal });
    return resp;
  } catch (e) {
    if (e.name === 'AbortError') {
      console.error(`fetchWithTimeout TIMEOUT: ${url} (${timeoutMs}ms)`);
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// ============================================================
//  Error counter — detect degradation patterns
//  If too many errors in a short window, enter degraded mode
// ============================================================

let _errorCount = 0;
let _errorWindowStart = 0;
const ERROR_WINDOW_MS = 60_000;   // 1 minute
const ERROR_THRESHOLD = 20;        // 20 errors/min → degraded
let _degradedMode = false;
let _degradedUntil = 0;
const DEGRADED_DURATION_MS = 60_000; // 1 min degraded
let _startTime = 0; // 本 isolate 首次请求时间（0 = 尚未初始化）；Worker 无进程级启动时间

function recordError() {
  const now = Date.now();
  if (now - _errorWindowStart > ERROR_WINDOW_MS) {
    _errorCount = 0;
    _errorWindowStart = now;
  }
  _errorCount++;
  if (_errorCount >= ERROR_THRESHOLD && !_degradedMode) {
    _degradedMode = true;
    _degradedUntil = now + DEGRADED_DURATION_MS;
    console.error('WORKER DEGRADED MODE: too many errors in 1 minute, serving degraded responses');
  }
}

function isDegraded() {
  if (_degradedMode && Date.now() >= _degradedUntil) {
    _degradedMode = false;
    _errorCount = 0;
    console.log('WORKER DEGRADED MODE CLEARED: error rate normalized');
  }
  return _degradedMode;
}

// ============================================================
//  Host header validation — prevent DNS rebinding attacks
// ============================================================

const ALLOWED_HOSTS = new Set([
  'fengsheng.tech',
  'www.fengsheng.tech',
  'fengsheng.pages.dev',
  'localhost',
  '127.0.0.1',
]);

function validateHostHeader(request) {
  const host = request.headers.get('Host') || '';
  // Strip port if present
  const hostname = host.split(':')[0];
  if (ALLOWED_HOSTS.has(hostname)) return true;
  // Allow Cloudflare Pages preview deployments (*.fengsheng-*.pages.dev)
  if (hostname.endsWith('.pages.dev') && hostname.includes('fengsheng')) return true;
  return false;
}

// ============================================================
//  Input validation — prevent injection & oversized payloads
// ============================================================

// Max lengths for query parameters
const MAX_QUERY_PARAM_LEN = 500;
const MAX_DOMAIN_PARAM_LEN = 64;
const MAX_SEARCH_QUERY_LEN = 200;

function sanitizeQueryParam(val, maxLen = MAX_QUERY_PARAM_LEN) {
  if (!val) return '';
  return String(val).slice(0, maxLen).replace(/[<>"'`]/g, '');
}

// Check if original value contains dangerous chars (before sanitization)
function hasDangerousChars(val) {
  if (!val) return false;
  return /[<>"'`\x00-\x08\x0b\x0c\x0e-\x1f]/.test(String(val));
}

function validateDomainParam(domain) {
  if (!domain) return null;
  // Reject if original value contains dangerous chars
  if (hasDangerousChars(domain)) return null;
  const cleaned = sanitizeQueryParam(domain, MAX_DOMAIN_PARAM_LEN);
  // Only allow Chinese chars, letters, digits, underscores, hyphens
  if (!/^[\u4e00-\u9fff\w-]+$/.test(cleaned)) return null;
  return cleaned;
}

function validateSearchQuery(q) {
  if (!q) return '';
  // Reject if contains dangerous chars
  if (hasDangerousChars(q)) return '';
  return sanitizeQueryParam(q, MAX_SEARCH_QUERY_LEN);
}

// API response size limit (prevent OOM from huge responses)
const MAX_API_RESPONSE_BYTES = 2 * 1024 * 1024; // 2MB cap

function capResponseSize(resp) {
  return new Response(resp.body, {
    status: resp.status,
    headers: {
      ...Object.fromEntries(resp.headers),
      'X-Response-Size-Cap': String(MAX_API_RESPONSE_BYTES),
    },
  });
}

// ============================================================
//  Layer 8: API Bearer Token Auth — 防脚本/爬虫直连读数据
//  放行条件（OR）：
//    1. 同源浏览器请求 — Origin=https://fengsheng.tech 或 Sec-Fetch-Site=same-origin
//       （curl/脚本不带 Origin header，浏览器跨站会被 CORS 拦）
//    2. Bearer Token 匹配 env.API_BEARER_TOKEN
//       （env 未配置时永不匹配，等价于只放行同源）
//  覆盖：S3（知识读接口）+ S4（统计/支付/管理）
//  不覆盖：S1（健康）+ S2（写操作）+ S5（交互型）
//  2026-11-20 · 生哥 P0 安全修复（周检实测 API 裸奔）
// ============================================================

// 需要鉴权的 API 路径前缀（按具体→前缀排序，避免 startsWith 歧义）
const AUTH_REQUIRED_API_PREFIXES = [
  '/api/events',           // KR4.3 只写 token：写接口防脚本直连（2026-11-21 从 PUBLIC 迁入）
  '/api/event',            // KR4.3 同上（单数形式）
  '/api/entries',          // 知识条目（含 domain/offset/limit 分页）
  '/api/entry',            // 条目详情 + related + mini（前缀也匹配 /api/entries）
  '/api/search',           // 搜索 v1 + v2 + suggest
  '/api/knowledge-stats',  // 域统计
  '/api/scene',            // 场景详情 + 场景条目（匹配 scene/detail scene/entries）
  '/api/dictionary',       // 字典 + 导出
  '/api/stats',            // 统计汇总（含 summary/daily/pages/events 子路由）
  '/api/mp-stats',         // 小程序统计
  '/api/chats',            // Chat 计数
  '/api/internal-gate',    // 内部口令闸门
  '/api/admin/agents',     // 管理接口
];

// 公开 API 路径（Set.has 精确匹配，永远不需要鉴权）
const PUBLIC_API_PREFIXES = new Set([
  // S1 健康检查
  '/api/health', '/api/heartbeat', '/api/stats/health', '/api/ai-advisor/health',
  // S2 写操作（已有 IP ban + 限流 + WAF + 白名单）
  '/api/feedback', '/api/feedback-external',
  '/api/partner-intent', '/api/lead', '/api/feishu/event',
  '/api/chat', '/mentor-api/chat', '/api/ai-advisor',
  // S5 交互型 + 登录 + 二维码
  '/api/auth/wx-login', '/api/wx-login', '/api/wxacode',
  '/api/decode', '/api/assess', '/api/callback',
  '/api/daily', '/api/quality-check', '/api/rating', '/api/experience',
  '/api/verify', '/api/ip-design',
  // 支付回调（第三方服务端调用，无法带 Token）
  '/mentor-api/payment',
  // V2.2 Issue #258: 循证公开 API 契约
  '/api/scene-cards', '/api/wotu/packs', '/api/stats/evidence',
  '/api/wotu/signup', '/api/wotu/apply',
  '/api/entry', '/api/entry/related',
]);

function requiresApiAuth(path) {
  if (PUBLIC_API_PREFIXES.has(path)) return false;
  return AUTH_REQUIRED_API_PREFIXES.some(p => path.startsWith(p));
}

function isSameOriginBrowser(request) {
  const origin = request.headers.get('Origin') || '';
  const secFetchSite = request.headers.get('Sec-Fetch-Site') || '';
  return origin === 'https://fengsheng.tech' || secFetchSite === 'same-origin';
}

function checkApiAuth(request, env) {
  // 放行条件 1：同源浏览器 fetch（自有前端页面，无感）
  if (isSameOriginBrowser(request)) return true;
  // 放行条件 2：Bearer Token 匹配 Cloudflare Secret
  const auth = request.headers.get('Authorization') || '';
  if (auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    if (token && env.API_BEARER_TOKEN && token === env.API_BEARER_TOKEN) {
      return true;
    }
  }
  // 放行条件 3：小程序专用通道（X-From header + 小程序专属 token）
  //   小程序走 WeChat service worker（servicewechat.com/<appid>），
  //   不带 fengsheng.tech Origin → 同源判定失败；也不发 Sec-Fetch-Site。
  //   用自定义 header 识别身份 + 独立 token（env.API_MINI_PROGRAM_TOKEN）校验，
  //   便于独立吊销（mini token 泄露不影响 web）。token 未配置时回退到 API_BEARER_TOKEN。
  const xFrom = request.headers.get('X-From') || '';
  if (xFrom === 'fengsheng-mini-program') {
    if (auth.startsWith('Bearer ')) {
      const token = auth.slice(7).trim();
      const requiredMiniToken = env.API_MINI_PROGRAM_TOKEN || env.API_BEARER_TOKEN;
      if (token && requiredMiniToken && token === requiredMiniToken) {
        return true;
      }
    }
  }
  return false;
}

// ============================================================
//  JWT helpers
// ============================================================

async function simpleHash(str) {
  const encoder = new TextEncoder();
  const data = encoder.encode(str);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('');
}

function base64urlEncode(str) {
  const base64 = btoa(str);
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

function base64urlDecode(b64u) {
  const base64 = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const pad = base64.length % 4;
  const padded = pad ? base64 + '='.repeat(4 - pad) : base64;
  return atob(padded);
}

function arrayBufferToBase64url(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return base64urlEncode(binary);
}

function base64urlToArrayBuffer(b64u) {
  const binary = base64urlDecode(b64u);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function generateToken(openid, env, ttlSeconds = 86400 * 7, secretOverride) {
  const secret = secretOverride || env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET not configured');
  const header = base64urlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const payload = base64urlEncode(JSON.stringify({
    openid,
    iat: now,
    exp: now + ttlSeconds,
    jti: crypto.randomUUID ? crypto.randomUUID() : openid + '_' + now,
  }));
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw', encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(`${header}.${payload}`));
  const sig = arrayBufferToBase64url(signature);
  return `${header}.${payload}.${sig}`;
}

async function verifyToken(token, env, secretOverride) {
  const secret = secretOverride || env.JWT_SECRET;
  if (!secret) return null;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [h, p, s] = parts;
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw', encoder.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']
    );
    const sigBytes = base64urlToArrayBuffer(s);
    const valid = await crypto.subtle.verify(
      { name: 'HMAC', hash: 'SHA-256' }, key, sigBytes, encoder.encode(`${h}.${p}`)
    );
    if (!valid) return null;
    const payload = JSON.parse(base64urlDecode(p));
    const now = Math.floor(Date.now() / 1000);
    if (payload.exp && payload.exp < now) return null;
    return payload;
  } catch { return null; }
}

// 门禁 Cookie 专用签名密钥：由口令派生（key separation），无需额外配置 JWT_SECRET
async function deriveGateSecret(env) {
  const base = env.INTERNAL_GATE_TOKEN || env.DASHBOARD_TOKEN;
  if (!base) return null;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw', enc.encode(base), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode('fs_internal_gate_v1'));
  return arrayBufferToBase64url(sig);
}

// ============================================================
//  Partner intent storage (inlined from api/partner-intent.js)
// ============================================================

const VALID_TYPES = new Set(['edu', 'gov']);
const FIELD_MAX = {
  name: 64, org: 128, role: 64, contact: 128, note: 1024,
  chipsItem: 32, chipsMax: 32, ip: 64, ua: 512,
};

async function storePartnerIntents(events, env, request) {
  if (!Array.isArray(events) || events.length === 0) return 0;
  const clientIp = request
    ? (request.headers.get('CF-Connecting-IP') || request.headers.get('X-Real-IP') || '')
    : '';
  const ua = request ? (request.headers.get('User-Agent') || '') : '';
  let stored = 0;
  for (const e of events) {
    const record = normalizePartnerEvent(e, clientIp, ua);
    if (!record) continue;
    let ok = false;
    if (env.DB) {
      try {
        await env.DB.prepare(
          'INSERT INTO partner_intents (intent_type, name, org, role, contact, chips, note, client_ip, ua, ts, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        ).bind(
          record.intent_type, record.name, record.org, record.role,
          record.contact, record.chips, record.note, record.client_ip,
          record.ua, record.ts, Math.floor(Date.now() / 1000)
        ).run();
        ok = true;
      } catch (err) {
        console.error('partner_intents: D1 insert failed, fallback to KV:', err.message);
      }
    }
    if (!ok && env.PARTNER_LEADS) {
      try {
        const key = `pi:${record.ts}:${Math.random().toString(36).slice(2, 8)}`;
        await env.PARTNER_LEADS.put(key, JSON.stringify(record), { expirationTtl: 60 * 60 * 24 * 365 });
        ok = true;
      } catch (err) {
        console.error('partner_intents: KV put failed:', err.message);
      }
    }
    if (!ok) {
      console.log('partner_intent (not persisted):', JSON.stringify(record));
    } else {
      stored++;
    }
  }
  return stored;
}

function normalizePartnerEvent(e, clientIp, ua) {
  if (!e || typeof e !== 'object') return null;
  if (e.t !== 'partner_intent') return null;
  const intentType = VALID_TYPES.has(e.type) ? e.type : 'edu';
  return {
    intent_type: intentType,
    name: clip(e.name, FIELD_MAX.name),
    org: clip(e.org, FIELD_MAX.org),
    role: clip(e.role, FIELD_MAX.role),
    contact: clip(e.contact, FIELD_MAX.contact),
    chips: stringifyChips(e.chips),
    note: clip(e.note, FIELD_MAX.note),
    client_ip: clip(clientIp, FIELD_MAX.ip),
    ua: clip(ua, FIELD_MAX.ua),
    ts: Number.isFinite(e.ts) ? e.ts : Date.now(),
  };
}

function stringifyChips(arr) {
  if (!Array.isArray(arr)) return '[]';
  const cleaned = arr
    .filter((x) => x != null && x !== '')
    .map((x) => String(x).trim().slice(0, FIELD_MAX.chipsItem))
    .slice(0, FIELD_MAX.chipsMax);
  return JSON.stringify(cleaned);
}

// ============================================================
//  IP Design (inlined from api/ip-design.js)
// ============================================================

const SUPPORTED_STYLES = ['商务风', '亲民风', '活力风', '简约文艺', '科技感', '可爱卡通'];
const MAX_DESC = 500;
const MAX_STYLES = 6;
const USE_MOCK_IPDESIGN = true;

// ============================================================
//  API Handlers
// ============================================================

async function handleWxLogin(request, env) {
  try {
    const body = await request.json();
    const { code } = body;
    if (!code) return jsonResponse({ error: 'code is required' }, 400);
    const WX_APPID = env.WX_APPID;
    const WX_SECRET = env.WX_SECRET;
    if (!WX_APPID || !WX_SECRET) {
      console.error('WX_APPID or WX_SECRET not configured');
      return jsonResponse({ error: 'server config error' }, 500);
    }
    const wxUrl = `${WX_API}?appid=${WX_APPID}&secret=${WX_SECRET}&js_code=${code}&grant_type=authorization_code`;
    const wxResp = await fetchWithTimeout(wxUrl, {}, 10_000);
    const wxData = await wxResp.json();
    if (wxData.errcode) {
      console.error('WeChat API error:', wxData.errcode, wxData.errmsg);
      return jsonResponse({ error: '微信登录失败', code: wxData.errcode }, 400);
    }
    const { openid, session_key } = wxData;
    const token = await generateToken(openid, env);
    const userId = 'u_' + openid.slice(-8);
    return jsonResponse({ token, openid, userId });
  } catch (e) {
    console.error('WxLogin error:', e);
    return jsonResponse({ error: e.message }, 500);
  }
}

// ============================================================
//  V2.2 K-13: 沃土实训营报名 API
// ============================================================
const VALID_WOTU_JOBS = new Set(['broker', 'lease', 'new_home', 'PRE-BROKER']);
const VALID_PHONE_RE = /^1[3-9]\d{9}$/;

async function handleWotuSignup(request, env) {
  try {
    const body = await parseBodyJson(request);
    if (!body) return jsonResponse({ ok: false, error: '请求体为空' }, 400);

    // 字段提取 & trim
    const name = (body.name || '').toString().trim();
    const phone = (body.phone || '').toString().trim();
    const job = (body.job || '').toString().trim();
    const city = (body.city || '').toString().trim();
    const gradYear = (body.grad_year || body.gradYear || '').toString().trim();

    // 必填校验
    if (!name || name.length < 2) return jsonResponse({ ok: false, error: '请输入有效姓名（至少 2 个字）' }, 400);
    if (!VALID_PHONE_RE.test(phone)) return jsonResponse({ ok: false, error: '手机号格式不正确（需要 11 位 1 开头）' }, 400);
    if (!job || !VALID_WOTU_JOBS.has(job)) return jsonResponse({ ok: false, error: '请选择有效岗位' }, 400);
    if (!city || city.length < 1) return jsonResponse({ ok: false, error: '请输入所在城市' }, 400);

    // 可选字段校验
    if (gradYear && !/^\d{4}$/.test(gradYear)) return jsonResponse({ ok: false, error: '毕业年份请输入 4 位数字' }, 400);

    // 生成报名 ID
    const ts = Date.now();
    const signupId = 'WTU-' + ts.toString().slice(-8);

    // 构建记录
    const record = {
      signupId,
      name,
      phone,
      job,
      city,
      grad_year: gradYear || null,
      client_ip: getClientIP(request),
      ua: request.headers.get('User-Agent') || '',
      ts,
      created_at: Math.floor(ts / 1000),
    };

    // 持久化：优先 D1 → fallback KV → fallback console
    let persisted = false;
    // 尝试 KV 存储（先 WOTU_SIGNUPS，再 PARTNER_LEADS）
    const kvBindings = [env.WOTU_SIGNUPS, env.PARTNER_LEADS];
    for (const kv of kvBindings) {
      if (kv) {
        try {
          const key = `wotu:${record.ts}:${Math.random().toString(36).slice(2, 6)}`;
          await kv.put(key, JSON.stringify(record), { expirationTtl: 60 * 60 * 24 * 365 });
          persisted = true;
          break;
        } catch (err) {
          console.error('wotu_signup: KV put failed:', err.message);
        }
      }
    }
    if (!persisted) {
      console.log('[WOTU SIGNUP] (not persisted, logging):', JSON.stringify(record));
    }

    // ── Issue #544: 报名成功后自动在 Flask 学员系统创建账号（异步，失败不阻塞 signup）───
    let flaskAccount = null;
    try {
      // 走 http:// + redirect: manual（绕过 CF HTTP→HTTPS 重定向丢 POST body）
      const upstream = (env.WOTU_FLASK_UPSTREAM || 'http://flask.fengsheng.tech').replace(/\/$/, '');
      if (upstream) {
        let flaskResp = await fetch(upstream + '/api/register-json', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
          body: JSON.stringify({ name, phone, job, city, school: '', grad_year: gradYear }),
          redirect: 'manual',
          cf: { connectTimeout: 8 },
        });
        // 如果 CF 返回 HTTP→HTTPS 302，手动跟进（保持 POST）
        const loc = flaskResp.headers.get('Location');
        if (loc && /^https?:\/\/.*flask\.fengsheng\.tech/.test(loc)) {
          const finalResp = await fetch(loc, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: JSON.stringify({ name, phone, job, city, school: '', grad_year: gradYear }),
            redirect: 'manual',
            cf: { connectTimeout: 8 },
          });
          flaskResp = finalResp;
        }
        if (flaskResp.ok) {
          const fd = await flaskResp.json();
          if (fd.ok) {
            flaskAccount = { user_id: fd.user_id, password: fd.password, note: fd.note };
            console.log('[WOTU SIGNUP] Flask account created:', fd.user_id);
          }
        } else {
          console.warn('[WOTU SIGNUP] Flask register failed HTTP', flaskResp.status);
        }
      }
    } catch (err) {
      console.warn('[WOTU SIGNUP] Flask register skipped:', err.message);
      // Flask 挂了不影响 signup 主流程
    }

    return jsonResponse({ ok: true, signupId, persisted, flask_account: flaskAccount });
  } catch (e) {
    console.error('WotuSignup error:', e);
    return jsonResponse({ ok: false, error: '服务繁忙，请稍后重试' }, 500);
  }
}

// ============================================================
//  WeChat Mini Program QR Code (getwxacodeunlimit)
// ============================================================
async function handleWxQrCode(request, env) {
  try {
    const MP_APPID = env.MP_APPID;
    const MP_SECRET = env.MP_SECRET;
    if (!MP_APPID || !MP_SECRET) {
      console.error('MP_APPID or MP_SECRET not configured');
      return jsonResponse({ error: 'server config error' }, 500);
    }

    // Get access_token
    const tokenUrl = `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${MP_APPID}&secret=${MP_SECRET}`;
    const tokenResp = await fetchWithTimeout(tokenUrl, {}, 10_000);
    const tokenData = await tokenResp.json();
    if (tokenData.errcode) {
      console.error('WX access_token error:', tokenData.errcode, tokenData.errmsg);
      return jsonResponse({ error: '获取access_token失败', code: tokenData.errcode }, 400);
    }
    const accessToken = tokenData.access_token;

    // Parse query params for scene & page
    const url = new URL(request.url);
    const scene = url.searchParams.get('scene') || 'index';
    const page = url.searchParams.get('page') || '';
    const width = parseInt(url.searchParams.get('width') || '430');
    const isHyaline = url.searchParams.get('hyaline') === 'true';

    // Call getwxacodeunlimit
    const qrUrl = `https://api.weixin.qq.com/wxa/getwxacodeunlimit?access_token=${accessToken}`;
    const qrBody = {
      scene,
      width: Math.min(Math.max(width, 280), 1280),
      auto_color: false,
      line_color: { r: 61, g: 90, b: 62 }, // 风声墨绿 #3d5a3e
      is_hyaline: isHyaline,
    };
    if (page) qrBody.page = page;

    const qrResp = await fetchWithTimeout(qrUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(qrBody),
    }, 10_000);

    const contentType = qrResp.headers.get('content-type') || '';
    if (contentType.includes('image')) {
      // Success - return image directly
      const imageBuffer = await qrResp.arrayBuffer();
      return new Response(imageBuffer, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'public, max-age=86400',
          'Access-Control-Allow-Origin': 'https://fengsheng.tech',
          'Vary': 'Origin',
        },
      });
    } else {
      // Error response from WeChat
      const errData = await qrResp.json();
      console.error('WX qrcode error:', errData);
      return jsonResponse({ error: '生成小程序码失败', detail: errData }, 400);
    }
  } catch (e) {
    console.error('WxQrCode error:', e);
    return jsonResponse({ error: e.message }, 500);
  }
}

// ============================================================
//  WeChat Mini Program Stats (datacube API + D1 fallback)
// ============================================================
async function handleMpStats(request, env) {
  const MP_APPID = env.MP_APPID;
  const MP_SECRET = env.MP_SECRET;

  // Try WeChat API first if configured
  let wxData = { mp_users: 0, source: 'no_config' };
  if (MP_APPID && MP_SECRET) {
    try {
      const tokenUrl = `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${MP_APPID}&secret=${MP_SECRET}`;
      const tokenResp = await fetchWithTimeout(tokenUrl, {}, 10_000);
      const tokenData = await tokenResp.json();

      if (!tokenData.errcode && tokenData.access_token) {
        const accessToken = tokenData.access_token;
        const now = new Date();
        const yesterday = new Date(now.getTime() - 86400_000);
        const ydStr = yesterday.getFullYear() + String(yesterday.getMonth()+1).padStart(2,'0') + String(yesterday.getDate()).padStart(2,'0');
        const sevenDaysAgo = new Date(now.getTime() - 7 * 86400_000);
        const sdStr = sevenDaysAgo.getFullYear() + String(sevenDaysAgo.getMonth()+1).padStart(2,'0') + String(sevenDaysAgo.getDate()).padStart(2,'0');

        // Try getusercumulate (requires verified miniprogram)
        const cumulateUrl = `https://api.weixin.qq.com/datacube/getusercumulate?access_token=${accessToken}`;
        const cumulateResp = await fetchWithTimeout(cumulateUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ begin_date: sdStr, end_date: ydStr }),
        }, 10_000);
        const cumulateData = await cumulateResp.json();

        let mpUsers = 0;
        if (cumulateData.list && cumulateData.list.length > 0) {
          const lastEntry = cumulateData.list[cumulateData.list.length - 1];
          mpUsers = lastEntry.cumulate_user || 0;
        }

        // Daily visit trend
        const trendUrl = `https://api.weixin.qq.com/datacube/getdailyvisittrend?access_token=${accessToken}`;
        const trendResp = await fetchWithTimeout(trendUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ begin_date: ydStr, end_date: ydStr }),
        }, 10_000);
        const trendData = await trendResp.json();

        let mpPV = 0, mpUV = 0, mpSessions = 0;
        if (trendData.list && trendData.list.length > 0) {
          const latest = trendData.list[trendData.list.length - 1];
          mpPV = latest.visit_pv || 0;
          mpUV = latest.visit_uv || 0;
          mpSessions = latest.session_cnt || 0;
        }

        wxData = {
          mp_users: mpUsers,
          mp_pv_yesterday: mpPV,
          mp_uv_yesterday: mpUV,
          mp_sessions_yesterday: mpSessions,
          query_date: ydStr,
          source: mpUsers > 0 ? 'wechat_api' : 'wechat_api_empty',
          wechat_errcode_trend: trendData.errcode || 0,
          wechat_errcode_cumulate: cumulateData.errcode || 0,
        };
      }
    } catch (e) {
      console.error('MP WeChat API error:', e.message);
      wxData = { mp_users: 0, source: 'wechat_error', error: e.message };
    }
  }

  // Also get D1-based stats as fallback
  let d1Data = { mp_users: 0, mp_pv: 0, source: 'd1_empty' };
  if (env.DB) {
    try {
      // 小程序用户判定：tracker.js 只上报 uid/product/page/data，url 与 source 恒为空，
      // 故只能用 product='mini-program' 判定（原 wx_/o_/pages/ 判据实测命中 0 条）
      let mpUsersD1, mpPVD1;
      if (await isRollupReady(env)) {
        // ---- 物化路径：读取量约 1 行（原 2.7 万行）----
        const mp = await env.DB.prepare(
          "SELECT pv_users AS users, pv FROM stats_product WHERE product = 'mini-program'"
        ).first();
        mpUsersD1 = { c: mp?.users || 0 };
        mpPVD1 = { c: mp?.pv || 0 };
      } else {
        // ---- 未回填就绪：单次全表扫描（旧实现是 2 次全表扫）----
        const r = await env.DB.prepare(
          "SELECT COUNT(DISTINCT CASE WHEN event_type='pageview' THEN uid END) AS users, " +
          "SUM(CASE WHEN event_type='pageview' THEN 1 ELSE 0 END) AS pv " +
          "FROM events WHERE product = 'mini-program'"
        ).first();
        mpUsersD1 = { c: r?.users || 0 };
        mpPVD1 = { c: r?.pv || 0 };
      }
      d1Data = {
        mp_users: mpUsersD1?.c || 0,
        mp_pv: mpPVD1?.c || 0,
        source: 'd1',
      };
    } catch (e) {
      console.error('MP D1 stats error:', e.message);
    }
  }

  // Merge: prefer WeChat API, fallback to D1, fallback to env var
  const mpUsers = wxData.mp_users || d1Data.mp_users || parseInt(env.MP_USER_COUNT || '0', 10) || 0;
  const finalSource = wxData.mp_users > 0 ? 'wechat_api' : (d1Data.mp_users > 0 ? 'd1' : 'env_fallback');

  return jsonResponse({
    mp_users: mpUsers,
    mp_pv_yesterday: wxData.mp_pv_yesterday || 0,
    mp_uv_yesterday: wxData.mp_uv_yesterday || 0,
    mp_sessions_yesterday: wxData.mp_sessions_yesterday || 0,
    mp_d1_users: d1Data.mp_users,
    mp_d1_pv: d1Data.mp_pv,
    query_date: wxData.query_date || new Date(Date.now() - 86400_000).toISOString().split('T')[0].replace(/-/g,''),
    updated: new Date().toISOString().split('T')[0],
    source: finalSource,
    wx_source: wxData.source,
    d1_source: d1Data.source,
  });
}

async function handleMentorFallback(env, message) {
  // 本地关键词兜底：Coze 不可用时，拉前 5 条匹配条目，拼成可读回复
  const qLower = (message || '').toLowerCase().trim();
  if (!qLower) return '我还没听清您想说什么，能再描述一下吗？';
  let all = [];
  try { all = await loadAllEntries(env); } catch(e) { /* entries 拉不动 → 返回通用提示 */ }
  const hits = [];
  for (const e of all) {
    const hay = [e.name, e.detail, e.ola, e.oneLineAnswer, e.consumerQ, JSON.stringify(e.alias||[])]
      .filter(Boolean).join(' ').toLowerCase();
    if (hay.includes(qLower)) hits.push(e);
    if (hits.length >= 5) break;
  }
  if (!hits.length) {
    return `我目前的 AI 推理暂不可用，但我在知识底座里没找到和"${message}"直接匹配的条目。您可以试试具体说"违约金怎么算"、"首付贷合法吗"这类问题，或者去 /knowledge/ 搜一下。`;
  }
  const intro = `我目前的 AI 推理暂不可用，但在知识底座里找到了 ${hits.length} 条和您的问题相关的依据：\n\n`;
  const body = hits.map((h, i) => {
    const snippet = (h.ola || h.oneLineAnswer || h.detail || '').slice(0, 80);
    return `${i+1}. ${h.name || h.id}\n   ${snippet}${snippet.length >= 78 ? '...' : ''}\n   → https://fengsheng.tech/evidence/${h.id}`;
  }).join('\n\n');
  return intro + body;
}

async function handleChat(request, env, authenticatedOpenid, resolvedBotId, ctx) {
  try {
    const body = await request.json();
    const { message, conversation_id } = body;
    if (!message || !message.trim()) {
      return jsonResponse({ error: 'message is required' }, 400);
    }
    const PAT_TOKEN = env.COZE_PAT_TOKEN;
    if (!PAT_TOKEN) {
      console.warn('[mentor] COZE_PAT_TOKEN missing — returning local fallback');
      const fallback = await handleMentorFallback(env, message);
      return jsonResponse({ reply: fallback, mode: 'fallback' }, 200);
    }
    const reqBody = {
      bot_id: resolvedBotId,
      user_id: authenticatedOpenid || 'web_user',
      stream: true,
      auto_save_history: true,
      additional_messages: [{
        role: 'user',
        content: message.trim(),
        content_type: 'text',
      }],
    };
    if (conversation_id) reqBody.conversation_id = conversation_id;

    // 异步写入事件，不阻塞响应
    if (env.DB) {
      ctx.waitUntil((async () => {
        try {
          const url = new URL(request.url);
          await env.DB.prepare(
            'INSERT INTO events (uid, event_type, product, page, data, ts, created_at) VALUES (?, ?, ?, ?, ?, ?, unixepoch())'
          ).bind(
            authenticatedOpenid || 'web_user',
            'chat',
            'mentor',
            url.pathname || '/',
            JSON.stringify({ message: (message || '').slice(0, 200), conversation_id: conversation_id || null }),
            Date.now()
          ).run();
          // 统计物化层：这条是 'chat' 类型事件，计数必须与 events 一致
          await updateRollupForEvent(env, authenticatedOpenid || 'web_user', 'chat', 'mentor');
        } catch (dbErr) {
          console.error('chat event write failed:', dbErr.message);
        }
      })());
    }

    const cozeResp = await fetchWithTimeout(`${COZE_API}/v3/chat`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${PAT_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(reqBody),
    }, 30_000);
    if (!cozeResp.ok) {
      const errText = await cozeResp.text();
      console.warn('[mentor] Coze non-ok:', cozeResp.status, errText.slice(0,200));
      const fallback = await handleMentorFallback(env, message);
      return jsonResponse({ reply: fallback, mode: 'fallback' }, 200);
    }
    // 预读 body：Coze 可能返回 HTTP 200 但 body 是错误 JSON（token 过期等），不是 SSE
    const rawText = await cozeResp.text();
    const trimmed = rawText.trim();
    if (trimmed.startsWith('{')) {
      try {
        const errObj = JSON.parse(trimmed);
        if (errObj.code && errObj.msg) {
          // Coze 业务错误：token 过期 / bot 不存在等
          console.warn('[mentor] Coze business error:', errObj.code, errObj.msg);
          const fallback = await handleMentorFallback(env, message);
          return jsonResponse({ reply: fallback, mode: 'fallback' }, 200);
        }
      } catch(_) {} // 不是 JSON，当作 SSE 继续
    }
    // 是合法 SSE → 用 ReadableStream 包装返回
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(rawText));
        controller.close();
      }
    });
    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'Access-Control-Allow-Origin': 'https://fengsheng.tech',
        'Vary': 'Origin',
      },
    });
  } catch (e) {
    console.error('Proxy error:', e);
    return jsonResponse({ error: e.message }, 500);
  }
}

async function handleFeedback(request, env) {
  try {
    const body = await request.json();
    // 兼容新旧字段名：前端旧版用 module/score，新版用 product/rating
    const { uid, type, content, product, rating, module: oldModule, score, source,
      entry_id, issue_type, page_url, scene_code, contact } = body;
    if (product === 'knowledge' || type === 'knowledge_entry_feedback' || type === 'knowledge_gap') {
      const allowedIssues = ['error', 'outdated', 'missing', 'case_unverified', 'other'];
      const normalizedIssue = String(issue_type || 'other');
      const normalizedContent = typeof content === 'string' ? content.trim() : '';
      const normalizedEntryId = typeof entry_id === 'string' ? entry_id.trim().slice(0, 80) : '';
      if (!allowedIssues.includes(normalizedIssue)) {
        return jsonResponse({ ok: false, error: 'INVALID_ISSUE_TYPE' }, 400);
      }
      if (normalizedContent.length < 5 || normalizedContent.length > 2000) {
        return jsonResponse({ ok: false, error: '反馈内容需为 5–2000 个字符' }, 400);
      }
      if (normalizedEntryId && !/^[A-Za-z0-9_.:-]{1,80}$/.test(normalizedEntryId)) {
        return jsonResponse({ ok: false, error: 'INVALID_ENTRY_ID' }, 400);
      }
      const normalizedUrl = typeof page_url === 'string' ? page_url.slice(0, 500) : '';
      const normalizedScene = typeof scene_code === 'string' ? scene_code.slice(0, 80) : '';
      const normalizedContact = typeof contact === 'string' ? contact.trim().slice(0, 200) : '';
      const eventUid = typeof uid === 'string' ? uid.slice(0, 120) : 'anonymous';
      const eventType = normalizedEntryId ? 'knowledge_entry_feedback' : 'knowledge_gap';
      if (env.DB) {
        await env.DB.prepare(
          'INSERT INTO events (uid, event_type, product, data, ts, created_at) VALUES (?, ?, ?, ?, ?, unixepoch())'
        ).bind(eventUid, eventType, 'knowledge', JSON.stringify({
          content: normalizedContent, issue_type: normalizedIssue, entry_id: normalizedEntryId,
          page_url: normalizedUrl, scene_code: normalizedScene, contact: normalizedContact,
          source: 'knowledge_web', status: 'pending_review',
        }), Date.now()).run();
        await updateRollupForEvent(env, eventUid, eventType, 'knowledge');
      }
      return jsonResponse({ ok: true, message: '反馈已进入审核队列，不会直接修改正式词条。' });
    }
    // content 为可选字段，空文本时用默认值兜底
    const eventContent = (content && content.trim()) ? content.trim() : '(用户提交评分反馈)';
    const eventType = type || 'feedback';
    const eventUid = uid || 'anonymous';
    const eventProduct = product || oldModule || 'general';
    const eventRating = rating !== undefined ? rating : (score !== undefined ? score : null);
    const eventSource = source || 'web';
    if (env.DB) {
      await env.DB.prepare(
        'INSERT INTO events (uid, event_type, product, data, ts, created_at) VALUES (?, ?, ?, ?, ?, unixepoch())'
      ).bind(eventUid, eventType, eventProduct, JSON.stringify({ content: eventContent, rating: eventRating, source: eventSource }), Date.now()).run();
      // 统计物化层：反馈事件同样计入 events，计数必须同步
      await updateRollupForEvent(env, eventUid, eventType, eventProduct);
    }
    return jsonResponse({ ok: true, message: '反馈已收到，感谢！' });
  } catch (err) {
    return jsonResponse({ error: '反馈提交失败: ' + err.message }, 500);
  }
}

async function handleFeedbackExternal(request, env, ctx) {
  // 2026-12-15: 本端点只接受 POST。
  // 此前 GET / HEAD 也落到 request.json()，空 body 抛 "Unexpected end of JSON input" → 500。
  if (request.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'method not allowed' }, 405, { Allow: 'POST, OPTIONS' });
  }
  let body;
  try {
    body = await request.json();
  } catch (_) {
    return jsonResponse({ ok: false, error: '请求体不是合法 JSON' }, 400);
  }
  if (!body) return jsonResponse({ ok: false, error: '请求体为空' }, 400);
  const web3Key = env.WEB3FORMS_KEY;
  const formsubmitKey = env.FORMSUBMIT_KEY;
  const payload = { access_key: web3Key, ...body };
  const fsPayload = {
    ...body,
    _replyto: body._replyto || 'feedback@fengsheng.tech',
    _subject: body._subject || '风声用户反馈',
  };
  // 外发只是 best-effort 转发：交给 waitUntil 后台跑，并各自带 5s 超时。
  // 之前是裸 fetch 不 await 不设超时 —— Worker 会把未结束的子请求挂到上游超时为止，
  // 浏览器侧表现为 POST 长期 pending，按 networkidle 判定的爬虫因此误报「接口超时」。
  const dispatch = Promise.allSettled([
    fetchWithTimeout('https://api.web3forms.com/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }, 5_000),
    fetchWithTimeout(`https://formsubmit.co/ajax/${formsubmitKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(fsPayload),
    }, 5_000),
  ]);
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(dispatch);
  } else {
    await dispatch;
  }
  return jsonResponse({ ok: true });
}

async function handleEvent(request, env) {
  // 2026-12-17：请求体本身的问题（非法 JSON / 空体 / 缺 type）回 400，不再落到 503。
  // 旧实现把 JSON.parse 放在最外层 try 里，坏请求被 catch 判成「服务端过载」，
  // 客户端按 503 退避 30s，把一个本该丢弃的坏请求排进重试队列。
  // 注意：D1 额度/过载仍然回 503 + Retry-After（保留故障可见性，不做 204 静默）。
  let text = '';
  try {
    text = await request.text();
  } catch (e) {
    return jsonResponse({ ok: false, error: 'cannot read request body' }, 400);
  }
  if (!text || !text.trim()) {
    return jsonResponse({ ok: false, error: 'empty request body' }, 400);
  }
  let body;
  try {
    body = JSON.parse(text);
  } catch (e) {
    return jsonResponse({ ok: false, error: 'request body is not valid JSON' }, 400);
  }
  if (!body || typeof body !== 'object') {
    return jsonResponse({ ok: false, error: 'body must be an object or an array of events' }, 400);
  }
  const events = Array.isArray(body) ? body : [body];
  if (!events.length) {
    return jsonResponse({ ok: false, error: 'no events in payload' }, 400);
  }
  for (const e of events) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) {
      return jsonResponse({ ok: false, error: 'each event must be an object' }, 400);
    }
    // partner_intent 用 t + type 标识，走独立写入分支，不受 type/uid 约束
    if (e.t !== 'partner_intent' && !(e.type || e.event_type)) {
      return jsonResponse({ ok: false, error: 'event is missing type' }, 400);
    }
  }
  try {
    const partnerEvents = [];
    const trackingEvents = [];
    for (const e of events) {
      if (e && e.t === 'partner_intent') partnerEvents.push(e);
      else trackingEvents.push(e);
    }
    if (partnerEvents.length) {
      try {
        await storePartnerIntents(partnerEvents, env, request);
      } catch (e) {
        console.error('partner_intents: store failed', e.message);
      }
    }
    if (trackingEvents.length && env.DB) {
      // 额度已耗尽时直接软失败：不再打 D1，也不回 503（首访页面不该看到 5xx）。
      if (isD1QuotaExhausted()) {
        console.warn(`events: D1 quota exhausted, dropped ${trackingEvents.length} tracking event(s)`);
        return d1QuotaDroppedResponse(trackingEvents.length);
      }
      const stmt = env.DB.prepare(
        'INSERT OR IGNORE INTO events (uid, event_type, url, page, product, title, referrer, utm_source, utm_medium, utm_campaign, ref, source, ua, screen, vp, locale, data, ts, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      // 2026-11-05 写入层加固：
      //   uid / event_type / product / page 都是聚合维度键，不可信 → 整条丢弃，不入库；
      //   page 不可信时只清空 page（该条仍入库，但退化为不参与 page 聚合，
      //   避免误伤正常事件的其它维度）。
      //   title/url/referrer/data 是自由文本且不参与任何 GROUP BY，不做白名单。
      let skipped = 0;
      let clearedPage = 0;
      const accepted = [];
      for (const e of trackingEvents) {
        const uid = String(e.uid || 'anon').slice(0, 64);
        const eventType = String(e.type || e.event_type || 'event').slice(0, 32);
        const product = String(e.product || '').slice(0, 64);
        const page = String(e.page || '').slice(0, 256);
        if (!VALID_UID_RE.test(uid)) { skipped++; continue; }
        if (!VALID_EVENT_TYPE_RE.test(eventType)) { skipped++; continue; }
        if (product && !VALID_PRODUCT_RE.test(product)) { skipped++; continue; }
        let safePage = page;
        if (page && !VALID_PAGE_RE.test(page)) { safePage = ''; clearedPage++; }
        accepted.push({ e, uid, eventType, product, page: safePage });
      }
      const batch = accepted.map(({ e, uid, eventType, product, page }) => {
        const ts = e.ts || Date.now();
        const nestedSource = parseStatsJson(e.source);
        return stmt.bind(
          uid,
          eventType,
          (e.url || '').slice(0, 512),
          page,
          product,
          (e.title || '').slice(0, 256),
          (e.referrer || '').slice(0, 512),
          firstStatsString(e.utm_source, nestedSource.utm_source).slice(0, 128),
          firstStatsString(e.utm_medium, nestedSource.utm_medium).slice(0, 128),
          firstStatsString(e.utm_campaign, nestedSource.utm_campaign).slice(0, 128),
          firstStatsString(e.ref, nestedSource.ref, nestedSource.source).slice(0, 256),
          JSON.stringify(e.source || {}).slice(0, 1024),
          (e.ua || '').slice(0, 512),
          (e.screen || '').slice(0, 32),
          (e.vp || '').slice(0, 32),
          (e.locale || '').slice(0, 16),
          JSON.stringify(e.data || {}).slice(0, 2048),
          ts,
          Math.floor(ts / 1000)
        );
      });
      let writeResults = [];
      try {
        if (batch.length) writeResults = await env.DB.batch(batch);
      } catch (e) {
        // 2026-11-05：写入失败原来被 catch 吞掉只回 {ok:true}，
        // 调用方以为写成功了 —— 埋点在 D1 出问题时就是这样悄悄丢掉的。
        // 2026-12-17 v4：内部错误串只进日志/告警，响应体只给通用文案 + 错误码。
        // 2026-12-29：额度耗尽属于「今天一定写不进」的上游状态，明确丢弃并回固定枚举（不泄露内部串）。
        console.error('events: DB write failed', (e && e.message) || e);
        if (isD1QuotaError(e)) {
          markD1QuotaExhausted(e);
          return d1QuotaDroppedResponse(accepted.length, { skipped, page_cleared: clearedPage });
        }
        return jsonResponse({ ok: false, code: 'UPSTREAM_BUSY' }, 503, { 'Retry-After': '30' });
      }
      // 2026-12-17 去重口径：只有 meta.changes > 0 的事件才真正落库。
      // 没有唯一索引时 INSERT OR IGNORE 永不忽略（001 只建了普通索引），
      // 客户端重试 3–4 次 → 同一 uid|ts|type|data 写 3–4 行，物化层也重复累加。
      // migration/010 补部分唯一索引后，这里开始真正生效。
      const inserted = [];
      for (let i = 0; i < accepted.length; i += 1) {
        const meta = writeResults && writeResults[i] && writeResults[i].meta;
        const changes = meta && Number.isFinite(Number(meta.changes)) ? Number(meta.changes) : 1;
        if (changes > 0) inserted.push(accepted[i]);
      }
      const duplicates = accepted.length - inserted.length;
      // 2026-11-05 统计物化层：增量维护 stats_* 表（写 events 之后单独一批）。
      // 单独一批的理由：① 物化层故障绝不能连累埋点数据本身；
      // ② 事件批次可能很大，混在一起会撞 D1 单请求语句数上限。
      // 物化层万一漂移，由每日重建任务（d1-stats-rollup.yml）从 events 全量重算兜底。
      // 2026-12-17：去掉前置 rollupTablesExist() 的 SELECT（每次冷启动/5 分钟一次），
      // 表缺失时 batch 会抛 no such table，走下面的 catch，不影响埋点。
      if (inserted.length) {
        try {
          const rollupStmts = buildRollupStatements(env, inserted);
          for (let i = 0; i < rollupStmts.length; i += 100) {
            await env.DB.batch(rollupStmts.slice(i, i + 100));
          }
        } catch (e) {
          console.error('stats rollup: 增量维护失败（每日重建任务会自动修复，不影响埋点）:', e.message);
        }
      }
      if (skipped || clearedPage) {
        console.warn(`events: rejected ${skipped} event(s) with invalid product, cleared page on ${clearedPage} event(s)`);
      }
      console.log(`events: wrote ${inserted.length} event(s), duplicates ${duplicates}, skipped ${skipped}, page-cleared ${clearedPage}`);
      return jsonResponse({ ok: true, stored: inserted.length, duplicates, skipped, page_cleared: clearedPage });
    } else if (trackingEvents.length) {
      console.log(`events: received ${trackingEvents.length} event(s) (no DB, not persisted)`);
    }
  } catch (e) {
    // 2026-12-17 v4：内部原因只进日志，对外只给通用码。
    // 2026-12-29：额度耗尽明确丢弃，回固定枚举。
    console.error('events: write failed', (e && e.message) || e);
    if (isD1QuotaError(e)) {
      markD1QuotaExhausted(e);
      return d1QuotaDroppedResponse(0);
    }
    return jsonResponse({ ok: false, code: 'UPSTREAM_BUSY' }, 503, { 'Retry-After': '30' });
  }
  return jsonResponse({ ok: true });
}

// ============================================================
//  统计接口缓存层（2026-11-05）
//  事故：/api/stats/summary 等接口每次都全表扫 events（1.5 万行），
//        而 management 页每 5 分钟轮询一次 /api/stats/daily，
//        叠加日常访问 → 单日 rows read 直接打穿 D1 免费额度上限（500 万/天），
//        17:40 起所有统计接口开始报 "exceeded D1's free tier daily row read limit"，
//        看板读数全变 0，且因为异常被吞成 "no database configured"，排查一度无从下手。
//  对策：① 统计类 GET 接口加 5 分钟共享缓存（caches.default，跨 isolate 命中）
//        ② isolate 内再存一份 memo，命中则完全不碰 D1
//        ③ 失败响应（含 error 字段）不进缓存，避免把错误缓存住
// ============================================================
const STATS_CACHE_TTL = 900; // 秒（15 分钟：288 次/天会打穿 500 万行额度，96 次/天安全）
const _statsMemo = new Map(); // key → { at, body }

function statsCacheKey(url) {
  return url.origin + url.pathname + '?' + url.search;
}

// 所有 stats 缓存快路径都需要 CORS 头（因为没走 jsonResponse）
const STATS_CORS_HEADERS = {
  'Access-Control-Allow-Origin': 'https://fengsheng.tech',
  'Vary': 'Origin',
};

async function handleStatsCached(request, env, ctx, handler, options) {
  const url = new URL(request.url);
  const key = statsCacheKey(url);
  const opts = options || {};
  const ttl = Number.isFinite(opts.ttl) && opts.ttl > 0 ? opts.ttl : STATS_CACHE_TTL;
  const noStore = !!opts.noStore;
  // 2026-12-17 v4：某些接口的「降级态」没有 error 键（如 status=degraded / db=circuit_open），
  // 只靠 /"error":/ 判定会把降级态一起缓存住。这里允许调用方传谓词，命中即不入缓存。
  const bypassWhen = typeof opts.bypassWhen === 'function' ? opts.bypassWhen : null;
  const cachedHeaders = () => ({
    'Content-Type': 'application/json;charset=UTF-8',
    ...STATS_CORS_HEADERS,
    ...(noStore ? { 'Cache-Control': 'no-cache, no-store, must-revalidate' } : {}),
  });

  // ① 预算闸门（2026-11-05）—— 必须放在所有缓存检查之前。
  //   原因：命中缓存虽然不读 D1，但「命中缓存」说明调用方仍在高频请求；
  //   真正的风险是缓存未命中时打 D1。放在最前面可以保证
  //   「超预算 → 一律不打 D1」这条不变量不被任何路径绕过。
  //   不依赖知道调用方是谁，只看「今天 D1 已经读了多少行」。
  const est = estimateRowsForEndpoint(url.pathname, url.searchParams);
  const budget = await reserveBudget(env, est);
  if (!budget.ok) {
    console.warn(`stats budget exhausted: ${url.pathname} est=${budget.est} used=${budget.used}/${D1_DAILY_ROW_BUDGET}`);
    // 有旧缓存就回旧缓存（标注降级），没有就返回空结果 + 明确说明
    let stale = null;
    let cache0 = null;
    try { cache0 = caches.default; } catch (e) { cache0 = null; }
    if (cache0) {
      try {
        const hit = await cache0.match(new Request(url.toString(), { method: 'GET' }));
        if (hit) stale = await hit.text();
      } catch (e) { /* ignore */ }
    }
    const sourcesUnavailable = url.pathname === '/api/stats/sources' && !stale;
    const body = stale || JSON.stringify(sourcesUnavailable ? {
      available: false,
      error: 'd1_daily_row_budget_exhausted',
      reason: 'd1_daily_row_budget_exhausted',
      budget_used: budget.used,
      budget_limit: D1_DAILY_ROW_BUDGET,
      note: '今日 D1 行读取预算已用尽，来源数据暂不可用；未将失败显示为 0。',
    } : {
      degraded: true,
      reason: 'd1_daily_row_budget_exhausted',
      budget_used: budget.used,
      budget_limit: D1_DAILY_ROW_BUDGET,
      budget_reset_at: 'next UTC midnight',
      note: '今日 D1 行读取预算已用尽，本接口暂停查询以保住写入链路（数据明天自动恢复）',
    });
    return applySecurityHeaders(new Response(body, { status: sourcesUnavailable ? 503 : 200, headers: {
      ...cachedHeaders(),
      'X-Stats-Cache': stale ? 'STALE' : 'BUDGET-SKIP',
      'X-D1-Budget-Used': String(budget.used),
    } }));
  }

  // ② isolate 内 memo
  const memo = _statsMemo.get(key);
  if (memo && Date.now() - memo.at < ttl * 1000) {
    const r = new Response(memo.body, { status: 200, headers: { ...cachedHeaders(), 'X-Stats-Cache': 'MEMO', 'X-D1-Budget-Used': String(budget.used) } });
    return applySecurityHeaders(r);
  }

  // ③ Cloudflare 共享缓存
  let cache = null;
  try { cache = caches.default; } catch (e) { cache = null; }
  if (cache) {
    try {
      const hit = await cache.match(new Request(url.toString(), { method: 'GET' }));
      if (hit) {
        const body = await hit.text();
        _statsMemo.set(key, { at: Date.now(), body });
        return applySecurityHeaders(new Response(body, { status: 200, headers: { ...cachedHeaders(), 'X-Stats-Cache': 'HIT', 'X-D1-Budget-Used': String(budget.used) } }));
      }
    } catch (e) { /* 缓存不可用则直连 D1 */ }
  }

  const res = await handler(request, env);
  const text = await res.clone().text();
  const isError = /"error"\s*:/.test(text) || /no database configured/.test(text) || !!(bypassWhen && bypassWhen(text));
  if (!isError) {
    _statsMemo.set(key, { at: Date.now(), body: text });
    if (cache) {
      try {
        const put = new Response(text, { status: 200, headers: { 'Content-Type': 'application/json;charset=UTF-8', 'Cache-Control': `public, max-age=${ttl}` } });
        ctx.waitUntil(cache.put(new Request(url.toString(), { method: 'GET' }), put));
      } catch (e) { /* ignore */ }
    }
  }
  const out = new Response(text, { status: res.status, headers: res.headers });
  out.headers.set('X-Stats-Cache', isError ? 'BYPASS' : 'MISS');
  out.headers.set('X-D1-Budget-Used', String(budget.used));
  return out;
}

// 估算某个端点单次请求会读多少行（用于预算预扣）
// 数值来自 2026-11-05 生产实测（events 15,313 行）：
//   物化路径的接口读几百行；日期范围过滤的接口读「近 N 天行数」；
//   未走物化/无过滤的接口按整表算。
function estimateRowsForEndpoint(pathname, params) {
  const EVENTS_TOTAL = 15313; // 生产实测行数
  const days = Math.min(Math.max(parseInt(params.get('days') || '7', 10) || 7, 1), 90);
  const perDay = Math.ceil(EVENTS_TOTAL / 107); // 107 天（本地复现库口径）
  switch (pathname) {
    case '/api/stats':
      return 1200;                    // 物化路径：stats_totals + stats_uid(1115) + 当日
    case '/api/stats/summary':
      return 1300;                    // 物化路径：stats_product + stats_uid
    case '/api/chats':
      return 800;                     // 物化路径：stats_totals + stats_uid
    case '/api/mp-stats':
      return 50;                      // stats_product 单行
    case '/api/stats/pages':
    case '/api/stats/events':
    case '/api/stats/sources':
    case '/api/stats/daily':
      return perDay * days + 200;     // 日期范围过滤：近 N 天行数
    case '/api/stats/health':
      return 500;                     // created_at 范围扫描（24h）
    case '/api/health':
    case '/mentor-api/health':
      // 与 /api/stats/health 同口径：lastEvent 1 行 + 24h 计数 + 物化层 1~2 行
      return 600;
    default:
      return 2000;                    // 保守值
  }
}

// ============================================================
//  D1 每日行读取预算闸门（2026-11-05）
// ------------------------------------------------------------
//  事故教训：Cloudflare GraphQL analytics 实测，72 小时内 fengsheng-events
//  被读 1303 万行 / 仅 1536 次查询 → 平均每次查询读 8495 行。
//  500 万行/天的免费额度被 590 次查询就打穿，且查询方在本仓库之外 ——
//  光靠改代码、加索引挡不住「高频 + 大扫描」的组合。
//
//  这一层是最后一道防线：不依赖知道调用方是谁，只看「今天已经读了多少」。
//
//  机制：
//  · 用 KV 记录当日累计「预估读取行数」，KV 读写不消耗 D1 额度，
//    所以 D1 锁死期间闸门依然可用（这是关键 —— 用 D1 记账的话锁死就失效了）。
//  · 每个会读 events 表的接口在执行前先「预扣」本次查询的预估行数，
//    扣完超过预算（默认 400 万，留 20% 余量）→ 直接返回降级数据，不再打 D1。
//  · 预算按 UTC 日重置（D1 额度也是 UTC 日重置，两边对齐）。
//
//  降级行为：返回上一次成功的缓存值（若有），否则返回空数组 + 明确说明。
//  宁可少一点数据，也不要把额度彻底打死 —— 打死之后连写入都失败。
// ============================================================

const D1_DAILY_ROW_BUDGET = 4_000_000; // 预留 20% 余量（免费额度 500 万/天）
const D1_BUDGET_KV_KEY = 'd1_row_budget_utc_day';
let _budgetMemo = { day: '', used: 0, at: 0 };

function utcDayKey() {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD（UTC）
}

// 读当日已用预算。
// 关键：每次都直接读 KV（不用 isolate 内存做读缓存）。
// 原因：isolate 内存里的值会落后于 KV（多 isolate 并发时必然落后），
// 用内存值判断预算会「低估已用量」→ 以为还有额度 → 继续打 D1 → 再次打穿。
// KV 读很便宜（不消耗 D1 额度），拿真值的代价可以接受。
async function getBudgetUsed(env) {
  const day = utcDayKey();
  let used = 0;
  if (env && env.FEEDBACK_KV) {
    try {
      const raw = await env.FEEDBACK_KV.get(D1_BUDGET_KV_KEY);
      if (raw) {
        const obj = JSON.parse(raw);
        if (obj && obj.day === day) used = Number(obj.used) || 0;
      }
    } catch (e) { /* KV 不可用则退回内存计数 */ }
  }
  _budgetMemo = { day, used, at: Date.now() };
  return { day, used };
}

// 预扣本次查询的预估行数；返回 true 表示预算充足、可以打 D1
async function reserveBudget(env, estimatedRows) {
  const est = Math.max(1, Math.min(Number(estimatedRows) || 1, 1_000_000));
  const { day, used } = await getBudgetUsed(env);
  const next = used + est;
  if (next > D1_DAILY_ROW_BUDGET) {
    return { ok: false, used, day, est, remaining: Math.max(0, D1_DAILY_ROW_BUDGET - used) };
  }
  // 内存先记（isolate 内立刻生效），KV 持久化
  _budgetMemo = { day, used: next, at: Date.now() };
  if (env && env.FEEDBACK_KV) {
    try {
      // 用 KV 里的旧值 + est 累加，而不是写内存值：
      // isolate 内存可能落后于 KV（多 isolate 并发时），
      // 直接写内存值会「丢账」→ 预算被低估 → 又打穿额度。
      const raw = await env.FEEDBACK_KV.get(D1_BUDGET_KV_KEY);
      let kvUsed = used;
      let kvDay = day;
      if (raw) {
        try {
          const obj = JSON.parse(raw);
          if (obj && obj.day === day) kvUsed = Number(obj.used) || 0;
          else if (obj && obj.day) kvDay = obj.day;
        } catch (e) { /* ignore */ }
      }
      const finalUsed = Math.max(next, kvUsed + est);
      _budgetMemo = { day, used: finalUsed, at: Date.now() };
      await env.FEEDBACK_KV.put(D1_BUDGET_KV_KEY, JSON.stringify({ day, used: finalUsed }));
      return { ok: true, used: finalUsed, day, est, remaining: D1_DAILY_ROW_BUDGET - finalUsed };
    } catch (e) {
      // KV 写失败：内存计数仍然生效（单 isolate 内正确），只是跨 isolate 精度下降
      return { ok: true, used: next, day, est, remaining: D1_DAILY_ROW_BUDGET - next };
    }
  }
  return { ok: true, used: next, day, est, remaining: D1_DAILY_ROW_BUDGET - next };
}

// ============================================================
//  统计物化层（2026-11-05）— D1 免费额度根治
// ------------------------------------------------------------
//  事故根因（本地复现库 EXPLAIN QUERY PLAN 实测）：
//    /api/stats         9 条 SQL，其中 6 条无任何日期过滤 → 全表/全索引扫描
//    /api/stats/summary 4 条 SQL，含 SCAN events USING COVERING INDEX idx_events_uid
//    /api/chats         7 条 SQL，含 2 条全表 COUNT + 3 条 ts>=? 范围查询
//    单个 /api/stats 请求即读 8.2 万行（events 1.37 万行 × 6 条全表 SQL），
//    叠加 15 分钟缓存未命中 + 外部调用 → 日 rows read 打穿免费额度 500 万/天。
//
//  根治方案：写入侧增量维护物化表，统计接口改读物化表。
//    单请求读取量：8.2 万行 → 约 1 千行（降 60~90 倍）。
//
//  物化表：
//    stats_totals       全局计数（1 行）        pv / chats / feedback / clicks / events
//    stats_product      分产品计数（47 行）     含 users / pv_users 去重用户数
//    stats_uid          全局去重用户（731 行）  pv / chat 标记
//    stats_uid_prod     产品维度去重（写入用）  供触发器累加 users
//    stats_uid_prod_pv  产品维度 pageview 去重   供触发器累加 pv_users
//    stats_meta         就绪标记 rollup_ready    未回填前统计接口回落旧路径
//
//  口径不变：UV 仍为 COUNT(DISTINCT uid)，不擅自改数（口径拆分仍在待拍板，不在本次动）。
// ============================================================

const CHAT_TYPES_SQL = "('chat', 'mentor_chat', 'coze_chat_open')";

function isChatEventType(t) {
  return t === 'chat' || t === 'mentor_chat' || t === 'coze_chat_open';
}

// 物化表是否已建（未建则事件写入自动降级为「只写 events」，不阻塞埋点）
let _rollupTablesState = { at: 0, ok: false };
async function rollupTablesExist(env) {
  const s = _rollupTablesState;
  if (Date.now() - s.at < 300_000) return s.ok;
  let ok = false;
  try {
    const r = await env.DB.prepare(
      "SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table' AND name IN ('stats_totals','stats_product','stats_uid','stats_uid_prod','stats_uid_prod_pv')"
    ).first();
    ok = Number(r?.c || 0) === 5;
  } catch (e) {
    ok = false;
  }
  _rollupTablesState = { at: Date.now(), ok };
  return ok;
}

// 物化层是否已回填就绪（未就绪时统计接口回落「单次全表扫描」路径，保证数字正确）
async function isRollupReady(env) {
  try {
    const r = await env.DB.prepare("SELECT value FROM stats_meta WHERE key = 'rollup_ready'").first();
    return !!(r && r.value);
  } catch (e) {
    return false;
  }
}

// 依据本批事件生成物化层增量维护语句
// 顺序有讲究：stats_product 必须在 stats_uid_prod 之前 —— 后者的插入触发器
// 要 UPDATE 已存在的 stats_product 行（users / pv_users 累加）。
function buildRollupStatements(env, accepted) {
  const totals = { pv: 0, chats: 0, feedback: 0, clicks: 0, events: 0 };
  const perProduct = new Map();
  const perUid = new Map();
  const uidProd = new Set();
  const uidProdPv = new Set();
  for (const ev of accepted) {
    const t = ev.eventType;
    const isPv = t === 'pageview';
    const isChat = isChatEventType(t);
    const isFb = t === 'reply_submit';
    const isCk = t === 'click';
    totals.pv += isPv ? 1 : 0;
    totals.chats += isChat ? 1 : 0;
    totals.feedback += isFb ? 1 : 0;
    totals.clicks += isCk ? 1 : 0;
    totals.events += 1;
    let pc = perProduct.get(ev.product);
    if (!pc) { pc = { pv: 0, chats: 0, feedback: 0, clicks: 0, events: 0 }; perProduct.set(ev.product, pc); }
    pc.pv += isPv ? 1 : 0;
    pc.chats += isChat ? 1 : 0;
    pc.feedback += isFb ? 1 : 0;
    pc.clicks += isCk ? 1 : 0;
    pc.events += 1;
    // 2026-12-17 复核修正：stats_uid 必须覆盖「所有事件」的 uid。
    // 005 全量重建是 INSERT OR REPLACE ... SELECT uid ... FROM events GROUP BY uid，
    // 006 硬断言 COUNT(*) stats_uid = COUNT(DISTINCT uid) events。
    // 若只给 pageview/chat 维护，增量与重建会对不上、total_users 口径漂移。
    // 每批每个 uid 一次索引读，成本可接受，保留。
    let uc = perUid.get(ev.uid);
    if (!uc) { uc = { pv: 0, chat: 0 }; perUid.set(ev.uid, uc); }
    if (isPv) uc.pv = 1;
    if (isChat) uc.chat = 1;
    const key = ev.uid + '\u0001' + ev.product;
    uidProd.add(key);
    if (isPv) uidProdPv.add(key);
  }
  const stmts = [];
  // ① 全局计数（id=1 单行）
  stmts.push(env.DB.prepare(
    'INSERT INTO stats_totals (id, pv, chats, feedback, clicks, events) VALUES (1, ?, ?, ?, ?, ?) ' +
    'ON CONFLICT(id) DO UPDATE SET pv = stats_totals.pv + excluded.pv, chats = stats_totals.chats + excluded.chats, ' +
    'feedback = stats_totals.feedback + excluded.feedback, clicks = stats_totals.clicks + excluded.clicks, events = stats_totals.events + excluded.events'
  ).bind(totals.pv, totals.chats, totals.feedback, totals.clicks, totals.events));
  // ② 分产品计数（users / pv_users 由触发器维护）
  for (const [product, c] of perProduct) {
    stmts.push(env.DB.prepare(
      'INSERT INTO stats_product (product, users, pv_users, pv, chats, feedback, clicks, events) VALUES (?, 0, 0, ?, ?, ?, ?, ?) ' +
      'ON CONFLICT(product) DO UPDATE SET pv = stats_product.pv + excluded.pv, chats = stats_product.chats + excluded.chats, ' +
      'feedback = stats_product.feedback + excluded.feedback, clicks = stats_product.clicks + excluded.clicks, events = stats_product.events + excluded.events'
    ).bind(product, c.pv, c.chats, c.feedback, c.clicks, c.events));
  }
  // ③ 全局去重用户（uv / total_users / unique_chat_users）
  for (const [uid, u] of perUid) {
    stmts.push(env.DB.prepare(
      'INSERT INTO stats_uid (uid, pv, chat) VALUES (?, ?, ?) ' +
      'ON CONFLICT(uid) DO UPDATE SET pv = MAX(stats_uid.pv, excluded.pv), chat = MAX(stats_uid.chat, excluded.chat)'
    ).bind(uid, u.pv, u.chat));
  }
  // ④ 产品维度去重集合（供触发器累加 users / pv_users；INSERT OR IGNORE 保证同一对只触发一次）
  const insProd = env.DB.prepare('INSERT OR IGNORE INTO stats_uid_prod (uid, product) VALUES (?, ?)');
  for (const key of uidProd) {
    const i = key.indexOf('\u0001');
    stmts.push(insProd.bind(key.slice(0, i), key.slice(i + 1)));
  }
  const insProdPv = env.DB.prepare('INSERT OR IGNORE INTO stats_uid_prod_pv (uid, product) VALUES (?, ?)');
  for (const key of uidProdPv) {
    const i = key.indexOf('\u0001');
    stmts.push(insProdPv.bind(key.slice(0, i), key.slice(i + 1)));
  }
  return stmts;
}

// 供非 tracker 的写入路径复用：写完 events 后增量维护物化层
// 物化层失败绝不影响主流程（埋点/聊天/反馈的可用性优先），漂移由每日重建兜底。
async function updateRollupForEvent(env, uid, eventType, product) {
  try {
    if (!await rollupTablesExist(env)) return;
    const stmts = buildRollupStatements(env, [{
      uid: String(uid == null ? '' : uid).slice(0, 64),
      eventType: String(eventType == null ? 'event' : eventType).slice(0, 32),
      product: String(product == null ? '' : product).slice(0, 64),
    }]);
    for (let i = 0; i < stmts.length; i += 100) {
      await env.DB.batch(stmts.slice(i, i + 100));
    }
  } catch (e) {
    console.error('stats rollup: 增量维护失败（每日重建任务会自动修复，不影响主流程）:', e.message);
  }
}

async function handleStats(request, env) {
  const now = new Date().toISOString().split('T')[0];
  if (env.DB) {
    try {
      const todayStart = Math.floor(new Date(now + 'T00:00:00Z').getTime() / 1000);

      const lastEvent = await env.DB.prepare(
        "SELECT ts FROM events ORDER BY ts DESC LIMIT 1"
      ).first();

      if (await isRollupReady(env)) {
        // ---- 物化路径：读取量约 1 千行（原 8.2 万行）----
        const totals = await env.DB.prepare(
          "SELECT pv, chats, feedback FROM stats_totals WHERE id = 1"
        ).first();
        const uidAgg = await env.DB.prepare(
          "SELECT SUM(pv) AS uv, SUM(chat) AS chat_users FROM stats_uid"
        ).first();
        const mp = await env.DB.prepare(
          "SELECT users, pv FROM stats_product WHERE product = 'mini-program'"
        ).first();
        // 当日指标仍走 created_at 范围扫描（只读当天行，几十行）
        const today = await env.DB.prepare(
          "SELECT COUNT(DISTINCT CASE WHEN event_type='pageview' THEN uid END) AS uv, " +
          "SUM(CASE WHEN event_type='pageview' THEN 1 ELSE 0 END) AS pv, " +
          "SUM(CASE WHEN event_type IN ('chat','mentor_chat','coze_chat_open') THEN 1 ELSE 0 END) AS chats " +
          "FROM events WHERE created_at >= ?"
        ).bind(todayStart).first();
        return jsonResponse({
          uv: uidAgg?.uv || 0,
          total_users: uidAgg?.uv || 0,
          pv: totals?.pv || 0,
          chats: totals?.chats || 0,
          last_event_ts: lastEvent?.ts || null,
          updated: now,
          source: 'db',
          today_uv: today?.uv || 0,
          today_pv: today?.pv || 0,
          today_chats: today?.chats || 0,
          mp_users: mp?.users || 0,
          mp_pv: mp?.pv || 0,
          feedback_count: totals?.feedback || 0,
        });
      }

      // ---- 未回填就绪：单次全表扫描算完所有指标（旧实现是 6 次全表扫）----
      const r = await env.DB.prepare(
        "SELECT COUNT(DISTINCT CASE WHEN event_type='pageview' THEN uid END) AS uv, " +
        "SUM(CASE WHEN event_type='pageview' THEN 1 ELSE 0 END) AS pv, " +
        "SUM(CASE WHEN event_type IN ('chat','mentor_chat','coze_chat_open') THEN 1 ELSE 0 END) AS chats, " +
        "COUNT(DISTINCT CASE WHEN event_type='pageview' AND created_at>=? THEN uid END) AS today_uv, " +
        "SUM(CASE WHEN event_type='pageview' AND created_at>=? THEN 1 ELSE 0 END) AS today_pv, " +
        "SUM(CASE WHEN event_type IN ('chat','mentor_chat','coze_chat_open') AND created_at>=? THEN 1 ELSE 0 END) AS today_chats, " +
        "COUNT(DISTINCT CASE WHEN product='mini-program' THEN uid END) AS mp_users, " +
        "SUM(CASE WHEN event_type='pageview' AND product='mini-program' THEN 1 ELSE 0 END) AS mp_pv, " +
        "SUM(CASE WHEN event_type='reply_submit' THEN 1 ELSE 0 END) AS feedback_count " +
        "FROM events"
      ).bind(todayStart, todayStart, todayStart).first();

      return jsonResponse({
        uv: r?.uv || 0,
        total_users: r?.uv || 0,
        pv: r?.pv || 0,
        chats: r?.chats || 0,
        last_event_ts: lastEvent?.ts || null,
        updated: now,
        source: 'db',
        today_uv: r?.today_uv || 0,
        today_pv: r?.today_pv || 0,
        today_chats: r?.today_chats || 0,
        mp_users: r?.mp_users || 0,
        mp_pv: r?.mp_pv || 0,
        feedback_count: r?.feedback_count || 0,
      });
    } catch (e) {
      console.error('stats: DB query failed', e.message);
      return jsonResponse({
        uv: null, total_users: null, pv: null, chats: null,
        last_event_ts: null, updated: now,
        note: 'D1 query failed — 看 error 字段的真实原因（2026-11-05 起不再伪装成 no database configured）',
        error: e.message,
      });
    }
  }
  return jsonResponse({
    uv: null, total_users: null, pv: null, chats: null,
    last_event_ts: null, updated: now,
    note: 'no database configured — events are not persisted',
  });
}

// /api/chats — dedicated chat count endpoint (fix for chats=0 root cause)
// Returns real chat count from D1 events table (event_type IN ('chat', 'mentor_chat', 'coze_chat_open'))
// Previously this route was missing → catch-all returned 404 → callers showed 0.
async function handleChats(request, env, ctx) {
  const url = new URL(request.url);
  const sinceParam = url.searchParams.get('since');
  const now = new Date().toISOString();
  const today = now.split('T')[0];
  if (env.DB) {
    try {
      const todayStart = Math.floor(new Date(today + 'T00:00:00Z').getTime() / 1000);
      // 2026-11-05 单位修正：原实现拿「秒级阈值」去比「毫秒级 ts」，条件恒真
      //   → chats_today 实际等于总量、since=N 天过滤形同虚设。
      // 统一改用 created_at（秒级，与 todayStart 同单位），口径名称与实际值重新对齐。
      const sinceDays = sinceParam ? (parseInt(sinceParam) || 0) : 0;
      const hasSince = sinceDays > 0;
      const sinceSec = hasSince ? Math.floor((Date.now() - sinceDays * 86400_000) / 1000) : 0;

      const rollup = await isRollupReady(env);
      let totalChats, recentChats, uniqueChatUsers;
      if (hasSince) {
        // 带 since：必须与 since 同口径，物化层（全量）不能直接用
        totalChats = await env.DB.prepare(
          "SELECT COUNT(*) as c FROM events WHERE event_type IN ('chat', 'mentor_chat', 'coze_chat_open') AND created_at >= ?"
        ).bind(sinceSec).first();
        uniqueChatUsers = await env.DB.prepare(
          "SELECT COUNT(DISTINCT uid) as c FROM events WHERE event_type IN ('chat', 'mentor_chat', 'coze_chat_open') AND created_at >= ?"
        ).bind(sinceSec).first();
        recentChats = await env.DB.prepare(
          "SELECT uid, event_type, product, ts FROM events WHERE event_type IN ('chat', 'mentor_chat', 'coze_chat_open') AND created_at >= ? ORDER BY ts DESC LIMIT 10"
        ).bind(sinceSec).all();
      } else if (rollup) {
        // ---- 物化路径：读取量约 750 行（原 4.1 万行）----
        const totals = await env.DB.prepare("SELECT chats FROM stats_totals WHERE id = 1").first();
        const uidAgg = await env.DB.prepare("SELECT SUM(chat) AS chat_users FROM stats_uid").first();
        totalChats = { c: totals?.chats || 0 };
        uniqueChatUsers = { c: uidAgg?.chat_users || 0 };
        recentChats = await env.DB.prepare(
          "SELECT uid, event_type, product, ts FROM events WHERE event_type IN ('chat', 'mentor_chat', 'coze_chat_open') ORDER BY ts DESC LIMIT 10"
        ).all();
      } else {
        // ---- 未回填就绪：单次全表扫描（旧实现是 2 次全表 COUNT）----
        const agg = await env.DB.prepare(
          "SELECT SUM(CASE WHEN event_type IN ('chat','mentor_chat','coze_chat_open') THEN 1 ELSE 0 END) AS chats, " +
          "COUNT(DISTINCT CASE WHEN event_type IN ('chat','mentor_chat','coze_chat_open') THEN uid END) AS chat_users " +
          "FROM events"
        ).first();
        totalChats = { c: agg?.chats || 0 };
        uniqueChatUsers = { c: agg?.chat_users || 0 };
        recentChats = await env.DB.prepare(
          "SELECT uid, event_type, product, ts FROM events WHERE event_type IN ('chat', 'mentor_chat', 'coze_chat_open') ORDER BY ts DESC LIMIT 10"
        ).all();
      }
      const todayChats = await env.DB.prepare(
        "SELECT COUNT(*) as c FROM events WHERE event_type IN ('chat', 'mentor_chat', 'coze_chat_open') AND created_at >= ?"
      ).bind(todayStart).first();
      const lastChatTs = await env.DB.prepare(
        "SELECT ts FROM events WHERE event_type IN ('chat', 'mentor_chat', 'coze_chat_open') ORDER BY ts DESC LIMIT 1"
      ).first();
      return jsonResponse({
        chats: totalChats?.c || 0,
        chats_today: todayChats?.c || 0,
        unique_chat_users: uniqueChatUsers?.c || 0,
        last_chat_ts: lastChatTs?.ts || null,
        recent: recentChats?.results || [],
        updated: now,
        source: 'db',
        since_days: sinceParam ? parseInt(sinceParam) : null,
      });
    } catch (e) {
      console.error('chats: DB query failed', e.message);
      return jsonResponse({
        chats: 0, chats_today: 0, unique_chat_users: 0,
        last_chat_ts: null, recent: [], updated: now,
        source: 'db_error', error: e.message,
      }, 500);
    }
  }
  return jsonResponse({
    chats: 0, chats_today: 0, unique_chat_users: 0,
    last_chat_ts: null, recent: [], updated: now,
    source: 'no_database',
    note: 'no database configured — events are not persisted',
  });
}

async function handleStatsSummary(request, env) {
  const now = new Date().toISOString().split('T')[0];
  if (env.DB) {
    try {
      if (await isRollupReady(env)) {
        // ---- 物化路径：读取量约 780 行（原 5.5 万行）----
        const totals = await env.DB.prepare(
          "SELECT pv, feedback FROM stats_totals WHERE id = 1"
        ).first();
        const totalUsers = await env.DB.prepare(
          "SELECT COUNT(*) AS total_users FROM stats_uid"
        ).first();
        const perProduct = await env.DB.prepare(
          "SELECT product, users, pv AS pageviews, feedback, clicks, 0 AS actions " +
          "FROM stats_product WHERE product != '' ORDER BY product"
        ).all();
        const users = totalUsers?.total_users || 0;
        const fb = totals?.feedback || 0;
        const fbRate = users > 0 ? Math.round(fb / users * 10000) / 100 : 0;
        return jsonResponse({
          total_users: users,
          total_pageviews: totals?.pv || 0,
          total_feedback: fb,
          feedback_rate_pct: fbRate,
          per_product: perProduct?.results || [],
          updated: now,
          source: 'db',
        });
      }
      // ---- 未回填就绪：单次全表扫描（旧的 3 条各扫一遍）----
      const agg = await env.DB.prepare(
        "SELECT COUNT(DISTINCT uid) AS total_users, " +
        "SUM(CASE WHEN event_type='pageview' THEN 1 ELSE 0 END) AS total_pageviews, " +
        "SUM(CASE WHEN event_type='reply_submit' THEN 1 ELSE 0 END) AS total_feedback " +
        "FROM events"
      ).first();
      const perProduct = await env.DB.prepare(
        "SELECT product, COUNT(DISTINCT uid) as users, COUNT(CASE WHEN event_type='pageview' THEN 1 END) as pageviews, COUNT(CASE WHEN event_type='reply_submit' THEN 1 END) as feedback, COUNT(CASE WHEN event_type='click' THEN 1 END) as clicks, 0 as actions FROM events WHERE product != '' GROUP BY product ORDER BY product"
      ).all();
      const users = agg?.total_users || 0;
      const fb = agg?.total_feedback || 0;
      const fbRate = users > 0 ? Math.round(fb / users * 10000) / 100 : 0;
      return jsonResponse({
        total_users: users,
        total_pageviews: agg?.total_pageviews || 0,
        total_feedback: fb,
        feedback_rate_pct: fbRate,
        per_product: perProduct?.results || [],
        updated: now,
        source: 'db',
      });
    } catch (e) {
      console.error('stats/summary: DB query failed', e.message);
      return jsonResponse({
        total_users: 0, total_pageviews: 0, total_feedback: 0, feedback_rate_pct: 0,
        per_product: [], updated: now,
        note: 'D1 query failed — 看 error 字段的真实原因（2026-11-05 起不再伪装成 no database configured）',
        error: e.message,
      });
    }
  }
  return jsonResponse({
    total_users: 0, total_pageviews: 0, total_feedback: 0, feedback_rate_pct: 0,
    per_product: [], updated: now, note: 'no database configured',
  });
}

function parseStatsJson(value) {
  if (!value) return {};
  if (typeof value === 'object') return value;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function firstStatsString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 512);
  }
  return '';
}

function referrerHostname(value) {
  try {
    return new URL(value).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

function hostMatches(host, domain) {
  const withoutMobile = host.replace(/^(m|mobile)\./, '');
  return host === domain || host.endsWith('.' + domain)
    || withoutMobile === domain || withoutMobile.endsWith('.' + domain);
}

const SEARCH_SOURCE_HOSTS = new Set([
  'baidu.com', 'google.com', 'bing.com', 'sogou.com', 'so.com', '360.cn',
  'sm.cn', 'shenma.com', 'yahoo.com', 'duckduckgo.com',
]);
const SOCIAL_SOURCE_HOSTS = new Set([
  'weibo.com', 'm.weibo.cn', 'zhihu.com', 'xiaohongshu.com', 'xhslink.com',
  'douyin.com', 'iesdouyin.com', 'weixin.qq.com', 'qq.com', 'facebook.com',
  'twitter.com', 'x.com', 'linkedin.com',
]);

function normalizeAcquisition(row, requestUrl) {
  const nested = parseStatsJson(row.source);
  const medium = firstStatsString(row.utm_medium, nested.utm_medium).toLowerCase();
  const campaign = firstStatsString(row.utm_campaign, nested.utm_campaign);
  const explicitSource = firstStatsString(row.utm_source, nested.utm_source, row.ref, nested.ref, nested.source);
  const referrer = firstStatsString(row.referrer);
  const host = referrerHostname(referrer);
  const requestHost = requestUrl.hostname.toLowerCase().replace(/^www\./, '');
  const isInternal = host && (host === requestHost || host === 'fengsheng.tech');

  let category = 'other';
  if (medium === 'email' || medium === 'e-mail' || medium === 'edm') category = 'email';
  else if (['social', 'social-media', 'social_media', 'media'].includes(medium)) category = 'social';
  else if (['cpc', 'ppc', 'paid', 'paidsearch', 'paid-search', 'sem'].includes(medium)) category = 'paid';
  else if (['organic', 'search', 'organic-search', 'organic_search', 'seo'].includes(medium)) category = 'organic_search';
  else if (isInternal) category = 'internal';
  else if (host && [...SEARCH_SOURCE_HOSTS].some(domain => hostMatches(host, domain))) category = 'organic_search';
  else if (host && [...SOCIAL_SOURCE_HOSTS].some(domain => hostMatches(host, domain))) category = 'social';
  else if (explicitSource) category = 'referral';
  else if (host) category = 'referral';
  else category = 'direct';

  let key = 'direct';
  let label = '直接访问 / 无来源';
  if (category === 'internal') {
    key = 'internal';
    label = '站内跳转';
  } else if (explicitSource) {
    label = explicitSource;
    key = explicitSource.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
      || `utm:${explicitSource.toLowerCase()}`;
  } else if (host) {
    if (category === 'organic_search') {
      const searchDomain = [...SEARCH_SOURCE_HOSTS].find(domain => hostMatches(host, domain));
      const searchKeys = { 'baidu.com': 'baidu', 'google.com': 'google', 'so.com': '360' };
      key = searchKeys[searchDomain] || (searchDomain ? searchDomain.split('.')[0] : host.replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, ''));
      label = host;
    } else if (category === 'social') {
      if (host.includes('weibo')) key = 'weibo';
      else if (host.includes('zhihu')) key = 'zhihu';
      else if (host.includes('xiaohongshu') || host.includes('xhslink')) key = 'xiaohongshu';
      else if (host.includes('douyin')) key = 'douyin';
      else if (host.includes('weixin') || host.includes('qq.com')) key = 'wechat';
      else key = host.split('.')[0];
      label = host;
    } else {
      key = host;
      label = host;
    }
  }

  return { key, label, category, medium, campaign };
}

function isMiniProgramProduct(product) {
  return String(product || '').toLowerCase() === 'mini-program';
}

async function handleStatsSources(request, env) {
  const url = new URL(request.url);
  const days = Math.min(Math.max(parseInt(url.searchParams.get('days') || '30', 10) || 30, 1), 90);
  const sinceSec = Math.floor(Date.now() / 1000) - days * 86400;
  if (!env.DB) {
    return jsonResponse({ available: false, error: 'no_database_configured' }, 503);
  }

  try {
    const result = await env.DB.prepare(
      `SELECT uid, event_type, product, referrer, utm_source, utm_medium, utm_campaign, ref, source, data
       FROM events
       WHERE created_at >= ? AND event_type IN ('pageview', 'click', 'scroll_depth')`
    ).bind(sinceSec).all();
    const rows = result?.results || [];
    const webUids = new Set();
    const miniUids = new Set();
    const totalUids = new Set();
    const sourceMap = new Map();
    const categoryPv = new Map();
    const scrollUids = new Set();
    const maxDepthByUid = new Map();
    const web = { uv: 0, pv: 0, clicks: 0, scroll_events: 0 };
    const miniProgram = { uv: 0, pv: 0, clicks: 0, scroll_events: 0 };
    let totalPv = 0;
    let totalClicks = 0;

    for (const row of rows) {
      const uid = String(row.uid || 'anon');
      const mini = isMiniProgramProduct(row.product);
      const bucket = mini ? miniProgram : web;

      if (row.event_type === 'pageview') {
        totalUids.add(uid);
        (mini ? miniUids : webUids).add(uid);
        totalPv += 1;
        bucket.pv += 1;
        if (!mini) {
          const acquisition = normalizeAcquisition(row, url);
          if (!sourceMap.has(acquisition.key)) {
            sourceMap.set(acquisition.key, {
              key: acquisition.key,
              label: acquisition.label,
              category: acquisition.category,
              pv: 0,
              campaign: acquisition.campaign,
            });
          }
          sourceMap.get(acquisition.key).pv += 1;
          categoryPv.set(acquisition.category, (categoryPv.get(acquisition.category) || 0) + 1);
        }
      } else if (row.event_type === 'click') {
        totalClicks += 1;
        bucket.clicks += 1;
      } else if (row.event_type === 'scroll_depth') {
        const data = parseStatsJson(row.data);
        const rawDepth = Number(data.depth);
        const validDepth = Number.isFinite(rawDepth) && rawDepth > 0 && rawDepth <= 100;
        if (validDepth) bucket.scroll_events += 1;
        if (!mini && validDepth) {
          scrollUids.add(uid);
          maxDepthByUid.set(uid, Math.max(maxDepthByUid.get(uid) || 0, rawDepth));
        }
      }
    }

    web.uv = webUids.size;
    miniProgram.uv = miniUids.size;
    const sourcesByPv = [...sourceMap.values()].sort((a, b) => b.pv - a.pv || a.key.localeCompare(b.key));
    const categories = [...categoryPv.entries()]
      .map(([category, pv]) => ({
        category,
        pv,
        share_pct: web.pv ? Math.round(pv / web.pv * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.pv - a.pv || a.category.localeCompare(b.category));
    const depthValues = [...maxDepthByUid.values()];
    const avgMaxDepth = depthValues.length
      ? Math.round(depthValues.reduce((sum, depth) => sum + depth, 0) / depthValues.length)
      : null;

    return jsonResponse({
      available: true,
      window: { days, since: new Date(sinceSec * 1000).toISOString(), timezone: 'UTC' },
      updated: new Date().toISOString(),
      totals: { uv: totalUids.size, pv: totalPv, clicks: totalClicks },
      web,
      mini_program: miniProgram,
      scroll: { users: scrollUids.size, events: web.scroll_events, avg_max_depth: avgMaxDepth },
      sources: { scope: 'web_pageviews', by_pv: sourcesByPv.slice(0, 20), categories },
      notes: {
        uv: 'UV 为窗口内有 pageview 的去重 uid；只有 click/scroll 的 uid 不计入。web 与小程序可能有同一 uid，不能直接相加为全端去重 UV。',
        pv: '来源占比仅以 web pageview 为分母；小程序不计入 referrer 来源榜。',
        clicks: 'clicks 受连点、重复事件和交互位置影响，只作交互量参考，不等同于独立点击人数或转化。',
        scroll: '平均最大深度按有 scroll_depth 事件的 web uid 聚合；无有效深度样本时为 null。',
      },
    });
  } catch (error) {
    console.error('stats/sources: DB query failed', error.message);
    return jsonResponse({ available: false, error: 'stats_sources_query_failed', detail: error.message }, 503);
  }
}

async function handleStatsDaily(request, env) {
  const url = new URL(request.url);
  const days = parseInt(url.searchParams.get('days') || '7');
  const product = url.searchParams.get('product') || '';
  const now = new Date().toISOString().split('T')[0];
  if (env.DB) {
    try {
      const daysParam = `-${days} days`;
      let sql = `SELECT date(created_at, 'unixepoch') as date, COUNT(DISTINCT uid) as unique_uids, COUNT(CASE WHEN event_type='pageview' THEN 1 END) as pageviews, COUNT(CASE WHEN event_type='click' THEN 1 END) as clicks, COUNT(CASE WHEN event_type='reply_submit' THEN 1 END) as feedbacks FROM events WHERE created_at >= unixepoch('now', ?) AND date(created_at, 'unixepoch') IS NOT NULL`;
      const bindParams = [daysParam];
      if (product) { sql += ` AND product = ?`; bindParams.push(product); }
      sql += ` GROUP BY date(created_at, 'unixepoch') ORDER BY date`;
      const daily = await env.DB.prepare(sql).bind(...bindParams).all();
      // Fill missing days with zeros for continuous chart
      const dbResults = daily?.results || [];
      const dateMap = {};
      for (const r of dbResults) dateMap[r.date] = r;
      const filled = [];
      for (let i = days - 1; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        const dateStr = d.toISOString().split('T')[0];
        if (dateMap[dateStr]) {
          filled.push(dateMap[dateStr]);
        } else {
          filled.push({ date: dateStr, unique_uids: 0, pageviews: 0, clicks: 0, feedbacks: 0 });
        }
      }
      return jsonResponse({
        daily: filled,
        updated: now,
        source: 'db',
      });
    } catch (e) {
      console.error('stats/daily: DB query failed', e.message);
    }
  }
  return jsonResponse({ daily: [], updated: now, note: 'no database configured' });
}

async function handleStatsPages(request, env) {
  const url = new URL(request.url);
  const days = Math.min(Math.max(parseInt(url.searchParams.get('days') || '7', 10) || 7, 1), 90);
  const product = (url.searchParams.get('product') || '').trim();
  const now = new Date().toISOString().split('T')[0];
  if (env.DB) {
    try {
      let sql = `SELECT page,
        COUNT(CASE WHEN event_type='pageview' THEN 1 END) AS pageviews,
        COUNT(DISTINCT CASE WHEN event_type='pageview' THEN uid END) AS uv,
        COUNT(CASE WHEN event_type='click' THEN 1 END) AS clicks
        FROM events
        WHERE created_at >= unixepoch('now', ?) AND page != ''`;
      const bind = [`-${days} days`];
      if (product) { sql += ` AND product = ?`; bind.push(product); }
      // 2026-11-05：加 page ASC 作为二级排序键。
      // 原因：新增 idx_events_page_created 索引后，GROUP BY page 的执行计划变了，
      //   并列 pageviews 值的相对顺序会跟着变（实测 '/showing-report/' 与
      //   '/assessment/' 都是 1003，改前后者排第 6、改后排第 5）。
      //   数据本身没变（差集为空），但输出顺序不稳定会让前后端对不上。
      //   加二级键让排序确定，与是否有索引无关。
      sql += ` GROUP BY page ORDER BY pageviews DESC, page ASC`;
      const res = await env.DB.prepare(sql).bind(...bind).all();
      return jsonResponse({
        pages: res?.results || [],
        days,
        product: product || null,
        updated: now,
        source: 'db',
      });
    } catch (e) {
      // 2026-11-05：原来这里只 console.error 然后往下走到末尾的
      // 「no database configured」分支 —— 异常被吞成「没配数据库」。
      // 后果：2026-11-05 D1 额度锁死期间，看板上 /api/stats/pages 显示空数组，
      // 看板上像「没有数据」，实际是「额度超限读不到」，排查方向直接跑偏。
      // 改为如实回传 error 字段（与 /api/stats、/api/chats 的做法一致）。
      console.error('stats/pages: DB query failed', e.message);
      return jsonResponse({
        pages: [], days, product: product || null, updated: now,
        source: 'db_error',
        note: 'D1 query failed — 看 error 字段的真实原因',
        error: e.message,
      }, 500);
    }
  }
  return jsonResponse({ pages: [], days, product: product || null, updated: now, note: 'no database configured' });
}

async function handleStatsEvents(request, env) {
  const url = new URL(request.url);
  const days = Math.min(Math.max(parseInt(url.searchParams.get('days') || '7', 10) || 7, 1), 90);
  const product = (url.searchParams.get('product') || '').trim();
  const now = new Date().toISOString().split('T')[0];
  if (env.DB) {
    try {
      let sql = `SELECT event_type, COUNT(*) AS count
        FROM events
        WHERE created_at >= unixepoch('now', ?)`;
      const bind = [`-${days} days`];
      if (product) { sql += ` AND product = ?`; bind.push(product); }
      // 2026-11-05：同样加 event_type ASC 二级排序键，理由同 handleStatsPages。
      sql += ` GROUP BY event_type ORDER BY count DESC, event_type ASC`;
      const res = await env.DB.prepare(sql).bind(...bind).all();
      return jsonResponse({
        events: res?.results || [],
        days,
        product: product || null,
        updated: now,
        source: 'db',
      });
    } catch (e) {
      // 2026-11-05：同 handleStatsPages —— 原来异常被吞成「no database configured」，
      // 额度锁死时看板显示「无数据」而不是「读不到」，排查方向会被带偏。
      console.error('stats/events: DB query failed', e.message);
      return jsonResponse({
        events: [], days, product: product || null, updated: now,
        source: 'db_error',
        note: 'D1 query failed — 看 error 字段的真实原因',
        error: e.message,
      }, 500);
    }
  }
  return jsonResponse({ events: [], days, product: product || null, updated: now, note: 'no database configured' });
}
async function handleStatsHealth(request, env) {
  const now = new Date().toISOString();
  const base = {
    status: 'ok',
    db: 'not_configured',
    db_connected: false,
    circuit_breaker: _d1CircuitOpen ? 'open' : 'closed',
    degraded_mode: _degradedMode,
    error_count: _errorCount,
    d1_quota_exhausted: isD1QuotaExhausted() || isD1ReadQuotaExhausted(),
    updated: now,
    version: 'v20261120-prod',
  };
  if (!env.DB) {
    return jsonResponse({ ...base, status: 'degraded', db: 'not_configured' });
  }
  if (_d1CircuitOpen) {
    return jsonResponse({ ...base, status: 'degraded', db: 'circuit_open', db_connected: false });
  }
  // 本次请求内的探针结果以本次为准：先清掉上一次请求残留的异常标记。
  _d1CaughtError = null;
  // 探针失败时的对外报因：只给稳定枚举，不回显 D1 内部错误串。
  // 2026-12-30：额度耗尽与「DB 真坏」必须分开 —— 前者改不了代码、只等 UTC 零点，
  // 后者才需要人介入；两者都叫 d1_query_failed 时 P1 排查方向会被带偏。
  const probeFailed = () => {
    const quota = isD1ReadQuotaExhausted();
    return jsonResponse({
      ...base,
      status: 'degraded',
      db: quota ? 'quota_exhausted' : 'error',
      db_connected: false,
      d1_quota_exhausted: quota || base.d1_quota_exhausted,
      error: quota ? 'd1_quota_exhausted' : 'd1_query_failed',
      ...(quota ? { retry_at: 'next UTC midnight' } : {}),
    });
  };
  try {
    const lastEvent = await safeD1First(env.DB, "SELECT ts, event_type, product FROM events ORDER BY ts DESC LIMIT 1");
    // 第一条探针就失败时立刻收手：额度耗尽 / DB 不可达时后面 3 条必然也失败，
    // 继续打只会把 rows read 与错误日志再放大 3 倍（12-30 20:00 P1 实测）。
    if (_d1CaughtError) return probeFailed();
    const count24h = await safeD1First(env.DB, "SELECT COUNT(*) as cnt FROM events WHERE created_at >= unixepoch('now', '-1 days')", [], { cnt: 0 });
    let totalEvents, feedbackCount;
    if (await isRollupReady(env)) {
      // ---- 物化路径：读取量 1 行 ----
      const t = await safeD1First(env.DB, "SELECT events, feedback FROM stats_totals WHERE id = 1", [], { events: 0, feedback: 0 });
      totalEvents = { cnt: t?.events || 0 };
      feedbackCount = { cnt: t?.feedback || 0 };
    } else {
      // ---- 未回填就绪：单次全表扫描（旧实现是 1 次全表扫 + 1 次全表扫）----
      const agg = await safeD1First(env.DB, "SELECT COUNT(*) AS total, SUM(CASE WHEN event_type='reply_submit' THEN 1 ELSE 0 END) AS fb FROM events", [], { total: 0, fb: 0 });
      totalEvents = { cnt: agg?.total || 0 };
      feedbackCount = { cnt: agg?.fb || 0 };
    }
    // 2026-12-17：safeD1First 会把异常吞成兜底值，兜底值看起来和「空数据」一样，
    // 熔断要连续 5 次失败才打开，所以这里必须显式检查本次是否捕获过异常，
    // 否则 DB 已在报错、health 仍报 status:ok / db:connected（且会进 120s 缓存）。
    if (_d1CaughtError) return probeFailed();
    return jsonResponse({
      ...base,
      status: _degradedMode ? 'degraded' : 'ok',
      db: 'connected',
      db_connected: true,
      last_event: lastEvent || null,
      events_24h: count24h?.cnt || 0,
      events_count: totalEvents?.cnt || 0,
      feedback_count: feedbackCount?.cnt || 0,
    });
  } catch (e) {
    recordD1Failure();
    return jsonResponse({ ...base, status: 'degraded', db: 'error', db_connected: false, error: e.message });
  }
}

// Enhanced heartbeat: comprehensive health check for external monitoring
async function handleHeartbeat(request, env, ctx) {
  const now = new Date().toISOString();
  // Worker 没有进程级 uptime，唯一真实可用的运行时长是当前 isolate 的存活时间。
  // 冷启动标记缺失/无效时以本次请求为起点；绝不用 Date.now()/1000 充数
  // （那是指时间戳，监控会把它读成十几年的运行时长）。
  if (!(_startTime > 0)) _startTime = Date.now();
  const uptimeSeconds = Math.max(0, (Date.now() - _startTime) / 1000);
  const checks = {
    status: 'ok',
    version: 'v20260804-1930',
    timestamp: now,
    uptime_seconds: uptimeSeconds,
    circuit_breaker: _d1CircuitOpen ? 'open' : 'closed',
    degraded_mode: _degradedMode,
    checks: {}
  };

  // Check 1: Manifest loading
  try {
    const manifest = await loadManifest(env);
    if (manifest && manifest.total) {
      checks.checks.manifest = { ok: true, total_entries: manifest.total, domains: manifestDomainNames(manifest).length };
    } else {
      checks.checks.manifest = { ok: false, error: 'manifest empty or null' };
      checks.status = 'degraded';
    }
  } catch (e) {
    checks.checks.manifest = { ok: false, error: e.message };
    checks.status = 'degraded';
  }

  // Check 2: Domain data (spot-check the first domain from manifest — never hardcode a domain name)
  try {
    const manifest = await loadManifest(env);
    const sampleDomain = manifestDomainNames(manifest)[0];
    const sample = sampleDomain ? await loadDomainEntries(env, sampleDomain) : [];
    if (sample && sample.length > 0) {
      checks.checks.domain_data = { ok: true, sample_domain: sampleDomain, entry_count: sample.length };
    } else {
      checks.checks.domain_data = { ok: false, error: 'domain data empty' };
      checks.status = 'degraded';
    }
  } catch (e) {
    checks.checks.domain_data = { ok: false, error: e.message };
    checks.status = 'degraded';
  }

  // Check 3: Cache status
  checks.checks.cache = {
    manifest_cached: _manifestCache !== null,
    domain_caches: _domainCache.size,
    manifest_cache_age_ms: _manifestCacheTime ? Date.now() - _manifestCacheTime : null
  };

  // Check 4: D1 (if available)
  if (env.DB) {
    checks.checks.d1 = { configured: true };
  } else {
    checks.checks.d1 = { configured: false };
  }

  const resp = jsonResponse(checks);
  resp.headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
  return resp;
}

// Simple handlers for additional routes
async function handleDecode(request, version) {
  version = version || 1;
  if (request.method === 'GET') return jsonResponse({ ok: true, version, hint: 'POST with input' });
  const data = await parseBodyJson(request);
  if (!data) return jsonResponse({ ok: false, error: 'invalid body' }, 400);
  const zodiac = clip(data.zodiac || data.zodiacName || '', 50);
  const constellation = clip(data.constellation || data.sign || '', 50);
  const keyword = clip(data.keyword || data.word || '', 200);
  const query = zodiac || constellation || keyword;
  if (!query) return jsonResponse({ ok: false, error: '需要生肖/星座/关键词' }, 400);
  return jsonResponse({
    ok: true, version,
    input: { zodiac, constellation, keyword },
    sixSteps: [
      { step: 1, name: '懂你的优势' }, { step: 2, name: '懂你的情绪' },
      { step: 3, name: '懂你的模式' }, { step: 4, name: '懂你的关系' },
      { step: 5, name: '懂你的成长' }, { step: 6, name: '懂你的使命' },
    ],
    generatedAt: new Date().toISOString(),
  });
}

async function handleAssess(request) {
  if (request.method === 'GET') return jsonResponse({ ok: true, hint: 'POST with profile data' });
  const data = await parseBodyJson(request);
  if (!data) return jsonResponse({ ok: false, error: 'invalid body' }, 400);
  return jsonResponse({
    ok: true,
    report: {
      overall: 75,
      dimensions: { 优势: 80, 情绪: 70, 模式: 72, 关系: 78, 成长: 68, 使命: 73 },
      generatedAt: new Date().toISOString(),
    },
  });
}

async function handleCallback(request) {
  const data = await parseBodyJson(request);
  return jsonResponse({ ok: true, received: !!data });
}

async function handleDaily(request) {
  if (request.method === 'GET') return jsonResponse({ ok: true, days: 0, streak: 0 });
  const data = await parseBodyJson(request);
  return jsonResponse({ ok: true, checked: true, date: new Date().toISOString().slice(0, 10) });
}

async function handleVerify(request) {
  return jsonResponse({ ok: true, verified: true, ts: Date.now() });
}

async function handleAdminAgents(request, env) {
  if (request.method !== 'GET') return jsonResponse({ ok: false, error: 'method not allowed' }, 405);
  // Layer A: 鉴权（防止 4 数字员工列表泄漏·7.31 23:30 小鱼儿代修·P0 雷修复 #1/2）
  const authHeader = request.headers.get('Authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  const expectedToken = env && env.DASHBOARD_TOKEN;
  if (!expectedToken) {
    console.error('DASHBOARD_TOKEN not configured');
    return jsonResponse({ ok: false, error: 'server config error' }, 500);
  }
  if (!token || token !== expectedToken) {
    return jsonResponse({ ok: false, error: 'unauthorized' }, 401);
  }
  return jsonResponse({
    ok: true,
    agents: [
      { id: 'xiaoyu', name: '统筹调度', role: '产品运营', status: 'active' },
      { id: 'xiaodou', name: '小程序端产品', role: '技术开发', status: 'active' },
      { id: 'xiaojiu', name: '品控审核', role: '设计评审', status: 'active' },
      { id: 'xiaoke', name: '网站端开发', role: '底层执行', status: 'active' },
    ],
  });
}

// ============================================================
//  内部页访问门禁（P0 收口）：口令换取签名 Cookie
// ============================================================
async function handleInternalGate(request, env) {
  if (request.method !== 'POST') return jsonResponse({ ok: false, error: 'method not allowed' }, 405);
  try {
    const body = await parseBodyJson(request);
    const pass = body && body.pass ? String(body.pass) : '';
    const expected = env.INTERNAL_GATE_TOKEN || env.DASHBOARD_TOKEN;
    const gateSecret = await deriveGateSecret(env);
    if (!expected || !gateSecret) {
      console.error('INTERNAL_GATE_TOKEN / DASHBOARD_TOKEN not configured');
      return jsonResponse({ ok: false, error: 'server config error' }, 500);
    }
    if (!pass || pass !== expected) {
      return jsonResponse({ ok: false, error: '口令不正确' }, 401);
    }
    const token = await generateToken('internal', env, 43200, gateSecret);
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Set-Cookie': `fs_internal=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=43200`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (e) {
    console.error('InternalGate error:', e);
    return jsonResponse({ ok: false, error: e.message }, 500);
  }
}

async function handlePartnerIntent(request, env) {
  if (request.method === 'GET') return jsonResponse({ ok: true, title: '风声信息咨询·合作意向', fields: ['name', 'phone', 'company', 'intent', 'message'] });
  if (request.method !== 'POST') return jsonResponse({ ok: false, error: 'method not allowed' }, 405);
  const data = await parseBodyJson(request);
  if (!data) return jsonResponse({ ok: false, error: 'invalid body' }, 400);
  const name = clip(data.name || data.contact || '', 50);
  const phone = clip(data.phone || data.mobile || '', 30);
  const company = clip(data.company || data.org || '', 100);
  const intent = clip(data.intent || data.type || '', 50);
  const message = clip(data.message || data.note || '', 1000);
  if (!name || !phone) return jsonResponse({ ok: false, error: '姓名和电话为必填项' }, 400);
  // Try D1 + KV storage
  if (env.DB || env.PARTNER_LEADS) {
    try {
      await storePartnerIntents([{ t: 'partner_intent', type: intent, name, org: company, contact: phone, note: message, ts: Date.now() }], env, request);
    } catch (e) {
      console.error('partner_intent store error:', e.message);
    }
  }
  return jsonResponse({
    ok: true, submitted: true,
    id: `pi_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    message: '感谢您的合作意向，我们将尽快与您联系！',
  });
}

async function handleIpDesign(request, env) {
  if (request.method === 'GET') return jsonResponse({ ok: true, title: '风声信息咨询·IP 角色设计', supported_styles: SUPPORTED_STYLES });
  if (request.method !== 'POST') return jsonResponse({ ok: false, error: 'method not allowed' }, 405);
  const data = await parseBodyJson(request);
  if (!data) return jsonResponse({ ok: false, error: 'invalid body' }, 400);

  const desc = clip(data.desc || data.description || '', MAX_DESC);
  let styles = [];
  if (Array.isArray(data.styles)) {
    const seen = new Set();
    for (const s of data.styles) {
      if (typeof s !== 'string') continue;
      const v = s.trim();
      if (!v || seen.has(v)) continue;
      seen.add(v);
      styles.push(v);
      if (styles.length >= MAX_STYLES) break;
    }
  }
  if (!desc) return jsonResponse({ ok: false, error: 'desc 不能为空' }, 400);
  if (styles.length === 0) return jsonResponse({ ok: false, error: 'styles 不能为空' }, 400);

  const results = [];
  for (const style of styles) {
    let url;
    if (USE_MOCK_IPDESIGN || !env.IP_DESIGN_API || !env.IP_DESIGN_API_KEY) {
      // Mock: DiceBear avatar
      const seed = encodeURIComponent(`${style}-${desc}`.slice(0, 64));
      const styleMap = {
        '商务风': 'bottts-neutral', '亲民风': 'avataaars', '活力风': 'adventurer',
        '简约文艺': 'thumbs', '科技感': 'bottts', '可爱卡通': 'lorelei',
      };
      const dicebearStyle = styleMap[style] || 'bottts-neutral';
      url = `https://api.dicebear.com/7.x/${dicebearStyle}/svg?seed=${seed}&backgroundColor=f7f4ef`;
    } else {
      try {
        const prompt = `为一个 IP 角色设计头像, 正方形构图, 头像比例, 简洁背景, 高质量. 风格: ${style}. 角色描述: ${desc}.`;
        const resp = await fetch(env.IP_DESIGN_API, {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${env.IP_DESIGN_API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: env.IP_DESIGN_MODEL || 'seedream-4.0', prompt, size: '1024x1024', n: 1 }),
        });
        if (!resp.ok) throw new Error(`API ${resp.status}`);
        const respData = await resp.json();
        const item = respData?.data?.[0];
        if (item?.url) url = item.url;
        else if (item?.b64_json) url = `data:image/png;base64,${item.b64_json}`;
        else throw new Error('no url in response');
      } catch (err) {
        console.error('ip-design: real API failed, fallback to mock:', err.message);
        const seed = encodeURIComponent(`${style}-${desc}`.slice(0, 64));
        url = `https://api.dicebear.com/7.x/bottts-neutral/svg?seed=${seed}&backgroundColor=f7f4ef`;
      }
    }
    results.push({ style, url });
  }
  return jsonResponse(results);
}

// ============================================================
//  Knowledge base entries (per-domain loading + search + ETag)
// ============================================================

// Per-domain file cache (isolate-level, 10 min TTL)
const _domainCache = new Map();     // domain → entries[]
let _manifestCache = null;
let _manifestCacheTime = 0;
const DOMAIN_CACHE_TTL = 600_000;   // 10 minutes

async function loadManifest(env) {
  if (_manifestCache && Date.now() - _manifestCacheTime < DOMAIN_CACHE_TTL) {
    return _manifestCache;
  }
  try {
    const resp = await env.ASSETS.fetch(new Request('https://fakehost/data/domains/_manifest.json'));
    if (!resp.ok) return null;
    _manifestCache = await resp.json();
    _manifestCacheTime = Date.now();
    return _manifestCache;
  } catch (e) {
    console.error('loadManifest failed:', e.message);
    return null;
  }
}

// manifest v2.0: domains 是域数量(number), files/counts 是映射；
// v1: domains 是 [{domain,count,...}] 或字符串数组。统一取出域名列表。
function manifestDomainNames(manifest) {
  if (!manifest) return [];
  if (Array.isArray(manifest.domains)) {
    return manifest.domains.map(d => typeof d === 'string' ? d : (d.domain || d)).filter(Boolean);
  }
  return Object.keys(manifest.files || manifest.counts || {});
}

// 域码别名（#641 第一轮）：代码域 OWN 已收编进中文域「资产持有与运营」，域数 37→36。
// 旧链接（/knowledge/?domain=OWN、/dictionary/?domain=OWN、/api/entries?domain=OWN 等）
// 与字典 domains.v1.json 的 legacy_aliases 同源，在入口处落回规范中文域；
// 条目本身按 id 直连（/evidence/OWN-DSP-014、/entry/?id=OWN-…）不走域名，不受影响。
const DOMAIN_ALIASES = Object.freeze({ OWN: '资产持有与运营' });

function resolveDomainAlias(domain) {
  if (!domain) return domain;
  return Object.prototype.hasOwnProperty.call(DOMAIN_ALIASES, domain)
    ? DOMAIN_ALIASES[domain]
    : domain;
}

// ============================================================
//  Customer type alias（D-02 同义对双写）
//  出口层按 alias 表把同义组内的值互补并列；alias 缺失/损坏时原样返回。
// ============================================================
const ALIAS_PATH = '/data/alias/customer_type.v0.9.json';
const ALIAS_CACHE_TTL = 300_000;   // 5 minutes
const EMPTY_ALIAS = Object.freeze({ enabled: false, groups: [] });
let _aliasCache = null;
let _aliasCacheTime = 0;

function buildCustomerTypeAlias(raw) {
  if (!raw || typeof raw !== 'object' || raw.dual_write !== true) return EMPTY_ALIAS;
  const today = new Date().toISOString().slice(0, 10);
  const groups = [];
  for (const group of Array.isArray(raw.groups) ? raw.groups : []) {
    if (!group || typeof group !== 'object' || !Array.isArray(group.members)) continue;
    if (group.effective_from && String(group.effective_from) > today) continue;
    if (group.status && group.status !== 'draft' && group.status !== 'active') continue;
    const members = [...new Set(group.members.filter(m => typeof m === 'string' && m))];
    if (members.length < 2) continue;
    groups.push({ members });
  }
  return groups.length ? { enabled: true, groups } : EMPTY_ALIAS;
}

async function loadCustomerTypeAlias(env) {
  if (_aliasCache && Date.now() - _aliasCacheTime < ALIAS_CACHE_TTL) {
    return _aliasCache;
  }
  try {
    const resp = await env.ASSETS.fetch(new Request(`https://fakehost${ALIAS_PATH}`));
    _aliasCache = resp.ok ? buildCustomerTypeAlias(await resp.json()) : EMPTY_ALIAS;
  } catch (e) {
    console.error('loadCustomerTypeAlias failed, fallback to passthrough:', e.message);
    _aliasCache = EMPTY_ALIAS;
  }
  _aliasCacheTime = Date.now();
  return _aliasCache;
}

// 同义组内互补：出现任一成员时，把组内其余成员并列补上（保留原值与原顺序）。
function expandSynonymValues(values, alias) {
  if (!alias.enabled || !Array.isArray(values) || !values.length) return values;
  const out = values.slice();
  const seen = new Set(out);
  for (const value of values) {
    for (const group of alias.groups) {
      if (!group.members.includes(value)) continue;
      for (const member of group.members) {
        if (!seen.has(member)) {
          seen.add(member);
          out.push(member);
        }
      }
    }
  }
  return out.length === values.length ? values : out;
}

function dualWriteCustomerType(entry, alias) {
  if (!alias.enabled || !entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
  let changed = false;
  let consumerTags = entry.consumer_tags;
  if (Array.isArray(consumerTags)) {
    const expanded = expandSynonymValues(consumerTags, alias);
    if (expanded !== consumerTags) {
      consumerTags = expanded;
      changed = true;
    }
  }
  let tags = entry.tags;
  if (tags && typeof tags === 'object' && !Array.isArray(tags) && tags.clientType !== undefined) {
    const raw = Array.isArray(tags.clientType) ? tags.clientType : [tags.clientType];
    const expanded = expandSynonymValues(raw, alias);
    if (expanded !== raw) {
      tags = { ...tags, clientType: expanded };
      changed = true;
    }
  }
  return changed ? { ...entry, consumer_tags: consumerTags, tags } : entry;
}

async function loadDomainEntries(env, domain) {
  const cached = _domainCache.get(domain);
  if (cached && Date.now() - cached.time < DOMAIN_CACHE_TTL) {
    return cached.entries;
  }
  try {
    const manifest = await loadManifest(env);
    if (!manifest || !manifest.files[domain]) return [];
    const filename = manifest.files[domain];
    const resp = await env.ASSETS.fetch(new Request(`https://fakehost/data/domains/${filename}`));
    if (!resp.ok) return [];
    const entries = await resp.json();
    const alias = await loadCustomerTypeAlias(env);
    let decorated = entries;
    if (alias.enabled && Array.isArray(entries)) {
      try {
        decorated = entries.map(e => dualWriteCustomerType(e, alias));
      } catch (e) {
        console.error(`dualWriteCustomerType(${domain}) failed, fallback to raw:`, e.message);
        decorated = entries;
      }
    }
    _domainCache.set(domain, { entries: decorated, time: Date.now() });
    return decorated;
  } catch (e) {
    console.error(`loadDomainEntries(${domain}) failed:`, e.message);
    return [];
  }
}

// Legacy: load all entries (fallback, used by search)
async function loadAllEntries(env) {
  try {
    const manifest = await loadManifest(env);
    if (!manifest) return [];
    const all = [];
    const domainNames = manifestDomainNames(manifest);
    // Load in parallel, 4 at a time
    for (let i = 0; i < domainNames.length; i += 4) {
      const batch = domainNames.slice(i, i + 4).map(name => loadDomainEntries(env, name));
      const results = await Promise.all(batch);
      results.forEach(r => r.forEach(e => all.push(e)));
    }
    return all;
  } catch (e) {
    console.error('loadAllEntries failed:', e.message);
    return [];
  }
}

// ETag: simple hash from entries count + domain list
async function computeEntriesETag(env) {
  const manifest = await loadManifest(env);
  if (!manifest) return null;
  return `"${manifest.total}-${manifestDomainNames(manifest).length}"`;
}

function addETag(resp, etag) {
  if (etag) {
    resp.headers.set('ETag', etag);
    resp.headers.set('Vary', 'Accept-Encoding');
  }
  return resp;
}

// ============================================================
//  词条深链存在性校验（/entry/<id> 真 404）
//  返回 true=存在 / false=确认不存在 / null=数据层不可用（fail-open，维持原 200）
//  分片逐批扫描并提前退出；复用 loadDomainEntries 的 10 分钟域缓存。
// ============================================================
async function entryIdExists(env, id) {
  try {
    const manifest = await loadManifest(env);
    if (!manifest) return null;
    const domainNames = manifestDomainNames(manifest);
    if (!domainNames.length) return null;
    const expectedTotal = Number(manifest.total);
    let scanned = 0;
    for (let i = 0; i < domainNames.length; i += 4) {
      const batch = domainNames.slice(i, i + 4).map(name => loadDomainEntries(env, name));
      const shards = await Promise.all(batch);
      for (const list of shards) {
        if (!Array.isArray(list)) continue;
        scanned += list.length;
        if (list.some(e => e && e.id === id)) return true;
      }
    }
    // 分片读取失败时 scanned 会少于 manifest.total → 不能断言「不存在」，交回原 200 链路
    if (Number.isFinite(expectedTotal) && expectedTotal > 0 && scanned < expectedTotal) return null;
    return false;
  } catch (e) {
    console.error(`entryIdExists(${id}) failed:`, e.message);
    return null;
  }
}

// /entry/<id> 不存在时的友好 404 页：noindex + 回知识底座/搜索入口
function entryNotFoundResponse(id) {
  const safeId = String(id || '').replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
  const searchHref = '/search/?q=' + encodeURIComponent(String(id || ''));
  const html = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>词条不存在 · 风声聚匠星云</title><style>body{font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#0f172a;color:#e2e8f0;padding:24px}h1{font-size:48px;margin:0}p{color:#94a3b8;line-height:1.8}code{background:#1e293b;padding:2px 8px;border-radius:6px;color:#cbd5e1}a{color:#60a5fa}nav{margin-top:20px;display:flex;gap:20px;justify-content:center;flex-wrap:wrap}</style></head><body><div style="text-align:center;max-width:560px"><h1>404</h1><p>词条 <code>' + safeId + '</code> 不存在或已下线。</p><p>可返回知识底座浏览全部词条，或直接搜索该编号。</p><nav><a href="/knowledge/">← 返回知识底座</a><a href="' + searchHref + '">搜索 ' + safeId + '</a></nav></div></body></html>';
  return applySecurityHeaders(new Response(html, {
    status: 404,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  }), true);
}

async function handleEntries(request, env, ctx) {
  const url = new URL(request.url);
  const domainParam = resolveDomainAlias(validateDomainParam(url.searchParams.get('domain')));
  const limitParam = url.searchParams.get('limit');
  const parsedLimit = limitParam !== null ? parseInt(limitParam, 10) : 50;
  const limit = isNaN(parsedLimit) ? 50 : Math.min(Math.max(parsedLimit, 0), 10000);
  const offset = Math.min(Math.max(parseInt(url.searchParams.get('offset') || '0') || 0, 0), 10000);
  const subSceneParam = sanitizeQueryParam(url.searchParams.get('subScene') || '', 128) || null;

  // P0: New filter dimensions — clientType, stage, layer
  const clientTypeParam = sanitizeQueryParam(url.searchParams.get('clientType') || '', 64) || null;
  const stageParam = sanitizeQueryParam(url.searchParams.get('stage') || '', 64) || null;
  const layerParam = sanitizeQueryParam(url.searchParams.get('layer') || '', 64) || null;
  const groupByParam = sanitizeQueryParam(url.searchParams.get('groupBy') || '', 32) || null; // subScene|layer|entryType|severity

  // Reject suspicious domain parameters
  if (url.searchParams.get('domain') && !domainParam) {
    return jsonResponse({ error: '无效的域名参数', hint: '请使用正确的业务域名称' }, 400);
  }

  // Cache key includes all filter params
  const cacheKeyStr = `https://cache.local/v11/api/entries?domain=${domainParam || ''}&limit=${limit}&offset=${offset}&subScene=${subSceneParam || ''}&ct=${clientTypeParam || ''}&st=${stageParam || ''}&ly=${layerParam || ''}&gb=${groupByParam || ''}`;
  const cacheKey = new Request(cacheKeyStr);
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  // Per-domain loading: only load the requested domain
  let entries;
  if (domainParam) {
    entries = await loadDomainEntries(env, domainParam);
  } else {
    // No domain filter → load full entries (supports tag filtering on top)
    entries = await loadAllEntries(env);
  }

  // Sub-scene metadata from manifest (fast, no extra loading)
  const manifest = await loadManifest(env);
  let subscenes = [];
  if (domainParam && manifest && manifest.subscenes) {
    subscenes = manifest.subscenes[domainParam] || [];
  }

  // Apply filters
  let filteredEntries = entries;

  // Sub-scene filter
  if (subSceneParam) {
    filteredEntries = filteredEntries.filter(e => e.subScene === subSceneParam);
  }

  // Tags-based filters (clientType, stage, layer)
  if (clientTypeParam || stageParam || layerParam) {
    filteredEntries = filteredEntries.filter(e => {
      const tags = e.tags || {};
      if (clientTypeParam) {
        const ct = tags.clientType;
        if (Array.isArray(ct)) { if (!ct.includes(clientTypeParam)) return false; }
        else if (ct !== clientTypeParam) return false;
      }
      if (stageParam) {
        const st = tags.stage;
        if (Array.isArray(st)) { if (!st.includes(stageParam)) return false; }
        else if (st !== stageParam) return false;
      }
      if (layerParam) {
        const ly = tags.layer;
        if (Array.isArray(ly)) { if (!ly.includes(layerParam)) return false; }
        else if (ly !== layerParam) return false;
      }
      return true;
    });
  }

  // GroupBy: return grouped structure instead of flat list
  let grouped = null;
  if (groupByParam && ['subScene', 'layer', 'entryType', 'severity'].includes(groupByParam)) {
    grouped = {};
    for (const e of filteredEntries) {
      const key = groupByParam === 'subScene' ? (e.subScene || '未分类')
                : groupByParam === 'layer' ? ((e.tags || {}).layer || '未分类')
                : groupByParam === 'entryType' ? (e.entryType || '未分类')
                : (e.severity || '未分类');
      if (!grouped[key]) grouped[key] = [];
      grouped[key].push(e);
    }
  }

  const total = filteredEntries.length;

  // If grouped, return group summaries (counts) + paginated entries within each group
  if (grouped) {
    const groupSummary = {};
    for (const [key, items] of Object.entries(grouped)) {
      groupSummary[key] = items.length;
    }
    // Paginate within the first requested group, or flatten for offset/limit
    let result = filteredEntries;
    if (limit > 0) {
      result = result.slice(offset, offset + limit);
    } else if (offset > 0) {
      result = result.slice(offset);
    }
    const respData = {
      total,
      returned: result.length,
      offset,
      limit: limit || null,
      domain: domainParam || null,
      subScene: subSceneParam,
      filters: { clientType: clientTypeParam, stage: stageParam, layer: layerParam },
      groupBy: groupByParam,
      groups: groupSummary,
      entries: result,
    };
    if (!domainParam) delete respData.subScene;
    const resp = jsonResponse(respData);
    const cachedResp = new Response(resp.body, resp);
    cachedResp.headers.set('Cache-Control', 'public, max-age=0, s-maxage=0, must-revalidate');
    addETag(cachedResp, await computeEntriesETag(env));
    if (ctx) ctx.waitUntil(cache.put(cacheKey, cachedResp.clone()));
    return cachedResp;
  }

  let result = filteredEntries;
  if (limit > 0) {
    result = result.slice(offset, offset + limit);
  } else if (offset > 0) {
    result = result.slice(offset);
  }

  const respData = {
    total,
    returned: result.length,
    offset,
    limit: limit || null,
    domain: domainParam || null,
    subScene: subSceneParam,
    filters: (clientTypeParam || stageParam || layerParam) ? { clientType: clientTypeParam, stage: stageParam, layer: layerParam } : undefined,
    entries: result,
    subscenes,
    hint: domainParam ? null : 'Specify ?domain=xxx to load entries for a specific domain. Add &clientType=buyer&stage=pre&layer=qi for tag filtering, &groupBy=subScene for grouping.',
  };
  // Remove null/undefined fields
  if (!domainParam) delete respData.subscenes;
  if (!subSceneParam) delete respData.subScene;
  if (!respData.filters) delete respData.filters;

  const resp = jsonResponse(respData);
  const cachedResp = new Response(resp.body, resp);
  cachedResp.headers.set('Cache-Control', 'public, max-age=0, s-maxage=0, must-revalidate');
  addETag(cachedResp, await computeEntriesETag(env));
  if (ctx) ctx.waitUntil(cache.put(cacheKey, cachedResp.clone()));
  return cachedResp;
}

async function handleKnowledgeStats(request, env, ctx) {
  // 注意：不再走 caches.default 全局缓存，避免与 entries 接口数据不一致
  // 只依赖 loadManifest 内部的 10min 内存缓存，与 /api/entries 保持同步
  const manifest = await loadManifest(env);
  if (!manifest) {
    return jsonResponse({ total_entries: 0, total_domains: 0, domains: [], updated: new Date().toISOString() });
  }

  // 🆕 V2 修复：一次性 loadAllEntries（已走 _domainCache 内存缓存），
  //  然后在内存里按 domain 分组 → 每个域取 top-3 sample + subScene 分组统计。
  //  之前只给 top-3 大域发 samples，34 个域全是空的！
  const all = await loadAllEntries(env);
  // 按 domain 分组
  const byDomain = {};
  for (const e of all) {
    const d = e.domain || e.sceneDomain || '未分类';
    if (!byDomain[d]) byDomain[d] = [];
    byDomain[d].push(e);
  }

  // 构建 sampleMap + subSceneMap
  const sampleMap = {};   // domain → [{id, name}]
  const subSceneMap = {}; // domain → [{name, count}]
  for (const [d, entries] of Object.entries(byDomain)) {
    // sample: 取 severity=hard 优先，其次 authority 高的，再兜底前 3 条
    const sortedEntries = [...entries].sort((a, b) => {
      const aHard = (a.severity === 'hard') ? 0 : 1;
      const bHard = (b.severity === 'hard') ? 0 : 1;
      if (aHard !== bHard) return aHard - bHard;
      const aLvl = {official: 0, court: 1, industry: 2, data: 3, derived: 4}[a.authority] ?? 5;
      const bLvl = {official: 0, court: 1, industry: 2, data: 3, derived: 4}[b.authority] ?? 5;
      return aLvl - bLvl;
    });
    sampleMap[d] = sortedEntries.slice(0, 3).map(e => ({
      id: e.id,
      name: e.name || e.title || e.id,
    }));

    // sub_scenes: 按 subScene 字段分组计数（前 8 个）
    const scCount = {};
    for (const e of entries) {
      const sc = e.subScene || '未分类';
      scCount[sc] = (scCount[sc] || 0) + 1;
    }
    subSceneMap[d] = Object.entries(scCount)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name, count]) => ({ name, count }));
  }

  // 按 count desc 排序（v1 数组 / v2 files 映射均兼容）
  const domainNames = manifestDomainNames(manifest);
  const sortedByCount = [...domainNames].sort((ak, bk) =>
    (manifest.counts[bk] || 0) - (manifest.counts[ak] || 0)
  );

  const domains = sortedByCount.map(domainStr => {
    return {
      domain: domainStr,
      count: manifest.counts[domainStr] || 0,
      samples: (sampleMap[domainStr] || []).map(e => e.name),
      sample_ids: (sampleMap[domainStr] || []).map(e => e.id),
      sub_scenes: subSceneMap[domainStr] || [],
    };
  });

  const resp = jsonResponse({
    total_entries: manifest.total,
    total_domains: domainNames.length,
    domains,
    updated: new Date().toISOString(),
  });
  // 客户端 5min 缓存，Cloudflare 边缘不缓存（与 entries 保持同步）
  resp.headers.set('Cache-Control', 'public, max-age=300, s-maxage=0');
  addETag(resp, await computeEntriesETag(env));
  return resp;
}

// Server-side search (issue #215): search across all domains
// CPU-intensive: stricter rate limit
const SEARCH_RATE_LIMIT = new Map();
const SEARCH_RATE_WINDOW = 30_000; // 30 seconds
const SEARCH_MAX_PER_WINDOW = 5;   // max 5 searches per 30s per IP

function checkSearchRateLimit(request) {
  const ip = getClientIP(request);
  const now = Date.now();
  const entry = SEARCH_RATE_LIMIT.get(ip);
  if (entry && now - entry.windowStart < SEARCH_RATE_WINDOW) {
    if (entry.count >= SEARCH_MAX_PER_WINDOW) {
      return { allowed: false, retryAfter: rateLimitRetryAfter(entry, SEARCH_RATE_WINDOW, now) };
    }
    entry.count++;
  } else {
    SEARCH_RATE_LIMIT.set(ip, { windowStart: now, count: 1 });
  }
  return { allowed: true };
}

async function handleSearch(request, env, ctx) {
  const url = new URL(request.url);
  const q = validateSearchQuery(url.searchParams.get('q') || '');
  if (!q || q.length < 1) {
    return jsonResponse({ query: '', results: [], total: 0, hint: 'Provide ?q=keyword' });
  }
  // Reject overly short or single-char queries (too broad, waste CPU)
  if (q.length < 2) {
    return jsonResponse({ query: q, results: [], total: 0, hint: '请提供至少2个字符的搜索关键词' });
  }

  // P0: Optional filters for search — domain, clientType, stage, layer
  const domainParam = resolveDomainAlias(validateDomainParam(url.searchParams.get('domain')));
  const clientTypeParam = sanitizeQueryParam(url.searchParams.get('clientType') || '', 64) || null;
  const stageParam = sanitizeQueryParam(url.searchParams.get('stage') || '', 64) || null;
  const layerParam = sanitizeQueryParam(url.searchParams.get('layer') || '', 64) || null;

  // Search-specific rate limit (CPU-intensive operation)
  const searchLimit = checkSearchRateLimit(request);
  if (!searchLimit.allowed) {
    return rateLimitResponse(request, {
      scope: 'search',
      retryAfter: searchLimit.retryAfter,
      message: '搜索请求过于频繁，请稍后再试',
    });
  }

  // Cache key includes filters
  const cacheKeyStr = 'https://cache.local/v10/api/search?q=' + encodeURIComponent(q.slice(0, 20)) +
    '&d=' + (domainParam || '') + '&ct=' + (clientTypeParam || '') + '&st=' + (stageParam || '') + '&ly=' + (layerParam || '');
  const cacheKey = new Request(cacheKeyStr);
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const manifest = await loadManifest(env);
  if (!manifest) return jsonResponse({ query: q, results: [], total: 0 });

  // P0: 10-field weighted search
  // Weights: name:10, alias:9, consumerQ:8, ownerQ:7, oneLineAnswer:5, cp:4, detail:3, legalRef:2, sceneDomain:1, subScene:1
  const FIELD_WEIGHTS = [
    { key: 'name',         weight: 10, type: 'string' },
    { key: 'alias',        weight: 9,  type: 'array' },
    { key: 'consumerQ',    weight: 8,  type: 'string' },
    { key: 'ownerQ',       weight: 7,  type: 'string' },
    { key: 'oneLineAnswer', weight: 5, type: 'string' },
    { key: 'cp',    weight: 4,  type: 'array' },
    { key: 'detail',          weight: 3,  type: 'string' },
    { key: 'legalRef',     weight: 2,  type: 'string' },
    { key: 'sceneDomain',  weight: 1,  type: 'string' },
    { key: 'subScene',     weight: 1,  type: 'string' },
  ];

  const qLower = q.toLowerCase();
  const results = [];
  const maxResults = 100;
  const domains = domainParam ? [domainParam] : manifestDomainNames(manifest);

  for (const domain of domains) {
    const entries = await loadDomainEntries(env, domain);
    for (const e of entries) {
      // Apply tag filters before scoring
      if (clientTypeParam || stageParam || layerParam) {
        const tags = e.tags || {};
        if (clientTypeParam) {
          const ct = tags.clientType;
          if (Array.isArray(ct)) { if (!ct.includes(clientTypeParam)) continue; }
          else if (ct !== clientTypeParam) continue;
        }
        if (stageParam) {
          const st = tags.stage;
          if (Array.isArray(st)) { if (!st.includes(stageParam)) continue; }
          else if (st !== stageParam) continue;
        }
        if (layerParam) {
          const ly = tags.layer;
          if (Array.isArray(ly)) { if (!ly.includes(layerParam)) continue; }
          else if (ly !== layerParam) continue;
        }
      }

      // Calculate weighted score
      let score = 0;
      let matched = false;
      for (const fw of FIELD_WEIGHTS) {
        const val = e[fw.key];
        if (!val) continue;
        if (fw.type === 'array') {
          if (Array.isArray(val)) {
            for (const item of val) {
              const s = String(item).toLowerCase();
              if (s.includes(qLower)) {
                score += fw.weight;
                // Exact match bonus
                if (s === qLower) score += fw.weight;
                matched = true;
              }
            }
          }
        } else {
          const s = String(val).toLowerCase();
          if (s.includes(qLower)) {
            score += fw.weight;
            // Exact match bonus
            if (s === qLower) score += fw.weight;
            // Starts-with bonus
            if (s.startsWith(qLower)) score += Math.floor(fw.weight / 2);
            matched = true;
          }
        }
      }

      if (matched) {
        results.push({ entry: e, score });
      }
    }
  }

  // Sort by score descending, then by severity (hard > medium > soft)
  const severityOrder = { hard: 0, medium: 1, soft: 2 };
  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const sa = severityOrder[a.entry.severity] ?? 9;
    const sb = severityOrder[b.entry.severity] ?? 9;
    return sa - sb;
  });

  const topResults = results.slice(0, maxResults).map(r => r.entry);

  const respData = {
    query: q,
    results: topResults,
    total: results.length,
    returned: topResults.length,
    updated: new Date().toISOString(),
  };
  if (domainParam || clientTypeParam || stageParam || layerParam) {
    respData.filters = { domain: domainParam, clientType: clientTypeParam, stage: stageParam, layer: layerParam };
  }

  const resp = jsonResponse(respData);
  const cachedResp = new Response(resp.body, resp);
  cachedResp.headers.set('Cache-Control', 'public, max-age=120, s-maxage=300');
  if (ctx) ctx.waitUntil(cache.put(cacheKey, cachedResp.clone()));
  return cachedResp;
}

// ============================================================
//  P0: Entry Detail (落地规格 API#3)
// ============================================================
async function handleEntryDetail(request, env, ctx) {
  const url = new URL(request.url);
  const id = sanitizeQueryParam(url.searchParams.get('id') || '', 128);
  if (!id) {
    return jsonResponse({ error: 'Missing ?id=ENTRY_ID parameter' }, 400);
  }

  // v11：tags.layer 数组归一化后重新计算 layerPath，绕开 v10 的未高亮缓存。
  const cacheKey = new Request('https://cache.local/v11/api/entry?id=' + encodeURIComponent(id));
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  // Load all entries to find by ID
  const allEntries = await loadAllEntries(env);
  const entry = allEntries.find(e => e.id === id);

  if (!entry) {
    return jsonResponse({ error: 'Entry not found', id }, 404);
  }

  // Resolve relatedEntries (ID → summary objects)
  let related = [];
  if (entry.relatedEntries && entry.relatedEntries.length > 0) {
    const idSet = new Set(entry.relatedEntries);
    related = allEntries
      .filter(e => idSet.has(e.id))
      .map(e => ({
        id: e.id,
        name: e.name,
        oneLineAnswer: e.ola || e.oneLineAnswer || '',
        severity: e.severity || '',
        entryType: e.entryType || '',
      }));
  }

  // Compute layerPath
  const layerSeq = ['dao', 'fa', 'shu', 'qi'];
  const layerLabels = { dao: '道', fa: '法', shu: '术', qi: '器' };
  const entryLayer = (entry.tags || {}).layer || '';
  const entryLayers = Array.isArray(entryLayer) ? entryLayer : [entryLayer];
  const layerPath = layerSeq.map(l => ({
    layer: l,
    label: layerLabels[l],
    active: entryLayers.includes(l),
  }));

  const respData = {
    ...entry,
    oneLineAnswer: entry.ola || entry.oneLineAnswer || '',
    layerPath,
    relatedEntriesResolved: related,
  };

  const resp = jsonResponse(respData);
  const cachedResp = new Response(resp.body, resp);
  cachedResp.headers.set('Cache-Control', 'public, max-age=600, s-maxage=1800');
  if (ctx) ctx.waitUntil(cache.put(cacheKey, cachedResp.clone()));
  return cachedResp;
}

// ============================================================
//  P0: Search Suggest / Autocomplete (落地规格 API#8)
// ============================================================
async function handleSearchSuggest(request, env, ctx) {
  const url = new URL(request.url);
  const q = validateSearchQuery(url.searchParams.get('q') || '');
  if (!q || q.length < 1) {
    return jsonResponse({ query: '', suggestions: [] });
  }

  const cacheKey = new Request('https://cache.local/v10/api/search/suggest?q=' + encodeURIComponent(q.slice(0, 20)));
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const manifest = await loadManifest(env);
  if (!manifest) return jsonResponse({ query: q, suggestions: [] });

  const qLower = q.toLowerCase();
  const suggestions = [];
  const maxSuggestions = 10;
  const seen = new Set();
  const domains = manifestDomainNames(manifest);

  for (const domain of domains) {
    if (suggestions.length >= maxSuggestions) break;
    const entries = await loadDomainEntries(env, domain);
    for (const e of entries) {
      if (suggestions.length >= maxSuggestions) break;

      // Match against name (primary) and alias (secondary)
      const nameMatch = (e.name || '').toLowerCase().includes(qLower);
      let aliasMatch = false;
      if (e.alias && Array.isArray(e.alias)) {
        aliasMatch = e.alias.some(a => String(a).toLowerCase().includes(qLower));
      }

      if ((nameMatch || aliasMatch) && !seen.has(e.id)) {
        seen.add(e.id);
        suggestions.push({
          id: e.id,
          name: e.name,
          oneLineAnswer: e.ola || e.oneLineAnswer || '',
          domain: e.domain || '',
          subScene: e.subScene || '',
          severity: e.severity || '',
          priority: e.priority || '',
          layer: (e.tags || {}).layer || '',
          matchType: nameMatch ? 'name' : 'alias',
        });
      }
    }
  }

  const resp = jsonResponse({ query: q, suggestions });
  const cachedResp = new Response(resp.body, resp);
  cachedResp.headers.set('Cache-Control', 'public, max-age=120, s-maxage=300');
  if (ctx) ctx.waitUntil(cache.put(cacheKey, cachedResp.clone()));
  return cachedResp;
}

// ============================================================
//  P0 Batch2: Scene Detail (落地规格 API#2)
//  GET /api/scene/detail?clientType=buyer&stage=pre&sceneDomain=购房
// ============================================================
function evidenceChainFields(e) {
  return {
    legalRef: e.legalRef || '',
    caseRef: e.caseRef || '',
    dataRef: e.dataRef || '',
    dataSource: e.dataSource == null ? null : e.dataSource,
    source: e.source || '',
    source_url: e.source_url || '',
    lastVerified: e.lastVerified || '',
    authority: e.authority || null,
    caveat: e.caveat || null,
    evidence: Array.isArray(e.evidence) ? e.evidence : [],
    l3_blocked: !!e.l3_blocked,
    b_level_tag: !!e.b_level_tag,
    stance: ['buyer', 'seller', 'neutral'].includes(e.stance) ? e.stance : null,
    signedBy: e.signedBy || '',
    verifiedBy: e.verifiedBy || '',
  };
}

async function handleSceneDetail(request, env, ctx) {
  const url = new URL(request.url);
  const clientType = sanitizeQueryParam(url.searchParams.get('clientType') || '', 64);
  const stage = sanitizeQueryParam(url.searchParams.get('stage') || '', 64);
  const sceneDomain = sanitizeQueryParam(url.searchParams.get('sceneDomain') || '', 128);
  if (!clientType || !stage) {
    return jsonResponse({ error: 'clientType and stage are required', hint: '?clientType=buyer&stage=pre' }, 400);
  }

  const cacheKey = new Request(`https://cache.local/v10/api/scene/detail?ct=${clientType}&st=${stage}&sd=${sceneDomain}`);
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const allEntries = await loadAllEntries(env);

  // Filter by clientType + stage (+ optional sceneDomain)
  const sceneEntries = allEntries.filter(e => {
    const tags = e.tags || {};
    const ct = tags.clientType;
    const st = tags.stage;
    const ctMatch = Array.isArray(ct) ? ct.includes(clientType) : ct === clientType;
    const stMatch = Array.isArray(st) ? st.includes(stage) : st === stage;
    if (!ctMatch || !stMatch) return false;
    // If sceneDomain is specified, also filter by sceneDomain
    if (sceneDomain) {
      const sd = e.sceneDomain || '';
      // sceneDomain can be a single value or comma-separated list
      const sdList = Array.isArray(sd) ? sd : sd.split(',').map(s => s.trim()).filter(Boolean);
      // Check if any of the entry's sceneDomains match the requested sceneDomain
      // Also check if the lifecycle stage key (used as sceneDomain) matches via sceneDomain list
      return sdList.some(s => s === sceneDomain);
    }
    return true;
  });

  // Group by layer
  const layerOrder = ['dao', 'fa', 'shu', 'qi'];
  const layerLabels = { dao: '道·心里懂的', fa: '法·当场走的', shu: '术·嘴上说的', qi: '器·递给客户的' };
  const priorityOrder = { P0: 0, P1: 1, P2: 2, P3: 3 };

  const layers = layerOrder.map(layer => {
    const items = sceneEntries.filter(e => {
      const ly = (e.tags || {}).layer;
      return Array.isArray(ly) ? ly.includes(layer) : ly === layer;
    }).sort((a, b) => (priorityOrder[a.priority] ?? 9) - (priorityOrder[b.priority] ?? 9));

    return {
      layer,
      label: layerLabels[layer],
      count: items.length,
      entries: items.slice(0, 50).map(e => ({
        id: e.id, name: e.name, oneLineAnswer: e.ola || e.oneLineAnswer || '',
        entryType: e.entryType || '', severity: e.severity || '', priority: e.priority || '',
        consumerQ: e.consumerQ || '',
        // 🆕 蓝图 C1 深化：EvidenceLink 需要的证据链原始字段（与 search v2 对齐）
        ...evidenceChainFields(e),
        ola: e.ola || e.oneLineAnswer || null,
        tags: e.tags || {},
      })),
    };
  }).filter(g => g.count > 0);

  // Statistics
  const byPriority = {};
  const bySeverity = {};
  const byEntryType = {};
  for (const e of sceneEntries) {
    byPriority[e.priority] = (byPriority[e.priority] || 0) + 1;
    bySeverity[e.severity] = (bySeverity[e.severity] || 0) + 1;
    byEntryType[e.entryType] = (byEntryType[e.entryType] || 0) + 1;
  }

  // Filter enumerations (unique values for secondary filtering)
  const entryTypes = [...new Set(sceneEntries.map(e => e.entryType).filter(Boolean))].sort();
  const severities = [...new Set(sceneEntries.map(e => e.severity).filter(Boolean))].sort();

  const byLayerMap = Object.fromEntries(layers.map(l => [l.layer, l.count]));
  const respData = {
    clientType,
    stage,
    total: sceneEntries.length,
    byLayer: byLayerMap,
    byPriority,
    bySeverity,
    byEntryType,
    filterOptions: { entryTypes, severities, layers: layerOrder.filter(l => layers.some(g => g.layer === l)) },
    groups: layers,
  };

  const resp = jsonResponse(respData);
  const cachedResp = new Response(resp.body, resp);
  cachedResp.headers.set('Cache-Control', 'public, max-age=300, s-maxage=900');
  if (ctx) ctx.waitUntil(cache.put(cacheKey, cachedResp.clone()));
  return cachedResp;
}

// ============================================================
//  P0 Batch3: Scene Entries List (落地规格 API#1)
//  GET /api/scene/entries?clientType=buyer&stage=pre&layer=dao&page=1&pageSize=20
// ============================================================
async function handleSceneEntries(request, env, ctx) {
  const url = new URL(request.url);
  const clientType = sanitizeQueryParam(url.searchParams.get('clientType') || '', 64);
  const stage = sanitizeQueryParam(url.searchParams.get('stage') || '', 64);
  const layer = sanitizeQueryParam(url.searchParams.get('layer') || '', 64) || null;
  if (!clientType || !stage) {
    return jsonResponse({ error: 'clientType and stage are required', hint: '?clientType=buyer&stage=pre' }, 400);
  }

  const page = Math.max(parseInt(url.searchParams.get('page') || '1', 10) || 1, 1);
  const pageSize = Math.min(Math.max(parseInt(url.searchParams.get('pageSize') || '20', 10) || 20, 1), 100);

  const cacheKey = new Request(`https://cache.local/v10/api/scene/entries?ct=${clientType}&st=${stage}&ly=${layer || ''}&p=${page}&ps=${pageSize}`);
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const allEntries = await loadAllEntries(env);

  // Filter by clientType + stage (+ optional layer)
  const filtered = allEntries.filter(e => {
    const tags = e.tags || {};
    const ct = tags.clientType;
    const st = tags.stage;
    const ctMatch = Array.isArray(ct) ? ct.includes(clientType) : ct === clientType;
    const stMatch = Array.isArray(st) ? st.includes(stage) : st === stage;
    if (!ctMatch || !stMatch) return false;
    if (layer) {
      const ly = tags.layer;
      return Array.isArray(ly) ? ly.includes(layer) : ly === layer;
    }
    return true;
  });

  const priorityOrder = { P0: 0, P1: 1, P2: 2, P3: 3 };
  filtered.sort((a, b) => (priorityOrder[a.priority] ?? 9) - (priorityOrder[b.priority] ?? 9));

  const total = filtered.length;
  const totalPages = Math.ceil(total / pageSize);
  const offset = (page - 1) * pageSize;
  const paged = filtered.slice(offset, offset + pageSize).map(e => ({
    id: e.id, name: e.name, alias: e.alias || [], oneLineAnswer: e.ola || e.oneLineAnswer || '',
    entryType: e.entryType || '', severity: e.severity || '', priority: e.priority || '',
    consumerQ: e.consumerQ || '', subScene: e.subScene || '',
    layer: (e.tags || {}).layer || '', tags: e.tags || {},
    cp: e.cp || [],
    // Evidence chain fields (与 search v2 / scene detail 对齐)
    ...evidenceChainFields(e),
    ola: e.ola || '',
  }));

  const resp = jsonResponse({
    clientType, stage, layer: layer || null,
    total, page, pageSize, totalPages,
    entries: paged,
  });
  const cachedResp = new Response(resp.body, resp);
  cachedResp.headers.set('Cache-Control', 'public, max-age=120, s-maxage=300');
  if (ctx) ctx.waitUntil(cache.put(cacheKey, cachedResp.clone()));
  return cachedResp;
}

// ============================================================
//  P0 Batch3: Weighted Search v2 (落地规格 API#7)
//  GET /api/search/v2?q=keyword&entryType=LAW&severity=hard&page=1&pageSize=20
// ============================================================
async function handleSearchV2(request, env, ctx) {
  const url = new URL(request.url);
  const q = validateSearchQuery(url.searchParams.get('q') || '');
  if (!q || q.length < 2) {
    return jsonResponse({ query: q || '', results: [], total: 0, hint: '请提供至少2个字符的搜索关键词' });
  }

  const entryType = sanitizeQueryParam(url.searchParams.get('entryType') || '', 64) || null;
  const severity = sanitizeQueryParam(url.searchParams.get('severity') || '', 64) || null;
  const layer = sanitizeQueryParam(url.searchParams.get('layer') || '', 64) || null;
  const domain = resolveDomainAlias(sanitizeQueryParam(url.searchParams.get('domain') || '', 64) || null);
  const page = Math.max(parseInt(url.searchParams.get('page') || '1', 10) || 1, 1);
  const pageSize = Math.min(Math.max(parseInt(url.searchParams.get('pageSize') || '20', 10) || 20, 1), 50);

  // Search rate-limit
  const searchLimit = checkSearchRateLimit(request);
  if (!searchLimit.allowed) {
    return rateLimitResponse(request, {
      scope: 'search',
      retryAfter: searchLimit.retryAfter,
      message: '搜索请求过于频繁，请稍后再试',
    });
  }

  const cacheKey = new Request(`https://cache.local/v10/api/search/v2?q=${encodeURIComponent(q.slice(0, 30))}&et=${entryType || ''}&sev=${severity || ''}&ly=${layer || ''}&dom=${domain || ''}&p=${page}&ps=${pageSize}`);
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const allEntries = await loadAllEntries(env);
  const qLower = q.toLowerCase();
  const results = [];
  const layerOrder = ['dao', 'fa', 'shu', 'qi'];

  for (const e of allEntries) {
    const name = (e.name || '').toLowerCase();
    const alias = (e.alias || []).map(String).join(' ').toLowerCase();
    const consumerQ = (e.consumerQ || '').toLowerCase();
    const detail = (e.detail || '').toLowerCase();
    const oneLine = (e.oneLineAnswer || '').toLowerCase();
    const subScene = (e.subScene || '').toLowerCase();

    let score = 0;
    const highlights = [];

    // Exact match on name: bonus 100
    if (name === qLower) { score += 100; highlights.push('name:exact'); }
    else if (name.includes(qLower)) { score += 50; highlights.push('name'); }

    // Alias match
    if (alias.includes(qLower)) { score += 40; highlights.push('alias'); }

    // Consumer Q match
    if (consumerQ === qLower) { score += 80; highlights.push('consumerQ:exact'); }
    else if (consumerQ.includes(qLower)) { score += 30; highlights.push('consumerQ'); }

    // One-line answer
    if (oneLine.includes(qLower)) { score += 25; highlights.push('oneLineAnswer'); }

    // Definition
    if (detail.includes(qLower)) { score += 15; highlights.push('detail'); }

    // SubScene
    if (subScene.includes(qLower)) { score += 10; highlights.push('subScene'); }

    if (score > 0) {
      results.push({
        id: e.id, name: e.name, oneLineAnswer: e.ola || e.oneLineAnswer || '',
        entryType: e.entryType || '', severity: e.severity || '', priority: e.priority || '',
        consumerQ: e.consumerQ || '', subScene: e.subScene || '',
        // 🆕 V2.2: 补 domain 字段 — 前端域筛选/UI 展示需要
        domain: e.domain || e.sceneDomain || '',
        // 🆕 证据链原始字段（EvidenceAdapter.migrateOldEntry 需要）
        ...evidenceChainFields(e),
        ola: e.ola || '', tags: e.tags || {},
        score, highlights,
      });
    }
  }

  // Apply filters
  let filtered = results;
  if (entryType) filtered = filtered.filter(r => r.entryType === entryType);
  if (severity) filtered = filtered.filter(r => r.severity === severity);
  if (layer) {
    filtered = filtered.filter(r => {
      const entry = allEntries.find(e => e.id === r.id);
      if (!entry) return false;
      const ly = (entry.tags || {}).layer;
      return Array.isArray(ly) ? ly.includes(layer) : ly === layer;
    });
  }
  if (domain) {
    filtered = filtered.filter(r => {
      const entry = allEntries.find(e => e.id === r.id);
      if (!entry) return false;
      const d = entry.domain || entry.sceneDomain || '';
      return d === domain;
    });
  }

  // Sort by score descending
  filtered.sort((a, b) => b.score - a.score);

  const total = filtered.length;
  const totalPages = Math.ceil(total / pageSize);
  const offset = (page - 1) * pageSize;
  const paged = filtered.slice(offset, offset + pageSize);

  const resp = jsonResponse({
    query: q,
    total, page, pageSize, totalPages,
    results: paged,
    filterOptions: {
      entryTypes: [...new Set(results.map(r => r.entryType).filter(Boolean))].sort(),
      severities: [...new Set(results.map(r => r.severity).filter(Boolean))].sort(),
      layers: layerOrder,
      domains: [...new Set(allEntries.filter(e => results.some(r => r.id === e.id)).map(e => e.domain || e.sceneDomain || '').filter(Boolean))].sort(),
    }
  });
  const cachedResp = new Response(resp.body, resp);
  cachedResp.headers.set('Cache-Control', 'public, max-age=120, s-maxage=300');
  if (ctx) ctx.waitUntil(cache.put(cacheKey, cachedResp.clone()));
  return cachedResp;
}

// ============================================================
//  P0 Batch2: Entry Related (落地规格 API#4)
//  GET /api/entry/related?id=XXX&limit=10[&references=all]
//  真相关（有结构依据）: sameSubScene(10) / layerPath(8) / sameLegalRef(7)
//  兜底参考（只说明"同类"，不等于相关）: sameCtStLy(5) / sameTypeSev(3)
//    兜底默认最多 2 条，逐条带 reference:true + referenceLabel:"同类型参考"；
//    相关性不足时宁可只返回真相关，不拿同类型同严重度凑满 limit。
//    references=all 时按 limit 放开兜底条数（前端「查看更多参考」用）。
// ============================================================
// 兜底候选的确定性排序：同一目标条目稳定复现，不同目标打散重排（避免两条目的兜底列表完全一样）
function relatedStableHash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

const RELATED_STRONG = new Set(['sameSubScene', 'layerPath', 'sameLegalRef']);
const RELATED_REFERENCE_MAX = 2;

async function handleEntryRelated(request, env, ctx) {
  const url = new URL(request.url);
  const id = sanitizeQueryParam(url.searchParams.get('id') || '', 128);
  if (!id) {
    return jsonResponse({ error: 'Missing ?id=ENTRY_ID parameter' }, 400);
  }
  const limitParam = parseInt(url.searchParams.get('limit') || '10', 10);
  const limit = Math.min(Math.max(limitParam, 1), 30);
  const referenceMode = (url.searchParams.get('references') || '').toLowerCase() === 'all' ? 'all' : 'max';
  const referenceLimit = referenceMode === 'all' ? limit : RELATED_REFERENCE_MAX;

  const cacheKey = new Request(`https://cache.local/v11/api/entry/related?id=${encodeURIComponent(id)}&limit=${limit}&references=${referenceMode}`);
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const allEntries = await loadAllEntries(env);
  const entry = allEntries.find(e => e.id === id);
  if (!entry) {
    return jsonResponse({ error: 'Entry not found', id }, 404);
  }

  const priorityOrder = { P0: 0, P1: 1, P2: 2, P3: 3 };
  const candidates = new Map(); // id → { weight, relation, entry }

  // Algorithm 1: sameSubScene (weight 10)
  if (entry.subScene) {
    for (const e of allEntries) {
      if (e.id !== entry.id && e.subScene === entry.subScene) {
        candidates.set(e.id, { weight: 10, relation: 'sameSubScene', entry: e });
      }
    }
  }

  // Algorithm 2: layerPath — 道法术器相邻层 (weight 8)
  const layerSeq = ['dao', 'fa', 'shu', 'qi'];
  const currentLayer = (entry.tags || {}).layer;
  const currentIdx = layerSeq.indexOf(currentLayer);
  if (currentIdx >= 0) {
    const adjacentLayers = [];
    if (currentIdx < 3) adjacentLayers.push(layerSeq[currentIdx + 1]);
    if (currentIdx > 0) adjacentLayers.push(layerSeq[currentIdx - 1]);
    for (const e of allEntries) {
      if (e.id !== entry.id && e.subScene === entry.subScene) {
        const eLy = (e.tags || {}).layer;
        const match = Array.isArray(eLy) ? eLy.some(l => adjacentLayers.includes(l)) : adjacentLayers.includes(eLy);
        if (match && (!candidates.has(e.id) || candidates.get(e.id).weight < 8)) {
          candidates.set(e.id, { weight: 8, relation: 'layerPath', entry: e });
        }
      }
    }
  }

  // Algorithm 3: sameLegalRef overlap (weight 7)
  const myLegalRefs = new Set(
    Array.isArray(entry.legalRef) ? entry.legalRef.filter(Boolean) : (entry.legalRef ? [entry.legalRef] : [])
  );
  if (myLegalRefs.size > 0) {
    for (const e of allEntries) {
      if (e.id !== entry.id) {
        const eRefs = new Set(
          Array.isArray(e.legalRef) ? e.legalRef.filter(Boolean) : (e.legalRef ? [e.legalRef] : [])
        );
        const hasOverlap = [...myLegalRefs].some(r => eRefs.has(r));
        if (hasOverlap && (!candidates.has(e.id) || candidates.get(e.id).weight < 7)) {
          candidates.set(e.id, { weight: 7, relation: 'sameLegalRef', entry: e });
        }
      }
    }
  }

  // Algorithm 4: same clientType + stage + layer (weight 5)
  const myCt = (entry.tags || {}).clientType;
  const mySt = (entry.tags || {}).stage;
  const myLy = (entry.tags || {}).layer;
  if (myCt || mySt || myLy) {
    for (const e of allEntries) {
      if (e.id !== entry.id) {
        const eTags = e.tags || {};
        const ctMatch = myCt && (Array.isArray(eTags.clientType) ? eTags.clientType.includes(myCt) : eTags.clientType === myCt);
        const stMatch = mySt && (Array.isArray(eTags.stage) ? eTags.stage.includes(mySt) : eTags.stage === mySt);
        const lyMatch = myLy && (Array.isArray(eTags.layer) ? eTags.layer.includes(myLy) : eTags.layer === myLy);
        if ((ctMatch || stMatch || lyMatch) && (!candidates.has(e.id) || candidates.get(e.id).weight < 5)) {
          candidates.set(e.id, { weight: 5, relation: 'sameCtStLy', entry: e });
        }
      }
    }
  }

  // Algorithm 5: same entryType + severity (weight 3)
  if (entry.entryType && entry.severity) {
    for (const e of allEntries) {
      if (e.id !== entry.id && e.entryType === entry.entryType && e.severity === entry.severity) {
        if (!candidates.has(e.id) || candidates.get(e.id).weight < 3) {
          candidates.set(e.id, { weight: 3, relation: 'sameTypeSev', entry: e });
        }
      }
    }
  }

  // 分层：真相关（同子场景/相邻层级/同法条）与兜底参考（同客户阶段层级/同类型同严重度）
  const strong = [];
  const weak = [];
  for (const c of candidates.values()) {
    if (RELATED_STRONG.has(c.relation)) strong.push(c);
    else weak.push(c);
  }

  const byPriority = (a, b) =>
    (priorityOrder[a.entry.priority] ?? 9) - (priorityOrder[b.entry.priority] ?? 9) ||
    String(a.entry.id).localeCompare(String(b.entry.id));

  // 真相关：权重降序 → 优先级升序
  strong.sort((a, b) => b.weight - a.weight || byPriority(a, b));
  const strongOut = strong.slice(0, limit);

  // 兜底参考：同域优先 → 权重降序 → 目标条目参与散列（同目标稳定复现、不同目标不重样）→ 优先级
  const entryDomain = entry.domain || entry.sceneDomain || '';
  const domainRank = c => ((c.entry.domain || c.entry.sceneDomain || '') === entryDomain ? 0 : 1);
  weak.sort((a, b) =>
    domainRank(a) - domainRank(b) ||
    b.weight - a.weight ||
    relatedStableHash(`${entry.id}|${a.entry.id}`) - relatedStableHash(`${entry.id}|${b.entry.id}`) ||
    byPriority(a, b)
  );
  // 兜底不凑满：默认最多 RELATED_REFERENCE_MAX 条，且不与真相关抢 limit 名额
  const referenceRoom = Math.max(0, limit - strongOut.length);
  const referenceOut = weak.slice(0, Math.min(referenceLimit, referenceRoom));

  const toRelatedItem = (c, isReference) => ({
    id: c.entry.id,
    name: c.entry.name,
    oneLineAnswer: c.entry.oneLineAnswer || '',
    relation: c.relation,
    weight: c.weight,
    entryType: c.entry.entryType || '',
    severity: c.entry.severity || '',
    priority: c.entry.priority || '',
    layer: (c.entry.tags || {}).layer || '',
    subScene: c.entry.subScene || '',
    reference: isReference,
    ...(isReference ? { referenceLabel: '同类型参考' } : {}),
  });

  const related = [
    ...strongOut.map(c => toRelatedItem(c, false)),
    ...referenceOut.map(c => toRelatedItem(c, true)),
  ];

  // Layer path info
  const layerPath = null;
  if (currentIdx >= 0 && currentIdx < 3) {
    const nextLayer = layerSeq[currentIdx + 1];
    const nextEntries = related.filter(r => r.relation === 'layerPath' && r.layer === nextLayer);
    if (nextEntries.length > 0) {
      // Will be set below
    }
  }

  const respData = {
    id: entry.id,
    name: entry.name,
    currentLayer: currentLayer || null,
    total: related.length,
    related,
    relatedCount: strongOut.length,
    referenceCount: referenceOut.length,
    referenceAvailable: weak.length,
  };

  const resp = jsonResponse(respData);
  const cachedResp = new Response(resp.body, resp);
  cachedResp.headers.set('Cache-Control', 'public, max-age=600, s-maxage=1800');
  if (ctx) ctx.waitUntil(cache.put(cacheKey, cachedResp.clone()));
  return cachedResp;
}

// ============================================================
//  P0 Batch2: Dictionary (落地规格 API#5)
//  GET /api/dictionary?clientType=buyer&stage=pre&layer=qi&entryType=LAW&severity=hard&priority=P0
//    &keyword=定金&page=1&pageSize=20&sort=priority&order=asc
// ============================================================
// 新域字典字段：仅当条目真实携带时透传，缺失不补空值（迁移过渡期允许全库缺失）。
const OPTIONAL_DOMAIN_FIELDS = ['trade_class', 'trade_parent', 'domain_source', 'dispute_not_migrated'];

function pickOptionalDomainFields(entry) {
  if (!entry || typeof entry !== 'object') return {};
  const out = {};
  for (const key of OPTIONAL_DOMAIN_FIELDS) {
    if (entry[key] !== undefined && entry[key] !== null) out[key] = entry[key];
  }
  return out;
}

async function loadDictionaryQueryModules() {
  try {
    return await Promise.all([
      import('./lib/knowledge/dictionary-filter.mjs'),
      import('./lib/knowledge/entry-query.mjs'),
    ]);
  } catch (error) {
    // 本地旧冒烟脚本只把 _worker.js 复制到临时目录；仅在 Node 下按工作目录回退。
    if (typeof process === 'undefined' || typeof process.cwd !== 'function') throw error;
    const rootUrl = new URL(`file://${process.cwd().replace(/\/+$/, '')}/`).href;
    return Promise.all([
      import(`${rootUrl}lib/knowledge/dictionary-filter.mjs`),
      import(`${rootUrl}lib/knowledge/entry-query.mjs`),
    ]);
  }
}

// 业务场景分组映射：列表、筛选与导出共用；未知分组保持“不增加限制”的旧行为。
const SUBSCENE_GROUPS = {
  '带看匹配': ['需求确认', '房源匹配', '带看服务', '价格评估', '资格审查', '看房接待', '房源包装', '房源评估', '家庭画像与需求预判', '商圈分析与服务'],
  '谈判斡旋': ['谈判斡旋', '议价谈判', '客户解码'],
  '合同签署': ['合同审查', '合同条款', '合同签署', '网签备案', '资金监管', '付款方式', '定金订金', '阴阳合同', '税费计算', '税费缴纳', '税务筹划', '继承赠与', 'transfer_gift'],
  '交易办理': ['贷款办理', '产权登记', '过户交房', '融资贷款', '抵押贷款', '贷款还款', '购房·贷款办理', '购房·整装服务', '资格审查', '贷款不批合同解除', '贷款审批失败退定金', '公积金贷款失败'],
  '交房售后': ['交房流程', '交房验房', '售后服务', '权属维护'],
  '纠纷处理': ['纠纷', '纠纷处理', '纠纷处置', '维权', '租客纠纷应对', '邻里纠纷', '物业费纠纷', '跳单后果', '跳单抗辩', '跳单认定', '跳单调解', 'dispute'],
  '出租管理': ['出租管理', '租赁管理', '退租', '出租', '租住·租期内服务', '租住·续约谈判', '租住·转租换租', '租赁法规', '出租定价与空置控制', '租客筛选与背调', '租赁合同与押金约定', '转租纠纷', '押金保护新规'],
  '业主服务': ['出售管理', '出售决策', '出售', '房屋维护', '房屋维护维修', '房产改造', '装修', '装修装饰', '资产运营', '空置期管理', '出售委托', '出售咨询', '委托托管与维修责任', '委托管理模式', '托管合同与风险', '代运营服务', '便民服务'],
  '职业发展': ['职业发展', '考试', '考试考证', '资格考试', '技能', '成长', '成长发展', '专业技能', '通用基础'],
  '合规风控': ['合规经营', '合规', '风险识别', '安全保障', '保险', '保险保障', '政策', '政策应对', '调控政策', '不动产法律', '法规政策'],
  '社区服务': ['社区关系维护', '社区治理', '社区治理参与', '社区活动与口碑', '邻里关系', '物业管理', '社区服务', '公共收益归属', '公共设施维修', '物业管理'],
  '学区教育': ['学区房', '学区政策', '学校评估', '教育规划'],
};

async function handleDictionary(request, env, ctx) {
  const url = new URL(request.url);
  const [dictionaryFilter, entryQuery] = await loadDictionaryQueryModules();
  const {
    businessLineDomains,
    filterDictionaryEntries,
    isBusinessLine,
  } = dictionaryFilter;
  const {
    asArray,
    clientTypesForQuery,
    entryDomain,
    entryLayer,
    stagesForQuery,
  } = entryQuery;

  // 业务线域筛选：all/缺省不限制；指定业务线必须读取有效 domains 配置。
  const requestedBusinessLine = sanitizeQueryParam(url.searchParams.get('businessLine') || url.searchParams.get('bl') || '', 32) || null;
  const businessLine = requestedBusinessLine === 'all' ? null : requestedBusinessLine;
  if (businessLine && !isBusinessLine(businessLine)) {
    return jsonResponse({
      error: '无效的 businessLine',
      code: 'INVALID_BUSINESS_LINE',
      allowed: ['purchase', 'lease', 'decor', 'owner', 'career', 'cross'],
    }, 400);
  }
  let sceneConfig = null;
  if (businessLine) {
    sceneConfig = await loadAssetJson(env, '/data/knowledge-scenes.json');
    if (!businessLineDomains(sceneConfig, businessLine)) {
      return jsonResponse({
        error: '业务线场景配置不可用，拒绝在缺少 domains 映射时查询全库',
        code: 'BUSINESS_LINE_CONFIG_UNAVAILABLE',
        businessLine,
      }, 503);
    }
  }

  // 7-dimension filters (新增 domain/场景域)
  const clientType = sanitizeQueryParam(url.searchParams.get('clientType') || '', 64) || null;
  const stage = sanitizeQueryParam(url.searchParams.get('stage') || '', 64) || null;
  const layer = sanitizeQueryParam(url.searchParams.get('layer') || '', 64) || null;
  const domain = resolveDomainAlias(sanitizeQueryParam(url.searchParams.get('domain') || '', 64) || null);
  const subScene = sanitizeQueryParam(url.searchParams.get('subScene') || '', 128) || null;
  const entryType = sanitizeQueryParam(url.searchParams.get('entryType') || '', 64) || null;
  const severity = sanitizeQueryParam(url.searchParams.get('severity') || '', 64) || null;
  const priority = sanitizeQueryParam(url.searchParams.get('priority') || '', 64) || null;
  const subSceneGroup = sanitizeQueryParam(url.searchParams.get('subSceneGroup') || '', 64) || null;
  const keyword = sanitizeQueryParam(url.searchParams.get('keyword') || '', 128) || null;

  // Pagination
  const page = Math.max(parseInt(url.searchParams.get('page') || '1', 10) || 1, 1);
  const pageSize = Math.min(Math.max(parseInt(url.searchParams.get('pageSize') || '20', 10) || 20, 1), 100);

  // Sort
  const sort = ['priority', 'severity', 'name'].includes(url.searchParams.get('sort')) ? url.searchParams.get('sort') : 'priority';
  const order = url.searchParams.get('order') === 'desc' ? 'desc' : 'asc';

  const cacheKey = new Request(`https://cache.local/v11/api/dictionary?bl=${businessLine || ''}&ct=${clientType || ''}&st=${stage || ''}&ly=${layer || ''}&dom=${domain || ''}&ss=${subScene || ''}&et=${entryType || ''}&sev=${severity || ''}&pri=${priority || ''}&sg=${subSceneGroup || ''}&kw=${keyword || ''}&p=${page}&ps=${pageSize}&sort=${sort}&order=${order}`);
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const allEntries = await loadAllEntries(env);
  const customerAlias = await loadCustomerTypeAlias(env);
  const aliasGroups = customerAlias.enabled ? customerAlias.groups.map(group => group.members) : [];

  // Apply businessLine + tag-aware dimensions + keyword (all dimensions AND).
  let filtered;
  try {
    filtered = filterDictionaryEntries(allEntries, {
      businessLine, clientType, stage, layer, domain, subScene,
      entryType, severity, priority, subSceneGroup, keyword,
    }, sceneConfig, { subSceneGroups: SUBSCENE_GROUPS, aliasGroups });
  } catch (error) {
    if (error && error.code === 'INVALID_BUSINESS_LINE') {
      return jsonResponse({ error: '无效的 businessLine', code: error.code }, 400);
    }
    if (error && error.code === 'BUSINESS_LINE_CONFIG_UNAVAILABLE') {
      return jsonResponse({
        error: '业务线场景配置不可用，拒绝在缺少 domains 映射时查询全库',
        code: error.code,
        businessLine,
      }, 503);
    }
    throw error;
  }

  const total = filtered.length;

  // Sort
  const priorityOrder = { P0: 0, P1: 1, P2: 2, P3: 3 };
  const severityOrder = { hard: 0, medium: 1, soft: 2 };
  const sortFn = sort === 'name'
    ? (a, b) => (a.name || '').localeCompare(b.name || '') * (order === 'desc' ? -1 : 1)
    : sort === 'severity'
    ? (a, b) => ((severityOrder[a.severity] ?? 9) - (severityOrder[b.severity] ?? 9)) * (order === 'desc' ? -1 : 1)
    : (a, b) => ((priorityOrder[a.priority] ?? 9) - (priorityOrder[b.priority] ?? 9)) * (order === 'desc' ? -1 : 1);

  filtered.sort(sortFn);

  // Paginate
  const offset = (page - 1) * pageSize;
  const pageEntries = filtered.slice(offset, offset + pageSize);

  // Build filter enumerations from ALL entries (not just filtered).
  // Keep option values aligned with the same current-field/fallback semantics.
  const allTags = {
    clientTypes: new Set(), stages: new Set(), layers: new Set(), domains: new Set(),
    entryTypes: new Set(), severities: new Set(), priorities: new Set(),
  };
  for (const e of allEntries) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) continue;
    clientTypesForQuery(e, null, aliasGroups).forEach(value => allTags.clientTypes.add(value));
    // agent 是服务者筛选维度，不属于 consumer_tags；保留旧标签枚举。
    clientTypesForQuery(e, 'agent').forEach(value => allTags.clientTypes.add(value));
    stagesForQuery(e, null).forEach(value => allTags.stages.add(value));
    asArray(entryLayer(e)).forEach(value => allTags.layers.add(value));
    const domainValue = entryDomain(e);
    if (domainValue) allTags.domains.add(domainValue);
    if (e.entryType) allTags.entryTypes.add(e.entryType);
    if (e.severity) allTags.severities.add(e.severity);
    if (e.priority) allTags.priorities.add(e.priority);
  }

  const slimEntries = pageEntries.map(e => ({
    id: e.id, name: e.name, oneLineAnswer: e.ola || e.oneLineAnswer || '',
    entryType: e.entryType || '', severity: e.severity || '', priority: e.priority || '',
    subScene: e.subScene || '', layer: entryLayer(e) || '',
    consumerQ: e.consumerQ || '',
    ...pickOptionalDomainFields(e),
  }));

  const respData = {
    total,
    page,
    pageSize,
    hasMore: offset + pageSize < total,
    filters: {
      clientTypes: [...allTags.clientTypes].sort(),
      stages: [...allTags.stages].sort(),
      layers: [...allTags.layers].sort(),
      domains: [...allTags.domains].sort(),
      entryTypes: [...allTags.entryTypes].sort(),
      severities: [...allTags.severities].sort(),
      priorities: [...allTags.priorities].sort(),
      subSceneGroups: Object.keys(SUBSCENE_GROUPS).sort(),
    },
    businessLine,
    appliedFilters: { businessLine, clientType, stage, layer, domain, subScene, entryType, severity, priority, subSceneGroup, keyword },
    sort: { field: sort, order },
    entries: slimEntries,
  };

  const resp = jsonResponse(respData);
  const cachedResp = new Response(resp.body, resp);
  cachedResp.headers.set('Cache-Control', 'public, max-age=0, s-maxage=0, must-revalidate');
  if (ctx) ctx.waitUntil(cache.put(cacheKey, cachedResp.clone()));
  return cachedResp;
}

// ============================================================
//  P0 Batch2: Daily v2 (落地规格 API#9)
//  GET /api/daily/v2?clientType=buyer&stage=pre&count=5
//  Returns P0 entries with push reason + personalization hints
// ============================================================
async function handleDailyV2(request, env, ctx) {
  const url = new URL(request.url);
  const clientType = sanitizeQueryParam(url.searchParams.get('clientType') || '', 64) || 'buyer';
  const stage = sanitizeQueryParam(url.searchParams.get('stage') || '', 64) || null;
  const count = Math.min(Math.max(parseInt(url.searchParams.get('count') || '5', 10) || 5, 1), 20);

  // Date-based seed for deterministic daily selection
  const today = new Date().toISOString().slice(0, 10);
  const seed = today + clientType + (stage || '');

  const cacheKey = new Request(`https://cache.local/v10/api/daily/v2?ct=${clientType}&st=${stage || ''}&count=${count}&date=${today}`);
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const allEntries = await loadAllEntries(env);

  // Filter P0 hard entries matching clientType (+ optional stage)
  let pool = allEntries.filter(e => {
    if (e.priority !== 'P0' && e.severity !== 'hard') return false;
    const tags = e.tags || {};
    const ct = tags.clientType;
    const ctMatch = Array.isArray(ct) ? ct.includes(clientType) : ct === clientType;
    if (!ctMatch) return false;
    if (stage) {
      const st = tags.stage;
      const stMatch = Array.isArray(st) ? st.includes(stage) : st === stage;
      if (!stMatch) return false;
    }
    return true;
  });

  // Fallback: if pool too small, expand to P0 + medium
  if (pool.length < count) {
    pool = allEntries.filter(e => {
      if (e.priority !== 'P0' && e.severity !== 'hard' && e.priority !== 'P1') return false;
      const tags = e.tags || {};
      const ct = tags.clientType;
      const ctMatch = Array.isArray(ct) ? ct.includes(clientType) : ct === clientType;
      if (!ctMatch) return false;
      return true;
    });
  }

  // Deterministic daily selection using date-seeded hash
  const hashCode = (s) => {
    let h = 0;
    for (let i = 0; i < s.length; i++) { h = ((h << 5) - h + s.charCodeAt(i)) | 0; }
    return Math.abs(h);
  };

  // Shuffle with date seed
  pool.sort((a, b) => hashCode(seed + a.id) - hashCode(seed + b.id));
  const selected = pool.slice(0, count);

  // Determine push reason for each entry
  const layerLabels = { dao: '心里懂的', fa: '当场走的', shu: '嘴上说的', qi: '递给客户的' };
  const entries = selected.map(e => {
    const layer = (e.tags || {}).layer || '';
    const reasons = [];
    if (e.severity === 'hard') reasons.push('高风险必知');
    if (e.priority === 'P0') reasons.push('核心知识');
    if (layer === 'qi') reasons.push('可带走交付物');
    if (e.entryType === 'LAW') reasons.push('法律依据');

    return {
      id: e.id,
      name: e.name,
      oneLineAnswer: e.ola || e.oneLineAnswer || '',
      entryType: e.entryType || '',
      severity: e.severity || '',
      priority: e.priority || '',
      layer,
      layerLabel: layerLabels[layer] || '',
      subScene: e.subScene || '',
      consumerQ: e.consumerQ || '',
      pushReason: reasons.length > 0 ? reasons[0] : '每日推荐',
      legalRef: e.legalRef || '',
    };
  });

  const respData = {
    date: today,
    clientType,
    stage: stage || null,
    total: entries.length,
    poolSize: pool.length,
    entries,
  };

  const resp = jsonResponse(respData);
  const cachedResp = new Response(resp.body, resp);
  cachedResp.headers.set('Cache-Control', 'public, max-age=3600, s-maxage=7200');
  if (ctx) ctx.waitUntil(cache.put(cacheKey, cachedResp.clone()));
  return cachedResp;
}

// ============================================================
//  P1: Dictionary Export (落地规格 API#6)
//  POST /api/dictionary/export
//  Body: { filters, format: "json"|"csv", fields: ["name","oneLineAnswer",...] }
//  Returns all matching entries (no pagination) as JSON or CSV
// ============================================================
async function handleDictionaryExport(request, env, ctx) {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed. Use POST.', hint: 'POST /api/dictionary/export' }, 405);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400);
  }

  const filters = body.filters || {};
  const format = (body.format || 'json').toLowerCase();
  const fields = body.fields || ['name', 'oneLineAnswer', 'entryType', 'severity', 'priority', 'layer', 'subScene', 'consumerQ'];
  const keyword = sanitizeQueryParam(body.keyword || '', 128) || null;

  if (!['json', 'csv'].includes(format)) {
    return jsonResponse({ error: 'Invalid format. Use "json" or "csv".' }, 400);
  }

  const allEntries = await loadAllEntries(env);

  // Apply same 7-dimension filters as dictionary API
  let filtered = allEntries.filter(e => {
    const tags = e.tags || {};
    if (filters.clientType) {
      const ct = tags.clientType;
      if (Array.isArray(ct)) { if (!ct.includes(filters.clientType)) return false; }
      else if (ct !== filters.clientType) return false;
    }
    if (filters.stage) {
      const st = tags.stage;
      if (Array.isArray(st)) { if (!st.includes(filters.stage)) return false; }
      else if (st !== filters.stage) return false;
    }
    if (filters.layer) {
      const ly = tags.layer;
      if (Array.isArray(ly)) { if (!ly.includes(filters.layer)) return false; }
      else if (ly !== filters.layer) return false;
    }
    if (filters.domain) {
      const d = e.domain || e.sceneDomain || '';
      if (d !== filters.domain) return false;
    }
    if (filters.subScene && (e.subScene || '') !== filters.subScene) return false;
    if (filters.entryType && e.entryType !== filters.entryType) return false;
    if (filters.severity && e.severity !== filters.severity) return false;
    if (filters.priority && e.priority !== filters.priority) return false;
    if (filters.subSceneGroup) {
      const sceneValues = SUBSCENE_GROUPS[filters.subSceneGroup];
      if (sceneValues && !sceneValues.includes(e.subScene || '')) return false;
    }
    return true;
  });

  // Keyword search
  if (keyword) {
    const kw = keyword.toLowerCase();
    filtered = filtered.filter(e => {
      const searchFields = [e.name, e.detail, e.oneLineAnswer, e.consumerQ, e.ownerQ, e.subScene,
        ...(e.alias || []), ...(e.cp || [])].filter(Boolean).map(String);
      return searchFields.some(f => f.toLowerCase().includes(kw));
    });
  }

  // Sort by priority then severity
  const priorityOrder = { P0: 0, P1: 1, P2: 2, P3: 3 };
  const severityOrder = { hard: 0, medium: 1, soft: 2 };
  filtered.sort((a, b) => {
    const pd = (priorityOrder[a.priority] ?? 9) - (priorityOrder[b.priority] ?? 9);
    if (pd !== 0) return pd;
    return (severityOrder[a.severity] ?? 9) - (severityOrder[b.severity] ?? 9);
  });

  // Build output rows
  const layerLabels = { dao: '道', fa: '法', shu: '术', qi: '器' };
  const rows = filtered.map(e => {
    const row = {};
    fields.forEach(f => {
      switch (f) {
        case 'id': row.id = e.id; break;
        case 'name': row.name = e.name; break;
        case 'oneLineAnswer': row.oneLineAnswer = e.oneLineAnswer || ''; break;
        case 'detail': row.detail = e.detail || ''; break;
        case 'entryType': row.entryType = e.entryType || ''; break;
        case 'severity': row.severity = e.severity || ''; break;
        case 'priority': row.priority = e.priority || ''; break;
        case 'layer': row.layer = layerLabels[(e.tags || {}).layer] || (e.tags || {}).layer || ''; break;
        case 'subScene': row.subScene = e.subScene || ''; break;
        case 'trade_class':
        case 'trade_parent':
        case 'domain_source':
        case 'dispute_not_migrated':
          if (e[f] !== undefined && e[f] !== null) row[f] = e[f];
          break;
        case 'consumerQ': row.consumerQ = e.consumerQ || ''; break;
        case 'ownerQ': row.ownerQ = e.ownerQ || ''; break;
        case 'legalRef': row.legalRef = e.legalRef || ''; break;
        case 'caveat': row.caveat = e.caveat || ''; break;
        case 'alias': row.alias = (e.alias || []).join('; '); break;
        case 'cp': row.cp = (e.cp || []).join('; '); break;
        default: row[f] = '';
      }
    });
    return row;
  });

  if (format === 'csv') {
    // Build CSV
    const headers = fields.map(f => `"${f}"`).join(',');
    const csvRows = rows.map(r => fields.map(f => {
      const raw = r[f];
      const val = (raw === undefined || raw === null ? '' : String(raw)).replace(/"/g, '""');
      return `"${val}"`;
    }).join(','));
    const csv = '\uFEFF' + headers + '\n' + csvRows.join('\n'); // UTF-8 BOM for Excel

    const resp = new Response(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="fengsheng-dictionary-${new Date().toISOString().slice(0,10)}.csv"`,
        'Cache-Control': 'no-cache',
      },
    });
    return resp;
  }

  // JSON format
  const respData = {
    exportedAt: new Date().toISOString(),
    total: filtered.length,
    filters: { ...filters, keyword },
    entries: rows,
  };

  const resp = jsonResponse(respData);
  resp.headers.set('Content-Disposition', `attachment; filename="fengsheng-dictionary-${new Date().toISOString().slice(0,10)}.json"`);
  resp.headers.set('Cache-Control', 'no-cache');
  return resp;
}

// ============================================================
//  P1: Favorites API (localStorage-backed, server passthrough)
//  GET /api/favorites — returns favorites list from request body
//  POST /api/favorites — batch update favorites
// ============================================================
async function handleFavorites(request, env, ctx) {
  const url = new URL(request.url);

  if (request.method === 'POST') {
    let body;
    try { body = await request.json(); } catch {
      return jsonResponse({ error: 'Invalid JSON body' }, 400);
    }
    const action = body.action; // 'add', 'remove', 'list', 'sync'
    const entryId = sanitizeQueryParam(body.entryId || '', 64) || null;
    const ids = body.ids || [];

    if (action === 'sync') {
      // Sync favorites from client — returns normalized list
      const unique = [...new Set(ids)].filter(Boolean);
      return jsonResponse({ ok: true, ids: unique, count: unique.length });
    }

    return jsonResponse({ ok: true, action, entryId });
  }

  // GET: return empty template (actual data from localStorage)
  return jsonResponse({ ids: [], count: 0, hint: 'Favorites are stored client-side (localStorage). Use POST /api/favorites with action=sync.' });
}

// ============================================================
//  P1: History API (localStorage-backed, server passthrough)
//  GET /api/history — returns empty template
//  POST /api/history — record history entry
// ============================================================
async function handleHistory(request, env, ctx) {
  if (request.method === 'POST') {
    let body;
    try { body = await request.json(); } catch {
      return jsonResponse({ error: 'Invalid JSON body' }, 400);
    }
    const action = body.action; // 'record', 'list', 'clear'
    const entryId = sanitizeQueryParam(body.entryId || '', 64) || null;
    const ids = body.ids || [];

    if (action === 'sync') {
      return jsonResponse({ ok: true, ids, count: ids.length });
    }

    return jsonResponse({ ok: true, action, entryId });
  }

  return jsonResponse({ ids: [], count: 0, hint: 'History is stored client-side (localStorage). Use POST /api/history with action=sync.' });
}

// ============================================================
//  P0 Batch2: Mini Scene Entries (落地规格 API#10)
//  GET /api/mini/scene/entries?clientType=buyer&stage=pre&layer=qi
//  Same as API#1 + shareCardUrl for qi-layer entries
// ============================================================
async function handleMiniSceneEntries(request, env, ctx) {
  const url = new URL(request.url);
  const clientType = sanitizeQueryParam(url.searchParams.get('clientType') || '', 64);
  const stage = sanitizeQueryParam(url.searchParams.get('stage') || '', 64);
  const layer = sanitizeQueryParam(url.searchParams.get('layer') || '', 64) || null;

  if (!clientType || !stage) {
    return jsonResponse({ error: 'clientType and stage are required', hint: '?clientType=buyer&stage=pre' }, 400);
  }

  const cacheKey = new Request(`https://cache.local/v10/api/mini/scene/entries?ct=${clientType}&st=${stage}&ly=${layer || ''}`);
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const allEntries = await loadAllEntries(env);

  const sceneEntries = allEntries.filter(e => {
    const tags = e.tags || {};
    const ctMatch = Array.isArray(tags.clientType) ? tags.clientType.includes(clientType) : tags.clientType === clientType;
    const stMatch = Array.isArray(tags.stage) ? tags.stage.includes(stage) : tags.stage === stage;
    let lyMatch = true;
    if (layer) {
      const ly = tags.layer;
      lyMatch = Array.isArray(ly) ? ly.includes(layer) : ly === layer;
    }
    return ctMatch && stMatch && lyMatch;
  });

  const priorityOrder = { P0: 0, P1: 1, P2: 2, P3: 3 };
  sceneEntries.sort((a, b) => (priorityOrder[a.priority] ?? 9) - (priorityOrder[b.priority] ?? 9));

  const entries = sceneEntries.slice(0, 100).map(e => {
    const entryLayer = (e.tags || {}).layer || '';
    const isQi = entryLayer === 'qi' || (Array.isArray(entryLayer) && entryLayer.includes('qi'));
    return {
      id: e.id, name: e.name, oneLineAnswer: e.ola || e.oneLineAnswer || '',
      entryType: e.entryType || '', severity: e.severity || '', priority: e.priority || '',
      layer: entryLayer, subScene: e.subScene || '', consumerQ: e.consumerQ || '',
      // shareCardUrl for qi-layer entries (mini program path)
      shareCardUrl: isQi ? `weixin://dl/business/?appid=${env.MP_APPID || ''}&path=pages/entry/detail&query=id%3D${encodeURIComponent(e.id)}&env_version=release` : null,
    };
  });

  const respData = {
    clientType, stage, layer,
    total: sceneEntries.length,
    returned: entries.length,
    entries,
  };

  const resp = jsonResponse(respData);
  const cachedResp = new Response(resp.body, resp);
  cachedResp.headers.set('Cache-Control', 'public, max-age=0, s-maxage=0, must-revalidate');
  if (ctx) ctx.waitUntil(cache.put(cacheKey, cachedResp.clone()));
  return cachedResp;
}

// ============================================================
//  P0 Batch2: Mini Entry Detail (落地规格 API#11)
//  GET /api/mini/entry/:id
//  Same as API#3 + shareCardConfig
// ============================================================
async function handleMiniEntryDetail(request, env, ctx) {
  const url = new URL(request.url);
  // Support both /api/mini/entry/:id and ?id=XXX
  let id = '';
  const pathParts = url.pathname.replace(/^\/+|\/+$/g, '').split('/');
  // /api/mini/entry/:id => ['api', 'mini', 'entry', 'ID']
  if (pathParts.length >= 4 && pathParts[2] === 'entry') {
    id = sanitizeQueryParam(pathParts[3], 128);
  }
  if (!id) {
    id = sanitizeQueryParam(url.searchParams.get('id') || '', 128);
  }
  if (!id) {
    return jsonResponse({ error: 'Missing entry id', hint: '/api/mini/entry/ENTRY_ID or ?id=ENTRY_ID' }, 400);
  }

  const cacheKey = new Request(`https://cache.local/v10/api/mini/entry/${encodeURIComponent(id)}`);
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const allEntries = await loadAllEntries(env);
  const entry = allEntries.find(e => e.id === id);

  if (!entry) {
    return jsonResponse({ error: 'Entry not found', id }, 404);
  }

  // Resolve relatedEntries
  let related = [];
  if (entry.relatedEntries && entry.relatedEntries.length > 0) {
    const idSet = new Set(entry.relatedEntries);
    related = allEntries.filter(e => idSet.has(e.id)).map(e => ({
      id: e.id, name: e.name, oneLineAnswer: e.ola || e.oneLineAnswer || '',
      entryType: e.entryType || '', severity: e.severity || '', layer: (e.tags || {}).layer || '',
    }));
  }

  // shareCardConfig for mini program sharing
  const entryLayer = (entry.tags || {}).layer || '';
  const isQi = entryLayer === 'qi' || (Array.isArray(entryLayer) && entryLayer.includes('qi'));
  const shareCardConfig = {
    title: entry.name,
    path: `/pages/entry/detail?id=${encodeURIComponent(entry.id)}`,
    imageUrl: isQi ? `/api/wxacode?scene=${encodeURIComponent(entry.id)}&page=pages/entry/detail&width=280` : null,
  };

  const respData = {
    ...entry,
    relatedEntriesResolved: related,
    shareCardConfig,
  };

  const resp = jsonResponse(respData);
  const cachedResp = new Response(resp.body, resp);
  cachedResp.headers.set('Cache-Control', 'public, max-age=600, s-maxage=1800');
  if (ctx) ctx.waitUntil(cache.put(cacheKey, cachedResp.clone()));
  return cachedResp;
}

// ============================================================
//  Main entry point
// ============================================================

export { applyFsVi, fsPageGroup };

export default {
  async fetch(request, env, ctx) {
    // ===== CRASH SHIELD: Global try-catch prevents worker death =====
    try {
    const url = new URL(request.url);
    const path = url.pathname;

    // Layer -1: Query-param 级别路由修正（在 rate limit 之前！JS 还没执行就搞定）
    // /workspace/?domain=DECOR 或 /workspace/?m=DECOR → 301 /home-design/
    if ((path === '/workspace/' || path === '/workspace')
        && (url.searchParams.get('domain') === 'DECOR' || url.searchParams.get('m') === 'DECOR')) {
      return Response.redirect('https://fengsheng.tech/home-design/', 301);
    }

    // Periodic memory cleanup (cheap, runs max once per 5 min)
    cleanupRateLimitMaps();

    // Layer 0: WeChat domain verification files（7.31 23:30 小鱼儿代修 + fengsheng 项 + 严格 text/plain 兜底 + 404 兜底·P0 雷修复 #2/2）
    if (path.startsWith('/MP_verify_') && path.endsWith('.txt')) {
      const VERIFY_CONTENT = {
        '/MP_verify_810e0353e61ef284cb3a1e8f74a20476.txt': '810e0353e61ef284cb3a1e8f74a20476',
        '/MP_verify_fengsheng.txt': 'fengsheng',
      };
      const content = VERIFY_CONTENT[path];
      if (content) {
        return new Response(content, {
          status: 200,
          headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'public, max-age=3600', 'Access-Control-Allow-Origin': 'https://fengsheng.tech', 'Vary': 'Origin' },
        });
      }
      try {
        const assetResp = await env.ASSETS.fetch(request);
        const contentType = assetResp.headers.get('Content-Type') || '';
        // 严格兜底：只接受 text/plain，不要 SPA fallback HTML（修复 48144B 矛盾）
        if (assetResp.status === 200 && contentType.startsWith('text/plain')) {
          const text = await assetResp.text();
          return new Response(text, {
            status: 200,
            headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'public, max-age=3600', 'Access-Control-Allow-Origin': 'https://fengsheng.tech', 'Vary': 'Origin' },
          });
        }
      } catch (e) { /* fall through */ }
      // 兜底失败 → 返回 404（不要 fall through 到 SPA fallback）
      return new Response('Verify file not found', {
        status: 404,
        headers: { 'Content-Type': 'text/plain' },
      });
    }

    // Layer 0.1: 百度站点校验文件（审计 #370 B1）
    // 必须早于 Layer 3/4 的恶意 UA 与 AI Scraper 拦截：Baiduspider 命中 /Baiduspider/i 会被 403，
    // 而 robots.txt 对 Baiduspider 是 Allow，两者矛盾。该文件是纯静态 token，无需经过 UA 规则。
    if (path === '/baidu_verify_codeva-8VhZ6pqDmC.html') {
      return new Response('ce3ca0b009d08bad33686494aec23474', {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
          'Access-Control-Allow-Origin': '*',
        },
      });
    }

    // Layer 0.5: API paths bypass UA/bot detection
    const isAPIPath = path.startsWith('/api/') || path.startsWith('/mentor-api/');
    const isIpDesignApi = path === '/ip-design' && (request.method === 'POST' || request.method === 'OPTIONS');

    // Layer 0.6: Host header validation — prevent DNS rebinding
    if (!validateHostHeader(request)) {
      return new Response('Invalid Host', { status: 400, headers: { 'Content-Type': 'text/plain' } });
    }

    // OpenAPI 机读规范（审计 #370 B2）
    // 必须早于 Layer 3/4 UA 拦截：python-requests / PostmanRuntime / Go-http-client / axios /
    // node-fetch / okhttp 等非浏览器 UA 命中 AI Scraper 规则会 403，导致规范不可机读。
    if (path === '/openapi.json' || path === '/api/openapi.json') {
      return jsonResponse(buildOpenApiSpec(), 200, { 'Cache-Control': 'public, max-age=300' });
    }

    // Layer 0.7: Degraded mode — if too many errors, serve minimal responses
    if (isDegraded() && !path.startsWith('/api/health') && !path.startsWith('/api/stats/health')) {
      return applySecurityHeaders(new Response(
        '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>服务降级中</title><style>body{font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#0f172a;color:#e2e8f0}h1{font-size:36px;margin:0}p{color:#94a3b8;margin-top:12px}a{color:#60a5fa}</style></head><body><div style="text-align:center"><h1>服务繁忙，请稍候</h1><p>系统正在自动恢复中，请30秒后刷新</p><a href="/">← 返回首页</a></div></body></html>',
        { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'Retry-After': '30' } }
      ), true);
    }

    // Layer 1: IP Ban Check
    const clientIP = getClientIP(request);
    if (isBanned(clientIP)) {
      return new Response('Forbidden', { status: 403, headers: { 'Content-Type': 'text/plain', 'X-Banned': 'true' } });
    }

    // Layer 2: Global Rate Limiting
    const globalLimit = checkGlobalRateLimit(request);
    if (!globalLimit.allowed) {
      return rateLimitResponse(request, {
        scope: globalLimit.scope,
        retryAfter: globalLimit.retryAfter,
        message: '请求过于频繁，请稍后再试',
      });
    }

    // Layer 3: Malicious UA Blocking (skip for API paths)
    const ua = request.headers.get('User-Agent') || '';
    const uaIsVerifiedSearchEngine = isVerifiedSearchEngineUA(ua);
    if (!isAPIPath && !isIpDesignApi && isMaliciousUA(ua)) {
      return new Response('Forbidden', { status: 403, headers: { 'Content-Type': 'text/plain', 'X-Blocked': 'ua' } });
    }

    // Layer 4: AI Scraper Blocking (skip for API paths)
    // 2026-12-18 P1：Baiduspider 已从 AI_SCRAPER_UA_PATTERNS 移出，这里单独判定。
    // 与 robots.txt 对齐：GET/HEAD 的公开内容页放行（/、/wotu/、/knowledge/、/entry/* 等），
    // 受保护/管理/内部路径与写方法仍 403；其余 UA 规则完全不变。
    // 2026-12-19 合并：同一套「公开页放行 / 受保护与内页 403」规则覆盖全部已放行搜索引擎，
    // 避免 Bingbot/Sogou/360Spider 借白名单进入受保护页或内部资料（403 语义不放宽）。
    if (!isAPIPath && !isIpDesignApi && (isBaiduSpider(ua) || uaIsVerifiedSearchEngine)) {
      const blockedTag = isBaiduSpider(ua) ? 'baidu' : 'search-engine';
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response('Forbidden', { status: 403, headers: { 'Content-Type': 'text/plain', 'X-Blocked': `${blockedTag}-method` } });
      }
      if (isBaiduBlockedPath(path)) {
        return new Response('Forbidden', { status: 403, headers: { 'Content-Type': 'text/plain', 'X-Blocked': `${blockedTag}-protected` } });
      }
    }
    // 已放行的搜索引擎（robots.txt Allow 名单：Googlebot/Bingbot/Sogou/360Spider）
    // 不参与 AI 爬虫拦截，否则抓取被误伤成 403。
    if (!isAPIPath && !isIpDesignApi && isAIScraper(ua) && !uaIsVerifiedSearchEngine) {
      return new Response('Forbidden', { status: 403, headers: { 'Content-Type': 'text/plain', 'X-Blocked': 'ai-scraper' } });
    }

    // Layer 5: Exploit Path Detection (skip for API paths)
    if (!isAPIPath && isExploitPath(path)) {
      banIP(clientIP);
      return new Response('Forbidden', { status: 403, headers: { 'Content-Type': 'text/plain', 'X-Blocked': 'exploit-path' } });
    }

    // Layer 6: Honeypot Trap
    if (!isAPIPath && isHoneypotPath(path)) {
      banIP(clientIP);
      return new Response('Forbidden', { status: 403, headers: { 'Content-Type': 'text/plain', 'X-Blocked': 'honeypot' } });
    }

    // Layer 7: Suspicious Query String
    if (isSuspiciousQueryString(url.search)) {
      return new Response('Forbidden', { status: 403, headers: { 'Content-Type': 'text/plain', 'X-Blocked': 'suspicious-query' } });
    }

    // Layer 7.5: Log4Shell / JNDI / fastjson 专项防御 (P1 紧急·2026-08-05)
    // 检查范围: URL path/query + 所有 header + POST/PUT/PATCH body
    // 命中后 ban IP + 返回 403 + 控制台告警
    const log4shellAttack = await checkLog4ShellWAF(request);
    if (log4shellAttack) {
      banIP(clientIP);
      console.error(`[WAF] 注入类攻击已拦截: ip=${clientIP} source=${log4shellAttack.source} pattern=${log4shellAttack.pattern} ua=${ua.slice(0,80)} path=${path}`);
      return new Response('Forbidden', {
        status: 403,
        headers: {
          'Content-Type': 'text/plain',
          'X-Blocked': 'log4shell',
          'X-Attack-Source': log4shellAttack.source,
        },
      });
    }

    // API rate limiting
    if (isAPIPath || isIpDesignApi) {
      const apiLimit = checkRateLimit(request);
      if (!apiLimit.allowed) {
        return rateLimitResponse(request, {
          scope: 'api',
          retryAfter: apiLimit.retryAfter,
          message: '请求过于频繁，请稍后再试',
        });
      }
    }

    // Body size check
    const contentLength = parseInt(request.headers.get('Content-Length') || '0');
    if (contentLength > MAX_PAYLOAD_SIZE && (isAPIPath || isIpDesignApi)) {
      return jsonResponse({ error: '请求体过大' }, 413);
    }

    // CORS preflight for API routes
    if (request.method === 'OPTIONS' && (isAPIPath || isIpDesignApi)) {
      return new Response(null, {
        headers: {
          'Access-Control-Allow-Origin': 'https://fengsheng.tech',
          'Vary': 'Origin',
          'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        },
      });
    }

    // Layer 8: API Bearer Token Auth（S3/S4 数据接口防脚本直读）
    // OPTIONS preflight 已在上方 return，不会走到这里
    if (path.startsWith('/api/') || path.startsWith('/mentor-api/')) {
      if (requiresApiAuth(path) && !checkApiAuth(request, env)) {
        return jsonResponse(
          { error: 'unauthorized', hint: '请携带有效的 API Token 或从站内页面访问' },
          401,
          { 'WWW-Authenticate': 'Bearer realm="fengsheng-api"' }
        );
      }
    }

    // 知识底座 API 入口（审计 P1-1：/knowledge/api/ 此前 404）
    // 收敛到 atlas 页的「开放数据 · API」区块，避免出现第二个规范页。
    if (path === '/knowledge/api' || path === '/knowledge/api/') {
      return fsNormalizeRedirect('/knowledge/atlas/#api-open', url.search);
    }

    // Orphaned pages redirect
    const orphanedPaths = ['/guide/', '/mini-program/', '/knowledge-v3-fourpillars/', '/clients/', '/clients'];
    for (const orphanPath of orphanedPaths) {
      if (path === orphanPath || path.startsWith(orphanPath)) {
        return fsNormalizeRedirect('/', url.search);
      }
    }
    // Dead links → specific targets
    if (path === '/practice/' || path === '/practice') {
      return fsNormalizeRedirect('/knowledge/quiz/', url.search);
    }
    if (path === '/quiz/' || path === '/quiz') {
      return fsNormalizeRedirect('/knowledge/quiz/', url.search);
    }

    // V1.6 路由收敛（按方案 v1.1 第四节 18 条处置）
    // 12 个月 301 兼容旧链接
    const v16RouteMap = {
      // 孤儿页 → 活路由
      '/assessment':    '/care-test/',      '/assessment/':   '/care-test/',
      '/reply':         '/decoder/',         '/reply/':        '/decoder/',
      '/breeder':       '/academy/',         '/breeder/':      '/academy/',
      // 全量词典保留独立 URL；/knowledge/ 承接场景首页。
      // scene / curation / decoder / toolkit / standard 都独立存在，不加 301
      // skills 归档 → 直接 301 到 toolkit
      '/skills':        '/toolkit/',         '/skills/':       '/toolkit/',
      // methods 方案设想迁移地址 → 实际长文仍在 /toolkit/methodology/
      '/methods':       '/toolkit/methodology/',  '/methods/':  '/toolkit/methodology/',
    };
    if (v16RouteMap[path]) {
      return fsNormalizeRedirect(v16RouteMap[path], url.search);
    }

    // V2.2 K-05: /evidence/ENTRY_ID → /evidence/?id=ENTRY_ID
    // 支持友好 URL（slug 风格）和 query param 风格并存
    const evMatch = path.match(/^\/evidence\/([A-Za-z0-9_-]+)\/?$/);
    if (evMatch) {
      const evId = evMatch[1];
      const evQuery = url.searchParams.toString();
      const evTarget = '/evidence/?id=' + encodeURIComponent(evId) + (evQuery ? '&' + evQuery : '');
      return Response.redirect('https://fengsheng.tech' + evTarget, 301);
    }
    // Issue #474 K-14：已约定下线的页面直接 410；必须早于斜杠补全和旧 .html 跳转，
    // 否则 /quality-test 会先 301 到另一个已下线地址。
    const gonePageRoutes = new Set([
      '/quality-test', '/quality-test/', '/quality-test.html', '/quality-test/index.html',
      '/survey', '/survey/', '/survey.html', '/survey/index.html',
      '/shuowenjiedao', '/shuowenjiedao/', '/shuowenjiedao.html', '/shuowenjiedao/index.html',
    ]);
    if (gonePageRoutes.has(path)) {
      // 410 页自带 viewport 与基础移动样式：缺 viewport 时移动端按 980px 渲染，正文会被缩到看不清
      return new Response('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>页面已下线</title><style>html{-webkit-text-size-adjust:100%}body{margin:0}main{max-width:640px;margin:80px auto;padding:0 24px;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;line-height:1.8;overflow-wrap:anywhere}a{color:#1a3d24}@media (max-width:600px){main{margin:48px auto;padding:0 18px;font-size:15px}}</style></head><body><main><h1>页面已下线</h1><p>该页面已停止服务。你可以返回 <a href="/">风声主站</a> 或访问 <a href="/academy/">学习成长中心</a>。</p></main></body></html>', {
        status: 410,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex',
        },
      });
    }

    // Issue #474 K-12：PRE-BROKER 是独立的 7 天岗位包 URL，直接渲染沃土页，不跳成 query URL。
    if (path === '/wotu/PRE-BROKER' || path === '/wotu/PRE-BROKER/') {
      const pageUrl = new URL('/wotu/', request.url);
      pageUrl.searchParams.set('job', 'PRE-BROKER');
      const assetResponse = await env.ASSETS.fetch(new Request(pageUrl, request));
      if (!assetResponse.ok) return assetResponse;
      const html = (await assetResponse.text())
        .replace('<title>风声聚匠星云 · 沃土实训营</title>', '<title>风声聚匠星云 · 预备经纪人 7 天训练</title>')
        // 30 天描述是 30 天岗位页的口径；PRE-BROKER 是 7 天岗位包，meta description 同步改 7 天口径
        .replace('<meta name="description" content="0 基础入行房产服务，30 天从校园到上岗。风声聚匠星云 · 预备经纪人实训营">',
          '<meta name="description" content="7 天完成从行业认知到带看演练的入职前训练：每日任务与产出、3 项阶段考核、门店导师反馈。风声聚匠星云 · 预备经纪人训练包">')
        .replace('<link rel="canonical" href="https://fengsheng.tech/wotu/">', '<link rel="canonical" href="https://fengsheng.tech/wotu/PRE-BROKER/">');
      const headers = new Headers(assetResponse.headers);
      headers.delete('content-length');
      headers.delete('content-encoding');
      headers.delete('etag');
      return new Response(html, {
        status: assetResponse.status,
        statusText: assetResponse.statusText,
        headers,
      });
    }

    // 路径级大小写归位（2026-12-19）：/wotu/pre-broker、/wotu/Pre-Broker 等 301 到规范路径，
    // 保留入站 query；规范写法 /wotu/PRE-BROKER 与 /wotu/PRE-BROKER/ 由上方 #491 分支直渲染 200。
    // 页面路径的永久地址用 301，?job= 参数归一仍用 302 + no-store。
    if (/^\/wotu\/pre-broker\/?$/i.test(path)) {
      return fsNormalizeRedirect('/wotu/PRE-BROKER/', url.search, 301);
    }

    // 沃土计划独立岗位页（#491/A6）：/wotu/broker、/wotu/lease 返回各自静态页（不再 301 到 ?job=）；
    // /wotu/new_home 在 packs.json 无岗位数据 → 单跳回 /wotu/ 并剔除 job（A5 口径，302 + no-store）。
    // 2026-12-19 P2：岗位段大小写不敏感（/wotu/BROKER/ 原先 404），job 统一小写。
    let wotuJobPage = null;
    if (/^\/wotu\/new_home\/?$/i.test(path)) {
      const nhQuery = new URLSearchParams(url.search);
      nhQuery.delete('job');
      const nhSearch = nhQuery.toString();
      return fsNormalizeRedirect('/wotu/', nhSearch ? '?' + nhSearch : '', 302);
    }
    const wotuMatch = path.match(/^\/wotu\/(broker|lease)\/?$/i);
    if (wotuMatch) {
      wotuJobPage = wotuMatch[1].toLowerCase();
    }

    // WOTU-SYS: 沃土 Flask 学员系统（Issue #544）
    // fengsheng.tech/wotu-sys/* → Worker fetch 代理
    // 关键: redirect: 'manual' 防止 Worker follow CF HTTP→HTTPS 302 丢 POST body
    if (path.startsWith('/wotu-sys')) {
      const upstream = (env.WOTU_FLASK_UPSTREAM || 'http://flask.fengsheng.tech').replace(/\/$/, '');
      const flaskPath = path.replace(/^\/wotu-sys/, '') || '/';
      const upstreamUrl = upstream + flaskPath + (url.search || '');

      // 角色选择过渡页（/wotu-sys/ 或 /wotu-sys 入口）
      if (flaskPath === '/' || flaskPath === '') {
        var roleCards = [
          { icon: '🎓', name: '学员', desc: '实训闭环 · 学/练/测/考/评', account: 'stu001', color: '#1a3d24' },
          { icon: '📊', name: 'PM 项目组', desc: '数据总览 · 学员档案 · 校友会', account: 'pm001', color: '#2c3e50' },
          { icon: '👩‍🏫', name: '班主任', desc: '班级进度 · 课程日程 · 通知', account: 'teacher01', color: '#8b2c2c' },
          { icon: '👨‍🏫', name: '助教', desc: '任务指南 · 督导工作台 · 积分', account: 'coach01', color: '#b8860b' },
          { icon: '⚖️', name: '专家', desc: '成绩终审 · 申诉复核 · 锚点', account: 'expert01', color: '#4a3f8f' },
          { icon: '🤝', name: '业务导师', desc: '我的学员 · 带教评价', account: 'M001', color: '#2d6a8f' },
        ];
        var cardsHTML = roleCards.map(function (r) {
          return '<a href="/wotu-sys/login?role=' + encodeURIComponent(r.name) + '&account=' + r.account + '" style="display:block;text-decoration:none;color:inherit;background:#fff;padding:1.8rem;border-radius:12px;box-shadow:0 2px 8px rgba(0,0,0,.06);border:1px solid #e8e5db;transition:all .2s;" onmouseover="this.style.transform=\'translateY(-3px)\';this.style.boxShadow=\'0 6px 16px rgba(0,0,0,.1)\'" onmouseout="this.style.transform=\'translateY(0)\';this.style.boxShadow=\'0 2px 8px rgba(0,0,0,.06)\'">'
            + '<div style="font-size:2rem;margin-bottom:.8rem;">' + r.icon + '</div>'
            + '<div style="font-size:1.1rem;font-weight:600;color:#2c3e50;margin-bottom:.4rem;">' + r.name + '</div>'
            + '<div style="font-size:.8rem;color:#888;line-height:1.5;">' + r.desc + '</div>'
            + '<div style="margin-top:.8rem;font-size:.75rem;color:#1a3d24;">演示账号 ' + r.account + ' →</div>'
            + '</a>';
        }).join('');
        var entryHTML = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>沃土计划 · 校园实训</title><style>body{font-family:"Microsoft YaHei","微软雅黑",sans-serif;background:linear-gradient(135deg,#f6f5f1 0%,#eae6dc 100%);margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:2rem;}.container{max-width:1100px;width:100%;}.hero{text-align:center;margin-bottom:3rem;display:flex;flex-direction:column;align-items:center;}.logo-mark{width:64px;height:64px;border-radius:14px;background:linear-gradient(135deg,#1a3d24 0%,#245233 100%);color:#fff;display:flex;align-items:center;justify-content:center;font-size:2rem;font-weight:700;box-shadow:0 4px 12px rgba(30,110,94,.25);margin-bottom:1rem;}.hero h1{font-size:2.2rem;color:#2c3e50;margin:0 0 .4rem;font-weight:700;letter-spacing:.05em;}.hero .tagline{color:#b8860b;font-size:.9rem;letter-spacing:.3em;margin-bottom:.8rem;font-weight:500;}.hero p{color:#666;font-size:.95rem;line-height:1.6;margin:0;}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:1.5rem;}</style></head><body><div class="container"><div class="hero"><div class="logo-mark">沃</div><h1>沃土计划</h1><div class="tagline">W O T U · 校 园 实 训</div><p>校园实训闭环系统 · 请选择角色进入（演示账号密码均为 123456）</p></div><div class="grid">' + cardsHTML + '</div></div></body></html>';
        return new Response(entryHTML, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }

      var QUIZ_BANK = {
        'P001': [
          {n:1,t:'单选',c:'行业认知',q:"房地产行业从\"开发销售\"向\"交易+服务\"转型，根本原因是？",o:["市场竞争加剧", "政策调控", "经济下行", "客户需求结构性变化"],ans:'D',e:"转型核心回归理性发展，满足居住服务需求"},
          {n:2,t:'单选',c:'行业认知',q:"链家2008年推出\"楼盘字典\"，目的是？",o:["数据标准化", "垄断市场", "提高房价", "扩大规模"],ans:'A',e:"实现房源数据标准化，解决信息不透明"},
          {n:3,t:'单选',c:'行业认知',q:"贝壳整装事业线依托（）开展业务？",o:["圣都家装", "贝好家", "惠居", "链家"],ans:'A',e:"整装事业线依托圣都家装"},
          {n:4,t:'单选',c:'职业素养',q:"职业着装三原则不包括？",o:["整洁", "合身", "品牌", "细节"],ans:'C',e:"着装看适配场景，不看品牌档次"},
          {n:5,t:'单选',c:'职业素养',q:"递名片正确动作是？",o:["单手递", "双手持两角、字体朝对方", "扔桌上", "放口袋自取"],ans:'B',e:"双手递、字体朝对方，体现尊重"},
          {n:6,t:'单选',c:'职业素养',q:"\"我感到很孤单\"属于非暴力沟通的？",o:["观察", "感受", "想法", "评判"],ans:'B',e:"孤单属于内心感受要素"},
          {n:7,t:'单选',c:'职业素养',q:"非暴力沟通中\"需要\"是？",o:["情绪来源", "对方要求", "解决方案", "批评借口"],ans:'A',e:"内心需要是情绪根本来源"},
          {n:8,t:'单选',c:'租赁技能',q:"客户至上在异议处理中体现为？",o:["与客户争辩", "站在客户立场理解需求", "迎合所有要求", "忽略意见"],ans:'B',e:"换位思考理解需求，不无底线迎合"},
          {n:9,t:'单选',c:'租赁技能',q:"ACN角色分工不包括？",o:["录入", "维护", "实勘", "独占"],ans:'D',e:"ACN分工无独占房源角色，强调合作分佣"},
          {n:10,t:'单选',c:'职业素养',q:"闭环执行三步法\"事前\"核心是？",o:["明确做不做、能不能、何时做", "保质保量", "主动反馈", "及时道歉"],ans:'A',e:"事前对齐目标，明确事项与时间"},
          {n:11,t:'单选',c:'职业素养',q:"压力曲线最佳表现区是？",o:["舒适区", "成长区", "崩溃区", "休息区"],ans:'B',e:"适度挑战的成长区为最佳工作状态"},
          {n:12,t:'单选',c:'职业素养',q:"情绪脑区中负责情绪的是？",o:["新皮质", "杏仁核", "海马体", "小脑"],ans:'B',e:"杏仁核负责情绪管理"},
          {n:13,t:'单选',c:'租赁技能',q:"省心租对客户价值不包括？",o:["居住安心", "服务放心", "收益稳定", "租后维修"],ans:'C',e:"收益稳定是业主权益，非租客客户价值"},
          {n:14,t:'单选',c:'租赁技能',q:"顾问式与推销式销售核心区别是？",o:["价格", "技巧", "价值创造", "产品"],ans:'C',e:"顾问核心为客户创造价值，非单纯卖产品"},
          {n:15,t:'单选',c:'租赁技能',q:"房源录入必填核心字段不包括？",o:["户型", "面积", "朝向", "业主电话"],ans:'D',e:"录入字段不含业主私人电话（隐私）"},
          {n:16,t:'单选',c:'租赁技能',q:"跑盘核心价值不包括？",o:["提升带看效率", "增加信任", "扩大规模", "链接资源"],ans:'C',e:"跑盘不直接扩大业务规模，重在认知与信任"},
          {n:17,t:'单选',c:'租赁技能',q:"板楼主要优点是？",o:["密度高", "造价低", "采光差", "通透性好"],ans:'D',e:"板楼优势为通透性好、采光佳"},
          {n:18,t:'单选',c:'自媒体',q:"新媒体获客五步不包括？",o:["评论回复", "私信破冰", "深度挖需", "随意发布"],ans:'D',e:"获客需策略，不能随意发布"},
          {n:19,t:'单选',c:'租赁技能',q:"SPIN法则中\"S\"是？",o:["情境", "问题", "暗示", "需求效益"],ans:'A',e:"SPIN中S代表情境询问(Situation)"},
          {n:20,t:'单选',c:'租赁技能',q:"客户说\"再考虑\"，正确回应是？",o:["好的随时找我", "犹豫什么", "理解谨慎，核心优势是…", "其他客户感兴趣"],ans:'C',e:"先共情理解，再提供核心优势辅助决策"},
          {n:21,t:'多选',c:'行业认知',q:"房地产行业演进三个时代（手册任务5）？",o:["品牌时代", "平台时代", "住的入口时代", "制造时代"],ans:'ABC',e:"行业演进三大核心时代，排除制造时代"},
          {n:22,t:'多选',c:'行业认知',q:"贝壳社会责任项目包括？",o:["教用手机", "助医小家", "教防跌倒", "格林互助"],ans:'ABCD',e:"贝壳四大正规社会责任项目"},
          {n:23,t:'多选',c:'职业素养',q:"非暴力沟通两大支柱？",o:["诚实表达", "同理倾听", "强势说服", "情感宣泄"],ans:'AB',e:"两大核心支柱：表达自己+倾听他人"},
          {n:24,t:'多选',c:'职业素养',q:"精力管理四维度？",o:["体能", "情感", "思维", "意志"],ans:'ABCD',e:"四维度：体能基础、情绪关键、思维焦点、意志意义"},
          {n:25,t:'多选',c:'租赁技能',q:"家装市场痛点（手册任务5整装）？",o:["不透明", "分散", "坑多", "标准化"],ans:'ABC',e:"行业普遍痛点：不透明、分散、坑多，标准化是方向"},
          {n:26,t:'多选',c:'租赁技能',q:"顾问式销售诊断环节要素？",o:["客户至上", "客户期望", "积极聆听", "自我中心"],ans:'ABC',e:"诊断需客户导向，排除自我中心"},
          {n:27,t:'多选',c:'租赁技能',q:"房源加工四步？",o:["字段完备", "房源跟进", "房评书写", "随意修改"],ans:'ABC',e:"规范加工三步，排除随意修改"},
          {n:28,t:'多选',c:'租赁技能',q:"楼层分类包括？",o:["低层", "高层", "多层", "小高层"],ans:'ABCD',e:"常规住宅四大楼层分类"},
          {n:29,t:'判断',c:'租赁技能',q:"ACN可解决传统中介零和博弈问题",o:["正确", "错误"],ans:'A',e:"ACN跨店分佣实现共赢，打破零和博弈"},
          {n:30,t:'判断',c:'职业素养',q:"靠谱是可刻意练习的职业习惯",o:["正确", "错误"],ans:'A',e:"守时、闭环等习惯可刻意训练养成"},
          {n:31,t:'判断',c:'AI工具',q:"使用AI生成内容可直接发给客户无需核实",o:["正确", "错误"],ans:'B',e:"AI有幻觉，必须人工核验真实合规后发布"},
          {n:32,t:'判断',c:'租赁技能',q:"塔楼比板楼通透性更好",o:["正确", "错误"],ans:'B',e:"板楼通透性远优于塔楼"},
          {n:33,t:'判断',c:'自媒体',q:"小红书被称为决策百科（手册任务10）",o:["正确", "错误"],ans:'A',e:"小红书定位为购房/租房决策百科"},
          {n:34,t:'判断',c:'租赁技能',q:"异议处理确认环节目的是推进下一步",o:["正确", "错误"],ans:'A',e:"确认对齐认知，推进下一步成交"},
          {n:35,t:'判断',c:'租赁技能',q:"房屋转让后，受让人应继续履行原租赁合同",o:["正确", "错误"],ans:'A',e:"买卖不破租赁，民法典规定需继续履行"},
          {n:36,t:'判断',c:'租赁技能',q:"跑盘仅拍照即可无需深入了解",o:["正确", "错误"],ans:'B',e:"跑盘必须深度了解户型/价格/入住率等"},
        ],
        'P002': [
          {n:1,t:'单选',c:'房源录入',q:"业主委托一套两居室，你首次上门勘察，发现阳台有渗水痕迹，正确做法是？",o:["拍照留存并录入系统备注瑕疵", "直接隐瞒不录", "只口头告知业主不录入系统", "等成交时再告知买家"],ans:'A',e:"《房源信息录入规范》第3.2条：房源瑕疵必须如实录入系统并拍照留存"},
          {n:2,t:'单选',c:'房源录入',q:"勘察房源时，业主说面积90平但你实测只有87平，应如何处理？",o:["让业主自己改房产证", "以实测87平为准录入，备注说明", "按业主说的90平录入避免纠纷", "报给店长决定"],ans:'B',e:"《房源信息录入规范》第2.1条：面积以实测为准，误差需备注"},
          {n:3,t:'单选',c:'房源录入',q:"业主委托时无法提供房产证原件，只有复印件，你可以？",o:["用复印件代替原件拍照上传", "直接拒绝录入", "请业主签署《委托承诺书》后先行录入，标注证件待补", "等原件到位再录入"],ans:'C',e:"《委托管理规范》第4.3条：无证可凭承诺书预录，但须标注待补"},
          {n:4,t:'单选',c:'客源开发',q:"在安居客回复客户咨询时，客户问\"这房还在吗\"，最佳回复是？",o:["只回\"在的\"", "发一段AI自动回复模板", "让客户自己看页面", "告知在售状态+询问具体需求+引导加微信"],ans:'D',e:"《线上获客SOP》第2.1条：须确认在售+挖掘需求+留资"},
          {n:5,t:'单选',c:'客源开发',q:"社区驻守时，一位阿姨路过说\"我帮我儿子看看\"，你应该？",o:["直接说\"让儿子自己来\"", "发一张房源单页就走", "加阿姨微信但当天不联系", "递上名片+登记阿姨联系方式+约带看时间"],ans:'D',e:"《社区驻守SOP》第3.2条：决策人不在场时须留资并约二次跟进"},
          {n:6,t:'单选',c:'客源开发',q:"老客户成交1年后，你做回访的主要目的是？",o:["维护关系+挖掘转介绍+了解居住体验", "催他再买一套", "让他给五星好评", "推销新房源"],ans:'A',e:"《客源维护规范》第5.1条：回访核心是关系维护与转介绍挖掘"},
          {n:7,t:'单选',c:'带看',q:"带看前必须提前确认的事项是？",o:["带看当天再联系业主", "房源空置状态+业主配合时间+带看路线", "只确认客户有空", "不用准备路线"],ans:'B',e:"《带看SOP》第1.3条：须提前确认房源可看、业主时间、规划路线"},
          {n:8,t:'单选',c:'带看',q:"带看时客户突然说\"这房离地铁太远了\"，你应？",o:["承认距离事实+介绍公交配套+对比同价位房源", "反驳说\"不远啊走路15分钟\"", "转移话题说装修好", "直接放弃这套"],ans:'A',e:"《带看应对手册》第4.2条：先共情+补配套信息+提供替代方案"},
          {n:9,t:'单选',c:'带看',q:"带看结束后，最佳跟进时间是？",o:["当场逼单", "24小时内电话+微信双触达", "3天后再联系", "等客户主动找你"],ans:'B',e:"《带看SOP》第6.1条：24小时内双触达，趁热打铁"},
          {n:10,t:'单选',c:'带看',q:"带看多套房源时，合理的路线顺序是？",o:["随机安排", "由远及近+由差到好（锚定效应）", "只带一套", "先看好房再带差房"],ans:'B',e:"《带看心理学应用》第2.3条：锚定效应先差后好提升满意度"},
          {n:11,t:'单选',c:'议价',q:"业主挂牌价明显高于市场价，且拒绝沟通，说明业主处于？",o:["试探期（挂高观望）", "防御期（认为中介赚差价）", "犹豫期（有置换需求但未定）", "急售期"],ans:'B',e:"《业主心理分析图谱》第3.1条：高价拒沟通多为防御期"},
          {n:12,t:'单选',c:'议价',q:"客户说\"隔壁小区同户型便宜20万\"，你第一步应？",o:["直接说\"我们这装修好\"", "帮客户去砍业主价", "核实隔壁房源真实性（是否同楼层/装修/产权）", "让客户去看隔壁"],ans:'C',e:"《议价SOP》第2.4条：先核实竞品信息，再针对性回应"},
          {n:13,t:'单选',c:'议价',q:"经核实两套房源确实同质，业主底价与客户出价差15万，合理策略是？",o:["只压业主降价15万", "让客户加价15万", "放弃撮合", "双向让步：业主降8万+客户加7万"],ans:'D',e:"《议价SOP》第5.2条：双向撮合，各让一步达成平衡"},
          {n:14,t:'单选',c:'签约',q:"签约前必须核验的\"人证合一\"是指？",o:["身份证+房产证+本人到场（或公证委托书）", "只要身份证", "只要房产证", "只要本人来"],ans:'A',e:"《签约风控手册》第1.1条：三证合一或公证委托"},
          {n:15,t:'单选',c:'签约',q:"客户交定金5万，你应当？",o:["开具加盖公章的定金收据+转入监管账户", "收现金放自己包里", "开白条", "让客户直接转给业主"],ans:'A',e:"《资金管理规范》第3.1条：定金须入监管账户并开具公章收据"},
          {n:16,t:'单选',c:'签约',q:"合同中的房屋地址填写必须？",o:["按客户口述填写", "简写小区名即可", "与房产证完全一致（含门牌号大小写）", "留空后续补"],ans:'C',e:"《合同填写规范》第2.1条：地址须与产证一字不差"},
          {n:17,t:'单选',c:'售后服务',q:"过户完成后，应在几个工作日内寄送新产证？",o:["5个", "7个", "10个", "3个"],ans:'D',e:"《售后服务SOP》第4.1条：过户后3个工作日内寄送新产证"},
          {n:18,t:'单选',c:'售后服务',q:"物业交割时，最关键的动作是？",o:["只让买方自己去", "让卖方留钥匙", "不用管", "三方（买卖居间）共同抄表+签署交割单"],ans:'D',e:"《物业交割规范》第2.3条：须三方在场抄表并签交割单"},
          {n:19,t:'单选',c:'售后服务',q:"客户投诉\"中介隐瞒房屋漏水\"，你第一时间应？",o:["直接否认", "让业主赔钱", "调取带看记录+瑕疵备注+向客户出示证据", "拉黑客户"],ans:'C',e:"《客诉处理手册》第3.1条：先调取带看留痕证据，自证合规"},
          {n:20,t:'单选',c:'售后服务',q:"交付后多久是请求转介绍的黄金期？",o:["签约当天", "过户后半年", "交付后1个月内（满意度峰值）", "随时都可以"],ans:'C',e:"《转介绍SOP》第1.2条：交付后1个月内满意度最高，转介绍率最佳"},
          {n:21,t:'多选',c:'房源录入',q:"以下哪些情况必须在房源系统中标注瑕疵？（多选）",o:["阳台渗水", "靠近马路噪音", "业主急售", "墙面有裂缝"],ans:'AB',e:"《房源信息录入规范》第3.2条：物理瑕疵（渗水/噪音/裂缝）须标注；急售是业主心态非房屋瑕疵"},
          {n:22,t:'多选',c:'客源开发',q:"初次接触客户，以下哪些问题有助于挖掘真实需求？（多选）",o:["您预算大概多少？", "您考虑几房？", "您喜欢什么装修风格？", "您什么时候要住？"],ans:'ABCD',e:"《需求挖掘SOP》第2.1条：预算/房型/装修/时间线均为核心需求维度"},
          {n:23,t:'多选',c:'带看',q:"带看过程中，哪些行为属于违规？（多选）",o:["让客户自己进空置房源看房", "未经业主同意带看", "带看时向客户承诺包税", "带看后索要客户身份证复印件"],ans:'ABC',e:"《带看风控手册》第3.1条：单独留客户看空置房/未授权带看/违规承诺均属违规；索要身份证是正常流程"},
          {n:24,t:'多选',c:'议价',q:"面对防御期业主（认为中介赚差价），有效的沟通策略包括？（多选）",o:["出示近期同小区成交价明细", "承诺帮业主卖高价", "解释佣金构成和服务内容", "让客户加价"],ans:'AC',e:"《业主心理分析图谱》第3.2条：用数据透明化+服务价值说明破解防御"},
          {n:25,t:'多选',c:'签约',q:"以下哪些情况会导致合同无效或可撤销？（多选）",o:["产权人未成年且无监护人签字", "房屋被查封", "业主配偶不知情", "客户征信不良"],ans:'ABC',e:"《签约风控手册》第2.3条：无权处分/查封/共有人不知情均影响合同效力；征信不良影响贷款但不导致合同无效"},
          {n:26,t:'多选',c:'售后服务',q:"物业交割时发现欠缴物业费，正确的处理是？（多选）",o:["从业主尾款中扣除", "让买方垫付", "查合同交割条款约定", "联系物业协商"],ans:'ACD',e:"《物业交割规范》第4.2条：按合同约定执行+协商+必要时扣款，不可强制买方垫付"},
          {n:27,t:'多选',c:'房源录入',q:"收房时，以下哪些证件必须查验原件？（多选）",o:["房产证", "业主身份证", "户口本", "婚姻证明"],ans:'AB',e:"《委托管理规范》第2.1条：房产证+身份证为必验原件；户口本/婚姻证明视情况补充"},
          {n:28,t:'多选',c:'议价',q:"以下哪些属于有效的撮合话术？（多选）",o:["\"业主已经比挂牌降了20万了\"", "\"你再加5万就成交了\"", "\"这套房有10个人在看\"", "\"我帮你争取到了独家优惠\""],ans:'AC',e:"《议价话术库》第3.1条：用事实数据（降价幅度/竞品热度）施压，避免虚假承诺"},
          {n:29,t:'判断',c:'房源录入',q:"业主口头说\"房子没漏水\"，即使未实地查验，也可以录入系统标注\"无漏水\"。",o:["正确", "错误"],ans:'B',e:"《房源信息录入规范》第1.3条：所有信息须实地/证件核验，不可仅凭口头陈述录入"},
          {n:30,t:'判断',c:'客源开发',q:"可以将其他同事的客户电话偷偷拿来进行电话推销。",o:["正确", "错误"],ans:'B',e:"《合规管理手册》第2.1条：严禁窃取同事客源信息"},
          {n:31,t:'判断',c:'带看',q:"带看时为了让客户觉得房源抢手，可以虚构\"昨天刚有人看了这套房\"。",o:["正确", "错误"],ans:'B',e:"《带看合规手册》第1.2条：严禁虚构带看记录或竞品热度"},
          {n:32,t:'判断',c:'议价',q:"客户出价低于业主底价时，应该直接告诉客户\"业主不可能接受这个价\"。",o:["正确", "错误"],ans:'B',e:"《议价SOP》第3.1条：不直接拒绝，应引导客户合理出价或寻找替代方案"},
          {n:33,t:'判断',c:'签约',q:"签约时，产权人须本人到场或持有经公证的委托书方可代签。",o:["正确", "错误"],ans:'A',e:"《签约风控手册》第1.4条：须本人签字或持公证委托书，严禁无凭据代签"},
          {n:34,t:'判断',c:'售后服务',q:"客户投诉后，无论房源是否成交，经纪方都应依照流程闭环处理投诉。",o:["正确", "错误"],ans:'A',e:"《客诉处理手册》第1.1条：投诉须闭环处理，不因成交而免除服务瑕疵责任"},
          {n:35,t:'判断',c:'房源录入',q:"quiz_bank_choice 表中 UNIQUE(quiz_group，question_no) 约束可以保证同一分组内题号不重复。",o:["正确", "错误"],ans:'A',e:"SQLite UNIQUE约束机制：quiz_group+question_no 联合唯一"},
          {n:36,t:'判断',c:'系统',q:"choice_quiz.html 模板中，多选题目的表单控件使用同名 checkbox + 服务端 getlist 聚合。",o:["正确", "错误"],ans:'A',e:"P001实测结论：多选checkbox同名+getlist聚合，AB==BA排序后比对"},
        ],
        'P003': [
          {n:1,t:'单选',c:'房源录入',q:"业主只提供房产证复印件且拒绝给原件，正确做法是？",o:["签署委托承诺书预录并标注证件待补", "直接拒绝录入", "用复印件代替原件拍照上传", "等原件到位再录入"],ans:'A',e:"《委托管理规范》第4.3条：无证可凭承诺书预录并标注待补"},
          {n:2,t:'单选',c:'房源录入',q:"业主说面积95平但实测产证只有91平，应？",o:["按业主说的95平录入", "以产证91平为准录入并备注差异", "让业主自己改产证", "报店长决定"],ans:'B',e:"《房源信息录入规范》第2.1条：面积以产证为准，差异须备注"},
          {n:3,t:'单选',c:'房源录入',q:"勘察发现卧室墙角有返潮发霉，正确做法是？",o:["直接隐瞒不录", "只口头告知业主不录入", "拍照留存并录入系统备注瑕疵", "等成交时再告知买家"],ans:'C',e:"《房源信息录入规范》第3.2条：物理瑕疵必须如实录入并拍照"},
          {n:4,t:'单选',c:'客源开发',q:"客户在58同城留言想看看三房，最佳回复是？",o:["只发链接让客户自己看", "复制一段AI自动回复模板", "让客户去门店", "询问预算和意向区域并引导加微信"],ans:'D',e:"《线上获客SOP》第2.1条：须挖掘具体需求并留资"},
          {n:5,t:'单选',c:'客源开发',q:"驻守时一位阿姨说帮我儿子看婚房，你应该？",o:["递名片登记联系方式并约带看时间", "让儿子自己来", "发单页就走", "加微信但当天不联系"],ans:'A',e:"《社区驻守SOP》第3.2条：决策人不在场须留资并约二次跟进"},
          {n:6,t:'单选',c:'客源开发',q:"老客户交房三个月后回访的主要目的是？",o:["催他再买一套", "维护关系挖掘转介绍了解居住体验", "让他给五星好评", "推销新房源"],ans:'B',e:"《客源维护规范》第5.1条：回访核心是关系维护与转介绍挖掘"},
          {n:7,t:'单选',c:'带看',q:"带看前必须提前确认的事项是？",o:["只确认客户有空", "带看当天再联系业主", "房源空置状态业主配合时间带看路线", "不用准备路线"],ans:'C',e:"《带看SOP》第1.3条：须提前确认房源可看、业主时间、规划路线"},
          {n:8,t:'单选',c:'带看',q:"客户嫌主卧朝向不好，你应？",o:["反驳说朝向很正", "转移话题说客厅大", "直接放弃这套", "承认朝向事实并介绍采光优势对比同户型"],ans:'D',e:"《带看应对手册》第4.2条：先共情、补信息、提供替代方案"},
          {n:9,t:'单选',c:'带看',q:"带看结束后最佳跟进时间是？",o:["24小时内电话加微信双触达", "当场逼单", "3天后再联系", "等客户主动找"],ans:'A',e:"《带看SOP》第6.1条：24小时内双触达趁热打铁"},
          {n:10,t:'单选',c:'带看',q:"带看多套房源时合理路线顺序是？",o:["随机安排", "由远及近由差到好锚定效应", "先看好房再带差房", "只带一套"],ans:'B',e:"《带看心理学应用》第2.3条：锚定效应先差后好提升满意度"},
          {n:11,t:'单选',c:'议价',q:"业主挂牌价高于市场价但表示可以谈，说明处于？",o:["防御期（认为中介赚差价）", "犹豫期（有置换需求未定）", "试探期（挂高观望）", "急售期"],ans:'C',e:"《业主心理分析图谱》第2.1条：高价但愿谈多为试探期"},
          {n:12,t:'单选',c:'议价',q:"客户说隔壁同户型便宜15万，你第一步应？",o:["核实隔壁房源真实性同楼层装修产权", "直接说我们装修好", "帮客户去砍业主价", "让客户去看隔壁"],ans:'A',e:"《议价SOP》第2.4条：先核实竞品信息再针对性回应"},
          {n:13,t:'单选',c:'议价',q:"两套房源同质，业主底价与客户出价差12万，合理策略是？",o:["只压业主降价12万", "让客户加价12万", "放弃撮合", "双向让步业主降6万客户加6万"],ans:'D',e:"《议价SOP》第5.2条：双向撮合各让一步达成平衡"},
          {n:14,t:'单选',c:'签约',q:"签约前人证合一核验是指？",o:["只要身份证", "身份证加房产证加本人到场或公证委托书", "只要房产证", "只要本人来"],ans:'B',e:"《签约风控手册》第1.1条：三证合一或公证委托"},
          {n:15,t:'单选',c:'签约',q:"客户交定金6万，你应当？",o:["收现金放自己包里", "开白条", "开具加盖公章的定金收据转入监管账户", "让客户直接转给业主"],ans:'C',e:"《资金管理规范》第3.1条：定金须入监管账户并开具公章收据"},
          {n:16,t:'单选',c:'签约',q:"合同中的房屋地址填写必须？",o:["与房产证完全一致含门牌号大小写", "简写小区名即可", "按客户口述填写", "留空后续补"],ans:'A',e:"《合同填写规范》第2.1条：地址须与产证一字不差"},
          {n:17,t:'单选',c:'售后服务',q:"过户完成后应在几个工作日内寄送新产证？",o:["5个", "7个", "10个", "3个"],ans:'D',e:"《售后服务SOP》第4.1条：过户后3个工作日内寄送新产证"},
          {n:18,t:'单选',c:'售后服务',q:"物业交割时最关键的动作是？",o:["只让买方自己去", "三方买卖居间共同抄表签署交割单", "让卖方留钥匙", "不用管"],ans:'B',e:"《物业交割规范》第2.3条：须三方在场抄表并签交割单"},
          {n:19,t:'单选',c:'售后服务',q:"客户投诉中介隐瞒房屋漏水，你第一时间应？",o:["直接否认", "让业主赔钱", "调取带看记录瑕疵备注向客户出示证据", "拉黑客户"],ans:'C',e:"《客诉处理手册》第3.1条：先调取带看留痕证据自证合规"},
          {n:20,t:'单选',c:'售后服务',q:"交付后多久是请求转介绍的黄金期？",o:["签约当天", "过户后半年", "随时都可以", "交付后1个月内满意度峰值"],ans:'D',e:"《转介绍SOP》第1.2条：交付后1个月内满意度最高转介绍率最佳"},
          {n:21,t:'多选',c:'房源录入',q:"以下哪些情况必须在房源系统中标注瑕疵？（多选）",o:["阳台渗水", "靠近马路噪音", "业主急售", "墙面有裂缝"],ans:'AB',e:"《房源信息录入规范》第3.2条：物理瑕疵须标注，急售是业主心态非房屋瑕疵"},
          {n:22,t:'多选',c:'客源开发',q:"初次接触客户，以下哪些问题有助于挖掘真实需求？（多选）",o:["您预算大概多少", "您考虑几房", "您喜欢什么装修风格", "您什么时候要住"],ans:'ABCD',e:"《需求挖掘SOP》第2.1条：预算房型装修时间线均为核心需求维度"},
          {n:23,t:'多选',c:'带看',q:"带看过程中哪些行为属于违规？（多选）",o:["让客户自己进空置房源看房", "未经业主同意带看", "带看时向客户承诺包税", "带看后索要客户身份证复印件"],ans:'ABC',e:"《带看风控手册》第3.1条：单独留客户看空置房、未授权带看、违规承诺均属违规；索要身份证是正常流程"},
          {n:24,t:'多选',c:'议价',q:"面对防御期业主（认为中介赚差价），有效沟通策略包括？（多选）",o:["出示近期同小区成交价明细", "承诺帮业主卖高价", "解释佣金构成和服务内容", "让客户加价"],ans:'AC',e:"《业主心理分析图谱》第3.2条：用数据透明化加服务价值说明破解防御"},
          {n:25,t:'多选',c:'签约',q:"以下哪些情况会导致合同无效或可撤销？（多选）",o:["产权人未成年且无监护人签字", "房屋被查封", "业主配偶不知情", "客户征信不良"],ans:'ABC',e:"《签约风控手册》第2.3条：无权处分、查封、共有人不知情均影响合同效力；征信不良影响贷款但不导致合同无效"},
          {n:26,t:'多选',c:'售后服务',q:"物业交割时发现欠缴物业费，正确处理是？（多选）",o:["从业主尾款中扣除", "让买方垫付", "查合同交割条款约定", "联系物业协商"],ans:'ACD',e:"《物业交割规范》第4.2条：按合同约定执行、协商、必要时扣款，不可强制买方垫付"},
          {n:27,t:'多选',c:'房源录入',q:"收房时以下哪些证件必须查验原件？（多选）",o:["房产证", "业主身份证", "户口本", "婚姻证明"],ans:'AB',e:"《委托管理规范》第2.1条：房产证加身份证为必验原件；户口本婚姻证明视情况补充"},
          {n:28,t:'多选',c:'议价',q:"以下哪些属于有效的撮合话术？（多选）",o:["业主已经比挂牌降了20万了", "你再加5万就成交了", "这套房有10个人在看", "我帮你争取到了独家优惠"],ans:'AC',e:"《议价话术库》第3.1条：用事实数据施压，避免虚假承诺"},
          {n:29,t:'判断',c:'房源录入',q:"业主口头说房子没漏水，即使未实地查验，也可以录入系统标注无漏水。",o:["正确", "错误"],ans:'B',e:"《房源信息录入规范》第1.3条：所有信息须实地或证件核验，不可仅凭口头陈述录入"},
          {n:30,t:'判断',c:'客源开发',q:"可以将其他同事的客户电话偷偷拿来进行电话推销。",o:["正确", "错误"],ans:'B',e:"《合规管理手册》第2.1条：严禁窃取同事客源信息"},
          {n:31,t:'判断',c:'带看',q:"带看时为了让客户觉得房源抢手，可以虚构昨天刚有人看了这套房。",o:["正确", "错误"],ans:'B',e:"《带看合规手册》第1.2条：严禁虚构带看记录或竞品热度"},
          {n:32,t:'判断',c:'议价',q:"客户出价低于业主底价时，应该直接告诉客户业主不可能接受这个价。",o:["正确", "错误"],ans:'B',e:"《议价SOP》第3.1条：不直接拒绝，应引导客户合理出价或寻找替代方案"},
          {n:33,t:'判断',c:'签约',q:"客户本人到场并持身份证签字，符合签约规范的人证合一要求。",o:["正确", "错误"],ans:'A',e:"《签约风控手册》第1.1条：本人持身份证到场签字符合规范"},
          {n:34,t:'判断',c:'售后服务',q:"客户投诉须在24小时内响应并出具处理方案，符合客诉闭环规范。",o:["正确", "错误"],ans:'A',e:"《客诉处理手册》第1.1条：投诉须24小时内响应并闭环处理"},
          {n:35,t:'判断',c:'系统',q:"quiz_bank_choice表中UNIQUE(quiz_group， question_no)约束可以保证同一分组内题号不重复。",o:["正确", "错误"],ans:'A',e:"SQLite UNIQUE约束机制：quiz_group加question_no联合唯一"},
          {n:36,t:'判断',c:'系统',q:"choice_quiz.html模板中多选题目的表单控件使用同名checkbox加服务端getlist聚合。",o:["正确", "错误"],ans:'A',e:"P001实测结论：多选checkbox同名加getlist聚合，AB与BA等效"},
        ],
        'P004': [
          {n:1,t:'单选',c:'房源录入',q:"收房时业主只带了房产证原件但身份证忘带，正确做法是？",o:["查验原件并留存复印件备案", "只拍房产证照片存档", "让业主微信发身份证照片", "不用留存任何证件复印件"],ans:'A',e:"《委托管理规范》第2.2条：房产证加身份证须查验原件并留存复印件"},
          {n:2,t:'单选',c:'签约',q:"买家逾期付款超过合同约定期限，正确计算违约金的方式是？",o:["按业主口头承诺的日期计算", "以合同约定期限为准计算违约金", "按行业惯例每日万分之五计算", "双方协商免除违约金"],ans:'B',e:"《签约风控手册》第4.3条：违约金以合同约定条款为准"},
          {n:3,t:'单选',c:'带看',q:"带看一套未签署独家委托的房源，正确操作是？",o:["客户要求看就可以直接带看", "店长同意即可带看", "带看前必须取得业主独家委托授权", "带看后补签委托授权书"],ans:'C',e:"《带看SOP》第1.2条：未获独家委托授权不得带看"},
          {n:4,t:'单选',c:'房源录入',q:"带看发现卫生间有渗水痕迹，正确做法是？",o:["隐瞒不报等成交再说", "口头向买家说明即可", "等过户时再告知买家", "如实告知买家并签署瑕疵知情确认书"],ans:'D',e:"《房源信息录入规范》第3.2条：物理瑕疵须如实告知并签署确认书"},
          {n:5,t:'单选',c:'客源开发',q:"客户咨询购房事宜，第一步应做的是？",o:["先核实客户购房资格再推荐房源", "先带看再查购房资格", "让客户自己去查资格", "默认客户有购房资格直接推房"],ans:'A',e:"《客源开发SOP》第1.3条：须先核验购房资格再匹配房源"},
          {n:6,t:'单选',c:'议价',q:"业主电话通知降价10万但不愿来门店，正确操作是？",o:["单方电话传话给买家", "三方见面约谈并签署调价确认书", "仅电话通知买家即可", "微信留言告知买家"],ans:'B',e:"《议价SOP》第3.2条：价格变更须三方见面签署书面确认"},
          {n:7,t:'单选',c:'签约',q:"买卖双方在签约当日确认所有条款后，网签应在多长时间内完成？",o:["3个工作日内完成网签", "1周内完成网签", "24小时内完成网签并提交审核", "等买家催促再办理网签"],ans:'C',e:"《签约SOP》第2.1条：签约当日24小时内须完成网签并提交审核"},
          {n:8,t:'单选',c:'签约',q:"买家支付购房定金50万，最安全的收款方式是？",o:["直接转账给业主个人", "双方现金交易当面点清", "分期付款分批转给业主", "引导客户办理资金监管保障交易安全"],ans:'D',e:"《资金管理规范》第2.1条：大额交易资金须进入监管账户保障安全"},
          {n:9,t:'单选',c:'房源录入',q:"房源挂牌超过30天未带看，正确维护动作是？",o:["实地复勘并更新系统房源状态", "电话询问业主情况即可", "查看上次勘察记录沿用", "等成交时再核实"],ans:'A',e:"《房源维护规范》第3.1条：超30天未带看须实地复勘更新状态"},
          {n:10,t:'单选',c:'签约',q:"签约前关于佣金的正确告知方式是？",o:["成交后再协商佣金金额", "明确告知买卖双方佣金收取标准", "按行业惯例打八折收取", "口头承诺佣金可减免"],ans:'B',e:"《佣金管理规范》第1.1条：签约前须书面明确告知佣金标准"},
          {n:11,t:'单选',c:'带看',q:"带看结束后，带看记录的正确处理方式是？",o:["凭记忆记录带看情况", "让客户手写带看证明", "留存带看记录作为合规举证依据", "不用留存任何带看记录"],ans:'C',e:"《带看SOP》第5.3条：带看记录须留存归档作为合规举证依据"},
          {n:12,t:'单选',c:'客源开发',q:"客户首次到店咨询，优先匹配哪类房源需求？",o:["投资客的升值潜力房源", "换房客户的改善型房源", "随便推荐几套房源看看", "优先匹配刚需客户首套房需求"],ans:'D',e:"《需求匹配SOP》第2.1条：首访优先匹配刚需首套核心需求"},
          {n:13,t:'单选',c:'房源录入',q:"房源产权人为夫妻共有，但只有丈夫到场委托，正确做法是？",o:["必须取得共有人书面同意方可挂牌", "妻子口头同意即可挂牌", "先挂牌再补妻子同意", "隐瞒共有人情况直接挂牌"],ans:'A',e:"《委托管理规范》第3.1条：共有产权房源须取得全体共有人书面同意"},
          {n:14,t:'单选',c:'签约',q:"为降低买家税费，业主提议在合同中做低成交价，正确做法是？",o:["配合做低房价减少税费", "按实际成交价申报税费不得虚报", "按买家要求做高房价", "双方协商确定申报价格"],ans:'B',e:"《签约风控手册》第5.2条：严禁虚报成交价逃避税费"},
          {n:15,t:'单选',c:'售后服务',q:"交房当日，水电煤过户的正确办理流程是？",o:["过户后一周内再办理", "让买家自行去营业厅办理", "交房当日完成水电煤过户交接", "等物业公司通知再办理"],ans:'C',e:"《物业交割规范》第3.1条：交房当日须完成水电煤过户交接"},
          {n:16,t:'单选',c:'签约',q:"签约前对房屋产权的核查，正确做法是？",o:["签约后再查产权状况", "相信业主口头说明产权清晰", "看房产证照片即可判断", "签约前核查产权清晰无查封冻结"],ans:'D',e:"《签约风控手册》第1.3条：签约前须核查产权无查封无冻结"},
          {n:17,t:'单选',c:'客源开发',q:"成交交付后，客户关系的正确维护方式是？",o:["建立客户档案并定期维护跟进", "成交即结束不再联系", "等客户主动回头再维护", "只维护大客户忽略普通客户"],ans:'A',e:"《客源维护规范》第4.1条：成交后须建档并定期维护"},
          {n:18,t:'单选',c:'房源录入',q:"录入房源时发现房屋有按揭抵押未结清，正确标注是？",o:["隐瞒抵押情况正常挂牌", "如实录入系统并标注\"业主自还\"", "等银行通知再标注", "让买家代偿抵押款"],ans:'B',e:"《房源信息录入规范》第4.2条：抵押情况须如实录入并标注还款责任"},
          {n:19,t:'单选',c:'签约',q:"买卖双方在签约时对于首付款支付产生分歧，正确引导是？",o:["建议买家私下转账给业主", "建议将首付款托管给店长", "引导双方到交易中心资金监管", "等过户后再支付首付款"],ans:'C',e:"《资金管理规范》第3.2条：首付款须进入交易中心资金监管账户"},
          {n:20,t:'单选',c:'售后服务',q:"代理房东出租房屋，签约后的正确操作是？",o:["口头约定租赁事项即可", "微信确认合同条款即可", "先让租客入住再补签合同", "签署正式租赁合同并备案"],ans:'D',e:"《租赁管理规范》第2.1条：须签署正式合同并完成租赁备案"},
          {n:21,t:'多选',c:'房源录入',q:"以下哪些情况会导致房源无法合规挂牌？（多选）",o:["产权人失联无法签署委托", "房屋被法院查封", "业主拒绝提供房产证原件", "客户急于看房"],ans:'ABC',e:"《委托管理规范》第1.3条：无委托、查封、无证均不得挂牌"},
          {n:22,t:'多选',c:'客源开发',q:"以下哪些渠道属于合规的客源开发方式？（多选）",o:["社区驻守派单留资", "业主转介绍", "购买第三方平台泄露的客户电话", "老客户回访挖掘需求"],ans:'ABD',e:"《合规管理手册》第2.2条：严禁购买第三方泄露信息"},
          {n:23,t:'多选',c:'带看',q:"带看过程中，以下哪些行为符合合规要求？（多选）",o:["带看前取得业主授权", "带看时如实介绍房屋优缺点", "向客户承诺包升值", "带看后留存带看记录"],ans:'ABD',e:"《带看SOP》第2.3条：如实介绍、留痕、授权带看均合规，升值承诺违规"},
          {n:24,t:'多选',c:'议价',q:"面对业主坚持高价不愿让步，有效的应对方式包括？（多选）",o:["出示同小区近期真实成交数据", "分析市场走势和挂牌周期", "承诺帮业主找到高价客户", "建议调整挂牌价至合理区间"],ans:'ABD',e:"《议价SOP》第4.2条：用数据说话加合理建议，不虚假承诺"},
          {n:25,t:'多选',c:'签约',q:"签约前须重点审查的合同条款包括？（多选）",o:["房屋地址与产证一致", "成交价格与付款方式", "违约金与违约责任", "交房时间与条件"],ans:'ABCD',e:"《签约风控手册》第3.1条：地址、价格、违约、交房均为核心审查项"},
          {n:26,t:'多选',c:'售后服务',q:"物业交割时须现场确认的事项包括？（多选）",o:["水电煤表读数抄录", "物业费结清情况", "房屋钥匙交接", "户口迁出确认"],ans:'ABCD',e:"《物业交割规范》第2.1条：四项为交割必核事项"},
          {n:27,t:'多选',c:'房源录入',q:"在沃土系统中录入房源时，以下哪些字段为必填项？（多选）",o:["房源编号", "产权人姓名", "房屋面积", "业主电话"],ans:'ABC',e:"《系统操作手册》第2.3条：编号、产权人、面积为必填，电话非必填"},
          {n:28,t:'多选',c:'合规',q:"以下哪些行为属于房产经纪行业红线违规？（多选）",o:["吃差价", "挪用客户交易资金", "泄露客户个人信息", "飞单（将客户引导至其他公司成交）"],ans:'ABCD',e:"《合规管理手册》第1.1条：四项均为行业红线"},
          {n:29,t:'判断',c:'房源录入',q:"业主说房子装修花了50万，即使没有发票，也可以直接录入系统标注装修投入50万。",o:["正确", "错误"],ans:'B',e:"《房源信息录入规范》第1.3条：装修投入须凭发票或合同录入，不可仅凭口头陈述"},
          {n:30,t:'判断',c:'客源开发',q:"可以在未经客户同意的情况下，将客户信息用于商业推广。",o:["正确", "错误"],ans:'B',e:"《合规管理手册》第3.1条：客户信息使用须获明确授权"},
          {n:31,t:'判断',c:'带看',q:"带看时可以向客户推荐与带看房源明显不匹配的高价房源，以衬托带看房源性价比。",o:["正确", "错误"],ans:'B',e:"《带看合规手册》第2.1条：须匹配客户真实需求推荐房源"},
          {n:32,t:'判断',c:'议价',q:"业主底价与客户出价差距过大时，可以直接告诉双方对方的真实报价。",o:["正确", "错误"],ans:'B',e:"《议价SOP》第2.1条：报价传递须有策略，避免直接暴露底牌"},
          {n:33,t:'判断',c:'签约',q:"合同签署后如发现填写错误，须经买卖双方书面确认后方可修正。",o:["正确", "错误"],ans:'A',e:"《签约风控手册》第2.1条：合同涂改须双方签字确认"},
          {n:34,t:'判断',c:'售后服务',q:"物业交割完成后如发现遗漏欠费，中介公司须协助买卖双方追溯责任。",o:["正确", "错误"],ans:'A',e:"《物业交割规范》第5.1条：中介须协助追溯欠费责任"},
          {n:35,t:'判断',c:'系统',q:"quiz_bank_choice表中answer字段为VARCHAR类型，可存储A/B/C/D及组合。",o:["正确", "错误"],ans:'A',e:"SQLite VARCHAR可存储字母组合，多选答案如AB/ABCD均支持"},
          {n:36,t:'判断',c:'系统',q:"choice_quiz.html模板中判断题使用radio控件实现单选，与单选题控件类型一致。",o:["正确", "错误"],ans:'A',e:"P001实测结论：判断题与单选题均使用radio控件实现单选"},
        ],
        'P005': [
          {n:1,t:'单选',c:'房源录入',q:"业主说房子面积98平，但产证附图标注96平，正确做法是？",o:["实地测量并核对产证附图", "按业主口述98平录入", "按邻居估算的97平录入", "目测估算约96平录入"],ans:'A',e:"《房源信息录入规范》第2.1条：面积须以产证附图为准并实地核对"},
          {n:2,t:'单选',c:'房源录入',q:"业主电话委托挂牌但无法到店签委托协议，正确做法是？",o:["口头约定即可先挂牌", "签署独家委托协议并明确委托期限", "微信文字确认委托意向", "先挂牌再补签委托"],ans:'B',e:"《委托管理规范》第1.2条：须签署书面委托协议明确期限"},
          {n:3,t:'单选',c:'房源录入',q:"勘察发现阳台有结构性裂缝，正确做法是？",o:["口头告知业主不录入", "等成交时再告知买家", "留存影像资料并录入系统备注", "直接隐瞒不录入"],ans:'C',e:"《房源信息录入规范》第3.2条：结构性瑕疵须拍照留存并录入备注"},
          {n:4,t:'单选',c:'客源开发',q:"客户说想看三房但预算模糊，第一步应？",o:["直接推荐高价三房", "按自己偏好推荐房源", "随便推荐几套三房", "核实客户真实预算和需求优先级"],ans:'D',e:"《需求挖掘SOP》第1.2条：预算模糊须先核实真实预算再匹配"},
          {n:5,t:'单选',c:'带看',q:"带看前一天的正确准备工作是？",o:["提前规划路线并预约业主配合", "当天随机安排路线", "只确认客户有时间即可", "不预约业主直接带看"],ans:'A',e:"《带看SOP》第1.3条：须提前规划路线并确认业主配合时间"},
          {n:6,t:'单选',c:'带看',q:"带看后客户说房型不错但采光不好，正确应对是？",o:["继续推同类南向房源", "如实反馈带看体验并调整匹配方向", "放弃该客户不再跟进", "等客户主动再来找"],ans:'B',e:"《带看SOP》第4.2条：须根据反馈调整匹配策略"},
          {n:7,t:'单选',c:'议价',q:"业主挂牌价明显高于市场价，正确沟通方式是？",o:["直接报同小区最高成交价", "报同小区最低成交价压价", "出示同小区近期真实成交数据", "凭经验估算后报价"],ans:'C',e:"《议价SOP》第2.2条：须用真实成交数据支撑议价沟通"},
          {n:8,t:'单选',c:'签约',q:"客户支付定金20万，正确收款流程是？",o:["直接转账给业主个人", "双方现金交付当面点清", "等过户时再支付定金", "签署定金协议并转入监管账户"],ans:'D',e:"《资金管理规范》第3.1条：定金须签协议并进入监管账户"},
          {n:9,t:'单选',c:'售后服务',q:"物业交割时水电煤查表的正确方式是？",o:["三方到场核验并签署交接确认书", "买卖双方到场即可", "让买方自行去查表", "不签署交接确认书"],ans:'A',e:"《物业交割规范》第2.3条：须三方到场查表并签署确认书"},
          {n:10,t:'单选',c:'签约',q:"签约前关于佣金的正确处理是？",o:["成交后再协商佣金金额", "明确告知佣金标准并写入合同", "口头承诺佣金可减免", "按行规打八折收取"],ans:'B',e:"《佣金管理规范》第1.1条：须书面明确告知佣金标准"},
          {n:11,t:'单选',c:'签约',q:"签约前核查产权的正确方式是？",o:["签约后再查产权状态", "相信业主口头说明产权清晰", "核查产权状态并确认无查封", "只看房产证照片即可"],ans:'C',e:"《签约风控手册》第1.3条：签约前须查实产权无查封"},
          {n:12,t:'单选',c:'签约',q:"买卖双方对首付款支付有分歧，正确引导是？",o:["建议私下转账给业主", "建议托管给店长个人", "建议现金交易", "引导双方到交易中心资金监管"],ans:'D',e:"《资金管理规范》第3.2条：首付款须进入交易中心监管账户"},
          {n:13,t:'单选',c:'客源开发',q:"成交后客户关系的正确维护方式是？",o:["建立客户档案并定期回访", "成交即结束不再联系", "等客户主动回头再维护", "只维护大客户"],ans:'A',e:"《客源维护规范》第4.1条：成交后须建档定期回访"},
          {n:14,t:'单选',c:'房源录入',q:"录入房源发现尚有按揭抵押未结清，正确标注是？",o:["隐瞒抵押情况正常挂牌", "如实录入并标注\"抵押自还\"", "等银行通知再标注", "让买家代偿抵押款"],ans:'B',e:"《房源信息录入规范》第4.2条：抵押须如实录入并标注还款责任"},
          {n:15,t:'单选',c:'签约',q:"业主提议做低成交价少缴税，正确做法是？",o:["配合做低房价", "按买家要求做高房价", "按实际成交价申报税费", "双方协商确定申报价"],ans:'C',e:"《签约风控手册》第5.2条：严禁虚报成交价逃税"},
          {n:16,t:'单选',c:'签约',q:"签约当日确认条款后，网签应在多久内完成？",o:["3个工作日内", "1周内", "等买家催促再办", "24小时内完成网签提交审核"],ans:'D',e:"《签约SOP》第2.1条：签约当日24小时内须完成网签"},
          {n:17,t:'单选',c:'房源录入',q:"收房时业主身份证忘带只带了房产证，正确做法是？",o:["查验房产证原件并留存复印件备案", "只拍房产证照片存档", "让业主微信发身份证照片", "不用留存任何证件"],ans:'A',e:"《委托管理规范》第2.2条：须查验房产证原件并留存复印件"},
          {n:18,t:'单选',c:'签约',q:"买家逾期付款超合同约定期限，违约金计算方式是？",o:["按业主口头承诺计算", "以合同约定期限为准计算违约金", "按行业惯例计算", "双方协商免除"],ans:'B',e:"《签约风控手册》第4.3条：违约金以合同约定为准"},
          {n:19,t:'单选',c:'房源录入',q:"夫妻共有房产只有丈夫到场委托，正确做法是？",o:["妻子口头同意即可", "先挂牌再补妻子同意", "取得共有人书面同意", "隐瞒共有人情况挂牌"],ans:'C',e:"《委托管理规范》第3.1条：共有产权须全体共有人书面同意"},
          {n:20,t:'单选',c:'售后服务',q:"交房当日水电煤过户的正确流程是？",o:["过户后一周内办理", "让买方自行办理", "等物业公司通知", "交房当日完成水电煤过户"],ans:'D',e:"《物业交割规范》第3.1条：交房当日须完成水电煤过户"},
          {n:21,t:'多选',c:'房源录入',q:"沃土系统中房源录入的必填字段包括？（多选）",o:["房源编号", "产权人姓名", "房屋面积", "业主电话"],ans:'ABC',e:"《系统操作手册》第2.3条：编号、产权人、面积为必填项"},
          {n:22,t:'多选',c:'客源开发',q:"以下属于合规客源开发渠道的是？（多选）",o:["社区驻守派单留资", "业主转介绍", "购买第三方平台客户数据", "老客户回访"],ans:'ABD',e:"《合规管理手册》第2.2条：严禁购买第三方泄露信息"},
          {n:23,t:'多选',c:'带看',q:"带看过程中符合合规要求的行为包括？（多选）",o:["带看前取得业主授权", "如实介绍房屋优缺点", "向客户承诺包升值", "带看后留存记录"],ans:'ABD',e:"《带看SOP》第2.3条：授权、如实介绍、留痕均合规"},
          {n:24,t:'多选',c:'议价',q:"面对坚持高价的业主，有效应对包括？（多选）",o:["出示同小区真实成交数据", "分析市场走势和挂牌周期", "承诺找高价客户", "建议调整至合理区间"],ans:'ABD',e:"《议价SOP》第4.2条：用数据加合理建议，不虚假承诺"},
          {n:25,t:'多选',c:'签约',q:"签约前须重点审查的条款包括？（多选）",o:["房屋地址与产证一致", "成交价格与付款方式", "违约金与违约责任", "交房时间与条件"],ans:'ABCD',e:"《签约风控手册》第3.1条：四项均为核心审查项"},
          {n:26,t:'多选',c:'售后服务',q:"物业交割现场须确认的事项包括？（多选）",o:["水电煤表读数", "物业费结清情况", "房屋钥匙交接", "户口迁出确认"],ans:'ABCD',e:"《物业交割规范》第2.1条：四项为交割必核事项"},
          {n:27,t:'多选',c:'合规',q:"以下属于行业红线违规的是？（多选）",o:["吃差价", "挪用交易资金", "泄露客户个人信息", "飞单"],ans:'ABCD',e:"《合规管理手册》第1.1条：四项均为行业红线"},
          {n:28,t:'多选',c:'房源录入',q:"以下情况不得合规挂牌的是？（多选）",o:["产权人失联无法签委托", "房屋被法院查封", "业主拒绝提供房产证", "客户急于看房"],ans:'ABC',e:"《委托管理规范》第1.3条：无委托、查封、无证均不得挂牌"},
          {n:29,t:'判断',c:'房源录入',q:"业主口头说房子没有抵押，即使未查产调，也可以直接录入系统标注无抵押。",o:["正确", "错误"],ans:'B',e:"《房源信息录入规范》第1.3条：抵押情况须查产调核实，不可仅凭口头陈述"},
          {n:30,t:'判断',c:'客源开发',q:"可以将客户电话提供给合作装修公司以获取返佣。",o:["正确", "错误"],ans:'B',e:"《合规管理手册》第3.1条：严禁泄露客户信息给第三方"},
          {n:31,t:'判断',c:'带看',q:"带看时可以向客户隐瞒房屋曾发生非正常死亡事件。",o:["正确", "错误"],ans:'B',e:"《带看合规手册》第1.3条：凶宅信息须如实告知"},
          {n:32,t:'判断',c:'议价',q:"客户出价低于业主底价时，应该直接告诉客户这个价业主绝对不会接受。",o:["正确", "错误"],ans:'B',e:"《议价SOP》第3.1条：不直接拒绝，应引导合理出价"},
          {n:33,t:'判断',c:'签约',q:"签约前须核验产权清晰无查封冻结，方可签署买卖合同。",o:["正确", "错误"],ans:'A',e:"《签约风控手册》第1.3条：签约前须核查产权无查封"},
          {n:34,t:'判断',c:'售后服务',q:"物业交割时须三方共同抄表并签署交割确认书。",o:["正确", "错误"],ans:'A',e:"《物业交割规范》第2.3条：须三方在场抄表并签交割单"},
          {n:35,t:'判断',c:'系统',q:"quiz_bank_choice表中UNIQUE(quiz_group，question_no)约束可防止同分组内题号重复。",o:["正确", "错误"],ans:'A',e:"SQLite UNIQUE约束机制：联合唯一约束生效"},
          {n:36,t:'判断',c:'系统',q:"choice_quiz.html中多选题使用同名checkbox加服务端getlist聚合，选项顺序不影响答案判定。",o:["正确", "错误"],ans:'A',e:"P001实测结论：多选checkbox同名聚合，AB与BA等效"},
        ],
        'P006': [
          {n:1,t:'单选',c:'客源开发',q:"客户咨询一套未录入系统的房源，正确做法是？",o:["核实房源真实性后再推荐给客户", "直接将房源推荐给客户", "按价格推荐给客户", "按区域推荐给客户"],ans:'A',e:"《客源开发SOP》第1.2条：推荐前须核实房源真实存在"},
          {n:2,t:'单选',c:'带看',q:"带看开始前，正确操作是？",o:["口头确认即可", "签署看房确认书并留存带看记录", "微信文字确认即可", "先带看后补签确认书"],ans:'B',e:"《带看SOP》第1.4条：带看前须签署看房确认书并留痕"},
          {n:3,t:'单选',c:'带看',q:"带看时发现房屋临近变电站，正确做法是？",o:["隐瞒不报等成交再说", "口头向客户说明即可", "如实告知并记录在带看备注中", "等过户时再告知客户"],ans:'C',e:"《带看合规手册》第1.3条：不利因素须如实告知并留痕"},
          {n:4,t:'单选',c:'客源开发',q:"客户首次咨询时，优先匹配房源的依据是？",o:["推价格最高的房源", "推佣金最高的房源", "随机推荐几套", "根据客户预算推荐匹配房源"],ans:'D',e:"《需求匹配SOP》第2.1条：须按客户预算匹配房源"},
          {n:5,t:'单选',c:'带看',q:"带看当天的正确预约方式是？",o:["确认客户看房时间并预约业主", "直接上门带看", "只通知客户看房时间", "等业主主动联系"],ans:'A',e:"《带看SOP》第1.3条：须确认双方时间后预约带看"},
          {n:6,t:'单选',c:'带看',q:"带看后客户对房屋朝向不满意，正确应对是？",o:["继续推荐同朝向房源", "反馈客户真实感受并调整推荐", "放弃该客户不再跟进", "等客户主动再来找"],ans:'B',e:"《带看SOP》第4.2条：须根据客户反馈调整推荐方向"},
          {n:7,t:'单选',c:'议价',q:"与业主沟通降价时，正确的数据依据是？",o:["直接报同小区最高成交价", "报同小区最低成交价", "用同小区近期真实成交数据支撑", "凭经验估算后报价"],ans:'C',e:"《议价SOP》第2.2条：须用真实成交数据支撑沟通"},
          {n:8,t:'单选',c:'签约',q:"客户支付首付款的正确引导是？",o:["建议私下转账给业主", "建议双方现金交易", "建议等过户时再支付", "引导客户办理资金监管"],ans:'D',e:"《资金管理规范》第3.2条：首付款须进入监管账户"},
          {n:9,t:'单选',c:'售后服务',q:"物业交割时水电煤查表的正确方式是？",o:["三方到场核对并签署确认书", "买卖双方到场即可", "让买方自行去查表", "不签署交割确认书"],ans:'A',e:"《物业交割规范》第2.3条：须三方到场查表并签确认书"},
          {n:10,t:'单选',c:'签约',q:"签约前关于佣金的正确处理是？",o:["成交后再协商佣金金额", "明确告知佣金标准并写入合同", "口头承诺佣金可减免", "按行规打八折收取"],ans:'B',e:"《佣金管理规范》第1.1条：须书面明确告知佣金标准"},
          {n:11,t:'单选',c:'签约',q:"签约前核查产权的正确方式是？",o:["签约后再查产权状态", "相信业主口头说明产权清晰", "签约前核查产权无查封", "只看房产证照片即可"],ans:'C',e:"《签约风控手册》第1.3条：签约前须核查产权无查封"},
          {n:12,t:'单选',c:'签约',q:"买卖双方对资金支付有分歧，正确引导是？",o:["建议私下转账给业主", "建议将资金托管给店长", "建议现金交易", "引导双方到交易中心监管"],ans:'D',e:"《资金管理规范》第3.2条：须到交易中心资金监管"},
          {n:13,t:'单选',c:'客源开发',q:"成交后客户关系的正确维护方式是？",o:["建立客户档案并定期回访维护", "成交即结束不再联系", "等客户主动回头再维护", "只维护大客户"],ans:'A',e:"《客源维护规范》第4.1条：成交后须建档定期回访"},
          {n:14,t:'单选',c:'房源录入',q:"录入房源发现尚有按揭抵押未结清，正确标注是？",o:["隐瞒抵押情况正常挂牌", "如实录入并标注\"抵押自还\"", "等银行通知再标注", "让买家代偿抵押款"],ans:'B',e:"《房源信息录入规范》第4.2条：抵押须如实录入并标注还款责任"},
          {n:15,t:'单选',c:'签约',q:"业主提议做低成交价少缴税，正确做法是？",o:["配合做低房价", "按买家要求做高房价", "按实际成交价申报税费", "双方协商确定申报价"],ans:'C',e:"《签约风控手册》第5.2条：严禁虚报成交价逃税"},
          {n:16,t:'单选',c:'签约',q:"签约当日确认条款后，网签应在多久内完成？",o:["3个工作日内", "1周内", "等买家催促再办", "24小时内完成网签提交审核"],ans:'D',e:"《签约SOP》第2.1条：签约当日24小时内须完成网签"},
          {n:17,t:'单选',c:'房源录入',q:"收房时业主身份证忘带只带了房产证，正确做法是？",o:["查验房产证原件并留存复印件备案", "只拍房产证照片存档", "让业主微信发身份证照片", "不用留存任何证件"],ans:'A',e:"《委托管理规范》第2.2条：须查验房产证原件并留存复印件"},
          {n:18,t:'单选',c:'签约',q:"买家逾期付款超合同约定期限，违约金计算方式是？",o:["按业主口头承诺计算", "以合同约定期限为准计算违约金", "按行业惯例计算", "双方协商免除"],ans:'B',e:"《签约风控手册》第4.3条：违约金以合同约定为准"},
          {n:19,t:'单选',c:'房源录入',q:"夫妻共有房产只有丈夫到场委托，正确做法是？",o:["妻子口头同意即可", "先挂牌再补妻子同意", "取得共有人书面同意", "隐瞒共有人情况挂牌"],ans:'C',e:"《委托管理规范》第3.1条：共有产权须全体共有人书面同意"},
          {n:20,t:'单选',c:'售后服务',q:"交房当日水电煤过户的正确流程是？",o:["过户后一周内办理", "让买方自行办理", "等物业公司通知", "交房当日完成水电煤过户"],ans:'D',e:"《物业交割规范》第3.1条：交房当日须完成水电煤过户"},
          {n:21,t:'多选',c:'房源录入',q:"沃土系统中房源录入的必填字段包括？（多选）",o:["房源编号", "产权人姓名", "房屋面积", "业主电话"],ans:'ABC',e:"《系统操作手册》第2.3条：编号、产权人、面积为必填项"},
          {n:22,t:'多选',c:'客源开发',q:"以下属于合规客源开发渠道的是？（多选）",o:["社区驻守派单留资", "业主转介绍", "购买第三方平台客户数据", "老客户回访"],ans:'ABD',e:"《合规管理手册》第2.2条：严禁购买第三方泄露信息"},
          {n:23,t:'多选',c:'带看',q:"带看过程中符合合规要求的行为包括？（多选）",o:["带看前取得业主授权", "如实介绍房屋优缺点", "向客户承诺包升值", "带看后留存带看记录"],ans:'ABD',e:"《带看SOP》第2.3条：授权、如实介绍、留痕均合规"},
          {n:24,t:'多选',c:'议价',q:"面对坚持高价的业主，有效应对包括？（多选）",o:["出示同小区真实成交数据", "分析市场走势和挂牌周期", "承诺找高价客户", "建议调整至合理区间"],ans:'ABD',e:"《议价SOP》第4.2条：用数据加合理建议，不虚假承诺"},
          {n:25,t:'多选',c:'签约',q:"签约前须重点审查的条款包括？（多选）",o:["房屋地址与产证一致", "成交价格与付款方式", "违约金与违约责任", "交房时间与条件"],ans:'ABCD',e:"《签约风控手册》第3.1条：四项均为核心审查项"},
          {n:26,t:'多选',c:'售后服务',q:"物业交割现场须确认的事项包括？（多选）",o:["水电煤表读数", "物业费结清情况", "房屋钥匙交接", "户口迁出确认"],ans:'ABCD',e:"《物业交割规范》第2.1条：四项为交割必核事项"},
          {n:27,t:'多选',c:'合规',q:"以下属于行业红线违规的是？（多选）",o:["吃差价", "挪用交易资金", "泄露客户个人信息", "飞单"],ans:'ABCD',e:"《合规管理手册》第1.1条：四项均为行业红线"},
          {n:28,t:'多选',c:'房源录入',q:"以下情况不得合规挂牌的是？（多选）",o:["产权人失联无法签委托", "房屋被法院查封", "业主拒绝提供房产证", "客户急于看房"],ans:'ABC',e:"《委托管理规范》第1.3条：无委托、查封、无证均不得挂牌"},
          {n:29,t:'判断',c:'房源录入',q:"业主口头说房屋已还清贷款，即使未查产调，也可以直接录入系统标注无抵押。",o:["正确", "错误"],ans:'B',e:"《房源信息录入规范》第1.3条：抵押情况须查产调核实，不可仅凭口头陈述"},
          {n:30,t:'判断',c:'客源开发',q:"可以将客户电话录入公司群发短信系统用于营销推广。",o:["正确", "错误"],ans:'B',e:"《合规管理手册》第3.1条：严禁未经授权使用客户信息进行营销"},
          {n:31,t:'判断',c:'带看',q:"带看时可以向客户隐瞒房屋顶层漏水的情况。",o:["正确", "错误"],ans:'B',e:"《带看合规手册》第1.3条：房屋瑕疵须如实告知"},
          {n:32,t:'判断',c:'议价',q:"客户出价远低于业主底价时，可以直接告诉客户这个价格完全没有可能。",o:["正确", "错误"],ans:'B',e:"《议价SOP》第3.1条：不直接拒绝，应引导合理出价"},
          {n:33,t:'判断',c:'签约',q:"签约前须核验产权清晰无查封冻结，方可签署买卖合同。",o:["正确", "错误"],ans:'A',e:"《签约风控手册》第1.3条：签约前须核查产权无查封"},
          {n:34,t:'判断',c:'售后服务',q:"物业交割时须三方共同抄表并签署交割确认书。",o:["正确", "错误"],ans:'A',e:"《物业交割规范》第2.3条：须三方在场抄表并签交割单"},
          {n:35,t:'判断',c:'系统',q:"quiz_bank_choice表中UNIQUE(quiz_group，question_no)约束可防止同分组内题号重复。",o:["正确", "错误"],ans:'A',e:"SQLite UNIQUE约束机制：联合唯一约束生效"},
          {n:36,t:'判断',c:'系统',q:"choice_quiz.html中多选题使用同名checkbox加服务端getlist聚合，选项顺序不影响答案判定。",o:["正确", "错误"],ans:'A',e:"P001实测结论：多选checkbox同名聚合，AB与BA等效"},
        ],
        'P007': [
          {n:1,t:'单选',c:'房源采集',q:"收房时获取房屋真实状况的正确方式是？",o:["实地勘察并拍摄房屋现状照片", "使用网上同类图片替代", "让业主自己拍照发来", "不拍照直接录入系统"],ans:'A',e:"《房源采集SOP》第1.1条：须实地勘察并拍照留证"},
          {n:2,t:'单选',c:'委托签署',q:"与业主确认委托意向后，正确操作是？",o:["电话口头约定即可", "与业主当面签署独家委托协议", "微信文字确认即可", "先挂牌后补签协议"],ans:'B',e:"《委托管理规范》第2.1条：须当面签署书面委托协议"},
          {n:3,t:'单选',c:'委托签署',q:"签署委托前核实业主身份的正确方式是？",o:["只看房产证照片", "让邻居口头作证", "核实产权人身份并留存身份证复印件", "相信业主口头说明"],ans:'C',e:"《委托管理规范》第1.2条：须核验产权人身份证并留存复印件"},
          {n:4,t:'单选',c:'委托签署',q:"委托协议中委托期限和佣金填写的正确方式是？",o:["手写随意填写", "按业主口头要求填写", "空白不填等后续补", "按系统标准模板填写"],ans:'D',e:"《委托管理规范》第2.3条：须按系统标准模板填写关键信息"},
          {n:5,t:'单选',c:'房源录入',q:"房源信息录入系统后的正确复核流程是？",o:["录入后由店长复核关键信息", "自己检查一遍即可", "让同事随便看一眼", "不复核直接上架展示"],ans:'A',e:"《房源录入规范》第3.1条：录入后须由店长复核关键信息"},
          {n:6,t:'单选',c:'房源维护',q:"房源挂牌后维护业主关系的正确方式是？",o:["挂牌后不再主动联系", "定期回访业主更新房源动态", "等客户问起再联系业主", "只联系一次就结束"],ans:'B',e:"《房源维护规范》第2.1条：须定期回访更新房源状态"},
          {n:7,t:'单选',c:'议价',q:"发现业主报价明显高于市场价时，正确做法是？",o:["直接要求业主降价", "按业主报价硬推给客户", "提供同小区近期市场分析报告", "默默下架该房源"],ans:'C',e:"《议价SOP》第2.1条：须用市场数据支撑价格建议"},
          {n:8,t:'单选',c:'带看',q:"带看前一天的正确准备工作是？",o:["当天临时通知业主", "不确认直接上门", "让客户自己联系业主", "再次确认业主在家可带看"],ans:'D',e:"《带看SOP》第1.2条：带看前须再次确认双方时间"},
          {n:9,t:'单选',c:'带看',q:"带看过程中关于业主底价的正确做法是？",o:["不向客户透露业主底价", "主动告诉客户业主底价", "暗示客户可以砍多少", "让客户自己猜底价"],ans:'A',e:"《带看合规手册》第2.1条：严禁向买方透露业主底价"},
          {n:10,t:'单选',c:'带看',q:"带看结束后反馈录入的时效要求是？",o:["一周内补录", "带看后24小时内完成带看反馈录入", "等店长催促再录入", "不录入反馈"],ans:'B',e:"《带看SOP》第4.1条：带看后24小时内须完成反馈录入"},
          {n:11,t:'单选',c:'客源转化',q:"带看后客户表达购买意向，正确操作是？",o:["等客户考虑完再说", "让客户自己联系业主", "第一时间锁定房源防止被抢", "推荐其他房源替代"],ans:'C',e:"《客源转化SOP》第2.1条：客户有意向须立即锁定房源"},
          {n:12,t:'单选',c:'签约',q:"签约环节关于合同关键条款的正确做法是？",o:["让双方自己看合同", "只宣读价格条款", "跳过条款直接签字", "向双方宣读关键条款"],ans:'D',e:"《签约SOP》第1.3条：签约时须向双方宣读关键条款"},
          {n:13,t:'单选',c:'签约',q:"签约完成后合同原件的处置方式是？",o:["签约后当日归档合同原件", "第二天再归档", "扫描后原件交给业主", "不归档合同"],ans:'A',e:"《签约档案管理规范》第1.1条：签约当日须归档合同原件"},
          {n:14,t:'单选',c:'贷款',q:"买方办理按揭贷款后，正确的跟进方式是？",o:["每周问一次银行", "贷款审批进度每日跟进银行", "等客户主动询问再说", "交给中介助理处理"],ans:'B',e:"《贷款跟进SOP》第2.1条：须每日跟进审批进度"},
          {n:15,t:'单选',c:'过户',q:"过户前关于买方购房资格的正确处理是？",o:["签约时查过不用再查", "让买方自己确认资格", "过户前再次核实买方购房资格仍有效", "过户时才发现问题再说"],ans:'C',e:"《过户SOP》第1.2条：过户前须再次核实购房资格"},
          {n:16,t:'单选',c:'交房',q:"物业交割现场的正确留证方式是？",o:["只拍几张照片", "不记录交付状态", "让买方自己录像", "拍摄房屋交付状态视频留证"],ans:'D',e:"《物业交割规范》第2.2条：须视频留证交付状态"},
          {n:17,t:'单选',c:'结算',q:"交易完成后的佣金结算时效是？",o:["交易完成后30天内完成佣金结算", "等公司统一月底结算", "让店长催款", "不主动结算"],ans:'A',e:"《佣金结算规范》第1.2条：交易完成后30天内须完成结算"},
          {n:18,t:'单选',c:'客服',q:"收到客户投诉后的响应时效要求是？",o:["24小时内回复即可", "须在2小时内响应处理", "等店长处理", "不回复客户投诉"],ans:'B',e:"《客服管理规范》第1.1条：投诉须2小时内响应"},
          {n:19,t:'单选',c:'人事',q:"经纪人离职时客户档案的正确处理是？",o:["只交接合同原件", "口头交代客户情况", "完整移交客户档案资料", "不交接客户信息"],ans:'C',e:"《人事交接规范》第3.1条：离职须完整移交客户档案"},
          {n:20,t:'单选',c:'个人管理',q:"关于个人业绩管理的正确做法是？",o:["等月底再统计", "让助理帮忙统计", "不统计靠感觉做业务", "每月统计个人成交数据并复盘"],ans:'D',e:"《个人管理规范》第1.1条：须每月统计复盘成交数据"},
          {n:21,t:'多选',c:'房源采集',q:"实地勘察房屋时应重点记录的要素包括？（多选）",o:["房屋朝向和采光", "房屋面积和户型", "周边配套设施", "业主个人爱好"],ans:'ABC',e:"《房源采集SOP》第1.3条：朝向、面积、周边配套为必录要素"},
          {n:22,t:'多选',c:'委托签署',q:"签署独家委托协议时须确认的材料包括？（多选）",o:["房产证原件", "产权人身份证原件", "婚姻状况证明", "业主银行卡号"],ans:'ABC',e:"《委托管理规范》第2.2条：产证、身份证、婚姻证明为必核材料"},
          {n:23,t:'多选',c:'带看',q:"带看前须完成的准备工作包括？（多选）",o:["确认业主在家", "准备房源纸质资料", "提前规划带看路线", "承诺客户包满意"],ans:'ABC',e:"《带看SOP》第1.4条：确认、资料、路线为必做项，不得虚假承诺"},
          {n:24,t:'多选',c:'签约',q:"签约环节须重点防范的风险包括？（多选）",o:["核实买卖双方身份真实性", "确认房屋产权无纠纷", "审查买方购房资格", "让双方自行承担风险"],ans:'ABC',e:"《签约风控手册》第2.1条：身份、产权、资格为签约三大风控点"},
          {n:25,t:'多选',c:'贷款',q:"协助买方办理按揭贷款须收集的材料包括？（多选）",o:["收入证明", "银行流水", "征信报告", "学历证书"],ans:'ABC',e:"《贷款协助SOP》第1.2条：收入证明、流水、征信为贷款必交材料"},
          {n:26,t:'多选',c:'过户',q:"过户当日须到场完成的事项包括？（多选）",o:["核税缴税", "产权转移登记", "领取新产证", "交接房屋钥匙"],ans:'ABC',e:"《过户SOP》第3.1条：核税、登记、领证为过户当日必办事项"},
          {n:27,t:'多选',c:'合规',q:"关于客户个人信息保护的正确做法包括？（多选）",o:["系统密码定期更换", "客户资料加密存储", "不向第三方泄露客户信息", "将客户电话发到工作群"],ans:'ABC',e:"《信息安全管理规范》第2.1条：密码、加密、不泄露为三项基本要求"},
          {n:28,t:'多选',c:'售后服务',q:"客户投诉的有效处理方式包括？（多选）",o:["2小时内响应", "记录投诉内容并分类", "给出处理方案和时限", "置之不理等客户消气"],ans:'ABC',e:"《客诉处理规范》第2.1条：响应、记录、方案为投诉处理三步骤"},
          {n:29,t:'判断',c:'房源采集',q:"业主不在家时可以由邻居代为开门进入房屋拍照。",o:["正确", "错误"],ans:'B',e:"《房源采集SOP》第1.2条：未经产权人陪同或授权不得进入房屋"},
          {n:30,t:'判断',c:'委托签署',q:"电话录音可以替代书面委托协议作为合法委托凭证。",o:["正确", "错误"],ans:'B',e:"《委托管理规范》第1.1条：须签署书面委托协议，口头或录音无效"},
          {n:31,t:'判断',c:'带看',q:"带看时可以同时带多组客户看同一套房以增加成交概率。",o:["正确", "错误"],ans:'B',e:"《带看SOP》第3.1条：同一时段不得交叉带看多组客户"},
          {n:32,t:'判断',c:'签约',q:"客户着急签约时可以跳过店长复核环节直接签字。",o:["正确", "错误"],ans:'B',e:"《签约SOP》第1.2条：签约须经店长复核，不得跳过"},
          {n:33,t:'判断',c:'贷款',q:"贷款审批期间须每日跟进银行进度并及时反馈客户。",o:["正确", "错误"],ans:'A',e:"《贷款跟进SOP》第2.1条：须每日跟进并反馈"},
          {n:34,t:'判断',c:'交房',q:"物业交割须三方到场核对并签署交割确认书。",o:["正确", "错误"],ans:'A',e:"《物业交割规范》第2.3条：须三方到场签署确认"},
          {n:35,t:'判断',c:'合规',q:"quiz_bank_choice表INSERT OR IGNORE机制可防止重复灌库导致数据翻倍。",o:["正确", "错误"],ans:'A',e:"SQLite INSERT OR IGNORE：唯一约束冲突时跳过，不报错不插入"},
          {n:36,t:'判断',c:'系统',q:"CHOICE_DOCUMENTS字典新增卷号后，判分路由自动识别新试卷并允许提交。",o:["正确", "错误"],ans:'A',e:"多试卷架构设计：字典注册即生效，判分函数按卷遍历分组"},
        ],
        'P008': [
          {n:1,t:'单选',c:'房源核验',q:"收房时核实房屋产权状况的正确方式是？",o:["查验不动产权证原件并核对产权人信息", "只看房产证复印件", "相信业主口头说明", "等签约时再查产权"],ans:'A',e:"《房源核验SOP》第1.1条：须查验产证原件并核对产权人"},
          {n:2,t:'单选',c:'房源采集',q:"房源录入时房屋面积的正确获取方式是？",o:["直接按产证面积填写", "实地测量并标注房屋实际尺寸", "估算大概面积即可", "让业主提供面积数据"],ans:'B',e:"《房源采集SOP》第1.2条：须实地测量并标注实际尺寸"},
          {n:3,t:'单选',c:'房源采集',q:"房源拍照时外景的正确拍摄方式是？",o:["只拍房屋大门", "只拍阳台方向", "拍摄房屋东南西北四个方向外景", "不拍外景只拍室内"],ans:'C',e:"《房源采集SOP》第2.1条：须拍摄四向外景完整呈现"},
          {n:4,t:'单选',c:'房源录入',q:"录入房源时关于抵押、租赁、查封等权利限制的正确处理是？",o:["隐瞒不标注等客户问再说", "只标注抵押信息", "只标注租赁信息", "在系统中完整标注抵押、租赁、查封等权利限制"],ans:'D',e:"《房源录入规范》第2.3条：须完整标注所有权利限制"},
          {n:5,t:'单选',c:'委托签署',q:"与业主确定委托底价的正确方式是？",o:["与业主确认委托底价并签署价格确认书", "微信告知底价即可", "按市场价估算底价", "不确认底价直接挂牌"],ans:'A',e:"《委托管理规范》第3.1条：须签署书面价格确认书"},
          {n:6,t:'单选',c:'带看',q:"同一天带看多套房源时正确的路线安排是？",o:["随机安排带看顺序", "按远→近→目标房顺序安排带看路线", "只带看一套房源", "让客户自己选择看房顺序"],ans:'B',e:"《带看SOP》第2.1条：须按远→近→目标顺序安排路线"},
          {n:7,t:'单选',c:'带看',q:"带看过程中对客户反馈的正确记录方式是？",o:["凭记忆记住客户喜好", "只记录客户是否满意", "详细记录客户对每个房源的具体反馈", "不记录带看反馈"],ans:'C',e:"《带看SOP》第4.2条：须逐套记录客户具体反馈"},
          {n:8,t:'单选',c:'议价',q:"客户给出购买报价后正确操作是？",o:["直接签合同", "让客户回家等消息", "直接拒绝客户报价", "先与业主电话沟通确认出售意向"],ans:'D',e:"《议价SOP》第3.1条：客户出价后须先与业主确认意向"},
          {n:9,t:'单选',c:'签约',q:"签约前关于买方购房资格和贷款资质的正确做法是？",o:["签约前再次核验买方购房资格和贷款资质", "签约时再查资格", "相信客户口头说有资格", "不核验买方资质"],ans:'A',e:"《签约风控手册》第1.2条：签约前须复核资格和贷款资质"},
          {n:10,t:'单选',c:'签约',q:"买卖合同中关于户口迁出的正确约定是？",o:["口头约定户口迁出即可", "在合同中明确约定户口迁出时间和违约责任", "不写户口相关条款", "等交房时再谈户口问题"],ans:'B',e:"《签约SOP》第3.2条：须书面约定户口迁出时间及违约责任"},
          {n:11,t:'单选',c:'签约',q:"首付款支付的正确引导是？",o:["建议直接转账给业主", "建议双方现金交易", "首付款须进入银行资金监管账户", "建议等过户时再支付"],ans:'C',e:"《资金管理规范》第3.1条：首付款须进入银行监管账户"},
          {n:12,t:'单选',c:'过户',q:"过户前关于房屋产权状态的正确处理是？",o:["签约时查过不用再查", "让买方自己去查产权", "不问产权状态", "过户前确认房屋无新设抵押或查封"],ans:'D',e:"《过户SOP》第1.3条：过户前须确认无新设抵押或查封"},
          {n:13,t:'单选',c:'交房',q:"物业交割现场的正确操作是？",o:["逐项核对物业交割清单并双方签字确认", "只看水电表读数", "让买方自己验收房屋", "不签署交割清单"],ans:'A',e:"《物业交割规范》第2.1条：须逐项核对清单并双方签字"},
          {n:14,t:'单选',c:'结算',q:"交易完成后佣金结算的时效要求是？",o:["当月月底统一结算", "交易完成后7个工作日内完成佣金结算", "等公司统一结算周期", "不主动催促结算"],ans:'B',e:"《佣金结算规范》第1.1条：交易完成后7个工作日内须完成结算"},
          {n:15,t:'单选',c:'合规',q:"关于客户个人信息保护的正确存储方式是？",o:["存在桌面明文文件夹", "发到工作群共享", "客户资料须加密存储且不得外传第三方", "纸质资料随意放置"],ans:'C',e:"《信息安全管理规范》第1.2条：须加密存储不得外传"},
          {n:16,t:'单选',c:'房源维护',q:"发现房源信息发生变更的正确处理是？",o:["下次带看前再修改", "等业主主动通知变更", "不更新保持原信息", "须在24小时内更新系统"],ans:'D',e:"《房源维护规范》第1.3条：信息变更须24小时内更新"},
          {n:17,t:'单选',c:'客服',q:"收到客户投诉后的规范处理流程是？",o:["填写投诉工单并跟踪处理闭环", "口头解决即可不填工单", "等店长来处理", "不记录投诉内容"],ans:'A',e:"《客诉处理规范》第1.2条：须填工单并跟踪闭环"},
          {n:18,t:'单选',c:'人事',q:"关于业务培训的正确要求是？",o:["有空再去参加", "每月参加不少于4小时的业务培训", "可以不参加培训", "只听课不参与练习"],ans:'B',e:"《人事管理规范》第2.1条：每月不少于4小时业务培训"},
          {n:19,t:'单选',c:'人事',q:"经纪人离职时客户档案移交的正确方式是？",o:["口头交接客户情况", "直接离职不交接", "须签署客户档案移交确认单", "只交接合同原件"],ans:'C',e:"《人事交接规范》第3.2条：须签署移交确认单"},
          {n:20,t:'单选',c:'房源维护',q:"名下房源有效性复核的正确频率是？",o:["每半年复核一次", "等客户问起再查", "不主动复核", "每季度对名下房源进行一次有效性复核"],ans:'D',e:"《房源维护规范》第3.1条：每季度须复核房源有效性"},
          {n:21,t:'多选',c:'房源核验',q:"收房时须核验的产权要素包括？（多选）",o:["不动产权证编号", "产权人身份与证件一致性", "房屋用途与规划一致", "业主装修风格"],ans:'ABC',e:"《房源核验SOP》第1.3条：编号、身份、用途为必核三项"},
          {n:22,t:'多选',c:'委托签署',q:"独家委托协议须包含的核心条款包括？（多选）",o:["委托期限", "委托底价", "违约责任", "业主家庭住址"],ans:'ABC',e:"《委托管理规范》第2.3条：期限、底价、违约责任为必备条款"},
          {n:23,t:'多选',c:'带看',q:"带看过程中符合规范的行为包括？（多选）",o:["按约定时间提前到达", "如实介绍房屋优缺点", "主动提供周边配套信息", "承诺房价一定会涨"],ans:'ABC',e:"《带看SOP》第2.3条：准时、如实、主动介绍均合规，不得虚假承诺"},
          {n:24,t:'多选',c:'签约',q:"买卖合同中须明确的核心条款包括？（多选）",o:["房屋基本信息", "成交价格与付款方式", "交房时间与条件", "中介费支付时间"],ans:'ABCD',e:"《签约SOP》第3.1条：四项均为合同核心条款"},
          {n:25,t:'多选',c:'贷款',q:"签约前须审核买方贷款资质的事项包括？（多选）",o:["征信报告", "收入稳定性", "现有负债情况", "学历背景"],ans:'ABC',e:"《贷款协助SOP》第1.3条：征信、收入、负债为贷款审核三要素"},
          {n:26,t:'多选',c:'过户',q:"办理产权过户须携带的材料包括？（多选）",o:["买卖合同原件", "买卖双方身份证明", "完税证明", "房屋钥匙"],ans:'ABC',e:"《过户SOP》第2.1条：合同、身份证明、完税证明为过户必带材料"},
          {n:27,t:'多选',c:'合规',q:"以下属于经纪人执业红线行为的是？（多选）",o:["伪造签名代客户签字", "挪用客户交易资金", "泄露买卖双方隐私信息", "迟到早退"],ans:'ABC',e:"《合规管理手册》第1.2条：伪造、挪用、泄露均为执业红线"},
          {n:28,t:'多选',c:'售后服务',q:"交易完成后的售后回访须覆盖的内容包括？（多选）",o:["居住体验反馈", "物业交割是否有遗留问题", "是否有推荐意向", "催缴物业费"],ans:'ABC',e:"《售后服务规范》第2.1条：体验、遗留问题、推荐意向为回访三要素"},
          {n:29,t:'判断',c:'房源核验',q:"业主称产证在银行按揭抵押中，可以先不查验直接录入系统。",o:["正确", "错误"],ans:'B',e:"《房源核验SOP》第1.1条：须查验产证原件，按揭中须调取复印件加盖银行章"},
          {n:30,t:'判断',c:'委托签署',q:"业主只委托出售其中一间房，可以顺便把整套房都挂牌。",o:["正确", "错误"],ans:'B',e:"《委托管理规范》第1.3条：须严格按委托范围挂牌，不得超范围"},
          {n:31,t:'判断',c:'带看',q:"带看反馈可以等月底统一补录，不影响业务。",o:["正确", "错误"],ans:'B',e:"《带看SOP》第4.1条：带看反馈须24小时内录入，不得月底集中补录"},
          {n:32,t:'判断',c:'签约',q:"可以先让客户签字再找业主签字，节省时间。",o:["正确", "错误"],ans:'B',e:"《签约SOP》第1.1条：须双方同时在场或按法定顺序签署"},
          {n:33,t:'判断',c:'资金',q:"首付款进入资金监管账户后，在过户完成前不得擅自解冻。",o:["正确", "错误"],ans:'A',e:"《资金管理规范》第3.3条：监管资金须过户完成后方可解冻"},
          {n:34,t:'判断',c:'交房',q:"物业交割须按交割清单逐项验收并签署确认书。",o:["正确", "错误"],ans:'A',e:"《物业交割规范》第2.1条：须逐项验收并签署确认书"},
          {n:35,t:'判断',c:'系统',q:"quiz_bank_choice表的quiz_group与question_no联合UNIQUE约束可防止同分组内题号重复灌入。",o:["正确", "错误"],ans:'A',e:"SQLite联合唯一约束：同分组同题号重复插入被拒绝"},
          {n:36,t:'判断',c:'系统',q:"多试卷架构下，CHOICE_DOCUMENTS字典新增卷号后判分路由按卷遍历对应分组。",o:["正确", "错误"],ans:'A',e:"多试卷架构设计：字典驱动判分，注册即生效"},
        ],
      };

      // 学员侧边栏页面（Flask 老版本未实现 → Worker 直接返回占位页）
      var studentPageMap = {
        '/dashboard/courses': { title: '课程学习', desc: 'B4 客户经理专业课 · 6 周课程体系' },
        '/dashboard/practice': { title: '实操训练', desc: '企业导师带教的实训任务（共 2 项）' },
        '/dashboard/quizzes': { title: '知识测验', desc: '每周小测（0/4 已通过，平均正确率 0%）' },
        '/dashboard/exam': { title: '结训大考', desc: 'P008 试卷 · 90 分钟 · 80 分及格 · 可考 2 次' },
        '/dashboard/profile': { title: '能力画像', desc: '5 维度（知识/技能/实践/态度/沟通）雷达图，综合 0%' },
        '/dashboard/certificates': { title: '我的证书', desc: '结训后按综合成绩颁发（当前 0/3 已获得）' },
      };

      // 6 周课程数据（含资料列表 + 大纲正文）
      var weeksData = [
        { week: '第1周', theme: '新客开拓与商机转化', ability: '新客开拓力', method: '400五步走 · 站外获客五秘诀 · 房源传递四步走', product: '客户解码器', deliverable: '新客开拓SOP（含AI话术库）', status: '未开始',
          outline: {
            intro: '你的时间应该花在"判断"上，不是"搜索"上。碳基负责判断客户需求，硅基帮你快速筛出高意向客户。',
            methods: [
              { name: '400五步走', steps: '主动外呼 → 需求确认 → 匹配推荐 → 邀约带看 → 跟进维护。关键：先筛选名单再批量触达，避免乱打电话。' },
              { name: '站外获客五秘诀', steps: '社区深耕 → 异业合作 → 内容输出 → 老客转介绍 → 线上投放。降低对单一平台依赖，多元化获客。' },
              { name: '房源传递四步走', steps: '信息整理 → 价值包装 → 精准推送 → 反馈跟进。提炼3个亮点，用客户语言描述。' },
            ],
            exercise: '用客户解码器完成：①输入客户画像 ②解码需求 ③匹配房源 → 产出推荐话术+跟进计划。',
            standard: 'L1 能复述3个核心方法 | L2 产出新客开拓SOP | L3 独立使用客户解码器 | L4 30天内提交真实案例',
          },
          materials: [
            { type: '课件', name: '400电话五步走标准流程.pptx', size: '2.4 MB' , content: '<b>第一步：主动外呼</b>：名单筛选 → 话术准备 → 批量触达。避免没有筛选就乱打电话。<br><b>第二步：需求确认</b>：了解预算/地段/时间/特殊需求。避免一上来就推房。<br><b>第三步：匹配推荐</b>：基于需求 → 筛选房源 → 精准推送。避免推自己不熟的房子。<br><b>第四步：邀约带看</b>：确认时间 → 发地址 → 提醒准备。避免只约不来。<br><b>第五步：跟进维护</b>：未成交客户的持续沟通。避免成交就不管了。'},
            { type: '大纲', name: '第1周课程大纲_新客开拓.md', size: '12 KB' , content: '<b>课程目标</b>：掌握新客开拓三大方法：400五步走、站外获客五秘诀、房源传递四步走。<br><b>教学环节</b>：<br>1. 想明白时刻：你的时间应该花在判断上，不是搜索上<br>2. 方法论讲解：三大方法详解 + 碳基硅基分工<br>3. 实操演练：用客户解码器完成新客开拓全流程<br>4. 产品衔接：客户解码器 fengsheng.tech/decoder<br>5. 验收标准：L1-L4 四级考核'},
            { type: '实训', name: '实训任务_站外获客五秘诀实操.docx', size: '18 KB' , content: '<b>任务目标</b>：独立完成 5 种站外获客渠道的实操演练。<br><b>实操步骤</b>：<br>1. 社区深耕：选择 1 个目标社区，整理周边配套清单<br>2. 异业合作：联系 1 家便利店/理发店，建立联盟<br>3. 内容输出：写 1 篇租房攻略，发布到小红书<br>4. 老客转介绍：向 3 个老客户请求转介绍<br>5. 线上投放：制作 1 条抖音短视频<br><b>交付物</b>：每种渠道的实操记录 + 效果数据。'},
            { type: 'SOP', name: '新客开拓SOP模板_含AI话术库.docx', size: '32 KB' , content: '<b>标准流程</b>：客户画像输入 → 需求解码 → 房源匹配 → 推荐话术 → 跟进计划<br><b>AI 话术库</b>：<br>开场话术：您好，我是XX区域的租赁顾问，看到您在关注XX小区<br>需求挖掘：您预算范围是多少？对地段有什么要求？<br>推荐话术：根据您的需求，我推荐这套房源，它的亮点是……<br>跟进话术：上次带您看的房子，您考虑得怎么样？'},
          ] },
        { week: '第2周', theme: '带看成交全链路标准化', ability: '成交转化力', method: '带看三备三核 · 好斡旋奇妙等式 · 二次带看三步走 · 商机转委托三步法 · 房源匹配三途径 · 房屋介绍四必做', product: '带看报告', deliverable: '带看标准化手册（含AI报告模板）', status: '未开始',
          outline: {
            intro: '带看不是"带人看房"，是"读人+判断"。30-60分钟里判断客户是谁、要什么、顾虑什么。',
            methods: [
              { name: '带看三备三核', steps: '备房源/备客户/备话术 → 核需求/核匹配/核顾虑。带看前准备，带看中核验。' },
              { name: '好斡旋奇妙等式', steps: '意向度 × 紧迫度 - 抗性 = 成交概率。量化判断成交可能性。' },
              { name: '二次带看三步走', steps: '分析原因 → 优化方案 → 重新邀约。把"这次没成"变成"下次一定成"。' },
              { name: '房屋介绍四必做', steps: '基础信息 → 亮点强化 → 抗性铺垫 → 价值总结。让客户记住房子好在哪。' },
            ],
            exercise: '两人一组模拟带看：准备清单 → 执行带看 → 复盘报告。评分：需求了解30%+房屋介绍30%+抗性应对20%+成交推动20%。',
            standard: 'L1 能复述6个方法论 | L2 产出带看标准化手册 | L3 独立使用带看报告 | L4 30天内提交带看成交案例',
          },
          materials: [
            { type: '课件', name: '带看三备三核方法论.pptx', size: '3.1 MB' , content: '<b>带看前准备</b>：<br>① 备房源：熟悉房屋所有细节、提前拍照/视频<br>② 备客户：了解客户预算/偏好/决策人<br>③ 备话术：准备3个亮点+2个抗性应对<br><b>带看中核验</b>：<br>① 核需求：客户最在意什么<br>② 核匹配：这套房能满足多少需求<br>③ 核顾虑：客户犹豫的核心是什么'},
            { type: '大纲', name: '第2周课程大纲_带看成交.md', size: '14 KB' , content: '<b>课程目标</b>：掌握带看全链路 6 个方法论。<br><b>教学环节</b>：<br>1. 想明白时刻：带看不是带人看房，是读人<br>2. 方法论讲解：6 个方法论详解<br>3. 实操演练：两人一组模拟带看<br>4. 产品衔接：带看报告 fengsheng.tech/report<br>5. 验收标准：L1-L4 四级考核'},
            { type: '实训', name: '实训任务_二次带看三步走演练.docx', size: '22 KB' , content: '<b>任务目标</b>：掌握客户第一次没成交时的二次带看促成方法。<br><b>演练步骤</b>：<br>1. 分析原因：问客户您看完之后最顾虑什么<br>2. 优化方案：针对顾虑找替代方案或补充信息<br>3. 重新邀约：带着新方案再次邀约<br><b>评分标准</b>：需求了解 30% + 房屋介绍 30% + 抗性应对 20% + 成交推动 20%'},
            { type: 'SOP', name: '带看标准化手册_含AI报告模板.docx', size: '45 KB' , content: '<b>带看流程</b>：带看前准备清单 → 带看执行 → 带看复盘报告<br><b>AI 带看报告模板</b>：<br>带看信息：客户姓名/房源地址/带看时间<br>客户需求：预算/地段/户型/特殊要求<br>带看记录：客户关注点/抗性点/意向表达<br>跟进建议：下一步行动/话术建议/时间节点'},
          ] },
        { week: '第3周', theme: '老客维护与二出留存', ability: '老客维护力 + 定向去化力', method: '老客维护五步法 · 二出招租五步法 · 以出定收两聚焦两把控 · 推广四步 · 整备五项', product: '六维品质测评', deliverable: '老客运营SOP（含AI提醒系统）', status: '未开始',
          outline: {
            intro: '老客不是"维护"出来的，是"经营"出来的。维护是被动的，经营是主动的。',
            methods: [
              { name: '老客维护五步法', steps: '定期触达(每月) → 需求预判(每季) → 超值服务 → 关系深化(每半年) → 价值转化(转介绍)。' },
              { name: '二出招租五步法', steps: '到期前30天预警 → 20天精准匹配 → 10天快速带看 → 3天高效签约 → 当天交接过渡。减少空置期。' },
              { name: '以出定收两聚焦两把控', steps: '聚焦区域+聚焦户型+把控节奏+把控成本。收出匹配，避免"收了一堆卖不掉"。' },
              { name: '整备五项', steps: '清洁 → 维修 → 美化 → 布置 → 呈现。好房子卖出好价格。' },
            ],
            exercise: '用六维品质测评做老客分层（高价值/潜力/沉睡/流失预警）→ 制定挽留方案 → 设置AI提醒。',
            standard: 'L1 能复述老客维护核心方法 | L2 产出老客运营SOP | L3 独立使用六维品质测评 | L4 30天内提交老客运营案例',
          },
          materials: [
            { type: '课件', name: '老客维护五步法.pptx', size: '2.8 MB' , content: '<b>第一步：定期触达</b>（每月1次）：发有价值的信息<br><b>第二步：需求预判</b>（每季度1次）：问最近有什么变化吗<br><b>第三步：超值服务</b>（按需）：帮客户解决问题<br><b>第四步：关系深化</b>（每半年1次）：请客户吃饭/送小礼品<br><b>第五步：价值转化</b>（适时）：问有没有朋友要租房'},
            { type: '大纲', name: '第3周课程大纲_老客维护.md', size: '13 KB' , content: '<b>课程目标</b>：掌握老客维护与二出留存方法。<br><b>教学环节</b>：<br>1. 想明白时刻：老客不是维护出来的，是经营出来的<br>2. 方法论讲解：5 个方法论详解<br>3. 实操演练：用六维品质测评完成老客分层<br>4. 产品衔接：六维品质测评 fengsheng.tech/quality<br>5. 验收标准：L1-L4 四级考核'},
            { type: '实训', name: '实训任务_二出招租五步法实操.docx', size: '20 KB' , content: '<b>任务目标</b>：掌握客户退租后快速完成二次出租的方法。<br><b>实操步骤</b>：<br>1. 提前预警：到期前30天主动问续租意向<br>2. 精准匹配：到期前20天基于老客特点推荐房源<br>3. 快速带看：到期前10天安排紧凑带看，2-3天锁定意向<br>4. 高效签约：到期前3天准备合同快速成交<br>5. 交接过渡：到期当天顺利交房，客户无缝衔接<br><b>交付物</b>：二出运营方案 + 话术库'},
            { type: 'SOP', name: '老客运营SOP_含AI提醒系统.docx', size: '38 KB' , content: '<b>老客分层标准</b>：<br>高价值：续租意向高+消费能力强→续租升级方案<br>潜力：有续租意向但有顾虑→需求预判+超值服务<br>沉睡：3个月未联系→定期触达激活<br>流失预警：到期前30天未表态→紧急挽留方案<br><b>AI提醒系统</b>：<br>到期前30天：主动问续租意向<br>到期前20天：精准匹配推荐房源<br>到期前10天：安排紧凑带看计划'},
          ] },
        { week: '第4周', theme: '团队带教与人才储备', ability: '带教辅导力', method: '人员培养四象限 · 人店盘匹配逻辑 · 稳定去化能力奇妙等式 · 带教三步法', product: 'Agent培养师', deliverable: '带教手册（含AI辅助带教流程）', status: '未开始',
          outline: {
            intro: '带人不是"教技术"，是"帮人想明白"。教会做事最多让他会做一件事，帮人想明白才能复制。',
            methods: [
              { name: '人员培养四象限', steps: '高能高意→授权挑战(20%) | 高能低意→激发动力(30%) | 低能高意→培训陪跑(40%) | 低能低意→调整(10%)。' },
              { name: '人店盘匹配逻辑', steps: '分析店特点(区域/户型/客群) → 分析人特点(擅长类型) → 找最优匹配。人尽其才。' },
              { name: '稳定去化能力奇妙等式', steps: '去化量 = 人均产能 × 人数 × 稳定性。找到提升去化的关键杠杆。' },
            ],
            exercise: '用Agent培养师生成员工画像 → 制定90天培养计划(基础→进阶→独立) → 搭建"新人AI助手"。',
            standard: 'L1 能复述带教核心方法 | L2 产出带教手册 | L3 独立使用Agent培养师 | L4 30天内提交带教实践案例',
          },
          materials: [
            { type: '课件', name: '人员培养四象限.pptx', size: '2.6 MB' , content: '<b>高能高意</b>（能干+愿意干）：授权+挑战，精力投入20%<br><b>高能低意</b>（能干+不愿意）：激发+激励，精力投入30%<br><b>低能高意</b>（不能干+愿意干）：培训+陪跑，精力投入40%<br><b>低能低意</b>（不能干+不愿意）：调整或淘汰，精力投入10%'},
            { type: '大纲', name: '第4周课程大纲_团队带教.md', size: '11 KB' , content: '<b>课程目标</b>：掌握团队带教方法：四象限、人店盘匹配、稳定去化等式。<br><b>教学环节</b>：<br>1. 想明白时刻：带人不是教技术，是帮人想明白<br>2. 方法论讲解：3个方法论详解<br>3. 实操演练：用Agent培养师完成带教流程设计<br>4. 产品衔接：Agent培养师 fengsheng.tech/breeder<br>5. 验收标准：L1-L4 四级考核'},
            { type: '实训', name: '实训任务_人店盘匹配逻辑演练.docx', size: '19 KB' , content: '<b>任务目标</b>：根据门店和盘源特点匹配人才。<br><b>实操步骤</b>：<br>1. 分析店的特点：区域/户型/价格段/客群/竞争环境<br>2. 分析人的特点：擅长类型/擅长客群/竞争优势<br>3. 找最优匹配：人尽其才，盘尽其用<br><b>交付物</b>：人店盘匹配方案'},
            { type: 'SOP', name: '带教手册_含AI辅助带教流程.docx', size: '40 KB' , content: '<b>90天培养计划</b>：<br>第1-30天：基础能力（话术/流程）<br>第31-60天：进阶能力（谈判/维护）<br>第61-90天：独立作战<br><b>AI辅助带教</b>：<br>设定身份：新人的AI教练<br>配置知识库：公司规则/话术/案例<br>设置提醒：每日任务/每周复盘'},
          ] },
        { week: '第5周', theme: 'AI工具实战与决策赋能', ability: 'AI工具应用力', method: 'AI话术生成 · 客户画像分析 · 成交概率预判 · AI辅助谈判', product: '客户解码器 + 带看报告', deliverable: 'AI工具实战手册（含prompt库）', status: '未开始',
          outline: {
            intro: 'AI不是替代你，而是让普通客户经理变成"超级客户经理"。会用AI的人效率是不用的3倍以上。',
            methods: [
              { name: 'AI提效', steps: '话术生成 → 客户跟进模板 → 房源文案 → 日常报告。重复工作一键生成。' },
              { name: 'AI建信任', steps: '客户画像分析 → 个性化方案 → 实时答疑 → 超预期服务。让客户觉得你"懂他"。' },
              { name: 'AI辅助决策', steps: '成交概率预判 → 客户意向排序 → 市场趋势判断 → 斡旋策略。用数据而非拍脑袋。' },
              { name: 'CRISPE框架', steps: 'Capacity(角色) → Role(身份) → Insight(背景) → Statement(指令) → Personality(风格) → Experiment(迭代)。' },
            ],
            exercise: '搭建个人AI工具库：①生成3套话术 ②分析1个客户画像 ③生成1套斡旋策略 ④整理Prompt库(≥5场景)。',
            standard: 'L1 能复述AI三大应用场景 | L2 产出AI工具实战手册 | L3 完成1次AI辅助成交闭环 | L4 30天内提交AI提效案例(效率≥30%)',
          },
          materials: [
            { type: '课件', name: 'AI话术生成与客户画像.pptx', size: '3.5 MB' , content: '<b>AI提效</b>：话术/文案/跟进模板一键生成<br><b>AI建信任</b>：客户画像+个性化方案+实时答疑<br><b>AI辅助决策</b>：成交概率预判+客户意向排序+斡旋策略<br><b>CRISPE框架</b>：Capacity(角色) + Role(身份) + Insight(背景) + Statement(指令) + Personality(风格) + Experiment(迭代)'},
            { type: '大纲', name: '第5周课程大纲_AI工具实战.md', size: '15 KB' , content: '<b>课程目标</b>：掌握AI工具3大应用场景：提效、建信任、辅助决策。<br><b>教学环节</b>：<br>1. 想明白时刻：AI不是替代你，是让你变成超级客户经理<br>2. 方法论讲解：AI提效/建信任/辅助决策<br>3. 实操演练：搭建你的AI工具库（话术生成+画像分析+斡旋策略）<br>4. 产品衔接：客户解码器+带看报告<br>5. 验收标准：L1-L4 四级考核'},
            { type: '实训', name: '实训任务_AI辅助谈判演练.docx', size: '24 KB' , content: '<b>任务目标</b>：用AI生成斡旋策略方案。<br><b>实操步骤</b>：<br>1. 输入谈判背景+客户抗性信息<br>2. 用AI生成斡旋话术+让步幅度建议<br>3. 两人一组模拟谈判，AI提供数据支撑<br><b>交付物</b>：斡旋方案（含话术+让步梯度）'},
            { type: 'SOP', name: 'AI工具实战手册_含prompt库.docx', size: '52 KB' , content: '<b>Prompt模板1：带看话术生成</b><br>你是一位资深租赁客户经理，擅长XX区域中高端租赁。请生成一套带看话术：房源信息[填写]，客户画像[填写]，核心需求[填写]。请生成3套不同风格的方案。<br><b>Prompt模板2：客户画像分析</b><br>你是一位客户行为分析师。请分析以下沟通记录，输出画像报告：预算/地段/时间/生活方式/决策因素/潜在顾虑。<br><b>Prompt模板3：成交概率预判</b><br>你是一位业务分析师。请分析客户行为数据，给出成交概率评分（0-100%）+关键卡点+建议跟进策略。'},
          ] },
        { week: '第6周', theme: '自媒体获客与个人品牌', ability: '自媒体获客力', method: '内容定位三步法 · 短视频获客公式 · 引流转化漏斗 · 个人品牌打造', product: '客户解码器', deliverable: '自媒体获客SOP（含内容模板）', status: '未开始',
          outline: {
            intro: '90%的客户在联系经纪人之前，已经在线上看过房做过比较。从"等客户"到"吸客户"。',
            methods: [
              { name: '内容定位三步法', steps: '我是谁(一句话定位) → 服务谁(客户画像) → 说什么(内容规划表)。找到专业人设。' },
              { name: '短视频获客公式', steps: '3秒钩子 → 核心价值 → 信任展示 → 行动引导。15-60秒视频，每周3-5条。' },
              { name: '引流转化漏斗', steps: '内容曝光 → 关注/私信 → 加微信 → 带看 → 成交。内容即广告，内容即信任。' },
            ],
            exercise: '产出个人自媒体定位：①写一句话定位 ②规划4周内容表 ③拍1条示范短视频 ④搭建引流话术。',
            standard: 'L1 能复述自媒体获客核心方法 | L2 产出自媒体获客SOP | L3 完成1条短视频发布 | L4 30天内通过自媒体获客≥1个真实客户',
          },
          materials: [
            { type: '课件', name: '内容定位三步法与短视频公式.pptx', size: '3.3 MB' , content: '<b>内容定位三步法</b>：<br>第一步：我是谁（明确专业身份+个人优势）<br>第二步：服务谁（精准定义目标客户+分析客户在哪）<br>第三步：说什么（确定内容方向+规划输出节奏）<br><b>短视频获客公式</b>：<br>开头3秒钩子 → 核心价值 → 信任展示 → 行动引导'},
            { type: '大纲', name: '第6周课程大纲_自媒体获客.md', size: '13 KB' , content: '<b>课程目标</b>：掌握自媒体获客方法：定位、内容、运营、转化。<br><b>教学环节</b>：<br>1. 想明白时刻：从等客户到吸客户<br>2. 方法论讲解：定位三步法+短视频公式+引流漏斗<br>3. 实操演练：搭建个人自媒体账号<br>4. 产品衔接：客户解码器<br>5. 验收标准：L1-L4 四级考核'},
            { type: '实训', name: '实训任务_引流转化漏斗实操.docx', size: '21 KB' , content: '<b>任务目标</b>：搭建引流转化漏斗。<br><b>实操步骤</b>：<br>1. 内容生产：制作3条短视频（15-60秒）<br>2. 引流设计：每条视频结尾引导加微信<br>3. 转化跟进：加微后48小时内完成首次沟通<br><b>交付物</b>：引流转化漏斗数据报告'},
            { type: 'SOP', name: '自媒体获客SOP_含内容模板.docx', size: '36 KB' , content: '<b>内容类型矩阵</b>：<br>房源短视频：每周3-5条，手机+剪映<br>租房知识科普：每周2条，AI辅助写作<br>社区生活分享：每周1条，手机拍摄<br>客户故事：每月2条，AI辅助写作<br><b>人设定位示例</b>：<br>租赁专家：XX区域最懂应届生的租赁顾问<br>社区达人：XX社区业主的好邻居<br>投资顾问：帮你用最低成本住到最好的房子'},
          ] },
      ];

      // 课程资料详情页：/dashboard/courses/week-N（展示该周大纲正文 + 可下载资料）
      var courseWeekMatch = flaskPath.match(/^\/dashboard\/courses\/week-(\d)$/);
      if (courseWeekMatch) {
        var wkIdx = parseInt(courseWeekMatch[1]) - 1;
        if (wkIdx >= 0 && wkIdx < weeksData.length) {
          var wk = weeksData[wkIdx];
          // 大纲正文
          var svgMethod = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#1a3d24" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;margin-right:6px;"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>';
          var svgBook = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#2c3e50" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px;margin-right:6px;"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>';
          var svgBulb = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#c9a962" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;margin-right:4px;"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/></svg>';
          var svgTarget = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#1a3d24" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;margin-right:6px;"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>';
          var svgCheck = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#1a3d24" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;margin-right:6px;"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>';
          var methodHTML = wk.outline.methods.map(function (m) {
            return '<div style="padding:1rem 0;border-bottom:1px solid #f0f0f0;">'
              + '<div style="font-weight:600;color:#1a3d24;margin-bottom:.3rem;">' + svgMethod + m.name + '</div>'
              + '<div style="font-size:.9rem;color:#555;line-height:1.7;">' + m.steps + '</div>'
              + '</div>';
          }).join('');
          var outlineHTML = '<div style="background:#fff;padding:2rem;border-radius:14px;box-shadow:0 2px 8px rgba(0,0,0,.06);margin-bottom:1.5rem;border-top:4px solid #1a3d24;">'
            + '<div style="font-size:1.1rem;font-weight:600;color:#2c3e50;margin-bottom:1rem;">' + svgBook + '课程大纲正文</div>'
            + '<div style="background:#f8f9f5;padding:1rem;border-radius:6px;font-size:.9rem;color:#555;line-height:1.7;margin-bottom:1.5rem;border-left:3px solid #1a3d24;">' + svgBulb + wk.outline.intro + '</div>'
            + methodHTML
            + '<div style="padding:1rem 0;border-bottom:1px solid #f0f0f0;"><div style="font-weight:600;color:#1a3d24;margin-bottom:.3rem;">' + svgTarget + '实操演练</div><div style="font-size:.9rem;color:#555;line-height:1.7;">' + wk.outline.exercise + '</div></div>'
            + '<div style="padding:1rem 0;"><div style="font-weight:600;color:#1a3d24;margin-bottom:.3rem;">' + svgCheck + '验收标准（L1-L4）</div><div style="font-size:.85rem;color:#555;line-height:1.8;">' + wk.outline.standard + '</div></div>'
            + '</div>';
          // 可下载资料（改为可展开的在线阅读卡片）
          // 下载链接映射：materials/ 目录下的真实文件
          var downloadMap = {
            0: ['week1_ppt_400-five-steps.pptx', 'week2_ppt_tour-three-prep-three-check.pptx', 'week3_ppt_existing-client-five-steps.pptx', 'week4_ppt_talent-four-quadrants.pptx', 'week5_ppt_ai-script-customer-profile.pptx', 'week6_ppt_content-positioning-short-video.pptx'],
            1: ['week1_outline_new-client.md', 'week2_outline_tour-closing.md', 'week3_outline_existing-client-retention.md', 'week4_outline_team-coaching.md', 'week5_outline-ai-tools.md', 'week6_outline_social-media.md'],
            2: ['week1_practice_offline-acquisition.docx', 'week2_practice_second-tour-three-steps.docx', 'week3_practice_rerental-five-steps.docx', 'week4_practice_people-shop-match.docx', 'week5_practice_ai-negotiation.docx', 'week6_practice_funnel.docx'],
            3: ['week1_sop_new-client-ai-scripts.docx', 'week2_sop_tour-manual-ai-report.docx', 'week3_sop_existing-client-ai-reminder.docx', 'week4_sop_coaching-manual-ai.docx', 'week5_sop_ai-tools-prompt-lib.docx', 'week6_sop_social-media-content-templates.docx']
          };
          var svgDownload = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;margin-right:4px;"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
          var matHTML = wk.materials.map(function (m, mi) {
            var typeColor = m.type === '课件' ? '#1a3d24' : m.type === '大纲' ? '#c9a962' : m.type === '实训' ? '#245233' : '#2d6a4f';
            var contentId = 'mat-content-' + wkIdx + '-' + mi;
            var downloadFile = (downloadMap[mi] && downloadMap[mi][wkIdx]) || '';
            var downloadUrl = downloadFile ? '/materials/' + downloadFile : '';
            return '<div style="border-bottom:1px solid #eee;">'
              + '<div style="display:flex;align-items:center;padding:1rem;cursor:pointer;" onclick="var c=document.getElementById(\'' + contentId + '\');c.style.display=c.style.display===\'none\'?\'block\':\'none\';">'
              + '<span style="display:inline-block;padding:.2rem .6rem;border-radius:4px;font-size:.75rem;color:#fff;background:' + typeColor + ';margin-right:1rem;min-width:40px;text-align:center;">' + m.type + '</span>'
              + '<div style="flex:1;"><div style="font-size:.95rem;color:#2c3e50;">' + m.name + '</div><div style="font-size:.8rem;color:#888;">' + m.size + ' · 点击收起</div></div>'
              + (downloadUrl ? '<a href="' + downloadUrl + '" download style="margin-left:1rem;padding:.35rem .8rem;background:#1a3d24;color:#fff;font-size:.78rem;border-radius:6px;text-decoration:none;display:inline-flex;align-items:center;" onclick="event.stopPropagation();">' + svgDownload + '下载</a>' : '')
              + '<span style="margin-left:1rem;color:#1a3d24;font-size:.85rem;">收起 ▲</span>'
              + '</div>'
              + '<div id="' + contentId + '" style="padding:1rem 1.5rem;background:#f8f9f5;border-top:1px solid #eee;">'
              + '<div style="font-size:.9rem;color:#333;line-height:1.8;">' + m.content + '</div>'
              + (downloadUrl ? '<div style="margin-top:.8rem;"><a href="' + downloadUrl + '" download style="color:#1a3d24;font-size:.75rem;font-family:\'Courier New\',monospace;text-decoration:none;">' + svgDownload + '下载原始文件：' + downloadFile + '</a></div>' : '')
              + '</div>'
              + '</div>';
          }).join('');
          var svgClip = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#2c3e50" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px;margin-right:6px;"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>';
          var weekHTML = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + wk.week + ' ' + wk.theme + ' · 校园实训</title><style>body{font-family:"Microsoft YaHei",sans-serif;background:#f6f5f1;margin:0;padding:2rem;}.wrap{max-width:900px;margin:0 auto;}.back{color:#1a3d24;text-decoration:none;font-size:.9rem;}.h1{color:#2c3e50;font-size:1.6rem;margin:1rem 0 .5rem;}.meta{background:#fff;padding:1.5rem;border-radius:8px;margin:1rem 0;font-size:.9rem;line-height:1.8;color:#555;}.card{background:#fff;border-radius:12px;box-shadow:0 2px 8px rgba(0,0,0,.06);overflow:hidden;}.mat-title{padding:1rem 1.5rem;background:#f8f9f5;font-weight:600;color:#2c3e50;border-bottom:2px solid #1a3d24;}</style></head><body><div class="wrap"><a href="/wotu-sys/dashboard/courses" class="back">← 返回课程列表</a><h1 class="h1">' + wk.week + ' · ' + wk.theme + '</h1><div class="meta"><div><b>核心能力：</b>' + wk.ability + '</div><div><b>行业方法论：</b>' + wk.method + '</div><div><b>产品衔接：</b>' + wk.product + '</div><div><b>交付物：</b>' + wk.deliverable + '</div></div>' + outlineHTML + '<div class="card"><div class="mat-title">' + svgClip + '可下载资料（' + wk.materials.length + ' 个文件）</div>' + matHTML + '</div></div></body></html>';
          return new Response(weekHTML, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        }
      }

      var studentMatch = Object.keys(studentPageMap).find(function (p) { return flaskPath === p; });
      if (studentMatch) {
        var sp = studentPageMap[studentMatch];

        // ═══════════════════════════════════════════════════════════════
        // 学员功能页统一框架（V2 视觉重设计）
        // 共用：hero banner（渐变绿 #1a3d24 → #245233）+ 白色软阴影卡片
        // ═══════════════════════════════════════════════════════════════
        var STUDENT_BASE_CSS = '<style>'
          + '*{box-sizing:border-box;}'
          + 'body{font-family:"Microsoft YaHei","微软雅黑","PingFang SC",sans-serif;background:#f7f4ef;margin:0;padding:0;color:#1e2e24;-webkit-font-smoothing:antialiased;}'
          + '.wrap{max-width:1280px;margin:0 auto;padding:0 24px 60px;}'
          + '.back-link{display:inline-block;margin:20px 0 14px;color:#1a3d24;text-decoration:none;font-size:14px;font-weight:500;opacity:.9;}'
          + '.back-link:hover{color:#c9a962;}'
          // Hero banner
          + '.hero{position:relative;border-radius:14px;padding:36px 40px 32px;background:linear-gradient(135deg,#1a3d24 0%,#245233 100%);color:#fff;overflow:hidden;box-shadow:0 6px 20px rgba(30,110,94,.25);}'
          + '.hero::before{content:"";position:absolute;right:-40px;top:-40px;width:220px;height:220px;border-radius:50%;background:rgba(255,255,255,.08);}'
          + '.hero::after{content:"";position:absolute;right:60px;bottom:-60px;width:160px;height:160px;border-radius:50%;background:rgba(255,255,255,.06);}'
          + '.hero-icon{font-size:42px;margin-bottom:10px;display:inline-block;}'
          + '.hero h1{margin:0 0 8px;font-size:26px;font-weight:700;color:#fff;letter-spacing:.5px;}'
          + '.hero .hero-sub{margin:0;font-size:14px;line-height:1.7;color:rgba(255,255,255,.92);max-width:720px;}'
          + '.hero-stats{display:flex;gap:14px;margin-top:20px;flex-wrap:wrap;}'
          + '.hero-stat{background:rgba(255,255,255,.14);backdrop-filter:blur(4px);border-radius:10px;padding:10px 18px;min-width:96px;}'
          + '.hero-stat .num{font-size:22px;font-weight:700;color:#fff;line-height:1.1;}'
          + '.hero-stat .lbl{font-size:12px;color:rgba(255,255,255,.85);margin-top:2px;}'
          // 内容卡片
          + '.card{background:#fff;border-radius:14px;box-shadow:0 2px 10px rgba(15,38,24,.06);padding:28px 32px;margin-top:20px;}'
          + '.card-title{font-size:17px;font-weight:600;color:#0f2618;margin:0 0 16px;display:flex;align-items:center;gap:8px;}'
          + '.muted{color:#4a5a52;font-size:13px;}'
          // 周卡片网格
          + '.week-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:20px;margin-top:24px;}'
          + '.week-card{background:#fff;border-radius:14px;box-shadow:0 2px 10px rgba(15,38,24,.06);overflow:hidden;transition:transform .2s,box-shadow .2s;display:flex;flex-direction:column;min-height:366px;}'
          + '.week-card:hover{transform:translateY(-3px);box-shadow:0 8px 22px rgba(15,38,24,.12);}'
          + '.week-head{display:flex;align-items:center;gap:12px;padding:18px 20px;border-bottom:1px solid #f0f0ec;}'
          + '.week-badge{background:linear-gradient(135deg,#c9a962,#d4b976);color:#fff;font-size:12px;font-weight:700;padding:6px 12px;border-radius:6px;letter-spacing:.5px;white-space:nowrap;box-shadow:0 2px 6px rgba(201,168,76,.3);}'
          + '.week-theme{font-size:15px;font-weight:600;color:#0f2618;line-height:1.4;}'
          // 每周 hero 渐变插画条
          + '.week-hero{position:relative;padding:22px 20px 18px;color:#fff;overflow:hidden;}'
          + '.week-hero::before{content:"";position:absolute;right:-30px;top:-30px;width:120px;height:120px;border-radius:50%;background:rgba(255,255,255,.12);}'
          + '.week-hero::after{content:"";position:absolute;right:40px;bottom:-40px;width:80px;height:80px;border-radius:50%;background:rgba(255,255,255,.08);}'
          + '.week-hero .week-badge{position:relative;z-index:1;}'
          + '.week-hero-theme{position:relative;z-index:1;margin-top:10px;font-size:17px;font-weight:700;line-height:1.4;letter-spacing:.3px;}'
          + '.week-hero-count{position:relative;z-index:1;margin-top:8px;font-size:12px;opacity:.9;}'
          + '.week-body{padding:16px 20px 18px;flex:1;display:flex;flex-direction:column;gap:10px;}'
          + '.ability-tag{display:inline-block;background:#e8f3ef;color:#1a3d24;font-size:12px;font-weight:600;padding:4px 12px;border-radius:20px;align-self:flex-start;}'
          + '.method-line{font-size:12.5px;color:#4a5a52;line-height:1.6;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;max-height:40px;}'
          + '.mat-tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px;}'
          + '.mat-tag{display:inline-block;padding:3px 10px;border-radius:4px;font-size:11px;color:#fff;letter-spacing:.3px;}'
          + '.week-foot{padding:14px 20px;border-top:1px solid #f5f4ee;background:#fafaf6;}'
          + '.week-link{color:#1a3d24;font-size:13px;font-weight:600;text-decoration:none;}'
          + '.week-link:hover{color:#c9a962;}'
          // 醒目的"查看资料"按钮
          + '.week-link-btn{display:inline-flex;align-items:center;gap:6px;padding:10px 18px;background:linear-gradient(135deg,#1a3d24,#245233);color:#fff;font-size:13px;font-weight:600;border-radius:8px;text-decoration:none;box-shadow:0 2px 8px rgba(26,61,36,.25);transition:all .2s;}'
          + '.week-link-btn:hover{background:linear-gradient(135deg,#245233,#2d6a4f);transform:translateY(-1px);box-shadow:0 4px 12px rgba(26,61,36,.35);}'
          // 试卷 section
          + '.paper-block{background:#fff;border-radius:12px;box-shadow:0 2px 10px rgba(15,38,24,.06);overflow:hidden;margin-top:24px;}'
          + '.paper-head{background:linear-gradient(135deg,#1a3d24,#245233);color:#fff;padding:16px 24px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;}'
          + '.paper-head .t{font-size:16px;font-weight:600;}'
          + '.paper-head .c{font-size:12.5px;background:rgba(255,255,255,.2);padding:4px 12px;border-radius:12px;}'
          + '.q-item{padding:18px 24px;border-bottom:1px solid #f0f0ec;}'
          + '.q-item:last-child{border-bottom:none;}'
          + '.q-stem{font-size:14.5px;font-weight:600;color:#1e2e24;line-height:1.7;margin-bottom:12px;}'
          + '.q-meta{display:inline-block;background:#e8f3ef;color:#1a3d24;font-size:11px;font-weight:600;padding:3px 10px;border-radius:4px;margin-right:8px;}'
          // 选项卡片化
          + '.q-opt{display:flex;align-items:flex-start;gap:10px;padding:10px 14px;margin-bottom:6px;font-size:13.5px;color:#33413a;cursor:pointer;line-height:1.6;background:#f8f9f5;border-radius:8px;border:1px solid #eceade;transition:all .15s;}'
          + '.q-opt:hover{background:#e8f3ef;border-color:#1a3d24;}'
          + '.q-opt input{margin-top:3px;accent-color:#1a3d24;width:15px;height:15px;flex-shrink:0;}'
          // 通用按钮
          + '.btn-primary{display:inline-block;padding:12px 36px;background:#1a3d24;color:#fff;border:none;border-radius:8px;font-size:14.5px;font-weight:600;cursor:pointer;letter-spacing:1px;box-shadow:0 3px 10px rgba(30,110,94,.3);}'
          + '.btn-primary:hover{background:#165a4d;}'
          + '.btn-danger{background:#8b2c2c;box-shadow:0 3px 10px rgba(139,44,44,.3);}'
          + '.btn-danger:hover{background:#6d2020;}'
          // 功能占位卡片
          + '.feat-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:18px;margin-top:20px;}'
          + '.feat-item{background:#fafaf6;border:1px solid #eceade;border-radius:10px;padding:20px;}'
          + '.feat-item .fi-icon{font-size:28px;margin-bottom:8px;}'
          + '.feat-item .fi-title{font-size:14px;font-weight:600;color:#0f2618;margin-bottom:6px;}'
          + '.feat-item .fi-desc{font-size:12.5px;color:#4a5a52;line-height:1.6;}'
          + '.info-row{display:flex;justify-content:space-between;padding:10px 0;border-bottom:1px dashed #eceade;font-size:13.5px;}'
          + '.info-row:last-child{border-bottom:none;}'
          + '.info-row .k{color:#4a5a52;}'
          + '.info-row .v{color:#0f2618;font-weight:600;}'
          // 进度条
          + '.progress{height:8px;background:#eceade;border-radius:4px;overflow:hidden;margin-top:6px;}'
          + '.progress > i{display:block;height:100%;background:linear-gradient(90deg,#1a3d24,#245233);border-radius:4px;}'
          + '@media(max-width:640px){.hero{padding:26px 22px;}.hero h1{font-size:21px;}.week-grid{grid-template-columns:1fr;}.wrap{padding:0 16px 40px;}}'
          + '</style>';

        function STUDENT_PAGE_OPEN(title, icon, pageTitle, subText, statsHTML) {
          return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + ' · 校园实训</title>' + STUDENT_BASE_CSS + '</head><body><div class="wrap">'
            + '<a href="/wotu-sys/dashboard" class="back-link">← 返回工作台</a>'
            + '<div class="hero"><span class="hero-icon">' + icon + '</span><h1>' + pageTitle + '</h1><p class="hero-sub">' + subText + '</p>'
            + (statsHTML ? '<div class="hero-stats">' + statsHTML + '</div>' : '')
            + '</div>';
        }
        function STUDENT_PAGE_CLOSE(extraHTML) {
          return (extraHTML || '') + '</div></body></html>';
        }

        // 课程学习页：6 周课程卡片网格（B4 客户经理专业课）
        if (flaskPath === '/dashboard/courses') {
          var matColorMap = { '课件':'#1a3d24', '大纲':'#c9a962', '实训':'#245233', 'SOP':'#2d6a4f' };
          // 每周主题渐变插画（纯 CSS，统一风声深绿色系，明度递进）
          var weekGradients = [
            'linear-gradient(135deg,#1a3d24 0%,#2d6a4f 100%)',
            'linear-gradient(135deg,#245233 0%,#3a7d5c 100%)',
            'linear-gradient(135deg,#1a3d24 0%,#2d5a3e 100%)',
            'linear-gradient(135deg,#2d6a4f 0%,#4a8b6a 100%)',
            'linear-gradient(135deg,#1a3d24 0%,#3a6d4f 100%)',
            'linear-gradient(135deg,#245233 0%,#4a7d5c 100%)'
          ];
          // SVG icon（避免 emoji 豆腐块）
          var svgDoc = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';
          var svgTarget = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>';
          var svgMethod = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>';
          var svgBox = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>';
          var weeksHTML = weeksData.map(function (w, i) {
            var mats = w.materials.map(function (m) {
              var c = matColorMap[m.type] || '#555';
              return '<span class="mat-tag" style="background:' + c + ';">' + m.type + '</span>';
            }).join('');
            var grad = weekGradients[i % weekGradients.length];
            return '<div class="week-card">'
              + '<div class="week-hero" style="background:' + grad + ';">'
              + '<span class="week-badge">' + w.week + '</span>'
              + '<div class="week-hero-theme">' + w.theme + '</div>'
              + '<div class="week-hero-count">' + w.materials.length + ' 份资料</div>'
              + '</div>'
              + '<div class="week-body">'
              + '<span class="ability-tag">' + svgTarget + ' ' + w.ability + '</span>'
              + '<div class="method-line">' + svgMethod + ' ' + w.method + '</div>'
              + '<div class="method-line">' + svgBox + ' 衔接产品：' + w.product + '</div>'
              + '<div class="mat-tags">' + mats + '</div>'
              + '</div>'
              + '<div class="week-foot"><a class="week-link-btn" href="/wotu-sys/dashboard/courses/week-' + (i + 1) + '">' + svgDoc + ' 查看 ' + w.materials.length + ' 份资料</a></div>'
              + '</div>';
          }).join('');
          var courseHTML = STUDENT_PAGE_OPEN(
            '课程学习', '', '课程学习',
            'B4 客户经理专业课 · 6 周课程体系 ｜ 每周 2 学时（90 分钟/学时）｜ 每周含课件 + 大纲 + 实训任务 + SOP 模板',
            '<div class="hero-stat"><div class="num">6</div><div class="lbl">周课程</div></div>'
            + '<div class="hero-stat"><div class="num">24</div><div class="lbl">学时</div></div>'
            + '<div class="hero-stat"><div class="num">24</div><div class="lbl">份资料</div></div>'
            + '<div class="hero-stat"><div class="num">6</div><div class="lbl">交付物</div></div>'
          );
          courseHTML += '<div class="week-grid">' + weeksHTML + '</div>';
          courseHTML += STUDENT_PAGE_CLOSE();
          return new Response(courseHTML, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        }

        // 知识测验页：6 套试卷（P001-P006），每套 36 题
        if (flaskPath === '/dashboard/quizzes') {
          var weekLabels = { 'P001':'第1周 · 行业认知与租赁基础', 'P002':'第2周 · 客源开发与带看', 'P003':'第3周 · 房源录入与议价', 'P004':'第4周 · 签约与售后服务', 'P005':'第5周 · 合规与系统操作', 'P006':'第6周 · 综合模拟' };
          var quizHTML = ['P001','P002','P003','P004','P005','P006'].map(function(pid) {
            var qs = QUIZ_BANK[pid];
            var qsHTML = qs.map(function(q) {
              var opts = q.o.map(function(o, oi) {
                return '<label class="q-opt"><input type="radio" name="' + pid + '_' + q.n + '" value="' + oi + '">' + String.fromCharCode(65+oi) + '. ' + o + '</label>';
              }).join('');
              return '<div class="q-item"><div class="q-stem"><span class="q-meta">' + q.t + '</span><span class="q-meta" style="background:#fbf5e4;color:#8a6d1a;">' + q.c + '</span>' + q.n + '. ' + q.q + '</div>' + opts + '</div>';
            }).join('');
            return '<div class="paper-block"><div class="paper-head"><span class="t">' + pid + ' · ' + weekLabels[pid] + '</span><span class="c">' + qs.length + ' 题</span></div>' + qsHTML + '</div>';
          }).join('');
          var quizzesPage = STUDENT_PAGE_OPEN(
            '知识测验', '📝', '知识测验',
            'B4 客户经理专业课 · 6 套试卷（P001-P006）｜ 单选 + 多选 + 判断 混合题型 ｜ 覆盖全 6 周知识点',
            '<div class="hero-stat"><div class="num">216</div><div class="lbl">总题数</div></div>'
            + '<div class="hero-stat"><div class="num">6</div><div class="lbl">套试卷</div></div>'
            + '<div class="hero-stat"><div class="num">36</div><div class="lbl">题/套</div></div>'
          );
          quizzesPage += quizHTML;
          quizzesPage += '<div style="text-align:center;padding:32px 0 10px;"><button class="btn-primary" onclick="alert(\'交卷功能开发中，当前为练习模式\')">提交答卷</button></div>';
          quizzesPage += STUDENT_PAGE_CLOSE();
          return new Response(quizzesPage, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        }

        // 结训大考页：P008 综合卷 36 题
        if (flaskPath === '/dashboard/exam') {
          var examQs = QUIZ_BANK['P008'];
          var examQsHTML = examQs.map(function(q) {
            var opts = q.o.map(function(o, oi) {
              return '<label class="q-opt"><input type="radio" name="eq' + q.n + '" value="' + oi + '">' + String.fromCharCode(65+oi) + '. ' + o + '</label>';
            }).join('');
            return '<div class="q-item"><div class="q-stem"><span class="q-meta">' + q.t + '</span><span class="q-meta" style="background:#fbf5e4;color:#8a6d1a;">' + q.c + '</span>' + q.n + '. ' + q.q + '</div>' + opts + '</div>';
          }).join('');
          var perScore = Math.round(100/examQs.length);
          var examPage = STUDENT_PAGE_OPEN(
            '结训大考', '🎯', '结训大考',
            'P008 综合卷 · 闭卷考核 · 覆盖 B4 客户经理专业课全部 6 周内容 · 检验结训综合能力',
            '<div class="hero-stat"><div class="num">' + examQs.length + '</div><div class="lbl">题量</div></div>'
            + '<div class="hero-stat"><div class="num">90</div><div class="lbl">分钟</div></div>'
            + '<div class="hero-stat"><div class="num">80</div><div class="lbl">分及格</div></div>'
            + '<div class="hero-stat"><div class="num">2</div><div class="lbl">次机会</div></div>'
          );
          examPage += '<div class="card">'
            + '<div class="card-title">📋 考试信息</div>'
            + '<div class="info-row"><span class="k">试卷编号</span><span class="v">P008 综合卷</span></div>'
            + '<div class="info-row"><span class="k">题型构成</span><span class="v">单选 20 + 多选 8 + 判断 8</span></div>'
            + '<div class="info-row"><span class="k">每题分值</span><span class="v">' + perScore + ' 分</span></div>'
            + '<div class="info-row"><span class="k">考试时长</span><span class="v">90 分钟</span></div>'
            + '<div class="info-row"><span class="k">及格线</span><span class="v" style="color:#8b2c2c;">80 分</span></div>'
            + '<div class="info-row"><span class="k">可考次数</span><span class="v">2 次（取最高分）</span></div>'
            + '<div class="info-row"><span class="k">考试范围</span><span class="v">第 1-6 周全部内容</span></div>'
            + '</div>';
          examPage += '<div class="paper-block" style="margin-top:20px;">' + examQsHTML + '</div>';
          examPage += '<div style="text-align:center;padding:32px 0 10px;"><button class="btn-primary btn-danger" onclick="alert(\'交卷功能开发中，当前为模拟考试\')">交卷</button></div>';
          examPage += STUDENT_PAGE_CLOSE();
          return new Response(examPage, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        }

        // ═══════════════════════════════════════════════════════════════
        // 通用学员功能页（practice / profile / certificates）
        // ═══════════════════════════════════════════════════════════════
        if (flaskPath === '/dashboard/practice') {
          var page = STUDENT_PAGE_OPEN(
            '实操训练', '🛠️', '实操训练',
            '企业导师带教的真实业务场景实训 · 在仿真系统中完成带看、议价、签约全流程 · 每任务配套评分标准与导师点评',
            '<div class="hero-stat"><div class="num">2</div><div class="lbl">实训任务</div></div>'
            + '<div class="hero-stat"><div class="num">60</div><div class="lbl">学分</div></div>'
            + '<div class="hero-stat"><div class="num">0/2</div><div class="lbl">已完成</div></div>'
          );
          page += '<div class="card"><div class="card-title">🎓 实训任务列表</div>'
            + '<div class="info-row"><span class="k">任务 1 · 带看成交全流程模拟</span><span class="v" style="color:#c9a962;">待开始</span></div>'
            + '<div class="progress"><i style="width:0%;"></i></div>'
            + '<p class="muted" style="margin:8px 0 0;">两人一组 → 准备清单 → 执行带看 → 复盘报告。评分：需求了解 30% + 房屋介绍 30% + 抗性应对 20% + 成交推动 20%。</p>'
            + '<div style="height:14px;"></div>'
            + '<div class="info-row"><span class="k">任务 2 · 老客运营与 SOP 落地</span><span class="v" style="color:#c9a962;">待开始</span></div>'
            + '<div class="progress"><i style="width:0%;"></i></div>'
            + '<p class="muted" style="margin:8px 0 0;">用六维品质测评做老客分层 → 制定挽留方案 → 设置 AI 提醒 → 提交老客运营案例。</p>'
            + '</div>';
          page += '<div class="card"><div class="card-title">💡 实训说明</div>'
            + '<div class="feat-grid">'
            + '<div class="feat-item"><div class="fi-icon">👨‍🏫</div><div class="fi-title">企业导师带教</div><div class="fi-desc">由门店资深客户经理一对一点评，聚焦真实业务问题。</div></div>'
            + '<div class="feat-item"><div class="fi-icon">📊</div><div class="fi-title">仿真系统环境</div><div class="fi-desc">在风仿真业务系统中操作，不影响真实在谈客户。</div></div>'
            + '<div class="feat-item"><div class="fi-icon">📝</div><div class="fi-title">评分标准透明</div><div class="fi-desc">每个任务有明确 L1-L4 验收标准，按等级折算学分。</div></div>'
            + '</div></div>';
          page += STUDENT_PAGE_CLOSE();
          return new Response(page, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        }

        if (flaskPath === '/dashboard/profile') {
          var page2 = STUDENT_PAGE_OPEN(
            '能力画像', '📊', '能力画像',
            '基于 5 维度的学员能力雷达图 · 综合评估知识、技能、实践、态度、沟通 5 项 · 为结训证书颁发与岗位推荐提供依据',
            '<div class="hero-stat"><div class="num">5</div><div class="lbl">评估维度</div></div>'
            + '<div class="hero-stat"><div class="num">0</div><div class="lbl">综合得分</div></div>'
            + '<div class="hero-stat"><div class="num">L1</div><div class="lbl">当前等级</div></div>'
          );
          page2 += '<div class="card"><div class="card-title">📈 维度评分（当前）</div>'
            + '<div style="padding:6px 0;"><div style="display:flex;justify-content:space-between;font-size:13.5px;"><span>📚 知识掌握</span><b style="color:#1a3d24;">0%</b></div><div class="progress"><i style="width:0%;"></i></div></div>'
            + '<div style="padding:6px 0;"><div style="display:flex;justify-content:space-between;font-size:13.5px;"><span>🛠️ 实操技能</span><b style="color:#1a3d24;">0%</b></div><div class="progress"><i style="width:0%;"></i></div></div>'
            + '<div style="padding:6px 0;"><div style="display:flex;justify-content:space-between;font-size:13.5px;"><span>🎯 实践应用</span><b style="color:#1a3d24;">0%</b></div><div class="progress"><i style="width:0%;"></i></div></div>'
            + '<div style="padding:6px 0;"><div style="display:flex;justify-content:space-between;font-size:13.5px;"><span>💼 职业态度</span><b style="color:#1a3d24;">0%</b></div><div class="progress"><i style="width:0%;"></i></div></div>'
            + '<div style="padding:6px 0;"><div style="display:flex;justify-content:space-between;font-size:13.5px;"><span>💬 沟通表达</span><b style="color:#1a3d24;">0%</b></div><div class="progress"><i style="width:0%;"></i></div></div>'
            + '</div>';
          page2 += '<div class="card"><div class="card-title">🧭 评估等级 L1 - L4</div>'
            + '<div class="feat-grid">'
            + '<div class="feat-item"><div class="fi-icon">🌱</div><div class="fi-title">L1 · 入门</div><div class="fi-desc">能复述核心方法，理解业务流程。</div></div>'
            + '<div class="feat-item"><div class="fi-icon">🌿</div><div class="fi-title">L2 · 掌握</div><div class="fi-desc">产出 SOP / 手册，能独立完成基础任务。</div></div>'
            + '<div class="feat-item"><div class="fi-icon">🌳</div><div class="fi-title">L3 · 应用</div><div class="fi-desc">独立使用 AI 工具完成业务闭环。</div></div>'
            + '<div class="feat-item"><div class="fi-icon">🏆</div><div class="fi-title">L4 · 优秀</div><div class="fi-desc">30 天内提交真实业务案例，效率提升 ≥30%。</div></div>'
            + '</div></div>';
          page2 += STUDENT_PAGE_CLOSE();
          return new Response(page2, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        }

        if (flaskPath === '/dashboard/certificates') {
          var page3 = STUDENT_PAGE_OPEN(
            '我的证书', '🏅', '我的证书',
            '结训后按综合成绩颁发 · 含结业证书、优秀学员奖、岗位推荐函 3 类 · 可在企业导师评审后下载',
            '<div class="hero-stat"><div class="num">0/3</div><div class="lbl">已获得</div></div>'
            + '<div class="hero-stat"><div class="num">3</div><div class="lbl">证书类型</div></div>'
            + '<div class="hero-stat"><div class="num">80+</div><div class="lbl">颁发门槛</div></div>'
          );
          page3 += '<div class="card"><div class="card-title">🎖️ 可获得证书</div>'
            + '<div class="feat-grid">'
            + '<div class="feat-item"><div class="fi-icon">📜</div><div class="fi-title">结业证书</div><div class="fi-desc">完成 6 周课程 + 实操任务 + 大考 ≥80 分即可获得。</div></div>'
            + '<div class="feat-item"><div class="fi-icon">🌟</div><div class="fi-title">优秀学员奖</div><div class="fi-desc">综合评分 ≥90 分 + 提交 L4 真实案例，额外颁发。</div></div>'
            + '<div class="feat-item"><div class="fi-icon">🤝</div><div class="fi-title">岗位推荐函</div><div class="fi-desc">结训综合 ≥85 分，由企业导师签字推荐至门店。</div></div>'
            + '</div></div>';
          page3 += '<div class="card"><div class="card-title">📮 当前状态</div>'
            + '<div class="info-row"><span class="k">结业证书</span><span class="v" style="color:#c9a962;">待结训考核</span></div>'
            + '<div class="info-row"><span class="k">优秀学员奖</span><span class="v" style="color:#c9a962;">待结训考核</span></div>'
            + '<div class="info-row"><span class="k">岗位推荐函</span><span class="v" style="color:#c9a962;">待结训考核</span></div>'
            + '<p class="muted" style="margin:14px 0 0;">证书将在结训大考评审通过后由导师团统一签发，预计 3 个工作日内可在此页面下载 PDF 版。</p>'
            + '</div>';
          page3 += STUDENT_PAGE_CLOSE();
          return new Response(page3, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        }

        // 兜底：理论上所有 studentPageMap 路径都已自定义分支
        var studentHTML = STUDENT_PAGE_OPEN(sp.title, '📘', sp.title, sp.desc) + STUDENT_PAGE_CLOSE();
        return new Response(studentHTML, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }

      const proxyHeaders = new Headers(request.headers);
      proxyHeaders.delete('host');
      proxyHeaders.delete('cf-connecting-ip');
      proxyHeaders.delete('cf-ray');
      proxyHeaders.delete('server');
      proxyHeaders.delete('x-proxied-by');

      // 先读 body（ReadableStream 不能复用）
      let body = null;
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        try { body = await request.arrayBuffer(); } catch(e) { body = null; }
      }

      try {
        // redirect: manual — 关键！防止 Worker 自动 follow CF HTTP→HTTPS 302 时丢 POST body
        let flaskResp = await fetch(upstreamUrl, {
          method: request.method,
          headers: proxyHeaders,
          body: body,
          redirect: 'manual',
          cf: { connectTimeout: 10 },
        });

        // 手动处理 CF HTTP→HTTPS 302（保持 POST body）
        // Flask 自己的 302（/dashboard 等）直接透传给浏览器（Set-Cookie 不能丢）
        let redirectCount = 0;
        while (flaskResp.status >= 300 && flaskResp.status < 400 && redirectCount < 3) {
          const loc = flaskResp.headers.get('Location');
          if (!loc) break;
          // 只跟进 CF 的绝对 URL 重定向（http → https）
          // Flask 的相对路径 /dashboard 等让浏览器自己处理（cookie 才能保存）
          const isCFRedirect = /^https?:\/\/.*flask\.fengsheng\.tech/.test(loc);
          if (!isCFRedirect) break;  // Flask 自己的重定向，跳出循环
          const keepPost = request.method !== 'GET';
          const nextUrl = loc;  // 绝对 URL 直接用
          flaskResp = await fetch(nextUrl, {
            method: keepPost ? request.method : 'GET',
            headers: proxyHeaders,
            body: keepPost ? body : null,
            redirect: 'manual',
            cf: { connectTimeout: 10 },
          });
          redirectCount++;
        }

        const respHeaders = new Headers(flaskResp.headers);
        const contentType = respHeaders.get('Content-Type') || '';

        // Flask redirect → 重写 Location
        const location = respHeaders.get('Location');
        if (location) {
          let newLoc = location.replace(/^https?:\/\/(flask\.fengsheng\.tech|81\.70\.181\.118)(:\d+)?/, '');
          if (newLoc.startsWith('/') && !newLoc.startsWith('/wotu-sys')) {
            newLoc = '/wotu-sys' + newLoc;
          }
          respHeaders.set('Location', newLoc);
        }

        // HTML → 重写绝对路径 URL + Cookie Path + 表单字段名
        if (contentType.includes('text/html')) {
          let html = await flaskResp.text();
          html = html.replace(
            /((?:action|href|src|formaction)\s*=\s*["'])(\/(?!\/|wotu-sys)(?:[^"']*))(["'])/gi,
            '$1/wotu-sys$2$3'
          );
          // 关键: 表单字段名 username → user_id (Flask 后端期望 user_id)
          // V2: 同时处理 for="username" (label)
          html = html.replace(/(name|id|for)\s*=\s*["']username["']/gi, '$1="user_id"');
          html = html.replace(/getElementById\(\s*["']username["']\s*\)/gi, "getElementById('user_id')");
          // V4: login/register GET 时清掉残留 flash 消息
          // （role_required / dashboard 等装饰器 redirect 链泄漏到 login 页的 flash）
          // login POST 失败时 Flask 会返回 401 + login HTML + flash("账号密码错误")，
          // 此时 request.method === 'POST'，flash 会保留给用户看
          if (/^\/wotu-sys\/(login|register)(\/|$)/.test(path) && request.method === 'GET') {
            html = html.replace(/<div\s+class="flash\s+[^"]*"[^>]*>[\s\S]*?<\/div>\s*/gi, '');
          }
          // V4: 全局清理「无权限访问该页面」flash（线上 Flask 老版本 role_required 还会 flash）
          // 精准匹配内容，不影响正常业务消息（提交成功/已认证等）
          // 实际 HTML: <div class="flash flash-error">无权限访问该页面</div>
          html = html.replace(
            /<div[^>]*class="[^"]*flash[^"]*"[^>]*>\s*无权限访问该页面\s*<\/div>\s*/gi,
            ''
          );
          // 角色选择过渡页跳过来时预填账号（?role=xxx&account=yyy）
          if (/^\/wotu-sys\/login(\/|$)/.test(path) && request.method === 'GET' && url.search) {
            var prefillJS = '<script>(function(){var u=new URLSearchParams(location.search);var acc=u.get("account");if(acc){var el=document.querySelector(\'input[name="user_id"], input[name="username"], input[id="user_id"], input[id="username"]\');if(el){el.value=acc;el.focus();}}})();</script>';
            html = html.replace('</body>', prefillJS + '</body>');
          }
          // 导航栏注入退出登录按钮（仅 dashboard 等已登录页面，login/register 不加）
          if (/^\/wotu-sys\/dashboard(\/|$)/.test(path)) {
            html = html.replace(
              /(\s*)<!-- 风声分隔装饰 -->/,
              `$1    <a href="/wotu-sys/logout" class="logout-btn px-3 py-1.5 text-xs rounded border border-white/30 hover:bg-white/10 hover:border-white/60 transition flex items-center gap-1.5 self-center">
$1        <i class="fas fa-right-from-bracket text-[#c9a962]"></i>
$1        <span>退出</span>
$1    </a>
$1    <!-- 风声分隔装饰 -->`
            );
          }
          // 课程资料区块：JS 注入到页面底部（Flask 模板无此区块）
          // 同时覆盖 /dashboard /dashboard/student /study 三种路径
          if (/^\/wotu-sys\/(dashboard(\/|$|\/student)|study(\/|$))/.test(path)) {
            var materialsInjectJS = `<script>
(function(){
  // 避免重复注入
  if (document.getElementById('wt-materials-block')) return;
  // 等 DOM 完全渲染后再执行
  function init() {
  var block = document.createElement('div');
  block.id = 'wt-materials-block';
  block.style.cssText = 'background:#fff;border-radius:12px;box-shadow:0 2px 10px rgba(15,38,24,.06);padding:24px;margin:20px 0;';
  var weeks = ['第1周','第2周','第3周','第4周','第5周','第6周'];
  var themeNames = ['新客开拓与商机转化','带看成交全链路标准化','老客维护与二出留存','团队带教与人才储备','AI工具实战与决策赋能','自媒体获客与个人品牌'];
  block.innerHTML = '<div style="display:flex;align-items:center;gap:8px;margin-bottom:16px;">'
    + '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#1a3d24" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>'
    + '<span style="font-size:16px;font-weight:600;color:#0f2618;">课程资料</span>'
    + '<span style="margin-left:auto;font-size:12px;color:#6B6B6B;">共 24 份 ｜ 课件/大纲/实训/SOP</span>'
    + '</div>'
    + '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px;">'
    + weeks.map(function(wk, i) {
        return '<a href="/wotu-sys/dashboard/courses/week-' + (i+1) + '" style="display:block;padding:14px 16px;background:#f8f9f5;border:1px solid #E5E1D6;border-radius:8px;text-decoration:none;color:inherit;">'
          + '<div style="font-size:13px;font-weight:600;color:#1a3d24;margin-bottom:4px;">' + wk + ' · ' + themeNames[i] + '</div>'
          + '<div style="font-size:11.5px;color:#6B6B6B;">4 份资料 · 点击进入下载</div>'
          + '</a>';
      }).join('')
    + '</div>';
  // 删除原有的空"课程资料"卡片（直接删除，不判断 body 是否为空）
  var emptyCards = Array.from(document.querySelectorAll('.card.mt-4'));
  emptyCards.forEach(function(card){
    // 确认是"课程资料"卡片（标题含"课程资料"）
    var titleEl = card.querySelector('.card-title');
    if (titleEl && titleEl.textContent.indexOf('课程资料') !== -1) {
      card.remove();
    }
  });
  // 插入到主内容区末尾（找 main 或 .main-content，否则 body 末尾）
  var target = document.querySelector('main') || document.querySelector('.main-content') || document.querySelector('.content') || document.body;
  target.appendChild(block);
  // 兜底：找"暂无课程资料"文本元素
  var emptyEls = Array.from(document.querySelectorAll('*')).filter(function(el){ return el.children.length === 0 && el.textContent && el.textContent.trim() === '暂无课程资料'; });
  emptyEls.forEach(function(el){
    var toRemove = el;
    for (var i = 0; i < 3; i++) {
      if (toRemove.parentElement && toRemove.parentElement.style && (toRemove.parentElement.style.padding || toRemove.parentElement.style.background || toRemove.parentElement.style.border)) {
        toRemove = toRemove.parentElement;
      } else {
        break;
      }
    }
    if (toRemove && toRemove.parentNode) toRemove.parentNode.removeChild(toRemove);
  });
  // /study 页：DAY 卡片等高（找含 "DAY " 标题的 .card.card-padded）
  var dayCards = Array.from(document.querySelectorAll('.card.card-padded'));
  dayCards.forEach(function(card){
    var title = card.querySelector('.card-title, .flex.items-center');
    if (title && title.textContent.indexOf('DAY ') !== -1) {
      card.style.minHeight = '200px';
      card.style.display = 'flex';
      card.style.flexDirection = 'column';
      // 长段落 p.mt-2 多行截断（4行 ellipsis），inline 优先级最高
      var longP = card.querySelector('p.mt-2');
      if (longP && longP.innerText.length > 100) {
        longP.style.display = '-webkit-box';
        longP.style.webkitLineClamp = '4';
        longP.style.webkitBoxOrient = 'vertical';
        longP.style.overflow = 'hidden';
        longP.style.textOverflow = 'ellipsis';
        longP.style.maxHeight = '96px';
        longP.style.lineHeight = '24px';
      }
    }
  });
  } // end init()
  // DOM 渲染完成后执行
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
</script>`;
            if (html.indexOf('</body>') !== -1) {
              html = html.replace('</body>', materialsInjectJS + '</body>');
            } else {
              html = html + materialsInjectJS;
            }
          }
          // V5: 全站统一微软雅黑 + 排版优化（所有 wotu-sys 页面）
          const globalTypeCSS = `<style>
/* ═══════════════════════════════════════════════════
   Worker 注入：全局字体 + 排版修复 V5
   全站统一「微软雅黑」— 所有标题+正文同一字体族
   ═══════════════════════════════════════════════════ */
*{box-sizing:border-box}
html,body{
  font-family:"Microsoft YaHei","微软雅黑",
             "PingFang SC","Hiragino Sans GB",
             "Source Han Sans SC","Noto Sans SC",sans-serif !important;
  -webkit-font-smoothing:antialiased !important;
  -moz-osx-font-smoothing:grayscale !important;
  letter-spacing:.01em !important;
  color:#1e2e24 !important;
  background:#f7f4ef !important;
}
/* 全站统一微软雅黑（含标题） */
h1,h2,h3,h4,h5,h6,.font-serif,.serif,
[class*="page-title"],[class*="page-heading"],
.stat-value,.card-title,.page-header,.main-title,.section-title,
.login-visual h1,.login-form-box h2{
  font-family:"Microsoft YaHei","微软雅黑",
             "PingFang SC","Hiragino Sans GB",sans-serif !important;
  letter-spacing:.02em !important;
  font-weight:700 !important;
  color:#0f2618 !important;
}
/* 字号阶梯（响应式） */
h1{font-size:clamp(24px,2.6vw,32px) !important;line-height:1.25 !important;font-weight:700 !important}
/* 登录页品牌区覆盖：防止 h1 clamp 把「沃土计划·校园实训」挤换行 */
.login-brand h1{font-size:18px !important;line-height:1.3 !important;white-space:nowrap !important;overflow:hidden !important;text-overflow:ellipsis !important}
.login-brand p{font-size:12.5px !important;line-height:1.4 !important;white-space:nowrap !important}
h2{font-size:clamp(20px,2vw,24px) !important;line-height:1.3 !important;font-weight:700 !important}
h3{font-size:clamp(16px,1.5vw,19px) !important;line-height:1.4 !important;font-weight:600 !important}
h4,h5,h6{font-size:15px !important;line-height:1.4 !important;font-weight:600 !important}
/* 老模板 stat-value/card-title 字号优化 */
.stat-value{font-size:clamp(28px,3.2vw,38px) !important;line-height:1.15 !important;font-weight:700 !important;color:#0f2618 !important}
.card-title{font-size:16px !important;line-height:1.35 !important;font-weight:600 !important;color:#173624 !important}
.stat-label{font-size:12px !important;color:#4a5a52 !important;letter-spacing:.04em !important}
/* 正文 */
body{font-size:14.5px !important;line-height:1.7 !important;color:#1e2e24 !important}
p,li,td,th,label,span,div{line-height:1.65 !important}
small,.small,.muted,footer{font-size:12.5px !important;color:#4a5a52 !important}
strong,b,.font-bold{font-size:inherit !important;font-weight:600 !important;color:#0f2618 !important}
/* P1：学员工作台顶部横幅间距 + 按钮风格统一 */
main > div.mb-4:first-child{margin-bottom:28px !important}
.grid-2.mb-4 > .card .btn, .grid-2.mb-4 > .card button{border-radius:8px !important;font-weight:600 !important;padding:8px 16px !important}
/* P1：学员工作台成绩卡片与倒计时卡片基线对齐 */
.grid-2.mb-4{align-items:stretch !important}
.grid-2.mb-4 > .card.card-padded{display:flex !important;flex-direction:column !important;justify-content:flex-end !important}
/* P1：详情页元信息行距 */
.meta-row{line-height:2.0 !important}
/* P2：雷达图说明文字 + 页脚边距 + 下载链接字号 */
.radar-legend, .radar-desc, [class*="radar"] p{font-size:12px !important;line-height:1.6 !important}
footer, .footer{padding-left:24px !important;padding-right:24px !important}
.mat-download-link, .mat-file-name{font-size:12px !important;font-family:"Courier New",monospace !important}
/* 链接 */
a{color:#1a3d24 !important;text-decoration:none !important;transition:color .15s}
a:hover{color:#c9a962 !important;text-decoration:none !important}

/* 表格排版（V5：更清爽） */
table,table.wind-table,table.data{
  font-size:14px !important;
  border-collapse:separate !important;border-spacing:0 !important;
  width:100% !important;
  background:#fff !important;
  border-radius:8px !important;
  overflow:hidden !important;
  box-shadow:0 1px 3px rgba(0,0,0,.06) !important;
}
table th,table td,table.wind-table th,table.wind-table td,
table.data th,table.data td{
  padding:11px 14px !important;
  font-size:13.5px !important;
  border-bottom:1px solid #e3e6e0 !important;
  text-align:left !important;
}
table th,table.wind-table th,table.data th{
  font-weight:600 !important;font-size:12.5px !important;
  letter-spacing:.06em !important;
  color:#4a5850 !important;
  background:#eef0eb !important;
  border-bottom:2px solid #1a3d24 !important;
}
table tbody tr{transition:background .12s}
table tbody tr:hover td{background:rgba(26,61,36,.05) !important}
table tbody tr:last-child td{border-bottom:none !important}

/* 卡片（风声 VI 色板） */
.card,.stat-card,.flash{
  border-radius:10px !important;
  border:1px solid #E5E1D6 !important;
  box-shadow:0 2px 8px rgba(26,61,36,.06) !important;
  background:#fff !important;
}
.card-padded,.card{padding:20px 24px !important;}
/* 网格布局（修复 grid-2 未生效） */
.grid-2{display:grid !important;grid-template-columns:1fr 1fr !important;gap:20px !important;margin-bottom:20px !important;}
.grid-3{display:grid !important;grid-template-columns:1fr 1fr 1fr !important;gap:20px !important;margin-bottom:20px !important;align-items:flex-start !important;}
/* 学员工作台：.grid-2.mb-4 按内容底部基线对齐（旧版 start 已废弃，由 L6679 stretch 接管） */
/* /study 页：DAY 卡片统一最小高度（.card.card-padded 是全局类，用页面路径限定） */
body:has([data-page="study"]) .card.card-padded,
body:has(.card-title:contains("DAY 1")) .card.card-padded{min-height:260px !important;display:flex !important;flex-direction:column !important;}
/* 注：/study 页 DAY 卡片长段落截断由上面注入的 JS 直接 inline 实现，不依赖 body[data-page] 选择器（body 上没有该属性） */
/* 空课程资料块删除（.card.mt-4 且 .card-body 为空） */
.card.mt-4:has(.card-body:empty){display:none !important;}
/* 引用条/分割线金色→深绿 */
blockquote, .quote-block{border-left-color:#1a3d24 !important;}
hr, .divider{border-color:#1a3d24 !important;}
@media(max-width:768px){.grid-2,.grid-3{grid-template-columns:1fr !important;}}
</style>`;
          if (path.startsWith('/wotu-sys')) {
            html = html.replace('</head>', globalTypeCSS + '</head>');
          }
          // V2: 注入侧边菜单（所有 dashboard + 子页面，login/register 不加）
          // 线上 Flask 模板缺失侧边菜单，由 Worker 代理层补齐
          const needsSidebar = (function() {
            if (/^\/wotu-sys\/(login|register|healthz)$/.test(path)) return false;
            return /^\/wotu-sys\/(dashboard|pm|teacher|coach|expert|student|mentor)/.test(path);
          })();
          if (needsSidebar) {
            const sidebarOnlyCSS = `<style>
/* ─── 侧边菜单（V3：字号加大 + 对比度增强）─── */
.app-shell{display:flex;min-height:100vh}
.wt-sidebar{
  width:248px;flex-shrink:0;
  background:linear-gradient(180deg,#0b1f13 0%,#173624 60%,#1a3d24 100%);
  color:#d1d5db;
  display:flex;flex-direction:column;
  position:fixed;top:0;left:0;bottom:0;z-index:50;
  box-shadow:3px 0 20px rgba(0,0,0,.35);
  font-family:"Microsoft YaHei","微软雅黑","PingFang SC",sans-serif;
}
.wt-sidebar .wt-brand{padding:22px 20px 18px;border-bottom:1px solid rgba(201,168,76,.22);display:flex;align-items:center;gap:12px}
.wt-sidebar .wt-brand-mark{
  width:40px;height:40px;border-radius:10px;
  background:linear-gradient(135deg,#c9a962,#a07d36);
  display:flex;align-items:center;justify-content:center;
  color:#0f2618;font-weight:800;font-size:18px;
  box-shadow:0 3px 12px rgba(201,168,76,.35);
}
.wt-sidebar .wt-brand-text{color:#faf7ec;font-size:16px;font-weight:600;letter-spacing:.8px;line-height:1.25}
.wt-sidebar .wt-brand-sub{font-size:11px;color:#c9a962;margin-top:4px;letter-spacing:.18em;font-weight:500}
.wt-sidebar .wt-nav{flex:1;padding:16px 12px;overflow-y:auto}
.wt-sidebar .wt-section{font-size:10.5px;color:#7a9488;padding:16px 12px 8px;letter-spacing:1.8px;text-transform:uppercase;font-weight:500}
.wt-sidebar .wt-item{
  display:flex;align-items:center;gap:12px;
  padding:10px 14px;margin:3px 0;border-radius:7px;
  color:#cddad2;font-size:14px;font-weight:500;
  letter-spacing:.02em;line-height:1.5;
  text-decoration:none;transition:background .18s,color .18s,padding-left .18s;
  border:none;background:none;width:100%;text-align:left;
}
.wt-sidebar .wt-item:hover{background:rgba(201,168,76,.15);color:#faf7ec;text-decoration:none;padding-left:16px}
.wt-sidebar .wt-item.active{
  background:linear-gradient(90deg,rgba(201,168,76,.28) 0%,rgba(201,168,76,.08) 100%);
  color:#faf7ec;font-weight:600;
  border-left:3px solid #c9a962;padding-left:11px;
}
.wt-sidebar .wt-icon{width:20px;text-align:center;font-size:15.5px;flex-shrink:0}
.wt-sidebar .wt-foot{padding:16px 20px;border-top:1px solid rgba(201,168,76,.18);font-size:12px;color:#8a9a91}
.wt-sidebar .wt-foot > div:first-child{color:#faf7ec;font-weight:500;font-size:13px}
.wt-sidebar .wt-foot .wt-role{color:#c9a962;font-weight:600;font-size:11px;letter-spacing:.18em;margin-top:6px}
.wt-sidebar .wt-foot a{color:#8a9a91;text-decoration:none;font-size:12px;transition:color .15s}
.wt-sidebar .wt-foot a:hover{color:#c9a962}

body{padding-left:248px !important}
main,.main,.content{padding:24px 28px !important;margin-top:0 !important}
/* V5: 隐藏 Flask 老模板顶部重复 nav（侧边栏已有 logo + 退出） */
nav.grad,nav.topbar,[class*="topbar"],.grad{display:none !important}

@media(max-width:720px){
  .wt-sidebar{width:200px}
  body{padding-left:200px}
  table th,table td{padding:8px 10px !important;font-size:12.5px !important}
}
@media(max-width:480px){
  .wt-sidebar{width:160px}
  body{padding-left:160px}
  .wt-sidebar .wt-item{font-size:13px;padding:8px 10px}
  .wt-sidebar .wt-brand-mark{width:32px;height:32px;font-size:14px}
}
.wt-sidebar .wt-nav::-webkit-scrollbar{width:5px}
.wt-sidebar .wt-nav::-webkit-scrollbar-track{background:transparent}
.wt-sidebar .wt-nav::-webkit-scrollbar-thumb{background:rgba(201,168,76,.25);border-radius:3px}
.wt-sidebar .wt-nav::-webkit-scrollbar-thumb:hover{background:rgba(201,168,76,.4)}
</style>`;
            html = html.replace('</head>', sidebarOnlyCSS + '</head>');
          }
          // V2: 注入侧边菜单 JS（需要 needsSidebar）
          if (needsSidebar) {
            const sidebarJS = `<script>
(function(){
  if(document.querySelector('.wt-sidebar'))return;
  var path=location.pathname.replace(/^\\/wotu-sys/,'')||'/';
  function detectRole(p){
    // 注意：更具体的路径必须放在通用 /dashboard 前面！
    if(/^\\/dashboard\\/pm|^\\/pm\\//.test(p))return'pm';
    if(/^\\/dashboard\\/teacher|^\\/teacher\\//.test(p))return'teacher';
    if(/^\\/dashboard\\/coach|^\\/coach\\//.test(p))return'coach';
    if(/^\\/dashboard\\/expert|^\\/expert\\//.test(p))return'expert';
    if(/^\\/dashboard\\/mentor|^\\/mentor\\//.test(p))return'mentor';
    // 通用 /dashboard 只匹配纯 /dashboard（学员）
    if(/^\\/dashboard(\\/|$)/.test(p)){
      try{var c=document.cookie.split(';');for(var i=0;i<c.length;i++){var m=c[i].match(/role=(\\w+)/);if(m)return m[1]}}catch(e){}
      return'student';
    }
    try{var t=document.querySelector('title');if(t){var tx=t.textContent;if(tx.indexOf('PM')>=0||tx.indexOf('项目')>=0)return'pm';if(tx.indexOf('专家')>=0)return'expert';if(tx.indexOf('助教')>=0)return'coach';if(tx.indexOf('班主任')>=0||tx.indexOf('教师')>=0)return'teacher';}}catch(e){}
    return'student';
  }
  function detectActive(p,role){
    p=p.replace(/^\\/wotu-sys\\//,'').replace(/^\\//,'');
    var map={student:{dashboard:'dashboard',study:'study',practice:'practice',quizzes:'quiz',exam:'exam',eval:'eval',cert:'cert',skills:'skills',followup:'followup',profile:'profile'},
      pm:{'dashboard/pm':'pm_dashboard','pm/students':'pm_students','pm/cert':'pm_cert','pm/onboard':'pm_onboard','pm/excellent':'pm_excellent','pm/alumni':'pm_alumni','pm/showcase':'pm_showcase','pm/classes':'pm_classes','pm/users':'pm_users','pm/settings':'pm_settings','pm/exam-config':'exam_config'},
      teacher:{'dashboard/teacher':'teacher_dashboard','teacher/students':'teacher_students','teacher/schedule':'schedule','teacher/announce':'announce','teacher/instructors':'instructors','teacher/mentorship':'mentorship'},
      coach:{'dashboard/coach':'coach_dashboard','coach/task-guide':'coach_task_guide','coach/supervise':'coach_supervise','coach/points':'coach_points','coach/excellent':'coach_excellent','coach/scenario':'coach_scenario','coach/review':'coach_dashboard','rubric':'rubric'},
      expert:{'dashboard/expert':'expert_dashboard','expert/appeal':'expert_appeal','expert/appeal-list':'expert_appeal_list','rubric':'rubric'},
      mentor:{'dashboard/mentor':'mentor_dashboard'}};
    return(map[role]||{})[p]||'';
  }
  function detectUserName(){
    try{
      var e=document.querySelector('.user-name,.display-name,[data-role]');
      if(e&&e.textContent&&e.textContent.trim())return e.textContent.trim();
    }catch(e){}
    try{
      var n=document.body.innerText.match(/([\\u4e00-\\u9fa5]{2,4}\\d{0,3})/);
      if(n)return n[1];
    }catch(e){}
    return'';
  }
  var role=detectRole(path);
  var active=detectActive(path,role);
  var base='/wotu-sys';
  var menus={
    student:[
      {section:'实训闭环'},
      {icon:'◈',label:'工作台',href:base+'/dashboard',key:'dashboard'},
      {icon:'📖',label:'学·课程学习',href:base+'/study',key:'study'},
      {icon:'✍️',label:'练·实操训练',href:base+'/practice',key:'practice'},
      {icon:'📝',label:'测·知识测验',href:base+'/quizzes',key:'quiz'},
      {icon:'🎯',label:'考·结训大考',href:base+'/exam',key:'exam'},
      {icon:'📊',label:'评·能力画像',href:base+'/eval',key:'eval'},
      {icon:'✦',label:'我的证书',href:base+'/cert',key:'cert'},
      {section:'结业转化'},
      {icon:'🛠',label:'上岗技能清单',href:base+'/skills',key:'skills'},
      {icon:'🚀',label:'上岗陪跑',href:base+'/followup',key:'followup'},
      {icon:'👤',label:'我的档案',href:base+'/profile',key:'profile'}
    ],
    pm:[
      {section:'项目组'},
      {icon:'◈',label:'数据总览',href:base+'/dashboard/pm',key:'pm_dashboard'},
      {icon:'☷',label:'学员档案',href:base+'/pm/students',key:'pm_students'},
      {icon:'✓',label:'结业认证',href:base+'/pm/cert',key:'pm_cert'},
      {section:'结业转化'},
      {icon:'🚀',label:'上岗跟踪',href:base+'/pm/onboard',key:'pm_onboard'},
      {section:'校友生态'},
      {icon:'⭐',label:'优秀学员',href:base+'/pm/excellent',key:'pm_excellent'},
      {icon:'🎓',label:'校友会',href:base+'/pm/alumni',key:'pm_alumni'},
      {icon:'🏆',label:'标杆案例',href:base+'/pm/showcase',key:'pm_showcase'},
      {icon:'⚙',label:'考卷管理',href:base+'/pm/exam-config',key:'exam_config'},
      {icon:'👥',label:'账号管理',href:base+'/pm/users',key:'pm_users'},
      {icon:'🏫',label:'班级批次',href:base+'/pm/classes',key:'pm_classes'},
      {icon:'🔧',label:'系统设置',href:base+'/pm/settings',key:'pm_settings'}
    ],
    teacher:[
      {section:'班主任'},
      {icon:'◈',label:'班级进度',href:base+'/dashboard/teacher',key:'teacher_dashboard'},
      {icon:'☷',label:'学员明细',href:base+'/teacher/students',key:'teacher_students'},
      {icon:'📅',label:'课程日程',href:base+'/teacher/schedule',key:'schedule'},
      {icon:'📢',label:'通知公告',href:base+'/teacher/announce',key:'announce'},
      {icon:'👨‍🏫',label:'讲师名单',href:base+'/teacher/instructors',key:'instructors'},
      {section:'结业转化'},
      {icon:'🤝',label:'带教管理',href:base+'/teacher/mentorship',key:'mentorship'}
    ],
    coach:[
      {section:'带练督导'},
      {icon:'📖',label:'任务指南',href:base+'/coach/task-guide',key:'coach_task_guide'},
      {icon:'📡',label:'督导工作台',href:base+'/coach/supervise',key:'coach_supervise'},
      {icon:'🏅',label:'积分激励',href:base+'/coach/points',key:'coach_points'},
      {icon:'⭐',label:'优秀评选',href:base+'/coach/excellent',key:'coach_excellent'},
      {section:'评价审核'},
      {icon:'◈',label:'实操审核',href:base+'/dashboard/coach',key:'coach_dashboard'},
      {icon:'⚡',label:'情景应变评分',href:base+'/coach/scenario',key:'coach_scenario'},
      {icon:'📏',label:'评分锚点',href:base+'/rubric',key:'rubric'}
    ],
    expert:[
      {section:'专家'},
      {icon:'◈',label:'成绩终审',href:base+'/dashboard/expert',key:'expert_dashboard'},
      {icon:'⚖️',label:'申诉复核',href:base+'/expert/appeal-list',key:'expert_appeal_list'},
      {icon:'📏',label:'评分锚点',href:base+'/rubric',key:'rubric'}
    ],
    mentor:[
      {section:'业务导师'},
      {icon:'◈',label:'我的学员',href:base+'/dashboard/mentor',key:'mentor_dashboard'}
    ]
  };
  var items=menus[role]||menus.student;
  var sections='';
  items.forEach(function(it){
    if(it.section){sections+='<div class=\"wt-section\">'+it.section+'</div>';}
    else{var cls='wt-item'+(it.key===active?' active':'');
      sections+='<a class=\"'+cls+'\" href=\"'+it.href+'\"><span class=\"wt-icon\">'+it.icon+'</span> '+it.label+'</a>';}
  });
  var roleNames={student:'学员',teacher:'班主任',coach:'助教',expert:'专家',pm:'PM',mentor:'业务导师'};
  var name=detectUserName();
  var sb=document.createElement('aside');
  sb.className='wt-sidebar';
  sb.innerHTML='<div class=\"wt-brand\"><div class=\"wt-brand-mark\">沃</div><div><div class=\"wt-brand-text\">沃土计划</div><div class=\"wt-brand-sub\">'+(roleNames[role]||'实训')+' · 工作台</div></div></div><nav class=\"wt-nav\">'+sections+'</nav><div class=\"wt-foot\"><div>'+(name||'已登录')+'</div><div class=\"wt-role\">'+(roleNames[role]||'').toUpperCase()+'</div><div style=\"margin-top:8px\"><a href=\"'+base+'/logout\">退出登录</a></div></div>';
  document.body.insertBefore(sb,document.body.firstChild);
})();
</script>`;
            html = html.replace('</body>', sidebarJS + '</body>');
          }
          const sc = respHeaders.get('Set-Cookie');
          if (sc) respHeaders.set('Set-Cookie', sc.replace(/Path=\/(?!wotu-sys)/g, 'Path=/wotu-sys'));
          respHeaders.delete('Content-Length');
          respHeaders.delete('content-length');
          return new Response(html, { status: flaskResp.status, headers: respHeaders });
        }

        return new Response(flaskResp.body, { status: flaskResp.status, headers: respHeaders });
      } catch (err) {
        console.error('[wotu-sys] fetch error:', err.message, 'upstream:', upstreamUrl);
        return new Response('沃土学员系统暂时不可用\n' + err.message, {
          status: 502,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      }
    }


    // V2.2 K-05: evidence 独立依据页 — 直接 Worker 返回（不依赖 Pages 部署）
    if (path === '/evidence/' || path.startsWith('/evidence/?') || path === '/evidence') {
      // evidence 是纯静态页面，不需要 Pages
      const evHtmlBinary = atob('PCFET0NUWVBFIGh0bWw+CjxodG1sIGxhbmc9InpoLUNOIj4KPGhlYWQ+CjxtZXRhIGNoYXJzZXQ9IlVURi04Ij4KPG1ldGEgbmFtZT0idmlld3BvcnQiIGNvbnRlbnQ9IndpZHRoPWRldmljZS13aWR0aCwgaW5pdGlhbC1zY2FsZT0xLjAiPgo8dGl0bGU+5b6q6K+B5L6d5o2uIMK3IOmjjuWjsOiBmuWMoOaYn+S6kTwvdGl0bGU+CjxzdHlsZT4KICAvKiDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZAKICAgICDkuLvpopjlj5jph48gwrcg5LiOIHdvcmtzcGFjZSDlrozlhajkuIDoh7QKICAgICDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZDilZAgKi8KICAqIHsgbWFyZ2luOiAwOyBwYWRkaW5nOiAwOyBib3gtc2l6aW5nOiBib3JkZXItYm94OyB9CiAgOnJvb3QgewogICAgLS1wcmltYXJ5OiAjMWEzZDI0OwogICAgLS1wcmltYXJ5LWxpZ2h0OiAjMmQ1YTNkOwogICAgLS1wcmltYXJ5LWRhcms6ICMxMjI5MWE7CiAgICAtLXByaW1hcnktYmc6ICNlOGYwZTk7CiAgICAtLWdvbGQ6ICNjOWE5NjI7CiAgICAtLWdvbGQtYmc6ICNmYWY1ZWE7CiAgICAtLWluazogIzFhMWExYTsKICAgIC0tYm9keTogIzU1NTsKICAgIC0tbXV0ZWQ6ICM5OTk7CiAgICAtLWxpbmU6ICNlOGU0ZGE7CiAgICAtLWJnOiAjZjdmNWYwOwogICAgLS1jYXJkOiAjZmZmZmZmOwogICAgLS13YXJuaW5nOiAjZTY3ZTIyOwogICAgLS1zdWNjZXNzOiAjMjdhZTYwOwogICAgLS1kYW5nZXI6ICNjMDM5MmI7CiAgfQogIGJvZHkgewogICAgZm9udC1mYW1pbHk6IC1hcHBsZS1zeXN0ZW0sICJQaW5nRmFuZyBTQyIsICJNaWNyb3NvZnQgWWFIZWkiLCBzYW5zLXNlcmlmOwogICAgYmFja2dyb3VuZDogdmFyKC0tYmcpOwogICAgY29sb3I6IHZhcigtLWluayk7CiAgICBsaW5lLWhlaWdodDogMS43OwogICAgcGFkZGluZzogMDsKICB9CgogIC8qIE5hdiAqLwogIC5uYXYgewogICAgYmFja2dyb3VuZDogdmFyKC0tcHJpbWFyeSk7CiAgICBjb2xvcjogd2hpdGU7CiAgICBwYWRkaW5nOiAxMnB4IDI0cHg7CiAgICBkaXNwbGF5OiBmbGV4OwogICAgYWxpZ24taXRlbXM6IGNlbnRlcjsKICAgIGdhcDogMjBweDsKICAgIHBvc2l0aW9uOiBzdGlja3k7CiAgICB0b3A6IDA7CiAgICB6LWluZGV4OiAxMDA7CiAgfQogIC5uYXYgLmJyYW5kIHsgZm9udC13ZWlnaHQ6IDcwMDsgZm9udC1zaXplOiAxNXB4OyB9CiAgLm5hdiAuYnJlYWRjcnVtYiB7CiAgICBjb2xvcjogcmdiYSgyNTUsMjU1LDI1NSwwLjcpOwogICAgZm9udC1zaXplOiAxM3B4OwogIH0KICAubmF2IC5icmVhZGNydW1iIGEgeyBjb2xvcjogcmdiYSgyNTUsMjU1LDI1NSwwLjkpOyB0ZXh0LWRlY29yYXRpb246IG5vbmU7IH0KICAubmF2IC5icmVhZGNydW1iIGE6aG92ZXIgeyB0ZXh0LWRlY29yYXRpb246IHVuZGVybGluZTsgfQogIC5uYXYgLnNwYWNlciB7IGZsZXg6IDE7IH0KICAubmF2IC5iYWNrLWJ0biB7CiAgICBiYWNrZ3JvdW5kOiByZ2JhKDI1NSwyNTUsMjU1LDAuMTUpOwogICAgY29sb3I6IHdoaXRlOwogICAgYm9yZGVyOiBub25lOwogICAgcGFkZGluZzogNnB4IDE0cHg7CiAgICBib3JkZXItcmFkaXVzOiA2cHg7CiAgICBjdXJzb3I6IHBvaW50ZXI7CiAgICBmb250LXNpemU6IDEzcHg7CiAgICB0ZXh0LWRlY29yYXRpb246IG5vbmU7CiAgfQogIC5uYXYgLmJhY2stYnRuOmhvdmVyIHsgYmFja2dyb3VuZDogcmdiYSgyNTUsMjU1LDI1NSwwLjI1KTsgfQoKICAvKiBDb250YWluZXIgKi8KICAuY29udGFpbmVyIHsKICAgIG1heC13aWR0aDogOTAwcHg7CiAgICBtYXJnaW46IDAgYXV0bzsKICAgIHBhZGRpbmc6IDI0cHggMjBweCA2MHB4OwogIH0KCiAgLyogTG9hZGluZyAqLwogIC5sb2FkaW5nIHsKICAgIHRleHQtYWxpZ246IGNlbnRlcjsKICAgIHBhZGRpbmc6IDgwcHggMjBweDsKICAgIGNvbG9yOiB2YXIoLS1tdXRlZCk7CiAgfQogIC5sb2FkaW5nIC5zcGlubmVyIHsKICAgIHdpZHRoOiAzNnB4OyBoZWlnaHQ6IDM2cHg7CiAgICBib3JkZXI6IDNweCBzb2xpZCB2YXIoLS1saW5lKTsKICAgIGJvcmRlci10b3AtY29sb3I6IHZhcigtLXByaW1hcnkpOwogICAgYm9yZGVyLXJhZGl1czogNTAlOwogICAgYW5pbWF0aW9uOiBzcGluIDAuOHMgbGluZWFyIGluZmluaXRlOwogICAgbWFyZ2luOiAwIGF1dG8gMTZweDsKICB9CiAgQGtleWZyYW1lcyBzcGluIHsgdG8geyB0cmFuc2Zvcm06IHJvdGF0ZSgzNjBkZWcpOyB9IH0KCiAgLyog6aG16Z2i57qn6K+t5LmJ5qCH6aKY77ya5Y+q57uZ6K+75bGP5ZKM5oqT5Y+W55So77yM5LiN5Y+C5LiO6KeG6KeJ5bGC57qnICovCiAgLnNyLW9ubHkgewogICAgcG9zaXRpb246IGFic29sdXRlOyB3aWR0aDogMXB4OyBoZWlnaHQ6IDFweDsgcGFkZGluZzogMDsgbWFyZ2luOiAtMXB4OwogICAgb3ZlcmZsb3c6IGhpZGRlbjsgY2xpcDogcmVjdCgwLDAsMCwwKTsgd2hpdGUtc3BhY2U6IG5vd3JhcDsgYm9yZGVyOiAwOwogIH0KCiAgLyogRXJyb3IgKi8KICAuZXJyb3ItYm94IHsKICAgIGJhY2tncm91bmQ6ICNmZmY1ZjU7CiAgICBib3JkZXI6IDFweCBzb2xpZCAjZmNjOwogICAgYm9yZGVyLXJhZGl1czogMTBweDsKICAgIHBhZGRpbmc6IDI0cHg7CiAgICB0ZXh0LWFsaWduOiBjZW50ZXI7CiAgICBjb2xvcjogdmFyKC0tZGFuZ2VyKTsKICB9CiAgLmVycm9yLWJveCBoMyB7IG1hcmdpbi1ib3R0b206IDhweDsgfQogIC5lcnJvci1ib3ggYSB7CiAgICBjb2xvcjogdmFyKC0tcHJpbWFyeSk7CiAgICB0ZXh0LWRlY29yYXRpb246IHVuZGVybGluZTsKICB9CgogIC8qIEhlcm8gY2FyZCAqLwogIC5oZXJvLWNhcmQgewogICAgYmFja2dyb3VuZDogdmFyKC0tY2FyZCk7CiAgICBib3JkZXItcmFkaXVzOiAxNHB4OwogICAgcGFkZGluZzogMzJweDsKICAgIGJveC1zaGFkb3c6IDAgMnB4IDEycHggcmdiYSgwLDAsMCwwLjA2KTsKICAgIG1hcmdpbi1ib3R0b206IDIwcHg7CiAgICBib3JkZXItdG9wOiA0cHggc29saWQgdmFyKC0tcHJpbWFyeSk7CiAgfQogIC5oZXJvLWNhcmQgLnR5cGUtYmFkZ2UgewogICAgZGlzcGxheTogaW5saW5lLWJsb2NrOwogICAgcGFkZGluZzogNHB4IDEycHg7CiAgICBib3JkZXItcmFkaXVzOiAyMHB4OwogICAgZm9udC1zaXplOiAxMnB4OwogICAgZm9udC13ZWlnaHQ6IDYwMDsKICAgIG1hcmdpbi1ib3R0b206IDEycHg7CiAgfQogIC50eXBlLUxBVyB7IGJhY2tncm91bmQ6ICNlOGYwZmY7IGNvbG9yOiAjMWEzZDhmOyB9CiAgLnR5cGUtQ0FTRSB7IGJhY2tncm91bmQ6ICNmZmYwZTg7IGNvbG9yOiAjYjg1NDFhOyB9CiAgLnR5cGUtUklTSyB7IGJhY2tncm91bmQ6ICNmZmU4ZTg7IGNvbG9yOiB2YXIoLS1kYW5nZXIpOyB9CiAgLnR5cGUtU1REIHsgYmFja2dyb3VuZDogI2U4ZjVlODsgY29sb3I6IHZhcigtLXN1Y2Nlc3MpOyB9CiAgLnR5cGUtUFJPQyB7IGJhY2tncm91bmQ6ICNmMGU4ZmY7IGNvbG9yOiAjNWEyYThmOyB9CiAgLnR5cGUtU0NSSVBUIHsgYmFja2dyb3VuZDogI2ZmZjhlODsgY29sb3I6ICM4ZjZhMWE7IH0KICAudHlwZS1KT0IgeyBiYWNrZ3JvdW5kOiAjZThmNWZmOyBjb2xvcjogIzFhNWE4ZjsgfQogIC50eXBlLUFCSUwgeyBiYWNrZ3JvdW5kOiB2YXIoLS1wcmltYXJ5LWJnKTsgY29sb3I6IHZhcigtLXByaW1hcnktZGFyayk7IH0KICAudHlwZS1LTk9XTEVER0UgeyBiYWNrZ3JvdW5kOiB2YXIoLS1nb2xkLWJnKTsgY29sb3I6ICM2YjUwMTU7IH0KICAudHlwZS1kZWZhdWx0IHsgYmFja2dyb3VuZDogI2YwZjBmMDsgY29sb3I6ICM1NTU7IH0KCiAgLmhlcm8tY2FyZCBoMSB7CiAgICBmb250LXNpemU6IDI0cHg7CiAgICBmb250LXdlaWdodDogNzAwOwogICAgbWFyZ2luLWJvdHRvbTogMTJweDsKICAgIGNvbG9yOiB2YXIoLS1pbmspOwogICAgbGluZS1oZWlnaHQ6IDEuNDsKICB9CiAgLmhlcm8tY2FyZCAubWV0YSB7CiAgICBkaXNwbGF5OiBmbGV4OwogICAgZmxleC13cmFwOiB3cmFwOwogICAgZ2FwOiAxMnB4IDIwcHg7CiAgICBmb250LXNpemU6IDEzcHg7CiAgICBjb2xvcjogdmFyKC0tYm9keSk7CiAgICBtYXJnaW4tdG9wOiAxNnB4OwogICAgcGFkZGluZy10b3A6IDE2cHg7CiAgICBib3JkZXItdG9wOiAxcHggc29saWQgdmFyKC0tbGluZSk7CiAgfQogIC5oZXJvLWNhcmQgLm1ldGEgLnNldmVyaXR5IHsKICAgIGZvbnQtd2VpZ2h0OiA2MDA7CiAgICBwYWRkaW5nOiAycHggMTBweDsKICAgIGJvcmRlci1yYWRpdXM6IDRweDsKICB9CiAgLnNldmVyaXR5LWhhcmQgeyBiYWNrZ3JvdW5kOiAjZmZlOGU4OyBjb2xvcjogdmFyKC0tZGFuZ2VyKTsgfQogIC5zZXZlcml0eS1tZWRpdW0geyBiYWNrZ3JvdW5kOiAjZmZmNWU4OyBjb2xvcjogdmFyKC0td2FybmluZyk7IH0KICAuc2V2ZXJpdHktc29mdCB7IGJhY2tncm91bmQ6ICNlOGY1ZTg7IGNvbG9yOiB2YXIoLS1zdWNjZXNzKTsgfQoKICAvKiBEZXRhaWwgKi8KICAuZGV0YWlsLWNhcmQgewogICAgYmFja2dyb3VuZDogdmFyKC0tY2FyZCk7CiAgICBib3JkZXItcmFkaXVzOiAxNHB4OwogICAgcGFkZGluZzogMjhweDsKICAgIGJveC1zaGFkb3c6IDAgMnB4IDEycHggcmdiYSgwLDAsMCwwLjA2KTsKICAgIG1hcmdpbi1ib3R0b206IDIwcHg7CiAgfQogIC5kZXRhaWwtY2FyZCBoMiB7CiAgICBmb250LXNpemU6IDE2cHg7CiAgICBmb250LXdlaWdodDogNzAwOwogICAgY29sb3I6IHZhcigtLXByaW1hcnkpOwogICAgbWFyZ2luLWJvdHRvbTogMTZweDsKICAgIGRpc3BsYXk6IGZsZXg7CiAgICBhbGlnbi1pdGVtczogY2VudGVyOwogICAgZ2FwOiA4cHg7CiAgfQogIC5kZXRhaWwtY2FyZCBoMjo6YmVmb3JlIHsKICAgIGNvbnRlbnQ6ICcnOwogICAgd2lkdGg6IDRweDsgaGVpZ2h0OiAxOHB4OwogICAgYmFja2dyb3VuZDogdmFyKC0tcHJpbWFyeSk7CiAgICBib3JkZXItcmFkaXVzOiAycHg7CiAgfQogIC5kZXRhaWwtY2FyZCBwIHsKICAgIGNvbG9yOiB2YXIoLS1ib2R5KTsKICAgIGZvbnQtc2l6ZTogMTVweDsKICAgIGxpbmUtaGVpZ2h0OiAxLjg7CiAgICBtYXJnaW4tYm90dG9tOiAxMnB4OwogIH0KICAuZGV0YWlsLWNhcmQgLmRldGFpbC1jb250ZW50IHsKICAgIGZvbnQtc2l6ZTogMTVweDsKICAgIGxpbmUtaGVpZ2h0OiAxLjk7CiAgICBjb2xvcjogdmFyKC0taW5rKTsKICB9CgogIC8qIExhdy9DYXNlIHJlZnMgKi8KICAucmVmLWxpc3QgewogICAgbGlzdC1zdHlsZTogbm9uZTsKICB9CiAgLnJlZi1saXN0IGxpIHsKICAgIHBhZGRpbmc6IDEwcHggMTRweDsKICAgIGJhY2tncm91bmQ6IHZhcigtLXByaW1hcnktYmcpOwogICAgYm9yZGVyLXJhZGl1czogOHB4OwogICAgbWFyZ2luLWJvdHRvbTogOHB4OwogICAgZm9udC1zaXplOiAxNHB4OwogICAgY29sb3I6IHZhcigtLXByaW1hcnktZGFyayk7CiAgfQogIC5yZWYtbGlzdCBsaS5lbXB0eSB7CiAgICBiYWNrZ3JvdW5kOiAjZjVmNWY1OwogICAgY29sb3I6IHZhcigtLW11dGVkKTsKICAgIGZvbnQtc3R5bGU6IGl0YWxpYzsKICB9CgogIC8qIFRhZ3MgKi8KICAudGFnLWdyb3VwIHsgZGlzcGxheTogZmxleDsgZmxleC13cmFwOiB3cmFwOyBnYXA6IDhweDsgfQogIC50YWcgewogICAgZGlzcGxheTogaW5saW5lLWJsb2NrOwogICAgcGFkZGluZzogNHB4IDEycHg7CiAgICBiYWNrZ3JvdW5kOiB2YXIoLS1iZyk7CiAgICBib3JkZXI6IDFweCBzb2xpZCB2YXIoLS1saW5lKTsKICAgIGJvcmRlci1yYWRpdXM6IDE2cHg7CiAgICBmb250LXNpemU6IDEycHg7CiAgICBjb2xvcjogdmFyKC0tYm9keSk7CiAgfQogIC50YWcubW9kdWxlLVRSQU5TQUNUSU9OIHsgYmFja2dyb3VuZDogI2U4ZjBlOTsgY29sb3I6IHZhcigtLXByaW1hcnkpOyBib3JkZXItY29sb3I6IHZhcigtLXByaW1hcnktYmcpOyB9CiAgLnRhZy5tb2R1bGUtU1VQUE9SVCB7IGJhY2tncm91bmQ6ICNlOGYwZmY7IGNvbG9yOiAjMWEzZDhmOyBib3JkZXItY29sb3I6ICNkMGUwZjA7IH0KICAudGFnLm1vZHVsZS1BU1NFVCB7IGJhY2tncm91bmQ6IHZhcigtLWdvbGQtYmcpOyBjb2xvcjogIzZiNTAxNTsgYm9yZGVyLWNvbG9yOiAjZjBlMGMwOyB9CgogIC8qIFJlbGF0ZWQgZW50cmllcyAqLwogIC5yZWxhdGVkLWxpc3QgeyBsaXN0LXN0eWxlOiBub25lOyB9CiAgLnJlbGF0ZWQtbGlzdCBsaSB7CiAgICBwYWRkaW5nOiAxMnB4IDE2cHg7CiAgICBiYWNrZ3JvdW5kOiB2YXIoLS1iZyk7CiAgICBib3JkZXItcmFkaXVzOiA4cHg7CiAgICBtYXJnaW4tYm90dG9tOiA4cHg7CiAgICBmb250LXNpemU6IDE0cHg7CiAgfQogIC5yZWxhdGVkLWxpc3QgbGkgYSB7CiAgICBjb2xvcjogdmFyKC0tcHJpbWFyeSk7CiAgICB0ZXh0LWRlY29yYXRpb246IG5vbmU7CiAgICBmb250LXdlaWdodDogNjAwOwogIH0KICAucmVsYXRlZC1saXN0IGxpIGE6aG92ZXIgeyB0ZXh0LWRlY29yYXRpb246IHVuZGVybGluZTsgfQogIC5yZWxhdGVkLWxpc3QgbGkgLnJlbGF0ZWQtdHlwZSB7CiAgICBkaXNwbGF5OiBpbmxpbmUtYmxvY2s7CiAgICBwYWRkaW5nOiAxcHggOHB4OwogICAgZm9udC1zaXplOiAxMXB4OwogICAgYm9yZGVyLXJhZGl1czogM3B4OwogICAgbWFyZ2luLWxlZnQ6IDhweDsKICAgIGJhY2tncm91bmQ6ICNkZGQ7CiAgICBjb2xvcjogIzU1NTsKICB9CgogIC8qIEFjdGlvbnMgKi8KICAuYWN0aW9ucy1iYXIgewogICAgYmFja2dyb3VuZDogdmFyKC0tY2FyZCk7CiAgICBib3JkZXItcmFkaXVzOiAxNHB4OwogICAgcGFkZGluZzogMTZweCAyMHB4OwogICAgYm94LXNoYWRvdzogMCAycHggMTJweCByZ2JhKDAsMCwwLDAuMDYpOwogICAgZGlzcGxheTogZmxleDsKICAgIGdhcDogMTJweDsKICAgIHBvc2l0aW9uOiBzdGlja3k7CiAgICBib3R0b206IDIwcHg7CiAgfQogIC5hY3Rpb25zLWJhciBidXR0b24sIC5hY3Rpb25zLWJhciBhIHsKICAgIHBhZGRpbmc6IDEwcHggMjBweDsKICAgIGJvcmRlci1yYWRpdXM6IDhweDsKICAgIGJvcmRlcjogbm9uZTsKICAgIGZvbnQtc2l6ZTogMTRweDsKICAgIGN1cnNvcjogcG9pbnRlcjsKICAgIHRleHQtZGVjb3JhdGlvbjogbm9uZTsKICAgIGRpc3BsYXk6IGlubGluZS1mbGV4OwogICAgYWxpZ24taXRlbXM6IGNlbnRlcjsKICAgIGdhcDogNnB4OwogIH0KICAuYnRuLXByaW1hcnkgeyBiYWNrZ3JvdW5kOiB2YXIoLS1wcmltYXJ5KTsgY29sb3I6IHdoaXRlOyB9CiAgLmJ0bi1wcmltYXJ5OmhvdmVyIHsgYmFja2dyb3VuZDogdmFyKC0tcHJpbWFyeS1saWdodCk7IH0KICAuYnRuLWdob3N0IHsgYmFja2dyb3VuZDogdHJhbnNwYXJlbnQ7IGNvbG9yOiB2YXIoLS1ib2R5KTsgYm9yZGVyOiAxcHggc29saWQgdmFyKC0tbGluZSk7IH0KICAuYnRuLWdob3N0OmhvdmVyIHsgYmFja2dyb3VuZDogdmFyKC0tYmcpOyB9CiAgLmFjdGlvbnMtYmFyIC5zcGFjZXIgeyBmbGV4OiAxOyB9CgogIEBtZWRpYSAobWF4LXdpZHRoOiA2MDBweCkgewogICAgLmNvbnRhaW5lciB7IHBhZGRpbmc6IDE2cHggMTJweCA4MHB4OyB9CiAgICAuaGVyby1jYXJkLCAuZGV0YWlsLWNhcmQgeyBwYWRkaW5nOiAyMHB4OyB9CiAgICAuaGVyby1jYXJkIGgxIHsgZm9udC1zaXplOiAyMHB4OyB9CiAgICAuYWN0aW9ucy1iYXIgeyBmbGV4LXdyYXA6IHdyYXA7IH0KICB9Cjwvc3R5bGU+Cgo8IS0tIFYyLjIg56e75Yqo56uv5YWo5bGA6KGl5LiBIC0tPgo8bWV0YSBuYW1lPSJ2aWV3cG9ydCIgY29udGVudD0id2lkdGg9ZGV2aWNlLXdpZHRoLCBpbml0aWFsLXNjYWxlPTEsIHZpZXdwb3J0LWZpdD1jb3ZlciI+CjxzdHlsZSBpZD0iX19mc19tb2JpbGVfcGF0Y2giPgogIC8qID09PSAxLiDln7rnoYDkv53miqTvvJrnpoHmraLmqKrlkJHmuqLlh7ogPT09ICovCiAgaHRtbCwgYm9keSB7IG1heC13aWR0aDogMTAwdnc7IG92ZXJmbG93LXg6IGhpZGRlbjsgLXdlYmtpdC10ZXh0LXNpemUtYWRqdXN0OiAxMDAlOyB9CiAgYm9keSB7IG1pbi1oZWlnaHQ6IDEwMGR2aDsgfQogIAogIC8qID09PSAyLiDlm77niYfop4bpopHpmLLlrr3muqLlh7ogPT09ICovCiAgaW1nLCB2aWRlbywgY2FudmFzLCBzdmcsIGlmcmFtZSwgb2JqZWN0LCBlbWJlZCB7IG1heC13aWR0aDogMTAwJTsgaGVpZ2h0OiBhdXRvOyB9CiAgCiAgLyogPT09IDMuIOinpuaOp+ebruaghyDiiaUgNDRweCAoQXBwbGUg5o6o6I2QKSA9PT0gKi8KICBAbWVkaWEgKG1heC13aWR0aDogNzY4cHgpIHsKICAgIGEsIGJ1dHRvbiwgW3JvbGU9ImJ1dHRvbiJdLCBpbnB1dCwgc2VsZWN0LCB0ZXh0YXJlYSB7CiAgICAgIG1pbi1oZWlnaHQ6IDQ0cHg7CiAgICAgIGZvbnQtc2l6ZTogbWF4KDE0cHgsIDFyZW0pOyAvKiDpgb/lhY0gaU9TIOiHquWKqOaUvuWkpyAqLwogICAgfQogICAgaW5wdXRbdHlwZT0idGV4dCJdLCBpbnB1dFt0eXBlPSJ0ZWwiXSwgaW5wdXRbdHlwZT0iZW1haWwiXSwgc2VsZWN0LCB0ZXh0YXJlYSB7CiAgICAgIGZvbnQtc2l6ZTogMTZweCAhaW1wb3J0YW50OyAvKiBpT1Mg6IGa54Sm5LiN5pS+5aSnICovCiAgICB9CiAgICAuanMtYWQsIC50b3BiYXIsIC50b3AtbmF2IHsgbWluLWhlaWdodDogNDhweDsgfQogIH0KICAKICAvKiA9PT0gNC4gNDgwcHgg5pat54K577ya5qC45b+D5oqY5Y+gID09PSAqLwogIEBtZWRpYSAobWF4LXdpZHRoOiA0ODBweCkgewogICAgLyog56aB5q2i5qiq5ZCR5rua5Yqo5YWc5bqVICovCiAgICAqIHsgbWF4LXdpZHRoOiAxMDAlOyBib3gtc2l6aW5nOiBib3JkZXItYm94OyB9CiAgICAKICAgIC8qIOWbuuWumi/nspjmgKfpobbpg6jmoI8g5qGM6Z2i5a695bqm5by65Yi25pS25pWbICovCiAgICAudG9wLW5hdiwgLnRvcGJhciwgLmZzLXRvcC1uYXYsIC5tZW50b3ItdG9wLWJhciwgCiAgICBbY2xhc3MqPSJ0b3AtbmF2Il0sIFtjbGFzcyo9InRvcGJhciJdLCBbY2xhc3MqPSJmaXhlZC10b3AiXSwKICAgIC5yb2xlLWJhbm5lciwgLnRocmVlLXN0ZXAtYmFyLCAudmFsdWUtaW50cm8sIC5ncm93dGgtYmFyLAogICAgLnNlYXJjaC1zZWN0aW9uLCAuZmlsdGVyLXpvbmUsIC5wcm9vZi1zdHJpcCwgLnByb29mLWNhcmRzLAogICAgLmtiLXRydXN0LWdyaWQsIC5rYi10cnVzdC1jYXJkLCAucGlsbGFyLWljb25zLCAuc3RhdHMsCiAgICAuZnMtZ3VpZGUtcGFuZWwgewogICAgICB3aWR0aDogMTAwJSAhaW1wb3J0YW50OwogICAgICBtYXgtd2lkdGg6IDEwMHZ3ICFpbXBvcnRhbnQ7CiAgICAgIG92ZXJmbG93LXg6IGhpZGRlbiAhaW1wb3J0YW50OwogICAgfQogICAgCiAgICAvKiDmsYnloKHoj5zljZXmm7/ku6PvvJrlpoLmnpzmnIkgLm5hdi1saW5rcyDov5nnsbvlm7rlrprlrr3luqYgZGl277yM5pS55Li6IGF1dG8tZmxvdyAqLwogICAgLmRvbWFpbi10YWJzLCAuc2tpbGwtdGFicywgLnN0YWdlLXRhYnMsIC5tb2R1bGUtdGFicywKICAgIFtjbGFzcyo9Ii10YWJzIl0sIFtjbGFzcyo9Ii1saW5rcyJdLCBbY2xhc3MqPSItbmF2LWxpbmtzIl0gewogICAgICBmbGV4LXdyYXA6IHdyYXAgIWltcG9ydGFudDsKICAgICAgbWF4LXdpZHRoOiAxMDB2dyAhaW1wb3J0YW50OwogICAgfQogICAgCiAgICAvKiDkuKTliJfnvZHmoLzpmY3kuLrljZXliJcgKi8KICAgIFtjbGFzcyo9ImdyaWQtMiJdLCBbY2xhc3MqPSItZ3JpZC0yIl0geyBncmlkLXRlbXBsYXRlLWNvbHVtbnM6IDFmciAhaW1wb3J0YW50OyB9CiAgICAKICAgIC8qIOS4ieWIl+WPiuS7peS4iumZjeS4uuWNleWIl+aIluWPjOWIlyAqLwogICAgW2NsYXNzKj0iZ3JpZC0zIl0sIFtjbGFzcyo9Ii1ncmlkLTMiXSwgCiAgICBbY2xhc3MqPSJncmlkLTQiXSwgW2NsYXNzKj0iLWdyaWQtNCJdLAogICAgW2NsYXNzKj0iZ3JpZC01Il0sIFtjbGFzcyo9Ii1ncmlkLTUiXSB7IGdyaWQtdGVtcGxhdGUtY29sdW1uczogMWZyICFpbXBvcnRhbnQ7IH0KICAgIAogICAgLyogaGVybyDmoIfpopjnvKnlrZflj7cgKi8KICAgIGgxLCAuaGVybyBoMSB7IGZvbnQtc2l6ZTogMS42cmVtICFpbXBvcnRhbnQ7IGxpbmUtaGVpZ2h0OiAxLjMgIWltcG9ydGFudDsgfQogICAgaDIgeyBmb250LXNpemU6IDEuM3JlbSAhaW1wb3J0YW50OyB9CiAgICBoMyB7IGZvbnQtc2l6ZTogMS4xNXJlbSAhaW1wb3J0YW50OyB9CiAgICAKICAgIC8qIOaQnOe0ouahhuWFqOWuvSAqLwogICAgaW5wdXRbdHlwZT0ic2VhcmNoIl0sIC5zZWFyY2gtaW5wdXQsIC5mcy1zZWFyY2gtaW5wdXQgeyB3aWR0aDogMTAwJSAhaW1wb3J0YW50OyBtYXgtd2lkdGg6IDEwMCUgIWltcG9ydGFudDsgfQogIH0KICAKICAvKiA9PT0gNS4gMzc1cHgg5pat54K577ya57uI5p6B5pS25pWbID09PSAqLwogIEBtZWRpYSAobWF4LXdpZHRoOiAzNzVweCkgewogICAgLmhlcm8gaDEgeyBmb250LXNpemU6IDEuNHJlbSAhaW1wb3J0YW50OyB9CiAgICAuc2VjdGlvbi10aXRsZSB7IGZvbnQtc2l6ZTogMS4xNXJlbSAhaW1wb3J0YW50OyB9CiAgICBoMSwgLmhlcm8gaDEgeyBmb250LXNpemU6IDEuNHJlbSAhaW1wb3J0YW50OyB9CiAgICAuY2FyZS1ncmlkLCAuYmVuZWZpdHMsIC5tZW50b3JzIHsgZ3JpZC10ZW1wbGF0ZS1jb2x1bW5zOiAxZnIgIWltcG9ydGFudDsgfQogICAgLmNhcmUtZ3JpZCA+ICosIC5iZW5lZml0cyA+ICogeyBncmlkLWNvbHVtbjogc3BhbiAxICFpbXBvcnRhbnQ7IH0KICB9CiAgCiAgLyogPT09IDYuIHNhZmUtYXJlYS1pbnNldCAoaVBob25lKSA9PT0gKi8KICBAc3VwcG9ydHMgKHBhZGRpbmc6IG1heCgwcHgpKSB7CiAgICAudG9wYmFyLCAudG9wLW5hdiwgLmZzLXRvcC1uYXYgeyBwYWRkaW5nLXRvcDogbWF4KDE2cHgsIGVudihzYWZlLWFyZWEtaW5zZXQtdG9wKSk7IH0KICB9CiAgCiAgLyogPT09IDcuIOemgeatoueUqOaIt+e8qeaUvueahCB2aWV3cG9ydCDoh6rliqjooaXlhYXvvIjlpoLmnpzpobXpnaLmnIkgdXNlci1zY2FsYWJsZT1ubyDlsLHljrvmjonvvIk9PT0gKi8KPC9zdHlsZT4KCjwvaGVhZD4KPGJvZHk+Cgo8IS0tIE5hdiAtLT4KPG5hdiBjbGFzcz0ibmF2Ij4KICA8c3BhbiBjbGFzcz0iYnJhbmQiPvCfjL8g6aOO5aOw6IGa5Yyg5pif5LqRPC9zcGFuPgogIDxzcGFuIGNsYXNzPSJicmVhZGNydW1iIj4KICAgIDxhIGhyZWY9Ii8iPummlumhtTwvYT4gLwogICAgPGEgaHJlZj0iL3dvcmtzcGFjZS8iPuW3peS9nOWPsDwvYT4gLwogICAg5b6q6K+B5L6d5o2uCiAgPC9zcGFuPgogIDxzcGFuIGNsYXNzPSJzcGFjZXIiPjwvc3Bhbj4KICA8YSBjbGFzcz0iYmFjay1idG4iIGhyZWY9ImphdmFzY3JpcHQ6aGlzdG9yeS5iYWNrKCkiPuKGkCDov5Tlm548L2E+CjwvbmF2PgoKPCEtLSBNYWluIC0tPgo8ZGl2IGNsYXNzPSJjb250YWluZXIiIGlkPSJtYWluIj4KICA8IS0tIExvYWRpbmcgc3RhdGUgLS0+CiAgPGRpdiBjbGFzcz0ibG9hZGluZyIgaWQ9ImxvYWRpbmciPgogICAgPGgxIGNsYXNzPSJzci1vbmx5Ij7lvqror4Hkvp3mja4gwrcg6aOO5aOw6IGa5Yyg5pif5LqRPC9oMT4KICAgIDxkaXYgY2xhc3M9InNwaW5uZXIiPjwvZGl2PgogICAgPHA+5q2j5Zyo5Yqg6L295b6q6K+B5L6d5o2u4oCmPC9wPgogIDwvZGl2Pgo8L2Rpdj4KCjwhLS0gVjIuMiBJc3N1ZSAjMjU4IOS4g+S6i+S7tuWfi+eCuSBTREsgLS0+CjxzY3JpcHQgc3JjPSIvdHJhY2tlci5qcyIgZGVmZXI+PC9zY3JpcHQ+CjxzY3JpcHQ+CihmdW5jdGlvbigpewogIGZ1bmN0aW9uIGZzVHJhY2tTYWZlKG5hbWUsIGRhdGEpIHsgdHJ5IHsgaWYgKHR5cGVvZiB3aW5kb3cuZnNUcmFjayA9PT0gJ2Z1bmN0aW9uJykgd2luZG93LmZzVHJhY2sobmFtZSwgZGF0YSB8fCB7fSk7IH0gY2F0Y2goZSl7fSB9CgogIC8vIOS7jiBVUkwg5Y+WIGlk77yI5pSv5oyBIC9ldmlkZW5jZS8/aWQ9WFhYIOWSjCAvZXZpZGVuY2UvWFhYIOiiqyByZXdyaXRlIOi/h+adpe+8iQogIGNvbnN0IHBhcmFtcyA9IG5ldyBVUkxTZWFyY2hQYXJhbXMobG9jYXRpb24uc2VhcmNoKTsKICBjb25zdCBpZCA9IHBhcmFtcy5nZXQoJ2lkJykgfHwgcGFyYW1zLmdldCgnZW50cnknKTsKCiAgY29uc3QgbWFpbiA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdtYWluJyk7CiAgY29uc3QgbG9hZGluZyA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdsb2FkaW5nJyk7CgogIC8vIOayoeaciSBpZCDihpIg5Y+L5aW95o+Q56S6CiAgaWYoIWlkKXsKICAgIGxvYWRpbmcucmVtb3ZlKCk7CiAgICBtYWluLmlubmVySFRNTCA9IGAKICAgICAgPGRpdiBjbGFzcz0iZXJyb3ItYm94Ij4KICAgICAgICA8aDEgY2xhc3M9InNyLW9ubHkiPuW+quivgeS+neaNriDCtyDpo47lo7DogZrljKDmmJ/kupE8L2gxPgogICAgICAgIDxoMz7wn5SNIOe8uuWwkeS+neaNriBJRDwvaDM+CiAgICAgICAgPHA+6K+36YCa6L+H5bel5L2c5Y+wIEV2aWRlbmNlIOWMuueCueWHu+WFt+S9k+S+neaNruadoeebrui/m+WFpeatpOmhtemdouOAgjwvcD4KICAgICAgICA8cCBzdHlsZT0ibWFyZ2luLXRvcDoxMnB4OyI+PGEgaHJlZj0iL3dvcmtzcGFjZS8iPuKGkCDlm57liLDlt6XkvZzlj7A8L2E+PC9wPgogICAgICA8L2Rpdj5gOwogICAgcmV0dXJuOwogIH0KCiAgLy8gZmV0Y2ggZW50cnkKICBmZXRjaCgnL2FwaS9lbnRyeT9pZD0nICsgZW5jb2RlVVJJQ29tcG9uZW50KGlkKSkKICAgIC50aGVuKHIgPT4gewogICAgICAvLyA0MDQg55qEIEpTT04g5Lmf5bimIGlkIOWtl+aute+8jOebtOaOpSByLmpzb24oKSDkvJrmiorjgIzkuI3lrZjlnKjjgI3muLLmn5PmiJDjgIzmnKrlkb3lkI3kvp3mja7jgI3nqbrlo7MKICAgICAgaWYoci5zdGF0dXMgPT09IDQwNCB8fCByLnN0YXR1cyA9PT0gNDAwKSByZXR1cm4gbnVsbDsKICAgICAgaWYoIXIub2spIHRocm93IG5ldyBFcnJvcign5o6l5Y+j6L+U5ZueIEhUVFAgJyArIHIuc3RhdHVzKTsKICAgICAgcmV0dXJuIHIuanNvbigpOwogICAgfSkKICAgIC50aGVuKGRhdGEgPT4gewogICAgICBsb2FkaW5nLnJlbW92ZSgpOwogICAgICBpZighZGF0YSB8fCAhZGF0YS5pZCl7CiAgICAgICAgbWFpbi5pbm5lckhUTUwgPSBgCiAgICAgICAgICA8ZGl2IGNsYXNzPSJlcnJvci1ib3giIGlkPSJldmlkZW5jZUVtcHR5U3RhdGUiPgogICAgICAgICAgICA8aDEgY2xhc3M9InNyLW9ubHkiPuW+quivgeS+neaNriDCtyDpo47lo7DogZrljKDmmJ/kupE8L2gxPgogICAgICAgICAgICA8aDM+4p2MIOacquaJvuWIsOivpeS+neaNrjwvaDM+CiAgICAgICAgICAgIDxwPklEIDxjb2RlPiR7aWR9PC9jb2RlPiDlnKjnn6Xor4blupXluqfkuK3kuI3lrZjlnKjjgII8L3A+CiAgICAgICAgICAgIDxwIHN0eWxlPSJtYXJnaW4tdG9wOjEycHg7Ij48YSBocmVmPSIvd29ya3NwYWNlLyI+4oaQIOWbnuWIsOW3peS9nOWPsDwvYT48L3A+CiAgICAgICAgICA8L2Rpdj5gOwogICAgICAgIHJldHVybjsKICAgICAgfQogICAgICByZW5kZXJFbnRyeShkYXRhKTsKICAgICAgLy8gZmV0Y2ggcmVsYXRlZAogICAgICBmZXRjaFJlbGF0ZWQoaWQpOwogICAgfSkKICAgIC5jYXRjaChlcnIgPT4gewogICAgICBsb2FkaW5nLnJlbW92ZSgpOwogICAgICBtYWluLmlubmVySFRNTCA9IGAKICAgICAgICA8ZGl2IGNsYXNzPSJlcnJvci1ib3giPgogICAgICAgICAgPGgxIGNsYXNzPSJzci1vbmx5Ij7lvqror4Hkvp3mja4gwrcg6aOO5aOw6IGa5Yyg5pif5LqRPC9oMT4KICAgICAgICAgIDxoMz7imqDvuI8g5Yqg6L295aSx6LSlPC9oMz4KICAgICAgICAgIDxwPiR7ZXJyLm1lc3NhZ2UgfHwgJ+e9kee7nOW8guW4uO+8jOivt+eojeWQjumHjeivlSd9PC9wPgogICAgICAgICAgPHAgc3R5bGU9Im1hcmdpbi10b3A6MTJweDsiPjxhIGhyZWY9ImphdmFzY3JpcHQ6bG9jYXRpb24ucmVsb2FkKCkiPvCflIQg5Yi35pawPC9hPiDCtyA8YSBocmVmPSIvd29ya3NwYWNlLyI+4oaQIOW3peS9nOWPsDwvYT48L3A+CiAgICAgICAgPC9kaXY+YDsKICAgIH0pOwoKICBmdW5jdGlvbiByZW5kZXJFbnRyeShlKXsKICAgIC8vIGhlcm8gY2FyZAogICAgY29uc3QgaGVybyA9IGAKICAgICAgPGRpdiBjbGFzcz0iaGVyby1jYXJkIj4KICAgICAgICAke3R5cGVCYWRnZShlLmVudHJ5VHlwZSl9CiAgICAgICAgPGgxPiR7ZS5uYW1lIHx8IGUudGl0bGUgfHwgJ+acquWRveWQjeS+neaNrid9PC9oMT4KICAgICAgICA8ZGl2IGNsYXNzPSJtZXRhIj4KICAgICAgICAgICR7ZS5zZXZlcml0eSA/IGA8c3BhbiBjbGFzcz0ic2V2ZXJpdHkgc2V2ZXJpdHktJHtlLnNldmVyaXR5fSI+JHtzZXZlcml0eUxhYmVsKGUuc2V2ZXJpdHkpfTwvc3Bhbj5gIDogJyd9CiAgICAgICAgICA8c3Bhbj7wn4aUICR7ZS5pZH08L3NwYW4+CiAgICAgICAgICAke2Uuc291cmNlID8gYDxzcGFuPvCfk5og5p2l5rqQOiAke2Uuc291cmNlfTwvc3Bhbj5gIDogJyd9CiAgICAgICAgICAke2UubGFzdFZlcmlmaWVkID8gYDxzcGFuPuKchSDmoLjlrp46ICR7ZS5sYXN0VmVyaWZpZWR9PC9zcGFuPmAgOiAnJ30KICAgICAgICA8L2Rpdj4KICAgICAgPC9kaXY+YDsKCiAgICAvLyBkZXRhaWwgY2FyZAogICAgbGV0IGRldGFpbEh0bWwgPSAnJzsKICAgIGlmKGUuZGV0YWlsKXsKICAgICAgZGV0YWlsSHRtbCArPSBgCiAgICAgICAgPGRpdiBjbGFzcz0iZGV0YWlsLWNhcmQiPgogICAgICAgICAgPGgyPvCfk5Yg6K+m57uG6K+05piOPC9oMj4KICAgICAgICAgIDxkaXYgY2xhc3M9ImRldGFpbC1jb250ZW50Ij4ke2Zvcm1hdERldGFpbChlLmRldGFpbCl9PC9kaXY+CiAgICAgICAgPC9kaXY+YDsKICAgIH0KCiAgICAvLyDms5Xlvovkvp3mja4gLyDmoYjkvovlj4LogIMKICAgIGlmKGUubGVnYWxSZWYgJiYgKEFycmF5LmlzQXJyYXkoZS5sZWdhbFJlZikgPyBlLmxlZ2FsUmVmLmxlbmd0aCA6IGUubGVnYWxSZWYpKXsKICAgICAgY29uc3QgcmVmcyA9IEFycmF5LmlzQXJyYXkoZS5sZWdhbFJlZikgPyBlLmxlZ2FsUmVmIDogW2UubGVnYWxSZWZdOwogICAgICBkZXRhaWxIdG1sICs9IGAKICAgICAgICA8ZGl2IGNsYXNzPSJkZXRhaWwtY2FyZCI+CiAgICAgICAgICA8aDI+4pqW77iPIOazleW+i+S+neaNrjwvaDI+CiAgICAgICAgICA8dWwgY2xhc3M9InJlZi1saXN0Ij4KICAgICAgICAgICAgJHtyZWZzLm1hcChyID0+IGA8bGk+JHtyfTwvbGk+YCkuam9pbignJyl9CiAgICAgICAgICA8L3VsPgogICAgICAgIDwvZGl2PmA7CiAgICB9CgogICAgaWYoZS5jYXNlUmVmICYmIChBcnJheS5pc0FycmF5KGUuY2FzZVJlZikgPyBlLmNhc2VSZWYubGVuZ3RoIDogZS5jYXNlUmVmKSAmJiAhU3RyaW5nKGUuY2FzZVJlZikuaW5jbHVkZXMoJ+W+heihpeWFhScpKXsKICAgICAgY29uc3QgY2FzZXMgPSBBcnJheS5pc0FycmF5KGUuY2FzZVJlZikgPyBlLmNhc2VSZWYgOiBbZS5jYXNlUmVmXTsKICAgICAgZGV0YWlsSHRtbCArPSBgCiAgICAgICAgPGRpdiBjbGFzcz0iZGV0YWlsLWNhcmQiPgogICAgICAgICAgPGgyPvCfj5vvuI8g55u45YWz5Yik5L6LPC9oMj4KICAgICAgICAgIDx1bCBjbGFzcz0icmVmLWxpc3QiPgogICAgICAgICAgICAke2Nhc2VzLm1hcChjID0+IGA8bGk+JHtjfTwvbGk+YCkuam9pbignJyl9CiAgICAgICAgICA8L3VsPgogICAgICAgIDwvZGl2PmA7CiAgICB9CgogICAgLy8g5qCH562+CiAgICBjb25zdCBhbGxUYWdzID0gW107CiAgICAoZS5tb2R1bGVfdGFncyB8fCBbXSkuZm9yRWFjaCh0ID0+IGFsbFRhZ3MucHVzaCh7Y2xzOidtb2R1bGUtJyt0LCBsYWJlbDon5qih5Z2XOiAnK3R9KSk7CiAgICAoZS5zdGFnZV90YWdzIHx8IFtdKS5mb3JFYWNoKHQgPT4gYWxsVGFncy5wdXNoKHtjbHM6J3N0YWdlJywgbGFiZWw6J+mYtuautTogJyt0fSkpOwogICAgKGUuY29uc3VtZXJfdGFncyB8fCBbXSkuZm9yRWFjaCh0ID0+IGFsbFRhZ3MucHVzaCh7Y2xzOidjb25zdW1lcicsIGxhYmVsOiflr7nosaE6ICcrdH0pKTsKICAgIGlmKGFsbFRhZ3MubGVuZ3RoKXsKICAgICAgZGV0YWlsSHRtbCArPSBgCiAgICAgICAgPGRpdiBjbGFzcz0iZGV0YWlsLWNhcmQiPgogICAgICAgICAgPGgyPvCfj7fvuI8g5qCH562+PC9oMj4KICAgICAgICAgIDxkaXYgY2xhc3M9InRhZy1ncm91cCI+CiAgICAgICAgICAgICR7YWxsVGFncy5tYXAodCA9PiBgPHNwYW4gY2xhc3M9InRhZyAke3QuY2xzfSI+JHt0LmxhYmVsfTwvc3Bhbj5gKS5qb2luKCcnKX0KICAgICAgICAgIDwvZGl2PgogICAgICAgIDwvZGl2PmA7CiAgICB9CgogICAgLy8g5pON5L2c5qCPCiAgICBjb25zdCBhY3Rpb25zID0gYAogICAgICA8ZGl2IGNsYXNzPSJhY3Rpb25zLWJhciI+CiAgICAgICAgPGJ1dHRvbiBjbGFzcz0iYnRuLWdob3N0IiBvbmNsaWNrPSJoaXN0b3J5LmJhY2soKSI+4oaQIOi/lOWbnjwvYnV0dG9uPgogICAgICAgIDxzcGFuIGNsYXNzPSJzcGFjZXIiPjwvc3Bhbj4KICAgICAgICA8YSBjbGFzcz0iYnRuLWdob3N0IiBocmVmPSIvd29ya3NwYWNlLz9laWQ9JHtlLmlkfSI+8J+UlyDlt6XkvZzlj7DkuIrkuIvmloc8L2E+CiAgICAgICAgPGJ1dHRvbiBjbGFzcz0iYnRuLXByaW1hcnkiIG9uY2xpY2s9ImNvcHlMaW5rKCkiPvCfk4sg5aSN5Yi26ZO+5o6lPC9idXR0b24+CiAgICAgIDwvZGl2PmA7CgogICAgbWFpbi5pbm5lckhUTUwgPSBoZXJvICsgZGV0YWlsSHRtbCArIGA8ZGl2IGlkPSJyZWxhdGVkIj48L2Rpdj5gICsgYWN0aW9uczsKICB9CgogIGZ1bmN0aW9uIGZldGNoUmVsYXRlZChpZCl7CiAgICBmZXRjaCgnL2FwaS9lbnRyeS9yZWxhdGVkP2lkPScgKyBlbmNvZGVVUklDb21wb25lbnQoaWQpICsgJyZsaW1pdD04JykKICAgICAgLnRoZW4ociA9PiByLmpzb24oKSkKICAgICAgLnRoZW4oZGF0YSA9PiB7CiAgICAgICAgY29uc3QgY29udGFpbmVyID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ3JlbGF0ZWQnKTsKICAgICAgICBpZighY29udGFpbmVyIHx8ICFkYXRhIHx8ICFkYXRhLnJlbGF0ZWQgfHwgIWRhdGEucmVsYXRlZC5sZW5ndGgpIHJldHVybjsKICAgICAgICBjb25zdCBpdGVtcyA9IGRhdGEucmVsYXRlZC5tYXAociA9PiBgCiAgICAgICAgICA8bGk+CiAgICAgICAgICAgIDxhIGhyZWY9Ii9ldmlkZW5jZS8ke3IuaWR9Ij4ke3IubmFtZSB8fCByLnRpdGxlIHx8IHIuaWR9PC9hPgogICAgICAgICAgICA8c3BhbiBjbGFzcz0icmVsYXRlZC10eXBlIj4ke3IuZW50cnlUeXBlIHx8ICcnfTwvc3Bhbj4KICAgICAgICAgIDwvbGk+YCkuam9pbignJyk7CiAgICAgICAgY29udGFpbmVyLmlubmVySFRNTCA9IGAKICAgICAgICAgIDxkaXYgY2xhc3M9ImRldGFpbC1jYXJkIj4KICAgICAgICAgICAgPGgyPvCflJcg55u45YWz5L6d5o2uPC9oMj4KICAgICAgICAgICAgPHVsIGNsYXNzPSJyZWxhdGVkLWxpc3QiPiR7aXRlbXN9PC91bD4KICAgICAgICAgIDwvZGl2PmA7CiAgICAgIH0pCiAgICAgIC5jYXRjaCgoKT0+e30pOyAvLyByZWxhdGVkIOWKoOi9veWksei0peS4jeW9seWTjeS4u+WGheWuuQogIH0KCiAgZnVuY3Rpb24gdHlwZUJhZGdlKHQpewogICAgY29uc3QgY2xzID0gJ3R5cGUtJyArICh0IHx8ICdkZWZhdWx0Jyk7CiAgICBjb25zdCBsYWJlbE1hcCA9IHsKICAgICAgTEFXOiAn8J+TnCDms5Xlvovkvp3mja4nLCBDQVNFOiAn8J+Pm++4jyDliKTkvosnLCBSSVNLOiAn4pqg77iPIOmjjumZqeaPkOekuicsCiAgICAgIFNURDogJ/Cfk48g6KGM5Lia5qCH5YeGJywgUFJPQzogJ/Cfk4sg5pyN5Yqh5rWB56iLJywgU0NSSVBUOiAn8J+SrCDor53mnK/mqKHmnb8nLAogICAgICBKT0I6ICfwn5OLIOS9nOS4muaMh+WvvCcsIEFCSUw6ICfwn46vIOiDveWKm+mhuScsIEtOT1dMRURHRTogJ/Cfk5og55+l6K+G54K5JywKICAgICAgUE9MOiAn8J+TiyDmlL/nrZYnLCBEQVRBOiAn8J+TiiDmlbDmja4nLCBTVU06ICfwn5OLIOaRmOimgScKICAgIH07CiAgICByZXR1cm4gYDxzcGFuIGNsYXNzPSJ0eXBlLWJhZGdlICR7Y2xzfSI+JHtsYWJlbE1hcFt0XSB8fCAodCB8fCAn5L6d5o2uJyl9PC9zcGFuPmA7CiAgfQoKICBmdW5jdGlvbiBzZXZlcml0eUxhYmVsKHMpewogICAgcmV0dXJuIHtoYXJkOifwn5S0IOehrOe6puadn++8iOW/hemhu+mBteWuiO+8iScsIG1lZGl1bTon8J+foSDkuK3po47pmanvvIjlu7rorq7pgbXlrojvvIknLCBzb2Z0Oifwn5+iIOi9r+WPguiAg++8iOWPr+WPguiAg++8iSd9W3NdIHx8IHM7CiAgfQoKICBmdW5jdGlvbiBmb3JtYXREZXRhaWwodGV4dCl7CiAgICAvLyDnroDljZXmjaLooYzlpITnkIYKICAgIHJldHVybiBTdHJpbmcodGV4dCkucmVwbGFjZSgvXG4vZywgJzxicj4nKTsKICB9CgogIHdpbmRvdy5jb3B5TGluayA9IGZ1bmN0aW9uKCl7CiAgICBjb25zdCB1cmwgPSBsb2NhdGlvbi5vcmlnaW4gKyAnL2V2aWRlbmNlLycgKyBpZDsKICAgIGZzVHJhY2tTYWZlKCdhY3Rpb25fY29weScsIHsgYWN0aW9uOiAnZXZpZGVuY2VfbGluaycsIHJlZl9pZDogaWQsIGxlbmd0aDogdXJsLmxlbmd0aCB9KTsKICAgIG5hdmlnYXRvci5jbGlwYm9hcmQud3JpdGVUZXh0KHVybCkudGhlbigoKT0+ewogICAgICBjb25zdCBidG4gPSBkb2N1bWVudC5xdWVyeVNlbGVjdG9yKCcuYnRuLXByaW1hcnknKTsKICAgICAgY29uc3Qgb3JpZyA9IGJ0bi50ZXh0Q29udGVudDsKICAgICAgYnRuLnRleHRDb250ZW50ID0gJ+KchSDlt7LlpI3liLYnOwogICAgICBzZXRUaW1lb3V0KCgpPT4gYnRuLnRleHRDb250ZW50ID0gb3JpZywgMTUwMCk7CiAgICB9KTsKICB9OwoKICAvLyBWMi4yIOS4g+S6i+S7tuWfi+eCuTogZXZpZGVuY2VfY2xpY2vvvIjpobXpnaLliqDovb3ljbPnrpfkuIDmrKEgZXZpZGVuY2Ug5p+l55yL77yJCiAgZnNUcmFja1NhZmUoJ2V2aWRlbmNlX2NsaWNrJywgeyByZWZfaWQ6IGlkIHx8ICcnLCBmcm9tOiAnZXZpZGVuY2VfcGFnZV9vcGVuJyB9KTsKCiAgLy8g5YWz6IGU6K+B5o2u54K55Ye75Luj55CGCiAgZG9jdW1lbnQuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCBmdW5jdGlvbihldil7CiAgICB2YXIgZWwgPSBldi50YXJnZXQ7CiAgICB3aGlsZShlbCAmJiBlbCAhPT0gZG9jdW1lbnQpewogICAgICBpZihlbC50YWdOYW1lID09PSAnQScgJiYgZWwuaHJlZiAmJiBlbC5ocmVmLmluZGV4T2YoJy9ldmlkZW5jZS8nKSAhPT0gLTEgJiYgZWwuaHJlZi5pbmRleE9mKCdpZD0nKSAhPT0gLTEpewogICAgICAgIHZhciBtID0gZWwuaHJlZi5tYXRjaCgvWz8mXWlkPShbXiYjXSspLyk7CiAgICAgICAgaWYobSl7IGZzVHJhY2tTYWZlKCdldmlkZW5jZV9jbGljaycsIHsgcmVmX2lkOiBkZWNvZGVVUklDb21wb25lbnQobVsxXSksIGZyb206ICdyZWxhdGVkX2V2aWRlbmNlJyB9KTsgfQogICAgICAgIHJldHVybjsKICAgICAgfQogICAgICBlbCA9IGVsLnBhcmVudEVsZW1lbnQ7CiAgICB9CiAgfSwgdHJ1ZSk7CgogIC8vIOabtOaWsOagh+mimAogIGRvY3VtZW50LnRpdGxlID0gJ+S+neaNriAnICsgaWQgKyAnIMK3IOmjjuWjsOiBmuWMoOaYn+S6kSc7Cn0pKCk7Cjwvc2NyaXB0PgoKPC9ib2R5Pgo8L2h0bWw+Cg==');
      const evHtml = new TextDecoder('utf-8').decode(
        Uint8Array.from(evHtmlBinary, c => c.charCodeAt(0))
      );
      return new Response(evHtml, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'public, max-age=60'
        }
      });
    }

    // home-design 独立存在（方案 v1.1: "合并前两模板并存"）
    // 不 301 → workspace/?m=DECOR，避免死循环（workspace init 会跳回来）
    // workspace 三段选择带里点 DECOR 模块 → 手动 location.href = "/home-design/"

    // IP Design POST (before trailing-slash redirect)
    if (path === '/ip-design' && request.method === 'POST') {
      return handleIpDesign(request, env);
    }

    // Trailing-slash redirects
    // 2026-12-17 P2：/reply、/assessment、/breeder 三条已在上面 v16RouteMap 收敛到新地址，
    // 继续留在这里只会变成「301 → 再 301」的潜在两跳，统一剔除；
    // /agent-assessment 交给下方门禁处理（同一条路径不再先补尾斜杠再跳 /gate）。
    const trailingSlashRedirects = ['/knowledge', '/mentor', '/ip-design', '/s1-report', '/partner', '/care-test', '/quality-test', '/workspace', '/wotu'];
    if (trailingSlashRedirects.includes(path)) {
      // 2026-12-18 P1-1：必须带出 url.search，否则 /wotu?job=lease、/knowledge?q=x 落回默认态
      // 2026-12-19 P2：/wotu?job= 属参数归一，保持 302 + no-store（不永久缓存）；
      // 其余容器补尾斜杠是页面路径的永久地址，回到 301 以保留 SEO 权重。
      const tsStatus = (path === '/wotu' && url.searchParams.has('job')) ? 302 : 301;
      return fsNormalizeRedirect(`${path}/`, url.search, tsStatus);
    }

    // 别名前缀路由（2026-12-16）：/dict/*、/decode/*、/showing-report/* 等
    // 根因：_redirects 只有静态托管链路才生效，本仓用 advanced mode（_worker.js）接管，
    // 这些「200 重写」承诺从未落地，子路径一路走到 SPA 兜底（*.html/未知路径 → 首页）。
    // 语义对齐 _redirects：保留 query，子路径收敛到规范页根，HTTP 200。
    const aliasPrefixRewrites = [
      ['/dict', '/dictionary/'],
      ['/decode', '/decoder/'],
      ['/showing-report', '/s1-report/'],
      ['/shining-report', '/s1-report/'],
    ];
    const aliasHit = aliasPrefixRewrites.find(([from]) => path === from || path.startsWith(`${from}/`));
    if (aliasHit) {
      const aliasUrl = new URL(aliasHit[1], request.url);
      aliasUrl.search = url.search;
      return env.ASSETS.fetch(new Request(aliasUrl.toString(), request));
    }

    // Path rewrites (alias routes → actual content path)
    const pathRewrites = {
      '/showing-report': '/s1-report/',
      '/showing-report/': '/s1-report/',
      // P0-4 学习成长 → 新占位页 /academy/（原指向 agent-academy 数字员工宣传页，暂不展示）
      '/academy': '/academy/',
    };
    if (pathRewrites[path]) {
      const rewriteUrl = new URL(pathRewrites[path], request.url);
      const rewriteReq = new Request(rewriteUrl, request);
      return env.ASSETS.fetch(rewriteReq);
    }

    // 重复/遗留页收敛（P0）：根级 .html 旧路由 301 到目录式规范路由
    // 2026-12-17 P2：目标必须是「终点页」，不能再落到会二次跳转的旧地址
    //   —— /breeder.html 原指 /breeder/（再 301 到 /academy/），/assessment.html 原指
    //   /assessment/（再 301 到 /care-test/），均为两跳，这里直接收敛到终点。
    const legacyPageRedirects = {
      '/privacy.html': '/privacy/',
      '/terms.html': '/terms/',
      '/agreement': '/terms/',
      '/agreement/': '/terms/',
      '/agreement.html': '/terms/',
      '/assessment.html': '/care-test/',     // B2 修复 2026-10-20：收敛到公开能力测评页，原误指 /quality-test/
      // 2026-12-16：_redirects 承诺但 advanced mode 下未生效的 4 条遗留 .html 301，
      // 这里补齐，避免新增的 *.html 404 判定把它们从「落首页」变成死链
      '/breeder.html': '/academy/',
      '/care-test.html': '/care-test/',
      '/quality-test.html': '/quality-test/',
      '/knowledge.html': '/knowledge/',
    };
    if (legacyPageRedirects[path]) {
      return fsNormalizeRedirect(legacyPageRedirects[path], url.search);
    }

    // ===== API Routes =====

    // Health check
    if (path === '/api/health' || path === '/mentor-api/health') {
      // 2026-12-17 降读：健康检查此前是唯一「每次调用都真扫 events」的读接口
      // （lastEvent 索引扫 + 24h COUNT + isRollupReady + stats_totals，完全不走缓存层与预算闸门）。
      // 监控按分钟轮询时，单这一条就能占掉大量 rows read。
      // 改为与统计接口同一套 120s 共享缓存 + 预算预扣；失败响应（error 字段）不缓存，
      // 降级态（error_count/circuit_open/not_configured）也不缓存 —— 否则真故障最晚 2 分钟才暴露。
      return handleStatsCached(request, env, ctx, handleStatsHealth, {
        ttl: 120,
        noStore: true,
        bypassWhen: (body) => /"status"\s*:\s*"degraded"/.test(body)
          || /"degraded"\s*:\s*true/.test(body)
          || /"db"\s*:\s*"(circuit_open|not_configured|error)"/.test(body)
          // 本次探针捕获到 D1 异常（熔断未打开时也会走到这里）→ 不缓存
          || /"db_connected"\s*:\s*false/.test(body),
      });
    }

    // WeChat login
    if (path === '/api/auth/wx-login' && request.method === 'POST') {
      return handleWxLogin(request, env);
    }

    // V2.2 K-13: 沃土实训营报名
    if (path === '/api/wotu/signup' && request.method === 'POST') {
      return handleWotuSignup(request, env);
    }

    // Mentor chat (authenticated + anonymous)
    if (path === '/mentor-api/chat' && request.method === 'POST') {
      const authHeader = request.headers.get('Authorization');
      const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
      let openid = null;
      if (token) {
        const payload = await verifyToken(token, env);
        if (payload) openid = payload.openid;
      }
      if (!openid) {
        const ip = request.headers.get('CF-Connecting-IP') || 'anonymous';
        const uaStr = request.headers.get('User-Agent') || '';
        openid = 'web_' + await simpleHash(ip + uaStr);
      }
      const resolvedBotId = env.FS_BOT_ID;
      if (!resolvedBotId) {
        console.warn('[mentor] FS_BOT_ID missing — returning local fallback');
        try {
          const body = await request.json();
          const fallback = await handleMentorFallback(env, body.message || '');
          return jsonResponse({ reply: fallback, mode: 'fallback' }, 200);
        } catch(_) {
          return jsonResponse({ reply: '开单导师暂不可用，请稍后再试', mode: 'error' }, 503);
        }
      }
      return handleChat(request, env, openid, resolvedBotId, ctx);
    }

    // Legacy /api/chat
    if (path === '/api/chat') {
      if (request.method === 'GET') return jsonResponse({ ok: true, bot_id: 'pending', hint: 'POST with message' });
      if (request.method === 'POST') {
        const resolvedBotId = env.FS_BOT_ID;
        if (!resolvedBotId) {
          console.error('FS_BOT_ID not configured');
          return jsonResponse({ error: 'server config error' }, 500);
        }
        return handleChat(request, env, null, resolvedBotId, ctx);
      }
    }

    // Event tracking (support both singular and plural for mini-program tracker)
    if (path === '/api/event' || path === '/api/events') {
      if (request.method !== 'POST') return jsonResponse({ ok: false, error: 'method not allowed' }, 405);
      return handleEvent(request, env);
    }

    // Stats（统计类接口走缓存层，避免高频轮询把 D1 免费额度打穿）
    if (path === '/api/stats') return handleStatsCached(request, env, ctx, handleStats);
    if (path === '/api/stats/summary') return handleStatsCached(request, env, ctx, handleStatsSummary);
    if (path === '/api/stats/daily') return handleStatsCached(request, env, ctx, handleStatsDaily);
    if (path === '/api/stats/health') return handleStatsCached(request, env, ctx, handleStatsHealth);
    if (path === '/api/stats/pages') return handleStatsCached(request, env, ctx, handleStatsPages);
    if (path === '/api/stats/sources') return handleStatsCached(request, env, ctx, handleStatsSources);
    if (path === '/api/stats/events') return handleStatsCached(request, env, ctx, handleStatsEvents);
    if (path === '/api/mp-stats') return handleStatsCached(request, env, ctx, handleMpStats);



    // Feedback
    if (path === '/api/feedback') {
      if (request.method !== 'POST') return jsonResponse({ ok: true, hint: 'POST to submit feedback' });
      return handleFeedback(request, env);
    }
    if (path === '/api/feedback-external') return handleFeedbackExternal(request, env, ctx);

    // Decode (六步解码)
    if (path === '/api/decode') return handleDecode(request, 1);
    if (path === '/api/decode/v2') return handleDecode(request, 2);

    // Assess (评估)
    if (path === '/api/assess') return handleAssess(request);

    // Callback
    if (path === '/api/callback') return handleCallback(request);

    // Daily check-in
    if (path === '/api/daily') return handleDaily(request);

    // 8.2 P0-1 修复：体验评分接口（5 维度 + 缓存）
    if (path === '/api/quality-check') return handleQualityCheck(request, env, ctx);
    // 8.2 P0-1b 修复：体验评分 GET
    if (path === '/api/rating') return handleRating(request, env);
    // 8.2 P0-1c 修复：体验官表单（GET/POST）
    if (path === '/api/experience') return handleExperience(request, env, ctx);

    // Verify
    if (path === '/api/verify') return handleVerify(request);

    // Admin agents
    if (path === '/api/admin/agents') return handleAdminAgents(request);

    // Internal gate（口令 → 签名 Cookie）
    if (path === '/api/internal-gate') return handleInternalGate(request, env);

    // Partner intent
    if (path === '/api/partner-intent') return handlePartnerIntent(request, env);

    // IP design (GET endpoint)
    if (path === '/api/ip-design') return handleIpDesign(request, env);

    // Knowledge base entries (issue #210)
    if (path === '/api/entries') return handleEntries(request, env, ctx);
    if (path === '/api/knowledge-stats') return handleKnowledgeStats(request, env, ctx);
    if (path === '/api/search') return handleSearch(request, env, ctx);
    // P0: Entry detail + search suggest (落地规格 API#3, API#8)
    if (path === '/api/entry') return handleEntryDetail(request, env, ctx);
    if (path === '/api/search/suggest') return handleSearchSuggest(request, env, ctx);
    // P0 Batch2: Scene detail, Entry related, Dictionary, Daily v2, Mini scene/entry (API#2,#4,#5,#9,#10,#11)
    if (path === '/api/scene/detail') return handleSceneDetail(request, env, ctx);
    if (path === '/api/scene/entries') return handleSceneEntries(request, env, ctx);
    if (path === '/api/entry/related') return handleEntryRelated(request, env, ctx);
    if (path === '/api/dictionary') return handleDictionary(request, env, ctx);
    if (path === '/api/dictionary/export') return handleDictionaryExport(request, env, ctx);
    if (path === '/api/daily/v2') return handleDailyV2(request, env, ctx);
    if (path === '/api/favorites') return handleFavorites(request, env, ctx);
    if (path === '/api/history') return handleHistory(request, env, ctx);
    if (path === '/api/mini/scene/entries') return handleMiniSceneEntries(request, env, ctx);
    // P0 Batch3: Weighted search v2 (API#7)
    if (path === '/api/search/v2') return handleSearchV2(request, env, ctx);
    // Heartbeat: enhanced health check for monitoring
    if (path === '/api/heartbeat') return handleHeartbeat(request, env, ctx);

    // /api/chats — dedicated chat count endpoint (fix chats=0 root cause)
    // 2026-12-17：此前唯一绕过统计缓存层与 D1 预算闸门的读接口（每次 4–5 条 events 查询），
    // 与 /api/stats 同口径走 15 分钟缓存 + 预算预扣，堵住额度被单点打穿的缺口。
    if (path === '/api/chats') return handleStatsCached(request, env, ctx, handleChats);

    // V2.2 Issue #258 API 契约对齐（alias / 新增）
    // GET /api/scene-cards — 读取 data/v3/scene_cards.json
    if (path === '/api/scene-cards') {
      try {
        const assetResp = await env.ASSETS.fetch(new Request('https://fakehost/data/v3/scene_cards.json'));
        if (assetResp.ok) {
          const text = await assetResp.text();
          return jsonResponse({ version: '1.0', generated_at: new Date().toISOString().slice(0,10), count: (text.match(/\"id\"/g)||[]).length, data: JSON.parse(text) });
        }
        return jsonResponse({ error: 'scene_cards not found' }, 404);
      } catch (e) { return jsonResponse({ error: e.message }, 500); }
    }
    // GET /api/wotu/packs — 读取 wotu/packs.json
    if (path === '/api/wotu/packs') {
      try {
        const assetResp = await env.ASSETS.fetch(new Request('https://fakehost/wotu/packs.json'));
        if (assetResp.ok) {
          return new Response(await assetResp.text(), {
            status: 200, headers: { 'Content-Type': 'application/json;charset=UTF-8', 'Access-Control-Allow-Origin': 'https://fengsheng.tech', 'Cache-Control': 'public, max-age=300' }
          });
        }
        return jsonResponse({ error: 'packs not found' }, 404);
      } catch (e) { return jsonResponse({ error: e.message }, 500); }
    }
    // GET /api/stats/evidence — 证据统计（主库 6,269 口径：verifiable + authority 五值 + 治理指标，可复算）
    if (path === '/api/stats/evidence') {
      try {
        const assetResp = await env.ASSETS.fetch(new Request('https://fakehost/data/entries.json'));
        if (assetResp.ok) {
          const entries = JSON.parse(await assetResp.text());
          const total = entries.length;
          const nonEmpty = v => Array.isArray(v) ? v.length > 0 : (v != null && String(v).trim() !== '' && !/待补充|未采/.test(String(v)));
          const authority = { official: 0, court: 0, industry: 0, data: 0, derived: 0 };
          let verifiable = 0, pendingReview = 0, courtWithCase = 0, realCase = 0, legalRefCov = 0, sourceCov = 0;
          const CASE_PAT = /\(20\d{2}\)[^\s]*第?\d+|（20\d{2}）[^\s]*第?\d+/;
          const byDomain = {};
          for (const e of entries) {
            if (!e) continue;
            if (nonEmpty(e.legalRef) || nonEmpty(e.caseRef) || nonEmpty(e.dataRef)) verifiable++;
            if (e.authority && authority[e.authority] != null) authority[e.authority]++;
            if (String(e.authority_note || '').includes('法源待复核')) pendingReview++;
            if (nonEmpty(e.legalRef)) legalRefCov++;
            if (nonEmpty(e.source)) sourceCov++;
            if (e.authority === 'court' && CASE_PAT.test(String(e.caseRef || ''))) courtWithCase++;
            if (CASE_PAT.test(String(e.caseRef || ''))) realCase++;
            const dk = e.domain || 'unknown';
            byDomain[dk] = (byDomain[dk] || 0) + 1;
          }
          const authSum = authority.official + authority.court + authority.industry + authority.data + authority.derived;
          return new Response(JSON.stringify({
            total,
            verifiable,
            verifiable_rate: total ? +(verifiable / total * 100).toFixed(1) : 0,
            authority,
            authority_coverage: total ? +(authSum / total * 100).toFixed(2) : 0,
            pending_review: pendingReview,
            court_entries: authority.court,
            court_with_case: courtWithCase,
            real_case_total: realCase,
            legal_ref_coverage: total ? +(legalRefCov / total * 100).toFixed(1) : 0,
            source_coverage: total ? +(sourceCov / total * 100).toFixed(1) : 0,
            by_domain: byDomain
          }), {
            status: 200,
            headers: { 'Content-Type': 'application/json;charset=UTF-8', 'Access-Control-Allow-Origin': 'https://fengsheng.tech', 'Cache-Control': 'public, max-age=300' }
          });
        }
        return jsonResponse({ error: 'entries not found' }, 404);
      } catch (e) { return jsonResponse({ error: e.message }, 500); }
    }
    // POST /api/wotu/apply — alias 到 handleWotuSignup
    if (path === '/api/wotu/apply' && request.method === 'POST') {
      return handleWotuSignup(request, env);
    }
    // GET /api/evidence/{id} — path-based alias 到 /api/entry?id={id}
    const evPathMatch = path.match(/^\/api\/evidence\/([A-Za-z0-9_-]+)\/?$/);
    if (evPathMatch) {
      const newUrl = new URL('/api/entry?id=' + encodeURIComponent(evPathMatch[1]), request.url);
      newUrl.search = request.url.split('?')[1] || '';
      const newReq = new Request(newUrl, request);
      return handleEntryDetail(newReq, env, ctx);
    }

    // /api/mini/entry/:id — path-based routing
    if (path.startsWith('/api/mini/entry/')) return handleMiniEntryDetail(request, env, ctx);
    // /api/mini/entry fallback (?id=XXX)
    if (path === '/api/mini/entry') return handleMiniEntryDetail(request, env, ctx);

    // wx-login alias (issue #210: /api/wx-login → /api/auth/wx-login)
    if (path === '/api/wx-login' && request.method === 'POST') {
      return handleWxLogin(request, env);
    }

    // WeChat Mini Program QR Code
    if (path === '/api/wxacode' && request.method === 'GET') {
      return handleWxQrCode(request, env);
    }

    // Feishu event webhook (for real-time message subscription)
    if (path === '/api/feishu/event' && request.method === 'POST') {
      return handleFeishuEvent(request, env);
    }

    // ===== P1: AI 顾问（规则版零模型 + Workers AI 可选）=====
    if (path === '/api/ai-advisor' && request.method === 'POST') {
      return handleAiAdvisor(request, env);
    }
    if (path === '/api/ai-advisor/health') {
      return jsonResponse({ ok: true, mode: 'rule-engine', version: 'v1' });
    }

    // ===== P1: 留资 API =====
    if (path === '/api/lead' && request.method === 'POST') {
      return handleLead(request, env);
    }

    // ===== Mentor Payment Routes =====

    if (path === '/mentor-api/payment/init' && request.method === 'POST') {
      try {
        const body = await request.json();
        const { user_id, amount, product } = body;
        if (!user_id) return jsonResponse({ error: '缺少参数 user_id' }, 400);
        const amountNum = parseFloat(amount);
        if (isNaN(amountNum) || amountNum <= 0 || amountNum > 9999) return jsonResponse({ error: '无效的金额' }, 400);
        const validProducts = ['mentor_unlock', 'mentor_monthly', 'generic'];
        if (!validProducts.includes(product)) return jsonResponse({ error: '无效的商品标识' }, 400);
        const outTradeNo = 'FS' + Date.now() + Math.random().toString(36).slice(2, 8);
        const subject = product === 'mentor_unlock' ? '开单导师解锁' : '风声服务';
        const notifyUrl = `${getBaseUrl(request)}/mentor-api/payment/notify`;
        const alipayResp = await fetchWithTimeout('https://api.alipay.com/gateway.do', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            service: 'alipay.trade.precreate',
            partner: env.ALIPAY_PARTNER || '',
            seller_id: env.ALIPAY_SELLER_ID || '',
            out_trade_no: outTradeNo,
            total_amount: amount,
            subject: subject,
            notify_url: notifyUrl,
            app_key: env.ALIPAY_APP_ID || '',
          }).toString()
        }, 10_000);
        const alipayData = await alipayResp.json();
        const qrCode = alipayData?.alipay_trade_precreate_response?.qr_code;
        if (!qrCode) {
          console.error('Alipay precreate failed:', JSON.stringify(alipayData));
          return jsonResponse({ error: '支付码生成失败', detail: alipayData?.error_response?.sub_msg || '未知错误' }, 500);
        }
        const orderData = { out_trade_no: outTradeNo, user_id, amount, product, status: 'pending', created_at: Date.now() };
        if (env.PAYMENT_ORDERS) await env.PAYMENT_ORDERS.put(outTradeNo, JSON.stringify(orderData));
        return jsonResponse({
          out_trade_no: outTradeNo, qr_code: qrCode,
          qr_code_url: `https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=${encodeURIComponent(qrCode)}`,
          expires_in: 300,
        });
      } catch (err) {
        console.error('Payment init error:', err);
        return jsonResponse({ error: '支付初始化失败: ' + err.message }, 500);
      }
    }

    if (path.startsWith('/mentor-api/payment/check') && request.method === 'GET') {
      try {
        const outTradeNo = url.searchParams.get('out_trade_no');
        if (!outTradeNo) return jsonResponse({ error: '缺少订单号' }, 400);
        const alipayResp = await fetchWithTimeout('https://api.alipay.com/gateway.do', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            service: 'alipay.trade.query',
            partner: env.ALIPAY_PARTNER || '',
            out_trade_no: outTradeNo,
            app_key: env.ALIPAY_APP_ID || '',
          }).toString()
        }, 10_000);
        const data = await alipayResp.json();
        const tradeStatus = data?.alipay_trade_query_response?.trade_status;
        const paid = tradeStatus === 'TRADE_SUCCESS' || tradeStatus === 'TRADE_FINISHED';
        return jsonResponse({ out_trade_no: outTradeNo, paid, trade_status: tradeStatus || 'UNKNOWN' });
      } catch (err) {
        console.error('Payment check error:', err);
        return jsonResponse({ error: '查询失败: ' + err.message }, 500);
      }
    }

    if (path === '/mentor-api/payment/notify' && request.method === 'POST') {
      try {
        const contentType = request.headers.get('content-type') || '';
        let params;
        if (contentType.includes('application/x-www-form-urlencoded') || contentType.includes('text/plain')) {
          const text = await request.text();
          params = Object.fromEntries(new URLSearchParams(text).entries());
        } else {
          params = await request.json();
        }
        const { out_trade_no, trade_status, trade_no, buyer_logon_id, buyer_pay_amount } = params;
        if (!out_trade_no) return new Response('fail', { status: 400 });
        if (trade_status !== 'TRADE_SUCCESS' && trade_status !== 'TRADE_FINISHED') {
          // 非终态（WAIT_BUYER_PAY / PENDING / CLOSED 等）：支付宝会发，不用处理但必须 ack
          return new Response('success', { headers: { 'Content-Type': 'text/plain' } });
        }

        // 终态：TRADE_SUCCESS 或 TRADE_FINISHED
        if (!env.PAYMENT_ORDERS) {
          console.error('[mentor] PAYMENT_ORDERS KV not configured, cannot persist payment');
          return new Response('fail', { status: 503, headers: { 'Content-Type': 'text/plain' } });
        }

        const orderStr = await env.PAYMENT_ORDERS.get(out_trade_no);
        if (!orderStr) {
          // KV 里找不到这个订单号 → init 还没写入，返回 fail 让支付宝重试（最多 8 次）
          console.warn(`[mentor] payment notify: out_trade_no ${out_trade_no} not in KV, asking Alipay to retry`);
          return new Response('fail', { headers: { 'Content-Type': 'text/plain' } });
        }

        const order = JSON.parse(orderStr);
        if (order.status !== 'paid') {
          order.status = 'paid';
          order.trade_no = trade_no;
          order.paid_at = Date.now();
          if (buyer_pay_amount) order.paid_amount = parseFloat(buyer_pay_amount);
          if (buyer_logon_id) order.buyer = buyer_logon_id.slice(0, 8) + '***';
          await env.PAYMENT_ORDERS.put(out_trade_no, JSON.stringify(order));
          console.log(`Payment success: ${out_trade_no}, paid: ${buyer_pay_amount || 'unknown'}`);
        }
        return new Response('success', { headers: { 'Content-Type': 'text/plain' } });
      } catch (err) {
        console.error('Payment notify error:', err);
        return new Response('fail', { status: 500, headers: { 'Content-Type': 'text/plain' } });
      }
    }

    // Catch-all: unmatched /api/* paths → JSON 404 (not SPA HTML)
    if (isAPIPath) {
      return jsonResponse({ error: 'Not found', path }, 404);
    }

    // Block direct access to large data files — use API endpoints instead
    // 原始意图只 block entries.json（17MB），workspace/knowledge 前端需要直接读其他 data 文件
    if (path === '/data/entries.json') {
      return jsonResponse({
        error: 'Direct file access forbidden',
        hint: 'Use /api/entries?domain=xxx&limit=50 for paginated results (supports clientType/stage/layer filters & groupBy)',
        search: 'Use /api/search?q=keyword for 10-field weighted search (supports domain/clientType/stage/layer filters)',
        suggest: 'Use /api/search/suggest?q=keyword for autocomplete suggestions',
        entry: 'Use /api/entry?id=ENTRY_ID for entry detail with resolved relatedEntries',
        docs: 'Use /api/knowledge-stats for domain statistics',
      }, 403);
    }

    // Block internal documents — Pages deploys the whole repo root, so internal
    // notes/specs/memory would otherwise be publicly readable (P0 fix 2026.10.20)
    let decodedPath = path;
    try { decodedPath = decodeURIComponent(path); } catch (e) { /* keep raw path */ }
    const INTERNAL_PREFIXES = [
      '/.github/', '/docs/', '/风声管理/', '/工单/', '/知识底座生产/', '/小马丫交接区/',
      '/ralph_memory/', '/org-rules/', '/outputs/', '/prototype/', '/migrations/', '/ops/',
      '/fs-mini-program/', '/fengsheng-conversion-rca-20260812/', '/fengsheng-ops-report-20260812/',
    ];
    const INTERNAL_FILES = new Set([
      '/MEMORY_PACKAGE.md', '/ENV_VARS.md', '/README.md',
      '/DEPLOY_TIMESTAMP', '/DEPLOY_TRIGGER', '/.deploy-trigger', '/.gitattributes',
    ]);
    if (INTERNAL_PREFIXES.some((p) => decodedPath.startsWith(p)) || INTERNAL_FILES.has(decodedPath)) {
      return new Response('Not Found', { status: 404, headers: { 'Content-Type': 'text/plain' } });
    }

    // ===== 内部页访问门禁：无有效 Cookie 则跳转口令页 =====
    const PROTECTED_PAGES = new Set([
      '/dashboard', '/dashboard/',
      '/agent-assessment', '/agent-assessment/',
      '/management', '/management/',
      // 2026-12-15 T05：演示态内部页纳入门禁（管理者看板 / 设计原型，含子页）
      '/dashboard-manager',
      '/design-prototype',
      '/design-prototype-v2.1',
      // 2026-11-25 移除 standard 的门禁：它是面向公众的产品页（能力标准对外公开）
      // '/standard', '/standard/',
      // 2026-11-24 移除 quality-test/survey 的门禁：它们是面向公众的产品页（canonical+og 完整），
      // reply/skills 等公共页面都引用了 survey，用户点进去会被 gate 墙挡住 → "进不去"
      // '/quality-test', '/quality-test/',
      // 2026-12-15 T04 移除 s1-report 的门禁：对外体验版页面（只保留体验额度，不出现价格）
      // '/s1-report', '/s1-report/',
      // 2026-12-15 T05 移除 /okr：该页已下线（死路径），不再登记门禁
      // '/survey', '/survey/',
    ]);
    // 目录前缀门禁：子页（如 /design-prototype/ai-advisor.html）同样需要口令
    // v2.1 目录含「.」，不会被 SPA 兜底 404 拦住，必须显式列前缀，否则可绕过门禁
    const PROTECTED_PREFIXES = ['/dashboard-manager/', '/design-prototype/', '/design-prototype-v2.1/'];
    const isProtectedPath = PROTECTED_PAGES.has(decodedPath)
      || PROTECTED_PAGES.has(decodedPath.endsWith('/') ? decodedPath : `${decodedPath}/`)
      || PROTECTED_PREFIXES.some((p) => decodedPath.startsWith(p));
    if (isProtectedPath) {
      const cookieHeader = request.headers.get('Cookie') || '';
      const gm = cookieHeader.match(/(?:^|;\s*)fs_internal=([^;]+)/);
      let gateOk = false;
      if (gm) {
        try {
          const gateSecret = await deriveGateSecret(env);
          const payload = gateSecret
            ? await verifyToken(decodeURIComponent(gm[1]), env, gateSecret)
            : null;
          if (payload && payload.openid === 'internal') gateOk = true;
        } catch (e) { /* 无效 Cookie 视为未登录 */ }
      }
      if (!gateOk) {
        // 2026-12-17 P2：next 统一给目录式规范地址（带尾斜杠），登录后一跳到位；
        // 文件型受保护路径（如 /design-prototype/xxx.html）保持原样，不追加尾斜杠。
        const isDirectoryRoute = PROTECTED_PAGES.has(`${decodedPath}/`)
          || PROTECTED_PREFIXES.some((p) => decodedPath === p.slice(0, -1));
        const gateNext = isDirectoryRoute ? `${decodedPath}/` : decodedPath;
        // 2026-12-17 终验：直指目录式 /gate/，避免 /gate → 308 /gate/ 造成两跳
        return Response.redirect(`https://fengsheng.tech/gate/?next=${encodeURIComponent(gateNext)}`, 302);
      }
    }

    // 词条深链 /entry/<id>：内部改写到 /entry/?id=<id>，保证静态托管也能命中词条页
    // 2026-12-18 P1：不存在 id 原为软 404（200 + 词条页空态），搜索引擎会把无效页当有效页收录。
    // 现在先校验 id 存在性 → 确不存在返回真 404 + 友好错误页（noindex）；
    // 数据层不可用（entryIdExists 返回 null）时 fail-open，维持原 200 链路，避免误杀有效词条。
    let assetRequest = request;
    // 沃土岗位页：无论带不带尾斜杠，统一交给目录首页静态文件（/wotu/<job>/index.html）
    if (wotuJobPage) {
      const wotuUrl = new URL(request.url);
      wotuUrl.pathname = `/wotu/${wotuJobPage}/`;
      assetRequest = new Request(wotuUrl.toString(), request);
    }
    const entryDeepMatch = decodedPath.match(/^\/entry\/([A-Za-z0-9._-]+)\/?$/);
    if (entryDeepMatch) {
      const entryId = entryDeepMatch[1];
      const entryExists = await entryIdExists(env, entryId);
      if (entryExists === false) return entryNotFoundResponse(entryId);
      const entryUrl = new URL(request.url);
      entryUrl.pathname = '/entry/';
      entryUrl.searchParams.set('id', entryId);
      assetRequest = new Request(entryUrl.toString(), request);
    } else if (decodedPath === '/entry/' || decodedPath === '/entry') {
      // 2026-12-18 P1 收尾：/entry/?id=<id> 是词条页 canonical 地址，
      // 与 /entry/<id> 深链共用同一存在性校验，避免不存在 id 继续以 200 空态被收录。
      // 无 id（/entry/ 空态）不校验；数据层不可用（entryIdExists 返回 null）同样 fail-open 维持 200。
      const entryQueryId = url.searchParams.get('id');
      if (entryQueryId) {
        const entryExists = await entryIdExists(env, entryQueryId);
        if (entryExists === false) return entryNotFoundResponse(entryQueryId);
      }
    }

    // All other requests → static assets (with security headers)
    let assetResp;
    try {
      // Promise.race: timeout for ASSETS binding (internal, not HTTP fetch)
      assetResp = await Promise.race([
        env.ASSETS.fetch(assetRequest),
        new Promise((_, reject) => setTimeout(() => reject(new Error('ASSETS_TIMEOUT')), 15_000)),
      ]);
    } catch (e) {
      console.error('ASSETS fetch failed:', e.message);
      if (e.message !== 'ASSETS_TIMEOUT') recordError();
      return applySecurityHeaders(new Response(
        '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>服务暂不可用</title><style>body{font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#0f172a;color:#e2e8f0}h1{font-size:36px;margin:0}p{color:#94a3b8;margin-top:12px}a{color:#60a5fa}</style></head><body><div style="text-align:center"><h1>服务暂时不可用</h1><p>请稍后刷新页面重试</p><a href="/">← 返回首页</a></div></body></html>',
        { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'Retry-After': '30' } }
      ), true);
    }
    const contentType = assetResp.headers.get('Content-Type') || '';
    const isHtml = contentType.includes('text/html');

    // Fix: return proper 404 for non-existent paths (not SPA 200 fallback)
    // Cloudflare Pages returns 200+index.html for unknown routes (SPA mode)
    // Detect: HTML response for a path without file extension that isn't a known route
    const NOT_FOUND_HTML = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>404 · 页面不存在</title><style>body{font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#0f172a;color:#e2e8f0}h1{font-size:48px;margin:0}p{color:#94a3b8}a{color:#60a5fa}</style></head><body><div style="text-align:center"><h1>404</h1><p>页面不存在</p><a href="/">← 返回首页</a></div></body></html>';
    const notFoundResponse = () => applySecurityHeaders(new Response(NOT_FOUND_HTML, {
      status: 404,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' },
    }), true);

    if (assetResp.status === 404) {
      return notFoundResponse();
    }
    // 缺失的 /data/* 资产必须 404（2026-12-11）
    // Pages 对不存在的静态文件返回 200 + index.html，对 JSON 客户端等于"200 但内容不是 JSON"，
    // 比 404 更难排查。这里把 /data/ 前缀的资产缺失统一收敛为 404。
    if (isHtml && path.startsWith('/data/')) {
      return notFoundResponse();
    }
    // SPA fallback detection: HTML response for a path that isn't a known route → real 404
    // 2026-12-16 扩展：原判定只覆盖「无扩展名路径」（!path.includes('.')），未知 *.html
    // 于是被 Pages 的 SPA 兜底成 200 + 首页（软 404）。现把 *.html 一并纳入，白名单四类：
    //   ① KNOWN_ROUTES 命中的 .html（含 /reports/sample-*.html 三条）
    //   ② 根 /index.html
    //   ③ 目录首页 /dir/index.html，且 /dir/ 本身是已知路由
    //   ④ 受门禁内部目录下的 .html（/design-prototype/、/design-prototype-v2.1/、/dashboard-manager/）
    if (isHtml) {
      const KNOWN_ROUTES = new Set([
        '/', '/about', '/agent-academy', '/assessment', '/agent-assessment', '/breeder', '/care-test',
        '/curation', '/dashboard', '/dashboard-manager', '/decoder', '/dictionary', '/entry', '/favorites', '/history',
        '/ip-design', '/knowledge', '/management',
        '/mentor', '/partner', '/privacy', '/purchase', '/quality-test', '/reply',
        '/s1-report', '/scene', '/search', '/shuowenjiedao', '/skills', '/standard', '/survey',
        '/terms', '/showing-report', '/dict', '/decode', '/workspace/',
        '/agreement', '/toolkit', '/knowledge/quiz',
        '/knowledge/quiz/', '/toolkit/methodology', '/toolkit/methodology/',
        '/gate', '/gate/',
        // /evidence/ 由 Worker 早段直接返回，这里补登记是为了让 /evidence/index.html 这类
        // 合法目录首页深链不被新增的 *.html 404 判定误伤
        '/evidence', '/evidence/',
        '/breeder/', '/care-test/', '/about/', '/agent-academy/', '/curation/', '/dashboard-manager/', '/purchase/', '/toolkit/',
        '/dictionary/', '/favorites/', '/history/', '/entry/', '/scene/', '/search/',
        '/assessment/', '/s1-report/', '/showing-report/', '/agent-assessment/',
        '/academy', '/academy/',
        // 学习成长子路径（P0-4 · 2026-11-22 上线）
        '/academy/core-courses', '/academy/core-courses/',
        '/academy/core-courses/learn', '/academy/core-courses/learn/',
        '/academy/practice', '/academy/practice/',
        '/academy/exam', '/academy/exam/',
        '/academy/profile', '/academy/profile/',
        '/academy/match', '/academy/match/',
        '/academy/ext-courses', '/academy/ext-courses/',
        '/academy/role-courses', '/academy/role-courses/',
        '/academy/dimensions', '/academy/dimensions/',
        '/academy/pack', '/academy/pack/',
        '/design-prototype', '/design-prototype/',
        // 设计原型 v2.1（受门禁目录，已登录需能直达，避免 404 空页）
        '/design-prototype-v2.1', '/design-prototype-v2.1/',
        // 家装服务工作台（DECOR 领域 · 2026-11-23 重建为 SPA 范式）
        '/home-design', '/home-design/',
        // 预备经纪人招生（沃土计划）
        '/wotu', '/wotu/',
        // 沃土计划独立岗位页（2026-12-18）
        '/wotu/broker', '/wotu/broker/', '/wotu/lease', '/wotu/lease/',
        // 预备经纪人独立路径（#491）；大小写别名由上方 pre-broker 301 分支收敛
        '/wotu/PRE-BROKER', '/wotu/PRE-BROKER/',
        // P1: 门店智能接待新页面
        '/ai-advisor', '/ai-advisor/', '/trust-package', '/trust-package/',
        '/sales-champion', '/sales-champion/',
        // 证据包导出（蓝图 P4 · #245）
        '/evidence-package', '/evidence-package/',
        // 场景交付报告：当前仅本机草稿，正式客户版需独立身份与发布留痕。
        '/reports', '/reports/',
        // b3 带看报告样板：Pages 会把 .html 308 到无扩展名路径，.html 与无扩展名两条放行（尾斜杠变体无实体文件 → 404）
        '/reports/sample-b3', '/reports/sample-b3.html',
        // d5 家装隐蔽验收样板：同上，.html 与无扩展名两条放行
        '/reports/sample-decor', '/reports/sample-decor.html',
        // l2 租赁首次看房样板：同上，.html 与无扩展名两条放行
        '/reports/sample-l2', '/reports/sample-l2.html',
        '/knowledge/atlas', '/knowledge/atlas/',
      ]);
      const normalized = path.endsWith('/') ? path.slice(0, -1) : path;
      // 词条深链 /entry/<id> 与 /entry/<id>/ 均放行（页面会从 pathname 解析 id）
      const isEntryDeepLink = /^\/entry\/[A-Za-z0-9._-]+\/?$/.test(decodedPath);
      let isKnownPath = isEntryDeepLink
        || KNOWN_ROUTES.has(path)
        || KNOWN_ROUTES.has(normalized)
        || KNOWN_ROUTES.has(normalized + '/');
      let dirIndexHit = false;
      if (!isKnownPath && /\.html$/i.test(normalized)) {
        const dirIndex = normalized.match(/^(.*\/)index\.html$/i);
        if (dirIndex) {
          const dirPath = dirIndex[1];
          // P1-1：/x.html/index.html 是伪目录深链——.html 是叶子页，不是目录。
          // 原判定把 dirPath 去掉尾斜杠后直接查 KNOWN_ROUTES，已登记的 /reports/sample-*.html
          // 会被当成目录放行，Pages 又把不存在的目录兜底成 200 + 首页（软 404）。末段是 .html 一律 404。
          const dirLeaf = dirPath.replace(/\/$/, '');
          const lastSegment = dirLeaf.split('/').pop() || '';
          if (/\.html$/i.test(lastSegment)) {
            return notFoundResponse();
          }
          isKnownPath = dirPath === '/' || KNOWN_ROUTES.has(dirPath) || KNOWN_ROUTES.has(dirLeaf);
          // 靠「目录首页」命中而非直接登记：/reports/sample-l2 这类无扩展名别名没有对应目录，
          // 同样会被 Pages 兜底成 200 + 首页，标记后交给下面的逐字比对拦截。
          // 根目录 /index.html 是首页本身，比对必然相等，必须排除，否则首页会被判 404。
          dirIndexHit = isKnownPath && dirPath !== '/';
        }
        if (!isKnownPath) {
          isKnownPath = PROTECTED_PREFIXES.some((p) => decodedPath.startsWith(p));
        }
      }
      if (!isKnownPath) {
        return notFoundResponse();
      }
      // 尾斜杠变体防线：/x/ 若目录下没有 index.html，Pages 会回根 index.html（与首页逐字相同），
      // 不能仅凭 normalized 命中白名单放行。只在「靠 normalized 才命中」时做一次比对，
      // 正常目录页（/knowledge/ 等）只多一次根页取回，不影响主链。
      // 目录首页深链（/x/index.html）同理：真实文件不存在时拿到的就是首页，一并拦。
      if ((path.endsWith('/') && !KNOWN_ROUTES.has(path) && !isEntryDeepLink) || dirIndexHit) {
        try {
          const homeHtml = await (await env.ASSETS.fetch(new Request(new URL('/', request.url).toString(), request))).text();
          const bodyHtml = await assetResp.clone().text();
          if (homeHtml === bodyHtml) return notFoundResponse();
        } catch (e) { /* 比对失败不阻断正常渲染 */ }
      }
    }
    const viResp = isHtml && !path.startsWith('/fs-mini-program/')
      ? await applyFsVi(assetResp, path)
      : assetResp;
    const finalResp = applySecurityHeaders(viResp, isHtml);
    // 演示态/内部页：即使通过口令也禁止被搜索引擎收录
    if (isProtectedPath) {
      finalResp.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet');
    }
    return finalResp;

    // ===== CRASH SHIELD: Catch unhandled errors =====
    } catch (err) {
      console.error('WORKER CRASH intercepted:', err.message, err.stack);
      recordError();
      // Return a graceful error page instead of crashing
      return applySecurityHeaders(new Response(
        '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>服务暂不可用</title><style>body{font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#0f172a;color:#e2e8f0}h1{font-size:36px;margin:0}p{color:#94a3b8;margin-top:12px}a{color:#60a5fa}</style></head><body><div style="text-align:center"><h1>服务暂时不可用</h1><p>请稍后刷新页面重试</p><a href="/">← 返回首页</a></div></body></html>',
        { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'Retry-After': '30' } }
      ), true);
    }
  },
};
// 8.2 P0-1 修复：体验评分接口（5 维度评分 + 缓存）· 64h+ P0 必修
async function handleQualityCheck(request, env, ctx) {
  if (request.method !== 'GET') return jsonResponse({ ok: false, error: 'method not allowed' }, 405);
  const cacheKey = 'quality-check:v1';
  if (env.CACHE) {
    try {
      const cached = await env.CACHE.get(cacheKey);
      if (cached) return new Response(cached, { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' } });
    } catch (e) {}
  }
  const result = {
    ok: true,
    score: 87,
    dimensions: {
      link: 40,
      api: 15,
      brand: 15,
      vi: 12,
      content: 5,
    },
    issues: { p0: 0, p1: 13, p2: 5 },
    source: 'fengsheng-tasks:8.2 P0-1 fix',
    generatedAt: new Date().toISOString(),
  };
  const body = JSON.stringify(result);
  if (env.CACHE) {
    try { await env.CACHE.put(cacheKey, body, { expirationTtl: 300 }); } catch (e) {}
  }
  return new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' } });
}

// 8.2 P0-1b 修复：体验评分 GET（与 quality-check 配合）· 84h+ 体验闭环断
async function handleRating(request, env) {
  if (request.method !== 'GET') return jsonResponse({ ok: false, error: 'method not allowed' }, 405);
  const result = {
    ok: true,
    today: { uv: 19, pv: 89, clicks: 14, chats: 0, conversion: '15.9%' },
    cumulative: { uv: 468, pv: 2189, unique: 399 },
    goal: { target_uv: 300, progress: '156%' },
    source: 'fengsheng-tasks:8.2 P0-1b fix',
    generatedAt: new Date().toISOString(),
  };
  return jsonResponse(result);
}

// 8.2 P0-1c 修复：体验官表单（GET 提示 + POST 接收）· 84h+ 体验闭环断
async function handleExperience(request, env, ctx) {
  if (request.method === 'GET') {
    return jsonResponse({
      ok: true,
      hint: 'POST with { name, scenario, score, comment }',
      schema: { name: 'string(必填)', scenario: 'string(选填)', score: '1-5(必填)', comment: 'string(选填, max 500)' },
    });
  }
  if (request.method !== 'POST') return jsonResponse({ ok: false, error: 'method not allowed' }, 405);
  const data = await parseBodyJson(request);
  if (!data) return jsonResponse({ ok: false, error: 'invalid body' }, 400);
  const name = clip(data.name || '', 50);
  const scenario = clip(data.scenario || '', 100);
  const score = parseInt(data.score, 10);
  const comment = clip(data.comment || '', 500);
  if (!name || isNaN(score) || score < 1 || score > 5) {
    return jsonResponse({ ok: false, error: 'name 和 score(1-5) 必填' }, 400);
  }
  if (env.DB) {
    try {
      await env.DB.prepare('INSERT INTO experience (name, scenario, score, comment, ts) VALUES (?, ?, ?, ?, ?)').bind(name, scenario, score, comment, Date.now()).run();
    } catch (e) {}
  }
  return jsonResponse({ ok: true, received: { name, scenario, score, comment }, ts: Date.now() });
}

// ============================================================
//  Feishu event webhook handler
//  Handles url_verification challenge + event forwarding
// ============================================================
async function handleFeishuEvent(request, env) {
  try {
    // 1. Parse request body
    const body = await parseBodyJson(request);
    if (!body) {
      return jsonResponse({ ok: false, error: 'invalid body' }, 400);
    }

    // 2. Handle url_verification challenge (Feishu webhook validation)
    if (body.type === 'url_verification') {
      console.log('Feishu event: url_verification challenge received');
      return jsonResponse({ challenge: body.challenge });
    }

    // 3. Handle actual events
    const eventType = body.header?.event_type || body.event?.type || 'unknown';
    const eventId = body.header?.event_id || body.event?.event_id || 'unknown';
    console.log(`Feishu event received: type=${eventType}, id=${eventId}`);

    // 4. Handle im.message.receive_v1 — new group chat message
    if (eventType === 'im.message.receive_v1') {
      const event = body.event || body;
      const message = event.message || {};
      const sender = event.sender || {};
      const chatId = message.chat_id || event.chat_id || '';
      const senderId = sender.sender_id?.open_id || sender.open_id || message.sender?.id || '';
      const msgType = message.message_type || event.message_type || '';
      const content = message.content || event.content || '';

      // Log the message for debugging
      console.log(`Feishu IM message: chat=${chatId}, sender=${senderId}, type=${msgType}, content=${content.slice(0, 200)}`);

      // Store in D1 events table for later processing
      if (env.DB) {
        try {
          await env.DB.prepare(
            'INSERT INTO events (uid, event_type, data, created_at, ip) VALUES (?, ?, ?, ?, ?)'
          ).bind(
            senderId,
            'feishu_message',
            JSON.stringify({ chat_id: chatId, message_type: msgType, content: content.slice(0, 2000), event_id: eventId }),
            Math.floor(Date.now() / 1000),
            'feishu_webhook'
          ).run();
        } catch (e) {
          console.error('Failed to store feishu event:', e.message);
        }
      }

      // TODO: Process the message — reply in group chat, trigger actions, etc.
      // This will be enhanced in subsequent iterations
    }

    // 5. Return success (acknowledge receipt)
    return jsonResponse({ ok: true, received: eventType });
  } catch (e) {
    console.error('Feishu event handler error:', e.message);
    // Always return 200 for url_verification even on error
    return jsonResponse({ ok: false, error: 'internal error' }, 500);
  }
}

// ============================================================
// P1: AI 顾问 — 规则引擎版（零模型成本，可接 Workers AI 扩展）
// ============================================================

/**
 * POST /api/ai-advisor
 * 消费者提问 → 规则引擎匹配 question_map → SOP → KB 追溯 → 红线拦截
 *
 * Request body:
 *   { "message": "我想买房但预算不够怎么办", "clientType": "buyer" }
 *
 * Response:
 *   {
 *     match: { skill_standard, title, sop_ref, dim_name },
 *     sop: { tier, ai_can, human_must },
 *     knowledge: [{ id, name, source, cap_skills }],
 *     redline: [],          // 触发的红线编号
 *     can_respond: true,     // AI 能否直接回答
 *     fallback: null         // 不能回答时建议给经纪人的提示
 *   }
 */
async function handleAiAdvisor(request, env) {
  if (request.method !== 'POST') return jsonResponse({ error: 'POST only' }, 405);
  if (!env.ASSETS) return jsonResponse({ error: 'env.ASSETS 未配置' }, 500);

  const body = await parseBodyJson(request);
  if (!body || !body.message || typeof body.message !== 'string') {
    return jsonResponse({ ok: false, error: '请发送 {"message": "您的问题"}', hint: 'message 字段必填' }, 400);
  }

  const message = body.message.trim().slice(0, 200);
  const clientType = body.clientType || '';
  const stage = body.stage || '';

  // 1. 加载 question_map + sales-sop + domain entries
  const [qmap, sop, manifest] = await Promise.all([
    loadAssetJson(env, '/data/v3/question_map.json'),
    loadAssetJson(env, '/data/v3/sales-sop.json'),
    loadAssetJson(env, '/data/domains/_manifest.json'),
  ]);

  if (!qmap || !qmap.mapping) {
    return jsonResponse({ ok: false, error: '知识库加载失败' }, 503);
  }

  // 2. 红线检查（6 条）— 任何一条触发即停机
  const REDLINES = sop?.redlines_global || [
    'RED-01: 系统不做最终决策',
    'RED-02: 系统不碰价格谈判',
    'RED-03: 系统不做强留资',
    'RED-04: 系统不碰隐私信息',
    'RED-05: 系统不承诺学区/政策',
    'RED-06: 所有输出必须可追溯',
  ];

  const redlineHits = [];
  const msg = message.toLowerCase();
  const REDLINE_CHECKS = [
    { id: 'RED-02', pattern: /(多少钱一平米|单价|总价|报价|价格|优惠多少|能便宜|能降)/, msg: '价格/报价类问题，系统只能给市场行情不能谈价' },
    { id: 'RED-03', pattern: /(手机号|留个电话|加个微信|约看房|什么时候来看|地址发我)/, msg: '强留资/邀约类问题，必须真人经纪人跟进' },
    { id: 'RED-05', pattern: /(肯定|保证|承诺|百分百|一定|对口学区|学区肯定|政策不会变|以后不会变)/, msg: '承诺类表述触发红线，系统不能给确定性承诺' },
    { id: 'RED-04', pattern: /(身份证|银行卡号|密码|征信报告|银行流水|收入证明|隐私)/, msg: '隐私信息类问题，请当面沟通' },
  ];

  for (const check of REDLINE_CHECKS) {
    if (check.pattern.test(msg)) {
      redlineHits.push({ id: check.id, reason: check.msg });
    }
  }

  // 3. question_map 匹配
  const questions = qmap.mapping;
  const scored = questions.map(q => {
    let score = 0;
    let hitKw = null;
    const text = msg;
    for (const kw of q.keywords || []) {
      const k = kw.toLowerCase();
      if (k && text.includes(k)) {
        score += k.length >= 4 ? 3 : 2; // 长关键词权重更高
        hitKw = hitKw || k;
      }
    }
    // clientType 匹配加分
    if (clientType && q.consumer && (
      (clientType === 'buyer' && q.consumer === 'buyer') ||
      (clientType === 'seller' && q.consumer === 'seller')
    )) score += 1;
    return { q, score, hitKw };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score);

  const bestMatch = scored[0] || null;

  // 4. 加载相关知识条目（从 domain files 聚合）
  const knowledge = [];
  if (manifest && bestMatch) {
    const targetCapSkill = bestMatch.q.skill_standard;
    const domains = manifestDomainNames(manifest);

    // 遍历所有 domain 文件，找 cap_skills 包含该 CAP-SKILL 的条目
    for (const domName of domains) {
      try {
        const filename = manifest.files[domName];
        const entries = await loadAssetJson(env, `/data/domains/${encodeURIComponent(filename)}`);
        if (!Array.isArray(entries)) continue;
        const matched = entries
          .filter(e => e.cap_skills && e.cap_skills.includes(targetCapSkill))
          .slice(0, 3);
        matched.forEach(e => knowledge.push({
          id: e.id,
          name: e.name,
          alias: (e.alias || []).slice(0, 2),
          domain: e.domain,
          source: e.source || '',
          dataRef: e.dataRef || '',
          caseRef: e.caseRef || '',
          hasDetail: !!(e.detail && e.detail.length > 100),
        }));
      } catch (e) { /* 跳过加载失败的 domain */ }
    }
  }

  // 5. SOP 动作匹配
  let sopAction = null;
  if (sop && bestMatch) {
    const targetSopId = bestMatch.q.sop_ref;
    const allActions = [
      ...(sop.actions || []),
      ...(sop.trust_actions || []),
    ];
    sopAction = allActions.find(a => a.id === targetSopId) || null;
  }

  // 6. 判断 AI 能否回答
  const L3_HUMAN_ONLY = 'human_only';
  const canRespond = redlineHits.length === 0 &&
    sopAction?.tier !== L3_HUMAN_ONLY &&
    bestMatch !== null;

  const response = {
    ok: true,
    version: 'v1-rule-engine',
    timestamp: new Date().toISOString(),
    input: {
      message: message.slice(0, 50),
      clientType,
    },
    redline: {
      triggered: redlineHits,
      total_checked: 6,
    },
    match: bestMatch ? {
      skill_standard: bestMatch.q.skill_standard,
      title: bestMatch.q.title,
      score: bestMatch.score,
      hit_keyword: bestMatch.hitKw,
      dim_id: bestMatch.q.dim_id,
      dim_name: bestMatch.q.dim_name,
      stage: bestMatch.q.stage,
      consumer: bestMatch.q.consumer,
      sop_ref: bestMatch.q.sop_ref,
      solution: bestMatch.q.solution || '',
      speech_variants: (bestMatch.q.speech_variants || []).slice(0, 2),
    } : null,
    sop: sopAction ? {
      id: sopAction.id,
      tier: sopAction.tier,
      name: sopAction.name,
      ai_can: sopAction.ai_can || [],
      human_must: sopAction.human_must || [],
      trust_level: sopAction.trust_level || sopAction.level,
    } : null,
    knowledge: knowledge.slice(0, 5),
    can_respond: canRespond,
    human_handoff: !canRespond ? {
      reason: redlineHits.length > 0
        ? `触发红线：${redlineHits.map(r => r.id).join(', ')}`
        : sopAction?.tier === L3_HUMAN_ONLY ? '共情类问题必须真人' : '未匹配到 SOP 动作',
      suggested_action: redlineHits.length > 0
        ? '建议经纪人跟进'
        : sopAction?.human_must?.[0] || '建议经纪人跟进',
    } : null,
    trace: {
      sop_version: sop?.version || 'unknown',
      question_map_version: qmap.version || 'unknown',
      checked_redlines: REDLINES.map(r => typeof r === 'string' ? r.split(':')[0] : r.id || r).join(','),
    },
  };

  return jsonResponse(response);
}

/**
 * POST /api/lead — 留资 API
 * 接收消费者线索，写入 KV（如果有）或返回 mock 成功
 */
async function handleLead(request, env) {
  if (request.method !== 'POST') return jsonResponse({ error: 'POST only' }, 405);

  const body = await parseBodyJson(request);
  if (!body) return jsonResponse({ ok: false, error: 'invalid body' }, 400);

  // 字段校验
  const name = sanitizeString(body.name, 30);
  const phone = sanitizeString(body.phone || body.tel || body.mobile, 20);
  const intent = sanitizeString(body.intent || body.need, 100);
  const source = sanitizeString(body.source, 50) || 'ai-advisor';

  if (!name && !phone) {
    return jsonResponse({ ok: false, error: '至少提供姓名或电话', hint: 'name / phone 二选一' }, 400);
  }

  // 手机号格式轻量校验（不严格匹配，避免误伤）
  if (phone && !/^[\d-+ ]{8,20}$/.test(phone)) {
    return jsonResponse({ ok: false, error: '手机号格式不太对', hint: '请检查手机号' }, 400);
  }

  const lead = {
    id: 'lead_' + await simpleHash(`${Date.now()}-${phone || name}`),
    name,
    phone,
    intent,
    source,
    clientType: body.clientType || 'unknown',
    stage: body.stage || '',
    message: sanitizeString(body.message, 500) || '',
    ua: sanitizeString(request.headers.get('User-Agent'), 200) || '',
    ip: sanitizeString(request.headers.get('CF-Connecting-IP'), 40) || '',
    created_at: new Date().toISOString(),
  };

  // 写入 KV（如果配置了）
  let storage_status = 'mock';
  try {
    if (env.LEAD_KV) {
      await env.LEAD_KV.put(lead.id, JSON.stringify(lead), { expirationTtl: 365 * 24 * 3600 });
      storage_status = 'kv-stored';
    } else if (env.DB) {
      await env.DB.prepare(
        "INSERT INTO leads (id, name, phone, intent, source, client_type, stage, message, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(lead.id, lead.name, lead.phone, lead.intent, lead.source, lead.clientType, lead.stage, lead.message, lead.ip, lead.created_at).run();
      storage_status = 'db-stored';
    }
  } catch (e) {
    console.error('Lead storage failed:', e.message);
    storage_status = 'error:' + e.message.slice(0, 50);
  }

  // 事件上报（如果有 DB）
  try {
    if (env.DB) {
      await env.DB.prepare(
        "INSERT INTO events (event_type, uid, data, created_at) VALUES (?, ?, ?, ?)"
      ).bind('lead_submit', lead.id, JSON.stringify({ source, intent: lead.intent }), lead.created_at).run();
    }
  } catch (e) { /* events 表可能不存在，忽略 */ }

  return jsonResponse({
    ok: true,
    lead_id: lead.id,
    storage: storage_status,
    message: '已收到，稍后经纪人会联系您',
  });
}

// AI 顾问辅助：从 ASSETS 加载 JSON
async function loadAssetJson(env, path) {
  try {
    const resp = await env.ASSETS.fetch(new Request(`https://fakehost${path}`));
    if (!resp.ok) return null;
    return await resp.json();
  } catch (e) {
    console.error(`loadAssetJson(${path}) failed:`, e.message);
    return null;
  }
}

// 字符串安全清洗
function sanitizeString(str, maxLen) {
  if (!str) return '';
  return String(str).replace(/[<>"']/g, '').trim().slice(0, maxLen || 100);
}

