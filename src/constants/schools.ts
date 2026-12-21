import extraCampuses from '../data/directory-campuses.json';
import reviewedDomains from '../data/directory-domains.json';
import { Info, arabicName, groupBacs, supplements } from './schoolInfo';
import schoolsDataset from '../data/ecoles_superieures_maroc_2026_complet.json';

export const toSlug = (s: string | null | undefined) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

export const TYPES = ['public', 'prive', 'semi_public', 'militaire'] as const;
export type SchoolType = (typeof TYPES)[number];
export const DEGREES = [
  'Technicien',
  'DUT/BTS',
  'Licence/Bachelor',
  'Ingénieur',
  'Master',
  'Doctorat',
  'Architecte',
  'Officier',
];
export function degreeGroups(value = '') {
  return DEGREES.filter((label) =>
    label.split('/').some((word) => value.toLowerCase().includes(word.toLowerCase())),
  );
}
function cleanDegree(value: string) {
  return value && !value.includes('diplôme selon programme') ? value : undefined;
}
const seenSlugs = new Set<string>();
function campusSlug(row: RawSchoolRecord) {
  const base = toSlug((row.Sigle || row.Établissement) + '-' + row.Ville);
  const slug = seenSlugs.has(base) ? toSlug(row.Établissement + '-' + row.Ville) : base;
  seenSlugs.add(slug);
  return slug;
}

export interface School extends Info {
  id: string;
  slug: string;
  name: string;
  acronym?: string;
  type: SchoolType;
  /** Original classification from the verified source (e.g. Militaire or partenariat). */
  rawType: string;
  city: string;
  fields: string[];
  accessLevels: string[];
  admissionMethods: string[];
  network?: string;
  authority?: string;
  domain?: string;
  degree?: string;
  bacProfiles?: string;
  deadline2026?: string;
  contestStatus2026?: string;
  sourceUrl?: string;
  contestSourceUrl?: string;
  verificationLevel?: string;
  /** Slug of the main campus, for an extra campus of a school that is not a network. */
  parentSlug?: string;
}

export const FIELDS = [
  'Ingénierie',
  'Informatique & Digital',
  'Médecine & Santé',
  'Commerce & Management',
  'Architecture',
  'Sciences',
  'Agriculture & Vétérinaire',
  'Économie & Statistique',
  'Communication & Médias',
  'Arts & Design',
  'Droit',
  'Lettres & Sciences humaines',
  'Éducation',
  'Défense & Sécurité',
  'Tourisme & Hôtellerie',
  'Sport',
] as const;

export const ACCESS_LEVELS = ['Après le bac', 'Bac +2', 'Master'] as const;

export const ADMISSION_METHODS = ['Concours', 'Dossier', 'Sélection'] as const;

interface RawSchoolRecord {
  Établissement: string;
  Sigle: string;
  'Réseau / catégorie': string;
  Statut: string;
  'Université / tutelle': string;
  Ville: string;
  'Domaine principal': string;
  'Diplôme / niveau': string;
  "Mode d'accès": string;
  'Bacs / profils': string;
  'Date limite 2026': string;
  'Statut concours 2026': string;
  'Source principale': string;
  'Source concours': string;
  'Niveau de vérification': string;
}

interface SchoolsDataset {
  generated_on: string;
  count: number;
  scope: string;
  sources: string[];
  data: RawSchoolRecord[];
}

const dataset = schoolsDataset as SchoolsDataset;

const inferFields = (domain: string): string[] => {
  const value = domain.toLocaleLowerCase('fr');
  const fields = new Set<string>();
  if (/ingén|industrie|génie|technique|travaux publics|textile/.test(value)) fields.add('Ingénierie');
  if (/informatique|digital|numérique|intelligence artificielle|\bia\b/.test(value))
    fields.add('Informatique & Digital');
  if (/médec|santé|pharma|dentaire|infirm/.test(value)) fields.add('Médecine & Santé');
  if (/commerce|gestion|business|management|finance|marketing/.test(value))
    fields.add('Commerce & Management');
  if (/architecture|design|urbanisme/.test(value)) fields.add('Architecture');
  if (/science|chimie|physique|math|biologie/.test(value)) fields.add('Sciences');
  if (/agro|agri|vétérinaire/.test(value)) fields.add('Agriculture & Vétérinaire');
  if (/économie|statistique/.test(value)) fields.add('Économie & Statistique');
  if (fields.size === 0) fields.add('Sciences');
  return [...fields];
};

