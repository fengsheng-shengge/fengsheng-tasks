/* 沃土计划 · 独立岗位页渲染脚本
 * 页面通过 <body data-job="broker"> 固定岗位，数据全部读取 /data/v3/packs.json。
 */
(function () {
  'use strict';

  function fsTrackSafe(name, data) {
    try { if (typeof window.fsTrack === 'function') window.fsTrack(name, data || {}); } catch (e) {}
  }

  var currentJobId = (document.body.getAttribute('data-job') || '').trim();
  var packsData = null;

  fetch('/data/v3/packs.json')
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(function (data) {
      packsData = data;
      var job = data.jobs && data.jobs[currentJobId];
      if (!job) throw new Error('岗位数据不存在：' + currentJobId);
      renderAll(job);
      fsTrackSafe('scene_open', { scene: 'wotu_job_page', job: currentJobId });
    })
    .catch(function (err) {
      document.getElementById('hero').innerHTML =
        '<div class="err-box">⚠️ 岗位信息加载失败<br><small>' + err.message + '</small><br><br><a href="/wotu/" style="color:#16a34a;text-decoration:underline;">返回沃土计划 →</a></div>';
      ['pkg-section', 'benefits', 'mentor-box', 'faq'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.innerHTML = '';
      });
    });

  function renderAll(job) {
    renderHero(job);
    renderPackages(job);
    renderBenefits(packsData.common);
    renderMentor(packsData.common);
    renderFAQ(packsData.common);
  }

  function renderHero(job) {
    var hero = document.getElementById('hero');
    hero.innerHTML =
      '<div class="hero-badge">' + (job.icon || '💼') + ' ' + job.name + ' · 第 1 期试点招募中</div>' +
      '<h1>' + job.duration_days + ' 天入行 ' + job.name + '<br>风声聚匠星云实训营</h1>' +
      '<p class="hero-sub">' + job.tagline + '</p>' +
      '<div class="hero-meta">' +
        '<span>🎯 ' + job.duration_days + ' 天实训</span>' +
        '<span>💰 实训补贴 <strong>¥' + job.stipend_yuan + '</strong></span>' +
        (job.tuition_yuan === 0 ? '<span>🎓 学费全免</span>' : '<span>🎓 学费 ¥' + job.tuition_yuan + '</span>') +
      '</div>' +
      '<button class="hero-cta" id="hero-cta">🎯 我要报名</button>' +
      '<a href="/academy/" class="hero-cta-small">🎓 进入学习成长中心：课程 · 练习 · 考试 · 能力画像 →</a>' +
      '<a href="/wotu/" class="hero-cta-small">查看全部岗位 →</a>';
    document.getElementById('hero-cta').addEventListener('click', toggleSignup);
  }

  function renderPackages(job) {
    var section = document.getElementById('pkg-section');
    var pkgColors = ['pkg-cognitive', 'pkg-skill', 'pkg-practice'];

    var html =
      '<div class="pkg-inner">' +
      '<h2 class="section-title">' + job.duration_days + ' 天你会经历什么</h2>' +
      '<p class="section-sub">' + job.packages.length + ' 个阶段 · 每天真任务 · 不是坐着听课</p>';

    job.packages.forEach(function (pkg, idx) {
      var tasksHtml = '';
      if (Array.isArray(pkg.tasks)) {
        pkg.tasks.forEach(function (t) {
          if (typeof t === 'string') {
            tasksHtml += '<li>' + t + '</li>';
          } else if (t && typeof t === 'object') {
            var day = t.day ? '<strong>' + t.day + '</strong> · ' : '';
            var title = t.title || t.task || '';
            var desc = t.desc || t.detail || '';
            tasksHtml += '<li>' + day + title + (desc && title !== desc ? '<br><small style="color:#888;font-size:12px;">' + desc + '</small>' : '') + '</li>';
          }
        });
      }

      var evHtml = '';
      if (pkg.evidence_refs && pkg.evidence_refs.length) {
        evHtml = '<div class="pkg-evidence">📎 相关证据：' +
          pkg.evidence_refs.map(function (ref) {
            return '<a href="/evidence/?id=' + ref + '" target="_blank" rel="noopener">' + ref + '</a>';
          }).join(' · ') +
          '</div>';
      }

      html +=
        '<div class="pkg-card ' + (pkgColors[idx] || '') + '">' +
          '<div class="pkg-head">' +
            '<div class="pkg-name">' + pkg.name + '</div>' +
            '<div class="pkg-days">Day ' + pkg.day_start + '–' + pkg.day_end + '</div>' +
          '</div>' +
          (pkg.deliverable ? '<div class="pkg-deliverable">📦 ' + pkg.deliverable + '</div>' : '') +
          (tasksHtml ? '<ul class="pkg-task-list">' + tasksHtml + '</ul>' : '') +
          evHtml +
        '</div>';
    });

    html += '</div>';
    section.innerHTML = html;
  }

  function renderBenefits(common) {
    var certs = (common && common.certificate) || [];
    var emojis = ['📜', '💼', '🏅', '📊', '🎓', '✨', '🤝', '👥'];
    var countEl = document.getElementById('benefit-count');
    if (countEl) countEl.textContent = certs.length;

    var html = '<div class="benefits">';
    certs.forEach(function (cert, idx) {
      html +=
        '<div class="benefit">' +
          '<div class="benefit-emoji">' + (emojis[idx] || '🏆') + '</div>' +
          '<div class="benefit-title">' + cert + '</div>' +
        '</div>';
    });
    html += '</div>';
    document.getElementById('benefits').innerHTML = html;
  }

  function renderMentor(common) {
    var box = document.getElementById('mentor-box');
    var mentor = (common && common.mentor) || '';
    var criteria = (common && common.criteria) || [];

    var html = '<div class="mentor-box">';
    html += '<div class="mentor-icon">👨‍🏫</div>';
    if (mentor) html += '<div class="mentor-text">' + mentor + '</div>';
    if (criteria.length) {
      html += '<div style="margin-top:16px;display:flex;flex-direction:column;gap:8px;">';
      criteria.forEach(function (c) {
        html += '<div style="font-size:13px;color:#5c5c58;">✅ ' + c + '</div>';
      });
      html += '</div>';
    }
    html += '</div>';
    box.innerHTML = html;
  }

  function renderFAQ(common) {
    var faqs = (common && common.faq) || [];
    var faq = document.getElementById('faq');

    if (!faqs.length) {
      faq.innerHTML = '<p style="text-align:center;color:#999;font-size:14px;">暂无常见问题</p>';
      return;
    }

    var html = '<div class="faq">';
    faqs.forEach(function (item, idx) {
      var q = typeof item === 'string' ? item : (item.q || item.question || '');
      var a = typeof item === 'string' ? '' : (item.a || item.answer || '');
      html +=
        '<div class="faq-item">' +
          '<button class="faq-q" data-faq="' + idx + '">' + q + '</button>' +
          '<div class="faq-a">' + a + '</div>' +
        '</div>';
    });
    html += '</div>';
    faq.innerHTML = html;

    faq.querySelectorAll('.faq-q').forEach(function (btn) {
      btn.addEventListener('click', function () {
        btn.classList.toggle('open');
        btn.nextElementSibling.classList.toggle('show');
      });
    });
  }

  function toggleSignup() {
    var wrap = document.getElementById('signup-form-wrap');
    if (wrap.style.display === 'none') {
      wrap.style.display = 'block';
      if (!wrap.dataset.init) {
        wrap.innerHTML = buildSignupForm();
        bindSignupForm();
        wrap.dataset.init = '1';
      }
      wrap.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      wrap.style.display = 'none';
    }
  }

  document.getElementById('signup-toggle').addEventListener('click', toggleSignup);

  function buildSignupForm() {
    var job = packsData.jobs[currentJobId];
    return '<form id="signup-form" class="signup-form">' +
      '<label>姓名 *</label>' +
      '<input name="name" required placeholder="请输入真实姓名">' +
      '<label>手机号 *</label>' +
      '<input name="phone" required type="tel" pattern="^1[3-9]\\d{9}$" placeholder="11 位手机号">' +
      '<label>目标岗位 *</label>' +
      '<div class="signup-job">' + (job.icon || '💼') + ' ' + job.name + '</div>' +
      '<input type="hidden" name="job" value="' + currentJobId + '">' +
      '<label>所在城市 *</label>' +
      '<input name="city" required placeholder="如：北京、上海、深圳">' +
      '<label>毕业年份</label>' +
      '<input name="grad_year" placeholder="如：2026">' +
      '<button type="submit" class="signup-submit">🎯 提交报名</button>' +
      '<p style="text-align:center;font-size:12px;margin-top:10px;opacity:.6;">提交后我们会在 48 小时内联系你</p>' +
    '</form>';
  }

  function bindSignupForm() {
    var form = document.getElementById('signup-form');
    form.addEventListener('submit', async function (e) {
      e.preventDefault();

      var btn = form.querySelector('.signup-submit');
      btn.disabled = true;
      btn.textContent = '提交中…';

      var data = Object.fromEntries(new FormData(form));
      data.job = currentJobId;

      if (!/^1[3-9]\d{9}$/.test(data.phone)) {
        showSignupResult(false, '手机号格式不正确，请检查');
        btn.disabled = false;
        btn.textContent = '🎯 提交报名';
        return;
      }

      try {
        var resp = await fetch('/api/wotu/signup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data)
        });
        var result = await resp.json();
        if (result.ok) {
          fsTrackSafe('wotu_apply', {
            job: currentJobId,
            job_name: (packsData.jobs[currentJobId] || {}).name || '',
            name_len: (data.name || '').length,
            has_phone: !!data.phone,
            city: data.city || '',
            grad_year: data.grad_year || '',
            signup_id: result.signupId || '',
            source: 'job_page_api'
          });
          showSignupResult(true, result.signupId);
        } else {
          showSignupResult(false, result.error || '提交失败，请稍后重试');
          btn.disabled = false;
          btn.textContent = '🎯 提交报名';
        }
      } catch (err) {
        showSignupResult(false, '网络错误，请稍后重试');
        btn.disabled = false;
        btn.textContent = '🎯 提交报名';
      }
    });
  }

  function showSignupResult(success, msg) {
    var wrap = document.getElementById('signup-form-wrap');
    if (success) {
      wrap.innerHTML =
        '<div class="signup-result">' +
          '<div class="success-icon">🎉</div>' +
          '<h3>报名成功！</h3>' +
          '<p>我们已收到你的报名，会在 48 小时内联系你</p>' +
          '<div>报名编号</div>' +
          '<div class="signup-id">' + msg + '</div>' +
          '<button class="final-cta-btn" style="margin-top:20px;" id="signup-done">关闭</button>' +
        '</div>';
      document.getElementById('signup-done').addEventListener('click', toggleSignup);
    } else {
      wrap.innerHTML =
        '<div class="signup-result">' +
          '<div class="success-icon" style="font-size:40px;">😅</div>' +
          '<h3 style="font-size:18px;">提交遇到问题</h3>' +
          '<p style="color:#fbbf24;">' + msg + '</p>' +
          '<button class="final-cta-btn" style="margin-top:20px;background:#fff;color:#064e3b;" id="signup-retry">重试</button>' +
        '</div>';
      document.getElementById('signup-retry').addEventListener('click', function () {
        wrap.innerHTML = buildSignupForm();
        bindSignupForm();
      });
    }
  }
})();
