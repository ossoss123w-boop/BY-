import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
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
  type CallMode,
  type CallStatus,
  type ChatMessageKind,
  type ChatThread,
  type Invite,
  type LiveComment,
  type LiveMediaMode,
  type LiveStageStatus,
  type MediaItem,
  type MediaType,
  type Member,
  type Post,
  type Story,
} from '../types/social';
import { dispatchBackgroundPush } from './pushService';
import { getCachedMediaBlob, putCachedMediaBlob } from './mediaCache';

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

function classifyClientMediaType(mimeType: string): MediaType {
  if (mimeType.startsWith('image/') && !mimeType.includes('svg')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'audio';
  return 'file';
}

async function compressImageIfLarge(file: File): Promise<{ blob: Blob; mimeType: string }> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif' || file.type.includes('svg')) {
    return { blob: file, mimeType: file.type || 'application/octet-stream' };
  }
  if (file.size <= 180 * 1024) {
    return { blob: file, mimeType: file.type };
  }
  return new Promise((resolve) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const maxDim = 1280;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width > height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({ blob: file, mimeType: file.type });
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);

      // Prefer WebP (~35% smaller than JPEG) when supported by browser canvas
      const supportsWebp = canvas.toDataURL('image/webp').startsWith('data:image/webp');
      const targetMime = supportsWebp ? 'image/webp' : 'image/jpeg';
      const targetQuality = supportsWebp ? 0.82 : 0.84;

      canvas.toBlob(
        (result) => {
          if (result && result.size < file.size) {
            resolve({ blob: result, mimeType: targetMime });
          } else {
            resolve({ blob: file, mimeType: file.type });
          }
        },
        targetMime,
        targetQuality,
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({ blob: file, mimeType: file.type });
    };
    img.src = objectUrl;
  });
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const resolvedMediaCache = new Map<string, Promise<string>>();
const syncResolvedUrlCache = new Map<string, string>();
const prefetchedHttpUrls = new Set<string>();

export function getCachedMediaUrlSync(url?: string): string {
  if (!url) return '';
  if (!url.startsWith('fsmedia://')) return url;
  return syncResolvedUrlCache.get(url) || '';
}

