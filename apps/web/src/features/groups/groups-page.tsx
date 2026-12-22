import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Calendar,
  CalendarPlus,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  GraduationCap,
  Layers,
  PauseCircle,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import {
  DEFAULT_PAGE_SIZE,
  PaginatedResult,
  PERMISSIONS,
} from '@edu-center/shared';
import {
  Badge,
  Button,
  Card,
  PageHeader,
  Select,
  ServerDataTable,
  TableColumn,
  useToast,
} from '@/design-system';
import { ExcelImportModal } from '@/components/excel-import-modal';
import { useAuth } from '@/features/auth/auth-context';
import { useDebounce } from '@/hooks/use-debounce';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { downloadBlobFile } from '@/lib/file-download';
import { ARABIC_DAYS, formatCurrency } from '@/lib/formatters';
import { GradeLevelsModal } from '../grade-levels/grade-levels-modal';
import { useGradeLevels } from '../grade-levels/use-grade-levels';
import { BulkActivateGroupsMonthModal } from './bulk-activate-groups-month-modal';
import { DeleteGroupModal } from './delete-group-modal';
import { GroupFormModal } from './group-form-modal';
import { calculateGroupRevenueBreakdown } from './group-revenue.helper';
import { GroupQuickViewModal } from './components/group-quick-view-modal';
import { GroupDetailData, GroupRow, GroupsSummary } from './groups.types';

