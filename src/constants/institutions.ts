import { Info, families, supplements } from './schoolInfo';
import { degreeGroups, DEGREES, FIELDS, School, SchoolType, SCHOOLS, toSlug } from './schools';

export interface Institution extends Info {
  id: string;
  favoriteId: string;
  slug: string;
  acronym?: string;
  name: string;
  type: SchoolType;
  rawTypes: string[];
  campuses: School[];
  cities: string[];
  fields: string[];
  accessLevels: string[];
  admissionMethods: string[];
  degrees: string[];
  bacProfiles: string[];
  domains: string[];
  authorities: string[];
  sourceUrls: string[];
  isNetwork: boolean;
}

/**
 * Explicit, source-backed network mappings only. Generic faculty acronyms and
 * similarly named private schools are intentionally not grouped.
 */
export const VERIFIED_NETWORKS = {
  ENCG: { sourceCategory: 'ENCG', name: 'Écoles Nationales de Commerce et de Gestion' },
  ENSA: { sourceCategory: 'ENSA', name: 'Écoles Nationales des Sciences Appliquées' },
  ENSAM: { sourceCategory: 'ENSAM', name: 'Écoles Nationales Supérieures d’Arts et Métiers' },
  EST: { sourceCategory: 'EST', name: 'Écoles Supérieures de Technologie' },
  FST: { sourceCategory: 'FST', name: 'Facultés des Sciences et Techniques' },
  ENS: { sourceCategory: 'ENS / Éducation', name: 'Écoles Normales Supérieures' },
  ESEF: { sourceCategory: 'ESEF / Éducation', name: 'Écoles Supérieures de l’Éducation et de la Formation' },
  ENA: { sourceCategory: 'ENA Architecture', name: 'Écoles Nationales d’Architecture' },
} as const;

const unique = (values: Array<string | undefined>) => [...new Set(values.filter(Boolean) as string[])];

export const buildInstitution = (
  id: string,
  name: string,
  acronym: string | undefined,
  campuses: School[],
  isNetwork: boolean,
): Institution => ({
  ...(isNetwork
    ? {
        nameFr: name,
        nameAr: families[acronym!],
        sources: Array.from(new Map(campuses.flatMap((c) => c.sources).map((s) => [s.url, s])).values()),
        admission: campuses.every(
          (c) => JSON.stringify(c.admission) === JSON.stringify(campuses[0].admission),
        )
          ? campuses[0].admission
          : undefined,
        admissionMode: campuses.every((c) => c.admissionMode === campuses[0].admissionMode)
          ? campuses[0].admissionMode
          : undefined,
        bacGroups: [...new Set(campuses.flatMap((c) => c.acceptedBacs ?? c.bacGroups ?? []))],
        ...supplements[id],
      }
    : campuses[0]),
  id,
  favoriteId: `institution:${id}`,
  slug: isNetwork ? toSlug(acronym || name) : campuses[0].slug,
  acronym,
  name,
  type: campuses[0].type,
  rawTypes: unique(campuses.map((campus) => campus.rawType)),
  campuses,
  cities: unique(campuses.map((campus) => campus.city)),
  fields: unique(campuses.flatMap((campus) => campus.fields)),
  accessLevels: unique(campuses.flatMap((campus) => campus.accessLevels)),
  admissionMethods: unique(campuses.flatMap((campus) => campus.admissionMethods)),
  degrees: unique(campuses.flatMap((campus) => degreeGroups(campus.degree))),
  bacProfiles: unique(campuses.map((campus) => campus.bacProfiles)),
  domains: unique(campuses.map((campus) => campus.domain)),
  authorities: unique(campuses.map((campus) => campus.authority)),
  sourceUrls: unique(campuses.map((campus) => campus.sourceUrl)),
  isNetwork,
});

const groupedCampusIds = new Set<string>();
const networkInstitutions = Object.entries(VERIFIED_NETWORKS)
  .map(([acronym, config]) => {
    const campuses = SCHOOLS.filter((school) => school.network === config.sourceCategory);
    campuses.forEach((campus) => groupedCampusIds.add(campus.id));
    return buildInstitution(`network-${acronym.toLowerCase()}`, config.name, acronym, campuses, true);
  })
  .filter((institution) => institution.campuses.length > 0);

const independentInstitutions = SCHOOLS.filter(
  (school) => !school.parentSlug && !groupedCampusIds.has(school.id),
).map((school) =>
  buildInstitution(
    `school-${school.id}`,
    school.name,
    school.acronym,
    [school, ...SCHOOLS.filter((campus) => campus.parentSlug === school.slug)],
    false,
  ),
);

export const INSTITUTIONS: Institution[] = [...networkInstitutions, ...independentInstitutions].sort((a, b) =>
  (a.acronym || a.name).localeCompare(b.acronym || b.name, 'fr'),
);

export const INSTITUTION_CITIES = unique(INSTITUTIONS.flatMap((institution) => institution.cities)).sort(
  (a, b) => a.localeCompare(b, 'fr'),
);
export const INSTITUTION_FIELDS = [...FIELDS];
export const INSTITUTION_DEGREES = DEGREES;
export const getInstitutionBySlug = (slug: string | undefined) =>
  INSTITUTIONS.find((institution) => institution.slug === slug);
