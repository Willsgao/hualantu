const { Router } = require('express');
const { v4: uuidv4 } = require('uuid');
const {
  createSession,
  getSession,
  listSessions,
  deleteSession,
  getSessionMessages,
} = require('../db/queries');

const router = Router();

// 获取会话列表
router.get('/', (req, res) => {
  try {
    const sessions = listSessions();
    res.json(sessions);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 创建新会话
router.post('/', (req, res) => {
  try {
    const id = uuidv4();
    const title = req.body.title || '新蓝图';
    const session = createSession(id, title);
    res.status(201).json(session);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 获取单个会话
router.get('/:id', (req, res) => {
  try {
    const session = getSession(req.params.id);
    if (!session) return res.status(404).json({ error: '会话不存在' });
    const messages = getSessionMessages(req.params.id);
    res.json({ ...session, messages });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 删除会话
router.delete('/:id', (req, res) => {
  try {
    deleteSession(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
