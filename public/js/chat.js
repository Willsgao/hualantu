/* ── 画蓝图 · 两轮需求对齐 + 蓝图生成 ── */

const ChatUI = {
  abortController: null,
  isStreaming: false,
  outputRaw: '',

  // Round 1: 产品诊断
  productQuestions: [],
  // Round 2: 技术偏好
  techPreferences: [],
  // Session
  diagnosisSessionId: null,
  readyForBlueprint: false,
  // Round 4: 优化面板
  isOptimizing: false,
  optimizeOutputRaw: '',

  /** Step 1: 提交需求 → 产品诊断 */
  async startDiagnosis(message, skip = false) {
    if (!message || message.trim().length === 0) { toast('请描述需求', 'error'); return; }
    if (this.isStreaming) return;
    this.resetState();
    this.isStreaming = true;
    this.abortController = new AbortController();
    UI.setState('streaming');

    const constraints = UI.collectConstraints();
    if (!SessionManager.currentId) await SessionManager.create(message.slice(0, 40));
    this.diagnosisSessionId = SessionManager.currentId;

    try {
      const resp = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: SessionManager.currentId, message, constraints, skipDiagnosis: skip }),
        signal: this.abortController.signal,
      });
      if (!resp.ok) { const e = await resp.json(); throw new Error(e.error || '请求失败'); }
      await this._readSSE(resp);
    } catch (err) {
      if (err.name !== 'AbortError') { console.error(err); this.showError(err.message || '诊断失败'); }
      UI.setState('done');
    } finally { this.isStreaming = false; this.abortController = null; }
  },

  /** Step 2a: 提交产品问题回答 */
  async submitProductAnswers(answers) {
    if (this.isStreaming) return;
    this.isStreaming = true;
    this.outputRaw = '';
    this.productQuestions = []; // 清空，进入下一阶段
    UI.setState('streaming');
    try {
      const resp = await fetch(`/api/chat/${this.diagnosisSessionId}/confirm`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers }),
      });
      if (!resp.ok) { const e = await resp.json(); throw new Error(e.error || '请求失败'); }
      await this._readSSE(resp);
    } catch (err) { console.error(err); this.showError(err.message || '确认失败'); UI.setState('done'); }
    finally { this.isStreaming = false; this.abortController = null; }
  },

  /** Step 2b: 提交技术偏好选择 */
  async submitTechSelections(selections) {
    if (this.isStreaming) return;
    this.isStreaming = true;
    this.outputRaw = '';
    this.readyForBlueprint = false;
    this.productQuestions = []; // 确保已清空
    UI.setState('streaming');
    try {
      const resp = await fetch(`/api/chat/${this.diagnosisSessionId}/generate`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ techPreferences: this._mapSelectionsToPrefs(selections) }),
      });
      if (!resp.ok) { const e = await resp.json(); throw new Error(e.error || '请求失败'); }
      await this._readSSE(resp);
    } catch (err) {
      if (err.name !== 'AbortError') { console.error(err); this.showError(err.message || '生成失败'); }
    } finally { this.finish(); }
  },

  /** Step 3: 跳过技术偏好，直接生成 */
  async skipToGenerate() {
    if (this.isStreaming) return;
    this.isStreaming = true;
    this.outputRaw = '';
    this.readyForBlueprint = false;
    this.productQuestions = []; // 清空诊断数据
    UI.setState('streaming');
    SessionManager.currentId = this.diagnosisSessionId;
    try {
      const resp = await fetch(`/api/chat/${this.diagnosisSessionId}/generate`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ techPreferences: this.techPreferences }),
      });
      if (!resp.ok) { const e = await resp.json(); throw new Error(e.error || '请求失败'); }
      await this._readSSE(resp);
    } catch (err) {
      if (err.name !== 'AbortError') { console.error(err); this.showError(err.message || '生成失败'); }
    } finally { this.finish(); }
  },

  // ─── SSE ─────────────────────────────────────────────

  async _readSSE(resp) {
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      if (value) buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split('\n');
      const lastLine = lines.pop() || '';
      for (const line of lines) {
        const t = line.trim();
        if (!t.startsWith('data: ')) continue;
        try { this._handle(JSON.parse(t.slice(6))); } catch {}
      }
      // 当 done=true 时，lastLine 也是完整的行，需要处理
      if (done && lastLine) {
        const t = lastLine.trim();
        if (t.startsWith('data: ')) {
          try { this._handle(JSON.parse(t.slice(6))); } catch {}
        }
      }
      buffer = done ? '' : lastLine;
      if (done) break;
    }
    if (buffer.trim().startsWith('data: ')) {
      try { this._handle(JSON.parse(buffer.trim().slice(6))); } catch {}
    }
  },

  _handle(data) {
    switch (data.type) {
      case 'status':
        this.showStatus(data.content || `${data.stage || ''}...`);
        break;
      case 'token':
        this._updateTokenDisplay(data);
        break;
      case 'content':
        // Delta 模式：追加增量
        if (data.append) {
          this._onContentDelta(data.content);
        } else {
          this.outputRaw = data.content;
          this._doRender();
        }
        break;
      case 'product_questions':
        console.log('[CHAT] product_questions received:', data.questions?.length, 'qs, sessionId:', data.sessionId);
        console.log('[CHAT] questions dump:', JSON.stringify(data.questions?.map(q => ({ domain: q.domain, question: q.question?.slice(0,30), opts: q.options?.length }))));
        this.productQuestions = data.questions || [];
        this.diagnosisSessionId = data.sessionId;
        try {
          this._renderProductQuestions(data.questions, data.understanding);
        } catch (e) {
          console.error('[CHAT] _renderProductQuestions error:', e);
        }
        break;
      case 'tech_preferences':
        this.techPreferences = data.techPreferences || [];
        this.diagnosisSessionId = data.sessionId;
        this._renderTechPreferences(data.techPreferences, data.note);
        break;
      case 'done':
        if (data.optimized) {
          // 优化完成 → 附加优化面板
          this.isOptimizing = false;
          this.showStatus('优化分析完成 ✅');
          this._renderOptimizePanel();
          SessionManager.loadList();
          UI.setState('done');
          return;
        }
        if (data.readyForBlueprint && !this.readyForBlueprint) {
          this.readyForBlueprint = true;
          if (this.techPreferences.length > 0) {
            UI.setState('done');
          } else if (data.productClear) {
            this._autoRequestTechPrefs();
            return; // 新请求已发起，不恢复就绪态
          } else {
            this._showGenerateButton();
          }
        } else if (data.productClear && !this.readyForBlueprint) {
          // 产品诊断直接清晰 → 自动触发技术偏好推荐
          this._autoRequestTechPrefs();
          return;
        } else if (!this.readyForBlueprint && !this.productQuestions.length) {
          this.showStatus('蓝图生成完成 ✅');
          this._renderOptimizePanel();
          this._renderFeedbackButtons();
          SessionManager.loadList();
        }
        UI.setState('done');
        break;
      case 'error':
        this.showError(data.content);
        break;
    }
  },

  // ─── Round 1: 产品问题卡片 ───────────────────────────

  _renderProductQuestions(questions, understanding) {
    console.log('[CHAT] _renderProductQuestions called with', questions?.length, 'questions');
    this.productQuestions = questions;
    const c = $('#outputContent');
    $('#outputEmpty').style.display = 'none';
    c.style.display = 'block';

    const qHtml = questions.map((q, i) => {
      const optsHtml = (q.options || []).map((opt) => {
        const isRec = q.recommended && q.recommended === opt.value;
        const checked = isRec ? ' checked' : '';
        const recCls = isRec ? ' recommended' : '';
        return `
          <label class="pq-option${recCls}">
            <input type="checkbox" name="pq_${i}" value="${this._escAttr(opt.value)}"
                   data-type="preset" data-label="${this._escAttr(opt.label)}"${checked}
                   onchange="ChatUI._onPQOptionChange(${i})">
            <span class="pq-opt-label">${this._esc(opt.value)}. ${this._esc(opt.label)}${isRec ? ' <span class="pq-rec-badge">👍 推荐</span>' : ''}</span>
          </label>
        `;
      }).join('');

      return `
        <div class="pq-item" data-qi="${i}">
          <div class="pq-label">${this._esc(q.domain || `问题 ${i + 1}`)}</div>
          <div class="pq-text">${this._esc(q.question)}</div>
          <div class="pq-toggle">
            <button class="pq-toggle-btn active" data-mode="preset" onclick="ChatUI._switchPQMode(${i}, 'preset')">☑️ 多选</button>
            <button class="pq-toggle-btn" data-mode="custom" onclick="ChatUI._switchPQMode(${i}, 'custom')">✏️ 自定义</button>
          </div>
          <div class="pq-options" id="pq_opts_${i}">${optsHtml}</div>
          <div class="pq-custom" id="pq_custom_${i}" style="display:none">
            <textarea class="pq-input" data-qi="${i}" rows="2" placeholder="自由描述你的回答..."></textarea>
          </div>
        </div>
      `;
    }).join('');

    c.innerHTML = Renderer.render(this.outputRaw) + `
      <div class="product-question-panel">
        <div class="pq-header">
          <h3>🤔 请确认以下产品问题（可多选）</h3>
          ${understanding ? `<p class="pq-understanding">💡 ${this._esc(understanding)}</p>` : ''}
          <p class="pq-hint">推荐项已勾选。每个问题可多选，也可切换「自定义」自由回答。</p>
        </div>
        <div class="pq-list">${qHtml}</div>
        <div class="pq-actions">
          <button class="dc-btn primary large" onclick="ChatUI._onProductAnswers()">✅ 确认选择，查看技术推荐</button>
          <button class="dc-btn secondary" onclick="ChatUI.skipToGenerate()">⚡ 跳过，直接生成蓝图</button>
        </div>
      </div>
    `;
    // 延迟渲染 Mermaid 图表
    setTimeout(() => MermaidRenderer.renderAll(c), 150);
    $('#outputPanel').scrollTop = $('#outputPanel').scrollHeight;
    UI.setState('done');
    $('#btnSubmit').disabled = true;
    // 异步检查相似历史蓝图
    const desc = this._getProjectDescription();
    if (desc) this._checkSimilarBlueprints(desc);
  },

  /** 获取当前项目描述（从 textarea 获取） */
  _getProjectDescription() {
    const el = $('#projectGoal');
    return el ? el.value.trim() : '';
  },

  /** 检查是否有相似的历史蓝图 */
  async _checkSimilarBlueprints(description) {
    try {
      const resp = await fetch('/api/chat/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description }),
      });
      if (!resp.ok) return;
      const data = await resp.json();
      if (data.matches && data.matches.length > 0) {
        this._renderReuseCard(data.matches);
      }
    } catch (e) {
      // 静默失败，不影响主流程
    }
  },

  /** 渲染相似蓝图复用卡片 */
  _renderReuseCard(matches) {
    const c = $('#outputContent');
    // 避免重复添加
    if (c.querySelector('.reuse-card')) return;

    const itemsHtml = matches.map((m, i) => {
      const techBadges = (m.techStack || []).slice(0, 5).map((t) =>
        `<span class="reuse-badge">${this._esc(t.choice || t.layer || '')}</span>`
      ).join('');

      const scoreClass = m.score >= 60 ? 'high' : m.score >= 30 ? 'mid' : 'low';
      const summaryText = (m.summary || '').slice(0, 200).replace(/[#*`\n]/g, ' ');

      return `
        <div class="reuse-item" onclick="ChatUI._reuseBlueprint('${m.sessionId}')" title="点击复用此蓝图">
          <div class="reuse-item-head">
            <span class="reuse-item-title">📋 ${this._esc(m.title)}</span>
            <span class="reuse-score ${scoreClass}">匹配 ${m.score}%</span>
          </div>
          <div class="reuse-item-tech">${techBadges || '<span class="reuse-no-tech">无技术栈信息</span>'}</div>
          <div class="reuse-item-summary">${this._esc(summaryText)}${(m.summary || '').length > 200 ? '...' : ''}</div>
          <div class="reuse-item-meta">创建于 ${(m.createdAt || '').slice(0, 10)}</div>
        </div>`;
    }).join('');

    const card = document.createElement('div');
    card.className = 'reuse-card';
    card.innerHTML = `
      <div class="reuse-header">
        <div class="reuse-icon">💾</div>
        <div>
          <h3>发现 ${matches.length} 个相似的历史蓝图</h3>
          <p class="reuse-hint">可直接复用并在此基础上优化，无需从头开始</p>
        </div>
      </div>
      <div class="reuse-list">${itemsHtml}</div>
      <button class="dc-btn secondary" onclick="this.closest('.reuse-card').remove()" style="margin-top:8px">
        ✕ 忽略，继续当前诊断
      </button>
    `;

    // 插入到输出内容最顶部
    c.insertBefore(card, c.firstChild);
    $('#outputPanel').scrollTop = 0;
  },

  /** 复用已有蓝图 */
  async _reuseBlueprint(sessionId) {
    if (this.isStreaming) return;
    try {
      const resp = await fetch(`/api/sessions/${sessionId}`);
      if (!resp.ok) {
        toast('加载蓝图失败', 'error');
        return;
      }
      const session = await resp.json();
      const blueprintMsg = session.messages?.find((m) => m.type === 'blueprint');
      if (!blueprintMsg) {
        toast('该会话没有蓝图数据', 'error');
        return;
      }

      // 设置当前会话关联
      this.diagnosisSessionId = sessionId;
      SessionManager.currentId = sessionId;
      this.outputRaw = blueprintMsg.content;
      this.showOutput(blueprintMsg.content);
      this.readyForBlueprint = true;

      // 直接显示优化面板
      this._renderOptimizePanel();
      this.showStatus('已加载历史蓝图 ✅');
      UI.setState('done');
      $('#sessionTitle').textContent = session.title || '新蓝图';
      SessionManager.loadList();
    } catch (err) {
      console.error('Reuse blueprint failed:', err);
      toast('复用失败: ' + err.message, 'error');
    }
  },

  _switchPQMode(qIdx, mode) {
    const item = document.querySelector(`.pq-item[data-qi="${qIdx}"]`);
    if (!item) return;
    const optsEl = item.querySelector(`#pq_opts_${qIdx}`);
    const customEl = item.querySelector(`#pq_custom_${qIdx}`);
    const presetBtn = item.querySelector('[data-mode="preset"]');
    const customBtn = item.querySelector('[data-mode="custom"]');
    if (mode === 'preset') {
      optsEl.style.display = 'flex';
      customEl.style.display = 'none';
      presetBtn.classList.add('active');
      customBtn.classList.remove('active');
    } else {
      optsEl.style.display = 'none';
      customEl.style.display = 'block';
      presetBtn.classList.remove('active');
      customBtn.classList.add('active');
    }
  },

  _onPQOptionChange(qIdx) {
    this._switchPQMode(qIdx, 'preset');
  },

  _onProductAnswers() {
    const answers = [];
    this.productQuestions.forEach((q, i) => {
      const item = document.querySelector(`.pq-item[data-qi="${i}"]`);
      const presetBtn = item.querySelector('[data-mode="preset"]');
      const isPresetMode = presetBtn.classList.contains('active');
      if (isPresetMode) {
        // 多选收集
        const checked = item.querySelectorAll(`input[name="pq_${i}"]:checked`);
        if (checked.length > 0) {
          const values = Array.from(checked).map(cb => cb.value);
          const labels = Array.from(checked).map(cb => cb.dataset.label);
          answers.push({
            question: q.question,
            selectedOptions: values,
            selectedLabels: labels,
            selectedLabel: labels.join('、'),
          });
        } else {
          // 未选任何，取推荐值
          const rec = q.recommended || 'D';
          const recOpt = q.options.find(o => o.value === rec);
          answers.push({
            question: q.question,
            selectedOptions: [rec],
            selectedLabels: [recOpt?.label || '我不确定'],
            selectedLabel: recOpt?.label || '我不确定',
          });
        }
      } else {
        const textarea = item.querySelector('.pq-input');
        const customText = textarea ? textarea.value.trim() : '';
        answers.push({
          question: q.question,
          selectedOptions: ['CUSTOM'],
          selectedLabels: [customText || '用户自定义'],
          selectedLabel: customText || '用户自定义',
          customAnswer: customText,
        });
      }
    });
    this.submitProductAnswers(answers);
  },

  _autoRequestTechPrefs() {
    // 异步检查相似蓝图（不阻塞后续流程）
    const desc = this._getProjectDescription();
    if (desc) this._checkSimilarBlueprints(desc);

    const answers = [{
      question: '产品需求',
      selectedOption: 'D',
      selectedLabel: '已确认，请直接推荐技术方案',
    }];
    this.submitProductAnswers(answers);
  },

  // ─── Round 2: 技术偏好卡片 ───────────────────────────

  _renderTechPreferences(prefs, note) {
    this.techPreferences = prefs;
    const c = $('#outputContent');

    const cardsHtml = prefs.map((dp) => {
      const optionsHtml = (dp.options || []).map((opt) => `
        <label class="dc-option${opt.recommended ? ' recommended' : ''}">
          <input type="radio" name="tp_${dp.id}" value="${this._escAttr(opt.label)}"
                 ${opt.recommended ? ' checked' : ''}
                 onchange="ChatUI._onPrefChange('${dp.id}')">
          <span class="dc-opt-label">
            ${this._esc(opt.label)}
            ${opt.recommended ? '<span class="dc-badge">👍 推荐</span>' : ''}
          </span>
          <span class="dc-opt-reason">${this._esc(opt.reason)}</span>
        </label>
      `).join('');

      const imp = dp.importance === 'critical' ? '<span class="dc-imp critical">核心</span>'
        : dp.importance === 'high' ? '<span class="dc-imp high">重要</span>'
        : '<span class="dc-imp medium">参考</span>';

      return `
        <div class="dc-card">
          <div class="dc-card-head">
            <span class="dc-card-cat">${this._esc(dp.category)}</span>${imp}
          </div>
          <div class="dc-card-q">${this._esc(dp.description || dp.question || '')}</div>
          ${dp.note ? `<div class="dc-card-note">💬 ${this._esc(dp.note)}</div>` : ''}
          <div class="dc-card-options">${optionsHtml}</div>
        </div>
      `;
    }).join('');

    c.innerHTML = Renderer.render(this.outputRaw) + `
      <div class="decision-panel">
        <div class="dp-header">
          <h3>⚙️ 基于产品需求的技术偏好推荐</h3>
          ${note ? `<div class="tech-note-card">ℹ️ ${this._esc(note)}</div>` : ''}
        </div>
        <div class="dp-cards">${cardsHtml}</div>
        <div class="dp-actions">
          <button class="dc-btn primary large" onclick="ChatUI._onAcceptAllPrefs()">
            ✅ 接受全部推荐，生成蓝图
          </button>
          <button class="dc-btn secondary" onclick="ChatUI._onSelectedPrefs()">
            📤 按当前选择生成
          </button>
          <button class="dc-btn secondary" onclick="ChatUI.skipToGenerate()">
            ⚡ 跳过偏好，直接生成
          </button>
        </div>
      </div>
    `;
    setTimeout(() => MermaidRenderer.renderAll(c), 150);
    $('#outputPanel').scrollTop = $('#outputPanel').scrollHeight;
    UI.setState('done');
    // 技术偏好阶段禁用主提交按钮
    $('#btnSubmit').disabled = true;
  },

  _onPrefChange(dpId) {
    const card = document.querySelector(`.dc-card input[name="tp_${dpId}"]`)?.closest('.dc-card');
    if (card) {
      card.querySelectorAll('.dc-option').forEach(o => o.classList.remove('user-selected'));
      const checked = card.querySelector('input:checked');
      if (checked) checked.closest('.dc-option').classList.add('user-selected');
    }
  },

  _collectPrefSelections() {
    if (!this.techPreferences.length) return [];
    return this.techPreferences.map((dp) => {
      const input = document.querySelector(`input[name="tp_${dp.id}"]:checked`);
      return {
        id: dp.id,
        selected: input ? input.value : (dp.options?.find(o => o.recommended)?.label || dp.options?.[0]?.label || ''),
      };
    });
  },

  _onAcceptAllPrefs() { this.submitTechSelections(this._collectPrefSelections()); },
  _onSelectedPrefs() { this.submitTechSelections(this._collectPrefSelections()); },

  _mapSelectionsToPrefs(selections) {
    return this.techPreferences.map((dp) => {
      const sel = selections.find((s) => s.id === dp.id);
      const chosen = sel?.selected || dp.options?.find((o) => o.recommended)?.label || '';
      return { ...dp, userChoice: chosen };
    });
  },

  _showGenerateButton() {
    const c = $('#outputContent');
    c.innerHTML = Renderer.render(this.outputRaw) + `
      <div class="ready-card"><div class="ready-icon">✅</div>
        <div class="ready-text">需求分析完成，准备生成蓝图</div>
        <button class="dc-btn primary large" onclick="ChatUI.skipToGenerate()">🚀 开始生成技术蓝图</button>
      </div>`;
    $('#outputPanel').scrollTop = $('#outputPanel').scrollHeight;
    UI.setState('done');
  },

  // ─── Round 4: 优化面板 ────────────────────────────────

  /** 在蓝图完成后显示优化面板 */
  _renderOptimizePanel() {
    const c = $('#outputContent');
    // 移除已有的优化面板（避免重复）
    const existing = c.querySelector('.optimize-panel');
    if (existing) existing.remove();

    const panelHtml = `
      <div class="optimize-panel">
        <div class="opt-header">
          <h3>🔧 优化技术蓝图</h3>
          <p class="opt-subtitle">提供参考信息来对比和优化当前方案</p>
        </div>

        <div class="opt-tabs">
          <button class="opt-tab active" onclick="ChatUI._switchOptTab('github')" data-opt-tab="github">
            🔗 GitHub 参考项目
          </button>
          <button class="opt-tab" onclick="ChatUI._switchOptTab('text')" data-opt-tab="text">
            💬 文本描述
          </button>
        </div>

        <div class="opt-tab-content" id="optTabGithub">
          <label class="opt-label">粘贴 GitHub 项目链接（每行一个）</label>
          <textarea class="opt-input" id="optGithubUrls" rows="3"
            placeholder="https://github.com/facebook/react&#10;https://github.com/vercel/next.js&#10;https://github.com/tanstack/query"></textarea>
          <div class="opt-hint" id="optGithubHint"></div>
        </div>

        <div class="opt-tab-content" id="optTabText" style="display:none">
          <label class="opt-label">描述你期望的改进方向</label>
          <textarea class="opt-input" id="optTextInput" rows="4"
            placeholder="例如：我希望前端用 Svelte 而不是 React，因为团队更熟悉...&#10;或者：数据库应该换成 PostgreSQL，参考 XX 项目的设计..."></textarea>
        </div>

        <div class="opt-actions">
          <button class="dc-btn primary large" id="btnOptimize" onclick="ChatUI._submitOptimize()">
            🔍 开始对比优化
          </button>
          <button class="dc-btn secondary" onclick="ChatUI._clearOptimize()">
            🗑️ 清空输入
          </button>
        </div>
        <div class="opt-examples">
          <span class="opt-examples-label">快速示例：</span>
          <span class="opt-chip" onclick="ChatUI._fillOptExample('supabase')">Supabase 技术栈</span>
          <span class="opt-chip" onclick="ChatUI._fillOptExample('rust')">改用 Rust 后端</span>
          <span class="opt-chip" onclick="ChatUI._fillOptExample('micro')">微服务改造</span>
        </div>
      </div>`;

    // 在蓝图内容后附加面板
    const tempDiv = document.createElement('div');
    tempDiv.innerHTML = panelHtml;
    c.appendChild(tempDiv.firstElementChild);

    $('#outputPanel').scrollTop = $('#outputPanel').scrollHeight;
    UI.setState('done');
  },

  _switchOptTab(tab) {
    const tabs = document.querySelectorAll('.opt-tab');
    tabs.forEach((t) => {
      if (t.dataset.optTab === tab) t.classList.add('active');
      else t.classList.remove('active');
    });
    const githubEl = document.getElementById('optTabGithub');
    const textEl = document.getElementById('optTabText');
    if (tab === 'github') {
      if (githubEl) githubEl.style.display = 'block';
      if (textEl) textEl.style.display = 'none';
    } else {
      if (githubEl) githubEl.style.display = 'none';
      if (textEl) textEl.style.display = 'block';
    }
  },

  _fillOptExample(type) {
    this._switchOptTab('github');
    const input = document.getElementById('optGithubUrls');
    if (!input) return;
    const examples = {
      supabase: 'https://github.com/supabase/supabase',
      rust: '',
      micro: '',
    };
    if (type === 'rust') {
      this._switchOptTab('text');
      const textInput = document.getElementById('optTextInput');
      if (textInput) textInput.value = '希望将后端改为 Rust（Actix-Web 框架），以提升性能和安全性的同时保持较低的内存占用';
    } else if (type === 'micro') {
      this._switchOptTab('text');
      const textInput = document.getElementById('optTextInput');
      if (textInput) textInput.value = '希望采用微服务架构，使用消息队列（Kafka/RabbitMQ）解耦服务间通信，每个服务独立部署和扩展';
    } else {
      input.value = input.value ? input.value + '\n' + examples[type] : examples[type];
    }
  },

  _clearOptimize() {
    const githubInput = document.getElementById('optGithubUrls');
    const textInput = document.getElementById('optTextInput');
    if (githubInput) githubInput.value = '';
    if (textInput) textInput.value = '';
    const hint = document.getElementById('optGithubHint');
    if (hint) hint.innerHTML = '';
  },

  /** 提交优化请求 */
  async _submitOptimize() {
    if (this.isStreaming || this.isOptimizing) return;

    const githubInput = document.getElementById('optGithubUrls');
    const textInput = document.getElementById('optTextInput');
    const githubRaw = githubInput ? githubInput.value.trim() : '';
    const textRaw = textInput ? textInput.value.trim() : '';

    // 构建 references 数组
    const references = [];
    if (githubRaw) {
      const urls = githubRaw.split('\n').map((l) => l.trim()).filter(Boolean);
      for (const url of urls) {
        references.push({ type: 'github', url });
      }
    }
    if (textRaw) {
      references.push({ type: 'text', content: textRaw });
    }

    if (references.length === 0) {
      toast('请提供 GitHub 链接或文本描述', 'error');
      return;
    }

    this.isOptimizing = true;
    this.isStreaming = true;
    this.optimizeOutputRaw = '';
    this.abortController = new AbortController();

    // 移除旧的优化面板
    const panel = document.querySelector('.optimize-panel');
    if (panel) panel.remove();

    // 移除上一次的优化输出（如果有的话）
    const prevOptimize = document.querySelector('.optimize-result');
    if (prevOptimize) prevOptimize.remove();

    // 在蓝图内容后插入加载状态
    const c = $('#outputContent');
    const loadingDiv = document.createElement('div');
    loadingDiv.className = 'optimize-result';
    loadingDiv.innerHTML = '<div class="stream-loading"><div class="dots"><span></span><span></span><span></span></div>正在分析参考信息...</div>';
    c.appendChild(loadingDiv);
    $('#outputPanel').scrollTop = $('#outputPanel').scrollHeight;

    this.showStatus('正在对比优化...');
    UI.setState('streaming');

    try {
      const resp = await fetch(`/api/chat/${this.diagnosisSessionId || SessionManager.currentId}/optimize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ references }),
        signal: this.abortController.signal,
      });
      if (!resp.ok) {
        const e = await resp.json();
        throw new Error(e.error || '优化请求失败');
      }

      // 读取 SSE - 优化输出插入到 optimize-result 容器中
      await this._readOptimizeSSE(resp);
    } catch (err) {
      if (err.name !== 'AbortError') {
        console.error(err);
        // 移除加载状态
        const loading = document.querySelector('.optimize-result .stream-loading');
        if (loading) loading.remove();
        this.showError(err.message || '优化失败');
      }
    } finally {
      this.isStreaming = false;
      this.isOptimizing = false;
      this.abortController = null;
      // 移除残留加载动画
      const loading = document.querySelector('.optimize-result .stream-loading');
      if (loading) loading.remove();
      // 重新显示优化面板（支持多轮）
      this._renderOptimizePanel();
      this.showStatus('优化分析完成 ✅');
      UI.setState('done');
    }
  },

  /** 优化专用的 SSE 读取（内容追加到 optimize-result 容器） */
  _optRenderTimer: null,
  _optPending: false,

  async _readOptimizeSSE(resp) {
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let outputDiv = document.querySelector('.optimize-result');
    let loadingEl = outputDiv ? outputDiv.querySelector('.stream-loading') : null;

    const renderOpt = () => {
      if (!outputDiv) outputDiv = document.querySelector('.optimize-result');
      if (!outputDiv) return;
      outputDiv.innerHTML = Renderer.render(this.optimizeOutputRaw);
      const blocks = outputDiv.querySelectorAll('pre code');
      for (let i = Math.max(0, blocks.length - 5); i < blocks.length; i++) {
        try { hljs.highlightElement(blocks[i]); } catch {}
      }
    };

    const scheduleOptRender = (force) => {
      if (force) {
        clearTimeout(this._optRenderTimer);
        this._optPending = false;
        renderOpt();
        return;
      }
      if (this._optPending) return;
      this._optPending = true;
      clearTimeout(this._optRenderTimer);
      this._optRenderTimer = setTimeout(() => {
        this._optPending = false;
        renderOpt();
        $('#outputPanel').scrollTop = $('#outputPanel').scrollHeight;
      }, 200);
    };

    while (true) {
      const { done, value } = await reader.read();
      if (value) buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split('\n');
      const lastLine = lines.pop() || '';
      for (const line of lines) {
        const t = line.trim();
        if (!t.startsWith('data: ')) continue;
        try {
          const data = JSON.parse(t.slice(6));
          if (data.type === 'status') {
            this.showStatus(data.content || '优化中...');
          } else if (data.type === 'content') {
            if (loadingEl) { loadingEl.remove(); loadingEl = null; }
            if (data.append) {
              this.optimizeOutputRaw += data.content;
            } else {
              this.optimizeOutputRaw = data.content;
            }
            // 遇到段落结束立即渲染，否则节流
            const tail = this.optimizeOutputRaw.slice(-30);
            scheduleOptRender(/(?:^|\n)#{1,4}\s|\n\n|\n---|```\s*$/.test(tail));
          } else if (data.type === 'done') {
            // done 由主 _readSSE 处理
          } else if (data.type === 'error') {
            if (loadingEl) { loadingEl.remove(); loadingEl = null; }
            if (outputDiv) {
              outputDiv.innerHTML += `<div class="error-card">⚠️ ${this._esc(data.content)}</div>`;
            }
          }
        } catch {}
      }
      buffer = lastLine;
      if (done) break;
    }
    // 最终渲染
    if (buffer.trim().startsWith('data: ')) {
      try {
        const data = JSON.parse(buffer.trim().slice(6));
        if (data.type === 'content') {
          if (loadingEl) { loadingEl.remove(); loadingEl = null; }
          if (data.append) {
            this.optimizeOutputRaw += data.content;
          } else {
            this.optimizeOutputRaw = data.content;
          }
          renderOpt();
        }
      } catch {}
    }
    $('#outputPanel').scrollTop = $('#outputPanel').scrollHeight;
  },

  // ─── 通用 ─────────────────────────────────────────────

  // 🔑 渲染节流：防止流式输出时高频 DOM 操作导致页面卡死
  _renderTimer: null,
  _renderScheduled: false,
  _lastRenderLen: 0,

  showOutput(md) {
    // 静态渲染（用于加载历史蓝图等非流式场景）
    this.outputRaw = md;
    this._doRender();
  },

  /** 增量内容到来时调用 —— 触发智能节流渲染 */
  _onContentDelta(delta) {
    this.outputRaw += delta;

    // 智能判断：遇到段落结束标志时立即渲染，否则按 200ms 防抖
    const tail = this.outputRaw.slice(-30);
    const isBreak = /(?:^|\n)#{1,4}\s|\n\n|\n---|```\s*$|\n\|\n/.test(tail);

    if (isBreak) {
      this._doRender();
    } else {
      this._scheduleRender(200);
    }
  },

  /** 安排延迟渲染，避免重复调度 */
  _scheduleRender(delay) {
    if (this._renderScheduled) return;
    this._renderScheduled = true;
    clearTimeout(this._renderTimer);
    this._renderTimer = setTimeout(() => {
      this._renderScheduled = false;
      this._doRender();
    }, delay);
  },

  /** 执行一次完整渲染 */
  _doRender() {
    clearTimeout(this._renderTimer);
    this._renderScheduled = false;

    const md = this.outputRaw;
    if (!md) return;

    const c = $('#outputContent');
    $('#outputEmpty').style.display = 'none';
    c.style.display = 'block';

    // 使用 requestIdleCallback 避免阻塞主线程
    const doPaint = () => {
      c.innerHTML = Renderer.render(md);

      // 🔑 增量高亮：只高亮新增的代码块
      const allBlocks = c.querySelectorAll('pre code');
      const newStart = Math.max(0, allBlocks.length - 8); // 最多重高亮最后 8 个
      for (let i = newStart; i < allBlocks.length; i++) {
        try { hljs.highlightElement(allBlocks[i]); } catch {}
      }

      $('#outputPanel').scrollTop = $('#outputPanel').scrollHeight;
      this._lastRenderLen = md.length;

      // 只在内容稳定后（100ms 无新内容）才渲染 Mermaid 图
      clearTimeout(this._mermaidTimer);
      this._mermaidTimer = setTimeout(() => {
        if (this.outputRaw.length === this._lastRenderLen) {
          MermaidRenderer.renderAll(c);
        }
      }, 300);
    };

    if (typeof requestIdleCallback !== 'undefined') {
      requestIdleCallback(doPaint, { timeout: 50 });
    } else {
      doPaint();
    }
  },

  showStatus(text) {
    const badge = $('#statusBadge');
    badge.querySelector('.status-dot').className = 'status-dot busy';
    badge.querySelector('span:last-child').textContent = text;
  },

  showError(text) {
    const c = $('#outputContent');
    $('#outputEmpty').style.display = 'none';
    c.style.display = 'block';
    c.innerHTML += `<div class="error-card">⚠️ ${text}</div>`;
    this.showStatus('出错了');
    $('#outputPanel').scrollTop = $('#outputPanel').scrollHeight;
    UI.setState('done');
  },

  finish() {
    this.isStreaming = false;
    this.abortController = null;
    UI.setState('done');
    $('#btnExport').disabled = !this.outputRaw;
    $('#btnCopy').disabled = !this.outputRaw;
  },

  resetOutput() {
    this.resetState();
    $('#outputContent').innerHTML = '';
    $('#outputContent').style.display = 'none';
    $('#outputEmpty').style.display = 'flex';
  },

  resetState() {
    this.outputRaw = '';
    this.productQuestions = [];
    this.techPreferences = [];
    this.diagnosisSessionId = null;
    this.readyForBlueprint = false;
    this.isOptimizing = false;
    this.optimizeOutputRaw = '';
    // 重置 token 显示
    const badge = $('#tokenBadge');
    if (badge) badge.style.display = 'none';
  },

  cancel() {
    if (this.abortController) { this.abortController.abort(); }
    fetch('/api/chat/abort', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: SessionManager.currentId }),
    }).catch(() => {});
    this.isStreaming = false;
  },

  _esc(s) { if (!s) return ''; return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); },
  _escAttr(s) { if (!s) return ''; return s.replace(/&/g,'&amp;').replace(/"/g,'&quot;'); },

  // ─── 用户反馈机制 ──────────────────────────────────────

  /** 在蓝图完成后显示反馈按钮 */
  _renderFeedbackButtons() {
    const c = $('#outputContent');
    // 避免重复
    if (c.querySelector('.feedback-bar')) return;

    const bar = document.createElement('div');
    bar.className = 'feedback-bar';
    bar.innerHTML = `
      <div class="feedback-divider"></div>
      <div class="feedback-content">
        <span class="feedback-label">这个蓝图对你有帮助吗？</span>
        <button class="feedback-btn" onclick="ChatUI._submitFeedback('helpful')" title="有帮助">
          👍 有帮助
        </button>
        <button class="feedback-btn" onclick="ChatUI._submitFeedback('not-helpful')" title="不够好">
          👎 不够好
        </button>
        <span class="feedback-status" id="feedbackStatus"></span>
      </div>
    `;
    c.appendChild(bar);
    $('#outputPanel').scrollTop = $('#outputPanel').scrollHeight;
  },

  // ─── Token 消耗显示 ──────────────────────────────────

  _updateTokenDisplay(data) {
    const badge = $('#tokenBadge');
    const count = $('#tokenCount');
    if (!badge || !count) return;

    const used = data.totalUsed || 0;
    badge.style.display = used > 0 ? 'inline-flex' : 'none';

    // 格式化数字
    if (used >= 1000) {
      count.textContent = (used / 1000).toFixed(1) + 'K';
    } else {
      count.textContent = String(used);
    }

    // 根据用量调整颜色
    badge.classList.remove('token-low', 'token-mid', 'token-high');
    const pct = parseFloat(data.usagePercent) || 0;
    if (pct > 70) badge.classList.add('token-high');
    else if (pct > 30) badge.classList.add('token-mid');
    else badge.classList.add('token-low');
  },

  /** 提交反馈 */
  async _submitFeedback(rating) {
    const status = $('#feedbackStatus');
    const sessionId = this.diagnosisSessionId || SessionManager.currentId;

    status.textContent = '提交中...';
    try {
      await fetch('/api/chat/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, rating }),
      });
      status.textContent = '✅ 感谢反馈！';
      // 禁用按钮
      const bar = document.querySelector('.feedback-bar');
      if (bar) {
        bar.querySelectorAll('.feedback-btn').forEach(b => b.disabled = true);
      }
    } catch (err) {
      status.textContent = '提交失败';
      console.error('Feedback failed:', err);
    }
  },
};
