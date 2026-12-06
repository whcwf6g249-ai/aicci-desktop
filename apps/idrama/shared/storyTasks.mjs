export const CURRENT_STORY_WORKFLOW = 2;

export function storyTasks(input, workflowVersion = CURRENT_STORY_WORKFLOW) {
  if (workflowVersion === 1) {
    return [
      { id: 'legacy-outline', group: 'outline', label: '故事设定' },
      { id: 'legacy-beats', group: 'acts', label: '主线分镜' },
      { id: 'legacy-branches', group: 'interaction', label: '互动分支与结局' },
    ];
  }
  return [
    { id: 'outline', group: 'outline', label: '全剧总纲' },
    { id: 'art', group: 'outline', label: '角色与美术' },
    ...Array.from({ length: input.actCount }, (_, index) => ({
      id: `act-${index + 1}`, group: 'acts', label: `第 ${index + 1} 幕分镜`,
    })),
    ...Array.from({ length: 2 }, (_, index) => ({
      id: `choice-${index + 1}`, group: 'interaction', label: `第 ${index + 1} 处抉择`,
    })),
    ...Array.from({ length: input.endingCount }, (_, index) => ({
      id: `ending-${index + 1}`, group: 'interaction', label: `第 ${index + 1} 个结局`,
    })),
  ];
}
