#!/bin/bash
set -e
PORT="${PORT:-8080}"
W="${RESOLUTION_W:-1280}"; H="${RESOLUTION_H:-720}"
if [ -z "$VNC_PASSWORD" ]; then
  VNC_PASSWORD=$(head -c 12 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 12)
  echo "VNC_PASSWORD not set. Generated password: $VNC_PASSWORD"
fi
mkdir -p /home/user/.config/openbox /home/user/.config/tint2 /tmp/.X11-unix
chmod 1777 /tmp/.X11-unix
cp -rn /etc/skel-desktop/. /home/user/.config/ 2>/dev/null || true
chown -R user:user /home/user
x11vnc -storepasswd "$VNC_PASSWORD" /tmp/vncpass >/dev/null && chown user /tmp/vncpass
export VNC_PASSWORD
exec su user -p -c "
export DISPLAY=:1 HOME=/home/user
Xvfb :1 -screen 0 ${W}x${H}x24 -nolisten tcp &
sleep 1
dbus-launch --exit-with-session openbox-session &
x11vnc -display :1 -rfbauth /tmp/vncpass -forever -shared -localhost -rfbport 5900 -noxdamage -quiet &
exec websockify --web /usr/share/novnc 0.0.0.0:$PORT localhost:5900
"
