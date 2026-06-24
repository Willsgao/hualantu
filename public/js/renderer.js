/* ── 画蓝图 · Markdown 渲染器 ── */

const Renderer = {
  /**
   * 将 Markdown 文本渲染为 HTML
   * 支持：标题、粗体/斜体、代码块/行内代码、链接、图片、列表、表格、引用、分割线
   */
  render(md) {
    if (!md) return '';

    let html = md;

    // ─── 代码块（必须先处理，防止内部语法被解析） ───
    html = html.replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => {
      const escaped = this._escapeHtml(code.trimEnd());
      const langClass = lang ? ` class="language-${lang}"` : '';
      const copyBtn = `<button class="code-copy-btn" onclick="Renderer.copyCode(this)" title="复制">📋</button>`;
      return `<pre>${copyBtn}<code${langClass}>${escaped}</code></pre>`;
    });

    // ─── 行内代码 ───
    html = html.replace(/`([^`]+)`/g, '<code>$1</code>');

    // ─── 标题 ───
    html = html.replace(/^#### (.+)$/gm, '<h4>$1</h4>');
    html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
    html = html.replace(/^## (.+)$/gm, '<h2>$1</h2>');
    html = html.replace(/^# (.+)$/gm, '<h1>$1</h1>');

    // ─── 粗体 / 斜体 ───
    html = html.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>');
    html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');

    // ─── 图片 ───
    html = html.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img src="$2" alt="$1" loading="lazy">');

    // ─── 链接 ───
    html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

    // ─── 分割线 ───
    html = html.replace(/^---$/gm, '<hr>');

    // ─── 引用 ───
    html = html.replace(/^&gt; (.+)$/gm, '<blockquote>$1</blockquote>');
    html = html.replace(/^> (.+)$/gm, '<blockquote>$1</blockquote>');

    // 合并连续引用
    html = html.replace(/<\/blockquote>\n<blockquote>/g, '<br>');

    // ─── 表格 ───
    html = this._renderTables(html);

    // ─── 无序列表 ───
    html = html.replace(/^[\-\*] (.+)$/gm, '<li>$1</li>');
    html = html.replace(/(<li>.*<\/li>\n?)+/g, '<ul>$&</ul>');

    // ─── 有序列表 ───
    html = html.replace(/^\d+\. (.+)$/gm, '<li>$1</li>');

    // ─── 段落（连续非空行） ───
    html = html.replace(/\n\n+/g, '</p><p>');
    html = '<p>' + html + '</p>';

    // ─── 清理空段落和换行 ───
    html = html.replace(/<p>\s*<\/p>/g, '');
    html = html.replace(/<p><h([1-6])/g, '<h$1');
    html = html.replace(/<\/h([1-6])><\/p>/g, '</h$1>');
    html = html.replace(/<p><ul>/g, '<ul>');
    html = html.replace(/<\/ul><\/p>/g, '</ul>');
    html = html.replace(/<p><pre>/g, '<pre>');
    html = html.replace(/<\/pre><\/p>/g, '</pre>');
    html = html.replace(/<p><blockquote>/g, '<blockquote>');
    html = html.replace(/<\/blockquote><\/p>/g, '</blockquote>');
    html = html.replace(/<p><table>/g, '<table>');
    html = html.replace(/<\/table><\/p>/g, '</table>');
    html = html.replace(/<p><hr><\/p>/g, '<hr>');

    // 清理多余空 p
    html = html.replace(/<p>\s*<p>/g, '<p>');
    html = html.replace(/<p><\/p>/g, '');

    return html;
  },

  /** 渲染表格 */
  _renderTables(html) {
    const lines = html.split('\n');
    let result = [];
    let inTable = false;
    let tableRows = [];
    let hasHeader = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      const isTableRow = line.startsWith('|') && line.endsWith('|');
      const isSeparator = /^\|[\s\-:]+\|$/.test(line);

      if (isTableRow && !isSeparator) {
        if (!inTable) {
          inTable = true;
          tableRows = [];
          hasHeader = true;
        }
        const cells = line.split('|').slice(1, -1).map(c => c.trim());
        tableRows.push(cells);
      } else if (isSeparator && inTable) {
        // skip separator
        continue;
      } else {
        if (inTable && tableRows.length > 0) {
          result.push(this._tableToHtml(tableRows, hasHeader));
          inTable = false;
          tableRows = [];
          hasHeader = false;
        }
        result.push(lines[i]);
      }
    }

    // 处理末尾表格
    if (inTable && tableRows.length > 0) {
      result.push(this._tableToHtml(tableRows, hasHeader));
    }

    return result.join('\n');
  },

  _tableToHtml(rows, hasHeader) {
    let html = '<table>';
    const startIdx = hasHeader ? 1 : 0;

    if (hasHeader && rows.length > 0) {
      html += '<thead><tr>';
      rows[0].forEach(cell => { html += `<th>${cell}</th>`; });
      html += '</tr></thead>';
    }

    if (rows.length > startIdx) {
      html += '<tbody>';
      for (let i = startIdx; i < rows.length; i++) {
        html += '<tr>';
        rows[i].forEach(cell => { html += `<td>${cell}</td>`; });
        html += '</tr>';
      }
      html += '</tbody>';
    }

    html += '</table>';
    return html;
  },

  /** HTML 转义 */
  _escapeHtml(text) {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  },

  /** 代码块复制按钮 */
  copyCode(btn) {
    const code = btn.parentElement.querySelector('code');
    if (code) {
      copyToClipboard(code.textContent);
      btn.textContent = '✅';
      setTimeout(() => { btn.textContent = '📋'; }, 1500);
    }
  },

  /**
   * 渲染 Markdown 并处理 Mermaid 图表
   */
  renderWithMermaid(md, containerEl) {
    if (!containerEl) return this.render(md);
    containerEl.innerHTML = this.render(md);
    // 异步渲染 Mermaid 图
    setTimeout(() => {
      if (typeof MermaidRenderer !== 'undefined') {
        MermaidRenderer.renderAll(containerEl);
      }
    }, 100);
  },
};
