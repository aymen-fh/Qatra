-- =====================================================================
-- Qatra (قطرة) Secure Smart Irrigation Platform — PostgreSQL 16 schema
-- Local-first deployment: this database runs on the farm's Banana Pi BPI-M5.
-- Generated from the database specification (see database document).
-- LOCAL AMENDMENTS (agreed with the project owner; everything else is the original file):
--   A1  users.email optional + users.phone unique + CHECK (email OR phone)   -- phone sign-up for farmers
--   A2  alerts.kind adds 'help_request'                                      -- "ask the admin for help" flow in the app
--   A3  super_admin MFA check relaxed until the first login                  -- first-login MFA enrolment in the security dashboard
-- =====================================================================
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;  -- gen_random_uuid(), digest()

-- ---------------------------------------------------------- Identity & Access
-- المستخدمون
CREATE TABLE users (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    full_name                VARCHAR(120) NOT NULL,
    email                    VARCHAR(160) UNIQUE,                 -- AMENDMENT A1: optional, farmers may sign up with a phone only
    phone                    VARCHAR(20) UNIQUE,                  -- AMENDMENT A1: E.164, unique
    password_hash            TEXT NOT NULL,
    role                     TEXT NOT NULL CHECK (role IN ('farmer', 'admin', 'super_admin')),
    status                   TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'locked', 'disabled')),
    mfa_enabled              BOOLEAN NOT NULL DEFAULT false,
    mfa_secret_enc           BYTEA,
    failed_login_count       SMALLINT NOT NULL DEFAULT 0,
    locked_until             TIMESTAMPTZ,
    last_login_at            TIMESTAMPTZ,
    last_login_ip            INET,
    preferred_lang           VARCHAR(5) NOT NULL DEFAULT 'ar',
    created_by               UUID,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at               TIMESTAMPTZ,
    PRIMARY KEY (id),
    CHECK (email IS NOT NULL OR phone IS NOT NULL),                              -- AMENDMENT A1
    CHECK (role <> 'super_admin' OR mfa_enabled OR last_login_at IS NULL)        -- AMENDMENT A3: a new super_admin may exist un-enrolled until the first login, which requires MFA setup
);

-- الجلسات
CREATE TABLE sessions (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    user_id                  UUID NOT NULL,
    refresh_token_hash       TEXT NOT NULL UNIQUE,
    family_id                UUID NOT NULL,
    user_agent               TEXT,
    ip                       INET,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at               TIMESTAMPTZ NOT NULL,
    revoked_at               TIMESTAMPTZ,
    revoked_reason           VARCHAR(60),
    PRIMARY KEY (id)
);

-- محاولات الدخول
CREATE TABLE login_attempts (
    id                       BIGINT GENERATED ALWAYS AS IDENTITY NOT NULL,
    email_tried              VARCHAR(160) NOT NULL,
    user_id                  UUID,
    ip                       INET NOT NULL,
    user_agent               TEXT,
    success                  BOOLEAN NOT NULL,
    failure_reason           VARCHAR(40),
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (id)
);

-- طلبات استعادة كلمة المرور
CREATE TABLE password_resets (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    user_id                  UUID NOT NULL,
    token_hash               TEXT NOT NULL UNIQUE,
    expires_at               TIMESTAMPTZ NOT NULL,
    used_at                  TIMESTAMPTZ,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (id)
);

-- رموز الإشعارات
CREATE TABLE push_tokens (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    user_id                  UUID NOT NULL,
    fcm_token                TEXT NOT NULL UNIQUE,
    platform                 TEXT NOT NULL CHECK (platform IN ('android', 'ios', 'web')),
    last_seen_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (id)
);

-- ---------------------------------------------------------- Agriculture
-- أنواع التربة
CREATE TABLE soil_types (
    code                     VARCHAR(10) NOT NULL,
    name_ar                  VARCHAR(60) NOT NULL,
    name_en                  VARCHAR(60) NOT NULL,
    sa_mm_per_m              NUMERIC(6,1) NOT NULL CHECK (sa_mm_per_m > 0),
    PRIMARY KEY (code)
);

-- المحاصيل
CREATE TABLE crops (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    code                     VARCHAR(30) NOT NULL UNIQUE,
    name_ar                  VARCHAR(80) NOT NULL,
    name_en                  VARCHAR(80) NOT NULL,
    category                 VARCHAR(30) NOT NULL,
    is_perennial             BOOLEAN NOT NULL DEFAULT false,
    stage_ini_days           SMALLINT,
    stage_dev_days           SMALLINT,
    stage_mid_days           SMALLINT,
    stage_late_days          SMALLINT,
    kc_ini                   NUMERIC(4,2),
    kc_mid_humid             NUMERIC(4,2),
    kc_mid_arid              NUMERIC(4,2),
    kc_end_humid             NUMERIC(4,2),
    kc_end_arid              NUMERIC(4,2),
    kc_monthly               JSONB,
    root_depth_min_m         NUMERIC(4,2) NOT NULL,
    root_depth_max_m         NUMERIC(4,2) NOT NULL,
    p_fraction               NUMERIC(3,2) NOT NULL CHECK (p_fraction > 0 AND p_fraction < 1),
    t_min_c                  NUMERIC(4,1),
    t_opt_min_c              NUMERIC(4,1),
    t_opt_max_c              NUMERIC(4,1),
    t_max_c                  NUMERIC(4,1),
    notes                    TEXT,
    source                   VARCHAR(40) NOT NULL DEFAULT 'FAO-24',
    is_active                BOOLEAN NOT NULL DEFAULT true,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (id),
    CHECK (root_depth_min_m <= root_depth_max_m),
    CHECK (kc_mid_arid IS NOT NULL OR kc_monthly IS NOT NULL OR notes IS NOT NULL)
);

-- المزارع
CREATE TABLE farms (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    owner_id                 UUID NOT NULL,
    name                     VARCHAR(100) NOT NULL,
    location_text            VARCHAR(200),
    lat                      NUMERIC(9,6) CHECK (lat BETWEEN -90 AND 90),
    lng                      NUMERIC(9,6) CHECK (lng BETWEEN -180 AND 180),
    area_m2                  NUMERIC(12,2) CHECK (area_m2 > 0),
    default_soil_type        VARCHAR(10),
    timezone                 VARCHAR(40) NOT NULL DEFAULT 'Africa/Tripoli',
    water_source             VARCHAR(40),
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at               TIMESTAMPTZ,
    PRIMARY KEY (id)
);

-- خطوط الري
CREATE TABLE irrigation_lines (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    farm_id                  UUID NOT NULL,
    name                     VARCHAR(80) NOT NULL,
    crop_id                  UUID,
    planting_date            DATE,
    area_m2                  NUMERIC(10,2) NOT NULL CHECK (area_m2 > 0),
    soil_type                VARCHAR(10) NOT NULL,
    irrigation_method        TEXT NOT NULL DEFAULT 'drip' CHECK (irrigation_method IN ('drip', 'sprinkler', 'surface')),
    efficiency               NUMERIC(3,2) NOT NULL DEFAULT 0.90 CHECK (efficiency > 0 AND efficiency <= 1),
    emitters_count           INTEGER,
    emitter_lph              NUMERIC(6,2),
    flow_rate_lpm            NUMERIC(7,2),
    moisture_target          NUMERIC(5,2) CHECK (moisture_target BETWEEN 0 AND 100),
    moisture_min_override    NUMERIC(5,2),
    max_runtime_min          SMALLINT NOT NULL DEFAULT 60,
    mode                     TEXT NOT NULL DEFAULT 'auto' CHECK (mode IN ('auto', 'manual', 'off')),
    status                   TEXT NOT NULL DEFAULT 'normal' CHECK (status IN ('normal', 'safe_mode', 'fault')),
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (id),
    UNIQUE (farm_id, name)
);

-- جداول الري
CREATE TABLE irrigation_schedules (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    line_id                  UUID NOT NULL,
    kind                     TEXT NOT NULL CHECK (kind IN ('ai', 'fixed', 'threshold')),
    days_of_week             SMALLINT[],
    start_time               TIME,
    duration_min             SMALLINT CHECK (duration_min > 0),
    volume_l                 NUMERIC(10,2),
    threshold_pct            NUMERIC(5,2),
    enabled                  BOOLEAN NOT NULL DEFAULT true,
    created_by               UUID,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (id)
);

-- نوافذ الزراعة
CREATE TABLE crop_planting_windows (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    crop_id                  UUID NOT NULL,
    region                   VARCHAR(60) NOT NULL DEFAULT 'libya_coast',
    season                   TEXT NOT NULL CHECK (season IN ('spring', 'summer', 'autumn', 'winter')),
    start_month              SMALLINT NOT NULL CHECK (start_month BETWEEN 1 AND 12),
    start_day                SMALLINT NOT NULL CHECK (start_day BETWEEN 1 AND 31),
    end_month                SMALLINT NOT NULL CHECK (end_month BETWEEN 1 AND 12),
    end_day                  SMALLINT NOT NULL CHECK (end_day BETWEEN 1 AND 31),
    source                   VARCHAR(120),
    notes                    TEXT,
    PRIMARY KEY (id),
    UNIQUE (crop_id, region, season)
);

