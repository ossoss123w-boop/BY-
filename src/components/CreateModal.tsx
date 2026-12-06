import { Film, FileUp, ImagePlus, Link2, MapPin, Radio, Sparkles, Upload, X } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  createPost,
  createStory,
  uploadFilesToServer,
} from '../lib/socialService';
import { SCHEMA_LIMITS, type MediaType, type Member } from '../types/social';

export type CreateMode = 'post' | 'reel' | 'story';

interface CreateModalProps {
  initialMode?: CreateMode;
  currentMember: Member;
  onClose: () => void;
  onCreated: (mode: CreateMode) => void;
  onStartLive?: () => void;
}

interface LocalPreview {
  file: File;
  objectUrl: string;
  kind: 'image' | 'video' | 'audio' | 'file';
}

const STORY_BG_COLORS = [
  '#000000',
  '#1E1B4B',
  '#3B0764',
  '#450A0A',
  '#064E3B',
  '#172554',
];

export function CreateModal({
  initialMode = 'post',
  currentMember,
  onClose,
  onCreated,
  onStartLive,
}: CreateModalProps) {
  const [mode, setMode] = useState<CreateMode>(initialMode);
  const [sourceType, setSourceType] = useState<'file' | 'url'>('file');
  const [externalUrl, setExternalUrl] = useState('');
  const [externalType, setExternalType] = useState<MediaType>(
    initialMode === 'reel' ? 'video' : 'image',
  );
  const [previews, setPreviews] = useState<LocalPreview[]>([]);
  const [caption, setCaption] = useState('');
  const [location, setLocation] = useState('');
  const [storyBg, setStoryBg] = useState('#000000');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  const classifyFile = (file: File): 'image' | 'video' | 'audio' | 'file' => {
    if (
      file.type.startsWith('image/') &&
      !file.type.includes('svg')
    ) {
      return 'image';
    }
    if (file.type.startsWith('video/')) return 'video';
    if (file.type.startsWith('audio/')) return 'audio';
    return 'file';
  };

  const handleFilesSelected = (filesList: FileList | null) => {
    if (!filesList || filesList.length === 0) return;
    setError('');

    const maxFiles = mode === 'post' ? 10 : 1;
    const picked = Array.from(filesList).slice(0, maxFiles);

    for (const f of picked) {
      if (f.size > 300 * 1024 * 1024) {
        setError(`"${f.name}" supera el límite de 300 MB.`);
        return;
      }
    }

    // Revoke previous object URLs
    previews.forEach((p) => URL.revokeObjectURL(p.objectUrl));

    const next = picked.map((file) => ({
      file,
      objectUrl: URL.createObjectURL(file),
      kind: classifyFile(file),
    }));
    setPreviews(next);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    handleFilesSelected(e.dataTransfer.files);
  };

  const isValidExternalUrl = (raw: string): boolean => {
    try {
      const parsed = new URL(raw.trim());
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      return false;
    }
  };

  const inferTypeFromUrl = (raw: string): MediaType => {
    const lower = raw.toLowerCase();
    if (/\.(mp4|webm|mov|m4v)(\?|$)/.test(lower)) return 'video';
    if (/\.(mp3|wav|ogg|m4a|aac)(\?|$)/.test(lower)) return 'audio';
    if (/\.(jpg|jpeg|png|gif|webp|avif)(\?|$)/.test(lower)) return 'image';
    return externalType;
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();

    if (sourceType === 'url') {
      const cleanUrl = externalUrl.trim();
      if (!isValidExternalUrl(cleanUrl) || cleanUrl.length > 500) {
        setError('Introduce una URL válida (https://...) de máximo 500 caracteres.');
        return;
      }
      setError('');
      setUploading(true);
      try {
        const chosenType = inferTypeFromUrl(cleanUrl);
        const mimeMap: Record<MediaType, string> = {
          image: 'image/jpeg',
          video: 'video/mp4',
          audio: 'audio/mpeg',
          file: 'application/octet-stream',
        };
        const fileNameFromUrl =
          cleanUrl.split('/').pop()?.split('?')[0]?.slice(0, SCHEMA_LIMITS.fileNameMax) ||
          'archivo_enlace';

        if (mode === 'story') {
          await createStory({
            member: currentMember,
            mediaUrl: cleanUrl,
            mediaType: chosenType,
            mimeType: mimeMap[chosenType],
            caption,
            bgColor: storyBg,
          });
        } else {
          await createPost({
            member: currentMember,
            kind: mode,
            mediaItems: [
              {
                url: cleanUrl,
                mediaType: chosenType,
                mimeType: mimeMap[chosenType],
                fileName: fileNameFromUrl,
              },
            ],
            caption,
            location,
          });
        }
        onCreated(mode);
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudo publicar el enlace.');
      } finally {
        setUploading(false);
      }
      return;
    }

    if (previews.length === 0) {
      setError('Selecciona al menos una foto, vídeo o archivo.');
      return;
    }

    setError('');
    setUploading(true);
    setUploadProgress(0);
    try {
      const uploadedItems = await uploadFilesToServer(
        previews.map((p) => p.file),
        (pct) => setUploadProgress(pct),
      );

      if (mode === 'story') {
        const first = uploadedItems[0];
        await createStory({
          member: currentMember,
          mediaUrl: first.url,
          mediaType: first.mediaType,
          mimeType: first.mimeType,
          caption,
          bgColor: storyBg,
        });
      } else {
        await createPost({
          member: currentMember,
          kind: mode,
          mediaItems: uploadedItems,
          caption,
          location,
        });
      }

      previews.forEach((p) => URL.revokeObjectURL(p.objectUrl));
      onCreated(mode);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo subir el contenido.');
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const canSubmit =
    sourceType === 'file' ? previews.length > 0 : isValidExternalUrl(externalUrl);

  const activePreview = previews[0];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Cerrar"
        className="fixed top-4 right-4 z-50 w-10 h-10 rounded-full bg-[#262626] hover:bg-[#363636] text-white flex items-center justify-center cursor-pointer"
      >
        <X className="w-5 h-5" />
      </button>

      <div
        className="w-full max-w-2xl bg-[#181818] border border-[#262626] rounded-xl overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header + Mode Switcher */}
        <div className="px-4 py-3 border-b border-[#262626] flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-white whitespace-nowrap">
            Crear nueva publicación
          </h2>

          <div className="flex items-center gap-1 p-1 bg-[#121212] rounded-lg border border-[#262626]">
            <button
              type="button"
              onClick={() => {
                setMode('post');
                setPreviews([]);
              }}
              className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'post'
                  ? 'bg-[#262626] text-white'
                  : 'text-[#A8A8A8] hover:text-white'
              }`}
            >
              Post
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('reel');
                setPreviews((prev) => prev.slice(0, 1));
              }}
              className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'reel'
                  ? 'bg-[#262626] text-white'
                  : 'text-[#A8A8A8] hover:text-white'
              }`}
            >
              Reel
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('story');
                setPreviews((prev) => prev.slice(0, 1));
              }}
              className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'story'
                  ? 'bg-[#262626] text-white'
                  : 'text-[#A8A8A8] hover:text-white'
              }`}
            >
              Historia
            </button>
            {onStartLive && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onStartLive();
                }}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-md text-xs font-semibold text-[#FF3040] hover:bg-[#262626] transition-colors cursor-pointer whitespace-nowrap"
              >
                <Radio className="w-3.5 h-3.5" />
                Directo
              </button>
            )}
          </div>
        </div>

        <form onSubmit={handlePublish} className="grid grid-cols-1 md:grid-cols-2">
          {/* Left: Dropzone / Preview / URL */}
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleDrop}
            className="min-h-[300px] md:min-h-[380px] bg-black flex flex-col items-center justify-between p-4 border-b md:border-b-0 md:border-r border-[#262626] relative gap-3"
            style={mode === 'story' ? { backgroundColor: storyBg } : undefined}
          >
            <div className="flex items-center gap-1 p-1 bg-[#121212] rounded-lg border border-[#262626] self-center">
              <button
                type="button"
                onClick={() => {
                  setSourceType('file');
                  setError('');
                }}
                className={`px-3 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                  sourceType === 'file' ? 'bg-[#262626] text-white' : 'text-[#A8A8A8]'
                }`}
              >
                Subir archivo
              </button>
              <button
                type="button"
                onClick={() => {
                  setSourceType('url');
                  setError('');
                }}
                className={`px-3 py-1 rounded text-[11px] font-semibold cursor-pointer inline-flex items-center gap-1 ${
                  sourceType === 'url' ? 'bg-[#262626] text-white' : 'text-[#A8A8A8]'
                }`}
              >
                <Link2 className="w-3 h-3" />
                Pegar enlace
              </button>
            </div>

            {sourceType === 'url' ? (
              <div className="w-full flex-1 flex flex-col items-center justify-center gap-3 px-2">
                <div className="w-full space-y-2">
                  <label className="block text-xs text-[#A8A8A8]">
                    Enlace directo (foto, vídeo grande &gt;300 MB, audio o archivo)
                  </label>
                  <input
                    type="url"
                    value={externalUrl}
                    onChange={(e) => setExternalUrl(e.target.value)}
                    placeholder="https://..."
                    className="w-full h-10 px-3 rounded-lg bg-[#121212] border border-[#262626] focus:border-[#A8A8A8] text-xs text-white outline-none"
                  />
                </div>
                <div className="w-full flex items-center gap-1.5 flex-wrap">
                  {(['image', 'video', 'audio', 'file'] as MediaType[]).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setExternalType(t)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer border ${
                        externalType === t
                          ? 'bg-[#0095F6] border-[#0095F6] text-white'
                          : 'bg-[#121212] border-[#262626] text-[#A8A8A8]'
                      }`}
                    >
                      {t === 'image'
                        ? 'Foto'
                        : t === 'video'
                        ? 'Vídeo'
                        : t === 'audio'
                        ? 'Audio'
                        : 'Archivo'}
                    </button>
                  ))}
                </div>
              </div>
            ) : activePreview ? (
              <div className="w-full flex-1 flex flex-col items-center justify-center gap-3">
                {activePreview.kind === 'image' ? (
                  <img
                    src={activePreview.objectUrl}
                    alt={activePreview.file.name}
                    className="max-h-[250px] w-full object-contain rounded"
                  />
                ) : activePreview.kind === 'video' ? (
                  <video
                    src={activePreview.objectUrl}
                    controls
                    playsInline
                    className="max-h-[250px] w-full rounded"
                  />
                ) : activePreview.kind === 'audio' ? (
                  <div className="w-full p-4 bg-[#121212] rounded-lg border border-[#262626] space-y-3 text-center">
                    <p className="text-xs text-white truncate">{activePreview.file.name}</p>
                    <audio src={activePreview.objectUrl} controls className="w-full" />
                  </div>
                ) : (
                  <div className="p-6 bg-[#121212] rounded-lg border border-[#262626] text-center space-y-2 max-w-xs">
                    <FileUp className="w-10 h-10 text-[#0095F6] mx-auto" />
                    <p className="text-xs font-semibold text-white truncate">
                      {activePreview.file.name}
                    </p>
                    <p className="text-[11px] text-[#A8A8A8]">
                      {(activePreview.file.size / 1024 / 1024).toFixed(2)} MB
                    </p>
                  </div>
                )}

                {previews.length > 1 && (
                  <p className="text-xs text-[#A8A8A8]">
                    {previews.length} archivos seleccionados (carrusel)
                  </p>
                )}

                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="text-xs font-semibold text-[#0095F6] hover:text-white cursor-pointer"
                >
                  Cambiar archivo(s)
                </button>
              </div>
            ) : (
              <div className="text-center space-y-4 p-4 flex-1 flex flex-col items-center justify-center">
                <div className="w-16 h-16 rounded-full border border-[#363636] mx-auto flex items-center justify-center text-[#F5F5F5]">
                  {mode === 'reel' ? (
                    <Film className="w-7 h-7" />
                  ) : mode === 'story' ? (
                    <Sparkles className="w-7 h-7" />
                  ) : (
                    <ImagePlus className="w-7 h-7" />
                  )}
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-medium text-[#F5F5F5]">
                    {mode === 'reel'
                      ? 'Sube un vídeo o clip para Reels'
                      : mode === 'story'
                      ? 'Sube una foto, vídeo o lo que sea a tu historia'
                      : 'Arrastra fotos, vídeos, audios o cualquier archivo'}
                  </p>
                  <p className="text-xs text-[#737373]">
                    {mode === 'post'
                      ? 'Hasta 10 archivos por publicación (límite de 300 MB c/u)'
                      : 'Cualquier formato soportado (vídeos y archivos hasta 300 MB)'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0095F6] hover:bg-[#1877F2] text-xs font-semibold text-white transition-colors cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  Seleccionar del dispositivo
                </button>
              </div>
            )}

            <input
              ref={inputRef}
              type="file"
              accept="*/*"
              multiple={mode === 'post'}
              onChange={(e) => handleFilesSelected(e.target.files)}
              className="hidden"
            />
          </div>

          {/* Right: Caption, Location & Publish */}
          <div className="p-4 flex flex-col justify-between space-y-4">
            <div className="space-y-4">
              <div className="flex items-center gap-2.5">
                <span className="text-sm font-semibold text-[#F5F5F5]">
                  @{currentMember.username}
                </span>
                <span className="text-xs text-[#737373]">·</span>
                <span className="text-xs text-[#A8A8A8]">
                  {mode === 'reel' ? 'Reel' : mode === 'story' ? 'Historia 24h' : 'Post'}
                </span>
              </div>

              <div className="space-y-1">
                <textarea
                  rows={5}
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  maxLength={
                    mode === 'story'
                      ? SCHEMA_LIMITS.storyCaptionMax
                      : SCHEMA_LIMITS.captionMax
                  }
                  placeholder={
                    mode === 'story'
                      ? 'Texto para tu historia (opcional)...'
                      : 'Escribe una descripción o broma para tus amigos...'
                  }
                  className="w-full bg-[#121212] border border-[#262626] focus:border-[#A8A8A8] rounded-lg p-3 text-sm text-[#F5F5F5] placeholder-[#737373] outline-none resize-none"
                />
                <div className="text-right text-[11px] text-[#737373] tabular-nums">
                  {caption.length}/
                  {mode === 'story'
                    ? SCHEMA_LIMITS.storyCaptionMax
                    : SCHEMA_LIMITS.captionMax}
                </div>
              </div>

              {mode === 'story' ? (
                <div className="space-y-2">
                  <span className="text-xs text-[#A8A8A8] block">Color de fondo</span>
                  <div className="flex items-center gap-2">
                    {STORY_BG_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setStoryBg(c)}
                        aria-label={`Fondo ${c}`}
                        className={`w-7 h-7 rounded-full border-2 cursor-pointer ${
                          storyBg === c ? 'border-white scale-110' : 'border-[#363636]'
                        }`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                </div>
              ) : (
                <div className="relative">
                  <MapPin className="w-4 h-4 text-[#737373] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    maxLength={SCHEMA_LIMITS.locationMax}
                    placeholder="Añadir ubicación (opcional)"
                    className="w-full h-10 pl-9 pr-3 rounded-lg bg-[#121212] border border-[#262626] focus:border-[#A8A8A8] text-xs text-[#F5F5F5] placeholder-[#737373] outline-none"
                  />
                </div>
              )}

              {error && <p className="text-xs text-[#ED4956]">{error}</p>}
            </div>

            <div className="pt-2 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg bg-[#262626] hover:bg-[#363636] text-xs font-semibold text-[#F5F5F5] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={uploading || !canSubmit}
                className="px-5 py-2 rounded-lg bg-[#0095F6] hover:bg-[#1877F2] disabled:opacity-50 text-xs font-semibold text-white transition-colors cursor-pointer tabular-nums"
              >
                {uploading
                  ? uploadProgress !== null && uploadProgress > 0
                    ? `Subiendo ${uploadProgress}%`
                    : 'Subiendo...'
                  : 'Compartir'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
