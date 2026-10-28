# 发版流程

桌面安装包由 GitHub Actions 构建（[`.github/workflows/desktop.yml`](.github/workflows/desktop.yml)），本机只需要打 tag。构建细节见 [docs/desktop.md](docs/desktop.md)。

## 构建流程是怎么触发的

| 触发方式 | 构建内容 | 结果 |
|---|---|---|
| 推送 `v*` tag | macOS arm64、macOS x64、Windows x64 | 三个安装包上传到一个**草稿** Release |
| Actions 页面手动「Run workflow」，或 `gh workflow run desktop.yml` | 同上 | 只作为构建产物附在本次运行页面上，不创建 Release |
| 普通 push / PR | 不触发 | — |

三个平台并行构建，每个约 5–6 分钟。macOS x64 是在 Apple 芯片的 runner 上交叉编译的。

## 发一个新版本

以 `0.2.0` 为例。

1. **改版本号**：只改 `package.json` 的 `version`。`src-tauri/tauri.conf.json` 直接读取它，`src-tauri/Cargo.toml` 的版本不影响安装包。

   ```bash
   git commit -am "chore: release v0.2.0"
   git push origin main
   ```

2. **（建议）先手动构建一次**，确认三个平台都能通过：

   ```bash
   gh workflow run desktop.yml --ref main
   gh run watch "$(gh run list --workflow desktop.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
   ```

   改过桌面端、打包脚本或依赖时，顺便下载产物在真机上冒烟测试：

   ```bash
   gh run download <run-id> -D /tmp/chroma-gui-build
   ```

3. **打 tag**，触发正式构建：

   ```bash
   git tag v0.2.0
   git push origin v0.2.0
   ```

4. **检查草稿**：构建完成后，最后一个 job 会创建草稿 Release，附带三个安装包和自动生成的更新说明（按两个 tag 之间的提交生成）。

   ```bash
   gh release view v0.2.0
   ```

   需要的话，在网页上编辑更新说明。

5. **发布**：

   ```bash
   gh release edit v0.2.0 --draft=false
   ```

   发布后 README 里的下载链接（指向 Releases 页面）就能下到新版本。

## 冒烟测试清单

- 能从启动页进入主界面
- 新建 / 打开一个连接，浏览、过滤、编辑记录
- 用内置本地模型写入文本并检索（验证原生模块）
- 导出 JSONL，文件出现在「下载」目录
- 向量空间（UMAP）、复制 / 迁移进度正常
- 退出应用后没有残留的 `node` 进程

## 出错时

- **某个平台构建失败**：`gh run view <run-id> --log-failed` 看日志。修好后删掉 tag 重新打：

  ```bash
  gh release delete v0.2.0 --yes          # 如果草稿已经建好
  git push origin :refs/tags/v0.2.0 && git tag -d v0.2.0
  # 修复、提交、推送后重新执行第 3 步
  ```

- **已发布的版本有问题**：不要覆盖已发布的 tag，改完后发一个补丁版本（如 `v0.2.1`）。

## 尚未做的

- **代码签名 / 公证**：安装包未签名，用户首次打开需要手动放行（见 README）。要做的话需要 Apple Developer ID 证书和 Windows 代码签名证书，配到仓库 Secrets 后在 workflow 里接入。
- **自动更新**：没有接入 Tauri updater，用户需要手动下载新版本。