-- ملاءمة التربة للمحصول
CREATE TABLE crop_soil_suitability (
    crop_id                  UUID NOT NULL,
    soil_type                VARCHAR(10) NOT NULL,
    suitability              TEXT NOT NULL CHECK (suitability IN ('suitable', 'conditional', 'unsuitable')),
    note_ar                  TEXT,
    PRIMARY KEY (crop_id, soil_type)
);

-- فحوصات ملاءمة الزراعة
CREATE TABLE planting_checks (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    user_id                  UUID NOT NULL,
    line_id                  UUID,
    crop_id                  UUID NOT NULL,
    soil_type                VARCHAR(10) NOT NULL,
    check_date               DATE NOT NULL DEFAULT CURRENT_DATE,
    mean_temp_c              NUMERIC(4,1),
    verdict                  TEXT NOT NULL CHECK (verdict IN ('suitable', 'conditional', 'unsuitable', 'unknown')),
    reasons                  JSONB,
    next_window_start        DATE,
    expected_harvest         DATE,
    confirmed                BOOLEAN NOT NULL DEFAULT false,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (id)
);

-- ---------------------------------------------------------- IoT & Irrigation
-- الخوادم المحلية (البوابات الطرفية)
CREATE TABLE edge_gateways (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    farm_id                  UUID NOT NULL,
    name                     VARCHAR(80) NOT NULL,
    hardware_model           VARCHAR(40) NOT NULL DEFAULT 'BPI-M5',
    serial                   VARCHAR(60) UNIQUE,
    os_version               VARCHAR(60),
    agent_version            VARCHAR(20),
    ip_local                 INET,
    cert_fingerprint         VARCHAR(100),
    relay_connected          BOOLEAN NOT NULL DEFAULT false,
    status                   TEXT NOT NULL DEFAULT 'offline' CHECK (status IN ('online', 'offline', 'degraded')),
    last_seen_at             TIMESTAMPTZ,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (id)
);

-- الأجهزة
CREATE TABLE devices (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    farm_id                  UUID NOT NULL,
    gateway_id               UUID NOT NULL,
    line_id                  UUID,
    type                     TEXT NOT NULL DEFAULT 'field_controller' CHECK (type IN ('field_controller', 'extension_node')),
    hardware_model           VARCHAR(40) NOT NULL DEFAULT 'ESP32',
    mac                      MACADDR NOT NULL UNIQUE,
    serial                   VARCHAR(60),
    firmware_version         VARCHAR(20),
    mqtt_client_id           VARCHAR(80) NOT NULL UNIQUE,
    trust_status             TEXT NOT NULL DEFAULT 'pending' CHECK (trust_status IN ('pending', 'approved', 'quarantined', 'revoked')),
    last_seen_at             TIMESTAMPTZ,
    last_ip                  INET,
    rssi                     SMALLINT,
    registered_by            UUID,
    approved_by              UUID,
    approved_at              TIMESTAMPTZ,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (id),
    CHECK (trust_status <> 'approved' OR approved_by IS NOT NULL)
);

-- بيانات اعتماد الأجهزة
CREATE TABLE device_credentials (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    device_id                UUID NOT NULL,
    kind                     TEXT NOT NULL CHECK (kind IN ('password', 'certificate')),
    mqtt_username            VARCHAR(80) NOT NULL UNIQUE,
    secret_hash              TEXT,
    cert_fingerprint         VARCHAR(100),
    issued_by                UUID NOT NULL,
    issued_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at               TIMESTAMPTZ,
    revoked_at               TIMESTAMPTZ,
    PRIMARY KEY (id),
    CHECK (secret_hash IS NOT NULL OR cert_fingerprint IS NOT NULL)
);

-- الحساسات
CREATE TABLE sensors (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    device_id                UUID NOT NULL,
    line_id                  UUID NOT NULL,
    kind                     TEXT NOT NULL CHECK (kind IN ('soil_moisture', 'air_temperature', 'air_humidity', 'flow')),
    model                    VARCHAR(40),
    unit                     VARCHAR(10) NOT NULL,
    calib_dry_raw            INTEGER,
    calib_wet_raw            INTEGER,
    min_valid                NUMERIC(8,2),
    max_valid                NUMERIC(8,2),
    pulses_per_litre         NUMERIC(7,2),
    is_active                BOOLEAN NOT NULL DEFAULT true,
    PRIMARY KEY (id)
);

-- قراءات الحساسات
CREATE TABLE sensor_readings (
    id                       BIGINT GENERATED ALWAYS AS IDENTITY NOT NULL,
    sensor_id                UUID NOT NULL,
    line_id                  UUID NOT NULL,
    gateway_id               UUID,
    value                    NUMERIC(8,2) NOT NULL,
    raw_value                INTEGER,
    quality                  TEXT NOT NULL DEFAULT 'ok' CHECK (quality IN ('ok', 'suspect', 'invalid')),
    recorded_at              TIMESTAMPTZ NOT NULL,
    received_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (id, recorded_at)
) PARTITION BY RANGE (recorded_at);
CREATE TABLE sensor_readings_2026_12 PARTITION OF sensor_readings FOR VALUES FROM ('2026-12-01') TO ('2027-01-01');
CREATE TABLE sensor_readings_2027_01 PARTITION OF sensor_readings FOR VALUES FROM ('2027-01-01') TO ('2027-02-01');
CREATE TABLE sensor_readings_default PARTITION OF sensor_readings DEFAULT;

-- الصمامات
CREATE TABLE valves (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    farm_id                  UUID NOT NULL,
    line_id                  UUID NOT NULL UNIQUE,
    device_id                UUID NOT NULL,
    relay_channel            SMALLINT NOT NULL,
    gpio_pin                 SMALLINT,
    active_low               BOOLEAN NOT NULL DEFAULT true,
    normally_closed          BOOLEAN NOT NULL DEFAULT true,
    state                    TEXT NOT NULL DEFAULT 'closed' CHECK (state IN ('open', 'closed', 'fault')),
    last_changed_at          TIMESTAMPTZ,
    PRIMARY KEY (id),
    UNIQUE (device_id, relay_channel)
);

-- المضخات
CREATE TABLE pumps (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    farm_id                  UUID NOT NULL,
    device_id                UUID NOT NULL UNIQUE,
    flow_sensor_id           UUID,
    no_flow_timeout_s        SMALLINT NOT NULL DEFAULT 10,
    flow_rate_lpm            NUMERIC(7,2) NOT NULL,
    power_w                  NUMERIC(7,1),
    max_runtime_min          SMALLINT NOT NULL DEFAULT 60,
    state                    TEXT NOT NULL DEFAULT 'off' CHECK (state IN ('on', 'off', 'fault')),
    last_changed_at          TIMESTAMPTZ,
    PRIMARY KEY (id)
);

-- أحداث الري
CREATE TABLE irrigation_events (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    line_id                  UUID NOT NULL,
    valve_id                 UUID NOT NULL,
    pump_id                  UUID NOT NULL,
    trigger                  TEXT NOT NULL CHECK (trigger IN ('ai', 'schedule', 'threshold', 'manual', 'emergency_stop')),
    triggered_by_user        UUID,
    prediction_id            UUID,
    planned_start            TIMESTAMPTZ,
    started_at               TIMESTAMPTZ,
    ended_at                 TIMESTAMPTZ,
    planned_volume_l         NUMERIC(10,2),
    actual_volume_l          NUMERIC(10,2),
    flow_verified            BOOLEAN,
    duration_s               INTEGER,
    moisture_before          NUMERIC(5,2),
    moisture_after           NUMERIC(5,2),
    status                   TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'aborted', 'failed')),
    abort_reason             VARCHAR(120),
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (id),
    CHECK (ended_at IS NULL OR started_at IS NULL OR ended_at >= started_at),
    CHECK (trigger <> 'manual' OR triggered_by_user IS NOT NULL)
);

-- الاستهلاك اليومي للمياه
CREATE TABLE daily_water_usage (
    line_id                  UUID NOT NULL,
    day                      DATE NOT NULL,
    volume_l                 NUMERIC(12,2) NOT NULL DEFAULT 0,
    events_count             SMALLINT NOT NULL DEFAULT 0,
    etc_mm                   NUMERIC(6,2),
    PRIMARY KEY (line_id, day)
);

