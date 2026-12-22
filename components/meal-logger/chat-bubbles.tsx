'use client';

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

export function TypingBubble({ title = 'Give me a second', subtitle = 'I’m checking the closest match.' }: { title?: string; subtitle?: string }) {
  return (
    <ChatBubble role="assistant">
      <div className="flex items-center gap-3" role="status">
        <div className="chat-typing-dots" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
        <div>
          <p className="font-medium">{title}</p>
          <p className="text-[0.8125rem] mm-secondary">{subtitle}</p>
        </div>
      </div>
    </ChatBubble>
  );
}
