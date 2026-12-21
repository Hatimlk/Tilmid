import { useDirectory } from '../hooks/useDirectory';
import { useState, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Search, X } from 'lucide-react';
import SEO from '../components/SEO';
import { INSTITUTION_CITIES, Institution } from '../constants/institutions';
import { DEGREES, FIELDS, TYPES, toSlug, degreeGroups } from '../constants/schools';
import { BACS, citiesAr, isPostBac } from '../constants/schoolInfo';
import { Mark, Modal, Shell, route, whatsapp, useCopy, useLists, types, modes } from './Directory';

const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f\u064b-\u065f]/g, '');
const pageSize = 12;
const options = {
  type: TYPES.map((t) => types[t]),
  admission: [...Object.values(modes), 'Sélection'],
  fees: ['Gratuit', 'Payant'],
  duration: ['2 ans', '3 à 5 ans', '6 ans et plus'],
  field: FIELDS,
  degree: DEGREES,
  city: INSTITUTION_CITIES,
  bac: BACS,
};
type Key = keyof typeof options;
const titles: Record<Key, string> = {
  type: 'Type',
  admission: 'Admission',
  fees: 'Frais',
  duration: 'Durée',
  field: 'Domaine',
  degree: 'Diplôme',
  city: 'Ville',
  bac: 'Bacs',
};
const keys = Object.keys(options) as Key[];
const slug = (v: string) => (v === 'Semi-public' ? 'semi_public' : toSlug(v));
const makeIndex = (items: Institution[]) =>
  items.map((s) => ({
    s,
    rows: s.campuses.map((c) => {
      const free = c.isFree,
        years = c.durationMin;
      const mode = c.admissionMode;
      const facets: Record<Key, readonly string[]> = {
        type: [types[c.type]],
        field: c.fields,
        degree: degreeGroups(c.degree),
        city: [c.city],
        bac: isPostBac(c) ? (c.acceptedBacs ?? s.acceptedBacs ?? c.bacGroups ?? []) : [],
        admission: mode ? [modes[mode]] : c.admissionMethods.includes('Sélection') ? ['Sélection'] : [],
        fees: free == null ? [] : [free ? 'Gratuit' : 'Payant'],
        duration: years ? [years <= 2 ? '2 ans' : years <= 5 ? '3 à 5 ans' : '6 ans et plus'] : [],
      };
      return {
        facets,
        text: normalize(
          [
            s.name,
            s.nameAr,
            s.acronym,
            c.name,
            c.nameAr,
            c.acronym,
            c.city,
            citiesAr[c.city],
            c.domain,
            c.degree,
            c.bacProfiles,
            ...c.fields,
          ].join(' '),
        ),
      };
    }),
  }));
