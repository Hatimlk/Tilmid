import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../lib/api';

interface Row {
  slug: string;
  title: string;
  confidence: string;
  publishedAt: string | null;
}
type Difference = [field: string, site: unknown, file: unknown, action: string];
interface Detail extends Omit<Row, 'confidence'> {
  payload: {
    sources?: string[];
    quality: { confidence: string; missing?: string[]; toVerify?: string[] };
  };
  differences: Difference[];
}
const root = '/admin/schools/imports';
const box = 'rounded-2xl border border-slate-200 bg-white p-6';
const link = 'text-blue-700 font-bold hover:underline';
const names: Record<string, string> = {
  'about.accessLevel': 'Niveau d’accès',
  'about.admissionMode': 'Admission',
  'about.admissionNote': 'Précision sur l’admission',
  'about.diplomas': 'Diplômes',
  'about.durationMin': 'Durée minimale',
  'about.durationMax': 'Durée maximale',
  'about.durationNote': 'Précision sur la durée',
  'about.feesMinMAD': 'Frais minimum (MAD)',
  'about.feesMaxMAD': 'Frais maximum (MAD)',
  'about.feesNote': 'Précision sur les frais',
  'about.isFree': 'Gratuit',
  'about.recognizedByState': 'Reconnue par l’État',
  acceptedBacs: 'Bacs acceptés',
  acronym: 'Sigle',
  careers: 'Débouchés',
  cities: 'Villes',
  description: 'Description',
  domains: 'Domaines',
  nameAr: 'Nom arabe',
  nameFr: 'Nom français',
  officialWebsite: 'Site officiel',
  programs: 'Filières',
  type: 'Type',
  university: 'Université',
};
function show(v: unknown): string {
  if (Array.isArray(v)) return v.map(show).join(' · ');
  if (typeof v === 'boolean') return v ? 'Oui' : 'Non';
  if (v && typeof v === 'object')
    return Object.entries(v)
      .map(([k, x]) => (k === 'durationYears' ? x + ' ans' : x))
      .filter(Boolean)
      .join(', ');
  return String(v ?? '');
}
const status = (r: Row) =>
  (r.publishedAt ? 'Publiée' : 'Brouillon') + (r.confidence === 'faible' ? ' · confiance faible' : '');

