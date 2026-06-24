# 画蓝图 (Hualantu)

> 写代码之前先画图 — Draw the blueprint before writing code.

## 这是什么

**画蓝图**是一个需求驱动的技术蓝图生成平台。当你想启动一个新项目时：

1. 在网页上描述你的需求
2. 系统帮你多轮对齐澄清
3. 先搜索有没有完整的开源项目可以直接复用
4. 如果没有，帮你构建技术框架、为每个模块选取最优开源包
5. 输出一份完整的技术蓝图（架构图 + 技术栈 + 依赖清单 + 实现路线图）

## 快速开始

```bash
# 1. 安装依赖
cd server
npm install

# 2. 配置 LLM（选一个）
# 方式A：使用本地 Ollama（推荐，免费）
#   ollama pull qwen2.5:7b
#   # 默认连接 http://localhost:11434/v1

# 方式B：使用 OpenAI
#   cp .env.example .env
#   # 编辑 .env 填入 OPENAI_API_KEY

# 3. 启动服务
npm start

# 4. 打开浏览器
# http://localhost:3000
```

## 项目结构

```
hualantu/
├── docs/          # 技术文档
├── server/        # 后端 (Express + SQLite)
├── public/        # 前端 (Vanilla JS)
├── templates/     # 预置模板
└── README.md
```

## 技术栈

| 层 | 技术 |
|----|------|
| 前端 | HTML5 + CSS3 + Vanilla JS |
| 后端 | Node.js + Express |
| 数据库 | SQLite |
| LLM | OpenAI / DeepSeek / Ollama |
| 搜索 | GitHub API + npm Registry |

## 文档

- [完整技术方案](./docs/hualantu-technical-design.md)

## 状态

🚧 MVP 开发中
