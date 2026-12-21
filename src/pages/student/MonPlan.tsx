import React, { useState } from 'react';
import { Plus, X, Target, Check, ArrowRight, CalendarDays, MessageSquare, Archive } from 'lucide-react';
import { Student } from '../../types';
import { Entitlements } from '../../utils/entitlements';
import { PageHeader, Card, ProgressBar, EmptyState } from '../../components/student/primitives';
import { useSelfGuidedPlan, PlanAction } from '../../hooks/useStudentData';
import { StudentTab } from '../../components/student/navigation';

export const MonPlan: React.FC<{ student: Student; entitlements: Entitlements; onNavigate: (tab: StudentTab) => void }> = ({ student, entitlements, onNavigate }) => {
  const { record, save, saveProgress, loaded } = useSelfGuidedPlan(student.username);
  const [objectiveDraft, setObjectiveDraft] = useState('');
  const [newAction, setNewAction] = useState('');
  const [newHabit, setNewHabit] = useState('');
  const [obstaclesDraft, setObstaclesDraft] = useState('');
  const [studentNoteDraft, setStudentNoteDraft] = useState('');

  React.useEffect(() => {
    if (loaded) {
      setObjectiveDraft(record.objective);
      setObstaclesDraft(record.obstacles);
      setStudentNoteDraft(record.studentNote);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  const title = entitlements.label === 'Premium' ? 'Plan 90 jours' : entitlements.label === 'Boost' ? 'Plan 30 jours' : 'Mon plan personnel';

  if (entitlements.label !== 'Essentiel') {
    const hasCoachPlan = !!record.objective || record.actions.length > 0 || record.habits.length > 0;
    const completed = record.actions.filter((action) => action.done).length;
    const nextAction = record.actions.find((action) => !action.done);
    const targetDate = record.startDate && entitlements.personalPlanDays ? (() => {
      const date = new Date(record.startDate);
      if (Number.isNaN(date.getTime())) return '';
      date.setDate(date.getDate() + entitlements.personalPlanDays);
      return date.toLocaleDateString('fr-FR');
    })() : '';
    const toggleCoachedAction = (id: string) => {
      const actions = record.actions.map((action) => action.id === id ? { ...action, done: !action.done } : action);
      saveProgress(actions, studentNoteDraft);
    };
    const commitStudentNote = () => saveProgress(record.actions, studentNoteDraft);
    return (
      <div>
        <PageHeader title="Mon Plan" subtitle={title} />
        {!loaded ? (
          <Card className="p-8"><div className="h-32 rounded-xl bg-slate-50 animate-pulse" /></Card>
        ) : !hasCoachPlan ? (
          <Card className="p-8 max-w-lg">
            <EmptyState
              icon={Target}
              title="Votre plan n'est pas encore configuré"
              description="Votre plan personnalisé sera disponible ici après votre première séance de coaching."
              cta={{ label: 'Voir mes séances', onClick: () => onNavigate('coaching') }}
            />
          </Card>
        ) : (
          <div className="space-y-5">
            <Card emphasis className="p-6">
              <p className="text-[11px] font-black uppercase tracking-widest text-slate-400 mb-2">Objectif principal</p>
              <p className="font-black text-slate-900 text-[17px]">{record.objective}</p>
              <div className="flex flex-wrap gap-3 mt-2 text-[12px] font-bold text-slate-400">
                {record.startDate && <span className="inline-flex items-center gap-1.5"><CalendarDays size={13} /> Début : {record.startDate}</span>}
                {targetDate && <span>Échéance indicative : {targetDate}</span>}
              </div>
              {record.actions.length > 0 && <div className="mt-5"><ProgressBar value={(completed / record.actions.length) * 100} label={`${completed} / ${record.actions.length} étapes réalisées`} /></div>}
            </Card>
            {nextAction && <Card className="p-5 border-blue-100 bg-blue-50/40"><div className="flex items-center gap-3"><span className="w-10 h-10 rounded-xl bg-primary text-white flex items-center justify-center"><ArrowRight size={18} /></span><div><p className="text-[11px] font-black uppercase tracking-wider text-primary">Prochaine étape</p><p className="text-[14px] font-bold text-slate-800 mt-0.5">{nextAction.text}</p></div></div></Card>}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <Card className="p-6">
                <p className="font-black text-slate-900 text-[15px] mb-4">Étapes pratiques</p>
                <div className="space-y-3">{record.actions.map((action) => <div key={action.id} className="flex items-center gap-3"><button onClick={() => toggleCoachedAction(action.id)} aria-pressed={action.done} aria-label={action.done ? 'Marquer comme non terminée' : 'Marquer comme terminée'} className={`w-7 h-7 rounded-lg border-2 flex items-center justify-center shrink-0 ${action.done ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-slate-300 hover:border-primary'}`}>{action.done && <Check size={13} />}</button><span className={`text-[13.5px] font-semibold ${action.done ? 'text-slate-400 line-through' : 'text-slate-700'}`}>{action.text}</span></div>)}</div>
              </Card>
              <Card className="p-6">
                <p className="font-black text-slate-900 text-[15px] mb-4">Habitudes recommandées</p>
                <div className="flex flex-wrap gap-2">{record.habits.map((habit) => <span key={habit} className="px-3 py-1.5 rounded-full bg-blue-50 text-primary text-[12.5px] font-bold">{habit}</span>)}</div>
                {record.obstacles && <><p className="font-black text-slate-900 text-[14px] mt-6 mb-2">Obstacles identifiés</p><p className="text-[13.5px] text-slate-600 whitespace-pre-line">{record.obstacles}</p></>}
              </Card>
            </div>
            <Card className="p-6">
              <p className="font-black text-slate-900 text-[15px] mb-1 flex items-center gap-2"><MessageSquare size={16} className="text-primary" /> Mon retour au coach</p>
              <p className="text-[12px] font-medium text-slate-400 mb-3">Signalez une difficulté, une réussite ou un ajustement nécessaire.</p>
              <textarea value={studentNoteDraft} onChange={(e) => setStudentNoteDraft(e.target.value)} onBlur={commitStudentNote} rows={3} maxLength={2000} placeholder="Ex. J'ai réussi à suivre le planning, mais je bloque encore sur…" className="w-full p-4 rounded-xl border border-slate-200 text-[13.5px] font-medium outline-none focus:border-primary resize-none" />
              <p className="text-[11px] font-bold text-slate-400 mt-2">Enregistré automatiquement lorsque vous quittez le champ.</p>
            </Card>
          </div>
        )}
      </div>
    );
  }

  const actions = record.actions;
  const done = actions.filter((a) => a.done).length;
  const progress = actions.length > 0 ? (done / actions.length) * 100 : 0;

  const toggleAction = (id: string) => {
    save({ ...record, actions: record.actions.map((a) => (a.id === id ? { ...a, done: !a.done } : a)) });
  };
  const removeAction = (id: string) => {
    save({ ...record, actions: record.actions.filter((a) => a.id !== id) });
  };
  const addAction = () => {
    if (!newAction.trim()) return;
    const action: PlanAction = { id: Date.now().toString(), text: newAction.trim(), done: false };
    save({ ...record, actions: [...record.actions, action] });
    setNewAction('');
  };
  const addHabit = () => {
    if (!newHabit.trim()) return;
    save({ ...record, habits: [...record.habits, newHabit.trim()] });
    setNewHabit('');
  };
  const removeHabit = (h: string) => save({ ...record, habits: record.habits.filter((x) => x !== h) });
  const commitObjective = () => save({ ...record, objective: objectiveDraft, startDate: record.startDate || new Date().toLocaleDateString('fr-FR') });
  const commitObstacles = () => save({ ...record, obstacles: obstaclesDraft });

  return (
    <div>
      <PageHeader title="Mon Plan" subtitle="Mon plan personnel — construit et suivi par vous-même à l'aide des outils Mouwakaba." />

      <Card emphasis className="p-6 md:p-7 mb-5">
        <p className="text-[11px] font-black uppercase tracking-widest text-slate-400 mb-3">Objectif principal</p>
        <div className="flex flex-col sm:flex-row gap-3">
          <input
            value={objectiveDraft}
            onChange={(e) => setObjectiveDraft(e.target.value)}
            onBlur={commitObjective}
            placeholder="Ex. Construire une routine de révision régulière"
            className="flex-1 h-12 px-4 rounded-xl border border-slate-200 font-bold text-[15px] outline-none focus:border-primary"
          />
        </div>
        {actions.length > 0 && (
          <div className="mt-5">
            <ProgressBar value={progress} label={`${done} / ${actions.length} actions terminées`} />
            {record.startDate && <p className="text-[11.5px] font-bold text-slate-400 mt-2">Débuté le {record.startDate}</p>}
          </div>
        )}
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card className="p-6">
          <p className="font-black text-slate-900 text-[15px] mb-4">Actions de cette semaine</p>
          <div className="space-y-2 mb-4">
            {actions.length === 0 ? (
              <p className="text-slate-400 text-[13px] font-medium">Ajoutez vos premières actions concrètes.</p>
            ) : (
              actions.map((a) => (
                <div key={a.id} className="flex items-center gap-3 group">
                  <button
                    onClick={() => toggleAction(a.id)}
                    aria-pressed={a.done}
                    aria-label={a.done ? 'Marquer comme non terminée' : 'Marquer comme terminée'}
                    className={`w-6 h-6 rounded-lg border-2 flex items-center justify-center shrink-0 transition-colors ${a.done ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-slate-300'}`}
                  >
                    {a.done && <Check size={13} strokeWidth={3} />}
                  </button>
                  <span className={`flex-1 text-[13.5px] font-semibold ${a.done ? 'text-slate-400 line-through' : 'text-slate-700'}`}>{a.text}</span>
                  <button onClick={() => removeAction(a.id)} aria-label="Supprimer" className="opacity-0 group-hover:opacity-100 text-slate-300 hover:text-red-500 transition-opacity"><X size={15} /></button>
                </div>
              ))
            )}
          </div>
          <div className="flex gap-2">
            <input value={newAction} onChange={(e) => setNewAction(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addAction()} placeholder="Ajouter une action..." className="flex-1 h-11 px-3 rounded-xl border border-slate-200 text-[13.5px] font-medium outline-none focus:border-primary" />
            <button onClick={addAction} className="w-11 h-11 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0"><Plus size={18} /></button>
          </div>
        </Card>

        <Card className="p-6">
          <p className="font-black text-slate-900 text-[15px] mb-4">Habitudes à construire</p>
          <div className="flex flex-wrap gap-2 mb-4">
            {record.habits.length === 0 ? (
              <p className="text-slate-400 text-[13px] font-medium">Aucune habitude ajoutée pour l'instant.</p>
            ) : (
              record.habits.map((h) => (
                <span key={h} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-blue-50 text-primary text-[12.5px] font-bold">
                  {h}
                  <button onClick={() => removeHabit(h)} aria-label={`Retirer ${h}`}><X size={12} /></button>
                </span>
              ))
            )}
          </div>
          <div className="flex gap-2">
            <input value={newHabit} onChange={(e) => setNewHabit(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addHabit()} placeholder="Ex. Limiter le téléphone" className="flex-1 h-11 px-3 rounded-xl border border-slate-200 text-[13.5px] font-medium outline-none focus:border-primary" />
            <button onClick={addHabit} className="w-11 h-11 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0"><Plus size={18} /></button>
          </div>
        </Card>
      </div>

      <Card className="p-6 mt-5">
        <p className="font-black text-slate-900 text-[15px] mb-3">Obstacles identifiés</p>
        <textarea
          value={obstaclesDraft}
          onChange={(e) => setObstaclesDraft(e.target.value)}
          onBlur={commitObstacles}
          rows={3}
          placeholder="Qu'est-ce qui vous freine actuellement dans l'application de votre plan ?"
          className="w-full p-4 rounded-xl border border-slate-200 text-[13.5px] font-medium outline-none focus:border-primary resize-none"
        />
      </Card>

      {record.archives.length > 0 && (
        <section className="mt-7">
          <div className="flex items-center gap-2 mb-3">
            <Archive size={17} className="text-slate-400" />
            <div>
              <h3 className="font-black text-slate-900 text-[15px]">Semaines archivées ce mois-ci</h3>
              <p className="text-[12px] font-medium text-slate-400">Vos semaines précédentes restent visibles jusqu’à la fin du mois pour le suivi du coach.</p>
            </div>
          </div>
          <div className="space-y-3">
            {record.archives.map((archive) => {
              const completed = archive.actions.filter((action) => action.done).length;
              const label = new Date(`${archive.weekStart}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
              return (
                <Card key={archive.id} className="p-5 bg-slate-50/60">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
                    <div>
                      <p className="text-[11px] font-black uppercase tracking-wider text-slate-400">Semaine du {label}</p>
                      <p className="font-black text-slate-800 text-[14px] mt-1">{archive.objective || 'Sans objectif principal'}</p>
                    </div>
                    <span className="text-[11.5px] font-black text-emerald-700 bg-emerald-50 px-3 py-1.5 rounded-full">{completed}/{archive.actions.length} actions terminées</span>
                  </div>
                  {archive.actions.length > 0 && <div className="flex flex-wrap gap-2">{archive.actions.map((action) => <span key={action.id} className={`text-[11.5px] font-bold px-2.5 py-1 rounded-lg ${action.done ? 'bg-emerald-50 text-emerald-700 line-through' : 'bg-white text-slate-600 border border-slate-100'}`}>{action.text}</span>)}</div>}
                  {archive.obstacles && <p className="text-[12px] font-medium text-slate-500 mt-3"><span className="font-black text-slate-600">Obstacles :</span> {archive.obstacles}</p>}
                </Card>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
