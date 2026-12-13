import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { parentApi } from './services/parent-api.service';

vi.mock('./services/push.service', () => ({
  initializeParentPush: () => Promise.resolve('WEB'),
}));

describe('Parent App (تواصل السنتر — One-Way Chat & Children Progress)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('logs in with guardian phone, lists unread channels, opens channel to mark read, and displays child progress', async () => {
    vi.spyOn(parentApi, 'loginByPhone').mockResolvedValue({
      token: 'jwt-token-123',
      guardianPhone: '01012345678',
      centerName: 'سنتر التفوق',
      children: [
        {
          centerStudentId: 'stu-1',
          studentName: 'أحمد محمد',
          studentCode: 'STU-101',
          gradeLevel: 'الصف الأول الثانوي',
          status: 'ACTIVE',
          monthYear: '2026-12',
          monthPresentCount: 3,
          monthAbsentCount: 1,
          monthTotalSessions: 4,
          attendanceRate: 75,
          monthRemainingBalance: 150,
          groups: [{ groupName: 'فيزياء أ', subject: 'فيزياء', teacherName: 'أ. أحمد' }],
          syncedAt: '2026-12-09T00:00:00Z',
        },
      ],
    });
    vi.spyOn(parentApi, 'fetchMe').mockResolvedValue({
      guardianPhone: '01012345678',
      centerName: 'سنتر التفوق',
      totalUnread: 1,
      children: [
        {
          centerStudentId: 'stu-1',
          studentName: 'أحمد محمد',
          studentCode: 'STU-101',
          gradeLevel: 'الصف الأول الثانوي',
          status: 'ACTIVE',
          monthYear: '2026-12',
          monthPresentCount: 3,
          monthAbsentCount: 1,
          monthTotalSessions: 4,
          attendanceRate: 75,
          monthRemainingBalance: 150,
          groups: [{ groupName: 'فيزياء أ', subject: 'فيزياء', teacherName: 'أ. أحمد' }],
          syncedAt: '2026-12-09T00:00:00Z',
        },
      ],
    });
    vi.spyOn(parentApi, 'fetchChannels').mockResolvedValue({
      channels: [
        {
          channel: 'FINANCE',
          channelTitle: 'قسم الحسابات والاشتراكات',
          lastMessageId: 'msg-1',
          lastMessageBody: 'يتبقى 150 ج.م عن شهر ديسمبر',
          lastMessageCategory: 'PAYMENT_OVERDUE',
          lastMessageAt: new Date().toISOString(),
          studentName: 'أحمد محمد',
          unreadCount: 1,
          totalCount: 1,
        },
      ],
    });
    vi.spyOn(parentApi, 'fetchChannelMessages').mockResolvedValue({
      channel: 'FINANCE',
      messages: [
        {
          id: 'msg-1',
          channel: 'FINANCE',
          channelTitle: 'قسم الحسابات والاشتراكات',
          centerStudentId: 'stu-1',
          studentName: 'أحمد محمد',
          category: 'PAYMENT_OVERDUE',
          body: 'يتبقى 150 ج.م عن شهر ديسمبر',
          createdAt: new Date().toISOString(),
          deliveredAt: new Date().toISOString(),
          readAt: null,
        },
      ],
    });
    const markReadSpy = vi
      .spyOn(parentApi, 'markChannelRead')
      .mockResolvedValue({ updatedCount: 1 });

    render(<App />);

    // Login by phone
    const phoneInput = screen.getByLabelText(/رقم موبايل ولي الأمر/i);
    fireEvent.change(phoneInput, { target: { value: '01012345678' } });
    fireEvent.click(screen.getByRole('button', { name: /دخول ومتابعة أبنائي/i }));

    // Channels screen loads
    expect(await screen.findByText('قسم الحسابات والاشتراكات')).toBeInTheDocument();
    expect(screen.getByText('يتبقى 150 ج.م عن شهر ديسمبر')).toBeInTheDocument();

    // Open channel -> marks read automatically and shows one-way notice (no reply input)
    fireEvent.click(screen.getByText('قسم الحسابات والاشتراكات'));
    expect(
      await screen.findByText('هذه القناة لاستقبال إشعارات ورسائل السنتر فقط'),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(markReadSpy).toHaveBeenCalledWith('jwt-token-123', 'FINANCE');
    });

    // Go back and switch to "مستوى أبنائي" tab
    fireEvent.click(screen.getByRole('button', { name: /رجوع للمحادثات/i }));
    fireEvent.click(await screen.findByRole('button', { name: /مستوى أبنائي/i }));

    expect(await screen.findByText('75%')).toBeInTheDocument();
    expect(screen.getByText(/المتبقي: 150 ج\.م/)).toBeInTheDocument();
    expect(screen.getByText('فيزياء أ')).toBeInTheDocument();
  });
});
