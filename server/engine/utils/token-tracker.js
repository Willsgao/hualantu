/**
 * Token 消耗追踪器
 * 用于估算和记录 LLM API 调用消耗的 Token 数量
 */

const logger = require('../../utils/logger');

class TokenTracker {
  constructor(options = {}) {
    this.budget = options.budget || 100000;     // 默认 100K Token 预算
    this.warningThreshold = options.warningThreshold || 0.7; // 70% 时警告
    this.totalInput = 0;
    this.totalOutput = 0;
    this.callCount = 0;
    this.startTime = Date.now();
    this.details = [];
    this.sessionId = options.sessionId || 'unknown';
  }

  /**
   * 估算输入 Token 数（粗略：中英文混合 1 字符 ≈ 0.5 token）
   */
  estimateInput(messages) {
    if (!messages || messages.length === 0) return 0;
    
    let totalChars = 0;
    for (const msg of messages) {
      if (typeof msg.content === 'string') {
        // 中文字符按 1.2 token，英文按 0.25 token
        const chineseChars = (msg.content.match(/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/g) || []).length;
        const otherChars = msg.content.length - chineseChars;
        totalChars += chineseChars * 1.2 + otherChars * 0.25;
      }
    }
    return Math.ceil(totalChars);
  }

  /**
   * 记录一次 API 调用
   */
  record(callInfo) {
    const inputTokens = callInfo.inputTokens || this.estimateInput(callInfo.messages);
    const outputTokens = callInfo.outputTokens || 0;
    const stage = callInfo.stage || 'unknown';

    this.totalInput += inputTokens;
    this.totalOutput += outputTokens;
    this.callCount++;

    this.details.push({
      stage,
      inputTokens,
      outputTokens,
      timestamp: new Date().toISOString(),
    });

    const totalUsed = this.totalInput + this.totalOutput;
    const usagePercent = ((totalUsed / this.budget) * 100).toFixed(1);

    logger.info(
      `[Token] ${stage}: +${inputTokens} in / +${outputTokens} out | Total: ${totalUsed}/${this.budget} (${usagePercent}%)`
    );

    // 检查是否超出预算
    if (totalUsed >= this.budget) {
      logger.warn(`[Token] BUDGET EXCEEDED: ${totalUsed}/${this.budget}`);
      return { exceeded: true, totalUsed, budget: this.budget };
    }

    // 检查是否接近警告线
    if (totalUsed >= this.budget * this.warningThreshold) {
      logger.warn(`[Token] WARNING: ${usagePercent}% of budget used (${totalUsed}/${this.budget})`);
      return { warning: true, totalUsed, budget: this.budget, usagePercent };
    }

    return { ok: true, totalUsed, budget: this.budget };
  }

  /**
   * 获取 Token 使用摘要
   */
  getSummary() {
    const totalUsed = this.totalInput + this.totalOutput;
    const elapsed = Math.round((Date.now() - this.startTime) / 1000);
    return {
      sessionId: this.sessionId,
      totalInput: this.totalInput,
      totalOutput: this.totalOutput,
      totalUsed,
      budget: this.budget,
      usagePercent: ((totalUsed / this.budget) * 100).toFixed(1),
      callCount: this.callCount,
      elapsedSeconds: elapsed,
      calls: this.details,
    };
  }

  /**
   * 估算输出 Token 数（从生成的文本）
   */
  static estimateOutputTokens(text) {
    if (!text) return 0;
    const chineseChars = (text.match(/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/g) || []).length;
    const otherChars = text.length - chineseChars;
    return Math.ceil(chineseChars * 1.2 + otherChars * 0.25);
  }
}

module.exports = TokenTracker;
