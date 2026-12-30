# PrivateDrop 0.3.1 · 私人传输助手

一个人、一个对话框。把文字、原图、视频或其他文件发进来，所有已配对的设备都能查看。离线设备在重新打开应用后补收保留期内的消息。当前版本是自托管的可安装网页应用（PWA），适用于新版 Android Chrome、Windows Chrome/Edge、Linux Chrome/Chromium。没有 APK、EXE 或后台剪贴板监听服务。

**先看安全边界。** 加密和解密在客户端进行。正常运行的服务端只保存密文和必要的元数据。服务器也是网页代码的分发者，能修改网页的管理员或被攻陷的反代有能力投放恶意客户端。当前版本未经独立安全审计，请先用普通文件试用。详细说明见 [SECURITY.md](SECURITY.md)。

## 1　Ubuntu 安装

准备一台能运行 Docker Engine 和 Docker Compose v2（支持 `up --wait`）的 Ubuntu 主机。请将项目放在长期保留的目录。安装脚本使用当前 Docker 上下文，请先确认它指向预期的主机。

从 GitHub 克隆时，服务器需要能读取该私有仓库。首次构建需要能拉取 Node 基础镜像。

```bash
git clone git@github.com:Scarlett-Qi/PrivateDrop.git
cd PrivateDrop
sh install.sh
docker compose ps
curl -fsS http://127.0.0.1:18790/healthz
```

如果手头已有包含镜像的离线部署包，可以改用以下命令。

```bash
unzip PrivateDrop-0.3.1.zip
cd PrivateDrop
sh install.sh
docker compose ps
curl -fsS http://127.0.0.1:18790/healthz
```

应返回 `{"ok":true}`。脚本不会修改 Cloudflare、Lucky、Clash 或防火墙。离线包带 Linux amd64 镜像，x86_64 主机直接导入。其他架构，或仅拿到源代码时，脚本尝试从固定摘要的 Node 24 Alpine 基础镜像构建，需要能够访问 Docker 镜像仓库。ARM64 版本已通过模拟测试，未在实体 ARM 服务器上验证本次更新。镜像中没有预设密码、私人数据或测试密钥。服务进程以容器内的 node 用户运行。

如果要修改 compose.yaml，请先校验原包完整性并完成安装，再编辑配置并运行 `docker compose up -d`。安装脚本会检查包内校验清单，文件改过后不宜再次直接运行。没有 Node 运行时依赖需要手动下载。

### Portainer 可选路径

只选一种管理方式，避免为同一服务重复建立 Stack。使用 Portainer 管理时，先在目标主机执行 `docker load -i privatedrop-amd64.tar.gz`，或在 Images 中导入镜像。确认本地镜像名称为 `privatedrop:0.3.1`。在 Stacks → Add stack 中把名称设为 `privatedrop`，粘贴本包的 compose.yaml，保留本地镜像策略并部署。随后进入该容器 Console，选择 /bin/sh，执行 `cat /data/setup-code`。本例适用于 Docker Standalone，未针对 Swarm 配置。

### 已使用软路由 Tunnel 的 ARM64 服务器升级

如果使用独立提供的 ARM64 Portainer 镜像和软路由 Stack，在 Images → Import 上传 `privatedrop-0.3.1-arm64.tar.gz`。打开原有 Stack 的 Editor，将 app 服务的镜像改为 `privatedrop:0.3.1-arm64`，保留 `platform: linux/arm64`、`pull_policy: never`、原来的设备地址、端口、启动命令及数据卷。点 Update the stack，关闭重新拉取镜像。容器健康后刷新手机页面。不要把这个 Stack 替换成默认的仅本机配置。

## 2　让手机能安全访问

**使用一个独立的 HTTPS 子域名，例如 drop.example.com，并把整个域名根路径交给此应用。** 不建议挂在其他站点的子路径下，也不要共用 Vaultwarden 的域名。首次创建空间、日后使用和配对都访问同一个正式域名。不同浏览器和不同源的本地密钥互不共享。

默认只把容器 8787 端口发布到宿主机 127.0.0.1:18790。不要改成对所有接口开放的 18790:8787，不需要给公网 IPv6 添加入站规则。根据现有环境选一项。

**如果 cloudflared 在 Ubuntu 宿主机上运行**，在现有 Cloudflare Tunnel 增加一条 Published application 路由，主机名填写专用子域名，Service 选 HTTP，地址填 `127.0.0.1:18790`。如果用了 Lucky 且它运行在 host 网络，同机上游也可以使用这个地址。只需要一个入口。

**如果 cloudflared 是同机的独立 Docker 容器**，它的 127.0.0.1 指向它自己。建立只供两者使用的桥接网络。下列命令供使用 Compose、且容器不在 host 网络时选用，先将 `实际容器名` 替换为正在运行的连接器名称。

```bash
docker network create privatedrop-edge
docker network connect privatedrop-edge 实际容器名
docker compose -f compose.yaml -f tunnel.example.yaml up -d
```

