import * as React from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Calculator,
  Calendar,
  Edit3,
  MessageCircle,
  Trash2,
  Users,
  Wallet,
} from 'lucide-react';
import { PERMISSIONS } from '@edu-center/shared';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  PageHeader,
  StatCard,
} from '@/design-system';
import { useAuth } from '@/features/auth/auth-context';
import { apiClient } from '@/lib/api-client';
import {
  ARABIC_DAYS,
  formatCurrency,
  formatTimeRangeAr,
  getCurrentYearMonth,
} from '@/lib/formatters';
import { SPLIT_METHOD_LABELS } from '../teachers/teachers.types';
import { DeleteGroupModal } from './delete-group-modal';
import { GroupFormModal } from './group-form-modal';
import { GroupEnrollmentsSection } from './group-enrollments-section';
import { GroupMonthlyPricingSection } from './components/group-monthly-pricing-section';
import { GroupRevenueSummaryCard } from './components/group-revenue-summary-card';
import { GroupSessionsProgressCard } from './components/group-sessions-progress-card';
import { FULL_ABSENCE_POLICY_LABELS, GroupDetailData } from './groups.types';

export function GroupDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { hasPermission } = useAuth();
  const canManageGroups = hasPermission(PERMISSIONS.GROUPS_MANAGE);
  const canDeleteGroups = hasPermission(PERMISSIONS.GROUPS_DELETE);
  const canViewFinance = hasPermission(PERMISSIONS.FINANCE_VIEW);
  const canSeeSplit = canViewFinance || canManageGroups;
  const canViewTeachers = hasPermission(PERMISSIONS.TEACHERS_VIEW);
  const canViewAssistants = hasPermission(PERMISSIONS.ASSISTANTS_VIEW);
  const [editOpen, setEditOpen] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [selectedYearMonth, setSelectedYearMonth] = React.useState(getCurrentYearMonth);

  React.useEffect(() => {
    if (searchParams.get('edit') === '1' && canManageGroups) {
      setEditOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('edit');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, canManageGroups]);

  const { data: group, isLoading } = useQuery<GroupDetailData>({
    queryKey: ['group-detail', id],
    enabled: Boolean(id),
    queryFn: async () => (await apiClient.get(`/groups/${id}`)).data,
  });

  if (isLoading || !group) {
    return (
      <div className="space-y-4">
        <div className="h-24 animate-pulse rounded-xl bg-muted" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-28 animate-pulse rounded-xl bg-muted" />
          ))}
        </div>
      </div>
    );
  }

  const pol = group.financialPolicy;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${group.name} (${group.groupCode})`}
        description={`المادة: ${group.subject} • الصف: ${group.gradeLevel} • القاعة: ${
          group.assignedClassroomNames?.length
            ? group.assignedClassroomNames.join('، ')
            : group.defaultClassroomName || 'غير محددة'
        }`}
        actions={
          <>
            <Link to={`/whatsapp?groupId=${group.id}`}>
              <Button variant="outline">
                <MessageCircle className="h-4 w-4 text-emerald-600" />
                رسائل واتساب
              </Button>
            </Link>
            {canManageGroups && (
              <Button variant="outline" onClick={() => setEditOpen(true)}>
                <Edit3 className="h-4 w-4" />
                تعديل الإعدادات والسياسة المالية
              </Button>
            )}
            {canDeleteGroups && (
              <Button
                variant="outline"
                className="gap-1.5 border-rose-500/40 text-rose-600 hover:bg-rose-500/10"
                onClick={() => setDeleteOpen(true)}
              >
                <Trash2 className="h-4 w-4" />
                حذف / إلغاء المجموعة
              </Button>
            )}
            <Button variant="ghost" onClick={() => navigate('/groups')}>
              <ArrowRight className="h-4 w-4" />
              كل المجموعات
            </Button>
          </>
        }
      />

      <div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${canSeeSplit ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
        <StatCard
          title="الطلاب النشطون بالمجموعة"
          value={`${group.activeStudentsCount} / ${group.maxStudents}`}
          subtitle={group.isActive ? 'المجموعة مفتوحة للاشتراك' : 'المجموعة متوقفة'}
          icon={Users}
          tone="primary"
        />
        <StatCard
          title="الاشتراك الشهري"
          value={formatCurrency(group.monthlyPrice)}
          subtitle={`لعدد ${group.monthlySessionsCount} حصص بالشهر`}
          icon={Wallet}
          tone="purple"
        />
        <StatCard
          title="سعر الحصة الواحدة"
          value={formatCurrency(group.calculatedSessionPrice)}
          subtitle="محتسب تلقائياً"
          icon={Calculator}
          tone="success"
        />
        {canSeeSplit && (
          <StatCard
            title="تقسيم العائد (مدرس / سنتر)"
            value={
              pol?.revenueSplitMethod === 'CUSTOM_PERCENTAGE'
                ? `${Number(pol.teacherPercentage)}% للمدرس`
                : pol?.revenueSplitMethod === 'FIXED_PER_SESSION'
                  ? `${formatCurrency(pol.teacherSharePerStudent)} / حصة`
                  : `${formatCurrency(pol?.teacherSharePerStudent)} / ${formatCurrency(pol?.centerSharePerStudent)}`
            }
            subtitle={
              pol ? SPLIT_METHOD_LABELS[pol.revenueSplitMethod] : 'لم تحدد سياسة'
            }
            icon={Calendar}
            tone="warning"
          />
        )}
      </div>

      {canSeeSplit && <GroupRevenueSummaryCard group={group} />}

      {canSeeSplit && (
        <GroupMonthlyPricingSection
          groupId={group.id}
          selectedYearMonth={selectedYearMonth}
          onSelectYearMonth={setSelectedYearMonth}
          canManage={canManageGroups}
        />
      )}

      <GroupSessionsProgressCard
        groupId={group.id}
        monthlySessionsCount={group.monthlySessionsCount}
        yearMonth={selectedYearMonth}
        onYearMonthChange={setSelectedYearMonth}
      />

      <div className={`grid grid-cols-1 gap-4 ${canSeeSplit ? 'lg:grid-cols-3' : 'lg:grid-cols-2'}`}>
        <Card>
          <CardHeader>
            <CardTitle>المدرسون والمساعدون</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div>
              <span className="text-muted-foreground">المدرس الأساسي: </span>
              {canViewTeachers ? (
                <Link
                  to={`/teachers/${group.primaryTeacherId}`}
                  className="font-bold text-primary hover:underline"
                >
                  {group.primaryTeacherName}
                </Link>
              ) : (
                <span className="font-bold text-foreground">{group.primaryTeacherName}</span>
              )}
            </div>
            <div>
              <p className="mb-1.5 text-xs font-bold text-muted-foreground">المساعدون المرتبطون:</p>
              {group.assistants.length === 0 ? (
                <p className="text-xs text-muted-foreground">لا يوجد مساعدون مرتبطون</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {group.assistants.map((a) =>
                    canViewAssistants ? (
                      <Link key={a.linkId} to={`/assistants/${a.assistantId}`}>
                        <Badge variant="purple">{a.fullName}</Badge>
                      </Link>
                    ) : (
                      <Badge key={a.linkId} variant="purple">
                        {a.fullName}
                      </Badge>
                    ),
                  )}
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {canSeeSplit && (
          <Card>
            <CardHeader>
              <CardTitle>قواعد الغياب والمحاسبة</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <div>
                <span className="text-muted-foreground">غياب الشهر كاملاً: </span>
                <strong>
                  {pol
                    ? FULL_ABSENCE_POLICY_LABELS[pol.fullMonthAbsencePolicy]
                    : 'إعفاء كامل'}
                </strong>
              </div>
              {pol?.fullMonthAbsencePolicy === 'CHARGE_FIXED_RESERVATION_FEE' && (
                <div>
                  <span className="text-muted-foreground">رسوم حجز المقعد: </span>
                  <strong>{formatCurrency(pol.fullAbsenceFixedFee)}</strong>
                </div>
              )}
              <div>
                <span className="text-muted-foreground">الغياب بعذر مقبول: </span>
                <Badge variant={pol?.chargeExcusedAbsence ? 'warning' : 'success'}>
                  {pol?.chargeExcusedAbsence ? 'يُحتسب على الطالب' : 'معفى من الرسوم'}
                </Badge>
              </div>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>المواعيد الأسبوعية الثابتة</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {group.scheduleSlots.length === 0 ? (
              <p className="text-xs text-muted-foreground">لا توجد مواعيد أسبوعية محددة</p>
            ) : (
              group.scheduleSlots.map((slot, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs"
                >
                  <span className="font-bold">{ARABIC_DAYS[slot.dayOfWeek]}</span>
                  <span className="font-semibold text-muted-foreground">
                    {formatTimeRangeAr(slot.startTime, slot.endTime)}
                  </span>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      <GroupEnrollmentsSection
        group={group}
        yearMonth={selectedYearMonth}
        onYearMonthChange={setSelectedYearMonth}
      />

      <GroupFormModal open={editOpen} onOpenChange={setEditOpen} group={group} />
      <DeleteGroupModal
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        group={group}
        onDeleted={() => navigate('/groups')}
      />
    </div>
  );
}
