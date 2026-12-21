<?php
require_once __DIR__ . '/config.php';
require_once 'cors.php';
require_once 'db.php';
require_once 'jwt.php';
require_once 'validation.php';
$SCHEMAS = require __DIR__ . '/schemas.php';

$secret_key = require_env('JWT_SECRET');

// Parse URL
$request_uri = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$method = $_SERVER['REQUEST_METHOD'];

// Helper for JSON Input
$input = json_decode(file_get_contents('php://input'), true) ?? [];

// ?studentId= must be a whole number, like the path ids.
if (isset($_GET['studentId']) && !ctype_digit((string)$_GET['studentId'])) {
    http_response_code(400);
    echo json_encode(['code' => 'VALIDATION_FAILED', 'message' => 'Identifiant invalide.']);
    exit;
}

/* ---------------- AUTH HELPERS ---------------- */

function getBearerToken(): ?string {
    $authHeader = null;
    if (function_exists('getallheaders')) {
        $headers = getallheaders();
        $authHeader = $headers['Authorization'] ?? $headers['authorization'] ?? null;
    }
    if (!$authHeader && isset($_SERVER['HTTP_AUTHORIZATION'])) {
        $authHeader = $_SERVER['HTTP_AUTHORIZATION'];
    }
    if (!$authHeader && isset($_SERVER['REDIRECT_HTTP_AUTHORIZATION'])) {
        $authHeader = $_SERVER['REDIRECT_HTTP_AUTHORIZATION'];
    }
    if ($authHeader && stripos($authHeader, 'Bearer ') === 0) {
        return substr($authHeader, 7);
    }
    return null;
}

// Tokens last a day, so the account behind one is re-checked on every request: a suspended,
// archived or deleted student (or a demoted admin) loses access immediately, not at expiry.
// Returns the claims with the role the database currently holds, or null.
// Fingerprint of a stored password hash, bound into each token as 'pwv'. An admin password reset
// changes the hash, so every session issued before the reset stops working on its next request.
// Keyed with the JWT secret so the token reveals nothing about the stored hash.
function passwordFingerprint(string $passwordHash, string $secret_key): string {
    return substr(hash_hmac('sha256', $passwordHash, $secret_key), 0, 32);
}

function refreshAccount(array $claims, string $secret_key): ?array {
    global $pdo;
    if (($claims['role'] ?? '') === 'student') {
        $stmt = $pdo->prepare("SELECT password_hash, package FROM students WHERE id = ? AND status = 'active'");
        $stmt->execute([$claims['id']]);
        $row = $stmt->fetch();
        if (!$row || !hash_equals(passwordFingerprint((string)$row['password_hash'], $secret_key), (string)($claims['pwv'] ?? ''))) return null;
        $claims['package'] = $row['package'];
        return $claims;
    }
    $stmt = $pdo->prepare("SELECT role, password_hash FROM users WHERE id = ?");
    $stmt->execute([$claims['id']]);
    $row = $stmt->fetch();
    if (!$row || !hash_equals(passwordFingerprint((string)$row['password_hash'], $secret_key), (string)($claims['pwv'] ?? ''))) return null;
    $claims['role'] = $row['role'];
    return $claims;
}

// Packages that unlock course videos, library resources and practical tools. Mirrors
// src/utils/entitlements.ts, where only these three packs set learningContent/practicalTools.
const LEARNING_PACKAGES = ['essentiel', 'boost', 'premium'];
function canUseLearningContent(array $user): bool {
    return ($user['role'] ?? '') === 'admin' || in_array($user['package'] ?? null, LEARNING_PACKAGES, true);
}

function currentUser(string $secret_key): ?array {
    $token = getBearerToken();
    if (!$token) return null;
    $claims = JWT::decode($token, $secret_key);
    return $claims ? refreshAccount($claims, $secret_key) : null;
}

function requireAuth(string $secret_key): array {
    $user = currentUser($secret_key);
    if (!$user) {
        http_response_code(401);
        echo json_encode(['message' => 'Unauthorized']);
        exit;
    }
    return $user;
}

function requireAdmin(string $secret_key): array {
    $user = requireAuth($secret_key);
    if (($user['role'] ?? '') !== 'admin') {
        http_response_code(403);
        echo json_encode(['message' => 'Forbidden']);
        exit;
    }
    return $user;
}

// Student module routes (plan, goals, revisions, habits, error log, checkins,
// timetable) are readable by the owning student OR an admin (?studentId=),
// but writable only by the owning student — admin access there is read-only,
// matching the "aperçu lecture seule" the StudentDetail tabs promise.
function requireStudentOrAdmin(string $secret_key): array {
    $user = requireAuth($secret_key);
    $role = $user['role'] ?? '';
    if ($role !== 'student' && $role !== 'admin') {
        http_response_code(403);
        echo json_encode(['message' => 'Forbidden']);
        exit;
    }
    return $user;
}

function requireStudent(string $secret_key): array {
    $user = requireAuth($secret_key);
    if (($user['role'] ?? '') !== 'student') {
        http_response_code(403);
        echo json_encode(['message' => 'Forbidden']);
        exit;
    }
    return $user;
}

function currentWeekStart(): string {
    $today = new DateTimeImmutable('today');
    return $today->modify('-' . ((int)$today->format('N') - 1) . ' days')->format('Y-m-d');
}

function currentMonthStart(): string {
    return (new DateTimeImmutable('first day of this month'))->format('Y-m-d');
}

