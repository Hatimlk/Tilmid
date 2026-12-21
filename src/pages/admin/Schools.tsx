import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ExternalLink, GraduationCap } from 'lucide-react';
import { api } from '../../lib/api';
import { Review, resolveReview } from '../../constants/directoryReview';
import { getInstitutionBySlug } from '../../constants/institutions';

const root = '/admin/schools';
const date = (s?: string) =>
  s ? new Date(s + 'T12:00:00Z').toLocaleDateString('fr-FR', { dateStyle: 'long' }) : '';
const box = 'rounded-2xl border border-slate-200 bg-white p-6';
const link = 'text-blue-700 font-bold hover:underline';
export default function Schools() {
  const [rows, set] = useState<Review[]>();
  const [error, fail] = useState('');
  const { reviewSlug } = useParams();
  const [params] = useSearchParams();
  const [busy, wait] = useState(false);
  const [query, search] = useState('');
  const load = () =>
    api
      .get('/admin/directory')
      .then(set)
      .catch(() => fail('Impossible de charger les fiches.'));
  useEffect(() => {
    load();
  }, []);
  if (!rows) return <p>{error || 'Chargement des établissements…'}</p>;
  const pending = rows.filter((r) => !r.verifiedAt);
  if (!reviewSlug)
    return (
      <div className="space-y-5">
        <h1 className="font-black text-3xl">Écoles supérieures</h1>
        <p>
          {pending.length} brouillons à contrôler · {rows.length - pending.length} fiches publiées
        </p>
        <Link to={root + '/imports'} className={link}>
          Voir les brouillons importés →
        </Link>
        <input
          className="p-3 rounded-xl border w-full"
          placeholder="Rechercher une école ou un sigle"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <div className={box}>
          {rows
            .filter((r) => (r.title + ' ' + r.slug).toLowerCase().includes(query.toLowerCase()))
            .map((r) => (
              <Link
                className="flex justify-between gap-4 py-3 border-b hover:text-blue-700"
                key={r.slug}
                to={root + '/' + r.slug}
              >
                <b>{r.title}</b>
                <span className="shrink-0">{r.verifiedAt ? 'Publiée' : 'Contrôler →'}</span>
              </Link>
            ))}
        </div>
      </div>
    );
  const r = rows.find((row) => row.slug === reviewSlug);
  const base = getInstitutionBySlug(reviewSlug);
  if (!r || !base) return <Link to={root}>Retour aux écoles</Link>;
  const preview = resolveReview(base, r, true);
  const campus = preview.campuses.find((c) => c.slug === params.get('campus'));
  const target = campus ?? preview;
  const admission = target.admission;
  const publish = async () => {
    if (
      !window.confirm(
        'Publier les données vérifiées de ' +
          r.title +
          (base.isNetwork ? ' pour les ' + base.campuses.length + ' campus du réseau' : '') +
          ' ?',
      )
    )
      return;
    wait(true);
    fail('');
    try {
      await api.post('/admin/directory/' + r.slug + '/publish', { confirmed: true });
      await load();
    } catch {
      fail('Publication impossible. Recharge la page pour vérifier le statut.');
    } finally {
      wait(false);
    }
  };
  return (
    <div className="max-w-6xl mx-auto text-slate-900 space-y-5" key={r.slug}>
      <div className="flex justify-between gap-4 flex-wrap">
        <Link to={root} className={'flex gap-2 items-center ' + link}>
          <ArrowLeft size={18} /> Toutes les écoles
        </Link>
        <a
          className={link + ' flex items-center gap-2'}
          href={'/higher-schools/' + (campus ? campus.slug : 'institution/' + base.slug)}
          target="_blank"
          rel="noreferrer"
        >
          Fiche publique <ExternalLink size={16} />
        </a>
      </div>
      <div className={box}>
        <div className="flex gap-4 items-start">
          <div className="rounded-2xl bg-blue-50 text-blue-700 p-4">
            <GraduationCap size={30} />
          </div>
          <div className="flex-1">
            <div className="flex gap-3 flex-wrap items-center mb-2">
              <strong
                className={
                  r.verifiedAt
                    ? 'text-emerald-800'
                    : 'bg-amber-100 text-amber-900 rounded-full px-3 py-1 text-sm'
                }
              >
                {r.verifiedAt ? 'Validé le ' + date(r.verifiedAt) : 'Brouillon · non publié'}
              </strong>
              <span className="text-slate-600">
                {base.isNetwork
                  ? 'Réseau ' + base.acronym + ' · ' + base.campuses.length + ' campus'
                  : base.cities[0]}
              </span>
            </div>
            <h1 className="text-2xl font-black">{target.name}</h1>
            <p className="text-slate-600">{r.domains.join(' · ')}</p>
          </div>
        </div>
        {base.isNetwork && (
          <label className="block mt-4 font-bold">
            Aperçu du campus
            <select
              value={campus?.slug || ''}
              className="ms-3 border rounded-lg p-2"
              onChange={(e) => {
                const slug = e.target.value;
                window.location.assign(root + '/' + base.slug + (slug ? '?campus=' + slug : ''));
              }}
            >
              <option value="">Tout le réseau</option>
              {base.campuses.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.city}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="grid lg:grid-cols-3 gap-5 items-start">
        <div className={'lg:col-span-2 space-y-5 ' + box}>
          <h2 className="text-xl font-extrabold">
            {campus ? 'Aperçu après validation du réseau' : 'Données proposées'}
          </h2>
          <dl className="grid sm:grid-cols-3 gap-4 bg-blue-50 p-4 rounded-xl">
            {Object.entries({
              Durée: target.durationMin + ' ans',
              Admission:
                { concours: 'Concours', dossier: 'Dossier', acces_ouvert: 'Accès ouvert' }[
                  target.admissionMode!
                ] || '',
              'Date limite': date(admission?.deadline),
              Ouverture: date(admission?.opens),
              Diplôme: campus?.degree || base.degrees.join(', '),
            }).map(
              ([k, v]) =>
                v && (
                  <div key={k}>
                    <dt className="text-slate-600">{k}</dt>
                    <dd className="font-extrabold text-lg">{v}</dd>
                  </div>
                ),
            )}
          </dl>
          {campus && (
            <p className="text-blue-800">
              Les valeurs du réseau complètent les champs vides du campus. Les données propres à {campus.city}{' '}
              restent prioritaires.
            </p>
          )}
          {target.acceptedBacs?.length && (
            <div>
              <h3 className="font-bold mb-2">Bacs après conversion</h3>
              <div className="flex flex-wrap gap-2">
                {target.acceptedBacs.map((b) => (
                  <span className="bg-emerald-50 rounded-lg text-emerald-900 font-bold px-3 py-1" key={b}>
                    {b}
                  </span>
                ))}
              </div>
              <p className="text-sm text-slate-600 mt-2">Libellés d’origine · {r.originalBacs.join(' | ')}</p>
            </div>
          )}
          {admission?.steps && (
            <div>
              <h3 className="font-bold mb-2">Étapes de candidature</h3>
              <ol className="list-decimal ps-5 space-y-1">
                {admission.steps.map((s, i) => (
                  <li key={i}>{s.fr}</li>
                ))}
              </ol>
            </div>
          )}
          {!!target.thresholds?.length && (
            <div>
              <h3 className="font-bold">Seuils de présélection</h3>
              {target.thresholds.map((t) => (
                <p key={t.campus}>
                  {base.campuses.find((c) => c.slug === t.campus)?.city} · {t.year} ·{' '}
                  {t.score.toFixed(2).replace('.', ',')}/20
                </p>
              ))}
            </div>
          )}
        </div>
        <div className={'space-y-4 ' + box}>
          <h2 className="text-xl font-extrabold">Contrôle administrateur</h2>
          {r.note && <p className="bg-amber-50 p-3 rounded-xl text-amber-950">{r.note}</p>}
          <h3 className="font-bold">Sources du brouillon</h3>
          {r.patch.sources?.map((s, j) => (
            <a
              key={s.url}
              href={s.url}
              className={'block break-all ' + link}
              target="_blank"
              rel="noreferrer"
            >
              {j + 1}. {s.label} ↗
            </a>
          ))}
          {!r.verifiedAt && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                publish();
              }}
            >
              <label className="flex gap-2">
                <input required type="checkbox" className="mt-1 self-start w-4 h-4 shrink-0" />
                J’ai vérifié les données et les sources {base.isNetwork ? 'du réseau' : 'de la fiche'}.
              </label>
              <button disabled={busy} className="bg-blue-700 text-white font-bold rounded-xl p-3 mt-4 w-full">
                {base.isNetwork ? 'Valider et publier le réseau' : 'Valider et publier'}
              </button>
            </form>
          )}
          {error && (
            <p role="alert" className="text-red-800">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
