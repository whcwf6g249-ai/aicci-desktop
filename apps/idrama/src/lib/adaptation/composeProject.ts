import type { Character, DialogueLine, Hotspot, SceneAsset, StoryNode, StoryProject, VariableDef } from '../../types';
import type { AdaptationBeat, AdaptationPlan } from '../../types/adaptation';
import { DEFAULT_EMOTIONS } from '../../constants';
import { createProject, makeChoice, makeDialogue, makeNode } from '../projectFactory';
import { generateCharacterDataUrl, generateSceneDataUrl } from '../media';
import { uid } from '../ids';
import { alignDuration } from '../promptAI';
import { DEFAULT_ART_STYLE, DEFAULT_VARIABLES } from './buildPlan';
import { buildImagePrompt, buildNegativePrompt, buildVideoPrompt } from './prompts';

const VOICE_ROTATION = ['male_calm_lead', 'female_cool_lead', 'narrator_cinematic', 'female_warm', 'male_young'];

function planVariables(plan: AdaptationPlan): VariableDef[] {
  return (plan.variables || DEFAULT_VARIABLES).map((v) => ({
    key: v.key,
    label: v.label,
    type: v.type,
    initial: v.initial,
  }));
}

function makeAdaptationCharacter(plan: AdaptationPlan, index: number): Character {
  const src = plan.characters[index];
  const persona = [
    src.persona,
    src.want ? `欲望：${src.want}` : '',
    src.secret ? `秘密：${src.secret}` : '',
    src.relationship ? `关系：${src.relationship}` : '',
  ].filter(Boolean).join('；').slice(0, 300);
  return {
    id: src.id,
    name: src.name,
    persona,
    visualAnchorPrompt: src.visualAnchor,
    avatarUrl: generateCharacterDataUrl(src.name, `${plan.id}-${src.name}`),
    referenceImageUrls: [],
    voice: {
      presetVoiceId: VOICE_ROTATION[index % VOICE_ROTATION.length],
      referenceAudioUrl: undefined,
      referenceAudioName: undefined,
      emotionWeights: { ...DEFAULT_EMOTIONS },
      speed: 1,
      randomEmotion: false,
    },
    takeImageUrls: [],
  };
}

function makeAdaptationScene(src: { id: string; name: string; environmentPrompt: string }, plan: AdaptationPlan): SceneAsset {
  return {
    id: src.id,
    name: src.name,
    environmentPrompt: src.environmentPrompt,
    referenceImageUrl: generateSceneDataUrl(src.name, `${plan.id}-${src.name}`, plan.aspect),
    bgmPrompt: `${plan.tone || '克制'}；${plan.genre || '悬疑'}氛围，低频弦乐与空间环境底噪`,
    bgmStyleTags: `${(plan.genre || '悬疑').slice(0, 10)},氛围,低频`,
    bgmInstrumental: true,
    takeImageUrls: [],
  };
}

function emotionPreset(emotion: string): DialogueLine['emotionPreset'] {
  if (/(紧张|惊疑|狐疑|对峙|爆发|愤怒|逼问|压迫)/.test(emotion)) return 'tense';
  if (/(不安|恐惧|害怕|迟疑|犹豫)/.test(emotion)) return 'wavering';
  if (/(压抑|悲伤|难过|绝望)/.test(emotion)) return 'sad';
  if (/(质问|怀疑|试探|审讯)/.test(emotion)) return 'question';
  if (/(释然|轻松|平静|温柔)/.test(emotion)) return 'calm';
  return 'calm';
}

function beatDialogue(project: StoryProject, beat: AdaptationBeat): DialogueLine[] {
  const lines = beat.lines.length
    ? beat.lines
    : [{ line: 0, speaker: '旁白', text: beat.summary || beat.visual || '本场信息待补充' }];
  return lines.slice(0, 7).map((line) => {
    const byId = line.speakerId ? project.characters.find((c) => c.id === line.speakerId) : undefined;
    const byName = project.characters.find((c) => c.name === line.speaker);
    const dialogue = makeDialogue(byId?.id || byName?.id || 'narrator', line.text);
    dialogue.emotionPreset = emotionPreset(beat.emotion);
    return dialogue;
  });
}

function shotFor(beat: AdaptationBeat, index: number): StoryNode['shotType'] {
  if (index === 0) return 'wide';
  if (beat.reveal) return 'close_up';
  if (beat.act === 3) return index % 2 ? 'close_up' : 'medium';
  return index % 3 === 0 ? 'wide' : index % 3 === 1 ? 'medium' : 'close_up';
}

function cameraFor(shot: StoryNode['shotType']): StoryNode['cameraMotion'] {
  if (shot === 'wide') return 'pan_right';
  if (shot === 'close_up') return 'zoom_in';
  return 'static';
}

function sceneOf(project: StoryProject, sceneId: string | undefined): SceneAsset | undefined {
  return project.scenes.find((s) => s.id === sceneId);
}

function charactersOf(project: StoryProject, ids: string[]): Character[] {
  return ids.map((id) => project.characters.find((c) => c.id === id)).filter(Boolean) as Character[];
}

