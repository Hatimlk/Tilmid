import { presentSchool } from './schoolPresentation';
import { Institution } from './institutions';
import { Info } from './schoolInfo';
import { School } from './schools';

export interface Publication {
  slug: string;
  verifiedAt: string | null;
  patch: Partial<Info> & { degree?: string };
  thresholds: NonNullable<Info['thresholds']>;
}
export interface Review extends Publication {
  title: string;
  originalBacs: string[];
  note: string;
  domains: string[];
}
function sources(...lists: Info['sources'][]) {
  return Array.from(new Map(lists.flat().map((s) => [s.url, s])).values());
}
function inherit(c: School, network: Institution, review: Publication): School {
  const scores = review.thresholds.filter((t) => t.campus === c.slug);
  const own = c.admission;
  const shared = network.admission;
  const sameYear = !own || !shared || own.year === shared.year;
  return {
    ...c,
    verifiedAt: c.verifiedAt ?? network.verifiedAt,
    programs: c.programs ?? network.programs,
    careers: c.careers ?? network.careers,
    scholarships: c.scholarships ?? network.scholarships,
    faq: c.faq ?? network.faq,
    ...(network.slug === 'ena' && c.city === 'Rabat'
      ? {
          logoUrl: network.logoUrl,
          coverUrl: network.coverUrl,
          officialWebsite: 'https://ena.enarabat.ac.ma/',
        }
      : {}),
    ...(network.slug === 'ena' && c.city === 'Agadir'
      ? { logoUrl: '/schools/ENAA_color_60px.png', officialWebsite: 'https://enaagadir.ac.ma/' }
      : {}),
    durationMin: c.durationMin ?? network.durationMin,
    durationMax: c.durationMax ?? network.durationMax,
    feesMin: c.feesMin ?? network.feesMin,
    feesMax: c.feesMax ?? network.feesMax,
    isFree: c.isFree ?? network.isFree,
    acceptedBacs: c.acceptedBacs ?? network.acceptedBacs,
    admissionMode: c.admissionMode ?? network.admissionMode,
    admission: shared && sameYear ? { ...shared, ...own } : own,
    degree:
      c.degree ?? review.patch.degree ?? (network.degrees.length === 1 ? network.degrees[0] : undefined),
    sources: sources(c.sources, review.patch.sources ?? []),
    thresholds: scores.length ? scores : c.thresholds,
  };
}
// Only the admin preview opts into a draft. No shared catalogue object is mutated.
export function resolveReview(s: Institution, r: Publication | undefined, preview = false): Institution {
  if (!r || r.slug !== s.slug || (!r.verifiedAt && !preview)) return s;
  const patch = r.patch;
  const network: Institution = presentSchool({
    ...s,
    ...patch,
    verifiedAt: r.verifiedAt ?? undefined,
    admission: patch.admission ? { ...s.admission, ...patch.admission } : s.admission,
    sources: sources(s.sources, patch.sources ?? []),
    thresholds: r.thresholds.length ? r.thresholds : s.thresholds,
  });
  network.campuses = s.campuses.map((c) =>
    s.isNetwork
      ? inherit(c, network, r)
      : {
          ...c,
          ...patch,
          programs: network.programs,
          careers: network.careers,
          scholarships: network.scholarships,
          faq: network.faq,
          admission: network.admission,
          sources: network.sources,
          thresholds: network.thresholds,
          verifiedAt: network.verifiedAt,
        },
  );
  return network;
}
export function resolveDirectory(items: Institution[], rows: Publication[], preview = false) {
  const bySlug = new Map(rows.map((r) => [r.slug, r]));
  return items.map((s) => resolveReview(s, bySlug.get(s.slug), preview));
}
