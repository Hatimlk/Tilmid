const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const db = require('./db');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { limitRoute, ensureRateLimitTable, normalizeEmail, normalizePhone, MINUTE, HOUR } = require('./rateLimit');
const S = require('./schemas');
const { validateBody, parseParam, Int } = require('./validation');
const { VALID_PACKAGES, normalizePackage, getEntitlements, hasEntitlement, canUserUse } = require('./entitlements');

dotenv.config();
process.env.TZ = process.env.APP_TIMEZONE || 'Africa/Casablanca';

const app = express();
const PORT = process.env.PORT || 5000;

// Fail fast instead of silently signing tokens with a hardcoded/guessable secret.
if (!process.env.JWT_SECRET) {
    console.error('JWT_SECRET is not set. Refusing to start with an insecure default.');
    process.exit(1);
}
const JWT_SECRET = process.env.JWT_SECRET;
if (JWT_SECRET.length < 32) {
    console.error('JWT_SECRET must be at least 32 characters. Refusing to start with a weak signing key.');
    process.exit(1);
}

// Fingerprint of a stored password hash, bound into each token as 'pwv'. An admin password reset
// changes the hash, so every session issued before the reset stops working on its next request.
// Keyed with JWT_SECRET so the token never reveals anything about the stored hash.
const passwordFingerprint = (hash) => crypto.createHmac('sha256', JWT_SECRET).update(String(hash)).digest('hex').slice(0, 32);

// Behind a reverse proxy (cPanel/Passenger, Apache, nginx) every request arrives from the
// proxy's IP, which would put all visitors in one rate-limit bucket. TRUST_PROXY=1 (hop count)
// or TRUST_PROXY=true makes Express read the real client IP from X-Forwarded-For. Leave it unset
// when the API is exposed directly, otherwise clients can spoof that header to dodge the limiter.
if (process.env.TRUST_PROXY) {
    const trustProxy = process.env.TRUST_PROXY;
    app.set('trust proxy', /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy === 'true');
}

const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'https://tilmide.ma,https://www.tilmide.ma')
    .split(',')
    .map(o => o.trim())
    .filter(Boolean);

app.use(cors({
    allowedHeaders: ['Authorization', 'Content-Type'],
    origin: (origin, callback) => {
        // allow same-origin/non-browser requests (no Origin header) and the explicit allowlist
        if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
        return callback(new Error('Not allowed by CORS'));
    },
    credentials: true,
}));
app.use(express.json());

// Path ids (/:id, /:studentId) and the ?studentId= query must be positive whole numbers.
const ID = Int({ min: 1 }).req();
const refuseBadId = (res) => res.status(400).json({ code: 'VALIDATION_FAILED', message: 'Identifiant invalide.' });
app.param(['id', 'studentId'], (req, res, next, value) => {
    try {
        parseParam(value, ID);
        next();
    } catch {
        refuseBadId(res);
    }
});
app.use((req, res, next) => {
    if (req.query.studentId === undefined) return next();
    try {
        parseParam(req.query.studentId, ID);
        next();
    } catch {
        refuseBadId(res);
    }
});

app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
});

// Limits per route, by IP and by account (see rateLimit.js). Logins count only failed attempts.
const loginLimits = limitRoute('auth.login', {
    windowMs: 15 * MINUTE, perIp: 30, perAccount: 8, countSuccessful: false,
    accountOf: (req) => normalizeEmail(req.body?.email),
});
const studentLoginLimits = limitRoute('auth.student_login', {
    windowMs: 15 * MINUTE, perIp: 30, perAccount: 8, countSuccessful: false,
    accountOf: (req) => normalizeEmail(req.body?.username),
});
// Signup and the public forms count every request, successful or not.
const registerLimits = limitRoute('auth.register', {
    windowMs: HOUR, perIp: 10, perAccount: 3,
    accountOf: (req) => normalizeEmail(req.body?.email),
});
const contactLimits = (route) => limitRoute(route, {
    windowMs: HOUR, perIp: 10, perAccount: 3,
    accountOf: (req) => normalizePhone(req.body?.phone),
});


// Session lifetime for every issued token. The account is re-checked on each request too (see
// authenticate), so suspending, archiving or deleting an account takes effect immediately.
const SESSION_TTL = '1d';
const MIN_PASSWORD_LENGTH = 8;
// bcrypt silently truncates input beyond 72 bytes, so a longer password is rejected rather than weakened.
const MAX_PASSWORD_BYTES = 72;
const isAcceptablePassword = (pw) =>
    typeof pw === 'string' && pw.length >= MIN_PASSWORD_LENGTH && Buffer.byteLength(pw, 'utf8') <= MAX_PASSWORD_BYTES;

// Compared against when no account matches, so a failed login takes as long for an unknown
// email as for a wrong password and response timing can't reveal which accounts exist.
const DUMMY_HASH = bcrypt.hashSync('timing-equalizer-not-a-real-password', 10);

/* ---------------- AUTH MIDDLEWARE ---------------- */

// Confirms the account behind a token still exists and is allowed to act. Returns the role
// the database says the account has, or null. This stops a token from outliving the access
// it was issued with (suspended student, deleted user, admin demoted to user).
async function loadActiveAccount(claims) {
    if (claims.role === 'student') {
        const [rows] = await db.query("SELECT password_hash, package FROM students WHERE id = ? AND status = 'active'", [claims.id]);
        if (!rows[0] || claims.pwv !== passwordFingerprint(rows[0].password_hash)) return null;
        return { role: 'student', package: rows[0].package };
    }
    const [rows] = await db.query('SELECT role, password_hash FROM users WHERE id = ?', [claims.id]);
    if (!rows[0] || claims.pwv !== passwordFingerprint(rows[0].password_hash)) return null;
    return { role: rows[0].role, package: null };
}

const canUseLearningContent = (user) => canUserUse(user, 'learningContent');

async function authenticate(req, res, next) {
    const authHeader = req.headers['authorization'] || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (!token) return res.status(401).json({ message: 'Unauthorized' });

    let claims;
    try {
        claims = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    } catch {
        return res.status(401).json({ message: 'Unauthorized' });
    }

    try {
        const account = await loadActiveAccount(claims);
        if (!account) return res.status(401).json({ message: 'Unauthorized' });
        req.user = { ...claims, role: account.role, package: account.package };
    } catch (err) {
        console.error('Auth account check failed:', err.message);
        return res.status(500).json({ message: 'Server error' });
    }
    next();
}

// For public routes that show extra data to signed-in staff. A missing, invalid or
// revoked token is treated as anonymous rather than rejected.
async function optionalAuth(req, res, next) {
    const authHeader = req.headers['authorization'] || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (!token) return next();
    let claims;
    try {
        claims = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    } catch {
        return next();
    }
    try {
        const account = await loadActiveAccount(claims);
        if (account) req.user = { ...claims, role: account.role, package: account.package };
    } catch (err) {
        console.error('Optional auth check failed:', err.message);
    }
    next();
}

function requireAdmin(req, res, next) {
    authenticate(req, res, () => {
        if (req.user.role !== 'admin') return res.status(403).json({ message: 'Forbidden' });
        next();
    });
}

// Student module routes (plan, goals, revisions, habits, error log, checkins,
// timetable) are readable by the owning student OR an admin (?studentId=),
// but writable only by the owning student — admin access there is read-only,
// matching the "aperçu lecture seule" the StudentDetail tabs promise.
function requireStudentOrAdmin(req, res, next) {
    authenticate(req, res, () => {
        if (req.user.role !== 'student' && req.user.role !== 'admin') return res.status(403).json({ message: 'Forbidden' });
        next();
    });
}

function requireStudent(req, res, next) {
    authenticate(req, res, () => {
        if (req.user.role !== 'student') return res.status(403).json({ message: 'Forbidden' });
        next();
    });
}

// mysql2 auto-parses JSON columns only when the DB reports a native JSON type;
// MariaDB (e.g. XAMPP's bundled server) stores JSON as TEXT and mysql2 then
// returns the raw string, so JSON columns must be parsed explicitly to behave
// the same on both. Passes already-parsed values (real MySQL) through as-is.
function parseJsonField(value, fallback) {
    if (value === null || value === undefined) return fallback;
    if (typeof value !== 'string') return value;
    try {
        return JSON.parse(value);
    } catch {
        return fallback;
    }
}

