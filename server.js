require('dotenv').config();

const express = require('express');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');
const bcrypt = require('bcrypt');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');

const app = express();

app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', async (req, res) => {
  try {
    await db.query('SELECT 1');
    res.status(200).json({ status: 'ok', database: 'connected' });
  } catch (err) {
    res.status(503).json({ status: 'error', database: 'unavailable' });
  }
});

// ==========================================
// SECURITY FIREWALL & MIDDLEWARE CONFIG
// ==========================================

// 1. Helmet: Secure HTTP Headers
app.use(helmet());

// 2. CORS Defense: Explicit Origin & Header Authorization
const allowedOrigins = process.env.ALLOWED_ORIGINS 
  ? process.env.ALLOWED_ORIGINS.split(',') 
  : ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:3000'];

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error('Blocked by CORS Firewall Policy'));
    }
  },
  credentials: true,
  allowedHeaders: ['Content-Type', 'Authorization'],
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS']
}));

// Body parsing with payload size restriction to block large payload buffer attacks
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// 3. Rate Limiters (Firewall Protection against Brute-Force & DoS)
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 300, // Limit each IP to 300 requests per window
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.' }
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 15, // Limit login attempts to 15 per IP window
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many failed auth attempts. Temporary lockout engaged.' }
});

app.use('/api/', globalLimiter);

const JWT_SECRET = process.env.JWT_SECRET;
const PORT = process.env.PORT || 5000;
const TOTAL_EXPECTED_UNITS = 67;

if (!JWT_SECRET || JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET must be set and contain at least 32 characters.');
}

// DATABASE CONNECTION
const db = new Pool({
  user: process.env.DB_USER || 'postgres',
  host: process.env.DB_HOST || 'localhost',
  database: process.env.DB_NAME || 'election_db',
  password: process.env.DB_PASSWORD,
  port: Number(process.env.DB_PORT) || 5432,
  max: 10,
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 30000,
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: true } : undefined
});

db.on('error', (err) => {
  console.error('Unexpected idle database client error:', err.message);
});

