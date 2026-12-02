# 构建产物与截图上传

GitHub Actions 配置位于 `.github/workflows/build.yml`。推送到 main/master、创建 PR、推送 v 开头的标签或手动运行工作流都会触发 Windows 构建。

## 下载产物

进入仓库的 Actions → Build and upload → 对应运行记录，在 Artifacts 中下载：

- `windows-x64-<commit>`：Windows x64 安装程序、blockmap 和免安装 ZIP，保留 30 天。
- `screenshots-<commit>`：本次 E2E 测试生成的 PNG 截图，保留 30 天。
- `e2e-report-<commit>`：HTML 报告及失败截图附件，保留 14 天。解压后运行 `npx playwright show-report playwright-report` 查看。
- `release-<commit>`：全部检查通过后生成的完整发布包，包含安装程序、免安装 ZIP、截图 ZIP 和 `SHA256SUMS.txt`，保留 30 天。运行摘要中也有下载入口。

构建完成就上传 Windows 产物；之后即使 E2E 失败仍可下载排查。E2E 失败时也会尝试上传已有截图与报告。测试启动前清除仓库中的历史 PNG，避免将旧截图当成本次结果。`.screenshots` 的上传显式开启隐藏文件支持，并且只匹配该目录下的 PNG。

## 版本发布

先更新并提交 `package.json` 和 `package-lock.json` 的版本，再推送对应标签，例如版本 0.1.0 对应 `v0.1.0`。工作流检查标签与版本一致，通过类型检查、单元测试和 E2E 后，在 GitHub Release 中创建草稿并附上发布文件。检查草稿后手动发布。重跑时会覆盖同名附件；已存在的 Release 保持原有发布状态。

普通构建只有仓库读取权限；只有标签发布任务获得写入 Release 所需权限。PR 不执行发布任务。不需要另外配置 GitHub Token。当前构建没有配置 Windows 代码签名证书。

## 本地准备

在 Windows 项目根目录依次运行：

```powershell
npm ci
npm run typecheck
npm test
npm run build:win
npx playwright test
npm run release:prepare
```

`build:win` 显式禁用 electron-builder 自动发布，上传统一由工作流负责。`release:prepare` 校验所需产物和 PNG 后，将文件整理到 `dist/release`，打包截图并生成 SHA256 校验清单。免安装 ZIP 包含可直接解压运行的 Electron 程序。

本地整理脚本不会上传到 GitHub。工作流需要提交并推送后才会执行；本地验证不代表远端已经上传成功。
