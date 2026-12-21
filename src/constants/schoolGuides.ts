import type { Institution } from './institutions';

// Each entry pairs a course overview with an exercise the student can try.
type Guide = [string, string, string, string];
const guides: Record<string, Guide> = {
  ena: [
    'À l’ENA, tu apprends à transformer les besoins des habitants en espaces. En atelier, tu passes du relevé d’un site aux esquisses, puis aux plans et aux maquettes. La construction et l’urbanisme t’aident à situer ton projet dans son quartier.',
    'في المدرسة الوطنية للهندسة المعمارية تتعلم كيف تحول حاجات السكان إلى فضاءات. تنطلق في الورشة من دراسة الموقع، ثم ترسم التصاميم وتنجز المجسمات وتدرس علاقة المبنى بالحي.',
    'Dessine le plan de ta chambre à l’échelle. Propose deux aménagements et explique comment la lumière et les déplacements ont guidé tes choix.',
    'ارسم غرفتك بمقياس محدد واقترح طريقتين لترتيبها. وضّح كيف أثرت الإضاءة وسهولة التنقل في اختياراتك.',
  ],
  ensa: [
    'Le parcours post-bac des ENSA commence par deux années préparatoires intégrées, suivies de trois années en cycle ingénieur. Les spécialités varient selon l’école. Compare les filières avant de classer tes choix de villes.',
    'يبدأ المسار بسنتين تحضيريتين مدمجتين ثم ثلاث سنوات في سلك المهندس. تختلف التخصصات من مدرسة إلى أخرى، فقارن الشعب قبل ترتيب المدن.',
    'Choisis un problème du quotidien, comme l’attente à la cantine. Mesure le temps perdu, propose une solution puis trouve comment tester son efficacité.',
    'اختر مشكلة مثل الانتظار في المطعم. قس وقت الانتظار واقترح حلاً وحدد كيف ستختبر فعاليته.',
  ],
  'ensa-agadir-agadir': [
    'À Agadir, le génie informatique fait partie des parcours du cycle ingénieur. Après la préparation scientifique, cette voie te mène de l’analyse d’un besoin à la conception et au test d’une application.',
    'تضم مدرسة أكادير مسار الهندسة المعلوماتية. بعد التكوين العلمي، تتعلم تحليل الحاجات وتصميم التطبيقات واختبارها.',
    'Imagine une application de covoiturage entre étudiants. Quelles données faut-il pour proposer un trajet sans publier les coordonnées des passagers ?',
    'تخيل تطبيقاً لتقاسم التنقل بين الطلبة. ما المعلومات الضرورية لاقتراح رحلة دون نشر بيانات الركاب؟',
  ],
  encg: [
    'Dans une ENCG, tu étudies le fonctionnement d’une organisation avant de te spécialiser en commerce ou en gestion. La finance, l’audit et le marketing abordent des questions différentes, de la rentabilité au choix des clients.',
    'تدرس في المدرسة الوطنية للتجارة والتسيير طريقة عمل المقاولة قبل التخصص في التجارة أو التسيير. تختلف أسئلة المالية والتدقيق والتسويق من حساب الربحية إلى فهم الزبناء.',
    'Prépare le budget d’un événement étudiant. Calcule combien de billets il faut vendre pour couvrir les dépenses, puis teste un autre prix.',
    'ضع ميزانية لنشاط طلابي واحسب عدد التذاكر اللازمة لتغطية النفقات ثم جرّب سعراً آخر.',
  ],
  ensam: [
    'Les Arts et Métiers relient conception mécanique, procédés de fabrication et organisation industrielle. Une pièce doit fonctionner, mais aussi pouvoir être produite, contrôlée et entretenue.',
    'يجمع التكوين بين التصميم الميكانيكي وطرق التصنيع والتنظيم الصناعي. ينبغي أن تكون القطعة قابلة للإنتاج والمراقبة والصيانة.',
    'Décompose un vélo en sous-ensembles. Pour chaque pièce, cherche pourquoi le fabricant a choisi ce matériau et cette forme.',
    'حلّل أجزاء دراجة وابحث عن سبب اختيار مادة وشكل كل قطعة.',
  ],
  est: [
    'Les EST proposent des parcours technologiques courts. Pour choisir ton DUT, regarde les travaux pratiques et les missions de stage associés à chaque spécialité.',
    'تقدم المدارس العليا للتكنولوجيا تكوينات تقنية قصيرة. قارن الأشغال التطبيقية ومهام التدريب في كل تخصص قبل اختيار الدبلوم الجامعي للتكنولوجيا.',
    'Cherche deux offres de stage dans le secteur qui t’intéresse et compare les outils demandés avec les modules de la filière.',
    'قارن الأدوات المطلوبة في عرضين للتدريب مع وحدات الشعبة التي تهمك.',
  ],
  fst: [
    'En FST, les sciences fondamentales servent à résoudre des problèmes techniques. Le choix du parcours de licence dépend du tronc commun suivi et des spécialités ouvertes dans ta faculté.',
    'توظف كليات العلوم والتقنيات العلوم الأساسية لحل مسائل تقنية. يرتبط اختيار مسار الإجازة بالجذع المشترك والتخصصات المتاحة في الكلية.',
    'Repère les prérequis de deux parcours qui te plaisent et vérifie quel tronc commun permet de garder les deux options.',
    'قارن متطلبات مسارين يهمانك وابحث عن الجذع المشترك الذي يتيح كليهما.',
  ],
  Éducation: [
    'Étudier l’éducation, c’est apprendre à expliquer une notion, à repérer les difficultés d’un élève et à adapter une activité au niveau de la classe. Le choix de la discipline et du cycle scolaire compte autant que celui de la ville.',
    'تتعلم في مجال التربية شرح المفاهيم وفهم صعوبات المتعلم وتكييف الأنشطة مع مستوى القسم. انتبه للمادة والسلك الدراسي عند اختيار المسار.',
    'Explique une fraction à un enfant avec un dessin, puis avec des objets. Demande-lui de créer son propre exemple.',
    'اشرح الكسور لطفل بالرسم ثم بأشياء ملموسة واطلب منه ابتكار مثال.',
  ],
  médecine: [
    'Le parcours de médecine relie les sciences du corps humain à la pratique clinique. Au fil des stages, tu apprends à interroger un patient, à interpréter des observations et à travailler en équipe.',
    'تربط دراسة الطب علوم جسم الإنسان بالممارسة السريرية. خلال التداريب تتعلم محاورة المريض وتحليل الملاحظات والعمل ضمن فريق.',
    'Interroge un étudiant sur sa semaine de stage, le temps de révision et le contact avec les patients.',
    'اسأل طالب طب عن أسبوع التدريب ووقت المراجعة والتعامل مع المرضى.',
  ],
  dentaire: [
    'La médecine dentaire associe prévention, diagnostic et soins bucco-dentaires. La précision du geste et la capacité à rassurer un patient y ont une place importante.',
    'يجمع طب الأسنان بين الوقاية والتشخيص والعلاج ويحتاج إلى دقة اليد والقدرة على طمأنة المريض.',
    'Renseigne-toi sur le passage des exercices sur modèles aux premiers soins encadrés en clinique.',
    'اسأل عن الانتقال من التدرب على المجسمات إلى العلاج تحت الإشراف في العيادة.',
  ],
  'ensias-rabat': [
    'À l’ENSIAS, l’informatique s’étudie à travers la conception de logiciels et de systèmes d’information. Compare les parcours selon la place donnée aux données, aux réseaux et au développement.',
    'تدرس في المدرسة تصميم البرمجيات ونظم المعلومات. قارن المسارات حسب حصة البيانات والشبكات والتطوير.',
    'Modélise les prêts d’une bibliothèque. Comment retrouver les livres disponibles et éviter de prêter deux fois le même exemplaire ?',
    'صمم نظاماً لإعارة الكتب يحدد المتاح ويمنع إعارة النسخة نفسها مرتين.',
  ],
};
const prompts: Record<string, [string, string]> = {
  Architecture: [
    'Observe une place de ta ville. Où les gens s’arrêtent-ils et comment améliorerais-tu les zones d’ombre et les accès ?',
    'راقب ساحة في مدينتك. أين يتوقف الناس وكيف يمكنك تحسين الظل والولوج؟',
  ],
  Ingénierie: [
    'Compare les projets de fin d’études de deux filières. Distingue le temps passé en conception, en programmation et sur le terrain.',
    'قارن مشاريع التخرج في شعبتين وانتبه للوقت المخصص للتصميم والبرمجة والعمل الميداني.',
  ],
  'Commerce & Management': [
    'Compare deux commerces du quartier. Comment le prix, l’emplacement et le service influencent-ils le choix des clients ?',
    'قارن متجرين في الحي وادرس تأثير السعر والموقع والخدمة على اختيار الزبناء.',
  ],
  'Informatique & Digital': [
    'Crée une petite page qui permet de filtrer une liste. Fais-la tester par un ami et améliore ce qui lui pose problème.',
    'أنشئ صفحة لتصفية قائمة ودع صديقاً يجربها ثم حسّن ما وجده صعباً.',
  ],
  'Lettres & Sciences humaines': [
    'Choisis deux récits du même événement. Repère les différences de vocabulaire, de contexte et de point de vue.',
    'قارن روايتين للحدث نفسه وحدد اختلاف المفردات والسياق ووجهات النظر.',
  ],
  'Économie & Statistique': [
    'Suis le prix d’un panier de produits pendant un mois. Représente les variations et distingue les constats des hypothèses.',
    'تتبع أسعار سلة منتجات لمدة شهر ومثّل تغيرها وميّز بين الملاحظة والفرضية.',
  ],
  Droit: [
    'Lis un contrat de location. Identifie les engagements de chaque partie et les clauses qui demandent une explication.',
    'اقرأ عقد كراء وحدد التزامات الطرفين والبنود التي تحتاج إلى شرح.',
  ],
  Sciences: [
    'Pose une question mesurable, choisis une variable à modifier et note ce que tu dois garder constant pour comparer tes résultats.',
    'اطرح سؤالاً قابلاً للقياس واختر متغيراً وحدد ما يجب تثبيته لمقارنة النتائج.',
  ],
  'Médecine & Santé': [
    'Compare deux métiers de la santé selon la place du contact avec les patients, des analyses et du travail en équipe.',
    'قارن مهنتين صحيتين من حيث التواصل مع المرضى والتحاليل والعمل الجماعي.',
  ],
  'Agriculture & Vétérinaire': [
    'Compare les besoins en eau de deux cultures de ta région et cherche comment les exploitants adaptent l’irrigation.',
    'قارن حاجات محصولين في منطقتك من الماء وكيف يكيّف الفلاحون الري.',
  ],
  'Arts & Design': [
    'Crée deux versions d’une affiche pour des publics différents. Justifie tes choix de composition, de couleur et de typographie.',
    'صمم ملصقين لجمهورين مختلفين واشرح اختيار الألوان والخطوط والتكوين.',
  ],
  'Communication & Médias': [
    'Raconte le même événement dans un article court puis dans un reportage audio. Quels détails gardes-tu dans chaque format ?',
    'احك الحدث نفسه في مقال قصير ثم في تقرير صوتي. ما التفاصيل التي تحتفظ بها؟',
  ],
  'Défense & Sécurité': [
    'Vérifie les conditions d’âge, les critères d’aptitude et les engagements après la formation avant de constituer ton dossier.',
    'تحقق من شروط السن واللياقة والالتزامات بعد التكوين قبل إعداد الملف.',
  ],
  Sport: [
    'Compare la préparation d’une séance sportive et l’organisation d’un tournoi pour distinguer encadrement et gestion.',
    'قارن إعداد حصة رياضية بتنظيم دوري للتمييز بين التأطير والتدبير.',
  ],
  'Tourisme & Hôtellerie': [
    'Prépare un circuit de deux jours pour une famille. Prévois le budget, les trajets et une alternative en cas de pluie.',
    'خطط لرحلة عائلية ليومين وحدد الميزانية والتنقل وبديلًا عند المطر.',
  ],
};
// Field-level guidance makes no claims about an individual school's course list.
const fields: Record<string, [string, string]> = {
  Sciences: [
    'En sciences, compare la part des mathématiques, des expériences et de l’analyse de données. Regarde notamment les options qui restent accessibles après la première année.',
    'قارن بين حصة الرياضيات والتجارب وتحليل البيانات في المسارات العلمية وتحقق من الخيارات المتاحة بعد السنة الأولى.',
  ],
  Ingénierie: [
    'Pour choisir une spécialité en ingénierie, pars du type de projet qui t’intéresse. Concevoir une structure, automatiser une usine et développer un logiciel mobilisent des compétences différentes.',
    'اختر التخصص الهندسي حسب نوع المشروع الذي يهمك. فتصميم منشأة وأتمتة مصنع وتطوير برنامج تتطلب مهارات مختلفة.',
  ],
  Architecture: [
    'L’architecture part de l’échelle du bâtiment, tandis que l’urbanisme s’intéresse aussi aux transports, aux espaces publics et aux usages d’un quartier. Compare les projets réalisés en atelier.',
    'تهتم الهندسة المعمارية بالمبنى، بينما يشمل التعمير النقل والفضاءات العامة واستعمالات الحي. قارن المشاريع المنجزة في الورشات.',
  ],
  'Arts & Design': [
    'Compare les travaux des étudiants pour comprendre la place du dessin, du récit visuel et des outils numériques. Si un portfolio est demandé, montre aussi les étapes de création.',
    'قارن أعمال الطلبة لفهم مكانة الرسم والسرد البصري والأدوات الرقمية. إن طُلب ملف أعمال فأبرز مراحل الإبداع أيضاً.',
  ],
  'Commerce & Management': [
    'En commerce, tu t’intéresses aux clients et aux marchés. En gestion, tu suis aussi les ressources, les coûts et les décisions de l’entreprise. Compare les études de cas proposées.',
    'تركز التجارة على الزبناء والأسواق، بينما يشمل التسيير موارد المقاولة وتكاليفها وقراراتها. قارن دراسات الحالة المقترحة.',
  ],
  'Communication & Médias': [
    'De l’enquête au montage, un même sujet peut mobiliser plusieurs métiers. Compare la place de l’écriture, de la prise de son et de la réalisation dans le parcours visé.',
    'من التحقيق إلى المونتاج، تتدخل مهن مختلفة في الموضوع نفسه. قارن حصة الكتابة والتسجيل الصوتي والإخراج في المسار المطلوب.',
  ],
  'Défense & Sécurité': [
    'Le choix dépend du métier visé, des conditions de vie en formation et des responsabilités à la sortie. Renseigne-toi sur les affectations et la part de pratique sur le terrain.',
    'يرتبط الاختيار بالمهنة وظروف التكوين والمسؤوليات بعد التخرج. استفسر عن التعيين وحصة التدريب الميداني.',
  ],
  Droit: [
    'En droit, tu apprends à qualifier des faits, retrouver la règle applicable et défendre un raisonnement. Compare le droit public et le droit privé ainsi que la langue des cours.',
    'تتعلم تكييف الوقائع وتحديد القاعدة القانونية وبناء الحجة. قارن القانون العام والخاص وتحقق من لغة التدريس.',
  ],
  'Économie & Statistique': [
    'L’économie cherche à expliquer des phénomènes comme l’évolution des prix ou de l’emploi. Les statistiques permettent d’en mesurer l’ampleur et de tester des hypothèses.',
    'يدرس الاقتصاد ظواهر مثل تغير الأسعار والتشغيل، ويساعد الإحصاء على قياسها واختبار الفرضيات.',
  ],
  'Informatique & Digital': [
    'Créer une application, administrer un réseau ou analyser des données sont des activités distinctes. Examine les projets demandés pour repérer celle qui occupe le plus de place.',
    'تختلف برمجة التطبيقات عن إدارة الشبكات وتحليل البيانات. راجع المشاريع المطلوبة لتعرف النشاط الأكثر حضوراً.',
  ],
  'Lettres & Sciences humaines': [
    'Les langues, l’histoire et les sciences sociales demandent des méthodes différentes. Compare la place de la lecture, de la rédaction et des enquêtes de terrain dans chaque parcours.',
    'تختلف مناهج اللغات والتاريخ والعلوم الاجتماعية. قارن حصة القراءة والكتابة والبحث الميداني في كل مسار.',
  ],
  'Médecine & Santé': [
    'Pour comparer des formations en santé, regarde les gestes que tu apprendras, les lieux de stage et le diplôme nécessaire pour exercer le métier visé.',
    'قارن بين المهارات العملية وأماكن التدريب والشهادة المطلوبة لمزاولة المهنة الصحية التي تهمك.',
  ],
  Sport: [
    'Dans le sport, accompagner un athlète et gérer un club demandent des savoir-faire distincts. Vérifie la place de la physiologie, de la pédagogie et de la gestion.',
    'تختلف مهارات تأطير الرياضي عن إدارة نادٍ. تحقق من حصة وظائف الأعضاء والتربية والتدبير.',
  ],
  'Tourisme & Hôtellerie': [
    'L’accueil, la gestion d’un hébergement et la création de circuits touristiques impliquent des rythmes de travail différents. Compare les langues pratiquées et les missions de stage.',
    'يختلف إيقاع العمل بين الاستقبال وتدبير الإيواء وإعداد الرحلات. قارن اللغات المستعملة ومهام التدريب.',
  ],
  'Agriculture & Vétérinaire': [
    'Le travail sur les cultures, l’élevage et la santé animale répond à des besoins différents. Regarde les activités de terrain et les conditions d’accès à chaque spécialité.',
    'تختلف مهام الإنتاج النباتي وتربية المواشي والصحة الحيوانية. راجع الأنشطة الميدانية وشروط الولوج إلى كل تخصص.',
  ],
};
export function schoolGuide(s: Institution, parent: Institution, rtl: boolean) {
  const key = parent.slug.startsWith('fmp-')
    ? 'médecine'
    : parent.slug.startsWith('fmd-')
      ? 'dentaire'
      : parent.slug;
  const g = guides[s.slug] ?? guides[key] ?? guides[s.fields[0]];
  return {
    intro: g?.[rtl ? 1 : 0] ?? fields[s.fields[0]]?.[rtl ? 1 : 0],
    exercise: g?.[rtl ? 3 : 2] ?? prompts[s.fields[0]]?.[rtl ? 1 : 0],
  };
}
