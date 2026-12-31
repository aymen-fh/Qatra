# Qatra v4: Node.js API + MongoDB + React dashboards + Flutter app. Python (ml/) is for model TRAINING only.
.PHONY: install secrets mongo seed demo run dev-admin dev-security test typecheck up down

install:                ## npm deps for the API and the dashboards
	cd backend && npm install
	cd dashboards && npm install
secrets:                ## JWT + forensics keys in backend/secrets and backend/.env (never overwrites)
	cd backend && npm run secrets
mongo:                  ## local MongoDB for development (data in .data/mongo, git-ignored)
	mkdir -p .data/mongo && mongod --dbpath .data/mongo --bind_ip 127.0.0.1
seed:                   ## crops, soil types, 3 demo users, demo farm with 2 irrigation lines
	cd backend && npm run seed
demo: secrets seed      ## DEMO data (3 days of readings, irrigation history, AI predictions, alerts). Needs `make mongo` running
	cd backend && npm run demo -- --yes
demo-security:          ## DEMO attacks from documentation IPs through the real IDS: cases, evidence, a report (only when there are no cases yet)
	cd backend && npm run demo:security
attack-demo:            ## harmless attack-shaped requests to the API on localhost, to watch the security dashboard react live
	cd backend && npm run demo:security -- --live
run:                    ## API on :8000 (REST + /ws + MQTT worker; SIMULATE_HARDWARE=true in backend/.env gives a fake ESP32)
	cd backend && npm run dev
dev-admin:
	cd dashboards && API_URL=http://127.0.0.1:8000 npm run admin:dev
dev-security:
	cd dashboards && API_URL=http://127.0.0.1:8000 npm run security:dev
test:
	cd backend && npm test
	cd dashboards && npm run admin:test && npm run security:test
typecheck:
	cd backend && npm run typecheck
up:                     ## server stack in Docker (MongoDB + Mosquitto + API). Not run yet: Docker is not installed on the dev machine
	docker compose -f infra/docker-compose.yml up -d --build
down:
	docker compose -f infra/docker-compose.yml down

.PHONY: pki acl firmware-ca dashboards-build
pki:
	scripts/pki/make_ca.sh "$${SAN:-DNS:localhost,IP:127.0.0.1}"
acl:
	scripts/mqtt/render_acl.sh $${FARM:?set FARM=<farm_id>}
firmware-ca:
	cp secrets/pki/ca.crt firmware/sensor-node/certs/ca.pem && cp secrets/pki/ca.crt firmware/pump-controller/certs/ca.pem
dashboards-build:
	cd dashboards && npm run admin:build && npm run security:build

# ---- machine learning (offline, Python). Runtime inference is Node; these produce the JSON models it loads.
.PHONY: ml-venv train-irrigation train-ids export-models register-models ml-test dump-routes bench-cloud demo-security attack-demo
ml-venv:
	python3 -m venv ml/.venv && ml/.venv/bin/pip install numpy scikit-learn joblib pytest
train-irrigation:
	cd ml/irrigation && ../.venv/bin/python train.py
train-ids:
	cd ml/ids && ../.venv/bin/python train_http.py && ../.venv/bin/python train_flow.py
export-models:          ## joblib -> JSON for Node + parity fixtures (run after every retrain, then `make test`)
	ml/.venv/bin/python ml/export/export_models.py
register-models:        ## SHA-256 + register the three models in MongoDB (active)
	cd backend && npm run models -- register ../ml/irrigation/models/irrigation_rf_v1.model.json irrigation v1 --activate
	cd backend && npm run models -- register ../ml/ids/models/ids_http_v1.json ids_http v1 --activate
	cd backend && npm run models -- register ../ml/ids/models/ids_flow_v1.json ids_flow v1 --activate
ml-test:
	ml/.venv/bin/python -m pytest -q ml/irrigation/tests ml/ids

.PHONY: mobile-get mobile-test mobile-web
mobile-get:
	cd mobile && flutter pub get
mobile-test:
	cd mobile && flutter analyze && flutter test
mobile-web:
	cd mobile && flutter run -d chrome --web-port 5555 --dart-define=API_BASE=http://localhost:8000
