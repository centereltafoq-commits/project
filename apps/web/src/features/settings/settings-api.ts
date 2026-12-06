import { PartialPaymentSplitPriority } from '@edu-center/shared';
import { apiClient } from '@/lib/api-client';

export interface SystemSettings {
  id: string;
  centerName: string;
  centerSubtitle?: string | null;
  logoUrl?: string | null;
  phone?: string | null;
  address?: string | null;
  academicYear?: string | null;
  currencySymbol?: string | null;
  partialPaymentSplitPriority?: PartialPaymentSplitPriority | string;
  updatedAt: string;
  updatedBy?: string | null;
}

export interface UpdateSettingsPayload {
  centerName?: string;
  centerSubtitle?: string | null;
  logoUrl?: string | null;
  phone?: string | null;
  address?: string | null;
  academicYear?: string;
  currencySymbol?: string;
  partialPaymentSplitPriority?: PartialPaymentSplitPriority;
}

export interface ResetAcademicYearPayload {
  pin: string;
  purgeStudents?: boolean;
  newAcademicYear?: string;
  notes?: string;
}

export interface ResetAcademicYearResult {
  success: boolean;
  backupId: string;
  purgeStudents: boolean;
  message: string;
}

export const settingsApi = {
  getSettings: async (): Promise<SystemSettings> => {
    const { data } = await apiClient.get<SystemSettings>('/settings');
    return data;
  },

  updateSettings: async (payload: UpdateSettingsPayload): Promise<SystemSettings> => {
    const { data } = await apiClient.put<SystemSettings>('/settings', payload);
    return data;
  },

  resetAcademicYear: async (payload: ResetAcademicYearPayload): Promise<ResetAcademicYearResult> => {
    const { data } = await apiClient.post<ResetAcademicYearResult>(
      '/settings/reset-student-collections',
      payload,
    );
    return data;
  },

  uploadLogo: async (file: File): Promise<{ logoUrl: string; fileName: string }> => {
    const formData = new FormData();
    formData.append('file', file);
    const { data } = await apiClient.post<{ logoUrl: string; fileName: string }>(
      '/settings/logo',
      formData,
      {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      },
    );
    return data;
  },

  removeLogo: async (): Promise<{ success: boolean; message: string }> => {
    const { data } = await apiClient.delete<{ success: boolean; message: string }>(
      '/settings/logo',
    );
    return data;
  },
};
