'use client';

import { useEffect, useState } from 'react';
import { Save, RotateCcw, ArrowLeft, Plus } from 'lucide-react';
import { fetchWithAuth } from '@/lib/fetch-client';
import { useToast } from '@/components/ui/Toast';
import Link from 'next/link';

const SECTION_LABELS = {
  personal: 'Personal Details',
  identification: 'Identification',
  contact: 'Contact',
  employment: 'Employment',
  kin: 'Next of Kin',
  financial: 'Financial',
  other: 'Other',
};

export default function MemberFieldsPage() {
  const toast = useToast();
  const [fields, setFields] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [newField, setNewField] = useState({ field_name: '', label: '', field_type: 'text', section: 'other', options: [] });
  const [addingField, setAddingField] = useState(false);

  const fetchFields = async () => {
    try {
      const res = await fetchWithAuth('/api/member-field-configs');
      const json = await res.json();
      if (json.success) setFields(json.data || []);
    } catch {
      toast.error('Failed to load field configs');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchFields(); }, []);

  const toggleField = (fieldName, key) => {
    setFields(prev => prev.map(f => {
      if (f.field_name !== fieldName) return f;
      const nextValue = !f[key];
      return {
        ...f,
        [key]: nextValue,
        ...(key === 'is_active' && !nextValue ? { is_required: false } : {}),
      };
    }));
    setDirty(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const updates = fields.map(f => ({
        field_name: f.field_name,
        is_active: f.is_active,
        is_required: f.is_required,
        label: f.label,
        field_type: f.field_type,
        section: f.section,
        sort_order: f.sort_order,
        options: f.options,
        validation_rules: f.validation_rules || {},
      }));
      const res = await fetchWithAuth('/api/member-field-configs', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success('Field configuration saved');
        setDirty(false);
      } else {
        toast.error(json.error || 'Save failed');
      }
    } catch {
      toast.error('Network error');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    fetchFields();
    setDirty(false);
  };

  const handleAddField = async () => {
    const fieldName = newField.field_name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    if (!fieldName || !newField.label.trim()) return toast.error('Enter a field name and label');
    if (newField.field_type === 'select' && newField.options.length === 0) return toast.error('Add at least one choice for a select field');
    setAddingField(true);
    try {
      const response = await fetchWithAuth('/api/member-field-configs', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates: [{ ...newField, field_name: fieldName,
          options: newField.field_type === 'select' ? newField.options : null,
          is_active: true, is_required: false }] }),
      });
      const result = await response.json();
      if (!result.success) return toast.error(result.error || 'Could not add field');
      setFields(result.data || []);
      setNewField({ field_name: '', label: '', field_type: 'text', section: 'other', options: [] });
      toast.success('Custom member field added');
    } catch { toast.error('Network error'); }
    finally { setAddingField(false); }
  };

  // Group fields by section
  const grouped = fields.reduce((acc, f) => {
    const sec = f.section || 'other';
    if (!acc[sec]) acc[sec] = [];
    acc[sec].push(f);
    return acc;
  }, {});

  const sectionOrder = ['personal', 'identification', 'contact', 'employment', 'kin', 'financial', 'other'];

  if (loading) return (
    <div className="flex justify-center py-20">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600" />
    </div>
  );

  return (
    <div className="p-6 space-y-6 max-w-3xl">
      <div className="flex items-center gap-3">
        <Link href="/app/settings" className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="w-4 h-4" /> Settings
        </Link>
      </div>

      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Member Field Configuration</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Control which fields appear on the member registration and profile forms. Required fields must be filled in during registration. Groups are asked only for contact and location fields, never personal details such as National ID.
          </p>
        </div>
        <div className="flex gap-2">
          {dirty && (
            <button onClick={handleReset} className="flex items-center gap-1.5 px-3 py-2 text-sm border border-border rounded-lg hover:bg-muted transition">
              <RotateCcw className="w-3.5 h-3.5" /> Reset
            </button>
          )}
          <button onClick={handleSave} disabled={saving || !dirty}
            className="flex items-center gap-1.5 px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 transition">
            <Save className="w-3.5 h-3.5" /> {saving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </div>

      {dirty && (
        <div className="flex items-center gap-2 px-4 py-2.5 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg text-sm text-amber-700 dark:text-amber-400">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
          You have unsaved changes.
        </div>
      )}

      <section className="bg-card border border-border rounded-xl p-5 space-y-3">
        <h2 className="font-semibold">Add a tenant-specific field</h2>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <input value={newField.label} onChange={(event) => setNewField((prev) => ({ ...prev, label: event.target.value, field_name: event.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '_') }))}
            placeholder="Label" className="px-3 py-2 border border-border rounded-lg bg-background text-sm" />
          <select value={newField.section} onChange={(event) => setNewField((prev) => ({ ...prev, section: event.target.value }))} className="px-3 py-2 border border-border rounded-lg bg-background text-sm">
            {Object.entries(SECTION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <select value={newField.field_type} onChange={(event) => setNewField((prev) => ({ ...prev, field_type: event.target.value }))} className="px-3 py-2 border border-border rounded-lg bg-background text-sm">
            {['text', 'email', 'phone', 'date', 'select', 'textarea', 'number'].map((type) => <option key={type} value={type}>{type}</option>)}
          </select>
          {newField.field_type === 'select' && <input value={newField.options.join(',')} onChange={(event) => setNewField((prev) => ({ ...prev, options: event.target.value.split(',').map((item) => item.trim()).filter(Boolean) }))}
            placeholder="Comma-separated options" className="px-3 py-2 border border-border rounded-lg bg-background text-sm" />}
          <button onClick={handleAddField} disabled={addingField} className="flex items-center justify-center gap-2 px-3 py-2 bg-blue-600 text-white rounded-lg text-sm disabled:opacity-50"><Plus className="w-4 h-4" /> Add field</button>
        </div>
      </section>

      <div className="space-y-6">
        {sectionOrder.map(section => {
          const sectionFields = grouped[section];
          if (!sectionFields?.length) return null;
          return (
            <div key={section} className="bg-card border border-border rounded-xl overflow-hidden">
              <div className="px-5 py-3 bg-muted/30 border-b border-border">
                <h3 className="font-semibold text-sm text-foreground">{SECTION_LABELS[section] || section}</h3>
              </div>
              <div className="divide-y divide-border">
                {sectionFields.map(field => (
                  <div key={field.field_name} className="flex items-center justify-between px-5 py-3.5">
                    <div className="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input value={field.label} onChange={(event) => { setFields((prev) => prev.map((item) => item.field_name === field.field_name ? { ...item, label: event.target.value } : item)); setDirty(true); }}
                        className="px-2 py-1 border border-border rounded bg-background text-sm" aria-label={`Label for ${field.field_name}`} />
                      <div className="text-xs text-muted-foreground font-mono mt-0.5">{field.field_name}</div>
                      <select value={field.field_type} onChange={(event) => { setFields((prev) => prev.map((item) => item.field_name === field.field_name ? { ...item, field_type: event.target.value } : item)); setDirty(true); }} className="px-2 py-1 border border-border rounded bg-background text-xs">
                        {['text', 'email', 'phone', 'date', 'select', 'textarea', 'number'].map((type) => <option key={type} value={type}>{type}</option>)}
                      </select>
                      <input type="number" value={field.sort_order} onChange={(event) => { setFields((prev) => prev.map((item) => item.field_name === field.field_name ? { ...item, sort_order: Number(event.target.value) } : item)); setDirty(true); }}
                        aria-label={`Order for ${field.field_name}`} className="px-2 py-1 border border-border rounded bg-background text-xs" />
                      {field.field_type === 'select' && <input value={(Array.isArray(field.options) ? field.options : []).map((item) => typeof item === 'object' ? item.value : item).join(',')}
                        onChange={(event) => { const options = event.target.value.split(',').map((item) => item.trim()).filter(Boolean); setFields((prev) => prev.map((item) => item.field_name === field.field_name ? { ...item, options } : item)); setDirty(true); }}
                        placeholder="Comma-separated options" className="sm:col-span-2 px-2 py-1 border border-border rounded bg-background text-xs" />}
                      <input value={JSON.stringify(field.validation_rules || {})} onChange={(event) => {
                        try { const validation_rules = JSON.parse(event.target.value); setFields((prev) => prev.map((item) => item.field_name === field.field_name ? { ...item, validation_rules } : item)); setDirty(true); } catch {}
                      }} aria-label={`Validation rules JSON for ${field.field_name}`} placeholder="Validation rules JSON" className="sm:col-span-2 px-2 py-1 border border-border rounded bg-background text-xs font-mono" />
                    </div>
                    <div className="flex items-center gap-4 ml-4">
                      {/* Active toggle */}
                      <label className="flex items-center gap-2 cursor-pointer">
                        <span className="text-xs text-muted-foreground w-12 text-right">Active</span>
                        <button
                          onClick={() => toggleField(field.field_name, 'is_active')}
                          className={`relative w-9 h-5 rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-ring ${
                            field.is_active ? 'bg-blue-600' : 'bg-gray-200 dark:bg-gray-700'
                          }`}
                        >
                          <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                            field.is_active ? 'translate-x-4' : 'translate-x-0'
                          }`} />
                        </button>
                      </label>
                      {/* Required toggle */}
                      <label className="flex items-center gap-2 cursor-pointer">
                        <span className="text-xs text-muted-foreground w-16 text-right">Required</span>
                        <button
                          onClick={() => {
                            if (!field.is_active) return; // can't require inactive field
                            toggleField(field.field_name, 'is_required');
                          }}
                          disabled={!field.is_active}
                          className={`relative w-9 h-5 rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-40 disabled:cursor-not-allowed ${
                            field.is_required && field.is_active ? 'bg-emerald-600' : 'bg-gray-200 dark:bg-gray-700'
                          }`}
                        >
                          <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                            field.is_required && field.is_active ? 'translate-x-4' : 'translate-x-0'
                          }`} />
                        </button>
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
