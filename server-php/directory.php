<?php
if ($method === 'GET' && in_array($request_uri, ['/api/directory/published','/api/admin/directory'], true)) {
    header('Cache-Control: no-store');
    $adminView = $request_uri === '/api/admin/directory';
    if ($adminView) requireAdmin($secret_key);
    $where = $adminView ? '' : ' WHERE r.verified_at IS NOT NULL';
    $extra = $adminView ? ',r.original_bacs,r.note,s.title,s.domains' : '';
    $rows = $pdo->query("SELECT r.slug,r.patch,DATE_FORMAT(r.verified_at,'%Y-%m-%d') AS verifiedAt".$extra." FROM directory_reviews r JOIN directory_schools s ON s.slug=r.slug".$where." ORDER BY s.title")->fetchAll(PDO::FETCH_ASSOC);
    $scores = [];
    foreach ($pdo->query('SELECT r.slug,t.campus,t.year,t.score FROM directory_thresholds t JOIN directory_reviews r ON r.slug=t.slug'.$where) as $t) {
        $scores[$t['slug']][] = ['campus'=>$t['campus'],'year'=>(int)$t['year'],'score'=>(float)$t['score'],'status'=>'preselection'];
    }
    foreach ($rows as &$row) {
        $row['patch'] = json_decode($row['patch']);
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
if ($method === 'POST' && preg_match('~^/api/admin/directory/([a-z0-9-]+)/publish$~D',$request_uri,$matches)) {
    $admin = requireAdmin($secret_key);
    if (($input['confirmed'] ?? false) !== true) { http_response_code(400); exit; }
    $stmt = $pdo->prepare('UPDATE directory_reviews SET verified_at=UTC_TIMESTAMP(), verified_by=? WHERE slug=? AND verified_at IS NULL');
    $stmt->execute([$admin['id'],$matches[1]]);
    if (!$stmt->rowCount()) { http_response_code(409); exit; }
    echo json_encode(['published'=>true]);
    exit;
}