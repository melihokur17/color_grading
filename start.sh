#!/bin/sh
# Starts the app and opens it in the browser. The first time it installs what it needs into this folder. Ctrl+C stops it.
cd "$(dirname "$0")" || exit 1
export UV_TORCH_BACKEND=cpu
setup() {
  echo "Installing. The first time can take a few minutes."
  UV=$(command -v uv) || UV="$PWD/.uv/uv"
  if [ ! -x "$UV" ]; then
    curl -LsSf https://astral.sh/uv/install.sh | env UV_UNMANAGED_INSTALL="$PWD/.uv" sh || return 1
  fi
  [ -x .venv/bin/python ] || "$UV" venv --python 3.12 .venv || return 1
  "$UV" pip install --python .venv/bin/python -r requirements.txt || return 1
  cp requirements.txt .venv/installed
}
if ! cmp -s requirements.txt .venv/installed; then
  setup || { echo "The installation failed. Check your internet connection and try again."; exit 1; }
fi
exec .venv/bin/python app/server.py --open
