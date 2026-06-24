/**
 * LLM Provider 抽象层
 * 支持 OpenAI / DeepSeek / Ollama 三种 Provider
 * 优先级：OLLAMA > DEEPSEEK > OPENAI（由环境变量控制）
 */

const logger = require('../utils/logger');

// 🔑 fetch 调用超时配置（毫秒）
const FETCH_CONNECT_TIMEOUT = 30 * 1000;   // 连接 LLM 服务的超时：30 秒
const FETCH_STREAM_TIMEOUT  = 180 * 1000;  // 流式请求总超时：3 分钟
const FETCH_CHAT_TIMEOUT    = 120 * 1000;  // 非流式请求总超时：2 分钟

/**
 * 创建带超时的 AbortSignal
 */
function createTimeoutSignal(timeoutMs, existingSignal) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort();
    logger.warn(`LLM fetch timed out after ${timeoutMs}ms`);
  }, timeoutMs);

  // 如果外部也 abort 了，清理定时器
  if (existingSignal) {
    if (existingSignal.aborted) {
      controller.abort();
      clearTimeout(timeoutId);
    } else {
      existingSignal.addEventListener('abort', () => {
        controller.abort();
        clearTimeout(timeoutId);
      });
    }
  }

  return { signal: controller.signal, cleanup: () => clearTimeout(timeoutId) };
}

class LLMProvider {
  constructor(config) {
    this.provider = config.provider || 'ollama';
    this.model = config.model || 'qwen2.5:7b';
    this.baseUrl = config.baseUrl || 'http://localhost:11434/v1';
    this.apiKey = config.apiKey || 'ollama'; // Ollama 不需要 real key
  }

