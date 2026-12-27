import React, { useState, useEffect } from 'react';
import { 
  FileText, 
  Upload, 
  Database, 
  Sparkles, 
  CheckCircle2, 
  Trash2, 
  Eye, 
  RefreshCw, 
  Layers, 
  Cpu, 
  ShieldCheck, 
  DollarSign, 
  Radio, 
  BookOpen, 
  Search, 
  Plus, 
  Tag, 
  ArrowRight, 
  ExternalLink,
  Copy,
  Check,
  FileCode,
  FileCheck,
  X,
  AlertCircle,
  Clock,
  Send
} from 'lucide-react';
import { 
  KnowledgeDocument, 
  DocumentCategory, 
  fetchKnowledgeDocsFromFirestore, 
  saveKnowledgeDocToFirestore, 
  deleteKnowledgeDocFromFirestore,
  seedInitialKnowledgeDocsToFirestore,
  uploadAndIndexTechnicalFile,
  SEED_KNOWLEDGE_DOCS
} from '../../lib/vectorKnowledgeBase';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { ModalShell } from '../ui/ModalShell';

export default function KnowledgeBaseManager() {
  const navigate = useNavigate();
  const [docs, setDocs] = useState<KnowledgeDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<DocumentCategory | 'all'>('all');
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgressStep, setUploadProgressStep] = useState<string>('');
  const [isSeeding, setIsSeeding] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  // Metadata drawer / modal for upload customization
  const [showMetadataModal, setShowMetadataModal] = useState(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [metaTitle, setMetaTitle] = useState('');
  const [metaTitleAr, setMetaTitleAr] = useState('');
  const [metaCategory, setMetaCategory] = useState<DocumentCategory>('technical_spec');
  const [metaProductModel, setMetaProductModel] = useState('');
  const [metaVersion, setMetaVersion] = useState('V1.0');
  const [metaTagsInput, setMetaTagsInput] = useState('');
  const [metaTags, setMetaTags] = useState<string[]>(['smart-pyramids']);

  // Document Viewer Modal
  const [viewingDoc, setViewingDoc] = useState<KnowledgeDocument | null>(null);
  const { copiedKey: copiedId, copy } = useCopyToClipboard({ toastMessage: 'Copied to clipboard' });

  // Fetch documents on mount
  useEffect(() => {
    loadDocuments();
  }, []);

  const loadDocuments = async () => {
    setLoading(true);
    try {
      const data = await fetchKnowledgeDocsFromFirestore();
      if (data && data.length > 0) {
        setDocs(data);
      } else {
        // Default to initial seed docs if Firestore hasn't been seeded yet
        setDocs(SEED_KNOWLEDGE_DOCS);
      }
    } catch (err) {
      console.error('Failed loading knowledge base docs:', err);
      setDocs(SEED_KNOWLEDGE_DOCS);
    } finally {
      setLoading(false);
    }
  };

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true);
    } else if (e.type === 'dragleave') {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      prepareFileForUpload(e.dataTransfer.files[0]);
    }
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      prepareFileForUpload(e.target.files[0]);
    }
  };

  const prepareFileForUpload = (file: File) => {
    const isAllowed = 
      file.name.toLowerCase().endsWith('.pdf') || 
      file.name.toLowerCase().endsWith('.txt') || 
      file.name.toLowerCase().endsWith('.md') ||
      file.name.toLowerCase().endsWith('.json') ||
      file.name.toLowerCase().endsWith('.csv');

    if (!isAllowed) {
      toast.error('Please upload a PDF (.pdf), Markdown (.md), or Text (.txt) technical document.');
      return;
    }

    setPendingFile(file);
    setMetaTitle(file.name.replace(/\.[^/.]+$/, '').replace(/[-_]/g, ' '));
    setMetaTitleAr('');
    
    // Auto-detect category
    const lowerName = file.name.toLowerCase();
    if (lowerName.includes('modbus') || lowerName.includes('protocol') || lowerName.includes('rs485') || lowerName.includes('register')) {
      setMetaCategory('firmware_protocol');
    } else if (lowerName.includes('manual') || lowerName.includes('guide') || lowerName.includes('user')) {
      setMetaCategory('product_manual');
    } else if (lowerName.includes('price') || lowerName.includes('cost') || lowerName.includes('b2b') || lowerName.includes('commercial')) {
      setMetaCategory('gtm_pricing');
    } else if (lowerName.includes('qa') || lowerName.includes('test') || lowerName.includes('cert') || lowerName.includes('evt') || lowerName.includes('dvt')) {
      setMetaCategory('qa_certification');
    } else {
      setMetaCategory('technical_spec');
    }

    // Auto-detect model
    const modelMatch = file.name.match(/SP-[A-Z0-9]+(-[A-Z0-9]+)*/i);
    if (modelMatch) {
      setMetaProductModel(modelMatch[0].toUpperCase());
    } else {
      setMetaProductModel('');
    }

    setMetaVersion('V1.0');
    setMetaTags(['smart-pyramids', isAllowed ? file.name.split('.').pop()! : 'spec']);
    setShowMetadataModal(true);
  };

  const handleConfirmUpload = async () => {
    if (!pendingFile) return;

    setShowMetadataModal(false);
    setIsUploading(true);
    setUploadProgressStep(`Extracting text from ${pendingFile.name}...`);

    const toastId = toast.loading(`Uploading & vectorizing ${pendingFile.name}...`);

    try {
      setUploadProgressStep('Generating vector embeddings & chunking content...');
      const savedDoc = await uploadAndIndexTechnicalFile(pendingFile, {
        category: metaCategory,
        productModel: metaProductModel,
        version: metaVersion,
        tags: metaTags,
        titleOverride: metaTitle,
        titleAr: metaTitleAr
      });

      setUploadProgressStep('Syncing with Firestore Knowledge Base...');
      await loadDocuments();
      toast.success(`Indexed "${savedDoc.title}" into AI Agent Knowledge Base!`, { id: toastId });
    } catch (err: any) {
      console.error('Upload & indexing error:', err);
      toast.error(`Indexing failed: ${err.message || 'Unknown error'}`, { id: toastId });
    } finally {
      setIsUploading(false);
      setPendingFile(null);
      setUploadProgressStep('');
    }
  };

  const handleSeedAll = async () => {
    setIsSeeding(true);
    const toastId = toast.loading('Seeding and vectorizing all Smart Pyramids technical specs...');
    try {
      const count = await seedInitialKnowledgeDocsToFirestore();
      await loadDocuments();
      toast.success(`Successfully indexed ${count} technical specifications & manuals!`, { id: toastId });
    } catch (err: any) {
      toast.error(`Seeding error: ${err.message || err}`, { id: toastId });
    } finally {
      setIsSeeding(false);
    }
  };

  const handleDelete = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!window.confirm('Remove this document from the AI Knowledge Base?')) return;
    try {
      await deleteKnowledgeDocFromFirestore(id);
      setDocs(prev => prev.filter(d => d.id !== id));
      if (viewingDoc?.id === id) setViewingDoc(null);
      toast.success('Document removed from Knowledge Base');
    } catch (err: any) {
      toast.error('Failed to delete document');
    }
  };

  const handleAddTag = () => {
    if (!metaTagsInput.trim()) return;
    const clean = metaTagsInput.trim();
    if (!metaTags.includes(clean)) {
      setMetaTags(prev => [...prev, clean]);
    }
    setMetaTagsInput('');
  };

  const handleRemoveTag = (tag: string) => {
    setMetaTags(prev => prev.filter(t => t !== tag));
  };

  const handleCopyText = (text: string, id: string) => {
    copy(text, id);
  };

  const getCategoryBadge = (cat: DocumentCategory) => {
    switch (cat) {
      case 'technical_spec':
        return <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200 flex items-center gap-1"><Cpu className="w-3 h-3" /> Tech Spec</span>;
      case 'firmware_protocol':
        return <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 flex items-center gap-1"><Radio className="w-3 h-3" /> Modbus/Protocol</span>;
      case 'product_manual':
        return <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1"><BookOpen className="w-3 h-3" /> Manual</span>;
      case 'gtm_pricing':
        return <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200 flex items-center gap-1"><DollarSign className="w-3 h-3" /> Commercial/Pricing</span>;
      case 'qa_certification':
        return <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200 flex items-center gap-1"><ShieldCheck className="w-3 h-3" /> QA & Gates</span>;
      case 'architecture':
        return <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200 flex items-center gap-1"><Layers className="w-3 h-3" /> Architecture</span>;
      default:
        return <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200 flex items-center gap-1"><FileText className="w-3 h-3" /> General</span>;
    }
  };

  const filteredDocs = docs.filter(d => {
    const matchesCat = selectedCategory === 'all' || d.category === selectedCategory;
    if (!searchTerm.trim()) return matchesCat;
    const q = searchTerm.toLowerCase();
    const matchesSearch = 
      d.title.toLowerCase().includes(q) ||
      (d.titleAr && d.titleAr.toLowerCase().includes(q)) ||
      (d.productModel && d.productModel.toLowerCase().includes(q)) ||
      d.tags.some(t => t.toLowerCase().includes(q)) ||
      d.summary.toLowerCase().includes(q);
    return matchesCat && matchesSearch;
  });

  const totalChunks = docs.reduce((acc, d) => acc + (d.chunks?.length || 1), 0);

  return (
    <div className="space-y-6">
      {/* Top Banner / Upload Zone */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Drag & Drop Upload Card */}
        <div 
          className={`lg:col-span-2 rounded-2xl border-2 border-dashed p-6 transition-all flex flex-col justify-between relative overflow-hidden ${
            dragActive 
              ? 'border-indigo-500 bg-indigo-50/70' 
              : 'border-slate-300 hover:border-indigo-400 bg-gradient-to-br from-white via-indigo-50/30 to-slate-50'
          }`}
          onDragEnter={handleDrag}
          onDragLeave={handleDrag}
          onDragOver={handleDrag}
          onDrop={handleDrop}
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-md shadow-indigo-200">
                  <Database className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm sm:text-base text-slate-900 flex items-center gap-2">
                    AI Knowledge Base Upload
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-indigo-100 text-indigo-700 border border-indigo-200">
                      RAG Vector Engine
                    </span>
                  </h3>
                  <p className="text-xs text-slate-500">
                    Upload technical PDFs, Markdown datasheets, or Modbus register documents for automated AI grounding.
                  </p>
                </div>
              </div>
            </div>

            <div className="py-4 text-center space-y-2">
              <div className="inline-flex p-3 rounded-full bg-indigo-100/70 text-indigo-600 mb-1">
                <Upload className="w-6 h-6" />
              </div>
              <h4 className="text-xs sm:text-sm font-bold text-slate-800">
                Drag & Drop technical files here, or <span className="text-indigo-600 underline cursor-pointer">browse</span>
              </h4>
              <p className="text-[11px] text-slate-400 font-mono">
                Supported: PDF (.pdf), Markdown (.md), Text (.txt), JSON (.json), CSV (.csv) • Max 50MB
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200/80">
            <div className="flex items-center gap-2 text-[11px] text-slate-500">
              <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
              <span>Automated text extraction, chunking, and <strong>768d vector embeddings</strong></span>
            </div>

            <label className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition-all shadow-md shadow-indigo-200 cursor-pointer active:scale-95">
              <Plus className="w-3.5 h-3.5" />
              <span>Select File to Index</span>
              <input
                type="file"
                accept=".pdf,.txt,.md,.json,.csv"
                onChange={handleFileInput}
                disabled={isUploading}
                className="hidden"
              />
            </label>
          </div>

          {/* Uploading overlay */}
          {isUploading && (
            <div className="absolute inset-0 bg-white/90 backdrop-blur-xs flex flex-col items-center justify-center p-6 text-center z-10 animate-in fade-in">
              <RefreshCw className="w-8 h-8 text-indigo-600 animate-spin mb-3" />
              <h4 className="font-extrabold text-sm text-slate-900">Processing & Vectorizing Document...</h4>
              <p className="text-xs text-indigo-600 font-mono mt-1">{uploadProgressStep}</p>
            </div>
          )}
        </div>

        {/* Quick Stats & Seed Control Card */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between space-y-4 shadow-xs">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <Cpu className="w-4 h-4 text-emerald-600" />
                Knowledge Base Status
              </span>
              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3 text-emerald-600" /> Live Synced
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 mt-3">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Indexed Docs</span>
                <span className="text-lg font-black text-slate-900">{docs.length}</span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Vector Chunks</span>
                <span className="text-lg font-black text-indigo-600">{totalChunks}</span>
              </div>
            </div>

            <p className="text-xs text-slate-500 mt-3 leading-relaxed">
              Every document uploaded here is embedded and directly queried in real-time when users chat with the AI Agent.
            </p>
          </div>

          <div className="pt-2 border-t border-slate-100 space-y-2">
            <button
              onClick={handleSeedAll}
              disabled={isSeeding}
              className="w-full py-2 px-3 rounded-xl text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white flex items-center justify-center gap-1.5 transition-all active:scale-95 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSeeding ? 'animate-spin' : ''}`} />
              <span>{isSeeding ? 'Indexing Default Specs...' : 'Seed Pyramids Official Specs'}</span>
            </button>

            <button
              onClick={() => navigate('/assistant')}
              className="w-full py-2 px-3 rounded-xl text-xs font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 flex items-center justify-center gap-1.5 transition-all"
            >
              <Send className="w-3.5 h-3.5 text-indigo-600" />
              <span>Open AI Assistant with RAG</span>
            </button>
          </div>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 bg-white p-3 rounded-2xl border border-slate-200 shadow-2xs">
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search documents by title, Arabic keyword, model (e.g. SP-SW3G-W), or tag..."
            className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:outline-none focus:border-indigo-500 focus:bg-white transition-all"
          />
          {searchTerm && (
            <button 
              onClick={() => setSearchTerm('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 rounded"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 overflow-x-auto pb-1 md:pb-0 scrollbar-none">
          {[
            { id: 'all', label: 'All Docs' },
            { id: 'technical_spec', label: '🛠️ Hardware Specs' },
            { id: 'firmware_protocol', label: '📡 Modbus & Protocols' },
            { id: 'product_manual', label: '📖 Manuals' },
            { id: 'gtm_pricing', label: '💲 Pricing' },
            { id: 'qa_certification', label: '🛡️ QA & Gates' },
            { id: 'architecture', label: '🏛️ Architecture' },
          ].map(cat => (
            <button
              key={cat.id}
              onClick={() => setSelectedCategory(cat.id as any)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap border ${
                selectedCategory === cat.id
                  ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>
      </div>

      {/* Documents Grid */}
      {loading ? (
        <div className="py-16 text-center">
          <RefreshCw className="w-8 h-8 text-indigo-600 animate-spin mx-auto mb-2" />
          <p className="text-xs text-slate-500 font-medium">Loading Firestore Knowledge Base documents...</p>
        </div>
      ) : filteredDocs.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center space-y-3">
          <div className="w-12 h-12 bg-indigo-50 text-indigo-600 rounded-2xl flex items-center justify-center mx-auto">
            <FileText className="w-6 h-6" />
          </div>
          <h4 className="text-base font-bold text-slate-800">No knowledge documents found</h4>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {searchTerm ? 'No documents matched your query. Try clearing filters.' : 'Upload your first technical PDF or click Seed Pyramids Specs above.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredDocs.map((doc) => (
            <div
              key={doc.id}
              onClick={() => setViewingDoc(doc)}
              className="bg-white rounded-2xl p-4 border border-slate-200 hover:border-indigo-300 shadow-2xs hover:shadow-md transition-all cursor-pointer flex flex-col justify-between group"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  {getCategoryBadge(doc.category)}
                  {doc.productModel && (
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-100 text-slate-700">
                      {doc.productModel}
                    </span>
                  )}
                </div>

                <h4 className="font-extrabold text-sm text-slate-900 group-hover:text-indigo-600 transition-colors line-clamp-2">
                  {doc.title}
                </h4>

                {doc.titleAr && (
                  <p className="text-xs text-slate-400 font-medium line-clamp-1 text-right" dir="rtl">
                    {doc.titleAr}
                  </p>
                )}

                <p className="text-xs text-slate-500 line-clamp-2 leading-relaxed">
                  {doc.summary}
                </p>

                {/* Tags */}
                <div className="flex flex-wrap gap-1 pt-1">
                  {doc.tags.slice(0, 3).map((t, idx) => (
                    <span key={idx} className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-slate-100 text-slate-600">
                      #{t}
                    </span>
                  ))}
                  {doc.tags.length > 3 && (
                    <span className="px-1 py-0.5 rounded text-[9px] font-semibold bg-slate-100 text-slate-400">
                      +{doc.tags.length - 3}
                    </span>
                  )}
                </div>
              </div>

              {/* Card Footer */}
              <div className="flex items-center justify-between pt-3 mt-3 border-t border-slate-100 text-xs text-slate-400">
                <span className="text-[10px] font-mono flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  {doc.lastUpdated}
                </span>

                <div className="flex items-center gap-1">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setViewingDoc(doc);
                    }}
                    className="p-1 hover:bg-slate-100 text-slate-500 hover:text-slate-800 rounded transition-colors"
                    title="View Document"
                  >
                    <Eye className="w-3.5 h-3.5" />
                  </button>

                  <button
                    onClick={(e) => handleDelete(doc.id, e)}
                    className="p-1 hover:bg-rose-50 text-slate-400 hover:text-rose-600 rounded transition-colors"
                    title="Delete"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Metadata Configuration Modal on Upload */}
      <ModalShell
        isOpen={showMetadataModal}
        onClose={() => {
          setShowMetadataModal(false);
          setPendingFile(null);
        }}
        zIndexClass="z-60"
        backdropClassName="bg-slate-950/70 backdrop-blur-md animate-in fade-in"
        animate={false}
      >
        <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden text-slate-800">
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileCheck className="w-5 h-5 text-indigo-400" />
                <h3 className="font-extrabold text-base text-white">
                  Index Technical Document
                </h3>
              </div>
              <button
                onClick={() => {
                  setShowMetadataModal(false);
                  setPendingFile(null);
                }}
                className="p-1.5 text-slate-400 hover:text-white rounded-xl hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 overflow-y-auto">
              <div className="p-3 bg-indigo-50 rounded-xl border border-indigo-100 flex items-center gap-3">
                <FileText className="w-6 h-6 text-indigo-600 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-indigo-950 truncate">{pendingFile?.name}</p>
                  <p className="text-[10px] text-indigo-700 font-mono">
                    Size: {(pendingFile?.size ? pendingFile.size / 1024 : 0).toFixed(1)} KB • Type: {pendingFile?.type || 'Document'}
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Document Title (English) *</label>
                <input
                  type="text"
                  required
                  value={metaTitle}
                  onChange={(e) => setMetaTitle(e.target.value)}
                  placeholder="e.g. Smart Switch 3G Hardware Specification"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Document Alternate Title (Optional)</label>
                <input
                  type="text"
                  value={metaTitleAr}
                  onChange={(e) => setMetaTitleAr(e.target.value)}
                  placeholder="e.g. Technical Specifications - Smart Touch Switch 3-Gang"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Category *</label>
                  <select
                    value={metaCategory}
                    onChange={(e) => setMetaCategory(e.target.value as any)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:border-indigo-500"
                  >
                    <option value="technical_spec">🛠️ Hardware Spec</option>
                    <option value="firmware_protocol">📡 Modbus & Protocol</option>
                    <option value="product_manual">📖 Product Manual</option>
                    <option value="gtm_pricing">💲 Commercial / Pricing</option>
                    <option value="qa_certification">🛡️ QA & Certification</option>
                    <option value="architecture">🏛️ System Architecture</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Product Model</label>
                  <input
                    type="text"
                    value={metaProductModel}
                    onChange={(e) => setMetaProductModel(e.target.value)}
                    placeholder="e.g. SP-SW3G-W"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Version</label>
                  <input
                    type="text"
                    value={metaVersion}
                    onChange={(e) => setMetaVersion(e.target.value)}
                    placeholder="e.g. V1.0"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Tags (Press Enter)</label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={metaTagsInput}
                    onChange={(e) => setMetaTagsInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddTag();
                      }
                    }}
                    placeholder="e.g. ESP32, Modbus, 4kV-Surge"
                    className="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={handleAddTag}
                    className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold"
                  >
                    Add
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {metaTags.map((t, idx) => (
                    <span key={idx} className="px-2 py-0.5 rounded-lg text-xs font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 flex items-center gap-1">
                      #{t}
                      <button type="button" onClick={() => handleRemoveTag(t)} className="hover:text-rose-600">×</button>
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowMetadataModal(false);
                  setPendingFile(null);
                }}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmUpload}
                className="px-5 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white flex items-center gap-1.5 shadow-md shadow-indigo-200"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Vectorize & Index to Firestore</span>
              </button>
            </div>
        </div>
      </ModalShell>

      {/* Document Reader Modal */}
      {viewingDoc && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-md animate-in fade-in">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden text-slate-800">
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                {getCategoryBadge(viewingDoc.category)}
                <div>
                  <h3 className="font-extrabold text-sm sm:text-base text-white line-clamp-1">
                    {viewingDoc.title}
                  </h3>
                  <div className="flex items-center gap-2 text-[11px] text-slate-400 font-mono mt-0.5">
                    <span>Model: {viewingDoc.productModel || 'N/A'}</span>
                    <span>•</span>
                    <span>Ver: {viewingDoc.version || '1.0'}</span>
                    <span>•</span>
                    <span>Updated: {viewingDoc.lastUpdated}</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleCopyText(viewingDoc.content, 'doc-full')}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/20 text-white flex items-center gap-1.5 transition-colors"
                >
                  {copiedId === 'doc-full' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>Copy Content</span>
                </button>

                <button
                  onClick={() => {
                    navigate('/assistant');
                  }}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white flex items-center gap-1.5 shadow-sm"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Ask AI About This</span>
                </button>

                <button
                  onClick={() => setViewingDoc(null)}
                  className="p-2 text-slate-400 hover:text-white rounded-xl hover:bg-white/10 transition-colors ml-1"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 sm:p-8 space-y-4">
              {viewingDoc.titleAr && (
                <div className="p-3 bg-indigo-50/50 rounded-xl border border-indigo-100 text-right text-xs font-bold text-indigo-900" dir="rtl">
                  {viewingDoc.titleAr}
                </div>
              )}

              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 text-xs text-slate-600 font-medium">
                <strong>Executive Summary:</strong> {viewingDoc.summary}
              </div>

              <div className="prose prose-slate max-w-none text-xs sm:text-sm font-sans leading-relaxed">
                <pre className="p-4 bg-slate-900 text-slate-100 rounded-2xl overflow-x-auto text-xs font-mono whitespace-pre-wrap leading-relaxed">
                  {viewingDoc.content}
                </pre>
              </div>

              <div className="flex items-center gap-1.5 pt-4 border-t border-slate-200 flex-wrap">
                <span className="text-xs font-bold text-slate-400">Indexed Tags:</span>
                {viewingDoc.tags.map((t, idx) => (
                  <span key={idx} className="px-2 py-0.5 rounded-md text-xs font-semibold bg-slate-100 text-slate-700">
                    #{t}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
