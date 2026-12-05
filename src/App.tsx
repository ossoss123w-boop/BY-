import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { Camera, Film, ImagePlus } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityView } from './components/ActivityView';
import { AuthGate } from './components/AuthGate';
import { CreateModal, type CreateMode } from './components/CreateModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExploreView } from './components/ExploreView';
import { FriendsAdminModal } from './components/FriendsAdminModal';
import { LeftSidebar } from './components/LeftSidebar';
import { MobileBottomBar, MobileTopBar } from './components/MobileNav';
import { PostCard } from './components/PostCard';
import { PostDetailModal } from './components/PostDetailModal';
import { ProfileView } from './components/ProfileView';
import { ReelsView } from './components/ReelsView';
import { RightSidebar } from './components/RightSidebar';
import { StoriesTray, type StoryGroup } from './components/StoriesTray';
import { StoryViewerModal } from './components/StoryViewerModal';
import { ADMIN_EMAIL, auth, db, handleFirestoreError, OperationType } from './lib/firebase';
import { bootstrapAdminMember, toggleFollow } from './lib/socialService';
import type {
  ActivityNotification,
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

  const [members, setMembers] = useState<Member[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [stories, setStories] = useState<Story[]>([]);
  const [followingIds, setFollowingIds] = useState<Set<string>>(new Set());
  const [savedPostIds, setSavedPostIds] = useState<Set<string>>(new Set());
  const [notifications, setNotifications] = useState<ActivityNotification[]>([]);

  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [feedFilter, setFeedFilter] = useState<'for_you' | 'following'>('for_you');
  const [viewedProfileUid, setViewedProfileUid] = useState<string | null>(null);

  const [createMode, setCreateMode] = useState<CreateMode | null>(null);
  const [selectedPost, setSelectedPost] = useState<Post | null>(null);
  const [storyViewerGroupIdx, setStoryViewerGroupIdx] = useState<number | null>(null);
  const [seenStoryIds, setSeenStoryIds] = useState<Set<string>>(new Set());
  const [inviteModalOpen, setInviteModalOpen] = useState(false);

  // 1. Auth Listener + Member Subscription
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

      setBootstrapping(true);
      const memberRef = doc(db, 'members', user.uid);
      unsubMember = onSnapshot(
        memberRef,
        async (snap) => {
          if (snap.exists()) {
            setCurrentMember(snap.data() as Member);
            setBootstrapping(false);
          } else if (user.email === ADMIN_EMAIL && user.emailVerified) {
            try {
              const adminMember = await bootstrapAdminMember(user);
              setCurrentMember(adminMember);
            } finally {
              setBootstrapping(false);
            }
          } else {
            setCurrentMember(null);
            setBootstrapping(false);
          }
        },
        (err) => {
          setBootstrapping(false);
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
        setNotifications(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'notifications'),
    );

    return () => {
      unsubMembers();
      unsubPosts();
      unsubStories();
      unsubFollows();
      unsubSaves();
      unsubNotifs();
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

  const handleMarkStorySeen = useCallback((storyId: string) => {
    setSeenStoryIds((prev) => {
      if (prev.has(storyId)) return prev;
      const next = new Set(prev);
      next.add(storyId);
      return next;
    });
  }, []);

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

  if (!authReady || bootstrapping || !currentMember) {
    return (
      <AuthGate
        firebaseUser={firebaseUser}
        bootstrapping={!authReady || bootstrapping}
        onMemberJoined={(member) => setCurrentMember(member)}
      />
    );
  }

  const profileMember =
    (viewedProfileUid ? members.find((m) => m.uid === viewedProfileUid) : null) ||
    currentMember;

  return (
    <div className="min-h-screen bg-black text-[#F5F5F5]">
      {/* Left Navigation Rail / Sidebar (Desktop) */}
      <LeftSidebar
        activeTab={activeTab}
        onSelectTab={(tab) => {
          if (tab === 'profile') setViewedProfileUid(currentMember.uid);
          setActiveTab(tab);
        }}
        onOpenCreate={() => setCreateMode('post')}
        onOpenMembersModal={() => setInviteModalOpen(true)}
        onSignOut={() => void signOut(auth)}
        currentMember={currentMember}
        unreadCount={unreadCount}
      />

      {/* Mobile Top Bar & Bottom Nav */}
      <MobileTopBar
        activeTab={activeTab}
        onSelectTab={(tab) => {
          if (tab === 'profile') setViewedProfileUid(currentMember.uid);
          setActiveTab(tab);
        }}
        onOpenCreate={() => setCreateMode('post')}
        unreadCount={unreadCount}
      />

      {/* Main Content Area offset for LeftSidebar */}
      <main className="md:pl-[72px] xl:pl-[244px] pb-16 md:pb-8 min-h-screen">
        {activeTab === 'home' && (
          <div className="max-w-[970px] mx-auto px-2 sm:px-4 pt-3 md:pt-5 flex justify-center gap-8">
            {/* Center Feed Column */}
            <div className="w-full max-w-[630px] space-y-2">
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

              {/* Stories Row */}
              <div className="max-w-[540px] mx-auto">
                <StoriesTray
                  currentMember={currentMember}
                  storyGroups={storyGroups}
                  seenStoryIds={seenStoryIds}
                  onOpenStoryGroup={(idx) => setStoryViewerGroupIdx(idx)}
                  onAddStory={() => setCreateMode('story')}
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
                  feedPosts.map((post) => (
                    <PostCard
                      key={post.id}
                      post={post}
                      currentMember={currentMember}
                      isFollowingAuthor={followingIds.has(post.authorId)}
                      isSaved={savedPostIds.has(post.id)}
                      hasAuthorStory={storyGroups.some((g) => g.authorId === post.authorId)}
                      onToggleFollowAuthor={() => handleToggleFollowByUid(post.authorId)}
                      onOpenComments={(p) => setSelectedPost(p)}
                      onOpenAuthorProfile={openProfile}
                      onOpenAuthorStory={(uid) => {
                        const idx = storyGroups.findIndex((g) => g.authorId === uid);
                        if (idx !== -1) setStoryViewerGroupIdx(idx);
                      }}
                    />
                  ))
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
            followingIds={followingIds}
            savedPostIds={savedPostIds}
            onToggleFollow={handleToggleFollowByUid}
            onOpenComments={(p) => setSelectedPost(p)}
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
          />
        )}
      </main>

      <MobileBottomBar
        activeTab={activeTab}
        onSelectTab={(tab) => {
          if (tab === 'profile') setViewedProfileUid(currentMember.uid);
          setActiveTab(tab);
        }}
        onOpenCreate={() => setCreateMode('post')}
        currentMember={currentMember}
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
        />
      )}

      {selectedPost && (
        <PostDetailModal
          post={selectedPost}
          currentMember={currentMember}
          isSaved={savedPostIds.has(selectedPost.id)}
          onClose={() => setSelectedPost(null)}
          onOpenAuthorProfile={openProfile}
        />
      )}

      {storyViewerGroupIdx !== null && storyGroups.length > 0 && (
        <StoryViewerModal
          groups={storyGroups}
          initialGroupIndex={storyViewerGroupIdx}
          currentMember={currentMember}
          onMarkSeen={handleMarkStorySeen}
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