  /**
   * 流式聊天补全
   * @param {Array} messages - [{ role, content }]
   * @param {Object} options - { temperature, maxTokens, onChunk(chunk), onDone(), signal }
   */
  async chatStream(messages, options = {}) {
    const url = `${this.baseUrl}/chat/completions`;
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${this.apiKey}`,
    };

    const body = {
      model: this.model,
      messages,
      temperature: options.temperature ?? 0.7,
      max_tokens: options.maxTokens ?? 4096,
      stream: true,
    };

    logger.info(`LLM Request → ${this.provider}/${this.model} (${messages.length} msgs)`);

    const { signal, cleanup } = createTimeoutSignal(FETCH_STREAM_TIMEOUT, options.signal);

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal,
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`LLM API error ${response.status}: ${errText.slice(0, 200)}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let fullContent = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith('data: ')) continue;
          const dataStr = trimmed.slice(6);
          if (dataStr === '[DONE]') {
            cleanup();
            if (options.onDone) options.onDone(fullContent);
            return fullContent;
          }
          try {
            const parsed = JSON.parse(dataStr);
            const delta = parsed.choices?.[0]?.delta?.content;
            if (delta) {
              fullContent += delta;
              if (options.onChunk) options.onChunk(delta, fullContent);
            }
          } catch {
            // skip unparseable chunks
          }
        }
      }

      cleanup();
      if (options.onDone) options.onDone(fullContent);
      return fullContent;
    } catch (err) {
      cleanup();
      if (err.name === 'AbortError' || err.name === 'TimeoutError') {
        logger.error(`LLM request timed out for ${this.provider}/${this.model}`);
        throw new Error(`LLM 请求超时（${this.provider}/${this.model}），请检查服务是否正常运行`);
      }
      logger.error(`LLM request failed: ${err.message}`);
      throw err;
    }
  }

  /**
   * 非流式聊天补全（用于简短响应）
   */
  async chat(messages, options = {}) {
    const url = `${this.baseUrl}/chat/completions`;
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${this.apiKey}`,
    };

    const body = {
      model: this.model,
      messages,
      temperature: options.temperature ?? 0.7,
      max_tokens: options.maxTokens ?? 2048,
      stream: false,
    };

    logger.info(`LLM Chat → ${this.provider}/${this.model}`);

    const { signal, cleanup } = createTimeoutSignal(FETCH_CHAT_TIMEOUT, options.signal);

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal,
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`LLM API error ${response.status}: ${errText.slice(0, 200)}`);
      }

      const data = await response.json();
      const content = data.choices?.[0]?.message?.content || '';
      cleanup();
      return content;
    } catch (err) {
      cleanup();
      if (err.name === 'AbortError' || err.name === 'TimeoutError') {
        logger.error(`LLM chat timed out for ${this.provider}/${this.model}`);
        throw new Error(`LLM 请求超时（${this.provider}/${this.model}），请检查服务是否正常运行`);
      }
      logger.error(`LLM chat failed: ${err.message}`);
      throw err;
    }
  }

  /**
   * 带 JSON 输出的结构化请求（含自动修复）
   */
  async chatJSON(messages, options = {}) {
    let text;
    try {
      text = await this.chat(messages, {
        ...options,
        temperature: options.temperature ?? 0.3,
        maxTokens: options.maxTokens ?? 2048,
      });
    } catch (err) {
      logger.error(`LLM chatJSON request failed: ${err.message}`);
      return { raw: err.message, parseError: true };
    }

    if (!text || text.trim().length === 0) {
      return { raw: text || '', parseError: true };
    }

    // 尝试从文本中提取并解析 JSON
    const result = this._extractAndParseJSON(text);
    if (result.success) {
      return result.data;
    }

    // 尝试修复常见 JSON 问题
    try {
      const repaired = repairJSON(text);
      if (repaired) {
        const parsed = JSON.parse(repaired);
        logger.info('JSON repaired and parsed successfully');
        return parsed;
      }
    } catch {
      // 修复失败，使用原始文本降级
    }

    logger.warn('Failed to extract/repair JSON from LLM output, using raw text fallback');
    return { raw: text, parseError: true };
  }

  /**
   * 从 LLM 输出中提取并解析 JSON
   */
  _extractAndParseJSON(text) {
    if (!text || text.trim().length === 0) {
      return { success: false };
    }

    const trimmed = text.trim();

    // 策略 1: 直接 JSON.parse
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        return { success: true, data: JSON.parse(trimmed) };
      } catch {}
    }

    // 策略 2: 提取 ```json ... ``` 代码块
    const jsonBlockMatch = trimmed.match(/```(?:json)?\s*\n?([\s\S]*?)```/);
    if (jsonBlockMatch) {
      try {
        return { success: true, data: JSON.parse(jsonBlockMatch[1].trim()) };
      } catch {}
    }

    // 策略 3: 提取第一个 [ ... ] 或 { ... }
    const arrayMatch = trimmed.match(/\[\s*\{[\s\S]*\}\s*\]/);
    if (arrayMatch) {
      try {
        return { success: true, data: JSON.parse(arrayMatch[0]) };
      } catch {}
    }
    const objMatch = trimmed.match(/\{[\s\S]*\}/);
    if (objMatch) {
      try {
        return { success: true, data: JSON.parse(objMatch[0]) };
      } catch {}
    }

    return { success: false, rawText: trimmed };
  }
}

/**
 * 从数据库配置 → 环境变量 → 默认值 创建 LLM Provider
 *
 * 优先级：传入参数 > 数据库配置 > 环境变量 > 默认值
 */
function createProvider(config = {}) {
  // 加载 .env 文件（如果存在）
  try { require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') }); } catch {}

  // 尝试从数据库加载配置
  let dbConfig = {};
  try {
    const { getConfig } = require('../db/queries');
    const provider = getConfig('llm_provider');
    const baseUrl = getConfig('llm_base_url');
    const model = getConfig('llm_model');
    const apiKey = getConfig('llm_api_key');
    if (provider) dbConfig = { provider, baseUrl, model, apiKey };
  } catch { /* DB may not be initialized yet */ }

  // 优先级：传入参数 > 数据库 > 环境变量 > 默认值
  const provider = config.provider || dbConfig.provider || process.env.LLM_PROVIDER || 'ollama';
  const providers = {
    ollama: {
      baseUrl: config.baseUrl || dbConfig.baseUrl || process.env.OLLAMA_BASE_URL || 'http://localhost:11434/v1',
      model: config.model || dbConfig.model || process.env.OLLAMA_MODEL || 'qwen2.5:7b',
      apiKey: 'ollama',
    },
    deepseek: {
      baseUrl: config.baseUrl || dbConfig.baseUrl || process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com/v1',
      model: config.model || dbConfig.model || process.env.DEEPSEEK_MODEL || 'deepseek-chat',
      apiKey: config.apiKey || dbConfig.apiKey || process.env.DEEPSEEK_API_KEY || '',
    },
    openai: {
      baseUrl: config.baseUrl || dbConfig.baseUrl || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
      model: config.model || dbConfig.model || process.env.OPENAI_MODEL || 'gpt-4o-mini',
      apiKey: config.apiKey || dbConfig.apiKey || process.env.OPENAI_API_KEY || '',
    },
  };

  const selected = providers[provider] || providers.ollama;
  return new LLMProvider({ provider, ...selected });
}

/**
 * 修复常见 LLM JSON 输出错误
 * 处理截断/尾部逗号/未闭合括号/多余文字等问题
 */
function repairJSON(text) {
  if (!text || text.trim().length === 0) return null;

  let json = text.trim();

  // 1. 提取代码块内容
  const codeBlock = json.match(/```(?:json)?\s*\n?([\s\S]*?)```/);
  if (codeBlock) json = codeBlock[1].trim();

  // 2. 提取第一个 [ 到最后一个 ] 或 { 到 }
  const firstBracket = json.indexOf('[');
  const lastBracket = json.lastIndexOf(']');
  const firstBrace = json.indexOf('{');
  const lastBrace = json.lastIndexOf('}');

  if (firstBracket >= 0 && lastBracket > firstBracket) {
    json = json.slice(firstBracket, lastBracket + 1);
  } else if (firstBrace >= 0 && lastBrace > firstBrace) {
    json = json.slice(firstBrace, lastBrace + 1);
  } else {
    return null;
  }

  // 3. 移除尾部逗号（在 ] 或 } 之前）
  json = json.replace(/,\s*([}\]])/g, '$1');

  // 4. 移除注释行
  json = json.replace(/^\s*\/\/.*$/gm, '');
  json = json.replace(/\/\*[\s\S]*?\*\//g, '');

  // 5. 修复未闭合的对象/数组（尝试补全）
  let openBraces = 0, openBrackets = 0;
  let inString = false, escaped = false;
  for (const ch of json) {
    if (escaped) { escaped = false; continue; }
    if (ch === '\\') { escaped = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === '{') openBraces++;
    if (ch === '}') openBraces--;
    if (ch === '[') openBrackets++;
    if (ch === ']') openBrackets--;
  }
  
  if (openBraces > 0) json += '}'.repeat(Math.max(0, openBraces));
  if (openBrackets > 0) json += ']'.repeat(Math.max(0, openBrackets));

  // 6. 验证修复后的 JSON
  try {
    JSON.parse(json);
    return json;
  } catch {
    return null;
  }
}

module.exports = { LLMProvider, createProvider, repairJSON };
