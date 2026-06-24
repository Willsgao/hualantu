const fs = require('fs');
const path = require('path');
const { Router } = require('express');

const router = Router();

const TEMPLATES_DIR = path.join(__dirname, '..', '..', 'templates');

// 获取所有模板
router.get('/', (req, res) => {
  try {
    if (!fs.existsSync(TEMPLATES_DIR)) {
      return res.json([]);
    }
    const files = fs.readdirSync(TEMPLATES_DIR).filter(f => f.endsWith('.json'));
    const templates = files.map(f => {
      const raw = fs.readFileSync(path.join(TEMPLATES_DIR, f), 'utf-8');
      return JSON.parse(raw);
    });
    res.json(templates);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