-- التنبيهات
CREATE TABLE alerts (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    farm_id                  UUID,
    line_id                  UUID,
    device_id                UUID,
    kind                     TEXT NOT NULL CHECK (kind IN ('low_moisture', 'sensor_offline', 'abnormal_value', 'pump_fault', 'valve_fault', 'irrigation_failed', 'no_flow', 'leak_detected', 'heat_wave', 'frost', 'rain_expected', 'security', 'help_request')),  -- AMENDMENT A2
    severity                 TEXT NOT NULL CHECK (severity IN ('info', 'low', 'medium', 'high', 'critical')),
    message_ar               TEXT NOT NULL,
    message_en               TEXT,
    data                     JSONB,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    acknowledged_by          UUID,
    acknowledged_at          TIMESTAMPTZ,
    PRIMARY KEY (id)
);

-- الإشعارات
CREATE TABLE notifications (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    user_id                  UUID NOT NULL,
    alert_id                 UUID,
    title_ar                 VARCHAR(120) NOT NULL,
    body_ar                  TEXT NOT NULL,
    title_en                 VARCHAR(120),
    body_en                  TEXT,
    data                     JSONB,
    channel                  TEXT NOT NULL DEFAULT 'push' CHECK (channel IN ('push', 'in_app')),
    sent_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
    read_at                  TIMESTAMPTZ,
    PRIMARY KEY (id)
);

-- ---------------------------------------------------------- AI / Models
-- نماذج الذكاء الاصطناعي
CREATE TABLE ml_models (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    purpose                  TEXT NOT NULL CHECK (purpose IN ('irrigation', 'ids_flow', 'ids_http')),
    algorithm                VARCHAR(60) NOT NULL,
    version                  VARCHAR(20) NOT NULL,
    file_path                TEXT NOT NULL,
    sha256                   CHAR(64) NOT NULL,
    metrics                  JSONB,
    training_data_info       JSONB,
    trained_at               TIMESTAMPTZ,
    trained_by               UUID,
    is_active                BOOLEAN NOT NULL DEFAULT false,
    deployed_targets         TEXT[],
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (id),
    UNIQUE (purpose, version)
);

-- مهام التدريب
CREATE TABLE training_jobs (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    purpose                  TEXT NOT NULL CHECK (purpose IN ('irrigation', 'ids_flow', 'ids_http')),
    status                   TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
    params                   JSONB,
    requested_by             UUID,
    started_at               TIMESTAMPTZ,
    finished_at              TIMESTAMPTZ,
    log_path                 TEXT,
    result_model_id          UUID,
    PRIMARY KEY (id)
);

-- توقعات الطقس
CREATE TABLE weather_forecasts (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    farm_id                  UUID NOT NULL,
    provider                 VARCHAR(40) NOT NULL DEFAULT 'open-meteo',
    fetched_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    valid_for                TIMESTAMPTZ NOT NULL,
    granularity              TEXT NOT NULL CHECK (granularity IN ('hourly', 'daily')),
    temp_c                   NUMERIC(4,1),
    temp_max_c               NUMERIC(4,1),
    temp_min_c               NUMERIC(4,1),
    humidity_pct             NUMERIC(5,2),
    rain_mm                  NUMERIC(6,2),
    rain_prob_pct            NUMERIC(5,2) CHECK (rain_prob_pct BETWEEN 0 AND 100),
    wind_ms                  NUMERIC(5,2),
    et0_mm                   NUMERIC(6,2),
    PRIMARY KEY (id),
    UNIQUE (farm_id, granularity, valid_for, fetched_at)
);

-- التنبؤات
CREATE TABLE predictions (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    line_id                  UUID NOT NULL,
    model_id                 UUID,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    theta_now                NUMERIC(5,2) NOT NULL,
    theta_1h                 NUMERIC(5,2),
    theta_3h                 NUMERIC(5,2),
    theta_6h                 NUMERIC(5,2),
    theta_12h                NUMERIC(5,2),
    theta_crit               NUMERIC(5,2),
    hours_to_threshold       NUMERIC(6,2),
    decision                 TEXT NOT NULL CHECK (decision IN ('no_need', 'within_hours', 'immediate', 'postpone_rain')),
    water_need_pct           NUMERIC(5,2),
    et0_mm                   NUMERIC(6,2),
    kc                       NUMERIC(4,2),
    etc_mm                   NUMERIC(6,2),
    recommended_start_at     TIMESTAMPTZ,
    recommended_volume_l     NUMERIC(10,2),
    recommended_duration_min NUMERIC(6,1),
    confidence               NUMERIC(4,3) CHECK (confidence BETWEEN 0 AND 1),
    used_fallback            BOOLEAN NOT NULL DEFAULT false,
    forecast_id              UUID,
    rain_expected_mm         NUMERIC(6,2),
    forecast_et0_mm          NUMERIC(6,2),
    features                 JSONB,
    PRIMARY KEY (id)
);

-- قياسات أداء الاستدلال
CREATE TABLE inference_benchmarks (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    model_id                 UUID NOT NULL,
    location                 TEXT NOT NULL CHECK (location IN ('edge', 'cloud')),
    samples                  INTEGER NOT NULL,
    latency_ms_p50           NUMERIC(10,3),
    latency_ms_p95           NUMERIC(10,3),
    accuracy                 NUMERIC(5,4),
    f1_macro                 NUMERIC(5,4),
    cpu_pct                  NUMERIC(5,2),
    ram_mb                   NUMERIC(8,2),
    run_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
    notes                    TEXT,
    PRIMARY KEY (id)
);

-- ---------------------------------------------------------- Security & Incident Response
-- الأحداث الأمنية
CREATE TABLE security_events (
    id                       BIGINT GENERATED ALWAYS AS IDENTITY NOT NULL,
    source                   TEXT NOT NULL CHECK (source IN ('api', 'app', 'system', 'mqtt', 'iot', 'gateway', 'network', 'db', 'auth')),
    event_type               VARCHAR(60) NOT NULL,
    severity                 TEXT NOT NULL CHECK (severity IN ('info', 'low', 'medium', 'high', 'critical')),
    src_ip                   INET,
    user_id                  UUID,
    device_id                UUID,
    gateway_id               UUID,
    endpoint                 VARCHAR(200),
    http_method              VARCHAR(8),
    status_code              SMALLINT,
    payload_excerpt          TEXT,
    raw                      JSONB,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);
CREATE TABLE security_events_2026_12 PARTITION OF security_events FOR VALUES FROM ('2026-12-01') TO ('2027-01-01');
CREATE TABLE security_events_2027_01 PARTITION OF security_events FOR VALUES FROM ('2027-01-01') TO ('2027-02-01');
CREATE TABLE security_events_default PARTITION OF security_events DEFAULT;

-- سجل طلبات الواجهة البرمجية
CREATE TABLE api_request_logs (
    id                       BIGINT GENERATED ALWAYS AS IDENTITY NOT NULL,
    ts                       TIMESTAMPTZ NOT NULL DEFAULT now(),
    ip                       INET NOT NULL,
    user_id                  UUID,
    method                   VARCHAR(8) NOT NULL,
    path                     VARCHAR(300) NOT NULL,
    query                    TEXT,
    status                   SMALLINT NOT NULL,
    latency_ms               INTEGER,
    req_bytes                INTEGER,
    res_bytes                INTEGER,
    user_agent               TEXT,
    request_id               UUID,
    PRIMARY KEY (id, ts)
) PARTITION BY RANGE (ts);
CREATE TABLE api_request_logs_2026_12 PARTITION OF api_request_logs FOR VALUES FROM ('2026-12-01') TO ('2027-01-01');
CREATE TABLE api_request_logs_2027_01 PARTITION OF api_request_logs FOR VALUES FROM ('2027-01-01') TO ('2027-02-01');
CREATE TABLE api_request_logs_default PARTITION OF api_request_logs DEFAULT;

-- كشوفات نظام كشف التسلل
CREATE TABLE ids_detections (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    detector                 TEXT NOT NULL CHECK (detector IN ('flow_model', 'http_model', 'rule')),
    label                    TEXT NOT NULL CHECK (label IN ('normal', 'sql_injection', 'xss', 'brute_force', 'port_scan', 'dos', 'ddos', 'unauthorized_access', 'suspicious_api', 'sensor_tampering')),
    confidence               NUMERIC(4,3) NOT NULL CHECK (confidence BETWEEN 0 AND 1),
    severity                 TEXT NOT NULL CHECK (severity IN ('info', 'low', 'medium', 'high', 'critical')),
    src_ip                   INET,
    target_kind              TEXT CHECK (target_kind IN ('service', 'device', 'endpoint', 'account')),
    target_ref               VARCHAR(200),
    model_id                 UUID,
    features                 JSONB,
    event_ids                BIGINT[],
    case_id                  UUID,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (id)
);

