import React, { useState } from 'react';
import { Check, Copy, Terminal } from 'lucide-react';
import { cn } from '../../lib/utils';
import { matchProductByTagOrId } from '../../lib/chatHelpers';

interface ChatMessageContentProps {
  text: string;
  myFirstName: string;
  isDark: boolean;
  onProductClick?: (productId: string) => void;
}

function CodeBlockCard({ code, lang }: { code: string; lang: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="my-2 rounded-xl overflow-hidden border border-slate-700/80 bg-[#0A101F] text-slate-100 shadow-xs text-left"
      dir="ltr"
    >
      <div className="px-3 py-1.5 bg-[#111A2E] border-b border-slate-800 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400">
          <Terminal className="w-3 h-3 text-[#38BDF8]" />
          {lang || 'log / code'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 text-[10px] font-bold text-slate-200 transition-colors cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-emerald-400" />
              <span className="text-emerald-300">Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3 text-[11.5px] font-mono leading-relaxed overflow-x-auto max-h-64 text-sky-100/95">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export default function ChatMessageContent({
  text,
  myFirstName,
  isDark,
  onProductClick,
}: ChatMessageContentProps) {
  // Split fenced code blocks ```lang\n...\n```
  const blocks = text.split(/(```[\w+-]*\n?[\s\S]*?```)/g);

  const renderInline = (segment: string, keyPrefix: string) => {
    const tokens = segment.split(
      /(`[^`\n]+`|https?:\/\/[^\s<>]+|\[P0\]|@[A-Za-z0-9_]+(?:\s+[A-Za-z0-9_]+)?|#[A-Za-z0-9_-]+)/g
    );

    return tokens.map((part, idx) => {
      if (!part) return null;
      const key = `${keyPrefix}-${idx}`;

      if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
        return (
          <code
            key={key}
            dir="ltr"
            className={cn(
              'px-1.5 py-0.5 mx-0.5 rounded-md font-mono text-[11.5px] font-semibold',
              isDark
                ? 'bg-slate-800/90 text-sky-300 border border-slate-700'
                : 'bg-slate-100 text-slate-800 border border-slate-200/80'
            )}
          >
            {part.slice(1, -1)}
          </code>
        );
      }

      if (/^https?:\/\//i.test(part)) {
        return (
          <a
            key={key}
            href={part}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className={cn(
              'underline decoration-1 underline-offset-2 font-semibold break-all',
              isDark ? 'text-[#5CC2F2] hover:text-sky-300' : 'text-[#116b96] hover:text-[#2098D0]'
            )}
          >
            {part}
          </a>
        );
      }

      if (/^\[P0\]$/i.test(part)) {
        return (
          <span
            key={key}
            className="inline-flex items-center px-1.5 py-0.5 mr-1 rounded text-[10px] font-black uppercase bg-rose-600 text-white align-middle"
          >
            P0
          </span>
        );
      }

      if (part.startsWith('@')) {
        const isMe =
          (myFirstName.length >= 2 && part.toLowerCase().includes(myFirstName)) ||
          /^@(everyone|all|team)$/i.test(part);
        return (
          <span
            key={key}
            className={cn(
              'inline-block px-1.5 py-0.2 rounded-md font-bold text-[12.5px]',
              isMe
                ? isDark
                  ? 'bg-amber-500/25 text-amber-200 border border-amber-400/40'
                  : 'bg-amber-100 text-amber-900 border border-amber-300/80'
                : isDark
                  ? 'bg-sky-500/20 text-sky-200 border border-sky-400/35'
                  : 'bg-sky-100/80 text-[#0f5c82] border border-sky-200'
            )}
          >
            {part}
          </span>
        );
      }

      if (part.startsWith('#')) {
        const matchedProd = matchProductByTagOrId(part);
        if (matchedProd) {
          return (
            <button
              key={key}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onProductClick?.(matchedProd.id);
              }}
              className={cn(
                'inline-flex items-center px-1.5 py-0.2 rounded-md text-[11.5px] font-bold border cursor-pointer hover:opacity-85 transition-opacity',
                matchedProd.badgeClass
              )}
            >
              {part}
            </button>
          );
        }
      }

      return <React.Fragment key={key}>{part}</React.Fragment>;
    });
  };

  return (
    <div className="space-y-1">
      {blocks.map((block, bIdx) => {
        if (!block) return null;
        if (block.startsWith('```') && block.endsWith('```') && block.length >= 6) {
          const inner = block.slice(3, -3);
          const firstNewline = inner.indexOf('\n');
          const lang = firstNewline > -1 ? inner.slice(0, firstNewline).trim() : '';
          const code = firstNewline > -1 ? inner.slice(firstNewline + 1).trimEnd() : inner.trim();
          return <CodeBlockCard key={`cb-${bIdx}`} code={code} lang={lang} />;
        }
        return (
          <p
            key={`p-${bIdx}`}
            dir="auto"
            className={cn(
              'text-[13.5px] leading-relaxed whitespace-pre-wrap break-words',
              isDark ? 'text-slate-100' : 'text-slate-800'
            )}
          >
            {renderInline(block, `seg-${bIdx}`)}
          </p>
        );
      })}
    </div>
  );
}
