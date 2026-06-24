const { Router } = require('express');
const { getConfig, setConfig, getAllConfig } = require('../db/queries');
const { createProvider } = require('../llm/provider');

const router = Router();

// 获取当前配置
router.get('/', (req, res) => {
  try {
    const config = getAllConfig();
    res.json(config);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 更新配置
router.post('/', async (req, res) => {
  try {
    const { llm_provider, llm_model, llm_base_url, llm_api_key } = req.body;

    if (llm_provider) setConfig('llm_provider', llm_provider);
    if (llm_model) setConfig('llm_model', llm_model);
    if (llm_base_url) setConfig('llm_base_url', llm_base_url);
    if (llm_api_key !== undefined) setConfig('llm_api_key', llm_api_key || '');

    res.json({ success: true, config: getAllConfig() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 测试 LLM 连接
router.get('/test-llm', async (req, res) => {
  try {
    const prov = createProvider();
    const start = Date.now();
    const reply = await prov.chat([
      { role: 'user', content: '你好，请回答"连接成功"，不要其他内容。' }
    ], { maxTokens: 20 });
    const elapsed = Date.now() - start;
    res.json({ success: true, reply: reply.trim(), latencyMs: elapsed });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

module.exports = router;
