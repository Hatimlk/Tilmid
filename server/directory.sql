CREATE TABLE IF NOT EXISTS directory_schools (
 slug VARCHAR(191) PRIMARY KEY,
 title VARCHAR(512) NOT NULL,
 domains JSON NOT NULL,
 baseline JSON NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS directory_reviews (
 slug VARCHAR(191) PRIMARY KEY,
 patch JSON NOT NULL,
 original_bacs JSON NOT NULL,
 note TEXT NOT NULL,
 verified_at DATETIME DEFAULT NULL,
 verified_by INT DEFAULT NULL,
 FOREIGN KEY (slug) REFERENCES directory_schools(slug),
 FOREIGN KEY (verified_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS directory_thresholds (
 slug VARCHAR(191) NOT NULL,
 campus VARCHAR(191) NOT NULL,
 year SMALLINT NOT NULL,
 score DECIMAL(4,2) NOT NULL CHECK (score BETWEEN 0 AND 20),
 PRIMARY KEY (slug,campus,year),
 FOREIGN KEY (slug) REFERENCES directory_reviews(slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;