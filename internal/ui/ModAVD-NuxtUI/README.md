# ModAVD-NuxtUI

面向 [ModAVD/ModAVD#388](https://github.com/ModAVD/ModAVD/issues/388) 的桌面管理器前端与独立构建工程，基于 **Vue 3 + TypeScript + Nuxt UI v4**。工作台默认使用液态玻璃，可在设置中切换磨砂；两种材质共用同一套界面和功能，支持浅色 / 深色及不透明弹窗。Chromium 内的共用导航使用 [amazing-glass](https://github.com/tomacco/amazing-glass) 的单层 SVG 材质折射实时背景，不启用 WebGL 或逐帧重建。实例卡片不做实时滤镜；不支持的浏览器使用无折射的可读材质，系统降低透明度偏好会关闭折射和模糊。

在 `internal/ui/ModAVD-NuxtUI` 用 PowerShell 7 运行以下命令（构建使用 Node.js 和 `package.json` 指定的 pnpm）：

```powershell
pnpm install --frozen-lockfile
pnpm dev
```

打开 [本地预览](http://127.0.0.1:5177/dev/nuxtui/)。支持通过 URL 参数控制视图与风格：
- `?material=glass`（液态玻璃）或 `?material=frosted`（磨砂）。旧预览参数 `?design=v1-glass` / `?design=v1` 仍分别映射到这两种材质。
- `?theme=light` / `?theme=dark`
- `?view=instances` / `diagnostics` / `activity`
- `?mock=1`：在本地开发/静态预览下加载演示数据（生产模式默认 0 假数据，直接读取 Go 后端真实接口）

```powershell
pnpm typecheck
pnpm test
```

`pnpm typecheck` 通过 `vue-tsc --noEmit` 执行严格 TypeScript 类型检查；测试默认用本机 Microsoft Edge（非 Windows 可用 `MODAVD_UI_TEST_CHROMIUM` 指定 Chromium 可执行文件）检查生产静态资源、表单交互、严格 CSP（`style-src 'self'`）和 0 外部请求。`pnpm build` 输出到 `../web/dev/nuxtui/`；以 `--dev` 启动管理器后，可在 Go 服务的 `/dev/nuxtui/` 打开页面。CI 与发版共用 `pnpm test:browser`。这些回归启动隔离的本地预览服务，管理器 API 由测试模拟，不访问真实实例。

Vite 将 Nuxt UI 4.13.1 的运行时配色插件替换为静态 CSS（`src/static-theme.ts` + `src/theme.css`），兼容管理器现有的 `style-src 'self'`，所有图标内联打包离线可用。

## 独立版 EXE 构建

`pnpm build:standalone` 输出根路径 `/` 资源到 `dist-standalone/`，可直接替换干净构建副本的 `internal/ui/web/`（保留原 `assets/` 图标文件），再在副本根目录运行 `pwsh -NoProfile -File build.ps1` 生成可运行于真实环境的独立版 `ModAVD.exe`（不改动仓库跟踪的 `internal/ui/web/`）。独立 EXE 中可通过「设置 → 第三方许可」查看随前端嵌入的 Amazing Glass 完整许可。

## 原版页面渐进装配（manager 模式）

```powershell
pnpm build:manager
node assemble-manager.ts '<干净构建副本的 internal\ui\web 目录>'
```

`pnpm build:manager` 后可直接运行 `pnpm test:manager`，测试会在临时目录装配原版页面并使用它的开发模拟数据。也可在构建副本运行 `pwsh -NoProfile -File build.ps1`，用隔离 AVD 根目录和 `--dev --no-window` 启动，并设 `MODAVD_MANAGER_URL` 指向本机服务再测试。
