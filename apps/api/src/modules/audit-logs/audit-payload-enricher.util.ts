const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AuditEntityLabelMaps {
  students: Map<string, string>;
  groups: Map<string, string>;
  teachers: Map<string, string>;
  assistants: Map<string, string>;
}

export interface CollectedAuditEntityIds {
  studentIds: string[];
  groupIds: string[];
  teacherIds: string[];
  assistantIds: string[];
}

export function createEmptyAuditEntityLabelMaps(): AuditEntityLabelMaps {
  return {
    students: new Map(),
    groups: new Map(),
    teachers: new Map(),
    assistants: new Map(),
  };
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

function walkCollect(
  node: unknown,
  sets: {
    studentIds: Set<string>;
    groupIds: Set<string>;
    teacherIds: Set<string>;
    assistantIds: Set<string>;
  },
) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) {
      walkCollect(item, sets);
    }
    return;
  }

  for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
    if (isUuid(val)) {
      const clean = val.trim();
      if (key === 'studentId' || key === 'student_id') sets.studentIds.add(clean);
      else if (key === 'groupId' || key === 'group_id' || key === 'sourceGroupId' || key === 'targetGroupId') {
        sets.groupIds.add(clean);
      } else if (key === 'teacherId' || key === 'teacher_id' || key === 'primaryTeacherId') {
        sets.teacherIds.add(clean);
      } else if (key === 'assistantId' || key === 'assistant_id') {
        sets.assistantIds.add(clean);
      }
    } else if (val && typeof val === 'object') {
      walkCollect(val, sets);
    }
  }
}

export function collectEntityIdsFromAuditRows(
  rows: Array<{
    entityType?: string | null;
    entityId?: string | null;
    beforeData?: unknown;
    afterData?: unknown;
  }>,
): CollectedAuditEntityIds {
  const sets = {
    studentIds: new Set<string>(),
    groupIds: new Set<string>(),
    teacherIds: new Set<string>(),
    assistantIds: new Set<string>(),
  };

  for (const row of rows) {
    walkCollect(row.beforeData, sets);
    walkCollect(row.afterData, sets);

    if (isUuid(row.entityId) && row.entityType) {
      const normalized = row.entityType.toLowerCase();
      const id = row.entityId.trim();
      if (normalized === 'student' || normalized === 'students') sets.studentIds.add(id);
      else if (normalized === 'group' || normalized === 'groups') sets.groupIds.add(id);
      else if (normalized === 'teacher' || normalized === 'teachers') sets.teacherIds.add(id);
      else if (normalized === 'assistant' || normalized === 'assistants') sets.assistantIds.add(id);
    }
  }

  return {
    studentIds: Array.from(sets.studentIds),
    groupIds: Array.from(sets.groupIds),
    teacherIds: Array.from(sets.teacherIds),
    assistantIds: Array.from(sets.assistantIds),
  };
}

export function enrichAuditPayload(
  node: unknown,
  maps: AuditEntityLabelMaps,
): unknown {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) {
    return node.map((item) => enrichAuditPayload(item, maps));
  }

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
    if (isUuid(val)) {
      const clean = val.trim();
      if (key === 'studentId' || key === 'student_id') {
        out[key] = maps.students.get(clean) ?? val;
        continue;
      }
      if (key === 'groupId' || key === 'group_id' || key === 'sourceGroupId' || key === 'targetGroupId') {
        out[key] = maps.groups.get(clean) ?? val;
        continue;
      }
      if (key === 'teacherId' || key === 'teacher_id' || key === 'primaryTeacherId') {
        out[key] = maps.teachers.get(clean) ?? val;
        continue;
      }
      if (key === 'assistantId' || key === 'assistant_id') {
        out[key] = maps.assistants.get(clean) ?? val;
        continue;
      }
    }
    out[key] = val && typeof val === 'object' ? enrichAuditPayload(val, maps) : val;
  }
  return out;
}

function pickString(obj: unknown, keys: string[]): string | null {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const rec = obj as Record<string, unknown>;
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === 'string' && val.trim() !== '') {
      return val.trim();
    }
  }
  return null;
}

export function resolveAuditRowTargetLabel(
  row: {
    entityType?: string | null;
    entityId?: string | null;
    beforeData?: unknown;
    afterData?: unknown;
  },
  maps: AuditEntityLabelMaps,
): string | null {
  const sources = [row.afterData, row.beforeData];

  for (const src of sources) {
    const studentId = pickString(src, ['studentId', 'student_id']);
    if (studentId && maps.students.has(studentId)) {
      return maps.students.get(studentId)!;
    }
    const studentName = pickString(src, ['studentName', 'fullName']);
    if (studentName) return studentName;
  }

  for (const src of sources) {
    const teacherId = pickString(src, ['teacherId', 'teacher_id']);
    if (teacherId && maps.teachers.has(teacherId)) {
      return maps.teachers.get(teacherId)!;
    }
    const assistantId = pickString(src, ['assistantId', 'assistant_id']);
    if (assistantId && maps.assistants.has(assistantId)) {
      return maps.assistants.get(assistantId)!;
    }
    const groupId = pickString(src, ['groupId', 'group_id']);
    if (groupId && maps.groups.has(groupId)) {
      return maps.groups.get(groupId)!;
    }
    const named = pickString(src, ['groupName', 'teacherName', 'assistantName', 'name', 'title']);
    if (named) return named;
  }

  if (isUuid(row.entityId) && row.entityType) {
    const id = row.entityId.trim();
    const normalized = row.entityType.toLowerCase();
    if (normalized === 'student' || normalized === 'students') return maps.students.get(id) ?? null;
    if (normalized === 'group' || normalized === 'groups') return maps.groups.get(id) ?? null;
    if (normalized === 'teacher' || normalized === 'teachers') return maps.teachers.get(id) ?? null;
    if (normalized === 'assistant' || normalized === 'assistants') return maps.assistants.get(id) ?? null;
  }

  return null;
}
