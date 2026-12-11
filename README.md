# MLPick · M.League 预测助手

在桌面浏览器里辅助完成 M.LEAGUE 官方卡牌的着顺预测。支持 Chrome、Edge 扩展版和 Tampermonkey 油猴版，任选一种安装。

> **从旧版迁移**　MLCardHelper 已更名为 MLPick。旧版 `v0.8.x` 已停止维护，无法自动升级到 MLPick。请先停用或移除旧版，再按下方步骤安装 MLPick。

## 实际效果截图

| 预测助手首页 | 设置 |
| --- | --- |
| ![预测助手首页，含一键填入和设置入口](docs/screenshots/assistant.png) | ![设置界面，含覆盖开关、默认排序策略和版本号](docs/screenshots/settings.png) |

截图来自在浏览器中运行的助手，使用演示赛况展示预测开放时的界面。

## 功能说明

- **一键填入** · 读取 [M.LEAGUE 官网](https://m-league.jp/) 当天第一局的首发名单和排名，从你的卡库为每位选手挑选倍率最高的可用卡，填入预测草稿。
- **卡库筛选** · 打开预测卡库时，只显示本桌参赛选手在当前顺位可用的卡片。
- **长按换位** · 长按已选卡，再点同桌高亮顺位。目标有卡则交换，目标为空则移动。

## 使用方法

### 安装

**浏览器扩展版**

1. [下载扩展 ZIP](https://github.com/5h1nRyu/MLPick/releases/latest/download/MLPick-extension.zip) 并解压。
2. 打开 `chrome://extensions` 或 `edge://extensions`，开启「开发者模式」，点击「加载已解压的扩展程序」，选择含 `manifest.json` 的文件夹。

**油猴版**

1. 安装 Tampermonkey，开启「允许用户脚本」。如果浏览器没有这一开关，请在扩展管理页开启「开发者模式」。
2. [安装 MLPick 油猴脚本](https://github.com/5h1nRyu/MLPick/releases/latest/download/MLPick.user.js)。如果浏览器下载了脚本文件，可在 Tampermonkey 管理面板中导入。

扩展版会自动为 ORICAL 切换手机模式。如果油猴版遇到桌面访问限制，按 `F12`，再按 `Ctrl+Shift+M` 开启设备模拟，选择 Android 手机后刷新。若要同时使用右侧助手，可添加宽度为 1000 CSS 像素的自定义设备，类型设为 Mobile，User-Agent 使用 Android 手机版。

### 填写预测

1. 打开 [ORICAL](https://m-league.orical.jp/) 并登录，点击右侧「预测助手」展开。点击页面留白可收起。
2. 点击右下角的设置图标，在「默认排序策略」中选择选手排名、队伍排名、卡片倍率或随机排序。默认使用选手排名并覆盖已有卡片，关闭覆盖后只填空位。
3. 预测开放后点击「一键填入」，按钮在操作期间显示「处理中」。完成后检查草稿并按需换卡或换位，最后在 ORICAL 页面确认提交。

右侧助手需要至少 900 CSS 像素宽的视口。卡库筛选在 650 CSS 像素及以上可用，窄窗口也支持长按换位。若官网尚未公布首发，对应桌次暂不可自动填入或筛选。

## 开源许可证

项目代码采用 [MIT 许可证](LICENSE)。
