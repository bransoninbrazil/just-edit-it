# 给 AI 编程助手的说明

Just Edit It 是一款 Mac 改图软件，用 Electron 和 JavaScript 写成，文字识别组件用 Swift。产品信息看 [llms.txt](llms.txt)，全部说明在 [llms-full.txt](llms-full.txt)，编译和目录细节看[开发说明](docs/DEVELOPMENT.md)。

## 编译和测试

需要 Apple 芯片的 Mac、Node.js 22.13 或更新版本、Xcode 命令行工具。

```bash
npm ci
npm test             # 不开窗口
npm run test:app     # 下面三个会打开窗口
npm run test:ui      # 要先运行过 node build.mjs
npm run test:ui2
node build.mjs       # 生成 .app 和 dmg，在 dist/
```

`node build.mjs --install` 会替换用户 `/Applications` 里的软件，运行前先问用户。

## 目录

- `main/`：主进程，管登录、AI 改图、作品和文件
- `bridge/`：界面和主进程之间的接口、图片处理、PDF
- `ui/`：界面
- `helper/`：文字识别组件
- `lib/cdk/`：CreaDuck 共用模块

## 规则

- `lib/cdk/` 是几款软件共用的副本，不要在这里改。
- `legal/` 是统一的法律文件，不要手改。
- 版本号同时写在 `package.json`、`package-lock.json`、`charter.json` 和 `ui/js/config.js`，四处要一致。
- 坐标一律用原图像素。选区以外的像素不能变。
- 用户已经付过积分的图片不能丢，先存进“待挑选”，出错重试时不重新生成。
- 登录密钥只放在软件自己的目录，不能写进作品文件夹。
- 不改动用户的原始文件。
- 界面靠“智能抠图”这个名字判断能不能修边，不要改名。
- 测试只用模拟服务器，例子只用虚构的店名和资料。
- 修改版要遵守 [NOTICE](NOTICE)：保留署名，标明改过，换名称和图标。
- 发布新版要一起更新 README、`docs/TUTORIAL.md`、`docs/FAQ.md`、`CHANGELOG.md` 和 `llms.txt`。`llms-full.txt`、`codemeta.json`、`CITATION.cff` 根据它们生成。
