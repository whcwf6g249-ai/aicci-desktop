import type { StoryProject } from '../types';
import { reachableFromEntry } from './graph';

export function getReleaseCoverage(project: StoryProject) {
  const ids = reachableFromEntry(project);
  const reachable = project.nodes.filter((node) => ids.has(node.id));
  const missing = reachable.filter((node) => !node.videoUrl);
  return { reachable, missing, adopted: reachable.length - missing.length };
}