async function uploadFileToFirestoreChunks(
  file: File,
  uid: string,
  onProgress?: (pct: number) => void,
): Promise<MediaItem> {
  const { blob, mimeType } = await compressImageIfLarge(file);
  const maxBytes = 300 * 1024 * 1024; // 300 MB max
  if (blob.size > maxBytes) {
    throw new Error(`"${file.name}" supera el límite de 300 MB.`);
  }

  const buffer = await blob.arrayBuffer();
  const base64 = arrayBufferToBase64(buffer);
  const chunkCharSize = 750000; // ~750 KB chars per Firestore doc (safely under 1 MiB doc limit)
  const totalChunks = Math.max(1, Math.ceil(base64.length / chunkCharSize));
  if (totalChunks > 650) {
    throw new Error(`"${file.name}" supera el límite de 300 MB.`);
  }

  const mediaId = generateId('med');
  try {
    await setDoc(doc(db, 'media', mediaId), {
      id: mediaId,
      authorId: uid,
      mimeType: mimeType.slice(0, 100),
      totalChunks,
      visibility: 'circle',
      createdAt: serverTimestamp(),
    });

    const batchSize = 5; // 5 * 750 KB = 3.75 MB per commit (under 10 MB Firestore batch limit)
    for (let i = 0; i < totalChunks; i += batchSize) {
      const batch = writeBatch(db);
      const end = Math.min(totalChunks, i + batchSize);
      for (let idx = i; idx < end; idx++) {
        const slice = base64.slice(idx * chunkCharSize, (idx + 1) * chunkCharSize);
        batch.set(doc(db, 'media', mediaId, 'chunks', `c_${idx}`), {
          index: idx,
          data: slice,
          visibility: 'circle',
        });
      }
      await batch.commit();
      if (onProgress) {
        onProgress(Math.min(100, Math.round((end / totalChunks) * 100)));
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `media/${mediaId}`);
  }

  // Warm local & IndexedDB cache immediately so the author doesn't re-download what they just uploaded
  const mediaUrl = `fsmedia://${mediaId}`;
  try {
    const objectUrl = URL.createObjectURL(blob);
    syncResolvedUrlCache.set(mediaUrl, objectUrl);
    resolvedMediaCache.set(mediaUrl, Promise.resolve(objectUrl));
    void putCachedMediaBlob(mediaId, blob);
  } catch {
    // Ignore local cache warm failure
  }

  const safeName = (file.name || 'archivo')
    .replace(/[^\w.\-\s()áéíóúñÁÉÍÓÚÑ]/g, '_')
    .slice(0, SCHEMA_LIMITS.fileNameMax);

  return {
    url: mediaUrl,
    mediaType: classifyClientMediaType(mimeType),
    mimeType: mimeType.slice(0, 100),
    fileName: safeName || 'archivo',
  };
}

export function resolveMediaUrl(url: string): Promise<string> {
  if (!url || !url.startsWith('fsmedia://')) {
    return Promise.resolve(url);
  }
  const syncHit = syncResolvedUrlCache.get(url);
  if (syncHit) {
    return Promise.resolve(syncHit);
  }
  const existing = resolvedMediaCache.get(url);
  if (existing) return existing;

  const mediaId = url.slice('fsmedia://'.length);
  const promise = (async () => {
    // 1. Try persistent IndexedDB cache first (instant ~1-3ms, zero Firestore reads)
    const cachedBlob = await getCachedMediaBlob(mediaId);
    if (cachedBlob) {
      const cachedUrl = URL.createObjectURL(cachedBlob);
      syncResolvedUrlCache.set(url, cachedUrl);
      return cachedUrl;
    }

    // 2. Fetch metadata + chunks in parallel (1 network round trip instead of 2)
    const [metaSnap, chunksSnap] = await Promise.all([
      getDoc(doc(db, 'media', mediaId)),
      getDocs(
        query(
          collection(db, 'media', mediaId, 'chunks'),
          where('visibility', '==', 'circle'),
          limit(700),
        ),
      ),
    ]);

    if (!metaSnap.exists()) return '';
    const meta = metaSnap.data() as { mimeType?: string };
    const ordered = chunksSnap.docs
      .map((d) => d.data() as { index: number; data: string })
      .sort((a, b) => a.index - b.index);

    if (ordered.length === 0) return '';

    // Decode per-chunk without concatenating huge strings on main thread
    const parts: BlobPart[] = ordered.map(
      (chunk) => base64ToUint8Array(chunk.data).buffer as ArrayBuffer,
    );
    const blob = new Blob(parts, {
      type: meta.mimeType || 'application/octet-stream',
    });

    const objectUrl = URL.createObjectURL(blob);
    syncResolvedUrlCache.set(url, objectUrl);
    void putCachedMediaBlob(mediaId, blob);
    return objectUrl;
  })().catch(() => '');

  resolvedMediaCache.set(url, promise);
  return promise;
}

export function prefetchMediaUrls(urls: string[], maxConcurrent = 4): void {
  const queue = Array.from(new Set(urls.filter(Boolean))).filter((url) => {
    if (url.startsWith('fsmedia://')) {
      return !syncResolvedUrlCache.has(url) && !resolvedMediaCache.has(url);
    }
    if (url.startsWith('http://') || url.startsWith('https://')) {
      return !prefetchedHttpUrls.has(url);
    }
    return false;
  });

  if (queue.length === 0) return;

  let cursor = 0;
  const workerCount = Math.min(maxConcurrent, queue.length);

  const runWorker = async () => {
    while (cursor < queue.length) {
      const idx = cursor++;
      const url = queue[idx];
      if (!url) continue;

      if (url.startsWith('fsmedia://')) {
        await resolveMediaUrl(url).catch(() => '');
      } else if (typeof Image !== 'undefined') {
        prefetchedHttpUrls.add(url);
        await new Promise<void>((resolve) => {
          const img = new Image();
          img.decoding = 'async';
          img.onload = () => resolve();
          img.onerror = () => resolve();
          img.src = url;
        });
      }
    }
  };

  for (let w = 0; w < workerCount; w++) {
    void runWorker();
  }
}

export async function uploadFilesToServer(
  files: File[],
  onProgress?: (pct: number) => void,
): Promise<MediaItem[]> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Debes iniciar sesión para subir archivos.');
  }
  const picked = files.slice(0, 10);

  for (const f of picked) {
    if (f.size > 300 * 1024 * 1024) {
      throw new Error(`"${f.name}" supera el límite de 300 MB.`);
    }
  }

  try {
    const token = await user.getIdToken();
    const formData = new FormData();
    for (const file of picked) {
      formData.append('files', file);
    }

    const res = await fetch('/api/upload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: formData,
    });

    const contentType = res.headers.get('content-type') || '';
    if (res.ok && contentType.includes('application/json')) {
      const data = (await res.json()) as {
        files: Array<{
          url: string;
          mediaType: 'image' | 'video' | 'audio' | 'file';
          mimeType: string;
          fileName: string;
        }>;
      };
      if (onProgress) onProgress(100);
      return data.files.map((f) => ({
        url: f.url.slice(0, 500),
        mediaType: f.mediaType,
        mimeType: f.mimeType.slice(0, 100),
        fileName: f.fileName.slice(0, SCHEMA_LIMITS.fileNameMax),
      }));
    }

    if (res.status === 413) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || 'El archivo supera el límite de 300 MB.');
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('límite')) {
      throw err;
    }
    // Static Cloudflare Workers/Pages has no /api/upload server: fall back seamlessly to Firestore chunks
  }

  const results: MediaItem[] = [];
  for (let i = 0; i < picked.length; i++) {
    const item = await uploadFileToFirestoreChunks(picked[i], user.uid, (filePct) => {
      if (onProgress) {
        const overall = Math.round(((i + filePct / 100) / picked.length) * 100);
        onProgress(overall);
      }
    });
    results.push(item);
  }
  return results;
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
    void dispatchBackgroundPush({
      title: `By Oussama · @${params.member.username}`,
      body:
        params.kind === 'reel'
          ? `Subió un nuevo Reel${params.caption ? `: ${params.caption.slice(0, 80)}` : ''}`
          : `Subió una nueva publicación${params.caption ? `: ${params.caption.slice(0, 80)}` : ''}`,
      tag: `post_${postId}`,
    });
    return postId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `posts/${postId}`);
  }
}

