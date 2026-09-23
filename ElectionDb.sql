-- ==========================================
-- 1. CLEANUP & RESET
-- ==========================================
DROP TABLE IF EXISTS election_results CASCADE;
DROP TABLE IF EXISTS voters CASCADE;
DROP TABLE IF EXISTS canvassers CASCADE;
DROP TABLE IF EXISTS polling_units CASCADE;
DROP TABLE IF EXISTS wards CASCADE;
DROP TABLE IF EXISTS users CASCADE;

-- ==========================================
-- 2. CREATE SCHEMA
-- ==========================================

-- Wards Table
CREATE TABLE wards (
    id SERIAL PRIMARY KEY,
    ward_number INT UNIQUE NOT NULL,
    total_units INT NOT NULL
);

-- Polling Units Table
CREATE TABLE polling_units (
    id SERIAL PRIMARY KEY,
    ward_id INT REFERENCES wards(id) ON DELETE CASCADE,
    unit_number INT NOT NULL,
    CONSTRAINT unique_ward_unit UNIQUE (ward_id, unit_number)
);

-- Canvassers Roster Table
CREATE TABLE canvassers (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) UNIQUE NOT NULL
);

-- Voters Table (Relational Architecture)
CREATE TABLE voters (
    id SERIAL PRIMARY KEY,
    voter_name VARCHAR(100) NOT NULL,
    phone_number VARCHAR(30) NOT NULL,
    polling_unit_id INT REFERENCES polling_units(id) ON DELETE SET NULL,
    canvasser_id INT REFERENCES canvassers(id) ON DELETE SET NULL,
    status VARCHAR(20) DEFAULT 'Active',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Election Results Table (Updated Party Column Sequence: ACCORD -> ADC -> APC -> PDP -> INVALID)
CREATE TABLE election_results (
    id SERIAL PRIMARY KEY,
    polling_unit VARCHAR(100) NOT NULL,
    accord_votes INT DEFAULT 0,
    adc_votes INT DEFAULT 0,
    apc_votes INT DEFAULT 0,
    pdp_votes INT DEFAULT 0,
    invalid_votes INT DEFAULT 0,
    submitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Users Table (For System Authentication)
CREATE TABLE users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(50) UNIQUE NOT NULL,
    password VARCHAR(255) NOT NULL,
    role VARCHAR(20) DEFAULT 'agent',
    location_id INT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ==========================================
-- 3. SEED WARDS (Ayedire LGA: 10 Wards, 67 Units Total)
-- ==========================================
INSERT INTO wards (ward_number, total_units) VALUES
(1, 7), (2, 7), (3, 5), (4, 11), (5, 7),
(6, 7), (7, 5), (8, 7), (9, 6), (10, 5);

-- ==========================================
-- 4. SEED ALL POLLING UNITS GENERATIVELY
-- ==========================================
DO $$
DECLARE
    w RECORD;
    u INT;
BEGIN
    FOR w IN SELECT id, total_units FROM wards LOOP
        FOR u IN 1..w.total_units LOOP
            INSERT INTO polling_units (ward_id, unit_number) VALUES (w.id, u);
        END LOOP;
    END LOOP;
END $$;

-- ==========================================
-- 5. SEED CANVASSER ROSTER (TOP 10 ENTRIES)
-- ==========================================
INSERT INTO canvassers (name) VALUES
('Adebisi Caleb'), 
('Bimbo Mary'), 
('Deyemi Rakeeb'), 
('Egbejewu Blessing'),
('Aderibigbe Adefemi'), 
('Badmus Titus'), 
('Olafemi Sunday'), 
('Adeleke Grace'),
('Popoola Rasheed'), 
('Ogunleyes David');

-- ==========================================
-- 6. SEED VOTERS DATA (EXACTLY 10 RECORDS)
-- ==========================================
INSERT INTO voters (voter_name, phone_number, polling_unit_id, canvasser_id) VALUES
('Adeyemi Adebayo', '08031001234', (SELECT pu.id FROM polling_units pu JOIN wards w ON pu.ward_id = w.id WHERE w.ward_number = 1 AND pu.unit_number = 1), (SELECT id FROM canvassers WHERE name = 'Adebisi Caleb')),
('Adesina Kehinde', '08031002468', (SELECT pu.id FROM polling_units pu JOIN wards w ON pu.ward_id = w.id WHERE w.ward_number = 1 AND pu.unit_number = 1), (SELECT id FROM canvassers WHERE name = 'Adebisi Caleb')),
('Adebiyi Bukola', '08031003702', (SELECT pu.id FROM polling_units pu JOIN wards w ON pu.ward_id = w.id WHERE w.ward_number = 1 AND pu.unit_number = 2), (SELECT id FROM canvassers WHERE name = 'Bimbo Mary')),
('Oladipo Funke', '08031004936', (SELECT pu.id FROM polling_units pu JOIN wards w ON pu.ward_id = w.id WHERE w.ward_number = 1 AND pu.unit_number = 2), (SELECT id FROM canvassers WHERE name = 'Bimbo Mary')),
('Oyedele Tunde', '08031006170', (SELECT pu.id FROM polling_units pu JOIN wards w ON pu.ward_id = w.id WHERE w.ward_number = 1 AND pu.unit_number = 3), (SELECT id FROM canvassers WHERE name = 'Deyemi Rakeeb')),
('Olayiwola Kemi', '08031007404', (SELECT pu.id FROM polling_units pu JOIN wards w ON pu.ward_id = w.id WHERE w.ward_number = 1 AND pu.unit_number = 3), (SELECT id FROM canvassers WHERE name = 'Deyemi Rakeeb')),
('Ojo Abiodun', '08031008638', (SELECT pu.id FROM polling_units pu JOIN wards w ON pu.ward_id = w.id WHERE w.ward_number = 1 AND pu.unit_number = 4), (SELECT id FROM canvassers WHERE name = 'Egbejewu Blessing')),
('Adewale Bisi', '08031009872', (SELECT pu.id FROM polling_units pu JOIN wards w ON pu.ward_id = w.id WHERE w.ward_number = 1 AND pu.unit_number = 4), (SELECT id FROM canvassers WHERE name = 'Egbejewu Blessing')),
('Ojediran Idowu', '08031011106', (SELECT pu.id FROM polling_units pu JOIN wards w ON pu.ward_id = w.id WHERE w.ward_number = 1 AND pu.unit_number = 5), (SELECT id FROM canvassers WHERE name = 'Aderibigbe Adefemi')),
('Ogunronbi Akin', '08031012340', (SELECT pu.id FROM polling_units pu JOIN wards w ON pu.ward_id = w.id WHERE w.ward_number = 1 AND pu.unit_number = 5), (SELECT id FROM canvassers WHERE name = 'Aderibigbe Adefemi'));

-- ==========================================
-- 7. SEED ELECTION RESULTS (EXACTLY 10 RECORDS)
-- ==========================================
INSERT INTO election_results (polling_unit, accord_votes, adc_votes, apc_votes, pdp_votes, invalid_votes) VALUES
('Ward 1 - Unit 001', 45, 12, 120, 85, 3),
('Ward 1 - Unit 002', 30, 25, 110, 95, 5),
('Ward 1 - Unit 003', 55, 18, 140, 70, 2),
('Ward 1 - Unit 004', 20, 10, 90,  105, 4),
('Ward 1 - Unit 005', 60, 30, 135, 80, 1),
('Ward 1 - Unit 006', 40, 15, 115, 90, 6),
('Ward 1 - Unit 007', 25, 22, 100, 110, 2),
('Ward 2 - Unit 001', 50, 14, 130, 75, 3),
('Ward 2 - Unit 002', 35, 19, 105, 88, 4),
('Ward 2 - Unit 003', 48, 28, 125, 92, 0);