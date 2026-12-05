import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  increment,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  ADMIN_EMAIL,
  auth,
  db,
  handleFirestoreError,
  OperationType,
} from './firebase';
import {
  SCHEMA_LIMITS,
  type ActivityNotification,
  type Invite,
  type MediaItem,
  type Member,
  type Post,
} from '../types/social';

export function sanitizeUsername(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.]/g, '_')
    .replace(/_{2,}/g, '_')
    .slice(0, SCHEMA_LIMITS.usernameMax);
  if (cleaned.length >= SCHEMA_LIMITS.usernameMin) {
    return cleaned;
  }
  return `amigo_${Math.floor(100 + Math.random() * 900)}`;
}

export function generateId(prefix = 'id'): string {
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${Date.now()}_${rand}`;
}

export function formatRelativeTimeEs(ts?: Timestamp | null): string {
  if (!ts) return 'ahora';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts.toMillis()) / 1000));
  if (diffSec < 60) return 'ahora';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} d`;
  const weeks = Math.floor(days / 7);
  return `${weeks} sem`;
}

export async function uploadFilesToServer(files: File[]): Promise<MediaItem[]> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Debes iniciar sesión para subir archivos.');
  }
  const token = await user.getIdToken();
  const formData = new FormData();
  for (const file of files.slice(0, 10)) {
    formData.append('files', file);
  }

  const res = await fetch('/api/upload', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
    body: formData,
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'No se pudieron subir los archivos.');
  }

  const data = (await res.json()) as {
    files: Array<{
      url: string;
      mediaType: 'image' | 'video' | 'audio' | 'file';
      mimeType: string;
      fileName: string;
    }>;
  };

  return data.files.map((f) => ({
    url: f.url.slice(0, 500),
    mediaType: f.mediaType,
    mimeType: f.mimeType.slice(0, 100),
    fileName: f.fileName.slice(0, SCHEMA_LIMITS.fileNameMax),
  }));
}