const inferAccessLevels = (degree: string, admission: string): string[] => {
  const value = `${degree} ${admission}`.toLocaleLowerCase('fr');
  const levels = new Set<string>();
  if (/bac\s*\+?\s*2|prépa|\bcnc\b|deug|dut|deust/.test(value)) levels.add('Bac +2');
  if (/master|bac\s*\+?\s*3|licence/.test(value)) levels.add('Master');
  if (levels.size === 0 || /après le bac|post.?bac|bachelier/.test(value)) levels.add('Après le bac');
  return [...levels];
};

const inferAdmissionMethods = (admission: string): string[] => {
  const value = admission.toLocaleLowerCase('fr');
  const methods = new Set<string>();
  if (/concours|tafem|\bcnc\b|test/.test(value)) methods.add('Concours');
  if (/dossier/.test(value)) methods.add('Dossier');
  if (/sélection|admission|orientation/.test(value)) methods.add('Sélection');
  if (methods.size === 0) methods.add('Sélection');
  return [...methods];
};

export const SCHOOL_DATASET_META = {
  generatedOn: dataset.generated_on,
  count: dataset.count,
  scope: dataset.scope,
  sources: dataset.sources,
};

const datasetSchools: School[] = dataset.data.map((row, index) => {
  const slug = campusSlug(row);
  const access = row["Mode d'accès"];
  const deadline = row['Date limite 2026'];
  return {
    nameFr: row.Établissement,
    nameAr: arabicName(row.Établissement, row.Sigle, row.Ville),
    sources: [...new Set([row['Source principale'], row['Source concours']].filter(Boolean))].map((url) => ({
      url,
      label: new URL(url).hostname,
    })),
    admissionMode: /concours|tafem|cnc/i.test(access)
      ? 'concours'
      : /ouvert/i.test(access)
        ? 'acces_ouvert'
        : /dossier/i.test(access)
          ? 'dossier'
          : undefined,
    admission: deadline ? { year: 2026, deadline } : undefined,
    bacGroups: groupBacs(row['Bacs / profils']),
    ...supplements[slug],
    id: String(index + 1),
    slug,
    name: row.Établissement,
    acronym: row.Sigle || undefined,
    type: /militaire/i.test(row.Statut)
      ? 'militaire'
      : /partenariat/i.test(row.Statut)
        ? 'semi_public'
        : /priv/i.test(row.Statut)
          ? 'prive'
          : 'public',
    rawType: row.Statut || 'Public',
    city: row.Ville,
    fields: (reviewedDomains as Record<string, string[]>)[slug] ?? inferFields(row['Domaine principal']),
    accessLevels: inferAccessLevels(cleanDegree(row['Diplôme / niveau']) || '', row["Mode d'accès"]),
    admissionMethods: inferAdmissionMethods(row["Mode d'accès"]),
    network: row['Réseau / catégorie'] || undefined,
    authority: row['Université / tutelle'] || undefined,
    domain: row['Domaine principal'] || undefined,
    degree: cleanDegree(row['Diplôme / niveau']),
    bacProfiles: row['Bacs / profils'] || undefined,
    deadline2026: row['Date limite 2026'] || undefined,
    contestStatus2026: row['Statut concours 2026'] || undefined,
    sourceUrl: row['Source principale'] || undefined,
    contestSourceUrl: row['Source concours'] || undefined,
    verificationLevel: row['Niveau de vérification'] || undefined,
  };
});

// Appended after the dataset: numeric ids are positions, and saved favourites rely on them.
export const SCHOOLS: School[] = [
  ...datasetSchools,
  ...Object.entries(extraCampuses).flatMap(([parentSlug, cities]) => {
    const parent = datasetSchools.find((s) => s.slug === parentSlug);
    if (!parent) throw Error('Campus sans école : ' + parentSlug);
    return cities.map((city) => {
      const slug = parentSlug + '--' + toSlug(city);
      return { ...parent, id: slug, slug, city, parentSlug };
    });
  }),
];

