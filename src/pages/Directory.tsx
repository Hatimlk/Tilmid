import { ReactNode, useState, useRef, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Menu, X, Heart } from 'lucide-react';
import { Institution as School, INSTITUTIONS } from '../constants/institutions';
import { citiesAr } from '../constants/schoolInfo';
import ar from '../locales/ar.json';
import { useFavorites, useCompareList } from '../hooks/useSchoolCollections';
import './directory.css';

export const base = '/higher-schools';
export const route = (s: School) => base + '/institution/' + s.slug;
export const whatsapp = 'https://wa.me/212708838299';
const labels: Record<string, string> = {
  ...citiesAr,
  ...ar.higherSchools.fields,
  'Communication & Médias': 'التواصل والإعلام',
  'Arts & Design': 'الفنون والتصميم',
  Droit: 'القانون',
  'Lettres & Sciences humaines': 'الآداب والعلوم الإنسانية',
  Éducation: 'التربية',
  'Défense & Sécurité': 'الدفاع والأمن',
  'Tourisme & Hôtellerie': 'السياحة والفندقة',
  Sport: 'الرياضة',
  'Sciences agronomiques': 'العلوم الزراعية',
  'Bac professionnel': 'البكالوريا المهنية',
  Public: 'عمومي',
  Privé: 'خاص',
  'Semi-public': 'شبه عمومي',
  Militaire: 'عسكري',
  Sélection: 'انتقاء',
  Concours: 'مباراة',
  Dossier: 'دراسة الملف',
  'Accès ouvert': 'ولوج مفتوح',
  Gratuit: 'مجاني',
  Payant: 'مؤدى عنه',
  Technicien: 'تقني',
  'DUT/BTS': 'الدبلوم الجامعي للتكنولوجيا / التقني العالي',
  'Licence/Bachelor': 'إجازة / بكالوريوس',
  Ingénieur: 'مهندس',
  Master: 'ماستر',
  Doctorat: 'دكتوراه',
  Architecte: 'مهندس معماري',
  Officier: 'ضابط',
  'SM A': 'علوم رياضية أ',
  'SM B': 'علوم رياضية ب',
  PC: 'علوم فيزيائية',
  SVT: 'علوم الحياة والأرض',
  Éco: 'اقتصاد',
  Technique: 'تقني',
  Lettres: 'آداب',
  'Arts appliqués': 'فنون تطبيقية',
  '2 ans': 'سنتان',
  '3 à 5 ans': 'من 3 إلى 5 سنوات',
  '6 ans et plus': '6 سنوات فأكثر',
  Type: 'النوع',
  Admission: 'القبول',
  Frais: 'الرسوم',
  Durée: 'المدة',
  Domaine: 'المجال',
  Diplôme: 'الشهادة',
  Ville: 'المدينة',
  Nom: 'الاسم',
  Campus: 'الفروع',
  Bacs: 'البكالوريا',
  Formation: 'التكوين',
  Débouchés: 'الآفاق',
  Questions: 'أسئلة',
  Seuils: 'العتبات',
};
export const types = { public: 'Public', prive: 'Privé', semi_public: 'Semi-public', militaire: 'Militaire' };
export const modes = { concours: 'Concours', dossier: 'Dossier', acces_ouvert: 'Accès ouvert' };
export function useCopy() {
  const { i18n } = useTranslation();
  const rtl = i18n.language.startsWith('ar');
  const l = (fr: string, arabic?: string) => (rtl ? (arabic ?? labels[fr] ?? fr) : fr);
  const name = (s: School) => (rtl ? s.nameAr || s.acronym || s.name : s.nameFr);
  const years = (n: number) => n + ' ' + l('ans', 'سنوات');
  const range = (a?: number, b?: number) =>
    a == null ? '' : a === b || b == null ? String(a) : a + l(' à ', ' إلى ') + b;
  const amount = (n?: number) => n?.toLocaleString('fr-FR').replace(/\s/g, ' ');
  const fees = (s: School) =>
    s.isFree
      ? l('Gratuit')
      : s.feesMin != null
        ? amount(s.feesMin) +
          (s.feesMax != null && s.feesMax !== s.feesMin ? l(' à ', ' إلى ') + amount(s.feesMax) : '')
        : s.isFree === false
          ? l('Payant')
          : '';
  const duration = (s: School) =>
    s.durationMin ? range(s.durationMin, s.durationMax) + l(' ans', ' سنوات') : '';
  const admission = (s: School) =>
    s.admissionMode
      ? l(modes[s.admissionMode])
      : s.admissionMethods.includes('Sélection')
        ? l('Sélection', 'انتقاء')
        : '';
  const cities = (s: School) => s.cities.map((c) => l(c)).join(l(', ', '، '));
  const unit = l('MAD / an', 'درهم في السنة');
  return {
    l,
    rtl,
    name,
    years,
    fees,
    duration,
    admission,
    cities,
    unit,
    lang: rtl ? ('ar' as const) : ('fr' as const),
  };
}
export function Shell({ children, detail = false }: { children: ReactNode; detail?: boolean }) {
  const { l, rtl } = useCopy();
  const { i18n } = useTranslation();
  const [open, set] = useState(false);
  const cta = l('Faire mon orientation', 'ابدأ توجيهي');
  return (
    <div className={'schools ' + (detail ? 'profile' : 'catalog')} dir={rtl ? 'rtl' : 'ltr'}>
      <header className="wrap top">
        <Link to="/">
          <img className="brand" src="/tilmid-logo.png" alt="Tilmid" />
        </Link>
        <nav className={open ? 'expanded' : ''}>
          <Link to="/tawjih">{l('Orientation', 'التوجيه')}</Link>
          <Link aria-current="page" to={base} onClick={() => set(false)}>
            {l('Écoles', 'المدارس')}
          </Link>
          <Link to="/coaching-offer">{l('Accompagnement', 'المواكبة')}</Link>
          <Link className="mobile" to="/tawjih/inscription">
            {cta}
          </Link>
        </nav>
        <button className="language" onClick={() => i18n.changeLanguage(rtl ? 'fr' : 'ar')}>
          {rtl ? 'Français' : 'العربية'}
        </button>
        <Link className="btn desktop" to="/tawjih/inscription">
          {cta}
        </Link>
        <button
          aria-label={l('Menu', 'القائمة')}
          aria-expanded={open}
          className="mobile"
          onClick={() => set(!open)}
        >
          {open ? <X /> : <Menu />}
        </button>
      </header>
      <main>{children}</main>
      <footer className="wrap">
        <span>© 2026 Tilmid</span>
        <a href="mailto:contact@tilmide.ma">contact@tilmide.ma</a>
        <a dir="ltr" href="tel:+212708838299">
          +212 708 838 299
        </a>
      </footer>
    </div>
  );
}
export function Mark({ s }: { s: School }) {
  const { rtl } = useCopy();
  const raw = s.acronym || s.name[0];
  const code = rtl
    ? raw
        .replace(/^Faculté de la Langue Arabe$/, 'كلية اللغة العربية')
        .replace(/^Faculté des Sciences Appliquées$/, 'كلية العلوم التطبيقية')
        .replace('Ingénierie', 'الهندسة')
        .replace('Santé', 'الصحة')
        .split(' ')
        .map((word) => citiesAr[word] || word)
        .join(' ')
    : raw;
  return (
    <span className="mark" dir="auto">
      {s.logoUrl && !['/schools/ena-logo.png', '/schools/ENAA_color_60px.png'].includes(s.logoUrl) ? (
        <img alt="" src={s.logoUrl} />
      ) : (
        <b style={{ fontSize: code.length > 8 ? 12 : code.length > 5 ? 14 : 16 }}>{code}</b>
      )}
    </span>
  );
}
export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { l } = useCopy();
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog aria-label={title} ref={ref} onCancel={close}>
      <div className="row">
        <h2>{title}</h2>
        <button aria-label={l('Fermer', 'إغلاق')} onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function useLists(items = INSTITUTIONS) {
  const fav = useFavorites(),
    cmp = useCompareList();
  const { l, name, cities, duration, admission, fees, unit } = useCopy();
  const [show, set] = useState(false);
  function action(list: typeof fav, s: School) {
    const ids = s.campuses.map((c) => c.id);
    const active = list.hasAny([s.favoriteId, ...ids]);
    return {
      'aria-pressed': active,
      onClick: () => list.toggleCanonical(s.favoriteId, ids),
      disabled: !active && list.isFull,
    };
  }
  const favorite = (s: School, icon = false) => {
    const props = action(fav, s);
    const text = props['aria-pressed']
      ? l('Retirer des favoris', 'حذف من المفضلة')
      : l('Ajouter aux favoris', 'إضافة إلى المفضلة');
    return (
      <button {...props} aria-label={text + ' · ' + name(s)} className={icon ? 'heart' : 'btn secondary'}>
        {icon ? <Heart size={21} fill={props['aria-pressed'] ? 'currentColor' : 'none'} /> : text}
      </button>
    );
  };
  const compare = (s: School) => {
    const props = action(cmp, s);
    return (
      <button {...props} className="btn secondary">
        {props['aria-pressed'] ? l('Retirer', 'حذف') : l('Comparer', 'قارن')}
      </button>
    );
  };
  const selected = items.filter((s) => action(cmp, s)['aria-pressed']);
  const title = l('Comparer', 'المقارنة');
  const bar = selected.length > 0 && (
    <>
      <div className="selection">
        <button onClick={() => set(true)}>
          {title} ({selected.length}/3)
        </button>
        <button aria-label={l('Vider', 'مسح')} onClick={cmp.clear}>
          <X size={18} />
        </button>
      </div>
      {show && (
        <Modal title={title} close={() => set(false)}>
          <div className="compareGrid">
            {selected.map((s) => (
              <article key={s.id}>
                <Link to={route(s)} onClick={() => set(false)}>
                  {name(s)}
                </Link>
                {[
                  l(types[s.type]),
                  cities(s),
                  duration(s),
                  admission(s),
                  fees(s) + (s.feesMin && !s.isFree ? ' ' + unit : ''),
                  s.degrees.map((d) => l(d)).join(', '),
                  s.fields.map((d) => l(d)).join(', '),
                ]
                  .filter(Boolean)
                  .map((v, j) => (
                    <p key={j}>{v}</p>
                  ))}
                {compare(s)}
              </article>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
  return { favorite, compare, bar };
}
