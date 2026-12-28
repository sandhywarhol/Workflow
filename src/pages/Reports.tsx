import { useState } from 'react';
import { Project } from '../types';
import { readFileAsDataURL, uid, useDocT, usePatch, useStore, useT } from '../store';
import { Alerts, Badge, Card, Field, NumberInput, ProgressBar, Stat, TextArea, TextInput, useToast } from '../ui';
import { DocView, finalDoc } from '../Docs';
import { achievement, analyzeClosureState, categoryBreakdown, finalBudget, isLowerBetter, kpiStatus, todayISO } from '../calc';
import { isComponentApplicable, validateProjectClosureForWorkflow } from '../workflow/adaptiveConfig';
import { finalBudgetLabel, finalBudgetTone, fmtDate, fmtDateTime, kpiStatusLabel, kpiTone, money, pct } from '../format';

/* ---------------- KPI ---------------- */
export function KpiEvaluation({ p, ro }: { p: Project; ro: boolean }) {
  const { tr, lang } = useT();
  const patch = usePatch(p.id);
  const toast = useToast();
  const [rev, setRev] = useState<{ id: string; target?: number; reason: string } | null>(null);

  const setRes = (id: string, x: Partial<{ actual?: number; period: string; evidence: string; notes: string }>) =>
    patch((d) => {
      const cur = d.kpiResults[id] || { period: '', evidence: '', notes: '' };
      d.kpiResults[id] = { ...cur, ...x };
    });

  const applyRevision = () => {
    if (!rev) return;
    const k = p.kpiTargets.find((x) => x.id === rev.id)!;
    if (rev.target == null || !rev.reason.trim()) {
      toast(tr('New target and reason are required', 'Target baru dan alasan wajib diisi'), 'terra');
      return;
    }
    patch(
      (d) => {
        const kk = d.kpiTargets.find((x) => x.id === rev.id)!;
        d.kpiTargetHistory.unshift({ id: uid(), kpiName: kk.name, oldTarget: kk.target, newTarget: rev.target, reason: rev.reason, ts: new Date().toISOString() });
        kk.target = rev.target;
      },
      { en: `KPI target revised: ${k.name}`, id: `Target KPI direvisi: ${k.name}` },
    );
    setRev(null);
    toast(tr('Target revised and recorded in history', 'Target direvisi dan dicatat di riwayat'));
  };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <Card title="Final KPI Evaluation" desc={tr('Targets come from the approved proposal. Enter the actual values you measured; changes are saved automatically.', 'Target berasal dari proposal yang disetujui. Masukkan nilai aktual hasil ukur; perubahan tersimpan otomatis.')}>
        <fieldset disabled={ro} className="stack">
          {p.kpiTargets.map((k) => {
            const r = p.kpiResults[k.id];
            const a = achievement(k, r?.actual);
            const s = kpiStatus(k, r?.actual);
            return (
              <div className="subcard" key={k.id}>
                <div className="row between wrap" style={{ marginBottom: 10 }}>
                  <div>
                    <b>{k.name}</b>
                    <div className="muted">
                      {tr('Original Target', 'Target Awal')}:{' '}
                      {k.target != null ? `${k.target.toLocaleString('id-ID')} ${k.unit}` : 'NEEDS_CONFIRMATION'} ·{' '}
                      {!isLowerBetter(k.direction as string)
                        ? tr('higher is better', 'semakin tinggi semakin baik')
                        : tr('lower is better', 'semakin rendah semakin baik')}
                    </div>
                  </div>
                  <div className="row gap">
                    <Badge tone={kpiTone(s)}>{kpiStatusLabel(s, tr)}</Badge>
                    <strong>{a != null ? pct(a) : '—'}</strong>
                  </div>
                </div>
                <div className="grid g4">
                  <Field label={`${tr('Actual Value', 'Nilai Aktual')} (${k.unit})`}>
                    <NumberInput value={r?.actual} onChange={(v) => setRes(k.id, { actual: v })} />
                  </Field>
                  <Field label={tr('Measurement Period', 'Periode Pengukuran')}>
                    <TextInput value={r?.period || ''} onChange={(v) => setRes(k.id, { period: v })} placeholder="Jan – Mar 2026" />
                  </Field>
                  <Field label={tr('Data Source / Evidence (optional)', 'Sumber Data / Bukti (opsional)')}>
                    <TextInput value={r?.evidence || ''} onChange={(v) => setRes(k.id, { evidence: v })} />
                  </Field>
                  <Field label={tr('Notes (optional)', 'Catatan (opsional)')}>
                    <TextInput value={r?.notes || ''} onChange={(v) => setRes(k.id, { notes: v })} />
                  </Field>
                </div>
                {!ro && (
                  <button className="btn ghost sm" style={{ marginTop: 8 }} onClick={() => setRev({ id: k.id, target: k.target, reason: '' })}>
                    {tr('Revise target…', 'Revisi target…')}
                  </button>
                )}
                {rev?.id === k.id && (
                  <div className="grid g3" style={{ marginTop: 10, alignItems: 'end' }}>
                    <Field label={tr('New target', 'Target baru')} required>
                      <NumberInput value={rev.target} onChange={(v) => setRev({ ...rev, target: v })} />
                    </Field>
                    <Field label={tr('Reason (kept in history)', 'Alasan (disimpan di riwayat)')} required>
                      <TextInput value={rev.reason} onChange={(v) => setRev({ ...rev, reason: v })} />
                    </Field>
                    <div className="row gap">
                      <button type="button" className="btn sm" onClick={applyRevision}>
                        {tr('Apply', 'Terapkan')}
                      </button>
                      <button type="button" className="btn ghost sm" onClick={() => setRev(null)}>
                        {tr('Cancel', 'Batal')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </fieldset>
      </Card>
      {p.kpiTargetHistory.length > 0 && (
        <Card title={tr('Target Revision History', 'Riwayat Revisi Target')}>
          <div className="table-wrap">
            <table className="table">
              <tbody>
                {p.kpiTargetHistory.map((h) => (
                  <tr key={h.id}>
                    <td>{fmtDateTime(h.ts, lang)}</td>
                    <td>{h.kpiName}</td>
                    <td>
                      {h.oldTarget} → {h.newTarget}
                    </td>
                    <td>{h.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}

/* ---------------- Final Budget ---------------- */
export function FinalBudgetSummary({ p, ro }: { p: Project; ro: boolean }) {
  const { tr } = useT();
  const patch = usePatch(p.id);
  const fb = finalBudget(p);
  const cats = categoryBreakdown(p);
  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="grid g3">
        <Stat label={tr('Budget Ceiling', 'Plafon Anggaran')} value={<span style={{ fontSize: 18 }}>{fb.ceiling != null ? money(fb.ceiling) : tr('Not Set', 'Belum Ditetapkan')}</span>} />
        <Stat label="Proposed Budget" value={<span style={{ fontSize: 18 }}>{money(fb.proposed)}</span>} />
        <Stat label="Approved Budget" value={<span style={{ fontSize: 18 }}>{fb.isApproved ? money(fb.approved) : tr('Pending Approval', 'Belum Disetujui')}</span>} />
        <Stat label={tr('Committed Cost', 'Komitmen Biaya')} value={<span style={{ fontSize: 18 }}>{fb.committed != null ? money(fb.committed) : tr('Not Recorded / NEEDS_CONFIRMATION', 'Belum Dicatat / NEEDS_CONFIRMATION')}</span>} />
        <Stat label="Actual Expenditure" value={<span style={{ fontSize: 18 }}>{money(fb.actual)}</span>} />
        <Stat
          label={tr('Remaining Approved Budget', 'Sisa Anggaran Disetujui')}
          value={<span style={{ fontSize: 18 }}>{fb.remainingApproved != null ? money(fb.remainingApproved) : tr('Pending Approval', 'Belum Disetujui')}</span>}
        />
      </div>
      <Card
        title="Budget Variance"
        actions={<Badge tone={finalBudgetTone(fb.finalStatus)}>{finalBudgetLabel(fb.finalStatus, tr)}</Badge>}
        desc={tr('Variance = Approved Budget − Actual Expenditure (positive means under budget).', 'Selisih = Approved Budget − Realisasi (positif berarti di bawah anggaran).')}
      >
        <strong style={{ fontSize: 26, color: fb.variance < 0 ? 'var(--terra)' : 'var(--teal)' }}>{money(fb.variance)}</strong>
        <ProgressBar value={fb.utilization} tone={fb.variance < 0 ? 'terra' : 'teal'} />
      </Card>
      <Card title={tr('Budget Plan vs Actual', 'Rencana vs Realisasi')}>
        <div className="table-wrap">
          <table className="table">
          <thead>
            <tr>
              <th>{tr('Category', 'Kategori')}</th>
              <th className="num">{tr('Planned', 'Rencana')}</th>
              <th className="num">{tr('Actual', 'Realisasi')}</th>
              <th className="num">{tr('Difference', 'Selisih')}</th>
            </tr>
          </thead>
          <tbody>
            {cats.map((c) => (
              <tr key={c.category}>
                <td>{c.category}</td>
                <td className="num">{money(c.planned)}</td>
                <td className="num">{money(c.actual)}</td>
                <td className="num" style={c.planned - c.actual < 0 ? { color: 'var(--terra)' } : undefined}>
                  {money(c.planned - c.actual)}
                </td>
              </tr>
            ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title={tr('Evaluation Notes', 'Catatan Evaluasi')}>
        <fieldset disabled={ro}>
          <TextArea rows={4} value={p.finalBudgetNote} onChange={(v) => patch((d) => void (d.finalBudgetNote = v))} aiContext="project_evaluation" />
        </fieldset>
      </Card>
    </div>
  );
}

/* ---------------- Evaluation ---------------- */
export function Evaluation({ p, ro }: { p: Project; ro: boolean }) {
  const { tr } = useT();
  const patch = usePatch(p.id);
  const ev = p.evaluation;
  const E = (x: Partial<typeof ev>) => patch((d) => void Object.assign(d.evaluation, x));
  return (
    <fieldset disabled={ro} className="stack" style={{ maxWidth: 900 }}>
      <Card title="1. Project Achievement">
        <TextArea rows={4} value={ev.achievement} onChange={(v) => E({ achievement: v })} aiContext="project_evaluation" />
      </Card>
      <Card title="2. What Went Well">
        <TextArea rows={4} value={ev.wentWell} onChange={(v) => E({ wentWell: v })} aiContext="project_evaluation" />
      </Card>
      <Card title="3. Challenges & Problems">
        <div className="stack">
          {ev.challenges.map((c, i) => (
            <div className="subcard" key={c.id}>
              <div className="grid g2">
                {(['issue', 'impact', 'resolution', 'outcome'] as const).map((k) => (
                  <Field key={k} label={{ issue: 'Issue', impact: 'Impact', resolution: 'Resolution / Action Taken', outcome: 'Outcome' }[k]}>
                    <TextArea rows={2} value={c[k]} onChange={(v) => patch((d) => void (d.evaluation.challenges[i][k] = v))} aiContext="challenges_issues" />
                  </Field>
                ))}
              </div>
              <button className="btn ghost sm danger-text" style={{ marginTop: 8 }} onClick={() => E({ challenges: ev.challenges.filter((_, x) => x !== i) })}>
                {tr('Remove', 'Hapus')}
              </button>
            </div>
          ))}
          <div>
            <button className="btn ghost" onClick={() => E({ challenges: [...ev.challenges, { id: uid(), issue: '', impact: '', resolution: '', outcome: '' }] })}>
              + {tr('Add Problem', 'Tambah Masalah')}
            </button>
          </div>
        </div>
      </Card>
      <Card title="4. Lessons Learned">
        <TextArea rows={4} value={ev.lessons} onChange={(v) => E({ lessons: v })} aiContext="lessons_learned" />
      </Card>
      <Card title="5. Recommendations">
        <TextArea rows={4} value={ev.recommendations} onChange={(v) => E({ recommendations: v })} aiContext="recommendations" />
      </Card>
      <Card title="Overall Project Rating *" desc={tr('Required. 1 = poor, 5 = excellent.', 'Wajib. 1 = buruk, 5 = sangat baik.')}>
        <div className="rating">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" className={ev.rating === n ? 'on' : ''} onClick={() => E({ rating: n })}>
              {n}
            </button>
          ))}
        </div>
      </Card>
    </fieldset>
  );
}

/* ---------------- Final report & closure ---------------- */
export function FinalReport({ p, ro }: { p: Project; ro: boolean }) {
  const { tr, lang } = useT();
  const { docLang, dtr } = useDocT();
  const { state } = useStore();
  const patch = usePatch(p.id);
  const toast = useToast();
  const fr = p.finalReport;
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [mergeProposal, setMergeProposal] = useState(false);
  const F = (x: Partial<typeof fr>) => patch((d) => void Object.assign(d.finalReport, x));

  const addPhotos = async (files: FileList | null) => {
    if (!files) return;
    for (const f of Array.from(files)) {
      if (f.size > 3 * 1024 * 1024) {
        toast(tr(`${f.name} is larger than 3 MB`, `${f.name} lebih dari 3 MB`), 'terra');
        continue;
      }
      const data = await readFileAsDataURL(f);
      patch((d) => void d.finalReport.photos.push({ id: uid(), name: f.name, caption: f.name.replace(/\.[^.]+$/, ''), data }));
    }
  };

  const saveReport = () => {
    patch((d) => void (d.finalReport.generatedAt = new Date().toISOString()), { en: 'Final report saved to archive', id: 'Laporan akhir disimpan ke arsip' });
    toast(tr('Final report saved to the archive', 'Laporan akhir disimpan ke arsip'));
  };

  const close = (status: 'completed' | 'cancelled') => {
    const e = validateProjectClosureForWorkflow(p, status, tr);
    setErrors(e);
    if (e.length) return;
    const closeDate = todayISO();
    const kpiApplicable = isComponentApplicable(p, 'kpi');
    const delivApplicable = isComponentApplicable(p, 'deliverables');
    const timelineApplicable = isComponentApplicable(p, 'timeline');
    const unmeasured = kpiApplicable ? p.kpiTargets.filter((k) => p.kpiResults[k.id]?.actual == null).length : 0;
    const ca = analyzeClosureState(p, closeDate);
    const closureMode: 'full_completion' | 'administrative_closure' =
      status === 'cancelled' ? 'administrative_closure' : ca.isFullCompletion ? 'full_completion' : 'administrative_closure';
    const warnParts: string[] = [];
    if (status === 'completed' && kpiApplicable && unmeasured) {
      warnParts.push(tr(`${unmeasured} KPI not measured yet.`, `${unmeasured} KPI belum diukur.`));
    }
    if (status === 'completed' && ca.incompleteActivities.length > 0) {
      warnParts.push(
        tr(
          `${ca.incompleteActivities.length} activities unfinished (${ca.overdueAtClosure.length} overdue, ${ca.upcomingAtClosure.length} upcoming).`,
          `${ca.incompleteActivities.length} aktivitas belum selesai (${ca.overdueAtClosure.length} melewati tenggat, ${ca.upcomingAtClosure.length} tenggat mendatang).`,
        ),
      );
    }
    if (status === 'completed' && delivApplicable && ca.deliverablesIncomplete) {
      warnParts.push(
        tr(
          `Deliverables recorded: ${ca.deliverablesCompleted}/${ca.deliverablesTarget} outputs.`,
          `Deliverables tercatat: ${ca.deliverablesCompleted}/${ca.deliverablesTarget} output.`,
        ),
      );
    }
    if (status === 'completed' && timelineApplicable && ca.milestonesIncomplete) {
      warnParts.push(
        tr(
          `Milestones recorded: ${ca.milestonesCompleted}/${ca.milestonesTotal}.`,
          `Milestone tercatat: ${ca.milestonesCompleted}/${ca.milestonesTotal}.`,
        ),
      );
    }
    if (status === 'completed' && closureMode === 'administrative_closure') {
      warnParts.push(
        tr(
          'This will be recorded as an Administrative Closure (remaining activities/deliverables will NOT be marked completed automatically).',
          'Penutupan ini akan dicatat sebagai Penutupan Administratif (aktivitas/deliverables tersisa TIDAK akan otomatis ditandai selesai).',
        ),
      );
    }
    const msg =
      (warnParts.length ? warnParts.join(' ') + ' ' : '') +
      tr(
        `Close this project as ${status}? It stays available as a read-only archive.`,
        `Tutup proyek ini sebagai ${status === 'completed' ? 'Selesai' : 'Dibatalkan'}? Proyek tetap tersedia sebagai arsip (hanya baca).`,
      );
    if (!confirm(msg)) return;
    patch(
      (d) => {
        d.status = status;
        d.closure = {
          status,
          date: closeDate,
          note,
          closureMode,
          summary: {
            activityProgress: d.overallProgress,
            incompleteActivities: ca.incompleteActivities.length,
            overdueAtClosure: ca.overdueAtClosure.length,
            upcomingAtClosure: ca.upcomingAtClosure.length,
            cancelledOrDescoped: ca.cancelledOrDescopedActivities.length,
            deliverablesCompleted: ca.deliverablesCompleted,
            deliverablesTarget: ca.deliverablesTarget,
            milestonesCompleted: ca.milestonesCompleted,
            milestonesTotal: ca.milestonesTotal,
          },
        };
        d.finalReport.generatedAt = new Date().toISOString();
      },
      {
        en:
          closureMode === 'administrative_closure' && status === 'completed'
            ? `Project closed administratively as completed (${ca.incompleteActivities.length} unfinished activities, ${ca.deliverablesCompleted}/${ca.deliverablesTarget} deliverables)`
            : `Project closed as ${status}`,
        id:
          closureMode === 'administrative_closure' && status === 'completed'
            ? `Proyek ditutup secara administratif sebagai Selesai (${ca.incompleteActivities.length} aktivitas belum selesai, ${ca.deliverablesCompleted}/${ca.deliverablesTarget} deliverables)`
            : `Proyek ditutup sebagai ${status === 'completed' ? 'Selesai' : 'Dibatalkan'}`,
      },
    );
    toast(tr('Project closed', 'Proyek ditutup'));
  };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="no-print stack" style={{ gap: 18 }}>
      <Card title={tr('Report narrative', 'Narasi laporan')} desc={tr('Numbers come from the system and cannot be edited here. You can edit the narrative, conclusion, notes, and add photos.', 'Angka bersumber dari sistem dan tidak dapat diubah di sini. Anda dapat mengedit narasi, kesimpulan, catatan, dan menambah foto.')}>
        <fieldset disabled={ro} className="stack">
          <Field label="Executive Summary">
            <TextArea rows={4} value={fr.summary} onChange={(v) => F({ summary: v })} aiContext="executive_summary" />
          </Field>
          <Field label="Conclusion">
            <TextArea rows={4} value={fr.conclusion} onChange={(v) => F({ conclusion: v })} aiContext="report_conclusion" />
          </Field>
          <Field label={tr('Notes', 'Catatan')}>
            <TextArea rows={2} value={fr.notes} onChange={(v) => F({ notes: v })} aiContext="report_conclusion" />
          </Field>
          <Field label={tr('Project photos (max 3 MB each)', 'Foto dokumentasi (maks 3 MB per foto)')}>
            <input className="input" type="file" accept="image/*" multiple onChange={(e) => { addPhotos(e.target.files); e.target.value = ''; }} />
          </Field>
          {fr.photos.length > 0 && (
            <div className="grid g3">
              {fr.photos.map((ph, i) => (
                <div className="subcard" key={ph.id}>
                  <img src={ph.data} alt={ph.caption} style={{ width: '100%', height: 120, objectFit: 'cover', borderRadius: 8 }} />
                  <TextInput value={ph.caption} onChange={(v) => patch((d) => void (d.finalReport.photos[i].caption = v))} />
                  <button className="btn ghost sm danger-text" style={{ marginTop: 6 }} onClick={() => F({ photos: fr.photos.filter((x) => x.id !== ph.id) })}>
                    {tr('Remove', 'Hapus')}
                  </button>
                </div>
              ))}
            </div>
          )}
        </fieldset>
        {!ro && (
          <button className="btn" style={{ marginTop: 12 }} onClick={saveReport}>
            {tr('Save to Archive', 'Simpan ke Arsip')}
          </button>
        )}
        {fr.generatedAt && (
          <p className="muted" style={{ marginTop: 8 }}>
            {tr('Last saved', 'Terakhir disimpan')}: {fmtDateTime(fr.generatedAt, lang)}
          </p>
        )}
      </Card>

      <Card>
        <div className="row between wrap gap">
          <div>
            <b>{tr('Document Format', 'Format Dokumen')}</b>
            <p className="muted" style={{ fontSize: 12.5 }}>
              {tr('Choose whether to include the approved proposal inside this final report.', 'Pilih apakah ingin menggabungkan proposal yang disetujui ke dalam laporan akhir ini.')}
            </p>
          </div>
          <div className="tabs" style={{ margin: 0 }}>
            <a
              href="#/"
              className={!mergeProposal ? 'active' : ''}
              onClick={(e) => {
                e.preventDefault();
                setMergeProposal(false);
              }}
            >
              {tr('Report Only', 'Hanya Laporan')}
            </a>
            <a
              href="#/"
              className={mergeProposal ? 'active' : ''}
              onClick={(e) => {
                e.preventDefault();
                setMergeProposal(true);
              }}
            >
              {tr('Merge with Proposal', 'Gabung Proposal')}
            </a>
          </div>
        </div>
      </Card>
      </div>

      <DocView
        presentation
        doc={finalDoc(p, dtr, docLang, {
          includeProposal: mergeProposal,
          media: state.receipts,
          storyboards: (state.storyboards || []).filter((sb) => sb.projectId === p.id),
        })}
        brandingOverride={p.finalReport.branding}
        onBrandingChange={(next) =>
          patch((d) => {
            d.finalReport.branding = next;
          })
        }
      />

      <div className="no-print">
      <Card title="Project Closure">
        {p.closure ? (
          <Alerts
            tone="teal"
            errors={[
              `${p.closure.status === 'completed' ? tr('Closed as Completed', 'Ditutup sebagai Selesai') : tr('Closed as Cancelled', 'Ditutup sebagai Dibatalkan')} — ${fmtDate(p.closure.date, lang)}${p.closure.note ? ` · ${p.closure.note}` : ''}. ${tr('This project is now a read-only archive.', 'Proyek ini kini menjadi arsip (hanya baca).')}`,
            ]}
          />
        ) : (
          <div className="stack">
            <p className="muted">{tr('Close the project when reporting is done. Data stays available as an archive.', 'Tutup proyek setelah pelaporan selesai. Data tetap tersedia sebagai arsip.')}</p>
            <Field label={tr('Closure note (optional)', 'Catatan penutupan (opsional)')}>
              <TextInput value={note} onChange={setNote} />
            </Field>
            <Alerts errors={errors} />
            <div className="row gap">
              <button className="btn" onClick={() => close('completed')}>
                {tr('Close as Completed', 'Tutup sebagai Selesai')}
              </button>
              <button className="btn ghost danger-text" onClick={() => close('cancelled')}>
                {tr('Close as Cancelled', 'Tutup sebagai Dibatalkan')}
              </button>
            </div>
          </div>
        )}
      </Card>
      </div>
    </div>
  );
}
