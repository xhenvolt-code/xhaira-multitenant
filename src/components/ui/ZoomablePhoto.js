'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, ZoomIn, ZoomOut } from 'lucide-react';

/** Full-screen photo. Closes with Escape, the X or a click outside the photo. */
function PhotoViewer({ src, name, onClose }) {
  const [zoomed, setZoomed] = useState(false);
  const closeRef = useRef(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; });

  useEffect(() => {
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    const onKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation(); // only the photo closes, not a dialog behind it
      onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    };
  }, []);

  const buttonClass = 'flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-white';
  // React events bubble through portals: stop them here so a link or row
  // around the thumbnail does not react to clicks inside the viewer.
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={name ? `Photo of ${name}` : 'Photo'}
      className="fixed inset-0 z-[10000] flex flex-col bg-black/90"
      onClick={(event) => { event.stopPropagation(); onClose(); }}
      onKeyDown={(event) => event.stopPropagation()}>
      <div className="flex shrink-0 items-center justify-between gap-3 p-3 text-white" onClick={(event) => event.stopPropagation()}>
        <span className="min-w-0 truncate pl-1 text-base font-semibold">{name || 'Photo'}</span>
        <span className="flex shrink-0 gap-2">
          <button type="button" className={buttonClass} onClick={() => setZoomed((value) => !value)} aria-label={zoomed ? 'Zoom out' : 'Zoom in'}>
            {zoomed ? <ZoomOut size={20} /> : <ZoomIn size={20} />}
          </button>
          <button ref={closeRef} type="button" className={buttonClass} onClick={onClose} aria-label="Close photo"><X size={22} /></button>
        </span>
      </div>
      <div className="flex min-h-0 flex-1 overflow-auto p-3">
        <img src={src} alt={name ? `Photo of ${name}` : 'Photo'}
          onClick={(event) => { event.stopPropagation(); setZoomed((value) => !value); }}
          className={`m-auto rounded-lg object-contain ${zoomed ? 'cursor-zoom-out' : 'cursor-zoom-in'}`}
          style={zoomed ? { width: 'min(184vw, 160vh)', maxWidth: 'none' } : { width: 'min(92vw, 80vh)', maxHeight: 'calc(100vh - 100px)' }} />
      </div>
    </div>,
    document.body
  );
}

/**
 * A photo that opens full screen when clicked. Works inside links, buttons and
 * clickable rows: clicking the photo opens it and does not trigger them.
 * `fallback` is shown when there is no photo or it cannot be loaded.
 */
export default function ZoomablePhoto({ src, name = '', className = 'h-full w-full object-cover', fallback = null }) {
  const [open, setOpen] = useState(false);
  const [failedSrc, setFailedSrc] = useState(null);
  if (!src || failedSrc === src) return fallback;

  const show = (event) => {
    event.preventDefault();
    event.stopPropagation();
    setOpen(true);
  };
  return (
    <>
      <img src={src} alt={name ? `Photo of ${name}` : 'Photo'} title="Click to enlarge"
        role="button" tabIndex={0} aria-haspopup="dialog"
        className={`${className} cursor-zoom-in`}
        onError={() => setFailedSrc(src)}
        onClick={show}
        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') show(event); }} />
      {open && <PhotoViewer src={src} name={name} onClose={() => setOpen(false)} />}
    </>
  );
}
