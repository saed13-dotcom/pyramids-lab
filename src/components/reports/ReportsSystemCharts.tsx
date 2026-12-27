import React from 'react';
import {
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import { PieChart as PieChartIcon, BarChart2 } from 'lucide-react';

interface ReportsSystemChartsProps {
  taskStatusData: Array<{ name: string; value: number }>;
  tasksByProductData: Array<{ product: string; completed: number; inProgress: number; pending: number }>;
}

export default function ReportsSystemCharts({
  taskStatusData,
  tasksByProductData,
}: ReportsSystemChartsProps) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
      {/* Task Status Distribution */}
      <div className="panel-card">
        <h3 className="text-lg font-bold text-slate-800 mb-6 flex items-center">
          <PieChartIcon className="w-5 h-5 mr-2 text-primary" /> Task Status Distribution
        </h3>
        <div className="h-72">
          {taskStatusData.length > 0 && taskStatusData.some((d) => d.value > 0) ? (
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={taskStatusData}
                  cx="50%"
                  cy="50%"
                  innerRadius={60}
                  outerRadius={90}
                  paddingAngle={5}
                  dataKey="value"
                >
                  {taskStatusData.map((entry, index) => {
                    const colors = ['#f59e0b', '#3b82f6', '#10b981']; // Pending (amber), In Progress (blue), Completed (green)
                    return <Cell key={`cell-${index}`} fill={colors[index % colors.length]} />;
                  })}
                </Pie>
                <Tooltip
                  contentStyle={{
                    borderRadius: '8px',
                    border: 'none',
                    boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)',
                  }}
                />
                <Legend verticalAlign="bottom" height={36} iconType="circle" />
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-full flex items-center justify-center text-slate-500 text-sm">
              No task data available
            </div>
          )}
        </div>
      </div>

      {/* Tasks By Product */}
      <div className="panel-card">
        <h3 className="text-lg font-bold text-slate-800 mb-6 flex items-center">
          <BarChart2 className="w-5 h-5 mr-2 text-primary" /> Tasks By Product
        </h3>
        <div className="h-72">
          {tasksByProductData.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={tasksByProductData} margin={{ top: 20, right: 30, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                <XAxis dataKey="product" axisLine={false} tickLine={false} tick={{ fontSize: 12 }} />
                <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12 }} />
                <Tooltip
                  cursor={{ fill: '#F1F5F9' }}
                  contentStyle={{
                    borderRadius: '8px',
                    border: 'none',
                    boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)',
                  }}
                />
                <Legend iconType="circle" />
                <Bar dataKey="completed" name="Completed" stackId="a" fill="#10b981" radius={[0, 0, 4, 4]} />
                <Bar dataKey="inProgress" name="In Progress" stackId="a" fill="#3b82f6" />
                <Bar dataKey="pending" name="Pending" stackId="a" fill="#f59e0b" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-full flex items-center justify-center text-slate-500 text-sm">
              No product data available
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
