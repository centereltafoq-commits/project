import { describe, expect, it } from 'vitest';
import {
  collectEntityIdsFromAuditRows,
  enrichAuditPayload,
  resolveAuditRowTargetLabel,
} from './audit-payload-enricher.util';

describe('audit-payload-enricher.util', () => {
  const studentUuid = 'dd03d462-c58e-431d-bedb-773640962f51';
  const groupUuid = 'a116c9d7-5144-4a9b-8f12-1234567890ab';

  it('collects studentId and nested allocation groupId UUIDs and enriches them with Arabic names', () => {
    const row = {
      entityType: 'payment',
      entityId: 'faef246d-9632-43d0-977f-b4d15e2d8eaf',
      afterData: {
        amount: 100,
        studentId: studentUuid,
        yearMonth: '2026-11',
        allocations: [{ groupId: groupUuid, amount: 100 }],
      },
    };

    const collected = collectEntityIdsFromAuditRows([row]);
    expect(collected.studentIds).toEqual([studentUuid]);
    expect(collected.groupIds).toEqual([groupUuid]);

    const maps = {
      students: new Map([[studentUuid, 'أحمد محمد (STU-101)']]),
      groups: new Map([[groupUuid, 'فيزياء 3ث (GRP-01)']]),
      teachers: new Map<string, string>(),
      assistants: new Map<string, string>(),
    };

    const enriched = enrichAuditPayload(row.afterData, maps) as any;
    expect(enriched.studentId).toBe('أحمد محمد (STU-101)');
    expect(enriched.allocations[0].groupId).toBe('فيزياء 3ث (GRP-01)');
    expect(resolveAuditRowTargetLabel(row, maps)).toBe('أحمد محمد (STU-101)');
  });
});
