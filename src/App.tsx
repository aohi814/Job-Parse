import React, { useState } from 'react';
import { Search, Loader2, FileText, CheckCircle2, AlertCircle, ExternalLink, ClipboardCopy, ChevronRight } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { GoogleGenAI, Type } from "@google/genai";

interface FormField {
  label: string;
  type: string;
  options?: string[];
  required: boolean;
  description?: string;
  suggestedAnswer: string;
  section?: string;
}

export default function App() {
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<FormField[]>([]);
  const [analyzed, setAnalyzed] = useState(false);
  const [mode, setMode] = useState<'url' | 'html'>('url');
  const [rawHtml, setRawHtml] = useState('');
  const [userContext, setUserContext] = useState('');

  /**
   * Highly optimized pre-processor that extracts only text labels associated with inputs.
   * Focuses on reducing token count by sending only the "text elements" of the form.
   */
  const preprocessHtml = (html: string): string => {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');

    const extractedElements: string[] = [];
    
    // Target common form containers
    const containers = doc.querySelectorAll('div, section, li, tr');
    
    containers.forEach(container => {
      const input = container.querySelector('input, textarea, select');
      if (!input) return;

      const type = (input.getAttribute('type') || input.tagName).toLowerCase();
      
      // STRICT FILTER: Only allow text-based input fields
      const isTextBased = type === 'textarea' || 
                         type === 'text' || 
                         type === 'email' || 
                         type === 'url' || 
                         type === 'tel' || 
                         type === 'number';
                         
      if (!isTextBased) return;

      // Find the most likely label text
      let labelText = '';
      
      // 1. Check for explicit label
      const id = input.getAttribute('id');
      if (id) {
        const label = doc.querySelector(`label[for="${id}"]`);
        if (label) labelText = label.textContent?.trim() || '';
      }

      // 2. Check for aria-label or placeholder
      if (!labelText) {
        labelText = input.getAttribute('aria-label') || input.getAttribute('placeholder') || '';
      }

      // 3. Check for sibling/parent text if still empty
      if (!labelText) {
        // Get all text in the container excluding the input's own value/text
        const clone = container.cloneNode(true) as HTMLElement;
        clone.querySelectorAll('input, textarea, select, script, style').forEach(el => el.remove());
        labelText = clone.textContent?.trim() || '';
      }

      if (labelText && labelText.length > 3) {
        extractedElements.push(`FIELD_TYPE: ${type} | LABEL: ${labelText}`);
      }
    });

    // If no structured fields found, fallback to all paragraph/label text
    if (extractedElements.length === 0) {
      doc.querySelectorAll('label, p, h1, h2, h3, h4').forEach(el => {
        const text = el.textContent?.trim();
        if (text && text.length > 20) extractedElements.push(text);
      });
    }

    return extractedElements.join('\n---\n');
  };

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'url' && !url) return;
    if (mode === 'html' && !rawHtml) return;

    setLoading(true);
    setError(null);
    setAnalyzed(false);

    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
      
      let promptContents: any;
      let tools: any[] = [];

      const behavioralFocusInstruction = `
        STRICT RULE: Only extract questions that are EXPLICITLY present in the provided source and associated with TEXT-BASED input fields (text or textarea). 
        DO NOT extract dropdowns, checkboxes, radio buttons, or file uploads.
        DO NOT invent, hallucinate, or suggest common questions that are not actually on the page.
        If no behavioral questions are found, return an empty list.

        FOCUS: Identify and extract ONLY behavioral, technical, or experience-based questions that require a written response.
        IGNORE: Standard profile info (Name, Email, Phone, Address, LinkedIn/GitHub URLs, Gender, Race, Veteran status).
        
        Target questions like:
        - "What projects have you lead or contributed to...?"
        - "Describe a time when...?"
        - "How do you handle...?"
        - "What is your experience with...?"
        
        These MUST be associated with 'textarea' or 'text' inputs.

        PERSONALIZATION: 
        Use the following USER CONTEXT to tailor the 'suggestedAnswer' for each question. 
        If the context is provided, weave these specific experiences into the answers. 
        If no context is provided, generate a high-quality generic senior-level answer.

        USER CONTEXT:
        ${userContext || "No specific context provided. Use generic senior-level expertise."}
      `;

      if (mode === 'url') {
        promptContents = `Deeply analyze the job application form at this URL: ${url}. 
        ${behavioralFocusInstruction}
        
        For each behavioral question found, provide:
        - label: The full question text.
        - type: The input type (typically textarea or text).
        - required: Boolean.
        - description: Any context or character limits provided.
        - suggestedAnswer: A professional, high-quality example answer based on a senior engineer's perspective.
        - section: The form section name.`;
        tools = [{ urlContext: {} }];
      } else {
        const cleanedText = preprocessHtml(rawHtml);
        promptContents = `Analyze the following extracted form elements and identify the behavioral/technical questions.
        
        EXTRACTED ELEMENTS:
        ${cleanedText}

        ${behavioralFocusInstruction}

        For each behavioral question found, provide:
        - label: The full question text.
        - type: The input type.
        - required: Boolean.
        - description: Any context provided.
        - suggestedAnswer: A professional, high-quality example answer based on a senior engineer's perspective.
        - section: The form section name.`;
      }

      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: promptContents,
        config: {
          tools: tools,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              fields: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    label: { type: Type.STRING },
                    type: { type: Type.STRING },
                    options: { type: Type.ARRAY, items: { type: Type.STRING } },
                    required: { type: Type.BOOLEAN },
                    description: { type: Type.STRING, description: "Help text or placeholder" },
                    suggestedAnswer: { type: Type.STRING },
                    section: { type: Type.STRING, description: "Form section name" }
                  },
                  required: ["label", "type", "required", "suggestedAnswer"]
                }
              }
            },
            required: ["fields"]
          }
        }
      });

      const result = JSON.parse(response.text || "{}");
      setFields(result.fields || []);
      setAnalyzed(true);
    } catch (err: any) {
      console.error("Analysis error:", err);
      setError(err.message || "An error occurred during analysis.");
    } finally {
      setLoading(false);
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    // Could add a toast here
  };

  return (
    <div className="min-h-screen bg-[#F5F5F5] text-[#1A1A1A] font-sans selection:bg-emerald-100">
      {/* Header */}
      <header className="bg-white border-b border-black/5 sticky top-0 z-10">
        <div className="max-w-5xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-emerald-600 rounded-lg flex items-center justify-center text-white">
              <FileText size={18} />
            </div>
            <h1 className="font-semibold text-lg tracking-tight">JD Form Analyzer</h1>
          </div>
          <div className="text-xs font-mono text-black/40 uppercase tracking-widest">
            v1.0.0 // Beta
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-12">
        {/* Search Section */}
        <section className="mb-12">
          <div className="max-w-2xl">
            <h2 className="text-3xl font-medium tracking-tight mb-4">
              Extract behavioral questions instantly.
            </h2>
            <p className="text-black/60 mb-8 leading-relaxed">
              Paste a job application URL or HTML source. Our AI focuses on 
              <strong> behavioral and technical questions</strong>, ignoring standard profile noise 
              to help you prepare high-impact answers.
            </p>

            <div className="flex gap-4 mb-6">
              <button
                onClick={() => setMode('url')}
                className={`px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider transition-all ${
                  mode === 'url' 
                    ? 'bg-emerald-600 text-white shadow-md' 
                    : 'bg-white text-black/40 border border-black/5 hover:bg-black/5'
                }`}
              >
                URL Analysis
              </button>
              <button
                onClick={() => setMode('html')}
                className={`px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider transition-all ${
                  mode === 'html' 
                    ? 'bg-emerald-600 text-white shadow-md' 
                    : 'bg-white text-black/40 border border-black/5 hover:bg-black/5'
                }`}
              >
                Manual HTML
              </button>
            </div>

            <div className="mb-8">
              <label className="block text-xs font-bold uppercase tracking-wider text-black/40 mb-2">
                Your Experience & Projects (Optional)
              </label>
              <textarea
                placeholder="Briefly describe your key projects, tech stack, and achievements. This helps AI generate personalized answers..."
                value={userContext}
                onChange={(e) => setUserContext(e.target.value)}
                className="w-full p-4 bg-white border border-black/10 rounded-2xl shadow-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all text-sm min-h-[120px]"
              />
            </div>

            <form onSubmit={handleAnalyze} className="relative group">
              {mode === 'url' ? (
                <>
                  <div className="absolute inset-y-0 left-4 flex items-center pointer-events-none text-black/40 group-focus-within:text-emerald-600 transition-colors">
                    <Search size={20} />
                  </div>
                  <input
                    type="url"
                    placeholder="https://jobs.company.com/apply/..."
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    className="w-full pl-12 pr-32 py-4 bg-white border border-black/10 rounded-2xl shadow-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all text-sm"
                    required
                  />
                </>
              ) : (
                <textarea
                  placeholder="Paste the page HTML source here..."
                  value={rawHtml}
                  onChange={(e) => setRawHtml(e.target.value)}
                  className="w-full p-4 pb-16 bg-white border border-black/10 rounded-2xl shadow-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all text-sm min-h-[200px] font-mono"
                  required
                />
              )}
              <button
                type="submit"
                disabled={loading}
                className={`absolute right-2 bottom-2 px-6 bg-emerald-600 hover:bg-emerald-700 disabled:bg-black/10 text-white rounded-xl font-medium text-sm transition-all flex items-center gap-2 ${
                  mode === 'url' ? 'top-2' : 'h-12'
                }`}
              >
                {loading ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    Analyzing...
                  </>
                ) : (
                  'Analyze'
                )}
              </button>
            </form>

            {error && (
              <motion.div 
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="mt-4 p-4 bg-red-50 border border-red-100 rounded-xl flex items-start gap-3 text-red-700 text-sm"
              >
                <AlertCircle size={18} className="shrink-0 mt-0.5" />
                <p>{error}</p>
              </motion.div>
            )}
          </div>
        </section>

        {/* Results Section */}
        <AnimatePresence mode="wait">
          {analyzed && (
            <motion.section
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="space-y-8"
            >
              <div className="flex items-center justify-between border-b border-black/5 pb-4">
                <div className="flex items-center gap-3">
                  <CheckCircle2 className="text-emerald-600" size={24} />
                  <h3 className="text-xl font-medium">Extracted Fields ({fields.length})</h3>
                </div>
                <a 
                  href={url} 
                  target="_blank" 
                  rel="noopener noreferrer"
                  className="text-xs font-medium text-black/40 hover:text-black flex items-center gap-1 transition-colors"
                >
                  View Original <ExternalLink size={12} />
                </a>
              </div>

              <div className="grid gap-6">
                {fields.length === 0 ? (
                  <div className="bg-white border border-dashed border-black/10 rounded-2xl p-12 text-center">
                    <AlertCircle size={32} className="mx-auto mb-4 text-black/20" />
                    <p className="text-sm text-black/40 font-medium">
                      No behavioral or technical questions were found on this page.
                    </p>
                    <p className="text-[10px] text-black/30 mt-2 uppercase tracking-wider">
                      The AI only extracts complex questions, ignoring standard profile fields.
                    </p>
                  </div>
                ) : (
                  fields.map((field, idx) => {
                    const showSection = idx === 0 || field.section !== fields[idx - 1].section;
                    
                    return (
                      <React.Fragment key={idx}>
                        {showSection && field.section && (
                          <div className="mt-8 mb-2">
                            <h4 className="text-xs font-bold uppercase tracking-[0.2em] text-black/30 border-b border-black/5 pb-2">
                              {field.section}
                            </h4>
                          </div>
                        )}
                        <motion.div
                          initial={{ opacity: 0, y: 20 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ delay: idx * 0.05 }}
                          className="bg-white border border-black/5 rounded-2xl p-6 shadow-sm hover:shadow-md transition-shadow"
                        >
                          <div className="flex flex-col md:flex-row md:items-start gap-6">
                            <div className="flex-1">
                              <div className="flex items-center gap-2 mb-2">
                                <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded ${
                                  field.required ? 'bg-red-50 text-red-600' : 'bg-black/5 text-black/40'
                                }`}>
                                  {field.required ? 'Required' : 'Optional'}
                                </span>
                                <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-blue-50 text-blue-600">
                                  {field.type}
                                </span>
                              </div>
                              <h4 className="text-lg font-medium mb-1 leading-tight">
                                {field.label}
                              </h4>
                              
                              {field.description && (
                                <p className="text-xs text-black/40 mb-3 italic">
                                  {field.description}
                                </p>
                              )}
                              
                              {field.options && field.options.length > 0 && (
                                <div className="flex flex-wrap gap-2 mb-4">
                                  {field.options.map((opt, i) => (
                                    <span key={i} className="text-xs bg-black/5 px-2 py-1 rounded-md text-black/60">
                                      {opt}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div className="md:w-1/2 bg-emerald-50/50 border border-emerald-100 rounded-xl p-4 relative group/answer">
                              <div className="flex items-center justify-between mb-2">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1">
                                  <ChevronRight size={12} /> Suggested Answer
                                </span>
                                <button 
                                  onClick={() => copyToClipboard(field.suggestedAnswer)}
                                  className="text-emerald-600 hover:text-emerald-800 p-1 rounded-md hover:bg-emerald-100 transition-colors opacity-0 group-hover/answer:opacity-100"
                                  title="Copy to clipboard"
                                >
                                  <ClipboardCopy size={14} />
                                </button>
                              </div>
                              <p className="text-sm text-emerald-900/80 leading-relaxed italic">
                                "{field.suggestedAnswer}"
                              </p>
                            </div>
                          </div>
                        </motion.div>
                      </React.Fragment>
                    );
                  })
                )}
              </div>
            </motion.section>
          )}

          {!analyzed && !loading && (
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="flex flex-col items-center justify-center py-24 text-black/20"
            >
              <FileText size={64} strokeWidth={1} className="mb-4" />
              <p className="text-sm font-medium">Enter a URL to begin analysis</p>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      <footer className="max-w-5xl mx-auto px-6 py-12 border-t border-black/5 text-center">
        <p className="text-xs text-black/40">
          Powered by Gemini AI. Always review suggested answers before submitting.
        </p>
      </footer>
    </div>
  );
}
