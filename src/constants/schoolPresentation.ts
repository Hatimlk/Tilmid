import type { Institution } from './institutions';
import type { TextPair, Info } from './schoolInfo';

const pair = (fr: string, ar: string): TextPair => ({ fr, ar });
const question = (fr: string, ar: string, answer: TextPair) => ({ question: pair(fr, ar), answer });
const names: Record<string, TextPair> = {
  ena: pair('Diplôme national d’architecte', 'الدبلوم الوطني لمهندس معماري'),
  ensa: pair('Diplôme d’ingénieur d’État', 'دبلوم مهندس الدولة'),
  ensam: pair('Diplôme d’ingénieur d’État', 'دبلوم مهندس الدولة'),
  encg: pair('Diplôme des ENCG', 'دبلوم المدارس الوطنية للتجارة والتسيير'),
  est: pair('Diplôme universitaire de technologie', 'الدبلوم الجامعي للتكنولوجيا'),
  fst: pair('Licence en sciences et techniques', 'الإجازة في العلوم والتقنيات'),
  ens: pair('Licence en éducation', 'الإجازة في التربية'),
  esef: pair('Licence en éducation', 'الإجازة في التربية'),
  'enam-meknes': pair('Ingénieur d’État en sciences agronomiques', 'مهندس دولة في العلوم الزراعية'),
};
const careers: Record<string, TextPair[]> = {
  ens: [pair('Enseignement', 'التدريس'), pair('Accompagnement pédagogique', 'المواكبة التربوية')],
  encg: [
    pair('Finance', 'المالية'),
    pair('Audit', 'التدقيق'),
    pair('Marketing', 'التسويق'),
    pair('Gestion commerciale', 'التدبير التجاري'),
  ],
  ensa: [
    pair('Ingénierie', 'الهندسة'),
    pair('Études techniques', 'الدراسات التقنية'),
    pair('Gestion de projet', 'إدارة المشاريع'),
  ],
  ensam: [
    pair('Production industrielle', 'الإنتاج الصناعي'),
    pair('Conception mécanique', 'التصميم الميكانيكي'),
    pair('Méthodes et qualité', 'الطرق والجودة'),
  ],
  'enam-meknes': [
    pair('Ingénierie agronomique', 'الهندسة الزراعية'),
    pair('Conseil agricole', 'الاستشارة الفلاحية'),
  ],
};
export function presentSchool(s: Institution): Institution {
  if (!s.verifiedAt || !s.durationMin) return s;
  const education = s.slug === 'faculte-des-sciences-de-l-education-rabat-rabat';
  const dental = s.slug.startsWith('fmd-'),
    medical = s.slug.startsWith('fmp-');
  const kind = education || s.slug === 'esef' ? 'ens' : s.slug;
  const licence = /^(fs-|fsjes-|flsh-|faculte-des-sciences-ben-m-sick-)/.test(s.slug);
  if (!names[kind] && !dental && !medical && !licence) return s;
  const program =
    names[kind] ??
    (dental
      ? pair('Doctorat en médecine dentaire', 'دكتوراه في طب الأسنان')
      : medical
        ? pair('Doctorat en médecine', 'دكتوراه في الطب')
        : pair('Licence', 'الإجازة'));
  const years = s.durationMin;
  const faq: NonNullable<Info['faq']> = [];
  if (s.slug === 'ena') {
    faq.push(
      question(
        'Comment intégrer l’ENA ?',
        'كيف ألتحق بالمدرسة الوطنية للهندسة المعمارية؟',
        pair(
          'En 2026, les candidats devaient se préinscrire en ligne. Seuls les candidats présélectionnés pouvaient passer l’écrit.',
          'في سنة 2026 كان التسجيل القبلي عبر الإنترنت إلزامياً، ولم يجتز الامتحان الكتابي إلا المترشحون المنتقون.',
        ),
      ),
    );
  }
  faq.push(
    question(
      'Combien de temps durent les études ?',
      'كم تدوم الدراسة؟',
      pair(
        program.fr + ' · ' + years + ' ans après le bac.',
        program.ar + ' · ' + years + ' سنوات بعد البكالوريا.',
      ),
    ),
  );
  if (s.slug === 'ena') {
    faq.push(
      question(
        'L’ENA est-elle gratuite ?',
        'هل الدراسة مجانية؟',
        pair(
          'La scolarité est gratuite. En 2026, les frais de dossier du concours étaient de 100 DH.',
          'الدراسة مجانية. بلغت مصاريف ملف المباراة سنة 2026 مائة درهم.',
        ),
      ),
    );
    faq.push(
      question(
        'Puis-je choisir ma ville ?',
        'هل يمكنني اختيار المدينة؟',
        pair(
          'Oui. En 2026, tu devais choisir une seule école parmi les six au moment de la préinscription. Ce choix était définitif.',
          'نعم. في سنة 2026 كان عليك اختيار مدرسة واحدة من بين المدارس الست عند التسجيل القبلي، وكان الاختيار نهائياً.',
        ),
      ),
    );
  } else if (s.isNetwork) {
    faq.push(
      question(
        'Dans quelles villes puis-je étudier ?',
        'في أي مدن يمكنني الدراسة؟',
        pair(
          'Le réseau compte ' + s.cities.length + ' villes. Les conditions peuvent varier selon la filière.',
          'تضم الشبكة عدة مدن. قد تختلف الشروط حسب الشعبة.',
        ),
      ),
    );
  } else if (s.admissionMode === 'acces_ouvert') {
    faq.push(
      question(
        'Où dois-je m’inscrire ?',
        'أين أسجل؟',
        pair(
          'Vérifie la sectorisation auprès de la faculté de ' + s.cities[0] + ' avant ta préinscription.',
          'تحقق من التوزيع الجغرافي لدى الكلية قبل التسجيل القبلي.',
        ),
      ),
    );
  } else if (s.thresholds?.length) {
    faq.push(
      question(
        'La présélection garantit-elle une place ?',
        'هل يضمن الانتقاء الأولي مقعداً؟',
        pair(
          'Non. La présélection permet de passer le concours. L’admission dépend ensuite du classement et des places ouvertes.',
          'لا. يسمح الانتقاء الأولي باجتياز المباراة، ثم يتوقف القبول على الترتيب والمقاعد المتاحة.',
        ),
      ),
    );
  }
  return {
    ...s,
    programs: s.programs ?? [{ name: program, degree: s.degrees[0] || '', duration: years }],
    careers:
      s.careers ??
      careers[kind] ??
      (dental ? [pair('Médecine dentaire', 'طب الأسنان')] : medical ? [pair('Médecine', 'الطب')] : undefined),
    faq: s.faq ?? faq,
    scholarships: s.scholarships ?? [
      pair(
        'Vérifie les conditions et le calendrier de la campagne sur le portail Minhaty.',
        'تحقق من شروط الاستفادة ومواعيد الترشح عبر بوابة منحتي.',
      ),
    ],
  };
}
