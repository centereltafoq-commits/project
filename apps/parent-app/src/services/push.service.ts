import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { parentApi } from './parent-api.service';

export async function initializeParentPush(
  authToken: string,
  onNotificationReceived?: () => void,
): Promise<'GRANTED' | 'DENIED' | 'WEB'> {
  if (!Capacitor.isNativePlatform()) {
    return 'WEB';
  }

  try {
    let permStatus = await PushNotifications.checkPermissions();
    if (permStatus.receive === 'prompt') {
      permStatus = await PushNotifications.requestPermissions();
    }
    if (permStatus.receive !== 'granted') {
      return 'DENIED';
    }

    await PushNotifications.removeAllListeners();

    await PushNotifications.addListener('registration', async (token) => {
      if (token.value) {
        try {
          await parentApi.registerPushToken(authToken, token.value, Capacitor.getPlatform());
        } catch {
          // Retry on next app resume
        }
      }
    });

    await PushNotifications.addListener('pushNotificationReceived', () => {
      onNotificationReceived?.();
    });

    await PushNotifications.addListener('pushNotificationActionPerformed', () => {
      onNotificationReceived?.();
    });

    await PushNotifications.register();
    return 'GRANTED';
  } catch {
    return 'DENIED';
  }
}
