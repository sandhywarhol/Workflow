import { ClipboardEvent, DragEvent, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Project, Storyboard, StoryboardScene } from '../types';
import { readFileAsDataURL, uid, useDocT, useStore, useT, useWorkspace } from '../store';
import { DocumentBrandingOverrideControl, DocumentFooter } from '../DocumentBrandingModal';
import { buildElectronPdfFooterTemplate, resolveDocumentBranding } from '../documentBranding';
import { Alerts, Badge, BackLink, Card, Empty, Field, PageHeader, Select, TextArea, TextInput, useToast } from '../ui';
import { ImageLightbox } from '../WorkAttachment';
import { fmtDate } from '../format';
import { IconCalendar, IconImage, IconList, IconPlus, IconStoryboard, IconUser } from '../icons';

const ALLOWED_TYPES = ['image/png', 'image/jpeg'];
const MAX_BYTES = 5 * 1024 * 1024;

function parseMMSS(raw: string): number | null {
  const s = raw.trim().replace('.', ':');
  if (!s) return null;
  if (/^\d+$/.test(s)) return Number(s);
  const m = s.match(/^(\d{1,3}):(\d{1,2})$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function fmtMMSS(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

function makeScene(start = ''): StoryboardScene {
  const now = new Date().toISOString();
  return {
    id: uid(),
    timelineStart: start,
    timelineEnd: '',
    voiceOver: '',
    description: '',
    createdAt: now,
    updatedAt: now,
  };
}

function formatTimeline(s: StoryboardScene) {
  const a = s.timelineStart.trim();
  const b = s.timelineEnd.trim();
  if (a && b) return `${a} – ${b}`;
  return a || b || '';
}

const slug = (s: string) => s.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'storyboard';

function triggerLandscapePrint(filename: string) {
  const old = document.title;
  document.title = filename;
  const style = document.createElement('style');
  style.id = 'cw-landscape-print';
  style.textContent = '@media print { @page { size: A4 landscape; margin: 0; } }';
  document.head.appendChild(style);
  window.print();
  style.remove();
  document.title = old;
}

/* ---------------- 1. Storyboard Dashboard ---------------- */
export function StoryboardList() {
  const { state, update } = useStore();
  const ws = useWorkspace();
  const { tr, lang } = useT();
  const nav = useNavigate();
  const toast = useToast();
  const [q, setQ] = useState('');

  const sbs = ws.storyboards;
  const list = sbs
    .filter((sb) => {
      const proj = state.projects.find((p) => p.id === sb.projectId);
      return (sb.title + ' ' + sb.description + ' ' + (proj?.name || '')).toLowerCase().includes(q.toLowerCase());
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const duplicate = (sb: Storyboard) => {
    const now = new Date().toISOString();
    const copy: Storyboard = {
      ...JSON.parse(JSON.stringify(sb)),
      id: uid(),
      title: `${sb.title} (${tr('Copy', 'Salinan')})`,
      createdAt: now,
      updatedAt: now,
      scenes: sb.scenes.map((sc) => ({ ...sc, id: uid(), createdAt: now, updatedAt: now })),
    };
    update((d) => {
      d.storyboards.unshift(copy);
    });
    toast(tr('Storyboard duplicated', 'Storyboard diduplikasi'));
  };

  const remove = (sb: Storyboard) => {
    if (!confirm(tr(`Delete storyboard "${sb.title}"? This cannot be undone.`, `Hapus storyboard "${sb.title}"? Tindakan ini tidak dapat dibatalkan.`))) return;
    update((d) => {
      d.storyboards = d.storyboards.filter((x) => x.id !== sb.id);
    });
    toast(tr('Storyboard deleted', 'Storyboard dihapus'));
  };

  return (
    <div>
      <PageHeader
        title="Storyboard"
        desc={tr(
          'Create, organize, and export visual scene-by-scene storyboards — standalone or linked to a project.',
          'Buat, susun, dan ekspor storyboard visual per scene — berdiri sendiri maupun terhubung ke proyek.',
        )}
        actions={
          <Link className="btn" to="/storyboard/new">
            <IconPlus /> {tr('Create New Storyboard', 'Buat Storyboard Baru')}
          </Link>
        }
      />

      {sbs.length > 0 && (
        <div style={{ marginBottom: 16, maxWidth: 420 }}>
          <TextInput value={q} onChange={setQ} placeholder={tr('Search storyboards…', 'Cari storyboard…')} />
        </div>
      )}

      {!sbs.length ? (
        <Empty
          title={tr('Create your first storyboard.', 'Buat storyboard pertama Anda.')}
          desc={tr(
            'Organize your visual ideas into scenes and turn them into a production-ready storyboard.',
            'Susun ide visual Anda ke dalam urutan scene dan ubah menjadi storyboard siap produksi.',
          )}
          action={
            <Link className="btn" to="/storyboard/new">
              <IconPlus /> {tr('Create Storyboard', 'Buat Storyboard')}
            </Link>
          }
        />
      ) : !list.length ? (
        <Empty title={tr('No matching storyboards', 'Tidak ada storyboard yang cocok')} />
      ) : (
        <div className="grid g2">
          {list.map((sb) => {
            const proj = state.projects.find((p) => p.id === sb.projectId);
            const thumbs = sb.scenes
              .map((sc) => (sc.imageId ? state.receipts[sc.imageId]?.data : undefined))
              .filter(Boolean)
              .slice(0, 4) as string[];
            return (
              <div className="card sb-card" key={sb.id}>
                <div className="row between wrap gap" style={{ marginBottom: 8 }}>
                  <Badge tone={proj ? 'sage' : 'grey'}>
                    {proj ? proj.name : tr('Standalone', 'Mandiri')}
                  </Badge>
                  <small className="muted">
                    {sb.scenes.length} {sb.scenes.length === 1 ? 'scene' : 'scenes'}
                  </small>
                </div>

                <Link to={`/storyboard/${sb.id}`} style={{ textDecoration: 'none' }}>
                  <h3 style={{ fontSize: 16 }}>{sb.title}</h3>
                </Link>
                {sb.description && (
                  <p className="muted" style={{ marginTop: 4, fontSize: 13 }}>
                    {sb.description}
                  </p>
                )}

                {thumbs.length > 0 && (
                  <div className="sb-strip">
                    {thumbs.map((src, i) => (
                      <img key={i} src={src} alt={`Scene ${i + 1}`} />
                    ))}
                  </div>
                )}

                <div className="row between wrap gap" style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--line-dark)' }}>
                  <small className="muted">
                    {tr('Updated', 'Diperbarui')} {fmtDate(sb.updatedAt, lang)} · {tr('Created', 'Dibuat')} {fmtDate(sb.createdAt, lang)}
                  </small>
                  <div className="row gap wrap">
                    <Link className="btn sm" to={`/storyboard/${sb.id}`}>
                      {tr('Open', 'Buka')}
                    </Link>
                    <button
                      type="button"
                      className="btn ghost sm"
                      onClick={() => nav(`/storyboard/${sb.id}?view=preview`)}
                    >
                      PDF
                    </button>
                    <button type="button" className="btn ghost sm" onClick={() => duplicate(sb)}>
                      {tr('Duplicate', 'Duplikasi')}
                    </button>
                    <button type="button" className="btn ghost sm danger-text" onClick={() => remove(sb)}>
                      {tr('Delete', 'Hapus')}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ---------------- 2. Create Storyboard ---------------- */
export function CreateStoryboard() {
  const { update } = useStore();
  const ws = useWorkspace();
  const { tr } = useT();
  const nav = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const initialProjectId = params.get('projectId') || '';

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [projectId, setProjectId] = useState(initialProjectId);
  const [deliverableId, setDeliverableId] = useState('');
  const selectedNewProject = ws.projects.find((p) => p.id === projectId);
  const newProjDeliverables = selectedNewProject?.proposal?.deliverables || [];
  const [errors, setErrors] = useState<string[]>([]);

  const submit = () => {
    if (!title.trim()) {
      setErrors([tr('Storyboard Title is required', 'Judul Storyboard wajib diisi')]);
      return;
    }
    const now = new Date().toISOString();
    const id = uid();
    const sb: Storyboard = {
      id,
      title: title.trim(),
      description: description.trim(),
      companyId: ws.activeCompanyId || undefined,
      projectId: projectId || undefined,
      deliverableId:
        projectId && deliverableId && newProjDeliverables.some((d) => d.id === deliverableId)
          ? deliverableId
          : undefined,
      createdBy: 'Gressandhy',
      createdAt: now,
      updatedAt: now,
      scenes: [makeScene('00:00')],
    };
    update((d) => {
      d.storyboards.unshift(sb);
    });
    toast(tr('Storyboard created', 'Storyboard dibuat'));
    nav(`/storyboard/${id}`);
  };

  return (
    <div style={{ maxWidth: 780 }}>
      <BackLink to="/storyboard">Storyboard</BackLink>
      <PageHeader
        title={tr('Create Storyboard', 'Buat Storyboard')}
        desc={tr(
          'Start a visual storyboard independently or link it to an existing project.',
          'Mulai storyboard visual secara mandiri atau hubungkan ke proyek yang sudah ada.',
        )}
      />
      <Card>
        <div className="stack">
          <Field label={tr('Storyboard Title', 'Judul Storyboard')} required>
            <TextInput
              value={title}
              onChange={(v) => {
                setTitle(v);
                if (errors.length) setErrors([]);
              }}
              placeholder={tr('e.g. Jasmine Group Christmas Campaign', 'cth. Jasmine Group Christmas Campaign')}
            />
          </Field>
          <Field label={tr('Description / Project Brief (optional)', 'Deskripsi / Brief (opsional)')}>
            <TextArea
              rows={3}
              value={description}
              onChange={setDescription}
              placeholder={tr('Brief concept or visual direction for this storyboard…', 'Konsep singkat atau arahan visual storyboard ini…')}
            />
          </Field>
          <Field
            label={tr('Related Project (optional)', 'Proyek Terkait (opsional)')}
            hint={tr('You can leave this empty for a standalone storyboard.', 'Boleh dikosongkan untuk storyboard mandiri.')}
          >
            <Select
              value={projectId}
              onChange={(v) => {
                setProjectId(v);
                setDeliverableId('');
              }}
              placeholder={tr('— None (Standalone Storyboard) —', '— Tidak ada (Storyboard Mandiri) —')}
              options={ws.projects.map((p) => ({ value: p.id, label: `${p.name} (${p.department})` }))}
            />
          </Field>
          {projectId && (
            <Field
              label={tr('Linked Deliverable (optional)', 'Deliverable Terkait (opsional)')}
              hint={tr('Connect this storyboard to a specific deliverable in the selected project.', 'Hubungkan storyboard ini ke deliverable spesifik pada proyek terpilih.')}
            >
              <Select
                value={deliverableId}
                onChange={setDeliverableId}
                placeholder={tr('— None (Project-level Storyboard) —', '— Tidak ada (Storyboard Tingkat Proyek) —')}
                options={newProjDeliverables.map((d) => ({
                  value: d.id,
                  label: `${d.name} (${d.quantity}× ${d.format}${d.channel ? ` · ${d.channel}` : ''})`,
                }))}
              />
            </Field>
          )}
          <Alerts errors={errors} />
          <div className="row gap">
            <button type="button" className="btn" onClick={submit}>
              {tr('Create & Open Scene Builder', 'Buat & Buka Scene Builder')}
            </button>
            <Link className="btn ghost" to="/storyboard">
              {tr('Cancel', 'Batal')}
            </Link>
          </div>
        </div>
      </Card>
    </div>
  );
}

/* ---------------- 3. Scene Builder & Editor ---------------- */
export function StoryboardEditor() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const { state, update } = useStore();
  const ws = useWorkspace();
  const { tr, lang } = useT();
  const nav = useNavigate();
  const toast = useToast();

  const sb = (state.storyboards || []).find((x) => x.id === id);
  const view = params.get('view') === 'preview' ? 'preview' : 'editor';
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);
  const [zoomImg, setZoomImg] = useState<{ src: string; name?: string } | null>(null);

  useEffect(() => {
    if (params.get('print') === '1' && sb) {
      const t = setTimeout(() => {
        triggerLandscapePrint(`Storyboard-${slug(sb.title)}`);
        params.delete('print');
        setParams(params, { replace: true });
      }, 300);
      return () => clearTimeout(t);
    }
  }, [params, sb, setParams]);

  if (!sb) {
    return (
      <Empty
        title={tr('Storyboard not found', 'Storyboard tidak ditemukan')}
        action={<BackLink to="/storyboard">Storyboard</BackLink>}
      />
    );
  }

  const patchSb = (fn: (s: Storyboard) => void) =>
    update((d) => {
      const target = d.storyboards.find((x) => x.id === sb.id);
      if (!target) return;
      fn(target);
      target.updatedAt = new Date().toISOString();
    });

  const addScene = () => {
    patchSb((s) => {
      const last = s.scenes[s.scenes.length - 1];
      const nextStart = !last ? '00:00' : last.timelineEnd.trim() || last.timelineStart.trim() || '';
      s.scenes.push(makeScene(nextStart));
    });
  };

  const duplicateScene = (idx: number) => {
    const now = new Date().toISOString();
    patchSb((s) => {
      const copy: StoryboardScene = { ...JSON.parse(JSON.stringify(s.scenes[idx])), id: uid(), createdAt: now, updatedAt: now };
      s.scenes.splice(idx + 1, 0, copy);
    });
    toast(tr('Scene duplicated', 'Scene diduplikasi'));
  };

  const deleteScene = (idx: number) => {
    const label = `Scene ${String(idx + 1).padStart(2, '0')}`;
    if (!confirm(tr(`Delete ${label}?`, `Hapus ${label}?`))) return;
    patchSb((s) => {
      s.scenes.splice(idx, 1);
    });
    toast(tr(`${label} deleted`, `${label} dihapus`));
  };

  const moveScene = (from: number, to: number) => {
    if (from === to || to < 0 || to >= sb.scenes.length) return;
    patchSb((s) => {
      const [moved] = s.scenes.splice(from, 1);
      s.scenes.splice(to, 0, moved);
    });
  };

  const deleteStoryboard = () => {
    if (!confirm(tr(`Delete storyboard "${sb.title}"?`, `Hapus storyboard "${sb.title}"?`))) return;
    update((d) => {
      d.storyboards = d.storyboards.filter((x) => x.id !== sb.id);
    });
    toast(tr('Storyboard deleted', 'Storyboard dihapus'));
    nav('/storyboard');
  };

  const relatedProject = state.projects.find((p) => p.id === sb.projectId);

  return (
    <div>
      <BackLink to="/storyboard">Storyboard</BackLink>
      <PageHeader
        title={sb.title || tr('Untitled Storyboard', 'Storyboard Tanpa Judul')}
        desc={
          relatedProject
            ? `${tr('Linked to', 'Terhubung ke')}: ${relatedProject.name} · ${sb.scenes.length} ${sb.scenes.length === 1 ? 'scene' : 'scenes'}`
            : `${tr('Standalone Storyboard', 'Storyboard Mandiri')} · ${sb.scenes.length} ${sb.scenes.length === 1 ? 'scene' : 'scenes'}`
        }
        actions={
          <div className="row gap wrap">
            <div className="tabs" style={{ margin: 0 }}>
              <a
                href="#/"
                className={view === 'editor' ? 'active' : ''}
                onClick={(e) => {
                  e.preventDefault();
                  setParams({});
                }}
              >
                {tr('Scene Builder', 'Scene Builder')}
              </a>
              <a
                href="#/"
                className={view === 'preview' ? 'active' : ''}
                onClick={(e) => {
                  e.preventDefault();
                  setParams({ view: 'preview' });
                }}
              >
                {tr('PDF Preview', 'Preview PDF')}
              </a>
            </div>
            <button
              type="button"
              className="btn"
              onClick={() => {
                if (view !== 'preview') {
                  setParams({ view: 'preview', print: '1' });
                } else {
                  triggerLandscapePrint(`Storyboard-${slug(sb.title)}`);
                }
              }}
            >
              ⬇ {tr('Export PDF', 'Ekspor PDF')}
            </button>
          </div>
        }
      />

      {view === 'preview' ? (
        <StoryboardDoc sb={sb} project={relatedProject} />
      ) : (
        <div className="stack" style={{ gap: 18 }}>
          {/* Storyboard metadata card */}
          <Card title={tr('Storyboard Info', 'Info Storyboard')} actions={
            <button type="button" className="btn ghost sm danger-text" onClick={deleteStoryboard}>
              {tr('Delete Storyboard', 'Hapus Storyboard')}
            </button>
          }>
            <div className="grid g2">
              <Field label={tr('Storyboard Title', 'Judul Storyboard')} required>
                <TextInput value={sb.title} onChange={(v) => patchSb((s) => void (s.title = v))} />
              </Field>
              <Field label={tr('Related Project (optional)', 'Proyek Terkait (opsional)')}>
                <Select
                  value={sb.projectId || ''}
                  onChange={(v) =>
                    patchSb((s) => {
                      const nextPid = v || undefined;
                      s.projectId = nextPid;
                      // Prevent cross-project deliverable reference when switching or clearing project
                      if (!nextPid) {
                        delete s.deliverableId;
                      } else if (s.deliverableId) {
                        const targetProj = ws.projects.find((p) => p.id === nextPid);
                        const stillValid = (targetProj?.proposal?.deliverables || []).some(
                          (d) => d.id === s.deliverableId,
                        );
                        if (!stillValid) delete s.deliverableId;
                      }
                    })
                  }
                  placeholder={tr('— None (Standalone) —', '— Tidak ada (Mandiri) —')}
                  options={ws.projects.map((p) => ({ value: p.id, label: `${p.name} (${p.department})` }))}
                />
              </Field>
              {relatedProject && (
                <Field
                  label={tr('Linked Deliverable (optional)', 'Deliverable Terkait (opsional)')}
                  hint={
                    sb.deliverableId &&
                    !(relatedProject.proposal?.deliverables || []).some((d) => d.id === sb.deliverableId)
                      ? tr(
                          'Previously linked deliverable no longer exists — select a valid deliverable or clear the link.',
                          'Deliverable yang sebelumnya tertaut sudah tidak ada — pilih deliverable valid atau hapus tautan.',
                        )
                      : tr(
                          'Only deliverables from this project can be linked. Multiple storyboards may link to the same deliverable.',
                          'Hanya deliverable dari proyek ini yang dapat ditautkan. Beberapa storyboard boleh menaut ke deliverable yang sama.',
                        )
                  }
                  className="span2"
                >
                  <div className="row gap" style={{ alignItems: 'center' }} data-testid="storyboard-deliverable-selector">
                    <div style={{ flex: 1 }}>
                      <Select
                        value={
                          (relatedProject.proposal?.deliverables || []).some((d) => d.id === sb.deliverableId)
                            ? sb.deliverableId || ''
                            : ''
                        }
                        onChange={(v) =>
                          patchSb((s) => {
                            if (!v) delete s.deliverableId;
                            else if ((relatedProject.proposal?.deliverables || []).some((d) => d.id === v)) {
                              s.deliverableId = v;
                            }
                          })
                        }
                        placeholder={tr('— None (Project-level Storyboard) —', '— Tidak ada (Storyboard Tingkat Proyek) —')}
                        options={(relatedProject.proposal?.deliverables || []).map((d) => ({
                          value: d.id,
                          label: `${d.name} (${d.quantity}× ${d.format}${d.channel ? ` · ${d.channel}` : ''})`,
                        }))}
                      />
                    </div>
                    {sb.deliverableId && (
                      <button
                        type="button"
                        className="btn ghost sm"
                        data-testid="storyboard-clear-deliverable"
                        onClick={() => patchSb((s) => { delete s.deliverableId; })}
                      >
                        {tr('Remove Link', 'Hapus Tautan')}
                      </button>
                    )}
                  </div>
                </Field>
              )}
              <Field label={tr('Description / Brief (optional)', 'Deskripsi / Brief (opsional)')} className="span2">
                <TextArea rows={2} value={sb.description} onChange={(v) => patchSb((s) => void (s.description = v))} />
              </Field>
            </div>
            <small className="muted" style={{ display: 'block', marginTop: 10 }}>
              {tr('Created by', 'Dibuat oleh')} {sb.createdBy} · {fmtDate(sb.createdAt, lang)} · {tr('Last updated', 'Terakhir diperbarui')} {fmtDate(sb.updatedAt, lang)}
            </small>
          </Card>

          {/* Scene cards */}
          <div className="stack" style={{ gap: 16 }}>
            {sb.scenes.map((sc, idx) => {
              const prevEnd = idx === 0 ? '00:00' : sb.scenes[idx - 1]?.timelineEnd.trim() || sb.scenes[idx - 1]?.timelineStart.trim() || '00:00';
              return (
                <SceneCard
                  key={sc.id}
                  scene={sc}
                  index={idx}
                  total={sb.scenes.length}
                  suggestedStart={prevEnd}
                  isDragging={dragIdx === idx}
                  isOver={overIdx === idx && dragIdx !== null && dragIdx !== idx}
                  onDragStart={() => setDragIdx(idx)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setOverIdx(idx);
                  }}
                  onDrop={() => {
                    if (dragIdx !== null) moveScene(dragIdx, idx);
                    setDragIdx(null);
                    setOverIdx(null);
                  }}
                  onDragEnd={() => {
                    setDragIdx(null);
                    setOverIdx(null);
                  }}
                  onChange={(patch) =>
                    patchSb((s) => {
                      const prevEndBefore = s.scenes[idx].timelineEnd;
                      Object.assign(s.scenes[idx], patch, { updatedAt: new Date().toISOString() });
                      // Keep next scene's start chained if it was blank or matched the previous end
                      if (patch.timelineEnd !== undefined && s.scenes[idx + 1]) {
                        const nextSc = s.scenes[idx + 1];
                        if (!nextSc.timelineStart.trim() || nextSc.timelineStart === prevEndBefore) {
                          nextSc.timelineStart = patch.timelineEnd;
                        }
                      }
                    })
                  }
                  onMoveUp={() => moveScene(idx, idx - 1)}
                  onMoveDown={() => moveScene(idx, idx + 1)}
                  onDuplicate={() => duplicateScene(idx)}
                  onDelete={() => deleteScene(idx)}
                  onZoom={(src, name) => setZoomImg({ src, name })}
                />
              );
            })}
          </div>

          <div className="row between wrap gap">
            <button type="button" className="btn" onClick={addScene}>
              <IconPlus /> {tr('Add Scene', 'Tambah Scene')}
            </button>
            <button
              type="button"
              className="btn ghost"
              onClick={() => setParams({ view: 'preview' })}
            >
              {tr('Preview & Export PDF (A4 Landscape)', 'Preview & Ekspor PDF (A4 Landscape)')}
            </button>
          </div>
        </div>
      )}

      {zoomImg && <ImageLightbox src={zoomImg.src} name={zoomImg.name} onClose={() => setZoomImg(null)} />}
    </div>
  );
}

/* ---------------- Scene Card ---------------- */
function SceneCard({
  scene,
  index,
  total,
  suggestedStart,
  isDragging,
  isOver,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onChange,
  onMoveUp,
  onMoveDown,
  onDuplicate,
  onDelete,
  onZoom,
}: {
  scene: StoryboardScene;
  index: number;
  total: number;
  suggestedStart: string;
  isDragging: boolean;
  isOver: boolean;
  onDragStart: () => void;
  onDragOver: (e: DragEvent<HTMLElement>) => void;
  onDrop: () => void;
  onDragEnd: () => void;
  onChange: (patch: Partial<StoryboardScene>) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onZoom: (src: string, name?: string) => void;
}) {
  const { state, update } = useStore();
  const { tr } = useT();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [imgDrag, setImgDrag] = useState(false);

  const imgData = scene.imageId ? state.receipts[scene.imageId]?.data : undefined;
  const sceneLabel = `Scene ${String(index + 1).padStart(2, '0')}`;

  const handleImageFile = async (file: File) => {
    if (!ALLOWED_TYPES.includes(file.type)) {
      toast(tr('Only PNG and JPEG images are supported', 'Hanya format PNG dan JPEG yang didukung'), 'terra');
      return;
    }
    if (file.size > MAX_BYTES) {
      toast(tr('Image must be 5 MB or smaller', 'Ukuran gambar maksimal 5 MB'), 'terra');
      return;
    }
    const data = await readFileAsDataURL(file);
    const id = uid();
    const name = file.name || `${sceneLabel.toLowerCase().replace(/\s+/g, '-')}.png`;
    update((d) => {
      d.receipts[id] = { name, type: file.type, data };
    });
    onChange({ imageId: id, imageName: name });
    toast(tr('Scene image saved', 'Gambar scene tersimpan'));
  };

  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.kind === 'file' && ALLOWED_TYPES.includes(item.type)) {
        const f = item.getAsFile();
        if (f) {
          e.preventDefault();
          handleImageFile(f);
          return;
        }
      }
    }
  };

  return (
    <section
      className={`card sb-scene ${isDragging ? 'dragging' : ''} ${isOver ? 'drop-over' : ''}`}
      draggable
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
    >
      <div className="row between wrap gap" style={{ marginBottom: 14 }}>
        <div className="row gap">
          <span className="sb-grip" title={tr('Drag to reorder', 'Tarik untuk ubah urutan')}>
            ⋮⋮
          </span>
          <span className="doc-num" style={{ height: 24, fontSize: 12 }}>
            {sceneLabel}
          </span>
          {formatTimeline(scene) && <Badge tone="grey">{formatTimeline(scene)}</Badge>}
        </div>
        <div className="row gap">
          <button type="button" className="btn ghost sm" disabled={index === 0} onClick={onMoveUp} title={tr('Move up', 'Pindah ke atas')}>
            ↑
          </button>
          <button type="button" className="btn ghost sm" disabled={index === total - 1} onClick={onMoveDown} title={tr('Move down', 'Pindah ke bawah')}>
            ↓
          </button>
          <button type="button" className="btn ghost sm" onClick={onDuplicate}>
            {tr('Duplicate', 'Duplikasi')}
          </button>
          <button type="button" className="btn ghost sm danger-text" onClick={onDelete}>
            {tr('Delete', 'Hapus')}
          </button>
        </div>
      </div>

      <div className="sb-scene-grid">
        {/* Left: Visual-first large image frame */}
        <div>
          {imgData ? (
            <div className="sb-img-frame" tabIndex={0} onPaste={onPaste}>
              <img src={imgData} alt={scene.imageName || sceneLabel} onClick={() => onZoom(imgData, scene.imageName || sceneLabel)} />
              <div className="row between wrap gap" style={{ marginTop: 8 }}>
                <small className="muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 180 }}>
                  {scene.imageName}
                </small>
                <div className="row gap">
                  <button type="button" className="btn ghost sm" onClick={() => onZoom(imgData, scene.imageName || sceneLabel)}>
                    {tr('Zoom', 'Perbesar')}
                  </button>
                  <button type="button" className="btn ghost sm" onClick={() => fileRef.current?.click()}>
                    {tr('Replace', 'Ganti')}
                  </button>
                  <button type="button" className="btn ghost sm danger-text" onClick={() => onChange({ imageId: undefined, imageName: undefined })}>
                    {tr('Remove', 'Hapus')}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div
              className={`dropzone sb-dropzone ${imgDrag ? 'over' : ''}`}
              tabIndex={0}
              onPaste={onPaste}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setImgDrag(true);
              }}
              onDragLeave={() => setImgDrag(false)}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setImgDrag(false);
                const f = e.dataTransfer.files?.[0];
                if (f) handleImageFile(f);
              }}
              onClick={(e) => (e.currentTarget as HTMLDivElement).focus()}
            >
              <span style={{ color: 'var(--lime)', marginBottom: 4 }}>
                <IconImage />
              </span>
              <div style={{ fontWeight: 500, color: 'var(--black)' }}>
                {tr('Drop scene image, paste ⌘V / Ctrl+V, or upload', 'Tarik gambar scene, tempel ⌘V / Ctrl+V, atau unggah')}
              </div>
              <small className="muted">PNG, JPEG · max 5 MB · {tr('Optional', 'Opsional')}</small>
              <button
                type="button"
                className="btn ghost sm"
                style={{ marginTop: 8 }}
                onClick={(e) => {
                  e.stopPropagation();
                  fileRef.current?.click();
                }}
              >
                {tr('Upload Image', 'Unggah Gambar')}
              </button>
            </div>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleImageFile(f);
              e.target.value = '';
            }}
          />
        </div>

        {/* Right: Flexible optional fields */}
        <div className="stack" style={{ gap: 10 }}>
          <div>
            <div className="grid g2" style={{ gap: 10 }}>
              <Field label={tr('Timeline Start (optional)', 'Mulai (opsional)')}>
                <TextInput value={scene.timelineStart} onChange={(v) => onChange({ timelineStart: v })} placeholder={suggestedStart} />
              </Field>
              <Field label={tr('Timeline End (optional)', 'Selesai (opsional)')}>
                <TextInput value={scene.timelineEnd} onChange={(v) => onChange({ timelineEnd: v })} placeholder="00:05" />
              </Field>
            </div>
            <div className="quick-chips" style={{ marginTop: 6 }}>
              <button
                type="button"
                className="quick-chip"
                title={tr('Add +1 second to Timeline End', 'Tambah +1 detik ke Timeline End')}
                onClick={() => {
                  const baseStr = scene.timelineStart.trim() || suggestedStart;
                  const baseSec = parseMMSS(baseStr) ?? 0;
                  const curEnd = parseMMSS(scene.timelineEnd);
                  const nextEnd = curEnd != null && curEnd >= baseSec ? curEnd + 1 : baseSec + 1;
                  onChange({
                    timelineStart: fmtMMSS(baseSec),
                    timelineEnd: fmtMMSS(nextEnd),
                  });
                }}
              >
                +1s
              </button>
              {[3, 5, 10, 15, 30].map((sec) => (
                <button
                  type="button"
                  key={sec}
                  className="quick-chip"
                  title={tr(`Set duration +${sec} seconds`, `Atur durasi +${sec} detik`)}
                  onClick={() => {
                    const baseStr = scene.timelineStart.trim() || suggestedStart;
                    const baseSec = parseMMSS(baseStr) ?? 0;
                    onChange({
                      timelineStart: fmtMMSS(baseSec),
                      timelineEnd: fmtMMSS(baseSec + sec),
                    });
                  }}
                >
                  +{sec}s
                </button>
              ))}
              {(scene.timelineStart || scene.timelineEnd) && (
                <button
                  type="button"
                  className="quick-chip"
                  onClick={() => onChange({ timelineStart: '', timelineEnd: '' })}
                >
                  {tr('Clear', 'Kosongkan')}
                </button>
              )}
            </div>
          </div>
          <Field label={tr('Voice Over Script (optional)', 'Voice Over Script (opsional)')}>
            <TextArea
              rows={2}
              value={scene.voiceOver}
              onChange={(v) => onChange({ voiceOver: v })}
              placeholder={tr('Narration or voice-over for this scene…', 'Narasi atau voice-over untuk scene ini…')}
            />
          </Field>
          <Field label={tr('Description / Visual Direction (optional)', 'Deskripsi / Arahan Visual (opsional)')}>
            <TextArea
              rows={3}
              value={scene.description}
              onChange={(v) => onChange({ description: v })}
              placeholder={tr('Camera movement, framing, props, lighting…', 'Pergerakan kamera, framing, properti, pencahayaan…')}
            />
          </Field>
        </div>
      </div>
    </section>
  );
}

/* ---------------- 4. A4 Landscape PDF Document View ---------------- */
export function StoryboardDoc({ sb, project }: { sb: Storyboard; project?: Project }) {
  const { state, update } = useStore();
  const { tr } = useT();
  const { docLang, setDocLang, dtr } = useDocT();
  const [orientation, setOrientation] = useState<'landscape' | 'portrait'>('landscape');

  const exportStoryboardPdf = async () => {
    const pdfApi = (window as unknown as {
      workflowPdf?: {
        exportA4: (p: {
          defaultFileName: string;
          footerTemplate?: string;
          landscape?: boolean;
        }) => Promise<{ ok: boolean; canceled?: boolean; filePath?: string; error?: string }>;
      };
    }).workflowPdf;
    if (pdfApi?.exportA4) {
      const resolved = resolveDocumentBranding(state.settings.documentBranding, sb.branding);
      const dateText = `${docLang === 'en' ? 'Generated' : 'Dibuat'} ${fmtDate(new Date().toISOString(), docLang)}`;
      const footerTemplate = buildElectronPdfFooterTemplate(resolved, {
        generatedDateText: dateText,
        lang: docLang,
      });
      document.body.classList.add('pdf-running-footer');
      try {
        await pdfApi.exportA4({
          defaultFileName: `${sb.title.replace(/[^a-zA-Z0-9]+/g, '_')}_Storyboard`,
          footerTemplate,
          landscape: orientation === 'landscape',
        });
      } finally {
        document.body.classList.remove('pdf-running-footer');
      }
      return;
    }
    window.print();
  };

  return (
    <div className="doc-wrap">
      <div className="doc-toolbar no-print">
        <div className="row gap" style={{ marginRight: 'auto' }}>
          <small className="muted" style={{ fontWeight: 500 }}>
            {tr('Document language', 'Bahasa dokumen')}:
          </small>
          <div className="tabs" style={{ margin: 0 }}>
            <a
              href="#/"
              className={docLang === 'id' ? 'active' : ''}
              onClick={(e) => {
                e.preventDefault();
                setDocLang('id');
              }}
            >
              Indonesia
            </a>
            <a
              href="#/"
              className={docLang === 'en' ? 'active' : ''}
              onClick={(e) => {
                e.preventDefault();
                setDocLang('en');
              }}
            >
              English
            </a>
          </div>
          <div className="tabs" style={{ margin: 0 }}>
            <a
              href="#/"
              data-testid="sb-orient-landscape"
              className={orientation === 'landscape' ? 'active' : ''}
              onClick={(e) => {
                e.preventDefault();
                setOrientation('landscape');
              }}
            >
              {tr('Landscape', 'Lanskap')}
            </a>
            <a
              href="#/"
              data-testid="sb-orient-portrait"
              className={orientation === 'portrait' ? 'active' : ''}
              onClick={(e) => {
                e.preventDefault();
                setOrientation('portrait');
              }}
            >
              {tr('Portrait', 'Potret')}
            </a>
          </div>
        </div>
        <DocumentBrandingOverrideControl
          globalBranding={state.settings.documentBranding}
          docOverride={sb.branding}
          onSaveOverride={(next) =>
            update((d) => {
              const target = (d.storyboards || []).find((x) => x.id === sb.id);
              if (target) target.branding = next;
            })
          }
          docLang={docLang}
        />
        <button type="button" className="btn" data-testid="btn-export-storyboard-pdf" onClick={exportStoryboardPdf}>
          ⬇ {tr('Export PDF (A4)', 'Ekspor PDF (A4)')}
        </button>
      </div>
      <article className={`doc ${orientation === 'landscape' ? 'doc-landscape' : 'doc-portrait'}`}>
        {/* Page 1: Cover */}
        <div className="doc-cover sb-pdf-cover">
          <header className="doc-top">
            <div className="doc-kicker">
              <span className="doc-kicker-dot" />
              STORYBOARD
            </div>
            <div className="doc-brand">
              <img src="logo-text.png" alt="Workflow" />
            </div>
          </header>

          <div className="doc-hero" style={{ marginTop: 18 }}>
            <h1 style={{ fontSize: '26pt' }}>{sb.title}</h1>
            {sb.description && <p className="doc-lead">{sb.description}</p>}
          </div>

          <div className="doc-meta" style={{ marginTop: 22 }}>
            {project && (
              <div className="doc-meta-item">
                <span>
                  <span className="doc-ico">
                    <IconStoryboard />
                  </span>
                  {dtr('Related Project', 'Proyek Terkait')}
                </span>
                <b>{project.name}</b>
              </div>
            )}
            <div className="doc-meta-item">
              <span>
                <span className="doc-ico">
                  <IconList />
                </span>
                {dtr('Total Scenes', 'Jumlah Scene')}
              </span>
              <b>{sb.scenes.length}</b>
            </div>
            <div className="doc-meta-item">
              <span>
                <span className="doc-ico">
                  <IconUser />
                </span>
                {dtr('Created By', 'Dibuat Oleh')}
              </span>
              <b>{sb.createdBy}</b>
            </div>
            <div className="doc-meta-item">
              <span>
                <span className="doc-ico">
                  <IconCalendar />
                </span>
                {dtr('Created Date', 'Tanggal Dibuat')}
              </span>
              <b>{fmtDate(sb.createdAt, docLang)}</b>
            </div>
          </div>
        </div>

        {/* Subsequent pages: Scenes */}
        <div className="sb-pdf-scenes">
          {sb.scenes.map((sc, idx) => {
            const imgData = sc.imageId ? state.receipts[sc.imageId]?.data : undefined;
            const tl = formatTimeline(sc);
            const hasVo = !!sc.voiceOver.trim();
            const hasDesc = !!sc.description.trim();
            const hasText = hasVo || hasDesc;
            return (
              <section className="doc-sec sb-pdf-scene" key={sc.id}>
                <div className="row between" style={{ marginBottom: 10, paddingBottom: 7, borderBottom: '1px solid #eef0f4' }}>
                  <div className="row gap">
                    <span className="doc-num">Scene {String(idx + 1).padStart(2, '0')}</span>
                    {tl && <span className="sb-pdf-tl">{tl}</span>}
                  </div>
                  <small className="muted">{sb.title}</small>
                </div>

                {imgData && hasText ? (
                  <div className="sb-pdf-split">
                    <div className="sb-pdf-imgbox">
                      <img src={imgData} alt={`Scene ${idx + 1}`} />
                    </div>
                    <div className="doc-stack">
                      {hasVo && (
                        <div className="doc-box accent">
                          <span className="doc-box-lbl">Voice Over Script</span>
                          <p className="pre">{sc.voiceOver}</p>
                        </div>
                      )}
                      {hasDesc && (
                        <div className="doc-box">
                          <span className="doc-box-lbl">Description</span>
                          <p className="pre">{sc.description}</p>
                        </div>
                      )}
                    </div>
                  </div>
                ) : imgData ? (
                  <div className="sb-pdf-imgonly">
                    <img src={imgData} alt={`Scene ${idx + 1}`} />
                  </div>
                ) : hasText ? (
                  <div className="doc-stack">
                    {hasVo && (
                      <div className="doc-box accent">
                        <span className="doc-box-lbl">Voice Over Script</span>
                        <p className="pre">{sc.voiceOver}</p>
                      </div>
                    )}
                    {hasDesc && (
                      <div className="doc-box">
                        <span className="doc-box-lbl">Description</span>
                        <p className="pre">{sc.description}</p>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="muted">—</p>
                )}
              </section>
            );
          })}
        </div>

        <DocumentFooter
          globalBranding={state.settings.documentBranding}
          docOverride={sb.branding}
          docLang={docLang}
          docTypeLabel="Storyboard"
        />
      </article>
    </div>
  );
}

/* ---------------- 5. Project Integration Section ---------------- */
export function ProjectStoryboards({ p }: { p: Project }) {
  const { state, update } = useStore();
  const { tr, lang } = useT();
  const nav = useNavigate();
  const toast = useToast();
  const [pickId, setPickId] = useState('');

  const all = state.storyboards || [];
  const linked = all.filter((sb) => sb.projectId === p.id);
  const available = all.filter((sb) => !sb.projectId);

  const linkExisting = () => {
    if (!pickId) return;
    update((d) => {
      const target = d.storyboards.find((s) => s.id === pickId);
      if (target) {
        target.projectId = p.id;
        target.updatedAt = new Date().toISOString();
      }
    });
    setPickId('');
    toast(tr('Storyboard linked to project', 'Storyboard dihubungkan ke proyek'));
  };

  const unlink = (sbId: string) => {
    update((d) => {
      const target = d.storyboards.find((s) => s.id === sbId);
      if (target) {
        delete target.projectId;
        target.updatedAt = new Date().toISOString();
      }
    });
    toast(tr('Storyboard unlinked from project', 'Storyboard dilepas dari proyek'));
  };

  return (
    <div className="stack" style={{ gap: 16 }}>
      <Card
        title="Storyboard"
        desc={tr(
          'Storyboards linked to this project. Storyboards stay separate from the proposal document.',
          'Storyboard yang terhubung ke proyek ini. Storyboard tetap menjadi dokumen terpisah dari proposal.',
        )}
        actions={
          <Link className="btn sm" to={`/storyboard/new?projectId=${p.id}`}>
            <IconPlus /> {tr('Create Storyboard', 'Buat Storyboard')}
          </Link>
        }
      >
        {linked.length > 0 ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{tr('Storyboard Title', 'Judul Storyboard')}</th>
                  <th>{tr('Scenes', 'Scene')}</th>
                  <th>{tr('Last Updated', 'Terakhir Diperbarui')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {linked.map((sb) => (
                  <tr key={sb.id}>
                    <td>
                      <Link to={`/storyboard/${sb.id}`}>
                        <b>{sb.title}</b>
                      </Link>
                      {sb.description && <div className="muted">{sb.description}</div>}
                    </td>
                    <td>{sb.scenes.length}</td>
                    <td>{fmtDate(sb.updatedAt, lang)}</td>
                    <td className="num">
                      <div className="row gap" style={{ justifyContent: 'flex-end' }}>
                        <Link className="btn sm" to={`/storyboard/${sb.id}`}>
                          {tr('Open Storyboard', 'Buka Storyboard')}
                        </Link>
                        <button
                          type="button"
                          className="btn ghost sm"
                          onClick={() => nav(`/storyboard/${sb.id}?view=preview`)}
                        >
                          {tr('Export PDF', 'Ekspor PDF')}
                        </button>
                        <button type="button" className="btn ghost sm danger-text" onClick={() => unlink(sb.id)}>
                          {tr('Unlink', 'Lepas')}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">
            {tr('No storyboard linked to this project yet.', 'Belum ada storyboard yang terhubung ke proyek ini.')}
          </p>
        )}

        {available.length > 0 && (
          <div className="row gap wrap" style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--line-dark)' }}>
            <div style={{ flex: 1, minWidth: 220 }}>
              <Select
                value={pickId}
                onChange={setPickId}
                placeholder={tr('Add existing standalone storyboard…', 'Pilih storyboard yang sudah ada…')}
                options={available.map((sb) => ({
                  value: sb.id,
                  label: `${sb.title} (${sb.scenes.length} ${sb.scenes.length === 1 ? 'scene' : 'scenes'})`,
                }))}
              />
            </div>
            <button type="button" className="btn ghost sm" disabled={!pickId} onClick={linkExisting}>
              {tr('Add Existing Storyboard', 'Tambahkan Storyboard')}
            </button>
          </div>
        )}
      </Card>
    </div>
  );
}
