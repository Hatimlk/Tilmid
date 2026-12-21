import { useDirectory } from '../hooks/useDirectory';
import { ReactNode, useState, useEffect } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import SEO from '../components/SEO';
import { buildInstitution, Institution } from '../constants/institutions';
import { BACS, Bac } from '../constants/schoolInfo';
import { Shell, Mark, Modal, base, route, useCopy, useLists, whatsapp, types } from './Directory';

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
function Reminder({ s, year }: { s: Institution; year?: number }) {
  const { l, name } = useCopy();
  const [phone, set] = useState('');
  return (
    <form
      className="reminder"
      onSubmit={(e) => {
        e.preventDefault();
        const msg =
          l('Je souhaite être prévenu des inscriptions pour ', 'أرغب في تلقي تنبيه عند فتح التسجيل في ') +
          name(s) +
          l('. J’accepte d’être contacté sur WhatsApp au ', '. أوافق على التواصل معي عبر واتساب على الرقم ') +
          phone;
        window.open(whatsapp + '?text=' + encodeURIComponent(msg), '_blank', 'noopener,noreferrer');
      }}
    >
      <h2>
        {s.admissionMode === 'concours'
          ? l('Ne rate pas le concours', 'لا تفوّت المباراة') + (year ? ' ' + year : '')
          : l('Ouverture des inscriptions', 'فتح التسجيل')}
      </h2>
      <p>
        {l('Envoie ta demande sur WhatsApp pour recevoir une alerte.', 'أرسل طلبك عبر واتساب لتلقي تنبيه.')}
      </p>
      <label>
        {l('Ton numéro WhatsApp', 'رقم واتساب')}
        <input
          required
          autoComplete="tel"
          dir="ltr"
          type="tel"
          value={phone}
          onChange={(e) => set(e.target.value)}
          pattern="(0|\+212)\s*[67](\s*[0-9]){8}"
          placeholder="06 00 00 00 00"
          title={l('Numéro marocain commençant par 06, 07 ou +212', 'رقم مغربي يبدأ بـ 06 أو 07 أو ‎+212')}
        />
      </label>
      <label className="consent">
        <input type="checkbox" required />
        {l(
          'J’accepte que Tilmid me contacte sur WhatsApp pour cette alerte.',
          'أوافق على أن تتواصل معي تلميذ عبر واتساب لهذا التنبيه.',
        )}
      </label>
      <Link to="/privacy-policy" target="_blank">
        {l('Politique de confidentialité', 'سياسة الخصوصية')}
      </Link>
      <button className="btn">{l('Me prévenir', 'نبّهني')}</button>
      <a href={whatsapp}>{l('Parler à un conseiller', 'تحدث مع مستشار')}</a>
    </form>
  );
}
function Detail({ s, parent, items }: { s: Institution; parent: Institution; items: Institution[] }) {
  const { l, lang, rtl, name, admission, duration, fees, cities, years, unit } = useCopy();
  const { favorite, compare, bar } = useLists(items);
  const location = useLocation();
  const [bac, choose] = useState<Bac>();
  const [show, set] = useState(false);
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
  const next = a && Math.max(a.year + 1, Number(today.slice(0, 4)));
  const contest = s.admissionMode === 'concours';
  const event = contest ? l('Concours', 'مباراة') : l('Inscriptions', 'التسجيل');
  const groups = s.acceptedBacs ?? s.bacGroups ?? [];
  const cutoffs = s.thresholds || [];
  const sections: { id: string; label: string; heading: string; body: ReactNode }[] = [];
  function add(id: string, label: string, heading: string, body: ReactNode) {
    sections.push({ id, label, heading, body });
  }
  const labels: Record<string, string> = {
    bacs: l('Bacs acceptés', 'البكالوريا المقبولة'),
    campus: cutoffs.length ? l('Seuils et campus', 'العتبات والفروع') : l('Campus'),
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
  if (a || admission(s))
    add(
      'admission',
      l('Admission'),
      l('Admission'),
      <>
        {a?.deadline ? (
          <div className="notice">
            <h3>
              {expired
                ? event + ' ' + next + l(' · dates pas encore annoncées', ' · لم تعلن المواعيد بعد')
                : event + ' ' + a.year}
            </h3>
            <p>
              {expired
                ? l('La dernière échéance connue était le ', 'آخر أجل معروف هو ')
                : l('Clôture le ', 'آخر أجل هو ')}
              {date(a.deadline)}
            </p>
          </div>
        ) : (
          <strong>{admission(s)}</strong>
        )}
        {a?.opens && !expired && (
          <p>
            {l('Ouverture le ', 'بداية التسجيل في ')}
            {date(a.opens)}
          </p>
        )}
        {a?.steps?.length ? (
          <ol className="steps">
            {a.steps.map((v, j) => (
              <li key={j}>
                <strong>
                  {j === 0 ? phases[0] : j === a.steps!.length - 1 && contest ? phases[2] : phases[1]}
                </strong>
                <p>{v[lang]}</p>
              </li>
            ))}
          </ol>
        ) : null}
      </>,
    );
  if (groups.length)
    add(
      'bacs',
      l('Bacs'),
      l('Ton bac est-il accepté ?', 'هل تقبل بكالوريتك؟'),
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
            ? l('Profils indiqués · ', 'الشعب المذكورة · ') + groups.map((v) => l(v)).join(join)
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
                    'La source ne confirme pas cette série. Consulte l’avis avant de candidater.',
                    'المصدر لا يؤكد قبول هذه الشعبة. راجع الإعلان قبل الترشح.',
                  )}
        </p>
      </>,
    );
  const campusLabel = cutoffs.length
    ? l('Seuils de présélection par campus', 'عتبات الانتقاء الأولي حسب الفرع')
    : l('Campus');
  add(
    'campus',
    cutoffs.length ? l('Seuils') : l('Campus'),
    campusLabel,
    <div className="tableBox">
      <table>
        <thead>
          <tr>
            <th>{l('Ville')}</th>
            {!!cutoffs.length && (
              <>
                <th>{l('Seuil', 'العتبة')}</th>
                <th>{l('Source', 'المصدر')}</th>
              </>
            )}
            <th>{l('Campus', 'الفرع')}</th>
          </tr>
        </thead>
        <tbody>
          {s.campuses.map((c) => {
            const rows = cutoffs.filter((t) => t.campus === c.slug || t.campus === c.city);
            return (
              <tr key={c.slug}>
                <td>{s.isNetwork ? <Link to={base + '/' + c.slug}>{l(c.city)}</Link> : l(c.city)}</td>
                {!!cutoffs.length && (
                  <>
                    <td>
                      {rows.map((t) => (
                        <div key={t.year}>
                          {t.score.toLocaleString(rtl ? 'ar-MA' : 'fr-FR', { minimumFractionDigits: 2 })} / 20
                        </div>
                      ))}
                    </td>
                    <td>
                      {rows.map((t) => (
                        <div key={t.year}>
                          {t.status === 'preselection' ? (
                            <a
                              href={
                                s.sources.find(
                                  (x) =>
                                    x.label.includes(String(t.year)) && /Seuil|Présélection/.test(x.label),
                                )?.url
                              }
                            >
                              {architecture ? '9rayti' : 'Le Matin'} · {t.year}
                            </a>
                          ) : t.status === 'officiel' ? (
                            l('Officiel', 'رسمي')
                          ) : (
                            l('Estimation', 'تقدير')
                          )}
                        </div>
                      ))}
                    </td>
                  </>
                )}
                <td>
                  <a
                    href={
                      'https://www.google.com/maps/search/?api=1&query=' +
                      encodeURIComponent(c.name + ' ' + c.city + ' Maroc')
                    }
                    target="_blank"
                    rel="noreferrer"
                  >
                    {l('Voir la carte', 'الخريطة')}
                  </a>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>,
  );
  if (s.fields.length || degrees || s.programs?.length)
    add(
      'formation',
      l('Formation'),
      l('Formation'),
      <>
        <p>
          {architecture
            ? l(
                'Le cycle d’architecture dure douze semestres. Les ateliers de projet associent dessin, conception des bâtiments, techniques de construction et étude de la ville.',
                'يمتد تكوين المهندس المعماري على اثني عشر فصلاً. تجمع ورشات المشروع بين الرسم وتصميم المباني وتقنيات البناء ودراسة المدينة.',
              )
            : s.fields.map((v) => l(v)).join(join)}
        </p>
        {degrees && !s.programs?.length && <h3>{degrees}</h3>}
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
  const alert = contest ? l('Me prévenir du concours', 'نبّهني للمباراة') : l('Me prévenir', 'نبّهني');
  return (
    <Shell detail>
      <SEO title={title} description={desc} image={s.coverUrl} jsonLd={schema} />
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
                <h1>{title}</h1>
                {!rtl && s.nameAr && (
                  <p lang="ar" dir="rtl">
                    {s.nameAr}
                  </p>
                )}
                <p className="desktop">
                  {rtl ? type : 'Établissement ' + type.toLowerCase()}. {cities(s)}.
                </p>
              </div>
            </div>
            <div className="actions desktop">
              {sections[0].id === 'admission' && (
                <a className="btn" href="#admission">
                  {l('Comment candidater', 'كيفية الترشح')}
                </a>
              )}
              {favorite(parent)}
              {compare(parent)}
            </div>
          </div>
          {s.coverUrl && (
            <figure className="cover desktop">
              <img
                src={s.coverUrl}
                alt={
                  architecture
                    ? l('Entrée de l’ENA de Rabat', 'مدخل المدرسة الوطنية للهندسة المعمارية بالرباط')
                    : title
                }
              />
              {architecture && (
                <figcaption>
                  <a href="https://lematin.ma/express/2020/acces-aux-etablissements-formation-ministere-lamenagement-territoire-opte-selection-nationale/340113.html">
                    {l('Campus de Rabat', 'فرع الرباط')} · Le Matin
                  </a>
                </figcaption>
              )}
            </figure>
          )}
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
              <h2>{x.heading}</h2>
              {x.body}
            </section>
          ))}
          <div className="mobile tools">
            {favorite(parent)}
            {compare(parent)}
          </div>
        </div>
        <aside>
          <div className="desktop">
            <Reminder s={s} year={expired ? next : a?.year} />
          </div>
          <div className="sources">
            <h3>{l('Sources', 'المصادر')}</h3>
            {architecture && s.isNetwork && (
              <a href="https://ena.enarabat.ac.ma/">
                {l('Site officiel de l’ENA de Rabat', 'الموقع الرسمي لمدرسة الرباط')}
              </a>
            )}
            {s.officialWebsite && (
              <a href={s.officialWebsite}>{l('Site officiel de l’école', 'الموقع الرسمي للمؤسسة')}</a>
            )}
            {a?.noticeUrl && <a href={a.noticeUrl}>{l('Avis de concours', 'إعلان المباراة')}</a>}
            <details>
              <summary>
                {l('Autres références', 'مراجع أخرى')} ({s.sources.length})
              </summary>
              {s.sources.map((source) => (
                <a key={source.url} href={source.url}>
                  {rtl ? new URL(source.url).hostname : source.label}
                </a>
              ))}
            </details>
            {s.verifiedAt && (
              <p>
                {l('Vérifié par Tilmid le ', 'تحققت تلميذ من المعلومات بتاريخ ')}
                {date(s.verifiedAt)}
              </p>
            )}
            {parent.isNetwork && parent !== s && (
              <Link to={route(parent)}>{l('Tous les campus', 'جميع الفروع')}</Link>
            )}
            <a
              href={
                'mailto:contact@tilmide.ma?subject=' +
                encodeURIComponent(l('Correction · ', 'تصحيح · ') + title)
              }
            >
              {l('Signaler une erreur', 'الإبلاغ عن خطأ')}
            </a>
          </div>
        </aside>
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
      <div className="mobile dock">
        <button className="btn" onClick={() => set(true)}>
          {alert}
        </button>
        <a className="btn green" href={whatsapp}>
          {l('WhatsApp', 'واتساب')}
        </a>
      </div>
      {show && (
        <Modal title={alert} close={() => set(false)}>
          <Reminder s={s} year={expired ? next : a?.year} />
        </Modal>
      )}
      {bar}
    </Shell>
  );
}