function sqlDate(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function currentWeekStart() {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    return sqlDate(date);
}

function currentMonthStart() {
    const date = new Date();
    return sqlDate(new Date(date.getFullYear(), date.getMonth(), 1));
}

function normalizeDbDate(value) {
    if (value instanceof Date) return sqlDate(value);
    return String(value || '').slice(0, 10);
}

const hasPlanContent = (plan) => Boolean(
    String(plan.objective || '').trim() || String(plan.obstacles || '').trim() ||
    String(plan.student_note || '').trim() || parseJsonField(plan.actions, []).length ||
    parseJsonField(plan.habits, []).length
);

async function rolloverWeeklyPlan(studentId) {
    const weekStart = currentWeekStart();
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const [rows] = await connection.query(
            `SELECT p.*, s.package FROM self_guided_plans p
             JOIN students s ON s.id = p.student_id WHERE p.student_id = ? FOR UPDATE`,
            [studentId]
        );
        const plan = rows[0];
        if (plan && !plan.week_start) {
            await connection.query('UPDATE self_guided_plans SET week_start = ? WHERE student_id = ?', [weekStart, studentId]);
        } else if (plan && plan.package === 'essentiel' && normalizeDbDate(plan.week_start) < weekStart) {
            if (hasPlanContent(plan)) {
                await connection.query(
                    `INSERT IGNORE INTO plan_week_archives
                     (student_id, week_start, objective, start_date, obstacles, student_note, actions, habits)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                    [studentId, normalizeDbDate(plan.week_start), plan.objective || '', plan.start_date || '',
                        plan.obstacles || '', plan.student_note || '', JSON.stringify(parseJsonField(plan.actions, [])),
                        JSON.stringify(parseJsonField(plan.habits, []))]
                );
            }
            await connection.query(
                `UPDATE self_guided_plans SET objective='', start_date='', obstacles='', student_note='',
                 actions='[]', habits='[]', week_start=? WHERE student_id=?`,
                [weekStart, studentId]
            );
        }
        await connection.commit();
    } catch (err) {
        await connection.rollback();
        throw err;
    } finally {
        connection.release();
    }
}

// Resolves which student's data a GET should return: the caller's own id for
// a student, or the ?studentId= query param for an admin. Writes a 400 and
// returns null itself when an admin omits studentId — callers must check.
function resolveStudentId(req, res) {
    if (req.user.role === 'student') return req.user.id;
    const studentId = Number(req.query.studentId);
    if (!studentId) {
        res.status(400).json({ message: 'studentId query param required' });
        return null;
    }
    return studentId;
}

/* ---------------- ACTIVITY LOG ---------------- */
// Best-effort: a logging failure must never break the underlying action.
async function logActivity(actorId, action, entityType, entityLabel, meta) {
    try {
        const [users] = await db.query('SELECT username FROM users WHERE id = ?', [actorId]);
        const actorName = users[0]?.username || 'Admin';
        await db.query(
            'INSERT INTO activity_log (actor_name, action, entity_type, entity_label, meta) VALUES (?, ?, ?, ?, ?)',
            [actorName, action, entityType, entityLabel, meta ? JSON.stringify(meta) : null]
        );
    } catch (err) {
        console.error('Activity log insert failed:', err.message);
    }
}

// Readiness probe: do not report healthy when the API cannot reach its database.
app.get('/api/health', async (req, res) => {
    try {
        await db.query('SELECT 1');
        res.json({ status: 'ok', database: 'connected' });
    } catch (err) {
        console.error('Health check failed:', err.message);
        res.status(503).json({ status: 'unavailable', database: 'disconnected' });
    }
});

/* ---------------- PLATFORM SETTINGS (admin "Paramètres" module) ---------------- */
// Public GET: the public Footer needs this on every page load, unauthenticated
// visitors included. Falls back to the current hardcoded values if the row is
// somehow missing so the footer is never blank.
const SETTINGS_DEFAULTS = {
    contact_phone: '+212708838299',
    contact_email: 'contact@tilmide.ma',
    whatsapp_number: 'https://wa.me/212708838299',
    instagram_url: 'https://www.instagram.com/tilmid.official/',
    tiktok_url: 'https://www.tiktok.com/@tilmid.official?is_from_webapp=1&sender_device=pc',
    facebook_url: 'https://web.facebook.com/profile.php?id=61568646044886',
    youtube_url: 'https://www.youtube.com/@tilmid.official',
};

app.get('/api/settings', async (req, res) => {
    try {
        const [rows] = await db.query('SELECT * FROM platform_settings WHERE id = 1');
        const settings = { ...SETTINGS_DEFAULTS, ...(rows[0] || {}) };
        // Upgrade the previously shipped contact values in existing databases.
        if (settings.contact_phone === '+212778104220') settings.contact_phone = SETTINGS_DEFAULTS.contact_phone;
        if (settings.whatsapp_number === 'https://wa.me/message/GN4XKUOMHNHGO1') settings.whatsapp_number = SETTINGS_DEFAULTS.whatsapp_number;
        res.json(settings);
    } catch (err) {
        console.error(err);
        res.json(SETTINGS_DEFAULTS);
    }
});

app.post('/api/settings', requireAdmin, validateBody(S.settings), async (req, res) => {
    const {
        contactPhone, contactEmail, whatsappNumber,
        instagramUrl, tiktokUrl, facebookUrl, youtubeUrl,
    } = req.body;
    try {
        await db.query(
            `INSERT INTO platform_settings (id, contact_phone, contact_email, whatsapp_number, instagram_url, tiktok_url, facebook_url, youtube_url)
             VALUES (1, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE contact_phone=VALUES(contact_phone), contact_email=VALUES(contact_email),
               whatsapp_number=VALUES(whatsapp_number), instagram_url=VALUES(instagram_url), tiktok_url=VALUES(tiktok_url),
               facebook_url=VALUES(facebook_url), youtube_url=VALUES(youtube_url)`,
            [contactPhone || null, contactEmail || null, whatsappNumber || null, instagramUrl || null, tiktokUrl || null, facebookUrl || null, youtubeUrl || null]
        );
        await logActivity(req.user.id, 'settings_updated', 'settings', 'Paramètres de la plateforme', {});
        res.json({ message: 'Settings saved' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- AUTH ROUTES ---------------- */

// Register
app.post('/api/auth/register', ...registerLimits, validateBody(S.register), async (req, res) => {
    const { username, email, password } = req.body;

    if (typeof username !== 'string' || !username.trim() || typeof email !== 'string' || !/^\S+@\S+\.\S+$/.test(email) || !isAcceptablePassword(password)) {
        return res.status(400).json({ message: 'Valid username, email and a password of 8 to 72 characters are required' });
    }

    try {
        const [existingUsers] = await db.query('SELECT id FROM users WHERE email = ?', [email]);
        if (existingUsers.length > 0) {
            return res.status(400).json({ message: 'Email already exists' });
        }

        const hashedPassword = await bcrypt.hash(password, 10);

        // Registration always creates a plain 'user' - admin accounts are provisioned out-of-band.
        const [result] = await db.query(
            "INSERT INTO users (username, email, password_hash, role) VALUES (?, ?, ?, 'user')",
            [username, email, hashedPassword]
        );

        res.status(201).json({ message: 'User created successfully', userId: result.insertId });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

// Login
app.post('/api/auth/login', ...loginLimits, validateBody(S.login), async (req, res) => {
    const email = typeof req.body.email === 'string' ? req.body.email.trim() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (!email || !password) {
        return res.status(400).json({ message: 'Invalid credentials' });
    }

    try {
        const [users] = await db.query('SELECT * FROM users WHERE email = ?', [email]);
        const user = users[0];
        const isMatch = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);

        if (!user || !isMatch) {
            return res.status(400).json({ message: 'Invalid credentials' });
        }

        const token = jwt.sign(
            { id: user.id, role: user.role, pwv: passwordFingerprint(user.password_hash) },
            JWT_SECRET,
            { algorithm: 'HS256', expiresIn: SESSION_TTL }
        );

        res.json({
            token,
            user: {
                id: user.id,
                username: user.username,
                email: user.email,
                role: user.role
            }
        });
    } catch (err) {
        console.error('LOGIN ERROR:', err.message);
        res.status(500).json({ message: 'Server error' });
    }
});

// Student login
app.post('/api/students/login', ...studentLoginLimits, validateBody(S.studentLogin), async (req, res) => {
    const username = typeof req.body.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (!username || !password) {
        return res.status(400).json({ message: 'Invalid credentials' });
    }

    try {
        // Match the UI's generic "identifier" field: students may use their
        // username or the email saved on their profile.
        const [students] = await db.query('SELECT * FROM students WHERE username = ? OR email = ? LIMIT 1', [username, username]);
        const student = students[0];

        const isMatch = await bcrypt.compare(password, student?.password_hash || DUMMY_HASH);
        if (!student || !student.password_hash || !isMatch) {
            return res.status(400).json({ message: 'Invalid credentials' });
        }
        if (student.status !== 'active') {
            return res.status(403).json({ message: 'Student account is not active' });
        }

        const token = jwt.sign({ id: student.id, role: 'student', pwv: passwordFingerprint(student.password_hash) }, JWT_SECRET, { algorithm: 'HS256', expiresIn: SESSION_TTL });
        delete student.password_hash;

        res.json({ token, user: student });
    } catch (err) {
        console.error('STUDENT LOGIN ERROR:', err.message);
        res.status(500).json({ message: 'Server error' });
    }
});

// Current session - lets the frontend verify a stored token is still valid server-side
app.get('/api/auth/me', authenticate, async (req, res) => {
    try {
        if (req.user.role === 'student') {
            const [rows] = await db.query(
                'SELECT id, name, username, email, grade, join_date, status, avatar_url, package FROM students WHERE id = ?',
                [req.user.id]
            );
            if (!rows[0] || rows[0].status !== 'active') return res.status(401).json({ message: 'Unauthorized' });
            return res.json({ role: 'student', ...rows[0] });
        }
        const [rows] = await db.query('SELECT id, username, email, role FROM users WHERE id = ?', [req.user.id]);
        if (!rows[0]) return res.status(401).json({ message: 'Unauthorized' });
        res.json(rows[0]);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- USERS ROUTES (admin "Utilisateurs & rôles" module) ---------------- */
app.get('/api/users', requireAdmin, async (req, res) => {
    try {
        const [users] = await db.query('SELECT id, username, email, role, created_at FROM users ORDER BY created_at ASC');
        res.json(users);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/users', requireAdmin, validateBody(S.user), async (req, res) => {
    const { id, username, email, password, role } = req.body;
    const isUpdate = id && /^\d+$/.test(String(id));
    const nextRole = role === 'admin' ? 'admin' : 'user';

    if (!isUpdate && (!username || !email || !password)) {
        return res.status(400).json({ message: 'Username, email and password are required' });
    }
    if (password && !isAcceptablePassword(password)) {
        return res.status(400).json({ message: 'Password must be 8 to 72 characters' });
    }

    try {
        if (isUpdate) {
            if (nextRole !== 'admin') {
                const [[{ adminCount }]] = await db.query("SELECT COUNT(*) AS adminCount FROM users WHERE role = 'admin'");
                const [[current]] = await db.query('SELECT role FROM users WHERE id = ?', [id]);
                if (current?.role === 'admin' && adminCount <= 1) {
                    return res.status(400).json({ message: 'Impossible de rétrograder le dernier administrateur' });
                }
            }
            if (password) {
                const hash = await bcrypt.hash(password, 10);
                await logActivity(req.user.id, 'password_reset', 'user', username || email, {});
                await db.query('UPDATE users SET username=?, email=?, password_hash=?, role=? WHERE id=?', [username, email, hash, nextRole, id]);
            } else {
                await db.query('UPDATE users SET username=?, email=?, role=? WHERE id=?', [username, email, nextRole, id]);
            }
            await logActivity(req.user.id, 'user_updated', 'user', username || email, { role: nextRole });
            res.json({ id: Number(id), message: 'User updated' });
        } else {
            const [existing] = await db.query('SELECT id FROM users WHERE email = ?', [email]);
            if (existing.length > 0) return res.status(400).json({ message: 'Email already exists' });
            const hash = await bcrypt.hash(password, 10);
            const [result] = await db.query(
                'INSERT INTO users (username, email, password_hash, role) VALUES (?, ?, ?, ?)',
                [username, email, hash, nextRole]
            );
            await logActivity(req.user.id, 'user_created', 'user', username, { role: nextRole });
            res.status(201).json({ id: result.insertId, message: 'User created' });
        }
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.delete('/api/users/:id', requireAdmin, async (req, res) => {
    try {
        const [[target]] = await db.query('SELECT role FROM users WHERE id = ?', [req.params.id]);
        if (target?.role === 'admin') {
            const [[{ adminCount }]] = await db.query("SELECT COUNT(*) AS adminCount FROM users WHERE role = 'admin'");
            if (adminCount <= 1) return res.status(400).json({ message: 'Impossible de supprimer le dernier administrateur' });
        }
        await db.query('DELETE FROM users WHERE id = ?', [req.params.id]);
        res.json({ message: 'User deleted' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- UPLOAD CONFIGURATION ---------------- */
const multer = require('multer');
const path = require('path');
const fs = require('fs');

// Each kind has its own folder, extension list and byte cap. The file's first bytes must also match
// its extension, so a renamed file (a script saved as .pdf, say) is refused. Mirrors server-php/index.php.
const UPLOAD_KINDS = {
    document: {
        dir: 'uploads/documents',
        maxBytes: 20 * 1024 * 1024,
        types: { '.pdf': 'pdf', '.doc': 'ole', '.docx': 'zip' },
    },
    video: {
        dir: 'uploads/videos',
        maxBytes: 500 * 1024 * 1024,
        types: { '.mp4': 'mp4', '.mov': 'mp4', '.webm': 'ebml' },
    },
};

// First-bytes signature of each container format.
const SIGNATURES = {
    pdf: (h) => h.subarray(0, 5).toString('latin1') === '%PDF-',
    zip: (h) => h.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])),
    ole: (h) => h.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])),
    mp4: (h) => h.subarray(4, 8).toString('latin1') === 'ftyp',
    ebml: (h) => h.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])),
};

function readHeader(file) {
    const fd = fs.openSync(file, 'r');
    try {
        const buf = Buffer.alloc(16);
        const bytes = fs.readSync(fd, buf, 0, buf.length, 0);
        return buf.subarray(0, bytes);
    } finally {
        fs.closeSync(fd);
    }
}

for (const { dir } of Object.values(UPLOAD_KINDS)) {
    fs.mkdirSync(dir, { recursive: true });
}

const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_KINDS[req.uploadKind].dir),
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        cb(null, `${req.uploadKind}-${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`);
    },
});

// One uploader per kind, so each has its own size cap; the cap is enforced while the file streams in.
const uploaders = Object.fromEntries(Object.entries(UPLOAD_KINDS).map(([kind, cfg]) => [kind, multer({
    storage,
    limits: { fileSize: cfg.maxBytes, files: 1, fields: 5 },
    fileFilter: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        if (cfg.types[ext]) return cb(null, true);
        cb(Object.assign(new Error('Type de fichier non autorisé'), { status: 415 }));
    },
}).single('file')]));

app.use('/api/uploads', express.static('uploads'));

/* ---------------- POSTS ROUTES ---------------- */

// Upload Endpoint (admin only) — ?kind=document (default) or ?kind=video
app.post('/api/upload', requireAdmin, (req, res) => {
    const kind = req.query.kind === undefined ? 'document' : req.query.kind;
    if (!Object.prototype.hasOwnProperty.call(UPLOAD_KINDS, kind)) {
        return res.status(400).json({ code: 'VALIDATION_FAILED', message: 'Type de téléversement inconnu.' });
    }
    req.uploadKind = kind;
    uploaders[kind](req, res, (err) => {
        if (err) {
            if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ message: 'Fichier trop volumineux' });
            return res.status(err.status || 400).json({ message: err.message || 'Téléversement impossible' });
        }
        if (!req.file) {
            return res.status(400).json({ message: 'Aucun fichier sélectionné.' });
        }
        const ext = path.extname(req.file.filename).toLowerCase();
        const signature = SIGNATURES[UPLOAD_KINDS[kind].types[ext]];
        if (req.file.size === 0 || !signature(readHeader(req.file.path))) {
            fs.unlink(req.file.path, () => {});
            return res.status(415).json({ message: 'Le contenu du fichier ne correspond pas à son extension.' });
        }
        res.status(201).json({
            message: 'File uploaded',
            url: `/api/uploads/${kind === 'video' ? 'videos' : 'documents'}/${req.file.filename}`,
            size: req.file.size,
        });
    });
});

// Get all posts - public
app.get('/api/posts', optionalAuth, async (req, res) => {
    try {
        // Drafts are visible to admins only.
        const [posts] = await db.query(
            req.user?.role === 'admin'
                ? 'SELECT * FROM posts ORDER BY created_at DESC'
                : "SELECT * FROM posts WHERE status = 'published' ORDER BY created_at DESC"
        );
        res.json(posts.map((p) => ({ ...p, sections: parseJsonField(p.sections, null) })));
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

// Create post - admin only
app.post('/api/posts', requireAdmin, validateBody(S.post), async (req, res) => {
    const { title, content, excerpt, category, image, file_url, content_type } = req.body;
    try {
        const [result] = await db.query(
            'INSERT INTO posts (title, content, excerpt, image_url, file_url, content_type) VALUES (?, ?, ?, ?, ?, ?)',
            [title, content, excerpt, image, file_url, content_type || 'html']
        );
        res.status(201).json({ id: result.insertId, ...req.body });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

// Delete post - admin only
app.delete('/api/posts/:id', requireAdmin, async (req, res) => {
    try {
        await db.query('DELETE FROM posts WHERE id = ?', [req.params.id]);
        res.json({ message: 'Post deleted' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- STUDENTS ROUTES (admin only) ---------------- */
app.get('/api/students', requireAdmin, async (req, res) => {
    try {
        const [students] = await db.query(
            'SELECT id, name, username, email, grade, join_date, status, avatar_url, package, coach_name FROM students ORDER BY join_date DESC'
        );
        res.json(students);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

// Resolves a coachId into {coachId, coachName}: coach_name is kept as a
// denormalized label for any reader still on the free-text field. A missing/
// unknown coachId clears the assignment; coachId omitted entirely leaves the
// legacy coachName body field as a fallback (back-compat with old callers).
async function resolveCoach(coachId, fallbackName) {
    if (coachId === undefined) return { coachId: undefined, coachName: fallbackName || null };
    if (!coachId) return { coachId: null, coachName: null };
    const [rows] = await db.query('SELECT id, name FROM coaches WHERE id = ?', [coachId]);
    if (!rows[0]) return { coachId: null, coachName: null };
    return { coachId: rows[0].id, coachName: rows[0].name };
}

app.post('/api/students', requireAdmin, validateBody(S.student), async (req, res) => {
    const { id, name, username, email, grade, status, avatar, password } = req.body;
    const pkg = normalizePackage(req.body.package);
    const isUpdate = id && /^\d+$/.test(String(id));
    if (!email) {
        return res.status(400).json({ message: 'Student email is required' });
    }
    if (password && !isAcceptablePassword(password)) {
        return res.status(400).json({ message: 'Password must be 8 to 72 characters' });
    }
    const { coachId, coachName } = await resolveCoach(req.body.coachId, req.body.coachName);

    try {
        if (isUpdate) {
            const [existingRows] = await db.query('SELECT status, package, coach_id FROM students WHERE id = ?', [id]);
            const existing = existingRows[0];
            const nextCoachId = coachId === undefined ? existing?.coach_id ?? null : coachId;

            if (password) {
                const hash = await bcrypt.hash(password, 10);
                await logActivity(req.user.id, 'password_reset', 'student', name, {});
                await db.query(
                    'UPDATE students SET name=?, username=?, email=?, grade=?, status=?, avatar_url=?, password_hash=?, package=?, coach_name=?, coach_id=? WHERE id=?',
                    [name, username, email, grade, status, avatar, hash, pkg, coachName, nextCoachId, id]
                );
            } else {
                await db.query(
                    'UPDATE students SET name=?, username=?, email=?, grade=?, status=?, avatar_url=?, package=?, coach_name=?, coach_id=? WHERE id=?',
                    [name, username, email, grade, status, avatar, pkg, coachName, nextCoachId, id]
                );
            }

            if (existing && existing.package !== pkg) {
                await logActivity(req.user.id, 'package_changed', 'student', name, { from: existing.package, to: pkg });
            }
            if (existing && existing.status !== status) {
                await logActivity(req.user.id, 'status_changed', 'student', name, { from: existing.status, to: status });
            }

            res.json({ id: Number(id), message: 'Student updated' });
        } else {
            const hash = password ? await bcrypt.hash(password, 10) : null;
            const [result] = await db.query(
                'INSERT INTO students (name, username, email, grade, status, avatar_url, password_hash, package, coach_name, coach_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [name, username, email, grade, status, avatar, hash, pkg, coachName, coachId ?? null]
            );
            await logActivity(req.user.id, 'student_created', 'student', name, { package: pkg });
            res.status(201).json({ id: result.insertId, message: 'Student created' });
        }
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- NOTIFICATIONS ROUTES (admin "Notifications" module) ---------------- */
// One row per recipient; a broadcast is fanned out to N rows at creation time.
app.post('/api/notifications', requireAdmin, validateBody(S.notification), async (req, res) => {
    const title = (req.body.title || '').trim();
    const message = (req.body.message || '').trim();
    const target = req.body.target || {};
    if (!title || !message) return res.status(400).json({ message: 'Title and message are required' });

    try {
        let studentIds = [];
        if (target.studentId) {
            studentIds = [Number(target.studentId)];
        } else if (target.package) {
            const [rows] = await db.query("SELECT id FROM students WHERE status = 'active' AND package = ?", [target.package]);
            studentIds = rows.map((r) => r.id);
        } else if (target.all) {
            const [rows] = await db.query("SELECT id FROM students WHERE status = 'active'");
            studentIds = rows.map((r) => r.id);
        }
        if (studentIds.length === 0) return res.status(400).json({ message: 'No matching recipients' });

        const values = studentIds.map((id) => [id, title, message]);
        await db.query('INSERT INTO notifications (student_id, title, message) VALUES ?', [values]);
        await logActivity(req.user.id, 'notification_sent', 'notification', title, { recipients: studentIds.length });
        res.status(201).json({ message: 'Notification sent', recipients: studentIds.length });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.get('/api/notifications', requireStudent, async (req, res) => {
    try {
        const [rows] = await db.query('SELECT * FROM notifications WHERE student_id = ? ORDER BY created_at DESC LIMIT 50', [req.user.id]);
        res.json(rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/notifications/:id/read', requireStudent, validateBody(S.emptyBody), async (req, res) => {
    try {
        const [result] = await db.query('UPDATE notifications SET read_at = NOW() WHERE id = ? AND student_id = ?', [req.params.id, req.user.id]);
        if (!result.affectedRows) return res.status(404).json({ message: 'Notification not found' });
        res.json({ message: 'Marked as read' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.get('/api/admin/notifications', requireAdmin, async (req, res) => {
    try {
        const [rows] = await db.query(
            `SELECT title, message, created_at, COUNT(*) AS recipient_count, SUM(read_at IS NOT NULL) AS read_count
             FROM notifications GROUP BY title, message, created_at ORDER BY created_at DESC LIMIT 50`
        );
        res.json(rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- TOOL OPTIONS ROUTES (admin "Outils" module) ---------------- */
app.get('/api/tool-options', authenticate, async (req, res) => {
    try {
        const [rows] = await db.query('SELECT * FROM tool_options ORDER BY category ASC, position ASC, id ASC');
        res.json(rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/tool-options', requireAdmin, validateBody(S.toolOption), async (req, res) => {
    const { id, category, label, position = 0 } = req.body;
    const isUpdate = id && /^\d+$/.test(String(id));
    if (!['subject', 'technique'].includes(category) || !label || !String(label).trim()) {
        return res.status(400).json({ message: 'Category and label are required' });
    }

    try {
        if (isUpdate) {
            await db.query('UPDATE tool_options SET category=?, label=?, position=? WHERE id=?', [category, label, position, id]);
            res.json({ id: Number(id), message: 'Tool option updated' });
        } else {
            const [result] = await db.query(
                'INSERT INTO tool_options (category, label, position) VALUES (?, ?, ?)',
                [category, label, position]
            );
            res.status(201).json({ id: result.insertId, message: 'Tool option created' });
        }
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.delete('/api/tool-options/:id', requireAdmin, async (req, res) => {
    try {
        await db.query('DELETE FROM tool_options WHERE id = ?', [req.params.id]);
        res.json({ message: 'Tool option deleted' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- COACHES ROUTES ---------------- */
app.get('/api/coaches', authenticate, async (req, res) => {
    try {
        const [coaches] = await db.query(
            `SELECT c.*, COUNT(s.id) AS student_count
             FROM coaches c LEFT JOIN students s ON s.coach_id = c.id AND s.status = 'active'
             GROUP BY c.id ORDER BY c.name ASC`
        );
        // Staff contact details stay admin-only; students only need name and specialty.
        res.json(req.user.role === 'student' ? coaches.map(({ email, phone, ...publicFields }) => publicFields) : coaches);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/coaches', requireAdmin, validateBody(S.coach), async (req, res) => {
    const { id, name, email, phone, specialty, status = 'active' } = req.body;
    const isUpdate = id && /^\d+$/.test(String(id));
    if (!name || !String(name).trim()) return res.status(400).json({ message: 'Name required' });

    try {
        if (isUpdate) {
            await db.query(
                'UPDATE coaches SET name=?, email=?, phone=?, specialty=?, status=? WHERE id=?',
                [name, email || null, phone || null, specialty || null, status, id]
            );
            // Keep the denormalized students.coach_name label in sync.
            await db.query('UPDATE students SET coach_name = ? WHERE coach_id = ?', [name, id]);
            res.json({ id: Number(id), message: 'Coach updated' });
        } else {
            const [result] = await db.query(
                'INSERT INTO coaches (name, email, phone, specialty, status) VALUES (?, ?, ?, ?, ?)',
                [name, email || null, phone || null, specialty || null, status]
            );
            await logActivity(req.user.id, 'coach_created', 'coach', name, {});
            res.status(201).json({ id: result.insertId, message: 'Coach created' });
        }
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.delete('/api/coaches/:id', requireAdmin, async (req, res) => {
    try {
        await db.query('DELETE FROM coaches WHERE id = ?', [req.params.id]);
        res.json({ message: 'Coach deleted' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.get('/api/admin/coaches-overview', requireAdmin, async (req, res) => {
    try {
        const [rows] = await db.query(
            `SELECT c.id AS coach_id, c.name, c.specialty, c.status,
                COUNT(DISTINCT s.id) AS student_count,
                COUNT(DISTINCT CASE WHEN a.category = 'coaching' AND a.date > (NOW() - INTERVAL 30 DAY) THEN a.id END) AS sessions_last_30d
             FROM coaches c
             LEFT JOIN students s ON s.coach_id = c.id AND s.status = 'active'
             LEFT JOIN appointments a ON a.student_id = s.id
             GROUP BY c.id ORDER BY c.name ASC`
        );
        res.json(rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.delete('/api/students/:id', requireAdmin, async (req, res) => {
    try {
        await db.query('DELETE FROM students WHERE id = ?', [req.params.id]);
        res.json({ message: 'Student deleted' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- APPOINTMENTS ROUTES (admin only) ---------------- */
app.get('/api/appointments', requireAdmin, async (req, res) => {
    try {
        const [appointments] = await db.query('SELECT * FROM appointments ORDER BY date DESC');
        res.json(appointments);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.delete('/api/appointments/:id', requireAdmin, async (req, res) => {
    try {
        await db.query('DELETE FROM appointments WHERE id = ?', [req.params.id]);
        res.json({ message: 'Appointment deleted' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

async function checkCoachingQuota(studentId, excludeAppointmentId = null) {
    const [students] = await db.query('SELECT package FROM students WHERE id = ?', [studentId]);
    if (!students.length) return { status: 404, message: 'Student not found' };
    const limit = getEntitlements(students[0].package).coachingSessions;
    if (!limit) return { status: 403, message: 'Individual coaching requires Boost or Premium' };
    const suffix = excludeAppointmentId ? ' AND id!=?' : '';
    const params = excludeAppointmentId ? [studentId, excludeAppointmentId] : [studentId];
    const [counts] = await db.query(
        `SELECT COUNT(*) AS total FROM appointments WHERE category='coaching' AND student_id=? AND status!='cancelled'${suffix}`,
        params
    );
    if (Number(counts[0].total) >= limit) return { status: 409, message: `This package includes ${limit} coaching session(s)` };
    return null;
}

app.post('/api/appointments', requireAdmin, validateBody(S.appointment), async (req, res) => {
    const { id } = req.body;
    const isUpdate = id && /^\d+$/.test(String(id));

    try {
        if (isUpdate) {
            const [existingRows] = await db.query('SELECT * FROM appointments WHERE id = ?', [id]);
            const existing = existingRows[0];
            if (!existing) return res.status(404).json({ message: 'Appointment not found' });

            const studentName = req.body.studentName ?? existing.student_name;
            const title = req.body.title ?? existing.title;
            const date = req.body.date ?? existing.date;
            const time = req.body.time ?? existing.time;
            const status = req.body.status ?? existing.status;
            const type = req.body.type ?? existing.type;
            const studentId = 'studentId' in req.body ? req.body.studentId : existing.student_id;
            const category = 'category' in req.body ? req.body.category : existing.category;
            const notes = 'notes' in req.body ? req.body.notes : existing.notes;

            if (category === 'coaching' && studentId && (existing.category !== 'coaching' || Number(existing.student_id) !== Number(studentId))) {
                const denial = await checkCoachingQuota(studentId, Number(id));
                if (denial) return res.status(denial.status).json({ message: denial.message });
            }

            await db.query(
                'UPDATE appointments SET student_name=?, title=?, date=?, time=?, status=?, type=?, student_id=?, category=?, notes=? WHERE id=?',
                [studentName, title, date, time, status, type, studentId || null, category || null, notes, id]
            );
            if (existing.status !== status) {
                await logActivity(req.user.id, 'appointment_status_changed', 'appointment', title, { student: studentName, from: existing.status, to: status });
            }
            return res.json({ id: Number(id), message: 'Appointment updated' });
        }

        const { studentName, title, date, time, status = 'confirmed', type = 'live', studentId = null, category = null, notes = null } = req.body;
        if (category === 'coaching') {
            const denial = await checkCoachingQuota(studentId);
            if (denial) return res.status(denial.status).json({ message: denial.message });
        }
        const [result] = await db.query(
            'INSERT INTO appointments (student_name, title, date, time, status, type, student_id, category, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [studentName, title, date, time, status, type, studentId || null, category || null, notes]
        );
        await logActivity(req.user.id, 'appointment_created', 'appointment', title, { student: studentName, date, time });
        res.status(201).json({ id: result.insertId, message: 'Appointment created' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.get('/api/activity', requireAdmin, async (req, res) => {
    try {
        const [rows] = await db.query(
            'SELECT id, actor_name, action, entity_type, entity_label, meta, created_at FROM activity_log ORDER BY created_at DESC LIMIT 30'
        );
        res.json(rows.map((r) => ({ ...r, meta: parseJsonField(r.meta, null) })));
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- SECURITY MONITOR (admin "Sécurité" view of rate-limit blocks) ---------------- */
app.get('/api/admin/abuse', requireAdmin, async (req, res) => {
    try {
        const [offenders] = await db.query(
            `SELECT client_ip, COUNT(*) AS blocks, MAX(created_at) AS last_seen, GROUP_CONCAT(DISTINCT route) AS routes
             FROM rate_limit_events WHERE created_at > (NOW() - INTERVAL 7 DAY)
             GROUP BY client_ip ORDER BY blocks DESC LIMIT 50`
        );
        const [recent] = await db.query(
            'SELECT route, scope, client_ip, account, retry_after_seconds, created_at FROM rate_limit_events ORDER BY created_at DESC LIMIT 100'
        );
        res.json({ offenders, recent });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- STORIES ROUTES (public - shown on the homepage) ---------------- */
app.get('/api/stories', async (req, res) => {
    try {
        const [stories] = await db.query('SELECT * FROM success_stories ORDER BY created_at DESC');
        res.json(stories);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/stories', requireAdmin, validateBody(S.story), async (req, res) => {
    const { studentName, grade, storyText, avatar } = req.body;
    try {
        const [result] = await db.query(
            'INSERT INTO success_stories (student_name, grade, story_text, avatar_url) VALUES (?, ?, ?, ?)',
            [studentName, grade, storyText, avatar]
        );
        res.status(201).json({ id: result.insertId, ...req.body });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- CONTACT MESSAGES ROUTES ---------------- */
app.get('/api/messages', requireAdmin, async (req, res) => {
    try {
        const [messages] = await db.query('SELECT * FROM contact_messages ORDER BY created_at DESC');
        res.json(messages);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/messages', ...contactLimits('contact.message'), validateBody(S.message), async (req, res) => {
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim();
    const phone = String(req.body.phone || '').trim();
    const type = String(req.body.type || req.body.goal || 'General').trim();
    const message = String(req.body.message || '').trim();
    if (!name || !phone) {
        return res.status(400).json({ message: 'Name and phone are required' });
    }
    try {
        const [result] = await db.query(
            'INSERT INTO contact_messages (name, email, phone, type, message) VALUES (?, ?, ?, ?, ?)',
            [name, email, phone, type, message]
        );
        res.status(201).json({ id: result.insertId, ...req.body });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- COACHING REQUESTS ROUTES ---------------- */
app.get('/api/coaching-requests', requireAdmin, async (req, res) => {
    try {
        const [requests] = await db.query('SELECT * FROM coaching_requests ORDER BY created_at DESC');
        res.json(requests);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/coaching-requests', ...contactLimits('contact.coaching_request'), validateBody(S.coachingRequest), async (req, res) => {
    const name = String(req.body.name || '').trim();
    const phone = String(req.body.phone || '').trim();
    const grade = String(req.body.grade || '').trim();
    if (!name || !phone || !grade) {
        return res.status(400).json({ message: 'Name, phone and grade are required' });
    }
    try {
        const [result] = await db.query(
            'INSERT INTO coaching_requests (name, phone, grade) VALUES (?, ?, ?)',
            [name, phone, grade]
        );
        res.status(201).json({ id: result.insertId, ...req.body });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- ORIENTATION REQUESTS ROUTES ---------------- */
app.get('/api/orientation-requests', requireAdmin, async (req, res) => {
    try {
        const [requests] = await db.query('SELECT * FROM orientation_requests ORDER BY created_at DESC');
        res.json(requests);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/orientation-requests', ...contactLimits('contact.orientation_request'), validateBody(S.orientationRequest), async (req, res) => {
    const name = String(req.body.name || '').trim();
    const phone = String(req.body.phone || '').trim();
    const filiere = String(req.body.filiere || '').trim();
    const schoolType = String(req.body.schoolType || '').trim();
    const city = String(req.body.city || '').trim();
    const bacYear = String(req.body.bacYear || '').trim();
    const regionalGrade = String(req.body.regionalGrade || '').trim();
    const pack = String(req.body.pack || '').trim();
    if (!name || !phone || !filiere || !schoolType || !city || !bacYear || !pack) {
        return res.status(400).json({ message: 'Missing required registration fields' });
    }
    try {
        const [result] = await db.query(
            'INSERT INTO orientation_requests (name, phone, filiere, school_type, city, bac_year, regional_grade, pack) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [name, phone, filiere, schoolType, city, bacYear, regionalGrade, pack]
        );
        res.status(201).json({ id: result.insertId, ...req.body });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- SELF-GUIDED PLAN ROUTES (Mon Plan) ---------------- */
app.get('/api/plan', requireStudentOrAdmin, async (req, res) => {
    const studentId = resolveStudentId(req, res);
    if (studentId === null) return;
    try {
        await rolloverWeeklyPlan(studentId);
        const [rows] = await db.query('SELECT * FROM self_guided_plans WHERE student_id = ?', [studentId]);
        const plan = rows[0];
        if (!plan) return res.json(null);
        const [archives] = await db.query(
            'SELECT * FROM plan_week_archives WHERE student_id = ? AND week_start >= ? ORDER BY week_start DESC',
            [studentId, currentMonthStart()]
        );
        res.json({
            ...plan,
            actions: parseJsonField(plan.actions, []),
            habits: parseJsonField(plan.habits, []),
            archives: archives.map((archive) => ({ ...archive, actions: parseJsonField(archive.actions, []), habits: parseJsonField(archive.habits, []) })),
        });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/plan', requireStudent, validateBody(S.plan), async (req, res) => {
    const { objective, startDate, obstacles, actions, habits } = req.body;
    try {
        await db.query(
            `INSERT INTO self_guided_plans (student_id, objective, start_date, obstacles, actions, habits, week_start)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE objective=VALUES(objective), start_date=VALUES(start_date),
               obstacles=VALUES(obstacles), actions=VALUES(actions), habits=VALUES(habits), week_start=VALUES(week_start)`,
            [req.user.id, objective || '', startDate || '', obstacles || '', JSON.stringify(actions || []), JSON.stringify(habits || []), currentWeekStart()]
        );
        res.json({ message: 'Plan saved' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

// A coached student may report execution without being able to rewrite the
// coach-owned objective, action labels, habits or identified obstacles.
app.post('/api/plan/progress', requireStudent, validateBody(S.planProgress), async (req, res) => {
    const updates = Array.isArray(req.body.actions) ? req.body.actions : [];
    const studentNote = String(req.body.studentNote || '').trim().slice(0, 2000);
    try {
        const [rows] = await db.query('SELECT actions FROM self_guided_plans WHERE student_id = ?', [req.user.id]);
        if (!rows.length) return res.status(404).json({ message: 'Plan not found' });
        const doneById = new Map(updates.map((a) => [String(a.id), Boolean(a.done)]));
        const actions = parseJsonField(rows[0].actions, []).map((action) =>
            doneById.has(String(action.id)) ? { ...action, done: doneById.get(String(action.id)) } : action);
        await db.query('UPDATE self_guided_plans SET actions = ?, student_note = ? WHERE student_id = ?',
            [JSON.stringify(actions), studentNote, req.user.id]);
        res.json({ message: 'Plan progress saved', actions, studentNote });
    } catch (err) { console.error(err); res.status(500).json({ message: 'Server error' }); }
});

/* ---------------- GOALS ROUTES (Objectifs, in Mes outils) ---------------- */
app.get('/api/goals', requireStudentOrAdmin, async (req, res) => {
    const studentId = resolveStudentId(req, res);
    if (studentId === null) return;
    try {
        const [rows] = await db.query('SELECT * FROM goals WHERE student_id = ? ORDER BY created_at DESC', [studentId]);
        res.json(rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/goals', requireStudent, validateBody(S.goal), async (req, res) => {
    const { id, title, category, targetDate, progress, status, nextAction } = req.body;
    try {
        if (id) {
            const [result] = await db.query(
                'UPDATE goals SET title=?, category=?, target_date=?, progress=?, status=?, next_action=? WHERE id=? AND student_id=?',
                [title, category, targetDate || null, progress ?? 0, status, nextAction || null, id, req.user.id]
            );
            if (!result.affectedRows) return res.status(404).json({ message: 'Goal not found' });
            return res.json({ id: Number(id), message: 'Goal updated' });
        }
        const [result] = await db.query(
            'INSERT INTO goals (student_id, title, category, target_date, progress, status, next_action) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [req.user.id, title, category, targetDate || null, progress ?? 0, status || 'a_demarrer', nextAction || null]
        );
        res.status(201).json({ id: result.insertId, message: 'Goal created' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.delete('/api/goals/:id', requireStudent, async (req, res) => {
    try {
        const [result] = await db.query('DELETE FROM goals WHERE id = ? AND student_id = ?', [req.params.id, req.user.id]);
        if (!result.affectedRows) return res.status(404).json({ message: 'Goal not found' });
        res.json({ message: 'Goal deleted' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- REVISION SESSIONS ROUTES (Suivi des révisions) ---------------- */
app.get('/api/revisions', requireStudentOrAdmin, async (req, res) => {
    const studentId = resolveStudentId(req, res);
    if (studentId === null) return;
    try {
        const [rows] = await db.query('SELECT * FROM revision_sessions WHERE student_id = ? ORDER BY session_date DESC', [studentId]);
        res.json(rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/revisions', requireStudent, validateBody(S.revision), async (req, res) => {
    const { id, subject, chapter, durationMin, technique, understanding, startedAt, completed } = req.body;
    try {
        if (id) {
            const [result] = await db.query(
                `UPDATE revision_sessions SET subject=?, chapter=?, duration_min=?, technique=?, understanding=?,
                 started_at=?, completed=?, completed_at=CASE WHEN ? THEN COALESCE(completed_at, NOW()) ELSE NULL END
                 WHERE id=? AND student_id=?`,
                [subject, chapter || null, durationMin || 0, technique || null, understanding || 3,
                    startedAt ? new Date(startedAt) : null, !!completed, !!completed, id, req.user.id]
            );
            if (!result.affectedRows) return res.status(404).json({ message: 'Revision session not found' });
            return res.json({ id: Number(id), message: 'Revision session updated' });
        }
        const [result] = await db.query(
            'INSERT INTO revision_sessions (student_id, subject, chapter, duration_min, technique, understanding, started_at, completed) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [req.user.id, subject, chapter || null, durationMin || 0, technique || null, understanding || 3, null, false]
        );
        res.status(201).json({ id: result.insertId, message: 'Revision session created' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.delete('/api/revisions/:id', requireStudent, async (req, res) => {
    try {
        const [result] = await db.query('DELETE FROM revision_sessions WHERE id = ? AND student_id = ?', [req.params.id, req.user.id]);
        if (!result.affectedRows) return res.status(404).json({ message: 'Revision session not found' });
        res.json({ message: 'Revision session deleted' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- HABITS ROUTES (Habit tracker) ---------------- */
app.get('/api/habits', requireStudentOrAdmin, async (req, res) => {
    const studentId = resolveStudentId(req, res);
    if (studentId === null) return;
    try {
        const [rows] = await db.query('SELECT * FROM habits WHERE student_id = ? ORDER BY created_at ASC', [studentId]);
        res.json(rows.map((r) => ({ ...r, days: parseJsonField(r.days, [false, false, false, false, false, false, false]) })));
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/habits', requireStudent, validateBody(S.habit), async (req, res) => {
    const { id, name, days, weekStart } = req.body;
    try {
        if (id) {
            const [result] = await db.query('UPDATE habits SET name=?, days=?, week_start=? WHERE id=? AND student_id=?', [name, JSON.stringify(days), weekStart || null, id, req.user.id]);
            if (!result.affectedRows) return res.status(404).json({ message: 'Habit not found' });
            return res.json({ id: Number(id), message: 'Habit updated' });
        }
        const [result] = await db.query(
            'INSERT INTO habits (student_id, name, days, week_start) VALUES (?, ?, ?, ?)',
            [req.user.id, name, JSON.stringify(days || [false, false, false, false, false, false, false]), weekStart || null]
        );
        res.status(201).json({ id: result.insertId, message: 'Habit created' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.delete('/api/habits/:id', requireStudent, async (req, res) => {
    try {
        const [result] = await db.query('DELETE FROM habits WHERE id = ? AND student_id = ?', [req.params.id, req.user.id]);
        if (!result.affectedRows) return res.status(404).json({ message: 'Habit not found' });
        res.json({ message: 'Habit deleted' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- CHECK-INS ROUTES ---------------- */
app.get('/api/checkins', requireStudentOrAdmin, async (req, res) => {
    const studentId = resolveStudentId(req, res);
    if (studentId === null) return;
    try {
        const [rows] = await db.query('SELECT * FROM checkins WHERE student_id = ? ORDER BY created_at DESC', [studentId]);
        res.json(rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/checkins', requireStudent, validateBody(S.checkin), async (req, res) => {
    const { adherence, daysRespected, obstacle, concentration, success, needsAdjustment } = req.body;
    try {
        const policy = getEntitlements(req.user.package);
        if (!policy.checkInCount && !policy.checkInFrequencyDays) {
            return res.status(403).json({ message: 'Check-ins are only available with Boost or Premium' });
        }
        if (!Number.isInteger(Number(adherence)) || Number(adherence) < 1 || Number(adherence) > 10 ||
            !Number.isInteger(Number(daysRespected)) || Number(daysRespected) < 0 || Number(daysRespected) > 7 ||
            !Number.isInteger(Number(concentration)) || Number(concentration) < 1 || Number(concentration) > 5) {
            return res.status(400).json({ message: 'Invalid check-in values' });
        }
        const [previous] = await db.query('SELECT created_at FROM checkins WHERE student_id = ? ORDER BY created_at DESC', [req.user.id]);
        if (policy.checkInCount !== null && previous.length >= policy.checkInCount) {
            return res.status(409).json({ message: `This package includes ${policy.checkInCount} check-in(s)` });
        }
        if (policy.checkInFrequencyDays && previous.length > 0) {
            const elapsedDays = (Date.now() - new Date(previous[0].created_at).getTime()) / 86400000;
            if (elapsedDays < policy.checkInFrequencyDays) {
                return res.status(409).json({ message: `The next check-in is available after ${policy.checkInFrequencyDays} days` });
            }
        }
        const [result] = await db.query(
            'INSERT INTO checkins (student_id, adherence, days_respected, obstacle, concentration, success, needs_adjustment) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [req.user.id, adherence, daysRespected, obstacle || null, concentration, success || null, !!needsAdjustment]
        );
        await logActivity(req.user.id, 'checkin_submitted', 'checkin', `Check-in`, { adherence, daysRespected });
        res.status(201).json({ id: result.insertId, message: 'Check-in created' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- TIMETABLE ROUTES (Mon planning) ---------------- */
app.get('/api/timetable', requireStudentOrAdmin, async (req, res) => {
    const studentId = resolveStudentId(req, res);
    if (studentId === null) return;
    try {
        const [rows] = await db.query('SELECT * FROM timetable_tasks WHERE student_id = ? AND (week_start = ? OR week_start IS NULL) ORDER BY created_at ASC', [studentId, currentWeekStart()]);
        res.json(rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/timetable', requireStudent, validateBody(S.timetable), async (req, res) => {
    const { id, subject, topic, technique, day, startTime, endTime, completed } = req.body;
    try {
        if (id) {
            const [result] = await db.query(
                `UPDATE timetable_tasks SET subject=?, topic=?, technique=?, day=?, start_time=?, end_time=?,
                 completed=?, completed_at=CASE WHEN ? THEN COALESCE(completed_at, NOW()) ELSE NULL END
                 WHERE id=? AND student_id=? AND (week_start=? OR week_start IS NULL)`,
                [subject, topic || null, technique || null, day, startTime, endTime, !!completed, !!completed, id, req.user.id, currentWeekStart()]
            );
            if (!result.affectedRows) return res.status(404).json({ message: 'Timetable task not found' });
            return res.json({ id: Number(id), message: 'Timetable task updated' });
        }
        const [result] = await db.query(
            'INSERT INTO timetable_tasks (student_id, subject, topic, technique, day, start_time, end_time, completed, week_start) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [req.user.id, subject, topic || null, technique || null, day, startTime, endTime, false, currentWeekStart()]
        );
        res.status(201).json({ id: result.insertId, message: 'Timetable task created' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.delete('/api/timetable/:id', requireStudent, async (req, res) => {
    try {
        const [result] = await db.query('DELETE FROM timetable_tasks WHERE id = ? AND student_id = ? AND (week_start = ? OR week_start IS NULL)', [req.params.id, req.user.id, currentWeekStart()]);
        if (!result.affectedRows) return res.status(404).json({ message: 'Timetable task not found' });
        res.json({ message: 'Timetable task deleted' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- RESOURCES ROUTES (GET: any authenticated user, write: admin only) ---------------- */
app.get('/api/resources', authenticate, async (req, res) => {
    if (!canUseLearningContent(req.user)) return res.json([]);
    try {
        const [resources] = await db.query('SELECT * FROM resources ORDER BY created_at DESC');
        res.json(resources);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/resources', requireAdmin, validateBody(S.resource), async (req, res) => {
    const { title, type, url, subject, fileSize, iconName } = req.body;
    try {
        const [result] = await db.query(
            'INSERT INTO resources (title, type, url, subject, file_size, icon_name) VALUES (?, ?, ?, ?, ?, ?)',
            [title, type || 'summary', url, subject, fileSize || null, iconName || null]
        );
        res.status(201).json({ id: result.insertId, message: 'Resource created' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.delete('/api/resources/:id', requireAdmin, async (req, res) => {
    try {
        await db.query('DELETE FROM resources WHERE id = ?', [req.params.id]);
        res.json({ message: 'Resource deleted' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- COURSE MODULES ROUTES ("Mes contenus") ---------------- */
app.get('/api/course-modules', requireStudentOrAdmin, async (req, res) => {
    try {
        const studentId = req.user.role === 'student' ? req.user.id : (Number(req.query.studentId) || 0);
        const [rows] = await db.query(
            `SELECT m.*, COALESCE(p.watched_seconds,0) watched_seconds,
             COALESCE(p.duration_seconds,0) duration_seconds, COALESCE(p.progress_percent,0) progress_percent,
             COALESCE(p.completed,0) completed FROM course_modules m
             LEFT JOIN course_module_progress p ON p.module_id=m.id AND p.student_id=? ORDER BY m.position ASC`,
            [studentId]);
        // Titles are visible to everyone; the video itself needs a paid package.
        res.json(canUseLearningContent(req.user) ? rows : rows.map((m) => ({ ...m, video_url: null, video_source: null })));
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/course-modules/:id/progress', requireStudent, validateBody(S.courseProgress), async (req, res) => {
    if (!canUseLearningContent(req.user)) return res.status(403).json({ message: 'Contenus réservés aux formules Mouwakaba' });
    const [modules] = await db.query('SELECT id FROM course_modules WHERE id = ?', [req.params.id]);
    if (!modules.length) return res.status(404).json({ message: 'Module not found' });
    const watched = Math.max(0, Math.floor(Number(req.body.watchedSeconds) || 0));
    const duration = Math.max(0, Math.floor(Number(req.body.durationSeconds) || 0));
    const percent = duration > 0 ? Math.min(100, watched / duration * 100) : 0;
    try {
        await db.query(`INSERT INTO course_module_progress
            (student_id,module_id,watched_seconds,duration_seconds,progress_percent,completed) VALUES (?,?,?,?,?,?)
            ON DUPLICATE KEY UPDATE watched_seconds=GREATEST(watched_seconds,VALUES(watched_seconds)),
            duration_seconds=GREATEST(duration_seconds,VALUES(duration_seconds)),
            progress_percent=GREATEST(progress_percent,VALUES(progress_percent)),
            completed=GREATEST(completed,VALUES(completed))`,
            [req.user.id, req.params.id, watched, duration, percent, percent >= 90]);
        res.json({ progressPercent: percent, completed: percent >= 90 });
    } catch (err) { console.error(err); res.status(500).json({ message: 'Server error' }); }
});

app.post('/api/course-modules/:id', requireAdmin, validateBody(S.courseModuleVideo), async (req, res) => {
    let { videoUrl, videoSource } = req.body;
    if (!['link', 'upload'].includes(videoSource)) videoSource = null;
    if (videoUrl === '') { videoUrl = null; videoSource = null; }
    try {
        await db.query('UPDATE course_modules SET video_url = ?, video_source = ? WHERE id = ?', [videoUrl || null, videoSource, req.params.id]);
        res.json({ id: Number(req.params.id), message: 'Module updated' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

// Admin creates a new module (title + description); slug is derived from the
// insert id so it stays unique without the admin having to pick one.
app.post('/api/course-modules', requireAdmin, validateBody(S.courseModule), async (req, res) => {
    const title = (req.body.title || '').trim();
    const description = req.body.description || null;
    if (!title) return res.status(400).json({ message: 'Title required' });
    try {
        const [maxRows] = await db.query('SELECT COALESCE(MAX(position), 0) AS maxPos FROM course_modules');
        const position = (maxRows[0]?.maxPos || 0) + 1;
        const tempSlug = `custom-${Date.now()}`;
        const [result] = await db.query(
            'INSERT INTO course_modules (slug, title, description, position) VALUES (?, ?, ?, ?)',
            [tempSlug, title, description, position]
        );
        const slug = `custom-${result.insertId}`;
        await db.query('UPDATE course_modules SET slug = ? WHERE id = ?', [slug, result.insertId]);
        res.status(201).json({
            id: result.insertId, slug, title, description, position,
            video_url: null, video_source: null, message: 'Module created',
        });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/course-modules/:id/details', requireAdmin, validateBody(S.courseModule), async (req, res) => {
    const title = (req.body.title || '').trim();
    const description = req.body.description || null;
    if (!title) return res.status(400).json({ message: 'Title required' });
    try {
        await db.query('UPDATE course_modules SET title = ?, description = ? WHERE id = ?', [title, description, req.params.id]);
        res.json({ id: Number(req.params.id), message: 'Module updated' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.delete('/api/course-modules/:id', requireAdmin, async (req, res) => {
    try {
        await db.query('DELETE FROM course_modules WHERE id = ?', [req.params.id]);
        res.json({ message: 'Module deleted' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- COACHING SESSIONS (appointments filtered to category='coaching') ---------------- */
// Student sees only their own; admin sees all (or one student via ?studentId=).
app.get('/api/coaching-sessions', requireStudentOrAdmin, async (req, res) => {
    try {
        let rows;
        if (req.user.role === 'student') {
            [rows] = await db.query(
                "SELECT a.* FROM appointments a WHERE a.category = 'coaching' AND a.student_id = ? ORDER BY a.date DESC",
                [req.user.id]
            );
        } else if (req.query.studentId) {
            [rows] = await db.query(
                "SELECT a.*, s.name AS student_full_name FROM appointments a LEFT JOIN students s ON a.student_id = s.id WHERE a.category = 'coaching' AND a.student_id = ? ORDER BY a.date DESC",
                [Number(req.query.studentId)]
            );
        } else {
            [rows] = await db.query(
                "SELECT a.*, s.name AS student_full_name FROM appointments a LEFT JOIN students s ON a.student_id = s.id WHERE a.category = 'coaching' ORDER BY a.date DESC"
            );
        }
        res.json(rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- FEEDBACK (coach/admin messages to a student) ---------------- */
app.get('/api/feedback', requireStudentOrAdmin, async (req, res) => {
    const studentId = resolveStudentId(req, res);
    if (studentId === null) return;
    try {
        const [rows] = await db.query('SELECT * FROM feedback WHERE student_id = ? ORDER BY created_at DESC', [studentId]);
        res.json(rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/feedback', requireAdmin, validateBody(S.feedback), async (req, res) => {
    const { studentId, appointmentId, checkinId } = req.body;
    const message = (req.body.message || '').trim();
    if (!studentId || message === '') {
        return res.status(400).json({ message: 'studentId and message are required' });
    }
    try {
        const [students] = await db.query('SELECT name FROM students WHERE id = ?', [studentId]);
        const studentName = students[0]?.name;
        if (!studentName) return res.status(404).json({ message: 'Student not found' });

        if (checkinId) {
            const [checkins] = await db.query('SELECT id FROM checkins WHERE id = ? AND student_id = ?', [checkinId, studentId]);
            if (!checkins.length) return res.status(400).json({ message: 'Check-in does not belong to this student' });
        }

        if (appointmentId) {
            const [appointments] = await db.query('SELECT id FROM appointments WHERE id = ? AND student_id = ?', [appointmentId, studentId]);
            if (!appointments.length) return res.status(400).json({ message: 'Appointment does not belong to this student' });
        }

        const [users] = await db.query('SELECT username FROM users WHERE id = ?', [req.user.id]);
        const authorName = users[0]?.username || 'Admin';

        const connection = await db.getConnection();
        let result;
        try {
            await connection.beginTransaction();
            [result] = await connection.query(
                'INSERT INTO feedback (student_id, appointment_id, checkin_id, message, author_name) VALUES (?, ?, ?, ?, ?)',
                [studentId, appointmentId || null, checkinId || null, message, authorName]
            );
            await connection.query(
                'INSERT INTO notifications (student_id, title, message) VALUES (?, ?, ?)',
                [studentId, 'Nouveau feedback de votre coach', message.slice(0, 500)]
            );
            await connection.commit();
        } catch (transactionError) {
            await connection.rollback();
            throw transactionError;
        } finally {
            connection.release();
        }
        await logActivity(req.user.id, 'feedback_sent', 'feedback', studentName, { checkinId: checkinId || null, message: message.slice(0, 120) });
        res.status(201).json({ id: result.insertId, message: 'Feedback sent' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.get('/api/admin/feedback', requireAdmin, async (req, res) => {
    try {
        const [rows] = await db.query(
            'SELECT f.*, s.name, s.username FROM feedback f JOIN students s ON f.student_id = s.id ORDER BY f.created_at DESC LIMIT 200'
        );
        res.json(rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- ADMIN CROSS-STUDENT OVERVIEWS (Plans, Check-ins, Progression) ---------------- */
app.get('/api/admin/plans', requireAdmin, async (req, res) => {
    try {
        const [rows] = await db.query(
            `SELECT s.id AS student_id, s.name, s.username, p.objective, p.start_date, p.obstacles, p.student_note, p.actions, p.habits, p.updated_at
             FROM students s LEFT JOIN self_guided_plans p ON p.student_id = s.id
             WHERE s.status = 'active' ORDER BY s.name ASC`
        );
        res.json(rows.map((r) => ({ ...r, actions: parseJsonField(r.actions, []), habits: parseJsonField(r.habits, []) })));
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/admin/plans/:studentId', requireAdmin, validateBody(S.adminPlan), async (req, res) => {
    const studentId = Number(req.params.studentId);
    const { objective, startDate, obstacles, actions, habits } = req.body;
    if (!studentId || !String(objective || '').trim() || !Array.isArray(actions) || actions.length === 0) {
        return res.status(400).json({ message: 'Objective and at least one action are required' });
    }
    try {
        const [students] = await db.query('SELECT name, package FROM students WHERE id = ?', [studentId]);
        if (!students.length) return res.status(404).json({ message: 'Student not found' });
        if (!getEntitlements(students[0].package).personalPlanDays) return res.status(403).json({ message: 'A Boost or Premium package is required' });
        await db.query(
            `INSERT INTO self_guided_plans (student_id, objective, start_date, obstacles, actions, habits, week_start)
             VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE objective=VALUES(objective), start_date=VALUES(start_date), obstacles=VALUES(obstacles), actions=VALUES(actions), habits=VALUES(habits), week_start=VALUES(week_start)`,
            [studentId, String(objective).trim(), startDate || null, obstacles || null, JSON.stringify(actions), JSON.stringify(habits || []), currentWeekStart()]
        );
        await logActivity(req.user.id, 'plan_saved', 'plan', students[0].name, { studentId });
        res.json({ message: 'Plan saved' });
    } catch (err) {
        console.error(err); res.status(500).json({ message: 'Server error' });
    }
});

app.get('/api/admin/checkins', requireAdmin, async (req, res) => {
    try {
        const [rows] = await db.query(
            'SELECT c.*, s.name, s.username FROM checkins c JOIN students s ON c.student_id = s.id ORDER BY c.created_at DESC LIMIT 200'
        );
        res.json(rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.get('/api/admin/progress-overview', requireAdmin, async (req, res) => {
    try {
        const [students] = await db.query("SELECT id, name, username, package FROM students WHERE status = 'active'");

        const plans = {};
        const [planRows] = await db.query('SELECT student_id, actions FROM self_guided_plans');
        for (const row of planRows) {
            const actions = parseJsonField(row.actions, []);
            plans[row.student_id] = { total: actions.length, done: actions.filter((a) => !!a?.done).length };
        }

        const goals = {};
        const [goalRows] = await db.query(
            "SELECT student_id, COUNT(*) AS total, SUM(status = 'atteint') AS atteints FROM goals GROUP BY student_id"
        );
        for (const row of goalRows) {
            goals[row.student_id] = { total: Number(row.total), atteints: Number(row.atteints) };
        }

        const revisions = {};
        const [revisionRows] = await db.query(
            'SELECT student_id, COUNT(*) AS recent, COALESCE(SUM(duration_min), 0) AS focused_minutes FROM revision_sessions WHERE completed = TRUE AND COALESCE(completed_at, session_date) > (NOW() - INTERVAL 7 DAY) GROUP BY student_id'
        );
        for (const row of revisionRows) {
            revisions[row.student_id] = { count: Number(row.recent), minutes: Number(row.focused_minutes) };
        }

        const planning = {};
        const [planningRows] = await db.query(
            'SELECT student_id, COUNT(*) AS recent FROM timetable_tasks WHERE completed = TRUE AND completed_at > (NOW() - INTERVAL 7 DAY) GROUP BY student_id'
        );
        for (const row of planningRows) planning[row.student_id] = Number(row.recent);

        const activeDays = {};
        const [activeDayRows] = await db.query(
            `SELECT student_id, COUNT(DISTINCT activity_date) AS active_days FROM (
                SELECT student_id, DATE(COALESCE(completed_at, session_date)) AS activity_date
                FROM revision_sessions WHERE completed = TRUE AND COALESCE(completed_at, session_date) > (NOW() - INTERVAL 7 DAY)
                UNION ALL
                SELECT student_id, DATE(completed_at) AS activity_date
                FROM timetable_tasks WHERE completed = TRUE AND completed_at > (NOW() - INTERVAL 7 DAY)
            ) activity GROUP BY student_id`
        );
        for (const row of activeDayRows) activeDays[row.student_id] = Number(row.active_days);

        const habits = {};
        const [habitRows] = await db.query('SELECT student_id, days FROM habits');
        for (const row of habitRows) {
            const daysDone = parseJsonField(row.days, []).filter(Boolean).length;
            if (!habits[row.student_id]) habits[row.student_id] = { count: 0, daysDone: 0 };
            habits[row.student_id].count++;
            habits[row.student_id].daysDone += daysDone;
        }

        const overview = students.map((s) => {
            const plan = plans[s.id] || { total: 0, done: 0 };
            const goal = goals[s.id] || { total: 0, atteints: 0 };
            const habit = habits[s.id] || { count: 0, daysDone: 0 };
            const revision = revisions[s.id] || { count: 0, minutes: 0 };
            return {
                studentId: s.id,
                name: s.name,
                username: s.username,
                package: s.package,
                planActionsTotal: plan.total,
                planActionsDone: plan.done,
                goalsTotal: goal.total,
                goalsAtteints: goal.atteints,
                revisionsLast7d: revision.count,
                focusedMinutesLast7d: revision.minutes,
                planningCompletedLast7d: planning[s.id] || 0,
                activeDaysLast7d: activeDays[s.id] || 0,
                habitCount: habit.count,
                habitConsistencyPct: habit.count > 0 ? Math.round((habit.daysDone / (habit.count * 7)) * 100) : null,
            };
        });

        res.json(overview);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

/* ---------------- COLLECTIVE SESSIONS (Sessions collectives) ---------------- */
app.get('/api/collective-sessions', authenticate, async (req, res) => {
    try {
        let rows;
        if (req.user.role === 'student') {
            [rows] = await db.query(
                `SELECT cs.*,
                    (SELECT COUNT(*) FROM collective_session_registrations r WHERE r.session_id = cs.id) AS registered_count,
                    EXISTS(SELECT 1 FROM collective_session_registrations r WHERE r.session_id = cs.id AND r.student_id = ?) AS my_registration
                 FROM collective_sessions cs WHERE cs.status != 'cancelled' ORDER BY cs.date ASC`,
                [req.user.id]
            );
        } else {
            [rows] = await db.query(
                `SELECT cs.*,
                    (SELECT COUNT(*) FROM collective_session_registrations r WHERE r.session_id = cs.id) AS registered_count
                 FROM collective_sessions cs ORDER BY cs.date ASC`
            );
        }
        res.json(rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/collective-sessions', requireAdmin, validateBody(S.collectiveSession), async (req, res) => {
    const { id, title, description, date, time, capacity, meetingLink, status } = req.body;
    try {
        if (id) {
            await db.query(
                'UPDATE collective_sessions SET title=?, description=?, date=?, time=?, capacity=?, meeting_link=?, status=? WHERE id=?',
                [title, description || null, date, time, capacity || null, meetingLink || null, status || 'scheduled', id]
            );
            res.json({ id: Number(id), message: 'Session updated' });
        } else {
            const [result] = await db.query(
                'INSERT INTO collective_sessions (title, description, date, time, capacity, meeting_link, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
                [title, description || null, date, time, capacity || null, meetingLink || null, status || 'scheduled']
            );
            await logActivity(req.user.id, 'collective_session_created', 'collective_session', title, { date, time });
            res.status(201).json({ id: result.insertId, message: 'Session created' });
        }
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.delete('/api/collective-sessions/:id', requireAdmin, async (req, res) => {
    try {
        await db.query('DELETE FROM collective_sessions WHERE id = ?', [req.params.id]);
        res.json({ message: 'Session deleted' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.get('/api/collective-sessions/:id/registrations', requireAdmin, async (req, res) => {
    try {
        const [rows] = await db.query(
            'SELECT r.*, s.name, s.username FROM collective_session_registrations r JOIN students s ON r.student_id = s.id WHERE r.session_id = ? ORDER BY r.registered_at ASC',
            [req.params.id]
        );
        res.json(rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/collective-sessions/:id/register', requireStudent, validateBody(S.emptyBody), async (req, res) => {
    const sessionId = Number(req.params.id);
    try {
        if (!hasEntitlement(req.user.package, 'collectiveSupport')) {
            return res.status(403).json({ message: 'An active Mouwakaba package is required' });
        }
        const [sessions] = await db.query(
            `SELECT capacity, (SELECT COUNT(*) FROM collective_session_registrations WHERE session_id = ?) AS registered
             FROM collective_sessions WHERE id = ?`,
            [sessionId, sessionId]
        );
        const session = sessions[0];
        if (!session) return res.status(404).json({ message: 'Session not found' });
        if (session.capacity !== null && Number(session.registered) >= Number(session.capacity)) {
            return res.status(400).json({ message: 'Session complète' });
        }

        await db.query('INSERT INTO collective_session_registrations (session_id, student_id) VALUES (?, ?)', [sessionId, req.user.id]);
        res.status(201).json({ message: 'Registered' });
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') {
            return res.json({ message: 'Already registered' });
        }
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.delete('/api/collective-sessions/:id/register', requireStudent, async (req, res) => {
    try {
        await db.query('DELETE FROM collective_session_registrations WHERE session_id = ? AND student_id = ?', [req.params.id, req.user.id]);
        res.json({ message: 'Unregistered' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/collective-sessions/:id/attendance', requireAdmin, validateBody(S.attendance), async (req, res) => {
    const { studentId } = req.body;
    const attended = 'attended' in req.body ? !!req.body.attended : null;
    if (!studentId) return res.status(400).json({ message: 'studentId required' });
    try {
        await db.query(
            'UPDATE collective_session_registrations SET attended = ? WHERE session_id = ? AND student_id = ?',
            [attended, req.params.id, studentId]
        );
        res.json({ message: 'Attendance updated' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

require('./directory')(app, requireAdmin);
app.listen(PORT, process.env.BIND_ADDRESS || undefined, () => {
    console.log(`Server running on port ${PORT}`);
    ensureRateLimitTable().catch((err) => console.error('Could not prepare rate_limit_events:', err.message));
});
