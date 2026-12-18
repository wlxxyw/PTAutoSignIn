#!/bin/sh

export DISPLAY=:99

# 显式等待X显示就绪，最多等待30秒
for i in $(seq 1 30); do
    if timeout 1s xset q >/dev/null 2>&1; then
        echo "X display :99 is ready."
        break
    fi
    echo "Waiting for X display :99... ($i/30)"
    sleep 1
done

# 超时则退出，让supervisord处理
if ! timeout 1s xset q >/dev/null 2>&1; then
    echo "X display :99 did not become ready in time." >&2
    exit 1
fi

AUTH_OPTION=""
VNC_PASS_FILE="${HOME:-/root}/.vncpwd"
if [ -n "$VNC_PASS" ]; then
  printf "%s" "$VNC_PASS" | vncpasswd -f > "$VNC_PASS_FILE"
  chmod 600 "$VNC_PASS_FILE"
  AUTH_OPTION="-SecurityTypes VncAuth -PasswordFile $VNC_PASS_FILE"
else
  AUTH_OPTION="-SecurityTypes None"
fi
exec x0vncserver -display :99 $AUTH_OPTION -rfbport 5900
