# npm 发布

## 当前工作区版本与待发布范围

当前工作区包含三个公开包，版本均保持在 `1.0.0-beta.1`（待合并 `main` 后发版前统一升至下一预发布版本如 `1.0.0-beta.2`）：

| 包 | 当前版本 | 职责 |
| --- | --- | --- |
| `@xlogger/core` | `1.0.0-beta.1` | Schema v2 记录模型、格式化/按版本解析、缓冲去重与 `traceId`（含 `/pure` 浏览器入口） |
| `@xlogger/adapter-electron` | `1.0.0-beta.1` | Electron 主进程 hub、IPC、按日分片、gzip 清理与崩溃关联（精确依赖同版本 `@xlogger/core`） |
| `@xlogger/adapter-react-native` | `1.0.0-beta.1` | React Native 注入式文件系统落盘、按日分片、配额清理与可选 gzip（精确依赖同版本 `@xlogger/core`） |

三个发布包的 Node.js 运行要求均为 `>=16`；仓库开发、构建与完整回归使用 Node.js 20+ 与 Yarn 4。

## 已发布版本参考

- `0.2.0`（2026-12-02）：`@xlogger/core` 与 `@xlogger/adapter-electron` 的旧版 `latest` 发布（包含 `.xlog` 默认后缀及默认关闭压缩变更，迁移方法见 [CHANGELOG](https://github.com/zhouzuchuan/xlogger/blob/main/CHANGELOG.md)）。
- `1.0.0-beta.1`（2026-12-10）：`@xlogger/core` 与 `@xlogger/adapter-electron` 的 Schema v2 首个预发布版；`@xlogger/adapter-react-native` 将随三包统一发版（如 `1.0.0-beta.2`）一起发布。

| 包 | npm 页面 |
| --- | --- |
| `@xlogger/core` | [包页面](https://www.npmjs.com/package/@xlogger/core) |
| `@xlogger/adapter-electron` | [包页面](https://www.npmjs.com/package/@xlogger/adapter-electron) |
| `@xlogger/adapter-react-native` | [包页面](https://www.npmjs.com/package/@xlogger/adapter-react-native) |

其他项目可用关键词 **XLogger SDK 集成** 查找 [使用指南](usage.md)。

## 发布前待确认

仓库已采用 MIT 许可证，根目录及三个包目录均包含相同 LICENSE，四个 `package.json` 的 `license` 均为 `MIT`。每次发布前需确认：

1. 包名为 `@xlogger/core`、`@xlogger/adapter-electron`、`@xlogger/adapter-react-native`。已通过 `npm org ls` 验证 `fezzc` 在 `xlogger` 组织中的角色为 owner；发布时应使用该账号或具有相应发布权限的凭据。
2. 统一升级三个包的 `version`、两个 adapter 对 `@xlogger/core` 的精确版本依赖、`scripts/test-package.cjs` 中的版本断言（如有）以及 `CHANGELOG.md`，并重新运行 `yarn install` 更新 `yarn.lock`。

源码导入、adapter 依赖、测试、脚本和文档已统一使用 `@xlogger/*`。已有接入项目应更新依赖和 import 后重装；本仓库不发布旧 scope 的兼容别名包。

## 查看 scope 权限

scope 是包名中 `@` 后、斜杠前的命名空间。npm scope 属于同名 npm 用户或组织，不随 GitHub 仓库名或 `package.json` 自动创建。

先在本机登录 npm，查看用户名：

```bash
npm login --registry=https://registry.npmjs.org/
npm whoami --registry=https://registry.npmjs.org/
```

如果用户名就是 `xlogger`，当前账号具有个人 `@xlogger` scope。使用其他用户名时，需创建或加入名为 `xlogger` 的 npm 组织。本项目维护者已创建 `xlogger` 组织，当前使用的账号为 `fezzc`；发布前可用下面的命令确认自己的组织角色（将 `YOUR_NPM_USERNAME` 替换为 `whoami` 输出）：

```bash
npm org ls xlogger YOUR_NPM_USERNAME --registry=https://registry.npmjs.org/
```

该命令只适用于组织 scope，显示成员角色，不是对全部发布权限和 token 范围的最终证明。对已有包还应确认团队拥有该包的读写权限；受限 token 也要涵盖相应组织 / 包。401 表示身份认证失败，403 / 404 需要结合组织页面和账号权限确认原因。

查询包返回 404 只表示当前查询未获取到包，不能据此判断 scope 未被占用、组织不存在或当前账号有权发布。`npm publish --dry-run` 也只能验证本地发布过程，不能确认远端发布权限。

操作依据：[npm scope](https://docs.npmjs.com/cli/v11/using-npm/scope/)、[创建组织](https://docs.npmjs.com/creating-an-organization/)、[查看组织角色](https://docs.npmjs.com/cli/v11/commands/npm-org/)。

## 验证和预览

使用 Node.js 20+ 与 Yarn 4（`.yarnrc.yml` 配置 `nodeLinker: node-modules`）：

```bash
corepack enable
corepack prepare yarn@stable --activate
yarn install --immutable
yarn clean
yarn run check
yarn pack:dry-run
```

`yarn run check` 会先构建三个包，再运行核心单测与两个 adapter 的集成测试，最后使用 `npm pack` 生成三个临时压缩包并离线安装到独立目录，验证：

- 安装启用 `--engine-strict`，避免运行要求声明阻止受支持的宿主安装；无需仓库源码、workspace symlink 或 install lifecycle 脚本。
- CommonJS `require` 与 Node.js ESM 具名导入可用。
- `@xlogger/core/pure` 与 `@xlogger/adapter-react-native` 的递归运行依赖不加载 Node.js 内置模块。
- TypeScript Node16 CJS / ESM、经典 node 解析及不加载 Node 类型的浏览器项目可以消费声明。
- 发布文件只包含 `dist`、必要入口和说明 / 许可文件，不包含测试、日志或应用。

每个包的 `prepack` 会重新构建。打包 adapter 前应先在仓库根执行 `yarn build`，以生成 `@xlogger/core` 声明。源码映射包含源码内容，供调试使用。

## 正式发布（三包发布顺序）

先更新三个包的 `version`、两个 adapter 的 `@xlogger/core` 精确依赖和 `CHANGELOG.md`，再运行 `yarn install` 更新 `yarn.lock` 并完成上述验证。验证 registry 账号与待发布版本后，**严格按 `core` → `adapter-electron` & `adapter-react-native` 的依赖顺序发布**，避免 adapter 先于 core 可用（下例以 `1.0.0-beta.2` 与 `beta` dist-tag 为例，正式版可去掉 `--tag beta`）：

```bash
npm whoami --registry=https://registry.npmjs.org/

# 1. 先发布 @xlogger/core
npm publish --workspace @xlogger/core --access public --tag beta

# 2. 确认 core 已能从官方 registry 查询后，再分别发布两个 adapter
npm view @xlogger/core@1.0.0-beta.2 version --registry=https://registry.npmjs.org/
npm publish --workspace @xlogger/adapter-electron --access public --tag beta
npm publish --workspace @xlogger/adapter-react-native --access public --tag beta
```

命令中的版本号与 `--tag` 应替换为本次待发布目标。根包 `xlogger-workspace` 带有 `private: true`，不能发布。不要批量发布整个 workspace 来跳过依赖顺序。

## 核验上传与暂存状态

npm 命令退出成功或打印包名，只能作为上传结果；还需确认正式版本能从 registry 查询和安装。若 registry 只显示 `0.0.0-stage`，这是暂存占位版，不能作为 SDK 正式发布完成的依据，也不要重复上传同一个版本。若暂存列表为空且命令提示正在处理，可能仍处于 registry 的异步处理阶段，应等待正式版本出现；本项目首次发布 core 时即出现过这一情况。

可使用支持 staged publishing 的 npm CLI 查看、核对并批准已有暂存项。官方要求 npm 11.15.0+、Node.js 22.14.0+；这仅影响暂存发布操作，不改变 SDK 的 Node.js 16+ 运行要求。以下命令通过 `npm exec` 临时运行，不修改项目依赖或全局 npm：

```bash
npm exec --yes --package=npm@11.21.3 -- npm stage list @xlogger/core --registry=https://registry.npmjs.org/
# STAGE_ID 使用 list 返回的真实 ID；先核对版本、发布者及包摘要。
npm exec --yes --package=npm@11.21.3 -- npm stage view STAGE_ID --registry=https://registry.npmjs.org/
npm exec --yes --package=npm@11.21.3 -- npm stage approve STAGE_ID --registry=https://registry.npmjs.org/
```

暂存查询和批准命令应显式指定官方 registry；本机默认 registry 可能指向不支持 stage API 的镜像。批准时按 npm 提示完成 2FA，也可在 npm 网站账号设置的 Staged Packages 中操作。待官方 registry 能查到本次 `@xlogger/core` 版本后，再发布依赖该版本的 `@xlogger/adapter-electron` 与 `@xlogger/adapter-react-native`，并在独立临时项目从 registry 安装三包完成验证。

官方流程见 [Staged publishing](https://docs.npmjs.com/staged-publishing/)。

发布后在外部项目安装目标版本并验证实际宿主接入，再给对应版本打 Git tag。接入项目中的 `file:` 依赖需改为 registry 版本并更新自己的 lockfile；本仓库不会自动改动其他项目。

发布依据：[npm scope 与权限](https://docs.npmjs.com/cli/v11/using-npm/scope/)、[npm package.json 配置](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/)、[npm 生命周期脚本](https://docs.npmjs.com/cli/v11/using-npm/scripts/)、[Node.js 包入口](https://nodejs.org/api/packages.html)。
