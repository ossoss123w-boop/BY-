import { collection, doc, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  Check,
  CornerDownRight,
  Hand,
  Heart,
  LayoutGrid,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  MonitorOff,
  Pin,
  Radio,
  RefreshCw,
  Send,
  UserMinus,
  UserPlus,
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
  buildLiveStreamId,
  createLiveSession,
  deleteLiveStream,
  endLiveSession,
  hostUpdateLivePeerStage,
  joinLiveAsViewer,
  leaveLivePeer,
  sendLiveComment,
  setLiveStreamAnswer,
  updateLivePeerMediaState,
  updateLivePeerStage,
  updateLiveSessionHeartbeat,
  upsertLiveStreamOffer,
  addLiveStreamIceCandidate,
} from '../lib/socialService';
import type {
  LiveComment,
  LiveMediaMode,
  LivePeer,
  LiveSession,
  LiveStreamLink,
  Member,
} from '../types/social';
import { SCHEMA_LIMITS } from '../types/social';
import { Avatar } from './Avatar';

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:openrelay.metered.ca:80' },
    {
      urls: 'turn:openrelay.metered.ca:80',
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
    {
      urls: 'turn:openrelay.metered.ca:443',
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
    {
      urls: 'turn:openrelay.metered.ca:443?transport=tcp',
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
    {
      urls: 'turns:openrelay.metered.ca:443?transport=tcp',
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
  ],
  iceCandidatePoolSize: 4,
};

const REACTION_EMOJIS = ['❤️', '🔥', '😂', '👏'];
const MAX_STAGE_GUESTS = 7; // Host + up to 7 co-hosts = 8 broadcasters max
type FacecamCorner = 'br' | 'bl' | 'tr' | 'tl';
const CORNER_ORDER: FacecamCorner[] = ['br', 'bl', 'tr', 'tl'];

interface FloatingReaction {
  id: string;
  emoji: string;
  offsetX: number;
}

interface RemoteStreamEntry {
  stream: MediaStream;
  senderId: string;
  senderPeerId: string;
  senderUsername: string;
  senderPhotoURL: string;
}

interface StageTile {
  uid: string;
  peerId: string;
  username: string;
  photoURL: string;
  isHostTile: boolean;
  isSelf: boolean;
  stream: MediaStream | null;
  mediaMode: LiveMediaMode;
  micMuted: boolean;
  cameraOff: boolean;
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

interface StageTileVideoProps {
  tile: StageTile;
  facingMode: 'user' | 'environment';
  viewerAudioMuted: boolean;
  fitContain: boolean;
  isMultiStage: boolean;
  isPinned: boolean;
  canKick: boolean;
  onTogglePin: () => void;
  onKickGuest: () => void;
  onAutoplayBlocked: () => void;
}

function StageTileVideo({
  tile,
  facingMode,
  viewerAudioMuted,
  fitContain,
  isMultiStage,
  isPinned,
  canKick,
  onTogglePin,
  onKickGuest,
  onAutoplayBlocked,
}: StageTileVideoProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [hasVideoFrame, setHasVideoFrame] = useState(false);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (!tile.stream) {
      el.srcObject = null;
      setHasVideoFrame(false);
      return;
    }

    const playVideo = () => {
      const playPromise = el.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          if (!tile.isSelf && el) {
            el.muted = true;
            void el.play().catch(() => {});
            onAutoplayBlocked();
          }
        });
      }
    };

    el.srcObject = tile.stream;
    playVideo();

    const checkFrame = () => {
      if (el.videoWidth > 0 && el.videoHeight > 0) {
        setHasVideoFrame(true);
      }
    };
    const handleAddTrack = () => {
      playVideo();
      checkFrame();
    };

    checkFrame();
    el.addEventListener('loadedmetadata', checkFrame);
    el.addEventListener('loadeddata', checkFrame);
    el.addEventListener('canplay', checkFrame);
    el.addEventListener('playing', checkFrame);
    el.addEventListener('resize', checkFrame);
    tile.stream.addEventListener('addtrack', handleAddTrack);
    const framePoll = window.setInterval(() => {
      if (el.videoWidth > 0 && el.videoHeight > 0) {
        setHasVideoFrame(true);
      } else if (el.paused && tile.stream && tile.stream.getTracks().length > 0) {
        playVideo();
      }
    }, 500);

    return () => {
      window.clearInterval(framePoll);
      el.removeEventListener('loadedmetadata', checkFrame);
      el.removeEventListener('loadeddata', checkFrame);
      el.removeEventListener('canplay', checkFrame);
      el.removeEventListener('playing', checkFrame);
      el.removeEventListener('resize', checkFrame);
      tile.stream?.removeEventListener('addtrack', handleAddTrack);
    };
  }, [onAutoplayBlocked, tile.isSelf, tile.stream]);

  const showContain =
    tile.mediaMode === 'screen' || isPinned || fitContain;
  const mirrorSelfCam =
    tile.isSelf && tile.mediaMode === 'camera' && facingMode === 'user';
  const isExplicitCamOff = tile.cameraOff || tile.mediaMode === 'audio';
  const showAvatarOverlay =
    isExplicitCamOff ||
    !tile.stream ||
    (!hasVideoFrame && tile.mediaMode === 'camera');

  return (
    <div
      className={`relative w-full h-full overflow-hidden bg-[#0E0E0E] ${
        isMultiStage ? 'rounded-xl border border-white/15' : ''
      }`}
    >
      <video
        ref={videoRef}
        autoPlay
        muted={tile.isSelf || viewerAudioMuted}
        playsInline
        className={`w-full h-full ${
          showContain ? 'object-contain bg-black' : 'object-cover'
        } ${mirrorSelfCam ? 'scale-x-[-1]' : ''} ${
          tile.cameraOff && tile.mediaMode !== 'screen' ? 'opacity-0' : 'opacity-100'
        }`}
      />

      {showAvatarOverlay && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#121212] gap-2 p-3">
          <Avatar src={tile.photoURL} username={tile.username} size={isMultiStage ? 'lg' : 'xl'} />
          <p className="text-[11px] text-[#A8A8A8] text-center">
            {isExplicitCamOff
              ? 'Cámara apagada (audio)'
              : tile.stream
              ? 'Conectando vídeo...'
              : 'Conectando...'}
          </p>
        </div>
      )}

      {/* Tile Header Actions (Pin / Kick) */}
      {isMultiStage && (
        <div className="absolute top-2 right-2 z-20 flex items-center gap-1.5">
          <button
            type="button"
            onClick={onTogglePin}
            className={`p-1.5 rounded-full backdrop-blur-md cursor-pointer transition-colors ${
              isPinned
                ? 'bg-[#0095F6] text-white'
                : 'bg-black/65 hover:bg-black/85 text-white border border-white/15'
            }`}
            title={isPinned ? 'Quitar fijado' : 'Fijar en grande'}
          >
            <Pin className="w-3.5 h-3.5" />
          </button>
          {canKick && (
            <button
              type="button"
              onClick={onKickGuest}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-[#ED4956]/90 hover:bg-[#ED4956] text-[10px] font-bold text-white backdrop-blur-md cursor-pointer"
              title="Bajar del directo"
            >
              <UserMinus className="w-3 h-3" />
              <span>Bajar</span>
            </button>
          )}
        </div>
      )}

      {/* Participant Name & Status Badge */}
      {isMultiStage && (
        <div className="absolute bottom-2 left-2 z-20 flex items-center gap-1.5 px-2 py-1 rounded-full bg-black/70 border border-white/15 backdrop-blur-md max-w-[85%]">
          <Avatar src={tile.photoURL} username={tile.username} size="xs" />
          <span className="text-[11px] font-semibold text-white truncate">
            @{tile.username}
          </span>
          {tile.isHostTile && (
            <span className="px-1.5 py-0.5 rounded bg-[#FF3040] text-[9px] font-extrabold text-white uppercase">
              Host
            </span>
          )}
          {tile.mediaMode === 'screen' && (
            <Monitor className="w-3 h-3 text-[#0095F6] shrink-0" />
          )}
          {tile.micMuted && (
            <MicOff className="w-3 h-3 text-[#ED4956] shrink-0" />
          )}
        </div>
      )}
    </div>
  );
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

  // Local broadcaster controls (for Host AND on-stage Co-hosts)
  const [myPeerIdState, setMyPeerIdState] = useState<string | null>(
    isHost ? 'host' : null,
  );
  const [localPreviewStream, setLocalPreviewStream] = useState<MediaStream | null>(null);
  const [localMediaReady, setLocalMediaReady] = useState(false);
  const [sourceMode, setSourceMode] = useState<'camera' | 'screen'>('camera');
  const [facecamEnabled, setFacecamEnabled] = useState(false);
  const [facecamCorner, setFacecamCorner] = useState<FacecamCorner>('br');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [micMuted, setMicMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);

  // Remote playback & layout state
  const [remoteStreams, setRemoteStreams] = useState<Map<string, RemoteStreamEntry>>(
    () => new Map(),
  );
  const [viewerAudioMuted, setViewerAudioMuted] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [fitContain, setFitContain] = useState(false);
  const [pinnedUid, setPinnedUid] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Live stats & chat
  const [elapsedSec, setElapsedSec] = useState(0);
  const [peers, setPeers] = useState<LivePeer[]>([]);
  const [showViewersModal, setShowViewersModal] = useState(false);
  const [comments, setComments] = useState<LiveComment[]>([]);
  const [commentText, setCommentText] = useState('');
  const [floatingReactions, setFloatingReactions] = useState<FloatingReaction[]>([]);

  const modalStageRef = useRef<HTMLDivElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const facecamStreamRef = useRef<MediaStream | null>(null);
  const facecamCornerRef = useRef<FacecamCorner>('br');
  const facingModeRef = useRef<'user' | 'environment'>('user');
  const sourceModeRef = useRef<'camera' | 'screen'>('camera');
  const audioCtxRef = useRef<AudioContext | null>(null);
  const compositorTimerRef = useRef<number | null>(null);
  const compositorStreamRef = useRef<MediaStream | null>(null);
  const compositorVideosRef = useRef<{
    screenVid: HTMLVideoElement;
    camVid: HTMLVideoElement;
  } | null>(null);
  const commentsEndRef = useRef<HTMLDivElement | null>(null);

  const [joinAttempt, setJoinAttempt] = useState(0);
  const [connectingSlow, setConnectingSlow] = useState(false);
  const [meshRetryTick, setMeshRetryTick] = useState(0);
  const senderRetryCountsRef = useRef<Map<string, number>>(new Map());

  // Outgoing sender WebRTC connections keyed by pairKey (`${senderUid}__${receiverPeerId}`)
  const senderPcsRef = useRef<
    Map<
      string,
      {
        streamId: string;
        pc: RTCPeerConnection;
        answerApplied: boolean;
        streamDocReady: boolean;
        queuedLocalIce: RTCIceCandidateInit[];
        pendingIce: RTCIceCandidateInit[];
        addedIceIds: Set<string>;
        unsubIce?: () => void;
      }
    >
  >(new Map());

  // Incoming receiver WebRTC connections keyed by streamId (`${senderUid}__${receiverPeerId}`)
  const receiverPcsRef = useRef<
    Map<
      string,
      {
        pc: RTCPeerConnection;
        senderId: string;
        offerApplied: boolean;
        pendingIce: RTCIceCandidateInit[];
        addedIceIds: Set<string>;
        unsubIce?: () => void;
      }
    >
  >(new Map());

  const viewerPeerIdRef = useRef<string | null>(isHost ? 'host' : null);
  const activeLiveIdRef = useRef<string | null>(liveSession?.id || null);
  const currentMemberRef = useRef(currentMember);
  const phaseRef = useRef(phase);
  const seenReactionIdsRef = useRef<Set<string>>(new Set());
  const commentsHydratedRef = useRef(false);
  const stageAcquireLockRef = useRef(false);

  const canShareScreen =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getDisplayMedia);

  useEffect(() => {
    activeLiveIdRef.current = activeLiveId;
  }, [activeLiveId]);

  useEffect(() => {
    currentMemberRef.current = currentMember;
  }, [currentMember]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    facecamCornerRef.current = facecamCorner;
  }, [facecamCorner]);

  useEffect(() => {
    facingModeRef.current = facingMode;
  }, [facingMode]);

  useEffect(() => {
    sourceModeRef.current = sourceMode;
  }, [sourceMode]);

  const activePeers = useMemo(() => {
    const sorted = [...peers].sort(
      (a, b) =>
        (a.joinedAt?.toMillis?.() ?? 0) - (b.joinedAt?.toMillis?.() ?? 0),
    );
    const map = new Map<string, LivePeer>();
    for (const p of sorted) {
      if (p.status !== 'left') {
        map.set(p.viewerId, p);
      }
    }
    return Array.from(map.values());
  }, [peers]);

  const myPeer = useMemo(() => {
    if (isHost) return null;
    if (myPeerIdState) {
      const exact = peers.find((p) => p.id === myPeerIdState);
      if (exact) return exact;
    }
    return peers.find((p) => p.viewerId === currentMember.uid && p.status !== 'left') || null;
  }, [currentMember.uid, isHost, myPeerIdState, peers]);

  const onStageGuests = useMemo(
    () => activePeers.filter((p) => p.stageStatus === 'on_stage'),
    [activePeers],
  );
  const stageRequests = useMemo(
    () => activePeers.filter((p) => p.stageStatus === 'requested'),
    [activePeers],
  );
  const stageViewersOnly = useMemo(
    () => activePeers.filter((p) => p.stageStatus !== 'on_stage'),
    [activePeers],
  );

  const amIOnStage = isHost || myPeer?.stageStatus === 'on_stage';
  const amIBroadcasting =
    (isHost && phase === 'live') ||
    (!isHost && myPeer?.stageStatus === 'on_stage' && localMediaReady && phase !== 'ended');

  const currentLocalMediaMode: LiveMediaMode =
    sourceMode === 'screen' ? 'screen' : cameraOff ? 'audio' : 'camera';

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

  const stopLocalMediaOnly = useCallback(() => {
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
    setLocalPreviewStream(null);
    setLocalMediaReady(false);
    setFacecamEnabled(false);
    setSourceMode('camera');
  }, [cleanupAudioMixer, stopCompositor]);

  const stopOutgoingSenderPcs = useCallback(() => {
    const liveId = activeLiveIdRef.current;
    senderPcsRef.current.forEach((entry) => {
      entry.unsubIce?.();
      entry.pc.close();
      if (liveId) {
        void deleteLiveStream(liveId, entry.streamId);
      }
    });
    senderPcsRef.current.clear();
  }, []);

  const cleanupAllRtc = useCallback(() => {
    stopOutgoingSenderPcs();
    stopLocalMediaOnly();

    receiverPcsRef.current.forEach((entry) => {
      entry.unsubIce?.();
      entry.pc.close();
    });
    receiverPcsRef.current.clear();
    setRemoteStreams(new Map());

    if (activeLiveIdRef.current && viewerPeerIdRef.current && viewerPeerIdRef.current !== 'host') {
      void leaveLivePeer(activeLiveIdRef.current, viewerPeerIdRef.current);
      viewerPeerIdRef.current = null;
    }
  }, [stopLocalMediaOnly, stopOutgoingSenderPcs]);

  const pushStreamToPeers = useCallback(
    (stream: MediaStream, highBitrate = false) => {
      const newVideoTrack = stream.getVideoTracks()[0] || null;
      const newAudioTrack = stream.getAudioTracks()[0] || null;
      setLocalPreviewStream(stream);

      senderPcsRef.current.forEach(({ pc }) => {
        pc.getTransceivers().forEach((transceiver) => {
          const kind = transceiver.receiver.track.kind;
          const sender = transceiver.sender;
          if (kind === 'video') {
            void sender.replaceTrack(newVideoTrack).catch(() => {});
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
          } else if (kind === 'audio') {
            void sender.replaceTrack(newAudioTrack).catch(() => {});
          }
        });
      });
    },
    [],
  );

  // Sync own media state to Firestore so other tiles show MicMuted / CameraOff / Screen badges
  const syncMyMediaState = useCallback(
    (mode: LiveMediaMode, mutedVal: boolean, camOffVal: boolean) => {
      const liveId = activeLiveIdRef.current;
      if (!liveId) return;
      if (isHost && phase === 'live') {
        void updateLiveSessionHeartbeat(liveId, activePeers.length, {
          hostMediaMode: mode,
          hostMicMuted: mutedVal,
          hostCameraOff: camOffVal,
        });
      } else if (!isHost && viewerPeerIdRef.current && viewerPeerIdRef.current !== 'host') {
        void updateLivePeerMediaState({
          liveId,
          peerId: viewerPeerIdRef.current,
          mediaMode: mode,
          micMuted: mutedVal,
          cameraOff: camOffVal,
        });
      }
    },
    [activePeers.length, isHost, phase],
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

  // Acquire camera + microphone stream (with clean audio-only / empty fallback so PCs without cam can join stage & share screen)
  const acquireStageCamera = useCallback(
    async (mode: 'user' | 'environment', preferAudioOnly = false) => {
      setErrorMsg('');
      if (!navigator.mediaDevices?.getUserMedia) {
        const empty = new MediaStream();
        localStreamRef.current = empty;
        setCameraOff(true);
        setSourceMode('camera');
        setLocalMediaReady(true);
        pushStreamToPeers(empty, false);
        return empty;
      }

      if (!preferAudioOnly) {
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
          setLocalMediaReady(true);
          pushStreamToPeers(stream, false);
          syncMyMediaState(cameraOff ? 'audio' : 'camera', micMuted, cameraOff);

          if (oldLocal && oldLocal !== stream) {
            oldLocal.getTracks().forEach((t) => t.stop());
          }
          if (oldMic) {
            oldMic.getTracks().forEach((t) => t.stop());
          }
          return stream;
        } catch {
          // Fall through to audio-only
        }
      }

      try {
        const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true });
        stopCompositor();
        if (screenStreamRef.current) {
          screenStreamRef.current.getTracks().forEach((t) => t.stop());
          screenStreamRef.current = null;
        }
        if (facecamStreamRef.current) {
          facecamStreamRef.current.getTracks().forEach((t) => t.stop());
          facecamStreamRef.current = null;
        }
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
        setLocalMediaReady(true);
        pushStreamToPeers(audioOnly, false);
        syncMyMediaState('audio', micMuted, true);
        if (oldLocal && oldLocal !== audioOnly) {
          oldLocal.getTracks().forEach((t) => t.stop());
        }
        if (oldMic) {
          oldMic.getTracks().forEach((t) => t.stop());
        }
        return audioOnly;
      } catch {
        const empty = new MediaStream();
        localStreamRef.current = empty;
        setCameraOff(true);
        setMicMuted(true);
        setFacecamEnabled(false);
        setSourceMode('camera');
        setLocalMediaReady(true);
        pushStreamToPeers(empty, false);
        syncMyMediaState('audio', true, true);
        setErrorMsg(
          'Sin cámara/micro detectado: pulsa "Compartir pantalla" para enseñar tu pantalla.',
        );
        return empty;
      }
    },
    [cameraOff, cleanupAudioMixer, micMuted, pushStreamToPeers, stopCompositor, syncMyMediaState],
  );

  // Start screen sharing (works for BOTH Host AND any Co-host on stage!)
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

      if (localStreamRef.current) {
        localStreamRef.current.getVideoTracks().forEach((t) => t.stop());
      }

      setCameraOff(false);
      setSourceMode('screen');
      setFitContain(true);
      setLocalMediaReady(true);
      applyScreenOutputStream(displayStream, facecamStreamRef.current);
      syncMyMediaState('screen', micMuted, false);

      if (activeLiveIdRef.current && (phase === 'live' || !isHost)) {
        void sendLiveComment({
          liveId: activeLiveIdRef.current,
          author: currentMember,
          text: 'empezó a compartir pantalla 🎮',
          kind: 'system',
        });
      }

      screenVideoTrack.onended = () => {
        void (async () => {
          await acquireStageCamera(facingModeRef.current);
          if (activeLiveIdRef.current) {
            void sendLiveComment({
              liveId: activeLiveIdRef.current,
              author: currentMember,
              text: 'dejó de compartir pantalla',
              kind: 'system',
            });
          }
        })();
      };
    } catch {
      setErrorMsg('No se inició la captura de pantalla (cancelada o sin permiso).');
    }
  }, [
    acquireStageCamera,
    applyScreenOutputStream,
    canShareScreen,
    currentMember,
    isHost,
    micMuted,
    phase,
    syncMyMediaState,
  ]);

  const stopScreenShareToCamera = useCallback(async () => {
    await acquireStageCamera(facingModeRef.current);
    if (activeLiveIdRef.current && (phase === 'live' || !isHost)) {
      void sendLiveComment({
        liveId: activeLiveIdRef.current,
        author: currentMember,
        text: 'volvió a la cámara 📷',
        kind: 'system',
      });
    }
  }, [acquireStageCamera, currentMember, isHost, phase]);

  // Toggle optional Facecam PiP overlay while sharing screen (works for Host AND Co-hosts!)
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

  // Host acquires camera on mount
  useEffect(() => {
    if (!isHost) return;
    void acquireStageCamera(facingMode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHost]);

  // When a non-host becomes 'on_stage' (e.g., Host accepted their request), auto-acquire local stage stream
  useEffect(() => {
    if (isHost) return;
    if (myPeer?.stageStatus === 'on_stage') {
      if (!localMediaReady && !stageAcquireLockRef.current) {
        stageAcquireLockRef.current = true;
        void acquireStageCamera(facingModeRef.current).finally(() => {
          stageAcquireLockRef.current = false;
        });
      }
    } else if (myPeer && localMediaReady) {
      // Kicked or stepped down from stage
      stopOutgoingSenderPcs();
      stopLocalMediaOnly();
    }
  }, [
    acquireStageCamera,
    isHost,
    localMediaReady,
    myPeer,
    stopLocalMediaOnly,
    stopOutgoingSenderPcs,
  ]);

  // Live duration timer
  useEffect(() => {
    if (phase !== 'live') return;
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  // Fullscreen sync
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Subscribe to live session doc updates (host metadata + detect ended)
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

  // Subscribe to live comments & floating reactions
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

  // Slow connection timer for viewers waiting on stream
  useEffect(() => {
    if (isHost || phase !== 'connecting') {
      setConnectingSlow(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setConnectingSlow(true);
    }, 10_000);
    return () => window.clearTimeout(timer);
  }, [isHost, joinAttempt, phase]);

  // Viewer joins /lives/{liveId}/peers on mount to get myPeerId
  useEffect(() => {
    const liveId = liveSession?.id;
    const liveStatus = liveSession?.status;
    if (isHost || !liveId || liveStatus === 'ended') return;
    let cancelled = false;
    setErrorMsg('');
    setConnectingSlow(false);

    (async () => {
      try {
        const viewer = currentMemberRef.current;
        const peerId = await joinLiveAsViewer({
          liveId,
          viewer,
        });
        if (cancelled) {
          void leaveLivePeer(liveId, peerId);
          return;
        }
        viewerPeerIdRef.current = peerId;
        setMyPeerIdState(peerId);
        void sendLiveComment({
          liveId,
          author: viewer,
          text: 'se unió al directo',
          kind: 'system',
        });
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
            setErrorMsg(
              'Faltan permisos en Firestore. El creador debe publicar el firestore.rules nuevo en Firebase Console.',
            );
          } else {
            setErrorMsg('No se pudo entrar al directo. Pulsa Reintentar.');
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [currentMember.uid, isHost, joinAttempt, liveSession?.id, liveSession?.status]);

  // Subscribe to peers collection
  useEffect(() => {
    if (!activeLiveId) return;
    const unsubPeers = onSnapshot(
      query(
        collection(db, 'lives', activeLiveId, 'peers'),
        where('visibility', '==', 'circle'),
        limit(50),
      ),
      (snap) => {
        setPeers(snap.docs.map((d) => d.data() as LivePeer));
      },
      (err) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
          setErrorMsg(
            'Faltan permisos en Firestore (firestore.rules). Actualiza las reglas en Firebase Console.',
          );
        }
      },
    );
    return () => unsubPeers();
  }, [activeLiveId]);

  // Host periodic heartbeat + viewer count + media state sync
  useEffect(() => {
    if (!isHost || phase !== 'live' || !activeLiveId) return;
    void updateLiveSessionHeartbeat(activeLiveId, activePeers.length, {
      hostMediaMode: currentLocalMediaMode,
      hostMicMuted: micMuted,
      hostCameraOff: sourceMode === 'camera' && cameraOff,
    });
    const timer = window.setInterval(() => {
      void updateLiveSessionHeartbeat(activeLiveId, activePeers.length);
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [
    activeLiveId,
    activePeers.length,
    cameraOff,
    currentLocalMediaMode,
    isHost,
    micMuted,
    phase,
    sourceMode,
  ]);

  // OUTGOING BROADCASTER MESH: Whenever I am broadcasting (Host OR on-stage Co-host),
  // maintain 1-way WebRTC offers to EVERY other participant in the room.
  useEffect(() => {
    if (!activeLiveId || !amIBroadcasting || !myPeerIdState) {
      return;
    }

    const targets: Array<{ uid: string; peerId: string }> = [];
    for (const peer of activePeers) {
      if (peer.viewerId !== currentMember.uid) {
        targets.push({ uid: peer.viewerId, peerId: peer.id });
      }
    }
    if (!isHost && liveData?.hostId && liveData.hostId !== currentMember.uid) {
      targets.push({ uid: liveData.hostId, peerId: 'host' });
    }

    const activePairKeys = new Set<string>();
    const stream = localStreamRef.current;

    for (const target of targets) {
      const pairKey = buildLiveStreamId(currentMember.uid, target.peerId);
      activePairKeys.add(pairKey);

      if (!senderPcsRef.current.has(pairKey)) {
        const nonce = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
        const streamId = buildLiveStreamId(currentMember.uid, target.peerId, nonce);
        const pc = new RTCPeerConnection(RTC_CONFIG);

        const videoTrack = stream?.getVideoTracks()[0] || null;
        const audioTrack = stream?.getAudioTracks()[0] || null;

        if (videoTrack && stream) {
          const sender = pc.addTrack(videoTrack, stream);
          try {
            const params = sender.getParameters();
            if (!params.encodings || params.encodings.length === 0) {
              params.encodings = [{}];
            }
            params.encodings[0].maxBitrate =
              sourceModeRef.current === 'screen' ? 2_800_000 : 1_200_000;
            void sender.setParameters(params).catch(() => {});
          } catch {
            // Ignore bitrate tuning
          }
        } else {
          pc.addTransceiver('video', { direction: 'sendonly' });
        }

        if (audioTrack && stream) {
          pc.addTrack(audioTrack, stream);
        } else {
          pc.addTransceiver('audio', { direction: 'sendonly' });
        }

        const entry = {
          streamId,
          pc,
          answerApplied: false,
          streamDocReady: false,
          queuedLocalIce: [] as RTCIceCandidateInit[],
          pendingIce: [] as RTCIceCandidateInit[],
          addedIceIds: new Set<string>(),
          unsubIce: undefined as (() => void) | undefined,
        };
        senderPcsRef.current.set(pairKey, entry);

        pc.onicecandidate = (event) => {
          if (!event.candidate) return;
          const candInit = event.candidate.toJSON();
          if (!entry.streamDocReady) {
            entry.queuedLocalIce.push(candInit);
            return;
          }
          void addLiveStreamIceCandidate({
            liveId: activeLiveId,
            streamId,
            role: 'sender',
            senderId: currentMember.uid,
            candidateJson: JSON.stringify(candInit),
          });
        };

        const scheduleSenderRecover = () => {
          entry.unsubIce?.();
          pc.close();
          if (senderPcsRef.current.get(pairKey) === entry) {
            senderPcsRef.current.delete(pairKey);
            void deleteLiveStream(activeLiveId, streamId);
            const attempts = senderRetryCountsRef.current.get(pairKey) || 0;
            if (attempts < 4) {
              senderRetryCountsRef.current.set(pairKey, attempts + 1);
              window.setTimeout(() => {
                setMeshRetryTick((t) => t + 1);
              }, 1200 + attempts * 800);
            }
          }
        };

        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'connected') {
            senderRetryCountsRef.current.set(pairKey, 0);
          } else if (pc.connectionState === 'closed' || pc.connectionState === 'failed') {
            scheduleSenderRecover();
          }
        };

        pc.oniceconnectionstatechange = () => {
          if (pc.iceConnectionState === 'failed') {
            scheduleSenderRecover();
          }
        };

        void (async () => {
          try {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            await upsertLiveStreamOffer({
              liveId: activeLiveId,
              streamId,
              sender: currentMemberRef.current,
              senderPeerId: myPeerIdState,
              receiverId: target.uid,
              receiverPeerId: target.peerId,
              offerSdp: JSON.stringify(offer),
            });

            if (pc.signalingState === 'closed' || senderPcsRef.current.get(pairKey) !== entry) {
              return;
            }

            // Stream document now exists in Firestore: flush queued ICE and attach receiverCandidates listener
            entry.streamDocReady = true;
            const buffered = entry.queuedLocalIce.splice(0, entry.queuedLocalIce.length);
            for (const cand of buffered) {
              void addLiveStreamIceCandidate({
                liveId: activeLiveId,
                streamId,
                role: 'sender',
                senderId: currentMember.uid,
                candidateJson: JSON.stringify(cand),
              });
            }

            entry.unsubIce = onSnapshot(
              collection(db, 'lives', activeLiveId, 'streams', streamId, 'receiverCandidates'),
              async (iceSnap) => {
                for (const d of iceSnap.docs) {
                  if (entry.addedIceIds.has(d.id)) continue;
                  entry.addedIceIds.add(d.id);
                  const raw = d.data() as { candidate: string };
                  try {
                    const parsed = JSON.parse(raw.candidate) as RTCIceCandidateInit;
                    if (pc.remoteDescription) {
                      await pc.addIceCandidate(new RTCIceCandidate(parsed));
                    } else {
                      entry.pendingIce.push(parsed);
                    }
                  } catch {
                    // Ignore malformed ICE
                  }
                }
              },
              () => {
                // Ignore transient ICE listener error after stream cleanup
              },
            );
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
              setErrorMsg(
                'Publica el nuevo firestore.rules en Firebase Console para que puedan entrar al directo.',
              );
            }
          }
        })();
      }
    }

    // Close & clean up streams for peers that left
    senderPcsRef.current.forEach((entry, pairKey) => {
      if (!activePairKeys.has(pairKey)) {
        entry.unsubIce?.();
        entry.pc.close();
        senderPcsRef.current.delete(pairKey);
        void deleteLiveStream(activeLiveId, entry.streamId);
      }
    });
  }, [
    activeLiveId,
    activePeers,
    amIBroadcasting,
    currentMember.uid,
    isHost,
    liveData?.hostId,
    meshRetryTick,
    myPeerIdState,
  ]);

  // UNIFIED SIGNALING LISTENER (`/lives/{liveId}/streams`):
  // Handles BOTH answers to our outgoing offers AND incoming offers from Host & Co-hosts!
  useEffect(() => {
    if (!activeLiveId || !myPeerIdState) return;

    const unsubStreams = onSnapshot(
      query(
        collection(db, 'lives', activeLiveId, 'streams'),
        where('participants', 'array-contains', currentMember.uid),
        limit(80),
      ),
      (snap) => {
        if (phaseRef.current === 'ended') return;
        const activeIncomingIds = new Set<string>();

        for (const d of snap.docs) {
          const link = d.data() as LiveStreamLink;

          // 1. Outgoing stream: apply receiver's answerSdp
          if (link.senderId === currentMember.uid && link.senderPeerId === myPeerIdState) {
            let senderEntry: {
              streamId: string;
              pc: RTCPeerConnection;
              answerApplied: boolean;
              pendingIce: RTCIceCandidateInit[];
            } | undefined;
            for (const entry of senderPcsRef.current.values()) {
              if (entry.streamId === link.id) {
                senderEntry = entry;
                break;
              }
            }
            if (senderEntry && link.answerSdp && !senderEntry.answerApplied) {
              senderEntry.answerApplied = true;
              void (async () => {
                try {
                  const answerDesc = JSON.parse(link.answerSdp) as RTCSessionDescriptionInit;
                  await senderEntry.pc.setRemoteDescription(
                    new RTCSessionDescription(answerDesc),
                  );
                  for (const ice of senderEntry.pendingIce) {
                    await senderEntry.pc.addIceCandidate(new RTCIceCandidate(ice));
                  }
                  senderEntry.pendingIce = [];
                } catch {
                  // Ignore SDP race
                }
              })();
            }
            continue;
          }

          // 2. Incoming stream addressed to my exact peer session
          if (link.receiverId === currentMember.uid && link.receiverPeerId === myPeerIdState) {
            activeIncomingIds.add(link.id);

            let recvEntry = receiverPcsRef.current.get(link.id);
            if (!recvEntry) {
              const pc = new RTCPeerConnection(RTC_CONFIG);
              const remoteStream = new MediaStream();

              const createdEntry = {
                pc,
                senderId: link.senderId,
                offerApplied: false,
                pendingIce: [] as RTCIceCandidateInit[],
                addedIceIds: new Set<string>(),
                unsubIce: undefined as (() => void) | undefined,
              };
              receiverPcsRef.current.set(link.id, createdEntry);
              recvEntry = createdEntry;

              pc.ontrack = (event) => {
                const tracks = event.streams[0]?.getTracks() || [event.track];
                tracks.forEach((t) => {
                  if (!remoteStream.getTracks().some((ex) => ex.id === t.id)) {
                    remoteStream.addTrack(t);
                  }
                });
                setRemoteStreams((prev) => {
                  const next = new Map(prev);
                  next.set(link.senderId, {
                    stream: remoteStream,
                    senderId: link.senderId,
                    senderPeerId: link.senderPeerId,
                    senderUsername: link.senderUsername,
                    senderPhotoURL: link.senderPhotoURL,
                  });
                  return next;
                });
                if (!isHost) {
                  setPhase((p) => (p === 'connecting' ? 'live' : p));
                }
              };

              pc.onconnectionstatechange = () => {
                if (pc.connectionState === 'connected' && !isHost) {
                  setPhase((p) => (p === 'connecting' ? 'live' : p));
                }
              };

              pc.onicecandidate = (event) => {
                if (event.candidate) {
                  void addLiveStreamIceCandidate({
                    liveId: activeLiveId,
                    streamId: link.id,
                    role: 'receiver',
                    senderId: currentMember.uid,
                    candidateJson: JSON.stringify(event.candidate.toJSON()),
                  });
                }
              };

              createdEntry.unsubIce = onSnapshot(
                collection(db, 'lives', activeLiveId, 'streams', link.id, 'senderCandidates'),
                async (iceSnap) => {
                  for (const candDoc of iceSnap.docs) {
                    if (createdEntry.addedIceIds.has(candDoc.id)) continue;
                    createdEntry.addedIceIds.add(candDoc.id);
                    const raw = candDoc.data() as { candidate: string };
                    try {
                      const parsed = JSON.parse(raw.candidate) as RTCIceCandidateInit;
                      if (pc.remoteDescription) {
                        await pc.addIceCandidate(new RTCIceCandidate(parsed));
                      } else {
                        createdEntry.pendingIce.push(parsed);
                      }
                    } catch {
                      // Ignore malformed ICE
                    }
                  }
                },
                () => {
                  // Ignore transient ICE listener error after cleanup
                },
              );
            }

            if (link.offerSdp && !recvEntry.offerApplied) {
              recvEntry.offerApplied = true;
              const targetEntry = recvEntry;
              void (async () => {
                try {
                  const offerDesc = JSON.parse(link.offerSdp) as RTCSessionDescriptionInit;
                  await targetEntry.pc.setRemoteDescription(
                    new RTCSessionDescription(offerDesc),
                  );
                  for (const ice of targetEntry.pendingIce) {
                    await targetEntry.pc.addIceCandidate(new RTCIceCandidate(ice));
                  }
                  targetEntry.pendingIce = [];
                  const answer = await targetEntry.pc.createAnswer();
                  await targetEntry.pc.setLocalDescription(answer);
                  await setLiveStreamAnswer({
                    liveId: activeLiveId,
                    streamId: link.id,
                    answerSdp: JSON.stringify(answer),
                  });
                  if (!isHost) {
                    setPhase((p) => (p === 'connecting' ? 'live' : p));
                  }
                } catch {
                  // Allow retry if signaling snapshot updates
                  targetEntry.offerApplied = false;
                }
              })();
            }
          }
        }

        // Remove stale incoming connections whose stream doc was deleted (e.g. guest stepped down)
        receiverPcsRef.current.forEach((entry, sid) => {
          if (!activeIncomingIds.has(sid)) {
            entry.unsubIce?.();
            entry.pc.close();
            receiverPcsRef.current.delete(sid);
            setRemoteStreams((prev) => {
              if (!prev.has(entry.senderId)) return prev;
              const next = new Map(prev);
              next.delete(entry.senderId);
              return next;
            });
          }
        });
      },
      (err) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
          setErrorMsg(
            'Faltan permisos en Firestore (firestore.rules). El creador debe publicar las reglas nuevas en Firebase Console.',
          );
        } else {
          setErrorMsg('Error conectando con el directo. Pulsa Reintentar.');
        }
      },
    );

    return () => unsubStreams();
  }, [activeLiveId, currentMember.uid, isHost, myPeerIdState]);

  // Global unmount cleanup
  useEffect(() => {
    const handleUnload = () => {
      if (isHost && activeLiveIdRef.current) {
        void endLiveSession(activeLiveIdRef.current);
      } else if (
        activeLiveIdRef.current &&
        viewerPeerIdRef.current &&
        viewerPeerIdRef.current !== 'host'
      ) {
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
      await acquireStageCamera(facingMode);
    }

    setStartingLive(true);
    setErrorMsg('');
    try {
      const liveId = await createLiveSession({
        host: currentMember,
        title: titleInput,
        hostMediaMode: currentLocalMediaMode,
        hostMicMuted: micMuted,
        hostCameraOff: sourceMode === 'camera' && cameraOff,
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
          'Falta publicar las reglas nuevas de firestore.rules en Firebase Console (Firestore → Reglas).',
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
    await acquireStageCamera(next);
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
    syncMyMediaState(currentLocalMediaMode, next, sourceMode === 'camera' && cameraOff);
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
    syncMyMediaState(next ? 'audio' : 'camera', micMuted, next);
  };

  // Stage actions: Viewer request / Guest join / Step down / Host accept & kick
  const handleRequestToJoinStage = async () => {
    if (!activeLiveId || !myPeerIdState || isHost) return;
    if (myPeer?.stageStatus === 'requested') {
      await updateLivePeerStage({
        liveId: activeLiveId,
        peerId: myPeerIdState,
        stageStatus: 'viewer',
      });
      return;
    }
    await updateLivePeerStage({
      liveId: activeLiveId,
      peerId: myPeerIdState,
      stageStatus: 'requested',
    });
    void sendLiveComment({
      liveId: activeLiveId,
      author: currentMember,
      text: 'pidió subir al directo 🙋',
      kind: 'system',
    });
  };

  const handleAcceptInviteToStage = async (audioOnly = false) => {
    if (!activeLiveId || !myPeerIdState) return;
    stageAcquireLockRef.current = true;
    try {
      await acquireStageCamera(facingModeRef.current, audioOnly);
      await updateLivePeerStage({
        liveId: activeLiveId,
        peerId: myPeerIdState,
        stageStatus: 'on_stage',
        mediaMode: audioOnly ? 'audio' : 'camera',
        micMuted: false,
        cameraOff: audioOnly,
      });
      void sendLiveComment({
        liveId: activeLiveId,
        author: currentMember,
        text: 'subió al directo 🎥',
        kind: 'system',
      });
    } finally {
      stageAcquireLockRef.current = false;
    }
  };

  const handleDeclineInviteToStage = async () => {
    if (!activeLiveId || !myPeerIdState) return;
    await updateLivePeerStage({
      liveId: activeLiveId,
      peerId: myPeerIdState,
      stageStatus: 'viewer',
    });
  };

  const handleLeaveStageToViewer = async () => {
    if (!activeLiveId || !myPeerIdState || isHost) return;
    stopOutgoingSenderPcs();
    stopLocalMediaOnly();
    await updateLivePeerStage({
      liveId: activeLiveId,
      peerId: myPeerIdState,
      stageStatus: 'viewer',
      mediaMode: 'camera',
      micMuted: false,
      cameraOff: false,
    });
    void sendLiveComment({
      liveId: activeLiveId,
      author: currentMember,
      text: 'bajó del escenario',
      kind: 'system',
    });
  };

  const handleHostAcceptPeer = async (peer: LivePeer) => {
    if (!activeLiveId || !isHost) return;
    if (onStageGuests.length >= MAX_STAGE_GUESTS) {
      setErrorMsg(`Máximo ${MAX_STAGE_GUESTS} invitados simultáneos en el directo.`);
      return;
    }
    await hostUpdateLivePeerStage({
      liveId: activeLiveId,
      peerId: peer.id,
      stageStatus: 'on_stage',
    });
    void sendLiveComment({
      liveId: activeLiveId,
      author: currentMember,
      text: `subió a @${peer.viewerUsername} al directo 🎥`,
      kind: 'system',
    });
  };

  const handleHostInvitePeer = async (peer: LivePeer) => {
    if (!activeLiveId || !isHost) return;
    if (onStageGuests.length >= MAX_STAGE_GUESTS) {
      setErrorMsg(`Máximo ${MAX_STAGE_GUESTS} invitados simultáneos en el directo.`);
      return;
    }
    await hostUpdateLivePeerStage({
      liveId: activeLiveId,
      peerId: peer.id,
      stageStatus: 'invited',
    });
  };

  const handleHostRemoveFromStage = async (peer: LivePeer) => {
    if (!activeLiveId || !isHost) return;
    await hostUpdateLivePeerStage({
      liveId: activeLiveId,
      peerId: peer.id,
      stageStatus: 'viewer',
    });
  };

  const toggleViewerAudio = () => {
    setViewerAudioMuted((prev) => !prev);
    setAutoplayBlocked(false);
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

  const handleAutoplayBlocked = useCallback(() => {
    setViewerAudioMuted(true);
    setAutoplayBlocked(true);
  }, []);

  const hostUsername = liveData?.hostUsername || currentMember.username;
  const hostPhotoURL = liveData?.hostPhotoURL || currentMember.photoURL;
  const hostUid = liveData?.hostId || currentMember.uid;
  const displayTitle = liveData?.title || titleInput;

  // Assemble all visible stage tiles (Host + all accepted on_stage guests)
  const stageTiles: StageTile[] = useMemo(() => {
    const tiles: StageTile[] = [
      {
        uid: hostUid,
        peerId: 'host',
        username: hostUsername,
        photoURL: hostPhotoURL,
        isHostTile: true,
        isSelf: isHost,
        stream: isHost ? localPreviewStream : remoteStreams.get(hostUid)?.stream || null,
        mediaMode: isHost
          ? sourceMode === 'screen'
            ? 'screen'
            : cameraOff
            ? 'audio'
            : 'camera'
          : liveData?.hostMediaMode || 'camera',
        micMuted: isHost ? micMuted : Boolean(liveData?.hostMicMuted),
        cameraOff: isHost
          ? sourceMode === 'camera' && cameraOff
          : Boolean(liveData?.hostCameraOff),
      },
    ];

    for (const guest of onStageGuests) {
      const isSelfGuest = !isHost && guest.viewerId === currentMember.uid;
      tiles.push({
        uid: guest.viewerId,
        peerId: guest.id,
        username: guest.viewerUsername,
        photoURL: guest.viewerPhotoURL,
        isHostTile: false,
        isSelf: isSelfGuest,
        stream: isSelfGuest
          ? localPreviewStream
          : remoteStreams.get(guest.viewerId)?.stream || null,
        mediaMode: isSelfGuest
          ? sourceMode === 'screen'
            ? 'screen'
            : cameraOff
            ? 'audio'
            : 'camera'
          : guest.mediaMode || 'camera',
        micMuted: isSelfGuest ? micMuted : Boolean(guest.micMuted),
        cameraOff: isSelfGuest
          ? sourceMode === 'camera' && cameraOff
          : Boolean(guest.cameraOff),
      });
    }
    return tiles;
  }, [
    cameraOff,
    currentMember.uid,
    hostPhotoURL,
    hostUid,
    hostUsername,
    isHost,
    liveData?.hostCameraOff,
    liveData?.hostMediaMode,
    liveData?.hostMicMuted,
    localPreviewStream,
    micMuted,
    onStageGuests,
    remoteStreams,
    sourceMode,
  ]);

  const anyScreenSharing = stageTiles.some((t) => t.mediaMode === 'screen');
  const activeSpotlightUid =
    stageTiles.length > 1
      ? pinnedUid && stageTiles.some((t) => t.uid === pinnedUid)
        ? pinnedUid
        : stageTiles.find((t) => t.mediaMode === 'screen')?.uid || null
      : null;

  const spotlightTile = activeSpotlightUid
    ? stageTiles.find((t) => t.uid === activeSpotlightUid) || null
    : null;
  const stripTiles = spotlightTile
    ? stageTiles.filter((t) => t.uid !== spotlightTile.uid)
    : [];

  const widescreenMode =
    anyScreenSharing ||
    sourceMode === 'screen' ||
    stageTiles.length >= 2 ||
    Boolean(spotlightTile);

  return (
    <div className="fixed inset-0 z-50 bg-black/95 flex items-center justify-center sm:p-4">
      <div
        ref={modalStageRef}
        className={`relative w-full h-full sm:rounded-2xl overflow-hidden bg-black sm:border sm:border-[#262626] flex flex-col transition-all duration-300 ${
          isFullscreen
            ? 'max-w-none max-h-none rounded-none border-0'
            : widescreenMode
            ? 'sm:max-w-5xl sm:h-[88vh]'
            : 'sm:max-w-[440px] sm:max-h-[820px]'
        }`}
      >
        {/* Multi-Guest / Single Video Stage Layer */}
        <div className="absolute inset-0 bg-black flex flex-col">
          {stageTiles.length === 1 ? (
            <StageTileVideo
              tile={stageTiles[0]}
              facingMode={facingMode}
              viewerAudioMuted={viewerAudioMuted}
              fitContain={fitContain}
              isMultiStage={false}
              isPinned={false}
              canKick={false}
              onTogglePin={() => {}}
              onKickGuest={() => {}}
              onAutoplayBlocked={handleAutoplayBlocked}
            />
          ) : spotlightTile ? (
            <div className="w-full h-full flex flex-col gap-2 p-2 pt-14 pb-36 sm:pb-32">
              <div className="flex-1 min-h-0">
                <StageTileVideo
                  tile={spotlightTile}
                  facingMode={facingMode}
                  viewerAudioMuted={viewerAudioMuted}
                  fitContain={true}
                  isMultiStage={true}
                  isPinned={true}
                  canKick={isHost && !spotlightTile.isHostTile}
                  onTogglePin={() => setPinnedUid(null)}
                  onKickGuest={() => {
                    const g = onStageGuests.find((p) => p.viewerId === spotlightTile.uid);
                    if (g) void handleHostRemoveFromStage(g);
                  }}
                  onAutoplayBlocked={handleAutoplayBlocked}
                />
              </div>
              <div className="h-28 sm:h-36 flex items-stretch gap-2 overflow-x-auto no-scrollbar shrink-0">
                {stripTiles.map((tile) => (
                  <div key={tile.uid} className="w-36 sm:w-48 h-full shrink-0">
                    <StageTileVideo
                      tile={tile}
                      facingMode={facingMode}
                      viewerAudioMuted={viewerAudioMuted}
                      fitContain={fitContain}
                      isMultiStage={true}
                      isPinned={false}
                      canKick={isHost && !tile.isHostTile}
                      onTogglePin={() => setPinnedUid(tile.uid)}
                      onKickGuest={() => {
                        const g = onStageGuests.find((p) => p.viewerId === tile.uid);
                        if (g) void handleHostRemoveFromStage(g);
                      }}
                      onAutoplayBlocked={handleAutoplayBlocked}
                    />
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div
              className={`w-full h-full grid gap-2 p-2 pt-14 pb-36 sm:pb-32 ${
                stageTiles.length === 2
                  ? 'grid-cols-1 sm:grid-cols-2'
                  : stageTiles.length <= 4
                  ? 'grid-cols-2'
                  : 'grid-cols-2 sm:grid-cols-3'
              }`}
            >
              {stageTiles.map((tile) => (
                <div key={tile.uid} className="min-h-0 h-full">
                  <StageTileVideo
                    tile={tile}
                    facingMode={facingMode}
                    viewerAudioMuted={viewerAudioMuted}
                    fitContain={fitContain}
                    isMultiStage={true}
                    isPinned={false}
                    canKick={isHost && !tile.isHostTile}
                    onTogglePin={() => setPinnedUid(tile.uid)}
                    onKickGuest={() => {
                      const g = onStageGuests.find((p) => p.viewerId === tile.uid);
                      if (g) void handleHostRemoveFromStage(g);
                    }}
                    onAutoplayBlocked={handleAutoplayBlocked}
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Connecting overlay for initial viewer join */}
        {!isHost && phase === 'connecting' && remoteStreams.size === 0 && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/90 gap-4 p-6 text-center z-20">
            <div className="relative">
              <span className="absolute -inset-3 rounded-full border-2 border-[#FF3040] animate-ping" />
              <Avatar src={hostPhotoURL} username={hostUsername} size="xl" />
            </div>
            <div className="space-y-1.5 max-w-sm">
              <p className="text-sm font-semibold text-white">
                {errorMsg
                  ? 'No se pudo conectar al directo'
                  : `Conectando al directo de @${hostUsername}...`}
              </p>
              <p className="text-xs text-[#A8A8A8]">
                {errorMsg
                  ? errorMsg
                  : connectingSlow
                  ? 'Está tardando más de lo normal. Asegúrate de que el directo siga activo o pulsa Reintentar.'
                  : 'Estableciendo vídeo y audio en tiempo real'}
              </p>
            </div>
            {(errorMsg || connectingSlow) && (
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    cleanupAllRtc();
                    setMyPeerIdState(null);
                    setJoinAttempt((a) => a + 1);
                  }}
                  className="px-4 py-2 rounded-xl bg-[#0095F6] hover:bg-[#1877F2] text-xs font-semibold text-white cursor-pointer"
                >
                  Reintentar
                </button>
                <button
                  type="button"
                  onClick={() => void handleEndOrClose()}
                  className="px-4 py-2 rounded-xl bg-[#262626] hover:bg-[#363636] text-xs font-semibold text-white cursor-pointer"
                >
                  Salir
                </button>
              </div>
            )}
          </div>
        )}

        {/* Ended overlay */}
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

        {/* Viewer invited-to-stage prompt */}
        {!isHost && phase === 'live' && myPeer?.stageStatus === 'invited' && (
          <div className="relative z-30 mx-auto mt-16 p-4 rounded-2xl bg-[#161616]/95 border border-[#0095F6] shadow-2xl max-w-sm w-[92%] space-y-3 backdrop-blur-md">
            <div className="flex items-center gap-3">
              <Avatar src={hostPhotoURL} username={hostUsername} size="md" />
              <div className="min-w-0">
                <p className="text-sm font-bold text-white">
                  @{hostUsername} te invita al directo
                </p>
                <p className="text-xs text-[#A8A8A8]">
                  Puedes salir con tu cámara, micro o compartir tu pantalla.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleAcceptInviteToStage(false)}
                className="flex-1 px-3 py-2 rounded-xl bg-[#0095F6] hover:bg-[#1877F2] text-xs font-bold text-white cursor-pointer"
              >
                Subir con cámara
              </button>
              <button
                type="button"
                onClick={() => void handleAcceptInviteToStage(true)}
                className="px-3 py-2 rounded-xl bg-[#262626] hover:bg-[#363636] text-xs font-semibold text-white cursor-pointer"
              >
                Solo audio / pantalla
              </button>
              <button
                type="button"
                onClick={() => void handleDeclineInviteToStage()}
                className="px-3 py-2 rounded-xl bg-transparent border border-[#363636] text-xs text-[#A8A8A8] hover:text-white cursor-pointer"
              >
                No
              </button>
            </div>
          </div>
        )}

        {/* Tap to Unmute Overlay */}
        {!isHost && autoplayBlocked && phase === 'live' && (
          <button
            type="button"
            onClick={toggleViewerAudio}
            className="absolute top-16 left-1/2 -translate-x-1/2 z-30 px-4 py-2 rounded-full bg-black/75 border border-white/25 text-xs font-semibold text-white flex items-center gap-2 backdrop-blur-md cursor-pointer"
          >
            <Volume2 className="w-4 h-4 text-[#0095F6]" />
            Pulsa aquí para activar sonido
          </button>
        )}

        {/* Top & Bottom Scrim Gradients */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/80 via-black/35 to-transparent z-10" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-black/90 via-black/45 to-transparent z-10" />

        {/* Top Header */}
        <div className="relative z-20 p-3 flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (phase !== 'live') onOpenProfile(hostUid);
              }}
              className="flex items-center gap-2 min-w-0 cursor-pointer"
            >
              <Avatar src={hostPhotoURL} username={hostUsername} size="sm" />
              <div className="text-left min-w-0">
                <p className="text-xs font-bold text-white truncate drop-shadow">
                  @{hostUsername}
                  {onStageGuests.length > 0 && (
                    <span className="text-white/75 font-normal">
                      {' '}
                      +{onStageGuests.length} en directo
                    </span>
                  )}
                </p>
                {displayTitle && phase === 'live' && (
                  <p className="text-[11px] text-white/85 truncate max-w-[160px] sm:max-w-xs drop-shadow">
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
                  className="relative inline-flex items-center gap-1 px-2 py-1 rounded-md bg-black/65 border border-white/15 text-[11px] font-semibold text-white backdrop-blur-sm cursor-pointer"
                  title="Ver espectadores e invitados"
                >
                  <Users className="w-3.5 h-3.5" />
                  <span className="tabular-nums">{activePeers.length}</span>
                  {isHost && stageRequests.length > 0 && (
                    <span className="w-2 h-2 rounded-full bg-[#22C55E] animate-ping" />
                  )}
                </button>
              </>
            )}

            {stageTiles.length > 1 && spotlightTile && (
              <button
                type="button"
                onClick={() => setPinnedUid(null)}
                className="p-1.5 rounded-full bg-black/60 hover:bg-black/80 text-white cursor-pointer"
                title="Vista cuadrícula"
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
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

        {/* Host Instant Stage Join Requests Banner */}
        {isHost && phase === 'live' && stageRequests.length > 0 && (
          <div className="relative z-30 mx-3.5 mt-1 space-y-1.5 max-w-sm">
            {stageRequests.map((req) => (
              <div
                key={req.id}
                className="px-3 py-2 rounded-xl bg-black/85 border border-[#22C55E]/50 backdrop-blur-md flex items-center justify-between gap-2 shadow-lg"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Avatar src={req.viewerPhotoURL} username={req.viewerUsername} size="xs" />
                  <p className="text-xs text-white truncate">
                    <strong>@{req.viewerUsername}</strong> quiere subir
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleHostAcceptPeer(req)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[11px] font-bold text-white cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Subir
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleHostRemoveFromStage(req)}
                    className="p-1 rounded-lg bg-[#262626] hover:bg-[#363636] text-[#A8A8A8] hover:text-white cursor-pointer"
                    aria-label="Rechazar"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Viewers & Multi-Guest Stage Manager Popover */}
        {showViewersModal && (
          <div className="relative z-30 mx-3.5 mt-1 p-3.5 rounded-xl bg-black/90 border border-[#262626] backdrop-blur-md space-y-3 max-h-72 overflow-y-auto max-w-xs shadow-2xl">
            <div className="flex items-center justify-between text-xs font-semibold text-white">
              <span className="flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-[#0095F6]" />
                Personas en el directo ({activePeers.length})
              </span>
              <button
                type="button"
                onClick={() => setShowViewersModal(false)}
                className="text-[#A8A8A8] hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {onStageGuests.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#22C55E]">
                  En directo contigo ({onStageGuests.length}/{MAX_STAGE_GUESTS})
                </p>
                {onStageGuests.map((g) => (
                  <div key={g.id} className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Avatar src={g.viewerPhotoURL} username={g.viewerUsername} size="xs" />
                      <span className="text-xs text-white truncate">@{g.viewerUsername}</span>
                    </div>
                    {isHost && (
                      <button
                        type="button"
                        onClick={() => void handleHostRemoveFromStage(g)}
                        className="px-2 py-0.5 rounded bg-[#ED4956]/20 hover:bg-[#ED4956]/40 text-[10px] font-semibold text-[#ED4956] cursor-pointer"
                      >
                        Bajar
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-1.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#A8A8A8]">
                Espectadores ({stageViewersOnly.length})
              </p>
              {stageViewersOnly.length === 0 ? (
                <p className="text-[11px] text-[#737373]">
                  {onStageGuests.length > 0
                    ? 'Todos los conectados están ya en directo.'
                    : 'Esperando a que entren tus amigos...'}
                </p>
              ) : (
                stageViewersOnly.map((v) => (
                  <div key={v.id} className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Avatar src={v.viewerPhotoURL} username={v.viewerUsername} size="xs" />
                      <span className="text-xs text-white truncate">@{v.viewerUsername}</span>
                    </div>
                    {isHost && (
                      v.stageStatus === 'requested' ? (
                        <button
                          type="button"
                          onClick={() => void handleHostAcceptPeer(v)}
                          className="px-2 py-0.5 rounded bg-[#22C55E] text-[10px] font-bold text-white cursor-pointer"
                        >
                          Aceptar
                        </button>
                      ) : v.stageStatus === 'invited' ? (
                        <span className="text-[10px] text-[#0095F6]">Invitado...</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleHostInvitePeer(v)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0095F6] hover:bg-[#1877F2] text-[10px] font-semibold text-white cursor-pointer"
                        >
                          <UserPlus className="w-3 h-3" />
                          Subir
                        </button>
                      )
                    )}
                  </div>
                ))
              )}
            </div>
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

        {/* Live Interactive Overlay (Chat, Broadcaster & Viewer Controls, Reactions) */}
        {phase === 'live' && (
          <div className="relative z-20 mt-auto p-3.5 space-y-2.5">
            {errorMsg && (
              <div className="px-3 py-1.5 rounded-lg bg-[#ED4956]/25 text-xs text-white max-w-md">
                {errorMsg}
              </div>
            )}

            {/* Floating Reactions Stage */}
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
            <div className="max-h-36 overflow-y-auto no-scrollbar space-y-1.5 pr-12 max-w-md">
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

            {/* Controls Strip */}
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 flex-wrap">
                {amIOnStage ? (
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

                    {isHost ? (
                      <button
                        type="button"
                        onClick={() => setShowViewersModal((v) => !v)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-black/60 hover:bg-black/80 text-xs font-semibold text-white border border-white/15 backdrop-blur-md cursor-pointer"
                        title="Meter amigos al directo"
                      >
                        <UserPlus className="w-3.5 h-3.5 text-[#22C55E]" />
                        <span>+ Gente</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleLeaveStageToViewer()}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#ED4956]/80 hover:bg-[#ED4956] text-xs font-semibold text-white cursor-pointer"
                        title="Salir del escenario y volver a espectador"
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                        <span>Bajar</span>
                      </button>
                    )}

                    {stageTiles.length > 1 && (
                      <button
                        type="button"
                        onClick={toggleViewerAudio}
                        className="p-2 rounded-full bg-black/60 text-white border border-white/15 backdrop-blur-md cursor-pointer"
                        title={viewerAudioMuted ? 'Activar audio del directo' : 'Silenciar otros'}
                      >
                        {viewerAudioMuted ? (
                          <VolumeX className="w-4 h-4 text-[#ED4956]" />
                        ) : (
                          <Volume2 className="w-4 h-4" />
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
                      onClick={() => void handleRequestToJoinStage()}
                      disabled={!myPeerIdState || onStageGuests.length >= MAX_STAGE_GUESTS}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold backdrop-blur-md cursor-pointer ${
                        myPeer?.stageStatus === 'requested'
                          ? 'bg-[#22C55E] text-white'
                          : 'bg-black/60 hover:bg-black/80 text-white border border-white/15'
                      }`}
                      title="Pedir entrar al directo con cámara o pantalla"
                    >
                      <Hand className="w-3.5 h-3.5" />
                      <span>
                        {myPeer?.stageStatus === 'requested'
                          ? 'Solicitud enviada'
                          : 'Pedir subir'}
                      </span>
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
