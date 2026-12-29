import type { UpdateQuery } from 'mongoose';
import type { Char } from '@/models/character';

export const CHARACTER_RELATION_FIELDS = ['items', 'equipment', 'clan'] as const;

const RELATION_FIELDS: readonly string[] = CHARACTER_RELATION_FIELDS;

function isRelationPath(path: string): boolean {
  return RELATION_FIELDS.some((field) => path === field || path.startsWith(`${field}.`));
}

function isMapLike(value: unknown): value is Map<string, unknown> {
  if (!value || typeof value !== 'object') return false;
  if (value instanceof Map) return true;

  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.get === 'function' &&
    typeof candidate.set === 'function' &&
    typeof candidate.delete === 'function' &&
    typeof candidate.toObject !== 'function'
  );
}

function isIndexSegment(segment: string): boolean {
  return /^\d+$/.test(segment);
}

function getChild(container: unknown, key: string): unknown {
  if (isMapLike(container)) {
    return container.get(key);
  }
  return (container as Record<string, unknown>)[key];
}

function setChild(container: unknown, key: string, value: unknown): void {
  if (isMapLike(container)) {
    container.set(key, value);
    return;
  }
  (container as Record<string, unknown>)[key] = value;
}

function ensureChild(container: unknown, key: string, nextSegment: string): unknown {
  const existing = getChild(container, key);
  if (existing !== null && typeof existing === 'object') {
    return existing;
  }

  const created = isIndexSegment(nextSegment) ? [] : {};
  setChild(container, key, created);
  return created;
}

function isMutableContainer(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  return Object.isExtensible(value) && !Object.isFrozen(value);
}

function cloneContainer(value: unknown): unknown {
  if (value instanceof Map) {
    return new Map(value);
  }
  if (Array.isArray(value)) {
    return [...value];
  }
  return { ...(value as Record<string, unknown>) };
}

function resolveUpdateParent(root: unknown, segments: string[], create: boolean): unknown | null {
  let parent: unknown = root;
  for (let i = 0; i < segments.length - 1; i++) {
    const segment = segments[i];
    let next: unknown;

    if (create) {
      next = ensureChild(parent, segment, segments[i + 1]);
    } else {
      next = getChild(parent, segment);
      if (next === null || typeof next !== 'object') {
        return null;
      }
    }

    // Объекты вроде charObj.magics/skills заморожены геттерами CharacterService:
    // для локального применения апдейта заменяем контейнер копией.
    if (next !== null && typeof next === 'object' && !isMutableContainer(next)) {
      const clone = cloneContainer(next);
      setChild(parent, segment, clone);
      next = clone;
    }

    parent = next;
  }
  return parent;
}

function setPath(root: unknown, path: string, value: unknown): void {
  const segments = path.split('.');
  if (segments.length === 1) {
    setChild(root, segments[0], value);
    return;
  }

  const parent = resolveUpdateParent(root, segments, true);
  setChild(parent, segments[segments.length - 1], value);
}

function unsetPath(root: unknown, path: string): void {
  const segments = path.split('.');
  if (segments.length === 1) {
    setChild(root, segments[0], undefined);
    return;
  }

  const parent = resolveUpdateParent(root, segments, false);
  if (parent == null) {
    return;
  }

  const key = segments[segments.length - 1];
  if (isMapLike(parent)) {
    parent.delete(key);
  } else if (Array.isArray(parent)) {
    parent[Number(key)] = undefined;
  } else {
    delete (parent as Record<string, unknown>)[key];
  }
}

