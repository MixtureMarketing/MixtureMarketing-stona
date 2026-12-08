import React from 'react';
import { Zap } from 'lucide-react';

/** Zapas ładowania wyniku kreatora audytu (wyniesiony z AuditWizard.tsx: limit max-lines, MIX-1335). */
const AuditLadowanie: React.FC = () => (
  <div className="flex flex-col items-center justify-center p-20 bg-white rounded-[3rem] shadow-xl h-[600px]">
    <Zap className="animate-spin text-blue-500 mb-4" size={48} />
    <p className="text-gray-500 font-bold">Generowanie raportu...</p>
  </div>
);

export default AuditLadowanie;
