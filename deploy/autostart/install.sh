#!/bin/sh
# Run on the machine itself, as the user that owns ~/tesla-cloudbox. No sudo.
#   close for good:  systemctl --user disable --now cloudbox.timer && docker compose -f deploy/compose.yml -f deploy/funnel.yml down   (never -v)
#   open again:      sh deploy/autostart/install.sh
set -e
cd "$(dirname "$0")"
[ "$(loginctl show-user "$(id -un)" -p Linger --value)" = yes ] || { echo "first: sudo loginctl enable-linger $(id -un)"; exit 1; }
mkdir -p ~/.config/systemd/user
cp cloudbox.service cloudbox.timer ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable cloudbox.timer
systemctl --user restart cloudbox.timer
systemctl --user start cloudbox.service
