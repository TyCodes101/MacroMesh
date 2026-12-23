'use client';

import { useEffect, useState } from 'react';
import clsx from 'clsx';

export function ChatBubble({
  role,
  children,
  wide = false,
  tone = 'default',
}: {
  role: 'assistant' | 'user';
  children: React.ReactNode;
  /** Fills the column, for bubbles that hold a form. */
  wide?: boolean;
  tone?: 'default' | 'warning' | 'success';
}) {
  return (
    <div className={clsx('chat-message flex w-full', role === 'user' ? 'justify-end' : 'justify-start')}>
      <div
        className={clsx(
          'chat-bubble',
          wide && 'chat-bubble-wide',
          role === 'assistant' && tone === 'default' && 'chat-bubble-assistant',
          role === 'assistant' && tone === 'warning' && 'chat-bubble-assistant-warning',
          role === 'assistant' && tone === 'success' && 'chat-bubble-success',
          role === 'user' && 'chat-bubble-user',
        )}
      >
        {children}
      </div>
    </div>
  );
}

export function TypingBubble({ title = 'Looking up your food…' }: { title?: string }) {
  // Shown only while a reply is on its way, so a slow one says it is still coming.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 8_000);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <ChatBubble role="assistant">
      <p role="status" className="mm-secondary">{slow ? 'Still working on it…' : title}</p>
    </ChatBubble>
  );
}
