FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive DISPLAY=:1 HOME=/home/user LANG=en_US.UTF-8
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl wget gnupg \
      xvfb x11vnc openbox tint2 xterm pcmanfm \
      novnc websockify \
      fonts-liberation fonts-noto-core fonts-noto-color-emoji fonts-dejavu-core fonts-vazirmatn \
      dbus-x11 xdg-utils locales \
 && wget -q -O /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb \
 && apt-get install -y --no-install-recommends /tmp/chrome.deb \
 && rm -rf /tmp/chrome.deb /var/lib/apt/lists/* \
 && locale-gen en_US.UTF-8 \
 && useradd -m -s /bin/bash user \
 && ln -sf /usr/share/novnc/vnc.html /usr/share/novnc/index.html
COPY rootfs/ /
RUN chmod +x /start.sh /usr/local/bin/chrome-wrapper
EXPOSE 8080
CMD ["/start.sh"]
