import { ChangeEvent, useMemo, useState } from 'react';
import { uid, useStore, useT } from '../../store';
import { Badge, Card, Empty, Field, TextArea, TextInput, useToast } from '../../ui';
import { IconPlus, IconSearch, IconSpark, IconUpload } from '../../icons';
import { KnowledgeDoc } from '../../types';
import { aiErrorMessage, resolveAiSettings } from '../service';
import {
  RetrievedKnowledgeChunk,
  buildAllChunks,
  clearRagCache,
  hashContent,
  mergeBuiltinDocs,
  parseKnowledgeFrontmatter,
  reindexKnowledgeBase,
  retrieveKnowledge,
} from './rag';

export function KnowledgeTab() {
  const { state, update } = useStore();
  const { tr, lang } = useT();
  const toast = useToast();

  const docs = state.knowledgeDocs || [];
  const chunks = state.knowledgeChunks || [];
  const aiSettings = resolveAiSettings(state.settings.ai);

  // CRUD editor state
  const [showEditor, setShowEditor] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('');
  const [sourceFile, setSourceFile] = useState('');
  const [content, setContent] = useState('');

  // Indexing state
  const [indexing, setIndexing] = useState(false);
  const [idxProg, setIdxProg] = useState<{ done: number; total: number }>({ done: 0, total: 0 });

  // Live RAG Search tester
  const [searchQ, setSearchQ] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchHits, setSearchHits] = useState<RetrievedKnowledgeChunk[] | null>(null);
  const [searchMode, setSearchMode] = useState<'hybrid' | 'keyword'>('keyword');

  const activeNonGuidelineDocs = useMemo(() => docs.filter((d) => d.enabled && !d.isGuideline), [docs]);

  const resetForm = () => {
    setShowEditor(false);
    setEditId(null);
    setTitle('');
    setCategory('');
    setSourceFile('');
    setContent('');
  };

  const startNew = () => {
    setEditId(null);
    setTitle('');
    setCategory('CUSTOM KNOWLEDGE');
    setSourceFile('');
    setContent('# Judul Dokumen\n\n## Bagian Utama\nTulis panduan atau framework di sini…');
    setShowEditor(true);
  };

  const startEdit = (d: KnowledgeDoc) => {
    setEditId(d.id);
    setTitle(d.title);
    setCategory(d.category);
    setSourceFile(d.sourceFile);
    setContent(d.content);
    setShowEditor(true);
  };

  const saveDoc = () => {
    if (!title.trim() || !content.trim()) {
      toast(tr('Title and Markdown content are required', 'Judul dan isi Markdown wajib diisi'), 'terra');
      return;
    }
    const now = new Date().toISOString();
    const hash = hashContent(content.trim());
    const fname = sourceFile.trim() || `${title.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_')}.md`;

    if (!editId) {
      const dup = docs.find((d) => d.contentHash === hash || d.sourceFile.toLowerCase() === fname.toLowerCase());
      if (dup) {
        toast(tr(`Duplicate skipped: "${dup.title}" already exists`, `Duplikat dilewati: "${dup.title}" sudah ada`), 'terra');
        return;
      }
    }

    update((d) => {
      if (!d.knowledgeDocs) d.knowledgeDocs = [];
      if (editId) {
        const target = d.knowledgeDocs.find((x) => x.id === editId);
        if (target) {
          target.title = title.trim();
          target.category = category.trim() || 'GENERAL';
          target.sourceFile = fname;
          target.content = content.trim();
          target.contentHash = hash;
          target.updatedAt = now;
        }
      } else {
        d.knowledgeDocs.push({
          id: uid(),
          sourceFile: fname,
          title: title.trim(),
          category: category.trim() || 'GENERAL',
          language: lang,
          version: '1.0',
          isGuideline: false,
          contentHash: hash,
          content: content.trim(),
          enabled: true,
          createdAt: now,
          updatedAt: now,
        });
      }
      // Rebuild chunks for keyword readiness (user can click Re-Index to embed new/edited chunks)
      const prevEmbedByKey = new Map<string, { emb: number[]; model?: string }>();
      (d.knowledgeChunks || []).forEach((c) => {
        if (c.embedding?.length) prevEmbedByKey.set(`${c.docId}|${c.headingPath}|${c.content.slice(0, 80)}`, { emb: c.embedding, model: c.embeddingModel });
      });
      const rebuilt = buildAllChunks(d.knowledgeDocs);
      rebuilt.forEach((c) => {
        const hit = prevEmbedByKey.get(`${c.docId}|${c.headingPath}|${c.content.slice(0, 80)}`);
        if (hit) {
          c.embedding = hit.emb;
          c.embeddingModel = hit.model;
        }
      });
      d.knowledgeChunks = rebuilt;
    });

    clearRagCache();
    toast(editId ? tr('Knowledge document updated', 'Dokumen diperbarui') : tr('Knowledge document added', 'Dokumen ditambahkan'));
    resetForm();
  };

  const toggleEnabled = (doc: KnowledgeDoc) => {
    update((d) => {
      const target = (d.knowledgeDocs || []).find((x) => x.id === doc.id);
      if (target) target.enabled = !target.enabled;
    });
    clearRagCache();
  };

  const deleteDoc = (doc: KnowledgeDoc) => {
    if (!confirm(tr(`Delete "${doc.title}" from Knowledge Library?`, `Hapus "${doc.title}" dari Knowledge Library?`))) return;
    update((d) => {
      d.knowledgeDocs = (d.knowledgeDocs || []).filter((x) => x.id !== doc.id);
      d.knowledgeChunks = (d.knowledgeChunks || []).filter((c) => c.docId !== doc.id);
    });
    clearRagCache();
    if (editId === doc.id) resetForm();
    toast(tr('Document removed', 'Dokumen dihapus'));
  };

  const importMarkdownFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;

    let added = 0;
    let skipped = 0;
    const now = new Date().toISOString();
    const toAdd: KnowledgeDoc[] = [];
    const seenFiles = new Set(docs.map((d) => d.sourceFile.toLowerCase()));
    const seenHashes = new Set(docs.map((d) => d.contentHash));

    for (const f of files) {
      const raw = (await f.text()).trim();
      if (!raw) continue;
      const hash = hashContent(raw);
      if (seenFiles.has(f.name.toLowerCase()) || seenHashes.has(hash)) {
        skipped++;
        continue;
      }
      const parsed = parseKnowledgeFrontmatter(raw);
      const h1 =
        parsed.meta.title ||
        parsed.body.split(/\r?\n/).find((l) => l.startsWith('# '))?.slice(2).trim() ||
        f.name.replace(/\.md$/i, '');
      toAdd.push({
        id: uid(),
        sourceFile: f.name,
        title: h1,
        category: parsed.meta.category || 'IMPORTED MARKDOWN',
        language: parsed.meta.language || lang,
        version: parsed.meta.version || '1.0',
        isGuideline: parsed.meta.isGuideline ?? f.name.toLowerCase().startsWith('00_readme'),
        contentHash: hash,
        content: raw,
        enabled: true,
        createdAt: now,
        updatedAt: now,
        subcategory: parsed.meta.subcategory,
        docType: parsed.meta.docType,
        industries: parsed.meta.industries,
        businessModels: parsed.meta.businessModels,
        campaignTypes: parsed.meta.campaignTypes,
        workflowPhases: parsed.meta.workflowPhases,
        funnelStages: parsed.meta.funnelStages,
        tags: parsed.meta.tags,
        frameworks: parsed.meta.frameworks,
        priority: parsed.meta.priority,
      });
      seenFiles.add(f.name.toLowerCase());
      seenHashes.add(hash);
      added++;
    }

    if (toAdd.length) {
      update((d) => {
        d.knowledgeDocs = [...(d.knowledgeDocs || []), ...toAdd];
        const newChunks = toAdd.flatMap((doc) => buildAllChunks([doc]));
        d.knowledgeChunks = [...(d.knowledgeChunks || []), ...newChunks];
      });
      clearRagCache();
    }
    toast(
      tr(
        `Imported ${added} document(s), ${skipped} duplicate(s) skipped`,
        `Mengimpor ${added} dokumen, ${skipped} duplikat dilewati`,
      ),
    );
  };

  const restoreBuiltin = () => {
    const merged = mergeBuiltinDocs(docs);
    if (merged.added === 0 && merged.updated === 0) {
      toast(tr('All built-in documents are up to date (no duplicates).', 'Semua dokumen bawaan sudah mutakhir (tanpa duplikasi).'));
      return;
    }
    update((d) => {
      d.knowledgeDocs = merged.docs;
      d.knowledgeChunks = buildAllChunks(merged.docs);
    });
    clearRagCache();
    toast(
      tr(
        `Synced built-in pack: ${merged.added} added, ${merged.updated} updated`,
        `Sinkronisasi bawaan: ${merged.added} ditambah, ${merged.updated} diperbarui`,
      ),
    );
  };

  const runReindex = async () => {
    if (indexing) return;
    setIndexing(true);
    setIdxProg({ done: 0, total: buildAllChunks(docs).length });
    const res = await reindexKnowledgeBase(docs, aiSettings, (done, total) => setIdxProg({ done, total }));
    setIndexing(false);
    if (!res.ok) {
      toast(aiErrorMessage(res.errorCode as never, lang), 'terra');
      return;
    }
    update((d) => {
      d.knowledgeChunks = res.chunks;
    });
    toast(
      tr(
        `Indexed ${res.embeddedCount} chunks for BM25/keyword search`,
        `Berhasil mengindeks ${res.embeddedCount} chunk untuk pencarian BM25/keyword`,
      ),
    );
  };

  const runSearchTest = async () => {
    if (!searchQ.trim() || searching) return;
    setSearching(true);
    const res = await retrieveKnowledge(searchQ, docs, chunks, aiSettings, 4);
    setSearching(false);
    setSearchHits(res.items);
    setSearchMode('keyword');
  };

  return (
    <div className="stack">
      {/* Status & Actions Card */}
      <Card
        title={tr('Knowledge Library Index (BM25 / Keyword RAG)', 'Indeks Knowledge Library (BM25 / Keyword RAG)')}
        desc={tr(
          `${docs.length} documents (${activeNonGuidelineDocs.length} searchable) · ${chunks.length} indexed chunks · Zero local LLM required`,
          `${docs.length} dokumen (${activeNonGuidelineDocs.length} aktif diindeks) · ${chunks.length} chunk terindeks · Tanpa local LLM`,
        )}
        actions={
          <div className="row gap wrap">
            <button type="button" className="btn accent sm" disabled={indexing} onClick={() => void runReindex()}>
              <IconSpark />{' '}
              {indexing
                ? `${tr('Indexing', 'Mengindeks')} ${idxProg.done}/${idxProg.total}…`
                : tr('Re-Index Chunks', 'Indeks Ulang Chunk')}
            </button>
            <label className="btn ghost sm" style={{ cursor: 'pointer' }}>
              <IconUpload /> {tr('Import .md', 'Impor .md')}
              <input type="file" accept=".md,.markdown,.txt" multiple hidden onChange={importMarkdownFiles} />
            </label>
            <button type="button" className="btn ghost sm" onClick={restoreBuiltin}>
              {tr('Sync v1.0 Pack', 'Sinkron v1.0')}
            </button>
            <button type="button" className="btn ghost sm" onClick={startNew}>
              <IconPlus /> {tr('Add Document', 'Tambah Dokumen')}
            </button>
          </div>
        }
      >
        {indexing && idxProg.total > 0 && (
          <div className="progress" style={{ height: 6, marginBottom: 12 }}>
            <div className="bar" style={{ width: `${Math.round((idxProg.done / idxProg.total) * 100)}%` }} />
          </div>
        )}

        {/* Quick Hybrid Search Tester */}
        <div className="row gap">
          <div style={{ flex: 1 }}>
            <TextInput
              value={searchQ}
              onChange={setSearchQ}
              placeholder={tr(
                'Test Hybrid RAG retrieval (e.g. strategi branding, content pillar, visual marketing, campaign planning)…',
                'Uji pencarian Hybrid RAG (cth. strategi branding, content strategy, visual marketing, campaign planning)…',
              )}
            />
          </div>
          <button type="button" className="btn sm" disabled={searching || !searchQ.trim()} onClick={() => void runSearchTest()}>
            <IconSearch /> {searching ? tr('Searching…', 'Mencari…') : tr('Test Search', 'Uji Pencarian')}
          </button>
        </div>

        {searchHits !== null && (
          <div style={{ marginTop: 12 }} className="stack">
            <div className="row between">
              <small className="muted" style={{ fontWeight: 600 }}>
                {tr('Top Retrieved Chunks', 'Chunk Paling Relevan')} ({searchHits.length}) · BM25 / Keyword RAG
              </small>
              <button type="button" className="btn ghost sm" onClick={() => setSearchHits(null)}>
                ✕
              </button>
            </div>
            {searchHits.length ? (
              searchHits.map((h) => (
                <div key={h.chunk.id} className="subcard" style={{ padding: '10px 12px' }}>
                  <div className="row between wrap gap">
                    <div className="row gap wrap" style={{ gap: 6 }}>
                      <Badge tone="sage">{Math.round(h.score * 100)}%</Badge>
                      <Badge tone="grey">{h.chunk.category}</Badge>
                      <b style={{ fontSize: 12.5 }}>{h.chunk.headingPath}</b>
                    </div>
                    <small className="muted">{h.chunk.sourceFile}</small>
                  </div>
                  <p className="muted" style={{ fontSize: 12, margin: '6px 0 0', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>
                    {h.chunk.content.slice(0, 260)}
                    {h.chunk.content.length > 260 ? '…' : ''}
                  </p>
                </div>
              ))
            ) : (
              <small className="muted">{tr('No matching chunks found.', 'Tidak ditemukan chunk yang cocok.')}</small>
            )}
          </div>
        )}
      </Card>

      {/* Add / Edit Document Form */}
      {showEditor && (
        <Card title={editId ? tr('Edit Knowledge Document', 'Edit Dokumen Knowledge') : tr('Add Knowledge Document', 'Tambah Dokumen Knowledge')}>
          <div className="grid2">
            <Field label={tr('Document Title', 'Judul Dokumen')} required>
              <TextInput value={title} onChange={setTitle} placeholder={tr('e.g. Brand Strategy Playbook', 'cth. Panduan Strategi Brand')} />
            </Field>
            <Field label={tr('Category', 'Kategori')}>
              <TextInput value={category} onChange={setCategory} placeholder="BRAND STRATEGY" />
            </Field>
            <Field label={tr('Source Filename', 'Nama File Sumber')}>
              <TextInput value={sourceFile} onChange={setSourceFile} placeholder="custom_playbook.md" />
            </Field>
          </div>
          <div style={{ marginTop: 12 }}>
            <Field
              label={tr('Markdown Content (use ## and ### headings for best chunking)', 'Isi Markdown (gunakan heading ## dan ### untuk chunking optimal)')}
              required
            >
              <TextArea rows={10} value={content} onChange={setContent} />
            </Field>
          </div>
          <div className="row gap" style={{ marginTop: 12 }}>
            <button type="button" className="btn accent" onClick={saveDoc}>
              {editId ? tr('Save Changes', 'Simpan Perubahan') : tr('Save Document', 'Simpan Dokumen')}
            </button>
            <button type="button" className="btn ghost" onClick={resetForm}>
              {tr('Cancel', 'Batal')}
            </button>
          </div>
        </Card>
      )}

      {/* Document List */}
      {docs.length ? (
        <div className="lib-grid">
          {docs.map((d) => {
            const docChunks = chunks.filter((c) => c.docId === d.id);
            return (
              <div className="card lib-card" key={d.id} style={{ opacity: d.enabled ? 1 : 0.55 }}>
                <div className="row between" style={{ alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ flex: '1 1 160px', minWidth: 0 }}>
                    <b style={{ display: 'block', fontSize: 13.5, lineHeight: 1.3, overflowWrap: 'anywhere' }}>{d.title}</b>
                    <small className="muted" style={{ display: 'block', marginTop: 3, overflowWrap: 'anywhere' }}>
                      {d.sourceFile} · v{d.version}
                    </small>
                  </div>
                  <div style={{ flexShrink: 0 }}>
                    {d.isGuideline ? (
                      <Badge tone="teal">{tr('Guidelines', 'Panduan Agent')}</Badge>
                    ) : (
                      <Badge tone={docChunks.length > 0 ? 'sage' : 'grey'}>
                        {docChunks.length} chunks
                      </Badge>
                    )}
                  </div>
                </div>
                <div style={{ marginTop: 8 }}>
                  <span className="badge grey" style={{ fontSize: 10, maxWidth: '100%', whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
                    {d.category}
                  </span>
                </div>
                <div className="row gap wrap" style={{ marginTop: 12 }}>
                  <button type="button" className="btn ghost sm" onClick={() => startEdit(d)}>
                    {tr('Edit', 'Edit')}
                  </button>
                  <button type="button" className="btn ghost sm" onClick={() => toggleEnabled(d)}>
                    {d.enabled ? tr('Disable', 'Nonaktifkan') : tr('Enable', 'Aktifkan')}
                  </button>
                  <button type="button" className="btn ghost sm" style={{ color: '#b93818' }} onClick={() => deleteDoc(d)}>
                    {tr('Delete', 'Hapus')}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <Empty
          title={tr('Knowledge Library is empty', 'Knowledge Library masih kosong')}
          desc={tr('Sync the built-in v1.0 documents or import Markdown files.', 'Sinkronkan dokumen bawaan v1.0 atau impor file Markdown.')}
          action={
            <button type="button" className="btn accent" onClick={restoreBuiltin}>
              {tr('Sync v1.0 Pack', 'Sinkron v1.0')}
            </button>
          }
        />
      )}
    </div>
  );
}
