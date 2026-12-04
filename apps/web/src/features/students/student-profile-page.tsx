import * as React from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  BookOpen,
  Calendar,
  CheckCircle2,
  CreditCard,
  Edit3,
  Phone,
  QrCode,
  Trash2,
  UserCheck,
  UserPlus,
  Wallet,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  MonthPicker,
  PageHeader,
  StatCard,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/design-system';
import { apiClient } from '@/lib/api-client';
import {
  formatCurrency,
  formatDateAr,
  formatYearMonthAr,
  getCurrentYearMonth,
} from '@/lib/formatters';
import { PERMISSIONS } from '@edu-center/shared';
import { useAuth } from '@/features/auth/auth-context';
import { useCenterSettings } from '@/features/settings/center-settings-context';
import { printStudentQrCard } from '@/lib/print-service';
import { DeleteStudentModal } from './delete-student-modal';
import { EnrollStudentInGroupsModal } from './components/enroll-student-in-groups-modal';
import { StudentFormModal } from './student-form-modal';
import { StudentMonthsExplorer } from './components/student-months-explorer';
import {
  StudentAttendanceTab,
  StudentEnrollmentsTab,
} from './student-academic-tabs';
import {
  StudentPaymentsTab,
} from './student-activity-tabs';
import { PaymentRow } from '../finance/finance.types';
import {
  CollectPaymentModal,
  PresetStudentPaymentTarget,
} from '../finance/modals/collect-payment-modal';
import { ReceiptPrintModal } from '../finance/modals/receipt-print-modal';
import {
  STUDENT_STATUS_META,
  StudentMonthlyBreakdownItem,
  StudentProfileData,
} from './students.types';