在 Tunnel 路由中把上游设为 `http://privatedrop-web:8787`。容器重建可能丢失手工连接，请在原 cloudflared 的 Compose 定义中持久保留此外部网络。此后更新应用也要带上两个 -f 参数。不要让无关容器加入。若连接器在另一台机器，先准备受限的内网接入或把专用连接器放到同机，不能直接使用这里的回环地址。

**建议先设访问限制再开放域名。** 公共 Tunnel 主机名本身不等于访问控制。可在 Cloudflare Access 为整个子域名设仅本人可登录的策略，身份提供方开启多因素认证，先在各台设备的浏览器完成登录。会话到期时重新打开正式网址登录。若 API 被重定向到登录页，刷新恢复会话，不要给 API 单独设公开绕过。检查请求头 Authorization、X-Private-Drop 能到达服务端，允许 GET、POST、PUT、DELETE。该版本用 HTTPS 短轮询和约 4 MiB 的分块，代理的单请求限制应至少 5 MiB。无需新增 VPN。

为此子域名禁用额外的 HTML/JS 重写、脚本注入和强制缓存。保留应用的 CSP 和 no-store 响应头。不要记录请求正文、授权头、Cookie 或配对信息。若有其他合规访问入口，也可使用只对本人可达的 HTTPS 反向代理。外部网络、域名和 Cloudflare 配置没有随包自动部署。

## 3　初始化与配对

1. 在可信终端执行 `docker compose exec -T app cat /data/setup-code` 读取一次性初始化码。不要把它发到聊天或写进域名。完成初始化后文件会自动删除。
2. 在主设备上打开正式 HTTPS 网址，填入设备名和初始化码。浏览器会生成一份主设备恢复码。**先离线妥善备份，再确认创建**。初始化码和恢复码用途不同。仅有服务器备份无法替代恢复码。恢复码授予整个空间的访问和管理权限。
3. 主设备点「添加设备」并保持窗口打开。新设备访问同一 HTTPS 域名，在「连接已有空间」点「扫码配对」，允许相机权限，对准主设备的二维码。也可以点「从图片识别」选择截图，或输入 32 位配对码。识别成功后检查设备名称，再点「请求配对」。配对码 5 分钟内有效。二维码和截图应保密，用完删除。
4. 对比两端显示的 6 位数字和设备名称，完全一致才确认。新设备可以看到所有尚未过期的历史消息。最多 16 个身份，含主设备。
5. Android 使用 Chrome 菜单的「添加到主屏幕 / 安装应用」。Windows 和 Linux 可以从浏览器菜单安装或创建快捷方式，也可直接用浏览器。扫码若进入其他内置浏览器，改用目标浏览器手动输入配对码。安装最好使用已配对的同一浏览器配置文件。

「扫码配对」仅在新设备连接页面提供。浏览器若禁止相机，可改用截图识别或手动输入。识别由内置的 jsQR 1.4.0 完成，二维码必须来自同一站点。若反代覆盖了 Permissions-Policy，请确保本应用允许 `camera=(self)`。切换至后台、关闭、扫码成功或超时 60 秒时会停止取景。

## 4　日常使用

**切换主题**　打开「空间设置」就能选松石绿、海洋蓝、鸢尾紫、玫瑰粉、琥珀橙或石墨灰。手机端先点左上角菜单。显示模式可选浅色、深色或跟随系统。点选即生效，每个浏览器独立保存，同一浏览器的同源标签页会同步切换。主题设置不上传。

