FROM alpine:3.23

# 更换阿里云镜像源，并启用 community 仓库以安装 chromium
RUN sed -i 's/dl-cdn.alpinelinux.org/mirrors.aliyun.com/g' /etc/apk/repositories \
    && echo "http://mirrors.aliyun.com/alpine/v3.23/community" >> /etc/apk/repositories \
    && apk add --no-cache \
        bash \
        xvfb \
        fluxbox \
        tigervnc \
        supervisor \
        ttf-freefont \
        fontconfig \
        font-wqy-zenhei \
        chromium \
    && fc-cache -fv

# 预安装 xterm，供 fluxbox 菜单直接启动（非 root 用户也可运行）
RUN apk add --no-cache xterm

# 环境变量：虚拟显示、分辨率、VNC 密码（空为无认证）
ENV DISPLAY=:99 \
    SCREEN_WIDTH=1366 \
    SCREEN_HEIGHT=768 \
    SCREEN_DEPTH=16 \
    SUPERVISOR_WEB_USERNAME=admin \
    SUPERVISOR_WEB_PASSWORD=admin \
    SUPERVISOR_WEB_PORT=9001 \
    BROWSER_PORT=9222 \
    UID=0 \
    VNC_PASS=

# 复制 启动脚本
COPY start_vnc.sh /etc/supervisor/conf.d/start_vnc.sh
COPY start_fluxbox.sh /etc/supervisor/conf.d/start_fluxbox.sh
COPY start_browser.sh /etc/supervisor/conf.d/start_browser.sh
# 复制 fluxbox 菜单模板
COPY fluxbox-menu /usr/local/share/fluxbox_menu
# 复制 supervisor 主配置
COPY supervisord.conf /etc/supervisor/supervisord.conf
# 复制 启动脚本 包含必须执行的用户初始化逻辑
COPY start.sh /start.sh
RUN chmod 755 /start.sh

# 暴露 VNC 端口
EXPOSE 5900

ENTRYPOINT ["/start.sh"]
