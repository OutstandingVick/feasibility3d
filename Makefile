.PHONY: setup data test engine app demo desktop desktop-postgres desktop-postgres-all desktop-package desktop-package-linux desktop-package-windows desktop-package-macos clean

setup:
	python3 -m venv .venv
	.venv/bin/pip install -r engine/requirements.txt
	cd app && npm install

data:
	.venv/bin/python engine/generate.py

test:
	.venv/bin/python -m pytest engine -q

engine:
	APP_ENV=development .venv/bin/uvicorn engine.main:app --reload --port 8000

app:
	cd app && npm run dev

desktop-postgres:
	cd app && npm run desktop:postgres

desktop-postgres-all:
	cd app && npm run desktop:postgres -- --all

desktop:
	cd app && npm run desktop:dev

desktop-package:
	cd app && npm run desktop:package

desktop-package-linux:
	cd app && npm run desktop:postgres -- --target linux-x64 --target linux-arm64
	cd app && npm run desktop:package -- --linux

desktop-package-windows:
	cd app && npm run desktop:postgres -- --target win32-x64 --target win32-arm64
	cd app && npm run desktop:package -- --win

desktop-package-macos:
	cd app && npm run desktop:postgres -- --target darwin-x64 --target darwin-arm64
	cd app && npm run desktop:package -- --mac

demo:
	.venv/bin/python engine/generate.py; \
	APP_ENV=development .venv/bin/uvicorn engine.main:app --port 8000 & \
	sleep 2 && cd app && npm run dev

clean:
	rm -rf app/.next app/dist app/node_modules .venv data/readings.csv data/feasibility3d.db data/evidence
	find app/desktop/postgres -mindepth 1 ! -name README.md ! -name .gitkeep -exec rm -rf {} +
	find . -name __pycache__ -type d -exec rm -rf {} + 2>/dev/null || true