// INITIALIZE DATABASE TABLES
const initDB = async () => {
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS blog_posts (
        id SERIAL PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        slug VARCHAR(255) UNIQUE,
        summary TEXT,
        description TEXT,
        content TEXT,
        target_link TEXT,
        author VARCHAR(100),
        author_id INT REFERENCES users(id) ON DELETE SET NULL,
        featured_image TEXT,
        is_published BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await db.query(`
      CREATE TABLE IF NOT EXISTS adverts (
        id SERIAL PRIMARY KEY,
        title VARCHAR(150) NOT NULL,
        banner_url TEXT,
        image_url TEXT,
        target_link TEXT,
        placement VARCHAR(50) DEFAULT 'sidebar',
        status VARCHAR(20) DEFAULT 'active',
        is_active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await db.query(`
      CREATE TABLE IF NOT EXISTS news_highlights (
        id SERIAL PRIMARY KEY,
        headline VARCHAR(255) NOT NULL,
        category VARCHAR(50) DEFAULT 'Breaking',
        priority_level INT DEFAULT 1,
        content TEXT,
        target_link TEXT,
        is_active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await db.query(`
      CREATE TABLE IF NOT EXISTS chat_messages (
        id SERIAL PRIMARY KEY,
        sender VARCHAR(100) NOT NULL,
        role VARCHAR(50) DEFAULT 'agent',
        text TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    console.log('Database tables verified successfully.');
  } catch (err) {
    console.error('Error initializing database tables:', err.message);
    throw err;
  }
};

// IN-MEMORY STORES & SETTINGS
const users = process.env.ADMIN_PASSWORD_HASH
  ? [{
      id: 1,
      username: process.env.ADMIN_USERNAME || 'admin',
      password: process.env.ADMIN_PASSWORD_HASH,
      role: 'admin',
      location_id: null
    }]
  : [];
let chatMessages = [];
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
    res.status(401).json({ error: 'Invalid or expired token.' });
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

const checkRegistrationActive = (req, res, next) => {
  const now = new Date();
  const isExpired = registrationSettings.expiresAt && new Date(registrationSettings.expiresAt) <= now;

  if (!registrationSettings.enabled || isExpired) {
    return res.status(403).json({ error: 'Voter registration is currently closed or has expired.' });
  }
  next();
};

// ==========================================
// AUTHENTICATION
// ==========================================

app.post('/api/login', authLimiter, async (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required.' });
  }

  let user = users.find(u => u.username === username);

  if (user && !(await bcrypt.compare(password, user.password))) {
    user = null;
  }

  if (!user) {
    try {
      const dbResult = await db.query('SELECT * FROM users WHERE username = $1', [username]);
      if (dbResult.rows.length > 0 && await bcrypt.compare(password, dbResult.rows[0].password)) {
        user = dbResult.rows[0];
      }
    } catch (err) {
      console.error('DB Login check error:', err.message);
    }
  }

  if (user) {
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
      user: { id: user.id, username: user.username, role: user.role, location_id: user.location_id }
    });
  }

  return res.status(401).json({ error: 'Invalid username or password' });
});

// ==========================================
// LIVE CHAT COMMUNICATIONS API
// ==========================================

// GET Chat Messages (Supports fallback store + Postgres persistence)
app.get('/api/chat/messages', async (req, res) => {
  try {
    const dbResult = await db.query('SELECT * FROM chat_messages ORDER BY created_at ASC LIMIT 100');
    return res.json(dbResult.rows);
  } catch (err) {
    // Fallback to in-memory store if DB query fails or table isn't populated
    return res.json(chatMessages);
  }
});

// POST Chat Messages
app.post('/api/chat/messages', async (req, res) => {
  // Read multi-key text inputs for frontend compatibility
  const text = req.body.text || req.body.message || req.body.content;
  const sender = req.body.sender || (req.user ? req.user.username : 'Anonymous');
  const role = req.body.role || (req.user ? req.user.role : 'agent');

  if (!text || !text.trim()) {
    return res.status(400).json({ error: 'Message content cannot be empty.' });
  }

  const cleanText = text.trim().slice(0, 1000); // 1000 character length cap

  try {
    const dbResult = await db.query(
      `INSERT INTO chat_messages (sender, role, text) VALUES ($1, $2, $3) RETURNING *`,
      [sender, role, cleanText]
    );
    const newMessage = dbResult.rows[0];
    chatMessages.push(newMessage);
    return res.status(201).json(newMessage);
  } catch (err) {
    // Fallback store insert
    const fallbackMsg = {
      id: Date.now(),
      sender,
      role,
      text: cleanText,
      created_at: new Date().toISOString()
    };
    chatMessages.push(fallbackMsg);
    return res.status(201).json(fallbackMsg);
  }
});

// ==========================================
// 1. ADVERTS / BANNERS API
// ==========================================

app.post('/api/banners', verifyToken, async (req, res) => {
  const { title, headline, image_url, image, banner_url, target_link, link, placement } = req.body;

  const advertTitle = title || headline;
  const advertImage = image_url || image || banner_url;
  const advertLink = target_link || link;

  if (!advertTitle || !advertTitle.trim()) {
    return res.status(400).json({ error: 'Advert title or headline is required.' });
  }

  try {
    const result = await db.query(
      `INSERT INTO adverts (title, banner_url, image_url, target_link, placement)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [advertTitle.trim(), advertImage || null, advertImage || null, advertLink || null, placement || 'sidebar']
    );

    res.status(201).json({
      message: 'Advert published successfully!',
      banner: result.rows[0],
      advert: result.rows[0]
    });
  } catch (err) {
    console.error('Error publishing advert:', err);
    res.status(500).json({ error: 'Database error: Could not publish advert.' });
  }
});

app.post('/api/admin/adverts', verifyAdmin, async (req, res) => {
  const { title, banner_url, target_link, placement } = req.body;

  if (!title || !title.trim()) {
    return res.status(400).json({ error: 'Title is required' });
  }

  try {
    const result = await db.query(
      `INSERT INTO adverts (title, banner_url, image_url, target_link, placement)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [title.trim(), banner_url || null, banner_url || null, target_link || null, placement || 'top_banner']
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('Error creating admin advert:', err);
    res.status(500).json({ error: 'Failed to create advert' });
  }
});

app.get('/api/public/banners', async (req, res) => {
  try {
    const result = await db.query("SELECT * FROM adverts WHERE is_active = TRUE ORDER BY created_at DESC");
    res.json(result.rows);
  } catch (err) {
    console.error('Error fetching adverts:', err.message);
    res.status(500).json({ error: 'Failed to retrieve adverts.' });
  }
});

app.get('/api/public/adverts', async (req, res) => {
  try {
    const result = await db.query("SELECT * FROM adverts WHERE is_active = TRUE ORDER BY created_at DESC");
    res.json(result.rows);
  } catch (err) {
    console.error('Error fetching adverts:', err.message);
    res.status(500).json({ error: 'Failed to retrieve adverts.' });
  }
});

app.delete('/api/admin/banners/:id', verifyAdmin, async (req, res) => {
  const { id } = req.params;
  try {
    await db.query('DELETE FROM adverts WHERE id = $1', [id]);
    res.json({ message: 'Advert deleted successfully' });
  } catch (err) {
    console.error('Error deleting advert:', err.message);
    res.status(500).json({ error: 'Failed to delete advert' });
  }
});

app.delete('/api/admin/adverts/:id', verifyAdmin, async (req, res) => {
  const { id } = req.params;
  try {
    await db.query('DELETE FROM adverts WHERE id = $1', [id]);
    res.json({ message: 'Advert deleted successfully' });
  } catch (err) {
    console.error('Error deleting advert:', err.message);
    res.status(500).json({ error: 'Failed to delete advert' });
  }
});

// ==========================================
// 2. BLOG POSTS API
// ==========================================

app.post('/api/blogs', verifyToken, async (req, res) => {
  const { title, headline, target_link, link, description, summary, content, featured_image } = req.body;

  const postTitle = title || headline;
  const postLink = target_link || link;
  const postSummary = summary || description;
  const postContent = content || '';
  const slug = postTitle ? postTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '') + '-' + Date.now() : null;

  if (!postTitle || !postTitle.trim()) {
    return res.status(400).json({ error: 'Blog title is required.' });
  }

  try {
    const result = await db.query(
      `INSERT INTO blog_posts (title, slug, summary, description, content, target_link, author, author_id, featured_image)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) 
       RETURNING *`,
      [
        postTitle.trim(),
        slug,
        postSummary || null,
        postSummary || null,
        postContent,
        postLink || null,
        req.user.username || 'Admin',
        req.user.id || null,
        featured_image || null
      ]
    );

    res.status(201).json({
      message: 'Blog post published successfully!',
      article: result.rows[0]
    });
  } catch (err) {
    console.error('Error inserting blog post:', err);
    res.status(500).json({ error: 'Database error: Could not publish blog post.' });
  }
});

app.post('/api/admin/blogs', verifyAdmin, async (req, res) => {
  const { title, summary, content, featured_image } = req.body;

  if (!title || !title.trim()) {
    return res.status(400).json({ error: 'Blog title is required.' });
  }

  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '') + '-' + Date.now();

  try {
    const result = await db.query(
      `INSERT INTO blog_posts (title, slug, summary, description, content, author, author_id, featured_image)
       VALUES ($1, $2, $3, $3, $4, $5, $6, $7) RETURNING *`,
      [
        title.trim(),
        slug,
        summary || null,
        content || '',
        req.user.username || 'Admin',
        req.user.id || null,
        featured_image || null
      ]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('Error publishing blog post:', err);
    res.status(500).json({ error: 'Failed to publish blog post' });
  }
});

app.get('/api/public/blogs', async (req, res) => {
  try {
    const result = await db.query('SELECT * FROM blog_posts WHERE is_published = TRUE ORDER BY created_at DESC');
    res.json(result.rows);
  } catch (err) {
    console.error('Error fetching blog posts:', err.message);
    res.status(500).json({ error: 'Failed to retrieve blog posts.' });
  }
});

app.delete('/api/admin/blogs/:id', verifyAdmin, async (req, res) => {
  const { id } = req.params;
  try {
    await db.query('DELETE FROM blog_posts WHERE id = $1', [id]);
    res.json({ message: 'Blog post deleted successfully' });
  } catch (err) {
    console.error('Error deleting blog post:', err.message);
    res.status(500).json({ error: 'Failed to delete blog post' });
  }
});

// ==========================================
// 3. NEWS HIGHLIGHTS API
// ==========================================

app.post('/api/news', verifyToken, async (req, res) => {
  const { headline, title, category, priority_level, target_link, content } = req.body;
  const newsHeadline = headline || title;

  if (!newsHeadline || !newsHeadline.trim()) {
    return res.status(400).json({ error: 'News headline is required.' });
  }

  try {
    const result = await db.query(
      `INSERT INTO news_highlights (headline, category, priority_level, content, target_link)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [newsHeadline.trim(), category || 'Breaking', priority_level || 1, content || null, target_link || null]
    );

    res.status(201).json({
      message: 'News highlight posted successfully!',
      news: result.rows[0]
    });
  } catch (err) {
    console.error('Error inserting news highlight:', err);
    res.status(500).json({ error: 'Database error: Could not post news highlight.' });
  }
});

