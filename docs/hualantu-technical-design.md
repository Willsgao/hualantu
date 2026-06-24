# 画蓝图 (Hualantu) · 完整技术方案

> **文档版本**：v1.0 · 最终确定版
> **创建日期**：2025-06-23
> **定位**：需求驱动的技术蓝图生成平台
> **前序项目代号**：WheelGuard → 营造(Yingzao) → 画蓝图(Hualantu)
>
> 本文档是画蓝图项目当前唯一的有效技术方案，吸收并超越了前序所有文档的讨论成果。

---

## 一、产品定义

### 1.1 一句话描述

> **画蓝图**：当你想做一个新项目时，在网页上描述你的需求，经过多轮对齐后，系统先搜索有没有现成的完整开源项目可以直接复用；如果没有，就帮你构建技术框架、为每个模块选取最合适的开源包，最终输出一份可审计、可执行的技术方案文档。

### 1.2 核心工作流

```
用户描述项目需求
  ↓
多轮需求对齐（LLM 驱动）  ← 澄清模糊点、确认技术约束
  ↓
第一层搜索：有没有完整的开源项目可以直接复用？
  ├─ 有 → 推荐适配度最高的项目，输出复用方案
  └─ 没有 → 进入第二层
              ↓
        第二层搜索：按模块选取最优开源包
        （前端框架 → 状态管理 → UI库 → 图表 → 认证 → ...）
              ↓
        输出：完整技术蓝图
        - 架构图（Mermaid/ASCII）
        - 技术栈清单
        - 依赖包列表（含版本、Stars、License、健康度）
        - 实现路线图（分阶段）
        - 风险与注意事项
```

### 1.3 产品边界

| 画蓝图做什么 | 画蓝图不做什么 |
|-------------|--------------|
| ✅ 理解项目需求并结构化 | ❌ 生成业务代码 |
| ✅ 搜索完整的开源项目复用 | ❌ 替代 Cursor/Copilot 编码 |
| ✅ 为每个模块推荐最优包 | ❌ 做实时安全漏洞扫描 |
| ✅ 输出可审计的技术蓝图文档 | ❌ 管理已有项目的依赖健康度 |
| ✅ 提供架构图和技术栈清单 | ❌ 替代团队的项目管理 |

**关键边界**：画蓝图停在"技术蓝图"层面。蓝图出来之后，开发者带着这份结构化的上下文进入 Cursor/IDE 开始编码。画蓝图是"画图纸的人"，IDE 是"施工队"。

### 1.4 使用场景

| 场景 | 描述 |
|------|------|
| **启动新项目** | "我想做一个支持多人实时协作的在线白板" |
| **技术预研** | "微服务架构下用户认证系统怎么做" |
| **原型验证** | "快速搭一个 LLM + RAG 的智能客服 MVP" |
| **技术迁移** | "把现有的 jQuery 项目迁移到 React" |
| **学习规划** | "我想学全栈开发，帮我规划一个学习项目" |

---

## 二、竞品分析

### 2.1 分析框架

采用"功能替代品 + 集成深度"双维度分析，避免仅搜索"同名产品"的方法论错误。

### 2.2 三层竞争环境

```
Layer 1: AI 编程助手 (Cursor / Copilot / Windsurf)
  能力：推荐包、对比、写代码、读项目上下文
  缺失：结构化"从需求到蓝图"的完整流程、项目级复用搜索、
        可审计的技术方案文档、多轮需求对齐

Layer 2: 技术栈推荐工具 (TechStacker / StackMind AI)
  能力：根据项目类型推荐技术栈
  缺失：无项目级开源方案搜索、无依赖包级别选型、
        无多轮需求对齐、无完整蓝图输出

Layer 3: 包对比网站 (npm-compare / bundlephobia / Openbase)
  能力：手动对比包的体积、下载量、Stars
  缺失：无 AI 推理、无上下文感知、无项目级方案
```

### 2.3 核心差异化

| 维度 | 现有竞品 | 画蓝图 |
|------|---------|--------|
| 从需求出发 | 部分支持 | **核心入口** |
| 多轮需求对齐 | 无 | **LLM 驱动的对话式对齐** |
| 项目级开源复用搜索 | 无 | **第一层搜索，优先复用** |
| 模块级包选型 | AI 助手可做但不系统 | **系统化、可追溯、有对比矩阵** |
| 输出完整技术蓝图 | 无 | **架构图 + 技术栈 + 依赖清单 + 路线图** |
| 决策可审计 | 无 | **每个推荐附带来源和理由** |

**结论**：现有工具要么解决了"推荐什么包"（AI 助手），要么解决了"对比包"（npm-compare），但没有工具解决"从需求到完整技术蓝图"这个完整流程。画蓝图填补的是**需求→蓝图**这个断点。

---

## 三、系统架构

### 3.1 架构总览

