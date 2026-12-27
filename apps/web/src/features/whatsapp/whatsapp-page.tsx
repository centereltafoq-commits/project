import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Ban, ListOrdered, MessageCircle, Send, ShieldCheck, Smartphone } from 'lucide-react';
import { PERMISSIONS, StudentStatus } from '@edu-center/shared';
import { Badge, Button, PageHeader, useToast } from '@/design-system';
import { useAuth } from '@/features/auth/auth-context';
import { useGradeLevels } from '@/features/grade-levels/use-grade-levels';
import { GroupRow } from '@/features/groups/groups.types';
import { useCenterSettings } from '@/features/settings/center-settings-context';
import { StudentRow } from '@/features/students/students.types';
import { extractErrorMessage } from '@/lib/api-client';
import {
  WhatsappLaunchMode,
  WhatsappTemplateVariables,
  buildWhatsAppUrl,
  normalizeWhatsAppPhone,
  openWhatsAppLink,
  renderWhatsAppTemplate,
} from '@/lib/whatsapp.util';
import {
  GroupQueueMember,
  WhatsappRecipientsPanel,
} from './components/whatsapp-recipients-panel';
import { WhatsappMessageComposer } from './components/whatsapp-message-composer';
import { WhatsappTemplateManagerModal } from './components/whatsapp-template-manager-modal';
import { ParentAppMessagesPanel } from './components/parent-app-messages-panel';
import { WhatsappConnectionPanel } from './components/whatsapp-connection-panel';
import { WhatsappAntiBanSettingsCard } from './components/whatsapp-anti-ban-settings-card';
import { WhatsappQueuePanel } from './components/whatsapp-queue-panel';
import { WhatsappOptOutsPanel } from './components/whatsapp-opt-outs-panel';
import { whatsappAutomationApi, whatsappTemplatesApi } from './whatsapp.api';
import { fetchAllPaginated } from './whatsapp-fetch.util';
import {
  WhatsappConnectionStatus,
  WhatsappMessageMode,
  WhatsappPhonePreference,
  WhatsappSettingsData,
  WhatsappTargetMode,
  WhatsappTemplateItem,
} from './whatsapp.types';

const EMPTY_TEMPLATES: WhatsappTemplateItem[] = [];
const EMPTY_GROUPS: GroupRow[] = [];
const EMPTY_STUDENTS: StudentRow[] = [];

function resolveStudentPhone(
  student: Pick<StudentRow, 'phone' | 'guardianPhone'>,
  preference: WhatsappPhonePreference,
): string {
  if (preference === 'guardian') {
    return student.guardianPhone?.trim() || '';
  }
  if (preference === 'student') {
    return student.phone?.trim() || '';
  }
  return student.guardianPhone?.trim() || student.phone?.trim() || '';
}

