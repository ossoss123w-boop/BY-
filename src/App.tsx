import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { Camera, Film, ImagePlus, Radio } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityView } from './components/ActivityView';
import { AuthGate } from './components/AuthGate';
import { CallModal, type OutgoingCallRequest } from './components/CallModal';
import { CreateModal, type CreateMode } from './components/CreateModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExploreView } from './components/ExploreView';
import { FriendsAdminModal } from './components/FriendsAdminModal';
import { LeftSidebar } from './components/LeftSidebar';
import { LikesModal } from './components/LikesModal';
import { LiveRoomModal } from './components/LiveRoomModal';
import { MessagesView } from './components/MessagesView';
import { MobileBottomBar, MobileTopBar } from './components/MobileNav';
import { PostCard } from './components/PostCard';
import { PostDetailModal } from './components/PostDetailModal';
import { ProfileView } from './components/ProfileView';
import {
  NotificationPermissionBanner,
  OfflineIndicator,
  PWAInstallButton,
} from './components/PWAControls';
import { ReelsView } from './components/ReelsView';
import { RightSidebar } from './components/RightSidebar';
import { StoriesTray, type StoryGroup } from './components/StoriesTray';
import { StoryViewerModal } from './components/StoryViewerModal';
import { ADMIN_EMAIL, auth, db, handleFirestoreError, OperationType } from './lib/firebase';
import { showSystemNotification } from './lib/pushService';
import { bootstrapAdminMember, prefetchMediaUrls, toggleFollow } from './lib/socialService';
import type {
  ActivityNotification,
  CallMode,
  CallSession,
  ChatThread,
  LiveSession,
  Member,
  NavTab,
  Post,
  Story,
} from './types/social';

