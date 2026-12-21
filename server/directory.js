const db = require('./db');
const confidence = "JSON_UNQUOTE(JSON_EXTRACT(i.payload,'$.quality.confidence'))";
// Visitors get published values only: never the payload, quality notes or sources.
const publicQuery =
  "SELECT s.slug,r.patch,DATE_FORMAT(r.verified_at,'%Y-%m-%d') verifiedAt,i.additions FROM directory_schools s" +
  ' LEFT JOIN directory_reviews r ON r.slug=s.slug AND r.verified_at IS NOT NULL' +
  ' LEFT JOIN directory_imports i ON i.slug=s.slug AND i.published_at IS NOT NULL' +
  ' WHERE r.slug IS NOT NULL OR i.slug IS NOT NULL ORDER BY s.title';
module.exports = function directory(app, requireAdmin) {
  const handler = (fn) => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      await fn(req, res);
    } catch (err) {
      console.error('Directory', err.code);
      res.status(500).json({ message: 'Erreur de l’annuaire' });
    }
  };
  function list(admin) {
    return handler(async (req, res) => {
      const condition = admin ? '' : ' WHERE r.verified_at IS NOT NULL';
      const [rows] = await db.query(
        admin
          ? "SELECT r.slug, r.patch, DATE_FORMAT(r.verified_at,'%Y-%m-%d') verifiedAt,r.original_bacs,r.note,s.title,s.domains" +
              ' FROM directory_reviews r JOIN directory_schools s ON s.slug=r.slug ORDER BY s.title'
          : publicQuery,
      );
      const [scores] = await db.query(
        'SELECT r.slug,t.campus,t.year,t.score FROM directory_thresholds t JOIN directory_reviews r ON r.slug=t.slug' +
          condition,
      );
      res.json(
        rows.map((r) => ({
          slug: r.slug,
          verifiedAt: r.verifiedAt,
          patch: { ...JSON.parse(r.patch || '{}'), ...(admin ? {} : { sources: undefined }) },
          ...(r.additions ? { additions: JSON.parse(r.additions) } : {}),
          thresholds: scores
            .filter((t) => t.slug === r.slug)
            .map((t) => ({ campus: t.campus, year: t.year, score: Number(t.score), status: 'preselection' })),
          ...(admin
            ? {
                title: r.title,
                originalBacs: JSON.parse(r.original_bacs),
                note: r.note,
                domains: JSON.parse(r.domains),
              }
            : {}),
        })),
      );
    });
  }
  app.get('/api/directory/published', list(false));
  app.get('/api/admin/directory', requireAdmin, list(true));
  app.get(
    '/api/admin/directory/imports',
    requireAdmin,
    handler(async (req, res) => {
      const [rows] = await db.query(
        'SELECT i.slug,s.title,' +
          confidence +
          " confidence,DATE_FORMAT(i.published_at,'%Y-%m-%d') publishedAt FROM directory_imports i JOIN directory_schools s ON s.slug=i.slug ORDER BY s.title",
      );
      res.json(rows);
    }),
  );
  app.get(
    '/api/admin/directory/imports/:slug',
    requireAdmin,
    handler(async (req, res) => {
      const [[row]] = await db.execute(
        "SELECT i.slug,s.title,i.payload,i.differences,DATE_FORMAT(i.published_at,'%Y-%m-%d') publishedAt FROM directory_imports i JOIN directory_schools s ON s.slug=i.slug WHERE i.slug=?",
        [req.params.slug],
      );
      if (!row) return res.sendStatus(404);
      res.json({ ...row, payload: JSON.parse(row.payload), differences: JSON.parse(row.differences) });
    }),
  );
  app.post(
    '/api/admin/directory/imports/:slug/publish',
    requireAdmin,
    handler(async (req, res) => {
      if (req.body?.confirmed !== true) return res.sendStatus(400);
      const [result] = await db.execute(
        'UPDATE directory_imports i SET i.published_at=UTC_TIMESTAMP(),i.published_by=? WHERE i.slug=? AND i.published_at IS NULL AND (?=1 OR ' +
          confidence +
          "<>'faible')",
        [req.user.id, req.params.slug, req.body.acceptLowConfidence === true ? 1 : 0],
      );
      if (result.affectedRows !== 1) return res.sendStatus(409);
      res.json({ published: true });
    }),
  );
  app.post(
    '/api/admin/directory/:slug/publish',
    requireAdmin,
    handler(async (req, res) => {
      if (req.body?.confirmed !== true) return res.sendStatus(400);
      const [result] = await db.execute(
        'UPDATE directory_reviews SET verified_at=UTC_TIMESTAMP(),verified_by=? WHERE slug=? AND verified_at IS NULL',
        [req.user.id, req.params.slug],
      );
      if (result.affectedRows !== 1) return res.sendStatus(409);
      res.json({ published: true });
    }),
  );
};