export const CITIES = Array.from(new Set(SCHOOLS.map((s) => s.city))).sort((a, b) =>
  a.localeCompare(b, 'fr'),
);

export const getFieldCounts = () => {
  const counts = new Map<string, number>();
  FIELDS.forEach((f) => counts.set(f, 0));
  SCHOOLS.forEach((s) => s.fields.forEach((f) => counts.set(f, (counts.get(f) || 0) + 1)));
  return counts;
};

export const getCityCounts = () => {
  const counts = new Map<string, number>();
  SCHOOLS.forEach((s) => counts.set(s.city, (counts.get(s.city) || 0) + 1));
  return counts;
};

export interface SchoolFilters {
  types: SchoolType[];
  cities: string[];
  fields: string[];
  accessLevels: string[];
  admissionMethods: string[];
  query: string;
}

export const EMPTY_FILTERS: SchoolFilters = {
  types: [],
  cities: [],
  fields: [],
  accessLevels: [],
  admissionMethods: [],
  query: '',
};

const normalize = (s: string | null | undefined) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

export const matchesQuery = (school: School, query: string): boolean => {
  if (!query.trim()) return true;
  const q = normalize(query);
  return (
    normalize(school.name).includes(q) ||
    (school.acronym ? normalize(school.acronym).includes(q) : false) ||
    normalize(school.city).includes(q) ||
    school.fields.some((f) => normalize(f).includes(q))
  );
};

export const filterSchools = (schools: School[], filters: SchoolFilters): School[] =>
  schools.filter((s) => {
    if (filters.types.length && !filters.types.includes(s.type)) return false;
    if (filters.cities.length && !filters.cities.includes(s.city)) return false;
    if (filters.fields.length && !filters.fields.some((f) => s.fields.includes(f))) return false;
    if (filters.accessLevels.length && !filters.accessLevels.some((a) => s.accessLevels.includes(a)))
      return false;
    if (
      filters.admissionMethods.length &&
      !filters.admissionMethods.some((a) => s.admissionMethods.includes(a))
    )
      return false;
    if (!matchesQuery(s, filters.query)) return false;
    return true;
  });

export interface SearchSuggestions {
  schools: School[];
  fields: string[];
  cities: string[];
}

export const getSuggestions = (query: string, limit = 5): SearchSuggestions => {
  const q = normalize(query.trim());
  if (!q) return { schools: [], fields: [], cities: [] };
  return {
    schools: SCHOOLS.filter(
      (s) => normalize(s.name).includes(q) || (s.acronym && normalize(s.acronym).includes(q)),
    ).slice(0, limit),
    fields: FIELDS.filter((f) => normalize(f).includes(q)).slice(0, limit),
    cities: CITIES.filter((c) => normalize(c).includes(q)).slice(0, limit),
  };
};

/**
 * Profile-vs-school compatibility score. Purely a transparent overlap between
 * what the visitor tells us they want and this school's real, known attributes
 * — never a prediction of admission chances or a fabricated "selectivity" figure.
 */
export interface SchoolProfile {
  field?: string;
  city?: string;
  accessLevel?: string;
  type?: SchoolType;
}

export interface MatchCheck {
  label: string;
  met: boolean;
}

export interface MatchResult {
  pct: number;
  checks: MatchCheck[];
}

/** Brief: "the score should only be displayed when enough profile data exists." */
export const MIN_MATCH_DIMENSIONS = 2;

export const computeMatch = (school: School, profile: SchoolProfile): MatchResult | null => {
  const checks: MatchCheck[] = [];
  if (profile.field)
    checks.push({ label: `Filière : ${profile.field}`, met: school.fields.includes(profile.field) });
  if (profile.city) checks.push({ label: `Ville : ${profile.city}`, met: school.city === profile.city });
  if (profile.accessLevel)
    checks.push({
      label: `Niveau : ${profile.accessLevel}`,
      met: school.accessLevels.includes(profile.accessLevel),
    });
  if (profile.type)
    checks.push({
      label: profile.type === 'public' ? 'École publique' : 'École privée',
      met: school.type === profile.type,
    });

  if (checks.length < MIN_MATCH_DIMENSIONS) return null;
  const met = checks.filter((c) => c.met).length;
  return { pct: Math.round((met / checks.length) * 100), checks };
};
