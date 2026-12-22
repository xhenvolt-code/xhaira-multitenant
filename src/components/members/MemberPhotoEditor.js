'use client';

import { useEffect, useRef, useState } from 'react';
import { Camera, ImagePlus, RotateCcw, RotateCw, Trash2, X, ZoomIn, MoveHorizontal, MoveVertical, Sun, Contrast } from 'lucide-react';
import { fetchWithAuth } from '@/lib/fetch-client';
import ZoomablePhoto from '@/components/ui/ZoomablePhoto';

const OUTPUT_SIZE = 512;

function Avatar({ src, name, size = 'h-12 w-12' }) {
  return (
    <div className={`flex ${size} shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-muted-foreground`}>
      <ZoomablePhoto src={src} name={name || 'Member'} fallback={<span className="text-sm font-semibold">{(name || '?').trim().slice(0, 1).toUpperCase()}</span>} />
    </div>
  );
}

export function MemberAvatar(props) {
  return <Avatar {...props} />;
}

export default function MemberPhotoEditor({ memberId, name, photoUrl, onPhotoChange, onEditedPhoto, compact = false, showAvatar = true, canCapture = true, canUpload = true, canDelete = true }) {
  const cameraInput = useRef(null);
  const fileInput = useRef(null);
  const canvasRef = useRef(null);
  const [file, setFile] = useState(null);
  // camera or file: the server checks members.photo.capture or members.photo.upload.
  const [source, setSource] = useState('file');
  const [previewUrl, setPreviewUrl] = useState('');
  const [zoom, setZoom] = useState(1);
  const [horizontal, setHorizontal] = useState(0);
  const [vertical, setVertical] = useState(0);
  const [rotation, setRotation] = useState(0);
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!file) { setPreviewUrl(''); return; }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (!previewUrl || !canvasRef.current) return;
    let active = true;
    const image = new Image();
    image.onload = () => {
      if (!active) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const context = canvas.getContext('2d');
      if (!context) return;
      const cropSide = Math.min(image.naturalWidth, image.naturalHeight) / zoom;
      const horizontalRoom = image.naturalWidth - cropSide;
      const verticalRoom = image.naturalHeight - cropSide;
      const sourceX = Math.max(0, Math.min(horizontalRoom, horizontalRoom * (horizontal + 100) / 200));
      const sourceY = Math.max(0, Math.min(verticalRoom, verticalRoom * (vertical + 100) / 200));
      canvas.width = OUTPUT_SIZE;
      canvas.height = OUTPUT_SIZE;
      context.clearRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
      context.save();
      context.translate(OUTPUT_SIZE / 2, OUTPUT_SIZE / 2);
      context.rotate(rotation * Math.PI / 180);
      context.drawImage(image, sourceX, sourceY, cropSide, cropSide, -OUTPUT_SIZE / 2, -OUTPUT_SIZE / 2, OUTPUT_SIZE, OUTPUT_SIZE);
      context.restore();
      if (brightness !== 100 || contrast !== 100) {
        const pixels = context.getImageData(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
        const values = pixels.data;
        const contrastOffset = contrast - 100;
        const contrastFactor = (259 * (contrastOffset + 255)) / (255 * (259 - contrastOffset));
        const brightnessFactor = brightness / 100;
        for (let index = 0; index < values.length; index += 4) {
          for (let channel = 0; channel < 3; channel += 1) {
            values[index + channel] = Math.max(0, Math.min(255, (contrastFactor * (values[index + channel] - 128) + 128) * brightnessFactor));
          }
        }
        context.putImageData(pixels, 0, 0);
      }
    };
    image.onerror = () => { if (active) setMessage('Could not open this image. Choose another photo.'); };
    image.src = previewUrl;
    return () => { active = false; };
  }, [previewUrl, zoom, horizontal, vertical, rotation, brightness, contrast]);

  function choosePhoto(event) {
    const nextFile = event.target.files?.[0];
    if (nextFile) {
      setFile(nextFile);
      setZoom(1);
      setHorizontal(0);
      setVertical(0);
      setRotation(0);
      setBrightness(100);
      setContrast(100);
      setMessage('');
    }
    event.target.value = '';
  }

  function closeEditor() {
    setFile(null);
    setMessage('');
  }

  async function savePhoto() {
    if (!file || !canvasRef.current) return;
    setBusy(true);
    setMessage('Preparing edited photo…');
    try {
      const blob = await new Promise((resolve) => canvasRef.current.toBlob(resolve, 'image/jpeg', 0.92));
      if (!blob) throw new Error('Could not prepare the edited image');
      if (!memberId && onEditedPhoto) {
        onEditedPhoto(blob, source);
        setFile(null);
        setMessage('Edited photo ready. It will upload when the member is registered.');
        return;
      }
      const form = new FormData();
      form.set('file', blob, 'member-photo.jpg');
      const response = await fetchWithAuth(`/api/members/${memberId}/photo?source=${source}`, { method: 'POST', body: form });
      const result = await response.json();
      if (!response._ok || !result.success) throw new Error(result.error || 'Photo upload failed');
      onPhotoChange?.(`${result.photo_url}?v=${Date.now()}`);
      setFile(null);
      setMessage('Photo saved.');
    } catch (error) {
      setMessage(error.message || 'Photo upload failed');
    } finally {
      setBusy(false);
    }
  }

  async function deletePhoto() {
    if (!photoUrl) return;
    if (typeof window !== 'undefined' && !window.confirm(`Delete ${name || 'this member'}'s photo?`)) return;
    if (!memberId && onEditedPhoto) {
      onEditedPhoto(null);
      setMessage('Selected photo removed.');
      return;
    }
    setBusy(true);
    setMessage('Deleting photo…');
    try {
      const response = await fetchWithAuth(`/api/members/${memberId}/photo`, { method: 'DELETE' });
      const result = await response.json();
      if (!response._ok || !result.success) throw new Error(result.error || 'Photo could not be deleted');
      onPhotoChange?.(null);
      setMessage('Photo deleted.');
    } catch (error) {
      setMessage(error.message || 'Photo could not be deleted');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex w-full min-w-0 flex-col items-start gap-3 sm:flex-row sm:items-center">
      {showAvatar && <Avatar src={photoUrl} name={name} size={compact ? 'h-12 w-12' : 'h-20 w-20'} />}
      <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
        {canCapture && <button type="button" onClick={() => { setSource('camera'); cameraInput.current?.click(); }} disabled={busy} className="inline-flex min-h-11 touch-manipulation items-center justify-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50"><Camera size={15} />Take photo</button>}
        {canUpload && <button type="button" onClick={() => { setSource('file'); fileInput.current?.click(); }} disabled={busy} className="inline-flex min-h-11 touch-manipulation items-center justify-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50"><ImagePlus size={15} />Choose photo</button>}
        {photoUrl && canDelete && <button type="button" onClick={deletePhoto} disabled={busy} aria-label="Delete member photo" className="col-span-2 inline-flex min-h-11 touch-manipulation items-center justify-center gap-1.5 rounded-lg border border-red-200 px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 sm:col-span-1"><Trash2 size={15} />Delete</button>}
        <input ref={cameraInput} type="file" accept="image/*" capture="environment" onChange={choosePhoto} className="sr-only" />
        <input ref={fileInput} type="file" accept="image/*" onChange={choosePhoto} className="sr-only" />
      </div>

      {file && <div role="dialog" aria-modal="true" aria-labelledby="member-photo-editor-title" className="fixed inset-0 z-[100] flex items-center justify-center overscroll-contain bg-black/70 p-2 sm:p-6">
        <div className="max-h-[96dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-2xl bg-background p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:p-6">
          <div className="flex items-start justify-between gap-3"><div><h2 id="member-photo-editor-title" className="text-lg font-semibold text-foreground">Edit member photo</h2><p className="mt-1 text-sm text-muted-foreground">Adjust the square crop. The edited image is created on this device before upload.</p></div><button type="button" onClick={closeEditor} disabled={busy} aria-label="Close photo editor" className="rounded-lg p-2 text-muted-foreground hover:bg-muted disabled:opacity-50"><X size={18}/></button></div>
          <canvas ref={canvasRef} aria-label="Edited photo preview" className="mx-auto mt-4 block aspect-square w-full max-w-[320px] rounded-xl bg-muted object-cover" />
          <div className="mt-5 space-y-4">
            <div className="flex justify-center gap-2"><button type="button" onClick={() => setRotation((value) => (value + 270) % 360)} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-foreground"><RotateCcw size={15}/>Rotate left</button><button type="button" onClick={() => setRotation((value) => (value + 90) % 360)} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-foreground"><RotateCw size={15}/>Rotate right</button></div>
            <label className="grid gap-2 text-sm text-foreground"><span className="flex items-center gap-2"><ZoomIn size={15}/>Zoom</span><input type="range" min="1" max="3" step="0.01" value={zoom} onChange={(event) => setZoom(Number(event.target.value))}/></label>
            <label className="grid gap-2 text-sm text-foreground"><span className="flex items-center gap-2"><MoveHorizontal size={15}/>Horizontal crop</span><input type="range" min="-100" max="100" value={horizontal} onChange={(event) => setHorizontal(Number(event.target.value))}/></label>
            <label className="grid gap-2 text-sm text-foreground"><span className="flex items-center gap-2"><MoveVertical size={15}/>Vertical crop</span><input type="range" min="-100" max="100" value={vertical} onChange={(event) => setVertical(Number(event.target.value))}/></label>
            <label className="grid gap-2 text-sm text-foreground"><span className="flex items-center gap-2"><Sun size={15}/>Brightness</span><input type="range" min="50" max="150" value={brightness} onChange={(event) => setBrightness(Number(event.target.value))}/></label>
            <label className="grid gap-2 text-sm text-foreground"><span className="flex items-center gap-2"><Contrast size={15}/>Contrast</span><input type="range" min="50" max="150" value={contrast} onChange={(event) => setContrast(Number(event.target.value))}/></label>
          </div>
          {message && <p role="status" className="mt-3 text-sm text-muted-foreground">{message}</p>}
          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" onClick={closeEditor} disabled={busy} className="min-h-11 touch-manipulation rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground">Cancel</button><button type="button" onClick={savePhoto} disabled={busy} className="min-h-11 touch-manipulation rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{busy ? 'Saving…' : 'Save photo'}</button></div>
        </div>
      </div>}
      {!file && message && <span role="status" className="text-xs text-muted-foreground">{message}</span>}
    </div>
  );
}
