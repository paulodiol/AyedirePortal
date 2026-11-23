-- ==========================================
-- ELECTION MANAGEMENT DATABASE SCHEMA & SEED
-- Clean Dynamic Category & Polling Unit Management
-- Enriched with Enterprise Hardening & Security Features
-- ==========================================

-- 1. CLEANUP & RESET
DROP TABLE IF EXISTS audit_logs CASCADE;
DROP TABLE IF EXISTS adverts CASCADE;
DROP TABLE IF EXISTS banners CASCADE;
DROP TABLE IF EXISTS blog_posts CASCADE;
DROP TABLE IF EXISTS news_highlights CASCADE;
DROP TABLE IF EXISTS chat_messages CASCADE;
DROP TABLE IF EXISTS system_settings CASCADE;
DROP TABLE IF EXISTS election_results CASCADE;
DROP TABLE IF EXISTS election_categories CASCADE;
DROP TABLE IF EXISTS voters CASCADE;
DROP TABLE IF EXISTS canvassers CASCADE;
DROP TABLE IF EXISTS polling_units CASCADE;
DROP TABLE IF EXISTS wards CASCADE;
DROP TABLE IF EXISTS users CASCADE;

-- 2. ENABLE SECURITY EXTENSIONS
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 3. CREATE SCHEMA