export function GroupsPage() {
  const navigate = useNavigate();
  const { notify } = useToast();
  const { hasPermission } = useAuth();
  const canManageGroups = hasPermission(PERMISSIONS.GROUPS_MANAGE);
  const canDeleteGroups = hasPermission(PERMISSIONS.GROUPS_DELETE);
  const canSeeSplit = hasPermission(PERMISSIONS.FINANCE_VIEW) || canManageGroups;
  const canBulkActivatePastMonth =
    canManageGroups ||
    hasPermission(PERMISSIONS.ENROLLMENTS_MANAGE) ||
    hasPermission(PERMISSIONS.FINANCE_VIEW);
  const canExport =
    hasPermission(PERMISSIONS.GROUPS_VIEW) && hasPermission(PERMISSIONS.REPORTS_EXPORT);

  const [page, setPage] = React.useState(1);
  const [limit, setLimit] = React.useState(DEFAULT_PAGE_SIZE);
  const [search, setSearch] = React.useState('');
  const [bulkMonthModalOpen, setBulkMonthModalOpen] = React.useState(false);
  const debouncedSearch = useDebounce(search, 300);
  const [gradeFilter, setGradeFilter] = React.useState('');
  const [activeFilter, setActiveFilter] = React.useState('');

  const [modalOpen, setModalOpen] = React.useState(false);
  const [editingGroupId, setEditingGroupId] = React.useState<string | null>(null);
  const [quickViewGroup, setQuickViewGroup] = React.useState<GroupRow | null>(null);
  const [quickViewOpen, setQuickViewOpen] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<GroupRow | null>(null);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [gradeLevelsModalOpen, setGradeLevelsModalOpen] = React.useState(false);
  const [importModalOpen, setImportModalOpen] = React.useState(false);
  const [isExporting, setIsExporting] = React.useState(false);

  const { options: dynamicGradeOptions } = useGradeLevels(false);
  const baseGradeOptions = dynamicGradeOptions;

  const { data, isLoading } = useQuery<PaginatedResult<GroupRow> & { summary?: GroupsSummary }>({
    queryKey: ['groups', page, limit, debouncedSearch, gradeFilter, activeFilter],
    queryFn: async () => {
      const res = await apiClient.get('/groups', {
        params: {
          page,
          limit,
          search: debouncedSearch || undefined,
          gradeLevel: gradeFilter || undefined,
          isActive: activeFilter || undefined,
        },
      });
      return res.data;
    },
  });

  const gradeOptions = React.useMemo(() => {
    const map = new Map(baseGradeOptions.map((o) => [o.value, o]));
    for (const row of data?.data ?? []) {
      if (row.gradeLevel && !map.has(row.gradeLevel)) {
        map.set(row.gradeLevel, { value: row.gradeLevel, label: row.gradeLevel });
      }
    }
    if (gradeFilter && !map.has(gradeFilter)) {
      map.set(gradeFilter, { value: gradeFilter, label: gradeFilter });
    }
    return Array.from(map.values());
  }, [baseGradeOptions, data?.data, gradeFilter]);

  const { data: editingDetail } = useQuery<GroupDetailData>({
    queryKey: ['group-detail', editingGroupId],
    enabled: Boolean(editingGroupId && modalOpen),
    queryFn: async () => (await apiClient.get(`/groups/${editingGroupId}`)).data,
  });

  const columns: TableColumn<GroupRow>[] = [
    {
      key: 'name',
      header: 'المجموعة',
      className: canSeeSplit ? 'w-[18%] min-w-[135px] px-2.5 truncate' : 'w-[23%] min-w-[150px] px-2.5 truncate',
      headerClassName: canSeeSplit ? 'w-[18%] min-w-[135px] px-2.5' : 'w-[23%] min-w-[150px] px-2.5',
      render: (row) => (
        <div onClick={() => navigate(`/groups/${row.id}`)} className="truncate">
          <p
            className="font-bold text-foreground hover:text-primary transition-colors cursor-pointer truncate leading-snug"
            title={row.name}
          >
            {row.name}
          </p>
          <span className="inline-block mt-0.5 rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-primary">
            {row.groupCode}
          </span>
        </div>
      ),
    },
    {
      key: 'subjectGrade',
      header: 'المادة والصف',
      className: canSeeSplit ? 'w-[11%] min-w-[90px] px-2 truncate' : 'w-[14%] min-w-[100px] px-2.5 truncate',
      headerClassName: canSeeSplit ? 'w-[11%] min-w-[90px] px-2' : 'w-[14%] min-w-[100px] px-2.5',
      render: (row) => (
        <div className="truncate">
          <p className="font-semibold text-foreground text-xs leading-snug truncate" title={row.subject}>
            {row.subject}
          </p>
          <p className="text-[11px] text-muted-foreground truncate" title={row.gradeLevel}>
            {row.gradeLevel}
          </p>
        </div>
      ),
    },
    {
      key: 'teacher',
      header: 'المدرس الأساسي',
      className: canSeeSplit ? 'w-[11%] min-w-[90px] px-2 truncate' : 'w-[14%] min-w-[100px] px-2.5 truncate',
      headerClassName: canSeeSplit ? 'w-[11%] min-w-[90px] px-2' : 'w-[14%] min-w-[100px] px-2.5',
      render: (row) => (
        <span
          className="font-semibold text-foreground text-xs truncate block"
          title={row.primaryTeacherName || '—'}
        >
          {row.primaryTeacherName || '—'}
        </span>
      ),
    },
    {
      key: 'schedule',
      header: 'المواعيد والقاعة',
      className: canSeeSplit ? 'w-[12%] min-w-[100px] px-2 truncate' : 'w-[15%] min-w-[110px] px-2.5 truncate',
      headerClassName: canSeeSplit ? 'w-[12%] min-w-[100px] px-2' : 'w-[15%] min-w-[110px] px-2.5',
      render: (row) => {
        const slotsCount = row.scheduleSlots?.length ?? 0;
        const daysText = row.scheduleSlots?.length
          ? row.scheduleSlots.map((s) => ARABIC_DAYS[s.dayOfWeek % 7]).slice(0, 2).join('، ')
          : null;

        return (
          <div className="text-xs truncate">
            <span
              className="font-medium text-foreground flex items-center gap-1 truncate"
              title={daysText || 'لم تُحدد'}
            >
              <Calendar className="h-3 w-3 text-primary shrink-0" />
              <span className="truncate">
                {daysText ? `${daysText}${slotsCount > 2 ? ` (+${slotsCount - 2})` : ''}` : 'لم تُحدد'}
              </span>
            </span>
            {(() => {
              const roomLabel = row.assignedClassroomNames?.length
                ? row.assignedClassroomNames.join('، ')
                : row.defaultClassroomName;
              return roomLabel ? (
                <span className="text-[10px] text-muted-foreground block truncate" title={roomLabel}>
                  {roomLabel}
                </span>
              ) : null;
            })()}
          </div>
        );
      },
    },
    {
      key: 'students',
      header: 'المشتركون',
      className: canSeeSplit ? 'w-[7%] min-w-[65px] whitespace-nowrap text-center px-1' : 'w-[9%] min-w-[70px] whitespace-nowrap text-center px-1.5',
      headerClassName: canSeeSplit ? 'w-[7%] min-w-[65px] text-center px-1' : 'w-[9%] min-w-[70px] text-center px-1.5',
      render: (row) => (
        <Badge
          variant={row.activeStudentsCount >= row.maxStudents ? 'danger' : 'purple'}
          className="text-[11px] px-1.5 py-0.5"
        >
          {row.activeStudentsCount} / {row.maxStudents}
        </Badge>
      ),
    },
    {
      key: 'monthlyPrice',
      header: 'الاشتراك',
      className: canSeeSplit ? 'w-[8%] min-w-[70px] whitespace-nowrap px-1.5' : 'w-[9%] min-w-[75px] whitespace-nowrap px-2',
      headerClassName: canSeeSplit ? 'w-[8%] min-w-[70px] px-1.5' : 'w-[9%] min-w-[75px] px-2',
      render: (row) => (
        <div>
          <p className="font-bold text-foreground text-xs">{formatCurrency(row.monthlyPrice)}</p>
          <p className="text-[10px] text-emerald-600 font-medium">
            {formatCurrency(row.calculatedSessionPrice)} / حصة
          </p>
        </div>
      ),
    },
    ...(canSeeSplit
      ? [
          {
            key: 'revenueSplit',
            header: 'الإيراد والتقسيمة',
            className: 'w-[18%] min-w-[165px] whitespace-nowrap px-2',
            headerClassName: 'w-[18%] min-w-[165px] px-2',
            render: (row: GroupRow) => {
              const rev = calculateGroupRevenueBreakdown({
                activeStudentsCount: row.activeStudentsCount,
                monthlyPrice: row.monthlyPrice,
                monthlySessionsCount: row.monthlySessionsCount,
                revenueSplitMethod: row.revenueSplitMethod,
                teacherSharePerStudent: row.teacherSharePerStudent,
                centerSharePerStudent: row.centerSharePerStudent,
                teacherPercentage: row.teacherPercentage,
              });
              return (
                <div className="space-y-1 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">الإيراد:</span>
                    <span className="font-extrabold text-foreground tabular-nums">
                      {formatCurrency(rev.totalRevenue)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="rounded bg-indigo-500/10 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300 tabular-nums">
                      مدرس: {formatCurrency(rev.teacherShare)}
                    </span>
                    <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                      سنتر: {formatCurrency(rev.centerShare)}
                    </span>
                  </div>
                </div>
              );
            },
          },
        ]
      : []),
    {
      key: 'status',
      header: 'الحالة',
      className: 'w-[7%] min-w-[55px] whitespace-nowrap text-center px-1',
      headerClassName: 'w-[7%] min-w-[55px] text-center px-1',
      render: (row) => (
        <Badge variant={row.isActive ? 'success' : 'neutral'} className="text-[11px] px-1.5 py-0.5">
          {row.isActive ? 'نشطة' : 'متوقفة'}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: 'إجراءات',
      className: 'w-[9%] min-w-[90px] whitespace-nowrap text-left pl-2 pr-1',
      headerClassName: 'w-[9%] min-w-[90px] text-left pl-2 pr-1',
      render: (row) => (
        <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <Button
            size="sm"
            variant="outline"
            className="h-7.5 gap-1 px-2 text-xs font-bold"
            onClick={() => navigate(`/groups/${row.id}`)}
            title="التفاصيل والطلاب"
          >
            <Users className="h-3.5 w-3.5 text-primary" />
            التفاصيل
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7.5 w-7.5 p-0 text-muted-foreground hover:text-foreground hover:bg-accent"
            onClick={() => {
              setQuickViewGroup(row);
              setQuickViewOpen(true);
            }}
            title="نظرة سريعة"
          >
            <Eye className="h-3.5 w-3.5" />
          </Button>
          {canManageGroups && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7.5 w-7.5 p-0 text-muted-foreground hover:text-foreground hover:bg-accent"
              onClick={() => {
                setEditingGroupId(row.id);
                setModalOpen(true);
              }}
              title="تعديل بيانات المجموعة"
            >
              <Edit3 className="h-3.5 w-3.5" />
            </Button>
          )}
          {canDeleteGroups && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7.5 w-7.5 p-0 text-rose-600 hover:bg-rose-500/10 hover:text-rose-700"
              onClick={() => {
                setDeleteTarget(row);
                setDeleteOpen(true);
              }}
              title="حذف / إلغاء المجموعة"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      ),
    },
  ];

  const handleExportExcel = async () => {
    setIsExporting(true);
    try {
      const today = new Date().toISOString().slice(0, 10);
      await downloadBlobFile(
        '/groups/export',
        `groups-${today}.xlsx`,
        {
          search: debouncedSearch || undefined,
          gradeLevel: gradeFilter || undefined,
          isActive: activeFilter || undefined,
        },
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      notify('تم تصدير سجل المجموعات بصيغة Excel بنجاح', 'success');
    } catch (err) {
      notify(extractErrorMessage(err), 'error');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="المجموعات الدراسية والاشتراكات والسياسات المالية"
        description="إدارة المجموعات، تسعير الحصص التلقائي، قواعد تقسيم العائد، واشتراكات الطلاب المرنة"
        actions={
          canExport || canManageGroups || canBulkActivatePastMonth ? (
            <div className="flex flex-wrap items-center gap-2">
              {canBulkActivatePastMonth && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setBulkMonthModalOpen(true)}
                  className="h-9 gap-1.5 px-3 border-amber-500/50 text-amber-800 hover:bg-amber-500/10 dark:text-amber-300"
                >
                  <CalendarPlus className="h-3.5 w-3.5" />
                  إدراج شهر سابق للمجموعات
                </Button>
              )}
              {canExport && (
                <Button
                  size="sm"
                  variant="success"
                  onClick={handleExportExcel}
                  isLoading={isExporting}
                  className="h-9 gap-1.5 px-3"
                >
                  <Download className="h-3.5 w-3.5" />
                  تصدير Excel
                </Button>
              )}
              {canManageGroups && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setImportModalOpen(true)}
                  className="h-9 gap-1.5 px-3"
                >
                  <Upload className="h-3.5 w-3.5" />
                  استيراد من Excel
                </Button>
              )}
              {canManageGroups && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setGradeLevelsModalOpen(true)}
                  className="h-9 gap-1.5 px-3"
                >
                  <GraduationCap className="h-3.5 w-3.5" />
                  إدارة الصفوف الدراسية
                </Button>
              )}
              {canManageGroups && (
                <Button
                  size="sm"
                  onClick={() => {
                    setEditingGroupId(null);
                    setModalOpen(true);
                  }}
                  className="h-9 gap-1.5 px-3.5"
                >
                  <Plus className="h-3.5 w-3.5" />
                  إنشاء مجموعة جديدة
                </Button>
              )}
            </div>
          ) : undefined
        }
      />

      <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {(
          [
            {
              key: 'total',
              label: 'إجمالي المجموعات',
              value: data?.summary?.totalGroups ?? data?.meta?.totalItems ?? 0,
              subtitle: 'كافة المجموعات المسجلة بالسنتر',
              Icon: Layers,
              iconClass: 'bg-primary/10 text-primary',
              activeClass: activeFilter === '' ? 'border-primary/40 shadow-sm' : '',
              onClick: () => {
                setActiveFilter('');
                setPage(1);
              },
            },
            {
              key: 'active',
              label: 'المجموعات النشطة',
              value: data?.summary?.activeGroups ?? 0,
              subtitle: 'مجموعات تعمل حالياً',
              Icon: CheckCircle2,
              iconClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
              activeClass: activeFilter === 'true' ? 'border-emerald-500/50 shadow-sm' : '',
              onClick: () => {
                setActiveFilter(activeFilter === 'true' ? '' : 'true');
                setPage(1);
              },
            },
            {
              key: 'inactive',
              label: 'المجموعات المتوقفة',
              value: data?.summary?.inactiveGroups ?? 0,
              subtitle: 'موقوفة أو مجمدة مؤقتاً',
              Icon: PauseCircle,
              iconClass: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
              activeClass: activeFilter === 'false' ? 'border-amber-500/50 shadow-sm' : '',
              onClick: () => {
                setActiveFilter(activeFilter === 'false' ? '' : 'false');
                setPage(1);
              },
            },
            {
              key: 'enrollments',
              label: 'الاشتراكات النشطة',
              value: data?.summary?.totalActiveEnrollments ?? 0,
              subtitle: 'إجمالي مقاعد الطلاب المفعّلة',
              Icon: Users,
              iconClass: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400',
              activeClass: '',
              onClick: () => {
                setActiveFilter('true');
                setPage(1);
              },
            },
          ] as const
        ).map((card) => {
          const Icon = card.Icon;
          return (
            <Card
              key={card.key}
              role="button"
              tabIndex={0}
              onClick={card.onClick}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  card.onClick();
                }
              }}
              className={`cursor-pointer p-4 transition-all hover:border-primary/40 ${card.activeClass}`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-muted-foreground">{card.label}</p>
                  <p className="text-2xl font-extrabold text-foreground">
                    {card.value.toLocaleString('en-US')}
                  </p>
                  <p className="text-[11px] text-muted-foreground">{card.subtitle}</p>
                </div>
                <div
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${card.iconClass}`}
                >
                  <Icon className="h-5 w-5" />
                </div>
              </div>
            </Card>
          );
        })}
      </div>

      <ServerDataTable
        columns={columns}
        data={data?.data ?? []}
        meta={data?.meta}
        isLoading={isLoading}
        rowKey={(r) => r.id}
        onRowClick={(r) => {
          setQuickViewGroup(r);
          setQuickViewOpen(true);
        }}
        searchPlaceholder="ابحث باسم المجموعة أو الكود أو المادة..."
        searchValue={search}
        onSearchChange={(val) => {
          setSearch(val);
          setPage(1);
        }}
        page={page}
        onPageChange={setPage}
        limit={limit}
        onLimitChange={(l) => {
          setLimit(l);
          setPage(1);
        }}
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <Select
              searchable
              clearable
              searchPlaceholder="ابحث في الصفوف..."
              placeholder="كل الصفوف الدراسية"
              value={gradeFilter}
              onChange={(e) => {
                setGradeFilter(e.target.value);
                setPage(1);
              }}
              options={gradeOptions}
              className="w-48"
            />
            <Select
              searchable
              clearable
              placeholder="كل الحالات"
              value={activeFilter}
              onChange={(e) => {
                setActiveFilter(e.target.value);
                setPage(1);
              }}
              options={[
                { value: 'true', label: 'نشطة فقط' },
                { value: 'false', label: 'متوقفة' },
              ]}
              className="w-36"
            />
            {(gradeFilter || activeFilter || search) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setGradeFilter('');
                  setActiveFilter('');
                  setSearch('');
                  setPage(1);
                }}
                className="gap-1 text-xs text-muted-foreground hover:text-foreground"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                مسح الفلاتر
              </Button>
            )}
          </div>
        }
      />

      <GroupFormModal
        open={modalOpen}
        onOpenChange={(o) => {
          setModalOpen(o);
          if (!o) setEditingGroupId(null);
        }}
        group={editingGroupId ? editingDetail ?? null : null}
      />

      <GroupQuickViewModal
        open={quickViewOpen}
        onOpenChange={setQuickViewOpen}
        group={quickViewGroup}
        onEdit={(grp) => {
          setEditingGroupId(grp.id);
          setModalOpen(true);
        }}
      />

      <GradeLevelsModal
        open={gradeLevelsModalOpen}
        onOpenChange={setGradeLevelsModalOpen}
      />

      <BulkActivateGroupsMonthModal
        open={bulkMonthModalOpen}
        onOpenChange={setBulkMonthModalOpen}
      />

      <DeleteGroupModal
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        group={deleteTarget}
      />

      <ExcelImportModal
        open={importModalOpen}
        onOpenChange={setImportModalOpen}
        title="استيراد المجموعات الدراسية من Excel"
        entityLabelPlural="المجموعات"
        templateUrl="/groups/import/template"
        templateFilename="groups-import-template.xlsx"
        previewUrl="/groups/import/preview"
        commitUrl="/groups/import/commit"
        previewColumns={[
          { key: 'name', label: 'اسم المجموعة' },
          { key: 'gradeLevel', label: 'الصف الدراسي' },
          { key: 'primaryTeacherName', label: 'المدرس الأساسي' },
          { key: 'monthlyPrice', label: 'سعر الشهر' },
        ]}
        invalidateQueryKeys={[
          ['groups'],
          ['dashboard-summary'],
          ['classroom-unallocated-groups'],
        ]}
      />
    </div>
  );
}
