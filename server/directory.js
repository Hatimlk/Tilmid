const db = require('./db');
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
        "SELECT r.slug, r.patch, DATE_FORMAT(r.verified_at,'%Y-%m-%d') verifiedAt" +
          (admin ? ',r.original_bacs,r.note,s.title,s.domains' : '') +
          ' FROM directory_reviews r JOIN directory_schools s ON s.slug=r.slug' +
          condition +
          ' ORDER BY s.title',
      );
      const [scores] = await db.query(
        'SELECT r.slug,t.campus,t.year,t.score FROM directory_thresholds t JOIN directory_reviews r ON r.slug=t.slug' +
          condition,
      );
      res.json(
        rows.map((r) => ({
          slug: r.slug,
          verifiedAt: r.verifiedAt,
          patch: JSON.parse(r.patch),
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
