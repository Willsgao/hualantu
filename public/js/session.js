/* ── 画蓝图 · 会话管理 ── */

const SessionManager = {
  currentId: null,
  sessions: [],

  /** 加载会话列表 */
  async loadList() {
    try {
      const resp = await fetch('/api/sessions');
      this.sessions = await resp.json();
      this.renderList();
    } catch (err) {
      console.error('Failed to load sessions:', err);
    }
  },

  /** 渲染侧边栏会话列表 */
  renderList() {
    const container = $('#sessionList');
    if (this.sessions.length === 0) {
      container.innerHTML = '<div class="sidebar-empty">暂无历史会话</div>';
      return;
    }

    container.innerHTML = this.sessions.map(s => `
      <div class="session-item${s.id === this.currentId ? ' active' : ''}"
           data-id="${s.id}"
           onclick="SessionManager.select('${s.id}')">
        <span class="session-item-title" title="${this._esc(s.title)}">${this._esc(s.title)}</span>
        <span class="session-item-delete"
              onclick="event.stopPropagation();SessionManager.delete('${s.id}')"
              title="删除">✕</span>
      </div>
    `).join('');
  },

  /** 选择会话 */
  async select(id) {
    this.currentId = id;
    this.renderList();

    try {
      const resp = await fetch(`/api/sessions/${id}`);
      const session = await resp.json();

      $('#sessionTitle').textContent = session.title || '新蓝图';

      // 加载消息
      if (session.messages && session.messages.length > 0) {
        const blueprintMsg = session.messages.find(m => m.type === 'blueprint');
        if (blueprintMsg) {
          ChatUI.showOutput(blueprintMsg.content);
          ChatUI._renderOptimizePanel();
        }

        const userMsg = session.messages.find(m => m.role === 'user');
        if (userMsg) {
          $('#projectGoal').value = userMsg.content;
          this._updateCharCount();
        }
      }
    } catch (err) {
      console.error('Failed to load session:', err);
    }
  },

  /** 创建新会话 */
  async create(title) {
    try {
      const resp = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: title || '新蓝图' }),
      });
      const session = await resp.json();
      this.currentId = session.id;
      await this.loadList();
      return session;
    } catch (err) {
      console.error('Failed to create session:', err);
      return null;
    }
  },

  /** 删除会话 */
  async delete(id) {
    if (!confirm('确定删除这个会话吗？')) return;
    try {
      await fetch(`/api/sessions/${id}`, { method: 'DELETE' });
      if (this.currentId === id) {
        this.currentId = null;
        ChatUI.resetOutput();
        $('#projectGoal').value = '';
        $('#sessionTitle').textContent = '新蓝图';
      }
      await this.loadList();
    } catch (err) {
      console.error('Failed to delete session:', err);
    }
  },

  _esc(text) {
    if (!text) return '';
    return text.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  },

  _updateCharCount() {
    const count = $('#projectGoal').value.length;
    $('#charCount').textContent = count;
  },
};
