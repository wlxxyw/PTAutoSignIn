#!/bin/sh
INIT_DIR=/init.d
INIT_ENV=/run/init.env
FLUXBOX_MENU_TEMPLATE=/usr/local/share/fluxbox_menu
TARGET_UID="${UID:-0}"

fail_init_user() {
  echo "init_user: $*" >&2
  exit 1
}

case "$TARGET_UID" in
  ''|*[!0-9]*)
    fail_init_user "invalid UID '$TARGET_UID'"
    ;;
esac

if [ "$TARGET_UID" -eq 0 ]; then
  RUN_USER="root"
  RUN_HOME="/root"
else
  if passwd_entry="$(getent passwd "$TARGET_UID" 2>/dev/null)" && [ -n "$passwd_entry" ]; then
    RUN_USER="$(printf '%s\n' "$passwd_entry" | cut -d: -f1)"
    RUN_HOME="$(printf '%s\n' "$passwd_entry" | cut -d: -f6)"
  else
    RUN_USER="${BROWSER_USER:-browser}"
    if getent passwd "$RUN_USER" >/dev/null 2>&1; then
      RUN_USER="user${TARGET_UID}"
    fi
    RUN_HOME="/home/${RUN_USER}"
    adduser -D -u "$TARGET_UID" -G root -h "$RUN_HOME" -s /bin/sh "$RUN_USER" \
      || fail_init_user "failed to create user ${RUN_USER} with UID ${TARGET_UID}"
  fi

  case "$RUN_HOME" in
    ''|'/'|'/nonexistent'|'/dev/null')
      RUN_HOME="/home/${RUN_USER}"
      ;;
  esac

  mkdir -p "$RUN_HOME" || fail_init_user "failed to create home ${RUN_HOME}"
  if ! id -nG "$RUN_USER" 2>/dev/null | tr ' ' '\n' | grep -qx 'root'; then
    addgroup "$RUN_USER" root 2>/dev/null || true
  fi
fi

mkdir -p "$RUN_HOME/.config/chromium" "$RUN_HOME/.cache" "$RUN_HOME/.fluxbox" \
  || fail_init_user "failed to create home directories under ${RUN_HOME}"

if [ ! -f "$RUN_HOME/.fluxbox/menu" ] && [ -f "$FLUXBOX_MENU_TEMPLATE" ]; then
  cp "$FLUXBOX_MENU_TEMPLATE" "$RUN_HOME/.fluxbox/menu" \
    || fail_init_user "failed to copy fluxbox menu"
  chmod 644 "$RUN_HOME/.fluxbox/menu" || fail_init_user "failed to chmod fluxbox menu"
fi

touch "$RUN_HOME/.vncpwd" || fail_init_user "failed to create ${RUN_HOME}/.vncpwd"
chmod 600 "$RUN_HOME/.vncpwd" || fail_init_user "failed to chmod ${RUN_HOME}/.vncpwd"
chown -R "${TARGET_UID}:root" "$RUN_HOME" \
  || fail_init_user "failed to chown ${RUN_HOME} to ${TARGET_UID}:root"

umask 022
printf "SUPERVISOR_RUN_USER='%s'\nSUPERVISOR_RUN_HOME='%s'\n" \
  "$RUN_USER" "$RUN_HOME" > "$INIT_ENV" || fail_init_user "failed to write ${INIT_ENV}"
chmod 644 "$INIT_ENV" || fail_init_user "failed to chmod ${INIT_ENV}"
echo "init_user: UID=${TARGET_UID}, USER=${RUN_USER}, HOME=${RUN_HOME}"

apply_init_env() {
  if [ -f "$INIT_ENV" ]; then
    set -a
    . "$INIT_ENV"
    set +a
  fi
}

# 执行自定义初始化脚本前先应用一次 /run/init.env
apply_init_env

# /init.d 中的自定义初始化脚本（可能被挂载覆盖）
if [ -d "$INIT_DIR" ]; then
  for script in "$INIT_DIR"/*; do
    [ -f "$script" ] && [ -x "$script" ] || continue
    # 每个自定义脚本执行前应用一次
    apply_init_env
    echo "executing init script: $script ..."
    "$script"
    # 每个自定义脚本执行完再应用一次（脚本可能修改了 /run/init.env）
    apply_init_env
  done
fi

if [ -z "${SUPERVISOR_RUN_USER:-}" ] || [ -z "${SUPERVISOR_RUN_HOME:-}" ]; then
  if [ "${UID:-0}" = "0" ]; then
    SUPERVISOR_RUN_USER=root
    SUPERVISOR_RUN_HOME=/root
  else
    echo "init_user: runtime user was not prepared for UID=${UID:-}" >&2
    exit 1
  fi
fi
export SUPERVISOR_RUN_USER SUPERVISOR_RUN_HOME
if [ $# -eq 0 ]; then # 未传入任何参数
  set -- -c /etc/supervisor/supervisord.conf -j /run/supervisord.pid
fi
echo "Starting supervisord with arguments: $@"
exec /usr/bin/supervisord "$@"