```
┌─────────────────────────────────────────────────────────────────┐
│                      画蓝图系统架构                              │
│                                                                 │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │                   前端 (Web Console)                       │  │
│  │                                                          │  │
│  │  · 需求输入面板        · 约束配置区                        │  │
│  │  · 多轮对话界面        · 蓝图流式渲染                      │  │
│  │  · 会话历史管理        · 蓝图导出 (MD/PDF)                 │  │
│  │  · 快速模板库          · 架构图可视化                      │  │
│  └──────────────────────────┬───────────────────────────────┘  │
│                             │  REST / SSE                       │
│                             ▼                                   │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │                   后端 (API Server)                        │  │
│  │                                                          │  │
│  │  ┌───────────┐  ┌───────────┐  ┌───────────────────┐    │  │
│  │  │ 会话管理   │  │ 需求解析   │  │ 蓝图生成引擎       │    │  │
│  │  │ (CRUD)    │  │ (LLM驱动) │  │ (Pipeline编排)    │    │  │
│  │  └───────────┘  └───────────┘  └───────┬───────────┘    │  │
│  │                                        │                │  │
│  │                     ┌──────────────────┴──────────────┐ │  │
│  │                     │       Pipeline Stages           │ │  │
│  │                     │                                 │ │  │
│  │     Stage 1         Stage 2         Stage 3           │ │  │
│  │  ┌──────────┐   ┌──────────┐   ┌──────────┐         │ │  │
│  │  │ 需求分析  │ → │ 项目搜索  │ → │ 包选型    │         │ │  │
│  │  │ (LLM)    │   │(GitHub API│   │(生态搜索) │         │ │  │
│  │  │          │   │ + 评估)  │   │          │         │ │  │
│  │  └──────────┘   └──────────┘   └──────────┘         │ │  │
│  │                                        │              │ │  │
│  │     Stage 4         Stage 5                          │ │  │
│  │  ┌──────────┐   ┌──────────┐                        │ │  │
│  │  │ 架构设计  │ → │ 蓝图输出  │                        │ │  │
│  │  │ (LLM)    │   │ (Markdown│                        │ │  │
│  │  │          │   │  渲染)   │                        │ │  │
│  │  └──────────┘   └──────────┘                        │ │  │
│  └──────────────────────────────────────────────────────┘  │  │
│                                                                 │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │                   数据层 (SQLite)                          │  │
│  │  · 会话 / 消息      · 方案历史                            │  │
│  │  · 包元数据缓存     · 用户偏好                              │  │
│  │  · 搜索结果缓存     · 模板库                                │  │
│  └──────────────────────────────────────────────────────────┘  │
│                                                                 │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │                   外部服务                                  │  │
│  │  · LLM Provider (OpenAI / DeepSeek / Ollama)              │  │
│  │  · GitHub API (项目搜索 + 仓库元数据)                       │  │
│  │  · npm Registry / PyPI / Go Modules (包搜索)               │  │
│  │  · Libraries.io API (包生态数据)                            │  │
│  └──────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
```

### 3.2 子系统设计

#### S1：Web Console（前端）

```
设计约束：
  - MVP 阶段纯 HTML + Vanilla JS，零构建工具依赖
  - 深色主题优先，开发者工具风格
  - SSE 流式接收蓝图生成内容
  - 响应式设计，支持移动端

核心页面：
  1. 主页（需求输入 + 蓝图输出）
  2. 会话列表侧边栏
  3. 模板库弹窗
  4. 设置面板（LLM 配置）
```

#### S2：API Server（后端）

```
设计约束：
  - Node.js + Express，轻量级
  - SQLite 持久化（MVP 零依赖）
  - SSE 流式输出蓝图内容
  - RESTful API 设计

核心端点：
  POST   /api/chat              → 提交需求，流式返回蓝图
  GET    /api/sessions          → 获取会话列表
  GET    /api/sessions/:id      → 获取会话详情
  DELETE /api/sessions/:id      → 删除会话
  POST   /api/sessions/:id/align → 多轮对齐追问
  GET    /api/config            → 获取配置状态
  POST   /api/config            → 更新 LLM 配置
  GET    /api/templates         → 获取模板库
```

#### S3：蓝图生成引擎（核心）

```
设计约束：
  - 基于 Pipeline / DAG 的阶段化执行
  - 每个阶段有明确的输入、输出、超时、错误处理
  - 阶段间通过上下文对象传递信息
  - 支持并行执行（独立搜索任务）

执行流程：
  1. RequirementAnalysis  需求结构化分析（LLM）
  2. ProjectSearch        第一层：搜索完整开源项目（GitHub API）
  3. DecisionBranch       判断分支：
     ├─ 找到可复用项目 → SkipToStage5（输出复用方案）
     └─ 未找到 → 继续
  4. ModuleBreakdown      模块拆分（LLM）
  5. PackageSearch        第二层：按模块并行搜索包（生态API + LLM评估）
  6. ArchitectureDesign   架构设计（LLM）
  7. BlueprintCompose     蓝图合成输出（Markdown 格式化）
```