function ByOussamaApp() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [currentMember, setCurrentMember] = useState<Member | null>(null);
  const [memberLookupError, setMemberLookupError] = useState('');

  const [members, setMembers] = useState<Member[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [stories, setStories] = useState<Story[]>([]);
  const [followingIds, setFollowingIds] = useState<Set<string>>(new Set());
  const [savedPostIds, setSavedPostIds] = useState<Set<string>>(new Set());
  const [notifications, setNotifications] = useState<ActivityNotification[]>([]);
  const [chats, setChats] = useState<ChatThread[]>([]);
  const [activeLives, setActiveLives] = useState<LiveSession[]>([]);
  const [incomingCall, setIncomingCall] = useState<CallSession | null>(null);
  const [outgoingCall, setOutgoingCall] = useState<OutgoingCallRequest | null>(null);
  const [liveModalState, setLiveModalState] = useState<{
    live: LiveSession | null;
    startAsHost: boolean;
  } | null>(null);

  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [feedFilter, setFeedFilter] = useState<'for_you' | 'following'>('for_you');
  const [viewedProfileUid, setViewedProfileUid] = useState<string | null>(null);
  const [chatTargetUid, setChatTargetUid] = useState<string | null>(null);

  const [createMode, setCreateMode] = useState<CreateMode | null>(null);
  const [selectedPost, setSelectedPost] = useState<Post | null>(null);
  const [likesPost, setLikesPost] = useState<Post | null>(null);
  const [storyViewerGroupIdx, setStoryViewerGroupIdx] = useState<number | null>(null);
  const [seenStoryIds, setSeenStoryIds] = useState<Set<string>>(new Set());
  const [inviteModalOpen, setInviteModalOpen] = useState(false);

  const seenNotifEventKeysRef = useRef<Set<string>>(new Set());
  const [visibleFeedCount, setVisibleFeedCount] = useState(12);
  const feedSentinelRef = useRef<HTMLDivElement | null>(null);

  // 1. Auth Listener + Member Subscription (with instant cached profile hydration)
  useEffect(() => {
    let unsubMember: (() => void) | undefined;

    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (unsubMember) {
        unsubMember();
        unsubMember = undefined;
      }

      if (!user) {
        setCurrentMember(null);
        setBootstrapping(false);
        return;
      }

      const cacheKey = `byoussama_member_v1_${user.uid}`;
      let hydratedFromCache = false;
      try {
        const rawCached = localStorage.getItem(cacheKey);
        if (rawCached) {
          const parsed = JSON.parse(rawCached) as Member;
          if (parsed && parsed.uid === user.uid) {
            setCurrentMember(parsed);
            setBootstrapping(false);
            hydratedFromCache = true;
          }
        }
      } catch {
        // Ignore storage read errors
      }

      if (!hydratedFromCache) {
        setBootstrapping(true);
      }
      setMemberLookupError('');
      const memberRef = doc(db, 'members', user.uid);
      unsubMember = onSnapshot(
        memberRef,
        async (snap) => {
          setMemberLookupError('');
          if (snap.exists()) {
            const memberData = snap.data() as Member;
            setCurrentMember(memberData);
            try {
              localStorage.setItem(cacheKey, JSON.stringify(memberData));
            } catch {
              // Ignore quota errors
            }
            setBootstrapping(false);
          } else if (user.email === ADMIN_EMAIL && user.emailVerified) {
            try {
              const adminMember = await bootstrapAdminMember(user);
              setCurrentMember(adminMember);
              try {
                localStorage.setItem(cacheKey, JSON.stringify(adminMember));
              } catch {
                // Ignore quota errors
              }
            } finally {
              setBootstrapping(false);
            }
          } else {
            try {
              localStorage.removeItem(cacheKey);
            } catch {
              // Ignore storage cleanup error
            }
            setCurrentMember(null);
            setBootstrapping(false);
          }
        },
        (err) => {
          setBootstrapping(false);
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
            setMemberLookupError(
              'Firestore bloqueó el acceso. Ve a Firebase Console (insta-399f7) → Firestore → Reglas, pega las reglas y pulsa Publicar.',
            );
            return;
          }
          handleFirestoreError(err, OperationType.GET, `members/${user.uid}`);
        },
      );
    });

    return () => {
      unsubAuth();
      if (unsubMember) unsubMember();
    };
  }, []);

  const currentUid = currentMember?.uid;

  // 2. Circle Listeners (only attached when authenticated & verified member)
  useEffect(() => {
    if (!authReady || !currentUid) return;

    let postsHydrated = false;
    let storiesHydrated = false;
    let notifsHydrated = false;
    let chatsHydrated = false;
    let livesHydrated = false;
    const chatUpdatedAtMap = new Map<string, number>();

    const unsubMembers = onSnapshot(
      query(collection(db, 'members'), where('visibility', '==', 'circle'), limit(100)),
      (snap) => {
        setMembers(snap.docs.map((d) => d.data() as Member));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'members'),
    );

    const unsubPosts = onSnapshot(
      query(collection(db, 'posts'), where('visibility', '==', 'circle'), limit(100)),
      (snap) => {
        const sorted = snap.docs
          .map((d) => d.data() as Post)
          .sort(
            (a, b) =>
              (b.createdAt?.toMillis?.() ?? Date.now()) -
              (a.createdAt?.toMillis?.() ?? Date.now()),
          );
        if (postsHydrated) {
          for (const change of snap.docChanges()) {
            if (change.type === 'added') {
              const p = change.doc.data() as Post;
              if (p.authorId !== currentUid && !seenNotifEventKeysRef.current.has(`post_${p.id}`)) {
                seenNotifEventKeysRef.current.add(`post_${p.id}`);
                void showSystemNotification({
                  title: `@${p.authorUsername} en By Oussama`,
                  body:
                    p.kind === 'reel'
                      ? `Subió un nuevo Reel${p.caption ? `: ${p.caption.slice(0, 70)}` : ''}`
                      : `Subió una publicación${p.caption ? `: ${p.caption.slice(0, 70)}` : ''}`,
                  tag: `post_${p.id}`,
                });
              }
            }
          }
        }
        postsHydrated = true;
        setPosts(sorted);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'posts'),
    );

    const unsubStories = onSnapshot(
      query(collection(db, 'stories'), where('visibility', '==', 'circle'), limit(100)),
      (snap) => {
        const now = Date.now();
        const active = snap.docs
          .map((d) => d.data() as Story)
          .filter((s) => (s.expiresAt?.toMillis?.() ?? now + 1000) > now)
          .sort(
            (a, b) =>
              (a.createdAt?.toMillis?.() ?? Date.now()) -
              (b.createdAt?.toMillis?.() ?? Date.now()),
          );
        if (storiesHydrated) {
          for (const change of snap.docChanges()) {
            if (change.type === 'added') {
              const st = change.doc.data() as Story;
              if (
                st.authorId !== currentUid &&
                !seenNotifEventKeysRef.current.has(`story_${st.id}`)
              ) {
                seenNotifEventKeysRef.current.add(`story_${st.id}`);
                void showSystemNotification({
                  title: `Nueva historia · @${st.authorUsername}`,
                  body: st.caption ? st.caption.slice(0, 80) : 'Subió una historia nueva',
                  tag: `story_${st.id}`,
                });
              }
            }
          }
        }
        storiesHydrated = true;
        setStories(active);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'stories'),
    );

    const unsubFollows = onSnapshot(
      query(collection(db, 'follows'), where('visibility', '==', 'circle'), limit(200)),
      (snap) => {
        const myFollowing = new Set<string>();
        for (const d of snap.docs) {
          const data = d.data() as { followerId: string; targetId: string };
          if (data.followerId === currentUid) {
            myFollowing.add(data.targetId);
          }
        }
        setFollowingIds(myFollowing);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'follows'),
    );

    const unsubSaves = onSnapshot(
      query(collection(db, 'members', currentUid, 'saves'), limit(100)),
      (snap) => {
        setSavedPostIds(new Set(snap.docs.map((d) => d.id)));
      },
      (err) =>
        handleFirestoreError(err, OperationType.LIST, `members/${currentUid}/saves`),
    );

    const unsubNotifs = onSnapshot(
      query(
        collection(db, 'notifications'),
        where('recipientId', '==', currentUid),
        limit(60),
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as ActivityNotification)
          .sort(
            (a, b) =>
              (b.createdAt?.toMillis?.() ?? Date.now()) -
              (a.createdAt?.toMillis?.() ?? Date.now()),
          );
        if (notifsHydrated) {
          for (const change of snap.docChanges()) {
            if (change.type === 'added') {
              const n = change.doc.data() as ActivityNotification;
              if (!n.read && !seenNotifEventKeysRef.current.has(`notif_${n.id}`)) {
                seenNotifEventKeysRef.current.add(`notif_${n.id}`);
                void showSystemNotification({
                  title: `@${n.actorUsername} · By Oussama`,
                  body: n.previewText || 'Interactuó contigo',
                  tag: `notif_${n.id}`,
                });
              }
            }
          }
        }
        notifsHydrated = true;
        setNotifications(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'notifications'),
    );

    const unsubChats = onSnapshot(
      query(
        collection(db, 'chats'),
        where('participants', 'array-contains', currentUid),
        limit(80),
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as ChatThread)
          .sort(
            (a, b) =>
              (b.updatedAt?.toMillis?.() ?? Date.now()) -
              (a.updatedAt?.toMillis?.() ?? Date.now()),
          );

        if (chatsHydrated) {
          for (const c of list) {
            const updatedMs = c.updatedAt?.toMillis?.() ?? 0;
            const prevMs = chatUpdatedAtMap.get(c.id) ?? 0;
            if (
              updatedMs > prevMs &&
              c.lastSenderId !== currentUid &&
              c.unreadBy.includes(currentUid) &&
              c.lastMessageText
            ) {
              void showSystemNotification({
                title:
                  c.isGroup && c.groupName
                    ? `${c.groupName} · By Oussama`
                    : 'Nuevo mensaje en By Oussama',
                body: c.lastMessageText,
                tag: `chat_${c.id}`,
              });
            }
            chatUpdatedAtMap.set(c.id, updatedMs);
          }
        } else {
          for (const c of list) {
            chatUpdatedAtMap.set(c.id, c.updatedAt?.toMillis?.() ?? 0);
          }
        }
        chatsHydrated = true;
        setChats(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'chats'),
    );

    const unsubCalls = onSnapshot(
      query(
        collection(db, 'calls'),
        where('participants', 'array-contains', currentUid),
        limit(15),
      ),
      (snap) => {
        const now = Date.now();
        const ringingForMe = snap.docs
          .map((d) => d.data() as CallSession)
          .filter(
            (c) =>
              c.calleeId === currentUid &&
              c.status === 'ringing' &&
              now - (c.createdAt?.toMillis?.() ?? now) < 90_000,
          )
          .sort(
            (a, b) =>
              (b.createdAt?.toMillis?.() ?? now) - (a.createdAt?.toMillis?.() ?? now),
          );

        const latest = ringingForMe[0] || null;
        if (latest && !seenNotifEventKeysRef.current.has(`call_${latest.id}`)) {
          seenNotifEventKeysRef.current.add(`call_${latest.id}`);
          void showSystemNotification({
            title:
              latest.mode === 'video' ? '📹 Videollamada entrante' : '📞 Llamada entrante',
            body: `@${latest.callerUsername} te está llamando`,
            tag: `call_${latest.id}`,
          });
        }
        setIncomingCall(latest);
      },
      () => {
        // Non-fatal call listener error
      },
    );

    const unsubLives = onSnapshot(
      query(collection(db, 'lives'), where('visibility', '==', 'circle'), limit(30)),
      (snap) => {
        const now = Date.now();
        const liveList = snap.docs
          .map((d) => d.data() as LiveSession)
          .filter(
            (l) =>
              l.status === 'live' &&
              now - (l.updatedAt?.toMillis?.() ?? now) < 2 * 60 * 60 * 1000,
          )
          .sort(
            (a, b) =>
              (b.createdAt?.toMillis?.() ?? now) - (a.createdAt?.toMillis?.() ?? now),
          );

        if (livesHydrated) {
          for (const l of liveList) {
            if (
              l.hostId !== currentUid &&
              !seenNotifEventKeysRef.current.has(`live_${l.id}`)
            ) {
              seenNotifEventKeysRef.current.add(`live_${l.id}`);
              void showSystemNotification({
                title: `🔴 @${l.hostUsername} está en DIRECTO`,
                body: l.title || 'Toca para ver el directo en tiempo real',
                tag: `live_${l.id}`,
              });
            }
          }
        } else {
          for (const l of liveList) {
            seenNotifEventKeysRef.current.add(`live_${l.id}`);
          }
        }
        livesHydrated = true;
        setActiveLives(liveList);
      },
      () => {
        // Non-fatal live listener error
      },
    );

    return () => {
      unsubMembers();
      unsubPosts();
      unsubStories();
      unsubFollows();
      unsubSaves();
      unsubNotifs();
      unsubChats();
      unsubCalls();
      unsubLives();
    };
  }, [authReady, currentUid]);

  // Group stories by author
  const storyGroups: StoryGroup[] = useMemo(() => {
    const map = new Map<string, StoryGroup>();
    for (const st of stories) {
      const existing = map.get(st.authorId);
      if (existing) {
        existing.stories.push(st);
      } else {
        map.set(st.authorId, {
          authorId: st.authorId,
          authorUsername: st.authorUsername,
          authorPhotoURL: st.authorPhotoURL,
          stories: [st],
        });
      }
    }
    return Array.from(map.values());
  }, [stories]);

  const feedPosts = useMemo(() => {
    if (feedFilter === 'for_you') return posts;
    return posts.filter(
      (p) => p.authorId === currentMember?.uid || followingIds.has(p.authorId),
    );
  }, [currentMember?.uid, feedFilter, followingIds, posts]);

  const visibleFeedPosts = useMemo(
    () => feedPosts.slice(0, visibleFeedCount),
    [feedPosts, visibleFeedCount],
  );

  // Background prefetch of avatars, story images, and feed photos so scrolling & viewing feel instant
  useEffect(() => {
    if (!currentUid) return;
    const priorityUrls: string[] = [];

    if (currentMember?.photoURL) priorityUrls.push(currentMember.photoURL);
    for (const m of members.slice(0, 20)) {
      if (m.photoURL) priorityUrls.push(m.photoURL);
    }
    for (const st of stories.slice(0, 12)) {
      if (st.authorPhotoURL) priorityUrls.push(st.authorPhotoURL);
      if (st.mediaType === 'image' && st.mediaUrl) priorityUrls.push(st.mediaUrl);
    }
    for (const p of feedPosts.slice(0, 14)) {
      if (p.authorPhotoURL) priorityUrls.push(p.authorPhotoURL);
      const firstMedia = p.mediaItems[0];
      if (firstMedia?.mediaType === 'image' && firstMedia.url) {
        priorityUrls.push(firstMedia.url);
      }
    }

    prefetchMediaUrls(priorityUrls, 4);
  }, [currentMember?.photoURL, currentUid, feedPosts, members, stories]);

  useEffect(() => {
    setVisibleFeedCount(12);
  }, [feedFilter]);

  useEffect(() => {
    const sentinel = feedSentinelRef.current;
    if (!sentinel || visibleFeedCount >= feedPosts.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleFeedCount((c) => Math.min(feedPosts.length, c + 12));
        }
      },
      { rootMargin: '500px 0px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [feedPosts.length, visibleFeedCount]);

  const reels = useMemo(() => {
    const explicitReels = posts.filter((p) => p.kind === 'reel');
    if (explicitReels.length > 0) return explicitReels;
    return posts.filter((p) => p.mediaItems[0]?.mediaType === 'video');
  }, [posts]);

  const savedPosts = useMemo(
    () => posts.filter((p) => savedPostIds.has(p.id)),
    [posts, savedPostIds],
  );

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications],
  );

  const unreadMessagesCount = useMemo(
    () => chats.filter((c) => currentUid && c.unreadBy.includes(currentUid)).length,
    [chats, currentUid],
  );

  useEffect(() => {
    if (!currentUid) return;
    try {
      const raw = localStorage.getItem(`byoussama_seen_${currentUid}`);
      if (raw) {
        const parsed = JSON.parse(raw) as string[];
        if (Array.isArray(parsed)) {
          setSeenStoryIds(new Set(parsed));
        }
      }
    } catch {
      // Ignore storage read errors
    }
  }, [currentUid]);

  const handleMarkStorySeen = useCallback(
    (storyId: string) => {
      setSeenStoryIds((prev) => {
        if (prev.has(storyId)) return prev;
        const next = new Set(prev);
        next.add(storyId);
        if (currentUid) {
          try {
            localStorage.setItem(
              `byoussama_seen_${currentUid}`,
              JSON.stringify(Array.from(next).slice(-200)),
            );
          } catch {
            // Ignore storage write errors
          }
        }
        return next;
      });
    },
    [currentUid],
  );

  const openProfile = (uid: string) => {
    setViewedProfileUid(uid);
    setActiveTab('profile');
  };

  const handleToggleFollowByUid = (targetUid: string) => {
    if (!currentMember) return;
    const target = members.find((m) => m.uid === targetUid);
    if (!target) return;
    void toggleFollow(currentMember, target, followingIds.has(targetUid));
  };

  const handleOpenChatWithUid = (uid: string) => {
    setChatTargetUid(uid);
    setActiveTab('messages');
  };

  const handleStartCall = (target: Member, mode: CallMode) => {
    setOutgoingCall({ target, mode });
  };

  if (!authReady || bootstrapping || !currentMember) {
    return (
      <AuthGate
        firebaseUser={firebaseUser}
        bootstrapping={!authReady || bootstrapping}
        permissionError={memberLookupError}
        onMemberJoined={(member) => setCurrentMember(member)}
      />
    );
  }

  const profileMember =
    (viewedProfileUid ? members.find((m) => m.uid === viewedProfileUid) : null) ||
    currentMember;

  return (
    <div className="min-h-screen bg-black text-[#F5F5F5]">
      <OfflineIndicator />

      {/* Left Navigation Rail / Sidebar (Desktop) */}
      <LeftSidebar
        activeTab={activeTab}
        onSelectTab={(tab) => {
          if (tab === 'profile') setViewedProfileUid(currentMember.uid);
          setActiveTab(tab);
        }}
        onOpenCreate={() => setCreateMode('post')}
        onOpenLive={() => setLiveModalState({ live: null, startAsHost: true })}
        onOpenMembersModal={() => setInviteModalOpen(true)}
        onSignOut={() => void signOut(auth)}
        currentMember={currentMember}
        unreadCount={unreadCount}
        unreadMessagesCount={unreadMessagesCount}
        activeLivesCount={activeLives.length}
      />

      {/* Mobile Top Bar & Bottom Nav */}
      <MobileTopBar
        activeTab={activeTab}
        onSelectTab={(tab) => {
          if (tab === 'profile') setViewedProfileUid(currentMember.uid);
          setActiveTab(tab);
        }}
        onOpenCreate={() => setCreateMode('post')}
        onOpenLive={() => setLiveModalState({ live: null, startAsHost: true })}
        unreadCount={unreadCount}
        unreadMessagesCount={unreadMessagesCount}
        activeLivesCount={activeLives.length}
      />

      {/* Main Content Area offset for LeftSidebar */}
      <main className="md:pl-[72px] xl:pl-[244px] pb-16 md:pb-8 min-h-screen">
        {activeTab === 'home' && (
          <div className="max-w-[970px] mx-auto px-2 sm:px-4 pt-3 md:pt-5 flex justify-center gap-8">
            {/* Center Feed Column */}
            <div className="w-full max-w-[630px] space-y-2">
              <PWAInstallButton />
              <NotificationPermissionBanner uid={currentMember.uid} />

              {/* Live Now Alert Banner */}
              {activeLives.length > 0 && (
                <div className="max-w-[540px] mx-auto px-2 md:px-0">
                  <button
                    type="button"
                    onClick={() =>
                      setLiveModalState({ live: activeLives[0], startAsHost: false })
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl bg-gradient-to-r from-[#FF3040]/20 via-[#E1306C]/15 to-[#121212] border border-[#FF3040]/40 hover:border-[#FF3040] flex items-center justify-between gap-3 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#FF3040] text-[10px] font-extrabold text-white uppercase shrink-0">
                        <Radio className="w-3 h-3 animate-pulse" />
                        EN VIVO
                      </span>
                      <span className="text-xs font-semibold text-white truncate">
                        @{activeLives[0].hostUsername} está transmitiendo ahora
                        {activeLives[0].title ? ` · ${activeLives[0].title}` : ''}
                      </span>
                    </div>
                    <span className="text-[11px] font-bold text-[#FF3040] shrink-0">
                      Ver ahora →
                    </span>
                  </button>
                </div>
              )}

              {/* Top Tabs ("Para ti" | "Siguiendo") */}
              <div className="flex items-center gap-6 px-2 pb-2 border-b border-[#1A1A1A] max-w-[470px] mx-auto">
                <button
                  type="button"
                  onClick={() => setFeedFilter('for_you')}
                  className={`text-base font-bold pb-1 transition-colors cursor-pointer whitespace-nowrap ${
                    feedFilter === 'for_you'
                      ? 'text-white'
                      : 'text-[#737373] hover:text-[#A8A8A8]'
                  }`}
                >
                  Para ti
                </button>
                <button
                  type="button"
                  onClick={() => setFeedFilter('following')}
                  className={`text-base font-bold pb-1 transition-colors cursor-pointer whitespace-nowrap ${
                    feedFilter === 'following'
                      ? 'text-white'
                      : 'text-[#737373] hover:text-[#A8A8A8]'
                  }`}
                >
                  Siguiendo
                </button>
              </div>

              {/* Stories & Live Row */}
              <div className="max-w-[540px] mx-auto">
                <StoriesTray
                  currentMember={currentMember}
                  storyGroups={storyGroups}
                  activeLives={activeLives}
                  seenStoryIds={seenStoryIds}
                  onOpenStoryGroup={(idx) => setStoryViewerGroupIdx(idx)}
                  onAddStory={() => setCreateMode('story')}
                  onOpenLive={(live) => setLiveModalState({ live, startAsHost: false })}
                  onStartLive={() => setLiveModalState({ live: null, startAsHost: true })}
                />
              </div>

              {/* Feed Posts */}
              <div className="pt-1 space-y-2">
                {feedPosts.length === 0 ? (
                  <div className="max-w-[470px] mx-auto border border-[#262626] rounded-xl bg-[#0B0B0B] p-8 text-center space-y-4 mt-4">
                    <div className="w-16 h-16 rounded-full border border-[#363636] mx-auto flex items-center justify-center text-white">
                      <Camera className="w-7 h-7" />
                    </div>
                    <div className="space-y-1.5">
                      <h2 className="text-base font-semibold text-white">
                        {feedFilter === 'following'
                          ? 'Aún no sigues a nadie con publicaciones'
                          : 'El feed de By Oussama está listo'}
                      </h2>
                      <p className="text-xs text-[#A8A8A8] leading-relaxed">
                        Sube fotos graciosas, vídeos, reels, historias o cualquier archivo con tus amigos.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => setCreateMode('post')}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0095F6] hover:bg-[#1877F2] text-xs font-semibold text-white cursor-pointer"
                      >
                        <ImagePlus className="w-4 h-4" />
                        Subir Post
                      </button>
                      <button
                        type="button"
                        onClick={() => setCreateMode('reel')}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#262626] hover:bg-[#363636] text-xs font-semibold text-white cursor-pointer"
                      >
                        <Film className="w-4 h-4" />
                        Subir Reel
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    {visibleFeedPosts.map((post, idx) => (
                      <PostCard
                        key={post.id}
                        post={post}
                        currentMember={currentMember}
                        members={members}
                        isFollowingAuthor={followingIds.has(post.authorId)}
                        isSaved={savedPostIds.has(post.id)}
                        hasAuthorStory={storyGroups.some((g) => g.authorId === post.authorId)}
                        onToggleFollowAuthor={() => handleToggleFollowByUid(post.authorId)}
                        onOpenComments={(p) => setSelectedPost(p)}
                        onOpenLikes={(p) => setLikesPost(p)}
                        onOpenAuthorProfile={openProfile}
                        onOpenAuthorStory={(uid) => {
                          const storyIdx = storyGroups.findIndex((g) => g.authorId === uid);
                          if (storyIdx !== -1) setStoryViewerGroupIdx(storyIdx);
                        }}
                        priority={idx < 3}
                      />
                    ))}
                    {visibleFeedCount < feedPosts.length && (
                      <div ref={feedSentinelRef} className="h-12 flex items-center justify-center">
                        <button
                          type="button"
                          onClick={() =>
                            setVisibleFeedCount((c) => Math.min(feedPosts.length, c + 12))
                          }
                          className="px-4 py-1.5 rounded-lg bg-[#1A1A1A] hover:bg-[#262626] text-xs font-medium text-[#A8A8A8] cursor-pointer"
                        >
                          Cargar más publicaciones
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Right Sidebar */}
            <RightSidebar
              currentMember={currentMember}
              members={members}
              followingIds={followingIds}
              onToggleFollow={(friend) =>
                void toggleFollow(currentMember, friend, followingIds.has(friend.uid))
              }
              onOpenProfile={openProfile}
              onOpenExplore={() => setActiveTab('explore')}
              onOpenMembersModal={() => setInviteModalOpen(true)}
            />
          </div>
        )}

        {activeTab === 'reels' && (
          <ReelsView
            reels={reels}
            currentMember={currentMember}
            members={members}
            followingIds={followingIds}
            savedPostIds={savedPostIds}
            onToggleFollow={handleToggleFollowByUid}
            onOpenComments={(p) => setSelectedPost(p)}
            onOpenLikes={(p) => setLikesPost(p)}
            onOpenProfile={openProfile}
            onOpenCreateReel={() => setCreateMode('reel')}
          />
        )}

        {activeTab === 'explore' && (
          <ExploreView
            posts={posts}
            members={members}
            followingIds={followingIds}
            currentMember={currentMember}
            onToggleFollow={(friend) =>
              void toggleFollow(currentMember, friend, followingIds.has(friend.uid))
            }
            onOpenPost={(p) => setSelectedPost(p)}
            onOpenProfile={openProfile}
          />
        )}

        {activeTab === 'messages' && (
          <MessagesView
            currentMember={currentMember}
            members={members}
            chats={chats}
            initialFriendUid={chatTargetUid}
            onStartCall={handleStartCall}
            onOpenProfile={openProfile}
          />
        )}

        {activeTab === 'activity' && (
          <ActivityView
            notifications={notifications}
            posts={posts}
            onOpenPost={(p) => setSelectedPost(p)}
            onOpenProfile={openProfile}
          />
        )}

        {activeTab === 'profile' && (
          <ProfileView
            member={profileMember}
            currentMember={currentMember}
            posts={posts}
            savedPosts={savedPosts}
            isFollowing={followingIds.has(profileMember.uid)}
            onToggleFollow={() => handleToggleFollowByUid(profileMember.uid)}
            onOpenPost={(p) => setSelectedPost(p)}
            onOpenCreate={() => setCreateMode('post')}
            onOpenInvites={() => setInviteModalOpen(true)}
            onOpenChat={handleOpenChatWithUid}
            onStartCall={(target) => handleStartCall(target, 'audio')}
          />
        )}
      </main>

      <MobileBottomBar
        activeTab={activeTab}
        onSelectTab={(tab) => {
          if (tab === 'profile') setViewedProfileUid(currentMember.uid);
          setActiveTab(tab);
        }}
        currentMember={currentMember}
        unreadMessagesCount={unreadMessagesCount}
      />

      {/* Modals */}
      {createMode && (
        <CreateModal
          initialMode={createMode}
          currentMember={currentMember}
          onClose={() => setCreateMode(null)}
          onCreated={(mode) => {
            if (mode === 'reel') setActiveTab('reels');
            if (mode === 'post') setActiveTab('home');
          }}
          onStartLive={() => setLiveModalState({ live: null, startAsHost: true })}
        />
      )}

      {selectedPost && (
        <PostDetailModal
          post={selectedPost}
          currentMember={currentMember}
          members={members}
          isSaved={savedPostIds.has(selectedPost.id)}
          onClose={() => setSelectedPost(null)}
          onOpenLikes={(p) => setLikesPost(p)}
          onOpenAuthorProfile={openProfile}
        />
      )}

      {likesPost && (
        <LikesModal
          postId={likesPost.id}
          members={members}
          currentMember={currentMember}
          followingIds={followingIds}
          onToggleFollow={handleToggleFollowByUid}
          onOpenProfile={openProfile}
          onClose={() => setLikesPost(null)}
        />
      )}

      {storyViewerGroupIdx !== null && storyGroups.length > 0 && (
        <StoryViewerModal
          groups={storyGroups}
          initialGroupIndex={storyViewerGroupIdx}
          currentMember={currentMember}
          onMarkSeen={handleMarkStorySeen}
          onOpenProfile={openProfile}
          onClose={() => setStoryViewerGroupIdx(null)}
        />
      )}

      {inviteModalOpen && (
        <FriendsAdminModal
          currentMember={currentMember}
          members={members}
          onClose={() => setInviteModalOpen(false)}
          onOpenProfile={openProfile}
        />
      )}

      {(outgoingCall || incomingCall) && (
        <CallModal
          currentMember={currentMember}
          outgoingRequest={outgoingCall}
          incomingCall={outgoingCall ? null : incomingCall}
          onClose={() => {
            setOutgoingCall(null);
            setIncomingCall(null);
          }}
        />
      )}

      {liveModalState && (
        <LiveRoomModal
          currentMember={currentMember}
          liveSession={liveModalState.live}
          startAsHost={liveModalState.startAsHost}
          onOpenProfile={openProfile}
          onClose={() => setLiveModalState(null)}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ByOussamaApp />
    </ErrorBoundary>
  );
}
