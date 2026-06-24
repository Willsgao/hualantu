/* ── 画蓝图 · 应用入口 ── */

/** ─── Settings Manager ─── */
const SettingsManager = {
  /** 打开设置弹窗并加载当前配置 */
  async open() {
    const modal = $('#settingsModal');
    modal.classList.add('show');
    try {
      const resp = await fetch('/api/config');
      const config = await resp.json();
      $('#cfgProvider').value = config.llm_provider || 'ollama';
      $('#cfgBaseUrl').value = config.llm_base_url || '';
      $('#cfgModel').value = config.llm_model || '';
      $('#cfgApiKey').value = config.llm_api_key || '';
      this.updateHints();
      $('#testResult').textContent = '';
      $('#testResult').className = 'settings-test-result';
    } catch (err) {
      console.error('Failed to load config:', err);
    }
  },

  close() {
    $('#settingsModal').classList.remove('show');
  },

  /** 更新 Base URL 提示 */
  updateHints() {
    const provider = $('#cfgProvider').value;
    const hint = $('#hintBaseUrl');
    const presets = {
      ollama: '默认: http://localhost:11434/v1',
      deepseek: '默认: https://api.deepseek.com/v1',
      openai: '默认: https://api.openai.com/v1',
    };
    hint.textContent = presets[provider] || '';

    // Auto-fill defaults if empty
    const defaults = {
      ollama: { url: 'http://localhost:11434/v1', model: 'qwen2.5:7b' },
      deepseek: { url: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
      openai: { url: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
    };
    const d = defaults[provider];
    if (d) {
      if (!$('#cfgBaseUrl').value) $('#cfgBaseUrl').value = d.url;
      if (!$('#cfgModel').value) $('#cfgModel').value = d.model;
    }
  },

  /** 测试 LLM 连接 */
  async testConnection() {
    const btn = $('#btnTestLLM');
    const result = $('#testResult');
    btn.disabled = true;
    btn.textContent = '⏳ 测试中...';
    result.className = 'settings-test-result loading';
    result.textContent = '正在连接 LLM...';

    // 先保存临时配置
    await this.saveConfig(false);

    try {
      const resp = await fetch('/api/config/test-llm');
      const data = await resp.json();
      if (data.success) {
        result.className = 'settings-test-result success';
        result.textContent = `✅ 连接成功！响应: "${data.reply}" · 延迟: ${data.latencyMs}ms`;
        UI.setState('done');
        toast('LLM 连接成功', 'success');
      } else {
        result.className = 'settings-test-result error';
        result.textContent = `❌ 连接失败: ${data.error}`;
        UI.setState('offline');
      }
    } catch (err) {
      result.className = 'settings-test-result error';
      result.textContent = `❌ 无法连接到服务器: ${err.message}`;
    } finally {
      btn.disabled = false;
      btn.textContent = '🔌 测试连接';
    }
  },

  /** 保存配置 */
  async saveConfig(showToast = true) {
    const data = {
      llm_provider: $('#cfgProvider').value,
      llm_base_url: $('#cfgBaseUrl').value.trim(),
      llm_model: $('#cfgModel').value.trim(),
      llm_api_key: $('#cfgApiKey').value.trim(),
    };
    try {
      await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (showToast) {
        toast('配置已保存', 'success');
        this.close();
        // 重新检查 LLM 状态
        setTimeout(checkLLMStatus, 500);
      }
    } catch (err) {
      if (showToast) toast('保存失败: ' + err.message, 'error');
    }
  },
};

const UI = {
  /** 设置 UI 状态 */
  setState(state) {
    const btn = $('#btnSubmit');
    const badge = $('#statusBadge');
    const dot = badge.querySelector('.status-dot');

    switch (state) {
      case 'streaming':
        btn.disabled = true;
        btn.querySelector('.btn-text').textContent = '生成中...';
        btn.querySelector('.btn-icon').textContent = '⏳';
        btn.querySelector('.btn-icon').classList.add('spin');
        dot.className = 'status-dot busy';
        badge.querySelector('span:last-child').textContent = '生成中';
        break;

      case 'done':
        btn.disabled = false;
        btn.querySelector('.btn-text').textContent = ChatUI.readyForBlueprint ? '继续 → 生成蓝图' : '分析需求';
        btn.querySelector('.btn-icon').textContent = '🚀';
        btn.querySelector('.btn-icon').classList.remove('spin');
        dot.className = 'status-dot online';
        badge.querySelector('span:last-child').textContent = '就绪';
        break;

      case 'offline':
        dot.className = 'status-dot offline';
        badge.querySelector('span:last-child').textContent = '离线';
        break;
    }
  },

  /** 收集约束条件 */
  collectConstraints() {
    const constraints = {};
    $$('.tag-group').forEach(group => {
      const key = group.dataset.constraint;
      const selected = $('.tag.selected', group);
      if (selected) constraints[key] = selected.dataset.value;
    });

    const notes = $('#extraNotes').value.trim();
    if (notes) constraints.notes = notes;

    return Object.keys(constraints).length > 0 ? constraints : null;
  },

  /** 填充快速模板 */
  fillTemplate(templateData) {
    $('#projectGoal').value = templateData.message;
    $('#charCount').textContent = templateData.message.length;

    // 填充约束条件
    if (templateData.constraints) {
      const adv = $('#advancedOptions');
      adv.open = true;

      for (const [key, value] of Object.entries(templateData.constraints)) {
        const group = $(`.tag-group[data-constraint="${key}"]`);
        if (group) {
          $$('.tag', group).forEach(t => t.classList.remove('selected'));
          const target = $(`.tag[data-value="${value}"]`, group);
          if (target) target.classList.add('selected');
        }
      }
    }
  },
};

// ─── 事件绑定 ──────

document.addEventListener('DOMContentLoaded', () => {
  // 初始化
  SessionManager.loadList();
  checkLLMStatus();
  loadTemplateLibrary();

  // 初始化 Mermaid
  if (typeof MermaidRenderer !== 'undefined') {
    MermaidRenderer.init();
  }

  // ─── 提交按钮 ───
  $('#btnSubmit').addEventListener('click', () => {
    const message = $('#projectGoal').value.trim();
    // Shift+点击 = 跳过诊断直接生成
    const skipDiagnosis = event.shiftKey;
    ChatUI.startDiagnosis(message, skipDiagnosis);
  });

  // ─── Ctrl+Enter 快捷键 ───
  $('#projectGoal').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      const message = $('#projectGoal').value.trim();
      const skipDiagnosis = e.shiftKey;
      ChatUI.startDiagnosis(message, skipDiagnosis);
    }
  });

  // ─── 字符计数 ───
  $('#projectGoal').addEventListener('input', () => {
    $('#charCount').textContent = $('#projectGoal').value.length;
  });

  // ─── 约束 Tag 选择 ───
  $$('.tag-group').forEach(group => {
    group.addEventListener('click', (e) => {
      const tag = e.target.closest('.tag');
      if (!tag) return;
      // 单选模式
      $$('.tag', group).forEach(t => t.classList.remove('selected'));
      tag.classList.add('selected');
    });
  });

  // ─── 快速模板 ───
  $$('.qt-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const templateId = chip.dataset.template;
      applyQuickTemplate(templateId);
    });
  });

  // ─── 导出按钮 ───
  $('#btnExport').addEventListener('click', () => {
    const content = ChatUI.outputRaw;
    if (!content) return;
    const blob = new Blob([content], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hualantu-plan-${new Date().toISOString().slice(0,10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
    toast('已导出 Markdown 文件');
  });

  // ─── 复制按钮 ───
  $('#btnCopy').addEventListener('click', () => {
    if (ChatUI.outputRaw) copyToClipboard(ChatUI.outputRaw);
  });

  // ─── 新建会话 ───
  $('#btnNew').addEventListener('click', () => {
    SessionManager.currentId = null;
    ChatUI.resetOutput();
    ChatUI.diagnosisPhase = false;
    ChatUI.readyForBlueprint = false;
    ChatUI.diagnosisSessionId = null;
    ChatUI.diagnosisQuestions = [];
    $('#projectGoal').value = '';
    $('#charCount').textContent = '0';
    $('#sessionTitle').textContent = '新蓝图';
    $('#btnExport').disabled = true;
    $('#btnCopy').disabled = true;
    SessionManager.renderList();
    $$('.tag.selected').forEach(t => t.classList.remove('selected'));
    $('#extraNotes').value = '';
    $('#advancedOptions').open = false;
  });

  // ─── 模板库弹窗 ───
  $('#btnTemplate').addEventListener('click', () => {
    $('#templateModal').classList.add('show');
  });
  $('#modalClose').addEventListener('click', () => {
    $('#templateModal').classList.remove('show');
  });
  $('#templateModal').addEventListener('click', (e) => {
    if (e.target === $('#templateModal')) {
      $('#templateModal').classList.remove('show');
    }
  });

  // ─── 设置弹窗 ───
  $('#btnSettings').addEventListener('click', () => SettingsManager.open());
  $('#settingsClose').addEventListener('click', () => SettingsManager.close());
  $('#settingsModal').addEventListener('click', (e) => {
    if (e.target === $('#settingsModal')) SettingsManager.close();
  });
  $('#cfgProvider').addEventListener('change', () => SettingsManager.updateHints());
  $('#btnTestLLM').addEventListener('click', () => SettingsManager.testConnection());
  $('#btnSaveSettings').addEventListener('click', () => SettingsManager.saveConfig());

  // ─── 主题切换（双击 Logo） ───
  $('.brand').addEventListener('dblclick', () => {
    const html = document.documentElement;
    const current = html.dataset.theme;
    const next = current === 'dark' ? 'light' : 'dark';
    html.dataset.theme = next;
    localStorage.setItem('hualantu-theme', next);
    // 更新 Mermaid 主题
    if (typeof MermaidRenderer !== 'undefined') {
      MermaidRenderer.onThemeChange(next);
    }
    toast(`切换到${next === 'dark' ? '深色' : '浅色'}主题`);
  });

  // ─── 恢复主题偏好 ───
  const savedTheme = localStorage.getItem('hualantu-theme');
  if (savedTheme) {
    document.documentElement.dataset.theme = savedTheme;
  }
});

// ─── 辅助函数 ──────

/** 检查 LLM 连接状态 */
async function checkLLMStatus() {
  try {
    const resp = await fetch('/api/config/test-llm');
    const data = await resp.json();
    if (data.success) {
      UI.setState('done');
      console.log(`LLM 连接成功 (${data.latencyMs}ms)`);
    } else {
      UI.setState('offline');
      console.warn('LLM 未连接:', data.error);
    }
  } catch {
    UI.setState('offline');
  }
}

/** 加载模板库 */
async function loadTemplateLibrary() {
  try {
    const resp = await fetch('/api/templates');
    const templates = await resp.json();
    renderTemplateGrid(templates);
  } catch (err) {
    console.error('Failed to load templates:', err);
  }
}

function renderTemplateGrid(templates) {
  const grid = $('#templateGrid');
  if (!templates || templates.length === 0) {
    grid.innerHTML = '<div class="template-loading">暂无模板</div>';
    return;
  }

  grid.innerHTML = templates.map(t => `
    <div class="template-card" onclick="UI.fillTemplate(${JSON.stringify(t).replace(/"/g, '&quot;')});$('#templateModal').classList.remove('show');">
      <div class="tc-icon">${t.icon || '📋'}</div>
      <div class="tc-title">${t.title}</div>
      <div class="tc-desc">${t.description}</div>
    </div>
  `).join('');
}

/** 应用快速模板 */
async function applyQuickTemplate(templateId) {
  try {
    const resp = await fetch('/api/templates');
    const templates = await resp.json();
    const template = templates.find(t => t.id === templateId);
    if (template) {
      UI.fillTemplate(template);
    }
  } catch (err) {
    console.error('Failed to apply template:', err);
  }
}
