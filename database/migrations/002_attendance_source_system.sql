-- Absent rows created when a session is finalized are recorded with source 'system'.
ALTER TABLE attendance_records
  MODIFY COLUMN source ENUM('face', 'manual', 'system') NOT NULL DEFAULT 'face';