---

## 四、前端交互设计

### 4.1 页面布局

采用**双栏布局**：左侧输入 + 右侧流式输出

```
┌──────────────────────────────────────────────────────────────┐
│  TopBar: 画蓝图 | 会话标题 | 🟢在线 | ⚙设置 | 📋模板         │
├──────────────────────────────────────────────────────────────┤
│                      │                                        │
│   ┌─ 输入面板 ────┐  │  ┌─ 输出面板 ─────────────────────┐  │
│   │                │  │  │                                  │  │
│   │ 项目目标 (必填) │  │  │  📋 需求分析                    │  │
│   │ ┌────────────┐ │  │  │                                  │  │
│   │ │            │ │  │  │  ## 1. 需求分析                  │  │
│   │ │  textarea  │ │  │  │  核心功能包括...                  │  │
│   │ │            │ │  │  │                                  │  │
│   │ └────────────┘ │  │  │  ## 2. 技术栈推荐                 │  │
│   │                │  │  │  | 层级 | 推荐 | 理由 | ...       │  │
│   │ ▼ 高级选项     │  │  │                                  │  │
│   │  技术栈偏好    │  │  │  ## 3. 开源依赖清单               │  │
│   │  编程语言      │  │  │  | 包名 | 用途 | Stars | ...     │  │
│   │  开发周期      │  │  │                                  │  │
│   │  团队规模      │  │  │  ## 4. 架构设计                  │  │
│   │  目标平台      │  │  │  ```mermaid                      │  │
│   │  预算限制      │  │  │  architecture TD                │  │
│   │                │  │  │  ...                              │  │
│   │ ┌────────────┐ │  │  │  ```                              │  │
│   │ │ 快速模板    │ │  │  │                                  │  │
│   │ │ · 协作白板  │ │  │  │  ## 5. 实现路线图                 │  │
│   │ │ · 日志平台  │ │  │  │  ...                              │  │
│   │ │ · 微服务认证│ │  │  │                                  │  │
│   │ └────────────┘ │  │  │  [📄 复制] [💾 导出MD]           │  │
│   │                │  │  │                                  │  │
│   │ [🚀 生成技术   │  │  │                                  │  │
│   │   蓝图]        │  │  │                                  │  │
│   └────────────────┘  │  └──────────────────────────────────┘  │
│                      │                                        │
└──────────────────────────────────────────────────────────────┘
```

### 4.2 核心交互流程

#### 主流程：生成技术蓝图

```
1. 用户填写项目目标（自然语言描述）
2. 可选：展开高级选项，配置技术约束
3. 点击"生成技术蓝图"（或 Ctrl+Enter）
4. 进入多轮对齐阶段：
   ├─ LLM 分析需求，识别模糊点
   ├─ 系统追问 1-3 个问题澄清
   └─ 用户回答，需求确定
5. 进入蓝图生成阶段（流式输出）：
   ├─ 第一阶段：搜索可复用的完整开源项目
   │   ├─ 找到 → 输出复用方案
   │   └─ 未找到 → 继续
   ├─ 第二阶段：按模块选型
   ├─ 第三阶段：架构设计
   └─ 第四阶段：输出完整蓝图 Markdown
6. 蓝图渲染完成，可复制/导出
```

#### 辅助流程

| 流程 | 描述 |
|------|------|
| **使用快速模板** | 点击模板卡片，自动填充预置需求描述 |
| **查看历史方案** | 侧边栏点击历史会话，加载完整记录 |
| **多轮对齐** | 系统追问时，在对话中直接回复 |
| **导出蓝图** | 点击导出，下载 .md 文件 |
| **配置 LLM** | 设置面板配置 API Key / Base URL / Model |

### 4.3 状态管理

```javascript
State {
  currentSessionId: string | null,   // 当前会话 ID
  isStreaming: boolean,              // 是否正在生成
  isAligning: boolean,               // 是否在对齐阶段
  outputContent: string,             // 累积的 Markdown 内容
  messages: Message[],               // 对话消息列表
  abortController: AbortController,  // 用于中断请求
}

// UI 状态驱动
isStreaming === true  → 按钮禁用 + 加载动画 + 状态徽章"生成中 🟡"
isAligning === true   → 显示追问卡片 + 等待用户输入
outputContent === ''  → 空状态占位图
currentSessionId === null → 标题"新蓝图"
```

### 4.4 UI 设计规范

