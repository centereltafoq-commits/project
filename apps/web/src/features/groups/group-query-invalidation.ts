import type { QueryClient } from '@tanstack/react-query';

export interface GroupFinancialQueryInvalidationOptions {
  groupId?: string;
  studentId?: string;
  includeLookups?: boolean;
  includeClassrooms?: boolean;
  includeStudents?: boolean;
}

/**
 * Builds the canonical React Query key prefixes impacted by group/enrollment pricing or membership mutations.
 */
export function buildGroupFinancialQueryKeys(
  options: GroupFinancialQueryInvalidationOptions = {},
): string[][] {
  const keys: string[][] = [
    ['groups'],
    ['group-detail'],
    ['group-enrollments'],
    ['group-sessions-summary'],
    ['finance'],
    ['dashboard-summary'],
    ['student-profile'],
    ['student-quick-profile'],
    ['student-payment-dues-preview'],
    ['teacher-profile'],
    ['assistant-profile'],
    ['report-data'],
    ['reports-filter-options'],
    ['reports'],
    ['attendance-sessions'],
    ['group-policy-preview'],
    ['cloud-sync-status'],
  ];

  if (options.groupId) {
    keys.push(
      ['group-detail', options.groupId],
      ['group-enrollments', options.groupId],
      ['group-sessions-summary', options.groupId],
      ['group-active-student-ids', options.groupId],
    );
  }

  if (options.studentId) {
    keys.push(['student-profile', options.studentId]);
  }

  if (options.includeLookups) {
    keys.push(['groups-lookups'], ['active-groups-for-student-link']);
  }

  if (options.includeClassrooms) {
    keys.push(['classroom-allocated-groups'], ['classroom-unallocated-groups']);
  }

  if (options.includeStudents) {
    keys.push(['students']);
  }

  return keys;
}

/**
 * Invalidates all frontend financial, group, student, and report caches affected by enrollment/group updates.
 */
export function invalidateGroupFinancialQueries(
  queryClient: QueryClient,
  options: GroupFinancialQueryInvalidationOptions = {},
): void {
  for (const queryKey of buildGroupFinancialQueryKeys(options)) {
    queryClient.invalidateQueries({ queryKey });
  }
}