function buildHotspots(plan: AdaptationPlan, beat: AdaptationBeat): Hotspot[] {
  const hotspots: Hotspot[] = [];
  for (const name of beat.propNames || []) {
    const prop = plan.props.find((p) => p.name === name);
    if (!prop) continue;
    hotspots.push({
      id: uid('hs'),
      label: prop.name,
      inspectText: prop.description || `${prop.name}出现在本场，细节待人工确认。`,
      xPct: 28 + hotspots.length * 20,
      yPct: 54,
      requiredToProceed: hotspots.length === 0,
      effects: hotspots.length === 0
        ? [{ variable: 'clue', expression: '+1' }]
        : [{ variable: 'trust', expression: '+1' }],
    });
    if (hotspots.length >= 3) break;
  }
  for (const text of beat.evidence || []) {
    if (hotspots.length >= 3) break;
    if (hotspots.some((h) => h.inspectText === text)) continue;
    hotspots.push({
      id: uid('hs'),
      label: `线索：${text.slice(0, 10)}`,
      inspectText: text,
      xPct: 24 + hotspots.length * 20,
      yPct: 46,
      requiredToProceed: hotspots.length === 0,
      effects: hotspots.length === 0
        ? [{ variable: 'clue', expression: '+1' }]
        : [{ variable: 'trust', expression: '+1' }],
    });
  }
  return hotspots;
}

