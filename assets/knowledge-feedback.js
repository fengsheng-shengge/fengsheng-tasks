(function () {
  'use strict';

  const labels = {
    error: '内容错误或表述不准确',
    outdated: '政策、数据或流程可能过期',
    missing: '找不到所需内容 / 建议补充',
    case_unverified: '案例或案号待核验',
    other: '其他问题'
  };

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function mount(options) {
    const config = options || {};
    const trigger = document.querySelector(config.trigger || '#knowledgeFeedbackBtn');
    if (!trigger || trigger.dataset.kfBound === '1') return null;
    trigger.dataset.kfBound = '1';
    const dialog = document.createElement('dialog');
    dialog.className = 'kf-dialog';
    dialog.setAttribute('aria-labelledby', 'kfTitle');
    document.body.appendChild(dialog);
    let lastFocus = null;

    function entryId() {
      return config.entryId || new URLSearchParams(location.search).get('id') || '';
    }

    function render() {
      const id = entryId();
      const isGap = !id;
      dialog.innerHTML = `<div class="kf-head"><div><h2 id="kfTitle">${isGap ? '提交内容缺口' : '反馈词条问题'}</h2><p>${id ? '词条 ' + esc(id) + ' · ' : ''}反馈只进入审核队列，不会直接修改正式内容。</p></div><button type="button" class="kf-close" aria-label="关闭反馈">×</button></div>
        <form class="kf-form" novalidate>
          <div class="kf-field"><label for="kfIssue">问题类型</label><select id="kfIssue" name="issue_type">${Object.entries(labels).map(([value, label]) => `<option value="${value}"${isGap && value === 'missing' ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select></div>
          <div class="kf-field"><label for="kfContent">具体问题或建议</label><textarea id="kfContent" name="content" minlength="5" maxlength="2000" required placeholder="请说明看到的问题、适用地区/场景，或希望补充的内容；不要填写客户姓名、电话等隐私信息。"></textarea><small>5–2000 个字符。请勿提交客户敏感信息或未授权的内部资料。</small></div>
          <div class="kf-field"><label for="kfContact">联系方式（选填）</label><input id="kfContact" name="contact" maxlength="200" autocomplete="off" placeholder="便于审核人追问；不要填写客户信息"></div>
          <div class="kf-privacy">提交内容将连同当前页面、词条 ID 和场景码保存，仅供内容审核与必要联系。请勿提交房源产权材料、身份证号、客户电话或其他敏感个人信息。</div>
          <div class="kf-error" role="alert" hidden></div><div class="kf-success" role="status" hidden></div>
          <div class="kf-actions"><button type="button" class="kf-secondary">取消</button><button type="submit" class="kf-submit">提交审核</button></div>
        </form>`;
    }

    function open() {
      render();
      lastFocus = document.activeElement;
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
      setTimeout(() => { const field = dialog.querySelector('#kfContent'); if (field) field.focus(); }, 30);
    }

    function close() {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    }

    async function submit(event) {
      event.preventDefault();
      const form = event.currentTarget;
      const contentField = form.querySelector('#kfContent');
      const issueField = form.querySelector('#kfIssue');
      const contactField = form.querySelector('#kfContact');
      const content = contentField.value.trim();
      const error = dialog.querySelector('.kf-error');
      const success = dialog.querySelector('.kf-success');
      error.hidden = true;
      success.hidden = true;
      if (content.length < 5) {
        error.textContent = '请至少填写 5 个字符，说明具体问题或需求。';
        error.hidden = false;
        return;
      }
      const button = form.querySelector('.kf-submit');
      button.disabled = true;
      button.textContent = '提交中…';
      try {
        const params = new URLSearchParams(location.search);
        const payload = {
          product: 'knowledge',
          type: entryId() ? 'knowledge_entry_feedback' : 'knowledge_gap',
          entry_id: entryId(),
          issue_type: issueField.value,
          content,
          contact: contactField.value.trim(),
          page_url: location.pathname + location.search,
          scene_code: config.sceneCode || params.get('scene') || params.get('stage') || params.get('businessLine') || ''
        };
        const response = await fetch('/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.ok === false) throw new Error(data.error || '提交失败');
        form.querySelectorAll('input,textarea,select,button').forEach((field) => { field.disabled = true; });
        success.textContent = data.message || '反馈已进入审核队列，不会直接修改正式词条。';
        success.hidden = false;
        dialog.querySelector('.kf-actions').innerHTML = '<button type="button" class="kf-submit kf-done">完成</button>';
        dialog.querySelector('.kf-done').addEventListener('click', close);
      } catch (err) {
        error.textContent = err.message === 'Failed to fetch' ? '网络异常，反馈未提交；请稍后重试。' : (err.message || '提交失败，请稍后重试。');
        error.hidden = false;
        button.disabled = false;
        button.textContent = '提交审核';
      }
    }

    trigger.addEventListener('click', open);
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) {
        const rect = dialog.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
      }
    });
    dialog.addEventListener('close', () => { if (lastFocus && lastFocus.focus) lastFocus.focus(); });
    dialog.addEventListener('submit', submit);
    dialog.addEventListener('click', (event) => {
      if (event.target.classList.contains('kf-close') || event.target.classList.contains('kf-secondary')) close();
    });
    return { open, close };
  }

  window.KnowledgeFeedback = { mount, labels };
})();