export async function bootstrapAdminMember(user: User): Promise<Member> {
  if (user.email !== ADMIN_EMAIL || !user.emailVerified) {
    throw new Error('Solo Oussama con correo verificado puede inicializarse como administrador.');
  }
  const memberRef = doc(db, 'members', user.uid);
  const existing = await getDoc(memberRef).catch((err) =>
    handleFirestoreError(err, OperationType.GET, `members/${user.uid}`),
  );
  if (existing.exists()) {
    return existing.data() as Member;
  }

  const defaultUsername = sanitizeUsername(user.displayName || 'oussama');
  const displayName = (user.displayName || 'Oussama').slice(0, SCHEMA_LIMITS.displayNameMax);
  const photoURL = (user.photoURL || '').slice(0, 500);

  try {
    const batch = writeBatch(db);
    batch.set(memberRef, {
      uid: user.uid,
      username: defaultUsername,
      displayName,
      photoURL,
      bio: 'Creador de By Oussama',
      role: 'admin',
      inviteCode: 'ADMIN',
      visibility: 'circle',
      followersCount: 0,
      followingCount: 0,
      postsCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'members', user.uid, 'private', 'info'), {
      uid: user.uid,
      email: (user.email || '').slice(0, 160),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `members/${user.uid}`);
  }

  const created = await getDoc(memberRef);
  return created.data() as Member;
}

export async function createMemberProfile(
  user: User,
  params: { username: string; displayName: string; bio?: string },
): Promise<Member> {
  const username = sanitizeUsername(params.username);
  if (!SCHEMA_LIMITS.usernamePattern.test(username)) {
    throw new Error('El nombre de usuario solo puede tener letras, números, puntos y guiones bajos.');
  }

  const displayName =
    params.displayName.trim().slice(0, SCHEMA_LIMITS.displayNameMax) || username;
  const bio = (params.bio || '').trim().slice(0, SCHEMA_LIMITS.bioMax);
  const photoURL = (user.photoURL || '').slice(0, 500);

  const memberRef = doc(db, 'members', user.uid);
  try {
    const batch = writeBatch(db);
    batch.set(memberRef, {
      uid: user.uid,
      username,
      displayName,
      photoURL,
      bio,
      role: 'member',
      inviteCode: 'MEMBER',
      visibility: 'circle',
      followersCount: 0,
      followingCount: 0,
      postsCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'members', user.uid, 'private', 'info'), {
      uid: user.uid,
      email: (user.email || '').slice(0, 160),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `members/${user.uid}`);
  }

  const snap = await getDoc(memberRef);
  return snap.data() as Member;
}

export async function updateMemberProfile(
  uid: string,
  updates: { username: string; displayName: string; bio: string; photoURL: string },
): Promise<void> {
  const username = sanitizeUsername(updates.username);
  const displayName = updates.displayName.trim().slice(0, SCHEMA_LIMITS.displayNameMax) || username;
  const bio = updates.bio.trim().slice(0, SCHEMA_LIMITS.bioMax);
  const photoURL = updates.photoURL.trim().slice(0, 500);

  try {
    await updateDoc(doc(db, 'members', uid), {
      username,
      displayName,
      bio,
      photoURL,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `members/${uid}`);
  }
}

export async function createPost(params: {
  member: Member;
  kind: 'post' | 'reel';
  mediaItems: MediaItem[];
  caption: string;
  location: string;
}): Promise<string> {
  if (params.mediaItems.length === 0) {
    throw new Error('Selecciona al menos un archivo para publicar.');
  }
  const postId = generateId(params.kind === 'reel' ? 'reel' : 'post');
  const postRef = doc(db, 'posts', postId);
  const memberRef = doc(db, 'members', params.member.uid);

  try {
    const batch = writeBatch(db);
    batch.set(postRef, {
      id: postId,
      authorId: params.member.uid,
      authorUsername: params.member.username.slice(0, SCHEMA_LIMITS.usernameMax),
      authorPhotoURL: (params.member.photoURL || '').slice(0, 500),
      kind: params.kind,
      mediaItems: params.mediaItems.slice(0, 10),
      caption: params.caption.trim().slice(0, SCHEMA_LIMITS.captionMax),
      location: params.location.trim().slice(0, SCHEMA_LIMITS.locationMax),
      visibility: 'circle',
      likesCount: 0,
      commentsCount: 0,
      repostsCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(memberRef, {
      postsCount: increment(1),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return postId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `posts/${postId}`);
  }
}

export async function deletePost(post: Post): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'posts', post.id));
    batch.update(doc(db, 'members', post.authorId), {
      postsCount: increment(-1),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `posts/${post.id}`);
  }
}

export async function createStory(params: {
  member: Member;
  mediaUrl: string;
  mediaType: 'image' | 'video' | 'audio' | 'file';
  mimeType: string;
  caption: string;
  bgColor: string;
}): Promise<string> {
  const storyId = generateId('story');
  const expiresAt = Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000);
  try {
    await setDoc(doc(db, 'stories', storyId), {
      id: storyId,
      authorId: params.member.uid,
      authorUsername: params.member.username.slice(0, SCHEMA_LIMITS.usernameMax),
      authorPhotoURL: (params.member.photoURL || '').slice(0, 500),
      mediaUrl: params.mediaUrl.slice(0, 500),
      mediaType: params.mediaType,
      mimeType: params.mimeType.slice(0, 100),
      caption: params.caption.trim().slice(0, SCHEMA_LIMITS.storyCaptionMax),
      bgColor: params.bgColor.slice(0, 30),
      visibility: 'circle',
      createdAt: serverTimestamp(),
      expiresAt,
    });
    return storyId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `stories/${storyId}`);
  }
}

export async function deleteStory(storyId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'stories', storyId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `stories/${storyId}`);
  }
}

