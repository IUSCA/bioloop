#!/bin/sh
set -eu

# Strict values make generated JavaScript safe and make configuration errors explicit.
sidebar=${CFNDAP_OHIF_VIRTUAL_SIDEBAR:-1}
metadata=${CFNDAP_OHIF_LAZY_METADATA:-1}
eviction=${CFNDAP_OHIF_AUTO_EVICTION:-1}
debug=${CFNDAP_OHIF_DEBUG:-0}
initial=${CFNDAP_OHIF_INITIAL_SERIES_LIMIT:-1}
for value in "$sidebar" "$metadata" "$eviction" "$debug"; do
  case "$value" in 0|1) ;; *) echo 'OHIF feature settings must be 0 or 1' >&2; exit 1 ;; esac
done
case "$initial" in ''|*[!0-9]*|0*) echo 'OHIF initial series limit must be an integer from 1 to 64' >&2; exit 1 ;; esac
if [ "${#initial}" -gt 2 ] || [ "$initial" -gt 64 ]; then
  echo 'OHIF initial series limit must be an integer from 1 to 64' >&2
  exit 1
fi

output_dir=${CFNDAP_OHIF_HTML_DIR:-/usr/share/nginx/html}
bootstrap=${CFNDAP_OHIF_BOOTSTRAP_FILE:-/opt/cfndap/performance-bootstrap.js}
temporary="$output_dir/cfndap-performance.settings.tmp"
printf 'window.CFNDAP_OHIF_DEPLOYMENT_SETTINGS={virtualSidebar:"%s",lazyMetadata:"%s",autoEviction:"%s",debug:"%s",initialSeriesLimit:"%s"};\n' \
  "$sidebar" "$metadata" "$eviction" "$debug" "$initial" > "$temporary"
cat "$bootstrap" >> "$temporary"
mv "$temporary" "$output_dir/cfndap-performance.settings"