app.post('/api/admin/news', verifyAdmin, async (req, res) => {
  const { headline, category, content } = req.body;

  if (!headline || !headline.trim()) {
    return res.status(400).json({ error: 'News headline is required.' });
  }

  try {
    const result = await db.query(
      `INSERT INTO news_highlights (headline, category, content)
       VALUES ($1, $2, $3) RETURNING *`,
      [headline.trim(), category || 'NEWS', content || null]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('Error posting news:', err);
    res.status(500).json({ error: 'Failed to post news highlight' });
  }
});

app.get('/api/public/news', async (req, res) => {
  try {
    const result = await db.query('SELECT * FROM news_highlights WHERE is_active = TRUE ORDER BY created_at DESC');
    res.json(result.rows);
  } catch (err) {
    console.error('Error fetching news highlights:', err.message);
    res.status(500).json({ error: 'Failed to retrieve news highlights.' });
  }
});

app.delete('/api/admin/news/:id', verifyAdmin, async (req, res) => {
  const { id } = req.params;
  try {
    await db.query('DELETE FROM news_highlights WHERE id = $1', [id]);
    res.json({ message: 'News highlight deleted successfully' });
  } catch (err) {
    console.error('Error deleting news highlight:', err.message);
    res.status(500).json({ error: 'Failed to delete news highlight' });
  }
});

// START SERVER only after the database schema is available.
const startServer = async () => {
  await initDB();
  app.listen(PORT, () => console.log(`Secure Election Server running on port ${PORT}`));
};

startServer().catch((err) => {
  console.error('Server startup failed:', err.message);
  process.exitCode = 1;
});