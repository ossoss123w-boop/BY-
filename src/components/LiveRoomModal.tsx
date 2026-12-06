import { collection, doc, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  CornerDownRight,
  Eye,
  Heart,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  MonitorOff,
  Radio,
  RefreshCw,
  Send,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { db } from '../lib/firebase';
import {
  addLiveIceCandidate,
  createLiveSession,
  endLiveSession,
  joinLiveAsViewer,
  leaveLivePeer,
  sendLiveComment,
  setLivePeerAnswer,
  setLivePeerOffer,
  updateLiveSessionHeartbeat,
} from '../lib/socialService';
import type { LiveComment, LivePeer, LiveSession, Member } from '../types/social';
import { SCHEMA_LIMITS } from '../types/social';
import { Avatar } from './Avatar';

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
  ],
};

const REACTION_EMOJIS = ['❤️', '🔥', '😂', '👏'];
type FacecamCorner = 'br' | 'bl' | 'tr' | 'tl';
const CORNER_ORDER: FacecamCorner[] = ['br', 'bl', 'tr', 'tl'];

interface FloatingReaction {
  id: string;
  emoji: string;
  offsetX: number;
}

interface LiveRoomModalProps {
  currentMember: Member;
  liveSession: LiveSession | null;
  startAsHost?: boolean;
  onClose: () => void;
  onOpenProfile: (uid: string) => void;
}

function formatLiveDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

