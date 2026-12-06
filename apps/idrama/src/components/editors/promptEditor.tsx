import React, { useMemo, useRef, useState } from 'react';
import type { StoryNode, StoryProject } from '../../types';
import { nodeCharacters, nodeScene } from '../../lib/promptUtils';
import { Icon, MediaImg } from '../ui/ui';

interface RefItem {
  key: string;
  token: string;
  label: string;
  group: string;
  thumb?: string;
  hint?: string;
}

export function PromptEditor({
  value,
  onChange,
  project,
  node,
  rows = 3,
  placeholder,
  showReferences = true,
}: {
  value: string;
  onChange: (v: string) => void;
  project: StoryProject;
  node: StoryNode;
  rows?: number;
  placeholder?: string;
  showReferences?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [lightbox, setLightbox] = useState<string | null>(null);

  const items = useMemo<RefItem[]>(() => {
    const list: RefItem[] = [];
    let idx = 1;
    const chars = nodeCharacters(project, node);
    chars.forEach((c) => {
      list.push({
        key: `char-${c.id}`,
        token: `@${c.name}（参考图${idx}）`,
        label: `${c.name} · 参考图${idx}`,
        group: '已绑出场角色',
        thumb: c.avatarUrl || c.referenceImageUrls[0],
        hint: c.visualAnchorPrompt,
      });
      idx++;
    });
    project.characters
      .filter((c) => !node.characterIds.includes(c.id))
      .forEach((c) => {
        list.push({
          key: `char-other-${c.id}`,
          token: `@${c.name}`,
          label: `${c.name} · 点选绑定`,
          group: '其他角色',
          thumb: c.avatarUrl,
          hint: c.persona,
        });
      });
    const scene = nodeScene(project, node);
    if (scene) {
      list.push({
        key: `scene-${scene.id}`,
        token: `@${scene.name}（参考图${idx}）`,
        label: `${scene.name} · 场景锚点`,
        group: '场景',
        thumb: scene.referenceImageUrl,
        hint: scene.environmentPrompt,
      });
    }
    list.push(
      { key: 'kf', token: '@起始首帧', label: '起始首帧', group: '帧锚点', thumb: node.keyframeUrl },
      { key: 'lf', token: '@目标尾帧', label: '目标尾帧', group: '帧锚点', thumb: node.lastFrameUrl },
    );
    const speaker = chars.find((c) => node.dialogue.some((d) => d.speakerId === c.id)) || chars[0];
    if (speaker) {
      list.push({
        key: 'voice',
        token: `@${speaker.name}声线（参考音频1）`,
        label: `${speaker.name} 克隆声线`,
        group: '声线 / 动参',
        thumb: speaker.avatarUrl,
      });
    }
    return list;
  }, [project, node]);

  const filtered = items.filter((item) =>
    `${item.label} ${item.group} ${item.token}`.toLowerCase().includes(search.toLowerCase()),
  );

  const insert = (token: string) => {
    const el = ref.current;
    if (!el) {
      onChange(`${value} ${token}`);
      setMenuOpen(false);
      return;
    }
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const before = value.slice(0, start).replace(/[@＠]$/, '');
    const next = `${before}${token}${value.slice(end)}`;
    onChange(next);
    setMenuOpen(false);
    setSearch('');
    window.setTimeout(() => {
      el.focus();
      const pos = before.length + token.length;
      el.setSelectionRange(pos, pos);
    }, 0);
  };

  return (
    <div className="prompt-editor">
      <textarea
        ref={ref}
        className="textarea prompt-input"
        rows={rows}
        value={value}
        placeholder={placeholder}
        onChange={(e) => {
          onChange(e.target.value);
          const cursor = e.target.selectionStart || 0;
          if (e.target.value[cursor - 1] === '@' || e.target.value[cursor - 1] === '＠') setMenuOpen(true);
        }}
        onKeyDown={(e) => {
          if (menuOpen && e.key === 'Escape') {
            e.stopPropagation();
            setMenuOpen(false);
          }
        }}
      />
      <div className="prompt-toolbar">
        <button type="button" className="at-button" onClick={() => setMenuOpen((v) => !v)}>
          <span className="at-symbol">@</span> 引用素材
        </button>
        <span className="muted tiny">输入 @ 可插入角色、场景、帧或声线</span>
      </div>
      {menuOpen && (
        <div className="at-menu">
          <div className="at-menu-head">
            <Icon name="search" size={13} />
            <input
              autoFocus
              className="input input-sm"
              placeholder="搜索角色、场景、帧锚点…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button type="button" onClick={() => setMenuOpen(false)}>
              <Icon name="close" size={12} />
            </button>
          </div>
          <div className="at-menu-list">
            {filtered.map((item) => (
              <button
                key={item.key}
                type="button"
                className="at-menu-item"
                onClick={() => insert(item.token)}
                onDoubleClick={() => item.thumb && setLightbox(item.thumb)}
              >
                {item.thumb ? <MediaImg src={item.thumb} alt={item.label} /> : <span className="at-menu-noimg"><Icon name="image" size={13} /></span>}
                <span className="at-menu-text">
                  <span className="at-menu-label">{item.label}</span>
                  <span className="at-menu-group">{item.group}</span>
                </span>
              </button>
            ))}
            {filtered.length === 0 && <div className="muted small" style={{ padding: 10 }}>无匹配素材</div>}
          </div>
        </div>
      )}
      {showReferences && (
        <div className="ref-strip">
          {items
            .filter((item) => value.includes(`@${item.label.split(' · ')[0]}`) || value.includes(item.token))
            .slice(0, 8)
            .map((item) => (
              <div key={item.key} className="ref-mini" title={item.hint}>
                {item.thumb ? <MediaImg src={item.thumb} alt={item.label} /> : <Icon name="image" size={12} />}
                <span>{item.label}</span>
              </div>
            ))}
        </div>
      )}
      {lightbox && (
        <div className="lightbox" onClick={() => setLightbox(null)}>
          <img src={lightbox} alt="素材预览" />
        </div>
      )}
    </div>
  );
}
