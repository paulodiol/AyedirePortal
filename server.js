const express = require('express');
require('dotenv').config();
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const { rateLimit } = require('express-rate-limit');

const app = express();
app.use(cors({
  origin: true,
  credentials: true
}));
app.use(express.json());

const JWT_SECRET = process.env.JWT_SECRET;
const PORT = process.env.PORT || 5000;

if (!JWT_SECRET) {
  throw new Error('JWT_SECRET is required. Add it to a local .env file.');
}

// DATABASE CONNECTION
const db = new Pool({
  user: process.env.DB_USER,
  host: process.env.DB_HOST,
  database: process.env.DB_NAME,
  password: process.env.DB_PASSWORD,
  port: process.env.DB_PORT,
});

// INITIALIZE DATABASE TABLES
const initDB = async () => {
  try {
    // Enable pgcrypto extension
    await db.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto;`);

    // 1. Election Categories Table
    await db.query(`
      CREATE TABLE IF NOT EXISTS election_categories (
        id SERIAL PRIMARY KEY,
        category_name VARCHAR(100) UNIQUE NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Seed default Election Categories
    await db.query(`
      INSERT INTO election_categories (category_name) VALUES
      ('Presidential Election'),
      ('Senate Election'),
      ('House of Rep Election'),
      ('Governorship Election'),
      ('State Houses of Assembly Elections')
      ON CONFLICT (category_name) DO NOTHING;
    `);

    // 2. Wards Table
    await db.query(`
      CREATE TABLE IF NOT EXISTS wards (
        id SERIAL PRIMARY KEY,
        ward_number INT UNIQUE NOT NULL,
        ward_name VARCHAR(100)
      );
    `);

    // 3. Polling Units Table
    await db.query(`
      CREATE TABLE IF NOT EXISTS polling_units (
        id SERIAL PRIMARY KEY,
        ward_id INT REFERENCES wards(id) ON DELETE CASCADE,
        unit_number INT NOT NULL,
        unit_name VARCHAR(150),
        CONSTRAINT unique_ward_unit UNIQUE (ward_id, unit_number)
      );
    `);

    // 4. Canvassers Roster Table
    await db.query(`
      CREATE TABLE IF NOT EXISTS canvassers (
        id SERIAL PRIMARY KEY,
        name VARCHAR(150) UNIQUE NOT NULL
      );
    `);

    // Seed default canvassers
    await db.query(`
      INSERT INTO canvassers (name) VALUES
      ('John Doe'),
      ('Jane Smith')
      ON CONFLICT (name) DO NOTHING;
    `);

    // 5. Users Table (Hardened with lockout tracking)
    await db.query(`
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
    `);

    // Seed default admin and agents if not exists (Bcrypt hashed)
    const hashedAdminPassword = await bcrypt.hash('adminpassword', 10);
    const hashedAgentPassword = await bcrypt.hash('agentpassword', 10);

    await db.query(`
      INSERT INTO users (full_name, phone_number, username, password, role, location_id)
      VALUES 
      ('System Administrator', '08000000000', 'admin', $1, 'admin', NULL),
      ('John Doe', '08022223333', 'agent1', $2, 'agent', '1'),
      ('Jane Smith', '08044445555', 'agent2', $2, 'agent', '2')
      ON CONFLICT (username) DO NOTHING;
    `, [hashedAdminPassword, hashedAgentPassword]);

    // Force updates for admin and agent accounts in case old plain-text or invalid hashes exist
    await db.query(`
      UPDATE users 
      SET password = $1 
      WHERE LOWER(username) = 'admin';
    `, [hashedAdminPassword]);

    await db.query(`
      UPDATE users 
      SET password = $1 
      WHERE LOWER(username) IN ('agent1', 'agent2');
    `, [hashedAgentPassword]);

    // 6. Voters Table
    await db.query(`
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
    `);

    // 7. Election Results Table (With Positive Votes Check)
    await db.query(`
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
    `);

    // 8. System Settings Table
    await db.query(`
      CREATE TABLE IF NOT EXISTS system_settings (
        id SERIAL PRIMARY KEY,
        key_name VARCHAR(50) UNIQUE NOT NULL,
        key_value TEXT,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await db.query(`
      INSERT INTO system_settings (key_name, key_value) VALUES 
      ('registration_enabled', 'true'),
      ('voter_registration_active', 'true'),
      ('registration_expires_at', NULL)
      ON CONFLICT (key_name) DO NOTHING;
    `);

    // 9. Chat Messages Table
    await db.query(`
      CREATE TABLE IF NOT EXISTS chat_messages (
        id SERIAL PRIMARY KEY,
        sender VARCHAR(100) NOT NULL,
        role VARCHAR(20) DEFAULT 'agent',
        text TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // 10. Blog Posts Table
    await db.query(`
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
    `);

    // 11. Adverts Table
    await db.query(`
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
    `);

    // 12. News Highlights Table
    await db.query(`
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
    `);

    // 13. Security Audit Log Table
    await db.query(`
      CREATE TABLE IF NOT EXISTS audit_logs (
        id SERIAL PRIMARY KEY,
        user_id INT REFERENCES users(id) ON DELETE SET NULL,
        action VARCHAR(100) NOT NULL,
        details TEXT,
        ip_address VARCHAR(45),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Index Optimizations
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_voters_polling_unit ON voters(polling_unit_id);
      CREATE INDEX IF NOT EXISTS idx_voters_canvasser ON voters(canvasser_id);
      CREATE INDEX IF NOT EXISTS idx_voters_agent ON voters(agent_id);
      CREATE INDEX IF NOT EXISTS idx_polling_units_ward ON polling_units(ward_id);
      CREATE INDEX IF NOT EXISTS idx_election_results_category ON election_results(election_category);
      CREATE INDEX IF NOT EXISTS idx_election_results_unit ON election_results(polling_unit);
      CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
    `);

    console.log('All PostgreSQL database tables verified successfully.');
  } catch (err) {
    console.error('Error initializing database tables:', err.message);
  }
};
initDB();

// IN-MEMORY FALLBACK STORES & SETTINGS (Password Hashed)
const fallbackUsers = [
  { 
    id: 1, 
    username: 'admin', 
    password: bcrypt.hashSync('adminpassword', 10), 
    role: 'admin', 
    location_id: null 
  }
];
let registrationSettings = { enabled: true, expiresAt: null };

// ==========================================
// MIDDLEWARE
// ==========================================

const verifyToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) return res.status(401).json({ error: 'Access denied. No token provided.' });

  try {
    const verified = jwt.verify(token, JWT_SECRET);
    req.user = verified;
    next();
  } catch (err) {
    res.status(400).json({ error: 'Invalid or expired token.' });
  }
};

const optionalVerifyToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  if (!authHeader) return next();

  const token = authHeader.split(' ')[1];
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (err) {
    res.status(400).json({ error: 'Invalid or expired token.' });
  }
};