export function LiveRoomModal({
  currentMember,
  liveSession,
  startAsHost = false,
  onClose,
  onOpenProfile,
}: LiveRoomModalProps) {
  const isHost =
    Boolean(startAsHost) || liveSession?.hostId === currentMember.uid;

  const [activeLiveId, setActiveLiveId] = useState<string | null>(
    liveSession?.id || null,
  );
  const [liveData, setLiveData] = useState<LiveSession | null>(liveSession);
  const [phase, setPhase] = useState<'preview' | 'live' | 'connecting' | 'ended'>(
    isHost ? (liveSession ? 'live' : 'preview') : 'connecting',
  );
  const [titleInput, setTitleInput] = useState(liveSession?.title || '');
  const [startingLive, setStartingLive] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Media controls
  const [sourceMode, setSourceMode] = useState<'camera' | 'screen'>('camera');
  const [facecamEnabled, setFacecamEnabled] = useState(false);
  const [facecamCorner, setFacecamCorner] = useState<FacecamCorner>('br');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [micMuted, setMicMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [viewerAudioMuted, setViewerAudioMuted] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [isLandscapeStream, setIsLandscapeStream] = useState(false);
  const [fitContain, setFitContain] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Live stats & chat
  const [elapsedSec, setElapsedSec] = useState(0);
  const [peers, setPeers] = useState<LivePeer[]>([]);
  const [showViewersModal, setShowViewersModal] = useState(false);
  const [comments, setComments] = useState<LiveComment[]>([]);
  const [commentText, setCommentText] = useState('');
  const [floatingReactions, setFloatingReactions] = useState<FloatingReaction[]>([]);

  const modalStageRef = useRef<HTMLDivElement | null>(null);
  const hostVideoRef = useRef<HTMLVideoElement | null>(null);
  const viewerVideoRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const facecamStreamRef = useRef<MediaStream | null>(null);
  const facecamCornerRef = useRef<FacecamCorner>('br');
  const facingModeRef = useRef<'user' | 'environment'>('user');
  const audioCtxRef = useRef<AudioContext | null>(null);
  const compositorTimerRef = useRef<number | null>(null);
  const compositorStreamRef = useRef<MediaStream | null>(null);
  const compositorVideosRef = useRef<{
    screenVid: HTMLVideoElement;
    camVid: HTMLVideoElement;
  } | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const commentsEndRef = useRef<HTMLDivElement | null>(null);

  // Host multi-peer refs
  const hostPcsRef = useRef<
    Map<
      string,
      {
        pc: RTCPeerConnection;
        answerApplied: boolean;
        pendingIce: RTCIceCandidateInit[];
        addedIceIds: Set<string>;
        unsubIce?: () => void;
      }
    >
  >(new Map());

  // Viewer single-peer refs
  const viewerPeerIdRef = useRef<string | null>(null);
  const viewerPcRef = useRef<RTCPeerConnection | null>(null);
  const viewerOfferAppliedRef = useRef(false);
  const viewerPendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const viewerAddedIceIdsRef = useRef<Set<string>>(new Set());

  const activeLiveIdRef = useRef<string | null>(liveSession?.id || null);
  const seenReactionIdsRef = useRef<Set<string>>(new Set());
  const commentsHydratedRef = useRef(false);

  const canShareScreen =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getDisplayMedia);

  useEffect(() => {
    activeLiveIdRef.current = activeLiveId;
  }, [activeLiveId]);

  useEffect(() => {
    facecamCornerRef.current = facecamCorner;
  }, [facecamCorner]);

  useEffect(() => {
    facingModeRef.current = facingMode;
  }, [facingMode]);

  const uniqueViewers = useMemo(() => {
    const map = new Map<string, LivePeer>();
    for (const p of peers) {
      if (p.status !== 'left') {
        map.set(p.viewerId, p);
      }
    }
    return Array.from(map.values());
  }, [peers]);

  const spawnFloatingReaction = useCallback((emoji: string) => {
    const id = `fx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const offsetX = Math.floor((Math.random() - 0.5) * 48);
    setFloatingReactions((prev) => [...prev.slice(-14), { id, emoji, offsetX }]);
    window.setTimeout(() => {
      setFloatingReactions((prev) => prev.filter((r) => r.id !== id));
    }, 2150);
  }, []);

  const cleanupAudioMixer = useCallback(() => {
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  }, []);

  const stopCompositor = useCallback(() => {
    if (compositorTimerRef.current !== null) {
      window.clearInterval(compositorTimerRef.current);
      compositorTimerRef.current = null;
    }
    if (compositorStreamRef.current) {
      compositorStreamRef.current.getTracks().forEach((t) => t.stop());
      compositorStreamRef.current = null;
    }
    if (compositorVideosRef.current) {
      compositorVideosRef.current.screenVid.pause();
      compositorVideosRef.current.screenVid.srcObject = null;
      compositorVideosRef.current.camVid.pause();
      compositorVideosRef.current.camVid.srcObject = null;
      compositorVideosRef.current = null;
    }
  }, []);

  const cleanupAllRtc = useCallback(() => {
    stopCompositor();
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    if (facecamStreamRef.current) {
      facecamStreamRef.current.getTracks().forEach((t) => t.stop());
      facecamStreamRef.current = null;
    }
    cleanupAudioMixer();

    hostPcsRef.current.forEach((entry) => {
      entry.unsubIce?.();
      entry.pc.close();
    });
    hostPcsRef.current.clear();

    if (viewerPcRef.current) {
      viewerPcRef.current.close();
      viewerPcRef.current = null;
    }
    if (activeLiveIdRef.current && viewerPeerIdRef.current) {
      void leaveLivePeer(activeLiveIdRef.current, viewerPeerIdRef.current);
      viewerPeerIdRef.current = null;
    }
  }, [cleanupAudioMixer, stopCompositor]);

  const pushStreamToPeers = useCallback(
    (stream: MediaStream, highBitrate = false) => {
      const newVideoTrack = stream.getVideoTracks()[0];
      const newAudioTrack = stream.getAudioTracks()[0];

      if (hostVideoRef.current) {
        hostVideoRef.current.srcObject = stream;
      }

      hostPcsRef.current.forEach(({ pc }) => {
        pc.getSenders().forEach((sender) => {
          if (sender.track?.kind === 'video' && newVideoTrack) {
            void sender.replaceTrack(newVideoTrack);
            try {
              const params = sender.getParameters();
              if (!params.encodings || params.encodings.length === 0) {
                params.encodings = [{}];
              }
              params.encodings[0].maxBitrate = highBitrate ? 2_800_000 : 1_200_000;
              void sender.setParameters(params).catch(() => {});
            } catch {
              // Ignore bitrate tuning if unsupported
            }
          } else if (sender.track?.kind === 'audio' && newAudioTrack) {
            void sender.replaceTrack(newAudioTrack);
          }
        });
      });
    },
    [],
  );

  const buildMixedAudioTrack = useCallback(
    (micStream: MediaStream | null, displayStream: MediaStream | null): MediaStreamTrack | null => {
      const micTrack = micStream?.getAudioTracks()[0] || null;
      const sysTrack = displayStream?.getAudioTracks()[0] || null;

      if (micTrack && sysTrack) {
        try {
          cleanupAudioMixer();
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const dest = ctx.createMediaStreamDestination();

          const micSource = ctx.createMediaStreamSource(new MediaStream([micTrack]));
          micSource.connect(dest);

          const sysSource = ctx.createMediaStreamSource(new MediaStream([sysTrack]));
          sysSource.connect(dest);

          return dest.stream.getAudioTracks()[0] || micTrack;
        } catch {
          return sysTrack || micTrack;
        }
      }

      cleanupAudioMixer();
      return sysTrack || micTrack;
    },
    [cleanupAudioMixer],
  );

  const applyScreenOutputStream = useCallback(
    (screenStream: MediaStream, camStream: MediaStream | null) => {
      const mixedAudioTrack = buildMixedAudioTrack(micStreamRef.current, screenStream);
      const camVideoTrack = camStream?.getVideoTracks()[0];

      if (camStream && camVideoTrack) {
        stopCompositor();

        const screenVid = document.createElement('video');
        screenVid.srcObject = screenStream;
        screenVid.muted = true;
        screenVid.playsInline = true;
        void screenVid.play().catch(() => {});

        const camVid = document.createElement('video');
        camVid.srcObject = camStream;
        camVid.muted = true;
        camVid.playsInline = true;
        void camVid.play().catch(() => {});

        compositorVideosRef.current = { screenVid, camVid };

        const canvas = document.createElement('canvas');
        canvas.width = 1280;
        canvas.height = 720;
        const ctx = canvas.getContext('2d');

        const drawFrame = () => {
          if (!ctx) return;

          // Match screen aspect ratio capped at 1920x1080
          if (screenVid.videoWidth > 0 && screenVid.videoHeight > 0) {
            const targetW = Math.min(1920, screenVid.videoWidth);
            const targetH = Math.round(
              targetW * (screenVid.videoHeight / screenVid.videoWidth),
            );
            if (Math.abs(canvas.width - targetW) > 4 || Math.abs(canvas.height - targetH) > 4) {
              canvas.width = targetW;
              canvas.height = targetH;
            }
          }

          const cw = canvas.width;
          const ch = canvas.height;
          ctx.fillStyle = '#000000';
          ctx.fillRect(0, 0, cw, ch);

          if (screenVid.readyState >= 2 && screenVid.videoWidth > 0) {
            ctx.drawImage(screenVid, 0, 0, cw, ch);
          }

          if (camVid.readyState >= 2 && camVid.videoWidth > 0) {
            const pipW = Math.max(170, Math.round(cw * 0.22));
            const pipH = Math.round(pipW * (camVid.videoHeight / camVid.videoWidth));
            const pad = Math.max(16, Math.round(cw * 0.018));
            const corner = facecamCornerRef.current;

            const x = corner === 'br' || corner === 'tr' ? cw - pipW - pad : pad;
            const y = corner === 'br' || corner === 'bl' ? ch - pipH - pad : pad;
            const radius = 16;

            ctx.save();
            ctx.beginPath();
            if (typeof ctx.roundRect === 'function') {
              ctx.roundRect(x, y, pipW, pipH, radius);
            } else {
              ctx.rect(x, y, pipW, pipH);
            }
            ctx.clip();

            if (facingModeRef.current === 'user') {
              ctx.translate(x + pipW, y);
              ctx.scale(-1, 1);
              ctx.drawImage(camVid, 0, 0, pipW, pipH);
            } else {
              ctx.drawImage(camVid, x, y, pipW, pipH);
            }
            ctx.restore();

            ctx.save();
            ctx.strokeStyle = 'rgba(255,255,255,0.85)';
            ctx.lineWidth = 3;
            ctx.beginPath();
            if (typeof ctx.roundRect === 'function') {
              ctx.roundRect(x, y, pipW, pipH, radius);
            } else {
              ctx.rect(x, y, pipW, pipH);
            }
            ctx.stroke();
            ctx.restore();
          }
        };

        drawFrame();
        compositorTimerRef.current = window.setInterval(drawFrame, 33);

        const compStream = canvas.captureStream(30);
        compositorStreamRef.current = compStream;
        const compVideoTrack = compStream.getVideoTracks()[0];
        if (compVideoTrack && 'contentHint' in compVideoTrack) {
          compVideoTrack.contentHint = 'motion';
        }

        const outTracks: MediaStreamTrack[] = [];
        if (compVideoTrack) outTracks.push(compVideoTrack);
        if (mixedAudioTrack) outTracks.push(mixedAudioTrack);

        const combined = new MediaStream(outTracks);
        localStreamRef.current = combined;
        pushStreamToPeers(combined, true);
        return;
      }

      stopCompositor();
      const screenVideoTrack = screenStream.getVideoTracks()[0];
      const outTracks: MediaStreamTrack[] = [];
      if (screenVideoTrack) outTracks.push(screenVideoTrack);
      if (mixedAudioTrack) outTracks.push(mixedAudioTrack);
      const combined = new MediaStream(outTracks);
      localStreamRef.current = combined;
      pushStreamToPeers(combined, true);
    },
    [buildMixedAudioTrack, pushStreamToPeers, stopCompositor],
  );

  // Host: Acquire camera + microphone stream on preview/live
  const acquireHostCamera = useCallback(
    async (mode: 'user' | 'environment') => {
      setErrorMsg('');
      if (!navigator.mediaDevices?.getUserMedia) {
        setErrorMsg('Tu navegador no soporta cámara en directo.');
        return null;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: mode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: true,
        });

        stopCompositor();
        if (screenStreamRef.current) {
          screenStreamRef.current.getTracks().forEach((t) => t.stop());
          screenStreamRef.current = null;
        }
        if (facecamStreamRef.current) {
          facecamStreamRef.current.getTracks().forEach((t) => t.stop());
          facecamStreamRef.current = null;
        }
        cleanupAudioMixer();

        const oldLocal = localStreamRef.current;
        const oldMic = micStreamRef.current;

        micStreamRef.current = new MediaStream(stream.getAudioTracks());
        localStreamRef.current = stream;

        stream.getAudioTracks().forEach((t) => {
          t.enabled = !micMuted;
        });
        stream.getVideoTracks().forEach((t) => {
          t.enabled = !cameraOff;
        });

        setFacecamEnabled(false);
        setSourceMode('camera');
        setIsLandscapeStream(false);
        pushStreamToPeers(stream, false);

        if (oldLocal && oldLocal !== stream) {
          oldLocal.getTracks().forEach((t) => t.stop());
        }
        if (oldMic) {
          oldMic.getTracks().forEach((t) => t.stop());
        }
        return stream;
      } catch {
        // Fallback to audio-only on desktop PCs without a webcam so they can share screen
        try {
          const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true });
          stopCompositor();
          const oldLocal = localStreamRef.current;
          const oldMic = micStreamRef.current;
          micStreamRef.current = audioOnly;
          localStreamRef.current = audioOnly;
          audioOnly.getAudioTracks().forEach((t) => {
            t.enabled = !micMuted;
          });
          setCameraOff(true);
          setFacecamEnabled(false);
          setSourceMode('camera');
          pushStreamToPeers(audioOnly, false);
          if (oldLocal && oldLocal !== audioOnly) {
            oldLocal.getTracks().forEach((t) => t.stop());
          }
          if (oldMic) {
            oldMic.getTracks().forEach((t) => t.stop());
          }
          return audioOnly;
        } catch {
          setErrorMsg(
            'Sin cámara detectada: pulsa "Compartir pantalla" para emitir tu juego o permite el micrófono.',
          );
          return null;
        }
      }
    },
    [cameraOff, cleanupAudioMixer, micMuted, pushStreamToPeers, stopCompositor],
  );

  // Host: Start screen sharing (with optional game/system audio + mic mix + optional facecam PiP)
  const startScreenShare = useCallback(async () => {
    setErrorMsg('');
    if (!canShareScreen) {
      setErrorMsg(
        'Tu navegador móvil no soporta compartir pantalla. Usa Chrome/Edge/Firefox en PC o Android compatible.',
      );
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 60, max: 60 },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: true,
      });

      const screenVideoTrack = displayStream.getVideoTracks()[0];
      if (!screenVideoTrack) {
        displayStream.getTracks().forEach((t) => t.stop());
        return;
      }

      if ('contentHint' in screenVideoTrack) {
        screenVideoTrack.contentHint = 'motion';
      }

      if (
        !micStreamRef.current ||
        micStreamRef.current.getAudioTracks().every((t) => t.readyState === 'ended')
      ) {
        try {
          const micOnly = await navigator.mediaDevices.getUserMedia({ audio: true });
          micStreamRef.current = micOnly;
        } catch {
          // Proceed without mic if unavailable
        }
      }

      micStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = !micMuted;
      });

      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      screenStreamRef.current = displayStream;

      // Stop old standalone camera video tracks
      if (localStreamRef.current) {
        localStreamRef.current.getVideoTracks().forEach((t) => t.stop());
      }

      // If user already had camera ON while live, offer facecam or keep off until toggled?
      // Preserve facecam only if facecamStreamRef is already active; otherwise user toggles Cámara on demand!
      setCameraOff(false);
      setSourceMode('screen');
      setIsLandscapeStream(true);
      setFitContain(true);
      applyScreenOutputStream(displayStream, facecamStreamRef.current);

      if (activeLiveIdRef.current && phase === 'live') {
        void sendLiveComment({
          liveId: activeLiveIdRef.current,
          author: currentMember,
          text: 'empezó a compartir pantalla 🎮',
          kind: 'system',
        });
      }

      screenVideoTrack.onended = () => {
        void (async () => {
          await acquireHostCamera(facingModeRef.current);
          if (activeLiveIdRef.current) {
            void sendLiveComment({
              liveId: activeLiveIdRef.current,
              author: currentMember,
              text: 'volvió a la cámara 📷',
              kind: 'system',
            });
          }
        })();
      };
    } catch {
      setErrorMsg('No se inició la captura de pantalla (cancelada o sin permiso).');
    }
  }, [
    acquireHostCamera,
    applyScreenOutputStream,
    canShareScreen,
    currentMember,
    micMuted,
    phase,
  ]);

  const stopScreenShareToCamera = useCallback(async () => {
    await acquireHostCamera(facingModeRef.current);
    if (activeLiveIdRef.current && phase === 'live') {
      void sendLiveComment({
        liveId: activeLiveIdRef.current,
        author: currentMember,
        text: 'volvió a la cámara 📷',
        kind: 'system',
      });
    }
  }, [acquireHostCamera, currentMember, phase]);

  // Toggle optional Facecam PiP overlay while sharing screen
  const toggleFacecamOverlay = useCallback(async () => {
    if (sourceMode !== 'screen' || !screenStreamRef.current) return;
    setErrorMsg('');

    if (facecamEnabled) {
      if (facecamStreamRef.current) {
        facecamStreamRef.current.getTracks().forEach((t) => t.stop());
        facecamStreamRef.current = null;
      }
      setFacecamEnabled(false);
      applyScreenOutputStream(screenStreamRef.current, null);
      return;
    }

    try {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facingModeRef.current },
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });
      if (facecamStreamRef.current) {
        facecamStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      facecamStreamRef.current = camStream;
      setFacecamEnabled(true);
      applyScreenOutputStream(screenStreamRef.current, camStream);
    } catch {
      setErrorMsg('No se encontró cámara web o no diste permiso para activar tu cámara.');
    }
  }, [applyScreenOutputStream, facecamEnabled, sourceMode]);

  const cycleFacecamCorner = () => {
    setFacecamCorner((prev) => {
      const idx = CORNER_ORDER.indexOf(prev);
      return CORNER_ORDER[(idx + 1) % CORNER_ORDER.length];
    });
  };

  useEffect(() => {
    if (!isHost) return;
    void acquireHostCamera(facingMode);
    // Only run on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHost]);

  // Attach host preview stream whenever ref mounts
  useEffect(() => {
    if (isHost && hostVideoRef.current && localStreamRef.current) {
      hostVideoRef.current.srcObject = localStreamRef.current;
    }
  }, [isHost, phase, sourceMode, facecamEnabled]);

  // Live duration timer
  useEffect(() => {
    if (phase !== 'live') return;
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  // Fullscreen state sync
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Subscribe to live session doc updates (detect ended for viewers)
  useEffect(() => {
    if (!activeLiveId) return;
    const unsub = onSnapshot(doc(db, 'lives', activeLiveId), (snap) => {
      if (!snap.exists()) {
        setPhase('ended');
        return;
      }
      const data = snap.data() as LiveSession;
      setLiveData(data);
      if (data.status === 'ended') {
        setPhase('ended');
      }
    });
    return () => unsub();
  }, [activeLiveId]);

  // Subscribe to live comments & floating emoji bursts
  useEffect(() => {
    if (!activeLiveId) return;
    commentsHydratedRef.current = false;
    seenReactionIdsRef.current.clear();

    const unsub = onSnapshot(
      query(
        collection(db, 'lives', activeLiveId, 'comments'),
        where('visibility', '==', 'circle'),
        limit(80),
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as LiveComment)
          .sort(
            (a, b) =>
              (a.createdAt?.toMillis?.() ?? Date.now()) -
              (b.createdAt?.toMillis?.() ?? Date.now()),
          );

        for (const item of list) {
          if (item.kind === 'reaction' && !seenReactionIdsRef.current.has(item.id)) {
            seenReactionIdsRef.current.add(item.id);
            if (commentsHydratedRef.current) {
              spawnFloatingReaction(item.text);
            }
          }
        }
        commentsHydratedRef.current = true;
        setComments(list.filter((c) => c.kind !== 'reaction').slice(-50));
      },
    );

    return () => unsub();
  }, [activeLiveId, spawnFloatingReaction]);

  useEffect(() => {
    commentsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [comments.length]);

  // Subscribe to active peers list (for viewer count & host WebRTC signaling)
  useEffect(() => {
    if (!activeLiveId || phase === 'ended') return;

    const unsubPeers = onSnapshot(
      query(
        collection(db, 'lives', activeLiveId, 'peers'),
        where('visibility', '==', 'circle'),
        limit(50),
      ),
      (snap) => {
        const currentPeers = snap.docs.map((d) => d.data() as LivePeer);
        setPeers(currentPeers);

        if (!isHost || !localStreamRef.current) return;

        const activeIds = new Set<string>();
        for (const peer of currentPeers) {
          if (peer.status === 'left') continue;
          activeIds.add(peer.id);

          let entry = hostPcsRef.current.get(peer.id);
          if (!entry) {
            const pc = new RTCPeerConnection(RTC_CONFIG);
            const stream = localStreamRef.current;
            stream.getTracks().forEach((track) => {
              const sender = pc.addTrack(track, stream);
              if (track.kind === 'video') {
                try {
                  const params = sender.getParameters();
                  if (!params.encodings || params.encodings.length === 0) {
                    params.encodings = [{}];
                  }
                  params.encodings[0].maxBitrate =
                    sourceMode === 'screen' ? 2_800_000 : 1_200_000;
                  void sender.setParameters(params).catch(() => {});
                } catch {
                  // Ignore bitrate tuning if unsupported
                }
              }
            });

            const newEntry = {
              pc,
              answerApplied: false,
              pendingIce: [] as RTCIceCandidateInit[],
              addedIceIds: new Set<string>(),
              unsubIce: undefined as (() => void) | undefined,
            };
            hostPcsRef.current.set(peer.id, newEntry);
            entry = newEntry;

            pc.onicecandidate = (event) => {
              if (event.candidate) {
                void addLiveIceCandidate({
                  liveId: activeLiveId,
                  peerId: peer.id,
                  role: 'host',
                  senderId: currentMember.uid,
                  candidateJson: JSON.stringify(event.candidate.toJSON()),
                });
              }
            };

            pc.onconnectionstatechange = () => {
              if (pc.connectionState === 'closed' || pc.connectionState === 'failed') {
                newEntry.unsubIce?.();
                pc.close();
                hostPcsRef.current.delete(peer.id);
              }
            };

            newEntry.unsubIce = onSnapshot(
              collection(db, 'lives', activeLiveId, 'peers', peer.id, 'viewerCandidates'),
              async (iceSnap) => {
                for (const d of iceSnap.docs) {
                  if (newEntry.addedIceIds.has(d.id)) continue;
                  newEntry.addedIceIds.add(d.id);
                  const raw = d.data() as { candidate: string };
                  try {
                    const parsed = JSON.parse(raw.candidate) as RTCIceCandidateInit;
                    if (pc.remoteDescription) {
                      await pc.addIceCandidate(new RTCIceCandidate(parsed));
                    } else {
                      newEntry.pendingIce.push(parsed);
                    }
                  } catch {
                    // Ignore malformed candidate
                  }
                }
              },
            );

            void (async () => {
              try {
                const offer = await pc.createOffer();
                await pc.setLocalDescription(offer);
                await setLivePeerOffer({
                  liveId: activeLiveId,
                  peerId: peer.id,
                  offerSdp: JSON.stringify(offer),
                });
              } catch {
                // Ignore offer error if peer disconnected
              }
            })();
          }

          if (peer.answerSdp && !entry.answerApplied) {
            entry.answerApplied = true;
            void (async () => {
              try {
                const answerDesc = JSON.parse(peer.answerSdp) as RTCSessionDescriptionInit;
                await entry.pc.setRemoteDescription(new RTCSessionDescription(answerDesc));
                for (const ice of entry.pendingIce) {
                  await entry.pc.addIceCandidate(new RTCIceCandidate(ice));
                }
                entry.pendingIce = [];
              } catch {
                // Ignore SDP race
              }
            })();
          }
        }

        // Clean up disconnected peers
        hostPcsRef.current.forEach((entry, pid) => {
          if (!activeIds.has(pid)) {
            entry.unsubIce?.();
            entry.pc.close();
            hostPcsRef.current.delete(pid);
          }
        });
      },
    );

    return () => unsubPeers();
  }, [activeLiveId, currentMember.uid, isHost, phase, sourceMode]);

  // Host periodic heartbeat + viewer count sync
  useEffect(() => {
    if (!isHost || phase !== 'live' || !activeLiveId) return;
    void updateLiveSessionHeartbeat(activeLiveId, uniqueViewers.length);
    const timer = window.setInterval(() => {
      void updateLiveSessionHeartbeat(activeLiveId, uniqueViewers.length);
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [activeLiveId, isHost, phase, uniqueViewers.length]);

  // Viewer WebRTC join & signaling
  useEffect(() => {
    if (isHost || !liveSession || liveSession.status === 'ended') return;
    let cancelled = false;
    let unsubPeerDoc: (() => void) | undefined;
    let unsubHostIce: (() => void) | undefined;

    (async () => {
      try {
        const peerId = await joinLiveAsViewer({
          liveId: liveSession.id,
          viewer: currentMember,
        });
        if (cancelled) {
          void leaveLivePeer(liveSession.id, peerId);
          return;
        }
        viewerPeerIdRef.current = peerId;

        const pc = new RTCPeerConnection(RTC_CONFIG);
        viewerPcRef.current = pc;

        const remoteStream = new MediaStream();
        remoteStreamRef.current = remoteStream;

        pc.ontrack = (event) => {
          const incomingTracks = event.streams[0]?.getTracks() || [event.track];
          incomingTracks.forEach((t) => {
            if (!remoteStream.getTracks().some((existing) => existing.id === t.id)) {
              remoteStream.addTrack(t);
            }
          });
          if (viewerVideoRef.current) {
            viewerVideoRef.current.srcObject = remoteStream;
            viewerVideoRef.current
              .play()
              .then(() => {
                setAutoplayBlocked(false);
                setPhase('live');
              })
              .catch(() => {
                if (viewerVideoRef.current) {
                  viewerVideoRef.current.muted = true;
                  setViewerAudioMuted(true);
                  void viewerVideoRef.current.play().catch(() => {});
                }
                setAutoplayBlocked(true);
                setPhase('live');
              });
          } else {
            setPhase('live');
          }
        };

        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'connected') {
            setPhase('live');
          }
        };

        pc.onicecandidate = (event) => {
          if (event.candidate) {
            void addLiveIceCandidate({
              liveId: liveSession.id,
              peerId,
              role: 'viewer',
              senderId: currentMember.uid,
              candidateJson: JSON.stringify(event.candidate.toJSON()),
            });
          }
        };

        unsubHostIce = onSnapshot(
          collection(db, 'lives', liveSession.id, 'peers', peerId, 'hostCandidates'),
          async (snap) => {
            for (const d of snap.docs) {
              if (viewerAddedIceIdsRef.current.has(d.id)) continue;
              viewerAddedIceIdsRef.current.add(d.id);
              const raw = d.data() as { candidate: string };
              try {
                const parsed = JSON.parse(raw.candidate) as RTCIceCandidateInit;
                if (pc.remoteDescription) {
                  await pc.addIceCandidate(new RTCIceCandidate(parsed));
                } else {
                  viewerPendingIceRef.current.push(parsed);
                }
              } catch {
                // Ignore invalid ICE
              }
            }
          },
        );

        unsubPeerDoc = onSnapshot(
          doc(db, 'lives', liveSession.id, 'peers', peerId),
          async (snap) => {
            if (!snap.exists()) return;
            const peerData = snap.data() as LivePeer;
            if (peerData.offerSdp && !viewerOfferAppliedRef.current) {
              viewerOfferAppliedRef.current = true;
              try {
                const offerDesc = JSON.parse(peerData.offerSdp) as RTCSessionDescriptionInit;
                await pc.setRemoteDescription(new RTCSessionDescription(offerDesc));
                for (const ice of viewerPendingIceRef.current) {
                  await pc.addIceCandidate(new RTCIceCandidate(ice));
                }
                viewerPendingIceRef.current = [];
                const answer = await pc.createAnswer();
                await pc.setLocalDescription(answer);
                await setLivePeerAnswer({
                  liveId: liveSession.id,
                  peerId,
                  answerSdp: JSON.stringify(answer),
                });
                setPhase('live');
              } catch {
                setErrorMsg('No se pudo conectar la señal de vídeo.');
              }
            }
          },
        );

        void sendLiveComment({
          liveId: liveSession.id,
          author: currentMember,
          text: 'se unió al directo',
          kind: 'system',
        });
      } catch {
        if (!cancelled) {
          setErrorMsg('No se pudo entrar al directo.');
        }
      }
    })();

    return () => {
      cancelled = true;
      unsubPeerDoc?.();
      unsubHostIce?.();
    };
  }, [currentMember, isHost, liveSession]);

  // Global unmount cleanup
  useEffect(() => {
    const handleUnload = () => {
      if (isHost && activeLiveIdRef.current) {
        void endLiveSession(activeLiveIdRef.current);
      } else if (activeLiveIdRef.current && viewerPeerIdRef.current) {
        void leaveLivePeer(activeLiveIdRef.current, viewerPeerIdRef.current);
      }
    };
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      window.removeEventListener('beforeunload', handleUnload);
      if (isHost && activeLiveIdRef.current) {
        void endLiveSession(activeLiveIdRef.current);
      }
      cleanupAllRtc();
    };
  }, [cleanupAllRtc, isHost]);

  const handleGoLive = async () => {
    if (startingLive) return;
    if (!localStreamRef.current) {
      const stream = await acquireHostCamera(facingMode);
      if (!stream) return;
    }

    setStartingLive(true);
    setErrorMsg('');
    try {
      const liveId = await createLiveSession({
        host: currentMember,
        title: titleInput,
      });
      activeLiveIdRef.current = liveId;
      setActiveLiveId(liveId);
      setElapsedSec(0);
      setPhase('live');
      void sendLiveComment({
        liveId,
        author: currentMember,
        text:
          sourceMode === 'screen'
            ? 'ha iniciado stream de pantalla 🎮'
            : 'ha iniciado el directo 🔴',
        kind: 'system',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo iniciar el directo.';
      if (msg.includes('Missing or insufficient permissions') || msg.includes('permission-denied')) {
        setErrorMsg(
          'Falta publicar las reglas en Firebase Console (Firestore → Reglas) con el contenido nuevo de firestore.rules.',
        );
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setStartingLive(false);
    }
  };

  const handleEndOrClose = async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
    }
    if (isHost && activeLiveIdRef.current) {
      await endLiveSession(activeLiveIdRef.current);
    }
    cleanupAllRtc();
    onClose();
  };

  const handleFlipCamera = async () => {
    const next = facingMode === 'user' ? 'environment' : 'user';
    setFacingMode(next);
    if (sourceMode === 'screen' && facecamEnabled && screenStreamRef.current) {
      try {
        const camStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: next }, width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
        if (facecamStreamRef.current) {
          facecamStreamRef.current.getTracks().forEach((t) => t.stop());
        }
        facecamStreamRef.current = camStream;
        applyScreenOutputStream(screenStreamRef.current, camStream);
      } catch {
        // Ignore if only 1 camera exists
      }
      return;
    }
    await acquireHostCamera(next);
  };

  const toggleMic = () => {
    const next = !micMuted;
    setMicMuted(next);
    micStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
    if (sourceMode === 'camera') {
      localStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = !next;
      });
    }
  };

  const toggleCamera = () => {
    if (sourceMode === 'screen') {
      void toggleFacecamOverlay();
      return;
    }
    const next = !cameraOff;
    setCameraOff(next);
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !next;
    });
  };

  const toggleViewerAudio = () => {
    const next = !viewerAudioMuted;
    setViewerAudioMuted(next);
    if (viewerVideoRef.current) {
      viewerVideoRef.current.muted = next;
      if (!next) {
        void viewerVideoRef.current.play().catch(() => {});
        setAutoplayBlocked(false);
      }
    }
  };

  const toggleFullscreen = async () => {
    if (!modalStageRef.current) return;
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
    } else {
      await modalStageRef.current.requestFullscreen().catch(() => {});
    }
  };

  const handleSendComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeLiveId || !commentText.trim()) return;
    const body = commentText.trim();
    setCommentText('');
    await sendLiveComment({
      liveId: activeLiveId,
      author: currentMember,
      text: body,
      kind: 'chat',
    });
  };

  const handleSendReaction = async (emoji: string) => {
    if (!activeLiveId) return;
    spawnFloatingReaction(emoji);
    await sendLiveComment({
      liveId: activeLiveId,
      author: currentMember,
      text: emoji,
      kind: 'reaction',
    });
  };

  const handleViewerVideoResize = () => {
    const el = viewerVideoRef.current;
    if (!el || !el.videoWidth || !el.videoHeight) return;
    const landscape = el.videoWidth > el.videoHeight;
    setIsLandscapeStream(landscape);
    if (landscape) {
      setFitContain(true);
    }
  };

  const hostUsername = liveData?.hostUsername || currentMember.username;
  const hostPhotoURL = liveData?.hostPhotoURL || currentMember.photoURL;
  const displayTitle = liveData?.title || titleInput;
  const widescreenMode = isLandscapeStream || sourceMode === 'screen';

  return (
    <div className="fixed inset-0 z-50 bg-black/95 flex items-center justify-center sm:p-4">
      <div
        ref={modalStageRef}
        className={`relative w-full h-full sm:rounded-2xl overflow-hidden bg-black sm:border sm:border-[#262626] flex flex-col transition-all duration-300 ${
          isFullscreen
            ? 'max-w-none max-h-none rounded-none border-0'
            : widescreenMode
            ? 'sm:max-w-5xl sm:h-[85vh]'
            : 'sm:max-w-[440px] sm:max-h-[820px]'
        }`}
      >
        {/* Video Layer */}
        {isHost ? (
          <video
            ref={hostVideoRef}
            autoPlay
            muted
            playsInline
            className={`absolute inset-0 w-full h-full ${
              sourceMode === 'screen' || fitContain ? 'object-contain bg-black' : 'object-cover'
            } ${
              sourceMode === 'camera' && facingMode === 'user' ? 'scale-x-[-1]' : ''
            } ${cameraOff && sourceMode === 'camera' ? 'opacity-0' : 'opacity-100'}`}
          />
        ) : (
          <video
            ref={viewerVideoRef}
            autoPlay
            muted={viewerAudioMuted}
            playsInline
            onLoadedMetadata={handleViewerVideoResize}
            onResize={handleViewerVideoResize}
            className={`absolute inset-0 w-full h-full ${
              fitContain || isLandscapeStream ? 'object-contain bg-black' : 'object-cover'
            }`}
          />
        )}

        {/* Camera Off / Connecting / Ended Fallback Layer */}
        {cameraOff && isHost && sourceMode === 'camera' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#121212] gap-3">
            <Avatar src={hostPhotoURL} username={hostUsername} size="xl" />
            <p className="text-xs text-[#A8A8A8]">Cámara apagada (solo audio)</p>
          </div>
        )}

        {!isHost && phase === 'connecting' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/90 gap-4 p-6 text-center z-10">
            <div className="relative">
              <span className="absolute -inset-3 rounded-full border-2 border-[#FF3040] animate-ping" />
              <Avatar src={hostPhotoURL} username={hostUsername} size="xl" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-white">
                Conectando al directo de @{hostUsername}...
              </p>
              <p className="text-xs text-[#A8A8A8]">
                Estableciendo vídeo y audio en tiempo real
              </p>
            </div>
          </div>
        )}

        {phase === 'ended' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/90 gap-4 p-6 text-center z-30">
            <Avatar src={hostPhotoURL} username={hostUsername} size="xl" />
            <div className="space-y-1">
              <h3 className="text-base font-bold text-white">Directo finalizado</h3>
              <p className="text-xs text-[#A8A8A8]">
                La emisión en directo de @{hostUsername} ha terminado.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleEndOrClose()}
              className="px-6 py-2.5 rounded-xl bg-[#0095F6] hover:bg-[#1877F2] text-xs font-semibold text-white cursor-pointer"
            >
              Volver al inicio
            </button>
          </div>
        )}

        {/* Tap to Unmute Overlay if browser blocked unmuted autoplay */}
        {!isHost && autoplayBlocked && phase === 'live' && (
          <button
            type="button"
            onClick={() => {
              if (viewerVideoRef.current) {
                viewerVideoRef.current.muted = false;
                setViewerAudioMuted(false);
                void viewerVideoRef.current.play().catch(() => {});
              }
              setAutoplayBlocked(false);
            }}
            className="absolute top-20 left-1/2 -translate-x-1/2 z-30 px-4 py-2 rounded-full bg-black/75 border border-white/25 text-xs font-semibold text-white flex items-center gap-2 backdrop-blur-md cursor-pointer"
          >
            <Volume2 className="w-4 h-4 text-[#0095F6]" />
            Pulsa aquí para activar sonido
          </button>
        )}

        {/* Top & Bottom Gradients */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/75 via-black/30 to-transparent z-10" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-64 bg-gradient-to-t from-black/90 via-black/45 to-transparent z-10" />

        {/* Top Header */}
        <div className="relative z-20 p-3.5 flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (phase !== 'live') onOpenProfile(liveData?.hostId || currentMember.uid);
              }}
              className="flex items-center gap-2 min-w-0 cursor-pointer"
            >
              <Avatar src={hostPhotoURL} username={hostUsername} size="sm" />
              <div className="text-left min-w-0">
                <p className="text-xs font-bold text-white truncate drop-shadow">
                  @{hostUsername}
                </p>
                {displayTitle && phase === 'live' && (
                  <p className="text-[11px] text-white/85 truncate max-w-[180px] sm:max-w-xs drop-shadow">
                    {displayTitle}
                  </p>
                )}
              </div>
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {phase === 'live' && (
              <>
                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-gradient-to-r from-[#FF3040] to-[#E1306C] text-[10px] font-bold tracking-wide text-white uppercase shadow">
                  <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                  EN VIVO · {formatLiveDuration(elapsedSec)}
                </span>

                <button
                  type="button"
                  onClick={() => setShowViewersModal((v) => !v)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-black/60 border border-white/15 text-[11px] font-semibold text-white backdrop-blur-sm cursor-pointer"
                  title="Ver espectadores conectados"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span className="tabular-nums">{uniqueViewers.length}</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              className="p-1.5 rounded-full bg-black/60 hover:bg-black/80 text-white cursor-pointer"
              title={isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
              aria-label="Pantalla completa"
            >
              {isFullscreen ? (
                <Minimize2 className="w-4 h-4" />
              ) : (
                <Maximize2 className="w-4 h-4" />
              )}
            </button>

            {isHost && phase === 'live' ? (
              <button
                type="button"
                onClick={() => void handleEndOrClose()}
                className="px-2.5 py-1 rounded-md bg-[#ED4956] hover:bg-[#d83946] text-[11px] font-bold text-white cursor-pointer"
              >
                Finalizar
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleEndOrClose()}
                className="p-1.5 rounded-full bg-black/60 hover:bg-black/80 text-white cursor-pointer"
                aria-label="Cerrar directo"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Viewers Popover */}
        {showViewersModal && (
          <div className="relative z-30 mx-3.5 mt-1 p-3 rounded-xl bg-black/85 border border-[#262626] backdrop-blur-md space-y-2 max-h-48 overflow-y-auto max-w-xs">
            <div className="flex items-center justify-between text-xs font-semibold text-white">
              <span className="flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-[#0095F6]" />
                Viendo ahora ({uniqueViewers.length})
              </span>
              <button
                type="button"
                onClick={() => setShowViewersModal(false)}
                className="text-[#A8A8A8] hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {uniqueViewers.length === 0 ? (
              <p className="text-[11px] text-[#A8A8A8]">
                Esperando a que entren tus amigos...
              </p>
            ) : (
              <div className="space-y-1.5">
                {uniqueViewers.map((v) => (
                  <div key={v.id} className="flex items-center gap-2">
                    <Avatar src={v.viewerPhotoURL} username={v.viewerUsername} size="xs" />
                    <span className="text-xs text-white">@{v.viewerUsername}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Host Pre-Live Preview Controls */}
        {isHost && phase === 'preview' && (
          <div className="relative z-20 mt-auto p-4 space-y-4 max-w-xl w-full mx-auto">
            {errorMsg && (
              <div className="px-3 py-2 rounded-lg bg-[#ED4956]/20 border border-[#ED4956]/50 text-xs text-white">
                {errorMsg}
              </div>
            )}

            <div className="space-y-2.5 bg-black/75 backdrop-blur-md p-3.5 rounded-2xl border border-white/15">
              <label className="text-[11px] font-semibold text-[#A8A8A8] block">
                Título del directo o juego (opcional)
              </label>
              <input
                type="text"
                value={titleInput}
                onChange={(e) => setTitleInput(e.target.value)}
                maxLength={SCHEMA_LIMITS.liveTitleMax}
                placeholder="Ej: Jugando Valorant / FIFA con la gente 🎮"
                className="w-full px-3 py-2 rounded-xl bg-black/70 border border-[#333333] focus:border-[#0095F6] text-sm text-white placeholder-[#737373] outline-none"
              />

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={toggleMic}
                    className={`p-2.5 rounded-full cursor-pointer ${
                      micMuted ? 'bg-white text-black' : 'bg-[#262626] text-white'
                    }`}
                    title={micMuted ? 'Activar micro' : 'Silenciar micro'}
                  >
                    {micMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  </button>

                  <button
                    type="button"
                    onClick={toggleCamera}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-xs font-semibold cursor-pointer ${
                      sourceMode === 'screen'
                        ? facecamEnabled
                          ? 'bg-[#22C55E] text-white'
                          : 'bg-[#262626] hover:bg-[#363636] text-white'
                        : cameraOff
                        ? 'bg-white text-black'
                        : 'bg-[#262626] text-white'
                    }`}
                    title={
                      sourceMode === 'screen'
                        ? facecamEnabled
                          ? 'Quitar mi cámara de la pantalla'
                          : 'Poner mi cámara en una esquina'
                        : cameraOff
                        ? 'Encender cámara'
                        : 'Apagar cámara'
                    }
                  >
                    {sourceMode === 'screen' ? (
                      <>
                        {facecamEnabled ? (
                          <Video className="w-4 h-4" />
                        ) : (
                          <VideoOff className="w-4 h-4" />
                        )}
                        <span>{facecamEnabled ? 'Cámara ON' : '+ Cámara'}</span>
                      </>
                    ) : cameraOff ? (
                      <VideoOff className="w-4 h-4" />
                    ) : (
                      <Video className="w-4 h-4" />
                    )}
                  </button>

                  {sourceMode === 'screen' && facecamEnabled && (
                    <button
                      type="button"
                      onClick={cycleFacecamCorner}
                      className="inline-flex items-center gap-1 px-2.5 py-2 rounded-full bg-[#262626] hover:bg-[#363636] text-[11px] font-semibold text-white cursor-pointer"
                      title="Mover cámara de esquina"
                    >
                      <CornerDownRight className="w-3.5 h-3.5" />
                      <span>Esquina</span>
                    </button>
                  )}

                  {sourceMode === 'camera' && (
                    <button
                      type="button"
                      onClick={() => void handleFlipCamera()}
                      className="p-2.5 rounded-full bg-[#262626] text-white cursor-pointer"
                      title="Cambiar cámara"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  )}

                  {canShareScreen && (
                    <button
                      type="button"
                      onClick={() =>
                        void (sourceMode === 'screen'
                          ? stopScreenShareToCamera()
                          : startScreenShare())
                      }
                      className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-xs font-semibold cursor-pointer ${
                        sourceMode === 'screen'
                          ? 'bg-[#0095F6] text-white'
                          : 'bg-[#262626] hover:bg-[#363636] text-white'
                      }`}
                      title="Compartir pantalla para juegos o stream"
                    >
                      {sourceMode === 'screen' ? (
                        <>
                          <MonitorOff className="w-4 h-4" />
                          <span>Solo cámara</span>
                        </>
                      ) : (
                        <>
                          <Monitor className="w-4 h-4 text-[#0095F6]" />
                          <span>Compartir pantalla</span>
                        </>
                      )}
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  disabled={startingLive}
                  onClick={() => void handleGoLive()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#FF3040] to-[#E1306C] hover:opacity-95 disabled:opacity-50 text-xs font-bold text-white shadow-lg cursor-pointer"
                >
                  <Radio className="w-4 h-4" />
                  {startingLive ? 'Iniciando...' : 'Emitir en directo'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Live Interactive Overlay (Chat, Controls, Reactions) */}
        {phase === 'live' && (
          <div className="relative z-20 mt-auto p-3.5 space-y-2.5">
            {errorMsg && (
              <div className="px-3 py-1.5 rounded-lg bg-[#ED4956]/25 text-xs text-white max-w-md">
                {errorMsg}
              </div>
            )}

            {/* Floating Reactions Stage (Bottom Right) */}
            <div className="pointer-events-none absolute right-5 bottom-20 w-16 h-56 overflow-visible">
              {floatingReactions.map((r) => (
                <span
                  key={r.id}
                  style={{ right: `${12 + r.offsetX}px` }}
                  className="absolute bottom-0 text-2xl animate-live-float-up select-none"
                >
                  {r.emoji}
                </span>
              ))}
            </div>

            {/* Scrolling Live Comments */}
            <div className="max-h-44 overflow-y-auto no-scrollbar space-y-1.5 pr-12 max-w-md">
              {comments.map((c) => (
                <div key={c.id} className="flex items-start gap-2 text-xs drop-shadow">
                  <Avatar src={c.authorPhotoURL} username={c.authorUsername} size="xs" />
                  <div className="min-w-0 leading-snug">
                    {c.kind === 'system' ? (
                      <span className="text-white/80 italic">
                        <strong className="text-white not-italic">@{c.authorUsername}</strong>{' '}
                        {c.text}
                      </span>
                    ) : (
                      <p className="text-white break-words">
                        <span className="font-bold mr-1.5">@{c.authorUsername}</span>
                        <span className="text-white/95">{c.text}</span>
                      </p>
                    )}
                  </div>
                </div>
              ))}
              <div ref={commentsEndRef} />
            </div>

            {/* Host / Viewer Quick Media Strip */}
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 flex-wrap">
                {isHost ? (
                  <>
                    <button
                      type="button"
                      onClick={toggleMic}
                      className={`p-2 rounded-full backdrop-blur-md cursor-pointer ${
                        micMuted ? 'bg-white text-black' : 'bg-black/60 text-white border border-white/15'
                      }`}
                      title={micMuted ? 'Activar micro' : 'Silenciar micro'}
                    >
                      {micMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                    </button>

                    <button
                      type="button"
                      onClick={toggleCamera}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-semibold backdrop-blur-md cursor-pointer ${
                        sourceMode === 'screen'
                          ? facecamEnabled
                            ? 'bg-[#22C55E] text-white'
                            : 'bg-black/60 hover:bg-black/80 text-white border border-white/15'
                          : cameraOff
                          ? 'bg-white text-black'
                          : 'bg-black/60 text-white border border-white/15'
                      }`}
                      title={
                        sourceMode === 'screen'
                          ? facecamEnabled
                            ? 'Quitar cámara de la pantalla'
                            : 'Poner mi cámara encima'
                          : cameraOff
                          ? 'Encender cámara'
                          : 'Apagar cámara'
                      }
                    >
                      {sourceMode === 'screen' ? (
                        <>
                          {facecamEnabled ? (
                            <Video className="w-3.5 h-3.5" />
                          ) : (
                            <VideoOff className="w-3.5 h-3.5" />
                          )}
                          <span>{facecamEnabled ? 'Cámara ON' : '+ Cámara'}</span>
                        </>
                      ) : cameraOff ? (
                        <VideoOff className="w-4 h-4" />
                      ) : (
                        <Video className="w-4 h-4" />
                      )}
                    </button>

                    {sourceMode === 'screen' && facecamEnabled && (
                      <button
                        type="button"
                        onClick={cycleFacecamCorner}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-black/60 hover:bg-black/80 text-[11px] font-semibold text-white border border-white/15 backdrop-blur-md cursor-pointer"
                        title="Mover cámara de esquina"
                      >
                        <CornerDownRight className="w-3.5 h-3.5" />
                        <span>Esquina</span>
                      </button>
                    )}

                    {sourceMode === 'camera' && (
                      <button
                        type="button"
                        onClick={() => void handleFlipCamera()}
                        className="p-2 rounded-full bg-black/60 text-white border border-white/15 backdrop-blur-md cursor-pointer"
                        title="Cambiar cámara"
                      >
                        <RefreshCw className="w-4 h-4" />
                      </button>
                    )}

                    {canShareScreen && (
                      <button
                        type="button"
                        onClick={() =>
                          void (sourceMode === 'screen'
                            ? stopScreenShareToCamera()
                            : startScreenShare())
                        }
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold backdrop-blur-md cursor-pointer ${
                          sourceMode === 'screen'
                            ? 'bg-[#0095F6] text-white'
                            : 'bg-black/60 hover:bg-black/80 text-white border border-white/15'
                        }`}
                        title={
                          sourceMode === 'screen'
                            ? 'Dejar de compartir pantalla'
                            : 'Compartir pantalla / juego'
                        }
                      >
                        {sourceMode === 'screen' ? (
                          <>
                            <MonitorOff className="w-3.5 h-3.5" />
                            <span>Solo cámara</span>
                          </>
                        ) : (
                          <>
                            <Monitor className="w-3.5 h-3.5 text-[#0095F6]" />
                            <span>Compartir pantalla</span>
                          </>
                        )}
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={toggleViewerAudio}
                      className="p-2 rounded-full bg-black/60 text-white border border-white/15 backdrop-blur-md cursor-pointer"
                      title={viewerAudioMuted ? 'Activar sonido' : 'Silenciar'}
                    >
                      {viewerAudioMuted ? (
                        <VolumeX className="w-4 h-4 text-[#ED4956]" />
                      ) : (
                        <Volume2 className="w-4 h-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setFitContain((v) => !v)}
                      className="px-2.5 py-1.5 rounded-full bg-black/60 text-[11px] font-semibold text-white border border-white/15 backdrop-blur-md cursor-pointer"
                    >
                      {fitContain ? 'Ajustado' : 'Rellenar'}
                    </button>
                  </>
                )}
              </div>

              {/* Reaction Burst Buttons */}
              <div className="flex items-center gap-1.5">
                {REACTION_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => void handleSendReaction(emoji)}
                    className="w-9 h-9 rounded-full bg-black/60 hover:bg-black/80 border border-white/15 flex items-center justify-center text-base backdrop-blur-md cursor-pointer active:scale-125 transition-transform"
                    aria-label={`Enviar reacción ${emoji}`}
                  >
                    {emoji === '❤️' ? (
                      <Heart className="w-4 h-4 text-[#FF3040] fill-[#FF3040]" />
                    ) : (
                      emoji
                    )}
                  </button>
                ))}
              </div>
            </div>

            {/* Live Comment Input */}
            <form onSubmit={handleSendComment} className="flex items-center gap-2 max-w-lg">
              <input
                type="text"
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                maxLength={SCHEMA_LIMITS.liveCommentMax}
                placeholder="Comentar en el directo..."
                className="flex-1 h-10 px-4 rounded-full bg-black/65 border border-white/20 focus:border-white/50 text-xs text-white placeholder-white/60 outline-none backdrop-blur-md"
              />
              <button
                type="submit"
                disabled={!commentText.trim()}
                className="w-10 h-10 rounded-full bg-[#0095F6] hover:bg-[#1877F2] disabled:opacity-40 text-white flex items-center justify-center shrink-0 cursor-pointer"
                aria-label="Enviar comentario en directo"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
