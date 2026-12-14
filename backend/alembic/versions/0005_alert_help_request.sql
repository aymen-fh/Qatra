ALTER TABLE alerts DROP CONSTRAINT alert_kind
--stmt
ALTER TABLE alerts ADD CONSTRAINT alert_kind CHECK (kind IN ('low_moisture', 'sensor_offline', 'abnormal_value', 'pump_fault', 'valve_fault', 'irrigation_failed', 'security', 'help_request'))
