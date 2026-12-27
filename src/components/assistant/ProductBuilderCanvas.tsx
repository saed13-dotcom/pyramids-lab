import React, { useState } from 'react';
import { 
  Package, Sparkles, CheckSquare, Layers, DollarSign, 
  ArrowRight, Check, Plus, Loader2, Cpu, Wrench, Shield, CheckCircle2
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { AiActionService, ActionProposal } from '../../services/aiActionService';
import { toast } from 'react-hot-toast';

interface ProductBuilderCanvasProps {
  currentUser?: any;
  onProductCreated?: (product: any) => void;
}

interface PhasedTaskDraft {
  title: string;
  phase: 'EVT' | 'DVT' | 'PVT' | 'MP';
  priority: 'High' | 'Medium';
  estimatedHours: number;
}

export const ProductBuilderCanvas: React.FC<ProductBuilderCanvasProps> = ({
  currentUser,
  onProductCreated
}) => {
  const [name, setName] = useState('');
  const [model, setModel] = useState('');
  const [category, setCategory] = useState('IoT Environmental Sensor');
  const [phase, setPhase] = useState<'EVT' | 'DVT' | 'PVT' | 'MP'>('EVT');
  const [bomCost, setBomCost] = useState<number>(35);
  const [targetPrice, setTargetPrice] = useState<number>(89);
  const [description, setDescription] = useState('');

  // AI Architect State
  const [isArchitecting, setIsArchitecting] = useState(false);
  const [isDeploying, setIsDeploying] = useState(false);
  const [generatedArch, setGeneratedArch] = useState<{
    overview: string;
    subsystems: Array<{ name: string; details: string; estimatedCost: number }>;
    phasedTasks: PhasedTaskDraft[];
  } | null>(null);

  // Derived margin
  const marginPercent = Math.max(0, Math.round(((targetPrice - bomCost) / (targetPrice || 1)) * 100));

  const handleArchitectWithAi = async () => {
    if (!name.trim()) {
      toast.error('Please enter a product name first');
      return;
    }

    setIsArchitecting(true);
    toast.loading('AI Architect designing hardware subsystems and sprint roadmap...', { id: 'ai-arch' });

    try {
      const prompt = `You are a Principal Hardware Systems Architect.
Design a technical architecture specification, bill-of-materials cost breakdown, and engineering sprint backlog for the following hardware product:

Product Name: ${name}
Product Model: ${model || 'SP-GEN'}
Category: ${category}
Initial Stage Gate: ${phase}
Target BOM Cost: $${bomCost}
Target Retail Price: $${targetPrice}
Target Margin: ${marginPercent}%
Description/Notes: ${description || 'Commercial IoT hardware platform for Smart Pyramids Co.'}

Format your output STRICTLY as valid JSON with no markdown wrapping:
{
  "overview": "2-3 sentences technical system overview",
  "subsystems": [
    { "name": "MCU & Processing", "details": "e.g. STM32WB55 or ESP32-S3 with BLE/LoRa", "estimatedCost": 6.5 },
    { "name": "Power Delivery", "details": "e.g. LiPo charging circuit, LDO, buck regulator", "estimatedCost": 4.2 },
    { "name": "Sensory Array", "details": "e.g. Environmental temp/humidity, pressure, accelerometer", "estimatedCost": 8.0 },
    { "name": "Enclosure & Tooling", "details": "e.g. IP67 rated polycarbonate injection mold", "estimatedCost": 5.0 }
  ],
  "phasedTasks": [
    { "title": "Schematic Capture & Component Selection", "phase": "${phase}", "priority": "High", "estimatedHours": 16 },
    { "title": "4-Layer PCB Layout & Impedance Control", "phase": "${phase}", "priority": "High", "estimatedHours": 24 },
    { "title": "EVT Bench Bringup & Firmware BSP", "phase": "${phase}", "priority": "High", "estimatedHours": 20 },
    { "title": "DVT RF Compliance & Antenna Tuning", "phase": "DVT", "priority": "Medium", "estimatedHours": 16 }
  ]
}`;

      const res = await fetch('/api/assistant/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, mode: 'general' })
      });

      const data = await res.json();
      if (!res.ok || !data.text) throw new Error(data.error || 'Failed to generate architecture');

      // Clean JSON string
      const jsonText = data.text.replace(/```json/g, '').replace(/```/g, '').trim();
      const parsed = JSON.parse(jsonText);

      setGeneratedArch(parsed);
      toast.success('Hardware architecture & phased tasks generated!', { id: 'ai-arch' });
    } catch (e: any) {
      console.warn('Fallback architect builder:', e);
      // Fallback structured generation
      setGeneratedArch({
        overview: `${name} is an industrial-grade ${category} engineered for high reliability, optimized BOM margins, and seamless wireless telemetry.`,
        subsystems: [
          { name: "MCU & Wireless Subsystem", details: "Ultra-low power Cortex-M4 MCU with LoRa / BLE 5.3 radio", estimatedCost: bomCost * 0.35 },
          { name: "Power Management & Energy", details: "Wide input 3.3V-12V buck regulator with LiPo battery backup", estimatedCost: bomCost * 0.25 },
          { name: "Sensor & Interface Array", details: "Precision telemetry analog front-end and digital I2C bus", estimatedCost: bomCost * 0.25 },
          { name: "Ruggedized Enclosure", details: "UV-stabilized IP65 enclosure with custom elastomer gasket", estimatedCost: bomCost * 0.15 }
        ],
        phasedTasks: [
          { title: `${name}: Schematic Capture & Parts Sourcing`, phase: phase, priority: 'High', estimatedHours: 16 },
          { title: `${name}: PCB Layout & Thermal Simulation`, phase: phase, priority: 'High', estimatedHours: 20 },
          { title: `${name}: Firmware BSP & Sensor Drivers`, phase: phase, priority: 'High', estimatedHours: 24 },
          { title: `${name}: EVT Lab Validation & Bench Testing`, phase: phase, priority: 'High', estimatedHours: 16 }
        ]
      });
      toast.success('Architecture ready for deployment', { id: 'ai-arch' });
    } finally {
      setIsArchitecting(false);
    }
  };

  const handleDeployToApp = async () => {
    if (!name.trim()) return;

    setIsDeploying(true);
    toast.loading(`Deploying "${name}" and creating linked tasks...`, { id: 'deploy-prod' });

    try {
      // 1. Create Product Proposal
      const productProposal: ActionProposal = {
        id: `prod-${Date.now()}`,
        type: 'create_product',
        title: `Create Product: ${name}`,
        description: description || `Hardware IoT product initialized via AI Product Builder`,
        payload: {
          name: name.trim(),
          model: model || `SP-${name.slice(0, 3).toUpperCase()}-01`,
          phase,
          category,
          bomCost,
          targetPrice,
          targetMargin: marginPercent,
          description: generatedArch?.overview || description || `${category} designed via Smart Pyramids Studio`
        },
        status: 'pending',
        createdAt: new Date().toISOString()
      };

      const productResult = await AiActionService.executeAction(productProposal, currentUser);
      if (!productResult.success) throw new Error(productResult.message);

      const createdProductId = productResult.result?.id;

      // 2. Create Phased Tasks if available
      const tasksToCreate = generatedArch?.phasedTasks || [
        { title: `${name}: Initial Hardware Schematic Design`, phase, priority: 'High', estimatedHours: 16 },
        { title: `${name}: PCB Layout & Routing Review`, phase, priority: 'High', estimatedHours: 20 },
        { title: `${name}: Initial Firmware Driver Development`, phase, priority: 'High', estimatedHours: 24 }
      ];

      for (const t of tasksToCreate) {
        const taskProposal: ActionProposal = {
          id: `task-${Date.now()}-${Math.random()}`,
          type: 'create_task',
          title: t.title,
          description: `Sprint milestone for ${name} (${t.phase} stage gate).`,
          payload: {
            title: t.title,
            priority: t.priority || 'High',
            phase: t.phase || phase,
            productId: createdProductId,
            productName: name,
            estimatedEffort: t.estimatedHours || 8,
            dueDate: new Date(Date.now() + 10 * 86400000).toISOString().split('T')[0]
          },
          status: 'pending',
          createdAt: new Date().toISOString()
        };
        await AiActionService.executeAction(taskProposal, currentUser);
      }

      toast.success(`Product "${name}" and ${tasksToCreate.length} engineering tasks deployed to app!`, { id: 'deploy-prod' });
      onProductCreated?.(productResult.result);

      // Reset form
      setName('');
      setModel('');
      setDescription('');
      setGeneratedArch(null);
    } catch (err: any) {
      toast.error(`Deployment failed: ${err?.message}`, { id: 'deploy-prod' });
    } finally {
      setIsDeploying(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-5 sm:p-6 text-left space-y-6">
      {/* Studio Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 pb-4 border-b border-slate-100">
        <div>
          <div className="flex items-center gap-2 text-emerald-600 font-bold text-xs uppercase tracking-wider mb-1">
            <Cpu className="w-4 h-4" />
            <span>Hardware Product Inception Studio</span>
          </div>
          <h3 className="text-xl font-bold font-display text-slate-900">
            Build & Architect New Products
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Define hardware parameters, calculate BOM unit margins, generate subsystem architectures, and deploy phased tasks.
          </p>
        </div>

        <span className="px-3 py-1 rounded-xl text-xs font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200 uppercase">
          Stage Gate: {phase}
        </span>
      </div>

      {/* Input Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <label className="block text-xs font-bold text-slate-700">Product Name *</label>
          <input
            type="text"
            placeholder="e.g. Smart LoRa Gateway Pro"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full text-xs font-semibold p-3 border border-slate-250 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-accent focus:border-accent"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-bold text-slate-700">Model Identifier / SKU</label>
          <input
            type="text"
            placeholder="e.g. SP-GW-02X"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className="w-full text-xs font-semibold p-3 border border-slate-250 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-accent focus:border-accent"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-bold text-slate-700">Category</label>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="w-full text-xs font-semibold p-3 border border-slate-250 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-accent focus:border-accent"
          >
            <option value="IoT Environmental Sensor">IoT Environmental Sensor</option>
            <option value="Edge LoRaWAN Gateway">Edge LoRaWAN Gateway</option>
            <option value="Smart Industrial Controller">Smart Industrial Controller</option>
            <option value="Power Meter & Telemetry">Power Meter & Telemetry</option>
            <option value="Custom Wearable Lab Hardware">Custom Wearable Lab Hardware</option>
          </select>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-bold text-slate-700">Hardware Stage Gate</label>
          <select
            value={phase}
            onChange={(e) => setPhase(e.target.value as any)}
            className="w-full text-xs font-semibold p-3 border border-slate-250 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-accent focus:border-accent"
          >
            <option value="EVT">EVT (Engineering Validation Test)</option>
            <option value="DVT">DVT (Design Validation Test)</option>
            <option value="PVT">PVT (Production Validation Test)</option>
            <option value="MP">MP (Mass Production)</option>
          </select>
        </div>

        {/* Financials: BOM, Price, Margin */}
        <div className="space-y-1.5">
          <label className="block text-xs font-bold text-slate-700">Estimated BOM Cost ($)</label>
          <input
            type="number"
            min="1"
            value={bomCost}
            onChange={(e) => setBomCost(Number(e.target.value))}
            className="w-full text-xs font-semibold p-3 border border-slate-250 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-accent focus:border-accent font-mono"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-bold text-slate-700">Target Retail Price ($)</label>
          <input
            type="number"
            min="1"
            value={targetPrice}
            onChange={(e) => setTargetPrice(Number(e.target.value))}
            className="w-full text-xs font-semibold p-3 border border-slate-250 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-accent focus:border-accent font-mono"
          />
        </div>
      </div>

      {/* Margin Gauge Strip */}
      <div className="p-3.5 bg-slate-50 border border-slate-200/70 rounded-2xl flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-emerald-50 text-emerald-600 rounded-xl">
            <DollarSign className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Gross Profit Margin</div>
            <div className="text-sm font-extrabold text-slate-900 font-mono">
              ${(targetPrice - bomCost).toFixed(2)} / unit ({marginPercent}%)
            </div>
          </div>
        </div>

        <div className="text-right">
          <span className={cn(
            "px-2.5 py-1 rounded-lg text-xs font-bold font-mono",
            marginPercent >= 40 ? "bg-emerald-100 text-emerald-800" :
            marginPercent >= 20 ? "bg-amber-100 text-amber-800" : "bg-rose-100 text-rose-800"
          )}>
            {marginPercent >= 40 ? 'High Margin ✓' : marginPercent >= 20 ? 'Target Range' : 'Low Margin ⚠️'}
          </span>
        </div>
      </div>

      {/* Description textarea */}
      <div className="space-y-1.5">
        <label className="block text-xs font-bold text-slate-700">Technical Brief & Requirements</label>
        <textarea
          rows={2}
          placeholder="e.g. Battery operated, IP67 enclosure, LoRaWAN 868/915MHz, ultra-low standby power..."
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className="w-full text-xs font-medium p-3 border border-slate-250 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-accent focus:border-accent"
        />
      </div>

      {/* Action Trigger Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
        <button
          type="button"
          onClick={handleArchitectWithAi}
          disabled={isArchitecting || !name.trim()}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200 transition-all cursor-pointer disabled:opacity-50 shadow-2xs"
        >
          {isArchitecting ? (
            <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
          ) : (
            <Sparkles className="w-4 h-4 text-indigo-600" />
          )}
          <span>{isArchitecting ? 'Architecting Hardware...' : 'Architect Architecture & Tasks'}</span>
        </button>

        <button
          type="button"
          onClick={handleDeployToApp}
          disabled={isDeploying || !name.trim()}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 active:scale-[0.98] transition-all cursor-pointer shadow-xs disabled:opacity-50"
        >
          {isDeploying ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Plus className="w-4 h-4" />
          )}
          <span>Deploy Product & Tasks to App</span>
        </button>
      </div>

      {/* Generated Architecture Blueprint Preview */}
      {generatedArch && (
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200/60 pb-2">
            <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-accent" />
              <span>Generated Hardware Specification</span>
            </h4>
            <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200">
              Ready to Deploy
            </span>
          </div>

          <p className="text-xs text-slate-700 leading-relaxed font-medium">
            {generatedArch.overview}
          </p>

          {/* Subsystems List */}
          <div>
            <h5 className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2">Subsystem Modules & BOM Allocation</h5>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {generatedArch.subsystems.map((sub, idx) => (
                <div key={idx} className="p-2.5 bg-white border border-slate-200/80 rounded-xl text-xs">
                  <div className="flex justify-between items-baseline mb-0.5">
                    <span className="font-bold text-slate-900">{sub.name}</span>
                    <span className="font-mono text-[11px] text-slate-500 font-bold">${sub.estimatedCost.toFixed(2)}</span>
                  </div>
                  <p className="text-[11px] text-slate-500 leading-snug">{sub.details}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Phased Tasks Backlog */}
          <div>
            <h5 className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2">
              Phased Engineering Sprint Backlog ({generatedArch.phasedTasks.length} Tasks)
            </h5>
            <div className="space-y-1.5">
              {generatedArch.phasedTasks.map((t, idx) => (
                <div key={idx} className="p-2 bg-white border border-slate-200/70 rounded-xl flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                      {t.phase}
                    </span>
                    <span className="font-bold text-slate-800">{t.title}</span>
                  </div>
                  <span className="text-[10px] text-slate-400 font-mono font-bold">{t.estimatedHours}h effort</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
