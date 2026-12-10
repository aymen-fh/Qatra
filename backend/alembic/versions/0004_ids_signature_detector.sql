ALTER TABLE ids_detections DROP CONSTRAINT ids_detector
--stmt
ALTER TABLE ids_detections ADD CONSTRAINT ids_detector CHECK (detector IN ('flow_model', 'http_model', 'rule', 'signature'))