function incPath(root: unknown, path: string, delta: unknown): void {
  const segments = path.split('.');
  const parent = resolveUpdateParent(root, segments, true);
  const key = segments[segments.length - 1];
  const increment = Number(delta ?? 0);

  if (isMapLike(parent)) {
    const current = Number(parent.get(key) ?? 0);
    parent.set(key, current + increment);
    return;
  }

  const target = parent as Record<string, unknown>;
  target[key] = Number(target[key] ?? 0) + increment;
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null) return false;

  if (typeof a === 'object' || typeof b === 'object') {
    const aObj = a as Record<string, unknown> & { toString?: () => string };
    const bObj = b as Record<string, unknown> & { toString?: () => string };
    const aHasCustomToString =
      typeof aObj.toString === 'function' && aObj.toString !== Object.prototype.toString;
    const bHasCustomToString =
      typeof bObj.toString === 'function' && bObj.toString !== Object.prototype.toString;

    if (aHasCustomToString && bHasCustomToString) {
      return String(a) === String(b);
    }

    const aId = aObj._id ?? aObj.id;
    const bId = bObj._id ?? bObj.id;
    if (aId != null && bId != null) {
      return valuesEqual(aId, bId);
    }

    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch {
      return false;
    }
  }

  return false;
}

function isEachModifier(value: unknown): value is { $each: unknown[] } {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    '$each' in (value as Record<string, unknown>)
  );
}

function getArrayForUpdate(
  root: unknown,
  path: string,
): {
  array: unknown[];
  write: (array: unknown[]) => void;
} {
  const segments = path.split('.');
  const parent = resolveUpdateParent(root, segments, true);
  const key = segments[segments.length - 1];
  let array = getChild(parent, key);

  if (array == null) {
    array = [];
    setChild(parent, key, array);
  }

  if (!Array.isArray(array)) {
    throw new Error(`Cannot apply array update to non-array path: ${path}`);
  }

  return {
    array,
    write: (nextArray) => setChild(parent, key, nextArray),
  };
}

function pushPath(root: unknown, path: string, value: unknown, addToSet: boolean): void {
  const { array } = getArrayForUpdate(root, path);
  const items = isEachModifier(value) ? value.$each : [value];

  for (const item of items) {
    if (!addToSet || !array.some((existing) => valuesEqual(existing, item))) {
      array.push(item);
    }
  }
}

function pullPath(root: unknown, path: string, value: unknown): void {
  const { array, write } = getArrayForUpdate(root, path);
  const isInModifier =
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Array.isArray((value as Record<string, unknown>).$in);
  const candidates = isInModifier ? ((value as { $in: unknown[] }).$in ?? []) : [value];

  const filtered = array.filter(
    (existing) => !candidates.some((candidate) => valuesEqual(existing, candidate)),
  );

  write(filtered);
}

function applyOperator(
  root: unknown,
  operator: string,
  payload: unknown,
  skipRelations: boolean,
): void {
  if (
    operator !== '$set' &&
    operator !== '$unset' &&
    operator !== '$inc' &&
    operator !== '$push' &&
    operator !== '$pull' &&
    operator !== '$addToSet'
  ) {
    throw new Error(`Unknown update operator: ${operator}`);
  }

  if (payload == null || typeof payload !== 'object') {
    throw new Error(`Invalid payload for update operator ${operator}`);
  }

  for (const [path, value] of Object.entries(payload as Record<string, unknown>)) {
    if (skipRelations && isRelationPath(path)) {
      continue;
    }

    switch (operator) {
      case '$set':
        setPath(root, path, value);
        break;
      case '$unset':
        unsetPath(root, path);
        break;
      case '$inc':
        incPath(root, path, value);
        break;
      case '$push':
        pushPath(root, path, value, false);
        break;
      case '$addToSet':
        pushPath(root, path, value, true);
        break;
      case '$pull':
        pullPath(root, path, value);
        break;
    }
  }
}

export function applyCharacterUpdate(
  charObj: Char,
  query: UpdateQuery<Char>,
  options: { skipRelations?: boolean } = {},
): void {
  if (!query || typeof query !== 'object') {
    return;
  }

  const skipRelations = options.skipRelations ?? false;

  for (const [key, value] of Object.entries(query)) {
    if (key.startsWith('$')) {
      applyOperator(charObj, key, value, skipRelations);
      continue;
    }

    if (skipRelations && isRelationPath(key)) {
      continue;
    }

    setPath(charObj, key, value);
  }
}
