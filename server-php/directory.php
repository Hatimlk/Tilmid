<?php
$confidence = "JSON_UNQUOTE(JSON_EXTRACT(i.payload,'$.quality.confidence'))";
if ($method === 'GET' && in_array($request_uri, ['/api/directory/published','/api/admin/directory'], true)) {
    header('Cache-Control: no-store');
    $adminView = $request_uri === '/api/admin/directory';
    if ($adminView) requireAdmin($secret_key);
    $where = $adminView ? '' : ' WHERE r.verified_at IS NOT NULL';
    // Visitors get published values only: never the payload, quality notes or sources.
    $sql = $adminView
        ? "SELECT r.slug,r.patch,DATE_FORMAT(r.verified_at,'%Y-%m-%d') AS verifiedAt,r.original_bacs,r.note,s.title,s.domains FROM directory_reviews r JOIN directory_schools s ON s.slug=r.slug ORDER BY s.title"
        : "SELECT s.slug,r.patch,DATE_FORMAT(r.verified_at,'%Y-%m-%d') AS verifiedAt,i.additions FROM directory_schools s LEFT JOIN directory_reviews r ON r.slug=s.slug AND r.verified_at IS NOT NULL LEFT JOIN directory_imports i ON i.slug=s.slug AND i.published_at IS NOT NULL WHERE r.slug IS NOT NULL OR i.slug IS NOT NULL ORDER BY s.title";
    $rows = $pdo->query($sql)->fetchAll(PDO::FETCH_ASSOC);
    $scores = [];
    foreach ($pdo->query('SELECT r.slug,t.campus,t.year,t.score FROM directory_thresholds t JOIN directory_reviews r ON r.slug=t.slug'.$where) as $t) {
        $scores[$t['slug']][] = ['campus'=>$t['campus'],'year'=>(int)$t['year'],'score'=>(float)$t['score'],'status'=>'preselection'];
    }
    foreach ($rows as &$row) {
        $row['patch'] = json_decode($row['patch'] ?? '{}');
        if (!$adminView) {
            unset($row['patch']->sources);
            if ($row['additions'] === null) unset($row['additions']);
            else $row['additions'] = json_decode($row['additions']);
        }
        $row['thresholds'] = $scores[$row['slug']] ?? [];
        if ($adminView) {
            $row['originalBacs'] = json_decode($row['original_bacs']);
            unset($row['original_bacs']);
            $row['domains'] = json_decode($row['domains']);
        }
    }
    echo json_encode($rows);
    exit;
}
if ($method === 'GET' && $request_uri === '/api/admin/directory/imports') {
    header('Cache-Control: no-store');
    requireAdmin($secret_key);
    echo json_encode($pdo->query("SELECT i.slug,s.title,".$confidence." AS confidence,DATE_FORMAT(i.published_at,'%Y-%m-%d') AS publishedAt FROM directory_imports i JOIN directory_schools s ON s.slug=i.slug ORDER BY s.title")->fetchAll(PDO::FETCH_ASSOC));
    exit;
}
if ($method === 'GET' && preg_match('~^/api/admin/directory/imports/([a-z0-9-]+)$~D',$request_uri,$matches)) {
    header('Cache-Control: no-store');
    requireAdmin($secret_key);
    $stmt = $pdo->prepare("SELECT i.slug,s.title,i.payload,i.differences,DATE_FORMAT(i.published_at,'%Y-%m-%d') AS publishedAt FROM directory_imports i JOIN directory_schools s ON s.slug=i.slug WHERE i.slug=?");
    $stmt->execute([$matches[1]]);
    $row = $stmt->fetch(PDO::FETCH_ASSOC);
    if (!$row) { http_response_code(404); exit; }
    $row['payload'] = json_decode($row['payload']);
    $row['differences'] = json_decode($row['differences']);
    echo json_encode($row);
    exit;
}
if ($method === 'POST' && preg_match('~^/api/admin/directory/imports/([a-z0-9-]+)/publish$~D',$request_uri,$matches)) {
    $admin = requireAdmin($secret_key);
    if (($input['confirmed'] ?? false) !== true) { http_response_code(400); exit; }
    $stmt = $pdo->prepare('UPDATE directory_imports i SET i.published_at=UTC_TIMESTAMP(), i.published_by=? WHERE i.slug=? AND i.published_at IS NULL AND (?=1 OR '.$confidence."<>'faible')");
    $stmt->execute([$admin['id'],$matches[1],($input['acceptLowConfidence'] ?? false) === true ? 1 : 0]);
    if (!$stmt->rowCount()) { http_response_code(409); exit; }
    echo json_encode(['published'=>true]);
    exit;
}
if ($method === 'POST' && preg_match('~^/api/admin/directory/([a-z0-9-]+)/publish$~D',$request_uri,$matches)) {
    $admin = requireAdmin($secret_key);
    if (($input['confirmed'] ?? false) !== true) { http_response_code(400); exit; }
    $stmt = $pdo->prepare('UPDATE directory_reviews SET verified_at=UTC_TIMESTAMP(), verified_by=? WHERE slug=? AND verified_at IS NULL');
    $stmt->execute([$admin['id'],$matches[1]]);
    if (!$stmt->rowCount()) { http_response_code(409); exit; }
    echo json_encode(['published'=>true]);
    exit;
}