# let me seesee

> 基于开源项目 [衣姿 PoseWear](https://github.com/atuizz/posewear)（MIT）改造的 **本地 AI 虚拟试穿 & 创作工作台**，内置零依赖 Node.js 本地服务与代理网关，开箱即用接入 TokenDance 生图接口（默认 `seedream-5.5`，同时支持 `seedream-5.0-pro`、`qwen-image-2.1-pro`、`minimax-h3-image` 等多模型）。

---

## 核心特性

- **开箱即用的本地工作台**：完整保留 PoseWear 的 12 大参考图库（姿势、深度图、服装、动画服装、人像、表情、发型、历代服饰、场景、光影、道具、家具）、中英文提示词编排、滑块前后对比与本地历史记录。
- **零外部依赖服务端**：仅需 Node.js >= 20（基于原生 `http` 与 `fetch`），无需 `npm install` 即可运行。
- **密钥隔离，安全托管**：API Key 保存在本地 `.env`（已被 `.gitignore` 忽略），前端默认发送占位标识 `server-env`，由本地服务端自动注入真实 `Bearer` 密钥转发，避免明文硬编码在前端代码中；也支持在页面「API 设置」中随时覆盖密钥或切换其他服务商。
- **透明图床代理 + 跨域兜底**：自动代理高清参考图与外链深度图，无需下载数 GB 原图即可流畅试穿。
- **SSRF 安全防护**：内置 `/api/proxy` 代理严格校验 `http/https` 协议，拦截 `localhost`、`127.0.0.0/8`、RFC1918 私网及链路本地地址。

---

## 系统架构

```mermaid
flowchart LR
    Browser["浏览器工作台<br/>http://127.0.0.1:8787/#studio"]
    Server["本地零依赖服务<br/>server.mjs"]
    Env[".env<br/>TOKENDANCE_API_KEY"]
    TD["TokenDance 网关<br/>/gateway/v1/images/generations"]
    PW["PoseWear 图库资源<br/>posewear.pages.dev / pwimg.0vo.pro"]

    Browser -->|"静态页面 + 12 个本地目录 JSON"| Server
    Browser -->|"POST /api/tokendance/v1/images/generations<br/>(Authorization: Bearer server-env)"| Server
    Env -.->|"服务端注入真实 API Key"| Server
    Server -->|"多参考图 Base64 JSON 试穿请求"| TD
    Browser -->|"高清参考图 /p/ /c/ /r/ ..."| Server
    Server -->|"透明反代 + CORS 头"| PW
    Browser -->|"外链参考图 / 自定义中转 /api/proxy"| Server
```

---

## 快速开始

### 1. 环境要求

- **Node.js >= 20**（推荐 Node.js 22 / 24，零第三方依赖，无需安装 `node_modules`）
- 一个可用的 TokenDance（或兼容 OpenAI / Ark 协议的生图网关）API Key

### 2. 配置环境变量

复制模板并填入你的 API Key：

```bash
cp .env.example .env
```

编辑 `.env`：

```env
HOST=127.0.0.1
PORT=8787
TOKENDANCE_BASE_URL=https://tokendance.space/gateway/v1
TOKENDANCE_API_KEY=sk-your-api-key-here
TOKENDANCE_MODEL=seedream-5.5
```

> 安全提示：`.env` 已加入 `.gitignore`，切勿将包含真实 API Key 的 `.env` 提交到公开仓库。

### 3. 启动工作台

- **命令行启动**：
  ```bash
  npm start
  ```
- **Windows 一键启动**：直接双击项目根目录的 `start.bat`，自动启动服务并打开浏览器。

启动后访问：

```text
http://127.0.0.1:8787/#studio
```

---

## 使用指南

1. **检查连接**：进入 `#studio` 后，顶部模型徽章默认显示 `TokenDance · seedream-5.5`。点击「API 设置」->「测试连接」，出现 `连接成功：共 XXX 个模型，包含 seedream-5.5` 即表示链路正常。
2. **开始试穿**：
   - 在「人像」槽位上传自己的照片，或从内置人像库选择一位模特；
   - 在「服装」槽位上传服装图，或从服装库 / 动画服装库 / 历代服饰库挑选穿搭；
   - 可选叠加「姿势 / 深度图 / 表情 / 场景 / 光影」参考，点击「开始生成」即可获得试穿结果，并支持滑块前后对比与本地历史记录保存。
3. **切换模型**：打开「API 设置」，在模型列表中可直接切换：

| 模型 ID | 适用协议 | 特点说明 |
| :--- | :--- | :--- |
| `seedream-5.5`（默认） | Ark / OpenAI `images/generations` JSON 多图 | 主打精准编辑与多图融合，支持高分辨率（如 `1728x2304`）与 `b64_json` 返回 |
| `seedream-5.0-pro` | Ark / OpenAI `images/generations` JSON 多图 | 字节 Seedream 5.0 Pro |
| `seedream-5.0-flash` | Ark / OpenAI `images/generations` JSON 多图 | 速度更快、成本更低 |
| `qwen-image-2.1-pro` | OpenAI `images/generations` JSON 多图 | 通义千问图像生成与多图编辑 |
| `qwen-image-2.1-turbo` | OpenAI `images/generations` JSON 多图 | 轻量高速版 Qwen Image |
| `minimax-h3-image` | OpenAI `images/generations` JSON 多图 | MiniMax H3 图像生成与编辑 |
| `minimax-h3-image-highspeed` | OpenAI `images/generations` JSON 多图 | MiniMax H3 高速版 |

> 如需接入 OpenAI 官方、Google Gemini、火山方舟原生 Seedream 或其他自定义中转，也可在「API 设置」中直接切换。

---

## 架构与接入说明

更多服务端路由、模型协议适配细节与二次开发说明，请参阅：

- 📖 [架构设计与接口适配说明（docs/ARCHITECTURE.md）](./docs/ARCHITECTURE.md)

---

## 项目结构

```text
.
├── server.mjs                      # 零依赖 Node.js 本地服务与代理网关
├── package.json                    # 项目元信息与启动/自检脚本
├── start.bat                       # Windows 一键启动脚本
├── .env.example                    # 环境变量配置模板（复制为 .env 使用）
├── .gitignore                      # 忽略 .env、node_modules 与日志
├── docs/
│   └── ARCHITECTURE.md             # 系统架构、协议适配与安全设计说明
├── test/
│   └── verify.mjs                  # 自动化验证脚本（支持离线与联调模式）
└── public/
    ├── index.html                  # PoseWear 工作台页面（已接入 TokenDance 入口）
    ├── favicon.svg / manifest.webmanifest / og.png
    └── assets/
        ├── image-providers.71811bd702.js  # 生图协议适配层（已接入 TokenDance）
        ├── studio.a055e91230.js           # 试穿工作台逻辑（默认配置 + 代理兜底）
        ├── app.9a543cf711.js              # 12 大图库浏览与搜索
        ├── catalog.13c3f4653c.js          # 图库分类与槽位元数据
        ├── ...                            # 其余前端模块与样式
        └── *.json                         # 12 个参考图库目录索引
```

---

## 本地 API 接口

| 路径 | 方法 | 说明 |
| :--- | :--- | :--- |
| `/api/health` | `GET` | 返回服务状态、默认模型与 `.env` 密钥加载状态（不输出密钥明文） |
| `/api/tokendance/v1/*` | `GET` / `POST` | 转发至 `TOKENDANCE_BASE_URL/*`；当请求头为 `Bearer server-env` 或缺失时自动注入 `.env` 中的 `TOKENDANCE_API_KEY` |
| `/api/proxy` | `GET` / `POST` | 兼容 `x-target-url` 代理协议，用于跨域中转与外链参考图拉取，禁止访问回环与私网地址 |

---

## 自动化测试

- **离线基础校验**（无需 API Key，检查静态服务、目录 JSON、参考图代理与 SSRF 拦截）：
  ```bash
  npm run test:offline
  ```
- **完整端到端联调**（需在 `.env` 配置真实 `TOKENDANCE_API_KEY`，额外验证 `/models` 列表及真实人像+服装参考图调用 `seedream-5.5` 试穿出图）：
  ```bash
  npm test
  ```

---

## 致谢与许可

- 本项目前端工作台与参考图库索引基于开源项目 [atuizz/posewear](https://github.com/atuizz/posewear)（MIT License）构建。
- 各参考图库素材归各自原作者所有（详见页面底部「素材来源与许可」），本仓库仅包含索引 JSON 与应用代码，不打包托管原图二进制文件。
- 代码采用 [MIT License](./LICENSE)。