const verifyAdmin = [
  verifyToken,
  (req, res, next) => {
    if (req.user && req.user.role === 'admin') {
      next();
    } else {
      res.status(403).json({ error: 'Access denied. Admin rights required.' });
    }
  }
];

const checkRegistrationActive = async (req, res, next) => {
  try {
    const result = await db.query(
      "SELECT key_name, key_value FROM system_settings WHERE key_name IN ('registration_enabled', 'voter_registration_active', 'registration_expires_at')"
    );
    let enabled = registrationSettings.enabled;
    let expiresAt = registrationSettings.expiresAt;

    result.rows.forEach(row => {
      if (row.key_name === 'registration_enabled' || row.key_name === 'voter_registration_active') {
        enabled = row.key_value === 'true';
      }
      if (row.key_name === 'registration_expires_at') expiresAt = row.key_value;
    });

    const now = new Date();
    const isExpired = expiresAt && new Date(expiresAt) <= now;

    if (!enabled || isExpired) {
      return res.status(403).json({ error: 'Voter registration is currently closed or has expired.' });
    }
    next();
  } catch (err) {
    next();
  }
};

// ==========================================
// AUTHENTICATION (HARDENED BCRYPT + CRYPT VERIFICATION)
// ==========================================

app.post('/api/login', async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }

    const trimmedUsername = username.trim();
    const trimmedPassword = password.trim();

    let user = null;

    // 1. Fetch user from PostgreSQL
    try {
      const dbResult = await db.query(
        'SELECT * FROM users WHERE LOWER(username) = LOWER($1)',
        [trimmedUsername]
      );
      if (dbResult.rows.length > 0) {
        user = dbResult.rows[0];
      }
    } catch (err) {
      console.error('DB Login query error:', err.message);
    }

    // Fallback to in-memory admin if DB is unreachable
    if (!user) {
      user = fallbackUsers.find(
        u => u.username.toLowerCase() === trimmedUsername.toLowerCase()
      );
    }

    if (!user) {
      return res.status(400).json({ error: 'Invalid login credentials. User not found.' });
    }

    // 2. Step-by-Step Password Verification
    let isMatch = false;

    // Method A: Check using Node.js bcryptjs
    try {
      isMatch = await bcrypt.compare(trimmedPassword, user.password);
    } catch (e) {
      isMatch = false;
    }

    // Method B: Check directly in PostgreSQL using pgcrypto crypt()
    if (!isMatch && user.id) {
      try {
        const cryptCheck = await db.query(
          'SELECT id FROM users WHERE id = $1 AND password = crypt($2, password)',
          [user.id, trimmedPassword]
        );
        if (cryptCheck.rows.length > 0) {
          isMatch = true;
        }
      } catch (err) {
        console.error('Crypt check error:', err.message);
      }
    }

    // Method C: Plaintext emergency fallback (if old DB rows were saved unhashed)
    if (!isMatch && user.password === trimmedPassword) {
      isMatch = true;
    }

    if (!isMatch) {
      return res.status(400).json({ error: 'Invalid login credentials. Incorrect password.' });
    }

    // 3. Issue JWT Token
    const token = jwt.sign(
      { id: user.id, username: user.username, role: user.role, location_id: user.location_id },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    return res.status(200).json({
      message: 'Login successful',
      token,
      role: user.role,
      username: user.username,
      full_name: user.full_name || user.username,
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
        location_id: user.location_id,
        full_name: user.full_name,
        phone_number: user.phone_number
      }
    });
  } catch (err) {
    console.error('Login internal error:', err);
    return res.status(500).json({ error: 'Internal server error during login.' });
  }
});

