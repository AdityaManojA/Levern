#!/usr/bin/env bash
# Rebuild both cats and copy them into the app (about 30 minutes).
set -e
cd "$(dirname "$0")"
TF_CAT=cookie python -u build.py > build-cookie.log 2>&1
python -u build.py > build.log 2>&1
python sync.py > sync.log 2>&1
echo "cookie: $(tail -1 build-cookie.log)"; echo "mochi: $(tail -1 build.log)"; cat sync.log
