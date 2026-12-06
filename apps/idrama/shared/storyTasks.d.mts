export type StoryTaskGroup = 'outline' | 'acts' | 'interaction';

export interface StoryTask {
  id: string;
  group: StoryTaskGroup;
  label: string;
  detail?: string;
}

export const CURRENT_STORY_WORKFLOW: 2;
export function storyTasks(input: { actCount: number; endingCount: number }, workflowVersion?: number): StoryTask[];