export default function SchoolImports() {
  const { importSlug } = useParams();
  return importSlug ? <ImportDetail key={importSlug} slug={importSlug} /> : <ImportList />;
}
function ImportList() {
  const [rows, set] = useState<Row[]>();
  const [error, fail] = useState('');
  const [query, search] = useState('');
  const [state, filter] = useState('');
  useEffect(() => {
    api
      .get('/admin/directory/imports')
      .then(set)
      .catch(() => fail('Impossible de charger les brouillons.'));
  }, []);
  if (!rows) return <p>{error || 'Chargement des brouillons…'}</p>;
  const states = [...new Set(rows.map(status))];
  return (
    <div className="space-y-5">
      <Link to="/admin/schools" className={link}>
        ← Écoles supérieures
      </Link>
      <h1 className="font-black text-3xl">Brouillons importés</h1>
      <p>{states.map((s) => rows.filter((r) => status(r) === s).length + ' ' + s).join(' / ')}</p>
      <div className="flex gap-3 flex-wrap">
        <input
          className="p-3 rounded-xl border flex-1"
          aria-label="Rechercher une école"
          placeholder="Rechercher une école ou un sigle"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <select
          className="p-3 rounded-xl border"
          aria-label="Statut"
          value={state}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="">Tous les statuts</option>
          {states.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </div>
      <div className={box}>
        {rows
          .filter((r) => !state || status(r) === state)
          .filter((r) => (r.title + ' ' + r.slug).toLowerCase().includes(query.toLowerCase()))
          .map((r) => (
            <Link
              className="flex justify-between gap-4 py-3 border-b hover:text-blue-700"
              key={r.slug}
              to={root + '/' + r.slug}
            >
              <b>{r.title}</b>
              <span className="shrink-0">{status(r)}</span>
            </Link>
          ))}
      </div>
    </div>
  );
}
function ImportDetail({ slug }: { slug: string }) {
  const [row, set] = useState<Detail>();
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const load = () =>
    api
      .get('/admin/directory/imports/' + slug)
      .then(set)
      .catch(() => fail('Impossible de charger ce brouillon.'));
  useEffect(() => {
    load();
  }, []);
  if (!row) return <p>{error || 'Chargement du brouillon…'}</p>;
  const { quality, sources } = row.payload;
  const weak = quality.confidence === 'faible';
  const publish = async () => {
    if (!window.confirm('Publier les ajouts de ' + row.title + ' ?')) return;
    wait(true);
    fail('');
    try {
      await api.post('/admin/directory/imports/' + slug + '/publish', {
        confirmed: true,
        ...(weak ? { acceptLowConfidence: true } : {}),
      });
      await load();
    } catch {
      fail('Publication impossible. Recharge la page pour vérifier le statut.');
    } finally {
      wait(false);
    }
  };
  const table = (title: string, action: string, help: string) => {
    const list = row.differences.filter((d) => d[3] === action);
    if (!list.length) return null;
    const both = action === 'Conserver';
    return (
      <section className={box + ' overflow-x-auto'}>
        <h2 className="text-xl font-extrabold">
          {title} ({list.length})
        </h2>
        <p className="text-slate-600 mb-3">{help}</p>
        <table className="w-full text-start">
          <thead>
            <tr>
              {['Champ', ...(both ? ['Site (conservé)'] : []), 'Fichier'].map((h) => (
                <th key={h} className="text-start p-2 border-b">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map(([field, site, file]) => (
              <tr key={field} className="align-top border-b">
                <th scope="row" className="text-start p-2 font-bold break-words">
                  {names[field] ?? field}
                </th>
                {both && <td className="p-2 break-words">{show(site)}</td>}
                <td className="p-2 break-words">{show(file)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    );
  };
  const list = (title: string, items?: string[]) =>
    items?.length ? (
      <div>
        <h3 className="font-bold">{title}</h3>
        <ul className="list-disc ps-5">
          {items.map((v) => (
            <li key={v}>{v}</li>
          ))}
        </ul>
      </div>
    ) : null;
  return (
    <div className="max-w-6xl mx-auto text-slate-900 space-y-5">
      <Link to={root} className={link}>
        ← Tous les brouillons
      </Link>
      <h1 className="text-2xl font-black">{row.title}</h1>
      <div className="grid lg:grid-cols-3 gap-5 items-start">
        <div className="lg:col-span-2 space-y-5 min-w-0">
          {table('Champs à compléter', 'Compléter', 'Ces valeurs seront visibles après publication.')}
          {table('Valeurs du site conservées', 'Conserver', 'Le fichier diffère, mais le site ne change pas.')}
          {table('Campus hors catalogue', 'Hors catalogue', 'Ces campus ne sont pas créés.')}
        </div>
        <div className={'space-y-4 ' + box}>
          <h2 className="text-xl font-extrabold">Contrôle administrateur</h2>
          <p>
            Confiance : <b>{quality.confidence}</b>
          </p>
          {list('À vérifier', quality.toVerify)}
          {list('Informations manquantes', quality.missing)}
          {!!sources?.length && (
            <div>
              <h3 className="font-bold">Sources</h3>
              {sources.map((s) => (
                <a key={s} href={s} className={'block break-all ' + link} target="_blank" rel="noreferrer">
                  {s}
                </a>
              ))}
            </div>
          )}
          {weak && (
            <p className="bg-amber-50 p-3 rounded-xl text-amber-950">
              Confiance faible : vérifie ces informations sur le site de l’école.
            </p>
          )}
          {row.publishedAt ? (
            <p className="font-bold text-emerald-800">Publiée le {row.publishedAt}</p>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                publish();
              }}
            >
              <label className="flex gap-2">
                <input required type="checkbox" className="mt-1 self-start w-4 h-4 shrink-0" />
                J’ai vérifié les ajouts et les sources.
              </label>
              <button disabled={busy} className="bg-blue-700 text-white font-bold rounded-xl p-3 mt-4 w-full">
                Valider et publier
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
