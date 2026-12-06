#!/usr/bin/env bash
# Restart the unified flight search app
cd "$(dirname "$0")"
pip install -q fast-flights flights fastmcp streamlit pandas 2>/dev/null || true
python3 -c "import ratelimit" 2>/dev/null || { d=$(python3 -c 'import site;print(site.getsitepackages()[0])')/ratelimit; mkdir -p "$d"; cp ratelimit_shim.py "$d/__init__.py"; }
node -e "require('playwright')" 2>/dev/null || echo "WARN: Node Playwright missing; Cheapflights provider will report an error"
pkill -f "streamlit run app.py" 2>/dev/null
exec streamlit run app.py --server.port 8501 --server.headless true
