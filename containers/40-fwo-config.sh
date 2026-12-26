#!/bin/sh
set -eu

escape_js() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g' | tr -d '\r\n'
}

API_URL="$(escape_js "${VITE_API_URL:-}")"
CHANNEL_URL="$(escape_js "${VITE_CHANNEL_URL:-}")"

cat <<EOF > /usr/share/nginx/html/config.js
window.__FWO_CONFIG__ = {
  VITE_API_URL: "${API_URL}",
  VITE_CHANNEL_URL: "${CHANNEL_URL}"
};
EOF
