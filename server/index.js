/**
 * 画蓝图 · Express 入口
 */

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const express = require('express');
const path = require('path');
const logger = require('./utils/logger');
const { migrate } = require('./db/migrate');

// ─── 初始化数据库 ───────────────────────────────────────
migrate();

// ─── Express App ────────────────────────────────────────
const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '10kb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

// ─── SSE 长连接超时配置 ───────────────────────────────────
// SSE 蓝图层需要多轮 LLM 调用，可能耗时较长
// 注意：Express 的 req/res.setTimeout 在 Node.js 18+ 可能与 http.Server 的 timeout 冲突，
// 改用 http.Server 级别的配置（见底部启动代码）
const TEN_MINUTES = 10 * 60 * 1000;

app.use((req, res, next) => {
  // 仅对非 SSE 路由设置 timeout；SSE 路由在 setupSSE() 中自行处理
  const isSSE = req.path.includes('/generate') || req.path.includes('/optimize') ||
                req.path === '/api/chat' || req.path.includes('/confirm');
  if (!isSSE) {
    req.setTimeout(30 * 1000);
    res.setTimeout(30 * 1000);
  } else {
    // SSE 路由：禁用 Express 层面的 timeout（由 http.Server 层面统一控制）
    req.setTimeout(0);
    res.setTimeout(0);
  }
  next();
});

// ─── API Routes ─────────────────────────────────────────

// 配置
app.use('/api/config', require('./routes/config'));

// 会话
app.use('/api/sessions', require('./routes/sessions'));

// 蓝图生成（核心）
app.use('/api/chat', require('./routes/chat'));

// 模板
app.use('/api/templates', require('./routes/templates'));

// ─── 未捕获异常保护 ──────────────────────────────────────
process.on('uncaughtException', (err) => {
  logger.error(`Uncaught Exception: ${err.message}\n${err.stack}`);
  // 不退出进程，避免 SSE 连接全部断开
});

process.on('unhandledRejection', (reason, promise) => {
  logger.error(`Unhandled Rejection at: ${promise}, reason: ${reason}`);
  // 不退出进程
});

// ─── 全局错误处理 ───────────────────────────────────────
app.use((err, req, res, next) => {
  logger.error(`Unhandled error: ${err.message}`);
  res.status(500).json({ error: err.message || 'Internal server error' });
});

// ─── 启动 ───────────────────────────────────────────────
const server = app.listen(PORT, () => {
  logger.info('══════════════════════════════════════');
  logger.info('  画蓝图 (Hualantu) v0.1.0');
  logger.info(`  服务地址: http://localhost:${PORT}`);
  logger.info('  写代码之前先画图 ✏️');
  logger.info('══════════════════════════════════════');
});

// ═══ HTTP Server 层面超时配置 ═══
// 这些值控制所有连接（包括 SSE 长连接）的底层超时行为
server.timeout = TEN_MINUTES;              // 10 分钟空闲超时（SSE 心跳 15s 间隔，远小于此值）
server.headersTimeout = TEN_MINUTES;       // 请求头接收超时
server.requestTimeout = TEN_MINUTES;       // 🔑 整个请求的超时（Node.js 18+，默认 300s 不够用）
server.keepAliveTimeout = 65 * 1000;       // keep-alive 65 秒（略大于 SSE 15s 心跳间隔）

// 禁用 socket 在 timeout 时的自动销毁，改为手动处理
server.on('timeout', (socket) => {
  // SSE 连接的超时由 keepAlive 心跳和 server.timeout 协作处理
  // 非 SSE 连接的超时通过 req/res.setTimeout 处理
  socket.destroy();
  logger.warn('Socket timeout, connection destroyed');
});
