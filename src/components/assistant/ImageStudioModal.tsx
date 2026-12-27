import React, { useState, useRef } from 'react';
import { 
  X, Sparkles, Image as ImageIcon, Wand2, Download, Copy, Check, 
  Upload, RefreshCw, Loader2, ArrowRight, Layers, ExternalLink,
  Sliders, HardDrive, Eye
} from 'lucide-react';
import { motion } from 'motion/react';
import { toast } from 'react-hot-toast';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { useFileUpload } from '../../hooks/useFileUpload';
import { ModalShell } from '../ui/ModalShell';

interface ImageStudioModalProps {
  isOpen: boolean;
  onClose: () => void;
  onInsertToChat?: (item: { imageUrl: string; prompt: string; isEdit?: boolean }) => void;
}

type AspectRatio = '1:1' | '16:9' | '4:3' | '9:16' | '3:4';
type StudioTab = 'create' | 'edit';

const ASPECT_RATIOS: { id: AspectRatio; label: string; desc: string; iconRatio: string }[] = [
  { id: '1:1', label: '1:1', desc: 'Square', iconRatio: 'w-4 h-4' },
  { id: '16:9', label: '16:9', desc: 'Widescreen', iconRatio: 'w-5 h-3' },
  { id: '4:3', label: '4:3', desc: 'Standard', iconRatio: 'w-4 h-3' },
  { id: '9:16', label: '9:16', desc: 'Story/Mobile', iconRatio: 'w-3 h-5' },
  { id: '3:4', label: '3:4', desc: 'Portrait', iconRatio: 'w-3 h-4' },
];

const PRESET_PROMPTS = [
  {
    category: 'Hardware IoT',
    title: 'Smart Wall Switch',
    prompt: 'A photorealistic 3D render of a luxury smart glass touch wall switch with glowing cyan LED backlight, mounted on a modern concrete wall, studio lighting, 8k resolution.'
  },
  {
    category: 'Industrial',
    title: 'DIN-Rail Gateway',
    prompt: 'Industrial IoT DIN-rail smart gateway with dual Ethernet RJ45 ports, RS485 screw terminals, matte anodized aluminum enclosure, status LEDs illuminated, exploded view.'
  },
  {
    category: 'Mechanical',
    title: 'Exploded Assembly',
    prompt: 'Exploded mechanical assembly view of a smart security lock showing the micro-stepper motor, precision brass gears, custom PCB board, and fingerprint sensor, clean white background.'
  },
  {
    category: 'Packaging',
    title: 'Retail Box Mockup',
    prompt: 'Minimalist retail packaging box mockup for Smart Pyramids smart home relay, matte dark navy box with embossed silver foil typography and product render preview.'
  }
];