export function composeProject(plan: AdaptationPlan): StoryProject {
  const project = createProject({ templateId: 'blank', aspect: plan.aspect, title: plan.title });
  project.synopsis = plan.logline;
  project.genre = plan.genre;
  project.artStylePrompt = plan.artStylePrompt?.trim() || DEFAULT_ART_STYLE;
  project.variables = planVariables(plan);
  project.characters = plan.characters.map((_, idx) => makeAdaptationCharacter(plan, idx));

  const sceneSources = plan.locations.length
    ? plan.locations
    : [{ id: uid('scene'), name: '主场景', environmentPrompt: '空间细节待补充，主光方向明确' }];
  project.scenes = sceneSources.map((src) => makeAdaptationScene(src, plan));

  const chapterTitles = plan.chapters?.length
    ? plan.chapters.map((chapter) => chapter.title)
    : ['第一幕：建立', '第二幕：对抗', '第三幕：收束'];
  project.chapters = chapterTitles.map((title) => ({ id: uid('chapter'), title }));

  const beatNodes = new Map<string, StoryNode>();
  const allNodes: StoryNode[] = [];
  const actOrder = new Map<number, number>();
  const nextBeatOf = new Map<string, AdaptationBeat>();

  plan.beats.forEach((beat, index) => {
    const nextBeat = plan.beats[index + 1];
    if (nextBeat) nextBeatOf.set(beat.id, nextBeat);
    const orderInAct = actOrder.get(beat.act) || 0;
    actOrder.set(beat.act, orderInAct + 1);
    const shot = shotFor(beat, index);
    const sceneId = project.scenes.some((s) => s.id === beat.locationId)
      ? beat.locationId
      : project.scenes[0]?.id;
    const characterIds = beat.characterIds.filter((id) => project.characters.some((c) => c.id === id));
    const hotspots = beat.mode === 'investigation' ? buildHotspots(plan, beat) : [];
    const type = hotspots.length ? 'investigation' : 'video_scene';
    const node = makeNode({
      title: beat.title,
      type,
      chapterId: project.chapters[Math.min(project.chapters.length - 1, Math.max(0, beat.act - 1))].id,
      x: (beat.act - 1) * 380,
      y: orderInAct * 190,
      sceneId,
      characterIds,
      shotType: shot,
      cameraMotion: cameraFor(shot),
      imagePrompt: '',
      durationSec: beat.durationSec,
      quality: '720p',
      timeoutSeconds: 12,
      dialogue: [],
      hotspots,
      nextNodeIdAfterInvestigation: undefined,
    });
    node.dialogue = beatDialogue(project, beat);
    node.durationSec = Math.max(beat.durationSec, alignDuration(node));
    const scene = sceneOf(project, sceneId);
    const chars = charactersOf(project, characterIds);
    node.imagePrompt = buildImagePrompt(project, node, beat, scene, chars, beat.propNames || []);
    node.videoPrompt = buildVideoPrompt(project, node, beat, scene, chars);
    node.negativePrompt = buildNegativePrompt('video');
    beatNodes.set(beat.id, node);
    allNodes.push(node);
  });

  // 无 Beat 时仍给出一个可编辑的最小开场，避免组装崩溃
  if (!allNodes.length) {
    const node = makeNode({
      title: '开场',
      type: 'video_scene',
      chapterId: project.chapters[0].id,
      x: 0,
      y: 0,
      sceneId: project.scenes[0]?.id,
      shotType: 'wide',
      cameraMotion: 'static',
      imagePrompt: '空场景，空间细节待补充',
      durationSec: 8,
      dialogue: [makeDialogue('narrator', '原文信息不足，需要人工补写开场。')],
      choices: [],
    });
    allNodes.push(node);
  }

  const decisionAfter = new Map(plan.decisions.map((decision) => [decision.afterBeatId, decision]));

  plan.decisions.forEach((decision) => {
    const node = beatNodes.get(decision.afterBeatId);
    if (!node) return;
    const nextBeat = nextBeatOf.get(decision.afterBeatId);
    const nextNode = nextBeat ? beatNodes.get(nextBeat.id) : undefined;
    if (!nextBeat || !nextNode) return;

    const branchNodes = new Map<string, StoryNode>();
    decision.options.forEach((option, index) => {
      if (!option.branch) return;
      const branch = makeNode({
        title: option.branch.title,
        type: 'video_scene',
        chapterId: nextNode.chapterId,
        x: nextNode.x + 180,
        y: nextNode.y + 120 + index * 280,
        sceneId: nextNode.sceneId,
        characterIds: nextNode.characterIds,
        shotType: 'close_up',
        cameraMotion: 'zoom_in',
        imagePrompt: '',
        durationSec: Math.max(6, Math.round(nextNode.durationSec * 0.7)),
        quality: '720p',
        timeoutSeconds: 12,
        dialogue: [],
      });
      branch.dialogue = [makeDialogue('narrator', option.branch!.line || option.branch!.summary)];
      branch.choices = [makeChoice('继续', nextNode.id, { isDefault: true })];
      const scene = sceneOf(project, branch.sceneId);
      const chars = charactersOf(project, branch.characterIds);
      const synthetic: AdaptationBeat = {
        ...nextBeat,
        title: option.branch.title,
        summary: option.branch.summary,
        action: option.branch.summary,
        visual: option.branch.summary,
        goal: '',
        obstacle: '',
        turn: '',
        reveal: '',
      };
      branch.imagePrompt = buildImagePrompt(project, branch, synthetic, scene, chars, []);
      branch.videoPrompt = buildVideoPrompt(project, branch, synthetic, scene, chars);
      branch.negativePrompt = buildNegativePrompt('video');
      branchNodes.set(option.id, branch);
      allNodes.push(branch);
    });

    node.choices = decision.options.map((option, idx) => {
      const target = branchNodes.get(option.id)?.id || nextNode.id;
      return makeChoice(option.label, target, {
        effects: option.effects,
        isDefault: idx === 0,
      });
    });
    node.timeoutSeconds = 12;
  });

  plan.beats.forEach((beat, index) => {
    const node = beatNodes.get(beat.id);
    if (!node) return;
    if (decisionAfter.has(beat.id)) return;
    const nextBeat = plan.beats[index + 1];
    const nextNode = nextBeat ? beatNodes.get(nextBeat.id) : undefined;
    if (!nextNode) return;
    if (node.type === 'investigation') {
      node.nextNodeIdAfterInvestigation = nextNode.id;
    } else {
      node.choices = [makeChoice('继续', nextNode.id, { isDefault: true })];
    }
  });

  const endingPlans = plan.endings.length
    ? plan.endings
    : [{ id: uid('ending'), tag: 'normal' as const, title: '普通结局', summary: '故事在此收束。', condition: undefined }];
  const lastBeat = plan.beats[plan.beats.length - 1];
  const lastNode = lastBeat ? beatNodes.get(lastBeat.id) : allNodes[0];
  const endingNodes: StoryNode[] = endingPlans.map((ending, index) => {
    const node = makeNode({
      title: ending.title,
      type: 'ending',
      chapterId: project.chapters[project.chapters.length - 1].id,
      x: 760 + index * 240,
      y: 420,
      sceneId: lastNode?.sceneId || project.scenes[0]?.id,
      characterIds: lastNode?.characterIds || [],
      shotType: 'wide',
      imagePrompt: `${ending.summary}，结局氛围，情绪落点清晰，画面无文字`,
      durationSec: 8,
      endingTag: ending.tag,
      summary: ending.summary,
      dialogue: [makeDialogue('narrator', ending.summary)],
      quality: '720p',
    });
    node.negativePrompt = buildNegativePrompt('image');
    node.videoPrompt = `共8.0s，24fps，1.0 倍真人物理常速；结局收束镜头，人物保持最终姿态，情绪落点清晰；固定机位果断推近后停住；禁慢动作、升格、延时、定格`;
    allNodes.push(node);
    return node;
  });

  if (lastNode) {
    if (lastNode.type === 'investigation') {
      lastNode.investigationChoices = endingPlans.map((ending, index) => {
        const target = endingNodes[index];
        return makeChoice(ending.title, target.id, {
          condition: ending.condition || plan.endingFallbackCondition,
          isDefault: !ending.condition,
        });
      });
      lastNode.nextNodeIdAfterInvestigation = undefined;
    } else {
      lastNode.choices = endingPlans.map((ending, index) => {
        const target = endingNodes[index];
        return makeChoice(ending.title, target.id, {
          condition: ending.condition || plan.endingFallbackCondition,
          isDefault: !ending.condition,
        });
      });
    }
  }

  project.nodes = allNodes;
  project.entryNodeId = allNodes[0]?.id || '';
  project.revision = 1;
  project.updatedAt = Date.now();
  return project;
}
