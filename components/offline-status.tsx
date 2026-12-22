'use client';

import { Notice } from '@/components/notice';
import { useOnlineStatus } from '@/lib/use-online-status';

export function OfflineStatus() {
  const online = useOnlineStatus();
  return !online ? <Notice tone="warning">Offline. Reconnect to refresh or save.</Notice> : null;
}
