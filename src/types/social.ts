import type { Timestamp } from 'firebase/firestore';

export const SCHEMA_LIMITS = {
  usernameMin: 2,
  usernameMax: 30,
  usernamePattern: /^[a-zA-Z0-9_.]+$/,
  displayNameMin: 1,
  displayNameMax: 50,
  bioMax: 200,
  inviteCodeMin: 4,
  inviteCodeMax: 32,
  inviteCodePattern: /^[a-zA-Z0-9_-]+$/,
  inviteLabelMax: 60,
  captionMax: 2200,
  locationMax: 80,
  commentMax: 500,
  storyCaptionMax: 220,
  fileNameMax: 120,
  previewTextMax: 140,
  chatMessageMax: 2000,
  groupNameMax: 60,
  liveTitleMax: 120,
  liveCommentMax: 300,
} as const;

export type MediaType = 'image' | 'video' | 'audio' | 'file';

export interface MediaItem {
  url: string;
  mediaType: MediaType;
  mimeType: string;
  fileName: string;
  aspectRatio?: string;
}

export interface Member {
  uid: string;
  username: string;
  displayName: string;
  photoURL: string;
  bio: string;
  role: 'admin' | 'member';
  inviteCode: string;
  visibility: 'circle';
  followersCount: number;
  followingCount: number;
  postsCount: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface Invite {
  code: string;
  label: string;
  active: boolean;
  createdBy: string;
  createdAt: Timestamp;
}

export interface Post {
  id: string;
  authorId: string;
  authorUsername: string;
  authorPhotoURL: string;
  kind: 'post' | 'reel';
  mediaItems: MediaItem[];
  caption: string;
  location: string;
  visibility: 'circle';
  likesCount: number;
  commentsCount: number;
  repostsCount: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface Comment {
  id: string;
  postId: string;
  authorId: string;
  authorUsername: string;
  authorPhotoURL: string;
  text: string;
  visibility: 'circle';
  createdAt: Timestamp;
}

export interface Story {
  id: string;
  authorId: string;
  authorUsername: string;
  authorPhotoURL: string;
  mediaUrl: string;
  mediaType: MediaType;
  mimeType: string;
  caption: string;
  bgColor: string;
  visibility: 'circle';
  createdAt: Timestamp;
  expiresAt: Timestamp;
}

export interface StoryComment {
  id: string;
  storyId: string;
  authorId: string;
  authorUsername: string;
  authorPhotoURL: string;
  text: string;
  visibility: 'circle';
  createdAt: Timestamp;
}

export interface StoryView {
  userId: string;
  username: string;
  photoURL: string;
  visibility: 'circle';
  viewedAt: Timestamp;
}

export interface StoryLike {
  userId: string;
  visibility: 'circle';
  createdAt: Timestamp;
}

export interface ActivityNotification {
  id: string;
  recipientId: string;
  actorId: string;
  actorUsername: string;
  actorPhotoURL: string;
  type: 'like' | 'comment' | 'repost' | 'follow';
  postId: string;
  postThumbUrl: string;
  previewText: string;
  read: boolean;
  createdAt: Timestamp;
}

export type ChatMessageKind = 'text' | 'image' | 'video' | 'audio' | 'file' | 'call' | 'poll';

export interface ChatThread {
  id: string;
  participants: string[];
  lastMessageText: string;
  lastMessageType: ChatMessageKind;
  lastSenderId: string;
  unreadBy: string[];
  visibility: 'circle';
  createdAt: Timestamp;
  updatedAt: Timestamp;
  isGroup?: boolean;
  groupName?: string;
  groupPhotoURL?: string;
  adminIds?: string[];
}

export interface ChatMessage {
  id: string;
  chatId: string;
  senderId: string;
  senderUsername: string;
  senderPhotoURL: string;
  kind: ChatMessageKind;
  text: string;
  mediaUrl: string;
  mimeType: string;
  fileName: string;
  durationSec: number;
  visibility: 'circle';
  createdAt: Timestamp;
  replyToId?: string;
  replyPreview?: string;
  reactions?: Record<string, string[]>;
  pollQuestion?: string;
  pollOptions?: string[];
  pollVotes?: Record<string, string>;
}

export type CallMode = 'audio' | 'video';
export type CallStatus = 'ringing' | 'active' | 'ended' | 'rejected' | 'missed';

export interface CallSession {
  id: string;
  chatId: string;
  callerId: string;
  callerUsername: string;
  callerPhotoURL: string;
  calleeId: string;
  calleeUsername: string;
  calleePhotoURL: string;
  participants: string[];
  mode: CallMode;
  status: CallStatus;
  offerSdp: string;
  answerSdp: string;
  visibility: 'circle';
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface IceCandidateDoc {
  senderId: string;
  candidate: string;
}

export type LiveStageStatus = 'viewer' | 'requested' | 'invited' | 'on_stage';
export type LiveMediaMode = 'camera' | 'screen' | 'audio';

export interface LiveSession {
  id: string;
  hostId: string;
  hostUsername: string;
  hostPhotoURL: string;
  title: string;
  status: 'live' | 'ended';
  visibility: 'circle';
  viewerCount: number;
  hostMediaMode?: LiveMediaMode;
  hostMicMuted?: boolean;
  hostCameraOff?: boolean;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface LivePeer {
  id: string;
  viewerId: string;
  viewerUsername: string;
  viewerPhotoURL: string;
  status: 'joining' | 'watching' | 'left';
  stageStatus?: LiveStageStatus;
  mediaMode?: LiveMediaMode;
  micMuted?: boolean;
  cameraOff?: boolean;
  offerSdp: string;
  answerSdp: string;
  visibility: 'circle';
  joinedAt: Timestamp;
  updatedAt: Timestamp;
}

export interface LiveStreamLink {
  id: string;
  liveId: string;
  senderId: string;
  senderPeerId: string;
  senderUsername: string;
  senderPhotoURL: string;
  receiverId: string;
  receiverPeerId: string;
  participants: string[];
  offerSdp: string;
  answerSdp: string;
  visibility: 'circle';
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface LiveComment {
  id: string;
  liveId: string;
  authorId: string;
  authorUsername: string;
  authorPhotoURL: string;
  text: string;
  kind: 'chat' | 'reaction' | 'system';
  visibility: 'circle';
  createdAt: Timestamp;
}

export type NavTab = 'home' | 'reels' | 'explore' | 'messages' | 'activity' | 'profile';
