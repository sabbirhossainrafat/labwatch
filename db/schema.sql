PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('Administrator', 'Lab Assistant', 'Student')),
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Inactive')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS laboratories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  room_number TEXT NOT NULL,
  layout_note TEXT DEFAULT 'Irregular seating layout',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS assistant_labs (
  user_id INTEGER NOT NULL,
  lab_id INTEGER NOT NULL,
  PRIMARY KEY (user_id, lab_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (lab_id) REFERENCES laboratories(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS computers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lab_id INTEGER NOT NULL,
  pc_code TEXT NOT NULL UNIQUE,
  seat_label TEXT NOT NULL,
  column_num INTEGER NOT NULL,
  row_num INTEGER NOT NULL,
  seat_num INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'Working' CHECK (status IN ('Working', 'Under review', 'Faulty', 'Maintenance')),
  specs TEXT DEFAULT 'Intel Core i5 • 16GB RAM • 512GB SSD',
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (lab_id) REFERENCES laboratories(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS fault_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  report_code TEXT NOT NULL UNIQUE,
  computer_id INTEGER NOT NULL,
  reporter_id INTEGER NOT NULL,
  problem_category TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Verified', 'Maintenance', 'Resolved', 'Dismissed')),
  resolution_note TEXT DEFAULT '',
  verified_by INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (computer_id) REFERENCES computers(id) ON DELETE CASCADE,
  FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (verified_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS status_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  computer_id INTEGER NOT NULL,
  report_id INTEGER,
  previous_status TEXT NOT NULL,
  new_status TEXT NOT NULL,
  changed_by INTEGER NOT NULL,
  note TEXT DEFAULT '',
  changed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (computer_id) REFERENCES computers(id) ON DELETE CASCADE,
  FOREIGN KEY (report_id) REFERENCES fault_reports(id) ON DELETE SET NULL,
  FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE CASCADE
);