async function sendNotification(params: {
  recipientId: string;
  actor: Member;
  type: 'like' | 'comment' | 'repost' | 'follow';
  postId: string;
  postThumbUrl: string;
  previewText: string;
}): Promise<void> {
  if (params.recipientId === params.actor.uid) return;
  const notifId = generateId('notif');
  try {
    await setDoc(doc(db, 'notifications', notifId), {
      id: notifId,
      recipientId: params.recipientId,
      actorId: params.actor.uid,
      actorUsername: params.actor.username.slice(0, SCHEMA_LIMITS.usernameMax),
      actorPhotoURL: (params.actor.photoURL || '').slice(0, 500),
      type: params.type,
      postId: params.postId.slice(0, 128),
      postThumbUrl: params.postThumbUrl.slice(0, 500),
      previewText: params.previewText.slice(0, SCHEMA_LIMITS.previewTextMax),
      read: false,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-critical notification failure should not block primary action
  }
}

export async function toggleLike(
  post: Post,
  member: Member,
  currentlyLiked: boolean,
): Promise<void> {
  const postRef = doc(db, 'posts', post.id);
  const likeRef = doc(db, 'posts', post.id, 'likes', member.uid);
  try {
    const batch = writeBatch(db);
    if (currentlyLiked) {
      batch.delete(likeRef);
      batch.update(postRef, { likesCount: increment(-1) });
    } else {
      batch.set(likeRef, {
        userId: member.uid,
        visibility: 'circle',
        createdAt: serverTimestamp(),
      });
      batch.update(postRef, { likesCount: increment(1) });
    }
    await batch.commit();

    if (!currentlyLiked) {
      const thumb = post.mediaItems[0]?.mediaType === 'image' ? post.mediaItems[0].url : '';
      void sendNotification({
        recipientId: post.authorId,
        actor: member,
        type: 'like',
        postId: post.id,
        postThumbUrl: thumb,
        previewText: 'Le gustó tu publicación',
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `posts/${post.id}/likes/${member.uid}`);
  }
}

export async function toggleRepost(
  post: Post,
  member: Member,
  currentlyReposted: boolean,
): Promise<void> {
  const postRef = doc(db, 'posts', post.id);
  const repostRef = doc(db, 'posts', post.id, 'reposts', member.uid);
  try {
    const batch = writeBatch(db);
    if (currentlyReposted) {
      batch.delete(repostRef);
      batch.update(postRef, { repostsCount: increment(-1) });
    } else {
      batch.set(repostRef, {
        userId: member.uid,
        visibility: 'circle',
        createdAt: serverTimestamp(),
      });
      batch.update(postRef, { repostsCount: increment(1) });
    }
    await batch.commit();

    if (!currentlyReposted) {
      const thumb = post.mediaItems[0]?.mediaType === 'image' ? post.mediaItems[0].url : '';
      void sendNotification({
        recipientId: post.authorId,
        actor: member,
        type: 'repost',
        postId: post.id,
        postThumbUrl: thumb,
        previewText: 'Compartió tu publicación',
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `posts/${post.id}/reposts/${member.uid}`);
  }
}

export async function toggleSavePost(
  postId: string,
  memberUid: string,
  currentlySaved: boolean,
): Promise<void> {
  const saveRef = doc(db, 'members', memberUid, 'saves', postId);
  try {
    if (currentlySaved) {
      await deleteDoc(saveRef);
    } else {
      await setDoc(saveRef, {
        postId,
        savedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `members/${memberUid}/saves/${postId}`);
  }
}

export async function addComment(
  post: Post,
  member: Member,
  text: string,
): Promise<void> {
  const cleanText = text.trim().slice(0, SCHEMA_LIMITS.commentMax);
  if (!cleanText) return;

  const commentId = generateId('cmt');
  const postRef = doc(db, 'posts', post.id);
  const commentRef = doc(db, 'posts', post.id, 'comments', commentId);

  try {
    const batch = writeBatch(db);
    batch.set(commentRef, {
      id: commentId,
      postId: post.id,
      authorId: member.uid,
      authorUsername: member.username.slice(0, SCHEMA_LIMITS.usernameMax),
      authorPhotoURL: (member.photoURL || '').slice(0, 500),
      text: cleanText,
      visibility: 'circle',
      createdAt: serverTimestamp(),
    });
    batch.update(postRef, { commentsCount: increment(1) });
    await batch.commit();

    const thumb = post.mediaItems[0]?.mediaType === 'image' ? post.mediaItems[0].url : '';
    void sendNotification({
      recipientId: post.authorId,
      actor: member,
      type: 'comment',
      postId: post.id,
      postThumbUrl: thumb,
      previewText: cleanText.slice(0, SCHEMA_LIMITS.previewTextMax),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `posts/${post.id}/comments/${commentId}`);
  }
}

export async function deleteComment(postId: string, commentId: string): Promise<void> {
  const postRef = doc(db, 'posts', postId);
  const commentRef = doc(db, 'posts', postId, 'comments', commentId);
  try {
    const batch = writeBatch(db);
    batch.delete(commentRef);
    batch.update(postRef, { commentsCount: increment(-1) });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `posts/${postId}/comments/${commentId}`);
  }
}

export async function toggleFollow(
  currentMember: Member,
  targetMember: Member,
  currentlyFollowing: boolean,
): Promise<void> {
  if (currentMember.uid === targetMember.uid) return;
  const followId = `${currentMember.uid}_${targetMember.uid}`;
  const followRef = doc(db, 'follows', followId);
  const currentRef = doc(db, 'members', currentMember.uid);
  const targetRef = doc(db, 'members', targetMember.uid);

  try {
    const batch = writeBatch(db);
    if (currentlyFollowing) {
      batch.delete(followRef);
      batch.update(currentRef, {
        followingCount: increment(-1),
        updatedAt: serverTimestamp(),
      });
      batch.update(targetRef, {
        followersCount: increment(-1),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(followRef, {
        followerId: currentMember.uid,
        targetId: targetMember.uid,
        visibility: 'circle',
        createdAt: serverTimestamp(),
      });
      batch.update(currentRef, {
        followingCount: increment(1),
        updatedAt: serverTimestamp(),
      });
      batch.update(targetRef, {
        followersCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();

    if (!currentlyFollowing) {
      void sendNotification({
        recipientId: targetMember.uid,
        actor: currentMember,
        type: 'follow',
        postId: '',
        postThumbUrl: '',
        previewText: 'Comenzó a seguirte',
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `follows/${followId}`);
  }
}

export async function createInviteCode(
  adminUid: string,
  rawCode: string,
  label: string,
): Promise<Invite> {
  const code = rawCode.trim().toUpperCase();
  if (
    code.length < SCHEMA_LIMITS.inviteCodeMin ||
    code.length > SCHEMA_LIMITS.inviteCodeMax ||
    !SCHEMA_LIMITS.inviteCodePattern.test(code)
  ) {
    throw new Error('Usa entre 4 y 32 caracteres (letras, números, - o _).');
  }
  const cleanLabel = label.trim().slice(0, SCHEMA_LIMITS.inviteLabelMax) || 'Invitación de amigos';
  const ref = doc(db, 'invites', code);
  try {
    await setDoc(ref, {
      code,
      label: cleanLabel,
      active: true,
      createdBy: adminUid,
      createdAt: serverTimestamp(),
    });
    const snap = await getDoc(ref);
    return snap.data() as Invite;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `invites/${code}`);
  }
}

export async function toggleInviteActive(code: string, active: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'invites', code), { active });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `invites/${code}`);
  }
}

export async function markNotificationsRead(notifs: ActivityNotification[]): Promise<void> {
  const unread = notifs.filter((n) => !n.read).slice(0, 20);
  if (unread.length === 0) return;
  try {
    const batch = writeBatch(db);
    for (const n of unread) {
      batch.update(doc(db, 'notifications', n.id), { read: true });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'notifications');
  }
}