| 维度 | 规范 |
|------|------|
| **风格** | 开发者工具风格：深色主题、高信息密度、低视觉噪音 |
| **配色** | 主背景 `#0d1117`，卡片 `#161b22`，边框 `#30363d`，强调色 `#58a6ff` |
| **字体** | 系统字体栈 + `JetBrains Mono`（代码块） |
| **圆角** | `6px`（小元素）/ `8px`（卡片面板） |
| **动效** | `0.2s ease` 过渡；`fadeIn + translateY` 入场动画 |
| **主题** | 支持深色/浅色切换，偏好存入 `localStorage` |

### 4.5 前端技术栈

| 层 | MVP 方案 | v0.5+ 升级 |
|----|---------|-----------|
| 页面结构 | 纯 HTML5 + CSS3 + Vanilla JS | React + Vite |
| Markdown 渲染 | 轻量自实现渲染器 | 同左，增加 Mermaid 图表渲染 |
| 流式请求 | Fetch API + ReadableStream SSE | 同左 |
| 数据持久化 | 后端 SQLite → REST API | 同左 |
| 代码高亮 | highlight.js（CDN） | Prism.js（打包） |

### 4.6 流式输出渲染策略

```
每次收到 LLM delta chunk →
  追加到累积内容 →
  全量重新渲染 Markdown →
  自动 scrollTo(bottom)

生成完成后：
  加载动画消失 →
  状态栏"完成 🟢" →
  代码块附加 [📋 复制] 按钮 →
  顶部显示 [📄 复制全部] [💾 导出 MD] 操作
```

---

## 五、后端设计

### 5.1 API 设计

#### POST /api/chat（核心端点）

```
请求：
{
  "sessionId": string | null,   // null = 新会话
  "message": string,             // 项目目标描述
  "constraints": {
    "techPreference": "fullstack" | "frontend" | "backend" | "mobile" | "ai" | "cloud",
    "language": "typescript" | "python" | "go" | "java" | "rust" | "csharp",
    "timeline": "prototype" | "mvp" | "full" | "enterprise",
    "teamSize": "solo" | "2-3" | "4-8" | "10+",
    "platform": "web" | "mobile" | "desktop" | "cli" | "embedded",
    "budget": "zero" | "low" | "medium" | "high",
    "notes": string
  }
}

响应（SSE 流）：
data: {"type":"status","stage":"align","content":"正在分析需求..."}
data: {"type":"question","content":"你的白板应用预估同时在线人数是多少？"}
...用户回答后...
data: {"type":"status","stage":"search","content":"正在搜索开源项目..."}
data: {"type":"status","stage":"analyze","content":"正在评估模块方案..."}
data: {"type":"content","content":"## 1. 需求分析\n..."}
data: {"type":"content","content":"## 2. 技术栈推荐\n..."}
...
data: {"type":"done","sessionId":"abc123"}
```

#### 其他端点

| 端点 | 方法 | 说明 |
|------|------|------|
| `/api/sessions` | GET | 获取会话列表 |
| `/api/sessions/:id` | GET | 获取会话详情（含消息） |
| `/api/sessions/:id` | DELETE | 删除会话 |
| `/api/sessions/:id/align` | POST | 回复对齐追问 |
| `/api/config` | GET | 获取 LLM 配置状态 |
| `/api/config` | POST | 更新 LLM 配置 |
| `/api/templates` | GET | 获取预置模板列表 |

### 5.2 蓝图生成引擎（Pipeline Engine）

引擎采用 DAG（有向无环图）编排，每个 Stages 是独立节点：

```
                    ┌──────────────┐
                    │  Stage 1     │
                    │  需求分析    │
                    │  (LLM)       │
                    └──────┬───────┘
                           │
                    ┌──────▼───────┐
                    │  Stage 2     │
                    │  项目搜索    │
                    │  (GitHub API)│
                    └──────┬───────┘
                           │
                    ┌──────▼───────┐
                    │  Decision    │
                    │  分支判断    │
                    └──┬───────┬──┘
                       │       │
              找到项目 │       │ 未找到
                       │       │
              ┌────────▼──┐  ┌─▼─────────────┐
              │ Stage 5B  │  │  Stage 3       │
              │ 复用方案   │  │  模块拆分      │
              │ (LLM)     │  │  (LLM)         │
              └───────────┘  └──────┬─────────┘
                                    │
                             ┌──────▼─────────┐
                             │  Stage 4       │
                             │  包选型         │
                             │  (并行搜索)    │
                             │  ┌──────────┐  │
                             │  │npm search│  │
                             │  ├──────────┤  │
                             │  │PyPI search│  │
                             │  ├──────────┤  │
                             │  │LLM评估   │  │
                             │  └──────────┘  │
                             └──────┬─────────┘
                                    │
                             ┌──────▼─────────┐
                             │  Stage 5A      │
                             │  架构设计+输出  │
                             │  (LLM)         │
                             └────────────────┘
```

#### Pipeline Engine 核心设计

