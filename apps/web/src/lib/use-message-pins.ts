'use client';

import { useEffect, useState } from 'react';
import { chatRequest, socket } from './socket';
import type { ChatMessage } from './use-channel-messages';

export type PinScope = 'personal' | 'shared';

export type MessagePin = {
  id: string;
  messageId: string;
  scope: PinScope;
  pinnedBy: string;
  createdAt: string;
  message: ChatMessage;
};

type PinsResponse = {
  channelId: string;
  pins: MessagePin[];
};

type PinState = {
  channelId: string;
  userId?: string;
  pins: MessagePin[];
  ready: boolean;
  error: string;
};

export function useMessagePins(channelId: string, userId?: string) {
  const [state, setState] = useState<PinState>({
    channelId,
    userId,
    pins: [],
    ready: false,
    error: '',
  });
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    let requestId = 0;
    let inFlight: number | null = null;
    let refreshQueued = false;

    function resetPins(error = '') {
      setState({ channelId, userId, pins: [], ready: false, error });
    }

    resetPins();

    async function loadPins() {
      if (!active || !userId || !socket.connected) return;
      if (inFlight !== null) {
        refreshQueued = true;
        return;
      }
      const currentRequest = ++requestId;
      inFlight = currentRequest;

      try {
        const result = await chatRequest<PinsResponse>('message:pins', { channelId });
        if (active && currentRequest === requestId && result.channelId === channelId) {
          setState({ channelId, userId, pins: result.pins, ready: true, error: '' });
        }
      } catch (error) {
        if (active && currentRequest === requestId) {
          console.error('Failed to load pinned messages', error);
          // Clear previously loaded previews on authorization or connectivity failure.
          resetPins('Pinned messages could not be loaded. Retry to check access and pin state.');
        }
      } finally {
        if (inFlight === currentRequest) {
          inFlight = null;
          if (refreshQueued) {
            refreshQueued = false;
            void loadPins();
          }
        }
      }
    }

    function onPinsUpdated(data: { channelId?: string; channel_id?: string }) {
      if (data.channelId === channelId || data.channel_id === channelId) void loadPins();
    }

    function onExpired(data: { channelId?: string }) {
      if (!data.channelId || data.channelId === channelId) void loadPins();
    }

    function onDisconnect() {
      requestId++;
      inFlight = null;
      refreshQueued = false;
      resetPins();
    }

    function onChannelRemoved(data: { channelId?: string }) {
      if (data.channelId !== channelId) return;
      requestId++;
      inFlight = null;
      refreshQueued = false;
      resetPins('You no longer have access to pinned messages in this conversation.');
    }

    socket.on('connect', loadPins);
    socket.on('disconnect', onDisconnect);
    socket.on('message:pins_updated', onPinsUpdated);
    socket.on('message:deleted', onPinsUpdated);
    socket.on('message:hidden', onPinsUpdated);
    socket.on('message:updated', onPinsUpdated);
    socket.on('message:expired', onExpired);
    socket.on('channel:removed', onChannelRemoved);

    const refreshTimer = setInterval(() => void loadPins(), 60_000);
    void loadPins();

    return () => {
      active = false;
      clearInterval(refreshTimer);
      socket.off('connect', loadPins);
      socket.off('disconnect', onDisconnect);
      socket.off('message:pins_updated', onPinsUpdated);
      socket.off('message:deleted', onPinsUpdated);
      socket.off('message:hidden', onPinsUpdated);
      socket.off('message:updated', onPinsUpdated);
      socket.off('message:expired', onExpired);
      socket.off('channel:removed', onChannelRemoved);
    };
  }, [channelId, userId, retry]);

  const current = state.channelId === channelId && state.userId === userId;
  return {
    pins: current ? state.pins : [],
    ready: current && state.ready,
    error: current ? state.error : '',
    reload: () => setRetry(value => value + 1),
  };
}
