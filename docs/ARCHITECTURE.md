# 系统架构与网关协议适配说明

本文介绍 `let me seesee` 本地服务端的模块划分、参考图代理机制、TokenDance 生图协议适配方式以及安全设计，便于二次开发或接入其他自定义生图网关。

---

## 1. 模块职责一览

| 文件 | 职责 |
| :--- | :--- |
| `server.mjs` | 零依赖 Node.js HTTP 服务：托管 `public/` 静态资源、转发 `/api/tokendance/v1/*`、提供安全 `/api/proxy` 代理、透明反代原站参考图 |
| `public/assets/catalog.13c3f4653c.js` | 定义 12 个参考图库（`pose`、`depth`、`costume`、`anime`、`portrait`、`expr`、`hair`、`dyn`、`scene`、`light`、`prop`、`furn`）及其对应的 Studio 槽位路由 |
| `public/assets/app.9a543cf711.js` | 加载 12 个 `/assets/*.json` 目录，负责图库搜索、筛选、收藏与缩略图/高清图路径拼装 |
| `public/assets/studio.a055e91230.js` | 试穿核心工作台：管理人像/服装/姿势/表情/额外参考槽位、中英文提示词编排、Canvas JPEG 压缩、批量调度与前后对比 |
| `public/assets/image-providers.71811bd702.js` | 统一生图传输层，支持 `tokendance`、`openai`、`gemini`、`seedream`、`xai`、`custom` 及本机引擎协议 |

---

## 2. 参考图加载与跨域处理

前端工作台在生成试穿图前，需要将选中的参考图读取为 `Blob` 并经 Canvas 缩放为 JPEG，再编码为 Base64 Data URL 发送给生图模型：

1. **目录缩略图**：直接从 `https://pwimg.0vo.pro/` 加载用于瀑布流与选择器预览。
2. **相对路径高清参考图**：`/p/`、`/c/`、`/d/`、`/a/`、`/r/`、`/e/`、`/h/`、`/y/`、`/s/`、`/l/`、`/t/`、`/f/`、`/o/` 开头的 GET 请求由 `server.mjs` 透明反代至上游资源站并附带 `Access-Control-Allow-Origin: *`，无需在本地存放数 GB 原图。
3. **外部热链参考图**：在 `studio.a055e91230.js` 的 `assetBlob()` 中，若外链 `https://` 图片直接 `fetch()` 遇到跨域限制，会自动回退至 `/api/proxy` 拉取。

---

## 3. TokenDance 多模型协议适配

### 3.1 模型列表与协议兼容

通过 `GET /api/tokendance/v1/models` 可获取网关支持的全量模型列表，工作台内置预置模型包括：

- **Seedream 系列**（`seedream-5.5`、`seedream-5.0-pro`、`seedream-5.0-flash`）：支持 `ark:image-generations` 与 `openai:image-generations`。
- **Qwen Image 系列**（`qwen-image-2.1-pro`、`qwen-image-2.1-turbo`）：支持 `openai:image-generations`。
- **MiniMax H3 系列**（`minimax-h3-image`、`minimax-h3-image-highspeed`）：支持 `openai:image-generations`。

### 3.2 多参考图试穿请求格式

以默认模型 `seedream-5.5` 为例，`generateTokenDance()` 通过 `POST /api/tokendance/v1/images/generations` 发送 JSON 载荷：

```json
{
  "model": "seedream-5.5",
  "prompt": "Virtual try-on fashion studio photo...",
  "image": [
    "data:image/jpeg;base64,...",
    "data:image/jpeg;base64,..."
  ],
  "size": "1728x2304",
  "n": 1,
  "response_format": "b64_json",
  "watermark": false
}
```

- 针对 `seedream*` 模型：自动使用 Seedream 推荐高分辨率尺寸表（如 `3:4` 对应 `1728x2304`、`1:1` 对应 `2048x2048`），并设置 `watermark: false`。
- 针对其他兼容模型（如 `qwen-image-*`、`minimax-h3-image*`）：使用标准尺寸表（如 `1024x1536`、`1024x1024`），若上游不支持 `response_format: "b64_json"` 会自动降级重试，并兼容 URL 返回的图片下载。

---

## 4. 安全设计

1. **API Key 不落地前端源码**：
   - 真实密钥仅存放在本地 `.env`（已被 `.gitignore` 忽略）。
   - 前端默认配置 `key: 'server-env'`，服务端收到 `Authorization: Bearer server-env`（或未携带认证头）时自动替换为 `.env` 中的 `TOKENDANCE_API_KEY`。
   - 如果用户在页面「API 设置」里输入了自己的新密钥，服务端会直接透传该密钥。
2. **SSRF 拦截**：
   - `/api/proxy` 仅允许 `http:` 和 `https:` 目标，并拦截 `localhost`、`127.0.0.0/8`、`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`、`169.254.0.0/16`、`::1`、`0.0.0.0` 及 `.local` 域名。
3. **请求体体积保护**：
   - `server.mjs` 对单次上传请求体设置了 64 MB 上限，防止异常大包导致内存溢出。

---

## 5. 二次开发：如何接入你自己的网关

1. 修改 `.env` 中的 `TOKENDANCE_BASE_URL`、`TOKENDANCE_API_KEY` 与 `TOKENDANCE_MODEL` 即可无缝切换到任意兼容 `/models` 与 `/images/generations` 的网关。
2. 如需增删下拉预设模型，直接编辑 `public/assets/image-providers.71811bd702.js` 中 `providers.tokendance.models` 数组即可。
3. 运行 `npm run test:offline`（或 `npm test`）确认本地服务与接口联调全部通过。
