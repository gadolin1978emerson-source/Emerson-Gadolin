import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, FileText, Loader2, Maximize2, X, ZoomIn, ZoomOut } from 'lucide-react';

export interface PreviewAttachmentItem {
  key: string;
  id?: number;
  name: string;
  mime: string;
  sizeBytes?: number;
  dataUrl?: string;
}

type ZoomLevel = 'fit' | '125' | '150' | '200';

const ZOOM_OPTIONS: ZoomLevel[] = ['fit', '125', '150', '200'];

export function AttachmentPreviewModal({
  open,
  items,
  initialIndex = 0,
  loadingList = false,
  onLoadItem,
  onClose,
}: {
  open: boolean;
  items: PreviewAttachmentItem[];
  initialIndex?: number;
  loadingList?: boolean;
  onLoadItem?: (item: PreviewAttachmentItem) => Promise<{ dataUrl: string; mime?: string; name?: string }>;
  onClose: () => void;
}) {
  const [activeIndex, setActiveIndex] = useState(initialIndex);
  const [zoomLevel, setZoomLevel] = useState<ZoomLevel>('fit');
  const [loadedMap, setLoadedMap] = useState<Record<string, { dataUrl: string; mime?: string; name?: string }>>({});
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const onLoadItemRef = useRef(onLoadItem);
  onLoadItemRef.current = onLoadItem;

  useEffect(() => {
    if (open) {
      setActiveIndex(initialIndex);
      setZoomLevel('fit');
      setLoadError(null);
    } else {
      setLoadedMap({});
      setLoadingKey(null);
      setLoadError(null);
    }
  }, [open, initialIndex]);

  const safeIndex = items.length > 0 ? Math.min(Math.max(0, activeIndex), items.length - 1) : 0;
  const activeItem = items[safeIndex] || null;
  const cached = activeItem ? loadedMap[activeItem.key] : undefined;
  const activeDataUrl = activeItem?.dataUrl || cached?.dataUrl || '';
  const activeMime = cached?.mime || activeItem?.mime || '';
  const activeName = cached?.name || activeItem?.name || 'Pré-visualização';

  useEffect(() => {
    if (!open || !activeItem) return;
    const loader = onLoadItemRef.current;
    if (activeItem.dataUrl || loadedMap[activeItem.key] || !loader) return;

    let cancelled = false;
    setLoadingKey(activeItem.key);
    setLoadError(null);

    loader(activeItem)
      .then((res) => {
        if (cancelled) return;
        setLoadedMap((prev) => ({ ...prev, [activeItem.key]: res }));
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : 'Falha ao carregar anexo.');
      })
      .finally(() => {
        if (!cancelled) setLoadingKey((prev) => (prev === activeItem.key ? null : prev));
      });

    return () => {
      cancelled = true;
    };
  }, [open, activeItem, loadedMap]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowLeft' && items.length > 1) {
        setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
        setZoomLevel('fit');
      } else if (e.key === 'ArrowRight' && items.length > 1) {
        setActiveIndex((prev) => (prev + 1) % items.length);
        setZoomLevel('fit');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, items.length, onClose]);

  if (!open) return null;

  const isImage = activeMime.startsWith('image/');
  const isPdf = activeMime === 'application/pdf';
  const isBusy = loadingList || (activeItem ? loadingKey === activeItem.key : false);

  const handleDownload = () => {
    if (!activeDataUrl) return;
    const link = document.createElement('a');
    link.href = activeDataUrl;
    link.download = activeName;
    link.click();
  };

  const stepZoom = (delta: 1 | -1) => {
    const idx = ZOOM_OPTIONS.indexOf(zoomLevel);
    const nextIdx = Math.min(ZOOM_OPTIONS.length - 1, Math.max(0, idx + delta));
    setZoomLevel(ZOOM_OPTIONS[nextIdx]);
  };

  const zoomWidthClass =
    zoomLevel === '200'
      ? 'w-[200%] h-auto max-w-none'
      : zoomLevel === '150'
      ? 'w-[150%] h-auto max-w-none'
      : zoomLevel === '125'
      ? 'w-[125%] h-auto max-w-none'
      : 'w-full h-full object-contain';

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-[#142B35]/75 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={activeName}
        className="w-[80vw] h-[80vh] flex flex-col bg-white dark:bg-[#19262E] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between gap-3 px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#19262E] shrink-0">
          <div className="min-w-0 flex items-center gap-3">
            <h2 className="text-sm sm:text-base font-display font-semibold text-[#142B35] dark:text-white truncate">
              {activeName}
            </h2>
            {items.length > 1 && (
              <div className="inline-flex items-center gap-1 shrink-0 text-xs text-slate-500 dark:text-slate-400">
                <button
                  type="button"
                  onClick={() => {
                    setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
                    setZoomLevel('fit');
                  }}
                  aria-label="Anexo anterior"
                  className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="font-mono-tabular px-1">
                  {safeIndex + 1}/{items.length}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setActiveIndex((prev) => (prev + 1) % items.length);
                    setZoomLevel('fit');
                  }}
                  aria-label="Próximo anexo"
                  className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isImage && activeDataUrl && !isBusy && (
              <div className="hidden sm:inline-flex items-center gap-1 mr-1 px-1.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                <button
                  type="button"
                  onClick={() => stepZoom(-1)}
                  disabled={zoomLevel === 'fit'}
                  title="Diminuir zoom"
                  className="p-1 rounded hover:bg-white dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoomLevel('fit')}
                  title="Ajustar à tela (80%)"
                  className="px-1.5 text-[11px] font-medium cursor-pointer"
                >
                  {zoomLevel === 'fit' ? '80% Tela' : `${zoomLevel}%`}
                </button>
                <button
                  type="button"
                  onClick={() => stepZoom(1)}
                  disabled={zoomLevel === '200'}
                  title="Aumentar zoom"
                  className="p-1 rounded hover:bg-white dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                {zoomLevel !== 'fit' && (
                  <button
                    type="button"
                    onClick={() => setZoomLevel('fit')}
                    title="Ajustar imagem à área de exibição"
                    className="p-1 rounded hover:bg-white dark:hover:bg-slate-700 cursor-pointer"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {activeDataUrl && (
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-slate-100 dark:bg-slate-800 text-[#142B35] dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Baixar</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar pré-visualização"
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-auto flex items-center justify-center bg-slate-100/80 dark:bg-[#0F181E] p-3">
          {isBusy ? (
            <div className="flex flex-col items-center gap-2 text-slate-500 dark:text-slate-400">
              <Loader2 className="w-7 h-7 animate-spin" />
              <span className="text-xs font-medium">Carregando anexo...</span>
            </div>
          ) : loadError ? (
            <div className="text-center space-y-2 max-w-sm">
              <p className="text-sm font-medium text-rose-600 dark:text-rose-400">{loadError}</p>
            </div>
          ) : !activeItem ? (
            <p className="text-xs text-slate-500">Nenhum anexo selecionado.</p>
          ) : isImage && activeDataUrl ? (
            zoomLevel === 'fit' ? (
              <img
                src={activeDataUrl}
                alt={activeName}
                className="w-full h-full object-contain rounded-lg select-none"
              />
            ) : (
              <div className="w-full h-full overflow-auto flex items-start justify-center">
                <img
                  src={activeDataUrl}
                  alt={activeName}
                  className={`${zoomWidthClass} rounded-lg select-none`}
                />
              </div>
            )
          ) : isPdf && activeDataUrl ? (
            <iframe
              src={activeDataUrl}
              title={activeName}
              className="w-full h-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white"
            />
          ) : (
            <div className="flex flex-col items-center gap-3 text-center max-w-md p-6 rounded-xl bg-white dark:bg-[#19262E] border border-slate-200 dark:border-slate-800">
              <FileText className="w-10 h-10 text-slate-400" />
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Pré-visualização direta disponível para imagens e PDFs. Utilize o botão de download para abrir este arquivo.
              </p>
              {activeDataUrl && (
                <button
                  type="button"
                  onClick={handleDownload}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#142B35] text-white dark:bg-[#D6B45B] dark:text-[#142B35] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Baixar arquivo
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
