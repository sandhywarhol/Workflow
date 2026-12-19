#!/bin/bash
# Builds a native macOS app (Electron) from the Vite build in ./dist
set -e
cd "$(dirname "$0")/.."

NAME="Creative Workflow"
OUT="build-mac/$NAME.app"
SRC="node_modules/electron/dist/Electron.app"
[ -d "$SRC" ] || { echo "Electron not installed. Run: npm install"; exit 1; }

rm -rf "$OUT" "build-mac/Creative Workflow by Gressandhy.app"
mkdir -p build-mac
cp -R "$SRC" "$OUT"

# App payload
APP="$OUT/Contents/Resources/app"
mkdir -p "$APP/web"
cp -R dist/* "$APP/web/"
cp electron/main.js "$APP/main.js"
cp electron/preload.js "$APP/preload.js"
cat > "$APP/package.json" << 'EOF'
{ "name": "creative-workflow", "version": "1.0.0", "main": "main.js" }
EOF

# Icon
python3 scripts/prepare_brand.py icns "$OUT/Contents/Resources/electron.icns"

# Rename executable & metadata
mv "$OUT/Contents/MacOS/Electron" "$OUT/Contents/MacOS/$NAME"
P="$OUT/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleExecutable '$NAME'" "$P"
/usr/libexec/PlistBuddy -c "Set :CFBundleName '$NAME'" "$P"
/usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName '$NAME by Gressandhy'" "$P" 2>/dev/null || \
/usr/libexec/PlistBuddy -c "Add :CFBundleDisplayName string '$NAME by Gressandhy'" "$P"
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier com.gressandhy.creativeworkflow" "$P"

# Ad-hoc sign so macOS will launch the modified bundle
codesign --force --deep --sign - "$OUT" >/dev/null 2>&1 || true
echo "Built: $OUT"
