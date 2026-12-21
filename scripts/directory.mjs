import { createServer } from 'vite';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
const { INSTITUTIONS: schools } = await server.ssrLoadModule('/src/constants/institutions.ts');
const { FIELDS } = await server.ssrLoadModule('/src/constants/schools.ts');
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
const rules = [
  /communication(?!s)|média|audiovisuel|cinéma|publicité/i,
  /beaux.arts|arts visuels|art dramatique|design|art’com/i,
  /droit|juridique/i,
  /lettres|langue|humaines|traduction|archéologie|coran|islam|psychologie/i,
  /éducation|enseignement|normale supérieure/i,
  /militaire|école royale|défense|sécurité nationale/i,
];
const review = schools.flatMap((i) => {
  const proposals = rules.flatMap((r, j) =>
    r.test([i.name, ...i.domains, ...i.rawTypes].join(' ')) ? [FIELDS[8 + j]] : [],
  );
  return proposals.length || i.fields.includes('Sciences')
    ? [[i.name, i.cities.join(', '), i.fields.join(', '), i.domains.join(', '), proposals.join(', ')]]
    : [];
});
csv('domaines-a-valider', [
  ['École', 'Villes', 'Actuel', 'Domaine source', 'Proposition à valider'],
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
csv('donnees-manquantes', [['École', 'Champ manquant', 'Identifiant'], ...missing]);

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