export function WhatsappPage() {
  const [searchParams] = useSearchParams();
  const initialGroupIdParam = searchParams.get('groupId') || '';
  const initialStudentIdParam = searchParams.get('studentId') || '';
  const initialPhoneParam = searchParams.get('phone') || '';

  const { notify } = useToast();
  const { hasPermission } = useAuth();
  const { settings } = useCenterSettings();
  const queryClient = useQueryClient();
  const { options: gradeOptions } = useGradeLevels(false);

  const canManageTemplates =
    hasPermission(PERMISSIONS.STUDENTS_UPDATE) ||
    hasPermission(PERMISSIONS.GROUPS_MANAGE) ||
    hasPermission(PERMISSIONS.ATTENDANCE_RECORD) ||
    hasPermission(PERMISSIONS.SETTINGS_MANAGE);
  const canManageWhatsapp =
    hasPermission(PERMISSIONS.WHATSAPP_MANAGE) || hasPermission(PERMISSIONS.SETTINGS_MANAGE);
  const canSendWhatsapp =
    canManageWhatsapp ||
    hasPermission(PERMISSIONS.WHATSAPP_SEND) ||
    hasPermission(PERMISSIONS.STUDENTS_VIEW);

  const [channelView, setChannelView] = React.useState<
    'whatsapp' | 'connection' | 'queue' | 'opt-outs' | 'parent-app'
  >('whatsapp');
  const [targetMode, setTargetMode] = React.useState<WhatsappTargetMode>(
    initialGroupIdParam ? 'group' : 'single',
  );
  const [messageMode, setMessageMode] = React.useState<WhatsappMessageMode>('template');
  const [selectedTemplateId, setSelectedTemplateId] = React.useState('');
  const [templateDraft, setTemplateDraft] = React.useState('');
  const [oneTimeDraft, setOneTimeDraft] = React.useState('');
  const [launchMode, setLaunchMode] = React.useState<WhatsappLaunchMode>('web');
  const [managerOpen, setManagerOpen] = React.useState(false);

  // Single target state
  const [selectedSingleStudentId, setSelectedSingleStudentId] = React.useState(
    initialStudentIdParam,
  );
  const [singlePhone, setSinglePhone] = React.useState(initialPhoneParam);
  const [singleRecipientName, setSingleRecipientName] = React.useState('');

  // Group target state
  const [gradeFilter, setGradeFilter] = React.useState('');
  const [selectedGroupId, setSelectedGroupId] = React.useState(initialGroupIdParam);
  const [phonePreference, setPhonePreference] =
    React.useState<WhatsappPhonePreference>('guardian');
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set());
  const [sentIds, setSentIds] = React.useState<Set<string>>(new Set());
  const [activePreviewStudentId, setActivePreviewStudentId] = React.useState<string | null>(
    null,
  );

  // 1. Saved message templates & automation status
  const { data: templates = EMPTY_TEMPLATES, isLoading: isLoadingTemplates } = useQuery<
    WhatsappTemplateItem[]
  >({
    queryKey: ['whatsapp-templates'],
    queryFn: whatsappTemplatesApi.list,
  });

  const { data: waSettings } = useQuery<WhatsappSettingsData | null>({
    queryKey: ['whatsapp-settings'],
    staleTime: 15_000,
    queryFn: async () => {
      try {
        return await whatsappAutomationApi.getSettings();
      } catch {
        return null;
      }
    },
  });

  const { data: waConnection } = useQuery<WhatsappConnectionStatus | null>({
    queryKey: ['whatsapp-connection-status'],
    refetchInterval: (q) => {
      const s = q.state.data?.state;
      return s === 'QR_READY' || s === 'CONNECTING' || channelView === 'connection' ? 3_000 : 15_000;
    },
    queryFn: async () => {
      try {
        return await whatsappAutomationApi.getConnectionStatus();
      } catch {
        return null;
      }
    },
  });

  const enqueueSingleMutation = useMutation({
    mutationFn: async () => {
      const renderedText = renderWhatsAppTemplate(activeMessageText, previewVars, {
        expandSpintax: true,
      });
      if (!renderedText) {
        throw new Error('يرجى كتابة نص الرسالة أولاً قبل الإرسال التلقائي');
      }
      return whatsappAutomationApi.enqueueSingle({
        phone: singlePhone,
        recipientName: singleRecipientName || singleSelectedStudent?.fullName || undefined,
        studentId: singleSelectedStudent?.id,
        category: 'GENERAL',
        message: renderedText,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-messages'] });
      queryClient.invalidateQueries({ queryKey: ['whatsapp-connection-status'] });
      notify('تمت إضافة الرسالة لطابور الإرسال التلقائي بدون فتح واتساب', 'success');
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const enqueueGroupMutation = useMutation({
    mutationFn: async () => {
      const targets = groupMembers.filter((m) => selectedIds.has(m.student.id) && m.hasValidPhone);
      if (targets.length === 0) {
        throw new Error('يرجى اختيار طالب واحد على الأقل برقم صالح');
      }
      const recipients = targets.map((m) => ({
        phone: m.resolvedPhone,
        recipientName: m.student.fullName,
        studentId: m.student.id,
        message: renderWhatsAppTemplate(activeMessageText, buildVariablesForStudent(m.student), {
          expandSpintax: true,
        }),
      }));
      return whatsappAutomationApi.enqueueBatch({
        groupId: selectedGroupId || undefined,
        category: 'GENERAL',
        recipients,
      });
    },
    onSuccess: (summary) => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-messages'] });
      queryClient.invalidateQueries({ queryKey: ['whatsapp-connection-status'] });
      notify(
        `تمت إضافة ${summary.queuedCount} رسالة للطابور الآمن (المدة التقديرية: ${summary.estimatedMinMinutes}–${summary.estimatedMaxMinutes} دقيقة)`,
        'success',
      );
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  // Select default template automatically once loaded
  React.useEffect(() => {
    if (templates.length === 0) return;
    const currentExists = selectedTemplateId && templates.some((t) => t.id === selectedTemplateId);
    if (!currentExists) {
      const def = templates.find((t) => t.isDefault) ?? templates[0]!;
      setSelectedTemplateId(def.id);
      setTemplateDraft(def.content);
    }
  }, [templates, selectedTemplateId]);

  const updateTemplateMutation = useMutation({
    mutationFn: ({ id, content }: { id: string; content: string }) =>
      whatsappTemplatesApi.update(id, { content }),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-templates'] });
      setTemplateDraft(updated.content);
      notify(`تم حفظ التعديلات على قالب "${updated.title}"`, 'success');
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const createTemplateMutation = useMutation({
    mutationFn: whatsappTemplatesApi.create,
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-templates'] });
      setMessageMode('template');
      setSelectedTemplateId(created.id);
      setTemplateDraft(created.content);
      notify(`تم حفظ القالب الجديد "${created.title}" بنجاح`, 'success');
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  // 2. Single target student lookup list (fetches all pages across all statuses, active first)
  const { data: allStudents = EMPTY_STUDENTS, isLoading: isLoadingStudents } = useQuery<
    StudentRow[]
  >({
    queryKey: ['whatsapp-students-list'],
    enabled:
      targetMode === 'single' || Boolean(initialStudentIdParam) || channelView === 'parent-app',
    queryFn: async () => {
      const items = await fetchAllPaginated<StudentRow>('/students');
      if (items.length === 0) return EMPTY_STUDENTS;
      return [...items].sort((a, b) => {
        const aRank = a.status === StudentStatus.ACTIVE ? 0 : 1;
        const bRank = b.status === StudentStatus.ACTIVE ? 0 : 1;
        return aRank - bRank;
      });
    },
  });

  // Pre-fill single student info when linked via URL (?studentId=...)
  const didApplyInitialStudentRef = React.useRef(false);
  React.useEffect(() => {
    if (didApplyInitialStudentRef.current || !initialStudentIdParam || allStudents.length === 0) {
      return;
    }
    const found = allStudents.find((s) => s.id === initialStudentIdParam);
    if (found) {
      didApplyInitialStudentRef.current = true;
      setSelectedSingleStudentId(found.id);
      setSingleRecipientName(found.fullName);
      if (!initialPhoneParam) {
        setSinglePhone(found.guardianPhone || found.phone || '');
      }
    }
  }, [allStudents, initialStudentIdParam, initialPhoneParam]);

  // 3. Groups list (fetches all active groups without 100-item truncation)
  const { data: groups = EMPTY_GROUPS, isLoading: isLoadingGroups } = useQuery<GroupRow[]>({
    queryKey: ['whatsapp-groups-list'],
    enabled:
      targetMode === 'group' || Boolean(initialGroupIdParam) || channelView === 'parent-app',
    queryFn: async () => {
      const items = await fetchAllPaginated<GroupRow>('/groups', { isActive: 'true' });
      return items.length > 0 ? items : EMPTY_GROUPS;
    },
  });

  const mergedGradeOptions = React.useMemo(() => {
    const map = new Map(gradeOptions.map((o) => [o.value, o]));
    for (const g of groups) {
      if (g.gradeLevel && !map.has(g.gradeLevel)) {
        map.set(g.gradeLevel, { value: g.gradeLevel, label: g.gradeLevel });
      }
    }
    return Array.from(map.values());
  }, [gradeOptions, groups]);

  const filteredGroups = React.useMemo(() => {
    if (!gradeFilter) return groups;
    return groups.filter((g) => g.gradeLevel === gradeFilter);
  }, [groups, gradeFilter]);

  const selectedGroup = React.useMemo(
    () => groups.find((g) => g.id === selectedGroupId) ?? null,
    [groups, selectedGroupId],
  );

  // 4. Group students list (fetches all pages so large groups are never truncated at 100)
  const { data: groupStudents = EMPTY_STUDENTS, isLoading: isLoadingGroupStudents } = useQuery<
    StudentRow[]
  >({
    queryKey: ['whatsapp-group-students', selectedGroupId],
    enabled: targetMode === 'group' && Boolean(selectedGroupId),
    queryFn: async () => {
      const items = await fetchAllPaginated<StudentRow>('/students', {
        groupId: selectedGroupId,
        status: StudentStatus.ACTIVE,
      });
      return items.length > 0 ? items : EMPTY_STUDENTS;
    },
  });

  const groupMembers: GroupQueueMember[] = React.useMemo(
    () =>
      groupStudents.map((student) => {
        const resolvedPhone = resolveStudentPhone(student, phonePreference);
        const norm = normalizeWhatsAppPhone(resolvedPhone);
        return {
          student,
          resolvedPhone,
          normalizedDisplay: norm.display,
          hasValidPhone: norm.valid,
        };
      }),
    [groupStudents, phonePreference],
  );

  React.useEffect(() => {
    if (targetMode !== 'group' || !selectedGroupId) {
      setSelectedIds((prev) => (prev.size === 0 ? prev : new Set()));
      setSentIds((prev) => (prev.size === 0 ? prev : new Set()));
      setActivePreviewStudentId(null);
      return;
    }

    const validIds = groupMembers.filter((m) => m.hasValidPhone).map((m) => m.student.id);
    setSelectedIds(new Set(validIds));
    setSentIds(new Set());
    setActivePreviewStudentId(groupMembers[0]?.student.id ?? null);
  }, [targetMode, selectedGroupId, phonePreference, groupMembers]);

  const handleSelectSingleStudent = (studentId: string) => {
    setSelectedSingleStudentId(studentId);
    if (!studentId) {
      setSingleRecipientName('');
      setSinglePhone('');
      return;
    }
    const st = allStudents.find((s) => s.id === studentId);
    if (!st) return;
    setSingleRecipientName(st.fullName);
    setSinglePhone(st.guardianPhone?.trim() || st.phone?.trim() || '');
  };

  const handleChangeGradeFilter = (nextGrade: string) => {
    setGradeFilter(nextGrade);
    if (selectedGroupId && nextGrade && selectedGroup && selectedGroup.gradeLevel !== nextGrade) {
      setSelectedGroupId('');
    }
  };

  const activeMessageText = messageMode === 'template' ? templateDraft : oneTimeDraft;
  const handleChangeMessageText = (value: string) => {
    if (messageMode === 'template') {
      setTemplateDraft(value);
    } else {
      setOneTimeDraft(value);
    }
  };

  const singleSelectedStudent = React.useMemo(
    () => allStudents.find((s) => s.id === selectedSingleStudentId) ?? null,
    [allStudents, selectedSingleStudentId],
  );

  const previewMember = React.useMemo(
    () =>
      groupMembers.find((m) => m.student.id === activePreviewStudentId) ??
      groupMembers[0] ??
      null,
    [groupMembers, activePreviewStudentId],
  );

  const buildVariablesForStudent = React.useCallback(
    (student: Partial<StudentRow> | null, fallbackName?: string): WhatsappTemplateVariables => ({
      studentName: student?.fullName || fallbackName || '',
      studentCode: student?.studentCode || '',
      gradeLevel: student?.gradeLevel || selectedGroup?.gradeLevel || '',
      groupName: selectedGroup?.name || '',
      subject: selectedGroup?.subject || '',
      teacherName: selectedGroup?.primaryTeacherName || '',
      centerName: settings.centerName || '',
      date: new Date().toISOString().slice(0, 10),
    }),
    [selectedGroup, settings.centerName],
  );

  const previewVars = React.useMemo(() => {
    if (targetMode === 'group') {
      return buildVariablesForStudent(previewMember?.student ?? null);
    }
    return {
      studentName: singleRecipientName || singleSelectedStudent?.fullName || '',
      studentCode: singleSelectedStudent?.studentCode || '',
      gradeLevel: singleSelectedStudent?.gradeLevel || '',
      groupName: '',
      subject: '',
      teacherName: '',
      centerName: settings.centerName || '',
      date: new Date().toISOString().slice(0, 10),
    };
  }, [
    targetMode,
    buildVariablesForStudent,
    previewMember,
    singleRecipientName,
    singleSelectedStudent,
    settings.centerName,
  ]);

  const launchWhatsAppFor = async (
    rawPhone: string,
    vars: WhatsappTemplateVariables,
    recipientLabel: string,
  ): Promise<boolean> => {
    const renderedText = renderWhatsAppTemplate(activeMessageText, vars);
    if (!renderedText) {
      notify('يرجى كتابة نص الرسالة أولاً قبل الإرسال', 'error');
      return false;
    }

    const url = buildWhatsAppUrl(rawPhone, renderedText, launchMode);
    if (!url) {
      notify(`رقم الهاتف الخاص بـ "${recipientLabel}" غير صالح للواتساب`, 'error');
      return false;
    }

    const res = await openWhatsAppLink(url);
    if (!res.success) {
      notify(res.error, 'error');
      return false;
    }

    notify(`تم فتح محادثة واتساب لـ ${recipientLabel}`, 'success');
    return true;
  };

  const handleSendSingle = () => {
    void launchWhatsAppFor(
      singlePhone,
      previewVars,
      singleRecipientName || singlePhone,
    );
  };

  const handleSendGroupMember = async (member: GroupQueueMember) => {
    setActivePreviewStudentId(member.student.id);
    const ok = await launchWhatsAppFor(
      member.resolvedPhone,
      buildVariablesForStudent(member.student),
      member.student.fullName,
    );
    if (ok) {
      setSentIds((prev) => new Set(prev).add(member.student.id));
    }
  };

  const handleSendNextGroupMember = () => {
    const nextMember = groupMembers.find(
      (m) =>
        selectedIds.has(m.student.id) &&
        m.hasValidPhone &&
        !sentIds.has(m.student.id),
    );
    if (!nextMember) {
      notify('تم فتح واتساب لجميع الطلاب المحددين في هذه المجموعة', 'success');
      return;
    }
    void handleSendGroupMember(nextMember);
  };

  const handleToggleStudent = (studentId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) {
        next.delete(studentId);
      } else {
        next.add(studentId);
      }
      return next;
    });
  };

  const handleToggleAllGroupStudents = () => {
    const allChecked =
      groupMembers.length > 0 && groupMembers.every((m) => selectedIds.has(m.student.id));
    if (allChecked) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(groupMembers.filter((m) => m.hasValidPhone).map((m) => m.student.id)));
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="رسائل واتساب"
        description="إرسال رسائل واتساب مباشرة لأي رقم أو لمجموعة طلاب كاملة عبر WhatsApp Web باستخدام القوالب المحفوظة أو رسائل فورية مرة واحدة"
        actions={
          <div className="hidden sm:flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
            <MessageCircle className="h-4 w-4" />
            ربط مباشر مع WhatsApp Web
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-2">
        <Button
          type="button"
          size="sm"
          variant={channelView === 'whatsapp' ? 'primary' : 'ghost'}
          onClick={() => setChannelView('whatsapp')}
          className="gap-1.5 text-xs font-bold"
        >
          <MessageCircle className="h-4 w-4" />
          إرسال الرسائل
        </Button>
        <Button
          type="button"
          size="sm"
          variant={channelView === 'connection' ? 'primary' : 'ghost'}
          onClick={() => setChannelView('connection')}
          className="gap-1.5 text-xs font-bold"
        >
          <ShieldCheck className="h-4 w-4" />
          الربط والحماية (QR)
          {waConnection?.state === 'CONNECTED' && (
            <Badge variant="success" className="mr-1 px-1.5 py-0 text-[10px]">
              متصل
            </Badge>
          )}
          {waConnection?.state === 'PAUSED_RISK' && (
            <Badge variant="danger" className="mr-1 px-1.5 py-0 text-[10px]">
              متوقف
            </Badge>
          )}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={channelView === 'queue' ? 'primary' : 'ghost'}
          onClick={() => setChannelView('queue')}
          className="gap-1.5 text-xs font-bold"
        >
          <ListOrdered className="h-4 w-4" />
          الطابور والسجل
          {(waConnection?.queuedCount ?? 0) > 0 && (
            <Badge variant="info" className="mr-1 px-1.5 py-0 text-[10px]">
              {waConnection?.queuedCount}
            </Badge>
          )}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={channelView === 'opt-outs' ? 'primary' : 'ghost'}
          onClick={() => setChannelView('opt-outs')}
          className="gap-1.5 text-xs font-bold"
        >
          <Ban className="h-4 w-4" />
          قائمة الإيقاف
        </Button>
        <Button
          type="button"
          size="sm"
          variant={channelView === 'parent-app' ? 'primary' : 'ghost'}
          onClick={() => setChannelView('parent-app')}
          className="gap-1.5 text-xs font-bold"
        >
          <Smartphone className="h-4 w-4" />
          تطبيق أولياء الأمور
        </Button>
      </div>

      {waConnection?.provider === 'BAILEYS' && waConnection?.enabled && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.06] px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2 font-semibold">
            <span>
              وضع الإرسال التلقائي المجاني مفعّل — مُرسل اليوم:{' '}
              <strong>
                {waConnection.sentToday} / {waConnection.effectiveDailyLimit}
              </strong>
            </span>
            {waConnection.warmupStageDays && (
              <Badge variant="warning" className="text-[10px]">
                إحماء يوم {waConnection.warmupStageDays}
              </Badge>
            )}
          </div>
          {canSendWhatsapp && (
            <div className="flex items-center gap-2">
              {targetMode === 'single' ? (
                <Button
                  type="button"
                  size="sm"
                  variant="success"
                  disabled={!singlePhone.trim() || !activeMessageText.trim()}
                  isLoading={enqueueSingleMutation.isPending}
                  onClick={() => enqueueSingleMutation.mutate()}
                  className="h-8 gap-1.5 text-xs font-bold"
                >
                  <Send className="h-3.5 w-3.5" />
                  إرسال تلقائي للطالب (بدون فتح واتساب)
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="success"
                  disabled={selectedIds.size === 0 || !activeMessageText.trim()}
                  isLoading={enqueueGroupMutation.isPending}
                  onClick={() => enqueueGroupMutation.mutate()}
                  className="h-8 gap-1.5 text-xs font-bold"
                >
                  <Send className="h-3.5 w-3.5" />
                  إرسال تلقائي للمجموعة ({selectedIds.size})
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      {channelView === 'connection' ? (
        <div className="space-y-5">
          <WhatsappConnectionPanel
            status={waConnection ?? undefined}
            canManage={canManageWhatsapp}
          />
          <WhatsappAntiBanSettingsCard
            settings={waSettings ?? undefined}
            canManage={canManageWhatsapp}
          />
        </div>
      ) : channelView === 'queue' ? (
        <WhatsappQueuePanel
          canManage={canManageWhatsapp}
          canSend={canSendWhatsapp}
          connectionStatus={waConnection ?? undefined}
        />
      ) : channelView === 'opt-outs' ? (
        <WhatsappOptOutsPanel canManage={canManageWhatsapp} />
      ) : channelView === 'parent-app' ? (
        <ParentAppMessagesPanel groups={groups} students={allStudents} />
      ) : (
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
        <div className="lg:col-span-5">
          <WhatsappRecipientsPanel
            targetMode={targetMode}
            onChangeTargetMode={setTargetMode}
            allStudents={allStudents}
            isLoadingStudents={isLoadingStudents}
            selectedSingleStudentId={selectedSingleStudentId}
            onSelectSingleStudent={handleSelectSingleStudent}
            singlePhone={singlePhone}
            onChangeSinglePhone={setSinglePhone}
            singleRecipientName={singleRecipientName}
            onChangeSingleRecipientName={setSingleRecipientName}
            onSendSingle={handleSendSingle}
            connectedPhone={waConnection?.connectedPhone ?? null}
            canAutoSend={Boolean(
              canSendWhatsapp &&
                waConnection?.provider === 'BAILEYS' &&
                waConnection?.enabled,
            )}
            onAutoSendSingle={() => enqueueSingleMutation.mutate()}
            isAutoSendingSingle={enqueueSingleMutation.isPending}
            gradeFilter={gradeFilter}
            onChangeGradeFilter={handleChangeGradeFilter}
            gradeOptions={mergedGradeOptions}
            groups={filteredGroups}
            isLoadingGroups={isLoadingGroups}
            selectedGroupId={selectedGroupId}
            onSelectGroupId={setSelectedGroupId}
            phonePreference={phonePreference}
            onChangePhonePreference={setPhonePreference}
            groupMembers={groupMembers}
            isLoadingGroupStudents={isLoadingGroupStudents}
            selectedIds={selectedIds}
            onToggleStudent={handleToggleStudent}
            onToggleAllGroupStudents={handleToggleAllGroupStudents}
            sentIds={sentIds}
            activePreviewStudentId={activePreviewStudentId}
            onPreviewStudent={setActivePreviewStudentId}
            onSendGroupMember={handleSendGroupMember}
            onSendNextGroupMember={handleSendNextGroupMember}
            onResetSentQueue={() => setSentIds(new Set())}
            hasMessageContent={activeMessageText.trim().length > 0}
          />
        </div>

        <div className="lg:col-span-7">
          <WhatsappMessageComposer
            templates={templates}
            isLoadingTemplates={isLoadingTemplates}
            messageMode={messageMode}
            onChangeMessageMode={setMessageMode}
            selectedTemplateId={selectedTemplateId}
            onSelectTemplate={(tpl) => {
              setSelectedTemplateId(tpl.id);
              setTemplateDraft(tpl.content);
            }}
            messageText={activeMessageText}
            onChangeMessageText={handleChangeMessageText}
            launchMode={launchMode}
            onChangeLaunchMode={setLaunchMode}
            previewVars={previewVars}
            canManageTemplates={canManageTemplates}
            onSaveTemplateEdit={(id, content) =>
              updateTemplateMutation.mutate({ id, content })
            }
            isSavingTemplate={updateTemplateMutation.isPending}
            onCreateTemplate={(payload) => createTemplateMutation.mutate(payload)}
            isCreatingTemplate={createTemplateMutation.isPending}
            onOpenTemplateManager={() => setManagerOpen(true)}
          />
        </div>
      </div>
      )}

      {managerOpen && (
        <WhatsappTemplateManagerModal
          open={managerOpen}
          onOpenChange={setManagerOpen}
          templates={templates}
          canManage={canManageTemplates}
          onSelectTemplate={(tpl) => {
            setMessageMode('template');
            setSelectedTemplateId(tpl.id);
            setTemplateDraft(tpl.content);
          }}
        />
      )}
    </div>
  );
}