export async function updatePost(
  postId: string,
  updates: { caption: string; location: string },
): Promise<void> {
  try {
    await updateDoc(doc(db, 'posts', postId), {
      caption: updates.caption.trim().slice(0, SCHEMA_LIMITS.captionMax),
      location: updates.location.trim().slice(0, SCHEMA_LIMITS.locationMax),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `posts/${postId}`);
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
    void dispatchBackgroundPush({
      title: `Nueva historia · @${params.member.username}`,
      body: params.caption ? params.caption.slice(0, 100) : 'Subió una nueva historia al círculo',
      tag: `story_${storyId}`,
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
    void dispatchBackgroundPush({
      recipientIds: [params.recipientId],
      title: `@${params.actor.username} en By Oussama`,
      body: params.previewText.slice(0, SCHEMA_LIMITS.previewTextMax),
      tag: `notif_${params.type}`,
    });
  } catch {
    // Non-critical notification failure should not block primary action
  }
}

const pendingLikeOps = new Set<string>();
const pendingRepostOps = new Set<string>();

export async function toggleLike(
  post: Post,
  member: Member,
  desiredCurrentlyLiked?: boolean,
): Promise<boolean> {
  const lockKey = `${post.id}_${member.uid}`;
  if (pendingLikeOps.has(lockKey)) {
    return !Boolean(desiredCurrentlyLiked);
  }
  pendingLikeOps.add(lockKey);

  const postRef = doc(db, 'posts', post.id);
  const likeRef = doc(db, 'posts', post.id, 'likes', member.uid);
  try {
    const [postSnap, likeSnap] = await Promise.all([getDoc(postRef), getDoc(likeRef)]);
    if (!postSnap.exists()) return false;

    const currentlyLiked = likeSnap.exists();
    const currentCount = Number((postSnap.data() as { likesCount?: number }).likesCount ?? 0);

    const batch = writeBatch(db);
    if (currentlyLiked) {
      batch.delete(likeRef);
      if (currentCount > 0) {
        batch.update(postRef, { likesCount: increment(-1) });
      }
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
    return !currentlyLiked;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `posts/${post.id}/likes/${member.uid}`);
  } finally {
    pendingLikeOps.delete(lockKey);
  }
}

export async function toggleRepost(
  post: Post,
  member: Member,
  desiredCurrentlyReposted?: boolean,
): Promise<boolean> {
  const lockKey = `${post.id}_${member.uid}`;
  if (pendingRepostOps.has(lockKey)) {
    return !Boolean(desiredCurrentlyReposted);
  }
  pendingRepostOps.add(lockKey);

  const postRef = doc(db, 'posts', post.id);
  const repostRef = doc(db, 'posts', post.id, 'reposts', member.uid);
  try {
    const [postSnap, repostSnap] = await Promise.all([getDoc(postRef), getDoc(repostRef)]);
    if (!postSnap.exists()) return false;

    const currentlyReposted = repostSnap.exists();
    const currentCount = Number((postSnap.data() as { repostsCount?: number }).repostsCount ?? 0);

    const batch = writeBatch(db);
    if (currentlyReposted) {
      batch.delete(repostRef);
      if (currentCount > 0) {
        batch.update(postRef, { repostsCount: increment(-1) });
      }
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
    return !currentlyReposted;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `posts/${post.id}/reposts/${member.uid}`);
  } finally {
    pendingRepostOps.delete(lockKey);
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

export async function addStoryComment(
  story: Story,
  member: Member,
  text: string,
): Promise<void> {
  const cleanText = text.trim().slice(0, SCHEMA_LIMITS.commentMax);
  if (!cleanText) return;

  const commentId = generateId('scmt');
  const commentRef = doc(db, 'stories', story.id, 'comments', commentId);

  try {
    await setDoc(commentRef, {
      id: commentId,
      storyId: story.id,
      authorId: member.uid,
      authorUsername: member.username.slice(0, SCHEMA_LIMITS.usernameMax),
      authorPhotoURL: (member.photoURL || '').slice(0, 500),
      text: cleanText,
      visibility: 'circle',
      createdAt: serverTimestamp(),
    });

    const thumb = story.mediaType === 'image' ? story.mediaUrl : '';
    void sendNotification({
      recipientId: story.authorId,
      actor: member,
      type: 'comment',
      postId: '',
      postThumbUrl: thumb,
      previewText: `Comentó tu historia: ${cleanText}`.slice(0, SCHEMA_LIMITS.previewTextMax),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `stories/${story.id}/comments/${commentId}`);
  }
}

export async function deleteStoryComment(storyId: string, commentId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'stories', storyId, 'comments', commentId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `stories/${storyId}/comments/${commentId}`);
  }
}

export async function recordStoryView(story: Story, member: Member): Promise<void> {
  if (!story.id || !member.uid || story.authorId === member.uid) return;
  const viewRef = doc(db, 'stories', story.id, 'views', member.uid);
  try {
    const existing = await getDoc(viewRef);
    if (existing.exists()) return;
    await setDoc(viewRef, {
      userId: member.uid,
      username: member.username.slice(0, SCHEMA_LIMITS.usernameMax),
      photoURL: (member.photoURL || '').slice(0, 500),
      visibility: 'circle',
      viewedAt: serverTimestamp(),
    });
  } catch {
    // Non-critical view tracking error should not interrupt story playback
  }
}

export async function toggleStoryLike(
  story: Story,
  member: Member,
  currentlyLiked: boolean,
): Promise<void> {
  const likeRef = doc(db, 'stories', story.id, 'likes', member.uid);
  try {
    if (currentlyLiked) {
      await deleteDoc(likeRef);
    } else {
      await setDoc(likeRef, {
        userId: member.uid,
        visibility: 'circle',
        createdAt: serverTimestamp(),
      });
      const thumb = story.mediaType === 'image' ? story.mediaUrl : '';
      void sendNotification({
        recipientId: story.authorId,
        actor: member,
        type: 'like',
        postId: '',
        postThumbUrl: thumb,
        previewText: 'Le gustó tu historia ❤️',
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stories/${story.id}/likes/${member.uid}`);
  }
}

export async function sendStoryReaction(
  story: Story,
  member: Member,
  emoji: string,
): Promise<void> {
  const thumb = story.mediaType === 'image' ? story.mediaUrl : '';
  await sendNotification({
    recipientId: story.authorId,
    actor: member,
    type: 'comment',
    postId: '',
    postThumbUrl: thumb,
    previewText: `Reaccionó ${emoji} a tu historia`.slice(0, SCHEMA_LIMITS.previewTextMax),
  });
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

// ============================================================
// Direct Chats, Voice Notes & Media Messages
// ============================================================

export function getDirectChatId(uidA: string, uidB: string): string {
  return [uidA, uidB].sort().join('_');
}

export async function ensureDirectChat(
  currentMember: Member,
  otherMember: Member,
): Promise<string> {
  const chatId = getDirectChatId(currentMember.uid, otherMember.uid);
  const chatRef = doc(db, 'chats', chatId);
  try {
    const existing = await getDoc(chatRef);
    if (!existing.exists()) {
      await setDoc(chatRef, {
        id: chatId,
        participants: [currentMember.uid, otherMember.uid].sort(),
        lastMessageText: '',
        lastMessageType: 'text',
        lastSenderId: currentMember.uid,
        unreadBy: [],
        visibility: 'circle',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return chatId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `chats/${chatId}`);
  }
}

export async function createGroupChat(params: {
  creator: Member;
  groupName: string;
  groupPhotoURL?: string;
  memberUids: string[];
}): Promise<string> {
  const cleanName = params.groupName.trim().slice(0, SCHEMA_LIMITS.groupNameMax) || 'Grupo privado';
  const participants = Array.from(new Set([params.creator.uid, ...params.memberUids])).slice(0, 50);
  if (participants.length < 2) {
    throw new Error('Elige al menos a 1 amigo para crear el grupo.');
  }

  const chatId = generateId('grp');
  const chatRef = doc(db, 'chats', chatId);
  try {
    await setDoc(chatRef, {
      id: chatId,
      participants,
      lastMessageText: `${params.creator.username} creó el grupo "${cleanName}"`,
      lastMessageType: 'text',
      lastSenderId: params.creator.uid,
      unreadBy: participants.filter((id) => id !== params.creator.uid),
      visibility: 'circle',
      isGroup: true,
      groupName: cleanName,
      groupPhotoURL: (params.groupPhotoURL || '').slice(0, 500),
      adminIds: [params.creator.uid],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return chatId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `chats/${chatId}`);
  }
}

export async function updateGroupChat(params: {
  chatId: string;
  groupName?: string;
  groupPhotoURL?: string;
  participants?: string[];
  adminIds?: string[];
}): Promise<void> {
  const updates: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (typeof params.groupName === 'string') {
    updates.groupName = params.groupName.trim().slice(0, SCHEMA_LIMITS.groupNameMax) || 'Grupo';
  }
  if (typeof params.groupPhotoURL === 'string') {
    updates.groupPhotoURL = params.groupPhotoURL.trim().slice(0, 500);
  }
  if (Array.isArray(params.participants)) {
    updates.participants = Array.from(new Set(params.participants)).slice(0, 50);
  }
  if (Array.isArray(params.adminIds)) {
    updates.adminIds = Array.from(new Set(params.adminIds)).slice(0, 50);
  }
  try {
    await updateDoc(doc(db, 'chats', params.chatId), updates);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `chats/${params.chatId}`);
  }
}

export async function leaveGroupChat(chat: ChatThread, uid: string): Promise<void> {
  const nextParticipants = chat.participants.filter((id) => id !== uid);
  const nextAdmins = (chat.adminIds || []).filter((id) => id !== uid);
  if (nextParticipants.length === 0) {
    await deleteDoc(doc(db, 'chats', chat.id));
    return;
  }
  if (nextAdmins.length === 0 && nextParticipants.length > 0) {
    nextAdmins.push(nextParticipants[0]);
  }
  await updateGroupChat({
    chatId: chat.id,
    participants: nextParticipants,
    adminIds: nextAdmins,
  });
}

export async function sendChatMessage(params: {
  chatId: string;
  sender: Member;
  recipientUid?: string;
  recipientUids?: string[];
  kind: ChatMessageKind;
  text?: string;
  mediaUrl?: string;
  mimeType?: string;
  fileName?: string;
  durationSec?: number;
  replyToId?: string;
  replyPreview?: string;
  pollQuestion?: string;
  pollOptions?: string[];
}): Promise<void> {
  const cleanText = (params.text || '').trim().slice(0, SCHEMA_LIMITS.chatMessageMax);
  const cleanUrl = (params.mediaUrl || '').trim().slice(0, 500);
  if (params.kind === 'text' && !cleanText) return;

  const messageId = generateId('msg');
  const chatRef = doc(db, 'chats', params.chatId);
  const msgRef = doc(db, 'chats', params.chatId, 'messages', messageId);

  const previewSummary =
    params.kind === 'audio'
      ? '🎤 Nota de voz'
      : params.kind === 'image'
      ? '📷 Foto'
      : params.kind === 'video'
      ? '🎥 Vídeo'
      : params.kind === 'file'
      ? `📎 ${params.fileName || 'Archivo'}`
      : params.kind === 'poll'
      ? `📊 Encuesta: ${params.pollQuestion || ''}`
      : params.kind === 'call'
      ? cleanText || '📞 Llamada'
      : cleanText;

  try {
    const existingChat = await getDoc(chatRef);
    const existingData = existingChat.exists() ? (existingChat.data() as ChatThread) : null;
    const allParticipants = existingData?.participants?.length
      ? existingData.participants
      : params.recipientUids?.length
      ? Array.from(new Set([params.sender.uid, ...params.recipientUids]))
      : params.recipientUid
      ? [params.sender.uid, params.recipientUid].sort()
      : [params.sender.uid];

    const unreadTargets = allParticipants.filter((id) => id !== params.sender.uid);

    const batch = writeBatch(db);
    if (!existingChat.exists()) {
      batch.set(chatRef, {
        id: params.chatId,
        participants: allParticipants,
        lastMessageText: previewSummary.slice(0, 300),
        lastMessageType: params.kind,
        lastSenderId: params.sender.uid,
        unreadBy: unreadTargets,
        visibility: 'circle',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(chatRef, {
        lastMessageText: previewSummary.slice(0, 300),
        lastMessageType: params.kind,
        lastSenderId: params.sender.uid,
        unreadBy: unreadTargets,
        updatedAt: serverTimestamp(),
      });
    }

    const msgPayload: Record<string, unknown> = {
      id: messageId,
      chatId: params.chatId,
      senderId: params.sender.uid,
      senderUsername: params.sender.username.slice(0, SCHEMA_LIMITS.usernameMax),
      senderPhotoURL: (params.sender.photoURL || '').slice(0, 500),
      kind: params.kind,
      text: cleanText,
      mediaUrl: cleanUrl,
      mimeType: (params.mimeType || '').slice(0, 100),
      fileName: (params.fileName || '').slice(0, SCHEMA_LIMITS.fileNameMax),
      durationSec: Math.max(0, Math.min(3600, Math.round(params.durationSec || 0))),
      visibility: 'circle',
      createdAt: serverTimestamp(),
    };

    if (params.replyToId) {
      msgPayload.replyToId = params.replyToId.slice(0, 128);
      msgPayload.replyPreview = (params.replyPreview || '').slice(0, 200);
    }
    if (params.kind === 'poll' && params.pollQuestion && params.pollOptions?.length) {
      msgPayload.pollQuestion = params.pollQuestion.trim().slice(0, 200);
      msgPayload.pollOptions = params.pollOptions.map((o) => o.trim().slice(0, 80)).slice(0, 6);
      msgPayload.pollVotes = {};
    }

    batch.set(msgRef, msgPayload);
    await batch.commit();

    if (unreadTargets.length > 0) {
      const groupPrefix = existingData?.isGroup && existingData.groupName ? `[${existingData.groupName}] ` : '';
      void dispatchBackgroundPush({
        recipientIds: unreadTargets,
        title: `${groupPrefix}@${params.sender.username}`,
        body: previewSummary.slice(0, 140),
        tag: `chat_${params.chatId}`,
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `chats/${params.chatId}/messages/${messageId}`);
  }
}

export async function toggleChatMessageReaction(params: {
  chatId: string;
  messageId: string;
  emoji: string;
  uid: string;
  currentReactions?: Record<string, string[]>;
}): Promise<void> {
  const next: Record<string, string[]> = {};
  if (params.currentReactions) {
    for (const [key, list] of Object.entries(params.currentReactions)) {
      if (Array.isArray(list)) next[key] = [...list];
    }
  }
  const existingList = next[params.emoji] || [];
  if (existingList.includes(params.uid)) {
    const filtered = existingList.filter((id) => id !== params.uid);
    if (filtered.length > 0) {
      next[params.emoji] = filtered;
    } else {
      delete next[params.emoji];
    }
  } else {
    next[params.emoji] = [...existingList, params.uid];
  }

  try {
    await updateDoc(doc(db, 'chats', params.chatId, 'messages', params.messageId), {
      reactions: next,
    });
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.UPDATE,
      `chats/${params.chatId}/messages/${params.messageId}`,
    );
  }
}

export async function voteChatPoll(params: {
  chatId: string;
  messageId: string;
  optionIndex: number;
  uid: string;
  currentVotes?: Record<string, string>;
}): Promise<void> {
  const nextVotes: Record<string, string> = { ...(params.currentVotes || {}) };
  nextVotes[params.uid] = String(params.optionIndex);
  try {
    await updateDoc(doc(db, 'chats', params.chatId, 'messages', params.messageId), {
      pollVotes: nextVotes,
    });
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.UPDATE,
      `chats/${params.chatId}/messages/${params.messageId}`,
    );
  }
}

export async function markChatRead(chatId: string, uid: string, currentUnreadBy: string[]): Promise<void> {
  if (!currentUnreadBy.includes(uid)) return;
  try {
    await updateDoc(doc(db, 'chats', chatId), {
      unreadBy: currentUnreadBy.filter((id) => id !== uid),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-critical unread clear
  }
}

export async function deleteChatMessage(chatId: string, messageId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'chats', chatId, 'messages', messageId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `chats/${chatId}/messages/${messageId}`);
  }
}

// ============================================================
// WebRTC Audio & Video Call Signaling
// ============================================================

export async function createCallSession(params: {
  caller: Member;
  callee: Member;
  mode: CallMode;
  offerSdp: string;
}): Promise<string> {
  const callId = generateId('call');
  const chatId = getDirectChatId(params.caller.uid, params.callee.uid);
  try {
    await setDoc(doc(db, 'calls', callId), {
      id: callId,
      chatId,
      callerId: params.caller.uid,
      callerUsername: params.caller.username.slice(0, SCHEMA_LIMITS.usernameMax),
      callerPhotoURL: (params.caller.photoURL || '').slice(0, 500),
      calleeId: params.callee.uid,
      calleeUsername: params.callee.username.slice(0, SCHEMA_LIMITS.usernameMax),
      calleePhotoURL: (params.callee.photoURL || '').slice(0, 500),
      participants: [params.caller.uid, params.callee.uid],
      mode: params.mode,
      status: 'ringing',
      offerSdp: params.offerSdp.slice(0, 30000),
      answerSdp: '',
      visibility: 'circle',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    void dispatchBackgroundPush({
      recipientIds: [params.callee.uid],
      title: params.mode === 'video' ? '📹 Videollamada entrante' : '📞 Llamada entrante',
      body: `@${params.caller.username} te está llamando en By Oussama`,
      tag: `call_${callId}`,
    });

    return callId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `calls/${callId}`);
  }
}

export async function answerCallSession(callId: string, answerSdp: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'calls', callId), {
      answerSdp: answerSdp.slice(0, 30000),
      status: 'active',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `calls/${callId}`);
  }
}

export async function updateCallStatus(callId: string, status: CallStatus): Promise<void> {
  try {
    await updateDoc(doc(db, 'calls', callId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Ignore if call doc was already cleaned up
  }
}

export async function addCallIceCandidate(params: {
  callId: string;
  role: 'caller' | 'callee';
  senderId: string;
  candidateJson: string;
}): Promise<void> {
  const subcol = params.role === 'caller' ? 'callerCandidates' : 'calleeCandidates';
  const candId = generateId('ice');
  try {
    await setDoc(doc(db, 'calls', params.callId, subcol, candId), {
      senderId: params.senderId,
      candidate: params.candidateJson.slice(0, 4000),
    });
  } catch {
    // Ignore transient ICE candidate error after hangup
  }
}

// ============================================================
// Real-Time Live Broadcasts (WebRTC Multi-Peer + Live Chat)
// ============================================================

export async function createLiveSession(params: {
  host: Member;
  title: string;
  hostMediaMode?: LiveMediaMode;
  hostMicMuted?: boolean;
  hostCameraOff?: boolean;
}): Promise<string> {
  const liveId = generateId('live');
  const cleanTitle = params.title.trim().slice(0, SCHEMA_LIMITS.liveTitleMax);
  try {
    await setDoc(doc(db, 'lives', liveId), {
      id: liveId,
      hostId: params.host.uid,
      hostUsername: params.host.username.slice(0, SCHEMA_LIMITS.usernameMax),
      hostPhotoURL: (params.host.photoURL || '').slice(0, 500),
      title: cleanTitle,
      status: 'live',
      visibility: 'circle',
      viewerCount: 0,
      hostMediaMode: params.hostMediaMode || 'camera',
      hostMicMuted: Boolean(params.hostMicMuted),
      hostCameraOff: Boolean(params.hostCameraOff),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    void dispatchBackgroundPush({
      title: `🔴 @${params.host.username} está en DIRECTO`,
      body: cleanTitle || 'Pulsa para entrar y ver el directo en tiempo real',
      tag: `live_${liveId}`,
    });

    return liveId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `lives/${liveId}`);
  }
}

export async function updateLiveSessionHeartbeat(
  liveId: string,
  viewerCount: number,
  hostMedia?: {
    hostMediaMode?: LiveMediaMode;
    hostMicMuted?: boolean;
    hostCameraOff?: boolean;
  },
): Promise<void> {
  try {
    const payload: Record<string, unknown> = {
      viewerCount: Math.max(0, Math.round(viewerCount)),
      updatedAt: serverTimestamp(),
    };
    if (hostMedia?.hostMediaMode !== undefined) {
      payload.hostMediaMode = hostMedia.hostMediaMode;
    }
    if (hostMedia?.hostMicMuted !== undefined) {
      payload.hostMicMuted = hostMedia.hostMicMuted;
    }
    if (hostMedia?.hostCameraOff !== undefined) {
      payload.hostCameraOff = hostMedia.hostCameraOff;
    }
    await updateDoc(doc(db, 'lives', liveId), payload);
  } catch {
    // Ignore non-critical heartbeat error
  }
}

export async function endLiveSession(liveId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'lives', liveId), {
      status: 'ended',
      viewerCount: 0,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Ignore if already ended or deleted
  }
}

export async function joinLiveAsViewer(params: {
  liveId: string;
  viewer: Member;
}): Promise<string> {
  const peerId = `${params.viewer.uid}_p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`.slice(0, 96);
  try {
    await setDoc(doc(db, 'lives', params.liveId, 'peers', peerId), {
      id: peerId,
      viewerId: params.viewer.uid,
      viewerUsername: params.viewer.username.slice(0, SCHEMA_LIMITS.usernameMax),
      viewerPhotoURL: (params.viewer.photoURL || '').slice(0, 500),
      status: 'joining',
      stageStatus: 'viewer',
      mediaMode: 'camera',
      micMuted: false,
      cameraOff: false,
      offerSdp: '',
      answerSdp: '',
      visibility: 'circle',
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return peerId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `lives/${params.liveId}/peers/${peerId}`);
  }
}

export async function setLivePeerOffer(params: {
  liveId: string;
  peerId: string;
  offerSdp: string;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'lives', params.liveId, 'peers', params.peerId), {
      offerSdp: params.offerSdp.slice(0, 30000),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Ignore if viewer left before offer was written
  }
}

export async function setLivePeerAnswer(params: {
  liveId: string;
  peerId: string;
  answerSdp: string;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'lives', params.liveId, 'peers', params.peerId), {
      answerSdp: params.answerSdp.slice(0, 30000),
      status: 'watching',
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Ignore if live ended before answer was written
  }
}

export async function updateLivePeerStage(params: {
  liveId: string;
  peerId: string;
  stageStatus: LiveStageStatus;
  mediaMode?: LiveMediaMode;
  micMuted?: boolean;
  cameraOff?: boolean;
}): Promise<void> {
  try {
    const payload: Record<string, unknown> = {
      stageStatus: params.stageStatus,
      status: 'watching',
      updatedAt: serverTimestamp(),
    };
    if (params.mediaMode !== undefined) payload.mediaMode = params.mediaMode;
    if (params.micMuted !== undefined) payload.micMuted = params.micMuted;
    if (params.cameraOff !== undefined) payload.cameraOff = params.cameraOff;
    await updateDoc(doc(db, 'lives', params.liveId, 'peers', params.peerId), payload);
  } catch {
    // Ignore if peer left or live ended
  }
}

export async function hostUpdateLivePeerStage(params: {
  liveId: string;
  peerId: string;
  stageStatus: LiveStageStatus;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'lives', params.liveId, 'peers', params.peerId), {
      stageStatus: params.stageStatus,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Ignore if peer left or live ended
  }
}

export async function updateLivePeerMediaState(params: {
  liveId: string;
  peerId: string;
  mediaMode?: LiveMediaMode;
  micMuted?: boolean;
  cameraOff?: boolean;
}): Promise<void> {
  try {
    const payload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (params.mediaMode !== undefined) payload.mediaMode = params.mediaMode;
    if (params.micMuted !== undefined) payload.micMuted = params.micMuted;
    if (params.cameraOff !== undefined) payload.cameraOff = params.cameraOff;
    await updateDoc(doc(db, 'lives', params.liveId, 'peers', params.peerId), payload);
  } catch {
    // Ignore transient media state sync failure
  }
}

export async function leaveLivePeer(liveId: string, peerId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'lives', liveId, 'peers', peerId));
  } catch {
    // Ignore if already removed
  }
}

export async function addLiveIceCandidate(params: {
  liveId: string;
  peerId: string;
  role: 'host' | 'viewer';
  senderId: string;
  candidateJson: string;
}): Promise<void> {
  const subcol = params.role === 'host' ? 'hostCandidates' : 'viewerCandidates';
  const candId = generateId('lice');
  try {
    await setDoc(doc(db, 'lives', params.liveId, 'peers', params.peerId, subcol, candId), {
      senderId: params.senderId,
      candidate: params.candidateJson.slice(0, 4000),
    });
  } catch {
    // Ignore transient ICE candidate error after peer close
  }
}

export function buildLiveStreamId(
  senderUid: string,
  receiverPeerId: string,
  suffix?: string,
): string {
  const base = `${senderUid}__${receiverPeerId}`;
  const raw = suffix ? `${base}__${suffix}` : base;
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

export async function upsertLiveStreamOffer(params: {
  liveId: string;
  streamId: string;
  sender: Member;
  senderPeerId: string;
  receiverId: string;
  receiverPeerId: string;
  offerSdp: string;
}): Promise<void> {
  const ref = doc(db, 'lives', params.liveId, 'streams', params.streamId);
  try {
    await setDoc(ref, {
      id: params.streamId,
      liveId: params.liveId,
      senderId: params.sender.uid,
      senderPeerId: params.senderPeerId.slice(0, 128),
      senderUsername: params.sender.username.slice(0, SCHEMA_LIMITS.usernameMax),
      senderPhotoURL: (params.sender.photoURL || '').slice(0, 500),
      receiverId: params.receiverId,
      receiverPeerId: params.receiverPeerId.slice(0, 128),
      participants: [params.sender.uid, params.receiverId],
      offerSdp: params.offerSdp.slice(0, 30000),
      answerSdp: '',
      visibility: 'circle',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
      try {
        await updateDoc(ref, {
          offerSdp: params.offerSdp.slice(0, 30000),
          updatedAt: serverTimestamp(),
        });
        return;
      } catch (updateErr) {
        const updateMsg = updateErr instanceof Error ? updateErr.message : String(updateErr);
        if (
          updateMsg.includes('permission-denied') ||
          updateMsg.includes('Missing or insufficient permissions')
        ) {
          throw updateErr;
        }
      }
    }
  }
}

export async function setLiveStreamAnswer(params: {
  liveId: string;
  streamId: string;
  answerSdp: string;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'lives', params.liveId, 'streams', params.streamId), {
      answerSdp: params.answerSdp.slice(0, 30000),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Ignore if stream was closed
  }
}

export async function deleteLiveStream(liveId: string, streamId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'lives', liveId, 'streams', streamId));
  } catch {
    // Ignore if already deleted
  }
}

export async function addLiveStreamIceCandidate(params: {
  liveId: string;
  streamId: string;
  role: 'sender' | 'receiver';
  senderId: string;
  candidateJson: string;
}): Promise<void> {
  const subcol = params.role === 'sender' ? 'senderCandidates' : 'receiverCandidates';
  const candId = generateId('sice');
  try {
    await setDoc(doc(db, 'lives', params.liveId, 'streams', params.streamId, subcol, candId), {
      senderId: params.senderId,
      candidate: params.candidateJson.slice(0, 4000),
    });
  } catch {
    // Ignore transient ICE candidate error after close
  }
}

export async function sendLiveComment(params: {
  liveId: string;
  author: Member;
  text: string;
  kind?: LiveComment['kind'];
}): Promise<void> {
  const cleanText = params.text.trim().slice(0, SCHEMA_LIMITS.liveCommentMax);
  if (!cleanText) return;
  const commentId = generateId('lcmt');
  try {
    await setDoc(doc(db, 'lives', params.liveId, 'comments', commentId), {
      id: commentId,
      liveId: params.liveId,
      authorId: params.author.uid,
      authorUsername: params.author.username.slice(0, SCHEMA_LIMITS.usernameMax),
      authorPhotoURL: (params.author.photoURL || '').slice(0, 500),
      text: cleanText,
      kind: params.kind || 'chat',
      visibility: 'circle',
      createdAt: serverTimestamp(),
    });
  } catch {
    // Ignore non-critical live chat write failure if stream ended
  }
}


