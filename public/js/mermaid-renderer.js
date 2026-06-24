/* ── 画蓝图 · Mermaid 图表渲染器 ── */

const MermaidRenderer = {
  initialized: false,
  theme: 'dark',

  /** 初始化 Mermaid */
  init() {
    if (this.initialized) return;
    try {
      mermaid.initialize({
        startOnLoad: false,
        theme: document.documentElement.dataset.theme === 'light' ? 'default' : 'dark',
        securityLevel: 'loose',
        flowchart: { useMaxWidth: true, htmlLabels: true },
        sequence: { useMaxWidth: true },
        C4Context: { useMaxWidth: true },
      });
      this.initialized = true;
      this.theme = document.documentElement.dataset.theme || 'dark';
    } catch (e) {
      console.warn('Mermaid init failed:', e);
    }
  },

  /**
   * 渲染页面中所有 Mermaid 代码块
   * @param {HTMLElement} container - 要渲染的容器元素
   */
  async renderAll(container) {
    if (!container) container = document;

    this.init();

    const blocks = container.querySelectorAll('pre code.language-mermaid');
    if (blocks.length === 0) return;

    for (const block of blocks) {
      await this._renderBlock(block);
    }
  },

  /**
   * 渲染单个 Mermaid 代码块
   */
  async _renderBlock(codeEl) {
    const preEl = codeEl.parentElement;
    const text = codeEl.textContent.trim();

    if (!text) return;

    try {
      const id = 'mermaid-' + Math.random().toString(36).slice(2, 9);
      
      // 创建 mermaid 容器
      const wrapper = document.createElement('div');
      wrapper.className = 'mermaid-wrapper';
      wrapper.id = id;
      wrapper.innerHTML = text;

      // 替换 pre 元素
      preEl.parentElement.replaceChild(wrapper, preEl);

      // 渲染图表
      const { svg } = await mermaid.render(id + '-svg', text);
      wrapper.innerHTML = svg;

      // 添加缩放交互
      this._addZoomInteraction(wrapper);
    } catch (e) {
      console.warn('Mermaid render error:', e.message);
      // 保留原始代码（降级）
      const errorNote = document.createElement('div');
      errorNote.className = 'mermaid-error';
      errorNote.textContent = '⚠️ 架构图渲染失败，请查看下方文本描述';
      const preEl = codeEl.parentElement;
      preEl.parentElement.insertBefore(errorNote, preEl);
      codeEl.classList.remove('language-mermaid');
      codeEl.classList.add('language-text');
    }
  },

  /**
   * 添加缩放交互
   */
  _addZoomInteraction(wrapper) {
    const svg = wrapper.querySelector('svg');
    if (!svg) return;

    let scale = 1;

    // 点击放大
    svg.style.cursor = 'zoom-in';
    svg.addEventListener('click', () => {
      scale = scale >= 2 ? 0.7 : scale + 0.3;
      svg.style.transform = `scale(${scale})`;
      svg.style.transformOrigin = 'top left';
      svg.style.cursor = scale >= 2 ? 'zoom-out' : 'zoom-in';
    });

    // Ctrl+滚轮缩放
    svg.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      scale = Math.max(0.3, Math.min(3, scale + (e.deltaY < 0 ? 0.1 : -0.1)));
      svg.style.transform = `scale(${scale})`;
      svg.style.transformOrigin = 'top left';
      svg.style.cursor = scale >= 2 ? 'zoom-out' : 'zoom-in';
    });
  },

  /** 主题切换时重新渲染 */
  onThemeChange(theme) {
    if (this.theme === theme) return;
    this.initialized = false;
    this.theme = theme;
    mermaid.initialize({
      startOnLoad: false,
      theme: theme === 'dark' ? 'dark' : 'default',
      securityLevel: 'loose',
    });
    this.initialized = true;

    // 重新渲染页面上所有图表
    // 先恢复所有已渲染的 mermaid-wrapper 为原始代码
    document.querySelectorAll('.mermaid-wrapper').forEach(w => {
      const svg = w.querySelector('svg');
      if (svg) {
        // SVG 已渲染，只需更新主题...实际上 Mermaid 在浏览器端不能直接改主题
        // 保留当前状态
      }
    });
  },
};