-- القضايا الأمنية
CREATE TABLE security_cases (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    case_number              VARCHAR(20) NOT NULL UNIQUE,
    title                    VARCHAR(200) NOT NULL,
    attack_type              VARCHAR(40) NOT NULL,
    severity                 TEXT NOT NULL CHECK (severity IN ('info', 'low', 'medium', 'high', 'critical')),
    status                   TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'investigating', 'contained', 'eradicated', 'recovered', 'closed', 'false_positive')),
    detected_at              TIMESTAMPTZ NOT NULL,
    first_seen_at            TIMESTAMPTZ,
    last_seen_at             TIMESTAMPTZ,
    src_ips                  INET[],
    target_kind              VARCHAR(20),
    target_ref               VARCHAR(200),
    ai_confidence            NUMERIC(4,3),
    assigned_to              UUID,
    summary                  TEXT,
    root_cause               TEXT,
    lessons_learned          TEXT,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    closed_at                TIMESTAMPTZ,
    closed_by                UUID,
    PRIMARY KEY (id)
);

-- الخط الزمني للقضية
CREATE TABLE case_timeline (
    id                       BIGINT GENERATED ALWAYS AS IDENTITY NOT NULL,
    case_id                  UUID NOT NULL,
    ts                       TIMESTAMPTZ NOT NULL DEFAULT now(),
    kind                     TEXT NOT NULL CHECK (kind IN ('detection', 'action', 'evidence', 'note', 'status_change')),
    description              TEXT NOT NULL,
    ref_table                VARCHAR(40),
    ref_id                   VARCHAR(40),
    actor_id                 UUID,
    PRIMARY KEY (id)
);

-- إجراءات الاستجابة
CREATE TABLE response_actions (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    case_id                  UUID NOT NULL,
    action                   TEXT NOT NULL CHECK (action IN ('block_ip', 'unblock_ip', 'lock_account', 'unlock_account', 'revoke_sessions', 'quarantine_device', 'revoke_device_credentials', 'rate_limit_ip', 'disable_endpoint', 'notify')),
    automatic                BOOLEAN NOT NULL,
    params                   JSONB,
    status                   TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed', 'reverted')),
    result                   TEXT,
    executed_by              UUID,
    executed_at              TIMESTAMPTZ,
    expires_at               TIMESTAMPTZ,
    reverted_at              TIMESTAMPTZ,
    reverted_by              UUID,
    PRIMARY KEY (id)
);

-- العناوين المحظورة
CREATE TABLE blocked_ips (
    ip                       INET NOT NULL,
    reason                   VARCHAR(200) NOT NULL,
    case_id                  UUID,
    blocked_by               UUID,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at               TIMESTAMPTZ,
    scope                    TEXT NOT NULL DEFAULT 'both' CHECK (scope IN ('cloud', 'edge', 'both')),
    PRIMARY KEY (ip)
);

-- إعدادات الأمن
CREATE TABLE security_settings (
    key                      VARCHAR(60) NOT NULL,
    value                    JSONB NOT NULL,
    updated_by               UUID,
    updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (key)
);

-- تقارير اختبار الاختراق
CREATE TABLE pentest_reports (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    title                    VARCHAR(200) NOT NULL,
    scope                    TEXT,
    methodology              TEXT,
    tools                    TEXT[],
    performed_by             UUID,
    performed_at             DATE NOT NULL,
    findings                 JSONB,
    file_path                TEXT,
    sha256                   CHAR(64),
    PRIMARY KEY (id)
);

-- مفاتيح التشفير
CREATE TABLE encryption_keys (
    key_id                   VARCHAR(40) NOT NULL,
    purpose                  VARCHAR(40) NOT NULL,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    rotated_at               TIMESTAMPTZ,
    status                   TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired', 'compromised')),
    PRIMARY KEY (key_id)
);

-- ---------------------------------------------------------- Forensics & Audit
-- الأدلة الرقمية
CREATE TABLE evidence (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    case_id                  UUID NOT NULL,
    evidence_number          VARCHAR(30) NOT NULL UNIQUE,
    kind                     TEXT NOT NULL CHECK (kind IN ('system_log', 'app_log', 'api_log', 'esp32_log', 'gateway_log', 'mqtt_log', 'db_log', 'network_capture', 'user_info', 'device_info', 'timeline', 'other')),
    description              TEXT,
    time_from                TIMESTAMPTZ NOT NULL,
    time_to                  TIMESTAMPTZ NOT NULL,
    storage_path             TEXT NOT NULL,
    size_bytes               BIGINT NOT NULL,
    sha256_plain             CHAR(64) NOT NULL,
    sha256_cipher            CHAR(64) NOT NULL,
    enc_alg                  VARCHAR(20) NOT NULL DEFAULT 'AES-256-GCM',
    key_id                   VARCHAR(40) NOT NULL,
    nonce                    BYTEA NOT NULL,
    collected_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    collected_by             UUID,
    PRIMARY KEY (id),
    CHECK (time_to >= time_from)
);

-- سلسلة حفظ الأدلة
CREATE TABLE chain_of_custody (
    id                       BIGINT GENERATED ALWAYS AS IDENTITY NOT NULL,
    evidence_id              UUID NOT NULL,
    action                   TEXT NOT NULL CHECK (action IN ('collected', 'sealed', 'viewed', 'downloaded', 'verified', 'exported', 'transferred', 'decrypted')),
    actor_id                 UUID,
    actor_ip                 INET,
    ts                       TIMESTAMPTZ NOT NULL DEFAULT now(),
    sha256_observed          CHAR(64),
    integrity_ok             BOOLEAN,
    note                     TEXT,
    prev_entry_hash          CHAR(64),
    entry_hash               CHAR(64) NOT NULL,
    PRIMARY KEY (id)
);

-- التقارير الجنائية
CREATE TABLE forensic_reports (
    id                       UUID NOT NULL DEFAULT gen_random_uuid(),
    case_id                  UUID NOT NULL,
    version                  SMALLINT NOT NULL DEFAULT 1,
    file_path                TEXT NOT NULL,
    sha256                   CHAR(64) NOT NULL,
    generated_by             UUID,
    generated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    content                  JSONB,
    PRIMARY KEY (id),
    UNIQUE (case_id, version)
);

-- سجل التدقيق
CREATE TABLE audit_logs (
    id                       BIGINT GENERATED ALWAYS AS IDENTITY NOT NULL,
    actor_id                 UUID,
    actor_role               VARCHAR(20),
    action                   VARCHAR(60) NOT NULL,
    entity                   VARCHAR(40) NOT NULL,
    entity_id                VARCHAR(40),
    before                   JSONB,
    after                    JSONB,
    ip                       INET,
    user_agent               TEXT,
    ts                       TIMESTAMPTZ NOT NULL DEFAULT now(),
    prev_hash                CHAR(64),
    hash                     CHAR(64) NOT NULL,
    PRIMARY KEY (id)
);

