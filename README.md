# MLCardHelper

在桌面 Chrome 或 Edge 的 ORICAL 着顺预测页筛选、预填和交换选手卡牌，并生成预测分享图。扩展版和 Tampermonkey 油猴版共用选卡逻辑，选择其中一种安装即可。

## 安装扩展版

1. 下载扩展 ZIP 并解压。也可以下载仓库源码，使用包含 `manifest.json` 的目录。[GitHub Releases](https://github.com/5h1nRyu/MLCardHelper/releases)
2. 打开 `chrome://extensions` 或 `edge://extensions`，开启开发者模式，点击「加载已解压的扩展程序」，选择包含 `manifest.json` 的目录。
3. 访问 `https://m-league.orical.jp/` 时，扩展会自动开启手机模式。也可以在其他网站点击扩展图标，直接打开 ORICAL 的预测页。使用 ORICAL 原有登录流程即可。

手机模式只在 `m-league.orical.jp` 启用。浏览器在首次发出 ORICAL 页面请求时就提供 Android 标识，扩展也会在 ORICAL 页面脚本运行前提供相同标识。ORICAL 页面和弹窗位于独立居中的 390 像素栏，高度跟随浏览器实际内容区域。点击主栏和助手之外的页面留白可收起助手，点击「预测助手」可重新展开。两种状态下 ORICAL 栏都保持居中。

已安装旧版时，用新版文件覆盖原扩展目录，然后在扩展管理页点击「重新加载」，再刷新 ORICAL 页面。

## 安装油猴版

1. 安装 Tampermonkey。在扩展详情里开启「允许用户脚本」。如果当前浏览器只提供开发者模式，就在扩展管理页开启开发者模式。[Tampermonkey 权限说明](https://www.tampermonkey.net/faq.php?locale=en&q=Q209)
2. 从正式发布入口安装脚本。如果浏览器直接下载了 `MLCardHelper.user.js`，在 Tampermonkey 管理面板的「实用工具」中从文件导入。首次正式发布前，可以从分支的 GitHub Actions 构建产物下载该文件，也可以用下文的命令生成。[安装 MLCardHelper 油猴版](https://github.com/5h1nRyu/MLCardHelper/releases/latest/download/MLCardHelper.user.js)
3. 打开 ORICAL。如果站点仍显示桌面端限制，在这个标签页按 `F12`，按 `Ctrl+Shift+M` 打开设备工具栏，选择 Android 手机并刷新。要使用右侧预测助手，所选设备的视口需至少有 900 CSS 像素宽。可以添加一个宽度为 1000 的自定义设备，类型选 Mobile，User-Agent 使用 Android 手机版。长按换位也支持更窄的视口。[Chrome 设备模式说明](https://developer.chrome.com/docs/devtools/device-mode)

油猴版只在 ORICAL 运行，并尝试尽早设置页面可读的手机标识。首次导航的 HTTP 请求头由浏览器发送，因此需要按上面的方式处理站点在加载前就要求手机标识的情况。离开 ORICAL 后，可以关闭该标签页的设备模拟。

在 Tampermonkey 设置里启用脚本更新检查和「自动安装」。正式发布后，Tampermonkey 会定期比较版本号并下载新版。分支构建产物也使用正式发布地址，首次正式发布后可跟随后续版本更新。

## 选卡

- ORICAL 站内右侧显示「预测助手」。点击「一键填入」进入预测页，为开放且有完整数据的比赛桌填写草稿。ORICAL 未开放或官网数据尚未就绪时，按钮显示「预测尚未开始」。
- 在「更多设置」选择按个人排名、按卡片倍率或按队伍排名。默认使用当前赛季阶段的个人排名，并开启「覆盖原有卡片」。关闭覆盖时只填空位，跳过已选的选手。选卡时优先使用每位选手倍率最高的可用卡。设置会记住，当前版本显示在右下角。
- 视口宽度低于 900 CSS 像素时，右侧助手隐藏。视口达到 650 CSS 像素时，原卡库仍会按日本时间当天第 1 局的官网首发和当前顺位的 ORICAL 可用规则筛选。
- 填入后可继续手动改卡，最后使用 ORICAL 原页面的确认按钮提交。
- 长按已选卡约半秒，再点击同桌高亮的顺位。点击有卡的顺位会交换两张卡，点击空位会把卡移过去。点击源卡、空白处或按 `Esc` 可取消。窄窗口也支持换位。
- 「分享预测」按当前已选顺位生成 PNG，可以另存或复制。A 桌和 B 桌有选卡时分段显示。卡面优先使用原始资源，顺位、选手和倍率显示在卡面外。

首发和排名只读取 [M.LEAGUE 官网](https://m-league.jp/)。首发缺失时，该桌的筛选及预填会停用。排名缺失时，可以使用按卡片倍率填入。助手在 ORICAL 站内定期重读数据。

卡库读取和草稿更新使用 ORICAL 网页自身的组件和接口。ORICAL 更新组件结构后，扩展可能需要同步适配。

## 构建和发布

`orical.js`、`orical.css`、`official.mjs` 和页面布局由两版共用。扩展通过后台脚本读取联赛官网，油猴版通过 `GM_xmlhttpRequest` 读取同一接口。`manifest.json` 中的 `version` 同时用作扩展版本和油猴的 `@version`。

```sh
node scripts/build.mjs
node --test
```

构建后，`dist/MLCardHelper.user.js` 可直接导入 Tampermonkey。`dist/MLCardHelper.meta.js` 用于检查更新。加上 `--extension-zip` 可同时生成扩展包，需要系统安装 `zip`。

分支推送会构建并上传测试包。正式发布时，提高 `manifest.json` 中的版本号，然后推送对应的标签（如 `v0.6.0`），或者向 `main` 推送标题为 `Release v0.6.0` 的提交。GitHub Actions 校验版本并运行测试，把 ZIP、`.user.js` 和 `.meta.js` 一起上传。通过提交发布时，GitHub 会为该提交创建对应标签。
