export type AnimatedProperty = 'position' | 'rotation' | 'scale';
export type KeyframeInterpolation = 'step' | 'linear' | 'smooth';

export interface TransformKeyframe {
  frame: number;
  value: [number, number, number];
  interpolation: KeyframeInterpolation;
}

export interface TransformAnimationTrack {
  objectId: string;
  property: AnimatedProperty;
  keyframes: TransformKeyframe[];
}

export interface BoneAnimationTrack {
  objectId: string;
  boneId: string;
  keyframes: TransformKeyframe[];
}

export interface AnimationClip {
  id: string;
  name: string;
  duration: number;
  tracks: TransformAnimationTrack[];
  boneTracks?: BoneAnimationTrack[];
}

export interface AnimationDocument {
  version: 1;
  fps: number;
  activeClipId: string;
  clips: AnimationClip[];
}

export const createDefaultAnimation = (): AnimationDocument => ({
  version: 1,
  fps: 24,
  activeClipId: 'clip-main',
  clips: [{ id: 'clip-main', name: 'Main Action', duration: 120, tracks: [] }],
});

export function validateAnimationDocument(value: unknown): value is AnimationDocument {
  if (!value || typeof value !== 'object') return false;
  const doc = value as Partial<AnimationDocument>;
  if (doc.version !== 1 || !Number.isFinite(doc.fps) || (doc.fps as number) < 1 || (doc.fps as number) > 240 || !Array.isArray(doc.clips) || !doc.clips.length) return false;
  const clips = doc.clips as AnimationClip[];
  if (clips.some((clip) => !clip || typeof clip !== 'object')) return false;
  if (!clips.some((clip) => clip.id === doc.activeClipId)) return false;
  const clipIds = new Set<string>();
  for (const clip of clips) {
    if (typeof clip.id !== 'string' || !clip.id || clipIds.has(clip.id) || typeof clip.name !== 'string' || !Number.isInteger(clip.duration) || clip.duration < 1 || clip.duration > 100000 || !Array.isArray(clip.tracks)) return false;
    clipIds.add(clip.id);
    const trackIds = new Set<string>();
    for (const track of clip.tracks) {
      if (!track || typeof track !== 'object') return false;
      const key = `${track.objectId}:${track.property}`;
      if (typeof track.objectId !== 'string' || !track.objectId || !['position', 'rotation', 'scale'].includes(track.property) || trackIds.has(key) || !Array.isArray(track.keyframes)) return false;
      trackIds.add(key);
      let previous = -1;
      for (const frame of track.keyframes) {
        if (!frame || typeof frame !== 'object' || !Number.isInteger(frame.frame) || frame.frame < 0 || frame.frame > clip.duration || frame.frame <= previous || !Array.isArray(frame.value) || frame.value.length !== 3 || !frame.value.every((part) => typeof part === 'number' && Number.isFinite(part)) || !['step', 'linear', 'smooth'].includes(frame.interpolation)) return false;
        previous = frame.frame;
      }
    }
    if (clip.boneTracks !== undefined && !Array.isArray(clip.boneTracks)) return false;
    const boneTrackIds = new Set<string>();
    for (const track of clip.boneTracks ?? []) {
      if (!track || typeof track !== 'object' || typeof track.objectId !== 'string' || !track.objectId || typeof track.boneId !== 'string' || !track.boneId || boneTrackIds.has(`${track.objectId}:${track.boneId}`) || !Array.isArray(track.keyframes)) return false;
      boneTrackIds.add(`${track.objectId}:${track.boneId}`);
      let previous = -1;
      for (const frame of track.keyframes) {
        if (!frame || typeof frame !== 'object' || !Number.isInteger(frame.frame) || frame.frame < 0 || frame.frame > clip.duration || frame.frame <= previous || !Array.isArray(frame.value) || frame.value.length !== 3 || !frame.value.every((part) => typeof part === 'number' && Number.isFinite(part)) || !['step', 'linear', 'smooth'].includes(frame.interpolation)) return false;
        previous = frame.frame;
      }
    }
  }
  return true;
}

export function sampleTrack(track: TransformAnimationTrack, frame: number): [number, number, number] | undefined {
  const keys = track.keyframes;
  if (!keys.length) return undefined;
  if (frame <= keys[0].frame) return [...keys[0].value];
  const last = keys[keys.length - 1];
  if (frame >= last.frame) return [...last.value];
  const rightIndex = keys.findIndex((key) => key.frame >= frame);
  const right = keys[rightIndex];
  const left = keys[rightIndex - 1];
  if (left.interpolation === 'step') return [...left.value];
  let amount = (frame - left.frame) / (right.frame - left.frame);
  if (left.interpolation === 'smooth') amount = amount * amount * (3 - 2 * amount);
  return left.value.map((value, index) => value + (right.value[index] - value) * amount) as [number, number, number];
}

export function upsertBoneKeyframe(track: BoneAnimationTrack | undefined, objectId: string, boneId: string, frame: number, value: [number, number, number], interpolation: KeyframeInterpolation = 'smooth'): BoneAnimationTrack {
  const result: BoneAnimationTrack = track ? { ...track, keyframes: [...track.keyframes] } : { objectId, boneId, keyframes: [] };
  const existing = result.keyframes.findIndex((key) => key.frame === frame);
  const keyframe: TransformKeyframe = { frame, value: [...value], interpolation };
  if (existing >= 0) result.keyframes[existing] = keyframe; else result.keyframes.push(keyframe);
  result.keyframes.sort((a, b) => a.frame - b.frame);
  return result;
}

export function upsertTransformKeyframe(track: TransformAnimationTrack | undefined, objectId: string, property: AnimatedProperty, frame: number, value: [number, number, number], interpolation: KeyframeInterpolation = 'smooth'): TransformAnimationTrack {
  const result: TransformAnimationTrack = track ? { ...track, keyframes: [...track.keyframes] } : { objectId, property, keyframes: [] };
  const existing = result.keyframes.findIndex((key) => key.frame === frame);
  const keyframe: TransformKeyframe = { frame, value: [...value], interpolation };
  if (existing >= 0) result.keyframes[existing] = keyframe;
  else result.keyframes.push(keyframe);
  result.keyframes.sort((a, b) => a.frame - b.frame);
  return result;
}