export default function ImageStudioModal({ isOpen, onClose, onInsertToChat }: ImageStudioModalProps) {
  const [activeTab, setActiveTab] = useState<StudioTab>('create');
  
  // Create mode state
  const [createPrompt, setCreatePrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('1:1');
  const [imageSize, setImageSize] = useState<'1K' | '2K' | '512px'>('1K');
  
  // Edit mode state
  const [editPrompt, setEditPrompt] = useState('');
  const [sourceImage, setSourceImage] = useState<string | null>(null);
  const [sourceMime, setSourceMime] = useState<string>('image/png');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Generation state
  const [loading, setLoading] = useState(false);
  const [generatedImage, setGeneratedImage] = useState<string | null>(null);
  const [generatedPrompt, setGeneratedPrompt] = useState<string>('');
  const [usedModel, setUsedModel] = useState<string>('');
  const { copied, copy } = useCopyToClipboard({ toastMessage: 'Image Data URL copied to clipboard' });
  const { isUploading: uploadingToDrive, uploadFile } = useFileUpload();

  if (!isOpen) return null;

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      toast.error('Please upload an image file (PNG, JPEG, WebP)');
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      toast.error('Image size must be less than 10MB');
      return;
    }

    setSourceMime(file.type);
    const reader = new FileReader();
    reader.onload = (event) => {
      const result = event.target?.result as string;
      setSourceImage(result);
      toast.success('Source image loaded for editing');
    };
    reader.readAsDataURL(file);
  };

  const handleGenerate = async () => {
    if (!createPrompt.trim()) {
      toast.error('Please enter a description for the image');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/assistant/generate-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: createPrompt.trim(),
          aspectRatio,
          imageSize
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to generate image');
      }

      setGeneratedImage(data.imageUrl);
      setGeneratedPrompt(createPrompt.trim());
      setUsedModel(data.model || 'gemini-3.1-flash-image-preview');
      toast.success('Image generated successfully with Gemini!');
    } catch (err: any) {
      console.error('Image generation error:', err);
      toast.error(err?.message || 'Error generating image');
    } finally {
      setLoading(false);
    }
  };

  const handleEdit = async () => {
    if (!sourceImage) {
      toast.error('Please upload or select an image to edit first');
      return;
    }
    if (!editPrompt.trim()) {
      toast.error('Please describe the edits you want to apply');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/assistant/edit-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: editPrompt.trim(),
          imageBase64: sourceImage,
          mimeType: sourceMime,
          aspectRatio
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to edit image');
      }

      setGeneratedImage(data.imageUrl);
      setGeneratedPrompt(editPrompt.trim());
      setUsedModel(data.model || 'gemini-3.1-flash-image-preview');
      toast.success('Image edited successfully with Gemini!');
    } catch (err: any) {
      console.error('Image editing error:', err);
      toast.error(err?.message || 'Error editing image');
    } finally {
      setLoading(false);
    }
  };

  const handleDownload = () => {
    if (!generatedImage) return;
    const a = document.createElement('a');
    a.href = generatedImage;
    a.download = `smart-pyramids-${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    toast.success('Image downloaded');
  };

  const handleCopy = () => {
    if (!generatedImage) return;
    copy(generatedImage);
  };

  const handleSendToChat = () => {
    if (!generatedImage) return;
    if (onInsertToChat) {
      onInsertToChat({
        imageUrl: generatedImage,
        prompt: generatedPrompt,
        isEdit: activeTab === 'edit'
      });
      onClose();
      toast.success('Image inserted into AI Assistant conversation');
    }
  };

  const handleUseGeneratedAsSource = () => {
    if (!generatedImage) return;
    setSourceImage(generatedImage);
    setActiveTab('edit');
    setEditPrompt('');
    toast.success('Set as source image for editing');
  };

  const handleSaveToDrive = async () => {
    if (!generatedImage) return;
    try {
      const res = await fetch(generatedImage);
      const blob = await res.blob();
      const file = new File([blob], `render_${Date.now()}.png`, { type: 'image/png' });
      await uploadFile(file, { folderName: 'R&D Concept Renders' });
      toast.success('Image saved to Google Drive!');
    } catch (err: any) {
      toast.error(err?.message || 'Could not save to Google Drive');
    }
  };

  return (
    <ModalShell isOpen={isOpen} onClose={onClose} backdropClassName="bg-slate-900/60 backdrop-blur-xs">
      <motion.div 
        initial={{ opacity: 0, scale: 0.95, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 10 }}
        className="w-full max-w-4xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/70">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 shadow-2xs">
              <Wand2 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-slate-900">AI Image Studio</h3>
                <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-indigo-700 bg-indigo-50 border border-indigo-200/80 rounded-full">
                  gemini-3.1-flash-image
                </span>
              </div>
              <p className="text-xs text-slate-500">Create & edit photorealistic hardware renders, concepts, and schematics</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex bg-slate-200/70 p-1 rounded-xl text-xs font-semibold">
              <button
                type="button"
                onClick={() => setActiveTab('create')}
                className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                  activeTab === 'create' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Create
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('edit')}
                className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                  activeTab === 'edit' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Edit Image
              </button>
            </div>

            <button
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Body - 2 Column Split Layout */}
        <div className="flex-1 overflow-y-auto p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: Controls & Prompt Input */}
          <div className="lg:col-span-6 flex flex-col space-y-4">
            {activeTab === 'create' ? (
              <>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center justify-between">
                    <span>Describe the Image to Create</span>
                    <span className="text-[10px] font-normal text-slate-400">English or Arabic</span>
                  </label>
                  <textarea
                    rows={4}
                    value={createPrompt}
                    onChange={(e) => setCreatePrompt(e.target.value)}
                    placeholder="e.g. A 3D photorealistic render of an industrial IoT smart relay module, metallic gray chassis with gold-plated terminal contacts, illuminated blue status LED, clean white background..."
                    className="w-full text-xs p-3 rounded-xl border border-slate-200 bg-slate-50/50 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all resize-none text-slate-800 placeholder:text-slate-400"
                  />
                </div>

                {/* Aspect Ratio Selector */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Aspect Ratio
                  </label>
                  <div className="grid grid-cols-5 gap-1.5">
                    {ASPECT_RATIOS.map((ratio) => (
                      <button
                        key={ratio.id}
                        type="button"
                        onClick={() => setAspectRatio(ratio.id)}
                        className={`p-2 rounded-xl border text-center transition-all cursor-pointer flex flex-col items-center justify-center ${
                          aspectRatio === ratio.id
                            ? 'border-indigo-600 bg-indigo-50/50 text-indigo-700 shadow-2xs font-bold'
                            : 'border-slate-200 hover:border-slate-300 text-slate-600 bg-white'
                        }`}
                      >
                        <span className="text-xs font-semibold">{ratio.label}</span>
                        <span className="text-[10px] text-slate-400">{ratio.desc}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Resolution Selector */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center justify-between">
                    <span>Resolution / Quality</span>
                    <span className="text-[10px] text-slate-400">Gemini Image Configuration</span>
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {(['1K', '2K', '512px'] as const).map((size) => (
                      <button
                        key={size}
                        type="button"
                        onClick={() => setImageSize(size)}
                        className={`py-1.5 px-3 rounded-xl border text-xs font-medium transition-all cursor-pointer text-center ${
                          imageSize === size
                            ? 'border-indigo-600 bg-indigo-50 text-indigo-700 font-bold'
                            : 'border-slate-200 text-slate-600 hover:border-slate-300'
                        }`}
                      >
                        {size === '1K' ? '1K Standard' : size === '2K' ? '2K Ultra HD' : '512px Draft'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Inspiration Presets */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Quick Hardware Inspiration</span>
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {PRESET_PROMPTS.map((p, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setCreatePrompt(p.prompt)}
                        className="text-left p-2.5 rounded-xl border border-slate-200/90 hover:border-indigo-300 hover:bg-indigo-50/30 transition-all text-xs cursor-pointer group"
                      >
                        <div className="flex items-center justify-between text-[10px] font-bold text-indigo-600 uppercase mb-0.5">
                          <span>{p.category}</span>
                          <ArrowRight className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                        </div>
                        <p className="font-semibold text-slate-800 line-clamp-1">{p.title}</p>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Generate Button */}
                <button
                  type="button"
                  onClick={handleGenerate}
                  disabled={loading || !createPrompt.trim()}
                  className="w-full py-3 px-4 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold rounded-xl shadow-sm shadow-indigo-600/20 transition-all flex items-center justify-center gap-2 cursor-pointer text-xs sm:text-sm mt-auto"
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Synthesizing Image with Gemini...</span>
                    </>
                  ) : (
                    <>
                      <Wand2 className="w-4 h-4" />
                      <span>Generate Image</span>
                    </>
                  )}
                </button>
              </>
            ) : (
              <>
                {/* Edit Mode Content */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    1. Upload or Select Source Image
                  </label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleFileUpload}
                    className="hidden"
                  />

                  {sourceImage ? (
                    <div className="relative rounded-xl border border-slate-200 overflow-hidden bg-slate-100 p-2 flex items-center gap-3">
                      <img
                        src={sourceImage}
                        alt="Source"
                        className="w-16 h-16 object-cover rounded-lg border border-slate-300 shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold text-slate-800 truncate">Source Image Ready</p>
                        <p className="text-[10px] text-slate-400">Ready for conversational modification</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="px-2.5 py-1 text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
                      >
                        Change
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full border-2 border-dashed border-slate-200 hover:border-indigo-400 hover:bg-indigo-50/20 rounded-xl p-6 text-center cursor-pointer transition-all flex flex-col items-center justify-center gap-2"
                    >
                      <Upload className="w-6 h-6 text-slate-400" />
                      <p className="text-xs font-semibold text-slate-700">Click to upload an image from your computer</p>
                      <p className="text-[10px] text-slate-400">Supports PNG, JPEG, WebP up to 10MB</p>
                    </button>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center justify-between">
                    <span>2. Describe the Edits to Apply</span>
                    <span className="text-[10px] text-slate-400">Text-driven transformation</span>
                  </label>
                  <textarea
                    rows={4}
                    value={editPrompt}
                    onChange={(e) => setEditPrompt(e.target.value)}
                    placeholder="e.g. Add a glowing green WiFi indicator LED next to the power button, change the enclosure material to brushed titanium, and remove the wire background..."
                    className="w-full text-xs p-3 rounded-xl border border-slate-200 bg-slate-50/50 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all resize-none text-slate-800 placeholder:text-slate-400"
                  />
                </div>

                {/* Edit Button */}
                <button
                  type="button"
                  onClick={handleEdit}
                  disabled={loading || !sourceImage || !editPrompt.trim()}
                  className="w-full py-3 px-4 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold rounded-xl shadow-sm shadow-indigo-600/20 transition-all flex items-center justify-center gap-2 cursor-pointer text-xs sm:text-sm mt-auto"
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Applying Edits with Gemini...</span>
                    </>
                  ) : (
                    <>
                      <Wand2 className="w-4 h-4" />
                      <span>Apply AI Edits</span>
                    </>
                  )}
                </button>
              </>
            )}
          </div>

          {/* Right Column: Image Preview & Export Actions */}
          <div className="lg:col-span-6 flex flex-col bg-slate-50 rounded-xl p-4 border border-slate-200/80 min-h-[360px]">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5 text-indigo-600" />
                <span>Generated Output Canvas</span>
              </span>
              {usedModel && (
                <span className="text-[10px] font-mono text-slate-400">
                  {usedModel}
                </span>
              )}
            </div>

            {/* Canvas Viewport */}
            <div className="flex-1 flex items-center justify-center bg-white rounded-xl border border-slate-200 overflow-hidden relative min-h-[260px] p-2">
              {loading ? (
                <div className="flex flex-col items-center justify-center gap-3 p-6 text-center">
                  <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600">
                    <Loader2 className="w-6 h-6 animate-spin" />
                  </div>
                  <p className="text-xs font-bold text-slate-700">Synthesizing image with Gemini 3.1 Flash Image...</p>
                  <p className="text-[10px] text-slate-400 max-w-xs">Generating neural high-resolution visuals and applying lighting composition.</p>
                </div>
              ) : generatedImage ? (
                <div className="relative group max-h-full flex items-center justify-center">
                  <img
                    src={generatedImage}
                    alt={generatedPrompt || 'AI Generated'}
                    className="max-h-[320px] w-auto object-contain rounded-lg shadow-sm"
                  />
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center text-center p-6 text-slate-400">
                  <ImageIcon className="w-10 h-10 mb-2 opacity-40 text-slate-400" />
                  <p className="text-xs font-semibold text-slate-600">No image generated yet</p>
                  <p className="text-[10px] text-slate-400 mt-1 max-w-xs">
                    Write a prompt or select a hardware preset on the left, then click Generate to create an image.
                  </p>
                </div>
              )}
            </div>

            {/* Actions Toolbar when image is available */}
            {generatedImage && !loading && (
              <div className="mt-4 pt-3 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleDownload}
                    className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg shadow-2xs transition-colors cursor-pointer flex items-center gap-1.5"
                    title="Download PNG to your computer"
                  >
                    <Download className="w-3.5 h-3.5 text-slate-500" />
                    <span>Download</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCopy}
                    className="p-1.5 text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg shadow-2xs transition-colors cursor-pointer"
                    title="Copy Data URL"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>

                  <button
                    type="button"
                    onClick={handleUseGeneratedAsSource}
                    className="px-2.5 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200/60 rounded-lg transition-colors cursor-pointer flex items-center gap-1"
                    title="Load this image into the Edit tab to make further changes"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span className="hidden sm:inline">Iterate / Edit</span>
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleSaveToDrive}
                    disabled={uploadingToDrive}
                    className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg shadow-2xs transition-colors cursor-pointer flex items-center gap-1.5"
                    title="Save to company Google Drive"
                  >
                    {uploadingToDrive ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <HardDrive className="w-3.5 h-3.5 text-slate-500" />}
                    <span className="hidden sm:inline">Save Drive</span>
                  </button>

                  {onInsertToChat && (
                    <button
                      type="button"
                      onClick={handleSendToChat}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg shadow-xs transition-colors cursor-pointer flex items-center gap-1.5"
                      title="Insert this image into your current conversation with the AI Assistant"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>Send to Chat</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </motion.div>
    </ModalShell>
  );
}
