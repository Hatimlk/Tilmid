import ar from '../locales/ar.json';

export const BACS = [
  'SM A',
  'SM B',
  'PC',
  'SVT',
  'Éco',
  'Technique',
  'Lettres',
  'Arts appliqués',
  'Sciences agronomiques',
  'Bac professionnel',
] as const;
export type Bac = (typeof BACS)[number];
export type TextPair = { fr: string; ar: string };
export const ACCESS = {
  apres_bac: { fr: 'Après le bac', ar: 'بعد البكالوريا' },
  bac_plus_2: { fr: 'Après un bac+2', ar: 'بعد بكالوريا+2' },
  bac_plus_3: { fr: 'Après un bac+3', ar: 'بعد بكالوريا+3' },
};
/** Values received from the school file, in French only. They fill gaps and never replace a value. */
export interface Imported {
  accessLevel?: keyof typeof ACCESS;
  admissionNote?: string;
  durationNote?: string;
  feesNote?: string;
  diplomas?: string[];
  recognizedByState?: boolean;
  courses?: { name: string; diploma: string; durationYears?: number }[];
  careerNames?: string[];
}
/** Without a published level, the catalogue's own CPGE / Bac+2 profile rules a school out. */
export const isPostBac = (s: { accessLevel?: Imported['accessLevel']; bacProfiles?: string }) =>
  s.accessLevel ? s.accessLevel === 'apres_bac' : !/CPGE|bac\s*\+\s*[23]/i.test(s.bacProfiles ?? '');
export interface Info extends Imported {
  nameFr: string;
  nameAr?: string;
  logoUrl?: string;
  coverUrl?: string;
  officialWebsite?: string;
  sources: { label: string; url: string }[];
  durationMin?: number;
  durationMax?: number;
  feesMin?: number;
  feesMax?: number;
  isFree?: boolean;
  admissionMode?: 'concours' | 'dossier' | 'acces_ouvert';
  admission?: { year: number; opens?: string; deadline?: string; steps?: TextPair[]; noticeUrl?: string };
  acceptedBacs?: Bac[];
  // Broad source categories are useful for discovery but cannot prove exclusion.
  bacGroups?: Bac[];
  thresholds?: {
    campus: string;
    year: number;
    score: number;
    status: 'officiel' | 'estimation' | 'preselection';
  }[];
  programs?: { name: TextPair; degree: string; duration: number }[];
  scholarships?: TextPair[];
  careers?: TextPair[];
  faq?: { question: TextPair; answer: TextPair }[];
  verifiedAt?: string;
}

