import { collection, doc, onSnapshot } from 'firebase/firestore';
import {
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Video,
  VideoOff,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { db } from '../lib/firebase';
import {
  addCallIceCandidate,
  answerCallSession,
  createCallSession,
  getDirectChatId,
  sendChatMessage,
  updateCallStatus,
} from '../lib/socialService';
import type { CallMode, CallSession, Member } from '../types/social';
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

export interface OutgoingCallRequest {
  target: Member;
  mode: CallMode;
}

interface CallModalProps {
  currentMember: Member;
  outgoingRequest: OutgoingCallRequest | null;
  incomingCall: CallSession | null;
  onClose: () => void;
}

function formatCallDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

export function CallModal({
  currentMember,
  outgoingRequest,
  incomingCall,
  onClose,
}: CallModalProps) {
  const isIncoming = Boolean(incomingCall);
  const mode: CallMode = incomingCall?.mode || outgoingRequest?.mode || 'audio';
  const peerUsername = incomingCall
    ? incomingCall.callerUsername
    : outgoingRequest?.target.username || 'Amigo';
  const peerPhotoURL = incomingCall
    ? incomingCall.callerPhotoURL
    : outgoingRequest?.target.photoURL || '';
  const peerUid = incomingCall
    ? incomingCall.callerId
    : outgoingRequest?.target.uid || '';

  const [callId, setCallId] = useState<string | null>(incomingCall?.id || null);
  const [phase, setPhase] = useState<'ringing' | 'connecting' | 'active' | 'ended'>(
    isIncoming ? 'ringing' : 'connecting',
  );
  const [errorMsg, setErrorMsg] = useState('');
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(mode === 'audio');
  const [elapsedSec, setElapsedSec] = useState(0);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const callIdRef = useRef<string | null>(incomingCall?.id || null);
  const elapsedRef = useRef(0);
  const closedRef = useRef(false);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const addedIceIdsRef = useRef<Set<string>>(new Set());

  const cleanupMediaAndPeer = useCallback(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
  }, []);

  const finishAndClose = useCallback(
    async (finalStatus: 'ended' | 'rejected' | 'missed') => {
      if (closedRef.current) return;
      closedRef.current = true;
      const activeId = callIdRef.current;
      cleanupMediaAndPeer();
      setPhase('ended');
      if (activeId) {
        await updateCallStatus(activeId, finalStatus);
        if (!isIncoming && peerUid) {
          const label =
            finalStatus === 'rejected'
              ? mode === 'video'
                ? '📹 Videollamada rechazada'
                : '📞 Llamada rechazada'
              : elapsedRef.current > 0
              ? `${mode === 'video' ? '📹 Videollamada' : '📞 Llamada'} · ${formatCallDuration(elapsedRef.current)}`
              : mode === 'video'
              ? '📹 Videollamada finalizada'
              : '📞 Llamada finalizada';
          void sendChatMessage({
            chatId: getDirectChatId(currentMember.uid, peerUid),
            sender: currentMember,
            recipientUid: peerUid,
            kind: 'call',
            text: label,
          });
        }
      }
      onClose();
    },
    [cleanupMediaAndPeer, currentMember, isIncoming, mode, onClose, peerUid],
  );

  // Soft Web Audio ringtone while ringing
  useEffect(() => {
    if (phase !== 'ringing') return;
    let ctx: AudioContext | null = null;
    const playTone = () => {
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        ctx = ctx || new AudioCtx();
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(523.25, now);
        osc.frequency.setValueAtTime(659.25, now + 0.16);
        gain.gain.setValueAtTime(0.06, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.52);
      } catch {
        // Ignore browser autoplay restrictions before user gesture
      }
    };
    playTone();
    const timer = window.setInterval(playTone, 2200);
    return () => {
      window.clearInterval(timer);
      if (ctx) void ctx.close().catch(() => {});
    };
  }, [phase]);

  // Call duration timer
  useEffect(() => {
    if (phase !== 'active') return;
    const timer = window.setInterval(() => {
      elapsedRef.current += 1;
      setElapsedSec(elapsedRef.current);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  const attachStreamsToElements = useCallback(() => {
    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
    }
    if (remoteVideoRef.current && remoteStreamRef.current) {
      remoteVideoRef.current.srcObject = remoteStreamRef.current;
    }
    if (remoteAudioRef.current && remoteStreamRef.current) {
      remoteAudioRef.current.srcObject = remoteStreamRef.current;
    }
  }, []);

  const setupPeerConnection = useCallback(
    async (role: 'caller' | 'callee', activeCallId: string | null) => {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: mode === 'video',
      });
      localStreamRef.current = stream;

      const remoteStream = new MediaStream();
      remoteStreamRef.current = remoteStream;

      const pc = new RTCPeerConnection(RTC_CONFIG);
      pcRef.current = pc;

      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      pc.ontrack = (event) => {
        event.streams[0]?.getTracks().forEach((track) => {
          remoteStream.addTrack(track);
        });
        attachStreamsToElements();
      };

      pc.onicecandidate = (event) => {
        if (event.candidate && callIdRef.current) {
          void addCallIceCandidate({
            callId: callIdRef.current,
            role,
            senderId: currentMember.uid,
            candidateJson: JSON.stringify(event.candidate.toJSON()),
          });
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
          setPhase('active');
        } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          void finishAndClose('ended');
        }
      };

      if (activeCallId) {
        callIdRef.current = activeCallId;
        setCallId(activeCallId);
      }

      attachStreamsToElements();
      return pc;
    },
    [attachStreamsToElements, currentMember.uid, finishAndClose, mode],
  );

  // Start outgoing call immediately on mount
  useEffect(() => {
    if (!outgoingRequest) return;
    let cancelled = false;

    (async () => {
      try {
        const pc = await setupPeerConnection('caller', null);
        if (cancelled) return;
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        const createdId = await createCallSession({
          caller: currentMember,
          callee: outgoingRequest.target,
          mode: outgoingRequest.mode,
          offerSdp: JSON.stringify(offer),
        });
        if (cancelled) return;
        callIdRef.current = createdId;
        setCallId(createdId);
        setPhase('ringing');
      } catch {
        if (!cancelled) {
          setErrorMsg('No se pudo acceder al micrófono o cámara.');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [currentMember, outgoingRequest, setupPeerConnection]);

  // Listen to call document & remote ICE candidates
  useEffect(() => {
    if (!callId) return;
    let answerApplied = false;

    const unsubCall = onSnapshot(doc(db, 'calls', callId), async (snap) => {
      if (!snap.exists()) {
        void finishAndClose('ended');
        return;
      }
      const data = snap.data() as CallSession;
      if (data.status === 'rejected' || data.status === 'ended' || data.status === 'missed') {
        cleanupMediaAndPeer();
        closedRef.current = true;
        onClose();
        return;
      }

      if (!isIncoming && data.answerSdp && !answerApplied && pcRef.current) {
        answerApplied = true;
        try {
          const answerDesc = JSON.parse(data.answerSdp) as RTCSessionDescriptionInit;
          await pcRef.current.setRemoteDescription(new RTCSessionDescription(answerDesc));
          for (const ice of pendingIceRef.current) {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(ice));
          }
          pendingIceRef.current = [];
          setPhase('active');
        } catch {
          // Ignore SDP apply race
        }
      }
    });

    const remoteSubcol = isIncoming ? 'callerCandidates' : 'calleeCandidates';
    const unsubIce = onSnapshot(collection(db, 'calls', callId, remoteSubcol), async (snap) => {
      for (const d of snap.docs) {
        if (addedIceIdsRef.current.has(d.id)) continue;
        addedIceIdsRef.current.add(d.id);
        const raw = d.data() as { candidate: string };
        try {
          const parsed = JSON.parse(raw.candidate) as RTCIceCandidateInit;
          if (pcRef.current && pcRef.current.remoteDescription) {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(parsed));
          } else {
            pendingIceRef.current.push(parsed);
          }
        } catch {
          // Ignore malformed ICE candidate
        }
      }
    });

    return () => {
      unsubCall();
      unsubIce();
    };
  }, [callId, cleanupMediaAndPeer, finishAndClose, isIncoming, onClose]);

  useEffect(() => {
    return () => {
      cleanupMediaAndPeer();
    };
  }, [cleanupMediaAndPeer]);

  const handleAcceptIncoming = async () => {
    if (!incomingCall) return;
    setPhase('connecting');
    setErrorMsg('');
    try {
      const pc = await setupPeerConnection('callee', incomingCall.id);
      const offerDesc = JSON.parse(incomingCall.offerSdp) as RTCSessionDescriptionInit;
      await pc.setRemoteDescription(new RTCSessionDescription(offerDesc));
      for (const ice of pendingIceRef.current) {
        await pc.addIceCandidate(new RTCIceCandidate(ice));
      }
      pendingIceRef.current = [];

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await answerCallSession(incomingCall.id, JSON.stringify(answer));
      setPhase('active');
    } catch {
      setErrorMsg('Activa los permisos de micrófono/cámara para contestar.');
    }
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
  };

  const toggleCamera = () => {
    const next = !cameraOff;
    setCameraOff(next);
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !next;
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/95 backdrop-blur-md flex flex-col items-center justify-between p-6 text-white">
      {/* Hidden audio element ensures voice works cleanly even in audio-only mode */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Top Info */}
      <div className="text-center space-y-1 pt-4">
        <p className="text-xs uppercase tracking-widest text-[#0095F6] font-semibold">
          {mode === 'video' ? 'Videollamada · By Oussama' : 'Llamada de voz · By Oussama'}
        </p>
        <h2 className="text-xl font-bold">{peerUsername}</h2>
        <p className="text-xs text-[#A8A8A8] tabular-nums">
          {errorMsg
            ? errorMsg
            : phase === 'active'
            ? formatCallDuration(elapsedSec)
            : isIncoming && phase === 'ringing'
            ? 'Te está llamando...'
            : phase === 'ringing'
            ? 'Llamando...'
            : 'Conectando...'}
        </p>
      </div>

      {/* Center Stage */}
      <div className="relative w-full max-w-2xl flex-1 my-6 flex items-center justify-center">
        {mode === 'video' && phase === 'active' ? (
          <div className="relative w-full h-full max-h-[65vh] rounded-2xl overflow-hidden bg-[#121212] border border-[#262626]">
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              className="w-full h-full object-cover"
            />
            <video
              ref={localVideoRef}
              autoPlay
              muted
              playsInline
              className="absolute bottom-3 right-3 w-28 sm:w-36 aspect-[3/4] rounded-xl object-cover border-2 border-white/30 bg-black shadow-xl"
            />
          </div>
        ) : (
          <div className="flex flex-col items-center gap-4">
            <div className="relative">
              {phase === 'ringing' && (
                <span className="absolute -inset-3 rounded-full border-2 border-[#0095F6]/50 animate-ping" />
              )}
              <Avatar src={peerPhotoURL} username={peerUsername} size="xl" />
            </div>
          </div>
        )}
      </div>

      {/* Bottom Controls */}
      <div className="flex items-center justify-center gap-4 pb-4">
        {isIncoming && phase === 'ringing' ? (
          <>
            <button
              type="button"
              onClick={() => void finishAndClose('rejected')}
              className="w-14 h-14 rounded-full bg-[#ED4956] hover:bg-[#d83946] flex items-center justify-center shadow-lg cursor-pointer"
              aria-label="Rechazar llamada"
            >
              <PhoneOff className="w-6 h-6 text-white" />
            </button>
            <button
              type="button"
              onClick={() => void handleAcceptIncoming()}
              className="w-14 h-14 rounded-full bg-[#22C55E] hover:bg-[#16A34A] flex items-center justify-center shadow-lg cursor-pointer"
              aria-label="Contestar llamada"
            >
              <Phone className="w-6 h-6 text-white" />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={toggleMute}
              className={`w-12 h-12 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                muted ? 'bg-white text-black' : 'bg-[#262626] hover:bg-[#363636] text-white'
              }`}
              aria-label={muted ? 'Activar micrófono' : 'Silenciar micrófono'}
            >
              {muted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            </button>

            {mode === 'video' && (
              <button
                type="button"
                onClick={toggleCamera}
                className={`w-12 h-12 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                  cameraOff ? 'bg-white text-black' : 'bg-[#262626] hover:bg-[#363636] text-white'
                }`}
                aria-label={cameraOff ? 'Encender cámara' : 'Apagar cámara'}
              >
                {cameraOff ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
              </button>
            )}

            <button
              type="button"
              onClick={() => void finishAndClose('ended')}
              className="w-14 h-14 rounded-full bg-[#ED4956] hover:bg-[#d83946] flex items-center justify-center shadow-lg cursor-pointer"
              aria-label="Colgar"
            >
              <PhoneOff className="w-6 h-6 text-white" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