-- ---------------------------------------------------------- foreign keys
ALTER TABLE users ADD CONSTRAINT fk_users_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE sessions ADD CONSTRAINT fk_sessions_user_id FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE login_attempts ADD CONSTRAINT fk_login_attempts_user_id FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE password_resets ADD CONSTRAINT fk_password_resets_user_id FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE push_tokens ADD CONSTRAINT fk_push_tokens_user_id FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE farms ADD CONSTRAINT fk_farms_owner_id FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE farms ADD CONSTRAINT fk_farms_default_soil_type FOREIGN KEY (default_soil_type) REFERENCES soil_types(code) ON DELETE RESTRICT;
ALTER TABLE irrigation_lines ADD CONSTRAINT fk_irrigation_lines_farm_id FOREIGN KEY (farm_id) REFERENCES farms(id) ON DELETE CASCADE;
ALTER TABLE irrigation_lines ADD CONSTRAINT fk_irrigation_lines_crop_id FOREIGN KEY (crop_id) REFERENCES crops(id) ON DELETE RESTRICT;
ALTER TABLE irrigation_lines ADD CONSTRAINT fk_irrigation_lines_soil_type FOREIGN KEY (soil_type) REFERENCES soil_types(code) ON DELETE RESTRICT;
ALTER TABLE irrigation_schedules ADD CONSTRAINT fk_irrigation_schedules_line_id FOREIGN KEY (line_id) REFERENCES irrigation_lines(id) ON DELETE CASCADE;
ALTER TABLE irrigation_schedules ADD CONSTRAINT fk_irrigation_schedules_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE crop_planting_windows ADD CONSTRAINT fk_crop_planting_windows_crop_id FOREIGN KEY (crop_id) REFERENCES crops(id) ON DELETE CASCADE;
ALTER TABLE crop_soil_suitability ADD CONSTRAINT fk_crop_soil_suitability_crop_id FOREIGN KEY (crop_id) REFERENCES crops(id) ON DELETE CASCADE;
ALTER TABLE crop_soil_suitability ADD CONSTRAINT fk_crop_soil_suitability_soil_type FOREIGN KEY (soil_type) REFERENCES soil_types(code) ON DELETE RESTRICT;
ALTER TABLE planting_checks ADD CONSTRAINT fk_planting_checks_user_id FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE planting_checks ADD CONSTRAINT fk_planting_checks_line_id FOREIGN KEY (line_id) REFERENCES irrigation_lines(id) ON DELETE SET NULL;
ALTER TABLE planting_checks ADD CONSTRAINT fk_planting_checks_crop_id FOREIGN KEY (crop_id) REFERENCES crops(id) ON DELETE CASCADE;
ALTER TABLE planting_checks ADD CONSTRAINT fk_planting_checks_soil_type FOREIGN KEY (soil_type) REFERENCES soil_types(code) ON DELETE RESTRICT;
ALTER TABLE edge_gateways ADD CONSTRAINT fk_edge_gateways_farm_id FOREIGN KEY (farm_id) REFERENCES farms(id) ON DELETE CASCADE;
ALTER TABLE devices ADD CONSTRAINT fk_devices_farm_id FOREIGN KEY (farm_id) REFERENCES farms(id) ON DELETE CASCADE;
ALTER TABLE devices ADD CONSTRAINT fk_devices_gateway_id FOREIGN KEY (gateway_id) REFERENCES edge_gateways(id) ON DELETE CASCADE;
ALTER TABLE devices ADD CONSTRAINT fk_devices_line_id FOREIGN KEY (line_id) REFERENCES irrigation_lines(id) ON DELETE SET NULL;
ALTER TABLE devices ADD CONSTRAINT fk_devices_registered_by FOREIGN KEY (registered_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE devices ADD CONSTRAINT fk_devices_approved_by FOREIGN KEY (approved_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE device_credentials ADD CONSTRAINT fk_device_credentials_device_id FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE;
ALTER TABLE device_credentials ADD CONSTRAINT fk_device_credentials_issued_by FOREIGN KEY (issued_by) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE sensors ADD CONSTRAINT fk_sensors_device_id FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE;
ALTER TABLE sensors ADD CONSTRAINT fk_sensors_line_id FOREIGN KEY (line_id) REFERENCES irrigation_lines(id) ON DELETE CASCADE;
ALTER TABLE sensor_readings ADD CONSTRAINT fk_sensor_readings_sensor_id FOREIGN KEY (sensor_id) REFERENCES sensors(id) ON DELETE CASCADE;
ALTER TABLE sensor_readings ADD CONSTRAINT fk_sensor_readings_line_id FOREIGN KEY (line_id) REFERENCES irrigation_lines(id) ON DELETE CASCADE;
ALTER TABLE sensor_readings ADD CONSTRAINT fk_sensor_readings_gateway_id FOREIGN KEY (gateway_id) REFERENCES edge_gateways(id) ON DELETE SET NULL;
ALTER TABLE valves ADD CONSTRAINT fk_valves_farm_id FOREIGN KEY (farm_id) REFERENCES farms(id) ON DELETE CASCADE;
ALTER TABLE valves ADD CONSTRAINT fk_valves_line_id FOREIGN KEY (line_id) REFERENCES irrigation_lines(id) ON DELETE CASCADE;
ALTER TABLE valves ADD CONSTRAINT fk_valves_device_id FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE RESTRICT;
ALTER TABLE pumps ADD CONSTRAINT fk_pumps_farm_id FOREIGN KEY (farm_id) REFERENCES farms(id) ON DELETE CASCADE;
ALTER TABLE pumps ADD CONSTRAINT fk_pumps_device_id FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE RESTRICT;
ALTER TABLE pumps ADD CONSTRAINT fk_pumps_flow_sensor_id FOREIGN KEY (flow_sensor_id) REFERENCES sensors(id) ON DELETE SET NULL;
ALTER TABLE irrigation_events ADD CONSTRAINT fk_irrigation_events_line_id FOREIGN KEY (line_id) REFERENCES irrigation_lines(id) ON DELETE CASCADE;
ALTER TABLE irrigation_events ADD CONSTRAINT fk_irrigation_events_valve_id FOREIGN KEY (valve_id) REFERENCES valves(id) ON DELETE RESTRICT;
ALTER TABLE irrigation_events ADD CONSTRAINT fk_irrigation_events_pump_id FOREIGN KEY (pump_id) REFERENCES pumps(id) ON DELETE RESTRICT;
ALTER TABLE irrigation_events ADD CONSTRAINT fk_irrigation_events_triggered_by_user FOREIGN KEY (triggered_by_user) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE irrigation_events ADD CONSTRAINT fk_irrigation_events_prediction_id FOREIGN KEY (prediction_id) REFERENCES predictions(id) ON DELETE SET NULL;
ALTER TABLE daily_water_usage ADD CONSTRAINT fk_daily_water_usage_line_id FOREIGN KEY (line_id) REFERENCES irrigation_lines(id) ON DELETE CASCADE;
ALTER TABLE alerts ADD CONSTRAINT fk_alerts_farm_id FOREIGN KEY (farm_id) REFERENCES farms(id) ON DELETE CASCADE;
ALTER TABLE alerts ADD CONSTRAINT fk_alerts_line_id FOREIGN KEY (line_id) REFERENCES irrigation_lines(id) ON DELETE SET NULL;
ALTER TABLE alerts ADD CONSTRAINT fk_alerts_device_id FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE SET NULL;
ALTER TABLE alerts ADD CONSTRAINT fk_alerts_acknowledged_by FOREIGN KEY (acknowledged_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE notifications ADD CONSTRAINT fk_notifications_user_id FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE notifications ADD CONSTRAINT fk_notifications_alert_id FOREIGN KEY (alert_id) REFERENCES alerts(id) ON DELETE SET NULL;
ALTER TABLE ml_models ADD CONSTRAINT fk_ml_models_trained_by FOREIGN KEY (trained_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE training_jobs ADD CONSTRAINT fk_training_jobs_requested_by FOREIGN KEY (requested_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE training_jobs ADD CONSTRAINT fk_training_jobs_result_model_id FOREIGN KEY (result_model_id) REFERENCES ml_models(id) ON DELETE SET NULL;
ALTER TABLE weather_forecasts ADD CONSTRAINT fk_weather_forecasts_farm_id FOREIGN KEY (farm_id) REFERENCES farms(id) ON DELETE CASCADE;
ALTER TABLE predictions ADD CONSTRAINT fk_predictions_line_id FOREIGN KEY (line_id) REFERENCES irrigation_lines(id) ON DELETE CASCADE;
ALTER TABLE predictions ADD CONSTRAINT fk_predictions_model_id FOREIGN KEY (model_id) REFERENCES ml_models(id) ON DELETE SET NULL;
ALTER TABLE predictions ADD CONSTRAINT fk_predictions_forecast_id FOREIGN KEY (forecast_id) REFERENCES weather_forecasts(id) ON DELETE SET NULL;
ALTER TABLE inference_benchmarks ADD CONSTRAINT fk_inference_benchmarks_model_id FOREIGN KEY (model_id) REFERENCES ml_models(id) ON DELETE CASCADE;
ALTER TABLE security_events ADD CONSTRAINT fk_security_events_user_id FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE security_events ADD CONSTRAINT fk_security_events_device_id FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE SET NULL;
ALTER TABLE security_events ADD CONSTRAINT fk_security_events_gateway_id FOREIGN KEY (gateway_id) REFERENCES edge_gateways(id) ON DELETE SET NULL;
ALTER TABLE ids_detections ADD CONSTRAINT fk_ids_detections_model_id FOREIGN KEY (model_id) REFERENCES ml_models(id) ON DELETE SET NULL;
ALTER TABLE ids_detections ADD CONSTRAINT fk_ids_detections_case_id FOREIGN KEY (case_id) REFERENCES security_cases(id) ON DELETE SET NULL;
ALTER TABLE security_cases ADD CONSTRAINT fk_security_cases_assigned_to FOREIGN KEY (assigned_to) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE security_cases ADD CONSTRAINT fk_security_cases_closed_by FOREIGN KEY (closed_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE case_timeline ADD CONSTRAINT fk_case_timeline_case_id FOREIGN KEY (case_id) REFERENCES security_cases(id) ON DELETE CASCADE;
ALTER TABLE case_timeline ADD CONSTRAINT fk_case_timeline_actor_id FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE response_actions ADD CONSTRAINT fk_response_actions_case_id FOREIGN KEY (case_id) REFERENCES security_cases(id) ON DELETE CASCADE;
ALTER TABLE response_actions ADD CONSTRAINT fk_response_actions_executed_by FOREIGN KEY (executed_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE response_actions ADD CONSTRAINT fk_response_actions_reverted_by FOREIGN KEY (reverted_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE blocked_ips ADD CONSTRAINT fk_blocked_ips_case_id FOREIGN KEY (case_id) REFERENCES security_cases(id) ON DELETE SET NULL;
ALTER TABLE blocked_ips ADD CONSTRAINT fk_blocked_ips_blocked_by FOREIGN KEY (blocked_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE security_settings ADD CONSTRAINT fk_security_settings_updated_by FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE pentest_reports ADD CONSTRAINT fk_pentest_reports_performed_by FOREIGN KEY (performed_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE evidence ADD CONSTRAINT fk_evidence_case_id FOREIGN KEY (case_id) REFERENCES security_cases(id) ON DELETE RESTRICT;
ALTER TABLE evidence ADD CONSTRAINT fk_evidence_key_id FOREIGN KEY (key_id) REFERENCES encryption_keys(key_id) ON DELETE RESTRICT;
ALTER TABLE evidence ADD CONSTRAINT fk_evidence_collected_by FOREIGN KEY (collected_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE chain_of_custody ADD CONSTRAINT fk_chain_of_custody_evidence_id FOREIGN KEY (evidence_id) REFERENCES evidence(id) ON DELETE RESTRICT;
ALTER TABLE chain_of_custody ADD CONSTRAINT fk_chain_of_custody_actor_id FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE forensic_reports ADD CONSTRAINT fk_forensic_reports_case_id FOREIGN KEY (case_id) REFERENCES security_cases(id) ON DELETE RESTRICT;
ALTER TABLE forensic_reports ADD CONSTRAINT fk_forensic_reports_generated_by FOREIGN KEY (generated_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE audit_logs ADD CONSTRAINT fk_audit_logs_actor_id FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL;

-- ---------------------------------------------------------- indexes
CREATE INDEX ix_users_created_by ON users (created_by);
CREATE INDEX ix_sessions_user_id ON sessions (user_id);
CREATE INDEX ix_login_attempts_user_id ON login_attempts (user_id);
CREATE INDEX ix_password_resets_user_id ON password_resets (user_id);
CREATE INDEX ix_push_tokens_user_id ON push_tokens (user_id);
CREATE INDEX ix_farms_owner_id ON farms (owner_id);
CREATE INDEX ix_farms_default_soil_type ON farms (default_soil_type);
CREATE INDEX ix_irrigation_lines_farm_id ON irrigation_lines (farm_id);
CREATE INDEX ix_irrigation_lines_crop_id ON irrigation_lines (crop_id);
CREATE INDEX ix_irrigation_lines_soil_type ON irrigation_lines (soil_type);
CREATE INDEX ix_irrigation_schedules_line_id ON irrigation_schedules (line_id);
CREATE INDEX ix_irrigation_schedules_created_by ON irrigation_schedules (created_by);
CREATE INDEX ix_crop_planting_windows_crop_id ON crop_planting_windows (crop_id);
CREATE INDEX ix_crop_soil_suitability_crop_id ON crop_soil_suitability (crop_id);
CREATE INDEX ix_crop_soil_suitability_soil_type ON crop_soil_suitability (soil_type);
CREATE INDEX ix_planting_checks_user_id ON planting_checks (user_id);
CREATE INDEX ix_planting_checks_line_id ON planting_checks (line_id);
CREATE INDEX ix_planting_checks_crop_id ON planting_checks (crop_id);
CREATE INDEX ix_planting_checks_soil_type ON planting_checks (soil_type);
CREATE INDEX ix_edge_gateways_farm_id ON edge_gateways (farm_id);
CREATE INDEX ix_devices_farm_id ON devices (farm_id);
CREATE INDEX ix_devices_gateway_id ON devices (gateway_id);
CREATE INDEX ix_devices_line_id ON devices (line_id);
CREATE INDEX ix_devices_registered_by ON devices (registered_by);
CREATE INDEX ix_devices_approved_by ON devices (approved_by);
CREATE INDEX ix_device_credentials_device_id ON device_credentials (device_id);
CREATE INDEX ix_device_credentials_issued_by ON device_credentials (issued_by);
CREATE INDEX ix_sensors_device_id ON sensors (device_id);
CREATE INDEX ix_sensors_line_id ON sensors (line_id);
CREATE INDEX ix_sensor_readings_sensor_id ON sensor_readings (sensor_id);
CREATE INDEX ix_sensor_readings_line_id ON sensor_readings (line_id);
CREATE INDEX ix_sensor_readings_gateway_id ON sensor_readings (gateway_id);
CREATE INDEX ix_valves_farm_id ON valves (farm_id);
CREATE INDEX ix_valves_device_id ON valves (device_id);
CREATE INDEX ix_pumps_farm_id ON pumps (farm_id);
CREATE INDEX ix_pumps_flow_sensor_id ON pumps (flow_sensor_id);
CREATE INDEX ix_irrigation_events_line_id ON irrigation_events (line_id);
CREATE INDEX ix_irrigation_events_valve_id ON irrigation_events (valve_id);
CREATE INDEX ix_irrigation_events_pump_id ON irrigation_events (pump_id);
CREATE INDEX ix_irrigation_events_triggered_by_user ON irrigation_events (triggered_by_user);
CREATE INDEX ix_irrigation_events_prediction_id ON irrigation_events (prediction_id);
CREATE INDEX ix_daily_water_usage_line_id ON daily_water_usage (line_id);
CREATE INDEX ix_alerts_farm_id ON alerts (farm_id);
CREATE INDEX ix_alerts_line_id ON alerts (line_id);
CREATE INDEX ix_alerts_device_id ON alerts (device_id);
CREATE INDEX ix_alerts_acknowledged_by ON alerts (acknowledged_by);
CREATE INDEX ix_notifications_user_id ON notifications (user_id);
CREATE INDEX ix_notifications_alert_id ON notifications (alert_id);
CREATE INDEX ix_ml_models_trained_by ON ml_models (trained_by);
CREATE INDEX ix_training_jobs_requested_by ON training_jobs (requested_by);
CREATE INDEX ix_training_jobs_result_model_id ON training_jobs (result_model_id);
CREATE INDEX ix_weather_forecasts_farm_id ON weather_forecasts (farm_id);
CREATE INDEX ix_predictions_line_id ON predictions (line_id);
CREATE INDEX ix_predictions_model_id ON predictions (model_id);
CREATE INDEX ix_predictions_forecast_id ON predictions (forecast_id);
CREATE INDEX ix_inference_benchmarks_model_id ON inference_benchmarks (model_id);
CREATE INDEX ix_security_events_user_id ON security_events (user_id);
CREATE INDEX ix_security_events_device_id ON security_events (device_id);
CREATE INDEX ix_security_events_gateway_id ON security_events (gateway_id);
CREATE INDEX ix_ids_detections_model_id ON ids_detections (model_id);
CREATE INDEX ix_ids_detections_case_id ON ids_detections (case_id);
CREATE INDEX ix_security_cases_assigned_to ON security_cases (assigned_to);
CREATE INDEX ix_security_cases_closed_by ON security_cases (closed_by);
CREATE INDEX ix_case_timeline_case_id ON case_timeline (case_id);
CREATE INDEX ix_case_timeline_actor_id ON case_timeline (actor_id);
CREATE INDEX ix_response_actions_case_id ON response_actions (case_id);
CREATE INDEX ix_response_actions_executed_by ON response_actions (executed_by);
CREATE INDEX ix_response_actions_reverted_by ON response_actions (reverted_by);
CREATE INDEX ix_blocked_ips_case_id ON blocked_ips (case_id);
CREATE INDEX ix_blocked_ips_blocked_by ON blocked_ips (blocked_by);
CREATE INDEX ix_security_settings_updated_by ON security_settings (updated_by);
CREATE INDEX ix_pentest_reports_performed_by ON pentest_reports (performed_by);
CREATE INDEX ix_evidence_case_id ON evidence (case_id);
CREATE INDEX ix_evidence_key_id ON evidence (key_id);
CREATE INDEX ix_evidence_collected_by ON evidence (collected_by);
CREATE INDEX ix_chain_of_custody_evidence_id ON chain_of_custody (evidence_id);
CREATE INDEX ix_chain_of_custody_actor_id ON chain_of_custody (actor_id);
CREATE INDEX ix_forensic_reports_case_id ON forensic_reports (case_id);
CREATE INDEX ix_forensic_reports_generated_by ON forensic_reports (generated_by);
CREATE INDEX ix_audit_logs_actor_id ON audit_logs (actor_id);
CREATE INDEX ix_readings_line_time   ON sensor_readings (line_id, recorded_at DESC);
CREATE INDEX ix_readings_sensor_time ON sensor_readings (sensor_id, recorded_at DESC);
CREATE INDEX ix_events_line_time     ON irrigation_events (line_id, created_at DESC);
CREATE INDEX ix_pred_line_time       ON predictions (line_id, created_at DESC);
CREATE INDEX ix_secev_ip_time        ON security_events (src_ip, created_at DESC);
CREATE INDEX ix_apilog_ip_time       ON api_request_logs (ip, ts DESC);
CREATE INDEX ix_login_ip_time        ON login_attempts (ip, created_at DESC);
CREATE INDEX ix_cases_status         ON security_cases (status, severity);
CREATE INDEX ix_notif_unread         ON notifications (user_id) WHERE read_at IS NULL;
CREATE UNIQUE INDEX ux_one_active_model ON ml_models (purpose) WHERE is_active;
CREATE UNIQUE INDEX ux_users_email_ci  ON users (lower(email));
CREATE INDEX ix_forecast_farm_time  ON weather_forecasts (farm_id, valid_for);

-- ---------------------------------------------------------- triggers
-- 1) keep updated_at current
CREATE FUNCTION trg_touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
CREATE TRIGGER t_users_touch BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION trg_touch_updated_at();
CREATE TRIGGER t_crops_touch BEFORE UPDATE ON crops FOR EACH ROW EXECUTE FUNCTION trg_touch_updated_at();
CREATE TRIGGER t_farms_touch BEFORE UPDATE ON farms FOR EACH ROW EXECUTE FUNCTION trg_touch_updated_at();
CREATE TRIGGER t_lines_touch BEFORE UPDATE ON irrigation_lines FOR EACH ROW EXECUTE FUNCTION trg_touch_updated_at();

-- 2) append-only tables: forbid UPDATE / DELETE
CREATE FUNCTION trg_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'table % is append-only', TG_TABLE_NAME; END $$;
CREATE TRIGGER t_audit_ro   BEFORE UPDATE OR DELETE ON audit_logs       FOR EACH ROW EXECUTE FUNCTION trg_append_only();
CREATE TRIGGER t_custody_ro BEFORE UPDATE OR DELETE ON chain_of_custody FOR EACH ROW EXECUTE FUNCTION trg_append_only();

-- 3) hash chain: hash = SHA-256(prev_hash || row content)
CREATE FUNCTION trg_audit_hash() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('audit_logs'));
  SELECT hash INTO NEW.prev_hash FROM audit_logs ORDER BY id DESC LIMIT 1;
  NEW.hash := encode(digest(coalesce(NEW.prev_hash,'') || NEW.ts::text || coalesce(NEW.actor_id::text,'') ||
              NEW.action || NEW.entity || coalesce(NEW.entity_id,'') || coalesce(NEW.before::text,'') ||
              coalesce(NEW.after::text,''), 'sha256'), 'hex');
  RETURN NEW;
END $$;
CREATE TRIGGER t_audit_hash BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION trg_audit_hash();

CREATE FUNCTION trg_custody_hash() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('custody:' || NEW.evidence_id::text));
  SELECT entry_hash INTO NEW.prev_entry_hash FROM chain_of_custody
   WHERE evidence_id = NEW.evidence_id ORDER BY id DESC LIMIT 1;
  NEW.entry_hash := encode(digest(coalesce(NEW.prev_entry_hash,'') || NEW.evidence_id::text || NEW.action ||
              NEW.ts::text || coalesce(NEW.actor_id::text,'') || coalesce(NEW.sha256_observed,''), 'sha256'), 'hex');
  RETURN NEW;
END $$;
CREATE TRIGGER t_custody_hash BEFORE INSERT ON chain_of_custody FOR EACH ROW EXECUTE FUNCTION trg_custody_hash();

-- 4) verify the audit chain (returns the first broken id, or NULL when intact)
CREATE FUNCTION verify_audit_chain() RETURNS BIGINT LANGUAGE plpgsql AS $$
DECLARE r RECORD; prev CHAR(64) := NULL; h CHAR(64);
BEGIN
  FOR r IN SELECT * FROM audit_logs ORDER BY id LOOP
    h := encode(digest(coalesce(prev,'') || r.ts::text || coalesce(r.actor_id::text,'') || r.action || r.entity ||
         coalesce(r.entity_id,'') || coalesce(r.before::text,'') || coalesce(r.after::text,''), 'sha256'), 'hex');
    IF r.hash <> h OR coalesce(r.prev_hash,'') <> coalesce(prev,'') THEN RETURN r.id; END IF;
    prev := r.hash;
  END LOOP;
  RETURN NULL;
END $$;

-- 5) pump safety interlock: an irrigation event may run only when its line valve is open
CREATE FUNCTION trg_interlock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'running' AND (SELECT state FROM valves WHERE id = NEW.valve_id) <> 'open' THEN
    RAISE EXCEPTION 'interlock: valve % is not open', NEW.valve_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER t_irrigation_interlock BEFORE INSERT OR UPDATE OF status ON irrigation_events
  FOR EACH ROW EXECUTE FUNCTION trg_interlock();

-- 6) planting suitability check used by the smart agri-calendar
CREATE FUNCTION planting_suitability(p_crop TEXT, p_soil TEXT, p_date DATE, p_mean_temp NUMERIC DEFAULT NULL,
                                     p_region TEXT DEFAULT 'libya_coast')
RETURNS TABLE (verdict TEXT, reasons JSONB, next_window_start DATE, expected_harvest DATE)
LANGUAGE plpgsql STABLE AS $$
DECLARE c RECORD; w RECORD; s RECORD; in_window BOOLEAN := false; nxt DATE := NULL; ws DATE; we DATE;
        r JSONB := '[]'::jsonb; v TEXT := 'suitable'; total INT;
BEGIN
  SELECT * INTO c FROM crops WHERE code = p_crop;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown crop %', p_crop; END IF;
  total := coalesce(c.stage_ini_days,0)+coalesce(c.stage_dev_days,0)+coalesce(c.stage_mid_days,0)+coalesce(c.stage_late_days,0);
  -- 1) planting window (windows may wrap the year end)
  IF NOT EXISTS (SELECT 1 FROM crop_planting_windows WHERE crop_id = c.id AND region = p_region) THEN
    v := 'unknown'; r := r || jsonb_build_array('لا توجد نوافذ زراعة مسجلة لهذا المحصول');
  ELSE
    FOR w IN SELECT * FROM crop_planting_windows WHERE crop_id = c.id AND region = p_region LOOP
      FOR y IN extract(year FROM p_date)::int - 1 .. extract(year FROM p_date)::int + 1 LOOP
        ws := make_date(y, w.start_month, w.start_day);
        we := make_date(CASE WHEN (w.end_month, w.end_day) < (w.start_month, w.start_day) THEN y + 1 ELSE y END, w.end_month, w.end_day);
        IF p_date BETWEEN ws AND we THEN in_window := true; END IF;
        IF ws > p_date AND (nxt IS NULL OR ws < nxt) THEN nxt := ws; END IF;
      END LOOP;
    END LOOP;
    IF in_window THEN r := r || jsonb_build_array('التاريخ داخل نافذة الزراعة');
    ELSE v := 'unsuitable'; r := r || jsonb_build_array('التاريخ خارج نوافذ الزراعة، النافذة القادمة تبدأ ' || nxt); END IF;
  END IF;
  -- 2) soil type
  SELECT * INTO s FROM crop_soil_suitability WHERE crop_id = c.id AND soil_type = p_soil;
  IF FOUND THEN
    IF s.suitability = 'unsuitable' THEN v := 'unsuitable';
    ELSIF s.suitability = 'conditional' AND v = 'suitable' THEN v := 'conditional'; END IF;
    r := r || jsonb_build_array(coalesce(s.note_ar, 'ملاءمة التربة: ' || s.suitability));
  END IF;
  -- 3) temperature
  IF p_mean_temp IS NOT NULL AND c.t_min_c IS NOT NULL THEN
    IF p_mean_temp < c.t_min_c OR p_mean_temp > c.t_max_c THEN
      IF v = 'suitable' THEN v := 'conditional'; END IF;
      r := r || jsonb_build_array('متوسط الحرارة ' || p_mean_temp || '° خارج المدى المناسب ' || c.t_min_c || '–' || c.t_max_c || '°');
    ELSE r := r || jsonb_build_array('متوسط الحرارة مناسب'); END IF;
  END IF;
  RETURN QUERY SELECT v, r, CASE WHEN in_window THEN NULL ELSE nxt END,
                      CASE WHEN total > 0 THEN (CASE WHEN in_window OR nxt IS NULL THEN p_date ELSE nxt END) + total END;
END $$;

-- ---------------------------------------------------------- views
CREATE VIEW v_line_latest AS
SELECT z.id AS line_id, z.name, z.mode, c.name_ar AS crop,
       (SELECT r.value FROM sensor_readings r JOIN sensors s ON s.id = r.sensor_id
         WHERE r.line_id = z.id AND s.kind = 'soil_moisture' ORDER BY r.recorded_at DESC LIMIT 1) AS soil_moisture,
       (SELECT p.decision FROM predictions p WHERE p.line_id = z.id ORDER BY p.created_at DESC LIMIT 1) AS last_decision,
       v.state AS valve_state
FROM irrigation_lines z LEFT JOIN crops c ON c.id = z.crop_id LEFT JOIN valves v ON v.line_id = z.id;

CREATE VIEW v_open_cases AS
SELECT case_number, title, attack_type, severity, status, detected_at, assigned_to
FROM security_cases WHERE status NOT IN ('closed','false_positive');

-- ---------------------------------------------------------- roles (least privilege)
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='qatra_app')       THEN CREATE ROLE qatra_app NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='qatra_forensics') THEN CREATE ROLE qatra_forensics NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='qatra_readonly')  THEN CREATE ROLE qatra_readonly NOLOGIN; END IF;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO qatra_app;
REVOKE UPDATE, DELETE ON audit_logs, chain_of_custody, evidence, forensic_reports FROM qatra_app;
REVOKE ALL ON evidence, chain_of_custody, forensic_reports, encryption_keys FROM qatra_app;
GRANT SELECT, INSERT ON evidence, chain_of_custody, forensic_reports TO qatra_forensics;
GRANT SELECT ON encryption_keys, security_cases TO qatra_forensics;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO qatra_readonly;
REVOKE SELECT ON users, sessions, password_resets, device_credentials, encryption_keys FROM qatra_readonly;

