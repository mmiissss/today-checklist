# 今天也要好好的

可爱治愈的每日清单 PWA。打开就知道今天必须做什么，有一只叫「团子」的小仓鼠陪你打卡，电脑和手机都能用。

## 功能

- 今日清单：今日必做、截止日期、未完成顺延、完成与删除撤销
- 最近待办：长期计划独立管理，支持每日推进打卡、截止倒计时、最近 7 天记录
- 历史回顾：连续完成天数、周完成数、热力图与按日时间线
- 团子互动：按时段问候、完成任务反馈、温馨提示与彩蛋
- 本地备份：自动备份、JSON 导出导入、PWA 离线安装

## 文件结构

```
index.html            页面结构
styles.css            视觉样式与响应式布局
app.js                全部业务逻辑（state / storage / render / events）
sw.js                 Service Worker，离线缓存
manifest.webmanifest  PWA 配置
icons/                应用图标 192 / 512
```

## 本地运行

直接双击 `index.html` 可以查看页面，但 Service Worker 与 PWA 安装需要 http 环境。

```bash
cd 项目目录
python -m http.server 8000
```

然后打开 `http://localhost:8000`。

## 部署

静态站点，任意静态托管都可以：

- **GitHub Pages**：把整个目录推到仓库，Settings → Pages → 选择分支根目录即可。
- **Vercel**：导入仓库，框架选择 Other，直接部署。
- **Netlify**：把目录拖进 Netlify Drop 即可。

部署后必须通过 HTTPS 访问，PWA 才能安装。

## 安装到手机

- **Android Chrome**：右上角菜单 → 添加到主屏幕。
- **iPhone Safari**：底部分享按钮 → 添加到主屏幕。

## 手机浏览器兼容

- **华为浏览器**：底部菜单 → 添加到桌面。
- **vivo / OPPO / 小米（红米）浏览器**：底部菜单 → 添加到桌面。
- **Android Chrome / Edge**：右上角菜单 → 安装应用 / 添加到主屏幕。
- **iPhone / iPad**：必须用 Safari 打开，底部分享 → 添加到主屏幕。
- **微信 / QQ 内打开**：先点右上角「在浏览器中打开」，否则无法安装到桌面。
- 页面不依赖外部字体或 CDN；系统通知在不同浏览器支持不一致，打开页面时的今日提醒始终可用。
- 数据只保存在当前设备，多台手机之间不同步。

如果部分手机网络无法打开 `github.io`，属于网络可达性问题，可以把同一目录部署到 Cloudflare Pages、Vercel 或自有服务器。

## 已知限制

- 系统通知只在页面打开时可靠，关闭页面后无法推送，这是浏览器限制；主要提醒方式是打开页面时的今日提醒横幅。
- 首版为本地模式，数据只保存在当前设备的 localStorage，手机与电脑互不同步。
- 清除浏览器缓存或站点数据会丢失任务，建议在设置页定期导出 JSON 备份。
- `file://` 直接打开时没有 Service Worker，也无法安装 PWA，请使用 localhost 或 HTTPS。