-- Election Categories Table
CREATE TABLE IF NOT EXISTS election_categories (
    id SERIAL PRIMARY KEY,
    category_name VARCHAR(100) UNIQUE NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Wards Table
CREATE TABLE IF NOT EXISTS wards (
    id SERIAL PRIMARY KEY,
    ward_number INT UNIQUE NOT NULL,
    ward_name VARCHAR(100)
);

-- Polling Units Table
CREATE TABLE IF NOT EXISTS polling_units (
    id SERIAL PRIMARY KEY,
    ward_id INT REFERENCES wards(id) ON DELETE CASCADE,
    unit_number INT NOT NULL,
    unit_name VARCHAR(150),
    CONSTRAINT unique_ward_unit UNIQUE (ward_id, unit_number)
);

-- Canvassers Table
CREATE TABLE IF NOT EXISTS canvassers (
    id SERIAL PRIMARY KEY,
    name VARCHAR(150) UNIQUE NOT NULL
);

-- Users / System Accounts Table (Hardened with Anti-Brute-Force & Password Encodings)
CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    full_name VARCHAR(150),
    phone_number VARCHAR(50),
    username VARCHAR(50) UNIQUE NOT NULL,
    password VARCHAR(255) NOT NULL,
    role VARCHAR(20) DEFAULT 'agent',
    location_id VARCHAR(100),
    failed_attempts INT DEFAULT 0,
    locked_until TIMESTAMP DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Voters Table
CREATE TABLE IF NOT EXISTS voters (
    id SERIAL PRIMARY KEY,
    voter_name VARCHAR(150) NOT NULL,
    phone_number VARCHAR(100) NOT NULL,
    ward VARCHAR(100),
    unit VARCHAR(100),
    canvasser VARCHAR(150) DEFAULT 'Unassigned',
    polling_unit_id INT REFERENCES polling_units(id) ON DELETE SET NULL,
    canvasser_id INT REFERENCES canvassers(id) ON DELETE SET NULL,
    agent_id INT REFERENCES users(id) ON DELETE SET NULL,
    status VARCHAR(20) DEFAULT 'Active',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Election Results Table (With Unique Constraints & Positive-Vote Check Rules)
CREATE TABLE IF NOT EXISTS election_results (
    id SERIAL PRIMARY KEY,
    election_category VARCHAR(100) DEFAULT 'Presidential Election' NOT NULL,
    polling_unit_id INT REFERENCES polling_units(id) ON DELETE SET NULL,
    polling_unit VARCHAR(150) NOT NULL,
    accord_votes INT DEFAULT 0 CHECK (accord_votes >= 0),
    adc_votes INT DEFAULT 0 CHECK (adc_votes >= 0),
    apc_votes INT DEFAULT 0 CHECK (apc_votes >= 0),
    pdp_votes INT DEFAULT 0 CHECK (pdp_votes >= 0),
    invalid_votes INT DEFAULT 0 CHECK (invalid_votes >= 0),
    submitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT unique_category_polling_unit UNIQUE (election_category, polling_unit)
);

-- System Settings Table
CREATE TABLE IF NOT EXISTS system_settings (
    id SERIAL PRIMARY KEY,
    key_name VARCHAR(50) UNIQUE NOT NULL,
    key_value TEXT,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Chat Messages Table
CREATE TABLE IF NOT EXISTS chat_messages (
    id SERIAL PRIMARY KEY,
    sender VARCHAR(100) NOT NULL,
    role VARCHAR(20) DEFAULT 'agent',
    text TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- News Highlights Table
CREATE TABLE IF NOT EXISTS news_highlights (
    id SERIAL PRIMARY KEY,
    headline VARCHAR(255) NOT NULL,
    category VARCHAR(50) DEFAULT 'NEWS',
    content TEXT,
    priority_level INT DEFAULT 1,
    target_link TEXT,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Blog Posts Table
CREATE TABLE IF NOT EXISTS blog_posts (
    id SERIAL PRIMARY KEY,
    title VARCHAR(255) NOT NULL,
    slug VARCHAR(255) UNIQUE,
    summary TEXT,
    description TEXT,
    content TEXT,
    target_link TEXT,
    author VARCHAR(100) DEFAULT 'Admin',
    author_id INT REFERENCES users(id) ON DELETE SET NULL,
    featured_image TEXT,
    is_published BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Adverts Table
CREATE TABLE IF NOT EXISTS adverts (
    id SERIAL PRIMARY KEY,
    title VARCHAR(150) NOT NULL,
    banner_url TEXT,
    image_url TEXT,
    target_link TEXT,
    placement VARCHAR(50) DEFAULT 'top_banner',
    status VARCHAR(20) DEFAULT 'active',
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Database Forensic & Security Audit Log Table
CREATE TABLE IF NOT EXISTS audit_logs (
    id SERIAL PRIMARY KEY,
    user_id INT REFERENCES users(id) ON DELETE SET NULL,
    action VARCHAR(100) NOT NULL,
    details TEXT,
    ip_address VARCHAR(45),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 4. PERFORMANCE & SECURITY INDEXES
CREATE INDEX IF NOT EXISTS idx_voters_polling_unit ON voters(polling_unit_id);
CREATE INDEX IF NOT EXISTS idx_voters_canvasser ON voters(canvasser_id);
CREATE INDEX IF NOT EXISTS idx_voters_agent ON voters(agent_id);
CREATE INDEX IF NOT EXISTS idx_polling_units_ward ON polling_units(ward_id);
CREATE INDEX IF NOT EXISTS idx_election_results_category ON election_results(election_category);
CREATE INDEX IF NOT EXISTS idx_election_results_unit ON election_results(polling_unit);
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id);

-- 5. ENABLE ROW LEVEL SECURITY (RLS)
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE election_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE voters ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

-- 6. SEED INITIAL DATA

-- Seed Election Categories Table
INSERT INTO election_categories (category_name) VALUES
('Presidential Election'),
('Senate Election'),
('House of Rep Election'),
('Governorship Election'),
('State Houses of Assembly Elections')
ON CONFLICT (category_name) DO NOTHING;

-- System Settings Config
INSERT INTO system_settings (key_name, key_value) VALUES 
('registration_enabled', 'true'),
('voter_registration_active', 'true'),
('registration_expires_at', NULL)
ON CONFLICT (key_name) DO UPDATE SET key_value = EXCLUDED.key_value;

-- Seed Default Admin & Agent Accounts (Encoded Passwords via bcrypt / pgcrypto)
INSERT INTO users (full_name, phone_number, username, password, role, location_id) VALUES
('System Administrator', '08000000000', 'admin', crypt('adminpassword', gen_salt('bf')), 'admin', NULL),
('John Doe', '08022223333', 'agent1', crypt('agentpassword', gen_salt('bf')), 'agent', '1'),
('Jane Smith', '08044445555', 'agent2', crypt('agentpassword', gen_salt('bf')), 'agent', '2')
ON CONFLICT (username) DO UPDATE SET password = EXCLUDED.password;

-- Seed Canvassers Roster
INSERT INTO canvassers (name) VALUES
('John Doe'),
('Jane Smith')
ON CONFLICT (name) DO NOTHING;

-- 7. APPLICATION LEAST-PRIVILEGE ROLE SETUP
DO $$
BEGIN
   IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'app_user') THEN
      CREATE ROLE app_user WITH LOGIN PASSWORD 'SecureAppPass123!';
   END IF;
END
$$;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;