export function StudentProfilePage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const { settings } = useCenterSettings();
  const canUpdate = hasPermission(PERMISSIONS.STUDENTS_UPDATE);
  const canDelete = hasPermission(PERMISSIONS.STUDENTS_ARCHIVE);
  const canManageEnrollments = hasPermission(PERMISSIONS.ENROLLMENTS_MANAGE);
  const canCollectPayment = hasPermission(PERMISSIONS.FINANCE_COLLECT_PAYMENT);
  const canViewFinance = hasPermission(PERMISSIONS.FINANCE_VIEW) || canCollectPayment;

  const [yearMonth, setYearMonth] = React.useState(getCurrentYearMonth());
  const [editOpen, setEditOpen] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [enrollGroupsOpen, setEnrollGroupsOpen] = React.useState(false);
  const [collectOpen, setCollectOpen] = React.useState(false);
  const [collectTarget, setCollectTarget] = React.useState<PresetStudentPaymentTarget | null>(null);
  const [activeReceipt, setActiveReceipt] = React.useState<PaymentRow | null>(null);

  const { data, isLoading } = useQuery<StudentProfileData>({
    queryKey: ['student-profile', id, yearMonth],
    enabled: Boolean(id),
    placeholderData: (previousData) => previousData,
    queryFn: async () => {
      const res = await apiClient.get(`/students/${id}/profile`, {
        params: { yearMonth },
      });
      return res.data;
    },
  });

  if (isLoading && !data) {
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

  if (!data) return null;

  const { student, monthTotals } = data;
  const statusMeta = STUDENT_STATUS_META[student.status] ?? {
    label: student.status,
    variant: 'neutral' as const,
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={`ملف الطالب: ${student.fullName}`}
        description={`الكود الدائم: ${student.studentCode} • الصف: ${student.gradeLevel} • مسجل منذ ${formatDateAr(student.registrationDate)}`}
        actions={
          <>
            <MonthPicker
              value={yearMonth}
              onChange={setYearMonth}
            />
            {canManageEnrollments && student.status === 'ACTIVE' && (
              <Button
                variant="primary"
                onClick={() => setEnrollGroupsOpen(true)}
                className="gap-1.5"
              >
                <UserPlus className="h-4 w-4" />
                ربط بمجموعات
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() =>
                printStudentQrCard({
                  student: {
                    studentCode: student.studentCode,
                    fullName: student.fullName,
                    gradeLevel: student.gradeLevel,
                    phone: student.phone,
                    guardianPhone: student.guardianPhone,
                    groupNames: data.enrollments.map((e) => e.groupName),
                  },
                  settings,
                })
              }
              className="gap-1.5"
            >
              <QrCode className="h-4 w-4 text-primary" />
              طباعة كارت QR
            </Button>
            {canUpdate && (
              <Button variant="outline" onClick={() => setEditOpen(true)}>
                <Edit3 className="h-4 w-4" />
                تعديل البيانات
              </Button>
            )}
            {canDelete && (
              <Button
                variant="outline"
                className="gap-1.5 border-rose-500/40 text-rose-600 hover:bg-rose-500/10"
                onClick={() => setDeleteOpen(true)}
              >
                <Trash2 className="h-4 w-4" />
                حذف الطالب
              </Button>
            )}
            <Button variant="ghost" onClick={() => navigate('/students')}>
              <ArrowRight className="h-4 w-4" />
              قائمة الطلاب
            </Button>
          </>
        }
      />

      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-6 text-sm">
            <div>
              <span className="text-muted-foreground">الحالة: </span>
              <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
            </div>
            <div className="flex items-center gap-1.5">
              <Phone className="h-4 w-4 text-primary" />
              <span className="text-muted-foreground">هاتف الطالب:</span>
              <strong dir="ltr">{student.phone || '—'}</strong>
            </div>
            <div className="flex items-center gap-1.5">
              <Phone className="h-4 w-4 text-emerald-600" />
              <span className="text-muted-foreground">هاتف ولي الأمر:</span>
              <strong dir="ltr">{student.guardianPhone || '—'}</strong>
            </div>
            {student.notes && (
              <div>
                <span className="text-muted-foreground">ملاحظات: </span>
                <span className="font-medium">{student.notes}</span>
              </div>
            )}
          </div>
          <Badge variant="purple">عرض شهر {formatYearMonthAr(yearMonth)}</Badge>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          title="حضور الشهر المحدد"
          value={`${monthTotals.presentCount} / ${monthTotals.totalSessions}`}
          subtitle={`غياب: ${monthTotals.absentCount} • بعذر: ${monthTotals.excusedCount}`}
          icon={UserCheck}
          tone="primary"
        />
        {canViewFinance ? (
          <>
            <StatCard
              title="إجمالي المستحق للشهر"
              value={formatCurrency(monthTotals?.totalDue ?? 0)}
              subtitle={`عن ${formatYearMonthAr(yearMonth)}`}
              icon={Wallet}
              tone="purple"
            />
            <StatCard
              title="المدفوع في الشهر"
              value={formatCurrency(monthTotals?.totalPaid ?? 0)}
              subtitle="موزع على المجموعات"
              icon={CheckCircle2}
              tone="success"
            />
            <StatCard
              title="الرصيد المتبقي"
              value={formatCurrency(monthTotals?.remaining ?? 0)}
              subtitle={(monthTotals?.remaining ?? 0) > 0 ? 'مستحق السداد' : 'مسدد بالكامل'}
              icon={CreditCard}
              tone={(monthTotals?.remaining ?? 0) > 0 ? 'danger' : 'success'}
            />
          </>
        ) : (
          <>
            <StatCard
              title="المجموعات المشترك بها"
              value={data.enrollments.length}
              subtitle="مجموعات مسجل بها حالياً"
              icon={BookOpen}
              tone="purple"
            />
          </>
        )}
      </div>

      <Tabs defaultValue="monthly">
        <TabsList>
          <TabsTrigger value="monthly">
            <Calendar className="h-4 w-4" />
            سجل الشهور والدفع والحضور
          </TabsTrigger>
          <TabsTrigger value="enrollments">
            <BookOpen className="h-4 w-4" />
            المجموعات والاشتراكات ({data.enrollments.length})
          </TabsTrigger>
          <TabsTrigger value="attendance">
            <UserCheck className="h-4 w-4" />
            سجل الحضور والغياب ({data.attendanceRecords.length})
          </TabsTrigger>
          {canViewFinance && (
            <TabsTrigger value="payments">
              <CreditCard className="h-4 w-4" />
              المدفوعات ({data.payments.length})
            </TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="monthly">
          <StudentMonthsExplorer
            data={data}
            selectedYearMonth={yearMonth}
            onSelectMonth={setYearMonth}
            canViewFinance={canViewFinance}
            canCollectPayment={canCollectPayment}
            onCollectMonthPayment={(groupItem?: StudentMonthlyBreakdownItem) => {
              setCollectTarget({
                id: student.id,
                fullName: student.fullName,
                studentCode: student.studentCode,
                remainingBalance: groupItem ? groupItem.remaining : monthTotals.remaining,
                groupId: groupItem?.groupId,
                groupName: groupItem?.groupName,
              });
              setCollectOpen(true);
            }}
          />
        </TabsContent>
        <TabsContent value="enrollments">
          {canManageEnrollments && student.status === 'ACTIVE' && (
            <div className="mb-3 flex justify-end">
              <Button
                size="sm"
                variant="primary"
                onClick={() => setEnrollGroupsOpen(true)}
                className="gap-1.5"
              >
                <UserPlus className="h-4 w-4" />
                ربط الطالب بمجموعات إضافية
              </Button>
            </div>
          )}
          <StudentEnrollmentsTab data={data} />
        </TabsContent>
        <TabsContent value="attendance">
          <StudentAttendanceTab data={data} />
        </TabsContent>
        {canViewFinance && (
          <TabsContent value="payments">
            <StudentPaymentsTab data={data} />
          </TabsContent>
        )}
      </Tabs>

      <StudentFormModal open={editOpen} onOpenChange={setEditOpen} student={student} />

      <DeleteStudentModal
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        student={student}
        onDeleted={() => navigate('/students')}
      />

      <EnrollStudentInGroupsModal
        open={enrollGroupsOpen}
        onOpenChange={setEnrollGroupsOpen}
        student={student}
        existingEnrollments={data.enrollments}
      />

      <CollectPaymentModal
        open={collectOpen}
        onOpenChange={setCollectOpen}
        yearMonth={yearMonth}
        presetStudent={collectTarget}
        onReceiptCreated={(receipt) => setActiveReceipt(receipt)}
      />

      <ReceiptPrintModal
        receipt={activeReceipt}
        onClose={() => setActiveReceipt(null)}
      />
    </div>
  );
}
