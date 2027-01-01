FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium xvfb pulseaudio nodejs npm python3-gi gir1.2-gst-plugins-base-1.0 gir1.2-gstreamer-1.0 \
    gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-plugins-bad gstreamer1.0-plugins-ugly gstreamer1.0-pulseaudio gstreamer1.0-x \
    fonts-noto-core fonts-noto-color-emoji ca-certificates tini iptables \
  && rm -rf /var/lib/apt/lists/*
RUN useradd -m -u 10001 cloudbox && mkdir /data && chown cloudbox /data
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY . .
# Sign-in of the browser itself is off: it cannot finish in Debian's build, and the next start then signs out of Google's web pages.
# The other policies keep away Chromium's own boxes (save password, notifications, location, downloads): touches reach only the page, so nobody could close them.
COPY deploy/chromium-policy.json /etc/chromium/policies/managed/cloudbox.json
USER cloudbox
ENV DATA_DIR=/data
# Without -g: only the server gets the stop signal, it closes the browser in order.
ENTRYPOINT ["tini", "--", "/app/deploy/start.sh"]
