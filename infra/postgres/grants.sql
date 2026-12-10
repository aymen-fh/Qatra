-- Run ONCE after migrations, as the owner role (qatra_owner). NOT RUN YET: no PostgreSQL on the dev machine (see docs/ASSUMPTIONS.md).
-- qatra_app: DML only, no DDL. Append-only tables lose UPDATE/DELETE. Evidence/custody INSERTs are reserved for qatra_forensics.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM qatra_app, qatra_forensics;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO qatra_app, qatra_forensics;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO qatra_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO qatra_app, qatra_forensics;

-- append-only: the application can only add rows
REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs, chain_of_custody FROM qatra_app, qatra_forensics;

-- forensics tables: written only by the forensics role (the API process connects with it for these tables, see docs/deployment.md)
REVOKE INSERT, UPDATE, DELETE ON evidence, chain_of_custody, forensic_reports, encryption_keys FROM qatra_app;
GRANT SELECT ON evidence, chain_of_custody, forensic_reports, encryption_keys, security_cases, case_timeline, users, devices TO qatra_forensics;
GRANT INSERT ON evidence, chain_of_custody, forensic_reports, encryption_keys, case_timeline TO qatra_forensics;
GRANT SELECT ON api_request_logs, security_events, audit_logs, login_attempts, sessions, ids_detections, response_actions TO qatra_forensics;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO qatra_app;
