import { Plus } from 'lucide-react';
import type { Member, Story } from '../types/social';
import { Avatar } from './Avatar';

export interface StoryGroup {
  authorId: string;
  authorUsername: string;
  authorPhotoURL: string;
  stories: Story[];
}

interface StoriesTrayProps {
  currentMember: Member;
  storyGroups: StoryGroup[];
  seenStoryIds: Set<string>;
  onOpenStoryGroup: (groupIndex: number) => void;
  onAddStory: () => void;
}

export function StoriesTray({
  currentMember,
  storyGroups,
  seenStoryIds,
  onOpenStoryGroup,
  onAddStory,
}: StoriesTrayProps) {
  const myGroupIndex = storyGroups.findIndex((g) => g.authorId === currentMember.uid);
  const hasMyStories = myGroupIndex !== -1;

  return (
    <div className="w-full overflow-x-auto no-scrollbar py-3 px-2 md:px-0">
      <div className="flex items-start gap-4">
        {/* Current user story bubble */}
        <div className="flex flex-col items-center gap-1.5 w-[70px] shrink-0">
          <div className="relative">
            {hasMyStories ? (
              <Avatar
                src={currentMember.photoURL}
                username={currentMember.username}
                size="lg"
                hasStory
                storySeen={storyGroups[myGroupIndex].stories.every((s) =>
                  seenStoryIds.has(s.id),
                )}
                onClick={() => onOpenStoryGroup(myGroupIndex)}
              />
            ) : (
              <button
                type="button"
                onClick={onAddStory}
                className="rounded-full p-[2px] border border-[#262626] hover:border-[#363636] transition-colors cursor-pointer"
                aria-label="Subir historia"
              >
                <Avatar
                  src={currentMember.photoURL}
                  username={currentMember.username}
                  size="lg"
                />
              </button>
            )}
            <button
              type="button"
              onClick={onAddStory}
              aria-label="Añadir nueva historia"
              className="absolute bottom-0 right-0 w-5 h-5 rounded-full bg-[#0095F6] border-2 border-black text-white flex items-center justify-center hover:bg-[#1877F2] transition-colors cursor-pointer"
            >
              <Plus className="w-3 h-3 stroke-[3]" />
            </button>
          </div>
          <span className="text-[11px] text-[#A8A8A8] truncate w-full text-center">
            Tu historia
          </span>
        </div>

        {/* Friends' active story bubbles */}
        {storyGroups.map((group, idx) => {
          if (group.authorId === currentMember.uid) return null;
          const allSeen = group.stories.every((s) => seenStoryIds.has(s.id));
          return (
            <div
              key={group.authorId}
              className="flex flex-col items-center gap-1.5 w-[70px] shrink-0"
            >
              <Avatar
                src={group.authorPhotoURL}
                username={group.authorUsername}
                size="lg"
                hasStory
                storySeen={allSeen}
                onClick={() => onOpenStoryGroup(idx)}
              />
              <span className="text-[11px] text-[#F5F5F5] truncate w-full text-center">
                {group.authorUsername}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
