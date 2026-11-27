# pi-bigcat-language

<p align="center">
  <strong>终端里的双向无痛翻译 &amp; 边写代码边学外语扩展。</strong><br />
  面向 <a href="https://github.com/can1357/oh-my-pi">omp</a> / <a href="https://pi.dev">pi</a>：输入中文时上方实时预览英文并 0ms 发给模型，实时翻译模型的 thinking 思考过程与最终回复，支持 DeepSeek / 本地 LM Studio 等独立 OpenAI 兼容接口（内置腾讯 Hy-MT3 专项优化），同时保留写作纠错与 FSRS 记忆闪卡。
</p>

<p align="center">
  <a href="https://github.com/chuyuan-li/pi-bigcat-language/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/chuyuan-li/pi-bigcat-language/ci.yml?branch=main&label=CI" alt="CI" /></a>
  <a href="https://github.com/chuyuan-li/pi-bigcat-language/blob/main/LICENSE"><img src="https://img.shields.io/github/license/chuyuan-li/pi-bigcat-language" alt="license" /></a>
  <a href="https://github.com/chuyuan-li/pi-bigcat-language"><img src="https://img.shields.io/github/stars/chuyuan-li/pi-bigcat-language" alt="stars" /></a>
</p>

<p align="center">
  <a href="README.md">English</a> · 简体中文
</p>

