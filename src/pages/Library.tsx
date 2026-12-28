import { ChangeEvent, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { readFileAsDataURL, uid, useStore, useT, useWorkspace } from '../store';
import { Card, Empty, Field, PageHeader, Select, TextArea, TextInput, useToast } from '../ui';
import { IconDoc, IconImage, IconList, IconPlus, IconUsers } from '../icons';
import { SavedGalleryItem, SavedPic, SavedTaskTemplate } from '../types';
import { KnowledgeTab } from '../ai/knowledge/KnowledgeTab';

export function LibraryPage() {
  const { state, update } = useStore();
  const ws = useWorkspace();
  const { tr } = useT();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab');
  const tab: 'pics' | 'tasks' | 'gallery' | 'knowledge' =
    tabParam === 'tasks'
      ? 'tasks'
      : tabParam === 'gallery'
        ? 'gallery'
        : tabParam === 'knowledge'
          ? 'knowledge'
          : 'pics';

  const setTab = (t: 'pics' | 'tasks' | 'gallery' | 'knowledge') => {
    setParams(t === 'pics' ? {} : { tab: t }, { replace: true });
  };

  /* ---- PIC form state ---- */
  const [picEditId, setPicEditId] = useState<string | null>(null);
  const [picName, setPicName] = useState('');
  const [picRole, setPicRole] = useState('');
  const [picDept, setPicDept] = useState('');
  const [picTasks, setPicTasks] = useState('');
  const [picScope, setPicScope] = useState<string>(ws.activeCompanyId || '');

  /* ---- Task Template form state ---- */
  const [taskEditId, setTaskEditId] = useState<string | null>(null);
  const [taskName, setTaskName] = useState('');
  const [taskPic, setTaskPic] = useState('');
  const [taskDeliverable, setTaskDeliverable] = useState('');
  const [taskDesc, setTaskDesc] = useState('');
  const [taskScope, setTaskScope] = useState<string>(ws.activeCompanyId || '');

  /* ---- Gallery form state ---- */
  const [galTitle, setGalTitle] = useState('');
  const [galTag, setGalTag] = useState('');
  const [zoomImg, setZoomImg] = useState<{ src: string; title: string } | null>(null);

  const companyNameOf = (cid?: string) =>
    cid ? ws.companies.find((c) => c.id === cid)?.name || '' : tr('All Companies', 'Semua Perusahaan');

  /* ---- PIC CRUD ---- */
  const resetPicForm = () => {
    setPicEditId(null);
    setPicName('');
    setPicRole('');
    setPicDept('');
    setPicTasks('');
    setPicScope(ws.activeCompanyId || '');
  };

  const savePic = () => {
    if (!picName.trim()) {
      toast(tr('PIC name is required', 'Nama PIC wajib diisi'), 'terra');
      return;
    }
    const now = new Date().toISOString();
    update((d) => {
      if (!d.pics) d.pics = [];
      if (picEditId) {
        const t = d.pics.find((x) => x.id === picEditId);
        if (t) {
          t.name = picName.trim();
          t.role = picRole.trim();
          t.department = picDept.trim();
          t.defaultTasks = picTasks.trim();
          t.companyId = picScope || undefined;
        }
      } else {
        const item: SavedPic = {
          id: uid(),
          name: picName.trim(),
          role: picRole.trim(),
          department: picDept.trim(),
          defaultTasks: picTasks.trim(),
          companyId: picScope || undefined,
          createdAt: now,
        };
        d.pics.unshift(item);
      }
    });
    toast(picEditId ? tr('PIC updated', 'Data PIC diperbarui') : tr('PIC saved to library', 'PIC disimpan ke library'));
    resetPicForm();
  };

  const startEditPic = (p: SavedPic) => {
    setPicEditId(p.id);
    setPicName(p.name);
    setPicRole(p.role);
    setPicDept(p.department);
    setPicTasks(p.defaultTasks);
    setPicScope(p.companyId || '');
  };

  const deletePic = (p: SavedPic) => {
    if (!confirm(tr(`Remove PIC "${p.name}" from library?`, `Hapus PIC "${p.name}" dari library?`))) return;
    update((d) => {
      d.pics = (d.pics || []).filter((x) => x.id !== p.id);
    });
    if (picEditId === p.id) resetPicForm();
    toast(tr('PIC removed', 'PIC dihapus'));
  };

  // Discover PIC names already used in projects that aren't in library yet
  const discoverablePics = useMemo(() => {
    const existing = new Set((state.pics || []).map((x) => x.name.trim().toLowerCase()));
    const found = new Map<string, { name: string; department: string }>();
    ws.projects.forEach((p) => {
      const add = (raw?: string) => {
        const n = (raw || '').trim();
        if (!n || existing.has(n.toLowerCase()) || found.has(n.toLowerCase())) return;
        found.set(n.toLowerCase(), { name: n, department: p.department || '' });
      };
      add(p.owner);
      p.proposal.activities.forEach((a) => add(a.pic));
      p.activities.forEach((a) => add(a.pic));
    });
    return Array.from(found.values());
  }, [state.pics, ws.projects]);

  const importDiscoveredPics = () => {
    if (!discoverablePics.length) return;
    const now = new Date().toISOString();
    update((d) => {
      if (!d.pics) d.pics = [];
      discoverablePics.forEach((item) => {
        d.pics!.push({
          id: uid(),
          name: item.name,
          role: '',
          department: item.department,
          defaultTasks: '',
          companyId: ws.activeCompanyId || undefined,
          createdAt: now,
        });
      });
    });
    toast(
      tr(
        `Imported ${discoverablePics.length} PIC(s) from projects`,
        `${discoverablePics.length} PIC diimpor dari proyek`,
      ),
    );
  };

  /* ---- Task Template CRUD ---- */
  const resetTaskForm = () => {
    setTaskEditId(null);
    setTaskName('');
    setTaskPic('');
    setTaskDeliverable('');
    setTaskDesc('');
    setTaskScope(ws.activeCompanyId || '');
  };

  const saveTask = () => {
    if (!taskName.trim()) {
      toast(tr('Task name is required', 'Nama tugas wajib diisi'), 'terra');
      return;
    }
    const now = new Date().toISOString();
    update((d) => {
      if (!d.taskTemplates) d.taskTemplates = [];
      if (taskEditId) {
        const t = d.taskTemplates.find((x) => x.id === taskEditId);
        if (t) {
          t.name = taskName.trim();
          t.pic = taskPic.trim();
          t.deliverable = taskDeliverable.trim();
          t.description = taskDesc.trim();
          t.companyId = taskScope || undefined;
        }
      } else {
        const item: SavedTaskTemplate = {
          id: uid(),
          name: taskName.trim(),
          pic: taskPic.trim(),
          deliverable: taskDeliverable.trim(),
          description: taskDesc.trim(),
          companyId: taskScope || undefined,
          createdAt: now,
        };
        d.taskTemplates.unshift(item);
      }
    });
    toast(
      taskEditId
        ? tr('Task template updated', 'Template tugas diperbarui')
        : tr('Task template saved', 'Template tugas disimpan'),
    );
    resetTaskForm();
  };

  const startEditTask = (t: SavedTaskTemplate) => {
    setTaskEditId(t.id);
    setTaskName(t.name);
    setTaskPic(t.pic);
    setTaskDeliverable(t.deliverable);
    setTaskDesc(t.description);
    setTaskScope(t.companyId || '');
  };

  const deleteTask = (t: SavedTaskTemplate) => {
    if (!confirm(tr(`Remove task template "${t.name}"?`, `Hapus template tugas "${t.name}"?`))) return;
    update((d) => {
      d.taskTemplates = (d.taskTemplates || []).filter((x) => x.id !== t.id);
    });
    if (taskEditId === t.id) resetTaskForm();
    toast(tr('Task template removed', 'Template tugas dihapus'));
  };

  /* ---- Gallery Upload & Project Media Collector ---- */
  const onUploadGallery = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (!f.type.startsWith('image/')) {
      toast(tr('Choose an image file (PNG, JPG, WebP)', 'Pilih file gambar (PNG, JPG, WebP)'), 'terra');
      return;
    }
    if (f.size > 5 * 1024 * 1024) {
      toast(tr('Image must be 5 MB or smaller', 'Ukuran gambar maksimal 5 MB'), 'terra');
      return;
    }
    const data = await readFileAsDataURL(f);
    const imgId = uid();
    const item: SavedGalleryItem = {
      id: uid(),
      title: galTitle.trim() || f.name.replace(/\.[^.]+$/, ''),
      imageId: imgId,
      imageName: f.name,
      tag: galTag.trim(),
      companyId: ws.activeCompanyId || undefined,
      createdAt: new Date().toISOString(),
    };
    update((d) => {
      d.receipts[imgId] = { name: f.name, type: f.type, data };
      if (!d.gallery) d.gallery = [];
      d.gallery.unshift(item);
    });
    setGalTitle('');
    setGalTag('');
    toast(tr('Image saved to gallery', 'Gambar disimpan ke galeri'));
  };

  const deleteGalleryItem = (item: SavedGalleryItem) => {
    if (!confirm(tr(`Remove "${item.title}" from gallery?`, `Hapus "${item.title}" dari galeri?`))) return;
    update((d) => {
      d.gallery = (d.gallery || []).filter((x) => x.id !== item.id);
    });
    toast(tr('Image removed', 'Gambar dihapus'));
  };

  // Collect images from projects (references, evidences) and storyboards
  const projectMedia = useMemo(() => {
    const list: { key: string; imageId: string; title: string; source: string }[] = [];
    const seen = new Set<string>();
    ws.projects.forEach((p) => {
      p.proposal.activities.forEach((a) => {
        if (a.reference?.type === 'image' && a.reference.imageId && !seen.has(a.reference.imageId)) {
          seen.add(a.reference.imageId);
          list.push({ key: 'ref-' + a.reference.imageId, imageId: a.reference.imageId, title: a.name || a.reference.imageName || 'Reference', source: `${p.name} · Ref` });
        }
      });
      p.activities.forEach((a) => {
        if (a.reference?.type === 'image' && a.reference.imageId && !seen.has(a.reference.imageId)) {
          seen.add(a.reference.imageId);
          list.push({ key: 'ref-' + a.reference.imageId, imageId: a.reference.imageId, title: a.name || a.reference.imageName || 'Reference', source: `${p.name} · Ref` });
        }
        if (a.evidence?.type === 'image' && a.evidence.imageId && !seen.has(a.evidence.imageId)) {
          seen.add(a.evidence.imageId);
          list.push({ key: 'ev-' + a.evidence.imageId, imageId: a.evidence.imageId, title: a.name || a.evidence.imageName || 'Evidence', source: `${p.name} · Evidence` });
        }
      });
    });
    ws.storyboards.forEach((sb) => {
      sb.scenes.forEach((sc, idx) => {
        if (sc.imageId && !seen.has(sc.imageId)) {
          seen.add(sc.imageId);
          list.push({
            key: 'sb-' + sc.imageId,
            imageId: sc.imageId,
            title: `${sb.title} · Scene ${String(idx + 1).padStart(2, '0')}`,
            source: 'Storyboard',
          });
        }
      });
    });
    return list.filter((m) => !!state.receipts[m.imageId]);
  }, [ws.projects, ws.storyboards, state.receipts]);

  const companyOptions = [
    { value: '', label: tr('All Companies (Global)', 'Semua Perusahaan (Global)') },
    ...ws.companies.map((c) => ({ value: c.id, label: c.name })),
  ];

  return (
    <div>
      <div className="crumb">
        CREATIVE WORKFLOW{ws.activeCompany ? ` / ${ws.activeCompany.name.toUpperCase()}` : ''} / LIBRARY
      </div>
      <PageHeader
        title={tr('PIC, Task & Media Library', 'Library PIC, Tugas & Galeri')}
        desc={tr(
          'Save your team PICs, reusable activity templates, and visual references once — then insert them into any proposal in 1 click.',
          'Simpan data PIC, template tugas, dan referensi visual sekali saja — lalu masukkan ke proposal mana pun dengan 1 klik.',
        )}
        hideCompanyLogo
      />

      <div className="tabs">
        <a
          href="#/"
          className={tab === 'pics' ? 'active' : ''}
          onClick={(e) => {
            e.preventDefault();
            setTab('pics');
          }}
        >
          <span className="row" style={{ gap: 6 }}>
            <IconUsers /> {tr('Team & PIC', 'Tim & PIC')} ({ws.pics.length})
          </span>
        </a>
        <a
          href="#/"
          className={tab === 'tasks' ? 'active' : ''}
          onClick={(e) => {
            e.preventDefault();
            setTab('tasks');
          }}
        >
          <span className="row" style={{ gap: 6 }}>
            <IconList /> {tr('Task Templates', 'Template Tugas')} ({ws.taskTemplates.length})
          </span>
        </a>
        <a
          href="#/"
          className={tab === 'gallery' ? 'active' : ''}
          onClick={(e) => {
            e.preventDefault();
            setTab('gallery');
          }}
        >
          <span className="row" style={{ gap: 6 }}>
            <IconImage /> {tr('Gallery', 'Galeri')} ({ws.gallery.length + projectMedia.length})
          </span>
        </a>
        <a
          href="#/"
          className={tab === 'knowledge' ? 'active' : ''}
          onClick={(e) => {
            e.preventDefault();
            setTab('knowledge');
          }}
        >
          <span className="row" style={{ gap: 6 }}>
            <IconDoc /> {tr('Knowledge Library', 'Knowledge Library')} ({(state.knowledgeDocs || []).length})
          </span>
        </a>
      </div>

      {/* ---------- TAB 1: TEAM & PIC ---------- */}
      {tab === 'pics' && (
        <div className="stack">
          <Card
            title={picEditId ? tr('Edit PIC', 'Edit Data PIC') : tr('Add PIC to Library', 'Tambah PIC ke Library')}
            actions={
              discoverablePics.length > 0 ? (
                <button type="button" className="btn ghost sm" onClick={importDiscoveredPics}>
                  <IconPlus /> {tr(`Import ${discoverablePics.length} from projects`, `Impor ${discoverablePics.length} dari proyek`)}
                </button>
              ) : undefined
            }
          >
            <div className="grid2">
              <Field label={tr('PIC Name', 'Nama PIC')} required>
                <TextInput
                  value={picName}
                  onChange={setPicName}
                  placeholder={tr('e.g. Raka Pratama', 'cth. Raka Pratama')}
                />
              </Field>
              <Field label={tr('Role / Position', 'Peran / Jabatan')}>
                <TextInput
                  value={picRole}
                  onChange={setPicRole}
                  placeholder={tr('e.g. Art Director, Video Editor', 'cth. Art Director, Video Editor')}
                />
              </Field>
              <Field label={tr('Department', 'Departemen')}>
                <TextInput
                  value={picDept}
                  onChange={setPicDept}
                  placeholder={tr('e.g. Creative, Production', 'cth. Creative, Production')}
                />
              </Field>
              <Field label={tr('Available for Company', 'Tersedia untuk Perusahaan')}>
                <Select value={picScope} onChange={setPicScope} options={companyOptions} />
              </Field>
            </div>
            <div style={{ marginTop: 12 }}>
              <Field
                label={tr('Default Responsibilities / Typical Tasks (optional)', 'Tugas Utama / Tanggung Jawab (opsional)')}
                hint={tr('Helpful note when assigning this PIC in proposals.', 'Catatan singkat saat memilih PIC ini di proposal.')}
              >
                <TextArea
                  rows={2}
                  value={picTasks}
                  onChange={setPicTasks}
                  placeholder={tr('e.g. Key visual design, social media adaptations, print layout', 'cth. Desain key visual, adaptasi sosial media, layout cetak')}
                />
              </Field>
            </div>
            <div className="row gap" style={{ marginTop: 12 }}>
              <button type="button" className="btn accent" onClick={savePic}>
                {picEditId ? tr('Save Changes', 'Simpan Perubahan') : tr('Save PIC', 'Simpan PIC')}
              </button>
              {picEditId && (
                <button type="button" className="btn ghost" onClick={resetPicForm}>
                  {tr('Cancel', 'Batal')}
                </button>
              )}
            </div>
          </Card>

          {ws.pics.length ? (
            <div className="lib-grid">
              {ws.pics.map((p) => (
                <div className="card lib-card" key={p.id}>
                  <div className="row between" style={{ alignItems: 'flex-start', gap: 10 }}>
                    <div className="row gap" style={{ minWidth: 0 }}>
                      <div className="lib-avatar">
                        {p.name
                          .split(/\s+/)
                          .slice(0, 2)
                          .map((w) => w[0]?.toUpperCase() || '')
                          .join('')}
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <b style={{ display: 'block', fontSize: 14 }}>{p.name}</b>
                        <small className="muted">
                          {[p.role, p.department].filter(Boolean).join(' · ') || tr('Team Member', 'Anggota Tim')}
                        </small>
                      </div>
                    </div>
                    <span className="badge grey">{companyNameOf(p.companyId)}</span>
                  </div>
                  {p.defaultTasks && (
                    <p className="muted" style={{ fontSize: 12.5, marginTop: 10, marginBottom: 0, lineHeight: 1.5 }}>
                      {p.defaultTasks}
                    </p>
                  )}
                  <div className="row gap" style={{ marginTop: 12 }}>
                    <button type="button" className="btn ghost sm" onClick={() => startEditPic(p)}>
                      {tr('Edit', 'Edit')}
                    </button>
                    <button type="button" className="btn ghost sm" style={{ color: 'var(--terra)' }} onClick={() => deletePic(p)}>
                      {tr('Delete', 'Hapus')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <Empty
              title={tr('No saved PICs yet', 'Belum ada data PIC tersimpan')}
              desc={tr('Add your team members above so you can pick them in 1 click when writing proposals.', 'Tambahkan anggota tim di atas agar tinggal pilih 1 klik saat membuat proposal.')}
            />
          )}
        </div>
      )}

      {/* ---------- TAB 2: TASK TEMPLATES ---------- */}
      {tab === 'tasks' && (
        <div className="stack">
          <Card title={taskEditId ? tr('Edit Task Template', 'Edit Template Tugas') : tr('Add Reusable Task Template', 'Tambah Template Tugas PIC')}>
            <div className="grid2">
              <Field label={tr('Task / Activity Name', 'Nama Tugas / Aktivitas')} required>
                <TextInput
                  value={taskName}
                  onChange={setTaskName}
                  placeholder={tr('e.g. Photoshoot & Product Styling', 'cth. Photoshoot & Styling Produk')}
                />
              </Field>
              <Field label={tr('Default PIC', 'PIC Default')}>
                <TextInput
                  value={taskPic}
                  onChange={setTaskPic}
                  placeholder={tr('PIC name…', 'Nama PIC…')}
                />
                {ws.pics.length > 0 && (
                  <div className="quick-chips" style={{ marginTop: 6 }}>
                    {ws.pics.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className={`quick-chip ${taskPic.trim().toLowerCase() === p.name.toLowerCase() ? 'on' : ''}`}
                        onClick={() => setTaskPic(p.name)}
                      >
                        {p.name}
                      </button>
                    ))}
                  </div>
                )}
              </Field>
              <Field label={tr('Expected Deliverable / Output', 'Deliverable / Output')}>
                <TextInput
                  value={taskDeliverable}
                  onChange={setTaskDeliverable}
                  placeholder={tr('e.g. 20 retouched high-res photos', 'cth. 20 foto high-res siap pakai')}
                />
              </Field>
              <Field label={tr('Available for Company', 'Tersedia untuk Perusahaan')}>
                <Select value={taskScope} onChange={setTaskScope} options={companyOptions} />
              </Field>
            </div>
            <div style={{ marginTop: 12 }}>
              <Field label={tr('Task Description (optional)', 'Deskripsi Tugas (opsional)')}>
                <TextArea
                  rows={2}
                  value={taskDesc}
                  onChange={setTaskDesc}
                  placeholder={tr('Short scope or checklist for this task…', 'Ringkasan pekerjaan atau checklist tugas ini…')}
                />
              </Field>
            </div>
            <div className="row gap" style={{ marginTop: 12 }}>
              <button type="button" className="btn accent" onClick={saveTask}>
                {taskEditId ? tr('Save Changes', 'Simpan Perubahan') : tr('Save Task Template', 'Simpan Template Tugas')}
              </button>
              {taskEditId && (
                <button type="button" className="btn ghost" onClick={resetTaskForm}>
                  {tr('Cancel', 'Batal')}
                </button>
              )}
            </div>
          </Card>

          {ws.taskTemplates.length ? (
            <div className="lib-grid">
              {ws.taskTemplates.map((t) => (
                <div className="card lib-card" key={t.id}>
                  <div className="row between" style={{ alignItems: 'flex-start', gap: 10 }}>
                    <div>
                      <b style={{ display: 'block', fontSize: 14 }}>{t.name}</b>
                      <small className="muted">
                        {t.pic ? `PIC: ${t.pic}` : tr('No default PIC', 'Tanpa PIC default')}
                        {t.deliverable ? ` · ${t.deliverable}` : ''}
                      </small>
                    </div>
                    <span className="badge grey">{companyNameOf(t.companyId)}</span>
                  </div>
                  {t.description && (
                    <p className="muted" style={{ fontSize: 12.5, marginTop: 8, marginBottom: 0, lineHeight: 1.5 }}>
                      {t.description}
                    </p>
                  )}
                  <div className="row gap" style={{ marginTop: 12 }}>
                    <button type="button" className="btn ghost sm" onClick={() => startEditTask(t)}>
                      {tr('Edit', 'Edit')}
                    </button>
                    <button type="button" className="btn ghost sm" style={{ color: 'var(--terra)' }} onClick={() => deleteTask(t)}>
                      {tr('Delete', 'Hapus')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <Empty
              title={tr('No task templates yet', 'Belum ada template tugas')}
              desc={tr('Save frequently used tasks & PIC pairings here, then insert them into any proposal with 1 click.', 'Simpan daftar tugas & PIC yang sering dipakai di sini agar tinggal klik untuk masuk ke proposal.')}
            />
          )}
        </div>
      )}

      {/* ---------- TAB 3: REFERENCE GALLERY ---------- */}
      {tab === 'gallery' && (
        <div className="stack">
          <Card title={tr('Upload Reference Image', 'Unggah Gambar Referensi')}>
            <div className="grid2">
              <Field label={tr('Title (optional)', 'Judul (opsional)')}>
                <TextInput value={galTitle} onChange={setGalTitle} placeholder={tr('e.g. Packaging Moodboard', 'cth. Moodboard Packaging')} />
              </Field>
              <Field label={tr('Tag / Category (optional)', 'Tag / Kategori (opsional)')}>
                <TextInput value={galTag} onChange={setGalTag} placeholder={tr('e.g. Visual, Campaign, Logo', 'cth. Visual, Campaign, Logo')} />
              </Field>
            </div>
            <div style={{ marginTop: 12 }}>
              <label className="btn accent" style={{ cursor: 'pointer' }}>
                <IconImage /> {tr('Choose Image (PNG / JPG, max 5 MB)', 'Pilih Gambar (PNG / JPG, maks 5 MB)')}
                <input type="file" accept="image/*" hidden onChange={onUploadGallery} />
              </label>
            </div>
          </Card>

          {ws.gallery.length > 0 && (
            <Card title={tr('Saved References', 'Referensi Tersimpan')}>
              <div className="gal-grid">
                {ws.gallery.map((g) => {
                  const rec = state.receipts[g.imageId];
                  if (!rec) return null;
                  return (
                    <div className="gal-item" key={g.id}>
                      <div className="gal-thumb" onClick={() => setZoomImg({ src: rec.data, title: g.title })}>
                        <img src={rec.data} alt={g.title} />
                      </div>
                      <div className="gal-meta">
                        <b title={g.title}>{g.title}</b>
                        <div className="row between" style={{ marginTop: 4 }}>
                          <small className="muted">{g.tag || companyNameOf(g.companyId)}</small>
                          <button type="button" className="btn ghost sm" style={{ padding: '2px 7px', fontSize: 11, color: 'var(--terra)' }} onClick={() => deleteGalleryItem(g)}>
                            {tr('Delete', 'Hapus')}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}

          {projectMedia.length > 0 && (
            <Card title={tr('From Projects & Storyboards', 'Dari Proyek & Storyboard')}>
              <div className="gal-grid">
                {projectMedia.map((m) => {
                  const rec = state.receipts[m.imageId];
                  if (!rec) return null;
                  return (
                    <div className="gal-item" key={m.key}>
                      <div className="gal-thumb" onClick={() => setZoomImg({ src: rec.data, title: m.title })}>
                        <img src={rec.data} alt={m.title} />
                      </div>
                      <div className="gal-meta">
                        <b title={m.title}>{m.title}</b>
                        <small className="muted" style={{ display: 'block', marginTop: 3 }}>{m.source}</small>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}

          {!ws.gallery.length && !projectMedia.length && (
            <Empty
              title={tr('Gallery is empty', 'Galeri masih kosong')}
              desc={tr('Upload reusable visual references above, or attach images in your proposals and storyboards.', 'Unggah referensi visual di atas, atau lampirkan gambar pada proposal dan storyboard Anda.')}
            />
          )}
        </div>
      )}

      {/* ---------- TAB 4: KNOWLEDGE LIBRARY (LOCAL RAG) ---------- */}
      {tab === 'knowledge' && <KnowledgeTab />}

      {zoomImg && (
        <div className="modal-bg" onClick={() => setZoomImg(null)}>
          <div className="modal" style={{ maxWidth: 860, padding: 16 }} onClick={(e) => e.stopPropagation()}>
            <div className="row between" style={{ marginBottom: 10 }}>
              <b>{zoomImg.title}</b>
              <button type="button" className="btn ghost sm" onClick={() => setZoomImg(null)}>
                ✕
              </button>
            </div>
            <img src={zoomImg.src} alt={zoomImg.title} style={{ width: '100%', maxHeight: '75vh', objectFit: 'contain', borderRadius: 10 }} />
          </div>
        </div>
      )}
    </div>
  );
}
