/**
 * Stage 6: 蓝图对比优化
 *
 * 根据用户提供的参考信息（GitHub 项目/文本描述），
 * 与已有蓝图进行对比分析，输出优化建议和调整后的蓝图。
 */

const logger = require('../../utils/logger');

const SYSTEM_PROMPT = `你是一个资深技术架构师，擅长做技术方案对比和优化。

用户已经生成了一份技术蓝图，现在提供了一些参考资料（可能来自 GitHub 开源项目、或者描述了期望的改进方向）。
你需要做以下三件事：

## 1. 差异分析
先分析参考资料与当前蓝图的关键差异，用简洁的表格呈现：

| 维度 | 当前蓝图 | 参考方案 | 差异说明 |
|------|---------|---------|---------|
| 架构风格 | ... | ... | ... |
| 核心框架 | ... | ... | ... |
| 关键能力 | ... | ... | ... |

## 2. 优化建议
基于差异分析，逐条给出优化建议。每条建议包含：
- **调整项**：具体改动什么
- **理由**：为什么这样改
- **收益**：能带来什么提升
- **风险/代价**：改动可能带来的问题

## 3. 优化后的蓝图
基于上述分析，输出调整后的完整技术蓝图。保持与原蓝图相同的 Markdown 结构。

如果参考资料无法提取有价值的信息（如 GitHub 链接 404、文本过于模糊），直接输出无法优化并说明原因。`;

/**
 * 解析并获取 GitHub 项目信息
 * @param {Array<string>} urls - GitHub 项目 URL 列表
 * @returns {Array} 项目信息列表
 */
async function fetchGithubRefs(urls) {
  const { getReadme, getRepoDetails } = require('../search/github');
  const results = [];

  for (const url of urls) {
    const parsed = parseGithubUrl(url);
    if (!parsed) {
      results.push({ url, error: '无法解析 GitHub URL 格式' });
      continue;
    }

    try {
      const [readme, details] = await Promise.all([
        getReadme(parsed.owner, parsed.repo),
        getRepoDetails(parsed.owner, parsed.repo),
      ]);

      if (!details) {
        results.push({ url, error: `仓库 ${parsed.owner}/${parsed.repo} 不存在或无法访问` });
        continue;
      }

      results.push({
        url,
        owner: parsed.owner,
        repo: parsed.repo,
        fullName: details.fullName,
        description: details.description,
        stars: details.stars,
        language: details.language,
        license: details.license,
        topics: details.topics || [],
        readme: readme ? readme.slice(0, 5000) : '(无 README 或获取失败)',
        pushedAt: details.pushedAt,
      });
    } catch (err) {
      logger.warn(`Failed to fetch GitHub ref ${url}: ${err.message}`);
      results.push({ url, error: `获取失败: ${err.message}` });
    }
  }

  return results;
}

/**
 * 解析 GitHub URL，提取 owner 和 repo
 */
