# Just Edit It 开发说明

给编译和修改代码的人看。普通用户请看[使用教程](TUTORIAL.md)。文中的路径都从仓库根目录算起。

## 需要什么

- Apple 芯片的 Mac
- Node.js 22.13 或更新版本
- Xcode 命令行工具（`xcode-select --install`），用来编译文字识别组件

## 编译和运行

```bash
git clone https://github.com/bransoninbrazil/just-edit-it.git
cd just-edit-it
npm ci
node build.mjs     # 生成 .app 和 dmg，在 dist/
npm start          # 直接运行源码
```

请先运行一次 `node build.mjs`，再用 `npm start` 或 `npm run test:ui`。文字识别组件和“开源许可”的内容由它生成，没有的话这两项用不了，界面测试也会失败。

`node build.mjs` 会检查章程、收集开源许可、编译识别组件、打包、查一遍个人信息，再做临时签名和 dmg。环境变量 `JEI_PRIVATE` 可以填逗号分隔的字词，安装包里出现任何一个就停。

`node build.mjs --install` 会在打包后**替换 `/Applications` 里的 Just Edit It**。

## 测试

测试用模拟服务器，不花积分，也不用账号。

```bash
npm test             # 登录和生成，不开窗口
npm run test:app     # 图片处理，会打开窗口
npm run test:ui      # 界面操作，要先运行过 node build.mjs
npm run test:ui2     # 界面操作，第二部分
```

## 目录

| 位置 | 是什么 |
|---|---|
| `main/main.mjs` | 主进程：窗口、文件、导出和设置 |
| `main/account.mjs` | 登录和积分 |
| `main/generate.mjs`、`main/pricing.mjs` | AI 改图、可用模型和价格 |
| `main/projects.mjs`、`main/images.mjs` | 作品、版本和图片文件 |
| `bridge/bridge.js` | 界面调用本机功能的接口 |
| `bridge/engine.js` | 图片处理：模糊、排字、覆盖、光效、裁剪、调整、局部合成 |
| `bridge/pdf.js` | 打开和生成 PDF |
| `ui/` | 界面 |
| `helper/main.swift` | 文字识别和字体列表，用 macOS 的 Vision |
| `lib/cdk/` | CreaDuck 共用模块：登录、积分、署名、登记和广告位 |
| `legal/`、`charter.json`、`NOTICE` | 法律文件、署名和许可 |
| `creaduck-ai.json` | 软件用到哪些 AI |
| `build.mjs` | 打包脚本 |
| `test/` | 测试和模拟服务器 |

`ui/js/bridge.js` 在运行时由 `bridge/bridge.js` 代替，所以 `ui/` 里没有这个文件。

`lib/cdk/` 是几款软件共用的副本，请不要只在这里改，升级时整份替换。广告位目前关着，不联网。

## AI 改图的过程

1. 有选区时，只裁出选区附近的画面，另附一张用蓝色标出范围的图。
2. 图片和要求经 CreaDuck 中转站发给 Seedream 模型。
3. 结果贴回原图，选区边缘做羽化，其他像素不变。
4. 图片先存进“待挑选”，用户选中后才成为当前版本。

一次要几张，就发几次请求。有一部分成功时保留成功的，不重复扣积分。

## 发布新版

1. 把 `package.json`、`package-lock.json`、`charter.json` 和 `ui/js/config.js` 里的版本号改成一样的。
2. 改过 `charter.json` 后，用 `node lib/cdk/charter.js notice charter.json` 查看新的 `NOTICE`，再按 `node build.mjs` 的提示更新 `package.json` 里的 `charterSha256`。
3. 运行上面的测试，再运行 `node build.mjs`。
4. 更新 README（版本、大小、SHA-256）、教程、常见问题、更新记录和 `llms.txt`。

## 本机文件

登录信息在 `~/Library/Application Support/Just Edit It/account.json`，设置在同一文件夹的 `settings.json`。作品默认在“文稿/Just Edit It”，不含密钥。这些都不要提交到仓库。

## 素材说明

- 登录页插画 `ui/assets/shop.jpg` 和 `ui/assets/icon/` 里的图标，由 Codex 为本项目制作。画面里的店名“晴屿咖啡”是虚构的。
- `ui/assets/` 里的 `gesture.svg`、`spark.svg` 和 `stack.svg` 随界面设计一起交付。
- Just Edit It 没有添加自己的字体文件，界面和排字用系统字体。PDF.js 自带的字体另有许可，可以在软件的“设置 > 关于 > 开源许可”里查看。

## 许可

AGPL-3.0，全文见 [LICENSE](../LICENSE)。发布修改版要遵守 [NOTICE](../NOTICE)：保留原作者署名，标明改过，并换一个名称和图标。