-- ---------------------------------------------------------- seed data
INSERT INTO soil_types VALUES ('fine', 'تربة ثقيلة (طينية)', 'Fine (clay)', 200);
INSERT INTO soil_types VALUES ('medium', 'تربة متوسطة (طميية)', 'Medium (loam)', 140);
INSERT INTO soil_types VALUES ('coarse', 'تربة خفيفة (رملية)', 'Coarse (sand)', 60);
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('tomato','طماطم','Tomato','vegetable',false,30,40,45,30,0.45,1.05,1.2,0.6,0.65,0.7,1.5,0.4,'Table 39 prints 180 for fine soil; 0.4 x 200 = 80, so 80 is used (likely misprint).');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('potato','بطاطا','Potato','vegetable',false,25,30,45,30,0.45,1.05,1.15,0.7,0.75,0.4,0.6,0.25,'');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('onion_dry','بصل جاف','Onion (dry)','vegetable',false,15,25,70,40,0.45,0.95,1.05,0.75,0.8,0.3,0.5,0.25,'');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('onion_green','بصل أخضر','Onion (green)','vegetable',false,25,30,10,5,0.45,0.95,1.0,0.95,1.0,0.3,0.5,0.25,'Root/p taken from Onions row.');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('pepper','فلفل','Peppers (fresh)','vegetable',false,30,35,40,20,0.45,0.95,1.05,0.8,0.85,0.5,1.0,0.25,'');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('cucumber','خيار','Cucumber','vegetable',false,25,35,50,20,0.45,0.9,0.95,0.7,0.75,0.7,1.2,0.5,'kc_end for fresh market.');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('melon','بطيخ / شمام','Melons (watermelon, cantaloupe)','vegetable',false,25,35,40,20,0.45,0.95,1.0,0.65,0.75,1.0,1.5,0.35,'');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('eggplant','باذنجان','Eggplant','vegetable',false,30,45,40,25,0.45,0.95,1.05,0.8,0.85,0.3,0.6,0.2,'Not in Table 39: root/p from the generic ''Vegetables'' row — verify.');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('beans_green','فاصوليا خضراء','Beans (green)','vegetable',false,20,30,30,10,0.45,0.95,1.0,0.85,0.9,0.5,0.7,0.45,'');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('peas','بازلاء','Peas','vegetable',false,25,30,30,15,0.45,1.05,1.15,0.95,1.05,0.6,1.0,0.35,'');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('carrot','جزر','Carrots','vegetable',false,25,35,40,20,0.45,1.0,1.1,0.7,0.8,0.5,1.0,0.35,'');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('cabbage','ملفوف / قرنبيط','Crucifers (cabbage, cauliflower, broccoli)','vegetable',false,25,35,25,10,0.45,0.95,1.05,0.8,0.9,0.4,0.5,0.45,'');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('lettuce','خس','Lettuce','vegetable',false,20,30,15,10,0.45,0.95,1.0,0.9,0.9,0.3,0.5,0.3,'');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('spinach','سبانخ','Spinach','vegetable',false,20,20,15,5,0.45,0.95,1.0,0.9,0.95,0.3,0.5,0.2,'');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('beet_table','بنجر المائدة','Beets (table)','vegetable',false,15,25,20,10,0.45,1.0,1.05,0.9,0.95,0.6,1.0,0.5,'');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('wheat','قمح','Wheat','field',false,25,35,65,40,0.45,1.05,1.15,0.25,0.2,1.0,1.5,0.55,'p rises to 0.9 during ripening.');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('barley','شعير','Barley','field',false,25,35,65,40,0.45,1.05,1.15,0.25,0.2,1.0,1.5,0.55,'');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('maize','ذرة حبوب','Corn / maize (grain)','field',false,30,40,50,30,0.45,1.05,1.15,0.55,0.6,1.0,1.7,0.6,'');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('sorghum','ذرة رفيعة','Sorghum','field',false,20,35,40,30,0.45,1.0,1.1,0.5,0.55,1.0,2.0,0.55,'');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('sunflower','عباد الشمس','Sunflower','field',false,25,35,45,25,0.45,1.05,1.15,0.4,0.35,0.8,1.5,0.45,'');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('groundnut','فول سوداني','Groundnuts (peanuts)','field',false,35,45,35,25,0.45,0.95,1.05,0.55,0.6,0.5,1.0,0.4,'');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('sugarbeet','بنجر سكري','Sugar beet','field',false,35,60,70,40,0.45,1.05,1.15,0.9,1.0,0.7,1.2,0.5,'');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('alfalfa','برسيم حجازي','Alfalfa','forage',true,NULL,NULL,NULL,NULL,NULL,0.85,0.95,0.85,0.95,1.0,2.0,0.55,'Table 23: kc mean 0.85 humid / 0.95 dry; peak 1.05/1.15; low 0.5/0.4.');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('olive','زيتون','Olives','tree',true,NULL,NULL,NULL,NULL,NULL,0.4,0.7,0.4,0.7,1.2,1.7,0.65,'kc 0.4–0.7 depending on spacing/age; critical: before fruit set and Aug–Sep.');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('date_palm','نخيل التمر','Dates','tree',true,NULL,NULL,NULL,NULL,NULL,0.8,1.0,0.8,1.0,1.5,2.5,0.5,'kc 0.8–1.0 depending on climate.');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('citrus','حمضيات','Citrus','tree',true,NULL,NULL,NULL,NULL,NULL,0.65,0.75,0.65,0.75,1.2,1.5,0.5,'Table 25 monthly kc (Jan..Dec): .75 .75 .70 .70 .70 .65 .65 .65 .65 .70 .70 .70');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('grapes','عنب','Grapes','tree',true,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,1.0,2.0,0.35,'Use Table 27 monthly kc by climate.');
INSERT INTO crops (code,name_ar,name_en,category,is_perennial,stage_ini_days,stage_dev_days,stage_mid_days,stage_late_days,kc_ini,kc_mid_humid,kc_mid_arid,kc_end_humid,kc_end_arid,root_depth_min_m,root_depth_max_m,p_fraction,notes) VALUES ('strawberry','فراولة','Strawberries','vegetable',false,NULL,NULL,NULL,NULL,0.45,NULL,NULL,NULL,NULL,0.2,0.3,0.15,'kc not given in FAO-24 Table 21.');
-- potato (case study): planting windows on the Libyan coast, soil suitability and temperature ranges
UPDATE crops SET t_min_c = 10, t_opt_min_c = 18, t_opt_max_c = 20, t_max_c = 30 WHERE code = 'potato';
INSERT INTO crop_planting_windows (crop_id, region, season, start_month, start_day, end_month, end_day, source, notes)
SELECT id, 'libya_coast', 'spring', 1, 15, 2, 28, 'FAO-24 Table 22 (late winter planting, arid/semi-arid); local practice', 'العروة الربيعية' FROM crops WHERE code = 'potato'
UNION ALL
SELECT id, 'libya_coast', 'autumn', 8, 15, 9, 30, 'Local practice (Libyan coast)', 'العروة الخريفية' FROM crops WHERE code = 'potato';
INSERT INTO crop_soil_suitability (crop_id, soil_type, suitability, note_ar)
SELECT id, 'coarse', 'suitable', 'تربة خفيفة جيدة الصرف مناسبة للبطاطا، مع ري أكثر تكراراً (RAW = 15 مم/م)' FROM crops WHERE code = 'potato'
UNION ALL SELECT id, 'medium', 'suitable', 'تربة متوسطة مناسبة جداً للبطاطا (RAW = 30 مم/م)' FROM crops WHERE code = 'potato'
UNION ALL SELECT id, 'fine', 'conditional', 'تربة ثقيلة: مناسبة بشرط تحسين الصرف لتجنب تعفن الدرنات (RAW = 50 مم/م)' FROM crops WHERE code = 'potato';
INSERT INTO security_settings (key, value) VALUES
 ('bruteforce_threshold', '{"attempts":5,"window_min":5}'),
 ('auto_block_hours', '{"sqli":24,"port_scan":24,"brute_force":1}'),
 ('ids_min_confidence', '0.70'),
 ('mfa_required_roles', '["super_admin"]');
INSERT INTO encryption_keys (key_id, purpose) VALUES ('evk-2026-01', 'evidence'), ('mfa-2026-01', 'mfa');
COMMIT;