```javascript
class PipelineEngine {
  constructor(stages, context) {
    this.stages = stages;     // Stage 定义数组
    this.context = context;   // 共享上下文对象
    this.hooks = {};          // 钩子函数（日志、进度回调）
  }

  async execute() {
    for (const stage of this.stages) {
      // 1. 检查条件（支持 skip / dynamic branch）
      if (stage.condition && !stage.condition(this.context)) continue;

      // 2. 触发 before hook（进度通知）
      this.trigger('beforeStage', stage);

      // 3. 执行阶段
      const result = await stage.execute(this.context);

      // 4. 合并结果到上下文
      Object.assign(this.context, result);

      // 5. 触发 after hook
      this.trigger('afterStage', stage, result);

      // 6. 动态路由（DecisionBranch）
      if (stage.nextStage) {
        const next = stage.nextStage(this.context);
        // 跳转到指定阶段
      }
    }
    return this.context;
  }
}
```

### 5.3 两层级搜索系统

#### 第一层：项目级搜索（GitHub）

```
搜索策略：
1. 关键词提取：从需求分析结果中提取核心关键词
2. 多组合搜索：
   - "{keyword} github"
   - "{keyword} open source"
   - "{keyword} starter kit"
   - "{keyword} boilerplate"
   - "awesome {keyword}"
3. 结果过滤：
   - Stars ≥ 50
   - 最近 6 个月有更新
   - License 允许商用
4. LLM 评估适配度：
   - 功能覆盖度（0-100%）
   - 技术栈匹配度
   - 可扩展性
   - 最近更新活跃度
5. 决策阈值：
   - 适配度 ≥ 80% → 推荐复用 + 给出改造方案
   - 适配度 50-79% → 列出但不推荐，继续包级选型
   - 适配度 < 50% → 忽略，继续包级选型
```

#### 第二层：包级选型

```
搜索策略（按模块并行）：
阶段1：关键词映射
  需求模块 → 技术关键词 → 生态搜索查询

阶段2：多源并行搜索
  每个模块同时查询：
  - npm registry / PyPI / Go modules
  - GitHub 仓库（Stars/Forks/Issues）
  - Libraries.io（元数据聚合）

阶段3：评估与排序
  对每个候选包计算多维得分：
  - 社区健康度 (40%)：Stars、活跃贡献者、Issue 处理速度
  - 技术适配度 (30%)：与项目技术栈兼容性
  - 维护活跃度 (20%)：最近发布时间、Commit 频率
  - 文档质量   (10%)：README 完整性、示例代码、API 文档

阶段4：LLM 二次验证
  对 Top 3 候选包做语义验证：
  - 功能是否真正匹配模块诉求
  - 是否有已知坑点
  - 社区讨论中的常见问题
```

### 5.4 LLM 输出格式约定

蓝图输出使用约定的 Markdown 结构，前端渲染一致性：

```markdown
# {项目名称} · 技术蓝图

## 1. 需求分析
### 1.1 项目概述
### 1.2 核心功能拆解
### 1.3 非功能性需求

## 2. 技术栈总览
| 层级 | 推荐方案 | 版本 | 备选方案 | 推荐理由 |
|------|---------|------|---------|---------|
| 前端框架 | React 18 | ... | Vue 3 | ... |
| 状态管理 | Zustand | ... | Jotai | ... |
| ... | ... | ... | ... | ... |

## 3. 依赖包清单
| 包名 | 用途 | Stars | License | 健康度 | 风险提示 |
|------|------|-------|---------|--------|---------|

## 4. 系统架构
```mermaid
architecture-beta
  ...
```
[文字说明]

## 5. 核心模块实现方案
### 5.1 {模块A}
（技术方案 + 关键代码示例）
### 5.2 {模块B}
...

## 6. 开发路线图
| 阶段 | 目标 | 预估周期 | 关键交付物 |
|------|------|---------|-----------|

## 7. 复用方案（如适用）
（完整开源项目复用说明 + 改造清单）

## 8. 风险与注意事项

## 9. 附录：参考资源
```

---

## 六、数据层设计

### 6.1 SQLite 表结构 (MVP)