export function HigherSchools() {
  const { l, rtl, name, fees, unit, duration, admission } = useCopy();
  const items = useDirectory();
  const indexed = useMemo(() => makeIndex(items), [items]);
  const { favorite, compare, bar } = useLists(items);
  const [params, set] = useSearchParams();
  const [panel, open] = useState<'filters' | 'sort'>();
  const [expanded, expand] = useState<string[]>([]);
  const q = params.get('q') || '',
    sort = params.get('sort') || 'az';
  const selected = (k: Key) =>
    (params.get(k) || '')
      .split(',')
      .map((v) => (k === 'type' && v === 'private' ? 'prive' : v))
      .filter(Boolean);
  const filters = keys
    .map((k) => ({ k, values: options[k].filter((v) => selected(k).includes(slug(v))) }))
    .filter((f) => f.values.length);
  function update(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (key !== 'page') next.delete('page');
    value ? next.set(key, value) : next.delete(key);
    set(next, { replace: key === 'q' });
  }
  function toggle(k: Key, v: string) {
    const a = selected(k),
      value = slug(v);
    update(
      k,
      a.includes(value)
        ? a.filter((x) => x !== value).join(',')
        : k === 'bac'
          ? value
          : [...a, value].join(','),
    );
  }
  const query = normalize(q.trim());
  const counts = new Map<string, number>();
  const results: Institution[] = [];
  for (const { s, rows } of indexed) {
    const counted = new Set<string>();
    let ok = false;
    for (const { facets, text } of rows) {
      if (query && !text.includes(query) && !s.fields.some((f) => normalize(l(f)).includes(query))) continue;
      const failed = filters.filter(({ k, values }) => !values.some((v) => facets[k].includes(v)));
      if (!failed.length) ok = true;
      if (failed.length <= 1)
        for (const k of failed.length ? [failed[0].k] : keys) for (const v of facets[k]) counted.add(k + v);
    }
    if (ok) results.push(s);
    counted.forEach((v) => counts.set(v, (counts.get(v) || 0) + 1));
  }
  const order = (s: Institution) =>
    sort === 'duration' ? (s.durationMin ?? Infinity) : s.isFree ? 0 : (s.feesMin ?? Infinity);
  if (sort === 'duration' || sort === 'fees') results.sort((a, b) => order(a) - order(b));
  if (sort === 'za') results.reverse();
  if (sort === 'city') results.sort((a, b) => a.cities[0].localeCompare(b.cities[0], 'fr'));
  const pages = Math.ceil(results.length / pageSize);
  const page = Math.max(1, Math.min(pages, parseInt(params.get('page') || '1') || 1));
  const visible = results.slice((page - 1) * pageSize, page * pageSize);
  const bac = filters.find((f) => f.k === 'bac')?.values[0];
  const reset = (q || filters.length > 0) && (
    <button className="reset" onClick={() => set({})}>
      {l('Tout effacer', 'مسح الكل')}
    </button>
  );
  const sidebar = (
    <>
      {reset}
      {keys
        .filter((k) => k !== 'bac')
        .map((k) => {
          const list = options[k],
            more = expanded.includes(k);
          return (
            <fieldset key={k}>
              <legend>{l(titles[k])}</legend>
              {list.map((v, j) => {
                const active = selected(k).includes(slug(v));
                if (j >= 6 && !more && !active) return null;
                const n = counts.get(k + v) || 0;
                return (
                  <button key={v} aria-pressed={active} disabled={!active && !n} onClick={() => toggle(k, v)}>
                    {l(v)}
                    <span>{n}</span>
                  </button>
                );
              })}
              {list.length > 6 && (
                <button
                  className="more"
                  aria-expanded={more}
                  onClick={() => expand(more ? expanded.filter((x) => x !== k) : [...expanded, k])}
                >
                  {more ? l('Voir moins', 'عرض أقل') : l('Voir tout', 'عرض الكل')}
                </button>
              )}
            </fieldset>
          );
        })}
    </>
  );
  const sorting = (
    <label>
      {l('Trier par', 'ترتيب حسب')}{' '}
      <select
        value={sort}
        onChange={(e) => {
          update('sort', e.target.value);
          open(undefined);
        }}
      >
        {[
          ['az', 'Nom'],
          ['duration', 'Durée'],
          ['fees', 'Frais'],
          ['za', 'Z → A'],
          ['city', 'Ville'],
        ].map(([key, label]) => (
          <option key={key} value={key}>
            {l(label)}
          </option>
        ))}
      </select>
    </label>
  );
  const title = l('Écoles supérieures au Maroc', 'المدارس العليا بالمغرب');
  const subtitle = l(
    'Compare la durée, les frais et l’admission avant de choisir.',
    'قارن مدة الدراسة والرسوم وشروط القبول قبل الاختيار.',
  );
  const placeholder = l('École, ville ou filière', 'مدرسة أو مدينة أو شعبة');
  const count =
    results.length +
    ' ' +
    l(results.length === 1 ? 'école' : 'écoles', 'مؤسسة') +
    (bac ? l(' pour un bac ', ' لبكالوريا ') + l(bac) : '');
  const filterLabel = l('Filtres', 'تصفية'),
    sortLabel = l('Trier', 'ترتيب');
  return (
    <Shell>
      <SEO
        title={title}
        description={subtitle}
        jsonLd={[
          {
            '@type': 'ItemList',
            itemListElement: visible.map((s, j) => ({
              '@type': 'ListItem',
              position: (page - 1) * pageSize + j + 1,
              name: name(s),
              url: 'https://tilmide.ma' + route(s),
            })),
          },
        ]}
      />
      <section className="hero">
        <div className="wrap">
          <h1>{title}</h1>
          <p>{subtitle}</p>
          <div className="search">
            <Search size={20} />
            <input
              type="search"
              value={q}
              onChange={(e) => update('q', e.target.value)}
              placeholder={placeholder}
              aria-label={placeholder}
            />
            {q && (
              <button aria-label={l('Effacer', 'مسح')} onClick={() => update('q', '')}>
                <X />
              </button>
            )}
          </div>
          <div className="bacs">
            <strong>{l('Ton bac :', 'البكالوريا')}</strong>
            {BACS.map((v) => (
              <button key={v} aria-pressed={bac === v} onClick={() => toggle('bac', v)}>
                {l(v)}
              </button>
            ))}
          </div>
        </div>
      </section>
      <div className="wrap listing" id="results">
        <aside className="desktop">{sidebar}</aside>
        <section>
          <div className="row results">
            <h2 aria-live="polite">{count}</h2>
            <div className="desktop">{sorting}</div>
            <div className="mobile">{reset}</div>
          </div>
          {bac && (
            <p className="bacNote">
              {l(
                'Les résultats incluent les profils généraux. Vérifie la série acceptée dans l’avis d’admission.',
                'تشمل النتائج فئات عامة. تأكد من قبول شعبتك في إعلان القبول.',
              )}
            </p>
          )}
          <div className="cards">
            {visible.map((s) => {
              const city =
                l(s.cities[0]) +
                (s.cities.length > 1
                  ? ' + ' + (s.cities.length - 1) + l(s.cities.length === 2 ? ' ville' : ' villes', ' مدن')
                  : '');
              const facts = [
                ['Ville', city],
                ['Durée', duration(s)],
                ['Admission', admission(s)],
              ];
              return (
                <article className="schoolCard" key={s.id}>
                  <Mark s={s} />
                  <span className={'badge ' + s.type}>{l(types[s.type])}</span>
                  {favorite(s, true)}
                  <div className="names">
                    <h3>{name(s)}</h3>
                    {!rtl && s.nameAr && (
                      <p dir="rtl" lang="ar">
                        {s.nameAr}
                      </p>
                    )}
                    {s.fields.length > 0 && (
                      <div className="fieldLine">
                        {s.fields
                          .slice(0, 2)
                          .map((v) => l(v))
                          .join(' · ')}
                      </div>
                    )}
                  </div>
                  <dl>
                    {facts.map(
                      ([k, v]) =>
                        v && (
                          <div key={k}>
                            <dt>{l(k)}</dt>
                            <dd>{v}</dd>
                          </div>
                        ),
                    )}
                  </dl>
                  <strong className="mobile summary">
                    {[
                      l(types[s.type]),
                      s.cities.length > 1 ? s.cities.length + l(' villes', ' مدن') : city,
                      duration(s),
                      admission(s) &&
                        (s.admissionMode === 'acces_ouvert' ? '' : l('sur ', '')) +
                          admission(s).toLowerCase(),
                    ]
                      .filter(Boolean)
                      .join(l(', ', '، '))}
                  </strong>
                  <div className="cardBottom">
                    {fees(s) && (
                      <div className={s.isFree ? 'price free' : 'price'}>
                        {fees(s)}
                        {!s.isFree && s.feesMin != null && <small>{unit}</small>}
                      </div>
                    )}
                    <div className="actions">
                      <Link
                        state={{ from: location.pathname + location.search }}
                        className="btn"
                        to={route(s)}
                      >
                        {l('Voir la fiche', 'عرض التفاصيل')}
                      </Link>
                      {compare(s)}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
          {!results.length && (
            <div className="empty">
              <h3>{l('Aucune école trouvée', 'لم نعثر على أي مؤسسة')}</h3>
              {l('Retire un filtre ou modifie ta recherche.', 'احذف أحد الفلاتر أو غيّر بحثك.')}
              {reset}
            </div>
          )}
          {pages > 1 && (
            <nav className="pages">
              {[...new Set([1, page - 1, page, page + 1, pages])]
                .filter((n) => n > 0 && n <= pages)
                .map((n) => (
                  <button
                    key={n}
                    aria-current={page === n ? 'page' : undefined}
                    onClick={() => {
                      update('page', String(n));
                      document.getElementById('results')?.scrollIntoView();
                    }}
                  >
                    {n}
                  </button>
                ))}
            </nav>
          )}
        </section>
      </div>
      <section className="guidance">
        <div className="wrap row">
          <div>
            <h2>{l('Tu hésites entre plusieurs écoles ?', 'هل تحتار بين عدة مدارس؟')}</h2>
            <p>
              {l(
                'Fais le test d’orientation ou parle à un conseiller Tilmid.',
                'اجتز اختبار التوجيه أو تحدث مع مستشار تلميذ.',
              )}
            </p>
          </div>
          <Link className="btn" to="/tawjih/inscription">
            {l('Commencer mon orientation', 'ابدأ توجيهي')}
          </Link>
          <a className="btn green" href={whatsapp}>
            {l('Parler sur WhatsApp', 'تواصل عبر واتساب')}
          </a>
        </div>
      </section>
      <div className="dock mobile">
        <button className="btn" onClick={() => open('filters')}>
          {filterLabel}
          {filters.length ? ' (' + filters.length + ')' : ''}
        </button>
        <button className="btn secondary" onClick={() => open('sort')}>
          {sortLabel}
        </button>
      </div>
      {panel && (
        <Modal title={panel === 'sort' ? sortLabel : filterLabel} close={() => open(undefined)}>
          {panel === 'sort' ? (
            sorting
          ) : (
            <>
              {sidebar}
              <button className="btn apply" onClick={() => open(undefined)}>
                {count}
              </button>
            </>
          )}
        </Modal>
      )}
      {bar}
    </Shell>
  );
}
