<?php
/**
 * Authentication & Security Helper
 * Handles session protection, CSRF validation, rate limiting, and RBAC
 */

require_once __DIR__ . '/../config/database.php';
require_once __DIR__ . '/response.php';

function initSecureSession() {
    if (session_status() === PHP_SESSION_NONE) {
        $isSecure = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || (isset($_SERVER['SERVER_PORT']) && $_SERVER['SERVER_PORT'] == 443);

        session_set_cookie_params([
            'lifetime' => 0,
            'path'     => '/',
            'domain'   => '',
            'secure'   => $isSecure,
            'httponly' => true,
            'samesite' => 'Lax'
        ]);

        session_start();
    }
}

function generateCsrfToken() {
    initSecureSession();
    if (empty($_SESSION['csrf_token'])) {
        $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
    }
    return $_SESSION['csrf_token'];
}

function verifyCsrfToken($token = null) {
    initSecureSession();
    if ($token === null) {
        $token = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? $_POST['csrf_token'] ?? '';
    }

    if (empty($_SESSION['csrf_token']) || empty($token) || !hash_equals($_SESSION['csrf_token'], $token)) {
        jsonResponse(false, 'Validasi keamanan CSRF token tidak valid atau telah kedaluwarsa.', null, 403);
    }
    return true;
}

function getClientIp() {
    return $_SERVER['REMOTE_ADDR'] ?? '127.0.0.1';
}

function checkRateLimit($action = 'login', $maxAttempts = 5, $decayMinutes = 15) {
    if ($action !== 'login') {
        return;
    }

    $ip = getClientIp();
    $windowSeconds = $decayMinutes * 60;
    $now = time();
    try {
        $db = getDB();
    } catch (\Throwable $e) {
        error_log('[Login Rate Limit Unavailable] ' . $e->getMessage());
        return;
    }

    try {
    $db->prepare('INSERT INTO login_rate_limits (ip_address, attempts, window_started_at, locked_until) VALUES (?, 0, ?, 0) ON DUPLICATE KEY UPDATE ip_address = VALUES(ip_address)')->execute([$ip, $now]);
    $stmt = $db->prepare('SELECT attempts, window_started_at, locked_until FROM login_rate_limits WHERE ip_address = ?');
    $stmt->execute([$ip]);
    $limit = $stmt->fetch();

    if ((int)$limit['locked_until'] > $now) {
        $remaining = ceil(((int)$limit['locked_until'] - $now) / 60);
        jsonResponse(false, "Terlalu banyak percobaan. Akses dibatasi selama {$remaining} menit ke depan demi keamanan.", null, 429);
    }

    if (($now - (int)$limit['window_started_at']) >= $windowSeconds) {
        $db->prepare('UPDATE login_rate_limits SET attempts = 0, window_started_at = ?, locked_until = 0 WHERE ip_address = ?')->execute([$now, $ip]);
        return;
    }

    if ((int)$limit['attempts'] >= $maxAttempts) {
        $lockedUntil = $now + $windowSeconds;
        $db->prepare('UPDATE login_rate_limits SET locked_until = ? WHERE ip_address = ?')->execute([$lockedUntil, $ip]);
        jsonResponse(false, "Batas percobaan login terlampaui. Sistem terkunci selama {$decayMinutes} menit.", null, 429);
    }
    } catch (\PDOException $e) {
        error_log('[Login Rate Limit Unavailable] ' . $e->getMessage());
    }
}

function resetRateLimit($action = 'login') {
    if ($action === 'login') {
        try {
            getDB()->prepare('DELETE FROM login_rate_limits WHERE ip_address = ?')->execute([getClientIp()]);
        } catch (\PDOException $e) {
            error_log('[Login Rate Limit Reset Failed] ' . $e->getMessage());
        }
    }
}

function recordFailedLogin($maxAttempts = 5, $decayMinutes = 15) {
    $ip = getClientIp();
    $now = time();
    $windowSeconds = $decayMinutes * 60;
    try {
        $db = getDB();
    } catch (\Throwable $e) {
        error_log('[Login Rate Limit Unavailable] ' . $e->getMessage());
        return;
    }
    $db->beginTransaction();
    try {
        $db->prepare('INSERT INTO login_rate_limits (ip_address, attempts, window_started_at, locked_until) VALUES (?, 0, ?, 0) ON DUPLICATE KEY UPDATE ip_address = VALUES(ip_address)')->execute([$ip, $now]);
        $stmt = $db->prepare('SELECT attempts, window_started_at FROM login_rate_limits WHERE ip_address = ? FOR UPDATE');
        $stmt->execute([$ip]);
        $limit = $stmt->fetch();
        if (!$limit || ($now - (int)$limit['window_started_at']) >= $windowSeconds) {
            $db->prepare('UPDATE login_rate_limits SET attempts = 1, window_started_at = ?, locked_until = 0 WHERE ip_address = ?')->execute([$now, $ip]);
        } else {
            $attempts = (int)$limit['attempts'] + 1;
            $lockedUntil = $attempts >= $maxAttempts ? $now + $windowSeconds : 0;
            $db->prepare('UPDATE login_rate_limits SET attempts = ?, locked_until = ? WHERE ip_address = ?')->execute([$attempts, $lockedUntil, $ip]);
        }
        $db->commit();
    } catch (\Throwable $e) {
        $db->rollBack();
        error_log('[Login Rate Limit Update Failed] ' . $e->getMessage());
    }
}

function requireAuth() {
    initSecureSession();
    if (empty($_SESSION['user_id'])) {
        jsonResponse(false, 'Sesi Anda telah berakhir atau belum terautentikasi. Silakan masuk kembali.', null, 401);
    }
    return $_SESSION['user_id'];
}

function requireRole($allowedRoles = ['super_admin']) {
    $userId = requireAuth();
    $userRole = $_SESSION['user_role'] ?? '';

    if (!in_array($userRole, (array)$allowedRoles)) {
        jsonResponse(false, 'Anda tidak memiliki hak akses (permission) untuk menjalankan tindakan ini.', null, 403);
    }
    return $userId;
}

function logActivity($action, $description, $details = null) {
    try {
        $db = getDB();
        $userId = $_SESSION['user_id'] ?? null;
        $ip = getClientIp();
        $userAgent = substr($_SERVER['HTTP_USER_AGENT'] ?? 'Unknown', 0, 255);
        $detailsJson = $details ? json_encode($details, JSON_UNESCAPED_UNICODE) : null;

        $stmt = $db->prepare("INSERT INTO activity_logs (user_id, action, description, details, ip_address, user_agent) VALUES (?, ?, ?, ?, ?, ?)");
        $stmt->execute([$userId, $action, $description, $detailsJson, $ip, $userAgent]);
    } catch (\Exception $e) {
        error_log("[LogActivity Failed] " . $e->getMessage());
    }
}
