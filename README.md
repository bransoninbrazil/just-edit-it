# Just Edit It

Just Edit It（JEI，AI 随意改）是一款开源的 Mac 改图软件。圈出想改的地方，用一句话说明怎么改，AI 就只改那里。它也能改招牌和扫描件上的字、抠图、去杂物、打光和裁剪，图片和 PDF 都能打开。

- **适合谁**：要改招牌、海报、商品图或扫描件，又不想学专业修图软件的人。
- **系统要求**：Apple 芯片的 Mac，macOS 13 或更新版本。
- **当前版本**：0.3.1。界面为简体中文。
- **账号和费用**：要登录 CreaDuck 账号。AI 改图按张扣积分，开始前会显示预计多少；手动工具不扣积分。
- **许可**：源代码以 AGPL-3.0 公开，附加的署名要求见 [NOTICE](NOTICE)。
- **开发者**：gitmefive。

## 下载和安装

1. 到 [Releases](https://github.com/bransoninbrazil/just-edit-it/releases/latest) 下载 dmg 安装包。
2. 打开 dmg，把“Just Edit It”拖进“应用程序”，再从“应用程序”里打开。
3. 安装包没有 Apple 开发者签名和公证。第一次打开如果被 macOS 拦住，请到“系统设置 > 隐私与安全性”里点“仍要打开”。

| 版本 | 大小 | SHA-256 |
|---|---|---|
| 0.3.1 | 140,909,958 字节 | `3145a788ad898e33f22411b2ccb0e24433c378c708fb4490e3a3b6b90232a20d` |

也可以[从源码编译](docs/DEVELOPMENT.md)。

## 能做什么

| 功能 | 做什么 | 要不要积分 |
|---|---|---|
| 对话改图 | 直接描述想怎么改，可以先圈出一块区域，也可以附参考图 | 要 |
| 改字 | “AI 改字”贴合原图的材质和光影；“直接排字”用本机字体换字 | AI 改字要，直接排字不要 |
| 抠图 | 去掉背景，变成透明底，再用画笔擦掉或补回边缘 | 抠图要，修边不要 |
| 修补 | 涂掉不要的东西，AI 按周围的样子补上 | 要 |
| 光效 | 暖光、冷光、霓虹和夜景 | 手动打光不要，AI 重打光要 |
| 模糊 | 高斯模糊或马赛克 | 不要 |
| 裁剪 | 固定比例、拉直、旋转、透视校正 | 不要 |
| 调整 | 亮度、对比度、高光、阴影、色温、饱和度、锐化 | 不要 |

每次修改都存成一个新版本，可以撤销、对比原图，也可以回到任何一步。原始文件不会被改动。

第一次使用请看[使用教程](docs/TUTORIAL.md)。

## 使用前要知道

- 用 AI 功能时，要改的图片和文字要求会经 CreaDuck 中转站发给模型厂商。手动工具和文字识别在本机完成。
- 请只修改你有权修改的图片和资料，不要用来伪造证件、合同或票据。
- AI 的结果可能有错，请核对文字、数字和细节再使用。

## 说明文件

| 文件 | 给谁看 |
|---|---|
| [使用教程](docs/TUTORIAL.md) | 第一次使用的人 |
| [常见问题](docs/FAQ.md) | 遇到问题，或想先了解费用、格式和隐私的人 |
| [更新记录](CHANGELOG.md) | 想知道每个版本改了什么的人 |
| [llms.txt](llms.txt) | AI 助手和 AI 搜索，集中列出准确信息 |
| [llms-full.txt](llms-full.txt) | AI 助手，全部说明合成一个文件 |
| [AGENTS.md](AGENTS.md) | 帮忙改代码的 AI |
| [开发说明](docs/DEVELOPMENT.md) | 编译和修改代码的人 |

## In English

Just Edit It (JEI) is an open-source (AGPL-3.0) AI image editor for Mac. Select an area, describe the change, and only that area is edited. It can also replace text on signs and scanned pages, remove backgrounds and unwanted objects, relight, blur, crop, and adjust images, and it opens PDF files. It requires an Apple silicon Mac with macOS 13 or later and a CreaDuck account. AI edits use credits; manual tools do not. The interface is in Simplified Chinese.

## 许可

AGPL-3.0，全文见 [LICENSE](LICENSE)，署名和名称使用的要求见 [NOTICE](NOTICE)。用到的主要第三方组件：Electron（MIT）、PDF.js（Apache-2.0）、pdf-lib（MIT）。

联系：business@creaduck.com
