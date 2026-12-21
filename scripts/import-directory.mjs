import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import mysql from '../server/node_modules/mysql2/promise.js';
import assert from 'node:assert/strict';
const dir = process.argv[2];
if (!dir) throw Error('Indiquer le dossier contenant les deux CSV');
const db = await mysql.createConnection({
  host: '127.0.0.1',
  user: 'root',
  database: 'tilmid_directory_local',
});
try {
  const backup = readFileSync('.private/avant-import.sql');
  for (const name of ['tilmid_directory_restore_test', 'tilmid_directory_local']) {
    const dump = execFileSync('C:/xampp/mysql/bin/mysqldump.exe', [
      '--host=127.0.0.1',
      '--user=root',
      '--default-character-set=utf8mb4',
      '--single-transaction',
      '--skip-comments',
      '--order-by-primary',
      name,
    ]);
    assert(backup.equals(dump), 'État initial ou restauration non conforme');
  }
  const [records] = await db.query('SELECT baseline FROM directory_schools');
  const list = records.map((r) => JSON.parse(r.baseline));
  const byId = new Map(list.map((i) => [i.slug, i]));
  function read(n) {
    const [h, ...r] = readFileSync(join(dir, n + '.csv'), 'utf8')
      .replace(/^\uFEFF/, '')
      .trim()
      .split(/\r?\n/)
      .map((line) => {
        if (!/^"([^"]|"")*"(;"([^"]|"")*")*$/.test(line)) throw Error(line);
        return line
          .slice(1, -1)
          .split('";"')
          .map((x) => x.replaceAll('""', '"'));
      });
    return r.map((row) => {
      if (row.length !== h.length) throw Error('width');
      return Object.fromEntries(h.map((k, i) => [k, row[i]]));
    });
  }
  const d = read('domaines-valides'),
    a = read('donnees-a-remplir');
  const count = (arr) => arr.reduce((o, x) => ((o[x] = (o[x] || 0) + 1), o), {});
  const filled = (v) => v && v !== '(déjà rempli)';

  const science = ['PC', 'SVT', 'Sciences agronomiques'];
  const mapping = {
    Scientifique: ['SM A', 'SM B', ...science],
    'Sciences expérimentales': science,
    Économique: ['Éco'],
    'Gestion comptable': ['Éco'],
    'Sciences et technologies': ['Technique'],
    'Bac pro commerce et gestion': ['Bac professionnel'],
    'Bac pro industriel (liste)': ['Bac professionnel'],
  };
  const allowed = [
    'SM A',
    'SM B',
    ...science,
    'Éco',
    'Technique',
    'Lettres',
    'Arts appliqués',
    'Bac professionnel',
  ];
  const steps = {
    'Candidature sur CursusSup': 'الترشح عبر CursusSup',
    'Sélection sur dossier': 'الانتقاء حسب الملف',
    'Présélection : 75 % national + 25 % régional': 'انتقاء أولي يعتمد على 75٪ من الوطني و25٪ من الجهوي',
    'Écrit (QCM)': 'اختبار كتابي متعدد الاختيارات',
    'Test écrit TAFEM': 'اختبار TAFEM الكتابي',
    'Sélection sur notes du bac': 'الانتقاء حسب نقط البكالوريا',
    "Choix d'une seule ENA (définitif)": 'اختيار نهائي لمدرسة معمارية واحدة',
    'Préinscription en ligne': 'التسجيل القبلي عبر الإنترنت',
    Écrit: 'امتحان كتابي',
    'Présélection : 75 % national + 25 % régional, pondéré selon la série':
      'انتقاء أولي يعتمد على 75٪ من الوطني و25٪ من الجهوي بمعاملات حسب الشعبة',
    Concours: 'مباراة',
    'Concours écrit commun': 'مباراة كتابية مشتركة',
  };
  for (const [rows, n] of [
    [d, 106],
    [a, 176],
  ]) {
    assert.equal(rows.length, n);
    assert.equal(new Set(rows.map((r) => r.Identifiant)).size, n);
    for (const r of rows) assert(byId.has(r.Identifiant));
  }
  const valid = d.filter((r) => r.Statut !== 'À vérifier'),
    drafts = a.filter((r) => r.Statut === 'À confirmer');
  assert.equal(valid.length, 93);
  assert.equal(drafts.length, 65);
  const domains = {},
    json = JSON.stringify;
  await db.beginTransaction();
  for (const r of valid) {
    const s = byId.get(r.Identifiant);
    assert.equal(s.fields.join('|'), r['Domaines actuels']);
    const fields = r['Domaines finaux'].split('|');
    for (const c of s.campuses) domains[c.slug] = fields;
    await db.execute('UPDATE directory_schools SET domains=? WHERE slug=?', [json(fields), s.slug]);
  }
  for (const r of drafts) {
    const s = byId.get(r.Identifiant);
    const patch = { durationMin: +r.durationMin, durationMax: +r.durationMax };
    assert(patch.durationMin > 0 && patch.durationMax >= patch.durationMin);
    if (filled(r.admissionMode)) patch.admissionMode = r.admissionMode;
    const original = filled(r.acceptedBacs) ? r.acceptedBacs.split('|') : [];
    if (original.length) {
      patch.acceptedBacs = [...new Set(original.flatMap((v) => mapping[v] ?? [v]))];
      assert(patch.acceptedBacs.every((v) => allowed.includes(v)));
    }
    const admission = {};
    if (filled(r['admission.opens'])) admission.opens = r['admission.opens'];
    if (filled(r['admission.steps']))
      admission.steps = r['admission.steps'].split('|').map((fr) => {
        assert(steps[fr]);
        return { fr, ar: steps[fr] };
      });
    if (Object.keys(admission).length) patch.admission = admission;
    patch.sources = [...new Set(r.Sources.split('|'))].map((url) => {
      const u = new URL(url);
      assert.equal(u.protocol, 'https:');
      return { label: u.hostname, url };
    });
    await db.execute('INSERT INTO directory_reviews(slug,patch,original_bacs,note) VALUES(?,?,?,?)', [
      s.slug,
      json(patch),
      json(original),
      r.Remarque,
    ]);
    if (filled(r.thresholds)) {
      const entries = r.thresholds.split('|');
      assert.equal(entries.length, s.campuses.length);
      for (const entry of entries) {
        const m = entry.match(/^(.+?) (\d+,\d+)(?: \(présélection 2026\))?$/);
        if (!m) assert(entry.startsWith('12/20 : minimum national') && !s.isNetwork);
        const campus = m ? s.campuses.find((c) => c.city === m[1]) : s.campuses[0];
        assert(campus);
        await db.execute('INSERT INTO directory_thresholds VALUES(?,?,2026,?)', [
          s.slug,
          campus.slug,
          m ? Number(m[2].replace(',', '.')) : 12,
        ]);
      }
    }
  }
  const [rows] = await db.query('SELECT slug,domains FROM directory_schools');
  const after = new Map(rows.map((r) => [r.slug, JSON.parse(r.domains)]));
  for (const s of list) {
    if (!valid.some((r) => r.Identifiant === s.slug)) assert.deepEqual(after.get(s.slug), s.fields);
    if (/^Faculté des Sciences (?!Juridiques)/.test(s.name))
      assert(!after.get(s.slug).some((f) => /Droit|Lettres/.test(f)));
  }
  const before106 = count(d.flatMap((r) => byId.get(r.Identifiant).fields)),
    after106 = count(d.flatMap((r) => after.get(r.Identifiant)));
  const beforeAll = count(list.flatMap((s) => s.fields)),
    afterAll = count(rows.flatMap((r) => after.get(r.slug)));
  for (const [field, x, y] of [
    ['Économie & Statistique', 61, 29],
    ['Architecture', 8, 4],
    ['Commerce & Management', 7, 11],
    ['Médecine & Santé', 5, 7],
    ['Informatique & Digital', 3, 4],
  ]) {
    assert.equal(before106[field], x);
    assert.equal(after106[field], y);
  }
  const [checks] = await db.query(
    'SELECT COUNT(*) AS n, COUNT(verified_at) AS published,(SELECT COUNT(*) FROM directory_thresholds) AS scores FROM directory_reviews',
  );
  assert.deepEqual([checks[0].n, checks[0].published, checks[0].scores], [65, 0, 20]);
  const totals = Object.keys(afterAll)
    .sort((a, b) => a.localeCompare(b, 'fr'))
    .map((f) => [f, ...[before106, after106, beforeAll, afterAll].map((x) => x[f] || 0)]);
  await db.commit();
  writeFileSync('src/data/directory-domains.json', JSON.stringify(domains, null, 2) + '\n');
  writeFileSync('reports/domaines-import.json', JSON.stringify(totals, null, 2) + '\n');
  console.log(totals, checks);
} catch (e) {
  await db.rollback();
  throw e;
} finally {
  await db.end();
}
