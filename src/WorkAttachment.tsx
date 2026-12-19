import { ClipboardEvent, DragEvent, useEffect, useRef, useState } from 'react';
import { WorkAttachment } from './types';
import { readFileAsDataURL, uid, useStore, useT } from './store';
import { useToast } from './ui';

const ALLOWED_TYPES = ['image/png', 'image/jpeg'];
const MAX_BYTES = 5 * 1024 * 1024; // 5 MB

export function isValidHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function ImageLightbox({ src, name, onClose }: { src: string; name?: string; onClose: () => void }) {
  const { tr } = useT();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="lightbox" onClick={onClose} role="dialog" aria-modal="true">
      <div className="lightbox-body" onClick={(e) => e.stopPropagation()}>
        <div className="row between" style={{ marginBottom: 10 }}>
          <b style={{ color: '#fff', fontSize: 13.5 }}>{name || tr('Image Preview', 'Preview Gambar')}</b>
          <button type="button" className="btn ghost sm" onClick={onClose}>
            {tr('Close (Esc)', 'Tutup (Esc)')}
          </button>
        </div>
        <img src={src} alt={name || 'Preview'} />
      </div>
    </div>
  );
}

export function WorkAttachmentEditor({
  title,
  description,
  value,
  onChange,
  ro,
  globalPaste,
}: {
  title: string;
  description: string;
  value?: WorkAttachment;
  onChange: (next: WorkAttachment | undefined) => void;
  ro?: boolean;
  /** When true (e.g. single active Activity Detail), Cmd+V / Ctrl+V works even without focusing the dropzone */
  globalPaste?: boolean;
}) {
  const { state, update } = useStore();
  const { tr } = useT();
  const toast = useToast();
  const [mode, setMode] = useState<'image' | 'link'>(value?.type || 'image');
  const [urlInput, setUrlInput] = useState(value?.type === 'link' ? value.url || '' : '');
  const [urlError, setUrlError] = useState('');
  const [dragging, setDragging] = useState(false);
  const [zoomSrc, setZoomSrc] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (value?.type) setMode(value.type);
    if (value?.type === 'link') setUrlInput(value.url || '');
    else if (!value) setUrlInput('');
    setUrlError('');
  }, [value?.type, value?.url, value?.imageId]);

  const imgData = value?.type === 'image' && value.imageId ? state.receipts[value.imageId]?.data : undefined;

  const handleImageFile = async (file: File) => {
    if (!ALLOWED_TYPES.includes(file.type)) {
      toast(tr('Only PNG and JPEG images are supported', 'Hanya format gambar PNG dan JPEG yang didukung'), 'terra');
      return;
    }
    if (file.size > MAX_BYTES) {
      toast(tr('Image must be 5 MB or smaller', 'Ukuran gambar maksimal 5 MB'), 'terra');
      return;
    }
    const data = await readFileAsDataURL(file);
    const id = uid();
    const name = file.name || `screenshot-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.png`;
    update((d) => {
      d.receipts[id] = { name, type: file.type, data };
    });
    setMode('image');
    setUrlInput('');
    setUrlError('');
    onChange({ type: 'image', imageId: id, imageName: name });
    toast(tr('Image attached', 'Gambar terlampir'));
  };

  const extractClipboardImage = (items?: DataTransferItemList | null): File | null => {
    if (!items) return null;
    for (const item of Array.from(items)) {
      if (item.kind === 'file' && ALLOWED_TYPES.includes(item.type)) {
        return item.getAsFile();
      }
    }
    return null;
  };

  useEffect(() => {
    if (!globalPaste || ro || mode !== 'image') return;
    const onWinPaste = (e: globalThis.ClipboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      const f = extractClipboardImage(e.clipboardData?.items);
      if (f) {
        e.preventDefault();
        handleImageFile(f);
      }
    };
    window.addEventListener('paste', onWinPaste);
    return () => window.removeEventListener('paste', onWinPaste);
  });

  const onDropzonePaste = (e: ClipboardEvent<HTMLDivElement>) => {
    if (ro) return;
    const f = extractClipboardImage(e.clipboardData?.items);
    if (f) {
      e.preventDefault();
      e.stopPropagation();
      handleImageFile(f);
    }
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    if (ro) return;
    const f = e.dataTransfer.files?.[0];
    if (f) handleImageFile(f);
  };

  const saveLink = () => {
    const trimmed = urlInput.trim();
    if (!trimmed) {
      setUrlError(tr('Enter a URL first', 'Masukkan URL terlebih dahulu'));
      return;
    }
    if (!isValidHttpUrl(trimmed)) {
      setUrlError(tr('Enter a valid URL starting with http:// or https://', 'Masukkan URL valid yang diawali http:// atau https://'));
      return;
    }
    setUrlError('');
    onChange({ type: 'link', url: trimmed });
    toast(tr('Link saved', 'Link tersimpan'));
  };

  const switchMode = (next: 'image' | 'link') => {
    if (ro || next === mode) return;
    setMode(next);
    setUrlError('');
  };

  return (
    <div className="attach-box">
      <div className="row between wrap gap" style={{ marginBottom: 8 }}>
        <div>
          <span className="field-label">{title}</span>
          <span className="hint" style={{ display: 'block' }}>
            {description}
          </span>
        </div>
        {!ro && (
          <div className="row gap">
            <div className="tabs" style={{ margin: 0 }}>
              <a
                href="#/"
                className={mode === 'image' ? 'active' : ''}
                onClick={(e) => {
                  e.preventDefault();
                  switchMode('image');
                }}
              >
                {tr('Image / Screenshot', 'Gambar / Screenshot')}
              </a>
              <a
                href="#/"
                className={mode === 'link' ? 'active' : ''}
                onClick={(e) => {
                  e.preventDefault();
                  switchMode('link');
                }}
              >
                Link
              </a>
            </div>
            {value && (
              <button type="button" className="btn ghost sm danger-text" onClick={() => onChange(undefined)}>
                {tr('Remove', 'Hapus')}
              </button>
            )}
          </div>
        )}
      </div>

      {ro ? (
        !value ? (
          <p className="muted" style={{ fontSize: 12.5 }}>
            {tr('No attachment.', 'Tidak ada lampiran.')}
          </p>
        ) : value.type === 'image' && imgData ? (
          <div className="attach-preview">
            <img src={imgData} alt={value.imageName || title} onClick={() => setZoomSrc(imgData)} />
            <div className="row between wrap gap" style={{ marginTop: 8 }}>
              <small className="muted">{value.imageName}</small>
              <button type="button" className="btn ghost sm" onClick={() => setZoomSrc(imgData)}>
                {tr('View larger', 'Perbesar')}
              </button>
            </div>
          </div>
        ) : value.type === 'link' && value.url ? (
          <a href={value.url} target="_blank" rel="noopener noreferrer" className="attach-link">
            {value.url} ↗
          </a>
        ) : null
      ) : mode === 'image' ? (
        <div>
          {value?.type === 'image' && imgData ? (
            <div className="attach-preview" tabIndex={0} onPaste={onDropzonePaste}>
              <img src={imgData} alt={value.imageName || title} onClick={() => setZoomSrc(imgData)} />
              <div className="row between wrap gap" style={{ marginTop: 8 }}>
                <small className="muted">{value.imageName}</small>
                <div className="row gap">
                  <button type="button" className="btn ghost sm" onClick={() => setZoomSrc(imgData)}>
                    {tr('Preview', 'Preview')}
                  </button>
                  <button type="button" className="btn ghost sm" onClick={() => fileRef.current?.click()}>
                    {tr('Replace', 'Ganti')}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div
              className={`dropzone ${dragging ? 'over' : ''}`}
              tabIndex={0}
              onPaste={onDropzonePaste}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              onClick={(e) => {
                // Focus for Cmd+V paste; clicking the button opens the file picker
                (e.currentTarget as HTMLDivElement).focus();
              }}
            >
              <div style={{ fontWeight: 500, color: 'var(--black)' }}>
                {tr('Drop image here, paste with ⌘V / Ctrl+V, or upload', 'Tarik gambar ke sini, tempel dengan ⌘V / Ctrl+V, atau unggah')}
              </div>
              <small className="muted">PNG, JPEG · max 5 MB</small>
              <button
                type="button"
                className="btn ghost sm"
                style={{ marginTop: 6 }}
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
          {value?.type === 'link' && (
            <small className="hint" style={{ display: 'block', marginTop: 6 }}>
              {tr('Attaching an image will replace the current link.', 'Melampirkan gambar akan menggantikan link saat ini.')}
            </small>
          )}
        </div>
      ) : (
        <div className="stack" style={{ gap: 8 }}>
          <div className="row gap">
            <input
              className="input"
              type="url"
              value={urlInput}
              placeholder="https://instagram.com/..., https://drive.google.com/..., https://canva.com/..."
              onChange={(e) => {
                setUrlInput(e.target.value);
                if (urlError) setUrlError('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  saveLink();
                }
              }}
            />
            <button type="button" className="btn sm" onClick={saveLink}>
              {tr('Save Link', 'Simpan Link')}
            </button>
          </div>
          {urlError && <small className="danger-text">{urlError}</small>}
          {value?.type === 'link' && value.url && (
            <a href={value.url} target="_blank" rel="noopener noreferrer" className="attach-link">
              {value.url} ↗
            </a>
          )}
          {value?.type === 'image' && (
            <small className="hint">
              {tr('Saving a link will replace the current image.', 'Menyimpan link akan menggantikan gambar saat ini.')}
            </small>
          )}
        </div>
      )}

      {zoomSrc && <ImageLightbox src={zoomSrc} name={value?.imageName} onClose={() => setZoomSrc(null)} />}
    </div>
  );
}
