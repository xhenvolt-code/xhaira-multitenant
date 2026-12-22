'use client';

import { useState, useEffect } from 'react';
import { Save, User, Lock, Bell, DollarSign, Palette, ChevronRight, Landmark, Building2, Banknote, Sparkles, Loader2 } from 'lucide-react';
import { fetchWithAuth } from '@/lib/fetch-client';
import { usePermissions } from '@/components/providers/PermissionProvider';
import { changePasswordProblem } from '@/lib/password-rules';
import Link from 'next/link';

export default function SettingsPage() {
  const [user, setUser] = useState(null);
  const [form, setForm] = useState({ name: '', email: '' });
  const [organizationForm, setOrganizationForm] = useState({
    organization_name: '',
    contact_phones: '',
    contact_email: '',
    website: '',
    address: '',
    use_organization_name_as_app_name: false,
    sidebar_app_name_mode: 'organization_code',
    organization_code: '',
    logo_url: '',
  });
  const [passwordForm, setPasswordForm] = useState({ current: '', newPass: '', confirm: '' });
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [profileSaving, setProfileSaving] = useState(false);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordMessage, setPasswordMessage] = useState('');
  const [organizationLoading, setOrganizationLoading] = useState(false);
  const [organizationSaving, setOrganizationSaving] = useState(false);
  const [organizationSaved, setOrganizationSaved] = useState(false);
  const [organizationError, setOrganizationError] = useState('');
  const [logoPreviewError, setLogoPreviewError] = useState(false);
  const [logoSourceFile, setLogoSourceFile] = useState(null);
  const [logoProcessing, setLogoProcessing] = useState(false);
  const [logoProcessingMessage, setLogoProcessingMessage] = useState('');
  const { hasPermission, loading: permissionsLoading, refreshPermissions } = usePermissions();
  const canManageOrganization = !permissionsLoading && hasPermission('settings.manage');

  useEffect(() => setLogoPreviewError(false), [organizationForm.logo_url]);

  useEffect(() => {
    fetchWithAuth('/api/auth/me').then(r => r.json()).then(j => {
      if (j.user) { setUser(j.user); setForm({ name: j.user.name || '', email: j.user.email || '' }); }
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!canManageOrganization) return;
    let active = true;
    setOrganizationLoading(true);
    fetchWithAuth('/api/organization/branding')
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.error || 'Unable to load organization information');
        if (active) setOrganizationForm(result.data);
      })
      .catch((loadError) => {
        if (active) setOrganizationError(loadError.message || 'Unable to load organization information');
      })
      .finally(() => {
        if (active) setOrganizationLoading(false);
      });
    return () => { active = false; };
  }, [canManageOrganization]);

  const saveProfile = async () => {
    setError('');
    setSaved(false);
    setProfileSaving(true);
    try {
      const response = await fetchWithAuth('/api/auth/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: form.name }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || 'Your profile could not be saved');
      setForm((current) => ({ ...current, name: result.data.name }));
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
      await refreshPermissions();
    } catch (err) { setError(err.message); } finally { setProfileSaving(false); }
  };

  const changePassword = async (event) => {
    event.preventDefault();
    setPasswordError('');
    setPasswordMessage('');
    const { current, newPass, confirm } = passwordForm;
    const problem = changePasswordProblem({ currentPassword: current, newPassword: newPass })
      || (newPass !== confirm ? 'The new passwords do not match.' : null);
    if (problem) { setPasswordError(problem); return; }
    setPasswordSaving(true);
    try {
      const response = await fetchWithAuth('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: current, newPassword: newPass }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || 'Your password could not be changed');
      setPasswordForm({ current: '', newPass: '', confirm: '' });
      const devices = result.data.signedOutDevices;
      setPasswordMessage(`Password changed.${devices ? ` ${devices} other device${devices === 1 ? ' was' : 's were'} signed out.` : ''}`);
    } catch (err) { setPasswordError(err.message); } finally { setPasswordSaving(false); }
  };

  const saveOrganization = async (event) => {
    event.preventDefault();
    setOrganizationError('');
    setOrganizationSaved(false);
    setOrganizationSaving(true);
    try {
      const response = await fetchWithAuth('/api/organization/branding', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(organizationForm),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || 'Unable to save organization information');
      setOrganizationForm(result.data);
      setOrganizationSaved(true);
      await refreshPermissions();
      setTimeout(() => setOrganizationSaved(false), 3000);
    } catch (saveError) {
      setOrganizationError(saveError.message || 'Unable to save organization information');
    } finally {
      setOrganizationSaving(false);
    }
  };

  const uploadOrganizationLogo = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
      setOrganizationError('Choose a PNG, JPEG, WebP, or GIF image.');
      event.target.value = '';
      return;
    }
    if (file.size > 1024 * 1024) {
      setOrganizationError('Logo must be 1 MB or smaller.');
      event.target.value = '';
      return;
    }
    setLogoSourceFile(file);
    setLogoPreviewError(false);
    setOrganizationError('');
    const reader = new FileReader();
    reader.onload = () => setOrganizationForm((formState) => ({ ...formState, logo_url: String(reader.result || '') }));
    reader.onerror = () => setOrganizationError('Unable to read the selected logo.');
    reader.readAsDataURL(file);
    event.target.value = '';
  };

  const removeOrganizationLogoBackground = async () => {
    setOrganizationError('');
    setLogoProcessing(true);
    setLogoProcessingMessage('Loading background removal model…');
    try {
      let sourceFile = logoSourceFile;
      if (!sourceFile && organizationForm.logo_url.startsWith('data:image/')) {
        const response = await fetch(organizationForm.logo_url);
        sourceFile = await response.blob();
      }
      if (!sourceFile) throw new Error('Upload an image file first to remove its background.');
      if (sourceFile.type === 'image/gif') {
        throw new Error('Background cleanup supports PNG, JPEG, and WebP. Upload a still image instead of a GIF.');
      }

      const { removeBackground } = await import('@bg0/browser');
      const result = await removeBackground(sourceFile, {
        quality: 'quality',
        onProgress: ({ progress, message }) => {
          const percent = Number.isFinite(progress) ? Math.round(progress * 100) : null;
          const statusMessage = message || 'Processing the logo';
          setLogoProcessingMessage(percent === null ? statusMessage : `${statusMessage} ${percent}%`);
        },
      });

      const bitmap = await createImageBitmap(result.blob);
      const normalizedBlob = await new Promise((resolve, reject) => {
        const size = 512;
        const sourceCanvas = document.createElement('canvas');
        sourceCanvas.width = size;
        sourceCanvas.height = size;
        const sourceContext = sourceCanvas.getContext('2d', { willReadFrequently: true });
        if (!sourceContext) {
          bitmap.close();
          reject(new Error('Your browser could not prepare the cleaned logo.'));
          return;
        }

        const fitScale = Math.min(size / bitmap.width, size / bitmap.height);
        const fitWidth = bitmap.width * fitScale;
        const fitHeight = bitmap.height * fitScale;
        sourceContext.drawImage(bitmap, (size - fitWidth) / 2, (size - fitHeight) / 2, fitWidth, fitHeight);
        bitmap.close();

        const pixels = sourceContext.getImageData(0, 0, size, size).data;
        let minX = size;
        let minY = size;
        let maxX = -1;
        let maxY = -1;
        for (let y = 0; y < size; y += 1) {
          for (let x = 0; x < size; x += 1) {
            if (pixels[(y * size + x) * 4 + 3] > 12) {
              minX = Math.min(minX, x);
              minY = Math.min(minY, y);
              maxX = Math.max(maxX, x);
              maxY = Math.max(maxY, y);
            }
          }
        }
        if (maxX < minX || maxY < minY) {
          reject(new Error('No visible logo was found after background removal. Try a clearer image.'));
          return;
        }

        const padding = Math.ceil(Math.max(maxX - minX + 1, maxY - minY + 1) * 0.08);
        const cropX = Math.max(0, minX - padding);
        const cropY = Math.max(0, minY - padding);
        const cropRight = Math.min(size, maxX + 1 + padding);
        const cropBottom = Math.min(size, maxY + 1 + padding);
        const cropWidth = cropRight - cropX;
        const cropHeight = cropBottom - cropY;
        const outputCanvas = document.createElement('canvas');
        outputCanvas.width = size;
        outputCanvas.height = size;
        const outputContext = outputCanvas.getContext('2d');
        if (!outputContext) {
          reject(new Error('Your browser could not prepare the cleaned logo.'));
          return;
        }
        const outputScale = Math.min((size * 0.86) / cropWidth, (size * 0.86) / cropHeight);
        const outputWidth = cropWidth * outputScale;
        const outputHeight = cropHeight * outputScale;
        outputContext.drawImage(sourceCanvas, cropX, cropY, cropWidth, cropHeight,
          (size - outputWidth) / 2, (size - outputHeight) / 2, outputWidth, outputHeight);
        outputCanvas.toBlob((blob) => {
          if (!blob) reject(new Error('Could not export the cleaned logo.'));
          else if (blob.size > 1024 * 1024) reject(new Error('The cleaned logo is too large to save. Choose a smaller source image.'));
          else resolve(blob);
        }, 'image/png');
      });

      const cleanedLogo = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Could not read the cleaned logo.'));
        reader.readAsDataURL(normalizedBlob);
      });
      setOrganizationForm((current) => ({ ...current, logo_url: cleanedLogo }));
      setLogoSourceFile(null);
      setLogoPreviewError(false);
      setLogoProcessingMessage('Background removed. Save organization information to apply it.');
    } catch (processingError) {
      setLogoProcessingMessage('');
      setOrganizationError(processingError.message || 'Could not remove the logo background. Try a smaller PNG, JPEG, or WebP image.');
    } finally {
      setLogoProcessing(false);
    }
  };

  return (
    <div className="p-6 max-w-2xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Settings</h1>
        <p className="text-sm text-muted-foreground mt-1">Manage your account preferences</p>
      </div>

      {/* Quick nav to sub-settings */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {[
          { href: '/app/settings/financial', icon: DollarSign, label: 'Financial', desc: 'Currency & formatting' },
          { href: '/app/settings/configurations#marzpay-settlement', icon: Landmark, label: 'Payments & settlement', desc: 'Choose the organization account used for MarzPay collections' },
          { href: '/app/settings/appearance', icon: Palette, label: 'Appearance', desc: 'Theme & colors' },
          { href: '/app/settings/member-fields', icon: User, label: 'Member fields', desc: 'Configure collected member information' },
          { href: '/app/settings/member-documents', icon: Lock, label: 'Member documents', desc: 'Configure private document collection' },
          { href: '/app/settings/loan-rules', icon: Banknote, label: 'Loan rules', desc: 'Set loan eligibility and guarantor requirements' },
          { href: '/app/settings/configurations', icon: Save, label: 'SACCO policies', desc: 'Groups, membership, and organization policies' },
        ].map(item => (
          <Link key={item.href} href={item.href} className="flex items-center justify-between p-4 bg-card border border-border rounded-xl hover:bg-muted/50 transition group">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-muted flex items-center justify-center">
                <item.icon className="w-5 h-5 text-muted-foreground" />
              </div>
              <div>
                <p className="text-sm font-medium text-foreground">{item.label}</p>
                <p className="text-xs text-muted-foreground">{item.desc}</p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:translate-x-0.5 transition-transform" />
          </Link>
        ))}
      </div>

      {canManageOrganization && (
        <form onSubmit={saveOrganization} className="bg-card rounded-xl border p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Building2 className="w-5 h-5 text-muted-foreground" />
            <div>
              <h2 className="font-semibold text-foreground">Organization information</h2>
              <p className="text-xs text-muted-foreground">Used for organization-branded documents and app identity.</p>
            </div>
          </div>
          {organizationLoading ? (
            <p className="text-sm text-muted-foreground">Loading organization information...</p>
          ) : (
            <>
              <div>
                <label htmlFor="organization-name" className="block text-sm text-muted-foreground mb-1">Organization name</label>
                <input id="organization-name" required maxLength={255} value={organizationForm.organization_name}
                  onChange={e => setOrganizationForm(f => ({ ...f, organization_name: e.target.value }))}
                  className="w-full px-3 py-2 border border-border rounded-lg bg-background text-foreground" />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="organization-phones" className="block text-sm text-muted-foreground mb-1">Telephone contacts</label>
                  <input id="organization-phones" maxLength={500} value={organizationForm.contact_phones}
                    onChange={e => setOrganizationForm(f => ({ ...f, contact_phones: e.target.value }))}
                    placeholder="Separate multiple numbers with commas"
                    className="w-full px-3 py-2 border border-border rounded-lg bg-background text-foreground" />
                </div>
                <div>
                  <label htmlFor="organization-email" className="block text-sm text-muted-foreground mb-1">Organization email</label>
                  <input id="organization-email" type="email" maxLength={254} value={organizationForm.contact_email}
                    onChange={e => setOrganizationForm(f => ({ ...f, contact_email: e.target.value }))}
                    className="w-full px-3 py-2 border border-border rounded-lg bg-background text-foreground" />
                </div>
                <div>
                  <label htmlFor="organization-website" className="block text-sm text-muted-foreground mb-1">Website</label>
                  <input id="organization-website" type="url" maxLength={500} value={organizationForm.website}
                    onChange={e => setOrganizationForm(f => ({ ...f, website: e.target.value }))}
                    placeholder="https://example.org"
                    className="w-full px-3 py-2 border border-border rounded-lg bg-background text-foreground" />
                </div>
                <div>
                  <label htmlFor="organization-address" className="block text-sm text-muted-foreground mb-1">Address</label>
                  <textarea id="organization-address" maxLength={1000} rows={2} value={organizationForm.address}
                    onChange={e => setOrganizationForm(f => ({ ...f, address: e.target.value }))}
                    className="w-full px-3 py-2 border border-border rounded-lg bg-background text-foreground" />
                </div>
              </div>
              <div className="space-y-3">
                <label htmlFor="organization-logo" className="block text-sm text-muted-foreground">Sidebar logo</label>
                <div className="flex items-center gap-3">
                  {organizationForm.logo_url ? (
                    <img src={organizationForm.logo_url} alt="Organization logo preview" onError={() => setLogoPreviewError(true)} className="h-12 w-12 rounded-lg border border-border object-contain bg-white p-1" />
                  ) : (
                    <div className="h-12 w-12 rounded-lg border border-border bg-muted flex items-center justify-center text-muted-foreground"><Building2 className="h-5 w-5" /></div>
                  )}
                  <div className="space-y-2">
                    <input id="organization-logo" type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={uploadOrganizationLogo}
                      className="block max-w-full text-xs text-muted-foreground" />
                    <button type="button" onClick={removeOrganizationLogoBackground}
                      disabled={logoProcessing || !(logoSourceFile || organizationForm.logo_url.startsWith('data:image/'))}
                      className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50">
                      {logoProcessing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                      {logoProcessing ? 'Cleaning logo…' : 'Remove background & fit icon'}
                    </button>
                    {logoProcessingMessage && <p role="status" className="max-w-xs text-xs text-muted-foreground">{logoProcessingMessage}</p>}
                    {organizationForm.logo_url && <button type="button" onClick={() => { setLogoSourceFile(null); setOrganizationForm(f => ({ ...f, logo_url: '' })); }} className="text-xs text-red-600 hover:underline">Remove logo</button>}
                  </div>
                </div>
                {logoPreviewError && <p role="alert" className="text-xs text-red-600">This image URL could not be loaded. Use a direct, publicly accessible image URL or upload the image file.</p>}
                <p className="text-xs text-muted-foreground">Background cleanup runs in your browser. The model is downloaded once and cached; the image is only saved after you press Save.</p>
                <div>
                  <label htmlFor="organization-logo-url" className="block text-xs text-muted-foreground mb-1">Or use an image URL</label>
                  <input id="organization-logo-url" type="url" maxLength={2048} value={organizationForm.logo_url.startsWith('data:') ? '' : organizationForm.logo_url}
                    onChange={e => { setLogoSourceFile(null); setOrganizationForm(f => ({ ...f, logo_url: e.target.value })); }} placeholder="https://example.org/logo.png"
                    className="w-full px-3 py-2 border border-border rounded-lg bg-background text-foreground" />
                </div>
              </div>
              <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm text-foreground">
                <p className="font-medium">App identity</p>
                <p className="mt-1 text-muted-foreground">The signed-in app uses your organization code and logo: <strong className="text-foreground">{organizationForm.organization_code || 'Organization code'}</strong>.</p>
              </div>
            </>
          )}
          {organizationError && <p role="alert" className="text-sm text-red-600">{organizationError}</p>}
          <div className="flex items-center gap-3">
            <button type="submit" disabled={organizationSaving || organizationLoading}
              className="flex items-center gap-2 bg-blue-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-50">
              <Save className="w-4 h-4" /> {organizationSaving ? 'Saving...' : 'Save organization information'}
            </button>
            {organizationSaved && <span role="status" className="text-sm text-emerald-600">Saved</span>}
          </div>
        </form>
      )}

      {/* Profile */}
      <div className="bg-card rounded-xl border p-5 space-y-4">
        <div className="flex items-center gap-2 mb-2">
          <User className="w-5 h-5 text-muted-foreground" />
          <h2 className="font-semibold text-foreground">Profile</h2>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm text-muted-foreground mb-1">Name</label>
            <input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} className="w-full px-3 py-2 border border-border rounded-lg bg-background text-foreground" />
          </div>
          <div>
            <label className="block text-sm text-muted-foreground mb-1">Email</label>
            <input value={form.email} disabled className="w-full px-3 py-2 border border-border rounded-lg bg-muted text-muted-foreground" />
          </div>
        </div>
        {user && (
          <div className="text-xs text-muted-foreground">
            Role: <span className="capitalize font-medium text-muted-foreground">{user.role}</span> &middot; 
            Joined: {new Date(user.created_at).toLocaleDateString()}
          </div>
        )}
        <div className="flex items-center gap-3">
          <button type="button" onClick={saveProfile} disabled={profileSaving} className="disabled:opacity-60 flex items-center gap-2 bg-blue-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-blue-700">
            <Save className="w-4 h-4" /> {profileSaving ? 'Saving…' : 'Save Profile'}
          </button>
          {saved && <span className="text-sm text-emerald-600">Saved!</span>}
          {error && <span className="text-sm text-red-600">{error}</span>}
        </div>
      </div>

      {/* Security */}
      <form onSubmit={changePassword} className="bg-card rounded-xl border p-5 space-y-4">
        <div className="flex items-center gap-2 mb-2">
          <Lock className="w-5 h-5 text-muted-foreground" />
          <h2 className="font-semibold text-foreground">Security</h2>
        </div>
        <div className="space-y-3">
          <div>
            <label htmlFor="password-current" className="block text-sm text-muted-foreground mb-1">Current Password</label>
            <input id="password-current" type="password" required autoComplete="current-password" value={passwordForm.current} onChange={e => setPasswordForm(f => ({ ...f, current: e.target.value }))} className="w-full px-3 py-2 border border-border rounded-lg bg-background text-foreground" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="password-newPass" className="block text-sm text-muted-foreground mb-1">New Password</label>
              <input id="password-newPass" type="password" required autoComplete="new-password" value={passwordForm.newPass} onChange={e => setPasswordForm(f => ({ ...f, newPass: e.target.value }))} className="w-full px-3 py-2 border border-border rounded-lg bg-background text-foreground" />
            </div>
            <div>
              <label htmlFor="password-confirm" className="block text-sm text-muted-foreground mb-1">Confirm Password</label>
              <input id="password-confirm" type="password" required autoComplete="new-password" value={passwordForm.confirm} onChange={e => setPasswordForm(f => ({ ...f, confirm: e.target.value }))} className="w-full px-3 py-2 border border-border rounded-lg bg-background text-foreground" />
            </div>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">At least 8 characters, with one uppercase letter and one number. Your other devices will be signed out.</p>
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={passwordSaving} className="bg-muted text-foreground px-4 py-2 rounded-lg text-sm font-medium hover:bg-muted/80 transition disabled:opacity-60">
            {passwordSaving ? 'Changing…' : 'Change Password'}
          </button>
          {passwordMessage && <span role="status" className="text-sm text-emerald-600">{passwordMessage}</span>}
          {passwordError && <span role="alert" className="text-sm text-red-600">{passwordError}</span>}
        </div>
      </form>

      {/* App Info */}
      <div className="bg-card rounded-xl border p-5">
        <div className="flex items-center gap-2 mb-3">
          <Bell className="w-5 h-5 text-muted-foreground" />
          <h2 className="font-semibold text-foreground">About</h2>
        </div>
        <div className="text-sm text-muted-foreground space-y-1">
          <div>Xhaira Founder OS</div>
          <div>Architecture: Ledger-based finance, event-driven</div>
          <div>Database: PostgreSQL on Neon</div>
        </div>
      </div>
    </div>
  );
}
