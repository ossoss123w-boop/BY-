import {
  collection,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  ArrowLeft,
  BarChart2,
  Camera,
  Check,
  FileText,
  LogOut,
  Mic,
  Paperclip,
  Phone,
  PhoneCall,
  Plus,
  Reply,
  Send,
  Settings,
  SmilePlus,
  Square,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useResolvedMediaUrl } from '../hooks/useResolvedMediaUrl';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  createGroupChat,
  deleteChatMessage,
  ensureDirectChat,
  formatRelativeTimeEs,
  getDirectChatId,
  leaveGroupChat,
  markChatRead,
  sendChatMessage,
  toggleChatMessageReaction,
  updateGroupChat,
  uploadFilesToServer,
  voteChatPoll,
} from '../lib/socialService';
import type { CallMode, ChatMessage, ChatThread, Member } from '../types/social';
import { SCHEMA_LIMITS } from '../types/social';
import { Avatar } from './Avatar';

interface MessagesViewProps {
  currentMember: Member;
  members: Member[];
  chats: ChatThread[];
  initialFriendUid?: string | null;
  onStartCall: (friend: Member, mode: CallMode) => void;
  onOpenProfile: (uid: string) => void;
}

type ChatSelection =
  | { type: 'dm'; friendUid: string }
  | { type: 'group'; chatId: string }
  | null;

