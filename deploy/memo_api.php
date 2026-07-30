<?php
header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Headers: Authorization, Content-Type');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

if (!in_array($_SERVER['REQUEST_METHOD'], ['GET', 'POST'])) {
    http_response_code(405);
    echo json_encode(['error' => 'Method not allowed']);
    exit;
}

// ユーザーID取得（クエリパラメータまたはPOSTボディから）
$userId = null;
if (isset($_GET['uid'])) {
    $userId = $_GET['uid'];
}
if (!$userId) {
    $body = json_decode(file_get_contents('php://input'), true);
    if (isset($body['uid'])) {
        $userId = $body['uid'];
    }
}

if (!$userId || strlen($userId) < 5) {
    http_response_code(401);
    echo json_encode(['error' => 'Unauthorized']);
    exit;
}

// DB初期化
try {
    $db = new PDO('sqlite:' . __DIR__ . '/memo.db');
    $db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $db->exec('CREATE TABLE IF NOT EXISTS memos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        year INTEGER NOT NULL,
        month INTEGER NOT NULL,
        memo TEXT DEFAULT "",
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, year, month)
    )');
} catch (Exception $e) {
    http_response_code(500);
    echo json_encode(['error' => 'Internal server error']);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $year = intval($_GET['year'] ?? 0);
    $month = intval($_GET['month'] ?? 0);
    if (!$year || !$month) {
        http_response_code(400);
        echo json_encode(['error' => 'Missing parameters']);
        exit;
    }
    $stmt = $db->prepare('SELECT memo FROM memos WHERE user_id = ? AND year = ? AND month = ?');
    $stmt->execute([$userId, $year, $month]);
    $row = $stmt->fetch(PDO::FETCH_ASSOC);
    echo json_encode(['memo' => $row ? $row['memo'] : '']);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    if (!$body) {
        $body = json_decode(file_get_contents('php://input'), true);
    }
    $year = intval($body['year'] ?? 0);
    $month = intval($body['month'] ?? 0);
    $memo = $body['memo'] ?? '';
    if (!$year || !$month) {
        http_response_code(400);
        echo json_encode(['error' => 'Missing parameters']);
        exit;
    }
    $stmt = $db->prepare('INSERT INTO memos (user_id, year, month, memo, updated_at)
        VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(user_id, year, month)
        DO UPDATE SET memo = excluded.memo, updated_at = CURRENT_TIMESTAMP');
    $stmt->execute([$userId, $year, $month, $memo]);
    echo json_encode(['success' => true]);
    exit;
}
