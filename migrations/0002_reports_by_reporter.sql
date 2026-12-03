-- Per-reporter daily cap counts reports by reporter_id since the start of the KST day.
CREATE INDEX reports_reporter ON reports(reporter_id, created_at);
