# 桌面端

macOS / Windows 桌面版的工作原理、构建方式和排错。下载和使用说明见 [README](../README.md#桌面应用macos--windows)，发版流程见 [RELEASING.md](../RELEASING.md)。

## 工作原理

桌面版没有改写任何业务代码，只是给现有的「Node 服务 + React 前端」套了一个 [Tauri 2](https://tauri.app/) 外壳：

```
Chroma GUI.app / .exe （Tauri，Rust，约 5MB）
 ├─ 窗口：系统 WebView（macOS WKWebView / Windows WebView2）
 ├─ 随包的 Node 22 运行时（sidecar）
 │    └─ 运行打包后的 server/index.mjs，同时托管前端静态文件
 └─ 资源：server/（服务 + 原生依赖）、web/（前端构建产物）
```

启动顺序（[`src-tauri/src/main.rs`](../src-tauri/src/main.rs)）：

1. 打开窗口，先显示本地的启动页 [`src-tauri/splash/index.html`](../src-tauri/splash/index.html)。
2. 从 **4590** 起找一个空闲端口（最多试 50 个）。优先用固定端口，是为了让页面地址不变，浏览器 localStorage 里的主题、检索历史在重启后还在；4580 留给网页版，两者可以同时运行。
3. 启动 sidecar：`node <资源目录>/server/index.mjs`，环境变量：

   | 变量 | 值 | 作用 |
   |---|---|---|
   | `NODE_ENV` | `production` | 由服务托管前端静态文件 |
   | `HOST` | `127.0.0.1` | 只监听本机 |
   | `PORT` | 上一步选出的端口 | |
   | `WEB_DIST` | `<资源目录>/web` | 前端文件位置（打包后与默认的 `../web/dist` 不同） |
   | `CHROMADB_GUI_PARENT_STDIN` | `1` | 服务在 stdin 关闭时退出，见下文 |

4. 轮询端口，连通后窗口跳转到 `http://127.0.0.1:<端口>/`。服务提前退出或 60 秒内没就绪，启动页显示错误和最近的日志。

其他行为：

- **进程清理**：正常退出时主动结束 sidecar。主进程崩溃或被强杀时，sidecar 的 stdin 管道随之关闭，服务读到 EOF 后自行退出（[`server/index.ts`](../server/index.ts)），不会留下孤儿进程。
- **单实例**：再次打开应用只会聚焦已有窗口，不会再起一个服务。
- **下载**：导出的文件由 WebView 存到「下载」目录（重名自动加序号），完成后在访达 / 资源管理器中定位。
- **外部链接**：非本机地址一律交给系统浏览器打开，窗口里只显示本机服务的页面。
- **权限**：页面是普通 HTTP 页面，不调用任何 Tauri API，[`capabilities/default.json`](../src-tauri/capabilities/default.json) 里没有授予任何权限。
- **数据**：与网页版共用 `~/.chromadb-gui`（连接、API Key、模型缓存）。

## 构建

前置条件：Node ≥ 20、pnpm、[Rust](https://rustup.rs/)（stable）。

```bash
pnpm desktop:build   # = pnpm desktop:prepare && tauri build
```

产物在 `src-tauri/target/release/bundle/`：macOS 是 `macos/Chroma GUI.app` 和 `dmg/*.dmg`，Windows 是 `nsis/*-setup.exe`。

### `desktop:prepare` 做了什么

[`scripts/desktop/prepare.ts`](../scripts/desktop/prepare.ts)，参数 `--target <rust triple>`，默认本机：

1. `vite build`，复制到 `src-tauri/resources/web`。
2. 用 esbuild 把 `server/` 打成单个 `src-tauri/resources/server/index.mjs`。`@huggingface/transformers` 和 `@chroma-core/default-embed` 不打进去，因为它们会带上 onnxruntime-node、sharp 这些原生模块。
3. 在 `resources/server/` 下用 **npm**（不是 pnpm，避免符号链接）按目标平台（`--os` / `--cpu`）安装这两个依赖，然后裁剪：
   - onnxruntime-node 只保留目标平台的二进制（全平台约 200MB）；
   - 删除所有 `.map` 和 `.wasm`：Node 下 transformers.js 走 onnxruntime-node，用不到 onnxruntime-web 的 wasm 后端。
4. 下载 Node 运行时到 `src-tauri/binaries/node-<triple>[.exe]`（Tauri sidecar 的命名规则），版本由脚本里的 `NODE_VERSION` 指定，已下载过则跳过。国内可设 `NODE_MIRROR=https://npmmirror.com/mirrors/node`。

`resources/`、`binaries/`、`target/` 都是生成物，已在 `.gitignore` 中。

支持的 target：

| target | 平台 |
|---|---|
| `aarch64-apple-darwin` | macOS，Apple 芯片 |
| `x86_64-apple-darwin` | macOS，Intel（可在 Apple 芯片机器上交叉编译，需先 `rustup target add x86_64-apple-darwin`） |
| `x86_64-pc-windows-msvc` | Windows x64（需在 Windows 上构建） |

### 体积

| 部分 | 大小 |
|---|---|
| Tauri 外壳 | ~5MB |
| Node 运行时 | ~107MB（macOS） |
| 服务 + 原生依赖 | ~109MB |
| **dmg / 安装包** | **macOS ~65MB，Windows ~46MB** |

## 开发

```bash
pnpm desktop:prepare   # 首次需要：tauri 编译时会检查 sidecar 二进制是否存在
pnpm desktop:dev
```

`desktop:dev` 会先跑 `pnpm dev`（API :4580 + Vite :4581），桌面窗口直接加载 `http://127.0.0.1:4581`，前端热更新照常可用。debug 构建**不启动 sidecar**；要测试 sidecar 相关逻辑，用 `pnpm desktop:build` 后打开 `.app`。

改动对应关系：

- 只改前端 / 服务：`pnpm dev` 或 `pnpm desktop:dev` 即可。
- 改 `src-tauri/`：`desktop:dev` 会自动重新编译 Rust。
- 改服务的依赖（尤其是 embedding 相关）：检查 `prepare.ts` 里的 `EXTERNAL` 列表是否需要更新，并用 `desktop:build` 验证。

## 排错

| 现象 | 处理 |
|---|---|
| 启动页显示「服务已退出」或「启动超时」 | 看日志：macOS `~/Library/Logs/com.rnil.chromadb-gui/server.log`，Windows `%LOCALAPPDATA%\com.rnil.chromadb-gui\logs\server.log` |
| macOS 提示「已损坏」或「无法验证开发者」 | 安装包未签名，执行 `xattr -cr "/Applications/Chroma GUI.app"`，或右键 →「打开」 |
| Windows SmartScreen 拦截 | 「更多信息」→「仍要运行」 |
| 内置模型第一次使用很慢或卡住 | 模型约 90MB，从 HuggingFace 下载。在「设置」里填 `https://hf-mirror.com`；卡住时重启应用再试。若中途失败留下了不完整的文件，删除 `~/.chromadb-gui/models` 后重试 |
| 主题、检索历史丢失 | 4590 被占用时会换端口，页面地址变了，浏览器存储随之不同。释放 4590 后恢复 |
| 想清掉所有配置 | 退出应用，删除 `~/.chromadb-gui`（会同时影响网页版） |