function parseGithubUrl(url) {
  if (!url) return null;
  const trimmed = url.trim().replace(/\.git$/, '').replace(/\/$/, '');
  // 支持格式: github.com/owner/repo, https://github.com/owner/repo, owner/repo
  const match = trimmed.match(
    /(?:https?:\/\/)?(?:www\.)?github\.com\/([^\/]+)\/([^\/]+)/i
  );
  if (match) return { owner: match[1], repo: match[2] };

  // 试试 owner/repo 简写
  const shortMatch = trimmed.match(/^([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)$/);
  if (shortMatch) return { owner: shortMatch[1], repo: shortMatch[2] };

  return null;
}

/**
 * 构建优化参考上下文（文本形式）
 */
function buildRefContext(githubRefs, textRefs) {
  const parts = [];

  if (githubRefs && githubRefs.length > 0) {
    parts.push('## 参考 GitHub 项目\n');
    for (const ref of githubRefs) {
      if (ref.error) {
        parts.push(`- ${ref.url}: ⚠️ ${ref.error}`);
        continue;
      }
      parts.push(`### ${ref.fullName}`);
      parts.push(`- 描述: ${ref.description || '无'}`);
      parts.push(`- ⭐ Stars: ${ref.stars}`);
      parts.push(`- 语言: ${ref.language || '未知'}`);
      parts.push(`- 许可证: ${ref.license}`);
      parts.push(`- 标签: ${(ref.topics || []).join(', ') || '无'}`);
      parts.push(`- 最后更新: ${ref.pushedAt || '未知'}`);
      parts.push(`\nREADME 摘要:\n${ref.readme || '无'}`);
      parts.push('');
    }
  }

  if (textRefs && textRefs.length > 0) {
    parts.push('## 用户提供的改进方向\n');
    for (const text of textRefs) {
      parts.push(`- ${text}`);
    }
    parts.push('');
  }

  return parts.join('\n');
}

/**
 * 执行蓝图对比优化
 * @param {Object} ctx - 上下文，包含:
 *   - sessionId
 *   - currentBlueprint: 当前蓝图的 Markdown 全文
 *   - githubUrls: GitHub 项目 URL 列表
 *   - textInput: 用户手动输入的文本列表
 *   - previousOptimizations: 之前的优化记录（多轮）
 */
async function optimizeBlueprint(ctx, { emitContent, emitStatus }) {
  const { createProvider } = require('../../llm/provider');
  const llm = createProvider();

  // 阶段1: 获取 GitHub 参考信息
  emitStatus({ content: '正在获取参考项目信息...' });

  let githubRefs = [];
  if (ctx.githubUrls && ctx.githubUrls.length > 0) {
    githubRefs = await fetchGithubRefs(ctx.githubUrls);
    const successCount = githubRefs.filter((r) => !r.error).length;
    const failCount = githubRefs.filter((r) => r.error).length;
    if (successCount > 0) {
      emitStatus({ content: `已获取 ${successCount} 个参考项目信息${failCount > 0 ? `（${failCount} 个失败）` : ''}` });
    } else if (failCount > 0) {
      emitStatus({ content: `所有 GitHub 链接获取失败，将继续使用文本描述` });
    }
  } else {
    emitStatus({ content: '已收到文本参考信息' });
  }

  // 阶段2: 构建 Prompt
  emitStatus({ content: '正在进行差异对比分析...' });
  emitContent('\n\n---\n\n');

  const refContext = buildRefContext(githubRefs, ctx.textRefs || []);
  const currentBlueprint = ctx.currentBlueprint || '（无现有蓝图）';

  // 多轮优化带历史
  let historySection = '';
  if (ctx.previousOptimizations && ctx.previousOptimizations.length > 0) {
    historySection = '\n## 之前的优化历史\n';
    for (let i = 0; i < ctx.previousOptimizations.length; i++) {
      const prev = ctx.previousOptimizations[i];
      historySection += `\n### 第 ${i + 1} 轮优化\n\n**参考信息**: ${prev.references || ''}\n\n**优化结果**: ${prev.result?.slice(0, 1000) || ''}\n`;
    }
  }

  const truncatedBlueprint = smartTruncate(currentBlueprint, 8000);
  const userPrompt = `## 当前技术蓝图\n\n${truncatedBlueprint}\n\n${historySection}\n${refContext}\n\n请根据以上参考信息，对当前技术蓝图进行对比分析和优化。`;

  // 阶段3: LLM 分析
  emitStatus({ content: 'LLM 正在分析差异和生成优化方案...' });

  await llm.chatStream(
    [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: userPrompt },
    ],
    {
      temperature: 0.4,
      maxTokens: 4096,
      onChunk: (delta) => {
        emitContent(delta);
      },
    }
  );

  emitContent('\n\n---\n\n> ✅ 优化分析完成。可继续输入更多参考资料进行新一轮优化。\n');

  logger.info(`Optimize completed for session: ${ctx.sessionId}`);

  return {
    optimized: true,
    completedAt: new Date().toISOString(),
    githubRefs,
  };
}

/**
 * 智能截断：保留所有段落标题，按比例从各部分截取内容
 */
function smartTruncate(text, maxLen) {
  if (!text || text.length <= maxLen) return text || '';

  // 分割为段落（按 ## 标题）
  const sectionPattern = /(^|\n)(#{1,4}\s+.+)(\n|$)/g;
  const sections = [];
  let lastIndex = 0;
  let match;

  while ((match = sectionPattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      sections.push({ title: null, content: text.slice(lastIndex, match.index).trim() });
    }
    sections.push({ title: match[2], content: '' });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    sections.push({ title: null, content: text.slice(lastIndex).trim() });
  }

  // 汇总所有正文内容的总长度
  let totalContentLen = 0;
  const titleLen = sections.reduce((sum, s) => sum + (s.title ? s.title.length + 5 : 0), 0);
  const contentSections = [];
  for (const sec of sections) {
    if (sec.content) {
      totalContentLen += sec.content.length;
      contentSections.push(sec);
    }
  }

  if (totalContentLen === 0) return text.slice(0, maxLen);

  const availableForContent = maxLen - titleLen - 50; // 预留50字符给分割线
  if (availableForContent <= 0) return text.slice(0, maxLen);

  const ratio = availableForContent / totalContentLen;
  const isTruncated = ratio < 1;

  // 按比例截取每个段落到保留长度
  let currentContentPos = 0;
  for (const sec of contentSections) {
    if (!sec.content) continue;
    const allocLen = Math.floor(sec.content.length * ratio);
    if (allocLen < sec.content.length) {
      // 在自然断点处截断（句号或换行）
      let cutPoint = allocLen;
      const sub = sec.content.slice(0, allocLen);
      const lastPeriod = sub.lastIndexOf('。');
      const lastNewline = sub.lastIndexOf('\n');
      const breakPoint = Math.max(lastPeriod + 1, lastNewline);
      if (breakPoint > allocLen * 0.6) {
        cutPoint = breakPoint;
      }
      sec.content = sec.content.slice(0, cutPoint) + '\n\n> 📄 *内容已截断，完整内容请查看原始蓝图*\n';
    }
  }

  // 重建文本
  let result = '';
  for (const sec of sections) {
    if (sec.title) {
      result += `\n${sec.title}\n\n`;
    }
    if (sec.content) {
      result += sec.content + '\n\n';
    }
  }

  if (isTruncated) {
    result += '\n> ℹ️ *蓝图内容过长，已自动截断以供优化分析。完整的蓝图可在输出面板中查看。*\n';
  }

  return result.trim() || text.slice(0, maxLen);
}

module.exports = { optimizeBlueprint, parseGithubUrl, fetchGithubRefs, smartTruncate };
