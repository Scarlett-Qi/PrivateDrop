<p align="center">
  <img src="public/192.png" width="64" alt="">
</p>
<h1 align="center">PrivateDrop</h1>
<p align="center">给自己的设备开一个端到端加密的对话框。</p>
<p align="center">
  <a href="GUIDE.md">部署与使用指南</a> ·
  <a href="GUIDE.md#portainer">Portainer 部署</a> ·
  <a href="SECURITY.md">安全说明</a>
</p>

电脑上粘贴截图，手机上保存原图。手机发出视频，电脑稍后上线也能下载。消息和文件加密后保存在你自己的服务器上。

<p align="center">
  <img src="preview/desktop.png" width="71%" alt="电脑端的传输对话框">
  <img src="preview/phone.png" width="25%" alt="手机端的同一段对话">
</p>

## ✨ 能做什么

| 功能 | 用法 |
| --- | --- |
| ⚡ 消息同步 | 发送文字立即显示进度。在线设备自动接收更新，实时连接中断时切换到轮询。 |
| 📋 文字与截图 | 手动粘贴发送，另一端一键复制。应用不会在后台读取剪贴板。 |
| 🖼️ 图片与视频 | 保存原图、播放支持的视频，或下载原文件。媒体和普通文件分开浏览。 |
| 🔎 [搜索和筛选](GUIDE.md#搜索和筛选) | 按日期、发送设备、消息类型和关键词组合查找。支持搜索文字和文件名。[手机预览](preview/search-mobile.png) |
| 📦 大文件 | 分块并行上传，按顺序解密下载。可查看速度、暂停和续传。 |
| 🌐 [智能选路](GUIDE.md#附件智能选路) | 在家优先走局域网，外网可用 IPv6 直传加密附件。直连失败时，当前分块自动改走主站。 |
| 📱 设备管理 | 扫码配对，修改名称和图标，移除设备或转让主设备。 |
| 🎨 个性化 | 在「空间设置」切换经典、[浮光](preview/layout-float.png)、[手账](preview/layout-journal.png)、[紧凑](preview/layout-compact.png)、[Telegram](preview/layout-telegram.png) 和 [WhatsApp](preview/layout-whatsapp.png) 六种布局。每套都支持自定义颜色和深浅模式。 |

在 **Android Chrome、Windows Chrome / Edge、Linux Chrome / Chromium** 中打开即可使用，也可以安装到桌面。手机传大文件时请保持页面在前台。

## 🚀 用 Docker 部署

**Portainer** 可直接使用 [GHCR 镜像](https://github.com/Scarlett-Qi/PrivateDrop/pkgs/container/privatedrop) `ghcr.io/scarlett-qi/privatedrop:latest`，自动匹配 Linux amd64 和 arm64。新建 Stack 使用 [compose.ghcr.yaml](compose.ghcr.yaml)，已有部署请按[更新说明](GUIDE.md#portainer)保留原配置。IPv6 直连默认关闭，启用前请阅读[专用入口配置](GUIDE.md#附件智能选路)。

**升级到 v0.6.2**　保留原 Stack、数据卷和域名，拉取新镜像后刷新各设备的页面。经典、浮光、手账和紧凑布局以及品牌图标/插画现已更深地跟随主题色，Telegram 和 WhatsApp 保持原有观感，原配色和深浅模式会保留。

**从源码安装**时，在 Ubuntu 服务器上准备好 Git、Docker Engine 和支持 `--wait` 的 Docker Compose v2。构建时需能访问基础镜像和 npm 仓库。

```bash
git clone https://github.com/Scarlett-Qi/PrivateDrop.git
cd PrivateDrop
sh install.sh
curl -fsS http://127.0.0.1:18790/healthz
```

看到 `{"ok":true}` 就表示服务已启动。默认仅限服务器本机访问。

1. **配置 HTTPS**　用独立域名（如 `drop.example.com`）访问。若反向代理运行在同一宿主机上，将域名根路径转发到 `http://127.0.0.1:18790`。使用 [Cloudflare Tunnel 或软路由](GUIDE.md#https-与-cloudflare-tunnel) 时，按连接器位置选择上游地址。
2. **创建空间**　在服务器执行 `docker compose exec -T app cat /data/setup-code`。用第一台设备打开 HTTPS 网址，输入初始化码，**离线保存恢复码**后确认创建。
3. **配对新设备**　主设备点「添加设备」，另一台打开同一网址，选择「连接已有空间 → 扫码配对」。核对两端的设备名和 6 位数字，一致后再确认。

## 🔐 数据与安全

默认容量为 **20 GiB**，未收藏的消息默认保留 **7 天**。收藏可避免自动清理。可为当前设备设置 PIN 锁。详见[容量、升级与备份](GUIDE.md#容量升级与备份)。

消息和文件在设备上加解密，服务器保存密文和必要的元数据。服务器也负责分发网页代码，请确保服务器和反向代理可信。项目尚未经独立安全审计，使用前请阅读[安全说明](SECURITY.md)。
