-- Smart Attendance System - fresh schema (MySQL 8.0+)
-- Run through: npm run migrate

CREATE TABLE IF NOT EXISTS teachers (
  teacher_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  full_name VARCHAR(100) NOT NULL,
  email VARCHAR(150) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('teacher', 'admin') NOT NULL DEFAULT 'teacher',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_teachers_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS students (
  student_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  usn VARCHAR(20) NOT NULL,
  department VARCHAR(50) NOT NULL,
  semester TINYINT UNSIGNED NOT NULL,
  section VARCHAR(10) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_students_usn (usn),
  KEY idx_students_semester_section (semester, section),
  CONSTRAINT chk_students_semester CHECK (semester BETWEEN 1 AND 8)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS classes (
  class_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  department VARCHAR(50) NOT NULL,
  semester TINYINT UNSIGNED NOT NULL,
  section VARCHAR(10) NOT NULL,
  created_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_classes_group (department, semester, section),
  KEY idx_classes_semester_section (semester, section),
  CONSTRAINT fk_classes_created_by FOREIGN KEY (created_by) REFERENCES teachers (teacher_id) ON DELETE SET NULL,
  CONSTRAINT chk_classes_semester CHECK (semester BETWEEN 1 AND 8)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS subjects (
  subject_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  class_id INT UNSIGNED NOT NULL,
  subject_code VARCHAR(20) NOT NULL,
  subject_name VARCHAR(100) NOT NULL,
  teacher_id INT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_subjects_class_code (class_id, subject_code),
  KEY idx_subjects_teacher (teacher_id),
  CONSTRAINT fk_subjects_class FOREIGN KEY (class_id) REFERENCES classes (class_id) ON DELETE RESTRICT,
  CONSTRAINT fk_subjects_teacher FOREIGN KEY (teacher_id) REFERENCES teachers (teacher_id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS class_enrollments (
  class_id INT UNSIGNED NOT NULL,
  student_id INT UNSIGNED NOT NULL,
  enrolled_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (class_id, student_id),
  KEY idx_enrollments_student (student_id),
  CONSTRAINT fk_enrollments_class FOREIGN KEY (class_id) REFERENCES classes (class_id) ON DELETE RESTRICT,
  CONSTRAINT fk_enrollments_student FOREIGN KEY (student_id) REFERENCES students (student_id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS face_registrations (
  face_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  student_id INT UNSIGNED NOT NULL,
  encodings_encrypted LONGTEXT NOT NULL,
  sample_count TINYINT UNSIGNED NOT NULL,
  consent_given TINYINT(1) NOT NULL DEFAULT 0,
  consent_at DATETIME NULL,
  registered_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_face_student (student_id),
  KEY idx_face_registered_by (registered_by),
  CONSTRAINT fk_face_student FOREIGN KEY (student_id) REFERENCES students (student_id) ON DELETE CASCADE,
  CONSTRAINT fk_face_registered_by FOREIGN KEY (registered_by) REFERENCES teachers (teacher_id) ON DELETE SET NULL,
  CONSTRAINT chk_face_samples CHECK (sample_count BETWEEN 1 AND 10)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS attendance_sessions (
  session_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  subject_id INT UNSIGNED NOT NULL,
  class_id INT UNSIGNED NOT NULL,
  teacher_id INT UNSIGNED NOT NULL,
  session_date DATE NOT NULL,
  started_at DATETIME NULL,
  end_at DATETIME NULL,
  status ENUM('starting', 'active', 'interrupted', 'completed', 'failed') NOT NULL DEFAULT 'starting',
  camera_index TINYINT UNSIGNED NOT NULL DEFAULT 0,
  recognition_token_hash CHAR(64) NULL,
  error_code VARCHAR(50) NULL,
  error_message VARCHAR(255) NULL,
  active_camera TINYINT UNSIGNED GENERATED ALWAYS AS (
    CASE WHEN status IN ('starting', 'active') THEN camera_index ELSE NULL END
  ) STORED,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_active_camera (active_camera),
  KEY idx_sessions_teacher_status (teacher_id, status),
  KEY idx_sessions_class_date (class_id, session_date),
  KEY idx_sessions_subject_date (subject_id, session_date),
  KEY idx_sessions_status (status),
  CONSTRAINT fk_sessions_subject FOREIGN KEY (subject_id) REFERENCES subjects (subject_id) ON DELETE RESTRICT,
  CONSTRAINT fk_sessions_class FOREIGN KEY (class_id) REFERENCES classes (class_id) ON DELETE RESTRICT,
  CONSTRAINT fk_sessions_teacher FOREIGN KEY (teacher_id) REFERENCES teachers (teacher_id) ON DELETE RESTRICT,
  CONSTRAINT chk_sessions_camera CHECK (camera_index BETWEEN 0 AND 9)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS attendance_records (
  record_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  session_id INT UNSIGNED NOT NULL,
  student_id INT UNSIGNED NOT NULL,
  status ENUM('present', 'absent') NOT NULL,
  source ENUM('face', 'manual') NOT NULL DEFAULT 'face',
  match_distance DECIMAL(5, 4) NULL,
  marked_by INT UNSIGNED NULL,
  manual_note VARCHAR(255) NULL,
  is_corrected TINYINT(1) NOT NULL DEFAULT 0,
  marked_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_records_session_student (session_id, student_id),
  KEY idx_records_student_status (student_id, status),
  KEY idx_records_session_status (session_id, status),
  KEY idx_records_marked_by (marked_by),
  CONSTRAINT fk_records_session FOREIGN KEY (session_id) REFERENCES attendance_sessions (session_id) ON DELETE RESTRICT,
  CONSTRAINT fk_records_student FOREIGN KEY (student_id) REFERENCES students (student_id) ON DELETE RESTRICT,
  CONSTRAINT fk_records_marked_by FOREIGN KEY (marked_by) REFERENCES teachers (teacher_id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS attendance_corrections (
  correction_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  record_id INT UNSIGNED NOT NULL,
  old_status ENUM('present', 'absent') NOT NULL,
  new_status ENUM('present', 'absent') NOT NULL,
  reason VARCHAR(255) NOT NULL,
  corrected_by INT UNSIGNED NOT NULL,
  corrected_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_corrections_record (record_id),
  KEY idx_corrections_teacher (corrected_by),
  CONSTRAINT fk_corrections_record FOREIGN KEY (record_id) REFERENCES attendance_records (record_id) ON DELETE RESTRICT,
  CONSTRAINT fk_corrections_teacher FOREIGN KEY (corrected_by) REFERENCES teachers (teacher_id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS app_settings (
  setting_id TINYINT UNSIGNED PRIMARY KEY DEFAULT 1,
  face_match_threshold DECIMAL(4, 3) NOT NULL DEFAULT 0.480,
  confirm_frames TINYINT UNSIGNED NOT NULL DEFAULT 3,
  frame_skip TINYINT UNSIGNED NOT NULL DEFAULT 2,
  updated_by INT UNSIGNED NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_settings_updated_by FOREIGN KEY (updated_by) REFERENCES teachers (teacher_id) ON DELETE SET NULL,
  CONSTRAINT chk_settings_single CHECK (setting_id = 1),
  CONSTRAINT chk_settings_threshold CHECK (face_match_threshold BETWEEN 0.350 AND 0.600),
  CONSTRAINT chk_settings_confirm CHECK (confirm_frames BETWEEN 2 AND 5),
  CONSTRAINT chk_settings_skip CHECK (frame_skip BETWEEN 1 AND 5)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO app_settings (setting_id) VALUES (1);