- **本机应用锁**　在「空间设置」中为当前浏览器设置 6 至 12 位数字 PIN，默认关闭。设置后立即锁定。点顶部锁形按钮可同时锁定同一浏览器的当前站点标签页。重新进入或单个页面闲置 5 分钟后也需解锁。锁定会清空未发送的草稿、打断传输，长视频播放或上传时请留意。忘记 PIN 时可清除本机配对，主设备需用原恢复码，其他设备需重新配对。请先保存恢复码。使用较长的随机 PIN，切勿与手机解锁码共用。
- **添加到桌面**　在「空间设置」中点「安装」。若浏览器没有提供安装弹窗，点「安装方法」查看手机与电脑的操作步骤。安装后仍需联网访问服务。
- **文字和剪贴板**　粘贴到输入区，检查后发送。桌面 Enter 发送，Shift + Enter 换行。另一端点「复制」。桌面可直接粘贴截图。浏览器拒绝剪贴板权限时可手动粘贴。应用不持续监控系统剪贴板。
- **原图与视频**　点击图片按钮、回形针或拖放文件，确认后点发送。在对话或预览里长按图片，选「保存原图」或「复制图片」。原图按原文件下载，保存位置由浏览器决定。支持的影片可按范围解密播放。若浏览器不支持某种编码，下载原文件播放。小于等于 24 MiB 的受支持图片会随滚动尝试加载原图预览，使用移动数据时请留意流量。
- **传输状态**　发送和下载文件时，输入框上方显示进度与本次传输的平均速度。下载进度按已解密的数据统计，实际落盘结果请查看浏览器下载列表。续传时，已完成分块计入百分比，但不重复计入上传速度。
- **上传恢复**　按 4 MiB 切块，支持暂停、重试。重开页面时可重新选择同一个原文件，核对已传分块后继续。每个浏览器只保留最近一份未完成上传的恢复记录。未完成的服务器分块在约 24 小时无进展后清理。添加或移除设备会使待传任务失效，请先完成正在进行的传输。
- **消息清理**　主设备打开「空间设置 → 自动清理」，可选择 1、3、7、14、30、90 天或跟随服务器默认值（初始 7 天）。手动选择优先于 KEEP_DAYS，设置在重启后保留。确认前会列出立即清理的消息数。修改适用于已有和新消息，按发送时间计算，收藏不参与自动清理。取消收藏后，已过期消息可能很快被清除。删除在所有设备上生效，无法撤销已下载或复制的副本。搜索仅在当前已加载内容中进行，可向上加载更早记录。
- **设备丢失**　在主设备「空间设置」中移除普通设备。退出此浏览器只清本机凭据，不等于撤销。主设备恢复使用同一身份，不会让原主设备失效。主设备或恢复码可能泄露时，应停用旧空间，换全新数据卷建立新空间，重新配对。
- **后台限制**　页面在前台时约每 2.2 秒检查更新。关闭应用、系统冻结网页或手机锁屏时不保证实时到达、大文件持续上传或后台通知。对方已发出的消息可在联网后补收。当前版本没有原生系统分享目标或后台同步代理。流式下载需要 Service Worker，无法启用时下载上限为 96 MiB。优先用新版 Chrome 或 Edge。

## 5　容量、升级与备份

从 0.1.0、0.2.0 或 0.3.0 升级时，请先备份数据卷和原有配置。保持原 Compose 项目名、数据卷名、端口、环境变量和域名。用新版安装包中的镜像或本地构建的镜像替换旧版，将原有 Compose 的镜像标签改为 `privatedrop:0.3.1`，更新原 Stack 或执行 `docker compose up -d`。启动后刷新各端所有标签页，仍使用原网址和浏览器时无需重新配对。启用应用锁前请关闭旧版本页面。回退旧版本前先在各端关闭应用锁，并核对 KEEP_DAYS，旧版不识别新保留设置。

编辑 compose.yaml 的 KEEP_DAYS（默认 7）和 QUOTA_GIB（默认 20），随后执行 `docker compose up -d`。配额统计已上传的文件长度、待传文件预留量和消息密文，未计入 SQLite、分块封装、日志和备份开销，请预留磁盘空间。数据在命名卷 data 中，保持 Compose 项目名不变。镜像只读，容器不需要宿主机目录或 Docker socket 权限。

可在维护窗口备份整个数据卷。以下为默认 Compose 配置的示例，备份文件应单独加密保管。

```bash
umask 077
docker compose stop app
docker compose run --rm --no-deps -T --entrypoint tar app -C /data -czf - . > privatedrop-backup.tar.gz
docker compose start app
tar -tzf privatedrop-backup.tar.gz
```

恢复时使用全新空卷，停止写入后从备份还原整个 /data，确保目录属于容器内 UID 1000。恢复旧快照可能恢复当时的设备权限，需重新检查。版本回退保护可能要求主设备使用恢复码重新登录。不要执行 `docker compose down -v`，它会删除空间数据。客户端密钥若全部丢失，服务端无法重建明文。

## 6　验收与开发

- 用手机移动网络发送一条无敏感信息的消息、一张图片和一段小视频，再由电脑下载原文件。测试切断网络、重新联网、移除测试设备。首次测试请避免使用密码或真实隐私文件。
- 本地开发需要 Node 24。无需 npm install。在项目目录运行 `node --test tests/*.test.mjs` 可使用临时目录执行一次集成测试。运行 `node server.mjs` 可从本机 localhost:8787 打开开发实例，开发数据目录默认为 ./data。不要把开发目录与正式实例混用。
- 也可运行 `docker compose -f compose.yaml -f build.yaml up -d --build` 从源码重建。基础镜像已固定摘要，更新时需主动检查新的安全修复并复测。
- QR 生成器来自 qrcode-terminal 0.12.0 内的 QRCode for JavaScript，授权和修改说明见 QR-LICENSE.txt、public/qr.js。扫码解码器来自 jsQR 1.4.0（Apache-2.0），使用上游原始 dist/jsQR.js，见 JSQR-LICENSE.txt。浏览器不会从第三方网站拉取 JS、字体或二维码。

## 界面预览

[桌面对话框](preview/desktop.png) · [手机布局](preview/phone.png) · [首次进入](preview/start.png)

[手机主题设置](preview/mobile-colors.png) · [鸢尾紫深色模式](preview/violet.png)

[本机 PIN 解锁](preview/pin-lock.png) · [长按图片](preview/press.png)

[新设备扫码配对](preview/pair-scan.png)