const QUICK_REACTIONS = ['❤️', '😂', '🔥', '👍', '😮', '💀'];

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function GroupAvatar({
  photoURL,
  name,
  size = 'md',
}: {
  photoURL?: string;
  name?: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const resolved = useResolvedMediaUrl(photoURL || '');
  const dims =
    size === 'lg'
      ? 'w-16 h-16'
      : size === 'sm'
      ? 'w-9 h-9'
      : 'w-11 h-11';
  const iconDims =
    size === 'lg'
      ? 'w-7 h-7'
      : size === 'sm'
      ? 'w-4 h-4'
      : 'w-5 h-5';

  if (resolved) {
    return (
      <img
        src={resolved}
        alt={name || 'Grupo'}
        className={`${dims} rounded-full object-cover border border-[#262626] shrink-0`}
      />
    );
  }

  return (
    <div
      className={`${dims} rounded-full bg-gradient-to-br from-[#0095F6]/30 to-[#181818] border border-[#262626] flex items-center justify-center text-[#0095F6] shrink-0`}
    >
      <Users className={iconDims} />
    </div>
  );
}

function ChatBubbleMedia({ message }: { message: ChatMessage }) {
  const resolvedUrl = useResolvedMediaUrl(message.mediaUrl);

  if (!resolvedUrl) {
    return (
      <div className="px-3 py-2 text-xs text-[#A8A8A8] bg-black/30 rounded-lg">
        Cargando archivo...
      </div>
    );
  }

  if (message.kind === 'image') {
    return (
      <img
        src={resolvedUrl}
        alt={message.fileName || 'Foto enviada'}
        className="max-w-[240px] sm:max-w-[280px] rounded-xl object-cover border border-white/10"
      />
    );
  }

  if (message.kind === 'video') {
    return (
      <video
        src={resolvedUrl}
        controls
        playsInline
        preload="metadata"
        className="max-w-[240px] sm:max-w-[280px] rounded-xl bg-black border border-white/10"
      />
    );
  }

  if (message.kind === 'audio') {
    return (
      <div className="flex flex-col gap-1 min-w-[210px] sm:min-w-[240px]">
        <audio src={resolvedUrl} controls preload="metadata" className="w-full h-9" />
        {message.durationSec > 0 && (
          <span className="text-[10px] text-white/75 tabular-nums">
            Nota de voz · {formatDuration(message.durationSec)}
          </span>
        )}
      </div>
    );
  }

  return (
    <a
      href={resolvedUrl}
      download={message.fileName || 'archivo'}
      target="_blank"
      rel="noreferrer"
      className="flex items-center gap-2 px-3 py-2 rounded-lg bg-black/30 hover:bg-black/50 text-xs text-white underline-offset-2 hover:underline"
    >
      <FileText className="w-4 h-4 shrink-0 text-[#0095F6]" />
      <span className="truncate max-w-[190px]">{message.fileName || 'Archivo adjunto'}</span>
    </a>
  );
}

function ChatPollCard({
  message,
  currentUid,
  isMine,
  onVote,
}: {
  message: ChatMessage;
  currentUid: string;
  isMine: boolean;
  onVote: (optionIndex: number) => void;
}) {
  const options = message.pollOptions || [];
  const votes = message.pollVotes || {};
  const myVote = votes[currentUid];
  const totalVotes = Object.keys(votes).length;

  const counts = options.map((_, idx) => {
    const key = String(idx);
    return Object.values(votes).filter((v) => v === key).length;
  });

  return (
    <div className="min-w-[220px] sm:min-w-[260px] space-y-2 py-0.5">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide opacity-80">
        <BarChart2 className="w-3.5 h-3.5" />
        Encuesta
      </div>
      <p className="text-sm font-semibold leading-snug">{message.pollQuestion}</p>
      <div className="space-y-1.5">
        {options.map((option, idx) => {
          const count = counts[idx] || 0;
          const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
          const selected = myVote === String(idx);
          return (
            <button
              key={`${message.id}_opt_${idx}`}
              type="button"
              onClick={() => onVote(idx)}
              className={`relative w-full text-left rounded-lg px-3 py-2 overflow-hidden border transition-colors cursor-pointer ${
                selected
                  ? isMine
                    ? 'border-white bg-white/20'
                    : 'border-[#0095F6] bg-[#0095F6]/20'
                  : isMine
                  ? 'border-white/25 bg-black/20 hover:bg-black/30'
                  : 'border-[#333333] bg-[#121212] hover:bg-[#181818]'
              }`}
            >
              <div
                className={`absolute inset-y-0 left-0 transition-all duration-300 ${
                  isMine ? 'bg-white/20' : 'bg-[#0095F6]/25'
                }`}
                style={{ width: `${pct}%` }}
              />
              <div className="relative flex items-center justify-between gap-2 text-xs">
                <span className="font-medium truncate flex items-center gap-1.5">
                  {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                  {option}
                </span>
                <span className="text-[11px] opacity-85 tabular-nums shrink-0">
                  {count} ({pct}%)
                </span>
              </div>
            </button>
          );
        })}
      </div>
      <p className="text-[10px] opacity-75">
        {totalVotes} {totalVotes === 1 ? 'voto' : 'votos'} · Toca para votar
      </p>
    </div>
  );
}

export function MessagesView({
  currentMember,
  members,
  chats,
  initialFriendUid,
  onStartCall,
  onOpenProfile,
}: MessagesViewProps) {
  const friends = useMemo(
    () => members.filter((m) => m.uid !== currentMember.uid),
    [members, currentMember.uid],
  );
  const memberByUid = useMemo(() => {
    const map = new Map<string, Member>();
    for (const m of members) map.set(m.uid, m);
    return map;
  }, [members]);

  const [selection, setSelection] = useState<ChatSelection>(
    initialFriendUid ? { type: 'dm', friendUid: initialFriendUid } : null,
  );
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  // Reply & Reactions UI state
  const [replyTarget, setReplyTarget] = useState<ChatMessage | null>(null);
  const [reactionPickerMsgId, setReactionPickerMsgId] = useState<string | null>(null);

  // Poll composer state
  const [showPollComposer, setShowPollComposer] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);

  // Group creation modal state
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupMembers, setNewGroupMembers] = useState<Set<string>>(new Set());
  const [newGroupPhotoFile, setNewGroupPhotoFile] = useState<File | null>(null);
  const [newGroupPhotoPreview, setNewGroupPhotoPreview] = useState('');
  const [creatingGroup, setCreatingGroup] = useState(false);

  // Group info / settings modal state
  const [showGroupInfo, setShowGroupInfo] = useState(false);
  const [editGroupName, setEditGroupName] = useState('');
  const [savingGroupInfo, setSavingGroupInfo] = useState(false);

  // Audio recording state
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordSecondsRef = useRef(0);
  const discardAudioRef = useRef(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const groupPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const editGroupPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (initialFriendUid) {
      setSelection({ type: 'dm', friendUid: initialFriendUid });
    }
  }, [initialFriendUid]);

  const groupChats = useMemo(
    () =>
      chats
        .filter((c) => c.isGroup)
        .sort(
          (a, b) =>
            (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0),
        ),
    [chats],
  );

  const chatByFriendUid = useMemo(() => {
    const map = new Map<string, ChatThread>();
    for (const c of chats) {
      if (c.isGroup) continue;
      const other = c.participants.find((id) => id !== currentMember.uid);
      if (other) map.set(other, c);
    }
    return map;
  }, [chats, currentMember.uid]);

  const sortedFriends = useMemo(() => {
    return [...friends].sort((a, b) => {
      const chatA = chatByFriendUid.get(a.uid);
      const chatB = chatByFriendUid.get(b.uid);
      const timeA = chatA?.updatedAt?.toMillis?.() ?? 0;
      const timeB = chatB?.updatedAt?.toMillis?.() ?? 0;
      if (timeA !== timeB) return timeB - timeA;
      return a.username.localeCompare(b.username);
    });
  }, [friends, chatByFriendUid]);

  const selectedFriend = useMemo(() => {
    if (selection?.type !== 'dm') return null;
    return friends.find((f) => f.uid === selection.friendUid) || null;
  }, [friends, selection]);

  const activeGroup = useMemo(() => {
    if (selection?.type !== 'group') return null;
    return groupChats.find((g) => g.id === selection.chatId) || null;
  }, [groupChats, selection]);

  // Clear selection if user left or was removed from the active group
  useEffect(() => {
    if (selection?.type === 'group' && !activeGroup) {
      setSelection(null);
      setShowGroupInfo(false);
    }
  }, [selection, activeGroup]);

  useEffect(() => {
    if (activeGroup) {
      setEditGroupName(activeGroup.groupName || '');
    }
  }, [activeGroup]);

  const activeChatId = selectedFriend
    ? getDirectChatId(currentMember.uid, selectedFriend.uid)
    : activeGroup
    ? activeGroup.id
    : null;

  const activeThread = selectedFriend
    ? chatByFriendUid.get(selectedFriend.uid)
    : activeGroup || undefined;

  // Subscribe to messages for active DM or Group
  useEffect(() => {
    if (!activeChatId || (!selectedFriend && !activeGroup)) {
      setMessages([]);
      return;
    }

    let cancelled = false;
    let unsubMsgs: (() => void) | undefined;

    const attachMessagesListener = () => {
      if (cancelled) return;
      unsubMsgs = onSnapshot(
        query(
          collection(db, 'chats', activeChatId, 'messages'),
          where('visibility', '==', 'circle'),
          limit(150),
        ),
        (snap) => {
          const list = snap.docs
            .map((d) => d.data() as ChatMessage)
            .sort(
              (a, b) =>
                (a.createdAt?.toMillis?.() ?? Date.now()) -
                (b.createdAt?.toMillis?.() ?? Date.now()),
            );
          setMessages(list);
        },
        (err) =>
          handleFirestoreError(err, OperationType.LIST, `chats/${activeChatId}/messages`),
      );
    };

    if (selectedFriend) {
      void ensureDirectChat(currentMember, selectedFriend).then(attachMessagesListener);
    } else {
      attachMessagesListener();
    }

    return () => {
      cancelled = true;
      if (unsubMsgs) unsubMsgs();
    };
  }, [activeChatId, currentMember, selectedFriend, activeGroup]);

  // Mark thread read when messages arrive while open
  useEffect(() => {
    if (!activeChatId || !activeThread) return;
    if (activeThread.unreadBy.includes(currentMember.uid)) {
      void markChatRead(activeChatId, currentMember.uid, activeThread.unreadBy);
    }
  }, [activeChatId, activeThread, currentMember.uid, messages.length]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeChatId]);

  useEffect(() => {
    setReplyTarget(null);
    setReactionPickerMsgId(null);
    setShowPollComposer(false);
    setErrorMsg('');
  }, [activeChatId]);

  // Clean up audio recording timer & photo object URLs on unmount
  useEffect(() => {
    return () => {
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        discardAudioRef.current = true;
        mediaRecorderRef.current.stop();
      }
      if (newGroupPhotoPreview) {
        URL.revokeObjectURL(newGroupPhotoPreview);
      }
    };
  }, [newGroupPhotoPreview]);

  const getRecipientParams = () => {
    if (selectedFriend) return { recipientUid: selectedFriend.uid };
    if (activeGroup) return { recipientUids: activeGroup.participants };
    return {};
  };

  const buildReplyParams = () => {
    if (!replyTarget) return {};
    const snippet =
      replyTarget.text ||
      (replyTarget.kind === 'image'
        ? '📷 Foto'
        : replyTarget.kind === 'video'
        ? '🎥 Vídeo'
        : replyTarget.kind === 'audio'
        ? '🎤 Nota de voz'
        : replyTarget.kind === 'poll'
        ? `📊 ${replyTarget.pollQuestion || 'Encuesta'}`
        : replyTarget.fileName || 'Archivo');
    return {
      replyToId: replyTarget.id,
      replyPreview: `@${replyTarget.senderUsername}: ${snippet}`.slice(0, 200),
    };
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeChatId || !text.trim() || sending) return;
    const body = text.trim();
    const replyParams = buildReplyParams();
    setText('');
    setReplyTarget(null);
    setSending(true);
    setErrorMsg('');
    try {
      await sendChatMessage({
        chatId: activeChatId,
        sender: currentMember,
        ...getRecipientParams(),
        ...replyParams,
        kind: 'text',
        text: body,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo enviar el mensaje.');
    } finally {
      setSending(false);
    }
  };

  const handleSendPoll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeChatId || sending) return;
    const cleanQ = pollQuestion.trim();
    const cleanOpts = pollOptions.map((o) => o.trim()).filter(Boolean);
    if (!cleanQ || cleanOpts.length < 2) {
      setErrorMsg('Escribe una pregunta y al menos 2 opciones.');
      return;
    }

    setSending(true);
    setErrorMsg('');
    try {
      await sendChatMessage({
        chatId: activeChatId,
        sender: currentMember,
        ...getRecipientParams(),
        kind: 'poll',
        pollQuestion: cleanQ,
        pollOptions: cleanOpts.slice(0, 6),
      });
      setPollQuestion('');
      setPollOptions(['', '']);
      setShowPollComposer(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo crear la encuesta.');
    } finally {
      setSending(false);
    }
  };

  const handleUploadAttachments = async (files: FileList | null) => {
    if (!files || files.length === 0 || !activeChatId) return;
    setSending(true);
    setUploadProgress(0);
    setErrorMsg('');
    const replyParams = buildReplyParams();
    setReplyTarget(null);

    try {
      const uploaded = await uploadFilesToServer(Array.from(files).slice(0, 4), (pct) => {
        setUploadProgress(pct);
      });
      for (const item of uploaded) {
        await sendChatMessage({
          chatId: activeChatId,
          sender: currentMember,
          ...getRecipientParams(),
          ...replyParams,
          kind: item.mediaType,
          mediaUrl: item.url,
          mimeType: item.mimeType,
          fileName: item.fileName,
          durationSec: 0,
        });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo subir el archivo.');
    } finally {
      setSending(false);
      setUploadProgress(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const startVoiceRecording = async () => {
    if (!activeChatId || recording) return;
    setErrorMsg('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setErrorMsg('Tu navegador no permite grabar notas de voz.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const candidates = [
        'audio/mp4',
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
      ];
      const supportedMime = candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);

      audioChunksRef.current = [];
      discardAudioRef.current = false;
      recordSecondsRef.current = 0;
      setRecordSeconds(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (recordTimerRef.current) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        setRecording(false);

        if (discardAudioRef.current || audioChunksRef.current.length === 0) {
          return;
        }

        const finalMime = recorder.mimeType || supportedMime || 'audio/webm';
        const ext = finalMime.includes('mp4')
          ? 'm4a'
          : finalMime.includes('ogg')
          ? 'ogg'
          : 'webm';
        const blob = new Blob(audioChunksRef.current, { type: finalMime });
        const file = new File([blob], `nota_voz_${Date.now()}.${ext}`, { type: finalMime });
        const duration = Math.max(1, recordSecondsRef.current);

        setSending(true);
        try {
          const uploaded = await uploadFilesToServer([file]);
          if (uploaded[0]) {
            await sendChatMessage({
              chatId: activeChatId,
              sender: currentMember,
              ...getRecipientParams(),
              kind: 'audio',
              mediaUrl: uploaded[0].url,
              mimeType: uploaded[0].mimeType,
              fileName: uploaded[0].fileName,
              durationSec: duration,
            });
          }
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : 'No se pudo enviar el audio.');
        } finally {
          setSending(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      recordTimerRef.current = window.setInterval(() => {
        recordSecondsRef.current += 1;
        setRecordSeconds(recordSecondsRef.current);
      }, 1000);
    } catch {
      setErrorMsg('Activa el permiso de micrófono para enviar notas de voz.');
    }
  };

  const stopVoiceRecording = (cancel: boolean) => {
    discardAudioRef.current = cancel;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      setRecording(false);
    }
  };

  const handleCreateGroupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingGroup) return;
    const cleanName = newGroupName.trim();
    if (!cleanName) {
      setErrorMsg('Pon un nombre al grupo.');
      return;
    }
    if (newGroupMembers.size === 0) {
      setErrorMsg('Elige al menos a 1 amigo para el grupo.');
      return;
    }

    setCreatingGroup(true);
    setErrorMsg('');
    try {
      let groupPhotoURL = '';
      if (newGroupPhotoFile) {
        const uploaded = await uploadFilesToServer([newGroupPhotoFile]);
        groupPhotoURL = uploaded[0]?.url || '';
      }

      const newChatId = await createGroupChat({
        creator: currentMember,
        groupName: cleanName,
        groupPhotoURL,
        memberUids: Array.from(newGroupMembers),
      });

      setShowCreateGroup(false);
      setNewGroupName('');
      setNewGroupMembers(new Set());
      setNewGroupPhotoFile(null);
      if (newGroupPhotoPreview) {
        URL.revokeObjectURL(newGroupPhotoPreview);
        setNewGroupPhotoPreview('');
      }
      setSelection({ type: 'group', chatId: newChatId });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo crear el grupo.');
    } finally {
      setCreatingGroup(false);
    }
  };

  const handleUpdateGroupPhoto = async (files: FileList | null) => {
    if (!files || !files[0] || !activeGroup) return;
    setSavingGroupInfo(true);
    try {
      const uploaded = await uploadFilesToServer([files[0]]);
      if (uploaded[0]?.url) {
        await updateGroupChat({
          chatId: activeGroup.id,
          groupPhotoURL: uploaded[0].url,
        });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo actualizar la foto del grupo.');
    } finally {
      setSavingGroupInfo(false);
      if (editGroupPhotoInputRef.current) editGroupPhotoInputRef.current.value = '';
    }
  };

  const handleSaveGroupName = async () => {
    if (!activeGroup || !editGroupName.trim()) return;
    setSavingGroupInfo(true);
    try {
      await updateGroupChat({
        chatId: activeGroup.id,
        groupName: editGroupName.trim(),
      });
    } finally {
      setSavingGroupInfo(false);
    }
  };

  const handleAddMemberToGroup = async (uid: string) => {
    if (!activeGroup) return;
    setSavingGroupInfo(true);
    try {
      await updateGroupChat({
        chatId: activeGroup.id,
        participants: [...activeGroup.participants, uid],
      });
    } finally {
      setSavingGroupInfo(false);
    }
  };

  const handleRemoveMemberFromGroup = async (uid: string) => {
    if (!activeGroup) return;
    setSavingGroupInfo(true);
    try {
      await updateGroupChat({
        chatId: activeGroup.id,
        participants: activeGroup.participants.filter((id) => id !== uid),
        adminIds: (activeGroup.adminIds || []).filter((id) => id !== uid),
      });
    } finally {
      setSavingGroupInfo(false);
    }
  };

  const handleLeaveGroup = async () => {
    if (!activeGroup) return;
    setSavingGroupInfo(true);
    try {
      await leaveGroupChat(activeGroup, currentMember.uid);
      setShowGroupInfo(false);
      setSelection(null);
    } finally {
      setSavingGroupInfo(false);
    }
  };

  const isGroupAdmin =
    Boolean(activeGroup?.adminIds?.includes(currentMember.uid)) ||
    currentMember.role === 'admin';

  return (
    <div className="max-w-[960px] mx-auto md:py-5 md:px-4 h-[calc(100vh-110px)] md:h-[calc(100vh-40px)]">
      <div className="h-full bg-[#070707] md:border md:border-[#262626] md:rounded-xl overflow-hidden flex">
        {/* Left Thread List */}
        <aside
          className={`${
            activeChatId ? 'hidden md:flex' : 'flex'
          } w-full md:w-[300px] lg:w-[320px] flex-col border-r border-[#262626] bg-black`}
        >
          <div className="px-4 py-3.5 border-b border-[#262626] flex items-center justify-between gap-2">
            <div>
              <h1 className="text-base font-bold text-white">Mensajes</h1>
              <p className="text-[11px] text-[#A8A8A8]">
                Grupos, chats, audios y llamadas
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setErrorMsg('');
                setShowCreateGroup(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0095F6] hover:bg-[#1877F2] text-xs font-semibold text-white cursor-pointer shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Grupo
            </button>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#141414]">
            {groupChats.length > 0 && (
              <div>
                <div className="px-4 py-2 bg-[#0B0B0B] text-[10px] font-semibold uppercase tracking-wider text-[#737373]">
                  Grupos ({groupChats.length})
                </div>
                {groupChats.map((group) => {
                  const isUnread = group.unreadBy.includes(currentMember.uid);
                  const isSelected =
                    selection?.type === 'group' && selection.chatId === group.id;
                  return (
                    <button
                      key={group.id}
                      type="button"
                      onClick={() => setSelection({ type: 'group', chatId: group.id })}
                      className={`w-full px-4 py-3 flex items-center gap-3 text-left transition-colors cursor-pointer ${
                        isSelected ? 'bg-[#181818]' : 'hover:bg-[#101010]'
                      }`}
                    >
                      <GroupAvatar photoURL={group.groupPhotoURL} name={group.groupName} />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-sm truncate ${
                              isUnread ? 'font-bold text-white' : 'font-semibold text-[#F5F5F5]'
                            }`}
                          >
                            {group.groupName || 'Grupo privado'}
                          </span>
                          {group.updatedAt && (
                            <span className="text-[10px] text-[#737373] shrink-0">
                              {formatRelativeTimeEs(group.updatedAt)}
                            </span>
                          )}
                        </div>
                        <p
                          className={`text-xs truncate mt-0.5 ${
                            isUnread ? 'text-white font-semibold' : 'text-[#A8A8A8]'
                          }`}
                        >
                          {group.lastMessageText || `${group.participants.length} miembros`}
                        </p>
                      </div>
                      {isUnread && <span className="w-2.5 h-2.5 rounded-full bg-[#0095F6] shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}

            <div>
              <div className="px-4 py-2 bg-[#0B0B0B] text-[10px] font-semibold uppercase tracking-wider text-[#737373]">
                Mensajes directos ({sortedFriends.length})
              </div>
              {sortedFriends.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#A8A8A8]">
                  Aún no hay otros amigos registrados en el círculo.
                </div>
              ) : (
                sortedFriends.map((friend) => {
                  const thread = chatByFriendUid.get(friend.uid);
                  const isUnread = thread?.unreadBy.includes(currentMember.uid) ?? false;
                  const isSelected =
                    selection?.type === 'dm' && selection.friendUid === friend.uid;
                  return (
                    <button
                      key={friend.uid}
                      type="button"
                      onClick={() => setSelection({ type: 'dm', friendUid: friend.uid })}
                      className={`w-full px-4 py-3 flex items-center gap-3 text-left transition-colors cursor-pointer ${
                        isSelected ? 'bg-[#181818]' : 'hover:bg-[#101010]'
                      }`}
                    >
                      <Avatar src={friend.photoURL} username={friend.username} size="md" />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-sm truncate ${
                              isUnread ? 'font-bold text-white' : 'font-semibold text-[#F5F5F5]'
                            }`}
                          >
                            {friend.username}
                          </span>
                          {thread?.updatedAt && (
                            <span className="text-[10px] text-[#737373] shrink-0">
                              {formatRelativeTimeEs(thread.updatedAt)}
                            </span>
                          )}
                        </div>
                        <p
                          className={`text-xs truncate mt-0.5 ${
                            isUnread ? 'text-white font-semibold' : 'text-[#A8A8A8]'
                          }`}
                        >
                          {thread?.lastMessageText || friend.displayName || 'Toca para chatear'}
                        </p>
                      </div>
                      {isUnread && (
                        <span className="w-2.5 h-2.5 rounded-full bg-[#0095F6] shrink-0" />
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </aside>

        {/* Right Active Conversation */}
        <section
          className={`${
            activeChatId ? 'flex' : 'hidden md:flex'
          } flex-1 flex-col bg-[#070707] min-w-0`}
        >
          {!activeChatId ? (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3">
              <div className="w-16 h-16 rounded-full border border-[#262626] flex items-center justify-center text-white">
                <PhoneCall className="w-7 h-7 text-[#0095F6]" />
              </div>
              <h2 className="text-base font-semibold text-white">Tus mensajes y grupos</h2>
              <p className="text-xs text-[#A8A8A8] max-w-xs">
                Elige a un amigo o crea un grupo para hablar, mandar audios, encuestas, archivos de
                hasta 300 MB o hacer llamadas.
              </p>
              <button
                type="button"
                onClick={() => setShowCreateGroup(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0095F6] hover:bg-[#1877F2] text-xs font-semibold text-white cursor-pointer"
              >
                <Users className="w-4 h-4" />
                Crear grupo nuevo
              </button>
            </div>
          ) : (
            <>
              {/* Active Chat Header */}
              <div className="px-3 sm:px-4 py-3 border-b border-[#262626] bg-black flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setSelection(null)}
                    className="md:hidden p-1.5 -ml-1 text-[#F5F5F5] hover:text-white cursor-pointer"
                    aria-label="Volver a mensajes"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>

                  {selectedFriend && (
                    <button
                      type="button"
                      onClick={() => onOpenProfile(selectedFriend.uid)}
                      className="flex items-center gap-2.5 min-w-0 cursor-pointer"
                    >
                      <Avatar
                        src={selectedFriend.photoURL}
                        username={selectedFriend.username}
                        size="sm"
                      />
                      <div className="text-left min-w-0">
                        <p className="text-sm font-semibold text-white truncate">
                          {selectedFriend.username}
                        </p>
                        <p className="text-[11px] text-[#A8A8A8] truncate">
                          {selectedFriend.displayName}
                        </p>
                      </div>
                    </button>
                  )}

                  {activeGroup && (
                    <button
                      type="button"
                      onClick={() => setShowGroupInfo(true)}
                      className="flex items-center gap-2.5 min-w-0 cursor-pointer"
                    >
                      <GroupAvatar
                        photoURL={activeGroup.groupPhotoURL}
                        name={activeGroup.groupName}
                        size="sm"
                      />
                      <div className="text-left min-w-0">
                        <p className="text-sm font-semibold text-white truncate">
                          {activeGroup.groupName || 'Grupo privado'}
                        </p>
                        <p className="text-[11px] text-[#A8A8A8] truncate">
                          {activeGroup.participants.length} miembros · Toca para info
                        </p>
                      </div>
                    </button>
                  )}
                </div>

                {selectedFriend && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onStartCall(selectedFriend, 'audio')}
                      className="p-2.5 rounded-lg bg-[#181818] hover:bg-[#262626] text-white transition-colors cursor-pointer"
                      title="Llamada de voz"
                      aria-label="Iniciar llamada de voz"
                    >
                      <Phone className="w-4 h-4 text-[#0095F6]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartCall(selectedFriend, 'video')}
                      className="p-2.5 rounded-lg bg-[#181818] hover:bg-[#262626] text-white transition-colors cursor-pointer"
                      title="Videollamada"
                      aria-label="Iniciar videollamada"
                    >
                      <Video className="w-4 h-4 text-[#0095F6]" />
                    </button>
                  </div>
                )}

                {activeGroup && (
                  <button
                    type="button"
                    onClick={() => setShowGroupInfo(true)}
                    className="p-2.5 rounded-lg bg-[#181818] hover:bg-[#262626] text-white transition-colors cursor-pointer shrink-0"
                    title="Configuración del grupo"
                    aria-label="Configuración del grupo"
                  >
                    <Settings className="w-4 h-4 text-[#0095F6]" />
                  </button>
                )}
              </div>

              {/* Messages List */}
              <div className="flex-1 overflow-y-auto px-3 sm:px-4 py-4 space-y-3">
                {messages.length === 0 ? (
                  <div className="py-12 text-center text-xs text-[#A8A8A8]">
                    {selectedFriend
                      ? `Empieza la conversación con @${selectedFriend.username}`
                      : `Empieza a hablar en "${activeGroup?.groupName || 'el grupo'}"`}
                  </div>
                ) : (
                  messages.map((msg) => {
                    const isMine = msg.senderId === currentMember.uid;
                    if (msg.kind === 'call') {
                      return (
                        <div key={msg.id} className="flex justify-center my-2">
                          <span className="px-3 py-1 rounded-lg bg-[#181818] border border-[#262626] text-[11px] text-[#A8A8A8]">
                            {msg.text || '📞 Llamada'} · {formatRelativeTimeEs(msg.createdAt)}
                          </span>
                        </div>
                      );
                    }

                    const reactionEntries = Object.entries(msg.reactions || {}).filter(
                      ([, uids]) => Array.isArray(uids) && uids.length > 0,
                    );
                    const pickerOpen = reactionPickerMsgId === msg.id;

                    return (
                      <div key={msg.id} className="space-y-1">
                        <div
                          className={`flex items-end gap-2 group ${
                            isMine ? 'justify-end' : 'justify-start'
                          }`}
                        >
                          {!isMine && (
                            <button
                              type="button"
                              onClick={() => onOpenProfile(msg.senderId)}
                              className="cursor-pointer shrink-0"
                            >
                              <Avatar
                                src={msg.senderPhotoURL}
                                username={msg.senderUsername}
                                size="xs"
                              />
                            </button>
                          )}

                          {isMine && (
                            <div className="flex items-center gap-1 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  setReactionPickerMsgId(pickerOpen ? null : msg.id)
                                }
                                className="p-1 text-[#737373] hover:text-white cursor-pointer"
                                aria-label="Reaccionar"
                              >
                                <SmilePlus className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setReplyTarget(msg)}
                                className="p-1 text-[#737373] hover:text-white cursor-pointer"
                                aria-label="Responder"
                              >
                                <Reply className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  activeChatId && void deleteChatMessage(activeChatId, msg.id)
                                }
                                className="p-1 text-[#737373] hover:text-[#ED4956] cursor-pointer"
                                aria-label="Eliminar mensaje"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}

                          <div
                            className={`max-w-[78%] rounded-2xl px-3.5 py-2 space-y-1.5 ${
                              isMine
                                ? 'bg-[#0095F6] text-white rounded-br-sm'
                                : 'bg-[#1D1D1D] text-[#F5F5F5] border border-[#262626] rounded-bl-sm'
                            }`}
                          >
                            {!isMine && activeGroup && (
                              <button
                                type="button"
                                onClick={() => onOpenProfile(msg.senderId)}
                                className="text-[11px] font-semibold text-[#0095F6] hover:underline block cursor-pointer"
                              >
                                @{msg.senderUsername}
                              </button>
                            )}

                            {msg.replyPreview && (
                              <div
                                className={`text-[11px] px-2.5 py-1.5 rounded-lg border-l-2 ${
                                  isMine
                                    ? 'bg-black/20 border-white/70 text-white/90'
                                    : 'bg-black/40 border-[#0095F6] text-[#A8A8A8]'
                                }`}
                              >
                                <p className="truncate max-w-[220px]">{msg.replyPreview}</p>
                              </div>
                            )}

                            {msg.kind === 'poll' ? (
                              <ChatPollCard
                                message={msg}
                                currentUid={currentMember.uid}
                                isMine={isMine}
                                onVote={(optIdx) =>
                                  activeChatId &&
                                  void voteChatPoll({
                                    chatId: activeChatId,
                                    messageId: msg.id,
                                    optionIndex: optIdx,
                                    uid: currentMember.uid,
                                    currentVotes: msg.pollVotes,
                                  })
                                }
                              />
                            ) : (
                              <>
                                {msg.mediaUrl && <ChatBubbleMedia message={msg} />}
                                {msg.text && (
                                  <p className="text-[13.5px] leading-snug whitespace-pre-wrap break-words">
                                    {msg.text}
                                  </p>
                                )}
                              </>
                            )}

                            <p
                              className={`text-[10px] ${
                                isMine ? 'text-white/75 text-right' : 'text-[#737373]'
                              }`}
                            >
                              {formatRelativeTimeEs(msg.createdAt)}
                            </p>
                          </div>

                          {!isMine && (
                            <div className="flex items-center gap-1 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  setReactionPickerMsgId(pickerOpen ? null : msg.id)
                                }
                                className="p-1 text-[#737373] hover:text-white cursor-pointer"
                                aria-label="Reaccionar"
                              >
                                <SmilePlus className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setReplyTarget(msg)}
                                className="p-1 text-[#737373] hover:text-white cursor-pointer"
                                aria-label="Responder"
                              >
                                <Reply className="w-3.5 h-3.5" />
                              </button>
                              {currentMember.role === 'admin' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    activeChatId && void deleteChatMessage(activeChatId, msg.id)
                                  }
                                  className="p-1 text-[#737373] hover:text-[#ED4956] cursor-pointer"
                                  aria-label="Eliminar mensaje"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Quick Emoji Reaction Picker */}
                        {pickerOpen && (
                          <div
                            className={`flex ${
                              isMine ? 'justify-end pr-2' : 'justify-start pl-8'
                            }`}
                          >
                            <div className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-[#181818] border border-[#333333] shadow-lg">
                              {QUICK_REACTIONS.map((emoji) => (
                                <button
                                  key={emoji}
                                  type="button"
                                  onClick={() => {
                                    setReactionPickerMsgId(null);
                                    if (activeChatId) {
                                      void toggleChatMessageReaction({
                                        chatId: activeChatId,
                                        messageId: msg.id,
                                        emoji,
                                        uid: currentMember.uid,
                                        currentReactions: msg.reactions,
                                      });
                                    }
                                  }}
                                  className="w-7 h-7 rounded-full hover:bg-[#262626] flex items-center justify-center text-sm cursor-pointer transition-transform active:scale-125"
                                >
                                  {emoji}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Existing Emoji Reactions */}
                        {reactionEntries.length > 0 && (
                          <div
                            className={`flex flex-wrap gap-1 ${
                              isMine ? 'justify-end' : 'justify-start pl-8'
                            }`}
                          >
                            {reactionEntries.map(([emoji, uids]) => {
                              const reacted = uids.includes(currentMember.uid);
                              return (
                                <button
                                  key={emoji}
                                  type="button"
                                  onClick={() =>
                                    activeChatId &&
                                    void toggleChatMessageReaction({
                                      chatId: activeChatId,
                                      messageId: msg.id,
                                      emoji,
                                      uid: currentMember.uid,
                                      currentReactions: msg.reactions,
                                    })
                                  }
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] border cursor-pointer transition-colors ${
                                    reacted
                                      ? 'bg-[#0095F6]/20 border-[#0095F6] text-white'
                                      : 'bg-[#141414] border-[#262626] text-[#F5F5F5] hover:bg-[#1E1E1E]'
                                  }`}
                                >
                                  <span>{emoji}</span>
                                  <span className="tabular-nums text-[10px]">{uids.length}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Upload Progress Bar */}
              {uploadProgress !== null && (
                <div className="px-4 py-2 bg-[#121212] border-t border-[#262626] space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[#A8A8A8]">
                    <span>Subiendo archivo...</span>
                    <span className="tabular-nums text-white font-semibold">
                      {uploadProgress}%
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-[#262626] overflow-hidden">
                    <div
                      className="h-full bg-[#0095F6] transition-all duration-200"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Error Bar */}
              {errorMsg && (
                <div className="px-4 py-1.5 bg-[#ED4956]/15 border-t border-[#ED4956]/30 text-xs text-[#ED4956] flex items-center justify-between gap-2">
                  <span>{errorMsg}</span>
                  <button
                    type="button"
                    onClick={() => setErrorMsg('')}
                    className="text-[#ED4956] hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Reply Preview Banner */}
              {replyTarget && (
                <div className="px-3 sm:px-4 py-2 bg-[#121212] border-t border-[#262626] flex items-center justify-between gap-2">
                  <div className="min-w-0 border-l-2 border-[#0095F6] pl-2.5">
                    <p className="text-[11px] font-semibold text-[#0095F6]">
                      Respondiendo a @{replyTarget.senderUsername}
                    </p>
                    <p className="text-xs text-[#A8A8A8] truncate">
                      {replyTarget.text ||
                        replyTarget.pollQuestion ||
                        replyTarget.fileName ||
                        'Archivo adjunto'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReplyTarget(null)}
                    className="p-1 text-[#A8A8A8] hover:text-white cursor-pointer"
                    aria-label="Cancelar respuesta"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Inline Poll Composer */}
              {showPollComposer && (
                <form
                  onSubmit={handleSendPoll}
                  className="p-3 bg-[#101010] border-t border-[#262626] space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <BarChart2 className="w-4 h-4 text-[#0095F6]" />
                      Nueva encuesta
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowPollComposer(false)}
                      className="text-[#A8A8A8] hover:text-white cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <input
                    type="text"
                    value={pollQuestion}
                    onChange={(e) => setPollQuestion(e.target.value)}
                    maxLength={200}
                    placeholder="Pregunta de la encuesta..."
                    className="w-full px-3 py-2 rounded-lg bg-[#1A1A1A] border border-[#262626] text-xs text-white placeholder-[#737373] outline-none"
                  />
                  <div className="space-y-1.5">
                    {pollOptions.map((opt, idx) => (
                      <div key={idx} className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={opt}
                          onChange={(e) =>
                            setPollOptions((prev) =>
                              prev.map((v, i) => (i === idx ? e.target.value : v)),
                            )
                          }
                          maxLength={80}
                          placeholder={`Opción ${idx + 1}`}
                          className="flex-1 px-3 py-1.5 rounded-lg bg-[#1A1A1A] border border-[#262626] text-xs text-white placeholder-[#737373] outline-none"
                        />
                        {pollOptions.length > 2 && (
                          <button
                            type="button"
                            onClick={() =>
                              setPollOptions((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="p-1.5 text-[#737373] hover:text-[#ED4956] cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    {pollOptions.length < 6 ? (
                      <button
                        type="button"
                        onClick={() => setPollOptions((prev) => [...prev, ''])}
                        className="text-xs text-[#0095F6] hover:text-white font-semibold cursor-pointer"
                      >
                        + Añadir opción
                      </button>
                    ) : (
                      <span />
                    )}
                    <button
                      type="submit"
                      disabled={sending}
                      className="px-3.5 py-1.5 rounded-lg bg-[#0095F6] hover:bg-[#1877F2] text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                    >
                      Enviar encuesta
                    </button>
                  </div>
                </form>
              )}

              {/* Composer */}
              <div className="p-3 border-t border-[#262626] bg-black">
                {recording ? (
                  <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-[#181818] border border-[#ED4956]/50">
                    <div className="flex items-center gap-2.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#ED4956] animate-pulse" />
                      <span className="text-xs font-semibold text-white tabular-nums">
                        Grabando audio · {formatDuration(recordSeconds)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => stopVoiceRecording(true)}
                        className="px-2.5 py-1.5 rounded-lg bg-[#262626] hover:bg-[#363636] text-xs text-[#ED4956] font-semibold cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        onClick={() => stopVoiceRecording(false)}
                        className="px-3 py-1.5 rounded-lg bg-[#0095F6] hover:bg-[#1877F2] text-xs text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Square className="w-3 h-3 fill-white" />
                        Enviar audio
                      </button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSendText} className="flex items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept="image/*,video/*,audio/*,.pdf,.zip,.doc,.docx,.txt"
                      onChange={(e) => void handleUploadAttachments(e.target.files)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => fileInputRef.current?.click()}
                      className="p-2.5 rounded-lg bg-[#181818] hover:bg-[#262626] text-[#F5F5F5] cursor-pointer disabled:opacity-50"
                      title="Enviar foto, vídeo o archivo (hasta 300 MB)"
                      aria-label="Adjuntar archivo"
                    >
                      <Paperclip className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => setShowPollComposer((v) => !v)}
                      className={`p-2.5 rounded-lg transition-colors cursor-pointer disabled:opacity-50 ${
                        showPollComposer
                          ? 'bg-[#0095F6] text-white'
                          : 'bg-[#181818] hover:bg-[#262626] text-[#F5F5F5]'
                      }`}
                      title="Crear encuesta"
                      aria-label="Crear encuesta"
                    >
                      <BarChart2 className="w-4 h-4" />
                    </button>

                    <input
                      type="text"
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      maxLength={SCHEMA_LIMITS.chatMessageMax}
                      placeholder={
                        uploadProgress !== null
                          ? `Subiendo ${uploadProgress}%...`
                          : sending
                          ? 'Enviando...'
                          : 'Escribe un mensaje...'
                      }
                      className="flex-1 h-10 px-3.5 rounded-xl bg-[#121212] border border-[#262626] focus:border-[#404040] text-sm text-white placeholder-[#737373] outline-none"
                    />

                    {text.trim() ? (
                      <button
                        type="submit"
                        disabled={sending}
                        className="p-2.5 rounded-lg bg-[#0095F6] hover:bg-[#1877F2] text-white cursor-pointer disabled:opacity-50"
                        aria-label="Enviar mensaje"
                      >
                        <Send className="w-4 h-4" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={sending}
                        onClick={() => void startVoiceRecording()}
                        className="p-2.5 rounded-lg bg-[#0095F6] hover:bg-[#1877F2] text-white cursor-pointer disabled:opacity-50"
                        title="Grabar nota de voz"
                        aria-label="Grabar nota de voz"
                      >
                        <Mic className="w-4 h-4" />
                      </button>
                    )}
                  </form>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {/* Create Group Modal */}
      {showCreateGroup && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !creatingGroup && setShowCreateGroup(false)}
        >
          <form
            onSubmit={handleCreateGroupSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[420px] bg-[#121212] border border-[#262626] rounded-xl overflow-hidden flex flex-col max-h-[85vh]"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#262626]">
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <Users className="w-4 h-4 text-[#0095F6]" />
                Nuevo grupo
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateGroup(false)}
                className="text-[#A8A8A8] hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 space-y-4 overflow-y-auto">
              {/* Photo & Name */}
              <div className="flex items-center gap-3">
                <input
                  ref={groupPhotoInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    const file = e.target.files?.[0] || null;
                    setNewGroupPhotoFile(file);
                    if (newGroupPhotoPreview) URL.revokeObjectURL(newGroupPhotoPreview);
                    setNewGroupPhotoPreview(file ? URL.createObjectURL(file) : '');
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => groupPhotoInputRef.current?.click()}
                  className="w-14 h-14 rounded-full bg-[#1C1C1C] border border-[#333333] hover:border-[#0095F6] flex items-center justify-center overflow-hidden shrink-0 cursor-pointer"
                  title="Foto del grupo (opcional)"
                >
                  {newGroupPhotoPreview ? (
                    <img
                      src={newGroupPhotoPreview}
                      alt="Grupo"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Camera className="w-5 h-5 text-[#A8A8A8]" />
                  )}
                </button>
                <div className="flex-1 min-w-0">
                  <label className="text-[11px] text-[#A8A8A8] block mb-1">
                    Nombre del grupo
                  </label>
                  <input
                    type="text"
                    value={newGroupName}
                    onChange={(e) => setNewGroupName(e.target.value)}
                    maxLength={SCHEMA_LIMITS.groupNameMax}
                    placeholder="Ej: Los de siempre 🔥"
                    className="w-full px-3 py-2 rounded-lg bg-[#1A1A1A] border border-[#262626] text-sm text-white placeholder-[#737373] outline-none"
                    required
                  />
                </div>
              </div>

              {/* Select Friends */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[#F5F5F5]">
                  Elegir miembros ({newGroupMembers.size} seleccionados)
                </p>
                <div className="max-h-[260px] overflow-y-auto divide-y divide-[#1E1E1E] border border-[#262626] rounded-lg bg-[#0B0B0B]">
                  {friends.length === 0 ? (
                    <p className="p-4 text-center text-xs text-[#A8A8A8]">
                      No hay otros amigos en el círculo todavía.
                    </p>
                  ) : (
                    friends.map((friend) => {
                      const checked = newGroupMembers.has(friend.uid);
                      return (
                        <button
                          key={friend.uid}
                          type="button"
                          onClick={() =>
                            setNewGroupMembers((prev) => {
                              const next = new Set(prev);
                              if (next.has(friend.uid)) next.delete(friend.uid);
                              else next.add(friend.uid);
                              return next;
                            })
                          }
                          className="w-full px-3 py-2.5 flex items-center justify-between gap-3 hover:bg-[#141414] cursor-pointer text-left"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Avatar
                              src={friend.photoURL}
                              username={friend.username}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-white truncate">
                                {friend.username}
                              </p>
                              <p className="text-[11px] text-[#A8A8A8] truncate">
                                {friend.displayName}
                              </p>
                            </div>
                          </div>
                          <span
                            className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                              checked
                                ? 'bg-[#0095F6] border-[#0095F6] text-white'
                                : 'border-[#404040] bg-transparent'
                            }`}
                          >
                            {checked && <Check className="w-3.5 h-3.5" />}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            <div className="p-3 border-t border-[#262626] flex justify-end gap-2">
              <button
                type="button"
                disabled={creatingGroup}
                onClick={() => setShowCreateGroup(false)}
                className="px-4 py-2 rounded-lg bg-[#262626] hover:bg-[#363636] text-xs font-semibold text-white cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={creatingGroup || !newGroupName.trim() || newGroupMembers.size === 0}
                className="px-4 py-2 rounded-lg bg-[#0095F6] hover:bg-[#1877F2] disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
              >
                {creatingGroup ? 'Creando...' : `Crear grupo (${newGroupMembers.size + 1})`}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Group Info & Management Modal */}
      {showGroupInfo && activeGroup && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowGroupInfo(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[440px] bg-[#121212] border border-[#262626] rounded-xl overflow-hidden flex flex-col max-h-[85vh]"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#262626]">
              <h3 className="text-sm font-semibold text-white">Información del grupo</h3>
              <button
                type="button"
                onClick={() => setShowGroupInfo(false)}
                className="text-[#A8A8A8] hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 space-y-5 overflow-y-auto">
              {/* Group Avatar & Rename */}
              <div className="flex items-center gap-3">
                <input
                  ref={editGroupPhotoInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => void handleUpdateGroupPhoto(e.target.files)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={savingGroupInfo}
                  onClick={() => editGroupPhotoInputRef.current?.click()}
                  className="relative group cursor-pointer shrink-0"
                  title="Cambiar foto del grupo"
                >
                  <GroupAvatar
                    photoURL={activeGroup.groupPhotoURL}
                    name={activeGroup.groupName}
                    size="lg"
                  />
                  <span className="absolute inset-0 rounded-full bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                    <Camera className="w-5 h-5 text-white" />
                  </span>
                </button>
                <div className="flex-1 min-w-0 space-y-2">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={editGroupName}
                      onChange={(e) => setEditGroupName(e.target.value)}
                      maxLength={SCHEMA_LIMITS.groupNameMax}
                      className="flex-1 px-3 py-1.5 rounded-lg bg-[#1A1A1A] border border-[#262626] text-sm text-white outline-none"
                    />
                    <button
                      type="button"
                      disabled={savingGroupInfo || !editGroupName.trim()}
                      onClick={() => void handleSaveGroupName()}
                      className="px-3 py-1.5 rounded-lg bg-[#0095F6] hover:bg-[#1877F2] disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
                    >
                      Guardar
                    </button>
                  </div>
                  <p className="text-[11px] text-[#A8A8A8]">
                    {activeGroup.participants.length} miembros en el grupo
                  </p>
                </div>
              </div>

              {/* Current Members */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[#A8A8A8] uppercase tracking-wider">
                  Miembros
                </p>
                <div className="divide-y divide-[#1E1E1E] border border-[#262626] rounded-lg bg-[#0B0B0B]">
                  {activeGroup.participants.map((uid) => {
                    const member = memberByUid.get(uid);
                    const isMemberAdmin = activeGroup.adminIds?.includes(uid);
                    const isMe = uid === currentMember.uid;
                    return (
                      <div
                        key={uid}
                        className="px-3 py-2.5 flex items-center justify-between gap-2"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setShowGroupInfo(false);
                            onOpenProfile(uid);
                          }}
                          className="flex items-center gap-2.5 min-w-0 cursor-pointer text-left"
                        >
                          <Avatar
                            src={member?.photoURL}
                            username={member?.username || 'amigo'}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-white truncate">
                              {member?.username || uid} {isMe ? '(Tú)' : ''}
                            </p>
                            {isMemberAdmin && (
                              <span className="text-[10px] text-[#0095F6] font-semibold">
                                Admin del grupo
                              </span>
                            )}
                          </div>
                        </button>

                        {isGroupAdmin && !isMe && (
                          <button
                            type="button"
                            disabled={savingGroupInfo}
                            onClick={() => void handleRemoveMemberFromGroup(uid)}
                            className="p-1.5 rounded-lg bg-[#1A1A1A] hover:bg-[#262626] text-[#ED4956] cursor-pointer"
                            title="Quitar del grupo"
                          >
                            <UserMinus className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Add Other Friends */}
              {friends.some((f) => !activeGroup.participants.includes(f.uid)) && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-[#A8A8A8] uppercase tracking-wider">
                    Añadir amigos al grupo
                  </p>
                  <div className="divide-y divide-[#1E1E1E] border border-[#262626] rounded-lg bg-[#0B0B0B]">
                    {friends
                      .filter((f) => !activeGroup.participants.includes(f.uid))
                      .map((friend) => (
                        <div
                          key={friend.uid}
                          className="px-3 py-2 flex items-center justify-between gap-2"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Avatar
                              src={friend.photoURL}
                              username={friend.username}
                              size="sm"
                            />
                            <span className="text-sm text-white truncate">
                              {friend.username}
                            </span>
                          </div>
                          <button
                            type="button"
                            disabled={savingGroupInfo}
                            onClick={() => void handleAddMemberToGroup(friend.uid)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0095F6]/20 hover:bg-[#0095F6]/30 text-[#0095F6] text-xs font-semibold cursor-pointer"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                            Añadir
                          </button>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>

            <div className="p-3 border-t border-[#262626] flex items-center justify-between">
              <button
                type="button"
                disabled={savingGroupInfo}
                onClick={() => void handleLeaveGroup()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#ED4956]/15 hover:bg-[#ED4956]/25 text-xs font-semibold text-[#ED4956] cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                Salir del grupo
              </button>
              <button
                type="button"
                onClick={() => setShowGroupInfo(false)}
                className="px-4 py-2 rounded-lg bg-[#262626] hover:bg-[#363636] text-xs font-semibold text-white cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