```sql
-- 会话表
CREATE TABLE sessions (
    id          TEXT PRIMARY KEY,          -- UUID
    title       TEXT NOT NULL,             -- 自动从需求中提取
    status      TEXT DEFAULT 'active',     -- active / archived
    created_at  TEXT DEFAULT (datetime('now')),
    updated_at  TEXT DEFAULT (datetime('now'))
);

-- 消息表（含需求输入、对齐问答、蓝图输出）
CREATE TABLE messages (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id  TEXT NOT NULL REFERENCES sessions(id),
    role        TEXT NOT NULL,             -- user / assistant / system
    type        TEXT NOT NULL DEFAULT 'message',
    -- 可选值：message(普通消息) / question(对齐追问) / blueprint(蓝图内容) / status(状态更新)
    content     TEXT NOT NULL,
    metadata    TEXT,                      -- JSON：约束配置、搜索参数等
    created_at  TEXT DEFAULT (datetime('now'))
);

CREATE INDEX idx_messages_session ON messages(session_id, created_at);

-- 蓝图方案表（完整蓝图的结构化存储）
CREATE TABLE blueprints (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id  TEXT NOT NULL REFERENCES sessions(id),
    title       TEXT,
    tech_stack  TEXT,                      -- JSON: [{layer, choice, alternative, reason}]
    packages    TEXT,                      -- JSON: [{name, ecosystem, version, stars, license, health}]
    architecture_mermaid TEXT,             -- Mermaid/Markdown 架构图源码
    roadmap_json TEXT,                     -- JSON: [{phase, goal, timeline, deliverables}]
    risks       TEXT,                      -- JSON: [{risk, severity, mitigation}]
    raw_markdown TEXT,                     -- 完整 Markdown 原文
    created_at  TEXT DEFAULT (datetime('now'))
);

CREATE INDEX idx_blueprints_session ON blueprints(session_id);

-- 包元数据缓存表（减少重复 API 调用）
CREATE TABLE pkg_cache (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    ecosystem   TEXT NOT NULL,             -- npm / pypi / go
    pkg_name    TEXT NOT NULL,
    gh_repo     TEXT,                      -- GitHub owner/repo
    stars       INTEGER,
    issues_open INTEGER,
    last_commit TEXT,
    last_release TEXT,
    license     TEXT,
    health_score REAL,                     -- 0-1
    summary     TEXT,                      -- LLM 摘要
    crawled_at  TEXT DEFAULT (datetime('now')),
    expires_at  TEXT,                      -- 7天后过期
    UNIQUE(ecosystem, pkg_name)
);

CREATE INDEX idx_pkg_cache_name ON pkg_cache(ecosystem, pkg_name);

-- 用户配置表
CREATE TABLE config (
    key         TEXT PRIMARY KEY,
    value       TEXT NOT NULL,             -- JSON
    updated_at  TEXT DEFAULT (datetime('now'))
);

-- 预置数据：LLM 默认配置
INSERT INTO config (key, value) VALUES
    ('llm_provider', '"ollama"'),
    ('llm_model', '"qwen2.5:7b"'),
    ('llm_base_url', '"http://localhost:11434/v1"');
```

### 6.2 缓存策略

| 数据类型 | 缓存时长 | 刷新策略 | 降级策略 |
|---------|---------|---------|---------|
| 包元数据 (pkg_cache) | 7 天 | 过期后懒刷新 | 返回过期数据 + stale 标记 |
| 搜索结果 | 24 小时 | 过期后懒刷新 | 返回过期结果 + 提示 |
| LLM 配置 | 永久 | 用户手动更新 | — |
| 会话/消息/蓝图 | 永久 | 无 | — |
| 模板库 | 本地文件 | 版本发布时更新 | — |

---

## 七、安全设计（MVP 基础）

| 维度 | MVP 措施 | 说明 |
|------|---------|------|
| **LLM API Key** | 本地存储 + 用户自备 | 不经过画蓝图服务器中转 |
| **输入长度** | 最大 5000 字符 | 防止恶意超长输入 |
| **速率限制** | 每 IP 10 请求/分钟 | 后端中间件 |
| **GitHub Token** | 可选，用户自备 | 提升 API Rate Limit 5000→5000 req/h |
| **XSS 防护** | 输出 HTML 转义 | Markdown 渲染时处理 |

---

## 八、可复用技术资产

### 8.1 自研资产

| 项目 | 能力 | 在画蓝图中的角色 |
|------|------|----------------|
| **RAGFlow** | 通用 RAG 平台 | v1.0 引入：增强技术方案生成的文档检索能力 |
| **harnessloop** | Agent 编排框架 | v1.0 引入：替代简单 Pipeline 引擎，支持复杂编排 |
| **MarkItDown** | 多格式转 Markdown | GitHub README 标准化，供 LLM 评估 |
| **Headroom** | 上下文压缩 | 压缩长 README，降低 LLM 调用成本 |

### 8.2 外部参考

| 项目 | 参考价值 |
|------|---------|
| **npm-compare.com** | 包对比 UI 参考 |
| **bundlephobia.com** | 包体积数据展示 |
| **TechStacker.app** | 技术栈推荐交互参考 |
| **Cursor MCP 协议** | 未来集成 AI 助手的协议实现参考 |

---

## 九、开发路线图

### 9.1 总体路线

