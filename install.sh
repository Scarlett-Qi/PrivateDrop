#!/bin/sh
# Run inside the extracted package. This helper does not modify DNS, tunnels, or firewall rules.
set -eu
cd "$(dirname "$0")"
docker compose version >/dev/null
docker info >/dev/null
if [ -f SHA256SUMS ]; then sha256sum -c --quiet SHA256SUMS; fi
arch=$(docker info --format '{{.Architecture}}')
if [ -f privatedrop-amd64.tar.gz ] && { [ "$arch" = "x86_64" ] || [ "$arch" = "amd64" ]; }; then
    docker load -i privatedrop-amd64.tar.gz
else
    echo '正在从源代码构建镜像，需要拉取 Node 24 基础镜像和 npm 依赖。'
    docker build -t privatedrop:0.6.0 .
fi
docker compose -f compose.yaml up -d --wait --wait-timeout 60
echo 'PrivateDrop 已运行。默认入口 http://127.0.0.1:18790 仅限服务器本机。'
echo '在服务器本机将独立 HTTPS 子域名反代到这个入口。'
if docker compose -f compose.yaml exec -T app test -f /data/setup-code; then
    echo '请在可信终端执行以下命令读取一次性初始化码，不要发给其他人。'
    echo 'docker compose exec -T app cat /data/setup-code'
else
    echo '已有私人空间，原数据卷保持不变。'
fi