// Only reviewed school domains belong here. Directory references stay in sources.
export const supplements: Record<string, Partial<Info>> = {};
export function groupBacs(profile: string): Bac[] {
  const result: Bac[] = [];
  if (/scientifiques|\bsciences$/i.test(profile)) result.push('SM A', 'SM B', 'PC', 'SVT');
  if (/économ/i.test(profile)) result.push('Éco');
  if (/techni|technolog/i.test(profile)) result.push('Technique');
  if (/lettres/i.test(profile)) result.push('Lettres');
  return result;
}
export const families: Record<string, string> = {
  ...ar.higherSchools.schoolFamilies,
  FMD: 'كلية طب الأسنان',
  FLASH: 'كلية اللغات والفنون والعلوم الإنسانية',
  IFMEREE: 'معهد التكوين في مهن الطاقات المتجددة والنجاعة الطاقية',
  IFMIA: 'معهد التكوين في مهن صناعة السيارات',
};
export const citiesAr: Record<string, string> = ar.higherSchools.cities;
export function arabicName(name: string, code: string, city: string) {
  const family = families[code.split(' ')[0]];
  if (name.includes('Sciences de l’Éducation')) return 'كلية علوم التربية بالرباط';
  if (name.includes('Juridiques et Politiques')) return 'كلية العلوم القانونية والسياسية – ' + citiesAr[city];
  if (family) {
    const districts: Record<string, string> = {
      Agdal: 'أكدال',
      Souissi: 'السويسي',
      'Aïn Chock': 'عين الشق',
      'Aïn Sebaâ': 'عين السبع',
      'Ben M’Sick': 'بن مسيك',
      'Dhar El Mahraz': 'ظهر المهراز',
      Sais: 'سايس',
      Semlalia: 'السملالية',
    };
    const district = Object.keys(districts).find((k) => name.includes(k));
    return [family, district && districts[district], citiesAr[city]].filter(Boolean).join(' – ');
  }
  return names[code] || undefined;
}
const names: Record<string, string> = {
  'Faculté de la Langue Arabe': 'كلية اللغة العربية',
  'Faculté des Sciences Appliquées': 'كلية العلوم التطبيقية',
  EMI: 'المدرسة المحمدية للمهندسين',
  ENSIAS: 'المدرسة الوطنية العليا للمعلوماتية وتحليل النظم',
  ENSC: 'المدرسة الوطنية العليا للكيمياء',
  ENSIAD: 'المدرسة الوطنية العليا للذكاء الاصطناعي والرقميات',
  ENSIASD: 'المدرسة الوطنية العليا للذكاء الاصطناعي وعلوم البيانات',
  ISSS: 'المعهد العالي لعلوم الصحة',
  ISS: 'معهد علوم الرياضة',
  ESRFT: 'مدرسة الملك فهد العليا للترجمة',
  ISIC: 'المعهد العالي للإعلام والاتصال',
  'IAV Hassan II': 'معهد الحسن الثاني للزراعة والبيطرة',
  ENAM: 'المدرسة الوطنية للفلاحة',
  ISITT: 'المعهد العالي الدولي للسياحة',
  INBA: 'المعهد الوطني للفنون الجميلة',
  INSAP: 'المعهد الوطني لعلوم الآثار والتراث',
  ISADAC: 'المعهد العالي للفن المسرحي والتنشيط الثقافي',
  INAS: 'المعهد الوطني للعمل الاجتماعي',
  ISMAC: 'المعهد العالي لمهن السمعي البصري والسينما',
  EDHH: 'دار الحديث الحسنية',
  IM6LEC: 'معهد محمد السادس للقراءات والدراسات القرآنية',
  INAU: 'المعهد الوطني للتهيئة والتعمير',
  INPT: 'المعهد الوطني للبريد والمواصلات',
  'IFMBTP Fès': 'معهد التكوين في مهن البناء والأشغال العمومية بفاس',
  ERSSM: 'المدرسة الملكية لمصلحة الصحة العسكرية',
  ERA: 'المدرسة الملكية الجوية',
  ERN: 'المدرسة الملكية البحرية',
  ARM: 'الأكاديمية الملكية العسكرية',
  ERPPLM: 'المدرسة الملكية للأطر شبه الطبية للا مريم',
  UIR: 'الجامعة الدولية للرباط',
  UM6P: 'جامعة محمد السادس متعددة التخصصات التقنية',
  UM6SS: 'جامعة محمد السادس لعلوم الصحة',
  UIASS: 'جامعة الزهراوي الدولية لعلوم الصحة',
  UEMF: 'الجامعة الأورومتوسطية بفاس',
  UIC: 'الجامعة الدولية للدار البيضاء',
  Universiapolis: 'الجامعة الدولية لأكادير – يونيفرسيابوليس',
  UPM: 'الجامعة الخاصة بمراكش',
  UPF: 'الجامعة الخاصة بفاس',
  Mundiapolis: 'جامعة مونديابوليس الخاصة',
  ECC: 'المدرسة المركزية بالدار البيضاء',
  ESCA: 'مدرسة التدبير',
  HEM: 'معهد الدراسات العليا للتدبير',
  HEEC: 'المدرسة العليا للدراسات الاقتصادية والتجارية والهندسية',
  'SUP’MANAGEMENT': 'المدرسة العليا للتدبير والتجارة والمعلوميات',
  IIHEM: 'المعهد الدولي للتعليم العالي بالمغرب',
  EIGSICA: 'مدرسة هندسة النظم الصناعية بالدار البيضاء',
  SUPMTI: 'المدرسة العليا للتدبير والمعلوميات والاتصالات',
  EHEIO: 'المدرسة العليا للدراسات الهندسية',
  EMAA: 'مدرسة تدبير وإدارة الأعمال',
  ISGA: 'المعهد العالي للهندسة والأعمال',
  ISMAGI: 'المعهد العالي للتدبير والإدارة والهندسة المعلوماتية',
  HESTIM: 'المدرسة العليا لعلوم وتقنيات الهندسة والتدبير',
  HECI: 'المدرسة العليا للدراسات التجارية والمعلوماتية',
  'SUP’RH': 'المدرسة العليا لتدبير الموارد البشرية',
  ESSS: 'المدرسة العليا لعلوم الصحة',
  ENSIT: 'مدرسة العلوم الجديدة والهندسة',
  'EMSI Tanger': 'المدرسة المغربية لعلوم المهندس بطنجة',
  HECF: 'المدرسة الخاصة للدراسات العليا المحاسبية والمالية',
  EAMR: 'مدرسة الفنون والمهن بالرباط',
  'SUPTECH SANTÉ': 'المدرسة العليا للهندسة الطبية الحيوية وتقنيات الصحة',
  ESP: 'المدرسة العليا لعلم النفس',
  SUPEMIR: 'المدرسة العليا للوسائط المتعددة والمعلوميات والشبكات',
  EHEB: 'مدرسة الدراسات العليا للتكنولوجيا الحيوية والصحة',
  ESISA: 'المدرسة العليا للهندسة في العلوم التطبيقية',
  ESCGA: 'المدرسة العليا للتجارة وتدبير الأعمال',
  'Art’Com Sup': 'آرت كوم سوب',
  'HIGH-TECH': 'مدرسة التكنولوجيا العالية بالمغرب',
  IHEPS: 'معهد الدراسات العليا شبه الطبية بسوس',
  IPPC: 'المعهد الخاص متعدد التقنيات بالدار البيضاء',
  ISFORT: 'المعهد العالي للتكوين في تكنولوجيا الأغذية والصيدلة الحيوية',
  ESAV: 'المدرسة العليا للفنون البصرية',
  'Com’Sup': 'المدرسة العليا للاتصال والإشهار',
  ESTEM: 'المدرسة العليا لهندسة المعلومات والاتصالات والتدبير والهندسة المدنية',
  'UM6P-SASE': 'مدرسة العلوم التطبيقية والهندسة',
  'UM6P-FGSES': 'كلية الحكامة والعلوم الاقتصادية والاجتماعية',
  'UM6P-SAP+D': 'مدرسة الهندسة المعمارية والتخطيط والتصميم',
  'UM6P-IST&I': 'معهد العلوم والتكنولوجيا والابتكار',
  'UM6SS-FM': 'كلية الطب',
  'UM6SS-FMD': 'كلية طب الأسنان',
  'UM6SS-FP': 'كلية الصيدلة',
  'UM6SS-SIPS': 'علوم التمريض والمهن الصحية',
  'UIC Ingénierie': 'مدرسة الهندسة بالجامعة الدولية للدار البيضاء',
  'UIC Business': 'مدرسة الأعمال بالجامعة الدولية للدار البيضاء',
  'UIC Santé': 'كلية علوم الصحة بالجامعة الدولية للدار البيضاء',
  'EPS-UEMF': 'المدرسة الأورومتوسطية متعددة التقنيات',
  EIDIA: 'مدرسة الهندسة الرقمية والذكاء الاصطناعي',
  EBS: 'المدرسة الأورومتوسطية للأعمال',
  EMADU: 'المدرسة الأورومتوسطية للهندسة المعمارية والتصميم والتعمير',
};
