#!/bin/bash
# Creative Workflow by Gressandhy — double-click to launch
cd "$(dirname "$0")"
[ -d node_modules ] || npm install
[ -d dist ] || npm run build
(sleep 2 && open "http://127.0.0.1:5173") &
npm run preview
