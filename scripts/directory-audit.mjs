import mysql from '../server/node_modules/mysql2/promise.js';
import { createServer } from 'vite';
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
const { INSTITUTIONS } = await vite.ssrLoadModule('/src/constants/institutions.ts');
const { resolveReview } = await vite.ssrLoadModule('/src/constants/directoryReview.ts');
const { BACS } = await vite.ssrLoadModule('/src/constants/schoolInfo.ts');
await vite.close();
const db = await mysql.createConnection({
  host: '127.0.0.1',
  user: 'root',
  database: 'tilmid_directory_local',
});
const [rows] = await db.query(
  'SELECT s.slug,s.title,s.domains,s.baseline,r.patch,r.verified_at,r.original_bacs FROM directory_schools s LEFT JOIN directory_reviews r ON r.slug=s.slug ORDER BY s.title',
);
const [scores] = await db.query('SELECT * FROM directory_thresholds');
await db.end();
const reviews = rows.filter((r) => r.patch);
assert.equal(rows.length, 176);
assert.equal(reviews.length, 65);
const approved = reviews.filter((r) => r.verified_at).length;
const pending = JSON.parse(readFileSync('src/data/directory-pending.json'));
const totals = JSON.parse(readFileSync('reports/domaines-import.json'));
let inherited = 0;
for (const r of rows) {
  const school = INSTITUTIONS.find((i) => i.slug === r.slug);
  assert.deepEqual(school.fields, JSON.parse(r.domains), r.slug);
  if (pending.includes(r.slug)) assert.deepEqual(school.fields, JSON.parse(r.baseline).fields);
  if (!r.patch) continue;
  const patch = JSON.parse(r.patch);
  const review = {
    slug: r.slug,
    verifiedAt: null,
    patch,
    thresholds: scores.filter((t) => t.slug === r.slug),
  };
  const bacs = patch.acceptedBacs || [];
  assert.equal(new Set(bacs).size, bacs.length);
  assert(bacs.every((b) => BACS.includes(b)));
  assert.equal(resolveReview(school, review), school);
  const preview = resolveReview(school, review, true);
  const published = resolveReview(school, { ...review, verifiedAt: '2026-12-21' });
  assert.equal(preview.durationMin, published.durationMin);
  if (school.isNetwork)
    for (const c of preview.campuses) {
      inherited++;
      assert.equal(c.durationMin, patch.durationMin);
      assert.equal(c.durationMax, patch.durationMax);
      assert.equal(c.admission?.deadline, school.campuses.find((b) => b.slug === c.slug).admission?.deadline);
      if (r.slug === 'ena') {
        assert.equal(c.thresholds.length, 1);
        assert.equal(c.thresholds[0].campus, c.slug);
      }
      if (r.slug === 'ensa') assert.equal(c.durationMin, 5);
    }
  if (r.slug === 'ensa') {
    const changed = structuredClone(school);
    changed.campuses[0].durationMin = 4;
    changed.campuses[0].admissionMode = 'dossier';
    changed.campuses[0].admission.opens = '2026-05-01';
    const override = resolveReview(changed, review, true).campuses[0];
    assert.equal(override.durationMin, 4);
    assert.equal(override.admissionMode, 'dossier');
    assert.equal(override.admission.opens, '2026-05-01');
  }
}
assert.equal(inherited, 71);
const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const base = 'http://127.0.0.1:5173/admin/schools/';
const report = `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tilmid · Contrôle de l’import</title>
<style>body{color:#0f172a;background:#f1f5fb;margin:0;font:16px/1.5 system-ui,sans-serif}main{max-width:1020px;margin:auto;padding:24px 4% 60px}header{background:#000adc;color:white;padding:26px 32px;border-radius:18px}h1{font-size:30px;margin:8px 0}h2{margin:36px 0 8px}nav{display:flex;gap:24px;flex-wrap:wrap}nav a{color:white}a{color:#000adc;font-weight:650}section{overflow:auto;background:white;border-radius:14px}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{padding:12px 16px;text-align:left;border-bottom:1px solid #d3dcea}th{background:#e6eeff}td:not(:first-child){text-align:center}td:nth-child(3),td:nth-child(5){color:#0f5c38;font-weight:700}small{display:block;color:#475569}input{width:min(100%,420px);font:inherit;border:1px solid #94a3b8;border-radius:10px;padding:10px;box-sizing:border-box;margin:8px 0 18px}tr:hover{background:#f8faff}td a{white-space:nowrap}strong{color:#0f5c38}</style>
<main><header>TILMID &nbsp; / &nbsp; 21 décembre 2026<h1>Contrôle de l’import des écoles</h1><p>93 classements traités · 13 conservés pour vérification · ${approved} fiches validées · ${reviews.length - approved} brouillons</p><nav><a href="#brouillons">Accéder aux 65 fiches</a><a href="#domaines">Comparer les domaines</a></nav></header>
<h2 id="domaines">Établissements par domaine</h2><p>Les 106 lignes incluent les 13 classements conservés. Une école peut relever de plusieurs domaines.</p>
<section><table><thead><tr><th>Domaine</th><th colspan="2">Fichier · 106 écoles</th><th colspan="2">Catalogue · 176 écoles</th></tr><tr><th></th><th>Avant</th><th>Après</th><th>Avant</th><th>Après</th></tr></thead><tbody>${totals.map((row) => '<tr>' + row.map((v) => '<td>' + esc(v) + '</td>').join('') + '</tr>').join('')}</tbody></table></section>
<h2 id="brouillons">65 fiches importées</h2><p>Chaque lien ouvre la fiche locale après connexion administrateur. La publication exige une confirmation. Pour un réseau, elle s’applique aux campus dont les champs sont vides.</p>
<input type="search" aria-label="Rechercher une école" placeholder="École, sigle ou ville"><section><table><thead><tr><th>Établissement</th><th>Portée</th><th>Contrôle</th></tr></thead><tbody id="rows">${reviews
  .map((r) => {
    const s = INSTITUTIONS.find((i) => i.slug === r.slug);
    return (
      '<tr><td>' +
      esc(s.name) +
      '<small>' +
      esc(r.slug) +
      (r.verified_at ? ' · Validée' : ' · Brouillon') +
      '</small></td><td>' +
      (s.isNetwork ? s.campuses.length + ' campus' : esc(s.cities[0])) +
      '</td><td><a target="_blank" rel="noopener" href="' +
      base +
      r.slug +
      '">Vérifier la fiche ↗</a></td></tr>'
    );
  })
  .join('')}</tbody></table></section></main>
<script>const clean=v=>v.toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g,'');document.querySelector('input').oninput=e=>document.querySelectorAll('#rows tr').forEach(tr=>tr.hidden=!clean(tr.textContent).includes(clean(e.target.value)))</script></html>`;
writeFileSync(approved ? '.private/controle-validation.html' : '.private/controle-import.html', report);
console.log('176 domaines concordants, 65 fiches, 71 campus, héritage et priorités vérifiés');
