import React from 'react';
import { Copy, Download, Check } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useCopyToClipboard } from '../hooks/useCopyToClipboard';

interface CodeBlockProps {
  language: string;
  value: string;
}

export default function CodeBlock({ language, value }: CodeBlockProps) {
  const { copied, copy } = useCopyToClipboard({ toastMessage: 'Code copied to clipboard!' });

  const handleCopy = () => {
    copy(value);
  };

  const handleDownload = () => {
    const extMap: Record<string, string> = {
      javascript: 'js',
      typescript: 'ts',
      python: 'py',
      cpp: 'cpp',
      c: 'c',
      json: 'json',
      html: 'html',
      css: 'css',
      markdown: 'md',
      sql: 'sql'
    };
    const ext = extMap[language.toLowerCase()] || 'txt';
    const blob = new Blob([value], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `engineering_code.${ext}`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success('Code file downloaded successfully!');
  };

  return (
    <div className="my-4 rounded-xl border border-slate-700/60 overflow-hidden bg-[#0F172A] shadow-xl text-left" dir="ltr" id={`code-block-${language}`}>
      <div className="flex items-center justify-between px-4 py-2.5 bg-slate-900 border-b border-slate-800 text-xs text-slate-400 font-mono">
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-[#EF4444]" />
          <span className="w-2.5 h-2.5 rounded-full bg-[#F59E0B]" />
          <span className="w-2.5 h-2.5 rounded-full bg-[#10B981]" />
          <span className="ml-1.5 font-bold uppercase tracking-wider text-slate-300">{language}</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleCopy}
            className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 transition active:scale-95 font-semibold text-[10px]"
            title="Copy Code"
            id={`btn-copy-${language}`}
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
          <button
            onClick={handleDownload}
            className="flex items-center gap-1 px-2 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white transition active:scale-95 font-semibold text-[10px]"
            title="Download Code File"
            id={`btn-dl-${language}`}
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download</span>
          </button>
        </div>
      </div>
      <pre className="p-4 overflow-x-auto text-xs font-mono leading-relaxed text-[#10B981] bg-[#020617] max-h-[450px]">
        <code>{value}</code>
      </pre>
    </div>
  );
}
