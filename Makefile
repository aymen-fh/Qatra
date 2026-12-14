PY=backend/.venv/bin/python
.PHONY: demo secrets venv seed test run up-cloud
venv:
	cd backend && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
secrets:
	$(PY) scripts/gen_dev_secrets.py
seed:
	cd backend && .venv/bin/python -m app.seed --create-tables
demo:  ## DEMO data for a presentation (replaces the demo farmer's readings/history/notifications); keeps readings fresh
	cd backend && .venv/bin/python -m app.demo_data --yes --live
test:
	cd backend && .venv/bin/python -m pytest -q
run:
	cd backend && .venv/bin/uvicorn app.main:app_factory --factory --reload --port 8000
up-cloud:
	docker compose -f infra/docker-compose.cloud.yml up -d --build

.PHONY: edge-venv edge-test edge-sim pki acl firmware-ca
edge-venv:
	cd edge && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
edge-test:
	cd edge && .venv/bin/python -m pytest -q
edge-sim:
	cd edge && SIMULATE_HARDWARE=true EDGE_API_TOKEN=$${EDGE_API_TOKEN:?set EDGE_API_TOKEN} .venv/bin/python -m qatra_edge
pki:
	scripts/pki/make_ca.sh "$${SAN:-DNS:localhost,IP:127.0.0.1}"
acl:
	scripts/mqtt/render_acl.sh $${FARM:?set FARM=<farm_id>}
firmware-ca:
	cp secrets/pki/ca.crt firmware/sensor-node/certs/ca.pem && cp secrets/pki/ca.crt firmware/pump-controller/certs/ca.pem

.PHONY: dump-routes train-ids register-ids ml-venv train-irrigation ml-test register-model test-all
ml-venv:
	python3 -m venv ml/.venv && ml/.venv/bin/pip install numpy scikit-learn joblib pytest
train-irrigation:
	cd ml/irrigation && ../.venv/bin/python train.py
ml-test:
	ml/.venv/bin/python -m pytest -q ml/irrigation/tests ml/ids
register-model:
	cd backend && .venv/bin/python -m app.cli_models --file ../ml/irrigation/models/irrigation_rf_v1.joblib --metrics ../ml/irrigation/models/irrigation_rf_v1.json --purpose irrigation --version v1 --activate
dump-routes:
	cd backend && .venv/bin/python ../ml/ids/dump_routes.py
train-ids:
	cd ml/ids && ../.venv/bin/python train_http.py && ../.venv/bin/python train_flow.py
register-ids:
	cd backend && .venv/bin/python -m app.cli_models --file ../ml/ids/models/ids_http_v1.json --metrics ../ml/ids/models/ids_http_v1.json --purpose ids_http --version v1 --algorithm tfidf_logreg --activate
	cd backend && .venv/bin/python -m app.cli_models --file ../ml/ids/models/ids_flow_v1.json --metrics ../ml/ids/models/ids_flow_v1.json --purpose ids_flow --version v1 --algorithm random_forest --activate
test-all: test edge-test ml-test

.PHONY: demo-data mobile-get mobile-test mobile-web
demo-data:
	cd backend && .venv/bin/python tools/demo_data.py
mobile-get:
	cd mobile && flutter pub get
mobile-test:
	cd mobile && flutter analyze && flutter test
mobile-web:
	cd mobile && flutter run -d chrome --web-port 5555 --dart-define=API_BASE=http://localhost:8000

.PHONY: admin-install admin-dev admin-test admin-build
admin-install:
	cd dashboards && npm install
admin-dev:
	cd dashboards && npm run admin:dev
admin-test:
	cd dashboards && npm run admin:test
admin-build:
	cd dashboards && npm run admin:build

.PHONY: bench-cloud attack-demo
bench-cloud:
	ml/.venv/bin/python ml/benchmarks/run_benchmark.py --location cloud --irrigation --out ml/benchmarks/result_cloud.json
attack-demo:
	python3 security/attack-sim/attack.py brute-force && python3 security/attack-sim/attack.py injection
