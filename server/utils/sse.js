/**
 * SSE (Server-Sent Events) utilities
 * 用于流式输出蓝图生成进度和内容
 */

function setupSSE(res) {
  // 🔑 关键：立即发送 SSE 响应头，停止 Node.js headersTimeout 倒计时
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  let closed = false;

  // 🔑 立即发送一个初始事件（心跳/握手），确认连接已建立
  res.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);

  // Send keep-alive every 15s to prevent server.timeout（15s < 65s keepAliveTimeout）
  const keepAlive = setInterval(() => {
    if (!closed) {
      try {
        res.write(':keepalive\n\n');
      } catch {
        // 连接已断开（客户端关闭/网络问题），安全忽略
        closed = true;
        clearInterval(keepAlive);
      }
    }
  }, 15000);

  res.on('close', () => {
    closed = true;
    clearInterval(keepAlive);
  });

  res.on('error', () => {
    closed = true;
    clearInterval(keepAlive);
  });

  return {
    /**
     * 发送 SSE 事件
     */
    send: (data) => {
      if (closed) return;
      try {
        res.write(`data: ${JSON.stringify(data)}\n\n`);
      } catch {
        closed = true;
        clearInterval(keepAlive);
      }
    },
    /**
     * 发送完成事件并关闭连接
     */
    done: (data) => {
      if (closed) return;
      try {
        res.write(`data: ${JSON.stringify({ type: 'done', ...data })}\n\n`);
        res.end();
      } catch {
        // 连接已断开
      }
      closed = true;
      clearInterval(keepAlive);
    },
    /**
     * 发送错误事件并关闭连接
     */
    error: (message) => {
      if (closed) return;
      try {
        res.write(`data: ${JSON.stringify({ type: 'error', content: message })}\n\n`);
        res.end();
      } catch {
        // 连接已断开
      }
      closed = true;
      clearInterval(keepAlive);
    },
  };
}

module.exports = { setupSSE };
