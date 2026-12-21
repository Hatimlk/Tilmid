import { createServer } from 'vite';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
const { INSTITUTIONS: original } = await server.ssrLoadModule('/src/constants/institutions.ts');
const { resolveDirectory } = await server.ssrLoadModule('/src/constants/directoryReview.ts');
let schools = original;
if (process.argv.includes('--local')) {
  const { default: mysql } = await import('../server/node_modules/mysql2/promise.js');
  const db = await mysql.createConnection({
    host: '127.0.0.1',
    user: 'root',
    database: 'tilmid_directory_local',
  });
  const [rows] = await db.query(
    "SELECT slug,patch,DATE_FORMAT(verified_at,'%Y-%m-%d') verifiedAt FROM directory_reviews",
  );
  const [scores] = await db.query('SELECT * FROM directory_thresholds');
  await db.end();
  const reviews = rows.map((r) => ({
    ...r,
    patch: JSON.parse(r.patch),
    thresholds: scores
      .filter((t) => t.slug === r.slug)
      .map((t) => ({ campus: t.campus, year: t.year, score: Number(t.score), status: 'preselection' })),
  }));
  schools = resolveDirectory(original, reviews, true);
}

await server.close();
const campuses = schools.flatMap((i) => i.campuses);
for (const list of [schools, campuses]) {
  if (new Set(list.map((i) => i.slug)).size !== list.length) throw Error('Slugs dupliqués');
}
console.log(
  schools.length,
  campuses.length,
  schools.reduce((a, i) => ({ ...a, [i.type]: (a[i.type] || 0) + 1 }), {}),
);
function csv(name, rows) {
  mkdirSync('reports', { recursive: true });
  writeFileSync(
    'reports/' + name + '.csv',
    '\ufeff' +
      rows.map((row) => row.map((v) => '"' + String(v).replaceAll('"', '""') + '"').join(';')).join('\r\n'),
  );
  console.log(name, rows.length - 1);
}
// Only the unresolved IDs remain in the review queue. Never classify on ambiguous keywords.
const pending = new Set(JSON.parse(readFileSync('src/data/directory-pending.json', 'utf8')));
const review = schools
  .filter((s) => pending.has(s.slug))
  .map((s) => [s.slug, s.name, s.cities.join(', '), s.fields.join('|'), s.domains.join('|')]);
csv('domaines-a-valider', [
  ['Identifiant', 'École', 'Villes', 'Domaines conservés', 'Domaine source'],
  ...review,
]);
const keys =
  'nameFr nameAr acronym logoUrl coverUrl officialWebsite sources durationMin durationMax feesMin feesMax isFree admissionMode admission.year admission.opens admission.deadline admission.steps admission.noticeUrl acceptedBacs thresholds programs scholarships careers faq verifiedAt'.split(
    ' ',
  );
const missing = [...campuses, ...schools.filter((i) => i.isNetwork)].flatMap((i) =>
  keys.flatMap((k) => {
    const v = k.split('.').reduce((o, f) => o?.[f], i);
    return v == null || v === '' || v.length === 0 ? [[i.name, k, i.slug]] : [];
  }),
);
csv(process.argv.includes('--local') ? 'donnees-manquantes' : 'donnees-manquantes-public', [
  ['École', 'Champ manquant', 'Identifiant'],
  ...missing,
]);

if (process.argv.includes('--html')) {
  const template = readFileSync('dist/index.html', 'utf8');
  const escape = (v) =>
    v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  mkdirSync('dist/higher-schools/institution', { recursive: true });
  for (const item of [...schools, ...campuses]) {
    const path = '/higher-schools/' + (item.campuses ? 'institution/' : '') + item.slug;
    const canonical = 'https://tilmide.ma' + path;
    const title = escape(item.name + ' | تلميذ - Tilmid');
    const description = escape(
      [
        item.name,
        item.cities?.join(', ') || item.city,
        item.domains?.join(', ') || item.domain,
        item.degrees?.join(', ') || item.degree,
      ]
        .filter(Boolean)
        .join(' · '),
    );
    const tags = [
      '<title>' + title + '</title>',
      '<link data-rh="true" rel="canonical" href="' + canonical + '">',
      ...Object.entries({
        title,
        description,
        url: canonical,
        type: 'website',
        image: new URL(item.coverUrl || '/og-image.jpg', canonical).href,
      }).map(([key, value]) => '<meta data-rh="true" property="og:' + key + '" content="' + value + '">'),
    ].join('\n');
    const html = template
      .replace(/<title>.*?<\/title>/, () => tags)
      .replace(
        /<meta name="description"[^>]*>/,
        () => '<meta name="description" data-rh="true" content="' + description + '">',
      );
    writeFileSync('dist' + path + '.html', html);
  }
}
