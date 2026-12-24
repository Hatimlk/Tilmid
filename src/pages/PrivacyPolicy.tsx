import React from 'react';
import { Shield, Lock, Eye, FileText } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import SEO from '../components/SEO';

export const PrivacyPolicy: React.FC = () => {
  const { i18n } = useTranslation();
  const isAr = Boolean(i18n.language?.startsWith('ar'));

  return (
    <div className="min-h-screen bg-gray-50 pt-24 pb-20">
      <SEO
        title={isAr ? 'سياسة الخصوصية' : 'Politique de confidentialité'}
        description={
          isAr
            ? 'اطلع على سياسة الخصوصية لمنصة تلميذ: كيف نجمع بياناتك الشخصية ونستخدمها ونحميها أثناء استخدام خدمات التوجيه والمواكبة، وحقوقك في التحكم بها.'
            : 'Consultez la politique de confidentialité de Tilmid : comment nous collectons, utilisons et protégeons vos données personnelles lors de nos services d’orientation et d’accompagnement.'
        }
      />
      <div className="container mx-auto px-4 lg:px-8">
        <div className="max-w-4xl mx-auto">
          {/* Header */}
          <div className="text-center mb-12">
            <div className="inline-flex items-center justify-center p-3 bg-blue-50 text-primary rounded-2xl mb-4">
              <Shield size={32} />
            </div>
            <h1 className="text-3xl md:text-4xl font-extrabold text-gray-900 mb-4">
              {isAr ? 'سياسة الخصوصية' : 'Politique de confidentialité'}
            </h1>
            <p className="text-gray-500 text-lg">
              {isAr
                ? 'نحن نلتزم بحماية خصوصيتك وبياناتك الشخصية'
                : 'Nous nous engageons à protéger votre vie privée et vos données personnelles'}
            </p>
          </div>

          {/* Content Card */}
          <div className="bg-white rounded-3xl shadow-sm border border-gray-100 p-8 md:p-12">
            <div className="prose prose-lg max-w-none text-gray-600 space-y-8">
              <div className="bg-blue-50/50 p-6 rounded-2xl border border-blue-100 mb-8">
                <p className="text-gray-800 font-medium m-0">
                  {isAr
                    ? 'مرحباً بكم في منصة تلميذ. توضح سياسة الخصوصية هذه كيفية جمعنا واستخدامنا وحماية معلوماتكم الشخصية عند استخدامكم لموقعنا وخدماتنا.'
                    : 'Bienvenue sur la plateforme Tilmid. Cette politique de confidentialité explique comment nous collectons, utilisons et protégeons vos informations personnelles lorsque vous utilisez notre site et nos services.'}
                </p>
              </div>

              <section>
                <h2 className="flex items-center gap-3 text-xl font-bold text-gray-900 mb-4">
                  <div className="p-2 bg-gray-100 rounded-lg text-gray-700"><FileText size={20} /></div>
                  {isAr ? '1. المعلومات التي نجمعها' : '1. Informations que nous collectons'}
                </h2>
                <p>
                  {isAr
                    ? 'قد نجمع أنواعاً مختلفة من المعلومات لأغراض متنوعة لتقديم وتحسين خدماتنا لك:'
                    : 'Nous pouvons collecter différents types d’informations à diverses fins pour fournir et améliorer nos services :'}
                </p>
                <ul className="list-disc list-inside space-y-2 marker:text-primary mt-4">
                  <li>
                    <strong>{isAr ? 'المعلومات الشخصية:' : 'Informations personnelles :'}</strong>{' '}
                    {isAr
                      ? 'مثل الاسم، البريد الإلكتروني، ورقم الهاتف عند التسجيل أو التواصل معنا.'
                      : 'telles que le nom, l’adresse e-mail et le numéro de téléphone lors de l’inscription ou d’une prise de contact.'}
                  </li>
                  <li>
                    <strong>{isAr ? 'بيانات الاستخدام:' : 'Données d’utilisation :'}</strong>{' '}
                    {isAr
                      ? 'معلومات حول كيفية الوصول إلى الخدمة واستخدامها (مثل عنوان IP، نوع المتصفح، وقت الزيارة).'
                      : 'informations sur la manière dont le service est consulté et utilisé (adresse IP, type de navigateur, heure de visite).'}
                  </li>
                </ul>
              </section>

              <section>
                <h2 className="flex items-center gap-3 text-xl font-bold text-gray-900 mb-4">
                  <div className="p-2 bg-gray-100 rounded-lg text-gray-700"><Eye size={20} /></div>
                  {isAr ? '2. كيفية استخدام المعلومات' : '2. Utilisation des informations'}
                </h2>
                <p>{isAr ? 'نستخدم البيانات التي نجمعها للأغراض التالية:' : 'Nous utilisons les données collectées aux fins suivantes :'}</p>
                <ul className="list-disc list-inside space-y-2 marker:text-primary mt-4">
                  <li>{isAr ? 'توفير وصيانة خدماتنا التعليمية.' : 'Fournir et maintenir nos services éducatifs et d’orientation.'}</li>
                  <li>{isAr ? 'إعلامك بالتغييرات التي تطرأ على خدماتنا.' : 'Vous informer des évolutions apportées à nos services.'}</li>
                  <li>{isAr ? 'السماح لك بالمشاركة في الميزات التفاعلية لخدمتنا.' : 'Vous permettre de participer aux fonctionnalités interactives de notre service.'}</li>
                  <li>{isAr ? 'توفير الدعم للعملاء.' : 'Assurer le support et l’accompagnement.'}</li>
                  <li>{isAr ? 'جمع التحليلات أو المعلومات القيمة حتى نتمكن من تحسين خدماتنا.' : 'Recueillir des analyses utiles afin d’améliorer nos services.'}</li>
                </ul>
              </section>

              <section>
                <h2 className="flex items-center gap-3 text-xl font-bold text-gray-900 mb-4">
                  <div className="p-2 bg-gray-100 rounded-lg text-gray-700"><Lock size={20} /></div>
                  {isAr ? '3. أمن البيانات' : '3. Sécurité des données'}
                </h2>
                <p>
                  {isAr
                    ? 'أمان بياناتك مهم بالنسبة لنا، ولكن تذكر أنه لا توجد وسيلة نقل عبر الإنترنت أو وسيلة تخزين إلكتروني آمنة بنسبة 100٪. بينما نسعى جاهدين لاستخدام وسائل مقبولة تجارياً لحماية بياناتك الشخصية، لا يمكننا ضمان أمانها المطلق.'
                    : 'La sécurité de vos données est importante pour nous, mais aucune méthode de transmission sur Internet ou de stockage électronique n’est sûre à 100 %. Bien que nous utilisions des moyens commercialement acceptables pour protéger vos données personnelles, nous ne pouvons en garantir la sécurité absolue.'}
                </p>
              </section>

              <section>
                <h2 className="flex items-center gap-3 text-xl font-bold text-gray-900 mb-4">
                  <div className="p-2 bg-gray-100 rounded-lg text-gray-700"><Shield size={20} /></div>
                  {isAr ? '4. ملفات تعريف الارتباط (Cookies)' : '4. Cookies'}
                </h2>
                <p>
                  {isAr
                    ? 'نستخدم ملفات تعريف الارتباط وتقنيات التتبع المماثلة لتتبع النشاط على خدمتنا والاحتفاظ ببعض المعلومات. يمكنك توجيه متصفحك لرفض جميع ملفات تعريف الارتباط أو الإشارة إلى وقت إرسال ملف تعريف الارتباط.'
                    : 'Nous utilisons des cookies et des technologies similaires pour suivre l’activité sur notre service et conserver certaines informations (comme votre préférence de langue). Vous pouvez configurer votre navigateur pour refuser tous les cookies ou vous avertir lorsqu’un cookie est envoyé.'}
                </p>
              </section>

              <section>
                <h2 className="text-xl font-bold text-gray-900 mb-4">
                  {isAr ? '5. تغييرات على سياسة الخصوصية هذه' : '5. Modifications de cette politique de confidentialité'}
                </h2>
                <p>
                  {isAr
                    ? 'قد نقوم بتحديث سياسة الخصوصية الخاصة بنا من وقت لآخر. سنقوم بإعلامك بأي تغييرات عن طريق نشر سياسة الخصوصية الجديدة على هذه الصفحة.'
                    : 'Nous pouvons mettre à jour notre politique de confidentialité de temps à autre. Nous vous informerons de toute modification en publiant la nouvelle politique de confidentialité sur cette page.'}
                </p>
              </section>
            </div>

            <div className="mt-12 pt-8 border-t border-gray-100 text-center">
              <p className="text-sm text-gray-500">
                {isAr
                  ? `آخر تحديث: ${new Date().toLocaleDateString('ar-MA')}`
                  : `Dernière mise à jour : ${new Date().toLocaleDateString('fr-MA')}`}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