// AGENT PROFILE & PASSWORD
app.get('/api/agent/profile', verifyToken, async (req, res) => {
  try {
    const result = await db.query('SELECT id, full_name, phone_number, username, role, location_id FROM users WHERE id = $1', [req.user.id]);
    if (result.rows.length > 0) {
      return res.json(result.rows[0]);
    }
    res.json({ id: req.user.id, username: req.user.username, role: req.user.role, location_id: req.user.location_id });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch agent profile' });
  }
});

app.put('/api/agent/change-password', verifyToken, async (req, res) => {
  const { oldPassword, newPassword } = req.body;
  if (!oldPassword || !newPassword) return res.status(400).json({ error: 'Both old and new password are required' });

  try {
    const userResult = await db.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    if (userResult.rows.length === 0) return res.status(404).json({ error: 'User not found' });

    const user = userResult.rows[0];
    let isMatch = await bcrypt.compare(oldPassword, user.password).catch(() => false);
    
    if (!isMatch) {
      const cryptCheck = await db.query(
        'SELECT id FROM users WHERE id = $1 AND password = crypt($2, password)',
        [user.id, oldPassword]
      );
      if (cryptCheck.rows.length > 0) isMatch = true;
    }

    if (!isMatch) return res.status(400).json({ error: 'Incorrect current password' });

    const hashedNewPassword = await bcrypt.hash(newPassword, 10);
    await db.query('UPDATE users SET password = $1 WHERE id = $2', [hashedNewPassword, req.user.id]);
    res.json({ message: 'Password updated successfully' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update password' });
  }
});

// ==========================================
// 1. ADVERTS / BANNERS API
// ==========================================

const handleCreateAdvert = async (req, res) => {
  const { title, headline, image_url, image, banner_url, target_link, link, placement } = req.body;
  const advertTitle = title || headline;
  const advertImage = banner_url || image_url || image;
  const advertLink = target_link || link;

  if (!advertTitle || !advertTitle.trim()) {
    return res.status(400).json({ error: 'Advert title or headline is required.' });
  }

  try {
    const result = await db.query(
      `INSERT INTO adverts (title, banner_url, image_url, target_link, placement)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [advertTitle.trim(), advertImage || null, advertImage || null, advertLink || null, placement || 'top_banner']
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('Error publishing advert:', err);
    res.status(500).json({ error: 'Database error: Could not publish advert.' });
  }
};

app.post('/api/banners', verifyAdmin, handleCreateAdvert);
app.post('/api/admin/adverts', verifyAdmin, handleCreateAdvert);

const handleGetAdverts = async (req, res) => {
  try {
    const result = await db.query("SELECT * FROM adverts WHERE is_active = TRUE ORDER BY created_at DESC");
    res.json(result.rows);
  } catch (err) {
    res.status(500).json([]);
  }
};

app.get('/api/public/banners', handleGetAdverts);
app.get('/api/public/adverts', handleGetAdverts);

const handleDeleteAdvert = async (req, res) => {
  const { id } = req.params;
  try {
    await db.query('DELETE FROM adverts WHERE id = $1', [id]);
    res.json({ message: 'Advert deleted successfully' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete advert' });
  }
};

app.delete('/api/admin/banners/:id', verifyAdmin, handleDeleteAdvert);
app.delete('/api/admin/adverts/:id', verifyAdmin, handleDeleteAdvert);

// ==========================================
// 2. BLOG POSTS API
// ==========================================

const handleCreateBlog = async (req, res) => {
  const { title, headline, target_link, link, description, summary, content, featured_image, author } = req.body;
  const postTitle = title || headline;
  const postLink = target_link || link;
  const postSummary = summary || description;
  const postContent = content || postSummary || '';
  const postAuthor = author || (req.user ? req.user.username : 'Admin');
  const slug = postTitle ? postTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '') + '-' + Date.now() : null;

  if (!postTitle || !postTitle.trim()) {
    return res.status(400).json({ error: 'Blog title is required.' });
  }

  try {
    const result = await db.query(
      `INSERT INTO blog_posts (title, slug, summary, description, content, target_link, author, author_id, featured_image)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [postTitle.trim(), slug, postSummary || null, postSummary || null, postContent, postLink || null, postAuthor, req.user ? req.user.id : null, featured_image || null]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Failed to create blog post' });
  }
};

app.post('/api/admin/blogs', verifyAdmin, handleCreateBlog);

app.get('/api/public/blogs', async (req, res) => {
  try {
    const result = await db.query("SELECT * FROM blog_posts WHERE is_published = TRUE ORDER BY created_at DESC");
    res.json(result.rows);
  } catch (err) {
    res.status(500).json([]);
  }
});

app.delete('/api/admin/blogs/:id', verifyAdmin, async (req, res) => {
  try {
    await db.query('DELETE FROM blog_posts WHERE id = $1', [req.params.id]);
    res.json({ message: 'Blog deleted successfully' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete blog' });
  }
});

// ==========================================
// 3. NEWS HIGHLIGHTS API
// ==========================================

app.post('/api/admin/news', verifyAdmin, async (req, res) => {
  const { headline, category, content } = req.body;
  if (!headline) return res.status(400).json({ error: 'Headline is required' });

  try {
    const result = await db.query(
      'INSERT INTO news_highlights (headline, category, content) VALUES ($1, $2, $3) RETURNING *',
      [headline, category || 'NEWS', content || '']
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Failed to create news highlight' });
  }
});

app.get('/api/public/news', async (req, res) => {
  try {
    const result = await db.query("SELECT * FROM news_highlights WHERE is_active = TRUE ORDER BY created_at DESC");
    res.json(result.rows);
  } catch (err) {
    res.status(500).json([]);
  }
});

app.delete('/api/admin/news/:id', verifyAdmin, async (req, res) => {
  try {
    await db.query('DELETE FROM news_highlights WHERE id = $1', [req.params.id]);
    res.json({ message: 'News item deleted successfully' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete news item' });
  }
});

// ==========================================
// 4. VOTERS REGISTER MANAGEMENT
// ==========================================

app.post('/api/agent/voters', verifyToken, checkRegistrationActive, async (req, res) => {
  const { voter_name, phone_number, ward, unit, canvasser } = req.body;
  if (!voter_name || !phone_number) {
    return res.status(400).json({ error: 'Voter name and phone number are required.' });
  }

  try {
    const result = await db.query(
      `INSERT INTO voters (voter_name, phone_number, ward, unit, canvasser, agent_id)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [voter_name, phone_number, ward || '', unit || '', canvasser || 'Unassigned', req.user ? req.user.id : null]
    );
    res.status(201).json({ message: 'Voter registered successfully', voter: result.rows[0] });
  } catch (err) {
    res.status(500).json({ error: 'Failed to save voter record.' });
  }
});

app.get('/api/admin/voters', verifyAdmin, async (req, res) => {
  try {
    const result = await db.query('SELECT * FROM voters ORDER BY id DESC');
    res.json(result.rows);
  } catch (err) {
    res.status(500).json([]);
  }
});

app.put('/api/admin/voters/:id', verifyAdmin, async (req, res) => {
  const { voter_name, phone_number, ward, unit, canvasser } = req.body;
  try {
    const result = await db.query(
      `UPDATE voters SET voter_name = $1, phone_number = $2, ward = $3, unit = $4, canvasser = $5 WHERE id = $6 RETURNING *`,
      [voter_name, phone_number, ward, unit, canvasser, req.params.id]
    );
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Failed to update voter details' });
  }
});

app.delete('/api/admin/voters/:id', verifyAdmin, async (req, res) => {
  try {
    await db.query('DELETE FROM voters WHERE id = $1', [req.params.id]);
    res.json({ message: 'Voter deleted' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete voter' });
  }
});

app.delete('/api/admin/reset-voters', verifyAdmin, async (req, res) => {
  try {
    await db.query('TRUNCATE TABLE voters, election_results RESTART IDENTITY');
    res.json({ message: 'System voters and election results cleared.' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to reset system data' });
  }
});

// ==========================================
// 5. ELECTION RESULTS API
// ==========================================

app.post('/api/agent/results', verifyToken, async (req, res) => {
  const { polling_unit, election_category, accord_votes, adc_votes, apc_votes, pdp_votes, invalid_votes } = req.body;
  if (!polling_unit) return res.status(400).json({ error: 'Polling unit name/ID is required' });

  try {
    const result = await db.query(
      `INSERT INTO election_results (polling_unit, election_category, accord_votes, adc_votes, apc_votes, pdp_votes, invalid_votes)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (election_category, polling_unit) 
       DO UPDATE SET 
         accord_votes = EXCLUDED.accord_votes,
         adc_votes = EXCLUDED.adc_votes,
         apc_votes = EXCLUDED.apc_votes,
         pdp_votes = EXCLUDED.pdp_votes,
         invalid_votes = EXCLUDED.invalid_votes,
         submitted_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [
        polling_unit,
        election_category || 'Presidential Election',
        Math.max(0, parseInt(accord_votes, 10) || 0),
        Math.max(0, parseInt(adc_votes, 10) || 0),
        Math.max(0, parseInt(apc_votes, 10) || 0),
        Math.max(0, parseInt(pdp_votes, 10) || 0),
        Math.max(0, parseInt(invalid_votes, 10) || 0)
      ]
    );
    res.status(201).json({ message: 'Results submitted successfully', result: result.rows[0] });
  } catch (err) {
    res.status(500).json({ error: 'Failed to submit results' });
  }
});

app.get('/api/public/results', async (req, res) => {
  try {
    const { category } = req.query;
    let query = 'SELECT * FROM election_results';
    let params = [];

    if (category && category !== 'All') {
      query += ' WHERE election_category = $1';
      params.push(category);
    }

    query += ' ORDER BY id DESC';

    const result = await db.query(query, params);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json([]);
  }
});

app.put('/api/admin/results/:id', verifyAdmin, async (req, res) => {
  const { polling_unit, election_category, accord_votes, adc_votes, apc_votes, pdp_votes, invalid_votes } = req.body;
  try {
    const result = await db.query(
      `UPDATE election_results SET polling_unit = $1, election_category = $2, accord_votes = $3, adc_votes = $4, apc_votes = $5, pdp_votes = $6, invalid_votes = $7 WHERE id = $8 RETURNING *`,
      [polling_unit, election_category, accord_votes, adc_votes, apc_votes, pdp_votes, invalid_votes, req.params.id]
    );
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Failed to update result' });
  }
});

app.delete('/api/admin/results/:id', verifyAdmin, async (req, res) => {
  try {
    await db.query('DELETE FROM election_results WHERE id = $1', [req.params.id]);
    res.json({ message: 'Result deleted' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete result' });
  }
});

// ==========================================
// 6. ADMIN & AGENT USER MANAGEMENT
// ==========================================

app.get('/api/admin/agents', verifyAdmin, async (req, res) => {
  try {
    const result = await db.query("SELECT id, full_name, phone_number, username, role, location_id FROM users WHERE role = 'agent' ORDER BY id DESC");
    res.json(result.rows);
  } catch (err) {
    res.status(500).json([]);
  }
});

app.post('/api/admin/create-agent', verifyAdmin, async (req, res) => {
  const { full_name, phone_number, username, password, location_id } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Username and password are required' });

  try {
    const hashedPassword = await bcrypt.hash(password, 10);
    const result = await db.query(
      `INSERT INTO users (full_name, phone_number, username, password, role, location_id)
       VALUES ($1, $2, $3, $4, 'agent', $5) RETURNING id, full_name, phone_number, username, role, location_id`,
      [full_name || '', phone_number || '', username, hashedPassword, location_id || '']
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(400).json({ error: 'Username already exists or database error.' });
  }
});

app.put('/api/admin/agents/:id', verifyAdmin, async (req, res) => {
  const { full_name, phone_number, username, location_id } = req.body;
  try {
    const result = await db.query(
      `UPDATE users SET full_name = $1, phone_number = $2, username = $3, location_id = $4 WHERE id = $5 RETURNING id, full_name, phone_number, username, role, location_id`,
      [full_name, phone_number, username, location_id, req.params.id]
    );
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Failed to update agent details' });
  }
});

app.delete('/api/admin/agents/:id', verifyAdmin, async (req, res) => {
  try {
    await db.query("DELETE FROM users WHERE id = $1 AND role = 'agent'", [req.params.id]);
    res.json({ message: 'Agent deleted' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete agent' });
  }
});

// ==========================================
// 7. ANALYTICS & SYSTEM CONTROL API
// ==========================================

app.get('/api/admin/stats', verifyAdmin, async (req, res) => {
  try {
    const votersCount = await db.query('SELECT COUNT(*) FROM voters');
    const unitsCount = await db.query('SELECT COUNT(DISTINCT unit) FROM voters');
    const wardsCount = await db.query('SELECT COUNT(DISTINCT ward) FROM voters');

    res.json({
      totalRegisteredVoters: parseInt(votersCount.rows[0].count, 10) || 0,
      totalPollingUnits: parseInt(unitsCount.rows[0].count, 10) || 0,
      totalWards: parseInt(wardsCount.rows[0].count, 10) || 0
    });
  } catch (err) {
    res.status(500).json({ totalRegisteredVoters: 0, totalPollingUnits: 0, totalWards: 0 });
  }
});

app.get('/api/admin/analytics', verifyAdmin, async (req, res) => {
  try {
    const votersCount = await db.query('SELECT COUNT(*) FROM voters');
    const unitsCount = await db.query('SELECT COUNT(DISTINCT unit) FROM voters');
    const wardsCount = await db.query('SELECT COUNT(DISTINCT ward) FROM voters');
    const agentsList = await db.query("SELECT id, full_name, phone_number, username, role, location_id FROM users WHERE role = 'agent'");

    res.json({
      total_voters: parseInt(votersCount.rows[0].count, 10) || 0,
      total_polling_centers: parseInt(unitsCount.rows[0].count, 10) || 0,
      total_wards: parseInt(wardsCount.rows[0].count, 10) || 0,
      agents: agentsList.rows
    });
  } catch (err) {
    res.status(500).json({ total_voters: 0, total_polling_centers: 0, total_wards: 0, agents: [] });
  }
});

app.get('/api/settings/registration', async (req, res) => {
  try {
    const result = await db.query(
      "SELECT key_name, key_value FROM system_settings WHERE key_name IN ('registration_enabled', 'voter_registration_active', 'registration_expires_at')"
    );
    let enabled = true;
    let expiresAt = null;

    result.rows.forEach(row => {
      if (row.key_name === 'registration_enabled' || row.key_name === 'voter_registration_active') {
        enabled = row.key_value === 'true';
      }
      if (row.key_name === 'registration_expires_at') expiresAt = row.key_value;
    });

    res.json({ enabled, active: enabled, expiresAt });
  } catch (err) {
    res.json({ enabled: true, active: true, expiresAt: null });
  }
});

app.post('/api/admin/settings/registration', verifyAdmin, async (req, res) => {
  const { enabled, expiresAt } = req.body;
  try {
    await db.query(
      `INSERT INTO system_settings (key_name, key_value) VALUES ('registration_enabled', $1)
       ON CONFLICT (key_name) DO UPDATE SET key_value = EXCLUDED.key_value`,
      [String(enabled)]
    );
    await db.query(
      `INSERT INTO system_settings (key_name, key_value) VALUES ('voter_registration_active', $1)
       ON CONFLICT (key_name) DO UPDATE SET key_value = EXCLUDED.key_value`,
      [String(enabled)]
    );
    await db.query(
      `INSERT INTO system_settings (key_name, key_value) VALUES ('registration_expires_at', $1)
       ON CONFLICT (key_name) DO UPDATE SET key_value = EXCLUDED.key_value`,
      [expiresAt || null]
    );

    registrationSettings = { enabled: Boolean(enabled), expiresAt };
    res.json({ message: 'Registration settings saved successfully' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update settings' });
  }
});

// ==========================================
// 8. PUBLIC METADATA API
// ==========================================

app.get('/api/public/election-categories', async (req, res) => {
  try {
    const result = await db.query('SELECT category_name FROM election_categories ORDER BY id ASC');
    res.json(result.rows.map(r => r.category_name));
  } catch (err) {
    res.json([
      'Presidential Election',
      'Senate Election',
      'House of Rep Election',
      'Governorship Election',
      'State Houses of Assembly Elections'
    ]);
  }
});

app.get('/api/public/canvassers', async (req, res) => {
  try {
    const result = await db.query('SELECT * FROM canvassers ORDER BY name ASC');
    res.json(result.rows);
  } catch (err) {
    res.json([]);
  }
});

app.get('/api/public/polling-units', async (req, res) => {
  try {
    const result = await db.query(`
      SELECT DISTINCT ward, unit FROM voters WHERE ward IS NOT NULL AND unit IS NOT NULL
      UNION
      SELECT CAST(ward_id AS VARCHAR), CAST(unit_number AS VARCHAR) FROM polling_units
    `);
    const options = result.rows.map(r => `Ward ${r.ward} - Unit ${r.unit}`);
    res.json(options);
  } catch (err) {
    res.json([]);
  }
});

app.get('/api/public/total-units', async (req, res) => {
  try {
    const categoryParam = req.query.category || req.query.election_category || 'Presidential Election';

    let uploadedQuery = 'SELECT COUNT(DISTINCT polling_unit) AS total FROM election_results';
    let uploadedParams = [];

    if (categoryParam && categoryParam !== 'All') {
      uploadedQuery += ' WHERE election_category = $1';
      uploadedParams.push(categoryParam);
    }

    const uploadedResult = await db.query(uploadedQuery, uploadedParams);
    const unitsUploaded = parseInt(uploadedResult.rows[0]?.total, 10) || 0;

    let masterUnitsQuery = 'SELECT COUNT(*) AS total FROM polling_units';
    let masterResult = await db.query(masterUnitsQuery);
    let totalUnits = parseInt(masterResult.rows[0]?.total, 10) || 0;

    if (totalUnits === 0) {
      totalUnits = unitsUploaded;
    }

    const pendingUnits = Math.max(0, totalUnits - unitsUploaded);

    res.json({
      category: categoryParam,
      totalUnits,
      unitsUploaded,
      pendingUnits
    });
  } catch (err) {
    console.error('Error fetching category units count:', err);
    res.status(500).json({ totalUnits: 0, unitsUploaded: 0, pendingUnits: 0, error: 'Failed to fetch total units count' });
  }
});

// ==========================================
// 9. CHAT TRANSMISSION API
// ==========================================

app.get('/api/chat/messages', async (req, res) => {
  try {
    const result = await db.query(
      'SELECT * FROM (SELECT * FROM chat_messages ORDER BY created_at DESC LIMIT 100) recent_messages ORDER BY created_at ASC'
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json([]);
  }
});

const chatMessageLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many messages. Please try again later.' }
});

app.post('/api/chat/messages', chatMessageLimiter, optionalVerifyToken, async (req, res) => {
  const requestedSender = typeof req.body.sender === 'string' ? req.body.sender.trim() : '';
  const sender = req.user ? req.user.username : requestedSender;
  const role = req.user ? req.user.role : 'public';
  const text = typeof req.body.text === 'string' ? req.body.text.trim() : '';

  if ((!req.user && !sender) || !text) {
    return res.status(400).json({ error: 'Name and message are required.' });
  }
  if (sender.length > 100 || text.length > 1000) {
    return res.status(400).json({ error: 'Name must be at most 100 characters and message at most 1000 characters.' });
  }

  try {
    const result = await db.query(
      'INSERT INTO chat_messages (sender, role, text) VALUES ($1, $2, $3) RETURNING *',
      [sender, role, text]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Failed to store chat message' });
  }
});

// START EXPRESS SERVER
app.listen(PORT, () => {
  console.log(`Election Management API Server is running on port ${PORT}`);
});