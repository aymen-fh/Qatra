PY=backend/.venv/bin/python
.PHONY: secrets venv seed test run up-cloud
venv:
	cd backend && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
secrets:
	$(PY) scripts/gen_dev_secrets.py
seed:
	cd backend && .venv/bin/python -m app.seed --create-tables
test:
	cd backend && .venv/bin/python -m pytest -q
run:
	cd backend && .venv/bin/uvicorn app.main:app_factory --factory --reload --port 8000
up-cloud:
	docker compose -f infra/docker-compose.cloud.yml up -d --build
