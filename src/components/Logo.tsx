import React from 'react';

export default function Logo({ className = "h-12" }: { className?: string }) {
  return (
    <div className={`flex items-center ${className}`}>
      <svg viewBox="0 0 100 100" className="h-full w-auto mr-3" fill="none" xmlns="http://www.w3.org/2000/svg">
        {/* Dark Blue Left Side */}
        <polygon points="50,15 15,50 50,65" fill="#0a3d8a" />
        {/* Primary Blue Right Side */}
        <polygon points="50,15 85,50 50,65" fill="#0F52BA" />
        
        {/* Circuit traces on right side */}
        <circle cx="62" cy="35" r="2.5" fill="white" />
        <path d="M62,37.5 L62,50 L55,55" stroke="white" strokeWidth="1.5" fill="none" />
        
        <circle cx="72" cy="42" r="2.5" fill="white" />
        <path d="M72,44.5 L72,52 L60,58" stroke="white" strokeWidth="1.5" fill="none" />
        
        <circle cx="78" cy="50" r="2" fill="white" />
        <path d="M78,52 L78,55 L65,60" stroke="white" strokeWidth="1.5" fill="none" />

        {/* Base layers */}
        <polyline points="20,60 50,72 80,60" stroke="#0F52BA" strokeWidth="3" fill="none" />
        <polyline points="10,70 50,88 90,70" stroke="#0a3d8a" strokeWidth="5" fill="none" />
      </svg>
      <div className="flex flex-col justify-center">
        <div className="flex items-center space-x-1">
          <span className="text-2xl font-bold leading-none tracking-wide" style={{ color: '#0F52BA' }}>SMART</span>
          <span className="text-2xl font-bold leading-none tracking-wider text-slate-700">PYRAMIDS</span>
          <span className="ml-1 px-1.5 py-0.5 bg-indigo-600 text-white rounded text-xs font-black tracking-widest uppercase shadow-xs">LAB</span>
        </div>
        <span className="text-[0.65rem] font-bold text-slate-500 tracking-widest mt-1 uppercase">R&D • Hardware & Operations Hub</span>
      </div>
    </div>
  );
}