| 阶段 | 目标 | 周期 | 技术栈 | 交付物 |
|------|------|------|--------|--------|
| **MVP** | 核心流程跑通 | 4-6 周 | Node.js + Express + SQLite + Vanilla JS | Web Console + 蓝图生成引擎 |
| **v0.3** | 多轮对齐 + 项目搜索 | 3 周 | 同上 | 优化了对齐体验 + GitHub 项目搜索集成 |
| **v0.5** | 包选型增强 + 模板库 | 3 周 | + npm/PyPI API | 35+ 模板 + 生态搜索 |
| **v0.8** | 多生态 + 数据看板 | 4 周 | + React 前端迁移 | PyPI/Go 支持 |
| **v1.0** | 生产级 + MCP 集成 | 4 周 | + harnessloop + RAGFlow | 可接入 Cursor |

### 9.2 MVP 范围明细

**包含**：
- ✅ 单文件 Web Console（HTML + CSS + JS）
- ✅ 需求输入 + 高级约束配置
- ✅ SSE 流式蓝图生成
- ✅ 5 阶段 Pipeline 引擎
- ✅ LLM 多轮需求对齐
- ✅ GitHub API 项目搜索（第一层）
- ✅ npm 包搜索 + LLM 评估（第二层）
- ✅ Markdown 蓝图渲染 + 代码高亮
- ✅ 蓝图复制 / 导出 .md
- ✅ 会话创建 / 查看 / 删除
- ✅ SQLite 持久化
- ✅ 5 个快速模板
- ✅ 支持 OpenAI / DeepSeek / Ollama

**不包含**：
- ❌ PyPI / Go modules 包搜索
- ❌ Mermaid 图表渲染（v0.3）
- ❌ PDF 导出（v0.5）
- ❌ React 前端（v0.8）
- ❌ MCP 集成（v1.0）
- ❌ 用户系统
- ❌ RAGFlow / harnessloop 集成

### 9.3 MVP 开发任务拆解

```
Phase 1：项目基础（1 周）
├── 初始化 Node.js 项目 + Express 框架
├── SQLite 数据库初始化 + 迁移脚本
├── 基础 REST API（会话 CRUD）
├── LLM Provider 抽象层（OpenAI / Ollama 兼容）
└── 配置管理（config 表 + API 端点）

Phase 2：蓝图引擎（2 周）
├── Pipeline Engine 核心实现
├── Stage 1：需求分析（LLM prompt 工程）
├── Stage 2：项目搜索（GitHub API 封装）
├── Stage 3/4：模块拆分 + 包选型
├── Stage 5：蓝图合成（Markdown 模板）
├── 两层级搜索系统
└── SSE 流式输出 + 分段状态通知

Phase 3：前端界面（2 周）
├── 页面布局（双栏 + 响应式）
├── 输入面板（需求 + 约束配置）
├── 流式输出渲染器（Markdown + 代码高亮）
├── 会话管理侧边栏
├── 快速模板卡片
├── 复制/导出功能
└── 深色/浅色主题切换

Phase 4：集成联调 + 测试（1 周）
├── 前后端 SSE 联调
├── 多轮对齐交互测试
├── 搜索系统集成测试
├── 错误处理 + 边界情况
├── 启动脚本 + README
└── 部署文档
```

---

## 十、风险评估

| # | 风险 | 概率 | 影响 | 缓解策略 |
|---|------|------|------|---------|
| R1 | LLM 输出格式不稳定，渲染崩坏 | 高 | 中 | System Prompt 严格约束 + 渲染器容错处理 + 兜底纯文本展示 |
| R2 | GitHub API Rate Limit 触发 | 高 | 中 | 用户自备 Token + 缓存机制 + 降级为仅包名搜索 |
| R3 | 长尾项目搜索无结果 | 中 | 中 | 多关键词组合搜索 + 降级为包级选型 + 人工提示 |
| R4 | LLM 服务不可用 | 低 | 高 | 多 Provider 支持 + 本地 Ollama 兜底 |
| R5 | 包选型推荐偏差大 | 中 | 中 | 多维评分而非单维度 + LLM 二次验证 + 用户反馈闭环 |
| R6 | MVP 功能过于复杂交付延迟 | 中 | 高 | 严格 MVP 范围控制 + 分 Phase 迭代 |

---

## 十一、成功指标

| 指标 | MVP 目标 | v1.0 目标 | 度量方式 |
|------|---------|----------|---------|
| 蓝图生成成功率 | > 90% | > 95% | 服务器日志 |
| 平均蓝图生成时间 | < 60s | < 30s | 服务器埋点 |
| 多轮对齐收敛轮次 | ≤ 3 轮 | ≤ 2 轮 | 会话消息统计 |
| 项目搜索命中率 | > 60% | > 75% | 搜索日志 |
| 蓝图导出率 | > 40% | > 60% | 导出按钮点击统计 |
| 生成蓝图的实用性评分 | — | > 4.0/5 | 用户反馈 |

---

## 十二、技术栈总览

