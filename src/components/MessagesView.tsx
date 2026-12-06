import {
  collection,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  ArrowLeft,
  FileText,
  Mic,
  Paperclip,
  Phone,
  PhoneCall,
  Send,
  Square,
  Trash2,
  Video,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useResolvedMediaUrl } from '../hooks/useResolvedMediaUrl';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  deleteChatMessage,
  ensureDirectChat,
  formatRelativeTimeEs,
  getDirectChatId,
  markChatRead,
  sendChatMessage,
  uploadFilesToServer,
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

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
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

  const [selectedFriendUid, setSelectedFriendUid] = useState<string | null>(
    initialFriendUid || null,
  );
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Audio recording state
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordSecondsRef = useRef(0);
  const discardAudioRef = useRef(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (initialFriendUid) {
      setSelectedFriendUid(initialFriendUid);
    }
  }, [initialFriendUid]);

  const chatByFriendUid = useMemo(() => {
    const map = new Map<string, ChatThread>();
    for (const c of chats) {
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

  const selectedFriend = useMemo(
    () => friends.find((f) => f.uid === selectedFriendUid) || null,
    [friends, selectedFriendUid],
  );

  const activeChatId = selectedFriend
    ? getDirectChatId(currentMember.uid, selectedFriend.uid)
    : null;
  const activeThread = selectedFriend ? chatByFriendUid.get(selectedFriend.uid) : undefined;

  // Ensure chat doc exists & mark read when opened
  useEffect(() => {
    if (!selectedFriend) {
      setMessages([]);
      return;
    }

    let cancelled = false;
    const chatId = getDirectChatId(currentMember.uid, selectedFriend.uid);
    let unsubMsgs: (() => void) | undefined;

    void ensureDirectChat(currentMember, selectedFriend).then(() => {
      if (cancelled) return;
      unsubMsgs = onSnapshot(
        query(
          collection(db, 'chats', chatId, 'messages'),
          where('visibility', '==', 'circle'),
          limit(120),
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
        (err) => handleFirestoreError(err, OperationType.LIST, `chats/${chatId}/messages`),
      );
    });

    return () => {
      cancelled = true;
      if (unsubMsgs) unsubMsgs();
    };
  }, [currentMember, selectedFriend]);

  // Mark thread read when messages arrive while open
  useEffect(() => {
    if (!activeChatId || !activeThread) return;
    if (activeThread.unreadBy.includes(currentMember.uid)) {
      void markChatRead(activeChatId, currentMember.uid, activeThread.unreadBy);
    }
  }, [activeChatId, activeThread, currentMember.uid, messages.length]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, selectedFriendUid]);

  // Clean up audio recording timer on unmount
  useEffect(() => {
    return () => {
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        discardAudioRef.current = true;
        mediaRecorderRef.current.stop();
      }
    };
  }, []);

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFriend || !activeChatId || !text.trim() || sending) return;
    const body = text.trim();
    setText('');
    setSending(true);
    setErrorMsg('');
    try {
      await sendChatMessage({
        chatId: activeChatId,
        sender: currentMember,
        recipientUid: selectedFriend.uid,
        kind: 'text',
        text: body,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo enviar el mensaje.');
    } finally {
      setSending(false);
    }
  };

  const handleUploadAttachments = async (files: FileList | null) => {
    if (!files || files.length === 0 || !selectedFriend || !activeChatId) return;
    setSending(true);
    setErrorMsg('');
    try {
      const uploaded = await uploadFilesToServer(Array.from(files).slice(0, 4));
      for (const item of uploaded) {
        await sendChatMessage({
          chatId: activeChatId,
          sender: currentMember,
          recipientUid: selectedFriend.uid,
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
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const startVoiceRecording = async () => {
    if (!selectedFriend || !activeChatId || recording) return;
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
              recipientUid: selectedFriend.uid,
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

  return (
    <div className="max-w-[960px] mx-auto md:py-5 md:px-4 h-[calc(100vh-110px)] md:h-[calc(100vh-40px)]">
      <div className="h-full bg-[#070707] md:border md:border-[#262626] md:rounded-xl overflow-hidden flex">
        {/* Left Thread List */}
        <aside
          className={`${
            selectedFriend ? 'hidden md:flex' : 'flex'
          } w-full md:w-[300px] lg:w-[320px] flex-col border-r border-[#262626] bg-black`}
        >
          <div className="px-4 py-3.5 border-b border-[#262626] flex items-center justify-between">
            <div>
              <h1 className="text-base font-bold text-white">Mensajes</h1>
              <p className="text-[11px] text-[#A8A8A8]">
                Chats, audios y llamadas del círculo
              </p>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#141414]">
            {sortedFriends.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#A8A8A8]">
                Aún no hay otros amigos registrados en el círculo.
              </div>
            ) : (
              sortedFriends.map((friend) => {
                const thread = chatByFriendUid.get(friend.uid);
                const isUnread = thread?.unreadBy.includes(currentMember.uid) ?? false;
                const isSelected = selectedFriend?.uid === friend.uid;
                return (
                  <button
                    key={friend.uid}
                    type="button"
                    onClick={() => setSelectedFriendUid(friend.uid)}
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
                    {isUnread && <span className="w-2.5 h-2.5 rounded-full bg-[#0095F6] shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Active Conversation */}
        <section
          className={`${
            selectedFriend ? 'flex' : 'hidden md:flex'
          } flex-1 flex-col bg-[#070707] min-w-0`}
        >
          {!selectedFriend ? (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3">
              <div className="w-16 h-16 rounded-full border border-[#262626] flex items-center justify-center text-white">
                <PhoneCall className="w-7 h-7 text-[#0095F6]" />
              </div>
              <h2 className="text-base font-semibold text-white">Tus mensajes privados</h2>
              <p className="text-xs text-[#A8A8A8] max-w-xs">
                Elige a un amigo de la lista para enviar mensajes, audios, fotos o iniciar una
                llamada de voz o vídeo.
              </p>
            </div>
          ) : (
            <>
              {/* Active Chat Header */}
              <div className="px-3 sm:px-4 py-3 border-b border-[#262626] bg-black flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setSelectedFriendUid(null)}
                    className="md:hidden p-1.5 -ml-1 text-[#F5F5F5] hover:text-white cursor-pointer"
                    aria-label="Volver a mensajes"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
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
                </div>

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
              </div>

              {/* Messages List */}
              <div className="flex-1 overflow-y-auto px-3 sm:px-4 py-4 space-y-2.5">
                {messages.length === 0 ? (
                  <div className="py-12 text-center text-xs text-[#A8A8A8]">
                    Empieza la conversación con @{selectedFriend.username}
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

                    return (
                      <div
                        key={msg.id}
                        className={`flex items-end gap-2 group ${
                          isMine ? 'justify-end' : 'justify-start'
                        }`}
                      >
                        {!isMine && (
                          <Avatar
                            src={msg.senderPhotoURL}
                            username={msg.senderUsername}
                            size="xs"
                          />
                        )}

                        {isMine && (
                          <button
                            type="button"
                            onClick={() =>
                              activeChatId && void deleteChatMessage(activeChatId, msg.id)
                            }
                            className="opacity-0 group-hover:opacity-100 p-1 text-[#737373] hover:text-[#ED4956] transition-opacity cursor-pointer"
                            aria-label="Eliminar mensaje"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}

                        <div
                          className={`max-w-[78%] rounded-2xl px-3.5 py-2 space-y-1.5 ${
                            isMine
                              ? 'bg-[#0095F6] text-white rounded-br-sm'
                              : 'bg-[#1D1D1D] text-[#F5F5F5] border border-[#262626] rounded-bl-sm'
                          }`}
                        >
                          {msg.mediaUrl && <ChatBubbleMedia message={msg} />}
                          {msg.text && (
                            <p className="text-[13.5px] leading-snug whitespace-pre-wrap break-words">
                              {msg.text}
                            </p>
                          )}
                          <p
                            className={`text-[10px] ${
                              isMine ? 'text-white/75 text-right' : 'text-[#737373]'
                            }`}
                          >
                            {formatRelativeTimeEs(msg.createdAt)}
                          </p>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Error Bar */}
              {errorMsg && (
                <div className="px-4 py-1.5 bg-[#ED4956]/15 border-t border-[#ED4956]/30 text-xs text-[#ED4956]">
                  {errorMsg}
                </div>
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
                      title="Enviar foto, vídeo o archivo"
                      aria-label="Adjuntar archivo"
                    >
                      <Paperclip className="w-4 h-4" />
                    </button>

                    <input
                      type="text"
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      maxLength={SCHEMA_LIMITS.chatMessageMax}
                      placeholder={sending ? 'Enviando...' : 'Escribe un mensaje...'}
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
    </div>
  );
}