> 基于 [mackt/pi-language-tutor](https://github.com/mackt/pi-language-tutor) Fork 并深度增强。已在 **omp 19.2.1** 与 **Pi 1.0.0** 上实测验证。

## 安装指南

### Oh My Pi（`omp` 19+，推荐）

克隆仓库、安装依赖并通过官方命令软链挂载到 `omp`（修改代码后在 `omp` 内执行 `/reload` 即可热重载）：

```sh
git clone https://github.com/chuyuan-li/pi-bigcat-language.git
cd pi-bigcat-language
npm install
omp plugin link "$(pwd)"
omp plugin doctor
```

### Pi（`pi` 1.0+）

直接通过 GitHub 安装：

```sh
pi install git:github.com/chuyuan-li/pi-bigcat-language
```

或克隆后软链到 Pi 全局扩展目录（`/reload` 热重载）：

```sh
git clone https://github.com/chuyuan-li/pi-bigcat-language.git
cd pi-bigcat-language && npm install
ln -s "$(pwd)" ~/.pi/agent/extensions/pi-bigcat-language
```

默认配置开箱即用（学习语言 `en`，母语 `zh-CN`）。在会话中输入 `/lang` 即可打开分组交互设置菜单，或直接运行 `/lang native ja` 切换语言。

## 核心功能

### ⇄ 中文输入转英文 & 实时预览

让你用**母语（中文）**自然表达需求，同时让编码模型全程接收干净的**英文** prompt：

- **`/lang input preview`**（别名 `/lang input on`）：在输入框打中文停顿约 450ms 后，编辑器正上方弹出高亮预览条（`┃ ⇄ 英文预览`）；按下 **Enter** 时 **0ms 复用缓存**直接发给模型，并在上方留一条极简 `│ ⇄ 原文` 对照，主模型收到的始终是英文。
- **`/lang input submit`**：仅在按下 Enter 发送时翻译（适合使用按量计费的云端 API）。
- 自动放行斜杠命令（`/lang`、`/reload`）、Shell 命令（`!`）与英文输入；完整保留 `@文件路径`、绝对路径（`/Users/...`）、URL 和代码块不翻译。

### 🌐 双语回复卡片 & 实时 Thinking 思考译文

- **回复翻译**：按 `alt+t`（macOS：`⌥T`）或 `/translate` 手动翻译，或开启 `/lang auto on` 自动翻译每轮最终回复；通过 `/lang style bilingual | translated` 自由切换沉浸式双语对照或纯译文。
- **Thinking 思考翻译**：支持 `/lang thinking final`（仅译最终回复附带的思考）、`/lang thinking all`（每轮思考都译，含中间调用工具轮次）以及手动 `/translate thinking`，纯翻译不附带语法讲解。
  - 在 **`omp`** 下监听流式 `thinking_end`：每段思考一结束即刻在柔和圆角面板（`💭 思考译文`）中实时呈现，整轮结束后自动落盘为 `omp` 原生 Markdown 渲染的永久卡片（附带模型与耗时角标，绝不触发多余轮次，也不污染主模型上下文）。
  - 自动翻译会智能跳过本身已是母语的回复或思考（如英文思考 + 中文回复时，只译思考、不重复翻译中文正文）。

<img src="https://raw.githubusercontent.com/mackt/pi-language-tutor/main/docs/bilingual-card.png" width="720" alt="双语卡片：每个英文段落后跟中文译文" />

### ⚡ 独立 OpenAI 兼容 API & 腾讯 Hy-MT3 专项优化

扩展默认复用宿主 `omp`/`pi` 的模型。如果想把翻译路由到独立便宜 API 或本地 LM Studio（不污染宿主模型列表），直接运行 `/lang api` 打开配置向导（内置 **DeepSeek**、支持 `GET /v1/models` 自动发现的 **LM Studio** / **Ollama** 模板与一键连通测速），或一行命令配置：

```text
/lang api set deepseek https://api.deepseek.com/v1 deepseek-chat $DEEPSEEK_API_KEY
/lang api set lmstudio http://127.0.0.1:1234/v1 hy-mt3-1.8b
/lang api test
/lang api host
```

- **安全密钥**：支持明文 Key、`$ENV_VAR` / `${ENV_VAR}` 环境变量引用，本地服务支持留空免鉴权。
- **本地推理模型兜底**：自动剥离本地模型输出的 `<think>...</think>` 标签。
- **腾讯 Hy-MT3 系列自动路由**：当选中 Hy-MT3 系列模型（`hy-mt3-1.8b`、`Hy-MT3-7B`、`Hy-MT3-30B-A3B` 及 FP8/GGUF 变体）时，自动切换至 [Hy-MT3 官方提示词体系](https://huggingface.co/tencent/Hy-MT3-1.8B-FP8)（完整语种全称、官方 `Delimiters` 分隔符多段对齐替代脆弱 JSON、6000 字符上下文保护以及官方推荐解码参数）；其他模型保持默认提示词。

### ✏ Writing check & Writing tutor

- **Writing check**：当 `Translate input` 关闭且你用外语提问时，后台圆角面板用母语指出拼写、语法与表达问题并给出地道改法，不阻塞主 Agent。
- **Writing tutor**：当 `Translate input` 关闭且你用母语提问时，教你目标语言的地道整句表达、关键词汇与语法结构。

<img src="https://raw.githubusercontent.com/mackt/pi-language-tutor/main/docs/writing-check.png" width="720" alt="Writing check 面板：agent 继续工作时，用母语解释每处错误" />

### 🗂 记忆卡片

Writing tutor 教过的词汇会自动保存到 `~/.pi/agent/flashcards.json`。运行 `/flashcards` 即可用 FSRS 间隔重复算法进行类 Anki 复习。

## 快速上手

### 推荐配置：本地 LM Studio（`hy-mt3-1.8b`）零成本全链路方案

如果你本机运行 [LM Studio](https://lmstudio.ai/) 并加载了 `hy-mt3-1.8b`（实测单次 ~170ms，零 API 费用）：

```text
/lang api set lmstudio http://127.0.0.1:1234/v1 hy-mt3-1.8b
/lang api test
/lang check off
/lang input preview
/lang auto on
/lang thinking all
```

现在直接在输入框打中文——停顿半秒上方即出现英文预览，回车 0ms 发出纯英文给主编码模型；模型思考时实时看到每段中文思考译文，结束后获得原生 Markdown 渲染的双语卡片。

### 备选：DeepSeek 官方 API 或宿主模型

```text
# 使用 DeepSeek 官方 API（自动读取环境变量 DEEPSEEK_API_KEY）
/lang api set deepseek https://api.deepseek.com/v1 deepseek-chat $DEEPSEEK_API_KEY
/lang api test

# 随时切回 omp/pi 宿主模型
/lang api host
```

## 设计原则

|                        |                                                                                                      |
| ---------------------- | ---------------------------------------------------------------------------------------------------- |
| **绝不阻塞**           | 写作检查与翻译异步执行；输入翻译超时或异常时自动回退原文发送，绝不卡死输入。                         |
| **绝不污染对话上下文** | 翻译卡片仅在终端展示（`excludeFromContext` + `context` 过滤），不会发回主模型，零上下文消耗。        |
| **原生 Markdown 体验** | `omp` 永久卡片走原生 Markdown 管线（代码高亮、表格、粗体、按词折行）；实时面板使用零依赖现代圆角框。 |
| **成本完全可控**       | 默认复用宿主模型，也可用 `/lang api` 随时切到本地 LM Studio 或便宜的 OpenAI 兼容接口。               |

## 设置与命令

输入 `/lang` 打开分组交互菜单（`↑↓` 移动 · `Enter`/`Space`/`←→` 切换 · `Esc`/`q` 关闭），或直接使用命令：

| 命令                                                | 作用                                                                                         |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `/translate` 或 `alt+t`                             | 翻译上一条 assistant 回复（若已开启 thinking，同步翻译思考过程）                             |
| `/translate thinking`                               | 手动仅翻译上一条 assistant 的 thinking 思考过程                                              |
| `/flashcards`                                       | 复习 Writing tutor 自动捕获的记忆卡片                                                        |
| `/lang`                                             | 分组交互式设置菜单                                                                           |
| `/lang check off` \| `on` \| `context`              | 检查与辅导模式（`context` 能看到会话；`/lang on`/`off` 仍可用）                              |
| `/lang tutor on` \| `off`                           | 单独开关写作辅导                                                                             |
| `/lang input off` \| `submit` \| `preview`          | 母语输入转英文发给模型（`preview` 打字时上方实时预览英文并 0ms 复用发送；`on` 同 `preview`） |
| `/lang auto on` \| `off`                            | 自动翻译每轮最终回复                                                                         |
| `/lang thinking off` \| `final` \| `all`            | 自动翻译 thinking（纯翻译：`final` 仅最终回复，`all` 包含中间轮）                            |
| `/lang style bilingual` \| `translated`             | 回复译文样式：双语对照 / 仅译文                                                              |
| `/lang native <code>`                               | 母语——译文与讲解语言（`zh-CN`、`ja`…）                                                       |
| `/lang learning <code>`                             | 正在练习的语言（`en`、`fr`…）                                                                |
| `/lang api`                                         | 打开独立 API 配置向导（DeepSeek、LM Studio、Ollama、自定义、测速）                           |
| `/lang api host` \| `<name>`                        | 在宿主 `omp`/`pi` 模型与已保存的独立 API 之间切换                                            |
| `/lang api set <name> <baseUrl> <model> [apiKey]`   | 保存并启用 OpenAI 兼容接口（Key 支持 `$ENV_VAR` 引用环境变量）                               |
| `/lang api test [name]` / `/lang api remove <name>` | 测试接口连通性与延迟，或删除已保存的接口                                                     |
| `/lang model [model]`                               | 宿主 `omp`/`pi` 模型覆盖（`default` 跟随会话模型）                                           |
| `/lang context on` \| `off`                         | 宿主模型翻译时携带完整会话上下文（默认关闭）                                                 |

## 配置文件

配置持久化在 `~/.pi/agent/language-learn.json`：

```json
{
  "learning": "en",
  "native": "zh-CN",
  "check": "off",
  "tutor": true,
  "inputTranslate": "preview",
  "auto": true,
  "thinking": "all",
  "style": "bilingual",
  "context": false,
  "activeEndpoint": "lmstudio",
  "endpoints": {
    "deepseek": {
      "baseUrl": "https://api.deepseek.com/v1",
      "apiKey": "$DEEPSEEK_API_KEY",
      "model": "deepseek-chat",
      "stripThinking": true
    },
    "lmstudio": {
      "baseUrl": "http://127.0.0.1:1234/v1",
      "model": "hy-mt3-1.8b",
      "stripThinking": true
    }
  }
}
```

记忆卡片保存在 `~/.pi/agent/flashcards.json`；复习数量限制和 FSRS 目标记忆保留率保存在 `~/.pi/agent/flashcards-settings.json`。

## 开发与验证

```sh
npm install
npm run check      # TypeScript 类型检查
npm test           # Vitest 单元测试与集成测试
npm run lint       # oxlint
npm run fmt:check  # oxfmt 格式检查
```

开发规范见 [AGENTS.md](AGENTS.md)，上游进阶说明见 [docs/advanced.zh-CN.md](docs/advanced.zh-CN.md) 与 [docs/development.zh-CN.md](docs/development.zh-CN.md)。

## 许可证

[MIT](LICENSE) — 原项目由 [mackt](https://github.com/mackt/pi-language-tutor) 创建。
