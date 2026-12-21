import {
  BookOpen,
  MapPin,
  GraduationCap,
  Route,
  Lightbulb,
  Wallet,
  Briefcase,
  MessagesSquare,
  ArrowUpRight,
  CheckCircle2,
} from 'lucide-react';
import { schoolGuide } from '../constants/schoolGuides';
import { useDirectory } from '../hooks/useDirectory';
import { ReactNode, useState, useEffect } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import SEO from '../components/SEO';
import { buildInstitution, Institution } from '../constants/institutions';
import { BACS, Bac } from '../constants/schoolInfo';
import { Shell, Mark, base, route, useCopy, useLists, types } from './Directory';

export function InstitutionDetail() {
  const { slug, institutionSlug } = useParams();
  const items = useDirectory();
  const parent = slug
    ? items.find((i) => i.campuses.some((c) => c.slug === slug))
    : items.find((i) => i.slug === institutionSlug);
  if (!parent) return <Navigate to={base} replace />;
  const campus = parent.campuses.find((c) => c.slug === slug);
  const s = campus ? buildInstitution(parent.id, campus.name, campus.acronym, [campus], false) : parent;
  return <Detail items={items} key={s.slug} s={s} parent={parent} />;
}
function Detail({ s, parent, items }: { s: Institution; parent: Institution; items: Institution[] }) {
  const { l, lang, rtl, name, admission, duration, fees, cities, years, unit } = useCopy();
  const { favorite, compare, bar } = useLists(items);
  const location = useLocation();
  const [bac, choose] = useState<Bac>();
  const guide = schoolGuide(s, parent, rtl);
  const icons: Record<string, typeof BookOpen> = {
    formation: BookOpen,
    admission: Route,
    bacs: GraduationCap,
    campus: MapPin,
    fees: Wallet,
    jobs: Briefcase,
    faq: MessagesSquare,
  };
  const [active, activate] = useState('');
  useEffect(() => {
    const els = [...document.querySelectorAll<HTMLElement>('.content section')];
    const onScroll = () => {
      const id = els.filter((el) => el.getBoundingClientRect().top <= 100).pop()?.id || els[0]?.id;
      activate(id);
    };
    onScroll();
    window.addEventListener('scroll', onScroll);
    return () => window.removeEventListener('scroll', onScroll);
  }, [s.slug, s.verifiedAt]);
  const back = location.state?.from;
  const architecture = parent.slug === 'ena' && !!s.verifiedAt;
  const title = architecture && s.isNetwork && !rtl ? 'École Nationale d’Architecture' : name(s),
    type = l(types[s.type]);
  const money = fees(s) + (s.feesMin != null && !s.isFree ? ' ' + unit : '');
  const join = rtl ? '، ' : ', ';
  const degrees = s.degrees.map((v) => l(v)).join(join);
  const facts = [
    ['Durée', duration(s)],
    ['Frais', money],
    ['Admission', admission(s)],
    ['Diplôme', degrees],
    ['Campus', s.cities.length > 1 ? s.cities.length + l(' villes', ' مدن') : cities(s)],
  ].filter(([, v]) => v);
  const date = (v: string) =>
    new Date(v + 'T12:00:00Z').toLocaleDateString(rtl ? 'ar-MA' : 'fr-FR', {
      dateStyle: 'long',
      timeZone: 'Africa/Casablanca',
    });
  const a = s.admission;
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Casablanca' }).format(new Date());
  const expired = a?.deadline && a.deadline < today;
  const contest = s.admissionMode === 'concours';
  const groups = s.acceptedBacs ?? s.bacGroups ?? [];
  const sections: { id: string; label: string; heading: string; body: ReactNode }[] = [];
  function add(id: string, label: string, heading: string, body: ReactNode) {
    sections.push({ id, label, heading, body });
  }
  const labels: Record<string, string> = {
    bacs: s.acceptedBacs ? l('Bacs acceptés', 'البكالوريا المقبولة') : l('Profils de bac', 'شعب البكالوريا'),
    campus: l('Campus'),
    fees: money ? l('Frais et bourses', 'الرسوم والمنح') : l('Bourses', 'المنح'),
  };
  const bacName = (v: Bac) =>
    rtl
      ? l(v)
      : ((
          {
            'SM A': 'Sciences Math A',
            'SM B': 'Sciences Math B',
            PC: 'Physique-Chimie',
            Éco: 'Sciences Éco',
          } as Record<string, string>
        )[v] ?? v);
  const phases = [
    l('Préinscription en ligne', 'التسجيل القبلي'),
    l('Présélection', 'الانتقاء الأولي'),
    l('Concours', 'المباراة'),
  ];
  const selective =
    contest ||
    s.admissionMode === 'dossier' ||
    admission(s) === l('Sélection', 'انتقاء') ||
    !!s.thresholds?.length;
  if (a || admission(s) || selective)
    add(
      'admission',
      l('Admission'),
      l('Comment candidater ?', 'كيف تترشح؟'),
      <>
        {a?.deadline && !expired && (
          <div className="notice">
            <h3>
              {l('Clôture le ', 'آخر أجل هو ')}
              {date(a.deadline)}
            </h3>
          </div>
        )}
        {!a?.steps?.length && (
          <p>
            {s.admissionMode === 'acces_ouvert'
              ? l(
                  'Avant la préinscription, vérifie la zone géographique desservie par la faculté et les pièces demandées pour ton bac.',
                  'قبل التسجيل الأولي، تحقق من التوزيع الجغرافي للكلية والوثائق المطلوبة حسب البكالوريا.',
                )
              : l(
                  'Vérifie les conditions de la filière, prépare tes relevés de notes et conserve la confirmation de dépôt de ton dossier.',
                  'تحقق من شروط الشعبة وجهز كشوف النقط واحتفظ بوصل إيداع الملف.',
                )}
          </p>
        )}
        {a?.opens && a.opens >= today && !expired && (
          <p>
            {l('Ouverture le ', 'بداية التسجيل في ')}
            {date(a.opens)}
          </p>
        )}
        {a?.steps?.length ? (
          <ol className="steps">
            {a.steps.map((v, j) => (
              <li key={j}>
                <b aria-hidden="true">0{j + 1}</b>
                <strong>
                  {j === 0 ? phases[0] : j === a.steps!.length - 1 && contest ? phases[2] : phases[1]}
                </strong>
                <p>{v[lang]}</p>
              </li>
            ))}
          </ol>
        ) : null}
        {selective && (
          <p className="variation">
            {l(
              'Les seuils de présélection changent chaque année selon les candidatures et les places disponibles. Ils peuvent aussi varier d’un campus à l’autre.',
              'تتغير عتبات الانتقاء الأولي كل سنة حسب عدد الترشيحات والمقاعد المتاحة، وقد تختلف من مؤسسة إلى أخرى.',
            )}
          </p>
        )}
      </>,
    );
  if (groups.length)
    add(
      'bacs',
      l('Bacs'),
      s.acceptedBacs
        ? l('Ton bac est-il accepté ?', 'هل تقبل بكالوريتك؟')
        : l('Quels profils de bac ?', 'ما شعب البكالوريا المناسبة؟'),
      <>
        <div className="chips">
          {BACS.map((v) => (
            <button aria-pressed={bac === v} key={v} onClick={() => choose(v)}>
              {bacName(v)}
            </button>
          ))}
        </div>
        <p role="status" className={'answer ' + (bac && groups.includes(bac) ? 'accepted' : '')}>
          {!bac
            ? l('Choisis ton bac pour vérifier ton profil.', 'اختر شعبة البكالوريا للتحقق من ملفك.')
            : s.acceptedBacs
              ? groups.includes(bac)
                ? bac === 'Bac professionnel'
                  ? l(
                      'Seules certaines spécialités professionnelles sont admises. Vérifie ta spécialité dans l’avis du concours.',
                      'تُقبل بعض التخصصات المهنية فقط. راجع تخصصك في إعلان المباراة.',
                    )
                  : l(
                      'Oui, le bac ' +
                        bacName(bac) +
                        (a?.year
                          ? ' permettait de candidater en ' + a.year + '.'
                          : ' figure parmi les séries acceptées.'),
                      'نعم، شعبة ' + bacName(bac) + ' مقبولة' + (a?.year ? ' في سنة ' + a.year : '') + '.',
                    )
                : l('Non, ce bac ne figure pas parmi les séries acceptées.', 'لا، هذه الشعبة غير مقبولة.')
              : groups.includes(bac)
                ? l(
                    'Ton bac correspond au profil indiqué. Vérifie les conditions dans l’avis de cette année.',
                    'شعبتك تناسب الفئة المذكورة. راجع شروط إعلان هذه السنة.',
                  )
                : l(
                    'Vérifie auprès de l’établissement si ta série est admise pour cette filière.',
                    'تأكد من المؤسسة أن شعبتك مقبولة في هذا المسار.',
                  )}
        </p>
      </>,
    );
  add(
    'campus',
    l('Campus'),
    s.isNetwork ? l('Où étudier ?', 'أين تدرس؟') : l('Localisation', 'الموقع'),
    <>
      <div className="locations">
        {s.campuses.map((c) => (
          <div key={c.slug}>
            {s.isNetwork ? (
              <Link to={base + '/' + c.slug}>
                <strong>{l(c.city)}</strong>
              </Link>
            ) : (
              <strong>{l(c.city)}</strong>
            )}
            <a
              href={
                'https://www.google.com/maps/search/?api=1&query=' +
                encodeURIComponent(c.name + ' ' + c.city + ' Maroc')
              }
              target="_blank"
              rel="noreferrer"
            >
              {l('Voir la carte', 'الخريطة')}
              <ArrowUpRight size={16} />
            </a>
          </div>
        ))}
      </div>
      {parent.isNetwork && parent !== s && (
        <Link className="networkLink" to={route(parent)}>
          {l('Voir tous les campus', 'جميع الفروع')}
        </Link>
      )}
    </>,
  );
  if (s.fields.length || degrees || s.programs?.length)
    add(
      'formation',
      l('Formation'),
      l('Que vas-tu étudier ?', 'ماذا ستدرس؟'),
      <>
        <div className="overview">
          <div>
            {guide.intro && <p>{guide.intro}</p>}
            <div className="subjects">
              {s.fields.map((v) => (
                <span key={v}>{l(v)}</span>
              ))}
            </div>
          </div>
          {guide.exercise && (
            <div className="exercise">
              <strong>
                <Lightbulb size={19} />
                {l('À toi d’essayer', 'جرّب بنفسك')}
              </strong>
              <p>{guide.exercise}</p>
            </div>
          )}
        </div>
        {degrees && !s.programs?.length && (
          <div className="program">
            <strong>{degrees}</strong>
          </div>
        )}
        {s.programs?.map((p, j) => (
          <div key={j} className="program">
            <strong>{p.name[lang]}</strong>
            <span>{years(p.duration)}</span>
            <span>
              {l('Bac + ', 'بكالوريا + ')}
              {p.duration}
            </span>
            <span>{s.cities.length > 1 ? s.cities.length + l(' villes', ' مدن') : cities(s)}</span>
          </div>
        ))}
      </>,
    );
  if (money || s.scholarships?.length)
    add(
      'fees',
      l('Frais'),
      labels.fees,
      <div className="funding">
        {money && (
          <div>
            <h3 className={s.isFree ? 'free' : ''}>{s.isFree ? '0 ' + unit : money}</h3>
            {architecture && (
              <p>
                {l(
                  'Scolarité gratuite. Frais de dossier du concours 2026 de 100 DH.',
                  'الدراسة مجانية. بلغت رسوم ملف مباراة 2026 مائة درهم.',
                )}
              </p>
            )}
          </div>
        )}
        {s.scholarships?.map((v, j) => (
          <div key={j}>
            <h3>
              <a href="https://www.minhaty.ma/" target="_blank" rel="noreferrer">
                {l('Bourse Minhaty', 'منحة منحتي')}
              </a>
            </h3>
            <p>{v[lang]}</p>
          </div>
        ))}
      </div>,
    );
  if (s.careers?.length)
    add(
      'jobs',
      l('Débouchés'),
      l('Débouchés'),
      <div className="chips">
        {s.careers.map((v, j) => (
          <strong key={j}>{v[lang]}</strong>
        ))}
      </div>,
    );
  if (s.faq?.length)
    add(
      'faq',
      l('Questions'),
      l('Questions fréquentes', 'أسئلة شائعة'),
      s.faq.map((f, j) => (
        <details key={j} open={j === 0}>
          <summary>{f.question[lang]}</summary>
          <p>{f.answer[lang]}</p>
        </details>
      )),
    );
  const score = (i: Institution) =>
    Number(s.fields.some((f) => i.fields.includes(f))) * 2 +
    Number(s.cities.some((v) => i.cities.includes(v)));
  const similar = items
    .filter((i) => i.id !== parent.id && score(i))
    .sort((a, b) => score(b) - score(a))
    .slice(0, 3);
  const url = 'https://tilmide.ma' + location.pathname;
  const schema = [
    {
      '@type': 'CollegeOrUniversity',
      name: title,
      alternateName: s.acronym,
      url,
      address: !s.isNetwork
        ? { '@type': 'PostalAddress', addressLocality: s.cities[0], addressCountry: 'MA' }
        : undefined,
      subOrganization: s.isNetwork
        ? s.campuses.map((c) => ({
            '@type': 'CollegeOrUniversity',
            name: rtl ? c.nameAr : c.name,
            url: 'https://tilmide.ma' + base + '/' + c.slug,
            address: { '@type': 'PostalAddress', addressLocality: c.city, addressCountry: 'MA' },
          }))
        : undefined,
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: l('Écoles', 'المدارس'), item: 'https://tilmide.ma' + base },
        { '@type': 'ListItem', position: 2, name: title, item: url },
      ],
    },
    ...(s.faq?.length
      ? [
          {
            '@type': 'FAQPage',
            mainEntity: s.faq.map((f) => ({
              '@type': 'Question',
              name: f.question[lang],
              acceptedAnswer: { '@type': 'Answer', text: f.answer[lang] },
            })),
          },
        ]
      : []),
  ];
  const desc = [title, type, cities(s), admission(s), degrees].filter(Boolean).join(' · ');
  const order = ['formation', 'admission', 'bacs', 'campus', 'fees', 'jobs', 'faq'];
  sections.sort((x, y) => order.indexOf(x.id) - order.indexOf(y.id));
  return (
    <Shell detail>
      <SEO title={title} description={desc} jsonLd={schema} />
      <div className="mast">
        <div className="wrap">
          <div>
            <div className="row">
              <Link to={typeof back === 'string' && back.startsWith(base) ? back : base}>
                {rtl ? '→' : '←'} {l('Toutes les écoles', 'جميع المدارس')}
              </Link>
              <img className="brand mobile" src="/tilmid-logo.png" alt="Tilmid" />
            </div>
            <div className="identity">
              <Mark s={s} />
              <div>
                <span className="schoolType">
                  <CheckCircle2 size={15} />
                  {type}
                  {s.isNetwork ? ' · ' + s.cities.length + l(' villes', ' مدن') : ' · ' + cities(s)}
                </span>
                <h1>{title}</h1>
                {!rtl && s.nameAr && (
                  <p lang="ar" dir="rtl">
                    {s.nameAr}
                  </p>
                )}
              </div>
            </div>
            <div className="actions desktop">
              {sections.some((x) => x.id === 'admission') && (
                <a className="btn" href="#admission">
                  {l('Comment candidater', 'كيفية الترشح')}
                </a>
              )}
              {favorite(parent)}
              {compare(parent)}
            </div>
          </div>
        </div>
      </div>
      <div className="facts">
        <dl className="wrap">
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt>{l(k)}</dt>
              <dd className={k === 'Frais' && s.isFree ? 'free' : ''}>{v}</dd>
            </div>
          ))}
        </dl>
      </div>
      <nav className="toc">
        <div className="wrap">
          {sections.map((x) => (
            <a key={x.id} aria-current={active === x.id ? 'location' : undefined} href={'#' + x.id}>
              <span className="desktop">{labels[x.id] ?? x.label}</span>
              <span className="mobile">{x.label}</span>
            </a>
          ))}
        </div>
      </nav>
      <div className="wrap columns">
        <div className="content">
          {sections.map((x) => (
            <section key={x.id} id={x.id}>
              <h2>
                {(() => {
                  const Icon = icons[x.id];
                  return <Icon aria-hidden="true" size={22} />;
                })()}
                {x.heading}
              </h2>
              {x.body}
            </section>
          ))}
          <div className="mobile tools">
            {favorite(parent)}
            {compare(parent)}
          </div>
        </div>
      </div>
      {!!similar.length && (
        <section className="similar">
          <div className="wrap">
            <h2>{l('Écoles similaires', 'مدارس مشابهة')}</h2>
            <div className="cards">
              {similar.map((i) => (
                <Link key={i.id} to={route(i)}>
                  <h3>{name(i)}</h3>
                  <p>
                    {l(types[i.type])} ·{' '}
                    {i.cities.length > 1 ? i.cities.length + l(' villes', ' مدن') : cities(i)}{' '}
                    {duration(i) && ' · ' + duration(i)}
                  </p>
                </Link>
              ))}
            </div>
          </div>
        </section>
      )}
      {bar}
    </Shell>
  );
}