| 层 | MVP 选择 | 理由 |
|----|---------|------|
| **前端** | Vanilla JS (ES2020+) + CSS3 + HTML5 | 零构建工具依赖，浏览器直接打开 |
| **Markdown 渲染** | 自实现轻量渲染器 | 仅需处理标准 Markdown，避免重型库 |
| **代码高亮** | highlight.js (CDN) | 轻量，支持 190+ 语言 |
| **后端运行时** | Node.js 20+ LTS | 统一技术栈，生态丰富 |
| **后端框架** | Express.js | 成熟稳定，SSE 支持简单 |
| **数据库** | SQLite (better-sqlite3) | 零配置，本地部署，够用 |
| **LLM SDK** | 自封装抽象层 | 兼容 OpenAI / DeepSeek / Ollama |
| **包管理** | npm | MVP 仅支持 npm 生态 |
| **搜索** | GitHub REST API + npm Registry API | 免费，文档完善 |
| **项目结构** | Monolithic（单仓库） | MVP 保持简单 |

### 项目目录结构 (MVP)

```
hualantu/
├── docs/
│   └── hualantu-technical-design.md   ← 本文档
├── server/
│   ├── index.js           # Express 入口
│   ├── routes/
│   │   ├── chat.js        # /api/chat (SSE 蓝图生成)
│   │   ├── sessions.js    # /api/sessions (会话 CRUD)
│   │   ├── config.js      # /api/config (LLM 配置)
│   │   └── templates.js   # /api/templates (模板库)
│   ├── engine/
│   │   ├── pipeline.js    # Pipeline Engine 核心
│   │   ├── stages/
│   │   │   ├── requirement.js    # Stage 1: 需求分析
│   │   │   ├── project-search.js # Stage 2: 项目搜索
│   │   │   ├── module-break.js   # Stage 3: 模块拆分
│   │   │   ├── package-select.js # Stage 4: 包选型
│   │   │   └── blueprint.js      # Stage 5: 蓝图合成
│   │   └── search/
│   │       ├── github.js   # GitHub API 封装
│   │       ├── npm.js      # npm Registry 封装
│   │       └── evaluator.js # LLM 评估器
│   ├── llm/
│   │   ├── provider.js     # LLM Provider 抽象层
│   │   ├── openai.js       # OpenAI 适配器
│   │   ├── deepseek.js     # DeepSeek 适配器
│   │   └── ollama.js       # Ollama 适配器
│   ├── db/
│   │   ├── schema.sql      # 数据库 DDL
│   │   ├── migrate.js      # 迁移脚本
│   │   └── queries.js      # 查询封装
│   └── utils/
│       ├── logger.js       # 日志
│       ├── cache.js        # 缓存工具
│       └── sse.js          # SSE 响应辅助
├── public/
│   ├── index.html          # Web Console 入口
│   ├── css/
│   │   ├── main.css        # 主样式
│   │   ├── dark.css        # 深色主题
│   │   └── light.css       # 浅色主题
│   ├── js/
│   │   ├── app.js          # 应用入口
│   │   ├── chat.js         # 对话管理
│   │   ├── renderer.js     # Markdown 渲染器
│   │   ├── session.js      # 会话管理
│   │   └── utils.js        # 工具函数
│   └── assets/
│       └── favicon.svg
├── templates/              # 预置模板 JSON
│   ├── collab-whiteboard.json
│   ├── log-platform.json
│   ├── microservice-auth.json
│   ├── ai-chatbot.json
│   └── data-pipeline.json
├── package.json
├── .env.example
└── README.md
```

---

## 十三、总结

画蓝图是一个**真实需求驱动**的项目：

1. **需求真实**：每个开发者启动新项目时，都面临"怎么选技术栈、用哪些包"的问题。现有工具（AI 助手、包对比网站）只解决了片段，没有解决完整流程。

2. **直接竞品空白**：不存在"从需求到完整技术蓝图"的端到端工具。

3. **先服务自己**：作者自身就是第一用户。每次启动新项目，画蓝图就是第一站。

4. **产品边界清晰**：停在蓝图层面，不替代 IDE，不与 AI 助手竞争。画蓝图输出的是 Cursor 需要的上下文。

5. **技术可行**：核心依赖 GitHub API + LLM + npm Registry，无技术瓶颈。MVP 单栈 Node.js 快速验证。

### 下一步行动

1. 在 `F:\wills\my_softwares\hualantu\` 下创建项目结构
2. 实现 MVP Phase 1：项目基础（Express + SQLite + LLM 抽象层）
3. 实现 MVP Phase 2：蓝图生成引擎
4. 实现 MVP Phase 3：Web Console 前端
5. 先用画蓝图为自己的下一个真实项目生成技术蓝图

---

> **文档结束**
>
> 画蓝图 (Hualantu) — 写代码之前先画图。
