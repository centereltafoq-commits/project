import * as React from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, Download, Info, Printer } from 'lucide-react';
import { DEFAULT_PAGE_SIZE, PERMISSIONS } from '@edu-center/shared';
import { Button, PageHeader, ServerDataTable, StatCard, useToast } from '@/design-system';
import { useAuth } from '@/features/auth/auth-context';
import { useCenterSettings } from '@/features/settings/center-settings-context';
import { ForbiddenPage } from '@/components/forbidden-page';
import { useDebounce } from '@/hooks/use-debounce';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { downloadBlobFile } from '@/lib/file-download';
import { formatDateAr, getCurrentYearMonth } from '@/lib/formatters';
import { printReportBySlug } from '@/lib/print-service';
import { formatReportKpiValue, resolveReportColumns } from './columns/resolve-report-columns';
import { ReportsToolbar } from './components/reports-toolbar';
import {
  ALL_REPORTS_DEFINITIONS,
  ReportApiResponse,
  ReportFilterOptionsData,
  ReportTypeSlug,
} from './reports.types';

export function ReportsPage() {
  const { hasPermission } = useAuth();
  const { settings } = useCenterSettings();
  const { notify } = useToast();
  const [reportLogoError, setReportLogoError] = React.useState(false);
  const canExport = hasPermission(PERMISSIONS.REPORTS_EXPORT);

  React.useEffect(() => {
    setReportLogoError(false);
  }, [settings.logoUrl]);

  const hasReportPermission = React.useCallback(
    (rep: (typeof ALL_REPORTS_DEFINITIONS)[number]) => {
      if (rep.requiredAnyPermissions?.length) {
        return rep.requiredAnyPermissions.some((perm) => hasPermission(perm as any));
      }
      return !rep.requiredPermission || hasPermission(rep.requiredPermission as any);
    },
    [hasPermission],
  );

  const permittedReports = React.useMemo(
    () => ALL_REPORTS_DEFINITIONS.filter(hasReportPermission),
    [hasReportPermission],
  );

  const [activeReport, setActiveReport] = React.useState<ReportTypeSlug>(() => {
    return ALL_REPORTS_DEFINITIONS.find(hasReportPermission)?.slug ?? 'students';
  });

  React.useEffect(() => {
    if (permittedReports.length > 0 && !permittedReports.some((r) => r.slug === activeReport)) {
      setActiveReport(permittedReports[0].slug);
    }
  }, [permittedReports, activeReport]);

  const [searchParams] = useSearchParams();
  const initialYearMonthParam = searchParams.get('yearMonth');
  const [yearMonth, setYearMonth] = React.useState<string>(() =>
    initialYearMonthParam && /^\d{4}-(0[1-9]|1[0-2])$/.test(initialYearMonthParam)
      ? initialYearMonthParam
      : getCurrentYearMonth(),
  );

  React.useEffect(() => {
    const param = searchParams.get('yearMonth');
    if (param && /^\d{4}-(0[1-9]|1[0-2])$/.test(param)) {
      setYearMonth(param);
      setPage(1);
    }
  }, [searchParams]);
  const [date, setDate] = React.useState('');
  const [groupId, setGroupId] = React.useState('');
  const [teacherId, setTeacherId] = React.useState('');
  const [studentId, setStudentId] = React.useState('');
  const [search, setSearch] = React.useState('');
  const debouncedSearch = useDebounce(search, 300);
  const [page, setPage] = React.useState(1);
  const [limit, setLimit] = React.useState(DEFAULT_PAGE_SIZE);
  const [isExporting, setIsExporting] = React.useState(false);
  const [printAllRows, setPrintAllRows] = React.useState<Record<string, unknown>[] | null>(null);

  const activeDefinition = React.useMemo(
    () => permittedReports.find((d) => d.slug === activeReport) ?? permittedReports[0],
    [permittedReports, activeReport],
  );

  const { data: filterOptions } = useQuery<ReportFilterOptionsData>({
    queryKey: ['reports-filter-options'],
    enabled: Boolean(activeDefinition && permittedReports.length > 0),
    queryFn: async () => {
      const res = await apiClient.get<ReportFilterOptionsData>('/reports/filter-options');
      return res.data;
    },
    staleTime: 60_000,
    refetchOnMount: 'always',
  });

  const queryParams = React.useMemo(
    () => ({
      yearMonth: activeDefinition?.usesMonth ? yearMonth : undefined,
      date: activeDefinition?.usesDate && date ? date : undefined,
      groupId: activeDefinition?.usesGroup && groupId ? groupId : undefined,
      teacherId: activeDefinition?.usesTeacher && teacherId ? teacherId : undefined,
      studentId: activeDefinition?.usesStudent && studentId ? studentId : undefined,
      search: debouncedSearch || undefined,
      page,
      limit,
    }),
    [activeDefinition, yearMonth, date, groupId, teacherId, studentId, debouncedSearch, page, limit],
  );

  const { data, isLoading } = useQuery<ReportApiResponse>({
    queryKey: ['report-data', activeReport, queryParams],
    enabled: Boolean(activeDefinition && permittedReports.length > 0),
    queryFn: async () => {
      const res = await apiClient.get<ReportApiResponse>(`/reports/${activeReport}`, {
        params: queryParams,
      });
      return res.data;
    },
  });

  const handleExportCsv = async () => {
    if (!canExport) {
      notify('ليس لديك صلاحية تصدير التقارير', 'error');
      return;
    }
    setIsExporting(true);
    try {
      await downloadBlobFile(
        `/reports/${activeReport}/export-csv`,
        `${activeReport}-${activeDefinition?.usesDate && date ? date : yearMonth}.csv`,
        { ...queryParams, page: undefined, limit: undefined },
        'text/csv;charset=utf-8;',
      );
      notify('تم تصدير التقرير بصيغة CSV (UTF-8 BOM) المتوافقة مع Excel بنجاح', 'success');
    } catch (err) {
      notify(extractErrorMessage(err), 'error');
    } finally {
      setIsExporting(false);
    }
  };

  const handlePrint = async () => {
    let rowsToPrint = (data?.data ?? []) as Array<Record<string, any>>;
    const totalPages = data?.meta?.totalPages ?? 1;
    if (canExport && totalPages > 1) {
      try {
        const res = await apiClient.get<ReportApiResponse>(`/reports/${activeReport}`, {
          params: { ...queryParams, exportAll: 'true' },
        });
        if (res.data?.data) {
          rowsToPrint = res.data.data as Array<Record<string, any>>;
        }
      } catch {
        // Fallback to visible page
      }
    }

    const activeFiltersList: string[] = [];
    if (activeDefinition?.usesDate && date) {
      activeFiltersList.push(`اليوم: ${formatDateAr(date)}`);
    }
    if (activeDefinition?.usesGroup && groupId) activeFiltersList.push('مجموعة محددة');
    if (activeDefinition?.usesTeacher && teacherId) activeFiltersList.push('مدرس محدد');
    if (activeDefinition?.usesStudent && studentId) activeFiltersList.push('طالب محدد');
    if (search.trim()) activeFiltersList.push(`بحث: "${search.trim()}"`);

    await printReportBySlug({
      slug: activeReport,
      title: activeDefinition.fullTitle,
      yearMonth,
      filterSummary: activeFiltersList.length > 0 ? activeFiltersList.join(' • ') : undefined,
      summary: data?.summary ?? [],
      rows: rowsToPrint,
      settings,
    });
  };

  const columns = React.useMemo(() => resolveReportColumns(activeReport), [activeReport]);
  const displayRows = printAllRows ?? data?.data ?? [];
  const isSummaryOnly = activeReport === 'financial-summary';

  if (!activeDefinition || permittedReports.length === 0) {
    return (
      <ForbiddenPage message="لا تملك صلاحيات لعرض أي من تقارير النظام. يرجى مراجعة مسؤول النظام." />
    );
  }

  return (
    <div className="space-y-5">
      {/* Printable Report Header */}
      <div className="hidden print:block border-b-2 border-primary pb-4 mb-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            {settings.logoUrl && !reportLogoError && (
              <img
                src={settings.logoUrl}
                alt={settings.centerName}
                className="h-14 w-14 object-contain"
                onError={() => setReportLogoError(true)}
              />
            )}
            <div>
              <h1 className="text-xl font-extrabold text-black">
                {settings.centerName || 'سنتر النخبة التعليمي'}
              </h1>
              <p className="text-xs text-gray-600">
                {settings.centerSubtitle || 'نظام الإدارة المتكامل'}
                {settings.academicYear && ` • العام الدراسي: ${settings.academicYear}`}
              </p>
            </div>
          </div>
          <div className="text-left text-xs text-gray-500">
            <p className="font-semibold text-black">{activeDefinition.fullTitle}</p>
            <p>تاريخ الطباعة: {new Date().toLocaleDateString('ar-EG')}</p>
          </div>
        </div>
      </div>

      <PageHeader
        title={`مركز التقارير الشاملة والتصدير (${permittedReports.length} تقارير متاحة)`}
        description={activeDefinition.fullTitle}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canExport && (
              <Button variant="success" size="md" isLoading={isExporting} onClick={handleExportCsv}>
                <Download className="h-4 w-4" />
                تصدير Excel / CSV (UTF-8 BOM للعربية)
              </Button>
            )}
            {canExport && (
              <Button variant="primary" size="md" onClick={handlePrint}>
                <Printer className="h-4 w-4" />
                طباعة التقرير
              </Button>
            )}
          </div>
        }
      />

      {(['financial-summary', 'groups-revenue', 'teacher-statement', 'assistant-statement', 'collections', 'student-statement'] as ReportTypeSlug[]).includes(activeReport) && (
        <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.06] px-4 py-2.5 text-xs text-emerald-950 dark:text-emerald-200">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <p className="leading-relaxed">
            <strong className="font-extrabold">ملحوظة محاسبية:</strong> يحتسب النظام إيرادات المجموعات ونصيب المدرسين ومستحقات السنتر على{' '}
            <strong className="font-extrabold">المحصّل الفعلي فقط (المبالغ التي دخلت الخزينة)</strong> لضمان مطابقة تامة بين صفحة الحسابات والتقارير.
          </p>
        </div>
      )}

      <ReportsToolbar
        activeReport={activeReport}
        onSelectReport={(slug) => {
          setActiveReport(slug);
          setPage(1);
        }}
        activeDefinition={activeDefinition}
        yearMonth={yearMonth}
        onYearMonthChange={(v) => {
          setYearMonth(v);
          if (date && !date.startsWith(v)) {
            setDate('');
          }
          setPage(1);
        }}
        date={date}
        onDateChange={(nextDate) => {
          setDate(nextDate);
          if (nextDate && nextDate.slice(0, 7) !== yearMonth) {
            setYearMonth(nextDate.slice(0, 7));
          }
          setPage(1);
        }}
        groupId={groupId}
        onGroupChange={(v) => {
          setGroupId(v);
          setPage(1);
        }}
        teacherId={teacherId}
        onTeacherChange={(v) => {
          setTeacherId(v);
          setPage(1);
        }}
        studentId={studentId}
        onStudentChange={(v) => {
          setStudentId(v);
          setPage(1);
        }}
        search={search}
        onResetFilters={() => {
          setYearMonth(getCurrentYearMonth());
          setDate('');
          setGroupId('');
          setTeacherId('');
          setStudentId('');
          setSearch('');
          setPage(1);
        }}
        filterOptions={filterOptions}
      />

      {data?.summary && data.summary.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {data.summary.map((kpi) => (
            <StatCard
              key={kpi.key}
              title={kpi.label}
              value={formatReportKpiValue(kpi)}
              icon={BarChart3}
              tone={kpi.tone ?? 'primary'}
            />
          ))}
        </div>
      )}

      <ServerDataTable
        columns={columns}
        data={displayRows}
        meta={data?.meta}
        isLoading={isLoading}
        rowKey={(r) => String(r.id ?? Math.random())}
        searchPlaceholder="ابحث داخل التقرير الحالي..."
        searchValue={search}
        onSearchChange={
          isSummaryOnly
            ? undefined
            : (v) => {
                setSearch(v);
                setPage(1);
              }
        }
        page={page}
        onPageChange={isSummaryOnly ? undefined : setPage}
        limit={limit}
        onLimitChange={
          isSummaryOnly
            ? undefined
            : (l) => {
                setLimit(l);
                setPage(1);
              }
        }
        emptyTitle="لا توجد سجلات مطابقة لمعايير التقرير"
        emptyDescription="جرّب تغيير الشهر المالي أو إعادة ضبط الفلاتر لعرض النتائج."
      />
    </div>
  );
}

export default ReportsPage;