function rolloverWeeklyPlan(PDO $pdo, int $studentId): void {
    $weekStart = currentWeekStart();
    $pdo->beginTransaction();
    try {
        $stmt = $pdo->prepare("SELECT p.*, s.package FROM self_guided_plans p JOIN students s ON s.id=p.student_id WHERE p.student_id=? FOR UPDATE");
        $stmt->execute([$studentId]);
        $plan = $stmt->fetch();
        if ($plan && empty($plan['week_start'])) {
            $stmt = $pdo->prepare("UPDATE self_guided_plans SET week_start=? WHERE student_id=?");
            $stmt->execute([$weekStart, $studentId]);
        } elseif ($plan && ($plan['package'] ?? '') === 'essentiel' && substr((string)$plan['week_start'], 0, 10) < $weekStart) {
            $actions = json_decode($plan['actions'] ?? '[]', true) ?: [];
            $habits = json_decode($plan['habits'] ?? '[]', true) ?: [];
            $hasContent = trim((string)($plan['objective'] ?? '')) !== '' || trim((string)($plan['obstacles'] ?? '')) !== '' ||
                trim((string)($plan['student_note'] ?? '')) !== '' || count($actions) > 0 || count($habits) > 0;
            if ($hasContent) {
                $stmt = $pdo->prepare("INSERT IGNORE INTO plan_week_archives (student_id, week_start, objective, start_date, obstacles, student_note, actions, habits) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
                $stmt->execute([$studentId, substr((string)$plan['week_start'], 0, 10), $plan['objective'] ?? '', $plan['start_date'] ?? '', $plan['obstacles'] ?? '', $plan['student_note'] ?? '', json_encode($actions), json_encode($habits)]);
            }
            $stmt = $pdo->prepare("UPDATE self_guided_plans SET objective='', start_date='', obstacles='', student_note='', actions='[]', habits='[]', week_start=? WHERE student_id=?");
            $stmt->execute([$weekStart, $studentId]);
        }
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}

// Resolves which student's data a GET should return: the caller's own id for
// a student, or the ?studentId= query param for an admin. Exits with a 400
// itself when an admin omits studentId.
function resolveStudentId(array $user): int {
    if (($user['role'] ?? '') === 'student') return (int)$user['id'];
    $studentId = isset($_GET['studentId']) ? (int)$_GET['studentId'] : 0;
    if (!$studentId) {
        http_response_code(400);
        echo json_encode(['message' => 'studentId query param required']);
        exit;
    }
    return $studentId;
}

function enforceCoachingQuota(PDO $pdo, int $studentId, ?int $excludeId = null): void {
    $stmt = $pdo->prepare("SELECT package FROM students WHERE id = ? AND package IN ('boost', 'premium')");
    $stmt->execute([$studentId]);
    $package = $stmt->fetch()['package'] ?? null;
    if (!$package) { http_response_code(403); echo json_encode(['message' => 'Individual coaching requires Boost or Premium']); exit; }
    $limit = $package === 'premium' ? 3 : 1;
    $sql = "SELECT COUNT(*) FROM appointments WHERE category='coaching' AND student_id=? AND status!='cancelled'" . ($excludeId ? " AND id!=?" : "");
    $stmt = $pdo->prepare($sql);
    $stmt->execute($excludeId ? [$studentId, $excludeId] : [$studentId]);
    if ((int)$stmt->fetchColumn() >= $limit) { http_response_code(409); echo json_encode(['message' => "This package includes $limit coaching session(s)"]); exit; }
}

/* ---------------- ACTIVITY LOG ---------------- */
// Best-effort: a logging failure (e.g. migration not run yet) must never break
// the underlying student/appointment action, so failures are swallowed.
function logActivity(PDO $pdo, array $actor, string $action, string $entityType, string $entityLabel, ?array $meta = null): void {
    try {
        $stmt = $pdo->prepare("SELECT username FROM users WHERE id = ?");
        $stmt->execute([$actor['id'] ?? 0]);
        $actorName = $stmt->fetch()['username'] ?? 'Admin';
        $stmt = $pdo->prepare("INSERT INTO activity_log (actor_name, action, entity_type, entity_label, meta) VALUES (?, ?, ?, ?, ?)");
        $stmt->execute([$actorName, $action, $entityType, $entityLabel, $meta ? json_encode($meta) : null]);
    } catch (PDOException $e) {
        error_log('Activity log insert failed: ' . $e->getMessage());
    }
}

/* ---------------- RATE LIMITING (login, signup, public forms) ---------------- */
// Each route is limited per client IP and per account (email, username or phone). Counted requests
// are stored in login_attempts, one row per bucket. Going over a limit returns 429 RATE_LIMITED with
// Retry-After and is logged to rate_limit_events, so repeated abuse shows on the admin Sécurité view.
const RATE_REPEAT_THRESHOLD = 5;

function ensureRateLimitEvents(PDO $pdo): void {
    static $ready = false;
    if ($ready) return;
    $ready = true;
    try {
        $pdo->exec("CREATE TABLE IF NOT EXISTS rate_limit_events (
            id INT AUTO_INCREMENT PRIMARY KEY,
            route VARCHAR(100) NOT NULL,
            scope ENUM('ip', 'account') NOT NULL,
            client_ip VARCHAR(64) NOT NULL,
            account VARCHAR(255) DEFAULT NULL,
            retry_after_seconds INT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_ip_created (client_ip, created_at),
            INDEX idx_created (created_at)
        )");
        $pdo->exec("DELETE FROM rate_limit_events WHERE created_at < (NOW() - INTERVAL 90 DAY)");
    } catch (PDOException $e) {
        error_log('Could not prepare rate_limit_events: ' . $e->getMessage());
    }
}

// Shows enough of an account identifier to recognise it in logs, without writing it in full.
function maskAccountValue(string $value): ?string {
    $text = trim($value);
    if ($text === '') return null;
    if (strpos($text, '@') !== false) {
        [$user, $domain] = explode('@', $text, 2);
        return substr($user, 0, 1) . '***@' . $domain;
    }
    return substr($text, 0, 2) . '***' . substr($text, -2);
}

// The two bucket keys for one request. The account is hashed so the table never holds it in clear.
function rateBuckets(string $route, string $account): array {
    $buckets = ['ip' => 'ip|' . $route . '|' . clientIp()];
    $account = strtolower(trim($account));
    if ($account !== '') {
        $buckets['account'] = 'acct|' . $route . '|' . hash('sha256', $account);
    }
    return $buckets;
}

function rateBucketCount(PDO $pdo, string $bucket, int $windowMinutes): int {
    try {
        $stmt = $pdo->prepare("SELECT COUNT(*) c FROM login_attempts WHERE identifier = ? AND created_at > (NOW() - INTERVAL ? MINUTE)");
        $stmt->execute([$bucket, $windowMinutes]);
        return (int)($stmt->fetch()['c'] ?? 0);
    } catch (PDOException $e) {
        // login_attempts missing (migration not run yet): fail open rather than block everyone.
        return 0;
    }
}

// Seconds until the oldest counted request in the bucket leaves the window.
function rateBucketRetryAfter(PDO $pdo, string $bucket, int $windowMinutes): int {
    try {
        $stmt = $pdo->prepare("SELECT GREATEST(1, TIMESTAMPDIFF(SECOND, NOW(), DATE_ADD(MIN(created_at), INTERVAL ? MINUTE))) AS wait
                               FROM login_attempts WHERE identifier = ? AND created_at > (NOW() - INTERVAL ? MINUTE)");
        $stmt->execute([$windowMinutes, $bucket, $windowMinutes]);
        return (int)($stmt->fetch()['wait'] ?? 60);
    } catch (PDOException $e) {
        return 60;
    }
}

function recordRateHit(PDO $pdo, array $buckets): void {
    try {
        $stmt = $pdo->prepare("INSERT INTO login_attempts (identifier, created_at) VALUES (?, NOW())");
        foreach ($buckets as $bucket) {
            $stmt->execute([$bucket]);
        }
    } catch (PDOException $e) {
        // login_attempts missing: nothing to record against.
    }
}

// Logins call this only for failed attempts, so successful logins never use up the quota.
function recordRateFailure(PDO $pdo, string $route, string $account): void {
    recordRateHit($pdo, rateBuckets($route, $account));
}

function rejectRateLimited(PDO $pdo, string $route, string $scope, string $account, int $retryAfter): void {
    ensureRateLimitEvents($pdo);
    $ip = clientIp();
    $masked = maskAccountValue($account);
    error_log("[abuse] 429 route=$route scope=$scope ip=$ip account=" . ($masked ?? '-') . " retry_after={$retryAfter}s");
    try {
        $stmt = $pdo->prepare("INSERT INTO rate_limit_events (route, scope, client_ip, account, retry_after_seconds) VALUES (?, ?, ?, ?, ?)");
        $stmt->execute([$route, $scope, $ip, $masked, $retryAfter]);
        $stmt = $pdo->prepare("SELECT COUNT(*) c FROM rate_limit_events WHERE client_ip = ? AND created_at > (NOW() - INTERVAL 1 HOUR)");
        $stmt->execute([$ip]);
        $blocks = (int)$stmt->fetch()['c'];
        if ($blocks >= RATE_REPEAT_THRESHOLD) {
            error_log("[abuse] REPEATED ip=$ip blocks_last_hour=$blocks latest_route=$route");
        }
    } catch (PDOException $e) {
        error_log('[abuse] could not record event: ' . $e->getMessage());
    }
    $minutes = (int)ceil($retryAfter / 60);
    header('Retry-After: ' . $retryAfter);
    http_response_code(429);
    echo json_encode([
        'code' => 'RATE_LIMITED',
        'message' => 'Trop de tentatives. Réessayez dans ' . $minutes . ' minute' . ($minutes > 1 ? 's' : '') . '.',
        'retryAfterSeconds' => $retryAfter,
    ]);
    exit;
}

// Checks the IP limit, then the account limit. Exits with 429 when either is exhausted.
// $countEvery = true also records this request (signup and public forms count every attempt).
function enforceRateLimit(PDO $pdo, string $route, string $account, int $perIp, int $perAccount, int $windowMinutes, bool $countEvery): void {
    $buckets = rateBuckets($route, $account);
    $limits = ['ip' => $perIp, 'account' => $perAccount];
    foreach ($buckets as $scope => $bucket) {
        if (rateBucketCount($pdo, $bucket, $windowMinutes) >= $limits[$scope]) {
            rejectRateLimited($pdo, $route, $scope, $account, rateBucketRetryAfter($pdo, $bucket, $windowMinutes));
        }
    }
    if ($countEvery) {
        recordRateHit($pdo, $buckets);
    }
}

function clientIp(): string {
    return $_SERVER['REMOTE_ADDR'] ?? 'unknown';
}

// bcrypt only reads the first 72 bytes, so a longer password is refused rather than silently weakened.
const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_BYTES = 72;
function isAcceptablePassword(string $password): bool {
    $length = strlen($password);
    return $length >= PASSWORD_MIN_LENGTH && $length <= PASSWORD_MAX_BYTES;
}

// Verified against when no account matches, so a failed login takes as long for an unknown
// email as for a wrong password and response timing can't reveal which accounts exist.
function verifyAgainstDummy(string $password): void {
    static $dummyHash = null;
    $dummyHash ??= password_hash(bin2hex(random_bytes(16)), PASSWORD_DEFAULT);
    password_verify($password, $dummyHash);
}

// ---------------- ROUTING ---------------- //

// 0. ROOT CHECK
if (($request_uri == '/api/' || $request_uri == '/api') && $method == 'GET') {
    echo json_encode(['message' => 'Tilmid API is running', 'version' => '1.0.0']);
    exit;
}

// Lightweight public readiness endpoint used after deployment.
if ($request_uri === '/api/health' && $method === 'GET') {
    try {
        $pdo->query('SELECT 1');
        echo json_encode(['status' => 'ok', 'database' => 'connected']);
    } catch (PDOException $e) {
        http_response_code(503);
        echo json_encode(['status' => 'error', 'database' => 'unavailable']);
    }
    exit;
}

// 0b. PLATFORM SETTINGS (admin "Paramètres" module)
// Public GET: the public Footer needs this on every page load, unauthenticated
// visitors included. Falls back to the current hardcoded values if the row is
// somehow missing so the footer is never blank.
$SETTINGS_DEFAULTS = [
    'contact_phone' => '+212708838299',
    'contact_email' => 'contact@tilmide.ma',
    'whatsapp_number' => 'https://wa.me/212708838299',
    'instagram_url' => 'https://www.instagram.com/tilmid.official/',
    'tiktok_url' => 'https://www.tiktok.com/@tilmid.official?is_from_webapp=1&sender_device=pc',
    'facebook_url' => 'https://web.facebook.com/profile.php?id=61568646044886',
    'youtube_url' => 'https://www.youtube.com/@tilmid.official',
];

require __DIR__ . '/directory.php';

if ($request_uri === '/api/settings' && $method == 'GET') {
    try {
        $stmt = $pdo->query("SELECT * FROM platform_settings WHERE id = 1");
        $row = $stmt->fetch();
        $stored = array_filter($row ?: [], static fn($value) => $value !== null && $value !== '');
        $settings = array_merge($SETTINGS_DEFAULTS, $stored);
        // Upgrade the previously shipped contact values in existing databases.
        if (($settings['contact_phone'] ?? '') === '+212778104220') $settings['contact_phone'] = $SETTINGS_DEFAULTS['contact_phone'];
        if (($settings['whatsapp_number'] ?? '') === 'https://wa.me/message/GN4XKUOMHNHGO1') $settings['whatsapp_number'] = $SETTINGS_DEFAULTS['whatsapp_number'];
        echo json_encode($settings);
    } catch (PDOException $e) {
        echo json_encode($SETTINGS_DEFAULTS);
    }
    exit;
}

if ($request_uri === '/api/settings' && $method == 'POST') {
    $admin = requireAdmin($secret_key);
    $input = validate_input($input, $SCHEMAS['settings']);
    $contactPhone = $input['contactPhone'] ?? null;
    $contactEmail = $input['contactEmail'] ?? null;
    $whatsappNumber = $input['whatsappNumber'] ?? null;
    $instagramUrl = $input['instagramUrl'] ?? null;
    $tiktokUrl = $input['tiktokUrl'] ?? null;
    $facebookUrl = $input['facebookUrl'] ?? null;
    $youtubeUrl = $input['youtubeUrl'] ?? null;

    try {
        $stmt = $pdo->prepare(
            "INSERT INTO platform_settings (id, contact_phone, contact_email, whatsapp_number, instagram_url, tiktok_url, facebook_url, youtube_url)
             VALUES (1, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE contact_phone=VALUES(contact_phone), contact_email=VALUES(contact_email),
               whatsapp_number=VALUES(whatsapp_number), instagram_url=VALUES(instagram_url), tiktok_url=VALUES(tiktok_url),
               facebook_url=VALUES(facebook_url), youtube_url=VALUES(youtube_url)"
        );
        $stmt->execute([$contactPhone, $contactEmail, $whatsappNumber, $instagramUrl, $tiktokUrl, $facebookUrl, $youtubeUrl]);
        logActivity($pdo, $admin, 'settings_updated', 'settings', 'Paramètres de la plateforme', []);
        echo json_encode(['message' => 'Settings saved']);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(['message' => 'Database error']);
        error_log('Save settings failed: ' . $e->getMessage());
    }
    exit;
}

// 1. LOGIN (admin / general users)
if (strpos($request_uri, '/api/auth/login') !== false && $method == 'POST') {
    $input = validate_input($input, $SCHEMAS['login']);
    $email = trim($input['email'] ?? '');
    $password = (string)($input['password'] ?? '');
    enforceRateLimit($pdo, 'auth.login', $email, 30, 8, 15, false);

    $stmt = $pdo->prepare("SELECT * FROM users WHERE email = ?");
    $stmt->execute([$email]);
    $user = $stmt->fetch();

    if (!$user) verifyAgainstDummy($password);
    if ($user && password_verify($password, $user['password_hash'])) {
        $payload = [
            'id' => $user['id'],
            'role' => $user['role'],
            'pwv' => passwordFingerprint($user['password_hash'], $secret_key),
            'exp' => time() + (60 * 60 * 24) // 1 day
        ];
        $token = JWT::encode($payload, $secret_key);

        echo json_encode([
            'token' => $token,
            'user' => [
                'id' => $user['id'],
                'username' => $user['username'],
                'email' => $user['email'],
                'role' => $user['role']
            ]
        ]);
    } else {
        recordRateFailure($pdo, 'auth.login', $email);
        http_response_code(400);
        echo json_encode(['message' => 'Invalid credentials']);
    }
    exit;
}

// 1b. STUDENT LOGIN
if (strpos($request_uri, '/api/students/login') !== false && $method == 'POST') {
    $input = validate_input($input, $SCHEMAS['studentLogin']);
    $username = trim($input['username'] ?? '');
    $password = (string)($input['password'] ?? '');
    enforceRateLimit($pdo, 'auth.student_login', $username, 30, 8, 15, false);

    // The login field is presented as an identifier in the UI. Accept the
    // student's username or email so administrators can share either value.
    $stmt = $pdo->prepare("SELECT * FROM students WHERE username = ? OR email = ? LIMIT 1");
    $stmt->execute([$username, $username]);
    $student = $stmt->fetch();

    if (!$student || empty($student['password_hash'])) verifyAgainstDummy($password);
    if ($student && !empty($student['password_hash']) && password_verify($password, $student['password_hash'])) {
        if ($student['status'] !== 'active') {
            http_response_code(403);
            echo json_encode(['message' => 'Student account is not active']);
            exit;
        }
        $payload = [
            'id' => $student['id'],
            'role' => 'student',
            'pwv' => passwordFingerprint($student['password_hash'], $secret_key),
            'exp' => time() + (60 * 60 * 24)
        ];
        $token = JWT::encode($payload, $secret_key);
        unset($student['password_hash']);

        echo json_encode(['token' => $token, 'user' => $student]);
    } else {
        recordRateFailure($pdo, 'auth.student_login', $username);
        http_response_code(400);
        echo json_encode(['message' => 'Invalid credentials']);
    }
    exit;
}

// 1c. CURRENT SESSION (used by the frontend to verify a stored token is still valid)
if (($request_uri == '/api/auth/me') && $method == 'GET') {
    $decoded = requireAuth($secret_key);

    if ($decoded['role'] === 'student') {
        $stmt = $pdo->prepare("SELECT id, name, username, email, grade, join_date, status, avatar_url, package FROM students WHERE id = ?");
        $stmt->execute([$decoded['id']]);
        $record = $stmt->fetch();
        if (!$record || $record['status'] !== 'active') {
            http_response_code(401);
            echo json_encode(['message' => 'Unauthorized']);
            exit;
        }
        echo json_encode(['role' => 'student'] + $record);
    } else {
        $stmt = $pdo->prepare("SELECT id, username, email, role FROM users WHERE id = ?");
        $stmt->execute([$decoded['id']]);
        $record = $stmt->fetch();
        if (!$record) {
            http_response_code(401);
            echo json_encode(['message' => 'Unauthorized']);
            exit;
        }
        echo json_encode($record);
    }
    exit;
}

// 1d. SECURITY MONITOR (admin view of rate-limit blocks)
if ($request_uri === '/api/admin/abuse' && $method == 'GET') {
    requireAdmin($secret_key);
    ensureRateLimitEvents($pdo);
    $offenders = $pdo->query("SELECT client_ip, COUNT(*) AS blocks, MAX(created_at) AS last_seen, GROUP_CONCAT(DISTINCT route) AS routes
                              FROM rate_limit_events WHERE created_at > (NOW() - INTERVAL 7 DAY)
                              GROUP BY client_ip ORDER BY blocks DESC LIMIT 50")->fetchAll();
    $recent = $pdo->query("SELECT route, scope, client_ip, account, retry_after_seconds, created_at
                           FROM rate_limit_events ORDER BY created_at DESC LIMIT 100")->fetchAll();
    echo json_encode(['offenders' => $offenders, 'recent' => $recent]);
    exit;
}

// 2. REGISTER
if (strpos($request_uri, '/api/auth/register') !== false && $method == 'POST') {
    $input = validate_input($input, $SCHEMAS['register']);
    $username = trim($input['username'] ?? '');
    $email = trim($input['email'] ?? '');
    $password = (string)($input['password'] ?? '');

    enforceRateLimit($pdo, 'auth.register', $email, 10, 3, 60, true);

    if (!$username || !filter_var($email, FILTER_VALIDATE_EMAIL) || !isAcceptablePassword($password)) {
        http_response_code(400);
        echo json_encode(['message' => 'Valid username, email and a password of 8 to 72 characters are required']);
        exit;
    }

    // Check existing
    $stmt = $pdo->prepare("SELECT id FROM users WHERE email = ?");
    $stmt->execute([$email]);
    if ($stmt->fetch()) {
        http_response_code(400);
        echo json_encode(['message' => 'Email already exists']);
        exit;
    }

    // Registration always creates a plain 'user' - admin accounts are provisioned out-of-band.
    $hash = password_hash($password, PASSWORD_DEFAULT);
    $stmt = $pdo->prepare("INSERT INTO users (username, email, password_hash, role) VALUES (?, ?, ?, 'user')");
    if ($stmt->execute([$username, $email, $hash])) {
        http_response_code(201);
        echo json_encode(['message' => 'User created successfully', 'userId' => $pdo->lastInsertId()]);
    } else {
        http_response_code(500);
        echo json_encode(['message' => 'Register failed']);
    }
    exit;
}

// 2b. USERS (admin "Utilisateurs & rôles" module)
if ($request_uri === '/api/users' && $method == 'GET') {
    requireAdmin($secret_key);
    $stmt = $pdo->query("SELECT id, username, email, role, created_at FROM users ORDER BY created_at ASC");
    echo json_encode($stmt->fetchAll());
    exit;
}

if ($request_uri === '/api/users' && $method == 'POST') {
    $admin = requireAdmin($secret_key);
    $input = validate_input($input, $SCHEMAS['user']);
    $id = $input['id'] ?? null;
    $isUpdate = $id !== null && ctype_digit((string)$id);
    $username = $input['username'] ?? '';
    $email = $input['email'] ?? '';
    $password = $input['password'] ?? null;
    $nextRole = ($input['role'] ?? 'user') === 'admin' ? 'admin' : 'user';

    if (!$isUpdate && (!$username || !$email || !$password)) {
        http_response_code(400);
        echo json_encode(['message' => 'Username, email and password are required']);
        exit;
    }
    if ($password !== null && $password !== '' && !isAcceptablePassword((string)$password)) {
        http_response_code(400);
        echo json_encode(['message' => 'Password must be 8 to 72 characters']);
        exit;
    }

    try {
        if ($isUpdate) {
            if ($nextRole !== 'admin') {
                $adminCount = (int)$pdo->query("SELECT COUNT(*) FROM users WHERE role = 'admin'")->fetchColumn();
                $stmt = $pdo->prepare("SELECT role FROM users WHERE id = ?");
                $stmt->execute([$id]);
                $current = $stmt->fetch();
                if ($current && $current['role'] === 'admin' && $adminCount <= 1) {
                    http_response_code(400);
                    echo json_encode(['message' => 'Impossible de rétrograder le dernier administrateur']);
                    exit;
                }
            }
            if ($password) {
                logActivity($pdo, $admin, 'password_reset', 'user', $username ?: $email, []);
                $stmt = $pdo->prepare("UPDATE users SET username=?, email=?, password_hash=?, role=? WHERE id=?");
                $stmt->execute([$username, $email, password_hash($password, PASSWORD_DEFAULT), $nextRole, $id]);
            } else {
                $stmt = $pdo->prepare("UPDATE users SET username=?, email=?, role=? WHERE id=?");
                $stmt->execute([$username, $email, $nextRole, $id]);
            }
            logActivity($pdo, $admin, 'user_updated', 'user', $username ?: $email, ['role' => $nextRole]);
            echo json_encode(['id' => (int)$id, 'message' => 'User updated']);
        } else {
            $stmt = $pdo->prepare("SELECT id FROM users WHERE email = ?");
            $stmt->execute([$email]);
            if ($stmt->fetch()) {
                http_response_code(400);
                echo json_encode(['message' => 'Email already exists']);
                exit;
            }
            $hash = password_hash($password, PASSWORD_DEFAULT);
            $stmt = $pdo->prepare("INSERT INTO users (username, email, password_hash, role) VALUES (?, ?, ?, ?)");
            $stmt->execute([$username, $email, $hash, $nextRole]);
            $newId = $pdo->lastInsertId();
            logActivity($pdo, $admin, 'user_created', 'user', $username, ['role' => $nextRole]);
            http_response_code(201);
            echo json_encode(['id' => $newId, 'message' => 'User created']);
        }
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(['message' => 'Database error']);
        error_log('Save user failed: ' . $e->getMessage());
    }
    exit;
}

if (preg_match('#^/api/users/(\d+)$#', $request_uri, $matches) && $method == 'DELETE') {
    requireAdmin($secret_key);
    $id = $matches[1];
    try {
        $stmt = $pdo->prepare("SELECT role FROM users WHERE id = ?");
        $stmt->execute([$id]);
        $target = $stmt->fetch();
        if ($target && $target['role'] === 'admin') {
            $adminCount = (int)$pdo->query("SELECT COUNT(*) FROM users WHERE role = 'admin'")->fetchColumn();
            if ($adminCount <= 1) {
                http_response_code(400);
                echo json_encode(['message' => 'Impossible de supprimer le dernier administrateur']);
                exit;
            }
        }
        $pdo->prepare("DELETE FROM users WHERE id = ?")->execute([$id]);
        echo json_encode(['message' => 'User deleted']);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(['message' => 'Database error']);
        error_log('Delete user failed: ' . $e->getMessage());
    }
    exit;
}

// 3. GET POSTS (List) - public
if (($request_uri == '/api/posts' || $request_uri == '/api/posts/') && $method == 'GET') {
    // Drafts are visible to admins only. An invalid or missing token counts as anonymous.
    $viewer = currentUser($secret_key);
    $stmt = ($viewer['role'] ?? '') === 'admin'
        ? $pdo->query("SELECT * FROM posts ORDER BY created_at DESC")
        : $pdo->query("SELECT * FROM posts WHERE status = 'published' ORDER BY created_at DESC");
    $posts = $stmt->fetchAll();

    $formattedPosts = array_map(function ($post) {
        $post['image'] = $post['image_url'];
        $post['date'] = date('Y-m-d', strtotime($post['created_at']));
        $post['author'] = [
            'name' => $post['author_name'] ?? 'الأستاذ ياسين',
            'avatar' => $post['author_avatar'] ?? '/assets/yassine-image-DgfyHuCr.png'
        ];
        unset($post['sections']);
        return $post;
    }, $posts);

    echo json_encode($formattedPosts);
    exit;
}

// 4. CREATE POST (admin only)
if (strpos($request_uri, '/api/posts') !== false && $method == 'POST') {
    requireAdmin($secret_key);
    $input = validate_input($input, $SCHEMAS['post']);

    $title = $input['title'] ?? '';
    $content = $input['content'] ?? ($input['html'] ?? '');
    $excerpt = $input['excerpt'] ?? '';
    $image = $input['image'] ?? '';
    $category = $input['category'] ?? 'Uncategorized';
    $status = $input['status'] ?? 'published';
    $readingTime = $input['readingTime'] ?? '';
    $fileUrl = $input['file_url'] ?? '';
    $contentType = $input['contentType'] ?? 'html';

    $authorName = $input['author']['name'] ?? 'الأستاذ ياسين';
    $authorAvatar = $input['author']['avatar'] ?? '/assets/yassine-image-DgfyHuCr.png';
    $sections = isset($input['sections']) ? json_encode($input['sections']) : null;

    try {
        $stmt = $pdo->prepare("INSERT INTO posts (title, content, excerpt, image_url, category, status, reading_time, file_url, content_type, author_name, author_avatar, sections, views) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)");
        $stmt->execute([$title, $content, $excerpt, $image, $category, $status, $readingTime, $fileUrl, $contentType, $authorName, $authorAvatar, $sections]);

        http_response_code(201);
        echo json_encode(['id' => $pdo->lastInsertId(), 'title' => $title, 'message' => 'Post created successfully']);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(['message' => 'Database error']);
        error_log('Create post failed: ' . $e->getMessage());
    }
    exit;
}

// 5. DELETE POST (admin only)
if (preg_match('#/api/posts/(\d+)#', $request_uri, $matches) && $method == 'DELETE') {
    requireAdmin($secret_key);
    $id = $matches[1];

    $stmt = $pdo->prepare("DELETE FROM posts WHERE id = ?");
    $stmt->execute([$id]);
    echo json_encode(['message' => 'Post deleted']);
    exit;
}

// 6. GET SINGLE POST - public
if (preg_match('#/api/posts/(\d+)(/)?$#', $request_uri, $matches) && $method == 'GET') {
    $id = $matches[1];

    $stmt = $pdo->prepare("SELECT * FROM posts WHERE id = ?");
    $stmt->execute([$id]);
    $post = $stmt->fetch();

    // A draft looks like a missing post to anyone who isn't an admin.
    $viewer = currentUser($secret_key);
    if ($post && $post['status'] === 'draft' && ($viewer['role'] ?? '') !== 'admin') {
        $post = false;
    }

    if ($post) {
        $pdo->prepare("UPDATE posts SET views = views + 1 WHERE id = ?")->execute([$id]);
        $post['image'] = $post['image_url'];
        $post['date'] = date('Y-m-d', strtotime($post['created_at']));
        $post['author'] = [
            'name' => $post['author_name'] ?? 'الأستاذ ياسين',
            'avatar' => $post['author_avatar'] ?? '/assets/yassine-image-DgfyHuCr.png'
        ];
        $post['sections'] = json_decode($post['sections'] ?? '[]', true);

        echo json_encode($post);
    } else {
        http_response_code(404);
        echo json_encode(['message' => 'Post not found']);
    }
    exit;
}

// 7. STUDENTS (admin only - roster with PII, never includes password_hash)
if (preg_match('#^/api/students/(\d+)$#', $request_uri, $matches) && $method == 'DELETE') {
    requireAdmin($secret_key);
    $stmt = $pdo->prepare("DELETE FROM students WHERE id = ?");
    $stmt->execute([$matches[1]]);
    echo json_encode(['message' => 'Student deleted']);
    exit;
}

if ($request_uri === '/api/students' && $method == 'GET') {
    requireAdmin($secret_key);
    $stmt = $pdo->query("SELECT id, name, username, email, grade, join_date, status, avatar_url, package, coach_name FROM students ORDER BY join_date DESC");
    echo json_encode($stmt->fetchAll());
    exit;
}

// Resolves a coachId into [coachId, coachName]: coach_name is kept as a
// denormalized label for any reader still on the free-text field. A missing/
// unknown coachId clears the assignment; coachId omitted entirely leaves the
// legacy coachName input field as a fallback (back-compat with old callers).
function resolveCoach(PDO $pdo, $coachId, ?string $fallbackName): array {
    if ($coachId === null) return [null, $fallbackName ?: null];
    $stmt = $pdo->prepare("SELECT id, name FROM coaches WHERE id = ?");
    $stmt->execute([$coachId]);
    $coach = $stmt->fetch();
    return $coach ? [(int)$coach['id'], $coach['name']] : [null, null];
}

if ($request_uri === '/api/students' && $method == 'POST') {
    $admin = requireAdmin($secret_key);
    $input = validate_input($input, $SCHEMAS['student']);
    $id = $input['id'] ?? null;
    $isUpdate = $id !== null && ctype_digit((string)$id);

    $name = $input['name'] ?? '';
    $username = $input['username'] ?? '';
    $email = $input['email'] ?? null;
    $grade = $input['grade'] ?? '';
    $status = $input['status'] ?? 'active';
    $avatar = $input['avatar'] ?? null;
    $password = $input['password'] ?? null; // optional - only set/changed when provided
    if (!$email) {
        http_response_code(400);
        echo json_encode(['message' => 'Student email is required']);
        exit;
    }
    if ($password !== null && $password !== '' && !isAcceptablePassword((string)$password)) {
        http_response_code(400);
        echo json_encode(['message' => 'Password must be 8 to 72 characters']);
        exit;
    }
    $validPackages = ['essentiel', 'boost', 'premium'];
    $package = in_array($input['package'] ?? null, $validPackages, true) ? $input['package'] : null;
    $coachIdProvided = array_key_exists('coachId', $input);
    [$coachId, $coachName] = resolveCoach($pdo, $input['coachId'] ?? null, $input['coachName'] ?? null);

    try {
        if ($isUpdate) {
            $stmt = $pdo->prepare("SELECT status, package, coach_id FROM students WHERE id = ?");
            $stmt->execute([$id]);
            $existing = $stmt->fetch();
            $nextCoachId = $coachIdProvided ? $coachId : ($existing['coach_id'] ?? null);

            if ($password) {
                logActivity($pdo, $admin, 'password_reset', 'student', $name, []);
                $stmt = $pdo->prepare("UPDATE students SET name=?, username=?, email=?, grade=?, status=?, avatar_url=?, password_hash=?, package=?, coach_name=?, coach_id=? WHERE id=?");
                $stmt->execute([$name, $username, $email, $grade, $status, $avatar, password_hash($password, PASSWORD_DEFAULT), $package, $coachName, $nextCoachId, $id]);
            } else {
                $stmt = $pdo->prepare("UPDATE students SET name=?, username=?, email=?, grade=?, status=?, avatar_url=?, package=?, coach_name=?, coach_id=? WHERE id=?");
                $stmt->execute([$name, $username, $email, $grade, $status, $avatar, $package, $coachName, $nextCoachId, $id]);
            }

            if ($existing && $existing['package'] !== $package) {
                logActivity($pdo, $admin, 'package_changed', 'student', $name, ['from' => $existing['package'], 'to' => $package]);
            }
            if ($existing && $existing['status'] !== $status) {
                logActivity($pdo, $admin, 'status_changed', 'student', $name, ['from' => $existing['status'], 'to' => $status]);
            }

            http_response_code(200);
            echo json_encode(['id' => (int)$id, 'message' => 'Student updated']);
        } else {
            $hash = $password ? password_hash($password, PASSWORD_DEFAULT) : null;
            $stmt = $pdo->prepare("INSERT INTO students (name, username, email, grade, status, avatar_url, password_hash, package, coach_name, coach_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
            $stmt->execute([$name, $username, $email, $grade, $status, $avatar, $hash, $package, $coachName, $coachId]);
            logActivity($pdo, $admin, 'student_created', 'student', $name, ['package' => $package]);
            http_response_code(201);
            echo json_encode(['id' => $pdo->lastInsertId(), 'message' => 'Student created']);
        }
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(['message' => 'Database error']);
        error_log('Student save failed: ' . $e->getMessage());
    }
    exit;
}

// 7a1. NOTIFICATIONS (admin "Notifications" module)
// One row per recipient; a broadcast is fanned out to N rows at creation time.
if ($request_uri === '/api/notifications' && $method == 'POST') {
    $admin = requireAdmin($secret_key);
    $input = validate_input($input, $SCHEMAS['notification']);
    $title = trim($input['title'] ?? '');
    $message = trim($input['message'] ?? '');
    $target = $input['target'] ?? [];

    if ($title === '' || $message === '') {
        http_response_code(400);
        echo json_encode(['message' => 'Title and message are required']);
        exit;
    }

    try {
        $studentIds = [];
        if (!empty($target['studentId'])) {
            $studentIds = [(int)$target['studentId']];
        } elseif (!empty($target['package'])) {
            $stmt = $pdo->prepare("SELECT id FROM students WHERE status = 'active' AND package = ?");
            $stmt->execute([$target['package']]);
            $studentIds = array_map('intval', $stmt->fetchAll(PDO::FETCH_COLUMN));
        } elseif (!empty($target['all'])) {
            $studentIds = array_map('intval', $pdo->query("SELECT id FROM students WHERE status = 'active'")->fetchAll(PDO::FETCH_COLUMN));
        }

        if (count($studentIds) === 0) {
            http_response_code(400);
            echo json_encode(['message' => 'No matching recipients']);
            exit;
        }

        $stmt = $pdo->prepare("INSERT INTO notifications (student_id, title, message) VALUES (?, ?, ?)");
        foreach ($studentIds as $sid) {
            $stmt->execute([$sid, $title, $message]);
        }
        logActivity($pdo, $admin, 'notification_sent', 'notification', $title, ['recipients' => count($studentIds)]);
        http_response_code(201);
        echo json_encode(['message' => 'Notification sent', 'recipients' => count($studentIds)]);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(['message' => 'Database error']);
        error_log('Send notification failed: ' . $e->getMessage());
    }
    exit;
}

if ($request_uri === '/api/notifications' && $method == 'GET') {
    $user = requireStudent($secret_key);
    $stmt = $pdo->prepare("SELECT * FROM notifications WHERE student_id = ? ORDER BY created_at DESC LIMIT 50");
    $stmt->execute([$user['id']]);
    echo json_encode($stmt->fetchAll());
    exit;
}

if (preg_match('#^/api/notifications/(\d+)/read$#', $request_uri, $matches) && $method == 'POST') {
    $user = requireStudent($secret_key);
    $own = $pdo->prepare("SELECT id FROM notifications WHERE id = ? AND student_id = ?");
    $own->execute([$matches[1], $user['id']]);
    if (!$own->fetch()) {
        http_response_code(404);
        echo json_encode(['message' => 'Notification not found']);
        exit;
    }
    $stmt = $pdo->prepare("UPDATE notifications SET read_at = NOW() WHERE id = ? AND student_id = ?");
    $stmt->execute([$matches[1], $user['id']]);
    echo json_encode(['message' => 'Marked as read']);
    exit;
}

if ($request_uri === '/api/admin/notifications' && $method == 'GET') {
    requireAdmin($secret_key);
    $stmt = $pdo->query(
        "SELECT title, message, created_at, COUNT(*) AS recipient_count, SUM(read_at IS NOT NULL) AS read_count
         FROM notifications GROUP BY title, message, created_at ORDER BY created_at DESC LIMIT 50"
    );
    echo json_encode($stmt->fetchAll());
    exit;
}

// 7a2. TOOL OPTIONS (admin "Outils" module)
if ($request_uri === '/api/tool-options' && $method == 'GET') {
    requireAuth($secret_key);
    $stmt = $pdo->query("SELECT * FROM tool_options ORDER BY category ASC, position ASC, id ASC");
    echo json_encode($stmt->fetchAll());
    exit;
}

if ($request_uri === '/api/tool-options' && $method == 'POST') {
    requireAdmin($secret_key);
    $input = validate_input($input, $SCHEMAS['toolOption']);
    $id = $input['id'] ?? null;
    $isUpdate = $id !== null && ctype_digit((string)$id);
    $category = $input['category'] ?? '';
    $label = trim($input['label'] ?? '');
    $position = $input['position'] ?? 0;

    if (!in_array($category, ['subject', 'technique'], true) || $label === '') {
        http_response_code(400);
        echo json_encode(['message' => 'Category and label are required']);
        exit;
    }

    try {
        if ($isUpdate) {
            $stmt = $pdo->prepare("UPDATE tool_options SET category=?, label=?, position=? WHERE id=?");
            $stmt->execute([$category, $label, $position, $id]);
            echo json_encode(['id' => (int)$id, 'message' => 'Tool option updated']);
        } else {
            $stmt = $pdo->prepare("INSERT INTO tool_options (category, label, position) VALUES (?, ?, ?)");
            $stmt->execute([$category, $label, $position]);
            http_response_code(201);
            echo json_encode(['id' => $pdo->lastInsertId(), 'message' => 'Tool option created']);
        }
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(['message' => 'Database error']);
        error_log('Save tool option failed: ' . $e->getMessage());
    }
    exit;
}

if (preg_match('#^/api/tool-options/(\d+)$#', $request_uri, $matches) && $method == 'DELETE') {
    requireAdmin($secret_key);
    $stmt = $pdo->prepare("DELETE FROM tool_options WHERE id = ?");
    $stmt->execute([$matches[1]]);
    echo json_encode(['message' => 'Tool option deleted']);
    exit;
}

// 7b. COACHES (admin "Coachs" module)
if ($request_uri === '/api/coaches' && $method == 'GET') {
    $user = requireAuth($secret_key);
    $stmt = $pdo->query(
        "SELECT c.*, COUNT(s.id) AS student_count
         FROM coaches c LEFT JOIN students s ON s.coach_id = c.id AND s.status = 'active'
         GROUP BY c.id ORDER BY c.name ASC"
    );
    $coaches = $stmt->fetchAll();
    // Staff contact details stay admin-only; students only need name and specialty.
    if (($user['role'] ?? '') === 'student') {
        $coaches = array_map(function ($c) { unset($c['email'], $c['phone']); return $c; }, $coaches);
    }
    echo json_encode($coaches);
    exit;
}

if ($request_uri === '/api/coaches' && $method == 'POST') {
    $admin = requireAdmin($secret_key);
    $input = validate_input($input, $SCHEMAS['coach']);
    $id = $input['id'] ?? null;
    $isUpdate = $id !== null && ctype_digit((string)$id);
    $name = trim($input['name'] ?? '');
    $email = $input['email'] ?? null;
    $phone = $input['phone'] ?? null;
    $specialty = $input['specialty'] ?? null;
    $status = in_array($input['status'] ?? null, ['active', 'inactive'], true) ? $input['status'] : 'active';

    if ($name === '') {
        http_response_code(400);
        echo json_encode(['message' => 'Name required']);
        exit;
    }

    try {
        if ($isUpdate) {
            $stmt = $pdo->prepare("UPDATE coaches SET name=?, email=?, phone=?, specialty=?, status=? WHERE id=?");
            $stmt->execute([$name, $email, $phone, $specialty, $status, $id]);
            // Keep the denormalized students.coach_name label in sync.
            $pdo->prepare("UPDATE students SET coach_name = ? WHERE coach_id = ?")->execute([$name, $id]);
            echo json_encode(['id' => (int)$id, 'message' => 'Coach updated']);
        } else {
            $stmt = $pdo->prepare("INSERT INTO coaches (name, email, phone, specialty, status) VALUES (?, ?, ?, ?, ?)");
            $stmt->execute([$name, $email, $phone, $specialty, $status]);
            $newId = $pdo->lastInsertId();
            logActivity($pdo, $admin, 'coach_created', 'coach', $name, []);
            http_response_code(201);
            echo json_encode(['id' => $newId, 'message' => 'Coach created']);
        }
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(['message' => 'Database error']);
        error_log('Save coach failed: ' . $e->getMessage());
    }
    exit;
}

if (preg_match('#^/api/coaches/(\d+)$#', $request_uri, $matches) && $method == 'DELETE') {
    requireAdmin($secret_key);
    $stmt = $pdo->prepare("DELETE FROM coaches WHERE id = ?");
    $stmt->execute([$matches[1]]);
    echo json_encode(['message' => 'Coach deleted']);
    exit;
}

if ($request_uri === '/api/admin/coaches-overview' && $method == 'GET') {
    requireAdmin($secret_key);
    $stmt = $pdo->query(
        "SELECT c.id AS coach_id, c.name, c.specialty, c.status,
            COUNT(DISTINCT s.id) AS student_count,
            COUNT(DISTINCT CASE WHEN a.category = 'coaching' AND a.date > (NOW() - INTERVAL 30 DAY) THEN a.id END) AS sessions_last_30d
         FROM coaches c
         LEFT JOIN students s ON s.coach_id = c.id AND s.status = 'active'
         LEFT JOIN appointments a ON a.student_id = s.id
         GROUP BY c.id ORDER BY c.name ASC"
    );
    echo json_encode($stmt->fetchAll());
    exit;
}

// 8. STORIES - public (shown on the homepage)
if (strpos($request_uri, '/api/stories') !== false && $method == 'GET') {
    $stmt = $pdo->query("SELECT * FROM success_stories ORDER BY created_at DESC");
    echo json_encode($stmt->fetchAll());
    exit;
}

// 9. APPOINTMENTS (admin only)
if (strpos($request_uri, '/api/appointments') !== false && $method == 'GET') {
    requireAdmin($secret_key);
    $stmt = $pdo->query("SELECT * FROM appointments ORDER BY date DESC");
    echo json_encode($stmt->fetchAll());
    exit;
}

if (preg_match('#^/api/appointments/(\d+)$#', $request_uri, $matches) && $method == 'DELETE') {
    requireAdmin($secret_key);
    $stmt = $pdo->prepare("DELETE FROM appointments WHERE id = ?");
    $stmt->execute([$matches[1]]);
    echo json_encode(['message' => 'Appointment deleted']);
    exit;
}

if (strpos($request_uri, '/api/appointments') !== false && $method == 'POST') {
    $admin = requireAdmin($secret_key);
    $input = validate_input($input, $SCHEMAS['appointment']);
    $id = $input['id'] ?? null;
    $isUpdate = $id !== null && ctype_digit((string)$id);

    if ($isUpdate) {
        $stmt = $pdo->prepare("SELECT * FROM appointments WHERE id = ?");
        $stmt->execute([$id]);
        $existing = $stmt->fetch();
        if (!$existing) {
            http_response_code(404);
            echo json_encode(['message' => 'Appointment not found']);
            exit;
        }

        $studentName = $input['studentName'] ?? $existing['student_name'];
        $title = $input['title'] ?? $existing['title'];
        $date = $input['date'] ?? $existing['date'];
        $time = $input['time'] ?? $existing['time'];
        $status = $input['status'] ?? $existing['status'];
        $type = $input['type'] ?? $existing['type'];
        $studentId = array_key_exists('studentId', $input) ? $input['studentId'] : $existing['student_id'];
        $category = array_key_exists('category', $input) ? $input['category'] : $existing['category'];
        $notes = array_key_exists('notes', $input) ? $input['notes'] : $existing['notes'];

        if ($category === 'coaching' && $studentId && ($existing['category'] !== 'coaching' || (int)$existing['student_id'] !== (int)$studentId)) {
            enforceCoachingQuota($pdo, (int)$studentId, (int)$id);
        }

        try {
            $stmt = $pdo->prepare("UPDATE appointments SET student_name=?, title=?, date=?, time=?, status=?, type=?, student_id=?, category=?, notes=? WHERE id=?");
            $stmt->execute([$studentName, $title, $date, $time, $status, $type, $studentId ?: null, $category ?: null, $notes, $id]);
            if ($existing['status'] !== $status) {
                logActivity($pdo, $admin, 'appointment_status_changed', 'appointment', $title, ['student' => $studentName, 'from' => $existing['status'], 'to' => $status]);
            }
            echo json_encode(['id' => (int)$id, 'message' => 'Appointment updated']);
        } catch (PDOException $e) {
            http_response_code(500);
            echo json_encode(['message' => 'Database error']);
            error_log('Update appointment failed: ' . $e->getMessage());
        }
        exit;
    }

    $studentName = $input['studentName'] ?? '';
    $title = $input['title'] ?? '';
    $date = $input['date'] ?? '';
    $time = $input['time'] ?? '';
    $status = $input['status'] ?? 'confirmed';
    $type = $input['type'] ?? 'live';
    $studentId = $input['studentId'] ?? null;
    $category = $input['category'] ?? null;
    $notes = $input['notes'] ?? null;

    if ($category === 'coaching') enforceCoachingQuota($pdo, (int)$studentId);

    try {
        $stmt = $pdo->prepare("INSERT INTO appointments (student_name, title, date, time, status, type, student_id, category, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
        $stmt->execute([$studentName, $title, $date, $time, $status, $type, $studentId ?: null, $category ?: null, $notes]);
        $newId = $pdo->lastInsertId();
        logActivity($pdo, $admin, 'appointment_created', 'appointment', $title, ['student' => $studentName, 'date' => $date, 'time' => $time]);
        http_response_code(201);
        echo json_encode(['id' => $newId, 'message' => 'Appointment created']);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(['message' => 'Database error']);
        error_log('Create appointment failed: ' . $e->getMessage());
    }
    exit;
}

// 9b. ACTIVITY LOG (admin only, read-only feed for the dashboard)
if ($request_uri === '/api/activity' && $method == 'GET') {
    requireAdmin($secret_key);
    $stmt = $pdo->query("SELECT id, actor_name, action, entity_type, entity_label, meta, created_at FROM activity_log ORDER BY created_at DESC LIMIT 30");
    echo json_encode($stmt->fetchAll());
    exit;
}

// 10. MESSAGES (contact form: POST public / GET admin-only)
if (strpos($request_uri, '/api/messages') !== false) {
    if ($method == 'GET') {
        requireAdmin($secret_key);
        $stmt = $pdo->query("SELECT * FROM contact_messages ORDER BY created_at DESC");
        echo json_encode($stmt->fetchAll());
        exit;
    }
    if ($method == 'POST') {
        $input = validate_input($input, $SCHEMAS['message']);
        $name = trim((string)($input['name'] ?? ''));
        $phone = trim((string)($input['phone'] ?? ''));
        enforceRateLimit($pdo, 'contact.message', preg_replace('/\D/', '', (string)($input['phone'] ?? '')), 10, 3, 60, true);
        $type = trim((string)($input['type'] ?? ($input['goal'] ?? 'General')));
        $message = trim((string)($input['message'] ?? ''));

        if ($name === '' || $phone === '') {
            http_response_code(400);
            echo json_encode(['message' => 'Name and phone are required']);
            exit;
        }

        try {
            $stmt = $pdo->prepare("INSERT INTO contact_messages (name, phone, type, message) VALUES (?, ?, ?, ?)");
            $stmt->execute([$name, $phone, $type, $message]);

            http_response_code(201);
            echo json_encode(['message' => 'Message saved successfully', 'id' => $pdo->lastInsertId()]);
        } catch (PDOException $e) {
            http_response_code(500);
            echo json_encode(['message' => 'Database error']);
            error_log('Save message failed: ' . $e->getMessage());
        }
        exit;
    }
}

// 11. RESOURCES - any authenticated user (students need this for their library view)
if (strpos($request_uri, '/api/resources') !== false && $method == 'GET') {
    $user = requireAuth($secret_key);
    if (!canUseLearningContent($user)) {
        echo json_encode([]);
        exit;
    }
    $stmt = $pdo->query("SELECT * FROM resources ORDER BY created_at DESC");
    echo json_encode($stmt->fetchAll());
    exit;
}

// 12. COACHING REQUESTS (POST public lead form / GET admin-only)
if (strpos($request_uri, '/api/coaching-requests') !== false) {
    if ($method == 'GET') {
        requireAdmin($secret_key);
        $stmt = $pdo->query("SELECT * FROM coaching_requests ORDER BY created_at DESC");
        echo json_encode($stmt->fetchAll());
        exit;
    }
    if ($method == 'POST') {
        $input = validate_input($input, $SCHEMAS['coachingRequest']);
        $name = trim((string)($input['name'] ?? ''));
        $phone = trim((string)($input['phone'] ?? ''));
        enforceRateLimit($pdo, 'contact.coaching_request', preg_replace('/\D/', '', (string)($input['phone'] ?? '')), 10, 3, 60, true);
        $grade = trim((string)($input['grade'] ?? ''));

        if ($name === '' || $phone === '' || $grade === '') {
            http_response_code(400);
            echo json_encode(['message' => 'Name, phone and grade are required']);
            exit;
        }

        try {
            $stmt = $pdo->prepare("INSERT INTO coaching_requests (name, phone, grade) VALUES (?, ?, ?)");
            $stmt->execute([$name, $phone, $grade]);

            http_response_code(201);
            echo json_encode(['message' => 'Request saved successfully', 'id' => $pdo->lastInsertId()]);
        } catch (PDOException $e) {
            http_response_code(500);
            echo json_encode(['message' => 'Database error']);
            error_log('Save coaching request failed: ' . $e->getMessage());
        }
        exit;
    }
}

// 13. ORIENTATION REQUESTS (POST public pack-selection form / GET admin-only)
if (strpos($request_uri, '/api/orientation-requests') !== false) {
    if ($method == 'GET') {
        requireAdmin($secret_key);
        $stmt = $pdo->query("SELECT * FROM orientation_requests ORDER BY created_at DESC");
        echo json_encode($stmt->fetchAll());
        exit;
    }
    if ($method == 'POST') {
        $input = validate_input($input, $SCHEMAS['orientationRequest']);
        $name = trim((string)($input['name'] ?? ''));
        $phone = trim((string)($input['phone'] ?? ''));
        enforceRateLimit($pdo, 'contact.orientation_request', preg_replace('/\D/', '', (string)($input['phone'] ?? '')), 10, 3, 60, true);
        $filiere = trim((string)($input['filiere'] ?? ''));
        $schoolType = trim((string)($input['schoolType'] ?? ''));
        $city = trim((string)($input['city'] ?? ''));
        $bacYear = trim((string)($input['bacYear'] ?? ''));
        $regionalGrade = trim((string)($input['regionalGrade'] ?? ''));
        $pack = trim((string)($input['pack'] ?? ''));

        if ($name === '' || $phone === '' || $filiere === '' || $schoolType === '' || $city === '' || $bacYear === '' || $pack === '') {
            http_response_code(400);
            echo json_encode(['message' => 'Missing required registration fields']);
            exit;
        }

        try {
            $stmt = $pdo->prepare("INSERT INTO orientation_requests (name, phone, filiere, school_type, city, bac_year, regional_grade, pack) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
            $stmt->execute([$name, $phone, $filiere, $schoolType, $city, $bacYear, $regionalGrade, $pack]);

            http_response_code(201);
            echo json_encode(['message' => 'Request saved successfully', 'id' => $pdo->lastInsertId()]);
        } catch (PDOException $e) {
            http_response_code(500);
            echo json_encode(['message' => 'Database error']);
            error_log('Save orientation request failed: ' . $e->getMessage());
        }
        exit;
    }
}

// 14. SELF-GUIDED PLAN (Mon Plan) — one row per student
if ($request_uri === '/api/plan' && $method == 'GET') {
    $user = requireStudentOrAdmin($secret_key);
    $studentId = resolveStudentId($user);
    rolloverWeeklyPlan($pdo, (int)$studentId);
    $stmt = $pdo->prepare("SELECT * FROM self_guided_plans WHERE student_id = ?");
    $stmt->execute([$studentId]);
    $row = $stmt->fetch();
    if ($row) {
        $row['actions'] = json_decode($row['actions'] ?? '[]', true);
        $row['habits'] = json_decode($row['habits'] ?? '[]', true);
        $stmt = $pdo->prepare("SELECT * FROM plan_week_archives WHERE student_id=? AND week_start>=? ORDER BY week_start DESC");
        $stmt->execute([$studentId, currentMonthStart()]);
        $archives = $stmt->fetchAll();
        foreach ($archives as &$archive) {
            $archive['actions'] = json_decode($archive['actions'] ?? '[]', true) ?: [];
            $archive['habits'] = json_decode($archive['habits'] ?? '[]', true) ?: [];
        }
        unset($archive);
        $row['archives'] = $archives;
    }
    echo json_encode($row ?: null);
    exit;
}

if ($request_uri === '/api/plan' && $method == 'POST') {
    $user = requireStudent($secret_key);
    $input = validate_input($input, $SCHEMAS['plan']);
    $objective = $input['objective'] ?? '';
    $startDate = $input['startDate'] ?? '';
    $obstacles = $input['obstacles'] ?? '';
    $actions = json_encode($input['actions'] ?? []);
    $habits = json_encode($input['habits'] ?? []);

    try {
        $stmt = $pdo->prepare("INSERT INTO self_guided_plans (student_id, objective, start_date, obstacles, actions, habits, week_start)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE objective=VALUES(objective), start_date=VALUES(start_date),
               obstacles=VALUES(obstacles), actions=VALUES(actions), habits=VALUES(habits), week_start=VALUES(week_start)");
        $stmt->execute([$user['id'], $objective, $startDate, $obstacles, $actions, $habits, currentWeekStart()]);
        echo json_encode(['message' => 'Plan saved']);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(['message' => 'Database error']);
        error_log('Save plan failed: ' . $e->getMessage());
    }
    exit;
}

if ($request_uri === '/api/plan/progress' && $method == 'POST') {
    $user = requireStudent($secret_key);
    $input = validate_input($input, $SCHEMAS['planProgress']);
    $updates = is_array($input['actions'] ?? null) ? $input['actions'] : [];
    $studentNote = mb_substr(trim((string)($input['studentNote'] ?? '')), 0, 2000);
    $stmt = $pdo->prepare("SELECT actions FROM self_guided_plans WHERE student_id = ?");
    $stmt->execute([(int)$user['id']]);
    $row = $stmt->fetch();
    if (!$row) { http_response_code(404); echo json_encode(['message' => 'Plan not found']); exit; }
    $doneById = [];
    foreach ($updates as $update) if (isset($update['id'])) $doneById[(string)$update['id']] = !empty($update['done']);
    $actions = json_decode($row['actions'] ?? '[]', true) ?: [];
    foreach ($actions as &$action) {
        $id = (string)($action['id'] ?? '');
        if (array_key_exists($id, $doneById)) $action['done'] = $doneById[$id];
    }
    unset($action);
    $stmt = $pdo->prepare("UPDATE self_guided_plans SET actions = ?, student_note = ? WHERE student_id = ?");
    $stmt->execute([json_encode($actions), $studentNote, (int)$user['id']]);
    echo json_encode(['message' => 'Plan progress saved', 'actions' => $actions, 'studentNote' => $studentNote]);
    exit;
}

// 15. GOALS (Objectifs, in Mes outils)
if ($request_uri === '/api/goals' && $method == 'GET') {
    $user = requireStudentOrAdmin($secret_key);
    $studentId = resolveStudentId($user);
    $stmt = $pdo->prepare("SELECT * FROM goals WHERE student_id = ? ORDER BY created_at DESC");
    $stmt->execute([$studentId]);
    echo json_encode($stmt->fetchAll());
    exit;
}

if ($request_uri === '/api/goals' && $method == 'POST') {
    $user = requireStudent($secret_key);
    $input = validate_input($input, $SCHEMAS['goal']);
    $id = $input['id'] ?? null;
    $title = $input['title'] ?? '';
    $category = $input['category'] ?? null;
    $targetDate = $input['targetDate'] ?? null;
    $progress = $input['progress'] ?? 0;
    $status = $input['status'] ?? 'a_demarrer';
    $nextAction = $input['nextAction'] ?? null;

    try {
        if ($id) {
            $own = $pdo->prepare("SELECT id FROM goals WHERE id = ? AND student_id = ?");
            $own->execute([$id, $user['id']]);
            if (!$own->fetch()) {
                http_response_code(404);
                echo json_encode(['message' => 'Goal not found']);
                exit;
            }
            $stmt = $pdo->prepare("UPDATE goals SET title=?, category=?, target_date=?, progress=?, status=?, next_action=? WHERE id=? AND student_id=?");
            $stmt->execute([$title, $category, $targetDate, $progress, $status, $nextAction, $id, $user['id']]);
            echo json_encode(['id' => (int)$id, 'message' => 'Goal updated']);
        } else {
            $stmt = $pdo->prepare("INSERT INTO goals (student_id, title, category, target_date, progress, status, next_action) VALUES (?, ?, ?, ?, ?, ?, ?)");
            $stmt->execute([$user['id'], $title, $category, $targetDate, $progress, $status, $nextAction]);
            http_response_code(201);
            echo json_encode(['id' => $pdo->lastInsertId(), 'message' => 'Goal created']);
        }
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(['message' => 'Database error']);
        error_log('Save goal failed: ' . $e->getMessage());
    }
    exit;
}

if (preg_match('#^/api/goals/(\d+)$#', $request_uri, $matches) && $method == 'DELETE') {
    $user = requireStudent($secret_key);
    $stmt = $pdo->prepare("DELETE FROM goals WHERE id = ? AND student_id = ?");
    $stmt->execute([$matches[1], $user['id']]);
    if ($stmt->rowCount() === 0) {
        http_response_code(404);
        echo json_encode(['message' => 'Goal not found']);
        exit;
    }
    echo json_encode(['message' => 'Goal deleted']);
    exit;
}

// 16. REVISION SESSIONS (Suivi des révisions)
if ($request_uri === '/api/revisions' && $method == 'GET') {
    $user = requireStudentOrAdmin($secret_key);
    $studentId = resolveStudentId($user);
    $stmt = $pdo->prepare("SELECT * FROM revision_sessions WHERE student_id = ? ORDER BY session_date DESC");
    $stmt->execute([$studentId]);
    echo json_encode($stmt->fetchAll());
    exit;
}

if ($request_uri === '/api/revisions' && $method == 'POST') {
    $user = requireStudent($secret_key);
    $input = validate_input($input, $SCHEMAS['revision']);
    $id = $input['id'] ?? null;
    $subject = $input['subject'] ?? '';
    $chapter = $input['chapter'] ?? null;
    $durationMin = $input['durationMin'] ?? 0;
    $technique = $input['technique'] ?? null;
    $understanding = $input['understanding'] ?? 3;
    $startedAt = !empty($input['startedAt']) ? date('Y-m-d H:i:s', strtotime($input['startedAt'])) : null;
    $completed = !empty($input['completed']) ? 1 : 0;

    try {
        if ($id) {
            $stmt = $pdo->prepare("UPDATE revision_sessions SET subject=?, chapter=?, duration_min=?, technique=?, understanding=?, started_at=?, completed=?, completed_at=CASE WHEN ? THEN COALESCE(completed_at, NOW()) ELSE NULL END WHERE id=? AND student_id=?");
            $stmt->execute([$subject, $chapter, $durationMin, $technique, $understanding, $startedAt, $completed, $completed, $id, $user['id']]);
            if ($stmt->rowCount() === 0) { http_response_code(404); echo json_encode(['message' => 'Revision session not found']); exit; }
            echo json_encode(['id' => (int)$id, 'message' => 'Revision session updated']);
            exit;
        }
        $stmt = $pdo->prepare("INSERT INTO revision_sessions (student_id, subject, chapter, duration_min, technique, understanding, started_at, completed) VALUES (?, ?, ?, ?, ?, ?, NULL, 0)");
        $stmt->execute([$user['id'], $subject, $chapter, $durationMin, $technique, $understanding]);
        http_response_code(201);
        echo json_encode(['id' => $pdo->lastInsertId(), 'message' => 'Revision session created']);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(['message' => 'Database error']);
        error_log('Save revision failed: ' . $e->getMessage());
    }
    exit;
}

if (preg_match('#^/api/revisions/(\d+)$#', $request_uri, $matches) && $method == 'DELETE') {
    $user = requireStudent($secret_key);
    $stmt = $pdo->prepare("DELETE FROM revision_sessions WHERE id = ? AND student_id = ?");
    $stmt->execute([$matches[1], $user['id']]);
    if ($stmt->rowCount() === 0) {
        http_response_code(404);
        echo json_encode(['message' => 'Revision session not found']);
        exit;
    }
    echo json_encode(['message' => 'Revision session deleted']);
    exit;
}

// 17. HABITS (Habit tracker)
if ($request_uri === '/api/habits' && $method == 'GET') {
    $user = requireStudentOrAdmin($secret_key);
    $studentId = resolveStudentId($user);
    $stmt = $pdo->prepare("SELECT * FROM habits WHERE student_id = ? ORDER BY created_at ASC");
    $stmt->execute([$studentId]);
    $rows = $stmt->fetchAll();
    foreach ($rows as &$row) { $row['days'] = json_decode($row['days'] ?? '[]', true); }
    echo json_encode($rows);
    exit;
}

if ($request_uri === '/api/habits' && $method == 'POST') {
    $user = requireStudent($secret_key);
    $input = validate_input($input, $SCHEMAS['habit']);
    $id = $input['id'] ?? null;
    $name = $input['name'] ?? '';
    $days = json_encode($input['days'] ?? [false, false, false, false, false, false, false]);
    $weekStart = $input['weekStart'] ?? null;

    try {
        if ($id) {
            $own = $pdo->prepare("SELECT id FROM habits WHERE id = ? AND student_id = ?");
            $own->execute([$id, $user['id']]);
            if (!$own->fetch()) {
                http_response_code(404);
                echo json_encode(['message' => 'Habit not found']);
                exit;
            }
            $stmt = $pdo->prepare("UPDATE habits SET name=?, days=?, week_start=? WHERE id=? AND student_id=?");
            $stmt->execute([$name, $days, $weekStart, $id, $user['id']]);
            echo json_encode(['id' => (int)$id, 'message' => 'Habit updated']);
        } else {
            $stmt = $pdo->prepare("INSERT INTO habits (student_id, name, days, week_start) VALUES (?, ?, ?, ?)");
            $stmt->execute([$user['id'], $name, $days, $weekStart]);
            http_response_code(201);
            echo json_encode(['id' => $pdo->lastInsertId(), 'message' => 'Habit created']);
        }
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(['message' => 'Database error']);
        error_log('Save habit failed: ' . $e->getMessage());
    }
    exit;
}

if (preg_match('#^/api/habits/(\d+)$#', $request_uri, $matches) && $method == 'DELETE') {
    $user = requireStudent($secret_key);
    $stmt = $pdo->prepare("DELETE FROM habits WHERE id = ? AND student_id = ?");
    $stmt->execute([$matches[1], $user['id']]);
    if ($stmt->rowCount() === 0) {
        http_response_code(404);
        echo json_encode(['message' => 'Habit not found']);
        exit;
    }
    echo json_encode(['message' => 'Habit deleted']);
    exit;
}

// 19. CHECK-INS
if ($request_uri === '/api/checkins' && $method == 'GET') {
    $user = requireStudentOrAdmin($secret_key);
    $studentId = resolveStudentId($user);
    $stmt = $pdo->prepare("SELECT * FROM checkins WHERE student_id = ? ORDER BY created_at DESC");
    $stmt->execute([$studentId]);
    echo json_encode($stmt->fetchAll());
    exit;
}

if ($request_uri === '/api/checkins' && $method == 'POST') {
    $user = requireStudent($secret_key);
    $input = validate_input($input, $SCHEMAS['checkin']);
    $adherence = $input['adherence'] ?? null;
    $daysRespected = $input['daysRespected'] ?? null;
    $obstacle = $input['obstacle'] ?? null;
    $concentration = $input['concentration'] ?? null;
    $success = $input['success'] ?? null;
    $needsAdjustment = !empty($input['needsAdjustment']) ? 1 : 0;

    $stmt = $pdo->prepare("SELECT package FROM students WHERE id = ?");
    $stmt->execute([$user['id']]);
    $package = $stmt->fetch()['package'] ?? null;
    if (!in_array($package, ['boost', 'premium'], true)) {
        http_response_code(403); echo json_encode(['message' => 'Check-ins are only available with Boost or Premium']); exit;
    }
    if (!is_numeric($adherence) || (int)$adherence < 1 || (int)$adherence > 10 || !is_numeric($daysRespected) || (int)$daysRespected < 0 || (int)$daysRespected > 7 || !is_numeric($concentration) || (int)$concentration < 1 || (int)$concentration > 5) {
        http_response_code(400); echo json_encode(['message' => 'Invalid check-in values']); exit;
    }
    $stmt = $pdo->prepare("SELECT created_at FROM checkins WHERE student_id = ? ORDER BY created_at DESC");
    $stmt->execute([$user['id']]);
    $previous = $stmt->fetchAll();
    if ($package === 'boost' && count($previous) >= 1) {
        http_response_code(409); echo json_encode(['message' => 'Boost includes one check-in']); exit;
    }
    if ($package === 'premium' && count($previous) > 0 && time() - strtotime($previous[0]['created_at']) < 14 * 86400) {
        http_response_code(409); echo json_encode(['message' => 'The next check-in is available after 14 days']); exit;
    }

    try {
        $stmt = $pdo->prepare("INSERT INTO checkins (student_id, adherence, days_respected, obstacle, concentration, success, needs_adjustment) VALUES (?, ?, ?, ?, ?, ?, ?)");
        $stmt->execute([$user['id'], $adherence, $daysRespected, $obstacle, $concentration, $success, $needsAdjustment]);
        $newId = $pdo->lastInsertId();
        logActivity($pdo, $user, 'checkin_submitted', 'checkin', 'Check-in', ['adherence' => $adherence, 'daysRespected' => $daysRespected]);
        http_response_code(201);
        echo json_encode(['id' => $newId, 'message' => 'Check-in created']);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(['message' => 'Database error']);
        error_log('Save check-in failed: ' . $e->getMessage());
    }
    exit;
}

// 20. TIMETABLE (Mon planning)
if ($request_uri === '/api/timetable' && $method == 'GET') {
    $user = requireStudentOrAdmin($secret_key);
    $studentId = resolveStudentId($user);
    $stmt = $pdo->prepare("SELECT * FROM timetable_tasks WHERE student_id = ? AND (week_start = ? OR week_start IS NULL) ORDER BY created_at ASC");
    $stmt->execute([$studentId, currentWeekStart()]);
    echo json_encode($stmt->fetchAll());
    exit;
}

if ($request_uri === '/api/timetable' && $method == 'POST') {
    $user = requireStudent($secret_key);
    $input = validate_input($input, $SCHEMAS['timetable']);
    $id = $input['id'] ?? null;
    $subject = $input['subject'] ?? '';
    $topic = $input['topic'] ?? null;
    $technique = $input['technique'] ?? null;
    $day = $input['day'] ?? '';
    $startTime = $input['startTime'] ?? '';
    $endTime = $input['endTime'] ?? '';
    $completed = !empty($input['completed']) ? 1 : 0;

    try {
        if ($id) {
            $stmt = $pdo->prepare("UPDATE timetable_tasks SET subject=?, topic=?, technique=?, day=?, start_time=?, end_time=?, completed=?, completed_at=CASE WHEN ? THEN COALESCE(completed_at, NOW()) ELSE NULL END WHERE id=? AND student_id=? AND (week_start=? OR week_start IS NULL)");
            $stmt->execute([$subject, $topic, $technique, $day, $startTime, $endTime, $completed, $completed, $id, $user['id'], currentWeekStart()]);
            if ($stmt->rowCount() === 0) { http_response_code(404); echo json_encode(['message' => 'Timetable task not found']); exit; }
            echo json_encode(['id' => (int)$id, 'message' => 'Timetable task updated']);
            exit;
        }
        $stmt = $pdo->prepare("INSERT INTO timetable_tasks (student_id, subject, topic, technique, day, start_time, end_time, completed, week_start) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)");
        $stmt->execute([$user['id'], $subject, $topic, $technique, $day, $startTime, $endTime, currentWeekStart()]);
        http_response_code(201);
        echo json_encode(['id' => $pdo->lastInsertId(), 'message' => 'Timetable task created']);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(['message' => 'Database error']);
        error_log('Save timetable task failed: ' . $e->getMessage());
    }
    exit;
}

if (preg_match('#^/api/timetable/(\d+)$#', $request_uri, $matches) && $method == 'DELETE') {
    $user = requireStudent($secret_key);
    $stmt = $pdo->prepare("DELETE FROM timetable_tasks WHERE id = ? AND student_id = ? AND (week_start = ? OR week_start IS NULL)");
    $stmt->execute([$matches[1], $user['id'], currentWeekStart()]);
    if ($stmt->rowCount() === 0) {
        http_response_code(404);
        echo json_encode(['message' => 'Timetable task not found']);
        exit;
    }
    echo json_encode(['message' => 'Timetable task deleted']);
    exit;
}

// 21. UPLOAD (admin only) — ?kind=document (PDF/DOC/DOCX, default) or ?kind=video
// (MP4/WEBM/MOV). Files land under server-php/uploads/{documents,videos}/ and
// are served back as static files by Apache (see server-php/.htaccess), never
// re-entering this router.
if ($request_uri === '/api/upload' && $method == 'POST') {
    requireAdmin($secret_key);

    // Strict kind: anything other than document or video is refused, never silently defaulted.
    $kind = $_GET['kind'] ?? 'document';
    if ($kind !== 'document' && $kind !== 'video') {
        http_response_code(400);
        echo json_encode(['code' => 'VALIDATION_FAILED', 'message' => 'Type de téléversement inconnu.']);
        exit;
    }

    // Each kind has its own extension list, byte cap and content signature.
    $uploadTypes = $kind === 'video'
        ? ['mp4' => 'mp4', 'mov' => 'mp4', 'webm' => 'ebml']
        : ['pdf' => 'pdf', 'doc' => 'ole', 'docx' => 'zip'];
    $maxBytes = $kind === 'video' ? 500 * 1024 * 1024 : 20 * 1024 * 1024;

    // When the whole request is over post_max_size, PHP drops the file entirely: report it as too large.
    if (empty($_FILES) && (int)($_SERVER['CONTENT_LENGTH'] ?? 0) > ini_bytes((string)ini_get('post_max_size'))) {
        http_response_code(413);
        echo json_encode(['message' => 'Fichier trop volumineux']);
        exit;
    }

    $upload = $_FILES['file'] ?? null;
    if (!$upload || $upload['error'] === UPLOAD_ERR_NO_FILE) {
        http_response_code(400);
        echo json_encode(['message' => 'Aucun fichier sélectionné.']);
        exit;
    }
    if ($upload['error'] === UPLOAD_ERR_INI_SIZE || $upload['error'] === UPLOAD_ERR_FORM_SIZE || $upload['size'] > $maxBytes) {
        http_response_code(413);
        echo json_encode(['message' => 'Fichier trop volumineux']);
        exit;
    }
    if ($upload['error'] !== UPLOAD_ERR_OK || $upload['size'] === 0) {
        http_response_code(400);
        echo json_encode(['message' => 'Téléversement impossible']);
        exit;
    }

    $ext = strtolower(pathinfo($upload['name'], PATHINFO_EXTENSION));
    if (!isset($uploadTypes[$ext])) {
        http_response_code(415);
        echo json_encode(['message' => 'Type de fichier non autorisé']);
        exit;
    }

    // The first bytes must match the format the extension claims, so a renamed file is refused.
    $handle = fopen($upload['tmp_name'], 'rb');
    $header = $handle ? fread($handle, 16) : '';
    if ($handle) fclose($handle);
    if (!upload_signature_matches((string)$header, $uploadTypes[$ext])) {
        http_response_code(415);
        echo json_encode(['message' => 'Le contenu du fichier ne correspond pas à son extension.']);
        exit;
    }

    $subdir = $kind === 'video' ? 'videos' : 'documents';
    $uploadDir = __DIR__ . '/uploads/' . $subdir . '/';
    if (!is_dir($uploadDir) && !mkdir($uploadDir, 0755, true) && !is_dir($uploadDir)) {
        http_response_code(500);
        echo json_encode(['message' => 'Impossible de créer le dossier de destination']);
        exit;
    }

    $filename = $kind . '-' . time() . '-' . bin2hex(random_bytes(4)) . '.' . $ext;

    if (!move_uploaded_file($upload['tmp_name'], $uploadDir . $filename)) {
        http_response_code(500);
        echo json_encode(['message' => 'Échec de l\'upload']);
        exit;
    }

    http_response_code(201);
    echo json_encode([
        'message' => 'File uploaded',
        'url' => '/api/uploads/' . $subdir . '/' . $filename,
        'size' => $upload['size'],
    ]);
    exit;
}

// Converts a php.ini size such as "8M" or "2G" to bytes.
function ini_bytes(string $value): int {
    $value = trim($value);
    $number = (int)$value;
    switch (strtolower(substr($value, -1))) {
        case 'g': $number *= 1024;
        case 'm': $number *= 1024;
        case 'k': $number *= 1024;
    }
    return $number;
}

// First-bytes signature of each container format, as in server/index.js.
function upload_signature_matches(string $header, string $type): bool {
    switch ($type) {
        case 'pdf': return substr($header, 0, 5) === '%PDF-';
        case 'zip': return substr($header, 0, 4) === "\x50\x4b\x03\x04";
        case 'ole': return substr($header, 0, 8) === "\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1";
        case 'mp4': return substr($header, 4, 4) === 'ftyp';
        case 'ebml': return substr($header, 0, 4) === "\x1A\x45\xDF\xA3";
    }
    return false;
}

// 22. COURSE MODULES ("Mes contenus" — fixed 5 modules, admin attaches a video)
if ($request_uri === '/api/course-modules' && $method == 'GET') {
    $user = requireStudentOrAdmin($secret_key);
    // The admin content-management page requests the module catalogue without
    // selecting a student. Use 0 in that case so the LEFT JOIN simply returns
    // zero progress; student detail pages still pass their real studentId.
    $studentId = ($user['role'] ?? '') === 'student' ? (int)$user['id'] : (int)($_GET['studentId'] ?? 0);
    $stmt = $pdo->prepare("SELECT m.*, COALESCE(p.watched_seconds,0) watched_seconds, COALESCE(p.duration_seconds,0) duration_seconds, COALESCE(p.progress_percent,0) progress_percent, COALESCE(p.completed,0) completed FROM course_modules m LEFT JOIN course_module_progress p ON p.module_id=m.id AND p.student_id=? ORDER BY m.position ASC");
    $stmt->execute([$studentId]);
    $modules = $stmt->fetchAll();
    // Titles are visible to everyone; the video itself needs a paid package.
    if (!canUseLearningContent($user)) {
        $modules = array_map(function ($m) { $m['video_url'] = null; $m['video_source'] = null; return $m; }, $modules);
    }
    echo json_encode($modules);
    exit;
}

if (preg_match('#^/api/course-modules/(\d+)/progress$#', $request_uri, $matches) && $method == 'POST') {
    $user = requireStudent($secret_key);
    $input = validate_input($input, $SCHEMAS['courseProgress']);
    if (!canUseLearningContent($user)) {
        http_response_code(403);
        echo json_encode(['message' => 'Contenus réservés aux formules Mouwakaba']);
        exit;
    }
    $module = $pdo->prepare("SELECT id FROM course_modules WHERE id = ?");
    $module->execute([(int)$matches[1]]);
    if (!$module->fetch()) {
        http_response_code(404);
        echo json_encode(['message' => 'Module not found']);
        exit;
    }
    $watched = max(0, (int)($input['watchedSeconds'] ?? 0));
    $duration = max(0, (int)($input['durationSeconds'] ?? 0));
    $percent = $duration > 0 ? min(100, $watched / $duration * 100) : 0;
    $stmt = $pdo->prepare("INSERT INTO course_module_progress (student_id,module_id,watched_seconds,duration_seconds,progress_percent,completed) VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE watched_seconds=GREATEST(watched_seconds,VALUES(watched_seconds)), duration_seconds=GREATEST(duration_seconds,VALUES(duration_seconds)), progress_percent=GREATEST(progress_percent,VALUES(progress_percent)), completed=GREATEST(completed,VALUES(completed))");
    $stmt->execute([(int)$user['id'], (int)$matches[1], $watched, $duration, $percent, $percent >= 90 ? 1 : 0]);
    echo json_encode(['progressPercent' => $percent, 'completed' => $percent >= 90]);
    exit;
}

if (preg_match('#^/api/course-modules/(\d+)$#', $request_uri, $matches) && $method == 'POST') {
    requireAdmin($secret_key);
    $input = validate_input($input, $SCHEMAS['courseModuleVideo']);
    $id = $matches[1];
    $videoUrl = $input['videoUrl'] ?? null;
    $videoSource = in_array($input['videoSource'] ?? null, ['link', 'upload'], true) ? $input['videoSource'] : null;
    // An empty videoUrl clears the attached video entirely.
    if ($videoUrl === '') { $videoUrl = null; $videoSource = null; }

    try {
        $stmt = $pdo->prepare("UPDATE course_modules SET video_url = ?, video_source = ? WHERE id = ?");
        $stmt->execute([$videoUrl, $videoSource, $id]);
        echo json_encode(['id' => (int)$id, 'message' => 'Module updated']);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(['message' => 'Database error']);
        error_log('Update course module failed: ' . $e->getMessage());
    }
    exit;
}

// Admin creates a new module (title + description); slug is derived from the
// insert id so it stays unique without the admin having to pick one.
if ($request_uri === '/api/course-modules' && $method == 'POST') {
    requireAdmin($secret_key);
    $input = validate_input($input, $SCHEMAS['courseModule']);
    $title = trim($input['title'] ?? '');
    $description = $input['description'] ?? null;
    if ($title === '') {
        http_response_code(400);
        echo json_encode(['message' => 'Title required']);
        exit;
    }
    try {
        $maxPos = (int)$pdo->query("SELECT COALESCE(MAX(position), 0) FROM course_modules")->fetchColumn();
        $position = $maxPos + 1;
        $tempSlug = 'custom-' . time() . '-' . random_int(1000, 9999);
        $stmt = $pdo->prepare("INSERT INTO course_modules (slug, title, description, position) VALUES (?, ?, ?, ?)");
        $stmt->execute([$tempSlug, $title, $description, $position]);
        $id = $pdo->lastInsertId();
        $slug = 'custom-' . $id;
        $pdo->prepare("UPDATE course_modules SET slug = ? WHERE id = ?")->execute([$slug, $id]);
        http_response_code(201);
        echo json_encode([
            'id' => (int)$id, 'slug' => $slug, 'title' => $title, 'description' => $description,
            'position' => $position, 'video_url' => null, 'video_source' => null, 'message' => 'Module created',
        ]);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(['message' => 'Database error']);
        error_log('Create course module failed: ' . $e->getMessage());
    }
    exit;
}

if (preg_match('#^/api/course-modules/(\d+)/details$#', $request_uri, $matches) && $method == 'POST') {
    requireAdmin($secret_key);
    $input = validate_input($input, $SCHEMAS['courseModule']);
    $id = $matches[1];
    $title = trim($input['title'] ?? '');
    $description = $input['description'] ?? null;
    if ($title === '') {
        http_response_code(400);
        echo json_encode(['message' => 'Title required']);
        exit;
    }
    try {
        $stmt = $pdo->prepare("UPDATE course_modules SET title = ?, description = ? WHERE id = ?");
        $stmt->execute([$title, $description, $id]);
        echo json_encode(['id' => (int)$id, 'message' => 'Module updated']);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(['message' => 'Database error']);
        error_log('Update course module details failed: ' . $e->getMessage());
    }
    exit;
}

if (preg_match('#^/api/course-modules/(\d+)$#', $request_uri, $matches) && $method == 'DELETE') {
    requireAdmin($secret_key);
    $id = $matches[1];
    try {
        $pdo->prepare("DELETE FROM course_modules WHERE id = ?")->execute([$id]);
        echo json_encode(['message' => 'Module deleted']);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(['message' => 'Database error']);
        error_log('Delete course module failed: ' . $e->getMessage());
    }
    exit;
}

// 23. RESOURCES — write side (admin only; GET is public to any authenticated user, see section 11 above)
if ($request_uri === '/api/resources' && $method == 'POST') {
    requireAdmin($secret_key);
    $input = validate_input($input, $SCHEMAS['resource']);
    $title = $input['title'] ?? '';
    $type = $input['type'] ?? 'summary';
    $url = $input['url'] ?? '';
    $subject = $input['subject'] ?? '';
    $fileSize = $input['fileSize'] ?? null;
    $iconName = $input['iconName'] ?? null;

    try {
        $stmt = $pdo->prepare("INSERT INTO resources (title, type, url, subject, file_size, icon_name) VALUES (?, ?, ?, ?, ?, ?)");
        $stmt->execute([$title, $type, $url, $subject, $fileSize, $iconName]);
        http_response_code(201);
        echo json_encode(['id' => $pdo->lastInsertId(), 'message' => 'Resource created']);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(['message' => 'Database error']);
        error_log('Save resource failed: ' . $e->getMessage());
    }
    exit;
}

if (preg_match('#^/api/resources/(\d+)$#', $request_uri, $matches) && $method == 'DELETE') {
    requireAdmin($secret_key);
    $stmt = $pdo->prepare("DELETE FROM resources WHERE id = ?");
    $stmt->execute([$matches[1]]);
    echo json_encode(['message' => 'Resource deleted']);
    exit;
}

// 24. COACHING SESSIONS — appointments filtered to category='coaching'.
// Student sees only their own; admin sees all (or one student via ?studentId=).
if ($request_uri === '/api/coaching-sessions' && $method == 'GET') {
    $user = requireStudentOrAdmin($secret_key);
    if (($user['role'] ?? '') === 'student') {
        $stmt = $pdo->prepare("SELECT a.* FROM appointments a WHERE a.category = 'coaching' AND a.student_id = ? ORDER BY a.date DESC");
        $stmt->execute([$user['id']]);
    } elseif (isset($_GET['studentId']) && $_GET['studentId'] !== '') {
        $stmt = $pdo->prepare("SELECT a.*, s.name AS student_full_name FROM appointments a LEFT JOIN students s ON a.student_id = s.id WHERE a.category = 'coaching' AND a.student_id = ? ORDER BY a.date DESC");
        $stmt->execute([(int)$_GET['studentId']]);
    } else {
        $stmt = $pdo->query("SELECT a.*, s.name AS student_full_name FROM appointments a LEFT JOIN students s ON a.student_id = s.id WHERE a.category = 'coaching' ORDER BY a.date DESC");
    }
    echo json_encode($stmt->fetchAll());
    exit;
}

// 25. ADMIN CROSS-STUDENT OVERVIEWS (Plans, Check-ins, Progression)
if ($request_uri === '/api/admin/plans' && $method == 'GET') {
    requireAdmin($secret_key);
    $stmt = $pdo->query("SELECT s.id AS student_id, s.name, s.username, p.objective, p.start_date, p.obstacles, p.student_note, p.actions, p.habits, p.updated_at
        FROM students s LEFT JOIN self_guided_plans p ON p.student_id = s.id
        WHERE s.status = 'active' ORDER BY s.name ASC");
    echo json_encode($stmt->fetchAll());
    exit;
}

if (preg_match('#^/api/admin/plans/(\d+)$#', $request_uri, $matches) && $method == 'POST') {
    $admin = requireAdmin($secret_key);
    $input = validate_input($input, $SCHEMAS['adminPlan']);
    $studentId = (int)$matches[1];
    $objective = trim((string)($input['objective'] ?? ''));
    $actions = $input['actions'] ?? [];
    if ($objective === '' || !is_array($actions) || count($actions) === 0) {
        http_response_code(400); echo json_encode(['message' => 'Objective and at least one action are required']); exit;
    }
    $stmt = $pdo->prepare("SELECT name FROM students WHERE id = ? AND package IN ('boost', 'premium')");
    $stmt->execute([$studentId]);
    $student = $stmt->fetch();
    if (!$student) { http_response_code(403); echo json_encode(['message' => 'A Boost or Premium package is required']); exit; }
    $stmt = $pdo->prepare("INSERT INTO self_guided_plans (student_id, objective, start_date, obstacles, actions, habits, week_start) VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE objective=VALUES(objective), start_date=VALUES(start_date), obstacles=VALUES(obstacles), actions=VALUES(actions), habits=VALUES(habits), week_start=VALUES(week_start)");
    $stmt->execute([$studentId, $objective, $input['startDate'] ?: null, $input['obstacles'] ?: null, json_encode($actions), json_encode($input['habits'] ?? []), currentWeekStart()]);
    logActivity($pdo, $admin, 'plan_saved', 'plan', $student['name'], ['studentId' => $studentId]);
    echo json_encode(['message' => 'Plan saved']); exit;
}

if ($request_uri === '/api/admin/checkins' && $method == 'GET') {
    requireAdmin($secret_key);
    $stmt = $pdo->query("SELECT c.*, s.name, s.username FROM checkins c JOIN students s ON c.student_id = s.id ORDER BY c.created_at DESC LIMIT 200");
    echo json_encode($stmt->fetchAll());
    exit;
}

if ($request_uri === '/api/admin/progress-overview' && $method == 'GET') {
    requireAdmin($secret_key);

    $students = $pdo->query("SELECT id, name, username, package FROM students WHERE status = 'active'")->fetchAll();

    $plans = [];
    foreach ($pdo->query("SELECT student_id, actions FROM self_guided_plans") as $row) {
        $actions = json_decode($row['actions'] ?? '[]', true) ?: [];
        $plans[$row['student_id']] = ['total' => count($actions), 'done' => count(array_filter($actions, fn($a) => !empty($a['done'])))];
    }

    $goals = [];
    foreach ($pdo->query("SELECT student_id, COUNT(*) AS total, SUM(status = 'atteint') AS atteints FROM goals GROUP BY student_id") as $row) {
        $goals[$row['student_id']] = ['total' => (int)$row['total'], 'atteints' => (int)$row['atteints']];
    }

    $revisions = [];
    foreach ($pdo->query("SELECT student_id, COUNT(*) AS recent, COALESCE(SUM(duration_min), 0) AS focused_minutes FROM revision_sessions WHERE completed = TRUE AND COALESCE(completed_at, session_date) > (NOW() - INTERVAL 7 DAY) GROUP BY student_id") as $row) {
        $revisions[$row['student_id']] = ['count' => (int)$row['recent'], 'minutes' => (int)$row['focused_minutes']];
    }

    $planning = [];
    foreach ($pdo->query("SELECT student_id, COUNT(*) AS recent FROM timetable_tasks WHERE completed = TRUE AND completed_at > (NOW() - INTERVAL 7 DAY) GROUP BY student_id") as $row) {
        $planning[$row['student_id']] = (int)$row['recent'];
    }

    $activeDays = [];
    $activeDaySql = "SELECT student_id, COUNT(DISTINCT activity_date) AS active_days FROM (
        SELECT student_id, DATE(COALESCE(completed_at, session_date)) AS activity_date
        FROM revision_sessions WHERE completed = TRUE AND COALESCE(completed_at, session_date) > (NOW() - INTERVAL 7 DAY)
        UNION ALL
        SELECT student_id, DATE(completed_at) AS activity_date
        FROM timetable_tasks WHERE completed = TRUE AND completed_at > (NOW() - INTERVAL 7 DAY)
    ) activity GROUP BY student_id";
    foreach ($pdo->query($activeDaySql) as $row) {
        $activeDays[$row['student_id']] = (int)$row['active_days'];
    }

    $habits = [];
    foreach ($pdo->query("SELECT student_id, days FROM habits") as $row) {
        $daysDone = count(array_filter(json_decode($row['days'] ?? '[]', true) ?: []));
        if (!isset($habits[$row['student_id']])) $habits[$row['student_id']] = ['count' => 0, 'daysDone' => 0];
        $habits[$row['student_id']]['count']++;
        $habits[$row['student_id']]['daysDone'] += $daysDone;
    }

    $overview = array_map(function ($s) use ($plans, $goals, $revisions, $planning, $activeDays, $habits) {
        $id = $s['id'];
        $plan = $plans[$id] ?? ['total' => 0, 'done' => 0];
        $goal = $goals[$id] ?? ['total' => 0, 'atteints' => 0];
        $habit = $habits[$id] ?? ['count' => 0, 'daysDone' => 0];
        $revision = $revisions[$id] ?? ['count' => 0, 'minutes' => 0];
        return [
            'studentId' => (int)$id,
            'name' => $s['name'],
            'username' => $s['username'],
            'package' => $s['package'],
            'planActionsTotal' => $plan['total'],
            'planActionsDone' => $plan['done'],
            'goalsTotal' => $goal['total'],
            'goalsAtteints' => $goal['atteints'],
            'revisionsLast7d' => $revision['count'],
            'focusedMinutesLast7d' => $revision['minutes'],
            'planningCompletedLast7d' => $planning[$id] ?? 0,
            'activeDaysLast7d' => $activeDays[$id] ?? 0,
            'habitCount' => $habit['count'],
            'habitConsistencyPct' => $habit['count'] > 0 ? round(($habit['daysDone'] / ($habit['count'] * 7)) * 100) : null,
        ];
    }, $students);

    echo json_encode($overview);
    exit;
}

// 26. FEEDBACK — coach/admin messages to a student
if ($request_uri === '/api/feedback' && $method == 'GET') {
    $user = requireStudentOrAdmin($secret_key);
    $studentId = resolveStudentId($user);
    $stmt = $pdo->prepare("SELECT * FROM feedback WHERE student_id = ? ORDER BY created_at DESC");
    $stmt->execute([$studentId]);
    echo json_encode($stmt->fetchAll());
    exit;
}

if ($request_uri === '/api/feedback' && $method == 'POST') {
    $admin = requireAdmin($secret_key);
    $input = validate_input($input, $SCHEMAS['feedback']);
    $studentId = $input['studentId'] ?? null;
    $message = trim($input['message'] ?? '');
    $appointmentId = $input['appointmentId'] ?? null;
    $checkinId = $input['checkinId'] ?? null;

    if (!$studentId || $message === '') {
        http_response_code(400);
        echo json_encode(['message' => 'studentId and message are required']);
        exit;
    }

    $stmt = $pdo->prepare("SELECT name FROM students WHERE id = ?");
    $stmt->execute([$studentId]);
    $studentName = $stmt->fetch()['name'] ?? null;
    if (!$studentName) {
        http_response_code(404);
        echo json_encode(['message' => 'Student not found']);
        exit;
    }

    if ($appointmentId) {
        $stmt = $pdo->prepare("SELECT id FROM appointments WHERE id = ? AND student_id = ?");
        $stmt->execute([$appointmentId, $studentId]);
        if (!$stmt->fetch()) {
            http_response_code(400);
            echo json_encode(['message' => 'Appointment does not belong to this student']);
            exit;
        }
    }

    if ($checkinId) {
        $stmt = $pdo->prepare("SELECT id FROM checkins WHERE id = ? AND student_id = ?");
        $stmt->execute([$checkinId, $studentId]);
        if (!$stmt->fetch()) {
            http_response_code(400);
            echo json_encode(['message' => 'Check-in does not belong to this student']);
            exit;
        }
    }

    $stmt = $pdo->prepare("SELECT username FROM users WHERE id = ?");
    $stmt->execute([$admin['id']]);
    $authorName = $stmt->fetch()['username'] ?? 'Admin';

    try {
        $pdo->beginTransaction();
        $stmt = $pdo->prepare("INSERT INTO feedback (student_id, appointment_id, checkin_id, message, author_name) VALUES (?, ?, ?, ?, ?)");
        $stmt->execute([$studentId, $appointmentId ?: null, $checkinId ?: null, $message, $authorName]);
        $newId = $pdo->lastInsertId();
        $stmt = $pdo->prepare("INSERT INTO notifications (student_id, title, message) VALUES (?, ?, ?)");
        $stmt->execute([$studentId, 'Nouveau feedback de votre coach', mb_substr($message, 0, 500)]);
        $pdo->commit();
        logActivity($pdo, $admin, 'feedback_sent', 'feedback', $studentName, ['checkinId' => $checkinId ?: null, 'message' => mb_substr($message, 0, 120)]);
        http_response_code(201);
        echo json_encode(['id' => $newId, 'message' => 'Feedback sent']);
    } catch (PDOException $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        http_response_code(500);
        echo json_encode(['message' => 'Database error']);
        error_log('Save feedback failed: ' . $e->getMessage());
    }
    exit;
}

if ($request_uri === '/api/admin/feedback' && $method == 'GET') {
    requireAdmin($secret_key);
    $stmt = $pdo->query("SELECT f.*, s.name, s.username FROM feedback f JOIN students s ON f.student_id = s.id ORDER BY f.created_at DESC LIMIT 200");
    echo json_encode($stmt->fetchAll());
    exit;
}

// 27. COLLECTIVE SESSIONS (Sessions collectives)
if ($request_uri === '/api/collective-sessions' && $method == 'GET') {
    $user = requireAuth($secret_key);
    if (($user['role'] ?? '') === 'student') {
        $stmt = $pdo->prepare("SELECT cs.*,
                (SELECT COUNT(*) FROM collective_session_registrations r WHERE r.session_id = cs.id) AS registered_count,
                EXISTS(SELECT 1 FROM collective_session_registrations r WHERE r.session_id = cs.id AND r.student_id = ?) AS my_registration
            FROM collective_sessions cs WHERE cs.status != 'cancelled' ORDER BY cs.date ASC");
        $stmt->execute([$user['id']]);
    } else {
        $stmt = $pdo->query("SELECT cs.*,
                (SELECT COUNT(*) FROM collective_session_registrations r WHERE r.session_id = cs.id) AS registered_count
            FROM collective_sessions cs ORDER BY cs.date ASC");
    }
    echo json_encode($stmt->fetchAll());
    exit;
}

if ($request_uri === '/api/collective-sessions' && $method == 'POST') {
    $admin = requireAdmin($secret_key);
    $input = validate_input($input, $SCHEMAS['collectiveSession']);
    $id = $input['id'] ?? null;
    $title = $input['title'] ?? '';
    $description = $input['description'] ?? null;
    $date = $input['date'] ?? '';
    $time = $input['time'] ?? '';
    $capacity = $input['capacity'] ?? null;
    $meetingLink = $input['meetingLink'] ?? null;
    $status = $input['status'] ?? 'scheduled';

    try {
        if ($id) {
            $stmt = $pdo->prepare("UPDATE collective_sessions SET title=?, description=?, date=?, time=?, capacity=?, meeting_link=?, status=? WHERE id=?");
            $stmt->execute([$title, $description, $date, $time, $capacity ?: null, $meetingLink, $status, $id]);
            echo json_encode(['id' => (int)$id, 'message' => 'Session updated']);
        } else {
            $stmt = $pdo->prepare("INSERT INTO collective_sessions (title, description, date, time, capacity, meeting_link, status) VALUES (?, ?, ?, ?, ?, ?, ?)");
            $stmt->execute([$title, $description, $date, $time, $capacity ?: null, $meetingLink, $status]);
            $newId = $pdo->lastInsertId();
            logActivity($pdo, $admin, 'collective_session_created', 'collective_session', $title, ['date' => $date, 'time' => $time]);
            http_response_code(201);
            echo json_encode(['id' => $newId, 'message' => 'Session created']);
        }
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(['message' => 'Database error']);
        error_log('Save collective session failed: ' . $e->getMessage());
    }
    exit;
}

if (preg_match('#^/api/collective-sessions/(\d+)$#', $request_uri, $matches) && $method == 'DELETE') {
    requireAdmin($secret_key);
    $stmt = $pdo->prepare("DELETE FROM collective_sessions WHERE id = ?");
    $stmt->execute([$matches[1]]);
    echo json_encode(['message' => 'Session deleted']);
    exit;
}

if (preg_match('#^/api/collective-sessions/(\d+)/registrations$#', $request_uri, $matches) && $method == 'GET') {
    requireAdmin($secret_key);
    $stmt = $pdo->prepare("SELECT r.*, s.name, s.username FROM collective_session_registrations r JOIN students s ON r.student_id = s.id WHERE r.session_id = ? ORDER BY r.registered_at ASC");
    $stmt->execute([$matches[1]]);
    echo json_encode($stmt->fetchAll());
    exit;
}

if (preg_match('#^/api/collective-sessions/(\d+)/register$#', $request_uri, $matches) && $method == 'POST') {
    $user = requireStudent($secret_key);
    $sessionId = (int)$matches[1];

    $stmt = $pdo->prepare("SELECT package FROM students WHERE id = ?");
    $stmt->execute([$user['id']]);
    $package = $stmt->fetch()['package'] ?? null;
    if (!in_array($package, ['essentiel', 'boost', 'premium'], true)) {
        http_response_code(403); echo json_encode(['message' => 'An active Mouwakaba package is required']); exit;
    }

    $stmt = $pdo->prepare("SELECT capacity, (SELECT COUNT(*) FROM collective_session_registrations WHERE session_id = ?) AS registered FROM collective_sessions WHERE id = ?");
    $stmt->execute([$sessionId, $sessionId]);
    $session = $stmt->fetch();
    if (!$session) {
        http_response_code(404);
        echo json_encode(['message' => 'Session not found']);
        exit;
    }
    if ($session['capacity'] !== null && (int)$session['registered'] >= (int)$session['capacity']) {
        http_response_code(400);
        echo json_encode(['message' => 'Session complète']);
        exit;
    }

    try {
        $stmt = $pdo->prepare("INSERT INTO collective_session_registrations (session_id, student_id) VALUES (?, ?)");
        $stmt->execute([$sessionId, $user['id']]);
        http_response_code(201);
        echo json_encode(['message' => 'Registered']);
    } catch (PDOException $e) {
        if ($e->getCode() === '23000') {
            echo json_encode(['message' => 'Already registered']);
        } else {
            http_response_code(500);
            echo json_encode(['message' => 'Database error']);
            error_log('Register for collective session failed: ' . $e->getMessage());
        }
    }
    exit;
}

if (preg_match('#^/api/collective-sessions/(\d+)/register$#', $request_uri, $matches) && $method == 'DELETE') {
    $user = requireStudent($secret_key);
    $stmt = $pdo->prepare("DELETE FROM collective_session_registrations WHERE session_id = ? AND student_id = ?");
    $stmt->execute([$matches[1], $user['id']]);
    echo json_encode(['message' => 'Unregistered']);
    exit;
}

if (preg_match('#^/api/collective-sessions/(\d+)/attendance$#', $request_uri, $matches) && $method == 'POST') {
    requireAdmin($secret_key);
    $input = validate_input($input, $SCHEMAS['attendance']);
    $studentId = $input['studentId'] ?? null;
    $attended = array_key_exists('attended', $input) ? (bool)$input['attended'] : null;
    if (!$studentId) {
        http_response_code(400);
        echo json_encode(['message' => 'studentId required']);
        exit;
    }
    $stmt = $pdo->prepare("UPDATE collective_session_registrations SET attended = ? WHERE session_id = ? AND student_id = ?");
    $stmt->execute([$attended, $matches[1], $studentId]);
    echo json_encode(['message' => 'Attendance updated']);
    exit;
}

// 404
http_response_code(404);
echo json_encode(['message' => 'Not Found']);
?>
