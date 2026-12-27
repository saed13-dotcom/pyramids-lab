import React, { useRef } from 'react';
import { Download, LayoutGrid } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { downloadCSVFile } from '../utils/csvExport';

interface EnhancedTableProps {
  children: React.ReactNode;
}

export default function EnhancedTable({ children }: EnhancedTableProps) {
  const tableRef = useRef<HTMLTableElement>(null);

  const exportToCSV = () => {
    if (!tableRef.current) return;
    const rows = Array.from(tableRef.current.querySelectorAll('tr')).map((row) =>
      Array.from(row.querySelectorAll('th, td')).map((cell) => (cell.textContent || '').trim())
    );

    if (rows.length === 0) {
      toast.error('No data available to export');
      return;
    }

    const [headers, ...dataRows] = rows;
    downloadCSVFile('technical_specs_table.csv', headers, dataRows);
    toast.success('Table exported successfully as CSV!');
  };

  return (
    <div className="my-5 border border-slate-200/80 rounded-2xl overflow-hidden shadow-lg bg-white" id="enhanced-table-wrapper">
      <div className="flex items-center justify-between px-4 py-2.5 bg-slate-50 border-b border-slate-200/60">
        <div className="flex items-center gap-2">
          <LayoutGrid className="w-4 h-4 text-primary" />
          <span className="text-xs font-bold text-slate-800 font-mono">Datasheet Matrix & Technical Specifications</span>
        </div>
        <button
          onClick={exportToCSV}
          className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold active:scale-95 transition shadow-sm"
          id="btn-export-csv"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export as CSV</span>
        </button>
      </div>
      <div className="overflow-x-auto">
        <table ref={tableRef} className="min-w-full divide-y divide-slate-200">
          {children}
        </table>
      </div>
    </div>
  );
}
